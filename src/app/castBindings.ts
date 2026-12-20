import {
    LEGACY_CONNECTSDK_NAMESPACE,
    parseLegacyMessage,
    TINKERNORTH_CUSTOM_NAMESPACE,
    translateLegacyMessage,
    translateTinkerNorthMessage
} from '../cast/connectSdkAdapter';
import type {
    CastDeviceUiCapabilities,
    CastRuntimePort,
    CastTextTrackInfo
} from '../cast/types';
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
    readonly isPlayerEventSuppressed?: () => boolean;
    readonly nowMs: () => number;
    readonly onDeviceUiCapabilities?: (caps: CastDeviceUiCapabilities) => void;
    readonly onReady: () => void;
    readonly onShutdown: () => void;
}

/**
 * Normalize an RFC 5646 language tag for case-insensitive matching.
 * @param language - Candidate language tag.
 * @returns Lowercase hyphenated language tag or empty string.
 */
function normalizeLanguageTag(language: string | null | undefined): string {
    return language ? language.trim().toLowerCase().replace(/_/g, '-') : '';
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

        if (stream) {
            return { id, stream };
        }
    }

    return undefined;
}

/**
 * Compare a stream language tag against a normalized RFC 5646 target language tag.
 * @param streamLanguage - Candidate stream language tag.
 * @param targetLanguage - Normalized non-empty lowercase target language tag.
 * @returns True when tags match exactly or by hyphen-delimited RFC 5646 prefix.
 */
function matchesLanguageTag(
    streamLanguage: string | null | undefined,
    targetLanguage: string
): boolean {
    const normalized = normalizeLanguageTag(streamLanguage);

    if (!normalized) {
        return false;
    }

    return (
        normalized === targetLanguage ||
        normalized.startsWith(`${targetLanguage}-`) ||
        targetLanguage.startsWith(`${normalized}-`)
    );
}

/**
 * Find the first Audio MediaStream matching a requested language by exact or prefix match.
 * @param mediaStreams - Active MediaSource streams.
 * @param targetLanguage - Normalized non-empty lowercase language tag.
 * @returns Matching Audio MediaStream with numeric Index, or undefined.
 */
