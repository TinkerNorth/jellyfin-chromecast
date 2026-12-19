import { getStreamByIndex, ticksToSeconds } from '../mediaSource';
import {
    advanceQueue,
    createEmptyQueue,
    enqueueItems,
    retreatQueue
} from '../queue';
import { computePositionTicks, patchPlaybackSession } from '../reporting';
import { evaluateMediaSegments, formatSegmentSkipLabel } from '../segments';
import type { ReceiverEffect, ReceiverEvent, ReceiverState } from '../state';
import { resolveSubtitleSwitchAction } from '../subtitles';
import { resolveTrickplayPreview } from '../trickplay';
import {
    beginQueueStep,
    beginStreamReload,
    buildProgressPair,
    buildReloadOptions,
    commitPlaybackLoad,
    createClearedPlaybackFields,
    type ReduceResult,
    transition
} from './helpers';

const SEGMENT_TOAST_DURATION_MS = 3_500;
const TRICKPLAY_VISIBLE_DURATION_MS = 3_000;

/**
 * Handle PlayNow, PlayNext, and PlayLast requests from senders.
 * @param state - Current ReceiverState.
 * @param event - Incoming PlayRequested event.
 * @returns Frozen ReduceResult.
 */
export function handlePlayRequested(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'PlayRequested' }>
): ReduceResult {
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
            errorBanner: null,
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

/**
 * Initiate shuffle item resolution for the requested item.
 * @param state - Current ReceiverState.
 * @param event - Incoming ShuffleRequested event.
 * @returns Frozen ReduceResult.
 */
export function handleShuffleRequested(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'ShuffleRequested' }>
): ReduceResult {
    const generation = state.loadGeneration + 1;

    return transition(
        {
            ...state,
            errorBanner: null,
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

/**
 * Initiate instant-mix resolution for the requested seed item.
 * @param state - Current ReceiverState.
 * @param event - Incoming InstantMixRequested event.
 * @returns Frozen ReduceResult.
 */
export function handleInstantMixRequested(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'InstantMixRequested' }>
): ReduceResult {
    const generation = state.loadGeneration + 1;

    return transition(
        {
            ...state,
            errorBanner: null,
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

/**
 * Stop active playback and invalidate in-flight loads, preserving session metadata for CAF's subsequent MediaFinished.
 * @param state - Current ReceiverState.
 * @param event - Incoming StopRequested event.
 * @returns Frozen ReduceResult.
 */
export function handleStopRequested(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'StopRequested' }>
): ReduceResult {
    const effects: ReceiverEffect[] = [
        { type: 'StopTranscoderPing' },
        { type: 'ClearClientSubtitle' },
        { type: 'ClearTrickplayCache' }
    ];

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
            ...createClearedPlaybackFields(),
            loadGeneration: state.loadGeneration + 1,
            overlayIntent: 'waiting',
            pendingItem: null,
            phase: 'idle',
            queue: createEmptyQueue()
        },
        effects
    );
}

/**
 * Advance the playback queue to the next item, using a prefetched MediaLoadSpec instantly when available.
 * @param state - Current ReceiverState.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
export function handleNextTrackRequested(
    state: ReceiverState,
    nowMs: number
): ReduceResult {
    const step = advanceQueue(state.queue, state.repeatMode);
    const prefetched = state.prefetchedNext;

    if (step.item?.Id && prefetched?.itemId === step.item.Id) {
        const generation = state.loadGeneration + 1;

        return commitPlaybackLoad(
            {
                ...state,
                loadGeneration: generation,
                queue: step.queue
            },
            {
                currentMediaTimeSec: state.currentMediaTimeSec,
                generation,
                item: prefetched.item,
                loadSpec: prefetched.loadSpec,
                mediaSource: prefetched.mediaSource
            },
            nowMs,
            [{ type: 'StopBackdropRotation' }]
        );
    }

    return beginQueueStep(state, step);
}

/**
 * Retreat the playback queue to the previous item when available.
 * @param state - Current ReceiverState.
 * @returns Frozen ReduceResult.
 */
export function handlePreviousTrackRequested(
    state: ReceiverState
): ReduceResult {
    return beginQueueStep(state, retreatQueue(state.queue));
}

/**
 * Append resolved items to the active playback queue.
 * @param state - Current ReceiverState.
 * @param event - Incoming QueueItemsAppended event.
 * @returns Frozen ReduceResult.
 */
export function handleQueueItemsAppended(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'QueueItemsAppended' }>
): ReduceResult {
    return transition({
        ...state,
        queue: enqueueItems(state.queue, event.items)
    });
}

/**
 * Seek directly on the player when client-seekable, or reload the server-transcoded stream, showing Trickplay preview.
 * @param state - Current ReceiverState.
 * @param event - Incoming SeekRequested event.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
export function handleSeekRequested(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'SeekRequested' }>,
    nowMs: number
): ReduceResult {
    if (!state.session.itemId) {
        return transition(state);
    }

    const targetTicks = Math.max(0, event.positionTicks);
    const positionSec = ticksToSeconds(targetTicks);
    const preview = resolveTrickplayPreview(
        state.session.item,
        state.session.mediaSourceId,
        positionSec,
        state.auth?.serverAddress ?? ''
    );
    const nextTrickplayBlobUrl =
        preview && state.trickplayPreview?.url === preview.url
            ? state.trickplayBlobUrl
            : null;
    const nextState: ReceiverState = {
        ...state,
        trickplayBlobUrl: nextTrickplayBlobUrl,
        trickplayPreview: preview,
        trickplayVisibleUntilMs: preview
            ? nowMs + TRICKPLAY_VISIBLE_DURATION_MS
            : 0
    };
    const trickplayEffects: readonly ReceiverEffect[] = preview
        ? [{ type: 'FetchTrickplayTile', url: preview.url }]
        : [];

    if (state.session.canClientSeek) {
        const { params, senderData } = buildProgressPair(
            nextState,
            positionSec
        );

        return transition(nextState, [
            {
                positionSec,
                type: 'PlayerSeek'
            },
            {
                broadcastType: 'playbackprogress',
                params,
                reportToServer: true,
                senderData,
                type: 'ReportProgress'
            },
            ...trickplayEffects
        ]);
    }

    const reload = beginStreamReload(
        nextState,
        buildReloadOptions(state.session, {
            startPositionTicks: targetTicks
        })
    );

    return preview
        ? transition(reload.state, [...reload.effects, ...trickplayEffects])
        : reload;
}

/**
 * Switch the active audio stream by reloading the current item at the active playback position.
 * @param state - Current ReceiverState.
 * @param event - Incoming SetAudioStreamIndexRequested event.
 * @returns Frozen ReduceResult.
 */
export function handleSetAudioStreamIndexRequested(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'SetAudioStreamIndexRequested' }>
): ReduceResult {
    const positionTicks = computePositionTicks(
        state.session,
        event.currentMediaTimeSec
    );

    return beginStreamReload(
        state,
        buildReloadOptions(state.session, {
            audioStreamIndex: event.index,
            startPositionTicks: positionTicks
        })
    );
}

