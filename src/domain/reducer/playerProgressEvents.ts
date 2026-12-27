import { t } from '../i18n';
import { isPhotoItem, ticksToSeconds } from '../mediaSource';
import {
    advanceQueue,
    createEmptyQueue,
    getNextQueueItem,
    type QueueStepResult
} from '../queue';
import { createInitialRecoveryState } from '../recovery';
import {
    computePositionTicks,
    createEmptySession,
    evaluateProgressThrottle,
    patchPlaybackSession
} from '../reporting';
import { evaluateMediaSegments, type SegmentEvaluation } from '../segments';
import type { ReceiverEffect, ReceiverEvent, ReceiverState } from '../state';
import {
    buildProgressPair,
    createClearedPlaybackFields,
    createOsdToast,
    isPlaybackPending,
    isVideoItem,
    maybeCloseLiveStreamEffect,
    OSD_STATUS_TOAST_DURATION_MS,
    PHOTO_CAPTION_DURATION_MS,
    recordBreadcrumb,
    type ReduceResult,
    resolveNextCinemaIntroFeatureTitle,
    resolvePhotoUrl,
    transition
} from './helpers';
import {
    beginQueueStep,
    commitPlaybackLoad,
    executeSegmentSkip
} from './playbackLifecycle';
import { handlePlayerPlaying } from './playerLifecycleEvents';
import { matchingPrefetch } from './prefetch';

export type PlayerProgressEvent = Extract<
    ReceiverEvent,
    {
        readonly type:
            | 'MediaFinished'
            | 'OverlayTimerExpired'
            | 'PhotoLoaded'
            | 'PlayerTimeUpdate';
    }
>;

interface OverlayExpiryFlags {
    readonly clearOsdToast: boolean;
    readonly clearPendingSync: boolean;
    readonly clearPhotoCaption: boolean;
    readonly clearSegmentToast: boolean;
    readonly clearTrickplay: boolean;
}

const FIRST_FRAME_TIME_ADVANCE_MAX_SEC = 2.5;
const UP_NEXT_MIN_DURATION_SEC = 60;

const PLAYER_PROGRESS_EVENT_TYPES: Readonly<
    Record<PlayerProgressEvent['type'], true>
> = Object.freeze({
    MediaFinished: true,
    OverlayTimerExpired: true,
    PhotoLoaded: true,
    PlayerTimeUpdate: true
});

/**
 * Type guard identifying time-update, photo-loaded, overlay-timer, and media-finished ReceiverEvents.
 * @param event - Incoming ReceiverEvent.
 * @returns True when event belongs to PlayerProgressEvent.
 */
export function isPlayerProgressEvent(
    event: ReceiverEvent
): event is PlayerProgressEvent {
    return Object.prototype.hasOwnProperty.call(
        PLAYER_PROGRESS_EVENT_TYPES,
        event.type
    );
}

/**
 * Append StartBackdropRotation when the receiver is authenticated.
 * @param state - Current ReceiverState.
 * @param effects - Mutable effect list.
 */
function appendBackdropRotationIfAuthed(
    state: ReceiverState,
    effects: ReceiverEffect[]
): void {
    if (state.auth !== null) {
        effects.push({ type: 'StartBackdropRotation' });
    }
}

/**
 * Compute which transient HUD overlays have reached or passed their expiration timestamp.
 * @param state - Current ReceiverState.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Expiration flags for each overlay surface.
 */
function computeOverlayExpiryFlags(
    state: ReceiverState,
    nowMs: number
): OverlayExpiryFlags {
    return {
        clearOsdToast:
            state.osdToast !== null && nowMs >= state.osdToast.expiresAtMs,
        clearPendingSync:
            state.syncPlay.pendingSyncUntilMs !== null &&
            nowMs >= state.syncPlay.pendingSyncUntilMs,
        clearPhotoCaption:
            state.photoCaptionVisibleUntilMs > 0 &&
            nowMs >= state.photoCaptionVisibleUntilMs,
        clearSegmentToast:
            state.segmentToast !== null &&
            nowMs >= state.segmentToast.expiresAtMs,
        clearTrickplay:
            state.trickplayPreview !== null &&
            nowMs >= state.trickplayVisibleUntilMs
    };
}

