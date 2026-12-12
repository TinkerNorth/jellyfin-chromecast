import {
    probeDeviceCapabilities,
    type DeviceCapabilitiesSnapshot
} from '../cast/capabilityProbe';
import { LEGACY_CONNECTSDK_NAMESPACE } from '../cast/connectSdkAdapter';
import type { CastRuntimePort } from '../cast/types';
import { buildDeviceProfile } from '../domain/deviceProfile';
import { reduceReceiver } from '../domain/reducer';
import {
    createInitialState,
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
import type { DomRenderer } from '../ui/renderer';
import { bindCastRuntime } from './castBindings';
import { resolveRequestedItems, resolveShuffleItems } from './itemResolution';
import { createOverlayResolver } from './overlayResolver';
import {
    createBitrateResolver,
    isAbortError,
    resolvePlaybackForItem
} from './playbackResolver';

export interface ReceiverDependencies {
    readonly castRuntime: CastRuntimePort;
    readonly clientVersion: string;
    readonly fetchFn?: FetchFn;
    readonly nowMs?: () => number;
    readonly renderer: DomRenderer;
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
 * @param deps - Injected Cast runtime, DOM renderer, version, clock, and fetch.
 * @returns Frozen ReceiverController handle with deterministic shutdown() and dispose().
 */
export function createReceiver(deps: ReceiverDependencies): ReceiverController {
    const nowMs = deps.nowMs ?? ((): number => Date.now());
    const capabilities: DeviceCapabilitiesSnapshot = probeDeviceCapabilities(
        deps.castRuntime.canDisplayType,
        deps.castRuntime.getRawDeviceCapabilities()
    );
    const bitrateResolver = createBitrateResolver(
        capabilities.maxDefaultBitrate,
        nowMs
    );

    let state: ReceiverState = createInitialState();
    let apiClient: JellyfinClient | null = null;
    let disposed = false;
    let shutdownDispatched = false;
    let activeLoadAbort: AbortController | null = null;
    let transcoderPingTimer: ReturnType<typeof setInterval> | null = null;
    let lastTranscoderCheckInMs = 0;
    let unbindCast: (() => void) | null = null;

    const overlayResolver = createOverlayResolver({
        dispatch: (event): void => {
            dispatch(event);
        },
        displaySupported: capabilities.displaySupported,
        getClient: (): JellyfinClient | null => ensureApiClient(),
        isDisposed: (): boolean => disposed,
        preloadImage: deps.renderer.preloadImage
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
            case 'ReportCapabilities': {
                withApiClient((client) => {
                    void (async (): Promise<void> => {
                        try {
                            const bitrate = await bitrateResolver.resolve({
                                allowRefresh: state.session.itemId === null,
                                client,
                                maxBitrateOverride: state.maxBitrateOverride
                            });

                            if (disposed) {
                                return;
                            }

                            const deviceProfile = buildDeviceProfile(
                                capabilities,
                                bitrate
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
                                    errorCode: 'ItemResolutionFailed',
                                    generation: effect.generation,
                                    isConnectionError: false,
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
                                    errorCode: 'ShuffleFailed',
                                    generation: effect.generation,
                                    isConnectionError: false,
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
                                    errorCode: 'InstantMixFailed',
                                    generation: effect.generation,
                                    isConnectionError: false,
                                    type: 'PlaybackResolutionFailed'
                                });
                            }
                        }
                    })();
                });
                break;
            }
            case 'ResolvePlayback': {
                withApiClient((client) => {
                    const signal = resetLoadAbort();

                    void (async (): Promise<void> => {
                        const resolvedEvent = await resolvePlaybackForItem({
                            allowBitrateRefresh: state.session.itemId === null,
                            bitrateResolver,
                            capabilities,
                            client,
                            generation: effect.generation,
                            getCurrentTimeSec: (): number =>
                                deps.castRuntime.getCurrentTimeSec(),
                            isCurrentGeneration: (): boolean =>
                                !disposed &&
                                state.loadGeneration === effect.generation,
                            item: effect.item,
                            maxBitrateOverride: state.maxBitrateOverride,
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
                    LEGACY_CONNECTSDK_NAMESPACE,
                    effect.message
                );
                break;
            case 'StartBackdropRotation':
                overlayResolver.startWaitingBackdropRotation();
                break;
            case 'StopBackdropRotation':
                overlayResolver.stopAll();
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
     * Dispatch an event through the pure FSM reducer, project UI, and run effects.
     * @param event - ReceiverEvent to apply.
     */
    function dispatch(event: ReceiverEvent): void {
        if (disposed) {
            return;
        }

        const result = reduceReceiver(state, event, nowMs());

        state = result.state;
        deps.renderer.render(deriveViewModel(state));

        for (const effect of result.effects) {
            executeEffect(effect);
        }
    }

    /**
     * Bind all Cast listeners, interceptors, and ConnectSDK message adapter, then start CAF.
     */
    function start(): void {
        if (disposed || unbindCast !== null) {
            return;
        }

        deps.renderer.render(deriveViewModel(state));
        unbindCast = bindCastRuntime({
            castRuntime: deps.castRuntime,
            clientVersion: deps.clientVersion,
            dispatch,
            getState: (): ReceiverState => state,
            nowMs,
            onReady: (): void => {
                deps.renderer.render(deriveViewModel(state));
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
     * Tear down every listener, interceptor, timer, and AbortController cleanly and idempotently.
     */
    function dispose(): void {
        if (disposed) {
            return;
        }

        disposed = true;
        activeLoadAbort?.abort();
        activeLoadAbort = null;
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
