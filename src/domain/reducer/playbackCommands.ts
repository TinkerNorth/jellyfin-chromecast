import type { ChapterInfo, MediaStream } from '../../jellyfin/types';
import {
    formatSubtitleOffsetLabel,
    formatTimestampLabel,
    resolveCurrentChapterName
} from '../formatting';
import { t } from '../i18n';
import {
    getStreamByIndex,
    isAudiobookItem,
    isPhotoItem,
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
import {
    computePositionTicks,
    createEmptySession,
    patchPlaybackSession
} from '../reporting';
import { evaluateMediaSegments, formatSegmentSkipLabel } from '../segments';
import type { ReceiverEffect, ReceiverEvent, ReceiverState } from '../state';
import {
    resolveSubtitleSwitchAction,
    type SubtitleSwitchAction
} from '../subtitles';
import { resolveTrickplayPreview } from '../trickplay';
import {
    beginQueueStep,
    beginStreamReload,
    buildFontAttachmentEffect,
    buildProgressPair,
    buildReloadOptions,
    cancelErrorTimers,
    clampPlaybackRate,
    clampSubtitleOffsetMs,
    commitPlaybackLoad,
    createClearedPlaybackFields,
    createOsdToast,
    createStartLoadingFields,
    getClientSubtitleOptions,
    maybeCloseLiveStreamEffect,
    OSD_STATUS_TOAST_DURATION_MS,
    OSD_TOAST_DURATION_MS,
    pausePhoto,
    PHOTO_CAPTION_DURATION_MS,
    recordBreadcrumb,
    type ReduceResult,
    resolveNextCinemaIntroFeatureTitle,
    SEGMENT_TOAST_DURATION_MS,
    transition,
    TRICKPLAY_VISIBLE_DURATION_MS
} from './helpers';

const PREVIOUS_CHAPTER_RESTART_THRESHOLD_TICKS = secondsToTicks(3);

/**
 * Format a concise human-readable audio or subtitle track label for OSD toasts.
 * @param stream - Matched MediaStream metadata, if available.
 * @param fallbackPrefix - Fallback label prefix (e.g. 'Audio' or 'Subtitle').
 * @param index - Numeric Jellyfin stream index.
 * @returns Human-readable track display label.
 */
function formatStreamTrackLabel(
    stream: MediaStream | undefined,
    fallbackPrefix: string,
    index: number
): string {
    const displayTitle = stream?.DisplayTitle?.trim();

    if (displayTitle) {
        return displayTitle;
    }

    const language = stream?.Language?.trim();

    if (language) {
        return language.toUpperCase();
    }

    return `${fallbackPrefix} ${index}`;
}

/**
 * Resume a paused photo slideshow directly in the reducer, scheduling caption fade and slide advance timers.
 * @param state - Current ReceiverState displaying a photo.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult transitioning to playing.
 */
function unpausePhoto(state: ReceiverState, nowMs: number): ReduceResult {
    const nextState: ReceiverState = {
        ...state,
        bufferingSinceMs: null,
        pausedSinceMs: null,
        phase: 'playing',
        photoCaptionVisibleUntilMs: nowMs + PHOTO_CAPTION_DURATION_MS
    };
    const { params, senderData } = buildProgressPair(nextState, 0);
    const effects: ReceiverEffect[] = [
        { timerId: 'pause_dim', type: 'CancelOverlayTimer' },
        {
            delayMs: PHOTO_CAPTION_DURATION_MS,
            timerId: 'photo_caption',
            type: 'ScheduleOverlayTimer'
        },
        {
            broadcastType: 'playstatechange',
            params,
            reportToServer: Boolean(nextState.session.itemId),
            senderData,
            type: 'ReportProgress'
        }
    ];

    if (state.preferences.photoSlideshowSec > 0) {
        effects.push({
            delayMs: state.preferences.photoSlideshowSec * 1_000,
            timerId: 'photo_slide',
            type: 'ScheduleOverlayTimer'
        });
    }

    return transition(nextState, effects);
}

/**
 * Compute updated Trickplay preview state, tile-fetch effect, and expiry timer for a target seek position.
 * @param state - Current ReceiverState.
 * @param positionSec - Target seek position in seconds.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Updated ReceiverState fragment and optional Trickplay effects.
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
        ? [
              { type: 'FetchTrickplayTile', url: preview.url },
              {
                  delayMs: TRICKPLAY_VISIBLE_DURATION_MS,
                  timerId: 'trickplay',
                  type: 'ScheduleOverlayTimer'
              }
          ]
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
 * @param trailingEffects - Optional side effects appended after seek/reload effects.
 * @returns Frozen ReduceResult.
 */
function seekOrReloadTicks(
    state: ReceiverState,
    targetTicks: number,
    trailingEffects: readonly ReceiverEffect[]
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
            },
            ...trailingEffects
        ]);
    }

    const reload = beginStreamReload(
        state,
        buildReloadOptions(state.session, {
            startPositionTicks: targetTicks
        })
    );

    return transition(reload.state, [...reload.effects, ...trailingEffects]);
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
            ...createStartLoadingFields(),
            cinemaIntroFeatureTitle: null,
            loadGeneration: generation,
            pendingItem: event.options.items[0] ?? null,
            pendingPlayOptions: event.options,
            phase: 'resolving'
        },
        [
            ...cancelErrorTimers(),
            { timerId: 'buffering', type: 'CancelOverlayTimer' },
            { timerId: 'pause_dim', type: 'CancelOverlayTimer' },
            { timerId: 'osd', type: 'CancelOverlayTimer' },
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
            ...createStartLoadingFields(),
            cinemaIntroFeatureTitle: null,
            loadGeneration: generation,
            pendingItem: event.item,
            pendingPlayOptions: event.options,
            phase: 'resolving'
        },
        [
            ...cancelErrorTimers(),
            { timerId: 'buffering', type: 'CancelOverlayTimer' },
            { timerId: 'pause_dim', type: 'CancelOverlayTimer' },
            { timerId: 'osd', type: 'CancelOverlayTimer' },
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
            ...createStartLoadingFields(),
            cinemaIntroFeatureTitle: null,
            loadGeneration: generation,
            pendingItem: event.item,
            pendingPlayOptions: event.options,
            phase: 'resolving'
        },
        [
            ...cancelErrorTimers(),
            { timerId: 'buffering', type: 'CancelOverlayTimer' },
            { timerId: 'pause_dim', type: 'CancelOverlayTimer' },
            { timerId: 'osd', type: 'CancelOverlayTimer' },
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
 * Stop active playback and invalidate in-flight loads, clearing mediaSource to prevent leaked stats while preserving IDs for CAF's subsequent MediaFinished.
 * @param state - Current ReceiverState.
 * @param event - Incoming StopRequested event.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
export function handleStopRequested(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'StopRequested' }>,
    nowMs: number
): ReduceResult {
    const breadcrumbs = recordBreadcrumb(
        state,
        'stop',
        event.fromNativeCaf ? 'caf' : 'command',
        nowMs
    );
    const effects: ReceiverEffect[] = [
        ...cancelErrorTimers(),
        { timerId: 'buffering', type: 'CancelOverlayTimer' },
        { timerId: 'pause_dim', type: 'CancelOverlayTimer' },
        { timerId: 'syncplay_resync', type: 'CancelOverlayTimer' },
        { type: 'StopTranscoderPing' },
        { type: 'ClearClientSubtitle' },
        { type: 'ClearFontAttachments' },
        { type: 'ClearTrickplayCache' }
    ];

    if (isPhotoItem(state.session.item)) {
        effects.push(
            { timerId: 'photo_slide', type: 'CancelOverlayTimer' },
            { timerId: 'photo_caption', type: 'CancelOverlayTimer' }
        );

        if (state.session.itemId && state.session.playSessionId) {
            const { params, senderData } = buildProgressPair(state, 0);

            effects.push({ params, senderData, type: 'ReportStopped' });
        }

        if (state.auth !== null) {
            effects.push({ type: 'StartBackdropRotation' });
        }

        return transition(
            {
                ...state,
                ...createClearedPlaybackFields(),
                breadcrumbs,
                loadGeneration: state.loadGeneration + 1,
                overlayIntent: 'waiting',
                pendingItem: null,
                phase: 'idle',
                queue: createEmptyQueue(),
                session: createEmptySession()
            },
            effects
        );
    }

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
        hasActiveClientSubtitle: false,
        isChangingStream: false,
        mediaSource: null,
        ...(closeLive ? { liveStreamId: null } : {})
    });

    return transition(
        {
            ...state,
            ...createClearedPlaybackFields(),
            breadcrumbs,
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
                cinemaIntroFeatureTitle: resolveNextCinemaIntroFeatureTitle(
                    state.cinemaIntroFeatureTitle,
                    step.queue
                ),
                hasRenderedFirstFrame: false,
                loadGeneration: generation,
                queue: step.queue,
                recoveryReason: null
            },
            {
                currentMediaTimeSec: state.currentMediaTimeSec,
                generation,
                item: prefetched.item,
                loadSpec: prefetched.loadSpec,
                mediaSource: prefetched.mediaSource
            },
            nowMs,
            [
                ...cancelErrorTimers(),
                { timerId: 'buffering', type: 'CancelOverlayTimer' },
                { timerId: 'pause_dim', type: 'CancelOverlayTimer' },
                { type: 'StopBackdropRotation' }
            ]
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
 * Advance an active playing photo slideshow to the next queued item, or pause gracefully at the end.
 * @param state - Current ReceiverState.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
export function handlePhotoAdvanceRequested(
    state: ReceiverState,
    nowMs: number
): ReduceResult {
    if (!isPhotoItem(state.session.item) || state.phase !== 'playing') {
        return transition(state);
    }

    if (state.sleepTimer?.mode === 'end_of_item') {
        const osd = createOsdToast(
            'sleep',
            'amber',
            t('sleepTimerTriggered', state.locale),
            nowMs,
            OSD_STATUS_TOAST_DURATION_MS
        );

        return pausePhoto(
            {
                ...state,
                breadcrumbs: recordBreadcrumb(
                    state,
                    'sleep_timer',
                    'expired',
                    nowMs
                ),
                osdToast: osd.toast,
                sleepTimer: null
            },
            nowMs,
            [{ type: 'CancelSleepTimer' }, osd.effect]
        );
    }

    const step = advanceQueue(state.queue, state.repeatMode);

    if (
        step.item &&
        state.repeatMode !== 'RepeatOne' &&
        step.queue.currentIndex !== state.queue.currentIndex
    ) {
        return beginQueueStep(state, step);
    }

    return pausePhoto(state, nowMs);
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
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
export function handleRemoveQueueItemRequested(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'RemoveQueueItemRequested' }>,
    nowMs: number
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

        const stopResult = handleStopRequested(
            state,
            {
                fromNativeCaf: false,
                type: 'StopRequested'
            },
            nowMs
        );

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
 * Shuffle all remaining upcoming queue items without interrupting active playback and show a shuffle OSD toast.
 * @param state - Current ReceiverState.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
export function handleShuffleQueueRequested(
    state: ReceiverState,
    nowMs: number
): ReduceResult {
    const nextQueue = shuffleRemainingQueue(state.queue);

    if (nextQueue === state.queue) {
        return transition(state);
    }

    const osd = createOsdToast(
        'shuffle',
        'frost',
        t('shuffleOn', state.locale),
        nowMs,
        OSD_TOAST_DURATION_MS
    );

    return transition(
        {
            ...state,
            osdToast: osd.toast,
            prefetchedNext: null,
            queue: nextQueue
        },
        [
            {
                currentIndex: nextQueue.currentIndex,
                items: nextQueue.items,
                type: 'SyncCastQueue'
            },
            osd.effect
        ]
    );
}

/**
 * Clamp and apply a requested playback speed multiplier on state/session, emit a speed OSD toast when changed, and update CAF when not originating from native CAF.
 * @param state - Current ReceiverState.
 * @param event - Incoming SetPlaybackRateRequested event.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
export function handleSetPlaybackRateRequested(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'SetPlaybackRateRequested' }>,
    nowMs: number
): ReduceResult {
    const playbackRate = clampPlaybackRate(event.playbackRate);
    const osd =
        state.session.itemId !== null && playbackRate !== state.playbackRate
            ? createOsdToast(
                  'speed',
                  'frost',
                  t('speedLabel', state.locale, {
                      rate: Number(playbackRate.toFixed(2))
                  }),
                  nowMs,
                  OSD_TOAST_DURATION_MS
              )
            : null;
    const nextState: ReceiverState = {
        ...state,
        ...(osd ? { osdToast: osd.toast } : {}),
        playbackRate,
        session: patchPlaybackSession(state.session, { playbackRate })
    };
    const effects: ReceiverEffect[] = [];

    if (!event.fromNativeCaf) {
        effects.push({
            playbackRate,
            type: 'SetPlayerPlaybackRate'
        });
    }

    if (osd) {
        effects.push(osd.effect);
    }

    return transition(nextState, effects);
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
 * Jump to a resolved chapter timestamp with localized chapter OSD feedback and optional Trickplay preview during video playback.
 * @param state - Current ReceiverState.
 * @param targetTicks - Target chapter start timestamp in Jellyfin ticks.
 * @param fallbackKey - Localized MessageKey used when the target chapter has no title.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
function seekToChapter(
    state: ReceiverState,
    targetTicks: number,
    fallbackKey: 'chapterNext' | 'chapterPrevious',
    nowMs: number
): ReduceResult {
    const positionSec = ticksToSeconds(targetTicks);
    const label =
        resolveCurrentChapterName(state.session.item, targetTicks) ??
        t(fallbackKey, state.locale);
    const osd = createOsdToast(
        'chapter',
        'frost',
        label,
        nowMs,
        OSD_TOAST_DURATION_MS,
        formatTimestampLabel(positionSec)
    );
    const item = state.session.item;
    const isVideo =
        !isAudiobookItem(item) &&
        !isPhotoItem(item) &&
        item?.MediaType?.toLowerCase() !== 'audio';
    const { nextState, trickplayEffects } = isVideo
        ? resolveSeekTrickplayUpdate(state, positionSec, nowMs)
        : { nextState: state, trickplayEffects: [] };

    return seekOrReloadTicks(
        {
            ...nextState,
            osdToast: osd.toast
        },
        targetTicks,
        [osd.effect, ...trickplayEffects]
    );
}

/**
 * Jump to the next chapter whose start timestamp strictly follows the current position, showing chapter OSD and optional Trickplay preview.
 * @param state - Current ReceiverState.
 * @param event - Incoming NextChapterRequested event.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
export function handleNextChapterRequested(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'NextChapterRequested' }>,
    nowMs: number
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

    return seekToChapter(state, targetTicks, 'chapterNext', nowMs);
}

/**
 * Jump to the previous chapter (going one chapter earlier when within 3 seconds of current chapter start, else restarting current chapter), showing chapter OSD and optional Trickplay preview.
 * @param state - Current ReceiverState.
 * @param event - Incoming PreviousChapterRequested event.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
export function handlePreviousChapterRequested(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'PreviousChapterRequested' }>,
    nowMs: number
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

    return seekToChapter(state, targetTicks, 'chapterPrevious', nowMs);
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
 * Switch the active audio stream in-place when CAF exposes a matching audio track, or reload at the active position, emitting an audio OSD toast.
 * @param state - Current ReceiverState.
 * @param event - Incoming SetAudioStreamIndexRequested event.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
export function handleSetAudioStreamIndexRequested(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'SetAudioStreamIndexRequested' }>,
    nowMs: number
): ReduceResult {
    const audioStream = getStreamByIndex(
        state.session.mediaSource?.MediaStreams ?? [],
        'Audio',
        event.index
    );

    if (event.inPlaceTrackId !== undefined) {
        if (!state.session.itemId) {
            return transition(state);
        }

        const language = audioStream?.Language ?? undefined;
        const osd = createOsdToast(
            'audio',
            'frost',
            formatStreamTrackLabel(audioStream, 'Audio', event.index),
            nowMs,
            OSD_TOAST_DURATION_MS
        );
        const nextState: ReceiverState = {
            ...state,
            osdToast: osd.toast,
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
            },
            osd.effect
        ]);
    }

    if (!state.session.item) {
        return transition(state);
    }

    const osd = createOsdToast(
        'audio',
        'frost',
        formatStreamTrackLabel(audioStream, 'Audio', event.index),
        nowMs,
        OSD_TOAST_DURATION_MS
    );
    const positionTicks = computePositionTicks(
        state.session,
        event.currentMediaTimeSec
    );
    const reload = beginStreamReload(
        {
            ...state,
            osdToast: osd.toast
        },
        buildReloadOptions(state.session, {
            audioStreamIndex: event.index,
            startPositionTicks: positionTicks
        })
    );

    return transition(reload.state, [...reload.effects, osd.effect]);
}

/**
 * Adjust or set the client subtitle timing offset in milliseconds, record a diagnostic breadcrumb, and emit a localized subtitle OSD toast.
 * @param state - Current ReceiverState.
 * @param event - Incoming SetSubtitleOffsetRequested event.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
export function handleSetSubtitleOffsetRequested(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'SetSubtitleOffsetRequested' }>,
    nowMs: number
): ReduceResult {
    const item = state.session.item;

    if (
        !state.session.itemId ||
        isPhotoItem(item) ||
        isAudiobookItem(item) ||
        item?.MediaType?.toLowerCase() === 'audio' ||
        !state.session.hasActiveClientSubtitle
    ) {
        return transition(state);
    }

    let nextOffsetMs: number;

    if (typeof event.offsetMs === 'number' && Number.isFinite(event.offsetMs)) {
        nextOffsetMs = clampSubtitleOffsetMs(event.offsetMs);
    } else if (
        typeof event.deltaMs === 'number' &&
        Number.isFinite(event.deltaMs)
    ) {
        nextOffsetMs = clampSubtitleOffsetMs(
            state.subtitleOffsetMs + event.deltaMs
        );
    } else {
        return transition(state);
    }

    const formattedOffset = formatSubtitleOffsetLabel(nextOffsetMs);
    const label =
        nextOffsetMs === 0
            ? t('subtitleSyncReset', state.locale)
            : t('subtitleSyncLabel', state.locale, {
                  offset: formattedOffset
              });
    const osd = createOsdToast(
        'subtitle',
        'frost',
        label,
        nowMs,
        OSD_TOAST_DURATION_MS
    );

    return transition(
        {
            ...state,
            breadcrumbs: recordBreadcrumb(
                state,
                'subtitle_sync',
                formattedOffset,
                nowMs
            ),
            osdToast: osd.toast,
            subtitleOffsetMs: nextOffsetMs
        },
        [osd.effect]
    );
}

/**
 * Switch subtitle tracks in-place for external VTT/TTML, HLS VTT, or client-rendered PGS/ASS tracks, or reload for burned-in streams, emitting a subtitle OSD toast.
 * @param state - Current ReceiverState.
 * @param event - Incoming SetSubtitleStreamIndexRequested event.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
export function handleSetSubtitleStreamIndexRequested(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'SetSubtitleStreamIndexRequested' }>,
    nowMs: number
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
    const rawAction = resolveSubtitleSwitchAction(
        currentStream,
        event.index,
        targetStream,
        state.auth?.serverAddress ?? ''
    );
    const clientSubOpts = getClientSubtitleOptions(
        state.preferences,
        state.recovery.overrides
    );
    const action: SubtitleSwitchAction =
        rawAction.kind === 'apply-client' &&
        ((rawAction.format === 'ass' && !clientSubOpts.allowAss) ||
            (rawAction.format === 'pgs' && !clientSubOpts.allowPgs) ||
            (rawAction.format === 'vtt' && !clientSubOpts.allowVtt))
            ? Object.freeze({
                  kind: 'reload-stream',
                  targetIndex: rawAction.trackIndex
              })
            : rawAction;

    switch (action.kind) {
        case 'noop':
            return transition(state);
        case 'disable': {
            const osd = createOsdToast(
                'subtitle',
                'frost',
                t('subtitlesOff', state.locale),
                nowMs,
                OSD_TOAST_DURATION_MS
            );

            return transition(
                {
                    ...state,
                    osdToast: osd.toast,
                    session: patchPlaybackSession(state.session, {
                        hasActiveClientSubtitle: false,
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
                    { type: 'ClearFontAttachments' },
                    osd.effect
                ]
            );
        }
        case 'apply-vtt': {
            const osd = createOsdToast(
                'subtitle',
                'frost',
                formatStreamTrackLabel(
                    targetStream,
                    'Subtitle',
                    action.trackIndex
                ),
                nowMs,
                OSD_TOAST_DURATION_MS
            );

            return transition(
                {
                    ...state,
                    osdToast: osd.toast,
                    session: patchPlaybackSession(state.session, {
                        hasActiveClientSubtitle: false,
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
                    { type: 'ClearFontAttachments' },
                    osd.effect
                ]
            );
        }
        case 'apply-client': {
            const osd = createOsdToast(
                'subtitle',
                'frost',
                formatStreamTrackLabel(
                    targetStream,
                    'Subtitle',
                    action.trackIndex
                ),
                nowMs,
                OSD_TOAST_DURATION_MS
            );

            return transition(
                {
                    ...state,
                    osdToast: osd.toast,
                    session: patchPlaybackSession(state.session, {
                        hasActiveClientSubtitle: true,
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
                    ),
                    osd.effect
                ]
            );
        }
        case 'reload-stream': {
            const osdLabel =
                action.targetIndex < 0
                    ? t('subtitlesOff', state.locale)
                    : formatStreamTrackLabel(
                          targetStream,
                          'Subtitle',
                          action.targetIndex
                      );
            const osd = createOsdToast(
                'subtitle',
                'frost',
                osdLabel,
                nowMs,
                OSD_TOAST_DURATION_MS
            );
            const positionTicks = computePositionTicks(
                state.session,
                event.currentMediaTimeSec
            );
            const reload = beginStreamReload(
                {
                    ...state,
                    osdToast: osd.toast,
                    session: patchPlaybackSession(state.session, {
                        hasActiveClientSubtitle: false
                    })
                },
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

            return transition(reload.state, [...reload.effects, osd.effect]);
        }
    }
}

/**
 * Skip the currently active skippable media segment (Intro, Recap, Commercial, Preview) on user demand and schedule toast expiry.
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
    const segmentTimerEffect: ReceiverEffect = {
        delayMs: SEGMENT_TOAST_DURATION_MS,
        timerId: 'segment_toast',
        type: 'ScheduleOverlayTimer'
    };
    const nextState: ReceiverState = {
        ...state,
        segmentToast,
        skippedSegmentIds
    };
    const isOutroOrEof =
        target.type === 'Outro' ||
        (durationSec > 0 && target.endSec >= durationSec - 1);

    if (isOutroOrEof) {
        if (state.sleepTimer?.mode === 'end_of_item') {
            const osd = createOsdToast(
                'sleep',
                'amber',
                t('sleepTimerTriggered', state.locale),
                nowMs,
                OSD_STATUS_TOAST_DURATION_MS
            );
            const stopResult = handleStopRequested(
                state,
                {
                    fromNativeCaf: false,
                    type: 'StopRequested'
                },
                nowMs
            );

            return transition(
                {
                    ...stopResult.state,
                    breadcrumbs: recordBreadcrumb(
                        stopResult.state,
                        'sleep_timer',
                        'expired',
                        nowMs
                    ),
                    osdToast: osd.toast,
                    sleepTimer: null
                },
                [
                    ...stopResult.effects,
                    { type: 'CancelSleepTimer' },
                    osd.effect
                ]
            );
        }

        if (getNextQueueItem(state.queue, state.repeatMode)) {
            const nextResult = handleNextTrackRequested(nextState, nowMs);

            return transition(
                {
                    ...nextResult.state,
                    segmentToast
                },
                [...nextResult.effects, segmentTimerEffect]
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
                },
                segmentTimerEffect
            ]);
        }

        return handleStopRequested(
            state,
            {
                fromNativeCaf: false,
                type: 'StopRequested'
            },
            nowMs
        );
    }

    if (state.session.canClientSeek) {
        return transition(nextState, [
            {
                positionSec: target.endSec,
                type: 'PlayerSeek'
            },
            segmentTimerEffect
        ]);
    }

    const reload = beginStreamReload(
        nextState,
        buildReloadOptions(state.session, {
            startPositionTicks: secondsToTicks(target.endSec)
        })
    );

    return transition(reload.state, [...reload.effects, segmentTimerEffect]);
}

/**
 * Update the queue repeat mode, emit a repeat OSD toast, and broadcast the change to senders (and server when playing).
 * @param state - Current ReceiverState.
 * @param event - Incoming SetRepeatModeRequested event.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
export function handleSetRepeatModeRequested(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'SetRepeatModeRequested' }>,
    nowMs: number
): ReduceResult {
    const label =
        event.repeatMode === 'RepeatAll'
            ? t('repeatAll', state.locale)
            : event.repeatMode === 'RepeatOne'
              ? t('repeatOne', state.locale)
              : t('repeatNone', state.locale);
    const osd = createOsdToast(
        'repeat',
        'frost',
        label,
        nowMs,
        OSD_TOAST_DURATION_MS
    );
    const nextState: ReceiverState = {
        ...state,
        osdToast: osd.toast,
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
        },
        osd.effect
    ]);
}

/**
 * Toggle between play and pause commands directly for photos or via CAF player effects for media streams.
 * @param state - Current ReceiverState.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
export function handlePlayPauseRequested(
    state: ReceiverState,
    nowMs: number
): ReduceResult {
    if (isPhotoItem(state.session.item)) {
        return state.phase === 'paused'
            ? unpausePhoto(state, nowMs)
            : pausePhoto(state, nowMs);
    }

    return transition(state, [
        {
            type: state.phase === 'paused' ? 'PlayerPlay' : 'PlayerPause'
        }
    ]);
}

/**
 * Pause photo slideshows directly in state or emit a PlayerPause effect for CAF media streams.
 * @param state - Current ReceiverState.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
export function handlePauseRequested(
    state: ReceiverState,
    nowMs: number
): ReduceResult {
    if (isPhotoItem(state.session.item)) {
        return pausePhoto(state, nowMs);
    }

    return transition(state, [{ type: 'PlayerPause' }]);
}

/**
 * Resume photo slideshows directly in state or emit a PlayerPlay effect for CAF media streams.
 * @param state - Current ReceiverState.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
export function handleUnpauseRequested(
    state: ReceiverState,
    nowMs: number
): ReduceResult {
    if (isPhotoItem(state.session.item)) {
        return unpausePhoto(state, nowMs);
    }

    return transition(state, [{ type: 'PlayerPlay' }]);
}