/**
 * Apply computed overlay expiration flags to ReceiverState without mutating unaffected fields.
 * @param state - Current ReceiverState.
 * @param flags - Computed OverlayExpiryFlags.
 * @returns Frozen ReduceResult with expired overlays cleared.
 */
function applyExpiredOverlayCleanup(
    state: ReceiverState,
    flags: OverlayExpiryFlags
): ReduceResult {
    return transition({
        ...state,
        ...(flags.clearOsdToast ? { osdToast: null } : {}),
        ...(flags.clearPhotoCaption ? { photoCaptionVisibleUntilMs: 0 } : {}),
        ...(flags.clearSegmentToast ? { segmentToast: null } : {}),
        ...(flags.clearPendingSync
            ? {
                  syncPlay: Object.freeze({
                      ...state.syncPlay,
                      pendingSyncUntilMs: null
                  })
              }
            : {}),
        ...(flags.clearTrickplay
            ? {
                  trickplayBlobUrl: null,
                  trickplayPreview: null,
                  trickplayVisibleUntilMs: 0
              }
            : {})
    });
}

/**
 * Expire transient HUD overlays (toasts, trickplay, photo caption, SyncPlay resync) and advance skipped error items when overlay timers fire.
 * @param state - Current ReceiverState.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
function handleOverlayTimerExpired(
    state: ReceiverState,
    nowMs: number
): ReduceResult {
    if (
        state.recoveryError?.skipNextAtMs !== undefined &&
        nowMs >= state.recoveryError.skipNextAtMs
    ) {
        const step = advanceQueue(state.queue, state.repeatMode);

        if (step.item !== null) {
            return beginQueueStep(state, step);
        }

        return transition(
            {
                ...state,
                networkRetryAttempt: 0,
                overlayIntent: 'waiting',
                pendingPlayOptions: null,
                recoveryError: null
            },
            state.auth !== null ? [{ type: 'StartBackdropRotation' }] : []
        );
    }

    const flags = computeOverlayExpiryFlags(state, nowMs);

    if (
        !flags.clearSegmentToast &&
        !flags.clearOsdToast &&
        !flags.clearTrickplay &&
        !flags.clearPhotoCaption &&
        !flags.clearPendingSync
    ) {
        return transition(state);
    }

    return applyExpiredOverlayCleanup(state, flags);
}

/**
 * Mark an active photo as rendered, start caption fade and slideshow advance timers, and prefetch the next photo in the queue.
 * @param state - Current ReceiverState.
 * @param event - Incoming PhotoLoaded event.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
function handlePhotoLoaded(
    state: ReceiverState,
    event: Extract<PlayerProgressEvent, { readonly type: 'PhotoLoaded' }>,
    nowMs: number
): ReduceResult {
    const item = state.session.item;

    if (item === null || !isPhotoItem(item) || item.Id !== event.itemId) {
        return transition(state);
    }

    const effects: ReceiverEffect[] = [
        { type: 'StopBackdropRotation' },
        {
            delayMs: PHOTO_CAPTION_DURATION_MS,
            timerId: 'photo_caption',
            type: 'ScheduleOverlayTimer'
        }
    ];

    if (state.preferences.photoSlideshowSec > 0) {
        effects.push({
            delayMs: state.preferences.photoSlideshowSec * 1_000,
            timerId: 'photo_slide',
            type: 'ScheduleOverlayTimer'
        });
    }

    const nextEntry = getNextQueueItem(state.queue, state.repeatMode);

    if (
        nextEntry !== null &&
        nextEntry.index !== state.queue.currentIndex &&
        isPhotoItem(nextEntry.item)
    ) {
        const nextUrl = resolvePhotoUrl(
            nextEntry.item,
            state.auth?.serverAddress ?? '',
            state.auth?.accessToken
        );

        if (nextUrl !== null) {
            effects.push({ type: 'PrefetchPhoto', url: nextUrl });
        }
    }

    return transition(
        {
            ...state,
            bufferingSinceMs: null,
            hasRenderedFirstFrame: true,
            pausedSinceMs: null,
            pendingItem: null,
            phase: 'playing',
            photoCaptionVisibleUntilMs: nowMs + PHOTO_CAPTION_DURATION_MS
        },
        effects
    );
}

/**
 * Determine whether a small forward time-update advance should promote a loading/buffering state to playing.
 * @param state - Current ReceiverState.
 * @param currentMediaTimeSec - Reported player time in seconds.
 * @returns True when playback has demonstrably started advancing frames.
 */
