import {
    LEGACY_CONNECTSDK_NAMESPACE,
    parseLegacyMessage,
    TINKERNORTH_CUSTOM_NAMESPACE,
    translateLegacyMessage,
    translateTinkerNorthMessage
} from '../cast/connectSdkAdapter';
import type {
    CastCustomMessageEvent,
    CastDeviceUiCapabilities,
    CastInterceptorHandlers,
    CastPlayerEventCallbacks,
    CastRuntimePort,
    CastSystemEventCallbacks,
    CastTextTrackInfo
} from '../cast/types';
import { matchesLanguageTag, normalizeLanguageTag } from '../domain/guards';
import { getStreamByIndex, secondsToTicks } from '../domain/mediaSource';
import type { SessionTransferState } from '../domain/metadata';
import { computePositionTicks } from '../domain/reporting';
import type { ReceiverEvent, ReceiverState } from '../domain/state';
import { resolveSubtitleSwitchAction } from '../domain/subtitles';
import type { MediaStream } from '../jellyfin/types';

export interface CastBindingsDependencies {
    readonly castRuntime: CastRuntimePort;
    readonly clientVersion: string;
    readonly dispatch: (event: ReceiverEvent) => void;
    readonly getState: () => ReceiverState;
    readonly nowMs: () => number;
    readonly onDeviceUiCapabilities?: (caps: CastDeviceUiCapabilities) => void;
    readonly onReady: () => void;
    readonly onShutdown: () => void;
}

interface TrackResolutionContext {
    readonly audioSwitched: boolean;
    readonly currentMediaTimeSec: number;
    readonly matchedCafTextTrack: CastTextTrackInfo | undefined;
    readonly mediaStreams: readonly MediaStream[];
    readonly state: ReceiverState;
}

/**
 * Resolve an in-place CAF audio track ID for DirectPlay/DirectStream sessions;
 * always returns undefined for Transcode streams so server-side audio transcodes reload cleanly.
 * @param castRuntime - Active CastRuntimePort.
 * @param state - Current ReceiverState.
 * @param audioStreamIndex - Jellyfin audio stream index.
 * @param language - Optional RFC 5646 audio language tag.
 * @returns Matching CAF audio track ID or undefined.
 */
export function resolveInPlaceAudioTrackId(
    castRuntime: CastRuntimePort,
    state: ReceiverState,
    audioStreamIndex: number,
    language?: string | null
): number | undefined {
    if (state.session.playMethod === 'Transcode') {
        return undefined;
    }

    return castRuntime.findInPlaceAudioTrackId(audioStreamIndex, language);
}

/**
 * Find the first track ID in activeTrackIds matching a Jellyfin MediaStream of the requested type.
 * @param mediaStreams - Active MediaSource streams.
 * @param type - Jellyfin MediaStream Type ('Audio' or 'Subtitle').
 * @param activeTrackIds - CAF activeTrackIds array.
 * @returns Matched track ID and stream pair, or undefined.
 */
function findStreamInTrackIds(
    mediaStreams: readonly MediaStream[],
    type: 'Audio' | 'Subtitle',
    activeTrackIds: readonly number[]
): Readonly<{ id: number; stream: MediaStream }> | undefined {
    for (const id of activeTrackIds) {
        const stream = getStreamByIndex(mediaStreams, type, id);

        if (stream !== undefined) {
            return { id, stream };
        }
    }

    return undefined;
}

/**
 * Find the first Audio MediaStream matching a requested language by exact or primary-subtag match.
 * @param mediaStreams - Active MediaSource streams.
 * @param targetLanguage - Normalized non-empty lowercase language tag.
 * @returns Matching Audio MediaStream with numeric Index, or undefined.
 */