/**
 * Switch subtitle tracks in-place for external VTT or client-rendered PGS/ASS tracks, or reload for burned-in streams.
 * @param state - Current ReceiverState.
 * @param event - Incoming SetSubtitleStreamIndexRequested event.
 * @returns Frozen ReduceResult.
 */
export function handleSetSubtitleStreamIndexRequested(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'SetSubtitleStreamIndexRequested' }>
): ReduceResult {
    if (!state.session.itemId) {
        return transition(state);
    }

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
        event.index != null && event.index !== -1
            ? getStreamByIndex(mediaStreams, 'Subtitle', event.index)
            : undefined;
    const action = resolveSubtitleSwitchAction(
        currentStream,
        event.index,
        targetStream,
        state.auth?.serverAddress ?? ''
    );

    switch (action.kind) {
        case 'noop':
            return transition(state);
        case 'disable':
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
                    },
                    { type: 'ClearClientSubtitle' }
                ]
            );
        case 'apply-vtt':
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
                    },
                    { type: 'ClearClientSubtitle' }
                ]
            );
        case 'apply-client':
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
                        trackIndex: null,
                        type: 'ApplyTextTrack'
                    },
                    {
                        format: action.format,
                        type: 'LoadClientSubtitle',
                        url: action.url
                    }
                ]
            );
        case 'reload-stream': {
            const positionTicks = computePositionTicks(
                state.session,
                event.currentMediaTimeSec
            );

            return beginStreamReload(
                state,
                buildReloadOptions(state.session, {
                    startPositionTicks: positionTicks,
                    subtitleStreamIndex: action.targetIndex
                }),
                false,
                [{ type: 'ClearClientSubtitle' }]
            );
        }
    }
}