function shouldPromoteToPlayingOnTimeUpdate(
    state: ReceiverState,
    currentMediaTimeSec: number
): boolean {
    const isAwaitingPlay =
        state.phase === 'buffering' ||
        (!state.hasRenderedFirstFrame && state.phase === 'loading');

    return (
        isAwaitingPlay &&
        currentMediaTimeSec > 0 &&
        currentMediaTimeSec > state.currentMediaTimeSec &&
        currentMediaTimeSec - state.currentMediaTimeSec <=
            FIRST_FRAME_TIME_ADVANCE_MAX_SEC
    );
}

/**
 * Append PrefetchNextItem when entering the prefetch window for an unprefetched next queue item.
 * @param state - Current ReceiverState.
 * @param nextItem - Next queue item, or null.
 * @param inPrefetchWindow - True when inside the outro or configured Up-Next prefetch window.
 * @param effects - Mutable effect list.
 */
function maybeAppendNextItemPrefetch(
    state: ReceiverState,
    nextItem: ReturnType<typeof getNextQueueItem>,
    inPrefetchWindow: boolean,
    effects: ReceiverEffect[]
): void {
    if (!inPrefetchWindow || nextItem === null) {
        return;
    }

    const nextId = nextItem.item.Id;

    if (
        nextId !== undefined &&
        nextId.length > 0 &&
        matchingPrefetch(state, nextId) === null
    ) {
        effects.push({
            item: nextItem.item,
            revision: state.prefetchRevision,
            type: 'PrefetchNextItem'
        });
    }
}

/**
 * Compute video Up-Next countdown seconds (excluding Audio, AudioBook, and Photo items) and append PrefetchNextItem when entering the prefetch window.
 * @param state - Current ReceiverState.
 * @param evaluation - Evaluated MediaSegment state for the current position.
 * @param effectiveTimeSec - Effective playback position in seconds.
 * @param durationSec - Total item duration in seconds.
 * @param effects - Mutable effect list to append PrefetchNextItem into.
 * @returns Up-Next countdown seconds or null.
 */
function evaluateUpNextAndPrefetch(
    state: ReceiverState,
    evaluation: SegmentEvaluation,
    effectiveTimeSec: number,
    durationSec: number,
    effects: ReceiverEffect[]
): number | null {
    const nextQueueEntry = getNextQueueItem(state.queue, state.repeatMode);
    const isNextVideo =
        isVideoItem(state.session.item) &&
        nextQueueEntry !== null &&
        isVideoItem(nextQueueEntry.item);
    const remainingSec = durationSec - effectiveTimeSec;
    const upNextWindowSec = state.preferences.upNextWindowSec;
    const inUpNextWindow =
        isNextVideo &&
        (evaluation.inOutro ||
            (durationSec > UP_NEXT_MIN_DURATION_SEC &&
                remainingSec <= upNextWindowSec));
    const inPrefetchWindow =
        evaluation.inOutro ||
        (durationSec > 0 && remainingSec <= upNextWindowSec);

    maybeAppendNextItemPrefetch(
        state,
        nextQueueEntry,
        inPrefetchWindow,
        effects
    );

    if (!inUpNextWindow) {
        return null;
    }

    return evaluation.outroRemainingSec ?? Math.max(0, Math.ceil(remainingSec));
}