function findAudioStreamByLanguage(
    mediaStreams: readonly MediaStream[],
    targetLanguage: string
): Readonly<{ index: number; stream: MediaStream }> | undefined {
    for (const stream of mediaStreams) {
        if (
            stream.Type !== 'Audio' ||
            stream.Index === null ||
            stream.Index === undefined
        ) {
            continue;
        }

        if (matchesLanguageTag(stream.Language, targetLanguage)) {
            return { index: stream.Index, stream };
        }
    }

    return undefined;
}

/**
 * Find the first CAF text track whose trackId appears in activeTrackIds.
 * @param cafTextTracks - Text tracks exposed by CAF TextTracksManager.
 * @param activeTrackIds - CAF activeTrackIds array.
 * @returns Matched CastTextTrackInfo or undefined.
 */
function findCafTextTrackInIds(
    cafTextTracks: readonly CastTextTrackInfo[],
    activeTrackIds: readonly number[]
): CastTextTrackInfo | undefined {
    for (const id of activeTrackIds) {
        const match = cafTextTracks.find((track) => track.trackId === id);

        if (match !== undefined) {
            return match;
        }
    }

    return undefined;
}

/**
 * Resolve a Shaka-discovered HLS in-band CAF text track back to its Jellyfin HLS Subtitle MediaStream.
 * @param mediaStreams - Active MediaSource streams.
 * @param cafTrack - Active CAF text track discovered from an HLS manifest.
 * @returns Matched Jellyfin stream index and metadata, or undefined when no HLS subtitle streams exist.
 */
function findHlsSubtitleStream(
    mediaStreams: readonly MediaStream[],
    cafTrack: CastTextTrackInfo
): Readonly<{ id: number; stream: MediaStream }> | undefined {
    const hlsStreams = mediaStreams.filter(
        (stream): stream is MediaStream & { readonly Index: number } =>
            stream.Type === 'Subtitle' &&
            stream.DeliveryMethod === 'Hls' &&
            stream.Index !== null &&
            stream.Index !== undefined
    );
    const [firstHls] = hlsStreams;

    if (firstHls === undefined) {
        return undefined;
    }

    const targetLanguage = normalizeLanguageTag(cafTrack.language);

    if (targetLanguage.length > 0) {
        const languageMatch = hlsStreams.find((stream) =>
            matchesLanguageTag(stream.Language, targetLanguage)
        );

        if (languageMatch !== undefined) {
            return { id: languageMatch.Index, stream: languageMatch };
        }
    }

    return { id: firstHls.Index, stream: firstHls };
}

/**
 * Handle the CAF EDIT_AUDIO_TRACKS interceptor by matching an RFC 5646 language tag.
 * @param deps - Cast bindings dependencies.
 * @param language - Requested RFC 5646 audio language tag.
 * @returns True when a matching audio stream switch was dispatched.
 */
function handleEditAudioTracks(
    deps: CastBindingsDependencies,
    language?: string
): boolean {
    const state = deps.getState();
    const targetLanguage = normalizeLanguageTag(language);

    if (state.session.itemId === null || targetLanguage.length === 0) {
        return false;
    }

    const mediaStreams = state.session.mediaSource?.MediaStreams ?? [];
    const matched = findAudioStreamByLanguage(mediaStreams, targetLanguage);

    if (matched === undefined) {
        return false;
    }

    const inPlaceTrackId = resolveInPlaceAudioTrackId(
        deps.castRuntime,
        state,
        matched.index,
        matched.stream.Language
    );

    deps.dispatch({
        currentMediaTimeSec: deps.castRuntime.getCurrentTimeSec(),
        index: matched.index,
        ...(inPlaceTrackId !== undefined ? { inPlaceTrackId } : {}),
        type: 'SetAudioStreamIndexRequested'
    });

    return true;
}

/**
 * Dispatch an audio track change when activeTrackIds selects a different audio stream.
 * @param deps - Cast bindings dependencies.
 * @param state - Current ReceiverState.
 * @param mediaStreams - Active MediaSource streams.
 * @param audioCandidateIds - Active track IDs excluding CAF text track IDs.
 * @param currentMediaTimeSec - Current media playback time in seconds.
 * @returns Whether an audio switch occurred and whether it requires a stream reload.
 */
