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
    getNextQueueItem,
    type QueueStepResult
} from '../queue';
import { createInitialRecoveryState } from '../recovery';
import {
    createEmptySession,
    createPlaybackSession,
    patchPlaybackSession,
    type PlaybackSession
} from '../reporting';
import { formatSegmentSkipLabel, type MediaSegment } from '../segments';
import type { PlayOptions, ReceiverEffect, ReceiverState } from '../state';
import { resolveClientSubtitleSpec } from '../subtitles';
import {
    buildFontAttachmentEffect,
    buildLocalTeardownEffects,
    buildProgressPair,
    buildReloadOptions,
    cancelErrorTimers,
    createClearedPlaybackFields,
    createOsdToast,
    createStartLoadingFields,
    getClientSubtitleOptions,
    isSourceSwitch,
    maybeCloseLiveStreamEffect,
    OSD_STATUS_TOAST_DURATION_MS,
    type PlaybackCommitPayload,
    recordBreadcrumb,
    type ReduceResult,
    resolveMediaBadgesVisibleUntilMs,
    resolveNextCinemaIntroFeatureTitle,
    resolvePhotoUrl,
    SEGMENT_TOAST_DURATION_MS,
    transition
} from './helpers';
import { matchingPrefetch } from './prefetch';

interface OutroSkipContext {
    readonly durationSec: number;
    readonly nextState: ReceiverState;
    readonly nowMs: number;
    readonly segmentTimerEffect: ReceiverEffect;
    readonly segmentToast: NonNullable<ReceiverState['segmentToast']>;
    readonly state: ReceiverState;
    readonly target: MediaSegment;
}

/**
 * Append cleanup effects for any superseded playback session, transcoder, or live stream before committing a new load.
 * @param state - Current ReceiverState before the new load commits.
 * @param payload - Incoming PlaybackCommitPayload.
 * @param effects - Mutable effect list to append cleanup effects into.
 */
