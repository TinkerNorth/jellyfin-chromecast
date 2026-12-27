import { formatTimestampLabel, resolveCurrentChapterName } from '../formatting';
import { t } from '../i18n';
import type { ChapterInfo } from '../jellyfinTypes';
import { secondsToTicks, ticksToSeconds } from '../mediaSource';
import { computePositionTicks } from '../reporting';
import type { ReceiverEffect, ReceiverEvent, ReceiverState } from '../state';
import { resolveTrickplayPreview } from '../trickplay';
import {
    buildProgressPair,
    buildReloadOptions,
    createOsdToast,
    isSelectingNewItem,
    isVideoItem,
    OSD_TOAST_DURATION_MS,
    type ReduceResult,
    transition,
    TRICKPLAY_VISIBLE_DURATION_MS
} from './helpers';
import { beginStreamReload } from './playbackLifecycle';

export type SeekCommandEvent = Extract<
    ReceiverEvent,
    {
        readonly type:
            | 'NativeSeekPerformed'
            | 'NextChapterRequested'
            | 'PreviousChapterRequested'
            | 'SeekRequested'
            | 'SetMediaSourceIdRequested';
    }
>;

const PREVIOUS_CHAPTER_RESTART_THRESHOLD_TICKS = secondsToTicks(3);

const SEEK_COMMAND_TYPES: Readonly<Record<SeekCommandEvent['type'], true>> =
    Object.freeze({
        NativeSeekPerformed: true,
        NextChapterRequested: true,
        PreviousChapterRequested: true,
        SeekRequested: true,
        SetMediaSourceIdRequested: true
    });

/**
 * Type guard identifying seek, chapter navigation, and media-source switch ReceiverEvents.
 * @param event - Incoming ReceiverEvent.
 * @returns True when event belongs to SeekCommandEvent.
 */
export function isSeekCommandEvent(
    event: ReceiverEvent
): event is SeekCommandEvent {
    return Object.prototype.hasOwnProperty.call(SEEK_COMMAND_TYPES, event.type);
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
        preview !== null && state.trickplayPreview?.url === preview.url
            ? state.trickplayBlobUrl
            : null;
    const nextState: ReceiverState = {
        ...state,
        trickplayBlobUrl: nextTrickplayBlobUrl,
        trickplayPreview: preview,
        trickplayVisibleUntilMs:
            preview !== null ? nowMs + TRICKPLAY_VISIBLE_DURATION_MS : 0
    };
    const trickplayEffects: readonly ReceiverEffect[] =
        preview !== null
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
    if (chapters === null || chapters === undefined || chapters.length === 0) {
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
 * Seek directly on CAF when client-seekable (updating currentMediaTimeSec), or reload the server-transcoded stream at targetTicks.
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
        const seekedState: ReceiverState = {
            ...state,
            currentMediaTimeSec: positionSec
        };
        const { params, senderData } = buildProgressPair(
            seekedState,
            positionSec
        );

        return transition(seekedState, [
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

    return trailingEffects.length > 0
        ? transition(reload.state, [...reload.effects, ...trailingEffects])
        : reload;
}

/**
 * Switch the active media version (MediaSourceId) for the currently playing item at the active position.
 * @param state - Current ReceiverState.
 * @param event - Incoming SetMediaSourceIdRequested event.
 * @returns Frozen ReduceResult.
 */
function handleSetMediaSourceIdRequested(
    state: ReceiverState,
    event: Extract<
        SeekCommandEvent,
        { readonly type: 'SetMediaSourceIdRequested' }
    >
): ReduceResult {
    if (event.mediaSourceId.trim().length === 0) {
        return transition(state);
    }

    const positionTicks = computePositionTicks(
        state.session,
        event.currentMediaTimeSec
    );

    return beginStreamReload(
        state,
        buildReloadOptions(state.session, {
            mediaSourceId: event.mediaSourceId,
            startPositionTicks: positionTicks
        })
    );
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
    const { nextState, trickplayEffects } = isVideoItem(state.session.item)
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
function handleNextChapterRequested(
    state: ReceiverState,
    event: Extract<SeekCommandEvent, { readonly type: 'NextChapterRequested' }>,
    nowMs: number
): ReduceResult {
    if (state.session.itemId === null) {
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
function handlePreviousChapterRequested(
    state: ReceiverState,
    event: Extract<
        SeekCommandEvent,
        { readonly type: 'PreviousChapterRequested' }
    >,
    nowMs: number
): ReduceResult {
    if (state.session.itemId === null) {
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
function handleNativeSeekPerformed(
    state: ReceiverState,
    event: Extract<SeekCommandEvent, { readonly type: 'NativeSeekPerformed' }>,
    nowMs: number
): ReduceResult {
    if (state.session.itemId === null) {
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
function handleSeekRequested(
    state: ReceiverState,
    event: Extract<SeekCommandEvent, { readonly type: 'SeekRequested' }>,
    nowMs: number
): ReduceResult {
    if (state.session.itemId === null) {
        return transition(state);
    }

    const targetTicks = Math.max(0, event.positionTicks);
    const positionSec = ticksToSeconds(targetTicks);
    const { nextState, trickplayEffects } = resolveSeekTrickplayUpdate(
        state,
        positionSec,
        nowMs
    );

    return seekOrReloadTicks(nextState, targetTicks, trickplayEffects);
}

/**
 * Exhaustive sub-dispatcher for seek, chapter navigation, and media-source switch ReceiverEvents.
 * @param state - Current immutable ReceiverState.
 * @param event - Narrowed SeekCommandEvent.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
export function reduceSeekCommand(
    state: ReceiverState,
    event: SeekCommandEvent,
    nowMs: number
): ReduceResult {
    if (isSelectingNewItem(state)) {
        return transition(state);
    }

    switch (event.type) {
        case 'NativeSeekPerformed':
            return handleNativeSeekPerformed(state, event, nowMs);
        case 'NextChapterRequested':
            return handleNextChapterRequested(state, event, nowMs);
        case 'PreviousChapterRequested':
            return handlePreviousChapterRequested(state, event, nowMs);
        case 'SeekRequested':
            return handleSeekRequested(state, event, nowMs);
        case 'SetMediaSourceIdRequested':
            return handleSetMediaSourceIdRequested(state, event);
    }
}