function applyAudioTrackSelection(
    deps: CastBindingsDependencies,
    state: ReceiverState,
    mediaStreams: readonly MediaStream[],
    audioCandidateIds: readonly number[],
    currentMediaTimeSec: number
): Readonly<{ audioNeedsReload: boolean; audioSwitched: boolean }> {
    const requestedAudio = findStreamInTrackIds(
        mediaStreams,
        'Audio',
        audioCandidateIds
    );

    if (
        requestedAudio === undefined ||
        requestedAudio.id === state.session.audioStreamIndex
    ) {
        return { audioNeedsReload: false, audioSwitched: false };
    }

    const inPlaceTrackId = resolveInPlaceAudioTrackId(
        deps.castRuntime,
        state,
        requestedAudio.id,
        requestedAudio.stream.Language
    );

    deps.dispatch({
        currentMediaTimeSec,
        index: requestedAudio.id,
        ...(inPlaceTrackId !== undefined ? { inPlaceTrackId } : {}),
        type: 'SetAudioStreamIndexRequested'
    });

    return {
        audioNeedsReload: inPlaceTrackId === undefined,
        audioSwitched: true
    };
}

/**
 * Dispatch subtitle selection changes from CAF EDIT_TRACKS_INFO and determine whether CAF must intercept the track request.
 * @param deps - Cast bindings dependencies.
 * @param ctx - Active track resolution context.
 * @param activeTrackIds - Requested CAF active track IDs.
 * @returns True when subtitle switching requires stream reload or client canvas rendering.
 */
function applySubtitleTrackSelection(
    deps: CastBindingsDependencies,
    ctx: TrackResolutionContext,
    activeTrackIds: readonly number[]
): boolean {
    const requestedSubtitle =
        findStreamInTrackIds(ctx.mediaStreams, 'Subtitle', activeTrackIds) ??
        (ctx.matchedCafTextTrack !== undefined
            ? findHlsSubtitleStream(ctx.mediaStreams, ctx.matchedCafTextTrack)
            : undefined);
    const targetIndex = requestedSubtitle?.id ?? -1;
    const currentSubtitleIndex = ctx.state.session.subtitleStreamIndex ?? -1;
    const subtitleChanged = targetIndex !== currentSubtitleIndex;

    if (ctx.audioSwitched && !subtitleChanged) {
        return false;
    }

    const currentStream =
        currentSubtitleIndex !== -1
            ? getStreamByIndex(
                  ctx.mediaStreams,
                  'Subtitle',
                  currentSubtitleIndex
              )
            : undefined;
    const action = resolveSubtitleSwitchAction(
        currentStream,
        targetIndex,
        requestedSubtitle?.stream,
        ctx.state.auth?.serverAddress ?? ''
    );

    deps.dispatch({
        currentMediaTimeSec: ctx.currentMediaTimeSec,
        index: targetIndex,
        type: 'SetSubtitleStreamIndexRequested'
    });

    return action.kind === 'reload-stream' || action.kind === 'apply-client';
}

/**
 * Handle the CAF EDIT_TRACKS_INFO interceptor for audio and subtitle switches.
 * @param deps - Cast bindings dependencies.
 * @param activeTrackIds - CAF activeTrackIds list.
 * @returns True when CAF default track activation should be suppressed.
 */
