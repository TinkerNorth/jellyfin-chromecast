import {
    advanceQueue,
    createEmptyQueue,
    createQueue,
    getCurrentQueueItem,
    getNextQueueItem
} from '../queue';
import {
    computePositionTicks,
    createEmptySession,
    createPlaybackSession,
    evaluateProgressThrottle,
    patchPlaybackSession
} from '../reporting';
import type { ReceiverEffect, ReceiverEvent, ReceiverState } from '../state';
import {
    beginStreamReload,
    buildProgressPair,
    buildReloadOptions,
    type ReduceResult,
    transition
} from './helpers';

/**
 * Populate the playback queue from resolved items and kick off PlaybackInfo resolution for the start item.
 * @param state - Current ReceiverState.
 * @param event - Incoming PlayItemsResolved event.
 * @returns Frozen ReduceResult.
 */
export function handlePlayItemsResolved(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'PlayItemsResolved' }>
): ReduceResult {
    if (event.generation !== state.loadGeneration) {
        return transition(state);
    }

    const nextQueue = createQueue(event.items, event.options.startIndex ?? 0);
    const firstItem = getCurrentQueueItem(nextQueue);

    if (!firstItem) {
        return transition({
            ...state,
            pendingItem: null,
            phase: state.session.itemId ? 'playing' : 'idle'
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

/**
 * Commit a newly resolved MediaLoadSpec, closing any superseded session/transcode before loading on CAF.
 * @param state - Current ReceiverState.
 * @param event - Incoming PlaybackReady event.
 * @returns Frozen ReduceResult.
 */
export function handlePlaybackReady(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'PlaybackReady' }>
): ReduceResult {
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
            effects.push(
                { type: 'StopTranscoderPing' },
                {
                    playSessionId: prev.playSessionId,
                    type: 'StopActiveEncodings'
                }
            );
        }
    } else if (
        wasChangingStream &&
        prev.playMethod === 'Transcode' &&
        prev.playSessionId
    ) {
        effects.push(
            { type: 'StopTranscoderPing' },
            {
                playSessionId: prev.playSessionId,
                type: 'StopActiveEncodings'
            }
        );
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

/**
 * Handle failed item or PlaybackInfo resolution for the active load generation.
 * @param state - Current ReceiverState.
 * @param event - Incoming PlaybackResolutionFailed event.
 * @returns Frozen ReduceResult.
 */
export function handlePlaybackResolutionFailed(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'PlaybackResolutionFailed' }>
): ReduceResult {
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

/**
 * Apply initial subtitle track selection and appearance once CAF finishes loading media.
 * @param state - Current ReceiverState.
 * @returns Frozen ReduceResult.
 */
export function handlePlayerLoadComplete(state: ReceiverState): ReduceResult {
    return transition(state, [
        {
            appearance: state.subtitleAppearance,
            trackIndex: state.session.subtitleStreamIndex,
            type: 'ApplyTextTrack'
        }
    ]);
}

/**
 * Transition playback phase to buffering.
 * @param state - Current ReceiverState.
 * @returns Frozen ReduceResult.
 */
export function handlePlayerBuffering(state: ReceiverState): ReduceResult {
    return transition({
        ...state,
        phase: 'buffering'
    });
}

/**
 * Transition to playing, emitting ReportStart (and transcoder ping) once or playstatechange on resume.
 * @param state - Current ReceiverState.
 * @param event - Incoming PlayerPlaying event.
 * @returns Frozen ReduceResult.
 */
export function handlePlayerPlaying(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'PlayerPlaying' }>
): ReduceResult {
    const effects: ReceiverEffect[] = [{ type: 'StopBackdropRotation' }];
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

/**
 * Transition to paused and report playstatechange when an active stream is not mid-switch.
 * @param state - Current ReceiverState.
 * @param event - Incoming PlayerPaused event.
 * @returns Frozen ReduceResult.
 */
export function handlePlayerPaused(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'PlayerPaused' }>
): ReduceResult {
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

/**
 * Throttle sender (1s) and server (5s) progress reports during active playback.
 * @param state - Current ReceiverState.
 * @param event - Incoming PlayerTimeUpdate event.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
export function handlePlayerTimeUpdate(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'PlayerTimeUpdate' }>,
    nowMs: number
): ReduceResult {
    if (state.session.isChangingStream || !state.session.itemId) {
        return transition(state);
    }

    const decision = evaluateProgressThrottle(state.progressThrottle, nowMs);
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

/**
 * Handle player errors with one-shot forced transcode fallback for direct play/stream failures.
 * @param state - Current ReceiverState.
 * @param event - Incoming PlayerError event.
 * @returns Frozen ReduceResult.
 */
export function handlePlayerError(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'PlayerError' }>
): ReduceResult {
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
            buildReloadOptions(session, {
                forceTranscode: true,
                startPositionTicks: positionTicks
            }),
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

/**
 * Handle CAF MediaFinished events, filtering stale/interrupted loads and advancing the queue on END_OF_STREAM.
 * @param state - Current ReceiverState.
 * @param event - Incoming MediaFinished event.
 * @returns Frozen ReduceResult.
 */
export function handleMediaFinished(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'MediaFinished' }>
): ReduceResult {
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
