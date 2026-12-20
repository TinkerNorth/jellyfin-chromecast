import type { ChapterInfo } from '../../jellyfin/types';
import {
    getStreamByIndex,
    secondsToTicks,
    ticksToSeconds
} from '../mediaSource';
import {
    advanceQueue,
    createEmptyQueue,
    enqueueItems,
    getCurrentQueueItem,
    getNextQueueItem,
    insertNextItems,
    jumpToQueueIndex,
    removeQueueItem,
    reorderQueueItem,
    retreatQueue,
    shuffleRemainingQueue
} from '../queue';
import { computePositionTicks, patchPlaybackSession } from '../reporting';
import { evaluateMediaSegments, formatSegmentSkipLabel } from '../segments';
import type { ReceiverEffect, ReceiverEvent, ReceiverState } from '../state';
import { resolveSubtitleSwitchAction } from '../subtitles';
import { resolveTrickplayPreview } from '../trickplay';
import {
    beginQueueStep,
    beginStreamReload,
    buildFontAttachmentEffect,
    buildProgressPair,
    buildReloadOptions,
    clampPlaybackRate,
    commitPlaybackLoad,
    createClearedPlaybackFields,
    maybeCloseLiveStreamEffect,
    type ReduceResult,
    transition
} from './helpers';

const PREVIOUS_CHAPTER_RESTART_THRESHOLD_TICKS = secondsToTicks(3);
const SEGMENT_TOAST_DURATION_MS = 3_500;
const TRICKPLAY_VISIBLE_DURATION_MS = 3_000;

/**
 * Compute updated Trickplay preview state and tile-fetch effect for a target seek position.
 * @param state - Current ReceiverState.
 * @param positionSec - Target seek position in seconds.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Updated ReceiverState fragment and optional FetchTrickplayTile effects.
 */
function resolveSeekTrickplayUpdate(
    state: ReceiverState,
    positionSec: number,
    nowMs: number
): Readonly<{
    nextState: ReceiverState;
    trickplayEffects: readonly ReceiverEffect[];
}> {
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

    return { nextState, trickplayEffects };
}

/**
 * Extract valid, unique, non-negative chapter start timestamps sorted in ascending order.
 * @param chapters - Optional Jellyfin ChapterInfo list.
 * @returns Sorted unique list of chapter StartPositionTicks values.
 */
function extractSortedChapterStarts(
    chapters: readonly ChapterInfo[] | null | undefined
): readonly number[] {
    if (!chapters || chapters.length === 0) {
        return [];
    }

    const uniqueStarts = new Set<number>();

    for (const chapter of chapters) {
        const start = chapter.StartPositionTicks;

        if (typeof start === 'number' && Number.isFinite(start) && start >= 0) {
            uniqueStarts.add(start);
        }
    }

    return [...uniqueStarts].sort((a, b) => a - b);
}

/**
 * Seek directly on CAF when client-seekable, or reload the server-transcoded stream at targetTicks.
 * @param state - Current ReceiverState.
 * @param targetTicks - Target playback position in Jellyfin ticks.
 * @returns Frozen ReduceResult.
 */