function handleEditTracksInfo(
    deps: CastBindingsDependencies,
    activeTrackIds: readonly number[]
): boolean {
    const state = deps.getState();

    if (state.session.itemId === null) {
        return false;
    }

    const currentMediaTimeSec = deps.castRuntime.getCurrentTimeSec();
    const mediaStreams = state.session.mediaSource?.MediaStreams ?? [];
    const cafTextTracks = deps.castRuntime.getTextTracks?.() ?? [];
    const matchedCafTextTrack = findCafTextTrackInIds(
        cafTextTracks,
        activeTrackIds
    );
    const audioCandidateIds =
        cafTextTracks.length > 0
            ? activeTrackIds.filter(
                  (id) => !cafTextTracks.some((track) => track.trackId === id)
              )
            : activeTrackIds;
    const { audioNeedsReload, audioSwitched } = applyAudioTrackSelection(
        deps,
        state,
        mediaStreams,
        audioCandidateIds,
        currentMediaTimeSec
    );
    const subtitleNeedsIntercept = applySubtitleTrackSelection(
        deps,
        {
            audioSwitched,
            currentMediaTimeSec,
            matchedCafTextTrack,
            mediaStreams,
            state
        },
        activeTrackIds
    );

    return audioNeedsReload || subtitleNeedsIntercept;
}

/**
 * Handle CAF SEEK interception for client-seekable vs server-seekable streams.
 * @param deps - Cast bindings dependencies.
 * @param currentTimeSec - Target seek position in seconds.
 * @returns True when the seek requires server reload and native CAF seek should be suppressed.
 */
function handleSeekInterceptor(
    deps: CastBindingsDependencies,
    currentTimeSec: number
): boolean {
    const state = deps.getState();

    if (state.session.itemId === null) {
        return false;
    }

    if (state.session.canClientSeek) {
        deps.dispatch({
            positionSec: currentTimeSec,
            type: 'NativeSeekPerformed'
        });

        return false;
    }

    deps.dispatch({
        currentMediaTimeSec: deps.castRuntime.getCurrentTimeSec(),
        positionTicks: secondsToTicks(currentTimeSec),
        type: 'SeekRequested'
    });

    return true;
}

/**
 * Serialize active session state for Cast STREAM_TRANSFER handoff.
 * @param deps - Cast bindings dependencies.
 * @returns Frozen SessionTransferState, or null when unauthenticated or queue is empty.
 */
function handleStoreSession(
    deps: CastBindingsDependencies
): SessionTransferState | null {
    const state = deps.getState();

    if (state.auth === null || state.queue.items.length === 0) {
        return null;
    }

    return Object.freeze({
        auth: state.auth,
        currentIndex: state.queue.currentIndex,
        playbackRate: state.playbackRate,
        preferences: state.preferences,
        queueItems: state.queue.items,
        repeatMode: state.repeatMode,
        startPositionTicks: computePositionTicks(
            state.session,
            deps.castRuntime.getCurrentTimeSec()
        )
    });
}

/**
 * Build CAF system lifecycle callbacks (READY, sender connect/disconnect, SHUTDOWN, volume).
 * @param deps - Cast bindings dependencies.
 * @param unbind - Cleanup callback invoked before onShutdown.
 * @returns CastSystemEventCallbacks object.
 */
function buildSystemEventCallbacks(
    deps: CastBindingsDependencies,
    unbind: () => void
): CastSystemEventCallbacks {
    return {
        onReady: (): void => {
            deps.dispatch({
                stage: 'checking_tv',
                type: 'BootStageChanged'
            });

            const uiCaps = deps.castRuntime.getDeviceUiCapabilities?.();

            if (uiCaps !== undefined) {
                deps.onDeviceUiCapabilities?.(uiCaps);
            }

            const senderCount =
                deps.castRuntime.getConnectedSenderCount?.() ?? 0;

            if (senderCount > 0) {
                deps.dispatch({
                    senderCount,
                    type: 'SenderConnected'
                });
            }

            deps.onReady();
            deps.dispatch({
                stage: 'ready',
                type: 'BootStageChanged'
            });
        },
        onSenderConnected: (senderCount: number): void => {
            deps.dispatch({
                senderCount,
                type: 'SenderConnected'
            });
        },
        onSenderDisconnected: (senderCount: number): void => {
            deps.dispatch({
                senderCount,
                type: 'SenderDisconnected'
            });
        },
        onShutdown: (): void => {
            deps.dispatch({
                currentMediaTimeSec: deps.castRuntime.getCurrentTimeSec(),
                type: 'ShutdownRequested'
            });
            unbind();
            deps.onShutdown();
        },
        onVolumeChanged: (level: number, muted: boolean): void => {
            deps.dispatch({
                currentMediaTimeSec: deps.castRuntime.getCurrentTimeSec(),
                level,
                muted,
                type: 'SystemVolumeChanged'
            });
        }
    };
}