function appendSupersededSessionCleanup(
    state: ReceiverState,
    payload: PlaybackCommitPayload,
    effects: ReceiverEffect[]
): void {
    const prev = state.session;
    const wasChangingStream = prev.isChangingStream;

    if (
        !wasChangingStream &&
        prev.itemId !== null &&
        prev.playSessionId !== null
    ) {
        const { params, senderData } = buildProgressPair(
            state,
            payload.currentMediaTimeSec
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
        prev.playSessionId !== null
    ) {
        effects.push(
            { type: 'StopTranscoderPing' },
            {
                playSessionId: prev.playSessionId,
                type: 'StopActiveEncodings'
            }
        );
    }

    const closePrevLive =
        prev.liveStreamId !== payload.loadSpec.customData.liveStreamId
            ? maybeCloseLiveStreamEffect(prev.liveStreamId)
            : null;

    if (closePrevLive !== null) {
        effects.push(closePrevLive);
    }
}

/**
 * Commit a Photo item load directly into the photo viewer without invoking CAF video playback, stopping any superseded CAF media player stream first.
 * @param state - Current ReceiverState.
 * @param payload - Incoming PlaybackCommitPayload for the photo item.
 * @param rawNextSession - Unpatched PlaybackSession built for the photo item.
 * @param effects - Accumulated effect list including superseded session cleanup.
 * @returns Frozen ReduceResult transitioning into photo loading phase.
 */
function commitPhotoLoad(
    state: ReceiverState,
    payload: PlaybackCommitPayload,
    rawNextSession: PlaybackSession,
    effects: ReceiverEffect[]
): ReduceResult {
    const prev = state.session;
    const nextSession = patchPlaybackSession(rawNextSession, {
        hasReportedStart: true
    });
    const nextState: ReceiverState = {
        ...state,
        bufferingSinceMs: null,
        currentMediaTimeSec: 0,
        hasRenderedFirstFrame: false,
        lyrics: Object.freeze([]),
        mediaBadgesVisibleUntilMs: 0,
        networkRetryAttempt: 0,
        osdToast: null,
        pausedSinceMs: null,
        pendingItem: payload.item,
        pendingPlayOptions: null,
        pendingQueueRequest: null,
        phase: 'loading',
        photoCaptionVisibleUntilMs: 0,
        prefetchedNext: null,
        recovery: createInitialRecoveryState(),
        recoveryError: null,
        recoveryReason: null,
        segments: Object.freeze([]),
        segmentToast: null,
        session: nextSession,
        skippedSegmentIds: Object.freeze([]),
        subtitleOffsetMs: 0,
        telemetry: null,
        trickplayBlobUrl: null,
        trickplayPreview: null,
        trickplayVisibleUntilMs: 0,
        upNextCountdownSec: null
    };
    const { params, senderData } = buildProgressPair(nextState, 0);
    const photoUrl = resolvePhotoUrl(
        payload.item,
        state.auth?.serverAddress ?? '',
        state.auth?.accessToken
    );

    if (
        prev.itemId !== null &&
        prev.mediaSource !== null &&
        !isPhotoItem(prev.item)
    ) {
        effects.push({ type: 'PlayerStop' });
    }

    effects.push(
        { type: 'ClearClientSubtitle' },
        { type: 'ClearFontAttachments' },
        { timerId: 'photo_slide', type: 'CancelOverlayTimer' },
        { params, senderData, type: 'ReportStart' },
        {
            currentIndex: state.queue.currentIndex,
            items: state.queue.items,
            type: 'SyncCastQueue'
        }
    );

    if (photoUrl !== null) {
        effects.push({ type: 'PrefetchPhoto', url: photoUrl });
    }

    return transition(nextState, effects);
}

/**
 * Append optional playback-rate and metadata enrichment (lyrics/segments) effects for a non-photo media load.
 * @param state - Current ReceiverState.
 * @param payload - Incoming PlaybackCommitPayload.
 * @param itemId - Active PlaybackSession itemId.
 * @param isSameItem - True when reloading the same item in-place.
 * @param effects - Mutable effect list.
 */
function appendMediaEnrichmentEffects(
    state: ReceiverState,
    payload: PlaybackCommitPayload,
    itemId: string | null,
    isSameItem: boolean,
    effects: ReceiverEffect[]
): void {
    if (state.playbackRate !== 1) {
        effects.push({
            playbackRate: state.playbackRate,
            type: 'SetPlayerPlaybackRate'
        });
    }

    if (isSameItem || itemId === null || isAudiobookItem(payload.item)) {
        return;
    }

    const mediaType = payload.item.MediaType?.toLowerCase();

    if (mediaType === 'audio') {
        effects.push({
            itemId,
            type: 'FetchLyrics'
        });
    } else if (mediaType === 'video') {
        effects.push({
            itemId,
            type: 'FetchMediaSegments'
        });
    }
}

/**
 * Build the loading-phase ReceiverState for a committed non-photo media item, preserving per-item context on same-item reloads.
 * @param state - Current ReceiverState.
 * @param payload - Incoming PlaybackCommitPayload.
 * @param committedSession - Committed PlaybackSession with client-subtitle flag set.
 * @param isSameItem - True when reloading the same item in-place.
 * @param nowMs - Current timestamp in milliseconds for HUD badge timers.
 * @returns Next immutable ReceiverState.
 */
function buildMediaLoadState(
    state: ReceiverState,
    payload: PlaybackCommitPayload,
    committedSession: PlaybackSession,
    isSameItem: boolean,
    nowMs: number
): ReceiverState {
    const startSec = ticksToSeconds(
        payload.loadSpec.customData.startPositionTicks
    );
    const preserved = isSameItem
        ? {
              hasRenderedFirstFrame: state.hasRenderedFirstFrame,
              lyrics: state.lyrics,
              osdToast: state.osdToast,
              segments: state.segments,
              segmentToast: state.segmentToast,
              skippedSegmentIds: state.skippedSegmentIds,
              subtitleOffsetMs: state.subtitleOffsetMs,
              trickplayBlobUrl: state.trickplayBlobUrl,
              trickplayPreview: state.trickplayPreview,
              trickplayVisibleUntilMs: state.trickplayVisibleUntilMs
          }
        : {
              hasRenderedFirstFrame: false,
              lyrics: Object.freeze([]),
              osdToast: null,
              segments: Object.freeze([]),
              segmentToast: null,
              skippedSegmentIds: Object.freeze([]),
              subtitleOffsetMs: 0,
              trickplayBlobUrl: null,
              trickplayPreview: null,
              trickplayVisibleUntilMs: 0
          };

    return {
        ...state,
        ...preserved,
        bufferingSinceMs: null,
        currentMediaTimeSec: startSec,
        mediaBadgesVisibleUntilMs: resolveMediaBadgesVisibleUntilMs(
            nowMs,
            state.preferences
        ),
        networkRetryAttempt: 0,
        pausedSinceMs: null,
        pendingItem: payload.item,
        pendingPlayOptions: null,
        pendingQueueRequest: null,
        phase: 'loading',
        photoCaptionVisibleUntilMs: 0,
        prefetchedNext: null,
        recoveryError: null,
        session: committedSession,
        telemetry: null,
        upNextCountdownSec: null
    };
}

/**
 * Commit a non-photo audio or video MediaLoadSpec onto CAF along with client subtitles, font attachments, and metadata enrichments.
 * @param state - Current ReceiverState.
 * @param payload - Incoming PlaybackCommitPayload.
 * @param nextSession - Created PlaybackSession for the incoming media item.
 * @param isSameItem - True when reloading the same item in-place.
 * @param nowMs - Current timestamp in milliseconds for HUD badge timers.
 * @param effects - Accumulated effect list including superseded session cleanup.
 * @returns Frozen ReduceResult transitioning into media loading phase.
 */
function commitMediaLoad(
    state: ReceiverState,
    payload: PlaybackCommitPayload,
    nextSession: PlaybackSession,
    isSameItem: boolean,
    nowMs: number,
    effects: ReceiverEffect[]
): ReduceResult {
    const loadState =
        isSameItem || state.networkRetryAttempt > 0
            ? state
            : {
                  ...state,
                  recovery: createInitialRecoveryState(),
                  recoveryReason: null
              };
    const defaultSubtitleStream =
        nextSession.subtitleStreamIndex !== null &&
        nextSession.subtitleStreamIndex >= 0
            ? getStreamByIndex(
                  payload.mediaSource.MediaStreams ?? [],
                  'Subtitle',
                  nextSession.subtitleStreamIndex
              )
            : undefined;
    const clientSub = resolveClientSubtitleSpec(
        defaultSubtitleStream,
        state.auth?.serverAddress ?? '',
        getClientSubtitleOptions(
            state.preferences,
            loadState.recovery.overrides
        )
    );
    const committedSession = patchPlaybackSession(nextSession, {
        hasActiveClientSubtitle: clientSub !== null
    });

    effects.push(
        {
            seconds: nextSession.playMethod === 'DirectPlay' ? 2 : 5,
            type: 'SetAutoResumeDuration'
        },
        {
            generation: payload.generation,
            item: payload.item,
            loadSpec: payload.loadSpec,
            type: 'LoadMediaOnPlayer'
        },
        clientSub !== null
            ? {
                  format: clientSub.format,
                  type: 'LoadClientSubtitle',
                  url: clientSub.url
              }
            : { type: 'ClearClientSubtitle' },
        buildFontAttachmentEffect(
            clientSub?.format ?? null,
            nextSession.itemId,
            nextSession.mediaSourceId,
            payload.mediaSource.MediaAttachments
        ),
        {
            currentIndex: state.queue.currentIndex,
            items: state.queue.items,
            type: 'SyncCastQueue'
        }
    );
    appendMediaEnrichmentEffects(
        state,
        payload,
        nextSession.itemId,
        isSameItem,
        effects
    );

    return transition(
        buildMediaLoadState(
            loadState,
            payload,
            committedSession,
            isSameItem,
            nowMs
        ),
        effects
    );
}

/**
 * Commit a resolved or prefetched MediaLoadSpec, stopping any superseded session/transcode before loading on CAF or photo view.
 * @param state - Current ReceiverState.
 * @param payload - Resolved item, mediaSource, MediaLoadSpec, generation, and stop timestamp.
 * @param nowMs - Current timestamp in milliseconds for HUD badge timers.
 * @param leadingEffects - Optional side effects to emit before session cleanup and load effects.
 * @returns Frozen ReduceResult transitioning into the loading phase.
 */
export function commitPlaybackLoad(
    state: ReceiverState,
    payload: PlaybackCommitPayload,
    nowMs: number,
    leadingEffects: readonly ReceiverEffect[] = []
): ReduceResult {
    const effects: ReceiverEffect[] = [...leadingEffects];
    const prev = state.session;
    const wasChangingStream = prev.isChangingStream;

    appendSupersededSessionCleanup(state, payload, effects);

    const isPhoto = isPhotoItem(payload.item);
    const nextSession = createPlaybackSession(
        payload.loadSpec.customData,
        payload.item,
        payload.mediaSource,
        wasChangingStream,
        (prev.hasFallenBackToTranscode && wasChangingStream) ||
            state.pendingPlayOptions?.forceTranscode === true,
        isPhoto ? 1 : state.playbackRate
    );
    const isSameItem =
        (wasChangingStream || state.phase !== 'resolving') &&
        prev.itemId !== null &&
        nextSession.itemId !== null &&
        prev.itemId === nextSession.itemId;

    if (!isSameItem) {
        effects.push(
            { type: 'ClearTrickplayCache' },
            { timerId: 'osd', type: 'CancelOverlayTimer' }
        );
    }

    if (isPhoto) {
        return commitPhotoLoad(state, payload, nextSession, effects);
    }

    return commitMediaLoad(
        state,
        payload,
        nextSession,
        isSameItem,
        nowMs,
        effects
    );
}

/**
 * Begin a stream reload for the currently active item (seek, audio/subtitle switch, or fallback).
 * @param state - Current ReceiverState.
 * @param options - Stream reload PlayOptions.
 * @param leadingEffects - Optional side effects to emit before resolving playback.
 * @returns ReduceResult scheduling playback resolution.
 */
export function beginStreamReload(
    state: ReceiverState,
    options: PlayOptions,
    leadingEffects: readonly ReceiverEffect[] = []
): ReduceResult {
    if (state.session.item === null) {
        return transition(state);
    }

    const generation = state.loadGeneration + 1;
    const switchingSource = isSourceSwitch(
        state.session,
        options.mediaSourceId
    );
    const nextSession = patchPlaybackSession(state.session, {
        hasFallenBackToTranscode: options.forceTranscode === true,
        isChangingStream: true
    });

    return transition(
        {
            ...state,
            bufferingSinceMs: null,
            loadGeneration: generation,
            pausedSinceMs: null,
            pendingItem: state.session.item,
            pendingPlayOptions: options,
            pendingQueueRequest: null,
            phase: 'resolving',
            recovery: switchingSource
                ? createInitialRecoveryState()
                : state.recovery,
            recoveryReason: switchingSource ? null : state.recoveryReason,
            session: nextSession
        },
        [
            ...leadingEffects,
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
 * Transition to resolving the next or previous queue item when a queue step yields an item.
 * @param state - Current ReceiverState.
 * @param step - Computed QueueStepResult.
 * @param leadingEffects - Optional side effects to emit before playback resolution.
 * @returns ReduceResult scheduling playback resolution or no-op.
 */
export function beginQueueStep(
    state: ReceiverState,
    step: QueueStepResult,
    leadingEffects: readonly ReceiverEffect[] = []
): ReduceResult {
    if (step.item === null) {
        return transition(state);
    }

    const generation = state.loadGeneration + 1;

    return transition(
        {
            ...state,
            ...createStartLoadingFields(state.session),
            cinemaIntroFeatureTitle: resolveNextCinemaIntroFeatureTitle(
                state.cinemaIntroFeatureTitle,
                step.queue
            ),
            loadGeneration: generation,
            pendingItem: step.item,
            phase: 'resolving',
            prefetchedNext: null,
            queue: step.queue
        },
        [
            ...leadingEffects,
            ...cancelErrorTimers(),
            { timerId: 'buffering', type: 'CancelOverlayTimer' },
            { timerId: 'pause_dim', type: 'CancelOverlayTimer' },
            { timerId: 'osd', type: 'CancelOverlayTimer' },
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

/**
 * Advance the playback queue to the next item, using a prefetched MediaLoadSpec instantly when available.
 * @param state - Current ReceiverState.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
export function advanceToNextTrack(
    state: ReceiverState,
    nowMs: number
): ReduceResult {
    const step = advanceQueue(state.queue, state.repeatMode);
    const prefetched = matchingPrefetch(state, step.item?.Id);

    if (prefetched !== null) {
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
                recovery: createInitialRecoveryState(),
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
 * Build standard timer cancellation, subtitle/trickplay cleanup, transcode stop, and live-stream close effects for teardown paths.
 * @param session - Active PlaybackSession being torn down.
 * @returns Mutable ReceiverEffect list containing base teardown effects.
 */
export function buildBaseTeardownEffects(
    session: PlaybackSession
): ReceiverEffect[] {
    const effects = buildLocalTeardownEffects();

    if (session.playMethod === 'Transcode' && session.playSessionId !== null) {
        effects.push({
            playSessionId: session.playSessionId,
            type: 'StopActiveEncodings'
        });
    }

    const closeLive = maybeCloseLiveStreamEffect(session.liveStreamId);

    if (closeLive !== null) {
        effects.push(closeLive);
    }

    return effects;
}

/**
 * Build an idle ReceiverState snapshot with cleared transient playback fields, incremented loadGeneration, and empty queue.
 * @param state - Current ReceiverState.
 * @param breadcrumbs - Updated diagnostic breadcrumbs.
 * @param session - Target PlaybackSession to store on the idle state.
 * @returns Next idle ReceiverState.
 */
export function buildIdleResetState(
    state: ReceiverState,
    breadcrumbs: ReceiverState['breadcrumbs'],
    session: PlaybackSession
): ReceiverState {
    return {
        ...state,
        ...createClearedPlaybackFields(),
        breadcrumbs,
        loadGeneration: state.loadGeneration + 1,
        overlayIntent: 'waiting',
        pendingItem: null,
        phase: 'idle',
        queue: createEmptyQueue(),
        session
    };
}

/**
 * Stop active playback and invalidate in-flight loads, preserving non-photo session IDs for CAF's subsequent MediaFinished.
 * @param state - Current ReceiverState.
 * @param fromNativeCaf - True when stop originated from native CAF STOP rather than a Jellyfin command.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
export function stopActivePlayback(
    state: ReceiverState,
    fromNativeCaf: boolean,
    nowMs: number
): ReduceResult {
    const breadcrumbs = recordBreadcrumb(
        state,
        'stop',
        fromNativeCaf ? 'caf' : 'command',
        nowMs
    );
    const effects = buildBaseTeardownEffects(state.session);

    if (isPhotoItem(state.session.item)) {
        if (
            state.session.itemId !== null &&
            state.session.playSessionId !== null
        ) {
            const { params, senderData } = buildProgressPair(state, 0);

            effects.push({ params, senderData, type: 'ReportStopped' });
        }

        if (state.auth !== null) {
            effects.push({ type: 'StartBackdropRotation' });
        }

        return transition(
            buildIdleResetState(state, breadcrumbs, createEmptySession()),
            effects
        );
    }

    if (!fromNativeCaf) {
        effects.push({ type: 'PlayerStop' });
    }

    const nextSession = patchPlaybackSession(state.session, {
        hasActiveClientSubtitle: false,
        isChangingStream: false,
        liveStreamId: null,
        mediaSource: null
    });

    return transition(
        buildIdleResetState(state, breadcrumbs, nextSession),
        effects
    );
}

/**
 * Execute an Outro or EOF-reaching segment skip, honoring end-of-item sleep timers, instant next-item prefetch, clamped seek, or graceful stop.
 * @param ctx - Outro skip context bundle.
 * @returns Frozen ReduceResult.
 */
function skipOutroOrEofSegment(ctx: OutroSkipContext): ReduceResult {
    const {
        durationSec,
        nextState,
        nowMs,
        segmentTimerEffect,
        segmentToast,
        state,
        target
    } = ctx;

    if (state.sleepTimer?.mode === 'end_of_item') {
        const osd = createOsdToast(
            'sleep',
            'amber',
            t('sleepTimerTriggered', state.locale),
            nowMs,
            OSD_STATUS_TOAST_DURATION_MS
        );
        const stopResult = stopActivePlayback(state, false, nowMs);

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
            [...stopResult.effects, { type: 'CancelSleepTimer' }, osd.effect]
        );
    }

    if (getNextQueueItem(state.queue, state.repeatMode) !== null) {
        const nextResult = advanceToNextTrack(nextState, nowMs);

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

    return stopActivePlayback(state, false, nowMs);
}

/**
 * Execute a manual or automatic skip for a resolved media segment, with unified Outro/EOF handling across auto-skip and manual skip.
 * @param state - Current ReceiverState.
 * @param target - Resolved skippable or auto-skippable MediaSegment.
 * @param durationSec - Total media duration in seconds, or 0 when unknown.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
export function executeSegmentSkip(
    state: ReceiverState,
    target: MediaSegment,
    durationSec: number,
    nowMs: number
): ReduceResult {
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
        return skipOutroOrEofSegment({
            durationSec,
            nextState,
            nowMs,
            segmentTimerEffect,
            segmentToast,
            state,
            target
        });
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