/**
 * Skip the currently active skippable media segment (Intro, Recap, Commercial, Preview) on user demand.
 * @param state - Current ReceiverState.
 * @param event - Incoming SkipActiveSegmentRequested event.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
export function handleSkipActiveSegmentRequested(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'SkipActiveSegmentRequested' }>,
    nowMs: number
): ReduceResult {
    if (!state.session.itemId || state.segments.length === 0) {
        return transition(state);
    }

    const effectiveTimeSec = ticksToSeconds(
        computePositionTicks(state.session, event.currentMediaTimeSec)
    );
    const durationSec =
        state.session.runtimeTicks > 0
            ? ticksToSeconds(state.session.runtimeTicks)
            : 0;
    const evaluation = evaluateMediaSegments(
        state.segments,
        state.skippedSegmentIds,
        effectiveTimeSec,
        durationSec,
        state.preferences
    );
    const target = evaluation.skippableSegment;

    if (!target) {
        return transition(state);
    }

    const skippedSegmentIds = state.skippedSegmentIds.includes(target.id)
        ? state.skippedSegmentIds
        : Object.freeze([...state.skippedSegmentIds, target.id]);

    return transition(
        {
            ...state,
            segmentToast: Object.freeze({
                expiresAtMs: nowMs + SEGMENT_TOAST_DURATION_MS,
                label: formatSegmentSkipLabel(target.type)
            }),
            skippedSegmentIds
        },
        [
            {
                positionSec: target.endSec,
                type: 'PlayerSeek'
            }
        ]
    );
}

/**
 * Update the queue repeat mode and broadcast the change to senders (and server when playing).
 * @param state - Current ReceiverState.
 * @param event - Incoming SetRepeatModeRequested event.
 * @returns Frozen ReduceResult.
 */
export function handleSetRepeatModeRequested(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'SetRepeatModeRequested' }>
): ReduceResult {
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

/**
 * Toggle between play and pause commands based on the current phase.
 * @param state - Current ReceiverState.
 * @returns Frozen ReduceResult.
 */
export function handlePlayPauseRequested(state: ReceiverState): ReduceResult {
    return transition(state, [
        {
            type: state.phase === 'paused' ? 'PlayerPlay' : 'PlayerPause'
        }
    ]);
}

/**
 * Emit a PlayerPause effect.
 * @param state - Current ReceiverState.
 * @returns Frozen ReduceResult.
 */
export function handlePauseRequested(state: ReceiverState): ReduceResult {
    return transition(state, [{ type: 'PlayerPause' }]);
}

/**
 * Emit a PlayerPlay effect.
 * @param state - Current ReceiverState.
 * @returns Frozen ReduceResult.
 */
export function handleUnpauseRequested(state: ReceiverState): ReduceResult {
    return transition(state, [{ type: 'PlayerPlay' }]);
}