/**
 * Build CAF player lifecycle callbacks forwarding playback events into the FSM dispatcher.
 * @param deps - Cast bindings dependencies.
 * @returns CastPlayerEventCallbacks object.
 */
function buildPlayerEventCallbacks(
    deps: CastBindingsDependencies
): CastPlayerEventCallbacks {
    return {
        onBuffering: (): void => {
            deps.dispatch({ type: 'PlayerBuffering' });
        },
        onError: (payload): void => {
            deps.dispatch({ ...payload, type: 'PlayerError' });
        },
        onLoadComplete: (): void => {
            deps.dispatch({ type: 'PlayerLoadComplete' });
        },
        onMediaFinished: (payload): void => {
            deps.dispatch({ ...payload, type: 'MediaFinished' });
        },
        onPaused: (currentMediaTimeSec): void => {
            deps.dispatch({ currentMediaTimeSec, type: 'PlayerPaused' });
        },
        onPlaying: (currentMediaTimeSec): void => {
            deps.dispatch({ currentMediaTimeSec, type: 'PlayerPlaying' });
        },
        onRateChange: (playbackRate, currentMediaTimeSec): void => {
            deps.dispatch({
                currentMediaTimeSec,
                playbackRate,
                type: 'PlayerRateChanged'
            });
        },
        onTimeUpdate: (currentMediaTimeSec): void => {
            deps.dispatch({
                currentMediaTimeSec,
                type: 'PlayerTimeUpdate'
            });
        }
    };
}

/**
 * Build CAF PlayerManager interceptor callbacks.
 * @param deps - Cast bindings dependencies.
 * @returns CastInterceptorHandlers object.
 */
function buildInterceptorHandlers(
    deps: CastBindingsDependencies
): CastInterceptorHandlers {
    return {
        onEditAudioTracks: (language): boolean =>
            handleEditAudioTracks(deps, language),
        onEditTracksInfo: (activeTrackIds): boolean =>
            handleEditTracksInfo(deps, activeTrackIds),
        onQueueJump: (jump): boolean => {
            if (jump > 0) {
                deps.dispatch({ type: 'NextTrackRequested' });

                return true;
            }

            if (jump < 0) {
                deps.dispatch({ type: 'PreviousTrackRequested' });

                return true;
            }

            return false;
        },
        onResumeSession: (transferState): boolean => {
            deps.dispatch({
                transferState,
                type: 'ResumeSessionRequested'
            });

            return true;
        },
        onSeek: (currentTimeSec): boolean =>
            handleSeekInterceptor(deps, currentTimeSec),
        onSetPlaybackRate: (playbackRate): boolean => {
            deps.dispatch({
                fromNativeCaf: true,
                playbackRate,
                type: 'SetPlaybackRateRequested'
            });

            return false;
        },
        onStop: (): void => {
            deps.dispatch({ fromNativeCaf: true, type: 'StopRequested' });
        },
        onStoreSession: (): SessionTransferState | null =>
            handleStoreSession(deps)
    };
}

/**
 * Parse and dispatch an incoming ConnectSDK legacy namespace custom message.
 * @param deps - Cast bindings dependencies.
 * @param messageEvent - Incoming CastCustomMessageEvent payload.
 */
