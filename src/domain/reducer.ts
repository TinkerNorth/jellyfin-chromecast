import { getStreamByIndex, ticksToSeconds } from './mediaSource';
import {
    advanceQueue,
    createEmptyQueue,
    createQueue,
    enqueueItems,
    getCurrentQueueItem,
    getNextQueueItem,
    retreatQueue
} from './queue';
import {
    buildReportingParams,
    buildSenderReportingData,
    computePositionTicks,
    createEmptySession,
    createPlaybackSession,
    evaluateProgressThrottle,
    patchPlaybackSession
} from './reporting';
import type {
    PlayOptions,
    ReceiverEffect,
    ReceiverEvent,
    ReceiverState
} from './state';
import { resolveSubtitleSwitchAction } from './subtitles';

export interface ReduceResult {
    readonly effects: readonly ReceiverEffect[];
    readonly state: ReceiverState;
}

/**
 * Freeze and return a ReduceResult pair.
 * @param state - Next immutable ReceiverState.
 * @param effects - Side effects to execute.
 * @returns Frozen ReduceResult.
 */
function transition(
    state: ReceiverState,
    effects: readonly ReceiverEffect[] = []
): ReduceResult {
    return Object.freeze({
        effects: Object.freeze(effects),
        state: Object.freeze(state)
    });
}

/**
 * Resolve the MediaType of the next queued item when playNextItemBool is active.
 * @param state - Current ReceiverState.
 * @returns Next item MediaType or undefined.
 */
function resolveNextMediaType(state: ReceiverState): string | undefined {
    if (!state.session.playNextItemBool) {
        return undefined;
    }

    return (
        getNextQueueItem(state.queue, state.repeatMode)?.item.MediaType ??
        undefined
    );
}

/**
 * Build both server and sender reporting structures for the current state and time.
 * @param state - Current ReceiverState.
 * @param mediaTimeSec - Current player media time in seconds.
 * @returns Server params and sender reporting payload.
 */
function buildProgressPair(
    state: ReceiverState,
    mediaTimeSec: number
): Readonly<{
    params: ReturnType<typeof buildReportingParams>;
    senderData: ReturnType<typeof buildSenderReportingData>;
}> {
    const params = buildReportingParams(
        state.session,
        mediaTimeSec,
        state.phase === 'paused',
        state.volume,
        state.repeatMode
    );
    const senderData = buildSenderReportingData(
        state.session,
        params,
        resolveNextMediaType(state)
    );

    return Object.freeze({ params, senderData });
}

/**
 * Begin a stream reload for the currently active item (seek, audio/subtitle switch, or fallback).
 * @param state - Current ReceiverState.
 * @param options - Stream reload PlayOptions.
 * @param markFallback - True when triggering one-shot forced transcode fallback.
 * @returns ReduceResult scheduling playback resolution.
 */
function beginStreamReload(
    state: ReceiverState,
    options: PlayOptions,
    markFallback = false
): ReduceResult {
    if (!state.session.item) {
        return transition(state);
    }

    const generation = state.loadGeneration + 1;
    const nextSession = patchPlaybackSession(state.session, {
        hasFallenBackToTranscode:
            markFallback || state.session.hasFallenBackToTranscode,
        isChangingStream: true
    });

    return transition(
        {
            ...state,
            loadGeneration: generation,
            pendingItem: state.session.item,
            phase: 'resolving',
            session: nextSession
        },
        [
            { type: 'StopBackdropRotation' },
            {
                generation,
                item: state.session.item,
                options,
                skipItemLookup: true,
                type: 'ResolvePlayback'
            }
        ]
    );
}

/**
 * Handle subtitle track selection, toggling VTT tracks in-place or reloading burned-in subs.
 * @param state - Current ReceiverState.
 * @param targetIndex - Requested subtitle index, or -1/null to disable.
 * @param currentMediaTimeSec - Current playback position in seconds.
 * @returns ReduceResult.
 */
