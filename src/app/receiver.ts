import {
    probeDeviceCapabilities,
    type DeviceCapabilitiesSnapshot
} from '../cast/capabilityProbe';
import {
    LEGACY_CONNECTSDK_NAMESPACE,
    TINKERNORTH_CUSTOM_NAMESPACE
} from '../cast/connectSdkAdapter';
import type { CastQueueSyncItem, CastRuntimePort } from '../cast/types';
import { buildDeviceProfile } from '../domain/deviceProfile';
import { buildMediaMetadataSpec } from '../domain/metadata';
import {
    mergeCapabilityOverrides,
    type CapabilityOverrides
} from '../domain/recovery';
import { reduceReceiver } from '../domain/reducer';
import {
    createInitialState,
    type PlaybackTelemetry,
    type ReceiverEffect,
    type ReceiverEvent,
    type ReceiverState
} from '../domain/state';
import { resolveTextTrackStyle } from '../domain/subtitles';
import { deriveViewModel } from '../domain/viewModel';
import {
    buildAuthorizationHeader,
    createJellyfinClient,
    isSameServerOrigin,
    type FetchFn,
    type JellyfinClient
} from '../jellyfin/client';
import {
    createCanvasSubtitleRenderer,
    type CanvasSubtitleRenderer
} from '../subtitles/canvasSubtitleRenderer';
import type { DomRenderer } from '../ui/renderer';
import { bindCastRuntime } from './castBindings';
import { resolveRequestedItems, resolveShuffleItems } from './itemResolution';
import { createMediaEnricher } from './mediaEnricher';
import { createOverlayResolver } from './overlayResolver';
import {
    classifyFetchFailure,
    createBitrateResolver,
    isAbortError,
    resolvePlaybackForItem
} from './playbackResolver';

export const STALL_WATCHDOG_MS = 15_000;

export interface ReceiverDependencies {
    readonly castRuntime: CastRuntimePort;
    readonly clientVersion: string;
    readonly fetchFn?: FetchFn;
    readonly nowMs?: () => number;
    readonly renderer: DomRenderer;
    readonly subtitleRenderer?: CanvasSubtitleRenderer;
}

export interface ReceiverController {
    readonly dispatch: (event: ReceiverEvent) => void;
    readonly dispose: () => void;
    readonly getState: () => ReceiverState;
    readonly shutdown: () => void;
    readonly start: () => void;
}

const TRANSCODER_PING_INTERVAL_MS = 1_000;
const TRANSCODER_PING_MIN_GAP_MS = 5_000;

const TELEMETRY_KEYS: readonly (keyof PlaybackTelemetry)[] = Object.freeze([
    'decodedFrames',
    'droppedFrames',
    'estimatedBandwidthBps',
    'height',
    'stallsDetected',
    'streamBandwidthBps',
    'width'
]);

/**
 * Compare two optional PlaybackTelemetry snapshots by field value to skip redundant dispatches.
 * @param first - Existing telemetry sample or null.
 * @param second - Incoming telemetry sample or null.
 * @returns True when every telemetry field matches.
 */
function areTelemetryEqual(
    first: PlaybackTelemetry | null,
    second: PlaybackTelemetry | null
): boolean {
    if (first === second) {
        return true;
    }

    if (!first || !second) {
        return false;
    }

    return TELEMETRY_KEYS.every((key) => first[key] === second[key]);
}

/**
 * Execute an async side effect without propagating network errors to unhandled rejections.
 * @param task - Async operation to run safely.
 */
async function ignoreErrors(task: Promise<void>): Promise<void> {
    try {
        await task;
    } catch {
        return;
    }
}

/**
 * Create a dependency-injected Cast receiver coordinator backed by the pure FSM reducer.
 * @param deps - Injected Cast runtime, DOM renderer, optional subtitle renderer, version, clock, and fetch.
 * @returns Frozen ReceiverController handle with deterministic shutdown() and dispose().
 */