function handleLegacyCustomMessage(
    deps: CastBindingsDependencies,
    messageEvent: CastCustomMessageEvent
): void {
    const parsed = parseLegacyMessage(messageEvent.data);

    if (parsed === null) {
        deps.castRuntime.sendCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            message: 'Invalid JSON message payload from sender',
            type: 'error'
        });

        return;
    }

    const primaryId = deps.castRuntime.getPrimarySenderId();
    const senderId = messageEvent.senderId ?? primaryId;
    const fallbackId = primaryId ?? senderId ?? String(deps.nowMs());
    const translated = translateLegacyMessage(
        parsed,
        fallbackId,
        deps.clientVersion,
        deps.castRuntime.getCurrentTimeSec()
    );

    if (translated.kind === 'error') {
        deps.castRuntime.sendCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            message: translated.error,
            type: 'error'
        });

        return;
    }

    for (const event of translated.events) {
        if (event.type === 'Authenticate') {
            deps.dispatch(
                Object.freeze({
                    ...event,
                    receiverNameMissing:
                        (parsed.receiverName?.trim() ?? '') === '',
                    senderId
                })
            );
        } else if (event.type === 'SetAudioStreamIndexRequested') {
            const state = deps.getState();
            const audioStream = getStreamByIndex(
                state.session.mediaSource?.MediaStreams ?? [],
                'Audio',
                event.index
            );
            const inPlaceTrackId = resolveInPlaceAudioTrackId(
                deps.castRuntime,
                state,
                event.index,
                audioStream?.Language
            );

            deps.dispatch(
                inPlaceTrackId !== undefined
                    ? Object.freeze({ ...event, inPlaceTrackId })
                    : event
            );
        } else {
            deps.dispatch(event);
        }
    }
}

/**
 * Parse and dispatch an incoming TinkerNorth extension namespace custom message.
 * @param deps - Cast bindings dependencies.
 * @param messageEvent - Incoming CastCustomMessageEvent payload.
 */
function handleTinkerNorthCustomMessage(
    deps: CastBindingsDependencies,
    messageEvent: CastCustomMessageEvent
): void {
    const translated = translateTinkerNorthMessage(
        messageEvent.data,
        deps.castRuntime.getCurrentTimeSec()
    );

    if (translated.kind === 'error') {
        deps.castRuntime.sendCustomMessage(TINKERNORTH_CUSTOM_NAMESPACE, {
            message: translated.error,
            type: 'error'
        });

        return;
    }

    for (const event of translated.events) {
        deps.dispatch(event);
    }
}

/**
 * Bind all Cast system events, player events, CAF interceptors, and ConnectSDK messages.
 * @param deps - Cast runtime port, state accessor, event dispatcher, and lifecycle hooks.
 * @returns Idempotent unbind function removing all listeners and interceptors in LIFO order.
 */
export function bindCastRuntime(deps: CastBindingsDependencies): () => void {
    const cleanups: (() => void)[] = [];
    let unbound = false;

    const unbind = (): void => {
        if (unbound) {
            return;
        }

        unbound = true;

        for (const cleanup of [...cleanups].reverse()) {
            cleanup();
        }

        cleanups.length = 0;
    };

    cleanups.push(
        deps.castRuntime.subscribeSystemEvents(
            buildSystemEventCallbacks(deps, unbind)
        ),
        deps.castRuntime.subscribePlayerEvents(buildPlayerEventCallbacks(deps)),
        deps.castRuntime.installInterceptors(buildInterceptorHandlers(deps)),
        deps.castRuntime.addCustomMessageListener(
            LEGACY_CONNECTSDK_NAMESPACE,
            (messageEvent): void => {
                handleLegacyCustomMessage(deps, messageEvent);
            }
        ),
        deps.castRuntime.addCustomMessageListener(
            TINKERNORTH_CUSTOM_NAMESPACE,
            (messageEvent): void => {
                handleTinkerNorthCustomMessage(deps, messageEvent);
            }
        )
    );

    return unbind;
}