function findAudioStreamByLanguage(
    mediaStreams: readonly MediaStream[],
    targetLanguage: string
): Readonly<{ index: number; stream: MediaStream }> | undefined {
    for (const stream of mediaStreams) {
        if (stream.Type !== 'Audio' || stream.Index == null) {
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

        if (match) {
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
            stream.Index != null
    );
    const [firstHls] = hlsStreams;

    if (!firstHls) {
        return undefined;
    }

    const targetLanguage = normalizeLanguageTag(cafTrack.language);

    if (targetLanguage) {
        const languageMatch = hlsStreams.find((stream) =>
            matchesLanguageTag(stream.Language, targetLanguage)
        );

        if (languageMatch) {
            return { id: languageMatch.Index, stream: languageMatch };
        }
    }

    return { id: firstHls.Index, stream: firstHls };
}

/**
 * Bind all Cast system events, player events, CAF interceptors, and ConnectSDK messages.
 * @param deps - Cast runtime port, state accessor, event dispatcher, and lifecycle hooks.
 * @returns Idempotent unbind function removing all listeners and interceptors in LIFO order.
 */
export function bindCastRuntime(deps: CastBindingsDependencies): () => void {
    const cleanups: (() => void)[] = [];
    let unbound = false;

    /**
     * Unsubscribe every registered Cast listener and interceptor once.
     */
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

    /**
     * Dispatch a CAF player lifecycle event unless suppressed (for example while stopping a prior stream during HLS resume pre-warm).
     * @param event - Incoming CAF player ReceiverEvent.
     */
    const dispatchPlayerEvent = (event: ReceiverEvent): void => {
        if (deps.isPlayerEventSuppressed?.()) {
            return;
        }

        deps.dispatch(event);
    };

    cleanups.push(
        deps.castRuntime.subscribeSystemEvents({
            onReady: (): void => {
                deps.dispatch({
                    stage: 'checking_tv',
                    type: 'BootStageChanged'
                });

                const uiCaps = deps.castRuntime.getDeviceUiCapabilities?.();

                if (uiCaps) {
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
        }),
        deps.castRuntime.subscribePlayerEvents({
            onBuffering: (): void => {
                dispatchPlayerEvent({ type: 'PlayerBuffering' });
            },
            onError: (payload): void => {
                dispatchPlayerEvent({ ...payload, type: 'PlayerError' });
            },
            onLoadComplete: (): void => {
                dispatchPlayerEvent({ type: 'PlayerLoadComplete' });
            },
            onMediaFinished: (payload): void => {
                dispatchPlayerEvent({ ...payload, type: 'MediaFinished' });
            },
            onPaused: (currentMediaTimeSec): void => {
                dispatchPlayerEvent({
                    currentMediaTimeSec,
                    type: 'PlayerPaused'
                });
            },
            onPlaying: (currentMediaTimeSec): void => {
                dispatchPlayerEvent({
                    currentMediaTimeSec,
                    type: 'PlayerPlaying'
                });
            },
            onRateChange: (playbackRate, currentMediaTimeSec): void => {
                dispatchPlayerEvent({
                    currentMediaTimeSec,
                    playbackRate,
                    type: 'PlayerRateChanged'
                });
            },
            onTimeUpdate: (currentMediaTimeSec): void => {
                dispatchPlayerEvent({
                    currentMediaTimeSec,
                    type: 'PlayerTimeUpdate'
                });
            }
        }),
        deps.castRuntime.installInterceptors({
            onEditAudioTracks: (language): boolean => {
                const state = deps.getState();
                const targetLanguage = normalizeLanguageTag(language);

                if (!state.session.itemId || !targetLanguage) {
                    return false;
                }

                const mediaStreams =
                    state.session.mediaSource?.MediaStreams ?? [];
                const matched = findAudioStreamByLanguage(
                    mediaStreams,
                    targetLanguage
                );

                if (!matched) {
                    return false;
                }

                const inPlaceTrackId =
                    state.session.playMethod !== 'Transcode'
                        ? deps.castRuntime.findInPlaceAudioTrackId(
                              matched.index,
                              matched.stream.Language
                          )
                        : undefined;

                deps.dispatch({
                    currentMediaTimeSec: deps.castRuntime.getCurrentTimeSec(),
                    index: matched.index,
                    ...(inPlaceTrackId !== undefined ? { inPlaceTrackId } : {}),
                    type: 'SetAudioStreamIndexRequested'
                });

                return true;
            },
            onEditTracksInfo: (activeTrackIds): boolean => {
                const state = deps.getState();

                if (!state.session.itemId) {
                    return false;
                }

                const currentMediaTimeSec =
                    deps.castRuntime.getCurrentTimeSec();
                const mediaStreams =
                    state.session.mediaSource?.MediaStreams ?? [];
                const cafTextTracks = deps.castRuntime.getTextTracks?.() ?? [];
                const matchedCafTextTrack = findCafTextTrackInIds(
                    cafTextTracks,
                    activeTrackIds
                );
                const audioCandidateIds =
                    cafTextTracks.length > 0
                        ? activeTrackIds.filter(
                              (id) =>
                                  !cafTextTracks.some(
                                      (track) => track.trackId === id
                                  )
                          )
                        : activeTrackIds;
                const requestedAudio = findStreamInTrackIds(
                    mediaStreams,
                    'Audio',
                    audioCandidateIds
                );
                let audioNeedsReload = false;
                let audioSwitched = false;

                if (
                    requestedAudio &&
                    requestedAudio.id !== state.session.audioStreamIndex
                ) {
                    const inPlaceTrackId =
                        state.session.playMethod !== 'Transcode'
                            ? deps.castRuntime.findInPlaceAudioTrackId(
                                  requestedAudio.id,
                                  requestedAudio.stream.Language
                              )
                            : undefined;

                    audioSwitched = true;
                    audioNeedsReload = inPlaceTrackId === undefined;
                    deps.dispatch({
                        currentMediaTimeSec,
                        index: requestedAudio.id,
                        ...(inPlaceTrackId !== undefined
                            ? { inPlaceTrackId }
                            : {}),
                        type: 'SetAudioStreamIndexRequested'
                    });
                }

                const requestedSubtitle =
                    findStreamInTrackIds(
                        mediaStreams,
                        'Subtitle',
                        activeTrackIds
                    ) ??
                    (matchedCafTextTrack
                        ? findHlsSubtitleStream(
                              mediaStreams,
                              matchedCafTextTrack
                          )
                        : undefined);
                const targetIndex = requestedSubtitle?.id ?? -1;
                const currentSubtitleIndex =
                    state.session.subtitleStreamIndex ?? -1;
                const subtitleChanged = targetIndex !== currentSubtitleIndex;
                let subtitleNeedsIntercept = false;

                if (!audioSwitched || subtitleChanged) {
                    const currentStream =
                        currentSubtitleIndex !== -1
                            ? getStreamByIndex(
                                  mediaStreams,
                                  'Subtitle',
                                  currentSubtitleIndex
                              )
                            : undefined;
                    const action = resolveSubtitleSwitchAction(
                        currentStream,
                        targetIndex,
                        requestedSubtitle?.stream,
                        state.auth?.serverAddress ?? ''
                    );

                    deps.dispatch({
                        currentMediaTimeSec,
                        index: targetIndex,
                        type: 'SetSubtitleStreamIndexRequested'
                    });
                    subtitleNeedsIntercept =
                        action.kind === 'reload-stream' ||
                        action.kind === 'apply-client';
                }

                return audioNeedsReload || subtitleNeedsIntercept;
            },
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
            onSeek: (currentTimeSec): boolean => {
                const state = deps.getState();

                if (!state.session.itemId) {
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
            },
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
            onStoreSession: (): SessionTransferState | null => {
                const state = deps.getState();

                if (!state.auth || state.queue.items.length === 0) {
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
        }),
        deps.castRuntime.addCustomMessageListener(
            LEGACY_CONNECTSDK_NAMESPACE,
            (messageEvent): void => {
                const parsed = parseLegacyMessage(messageEvent.data);

                if (!parsed) {
                    deps.castRuntime.sendCustomMessage(
                        LEGACY_CONNECTSDK_NAMESPACE,
                        {
                            message: 'Invalid JSON message payload from sender',
                            type: 'error'
                        }
                    );

                    return;
                }

                const fallbackId =
                    deps.castRuntime.getPrimarySenderId() ??
                    messageEvent.senderId ??
                    String(deps.nowMs());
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
                    if (event.type === 'SetAudioStreamIndexRequested') {
                        const state = deps.getState();
                        const audioStream = getStreamByIndex(
                            state.session.mediaSource?.MediaStreams ?? [],
                            'Audio',
                            event.index
                        );
                        const inPlaceTrackId =
                            state.session.playMethod !== 'Transcode'
                                ? deps.castRuntime.findInPlaceAudioTrackId(
                                      event.index,
                                      audioStream?.Language
                                  )
                                : undefined;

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
        ),
        deps.castRuntime.addCustomMessageListener(
            TINKERNORTH_CUSTOM_NAMESPACE,
            (messageEvent): void => {
                const translated = translateTinkerNorthMessage(
                    messageEvent.data,
                    deps.castRuntime.getCurrentTimeSec()
                );

                if (translated.kind === 'error') {
                    deps.castRuntime.sendCustomMessage(
                        TINKERNORTH_CUSTOM_NAMESPACE,
                        {
                            message: translated.error,
                            type: 'error'
                        }
                    );

                    return;
                }

                for (const event of translated.events) {
                    deps.dispatch(event);
                }
            }
        )
    );

    return unbind;
}