function seekOrReloadTicks(
    state: ReceiverState,
    targetTicks: number
): ReduceResult {
    const positionSec = ticksToSeconds(targetTicks);

    if (state.session.canClientSeek) {
        const { params, senderData } = buildProgressPair(state, positionSec);

        return transition(state, [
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
            }
        ]);
    }

    return beginStreamReload(
        state,
        buildReloadOptions(state.session, {
            startPositionTicks: targetTicks
        })
    );
}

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
        { type: 'ClearFontAttachments' },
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

    const closeLive = maybeCloseLiveStreamEffect(state.session.liveStreamId);

    if (closeLive) {
        effects.push(closeLive);
    }

    if (!event.fromNativeCaf) {
        effects.push({ type: 'PlayerStop' });
    }

    const nextSession = patchPlaybackSession(state.session, {
        isChangingStream: false,
        ...(closeLive ? { liveStreamId: null } : {})
    });

    return transition(
        {
            ...state,
            ...createClearedPlaybackFields(),
            loadGeneration: state.loadGeneration + 1,
            overlayIntent: 'waiting',
            pendingItem: null,
            phase: 'idle',
            queue: createEmptyQueue(),
            session: nextSession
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
 * Retreat the playback queue to the previous item when available, honoring RepeatAll wrap-around.
 * @param state - Current ReceiverState.
 * @returns Frozen ReduceResult.
 */
export function handlePreviousTrackRequested(
    state: ReceiverState
): ReduceResult {
    return beginQueueStep(state, retreatQueue(state.queue, state.repeatMode));
}

/**
 * Append resolved PlayLast items to the end of the active playback queue and sync CAF queue metadata.
 * @param state - Current ReceiverState.
 * @param event - Incoming QueueItemsAppended event.
 * @returns Frozen ReduceResult.
 */
export function handleQueueItemsAppended(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'QueueItemsAppended' }>
): ReduceResult {
    const nextQueue = enqueueItems(state.queue, event.items);

    if (nextQueue === state.queue) {
        return transition(state);
    }

    return transition(
        {
            ...state,
            prefetchedNext: null,
            queue: nextQueue
        },
        [
            {
                currentIndex: nextQueue.currentIndex,
                items: nextQueue.items,
                type: 'SyncCastQueue'
            }
        ]
    );
}

/**
 * Insert resolved PlayNext items immediately after the currently active queue item and sync CAF queue metadata.
 * @param state - Current ReceiverState.
 * @param event - Incoming QueueItemsInsertedNext event.
 * @returns Frozen ReduceResult.
 */
export function handleQueueItemsInsertedNext(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'QueueItemsInsertedNext' }>
): ReduceResult {
    const nextQueue = insertNextItems(state.queue, event.items);

    if (nextQueue === state.queue) {
        return transition(state);
    }

    return transition(
        {
            ...state,
            prefetchedNext: null,
            queue: nextQueue
        },
        [
            {
                currentIndex: nextQueue.currentIndex,
                items: nextQueue.items,
                type: 'SyncCastQueue'
            }
        ]
    );
}

/**
 * Remove a queue item by zero-based index, invalidating prefetch and syncing CAF queue metadata.
 * @param state - Current ReceiverState.
 * @param event - Incoming RemoveQueueItemRequested event.
 * @returns Frozen ReduceResult.
 */
export function handleRemoveQueueItemRequested(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'RemoveQueueItemRequested' }>
): ReduceResult {
    const nextQueue = removeQueueItem(state.queue, event.index);

    if (nextQueue === state.queue) {
        return transition(state);
    }

    const syncEffect: ReceiverEffect = {
        currentIndex: nextQueue.currentIndex,
        items: nextQueue.items,
        type: 'SyncCastQueue'
    };

    if (event.index === state.queue.currentIndex && state.session.itemId) {
        const replacement = getCurrentQueueItem(nextQueue);

        if (replacement) {
            return beginQueueStep(
                state,
                Object.freeze({
                    item: replacement,
                    queue: nextQueue
                }),
                [syncEffect]
            );
        }

        const stopResult = handleStopRequested(state, {
            fromNativeCaf: false,
            type: 'StopRequested'
        });

        return transition(stopResult.state, [
            ...stopResult.effects,
            syncEffect
        ]);
    }

    return transition(
        {
            ...state,
            prefetchedNext: null,
            queue: nextQueue
        },
        [syncEffect]
    );
}

/**
 * Reorder a queue item from fromIndex to toIndex, invalidating prefetch and syncing CAF queue metadata.
 * @param state - Current ReceiverState.
 * @param event - Incoming ReorderQueueItemRequested event.
 * @returns Frozen ReduceResult.
 */
export function handleReorderQueueItemRequested(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'ReorderQueueItemRequested' }>
): ReduceResult {
    const nextQueue = reorderQueueItem(
        state.queue,
        event.fromIndex,
        event.toIndex
    );

    if (nextQueue === state.queue) {
        return transition(state);
    }

    return transition(
        {
            ...state,
            prefetchedNext: null,
            queue: nextQueue
        },
        [
            {
                currentIndex: nextQueue.currentIndex,
                items: nextQueue.items,
                type: 'SyncCastQueue'
            }
        ]
    );
}

/**
 * Jump directly to an arbitrary valid zero-based queue index and begin resolving playback.
 * @param state - Current ReceiverState.
 * @param event - Incoming JumpToQueueIndexRequested event.
 * @returns Frozen ReduceResult.
 */