function handleSubtitleSwitch(
    state: ReceiverState,
    targetIndex: number | null,
    currentMediaTimeSec: number
): ReduceResult {
    const mediaStreams = state.session.mediaSource?.MediaStreams ?? [];
    const currentStream =
        state.session.subtitleStreamIndex != null
            ? getStreamByIndex(
                  mediaStreams,
                  'Subtitle',
                  state.session.subtitleStreamIndex
              )
            : undefined;
    const targetStream =
        targetIndex != null && targetIndex !== -1
            ? getStreamByIndex(mediaStreams, 'Subtitle', targetIndex)
            : undefined;
    const action = resolveSubtitleSwitchAction(
        currentStream,
        targetIndex,
        targetStream
    );

    switch (action.kind) {
        case 'noop':
            return transition(state);
        case 'disable-text-track':
            return transition(
                {
                    ...state,
                    session: patchPlaybackSession(state.session, {
                        subtitleStreamIndex: -1
                    })
                },
                [
                    {
                        appearance: state.subtitleAppearance,
                        trackIndex: null,
                        type: 'ApplyTextTrack'
                    }
                ]
            );
        case 'activate-text-track':
            return transition(
                {
                    ...state,
                    session: patchPlaybackSession(state.session, {
                        subtitleStreamIndex: action.trackIndex
                    })
                },
                [
                    {
                        appearance: state.subtitleAppearance,
                        trackIndex: action.trackIndex,
                        type: 'ApplyTextTrack'
                    }
                ]
            );
        case 'reload-stream': {
            const positionTicks = computePositionTicks(
                state.session,
                currentMediaTimeSec
            );

            return beginStreamReload(state, {
                audioStreamIndex: state.session.audioStreamIndex ?? undefined,
                items: [],
                liveStreamId: state.session.liveStreamId ?? undefined,
                mediaSourceId: state.session.mediaSourceId ?? undefined,
                startPositionTicks: positionTicks,
                subtitleStreamIndex: action.subtitleStreamIndex
            });
        }
    }
}

/**
 * Pure finite-state-machine reducer for the entire Cast receiver lifecycle.
 * @param state - Current immutable ReceiverState.
 * @param event - Incoming ReceiverEvent.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult containing the next state and side effects.
 */