/**
 * Track current media time, auto-skip intro/recap/outro segments via unified segment skipping, trigger Up-Next/prefetch, and throttle progress reports.
 * @param state - Current ReceiverState.
 * @param event - Incoming PlayerTimeUpdate event.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
function handlePlayerTimeUpdate(
    state: ReceiverState,
    event: Extract<PlayerProgressEvent, { readonly type: 'PlayerTimeUpdate' }>,
    nowMs: number
): ReduceResult {
    if (
        isPlaybackPending(state) ||
        state.session.isChangingStream ||
        state.session.itemId === null
    ) {
        return transition(state);
    }

    const currentMediaTimeSec = event.currentMediaTimeSec;

    if (shouldPromoteToPlayingOnTimeUpdate(state, currentMediaTimeSec)) {
        return handlePlayerPlaying(
            state,
            {
                currentMediaTimeSec,
                type: 'PlayerPlaying'
            },
            nowMs
        );
    }

    const effectiveTimeSec = ticksToSeconds(
        computePositionTicks(state.session, currentMediaTimeSec)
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
        {
            autoSkipIntro: state.preferences.autoSkipIntro,
            autoSkipOutro: state.preferences.autoSkipOutro,
            autoSkipRecap: state.preferences.autoSkipRecap
        }
    );

    if (evaluation.autoSkipSegment !== null) {
        return executeSegmentSkip(
            {
                ...state,
                currentMediaTimeSec
            },
            evaluation.autoSkipSegment,
            durationSec,
            nowMs
        );
    }

    const effects: ReceiverEffect[] = [];
    const upNextCountdownSec = evaluateUpNextAndPrefetch(
        state,
        evaluation,
        effectiveTimeSec,
        durationSec,
        effects
    );
    const decision = evaluateProgressThrottle(state.progressThrottle, nowMs);
    const nextState: ReceiverState = {
        ...state,
        currentMediaTimeSec,
        progressThrottle: decision.nextState,
        upNextCountdownSec
    };

    if (decision.reportToSender) {
        const { params, senderData } = buildProgressPair(
            nextState,
            currentMediaTimeSec
        );

        effects.push({
            broadcastType: 'playbackprogress',
            params,
            reportToServer: decision.reportToServer,
            senderData,
            type: 'ReportProgress'
        });
    }

    return transition(nextState, effects);
}

/**
 * Determine whether an incoming MediaFinished event should be ignored as stale or interrupted.
 * Gates buffering ignore on !hasRenderedFirstFrame so EOF during post-start buffer drain is never swallowed.
 * @param state - Current ReceiverState.
 * @param event - Incoming MediaFinished event.
 * @returns True when the event should be ignored.
 */
function isIgnoredMediaFinished(
    state: ReceiverState,
    event: Extract<PlayerProgressEvent, { readonly type: 'MediaFinished' }>
): boolean {
    if (event.endedReason === 'INTERRUPTED') {
        return true;
    }

    if (
        state.phase === 'loading' ||
        (state.phase === 'buffering' && !state.hasRenderedFirstFrame)
    ) {
        return true;
    }

    return (
        event.playSessionId !== null &&
        event.playSessionId !== undefined &&
        event.playSessionId.length > 0 &&
        state.session.playSessionId !== null &&
        event.playSessionId !== state.session.playSessionId
    );
}

/**
 * Advance to the next queue item on END_OF_STREAM, committing an instant prefetched MediaLoadSpec when available.
 * @param state - Current ReceiverState before breadcrumb update.
 * @param withBreadcrumb - ReceiverState with media_finished breadcrumb recorded.
 * @param step - QueueStepResult containing a non-null next item.
 * @param effects - Accumulated stop/close effects.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult loading or resolving the next item.
 */