export function handleJumpToQueueIndexRequested(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'JumpToQueueIndexRequested' }>
): ReduceResult {
    return beginQueueStep(state, jumpToQueueIndex(state.queue, event.index));
}

/**
 * Shuffle all remaining upcoming queue items without interrupting the currently playing item.
 * @param state - Current ReceiverState.
 * @returns Frozen ReduceResult.
 */
export function handleShuffleQueueRequested(
    state: ReceiverState
): ReduceResult {
    const nextQueue = shuffleRemainingQueue(state.queue);

    if (nextQueue === state.queue) {
        return transition(state);
    }

    return transition(
        {
            ...state,
            prefetchedNext: null,
            queue: nextQueue
        },
        [
            {
                currentIndex: nextQueue.currentIndex,
                items: nextQueue.items,
                type: 'SyncCastQueue'
            }
        ]
    );
}

/**
 * Clamp and apply a requested playback speed multiplier on state/session, and on CAF when not originating from native CAF.
 * @param state - Current ReceiverState.
 * @param event - Incoming SetPlaybackRateRequested event.
 * @returns Frozen ReduceResult.
 */
export function handleSetPlaybackRateRequested(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'SetPlaybackRateRequested' }>
): ReduceResult {
    const playbackRate = clampPlaybackRate(event.playbackRate);
    const nextState: ReceiverState = {
        ...state,
        playbackRate,
        session: patchPlaybackSession(state.session, { playbackRate })
    };

    if (event.fromNativeCaf) {
        return transition(nextState);
    }

    return transition(nextState, [
        {
            playbackRate,
            type: 'SetPlayerPlaybackRate'
        }
    ]);
}

/**
 * Switch the active media version (MediaSourceId) for the currently playing item at the active position.
 * @param state - Current ReceiverState.
 * @param event - Incoming SetMediaSourceIdRequested event.
 * @returns Frozen ReduceResult.
 */
export function handleSetMediaSourceIdRequested(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'SetMediaSourceIdRequested' }>
): ReduceResult {
    if (!event.mediaSourceId.trim()) {
        return transition(state);
    }

    const positionTicks = computePositionTicks(
        state.session,
        event.currentMediaTimeSec
    );

    return beginStreamReload(state, {
        items: [],
        mediaSourceId: event.mediaSourceId,
        startPositionTicks: positionTicks
    });
}

/**
 * Jump to the next chapter whose start timestamp strictly follows the current position.
 * @param state - Current ReceiverState.
 * @param event - Incoming NextChapterRequested event.
 * @returns Frozen ReduceResult.
 */
export function handleNextChapterRequested(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'NextChapterRequested' }>
): ReduceResult {
    if (!state.session.itemId) {
        return transition(state);
    }

    const starts = extractSortedChapterStarts(state.session.item?.Chapters);
    const currentTicks = computePositionTicks(
        state.session,
        event.currentMediaTimeSec
    );
    const targetTicks = starts.find((start) => start > currentTicks);

    if (targetTicks === undefined) {
        return transition(state);
    }

    return seekOrReloadTicks(state, targetTicks);
}

/**
 * Jump to the previous chapter (going one chapter earlier when within 3 seconds of current chapter start, else restarting current chapter).
 * @param state - Current ReceiverState.
 * @param event - Incoming PreviousChapterRequested event.
 * @returns Frozen ReduceResult.
 */
export function handlePreviousChapterRequested(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'PreviousChapterRequested' }>
): ReduceResult {
    if (!state.session.itemId) {
        return transition(state);
    }

    const starts = extractSortedChapterStarts(state.session.item?.Chapters);
    const currentTicks = computePositionTicks(
        state.session,
        event.currentMediaTimeSec
    );
    let currentChapterIdx = -1;

    for (let i = 0; i < starts.length; i += 1) {
        const start = starts[i];

        if (start !== undefined && start <= currentTicks) {
            currentChapterIdx = i;
        } else {
            break;
        }
    }

    const currentStart = starts[currentChapterIdx];

    if (currentStart === undefined) {
        return transition(state);
    }

    const previousStart = starts[currentChapterIdx - 1];
    const targetTicks =
        previousStart !== undefined &&
        currentTicks - currentStart <= PREVIOUS_CHAPTER_RESTART_THRESHOLD_TICKS
            ? previousStart
            : currentStart;

    return seekOrReloadTicks(state, targetTicks);
}