export function reduceReceiver(
    state: ReceiverState,
    event: ReceiverEvent,
    nowMs: number
): ReduceResult {
    switch (event.type) {
        case 'Authenticate': {
            const serverKey = `${event.auth.serverAddress}|${event.auth.accessToken}`;
            const needsCapabilities =
                state.capabilitiesReportedKey !== serverKey;
            const nextState: ReceiverState = {
                ...state,
                auth: event.auth,
                capabilitiesReportedKey: serverKey,
                maxBitrateOverride:
                    event.maxBitrate != null && event.maxBitrate > 0
                        ? event.maxBitrate
                        : state.maxBitrateOverride,
                subtitleAppearance:
                    event.subtitleAppearance ?? state.subtitleAppearance
            };

            return transition(
                nextState,
                needsCapabilities
                    ? [{ serverKey, type: 'ReportCapabilities' }]
                    : []
            );
        }

        case 'PlayRequested': {
            if (event.mode !== 'PlayNow') {
                return transition(state, [
                    {
                        generation: state.loadGeneration,
                        mode: event.mode,
                        options: event.options,
                        type: 'ResolvePlayItems'
                    }
                ]);
            }

            const generation = state.loadGeneration + 1;

            return transition(
                {
                    ...state,
                    loadGeneration: generation,
                    pendingItem: event.options.items[0] ?? null,
                    phase: 'resolving'
                },
                [
                    { type: 'StopBackdropRotation' },
                    {
                        generation,
                        mode: 'PlayNow',
                        options: event.options,
                        type: 'ResolvePlayItems'
                    }
                ]
            );
        }

        case 'ShuffleRequested': {
            const generation = state.loadGeneration + 1;

            return transition(
                {
                    ...state,
                    loadGeneration: generation,
                    pendingItem: event.item,
                    phase: 'resolving'
                },
                [
                    { type: 'StopBackdropRotation' },
                    {
                        generation,
                        item: event.item,
                        options: event.options,
                        type: 'ResolveShuffle'
                    }
                ]
            );
        }

        case 'InstantMixRequested': {
            const generation = state.loadGeneration + 1;

            return transition(
                {
                    ...state,
                    loadGeneration: generation,
                    pendingItem: event.item,
                    phase: 'resolving'
                },
                [
                    { type: 'StopBackdropRotation' },
                    {
                        generation,
                        item: event.item,
                        options: event.options,
                        type: 'ResolveInstantMix'
                    }
                ]
            );
        }

        case 'PlayItemsResolved': {
            if (event.generation !== state.loadGeneration) {
                return transition(state);
            }

            if (event.items.length === 0) {
                return transition({
                    ...state,
                    pendingItem: null,
                    phase: state.session.itemId ? state.phase : 'idle'
                });
            }

            const nextQueue = createQueue(
                event.items,
                event.options.startIndex ?? 0
            );
            const firstItem = getCurrentQueueItem(nextQueue);

            if (!firstItem) {
                return transition({
                    ...state,
                    pendingItem: null,
                    phase: 'idle',
                    queue: nextQueue
                });
            }

            return transition(
                {
                    ...state,
                    pendingItem: firstItem,
                    phase: 'resolving',
                    queue: nextQueue
                },
                [
                    {
                        generation: event.generation,
                        item: firstItem,
                        options: {
                            ...event.options,
                            items: event.items
                        },
                        skipItemLookup: false,
                        type: 'ResolvePlayback'
                    }
                ]
            );
        }

        case 'PlaybackReady': {
            if (event.generation !== state.loadGeneration) {
                return transition(state);
            }

            const effects: ReceiverEffect[] = [];
            const prev = state.session;
            const wasChangingStream = prev.isChangingStream;

            if (!wasChangingStream && prev.itemId && prev.playSessionId) {
                const { params, senderData } = buildProgressPair(
                    state,
                    event.currentMediaTimeSec
                );

                effects.push({ params, senderData, type: 'ReportStopped' });

                if (prev.playMethod === 'Transcode') {
                    effects.push({
                        playSessionId: prev.playSessionId,
                        type: 'StopActiveEncodings'
                    });
                }
            } else if (
                wasChangingStream &&
                prev.playMethod === 'Transcode' &&
                prev.playSessionId
            ) {
                effects.push({
                    playSessionId: prev.playSessionId,
                    type: 'StopActiveEncodings'
                });
            }

            const nextSession = createPlaybackSession(
                event.loadSpec.customData,
                event.item,
                event.mediaSource,
                wasChangingStream,
                prev.hasFallenBackToTranscode && wasChangingStream
            );

            effects.push({
                generation: event.generation,
                item: event.item,
                loadSpec: event.loadSpec,
                type: 'LoadMediaOnPlayer'
            });

            return transition(
                {
                    ...state,
                    pendingItem: event.item,
                    phase: 'loading',
                    session: nextSession
                },
                effects
            );
        }

        case 'PlaybackResolutionFailed': {
            if (event.generation !== state.loadGeneration) {
                return transition(state);
            }

            const nextSession = patchPlaybackSession(state.session, {
                isChangingStream: false
            });

            return transition(
                {
                    ...state,
                    pendingItem: null,
                    phase: 'idle',
                    session: nextSession
                },
                [
                    {
                        message: event.isConnectionError
                            ? { message: '', type: 'connectionerror' }
                            : {
                                  message: event.errorCode,
                                  type: 'playbackerror'
                              },
                        type: 'BroadcastBus'
                    }
                ]
            );
        }

        case 'PlayerLoadComplete': {
            return transition(state, [
                {
                    appearance: state.subtitleAppearance,
                    trackIndex: state.session.subtitleStreamIndex,
                    type: 'ApplyTextTrack'
                }
            ]);
        }

        case 'PlayerBuffering': {
            return transition({
                ...state,
                phase: 'buffering'
            });
        }

        case 'PlayerPlaying': {
            const effects: ReceiverEffect[] = [
                { type: 'StopBackdropRotation' }
            ];
            const clearedSession = patchPlaybackSession(state.session, {
                isChangingStream: false
            });

            if (!clearedSession.itemId) {
                return transition(
                    {
                        ...state,
                        pendingItem: null,
                        phase: 'playing',
                        session: clearedSession
                    },
                    effects
                );
            }

            const nextStateBase: ReceiverState = {
                ...state,
                pendingItem: null,
                phase: 'playing',
                session: clearedSession.hasReportedStart
                    ? clearedSession
                    : patchPlaybackSession(clearedSession, {
                          hasReportedStart: true
                      })
            };
            const { params, senderData } = buildProgressPair(
                nextStateBase,
                event.currentMediaTimeSec
            );

            if (!clearedSession.hasReportedStart) {
                effects.push({ params, senderData, type: 'ReportStart' });

                if (
                    clearedSession.playMethod === 'Transcode' &&
                    clearedSession.playSessionId
                ) {
                    effects.push({
                        playSessionId: clearedSession.playSessionId,
                        type: 'StartTranscoderPing'
                    });
                }
            } else {
                effects.push({
                    broadcastType: 'playstatechange',
                    params,
                    reportToServer: true,
                    senderData,
                    type: 'ReportProgress'
                });
            }

            return transition(nextStateBase, effects);
        }

        case 'PlayerPaused': {
            const nextState: ReceiverState = {
                ...state,
                phase: 'paused'
            };

            if (state.session.isChangingStream || !state.session.itemId) {
                return transition(nextState);
            }

            const { params, senderData } = buildProgressPair(
                nextState,
                event.currentMediaTimeSec
            );

            return transition(nextState, [
                {
                    broadcastType: 'playstatechange',
                    params,
                    reportToServer: true,
                    senderData,
                    type: 'ReportProgress'
                }
            ]);
        }

        case 'PlayerTimeUpdate': {
            if (state.session.isChangingStream || !state.session.itemId) {
                return transition(state);
            }

            const decision = evaluateProgressThrottle(
                state.progressThrottle,
                nowMs
            );
            const nextState: ReceiverState = {
                ...state,
                progressThrottle: decision.nextState
            };

            if (!decision.reportToSender) {
                return transition(nextState);
            }

            const { params, senderData } = buildProgressPair(
                nextState,
                event.currentMediaTimeSec
            );

            return transition(nextState, [
                {
                    broadcastType: 'playbackprogress',
                    params,
                    reportToServer: decision.reportToServer,
                    senderData,
                    type: 'ReportProgress'
                }
            ]);
        }

        case 'PlayerError': {
            if (event.recoverable) {
                return transition(state);
            }

            const session = state.session;

            if (
                session.item &&
                !session.hasFallenBackToTranscode &&
                session.playMethod !== 'Transcode'
            ) {
                const positionTicks = computePositionTicks(
                    session,
                    event.currentMediaTimeSec
                );

                return beginStreamReload(
                    state,
                    {
                        audioStreamIndex: session.audioStreamIndex ?? undefined,
                        forceTranscode: true,
                        items: [],
                        liveStreamId: session.liveStreamId ?? undefined,
                        mediaSourceId: session.mediaSourceId ?? undefined,
                        startPositionTicks: positionTicks,
                        subtitleStreamIndex:
                            session.subtitleStreamIndex ?? undefined
                    },
                    true
                );
            }

            const effects: ReceiverEffect[] = [{ type: 'StopTranscoderPing' }];

            if (session.playMethod === 'Transcode' && session.playSessionId) {
                effects.push({
                    playSessionId: session.playSessionId,
                    type: 'StopActiveEncodings'
                });
            }

            effects.push({
                message: {
                    message: event.detailedErrorCode ?? 'PlaybackError',
                    type: 'playbackerror'
                },
                type: 'BroadcastBus'
            });

            return transition(
                {
                    ...state,
                    loadGeneration: state.loadGeneration + 1,
                    pendingItem: null,
                    phase: 'idle',
                    session: patchPlaybackSession(session, {
                        isChangingStream: false
                    })
                },
                effects
            );
        }

        case 'MediaFinished': {
            if (state.session.isChangingStream) {
                return transition({
                    ...state,
                    session: patchPlaybackSession(state.session, {
                        isChangingStream: false
                    })
                });
            }

            if (event.endedReason === 'INTERRUPTED') {
                return transition(state);
            }

            if (
                state.phase === 'resolving' ||
                state.phase === 'loading' ||
                state.phase === 'buffering'
            ) {
                return transition(state);
            }

            if (
                event.playSessionId &&
                state.session.playSessionId &&
                event.playSessionId !== state.session.playSessionId
            ) {
                return transition(state);
            }

            const effects: ReceiverEffect[] = [{ type: 'StopTranscoderPing' }];

            if (state.session.itemId && state.session.playSessionId) {
                const { params, senderData } = buildProgressPair(
                    state,
                    event.currentMediaTimeSec
                );

                effects.push({ params, senderData, type: 'ReportStopped' });
            }

            if (event.endedReason === 'END_OF_STREAM') {
                const step = advanceQueue(state.queue, state.repeatMode);

                if (step.item) {
                    const generation = state.loadGeneration + 1;

                    effects.push({
                        generation,
                        item: step.item,
                        options: { items: [] },
                        skipItemLookup: false,
                        type: 'ResolvePlayback'
                    });

                    return transition(
                        {
                            ...state,
                            loadGeneration: generation,
                            pendingItem: step.item,
                            phase: 'resolving',
                            queue: step.queue,
                            session: createEmptySession()
                        },
                        effects
                    );
                }

                effects.push({ type: 'StartBackdropRotation' });

                return transition(
                    {
                        ...state,
                        details: null,
                        overlayIntent: 'waiting',
                        pendingItem: null,
                        phase: 'idle',
                        queue: createEmptyQueue(),
                        session: createEmptySession()
                    },
                    effects
                );
            }

            const hasNext = getNextQueueItem(state.queue, state.repeatMode);

            if (hasNext) {
                return transition(
                    {
                        ...state,
                        phase: 'idle',
                        session: patchPlaybackSession(state.session, {
                            playNextItemBool: true
                        })
                    },
                    effects
                );
            }

            effects.push({ type: 'StartBackdropRotation' });

            return transition(
                {
                    ...state,
                    overlayIntent: 'waiting',
                    pendingItem: null,
                    phase: 'idle',
                    session: patchPlaybackSession(state.session, {
                        playNextItemBool: false
                    })
                },
                effects
            );
        }

        case 'StopRequested': {
            const effects: ReceiverEffect[] = [{ type: 'StopTranscoderPing' }];

            if (
                state.session.playMethod === 'Transcode' &&
                state.session.playSessionId
            ) {
                effects.push({
                    playSessionId: state.session.playSessionId,
                    type: 'StopActiveEncodings'
                });
            }

            if (!event.fromNativeCaf) {
                effects.push({ type: 'PlayerStop' });
            }

            return transition(
                {
                    ...state,
                    loadGeneration: state.loadGeneration + 1,
                    overlayIntent: 'waiting',
                    pendingItem: null,
                    phase: 'idle',
                    queue: createEmptyQueue()
                },
                effects
            );
        }

        case 'NextTrackRequested': {
            const step = advanceQueue(state.queue, state.repeatMode);

            if (!step.item) {
                return transition(state);
            }

            const generation = state.loadGeneration + 1;

            return transition(
                {
                    ...state,
                    loadGeneration: generation,
                    pendingItem: step.item,
                    phase: 'resolving',
                    queue: step.queue
                },
                [
                    { type: 'StopBackdropRotation' },
                    {
                        generation,
                        item: step.item,
                        options: { items: [] },
                        skipItemLookup: false,
                        type: 'ResolvePlayback'
                    }
                ]
            );
        }

        case 'QueueItemsAppended': {
            return transition({
                ...state,
                queue: enqueueItems(state.queue, event.items)
            });
        }

        case 'PreviousTrackRequested': {
            const step = retreatQueue(state.queue);

            if (!step.item) {
                return transition(state);
            }

            const generation = state.loadGeneration + 1;

            return transition(
                {
                    ...state,
                    loadGeneration: generation,
                    pendingItem: step.item,
                    phase: 'resolving',
                    queue: step.queue
                },
                [
                    { type: 'StopBackdropRotation' },
                    {
                        generation,
                        item: step.item,
                        options: { items: [] },
                        skipItemLookup: false,
                        type: 'ResolvePlayback'
                    }
                ]
            );
        }

        case 'SeekRequested': {
            if (!state.session.itemId) {
                return transition(state);
            }

            if (state.session.canClientSeek) {
                const { params, senderData } = buildProgressPair(
                    state,
                    ticksToSeconds(event.positionTicks)
                );

                return transition(state, [
                    {
                        positionSec: ticksToSeconds(event.positionTicks),
                        type: 'PlayerSeek'
                    },
                    {
                        broadcastType: 'playbackprogress',
                        params,
                        reportToServer: true,
                        senderData,
                        type: 'ReportProgress'
                    }
                ]);
            }

            return beginStreamReload(state, {
                audioStreamIndex: state.session.audioStreamIndex ?? undefined,
                items: [],
                liveStreamId: state.session.liveStreamId ?? undefined,
                mediaSourceId: state.session.mediaSourceId ?? undefined,
                startPositionTicks: event.positionTicks,
                subtitleStreamIndex:
                    state.session.subtitleStreamIndex ?? undefined
            });
        }

        case 'SetAudioStreamIndexRequested': {
            const positionTicks = computePositionTicks(
                state.session,
                event.currentMediaTimeSec
            );

            return beginStreamReload(state, {
                audioStreamIndex: event.index,
                items: [],
                liveStreamId: state.session.liveStreamId ?? undefined,
                mediaSourceId: state.session.mediaSourceId ?? undefined,
                startPositionTicks: positionTicks,
                subtitleStreamIndex:
                    state.session.subtitleStreamIndex ?? undefined
            });
        }

        case 'SetSubtitleStreamIndexRequested':
            return handleSubtitleSwitch(
                state,
                event.index,
                event.currentMediaTimeSec
            );

        case 'SetRepeatModeRequested': {
            const nextState: ReceiverState = {
                ...state,
                repeatMode: event.repeatMode
            };
            const { params, senderData } = buildProgressPair(
                nextState,
                event.currentMediaTimeSec
            );

            return transition(nextState, [
                {
                    broadcastType: 'repeatmodechange',
                    params,
                    reportToServer: Boolean(nextState.session.itemId),
                    senderData,
                    type: 'ReportProgress'
                }
            ]);
        }

        case 'PlayPauseRequested': {
            return transition(state, [
                {
                    type:
                        state.phase === 'paused' ? 'PlayerPlay' : 'PlayerPause'
                }
            ]);
        }

        case 'PauseRequested': {
            return transition(state, [{ type: 'PlayerPause' }]);
        }

        case 'UnpauseRequested': {
            return transition(state, [{ type: 'PlayerPlay' }]);
        }

        case 'DisplayContentRequested': {
            if (state.phase !== 'idle') {
                return transition(state);
            }

            return transition(state, [
                { itemId: event.itemId, type: 'ResolveDetails' }
            ]);
        }

        case 'DetailsLoaded': {
            if (state.phase !== 'idle') {
                return transition(state);
            }

            return transition({
                ...state,
                details: event.details,
                overlayIntent: 'details'
            });
        }

        case 'WaitingBackdropLoaded': {
            return transition({
                ...state,
                waitingBackdrop: event.backdrop
            });
        }

        case 'IdentifyRequested': {
            if (state.phase === 'idle') {
                return transition(
                    {
                        ...state,
                        overlayIntent: 'waiting'
                    },
                    [{ type: 'StartBackdropRotation' }]
                );
            }

            if (state.phase === 'playing' || state.phase === 'paused') {
                const { params, senderData } = buildProgressPair(
                    state,
                    event.currentMediaTimeSec
                );

                return transition(state, [
                    {
                        broadcastType: 'playstatechange',
                        params,
                        reportToServer: false,
                        senderData,
                        type: 'ReportProgress'
                    }
                ]);
            }

            return transition(state);
        }

        case 'SystemVolumeChanged': {
            const nextState: ReceiverState = {
                ...state,
                volume: Object.freeze({
                    level: event.level,
                    muted: event.muted
                })
            };

            if (!nextState.auth) {
                return transition(nextState);
            }

            const { params, senderData } = buildProgressPair(
                nextState,
                event.currentMediaTimeSec
            );

            return transition(nextState, [
                {
                    broadcastType: 'volumechange',
                    params,
                    reportToServer: Boolean(nextState.session.itemId),
                    senderData,
                    type: 'ReportProgress'
                }
            ]);
        }

        case 'ToggleStatsRequested': {
            return transition({
                ...state,
                statsVisible: !state.statsVisible
            });
        }

        case 'UnsupportedCommand': {
            return transition(state, [
                {
                    message: {
                        message: `Unsupported command: ${event.command}`,
                        type: 'error'
                    },
                    type: 'BroadcastBus'
                }
            ]);
        }
    }
}