function advanceEndOfStreamQueue(
    state: ReceiverState,
    withBreadcrumb: ReceiverState,
    step: QueueStepResult & {
        readonly item: NonNullable<QueueStepResult['item']>;
    },
    effects: ReceiverEffect[],
    nowMs: number
): ReduceResult {
    const generation = state.loadGeneration + 1;
    const nextCinemaIntroFeatureTitle = resolveNextCinemaIntroFeatureTitle(
        state.cinemaIntroFeatureTitle,
        step.queue
    );
    const prefetched = matchingPrefetch(state, step.item.Id);

    if (prefetched !== null) {
        return commitPlaybackLoad(
            {
                ...withBreadcrumb,
                cinemaIntroFeatureTitle: nextCinemaIntroFeatureTitle,
                hasRenderedFirstFrame: false,
                loadGeneration: generation,
                queue: step.queue,
                recovery: createInitialRecoveryState(),
                recoveryReason: null,
                session: createEmptySession()
            },
            {
                currentMediaTimeSec: 0,
                generation,
                item: prefetched.item,
                loadSpec: prefetched.loadSpec,
                mediaSource: prefetched.mediaSource
            },
            nowMs,
            effects
        );
    }

    effects.push(
        { type: 'ClearClientSubtitle' },
        { type: 'ClearFontAttachments' },
        { type: 'ClearTrickplayCache' },
        {
            generation,
            item: step.item,
            options: { items: [] },
            skipItemLookup: false,
            type: 'ResolvePlayback'
        }
    );

    return transition(
        {
            ...withBreadcrumb,
            ...createClearedPlaybackFields(),
            cinemaIntroFeatureTitle: nextCinemaIntroFeatureTitle,
            loadGeneration: generation,
            pendingItem: step.item,
            phase: 'resolving',
            queue: step.queue,
            session: createEmptySession()
        },
        effects
    );
}

/**
 * Complete an END_OF_STREAM transition by honoring end-of-item sleep timer, advancing queue (with instant prefetch), or returning to idle.
 * @param state - Current ReceiverState before breadcrumb update.
 * @param withBreadcrumb - ReceiverState with media_finished breadcrumb recorded.
 * @param effects - Accumulated stop/close effects.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
function handleEndOfStream(
    state: ReceiverState,
    withBreadcrumb: ReceiverState,
    effects: ReceiverEffect[],
    nowMs: number
): ReduceResult {
    if (
        state.sleepTimer?.mode === 'end_of_item' &&
        state.cinemaIntroFeatureTitle === null
    ) {
        const osd = createOsdToast(
            'sleep',
            'amber',
            t('sleepTimerTriggered', state.locale),
            nowMs,
            OSD_STATUS_TOAST_DURATION_MS
        );

        effects.push(
            { type: 'ClearClientSubtitle' },
            { type: 'ClearFontAttachments' },
            { type: 'ClearTrickplayCache' }
        );
        appendBackdropRotationIfAuthed(state, effects);
        effects.push(osd.effect);

        return transition(
            {
                ...withBreadcrumb,
                ...createClearedPlaybackFields(),
                details: null,
                osdToast: osd.toast,
                overlayIntent: 'waiting',
                pendingItem: null,
                phase: 'idle',
                queue: createEmptyQueue(),
                session: createEmptySession(),
                sleepTimer: null
            },
            effects
        );
    }

    const shouldAdvance =
        state.preferences.autoPlayNext ||
        state.cinemaIntroFeatureTitle !== null;
    const step = shouldAdvance
        ? advanceQueue(state.queue, state.repeatMode)
        : null;

    if (step !== null && step.item !== null) {
        return advanceEndOfStreamQueue(
            state,
            withBreadcrumb,
            { item: step.item, queue: step.queue },
            effects,
            nowMs
        );
    }

    effects.push(
        { type: 'ClearClientSubtitle' },
        { type: 'ClearFontAttachments' },
        { type: 'ClearTrickplayCache' }
    );
    appendBackdropRotationIfAuthed(state, effects);

    return transition(
        {
            ...withBreadcrumb,
            ...createClearedPlaybackFields(),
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

/**
 * Complete a non-END_OF_STREAM MediaFinished transition, returning cleanly to idle waiting and updating playNextItemBool.
 * @param state - Current ReceiverState before breadcrumb update.
 * @param withBreadcrumb - ReceiverState with media_finished breadcrumb recorded.
 * @param effects - Accumulated stop/close effects.
 * @returns Frozen ReduceResult.
 */