/**
 * Show a Trickplay preview for a native CAF seek without re-invoking PlayerSeek.
 * @param state - Current ReceiverState.
 * @param event - Incoming NativeSeekPerformed event.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
export function handleNativeSeekPerformed(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'NativeSeekPerformed' }>,
    nowMs: number
): ReduceResult {
    if (!state.session.itemId) {
        return transition(state);
    }

    const positionSec =
        Number.isFinite(event.positionSec) && event.positionSec >= 0
            ? event.positionSec
            : 0;
    const { nextState, trickplayEffects } = resolveSeekTrickplayUpdate(
        {
            ...state,
            currentMediaTimeSec: positionSec
        },
        positionSec,
        nowMs
    );

    return transition(nextState, trickplayEffects);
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
    const { nextState, trickplayEffects } = resolveSeekTrickplayUpdate(
        state,
        positionSec,
        nowMs
    );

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

    return trickplayEffects.length > 0
        ? transition(reload.state, [...reload.effects, ...trickplayEffects])
        : reload;
}

/**
 * Switch the active audio stream in-place when CAF exposes a matching audio track, or reload at the active position.
 * @param state - Current ReceiverState.
 * @param event - Incoming SetAudioStreamIndexRequested event.
 * @returns Frozen ReduceResult.
 */
export function handleSetAudioStreamIndexRequested(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'SetAudioStreamIndexRequested' }>
): ReduceResult {
    if (event.inPlaceTrackId !== undefined) {
        if (!state.session.itemId) {
            return transition(state);
        }

        const audioStream = getStreamByIndex(
            state.session.mediaSource?.MediaStreams ?? [],
            'Audio',
            event.index
        );
        const language = audioStream?.Language ?? undefined;
        const nextState: ReceiverState = {
            ...state,
            session: patchPlaybackSession(state.session, {
                audioStreamIndex: event.index
            })
        };
        const { params, senderData } = buildProgressPair(
            nextState,
            event.currentMediaTimeSec
        );

        return transition(nextState, [
            {
                ...(language ? { language } : {}),
                trackId: event.inPlaceTrackId,
                type: 'ApplyAudioTrack'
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
 * Switch subtitle tracks in-place for external VTT/TTML, HLS VTT, or client-rendered PGS/ASS tracks, or reload for burned-in streams.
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
                    { type: 'ClearClientSubtitle' },
                    { type: 'ClearFontAttachments' }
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
                    { type: 'ClearClientSubtitle' },
                    { type: 'ClearFontAttachments' }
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
                    },
                    buildFontAttachmentEffect(
                        action.format,
                        state.session.itemId,
                        state.session.mediaSourceId,
                        state.session.mediaSource?.MediaAttachments
                    )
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
                [
                    { type: 'ClearClientSubtitle' },
                    { type: 'ClearFontAttachments' }
                ]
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
    const segmentToast = Object.freeze({
        expiresAtMs: nowMs + SEGMENT_TOAST_DURATION_MS,
        label: formatSegmentSkipLabel(target.type, state.locale)
    });
    const nextState: ReceiverState = {
        ...state,
        segmentToast,
        skippedSegmentIds
    };
    const isOutroOrEof =
        target.type === 'Outro' ||
        (durationSec > 0 && target.endSec >= durationSec - 1);

    if (isOutroOrEof) {
        if (getNextQueueItem(state.queue, state.repeatMode)) {
            const nextResult = handleNextTrackRequested(nextState, nowMs);

            return transition(
                {
                    ...nextResult.state,
                    segmentToast
                },
                nextResult.effects
            );
        }

        if (state.session.canClientSeek) {
            const clampedEndSec =
                durationSec > 0
                    ? Math.min(target.endSec, Math.max(0, durationSec - 0.5))
                    : target.endSec;

            return transition(nextState, [
                {
                    positionSec: clampedEndSec,
                    type: 'PlayerSeek'
                }
            ]);
        }

        return handleStopRequested(state, {
            fromNativeCaf: false,
            type: 'StopRequested'
        });
    }

    if (state.session.canClientSeek) {
        return transition(nextState, [
            {
                positionSec: target.endSec,
                type: 'PlayerSeek'
            }
        ]);
    }

    return beginStreamReload(
        nextState,
        buildReloadOptions(state.session, {
            startPositionTicks: secondsToTicks(target.endSec)
        })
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
