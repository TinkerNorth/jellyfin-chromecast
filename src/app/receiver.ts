import {
    probeDeviceCapabilities,
    type DeviceCapabilitiesSnapshot
} from '../cast/capabilityProbe';
import {
    LEGACY_CONNECTSDK_NAMESPACE,
    parseLegacyMessage,
    translateLegacyMessage
} from '../cast/connectSdkAdapter';
import type { CastRuntimePort } from '../cast/types';
import { buildDeviceProfile } from '../domain/deviceProfile';
import {
    resolveBackdropImageUrl,
    resolveLogoImageUrl,
    resolvePrimaryImageUrl
} from '../domain/formatting';
import {
    buildStreamInfo,
    getStreamByIndex,
    normalizeMediaSource,
    secondsToTicks,
    selectOptimalMediaSource
} from '../domain/mediaSource';
import { buildMediaLoadSpec } from '../domain/metadata';
import { reduceReceiver } from '../domain/reducer';
import {
    createInitialState,
    type PlayOptions,
    type ReceiverEffect,
    type ReceiverEvent,
    type ReceiverState
} from '../domain/state';
import {
    resolveSubtitleSwitchAction,
    resolveTextTrackStyle
} from '../domain/subtitles';
import { deriveViewModel } from '../domain/viewModel';
import {
    buildAuthorizationHeader,
    createJellyfinClient,
    type FetchFn,
    type JellyfinClient
} from '../jellyfin/client';
import type { JellyfinItem, PlaybackInfoRequest } from '../jellyfin/types';
import type { DomRenderer } from '../ui/renderer';
import { resolveRequestedItems, resolveShuffleItems } from './itemResolution';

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
    readonly start: () => void;
}

const BITRATE_CACHE_TTL_MS = 600_000;
const BACKDROP_ROTATION_MS = 30_000;
const TRANSCODER_PING_INTERVAL_MS = 1_000;
const TRANSCODER_PING_MIN_GAP_MS = 5_000;

/**
 * Check whether an error originated from an AbortController cancellation.
 * @param error - Unknown caught error.
 * @returns True if aborted.
 */