function handleNonEndOfStreamFinish(
    state: ReceiverState,
    withBreadcrumb: ReceiverState,
    effects: ReceiverEffect[]
): ReduceResult {
    effects.push(
        { type: 'ClearClientSubtitle' },
        { type: 'ClearFontAttachments' },
        { type: 'ClearTrickplayCache' }
    );
    appendBackdropRotationIfAuthed(state, effects);

    const hasNext = getNextQueueItem(state.queue, state.repeatMode) !== null;

    return transition(
        {
            ...withBreadcrumb,
            ...createClearedPlaybackFields(),
            overlayIntent: 'waiting',
            pendingItem: null,
            phase: 'idle',
            session: patchPlaybackSession(state.session, {
                hasActiveClientSubtitle: false,
                liveStreamId: null,
                mediaSource: null,
                playNextItemBool: hasNext
            })
        },
        effects
    );
}

/**
 * Handle CAF MediaFinished events, filtering stale loads and advancing the queue (with instant prefetch when ready).
 * @param state - Current ReceiverState.
 * @param event - Incoming MediaFinished event.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
function handleMediaFinished(
    state: ReceiverState,
    event: Extract<PlayerProgressEvent, { readonly type: 'MediaFinished' }>,
    nowMs: number
): ReduceResult {
    if (isPlaybackPending(state)) {
        return transition(state);
    }

    if (state.session.isChangingStream) {
        return transition({
            ...state,
            session: patchPlaybackSession(state.session, {
                isChangingStream: false
            })
        });
    }

    if (isIgnoredMediaFinished(state, event)) {
        return transition(state);
    }

    const withBreadcrumb: ReceiverState = {
        ...state,
        breadcrumbs: recordBreadcrumb(
            state,
            'media_finished',
            event.endedReason,
            nowMs
        )
    };
    const effects: ReceiverEffect[] = [{ type: 'StopTranscoderPing' }];

    if (state.session.itemId !== null && state.session.playSessionId !== null) {
        const { params, senderData } = buildProgressPair(
            state,
            event.currentMediaTimeSec
        );

        effects.push({ params, senderData, type: 'ReportStopped' });
    }

    const closeLive = maybeCloseLiveStreamEffect(state.session.liveStreamId);

    if (closeLive !== null) {
        effects.push(closeLive);
    }

    if (event.endedReason === 'END_OF_STREAM') {
        return handleEndOfStream(state, withBreadcrumb, effects, nowMs);
    }

    return handleNonEndOfStreamFinish(state, withBreadcrumb, effects);
}

/**
 * Exhaustive sub-dispatcher for time-update, photo-loaded, overlay-timer, and media-finished ReceiverEvents.
 * @param state - Current immutable ReceiverState.
 * @param event - Narrowed PlayerProgressEvent.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
export function reducePlayerProgressEvent(
    state: ReceiverState,
    event: PlayerProgressEvent,
    nowMs: number
): ReduceResult {
    switch (event.type) {
        case 'MediaFinished':
            return handleMediaFinished(state, event, nowMs);
        case 'OverlayTimerExpired':
            return handleOverlayTimerExpired(state, nowMs);
        case 'PhotoLoaded':
            return handlePhotoLoaded(state, event, nowMs);
        case 'PlayerTimeUpdate':
            return handlePlayerTimeUpdate(state, event, nowMs);
    }
}