export function createReceiver(deps: ReceiverDependencies): ReceiverController {
    const nowMs = deps.nowMs ?? ((): number => Date.now());
    let capabilities: DeviceCapabilitiesSnapshot = probeDeviceCapabilities(
        deps.castRuntime.canDisplayType,
        deps.castRuntime.getRawDeviceCapabilities()
    );
    const bitrateResolver = createBitrateResolver(
        (): number => capabilities.maxDefaultBitrate,
        nowMs
    );
    const subtitleRenderer =
        deps.subtitleRenderer ??
        createCanvasSubtitleRenderer(deps.renderer.getSubtitleCanvas());

    let activeLoadAbort: AbortController | null = null;
    let apiClient: JellyfinClient | null = null;
    let disposed = false;
    let lastTranscoderCheckInMs = 0;
    let shutdownDispatched = false;
    let stallWatchdogTimer: ReturnType<typeof setTimeout> | null = null;
    let state: ReceiverState = createInitialState();
    let transcoderPingTimer: ReturnType<typeof setInterval> | null = null;
    let unbindCast: (() => void) | null = null;

    /**
     * Derive effective DeviceProfile capability overrides from active recovery downgrades and user preferences.
     * @returns Frozen effective CapabilityOverrides.
     */
    function getEffectiveCapabilityOverrides(): CapabilityOverrides {
        return mergeCapabilityOverrides(
            state.recovery.overrides,
            state.preferences
        );
    }

    /**
     * Resolve effective max bitrate override, prioritizing sender override over user DisplayPreferences cap.
     * @returns Bitrate cap in bits per second, or null when uncapped.
     */
    function getEffectiveMaxBitrateOverride(): number | null {
        return state.maxBitrateOverride ?? state.preferences.maxBitrateCap;
    }

    /**
     * Re-probe CAF device capabilities after EventType.READY once HDMI EDID has settled.
     */
    function refreshCapabilities(): void {
        capabilities = probeDeviceCapabilities(
            deps.castRuntime.canDisplayType,
            deps.castRuntime.getRawDeviceCapabilities()
        );
        deps.renderer.setDisplaySupported(capabilities.displaySupported);
    }

    const overlayResolver = createOverlayResolver({
        dispatch: (event): void => {
            dispatch(event);
        },
        getClient: (): JellyfinClient | null => ensureApiClient(),
        getClock24h: (): boolean => state.preferences.ambientClock24h,
        getDisplaySupported: (): boolean => capabilities.displaySupported,
        isDisposed: (): boolean => disposed,
        isIdle: (): boolean => state.phase === 'idle',
        nowMs,
        preloadImage: deps.renderer.preloadImage
    });

    const mediaEnricher = createMediaEnricher({
        bitrateResolver,
        dispatch: (event): void => {
            dispatch(event);
        },
        getCapabilities: (): DeviceCapabilitiesSnapshot => capabilities,
        getCapabilityOverrides: (): CapabilityOverrides =>
            getEffectiveCapabilityOverrides(),
        getClient: (): JellyfinClient | null => ensureApiClient(),
        getCurrentTimeSec: (): number => deps.castRuntime.getCurrentTimeSec(),
        getMaxBitrateOverride: (): number | null =>
            getEffectiveMaxBitrateOverride(),
        isDisposed: (): boolean => disposed,
        subtitleRenderer
    });

    /**
     * Cancel and replace the active media-load AbortController.
     * @returns Fresh AbortSignal for the new load generation.
     */
    function resetLoadAbort(): AbortSignal {
        activeLoadAbort?.abort();
        activeLoadAbort = new AbortController();

        return activeLoadAbort.signal;
    }

    /**
     * Clear any armed buffering stall watchdog timeout.
     */
    function clearStallWatchdog(): void {
        if (stallWatchdogTimer !== null) {
            clearTimeout(stallWatchdogTimer);
            stallWatchdogTimer = null;
        }
    }

    /**
     * Arm a one-shot stall watchdog timeout when none is currently pending.
     */
    function armStallWatchdog(): void {
        if (stallWatchdogTimer !== null) {
            return;
        }

        stallWatchdogTimer = setTimeout(() => {
            stallWatchdogTimer = null;
            dispatch({
                currentMediaTimeSec: deps.castRuntime.getCurrentTimeSec(),
                type: 'PlaybackStalled'
            });
        }, STALL_WATCHDOG_MS);
    }

    /**
     * Stop the transcoder keepalive ping interval timer.
     */
    function stopTranscoderPingTimer(): void {
        if (transcoderPingTimer !== null) {
            clearInterval(transcoderPingTimer);
            transcoderPingTimer = null;
        }
    }

    /**
     * Ensure an authenticated JellyfinClient matching state.auth is active.
     * Enforces strict origin and base-path matching for Cast auth header injection.
     * @returns Active JellyfinClient or null when unauthenticated.
     */
    function ensureApiClient(): JellyfinClient | null {
        if (!state.auth) {
            return null;
        }

        if (apiClient?.auth === state.auth) {
            return apiClient;
        }

        const currentAuth = state.auth;
        const header = buildAuthorizationHeader(currentAuth);

        apiClient = createJellyfinClient(currentAuth, deps.fetchFn, nowMs);
        deps.castRuntime.setAuthHeaderProvider({
            getAuthorizationHeader: (requestUrl: string): string | null =>
                isSameServerOrigin(currentAuth.serverAddress, requestUrl)
                    ? header
                    : null
        });

        return apiClient;
    }

    /**
     * Start periodic transcoder keepalive pings for active/paused transcodes.
     * @param playSessionId - Active Jellyfin PlaySessionId.
     */
    function startTranscoderPing(playSessionId: string): void {
        stopTranscoderPingTimer();
        lastTranscoderCheckInMs = nowMs();

        transcoderPingTimer = setInterval(() => {
            const client = ensureApiClient();

            if (
                !client ||
                nowMs() - lastTranscoderCheckInMs < TRANSCODER_PING_MIN_GAP_MS
            ) {
                return;
            }

            lastTranscoderCheckInMs = nowMs();
            void ignoreErrors(client.pingPlaybackSession(playSessionId));
        }, TRANSCODER_PING_INTERVAL_MS);
    }

    /**
     * Invoke a callback with the active JellyfinClient when authenticated.
     * @param run - Side-effect callback requiring an authenticated client.
     */
    function withApiClient(run: (client: JellyfinClient) => void): void {
        const client = ensureApiClient();

        if (client) {
            run(client);
        }
    }

    /**
     * Execute a single side effect produced by the pure FSM reducer.
     * @param effect - ReceiverEffect to execute.
     */
    function executeEffect(effect: ReceiverEffect): void {
        switch (effect.type) {
            case 'FetchPreferences':
                void mediaEnricher.fetchPreferences();
                break;
            case 'FetchTrickplayTile':
                void mediaEnricher.fetchTrickplayTile(effect.url);
                break;
            case 'FetchMediaSegments':
                void mediaEnricher.fetchMediaSegments(effect.itemId);
                break;
            case 'FetchLyrics':
                void mediaEnricher.fetchLyrics(effect.itemId);
                break;
            case 'PrefetchNextItem':
                void mediaEnricher.prefetchNextItem(effect.item);
                break;
            case 'LoadClientSubtitle':
                void mediaEnricher.loadClientSubtitle(
                    effect.format,
                    effect.url
                );
                break;
            case 'ClearClientSubtitle':
                mediaEnricher.clearClientSubtitle();
                break;
            case 'ClearTrickplayCache':
                mediaEnricher.clearTrickplayCache();
                break;
            case 'SetAutoResumeDuration':
                deps.castRuntime.setAutoResumeDuration(effect.seconds);
                break;
            case 'SyncCastQueue': {
                const serverAddress = state.auth?.serverAddress ?? '';
                const syncItems: readonly CastQueueSyncItem[] =
                    effect.items.map((item, index) =>
                        Object.freeze({
                            contentId: item.Id ?? `queue-${index + 1}`,
                            contentType:
                                item.MediaType?.toLowerCase() === 'audio'
                                    ? 'audio/mp4'
                                    : 'video/mp4',
                            itemId: index + 1,
                            metadata: buildMediaMetadataSpec(
                                item,
                                serverAddress
                            )
                        })
                    );

                deps.castRuntime.syncQueue(syncItems, effect.currentIndex);
                break;
            }
            case 'ReportCapabilities': {
                withApiClient((client) => {
                    void (async (): Promise<void> => {
                        try {
                            const bitrate = await bitrateResolver.resolve({
                                allowRefresh: state.session.itemId === null,
                                client,
                                maxBitrateOverride:
                                    getEffectiveMaxBitrateOverride()
                            });

                            if (disposed) {
                                return;
                            }

                            const deviceProfile = buildDeviceProfile(
                                capabilities,
                                bitrate,
                                getEffectiveCapabilityOverrides()
                            );

                            await client.postFullCapabilities({
                                DeviceProfile: deviceProfile,
                                PlayableMediaTypes: ['Audio', 'Video'],
                                SupportsMediaControl: true,
                                SupportsPersistentIdentifier: false
                            });
                        } catch {
                            return;
                        }
                    })();
                });
                break;
            }
            case 'ResolvePlayItems': {
                withApiClient((client) => {
                    const playNow = effect.mode === 'PlayNow';
                    const signal = playNow ? resetLoadAbort() : undefined;

                    void (async (): Promise<void> => {
                        try {
                            const items = await resolveRequestedItems(
                                client,
                                effect.options.items,
                                playNow,
                                signal
                            );

                            if (signal?.aborted || disposed) {
                                return;
                            }

                            if (playNow) {
                                dispatch({
                                    generation: effect.generation,
                                    items,
                                    options: effect.options,
                                    type: 'PlayItemsResolved'
                                });
                            } else {
                                dispatch({
                                    items,
                                    type: 'QueueItemsAppended'
                                });
                            }
                        } catch (error) {
                            if (isAbortError(error) || disposed) {
                                return;
                            }

                            if (playNow) {
                                dispatch({
                                    ...classifyFetchFailure(
                                        error,
                                        'ItemResolutionFailed',
                                        false
                                    ),
                                    generation: effect.generation,
                                    type: 'PlaybackResolutionFailed'
                                });
                            }
                        }
                    })();
                });
                break;
            }
            case 'ResolveShuffle': {
                withApiClient((client) => {
                    const signal = resetLoadAbort();

                    void (async (): Promise<void> => {
                        try {
                            const items = await resolveShuffleItems(
                                client,
                                effect.item,
                                signal
                            );

                            if (signal.aborted || disposed) {
                                return;
                            }

                            dispatch({
                                generation: effect.generation,
                                items,
                                options: effect.options,
                                type: 'PlayItemsResolved'
                            });
                        } catch (error) {
                            if (!isAbortError(error) && !disposed) {
                                dispatch({
                                    ...classifyFetchFailure(
                                        error,
                                        'ShuffleFailed',
                                        false
                                    ),
                                    generation: effect.generation,
                                    type: 'PlaybackResolutionFailed'
                                });
                            }
                        }
                    })();
                });
                break;
            }
            case 'ResolveInstantMix': {
                withApiClient((client) => {
                    const signal = resetLoadAbort();

                    void (async (): Promise<void> => {
                        try {
                            const result = await client.getInstantMix(
                                effect.item,
                                signal
                            );

                            if (signal.aborted || disposed) {
                                return;
                            }

                            dispatch({
                                generation: effect.generation,
                                items: result.Items ?? [],
                                options: effect.options,
                                type: 'PlayItemsResolved'
                            });
                        } catch (error) {
                            if (!isAbortError(error) && !disposed) {
                                dispatch({
                                    ...classifyFetchFailure(
                                        error,
                                        'InstantMixFailed',
                                        false
                                    ),
                                    generation: effect.generation,
                                    type: 'PlaybackResolutionFailed'
                                });
                            }
                        }
                    })();
                });
                break;
            }
            case 'ResolvePlayback': {
                mediaEnricher.cancelPlaybackEnrichments();
                withApiClient((client) => {
                    const signal = resetLoadAbort();

                    void (async (): Promise<void> => {
                        try {
                            await mediaEnricher.waitForPreferences(signal);
                        } catch {
                            return;
                        }

                        const resolvedEvent = await resolvePlaybackForItem({
                            allowBitrateRefresh: state.session.itemId === null,
                            bitrateResolver,
                            capabilities,
                            capabilityOverrides:
                                getEffectiveCapabilityOverrides(),
                            client,
                            generation: effect.generation,
                            getCurrentTimeSec: (): number =>
                                deps.castRuntime.getCurrentTimeSec(),
                            isCurrentGeneration: (): boolean =>
                                !disposed &&
                                state.loadGeneration === effect.generation,
                            item: effect.item,
                            maxBitrateOverride:
                                getEffectiveMaxBitrateOverride(),
                            options: effect.options,
                            signal,
                            skipItemLookup: effect.skipItemLookup
                        });

                        if (resolvedEvent && !disposed) {
                            dispatch(resolvedEvent);
                        }
                    })();
                });
                break;
            }
            case 'ResolveDetails': {
                void overlayResolver.resolveDetails(effect.itemId);
                break;
            }
            case 'LoadMediaOnPlayer': {
                mediaEnricher.cancelPlaybackEnrichments();
                void (async (): Promise<void> => {
                    try {
                        await deps.castRuntime.loadMedia(effect.loadSpec);
                    } catch {
                        if (!disposed) {
                            dispatch({
                                errorCode: 'LoadFailed',
                                generation: effect.generation,
                                isConnectionError: false,
                                type: 'PlaybackResolutionFailed'
                            });
                        }
                    }
                })();
                break;
            }
            case 'PlayerPlay':
                deps.castRuntime.play();
                break;
            case 'PlayerPause':
                deps.castRuntime.pause();
                break;
            case 'PlayerStop':
                activeLoadAbort?.abort();
                activeLoadAbort = null;
                mediaEnricher.cancelPlaybackEnrichments();
                deps.castRuntime.stop();
                break;
            case 'PlayerSeek':
                deps.castRuntime.seek(effect.positionSec);
                break;
            case 'ApplyTextTrack':
                deps.castRuntime.applyTextTrack(
                    effect.trackIndex,
                    resolveTextTrackStyle(effect.appearance)
                );
                break;
            case 'ReportStart':
                deps.castRuntime.sendCustomMessage(
                    LEGACY_CONNECTSDK_NAMESPACE,
                    { data: effect.senderData, type: 'playbackstart' }
                );
                lastTranscoderCheckInMs = nowMs();
                withApiClient((client) => {
                    void ignoreErrors(
                        client.reportPlaybackStart(effect.params)
                    );
                });
                break;
            case 'ReportProgress':
                deps.castRuntime.sendCustomMessage(
                    LEGACY_CONNECTSDK_NAMESPACE,
                    { data: effect.senderData, type: effect.broadcastType }
                );

                if (effect.reportToServer) {
                    withApiClient((client) => {
                        lastTranscoderCheckInMs = nowMs();
                        void ignoreErrors(
                            client.reportPlaybackProgress(effect.params)
                        );
                    });
                }

                break;
            case 'ReportStopped':
                deps.castRuntime.sendCustomMessage(
                    LEGACY_CONNECTSDK_NAMESPACE,
                    { data: effect.senderData, type: 'playbackstop' }
                );
                withApiClient((client) => {
                    void ignoreErrors(
                        client.reportPlaybackStopped(
                            effect.params,
                            undefined,
                            effect.keepalive
                        )
                    );
                });
                break;
            case 'StopActiveEncodings':
                withApiClient((client) => {
                    void ignoreErrors(
                        client.stopActiveEncodings(
                            effect.playSessionId,
                            undefined,
                            effect.keepalive
                        )
                    );
                });
                break;
            case 'BroadcastBus':
                deps.castRuntime.sendCustomMessage(
                    effect.message.type === 'preferenceschange'
                        ? TINKERNORTH_CUSTOM_NAMESPACE
                        : LEGACY_CONNECTSDK_NAMESPACE,
                    effect.message
                );
                break;
            case 'StartBackdropRotation':
                overlayResolver.startWaitingBackdropRotation();
                break;
            case 'StopBackdropRotation':
                overlayResolver.stopBackdropRotation();
                break;
            case 'StartTranscoderPing':
                startTranscoderPing(effect.playSessionId);
                break;
            case 'StopTranscoderPing':
                stopTranscoderPingTimer();
                break;
        }
    }

    /**
     * Dispatch an event through the pure FSM reducer, sync timers, project UI, and run effects.
     * @param event - ReceiverEvent to apply.
     */
    function dispatch(event: ReceiverEvent): void {
        if (disposed) {
            return;
        }

        const prevState = state;
        const currentNowMs = nowMs();
        const result = reduceReceiver(state, event, currentNowMs);

        state = result.state;

        if (state.phase !== 'buffering') {
            clearStallWatchdog();
        } else if (
            event.type === 'PlayerTimeUpdate' &&
            event.currentMediaTimeSec > prevState.currentMediaTimeSec
        ) {
            clearStallWatchdog();
        } else if (
            event.type === 'PlayerBuffering' ||
            event.type === 'PlaybackStalled'
        ) {
            armStallWatchdog();
        }

        deps.renderer.render(deriveViewModel(state, currentNowMs));

        for (const effect of result.effects) {
            executeEffect(effect);
        }

        if (event.type === 'PlayerTimeUpdate') {
            subtitleRenderer.renderAtTime(event.currentMediaTimeSec);
        }

        const shouldSampleTelemetry =
            (event.type === 'PlayerTimeUpdate' && state.statsVisible) ||
            (state.session.itemId !== null &&
                ((event.type === 'ToggleStatsRequested' &&
                    state.statsVisible) ||
                    event.type === 'PlayerPlaying' ||
                    event.type === 'PlayerPaused'));

        if (shouldSampleTelemetry) {
            const telemetry = deps.castRuntime.getPlaybackTelemetry();

            if (!areTelemetryEqual(state.telemetry, telemetry)) {
                dispatch({
                    telemetry,
                    type: 'TelemetryUpdated'
                });
            }
        }

        if (prevState.phase !== 'idle' && state.phase === 'idle') {
            activeLoadAbort?.abort();
            activeLoadAbort = null;
            mediaEnricher.cancelPlaybackEnrichments();
            overlayResolver.refreshClock();
        }

        if (
            (event.type === 'PreferencesLoaded' ||
                event.type === 'UpdatePreferencesRequested') &&
            prevState.preferences.ambientClock24h !==
                state.preferences.ambientClock24h
        ) {
            overlayResolver.refreshClock();
        }
    }

    /**
     * Bind all Cast listeners, interceptors, and message adapters, start ambient clock, then start CAF.
     */
    function start(): void {
        if (disposed || unbindCast !== null) {
            return;
        }

        deps.renderer.render(deriveViewModel(state, nowMs()));
        overlayResolver.startClock();
        unbindCast = bindCastRuntime({
            castRuntime: deps.castRuntime,
            clientVersion: deps.clientVersion,
            dispatch,
            getState: (): ReceiverState => state,
            nowMs,
            onReady: (): void => {
                refreshCapabilities();
                overlayResolver.startClock();
                deps.renderer.render(deriveViewModel(state, nowMs()));
            },
            onShutdown: (): void => {
                shutdownDispatched = true;
                dispose();
            }
        });
        deps.castRuntime.start();
    }

    /**
     * Dispatch ShutdownRequested once so active transcodes flush with keepalive, then dispose.
     */
    function shutdown(): void {
        if (disposed || shutdownDispatched) {
            return;
        }

        shutdownDispatched = true;
        dispatch({
            currentMediaTimeSec: deps.castRuntime.getCurrentTimeSec(),
            type: 'ShutdownRequested'
        });
        dispose();
    }

    /**
     * Tear down every listener, interceptor, timer, subtitle renderer, and AbortController cleanly and idempotently.
     */
    function dispose(): void {
        if (disposed) {
            return;
        }

        disposed = true;
        activeLoadAbort?.abort();
        activeLoadAbort = null;
        clearStallWatchdog();
        mediaEnricher.dispose();
        overlayResolver.stopAll();
        stopTranscoderPingTimer();
        deps.castRuntime.setAuthHeaderProvider(null);

        if (unbindCast !== null) {
            unbindCast();
            unbindCast = null;
        }

        deps.renderer.dispose();
    }

    return Object.freeze({
        dispatch,
        dispose,
        getState: (): ReceiverState => state,
        shutdown,
        start
    });
}