function isAbortError(error: unknown): boolean {
    return (
        error instanceof Error &&
        (error.name === 'AbortError' || error.message === 'Aborted')
    );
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
 * Read signal.aborted via a function boundary so TypeScript preserves async narrowing.
 * @param signal - AbortSignal to check.
 * @returns True if aborted.
 */
function isAborted(signal?: AbortSignal): boolean {
    return signal?.aborted ?? false;
}

/**
 * Create a fully dependency-injected Cast receiver runtime backed by the pure FSM.
 * @param deps - Injected Cast runtime, DOM renderer, version, clock, and fetch.
 * @returns ReceiverController handle with deterministic dispose().
 */
export function createReceiver(deps: ReceiverDependencies): ReceiverController {
    const nowMs = deps.nowMs ?? ((): number => Date.now());
    const capabilities: DeviceCapabilitiesSnapshot = probeDeviceCapabilities(
        deps.castRuntime.canDisplayType,
        deps.castRuntime.getRawDeviceCapabilities()
    );

    let state: ReceiverState = createInitialState();
    let apiClient: JellyfinClient | null = null;
    let disposed = false;

    const isDisposed = (): boolean => disposed;

    let activeLoadAbort: AbortController | null = null;
    let activeOverlayAbort: AbortController | null = null;
    let backdropTimer: ReturnType<typeof setInterval> | null = null;
    let transcoderPingTimer: ReturnType<typeof setInterval> | null = null;
    let lastTranscoderCheckInMs = 0;

    let cachedBitrate = 0;
    let cachedBitrateAtMs = 0;
    let pendingBitrateProbe: Promise<number> | null = null;

    const cleanups: (() => void)[] = [];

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
     * Cancel and replace the active overlay (details/backdrop) AbortController.
     * @returns Fresh AbortSignal for overlay fetches.
     */
    function resetOverlayAbort(): AbortSignal {
        activeOverlayAbort?.abort();
        activeOverlayAbort = new AbortController();

        return activeOverlayAbort.signal;
    }

    /**
     * Stop the rotating waiting-backdrop interval timer.
     */
    function stopBackdropTimer(): void {
        if (backdropTimer !== null) {
            clearInterval(backdropTimer);
            backdropTimer = null;
        }

        activeOverlayAbort?.abort();
        activeOverlayAbort = null;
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
        const normalizedServer = currentAuth.serverAddress
            .trim()
            .replace(/\/+$/, '');

        apiClient = createJellyfinClient(currentAuth, deps.fetchFn, nowMs);
        deps.castRuntime.setAuthHeaderProvider({
            getAuthorizationHeader: (requestUrl: string): string | null =>
                requestUrl.startsWith(normalizedServer) ? header : null
        });

        return apiClient;
    }

    /**
     * Resolve the effective maximum streaming bitrate respecting sender overrides and device ceiling.
     * @param signal - Optional AbortSignal.
     * @returns Effective bitrate ceiling in bits per second.
     */
    async function resolveMaxBitrate(signal?: AbortSignal): Promise<number> {
        if (state.maxBitrateOverride) {
            return state.maxBitrateOverride;
        }

        const ceiling = capabilities.maxDefaultBitrate;

        if (
            cachedBitrate > 0 &&
            nowMs() - cachedBitrateAtMs < BITRATE_CACHE_TTL_MS
        ) {
            return Math.min(cachedBitrate, ceiling);
        }

        const client = ensureApiClient();

        if (!client) {
            return ceiling;
        }

        pendingBitrateProbe ??= (async (): Promise<number> => {
            try {
                const measured = await client.detectBitrate(signal);

                cachedBitrate = measured;
                cachedBitrateAtMs = nowMs();

                return Math.min(measured, ceiling);
            } catch {
                return ceiling;
            } finally {
                pendingBitrateProbe = null;
            }
        })();

        return pendingBitrateProbe;
    }

    /**
     * Fetch a random PG-13-or-lower library backdrop and dispatch WaitingBackdropLoaded.
     */
    async function fetchWaitingBackdrop(): Promise<void> {
        if (!capabilities.displaySupported) {
            return;
        }

        const client = ensureApiClient();

        if (!client || !state.auth) {
            return;
        }

        const signal = resetOverlayAbort();

        try {
            const response = await client.getItems(
                {
                    imageTypes: ['Backdrop'],
                    includeItemTypes: ['Movie', 'Series'],
                    limit: 1,
                    maxOfficialRating: 'PG-13',
                    recursive: true,
                    sortBy: ['Random']
                },
                signal
            );
            const candidate = response.Items?.[0] ?? null;
            const rawUrl = resolveBackdropImageUrl(
                candidate,
                state.auth.serverAddress
            );
            const preloaded = await deps.renderer.preloadImage(rawUrl, signal);

            if (signal.aborted || disposed) {
                return;
            }

            dispatch({
                backdrop: Object.freeze({
                    imageUrl: preloaded,
                    title: candidate?.Name ?? ''
                }),
                type: 'WaitingBackdropLoaded'
            });
        } catch {
            return;
        }
    }

    /**
     * Start rotating random waiting backdrops every 30s.
     */
    function startBackdropRotation(): void {
        if (!capabilities.displaySupported || !state.auth) {
            return;
        }

        stopBackdropTimer();
        backdropTimer = setInterval(() => {
            void fetchWaitingBackdrop();
        }, BACKDROP_ROTATION_MS);
        void fetchWaitingBackdrop();
    }

    /**
     * Start periodic transcoder keepalive pings for paused/active transcodes.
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
     * Fetch full item metadata, PlaybackInfo, and optional LiveStream, then dispatch PlaybackReady.
     * @param generation - Single-flight load generation.
     * @param item - Target item (stub or full).
     * @param options - Playback options.
     * @param skipItemLookup - True when full item metadata is already loaded.
     */
    async function runPlaybackResolution(
        generation: number,
        item: JellyfinItem,
        options: PlayOptions,
        skipItemLookup: boolean
    ): Promise<void> {
        const client = ensureApiClient();

        if (!client || !state.auth || !item.Id) {
            return;
        }

        const signal = resetLoadAbort();

        try {
            const fullItem = skipItemLookup
                ? item
                : await client.getItem(item.Id, signal);

            if (isAborted(signal) || state.loadGeneration !== generation) {
                return;
            }

            const maxBitrate = await resolveMaxBitrate(signal);

            if (isAborted(signal) || state.loadGeneration !== generation) {
                return;
            }

            const deviceProfile = buildDeviceProfile(capabilities, maxBitrate);
            const playbackRequest: PlaybackInfoRequest = {
                ...(options.audioStreamIndex != null
                    ? { AudioStreamIndex: options.audioStreamIndex }
                    : {}),
                DeviceProfile: deviceProfile,
                ...(options.forceTranscode
                    ? { EnableDirectPlay: false, EnableDirectStream: false }
                    : {}),
                ...(options.liveStreamId
                    ? { LiveStreamId: options.liveStreamId }
                    : {}),
                MaxStreamingBitrate: maxBitrate,
                ...(options.mediaSourceId
                    ? { MediaSourceId: options.mediaSourceId }
                    : {}),
                StartTimeTicks: options.startPositionTicks ?? 0,
                ...(options.subtitleStreamIndex != null
                    ? { SubtitleStreamIndex: options.subtitleStreamIndex }
                    : {})
            };

            const playbackInfo = await client.getPlaybackInfo(
                fullItem.Id ?? item.Id,
                playbackRequest,
                signal
            );

            if (isAborted(signal) || state.loadGeneration !== generation) {
                return;
            }

            if (playbackInfo.ErrorCode) {
                dispatch({
                    errorCode: playbackInfo.ErrorCode,
                    generation,
                    isConnectionError: false,
                    type: 'PlaybackResolutionFailed'
                });

                return;
            }

            const chosenSource = selectOptimalMediaSource(
                playbackInfo.MediaSources ?? []
            );

            if (!chosenSource || !playbackInfo.PlaySessionId) {
                dispatch({
                    errorCode: 'NoCompatibleStream',
                    generation,
                    isConnectionError: false,
                    type: 'PlaybackResolutionFailed'
                });

                return;
            }

            let playableSource = chosenSource;

            if (chosenSource.RequiresOpening) {
                const liveRes = await client.openLiveStream(
                    {
                        AudioStreamIndex: null,
                        DeviceProfile: deviceProfile,
                        ItemId: fullItem.Id,
                        MaxStreamingBitrate: maxBitrate,
                        OpenToken: chosenSource.OpenToken,
                        PlaySessionId: playbackInfo.PlaySessionId,
                        StartTimeTicks: options.startPositionTicks ?? 0,
                        SubtitleStreamIndex: null
                    },
                    signal
                );

                if (isAborted(signal) || state.loadGeneration !== generation) {
                    return;
                }

                if (liveRes.MediaSource) {
                    playableSource = normalizeMediaSource(liveRes.MediaSource);
                }
            }

            const streamInfo = buildStreamInfo(
                fullItem,
                playableSource,
                options.startPositionTicks ?? null,
                state.auth.serverAddress,
                state.auth.accessToken
            );
            const loadSpec = buildMediaLoadSpec(
                playbackInfo.PlaySessionId,
                fullItem,
                streamInfo,
                state.auth.serverAddress
            );

            dispatch({
                currentMediaTimeSec: deps.castRuntime.getCurrentTimeSec(),
                generation,
                item: fullItem,
                loadSpec,
                mediaSource: playableSource,
                type: 'PlaybackReady'
            });
        } catch (error) {
            if (isAbortError(error) || state.loadGeneration !== generation) {
                return;
            }

            dispatch({
                errorCode: 'ConnectionFailed',
                generation,
                isConnectionError: true,
                type: 'PlaybackResolutionFailed'
            });
        }
    }

    /**
     * Resolve DisplayContent item metadata and preload artwork with abort support.
     * @param itemId - Jellyfin item identifier.
     */
    async function runDetailsResolution(itemId: string): Promise<void> {
        if (!capabilities.displaySupported) {
            return;
        }

        const client = ensureApiClient();

        if (!client || !state.auth) {
            return;
        }

        stopBackdropTimer();

        const signal = resetOverlayAbort();

        try {
            const item = await client.getItem(itemId, signal);

            if (isAborted(signal) || isDisposed()) {
                return;
            }

            const serverAddress = state.auth.serverAddress;
            const [backdropUrl, posterUrl, logoUrl] = await Promise.all([
                deps.renderer.preloadImage(
                    resolveBackdropImageUrl(item, serverAddress),
                    signal
                ),
                deps.renderer.preloadImage(
                    resolvePrimaryImageUrl(item, serverAddress),
                    signal
                ),
                deps.renderer.preloadImage(
                    resolveLogoImageUrl(item, serverAddress),
                    signal
                )
            ]);

            if (isAborted(signal) || isDisposed()) {
                return;
            }

            dispatch({
                details: Object.freeze({
                    backdropUrl,
                    item,
                    logoUrl,
                    posterUrl
                }),
                type: 'DetailsLoaded'
            });
        } catch {
            return;
        }
    }

    /**
     * Execute a single side effect produced by the pure reducer.
     * @param effect - ReceiverEffect to execute.
     */
    function executeEffect(effect: ReceiverEffect): void {
        const client = ensureApiClient();

        switch (effect.type) {
            case 'ReportCapabilities': {
                if (!client) {
                    return;
                }

                void (async (): Promise<void> => {
                    try {
                        const bitrate = await resolveMaxBitrate();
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
                break;
            }
            case 'ResolvePlayItems': {
                if (!client) {
                    return;
                }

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
                            dispatch({ items, type: 'QueueItemsAppended' });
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
                break;
            }
            case 'ResolveShuffle': {
                if (!client) {
                    return;
                }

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
                break;
            }
            case 'ResolveInstantMix': {
                if (!client) {
                    return;
                }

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
                break;
            }
            case 'ResolvePlayback': {
                void runPlaybackResolution(
                    effect.generation,
                    effect.item,
                    effect.options,
                    effect.skipItemLookup
                );
                break;
            }
            case 'ResolveDetails': {
                void runDetailsResolution(effect.itemId);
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

                if (client) {
                    void ignoreErrors(
                        client.reportPlaybackStart(effect.params)
                    );
                }

                break;
            case 'ReportProgress':
                deps.castRuntime.sendCustomMessage(
                    LEGACY_CONNECTSDK_NAMESPACE,
                    { data: effect.senderData, type: effect.broadcastType }
                );

                if (effect.reportToServer && client) {
                    lastTranscoderCheckInMs = nowMs();
                    void ignoreErrors(
                        client.reportPlaybackProgress(effect.params)
                    );
                }

                break;
            case 'ReportStopped':
                deps.castRuntime.sendCustomMessage(
                    LEGACY_CONNECTSDK_NAMESPACE,
                    { data: effect.senderData, type: 'playbackstop' }
                );

                if (client) {
                    void ignoreErrors(
                        client.reportPlaybackStopped(effect.params)
                    );
                }

                break;
            case 'StopActiveEncodings':
                if (client) {
                    void ignoreErrors(
                        client.stopActiveEncodings(effect.playSessionId)
                    );
                }

                break;
            case 'BroadcastBus':
                deps.castRuntime.sendCustomMessage(
                    LEGACY_CONNECTSDK_NAMESPACE,
                    effect.message
                );
                break;
            case 'StartBackdropRotation':
                startBackdropRotation();
                break;
            case 'StopBackdropRotation':
                stopBackdropTimer();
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
        deps.renderer.render(deriveViewModel(state));

        cleanups.push(
            deps.castRuntime.subscribeSystemEvents({
                onReady: (): void => {
                    deps.renderer.render(deriveViewModel(state));
                },
                onVolumeChanged: (level: number, muted: boolean): void => {
                    dispatch({
                        currentMediaTimeSec:
                            deps.castRuntime.getCurrentTimeSec(),
                        level,
                        muted,
                        type: 'SystemVolumeChanged'
                    });
                }
            }),
            deps.castRuntime.subscribePlayerEvents({
                onBuffering: (): void => {
                    dispatch({ type: 'PlayerBuffering' });
                },
                onError: (payload): void => {
                    dispatch({ ...payload, type: 'PlayerError' });
                },
                onLoadComplete: (): void => {
                    dispatch({ type: 'PlayerLoadComplete' });
                },
                onMediaFinished: (payload): void => {
                    dispatch({ ...payload, type: 'MediaFinished' });
                },
                onPaused: (currentMediaTimeSec): void => {
                    dispatch({ currentMediaTimeSec, type: 'PlayerPaused' });
                },
                onPlaying: (currentMediaTimeSec): void => {
                    dispatch({ currentMediaTimeSec, type: 'PlayerPlaying' });
                },
                onTimeUpdate: (currentMediaTimeSec): void => {
                    dispatch({
                        currentMediaTimeSec,
                        type: 'PlayerTimeUpdate'
                    });
                }
            }),
            deps.castRuntime.installInterceptors({
                onEditTracksInfo: (activeTrackIds): boolean => {
                    if (!state.session.itemId) {
                        return false;
                    }

                    const targetIndex =
                        activeTrackIds.length > 0 ? activeTrackIds[0] : -1;
                    const mediaStreams =
                        state.session.mediaSource?.MediaStreams ?? [];
                    const currentStream =
                        state.session.subtitleStreamIndex != null
                            ? getStreamByIndex(
                                  mediaStreams,
                                  'Subtitle',
                                  state.session.subtitleStreamIndex
                              )
                            : undefined;
                    const targetStream =
                        targetIndex !== -1
                            ? getStreamByIndex(
                                  mediaStreams,
                                  'Subtitle',
                                  targetIndex
                              )
                            : undefined;
                    const action = resolveSubtitleSwitchAction(
                        currentStream,
                        targetIndex,
                        targetStream
                    );

                    dispatch({
                        currentMediaTimeSec:
                            deps.castRuntime.getCurrentTimeSec(),
                        index: targetIndex,
                        type: 'SetSubtitleStreamIndexRequested'
                    });

                    return action.kind === 'reload-stream';
                },
                onQueueJump: (jump): boolean => {
                    if (jump > 0) {
                        dispatch({ type: 'NextTrackRequested' });

                        return true;
                    }

                    if (jump < 0) {
                        dispatch({ type: 'PreviousTrackRequested' });

                        return true;
                    }

                    return false;
                },
                onSeek: (currentTimeSec): boolean => {
                    if (!state.session.itemId || state.session.canClientSeek) {
                        return false;
                    }

                    dispatch({
                        currentMediaTimeSec:
                            deps.castRuntime.getCurrentTimeSec(),
                        positionTicks: secondsToTicks(currentTimeSec),
                        type: 'SeekRequested'
                    });

                    return true;
                },
                onStop: (): void => {
                    dispatch({ fromNativeCaf: true, type: 'StopRequested' });
                }
            }),
            deps.castRuntime.addCustomMessageListener(
                LEGACY_CONNECTSDK_NAMESPACE,
                (messageEvent): void => {
                    const parsed = parseLegacyMessage(messageEvent.data);

                    if (!parsed) {
                        deps.castRuntime.sendCustomMessage(
                            LEGACY_CONNECTSDK_NAMESPACE,
                            {
                                message:
                                    'Invalid JSON message payload from sender',
                                type: 'error'
                            }
                        );

                        return;
                    }

                    const fallbackId =
                        deps.castRuntime.getPrimarySenderId() ??
                        messageEvent.senderId ??
                        String(nowMs());
                    const translated = translateLegacyMessage(
                        parsed,
                        fallbackId,
                        deps.clientVersion,
                        deps.castRuntime.getCurrentTimeSec()
                    );

                    if (translated.kind === 'error') {
                        deps.castRuntime.sendCustomMessage(
                            LEGACY_CONNECTSDK_NAMESPACE,
                            {
                                message: translated.error,
                                type: 'error'
                            }
                        );

                        return;
                    }

                    for (const event of translated.events) {
                        dispatch(event);
                    }
                }
            )
        );

        deps.castRuntime.start();
    }

    /**
     * Tear down every listener, interceptor, timer, and AbortController cleanly.
     */
    function dispose(): void {
        if (disposed) {
            return;
        }

        disposed = true;
        activeLoadAbort?.abort();
        activeLoadAbort = null;
        stopBackdropTimer();
        stopTranscoderPingTimer();
        deps.castRuntime.setAuthHeaderProvider(null);

        while (cleanups.length > 0) {
            cleanups.pop()?.();
        }

        deps.renderer.dispose();
    }

    return Object.freeze({
        dispatch,
        dispose,
        getState: (): ReceiverState => state,
        start
    });
}
