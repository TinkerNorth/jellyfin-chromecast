import { resolveDeliveredStream } from '../deliveredStream';
import {
    getStreamByIndex,
    secondsToTicks,
    ticksToSeconds
} from '../mediaSource';
import { formatResolutionFailureBanner } from '../networkDiagnostics';
import {
    advanceQueue,
    createEmptyQueue,
    createQueue,
    getCurrentQueueItem,
    getNextQueueItem
} from '../queue';
import {
    computeNextRecoveryStep,
    createInitialRecoveryState
} from '../recovery';
import {
    computePositionTicks,
    createEmptySession,
    evaluateProgressThrottle,
    patchPlaybackSession,
    type PlaybackSession
} from '../reporting';
import { evaluateMediaSegments, formatSegmentSkipLabel } from '../segments';
import type { ReceiverEffect, ReceiverEvent, ReceiverState } from '../state';
import { resolveClientSubtitleSpec } from '../subtitles';
import {
    beginStreamReload,
    buildProgressPair,
    buildReloadOptions,
    clampPlaybackRate,
    commitPlaybackLoad,
    createClearedPlaybackFields,
    maybeCloseLiveStreamEffect,
    MEDIA_BADGES_DURATION_MS,
    type ReduceResult,
    transition
} from './helpers';

const SEGMENT_TOAST_DURATION_MS = 3_500;
const STALL_NUDGE_OFFSET_SEC = 0.1;
const UP_NEXT_MIN_DURATION_SEC = 60;
const UP_NEXT_WINDOW_SEC = 30;

/**
 * Check whether the session's active subtitle track is client-rendered (PGS/ASS/SSA).
 * @param session - Active PlaybackSession.
 * @param serverAddress - Active Jellyfin server base URL.
 * @returns True when an external client-rendered subtitle track is currently selected.
 */
function isSessionClientSubtitleActive(
    session: PlaybackSession,
    serverAddress: string
): boolean {
    const subIdx = session.subtitleStreamIndex;
    const activeSubStream =
        subIdx != null && subIdx >= 0
            ? getStreamByIndex(
                  session.mediaSource?.MediaStreams ?? [],
                  'Subtitle',
                  subIdx
              )
            : undefined;

    return resolveClientSubtitleSpec(activeSubStream, serverAddress) !== null;
}

/**
 * Extract active video, audio, and client-subtitle stream traits needed for surgical multi-step error recovery.
 * @param session - Active PlaybackSession.
 * @param serverAddress - Active Jellyfin server base URL.
 * @param detailedErrorCode - Optional CAF detailed error code.
 * @returns Recovery evaluation context object.
 */
function buildRecoveryContext(
    session: PlaybackSession,
    serverAddress: string,
    detailedErrorCode?: string
): Readonly<{
    detailedErrorCode?: string;
    isClientSubtitleActive: boolean;
    isDolbyVisionActive: boolean;
    isHdrActive: boolean;
    isHevcOrAv1Active: boolean;
    isSurroundActive: boolean;
    isTranscoding: boolean;
}> {
    const delivered = resolveDeliveredStream(session);
    const videoCodec = delivered?.videoCodec?.toLowerCase();
    const isHevcOrAv1Active =
        videoCodec === 'hevc' || videoCodec === 'h265' || videoCodec === 'av1';
    const isClientSubtitleActive = isSessionClientSubtitleActive(
        session,
        serverAddress
    );

    return {
        detailedErrorCode,
        isClientSubtitleActive,
        isDolbyVisionActive: delivered?.hdrLabel === 'Dolby Vision',
        isHdrActive: delivered?.isHdrDelivered ?? false,
        isHevcOrAv1Active,
        isSurroundActive: (delivered?.audioChannels ?? 0) > 2,
        isTranscoding: session.playMethod === 'Transcode'
    };
}

/**
 * Clean up playback and broadcast a fatal playback error once recovery steps are exhausted.
 * @param state - Current ReceiverState.
 * @param errorBanner - Human-readable error message for the TV error banner.
 * @param detailedErrorCode - Optional CAF error code broadcast to senders.
 * @returns Frozen ReduceResult returning to idle.
 */
function buildExhaustedFailureResult(
    state: ReceiverState,
    errorBanner: string,
    detailedErrorCode?: string
): ReduceResult {
    const session = state.session;
    const effects: ReceiverEffect[] = [
        { type: 'StopTranscoderPing' },
        { type: 'ClearClientSubtitle' },
        { type: 'ClearFontAttachments' },
        { type: 'ClearTrickplayCache' }
    ];

    if (session.playMethod === 'Transcode' && session.playSessionId) {
        effects.push({
            playSessionId: session.playSessionId,
            type: 'StopActiveEncodings'
        });
    }

    const closeLive = maybeCloseLiveStreamEffect(session.liveStreamId);

    if (closeLive) {
        effects.push(closeLive);
    }

    effects.push({
        message: {
            message: detailedErrorCode ?? 'PlaybackError',
            type: 'playbackerror'
        },
        type: 'BroadcastBus'
    });

    return transition(
        {
            ...state,
            errorBanner,
            loadGeneration: state.loadGeneration + 1,
            pendingItem: null,
            phase: 'idle',
            prefetchedNext: null,
            segmentToast: null,
            session: patchPlaybackSession(session, {
                isChangingStream: false,
                liveStreamId: null
            }),
            trickplayBlobUrl: null,
            trickplayPreview: null,
            trickplayVisibleUntilMs: 0,
            upNextCountdownSec: null
        },
        effects
    );
}

/**
 * Run surgical multi-step playback recovery or tear down playback when recovery is exhausted.
 * @param state - Current ReceiverState.
 * @param currentMediaTimeSec - Current CAF playback time in seconds.
 * @param detailedErrorCode - Optional CAF error code or stall marker.
 * @returns Frozen ReduceResult.
 */
function runRecoveryOrFail(
    state: ReceiverState,
    currentMediaTimeSec: number,
    detailedErrorCode?: string
): ReduceResult {
    const session = state.session;

    if (session.item) {
        const step = computeNextRecoveryStep(
            state.recovery,
            buildRecoveryContext(
                session,
                state.auth?.serverAddress ?? '',
                detailedErrorCode
            )
        );

        if (step.kind === 'retry') {
            const positionTicks = computePositionTicks(
                session,
                currentMediaTimeSec
            );

            return beginStreamReload(
                {
                    ...state,
                    errorBanner: null,
                    recovery: step.nextRecovery
                },
                buildReloadOptions(session, {
                    ...(step.forceTranscode ? { forceTranscode: true } : {}),
                    startPositionTicks: positionTicks
                }),
                step.forceTranscode
            );
        }

        return buildExhaustedFailureResult(
            state,
            step.message,
            detailedErrorCode
        );
    }

    return buildExhaustedFailureResult(
        state,
        `Playback failed (${detailedErrorCode ?? 'MediaError'})`,
        detailedErrorCode
    );
}

/**
 * Store loaded media segments (Intro, Recap, Outro, Commercial, Preview) for the active item.
 * @param state - Current ReceiverState.
 * @param event - Incoming MediaSegmentsLoaded event.
 * @returns Frozen ReduceResult.
 */
export function handleMediaSegmentsLoaded(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'MediaSegmentsLoaded' }>
): ReduceResult {
    if (event.itemId !== state.session.itemId) {
        return transition(state);
    }

    return transition({
        ...state,
        segments: Object.freeze([...event.segments]),
        skippedSegmentIds: Object.freeze([])
    });
}

/**
 * Store loaded synced or static lyrics for the active audio item.
 * @param state - Current ReceiverState.
 * @param event - Incoming LyricsLoaded event.
 * @returns Frozen ReduceResult.
 */
export function handleLyricsLoaded(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'LyricsLoaded' }>
): ReduceResult {
    if (event.itemId !== state.session.itemId) {
        return transition(state);
    }

    return transition({
        ...state,
        lyrics: Object.freeze([...event.lines])
    });
}

/**
 * Store the resolved object URL for the active Trickplay tile once fetched via authenticated binary request.
 * @param state - Current ReceiverState.
 * @param event - Incoming TrickplayTileLoaded event.
 * @returns Frozen ReduceResult.
 */
export function handleTrickplayTileLoaded(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'TrickplayTileLoaded' }>
): ReduceResult {
    if (state.trickplayPreview?.url !== event.sourceUrl) {
        return transition(state);
    }

    return transition({
        ...state,
        trickplayBlobUrl: event.blobUrl
    });
}

/**
 * Cache a prefetched next queue item's PlaybackInfo and MediaLoadSpec for gapless transitions.
 * @param state - Current ReceiverState.
 * @param event - Incoming NextItemPrefetched event.
 * @returns Frozen ReduceResult.
 */
export function handleNextItemPrefetched(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'NextItemPrefetched' }>
): ReduceResult {
    return transition({
        ...state,
        prefetchedNext: event.prefetched
    });
}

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
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
export function handlePlaybackReady(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'PlaybackReady' }>,
    nowMs: number
): ReduceResult {
    if (event.generation !== state.loadGeneration) {
        return transition(state);
    }

    return commitPlaybackLoad(state, event, nowMs);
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

    const nextSession = patchPlaybackSession(state.session, {
        isChangingStream: false,
        liveStreamId: null
    });
    const errorBanner = formatResolutionFailureBanner({
        errorCode: event.errorCode,
        httpStatus: event.httpStatus,
        isConnectionError: event.isConnectionError,
        isTimeout: event.isTimeout,
        serverAddress: state.auth?.serverAddress
    });

    effects.push({
        message: event.isConnectionError
            ? { message: errorBanner, type: 'connectionerror' }
            : {
                  message: event.errorCode,
                  type: 'playbackerror'
              },
        type: 'BroadcastBus'
    });

    return transition(
        {
            ...state,
            ...createClearedPlaybackFields(),
            errorBanner,
            loadGeneration: state.loadGeneration + 1,
            pendingItem: null,
            phase: 'idle',
            session: nextSession
        },
        effects
    );
}

/**
 * Apply initial CAF VTT subtitle track selection and appearance once CAF finishes loading media.
 * Passes null when the active subtitle track is rendered by the client PGS/ASS canvas.
 * @param state - Current ReceiverState.
 * @returns Frozen ReduceResult.
 */
export function handlePlayerLoadComplete(state: ReceiverState): ReduceResult {
    const subIdx = state.session.subtitleStreamIndex;
    const isClientRendered = isSessionClientSubtitleActive(
        state.session,
        state.auth?.serverAddress ?? ''
    );

    return transition(state, [
        {
            appearance: state.subtitleAppearance,
            trackIndex: isClientRendered ? null : subIdx,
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
 * Refreshes the transient media badge timer on initial playback start so badges remain visible after slow transcode spin-up.
 * @param state - Current ReceiverState.
 * @param event - Incoming PlayerPlaying event.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
export function handlePlayerPlaying(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'PlayerPlaying' }>,
    nowMs: number
): ReduceResult {
    const effects: ReceiverEffect[] = [{ type: 'StopBackdropRotation' }];
    const clearedSession = patchPlaybackSession(state.session, {
        isChangingStream: false
    });

    if (!clearedSession.itemId) {
        return transition(
            {
                ...state,
                currentMediaTimeSec: event.currentMediaTimeSec,
                pendingItem: null,
                phase: 'playing',
                session: clearedSession
            },
            effects
        );
    }

    const nextStateBase: ReceiverState = {
        ...state,
        currentMediaTimeSec: event.currentMediaTimeSec,
        mediaBadgesVisibleUntilMs: clearedSession.hasReportedStart
            ? state.mediaBadgesVisibleUntilMs
            : nowMs + MEDIA_BADGES_DURATION_MS,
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
        currentMediaTimeSec: event.currentMediaTimeSec,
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
 * Record a CAF playback rate change event and report playstatechange to server and senders when active.
 * @param state - Current ReceiverState.
 * @param event - Incoming PlayerRateChanged event.
 * @returns Frozen ReduceResult.
 */
export function handlePlayerRateChanged(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'PlayerRateChanged' }>
): ReduceResult {
    const playbackRate = clampPlaybackRate(event.playbackRate);
    const nextState: ReceiverState = {
        ...state,
        currentMediaTimeSec: event.currentMediaTimeSec,
        playbackRate,
        session: patchPlaybackSession(state.session, { playbackRate })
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
 * Track current media time, auto-skip intro/recap segments, trigger Up-Next/prefetch, and throttle progress reports.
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

    const effects: ReceiverEffect[] = [];
    const currentMediaTimeSec = event.currentMediaTimeSec;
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
        state.preferences
    );
    let nextSkippedIds = state.skippedSegmentIds;
    let nextSegmentToast = state.segmentToast;

    if (evaluation.autoSkipSegment) {
        nextSkippedIds = Object.freeze([
            ...state.skippedSegmentIds,
            evaluation.autoSkipSegment.id
        ]);
        nextSegmentToast = Object.freeze({
            expiresAtMs: nowMs + SEGMENT_TOAST_DURATION_MS,
            label: formatSegmentSkipLabel(
                evaluation.autoSkipSegment.type,
                state.locale
            )
        });

        if (!state.session.canClientSeek) {
            return beginStreamReload(
                {
                    ...state,
                    currentMediaTimeSec,
                    segmentToast: nextSegmentToast,
                    skippedSegmentIds: nextSkippedIds
                },
                buildReloadOptions(state.session, {
                    startPositionTicks: secondsToTicks(
                        evaluation.autoSkipSegment.endSec
                    )
                })
            );
        }

        effects.push({
            positionSec: evaluation.autoSkipSegment.endSec,
            type: 'PlayerSeek'
        });
    }

    const isVideo = state.session.item?.MediaType?.toLowerCase() !== 'audio';
    const nextQueueEntry = getNextQueueItem(state.queue, state.repeatMode);
    const isNextVideo =
        isVideo &&
        nextQueueEntry !== null &&
        nextQueueEntry.item.MediaType?.toLowerCase() !== 'audio';
    const remainingSec = durationSec - effectiveTimeSec;
    const inUpNextWindow =
        isNextVideo &&
        (evaluation.inOutro ||
            (durationSec > UP_NEXT_MIN_DURATION_SEC &&
                remainingSec <= UP_NEXT_WINDOW_SEC));
    const inPrefetchWindow =
        nextQueueEntry !== null &&
        (evaluation.inOutro ||
            (durationSec > 0 && remainingSec <= UP_NEXT_WINDOW_SEC));
    let upNextCountdownSec: number | null = null;

    if (inUpNextWindow) {
        upNextCountdownSec =
            evaluation.outroRemainingSec ??
            Math.max(0, Math.ceil(remainingSec));
    }

    if (
        inPrefetchWindow &&
        nextQueueEntry.item.Id &&
        state.prefetchedNext?.itemId !== nextQueueEntry.item.Id
    ) {
        effects.push({
            item: nextQueueEntry.item,
            type: 'PrefetchNextItem'
        });
    }

    const decision = evaluateProgressThrottle(state.progressThrottle, nowMs);
    const nextState: ReceiverState = {
        ...state,
        currentMediaTimeSec,
        progressThrottle: decision.nextState,
        segmentToast: nextSegmentToast,
        skippedSegmentIds: nextSkippedIds,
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
 * Handle player errors with surgical multi-step downgrade recovery before failing to idle with an error banner.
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

    return runRecoveryOrFail(
        state,
        event.currentMediaTimeSec,
        event.detailedErrorCode
    );
}

/**
 * Recover from a client-rendered PGS/ASS subtitle fetch or decode failure without ever downgrading video or killing playback.
 * @param state - Current ReceiverState.
 * @param event - Incoming ClientSubtitleLoadFailed event.
 * @returns Frozen ReduceResult.
 */
export function handleClientSubtitleLoadFailed(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'ClientSubtitleLoadFailed' }>
): ReduceResult {
    if (!state.session.itemId) {
        return transition(state);
    }

    const cleanupEffects: readonly ReceiverEffect[] = [
        { type: 'ClearClientSubtitle' },
        { type: 'ClearFontAttachments' }
    ];
    const isClientSubtitleActive = isSessionClientSubtitleActive(
        state.session,
        state.auth?.serverAddress ?? ''
    );

    if (
        isClientSubtitleActive &&
        !state.recovery.overrides.disableClientSubtitles &&
        state.session.item !== null
    ) {
        const positionTicks = computePositionTicks(
            state.session,
            event.currentMediaTimeSec
        );
        const nextRecovery = Object.freeze({
            ...state.recovery,
            overrides: Object.freeze({
                ...state.recovery.overrides,
                disableClientSubtitles: true
            })
        });

        return beginStreamReload(
            {
                ...state,
                errorBanner: null,
                recovery: nextRecovery
            },
            buildReloadOptions(state.session, {
                startPositionTicks: positionTicks
            }),
            false,
            cleanupEffects
        );
    }

    return transition(state, cleanupEffects);
}

/**
 * Recover from playback stalls by first nudging the playhead by +0.1s on client-seekable streams, then running multi-step recovery.
 * @param state - Current ReceiverState.
 * @param event - Incoming PlaybackStalled event.
 * @returns Frozen ReduceResult.
 */
export function handlePlaybackStalled(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'PlaybackStalled' }>
): ReduceResult {
    if (!state.session.itemId) {
        return transition(state);
    }

    if (state.session.canClientSeek && !state.recovery.stallNudgeUsed) {
        return transition(
            {
                ...state,
                recovery: Object.freeze({
                    ...state.recovery,
                    stallNudgeUsed: true
                })
            },
            [
                {
                    positionSec:
                        event.currentMediaTimeSec + STALL_NUDGE_OFFSET_SEC,
                    type: 'PlayerSeek'
                }
            ]
        );
    }

    return runRecoveryOrFail(
        state,
        event.currentMediaTimeSec,
        'PlaybackStalled'
    );
}

/**
 * Handle CAF MediaFinished events, filtering stale loads and advancing the queue (with instant prefetch when ready).
 * @param state - Current ReceiverState.
 * @param event - Incoming MediaFinished event.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
export function handleMediaFinished(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'MediaFinished' }>,
    nowMs: number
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

    const closeLive = maybeCloseLiveStreamEffect(state.session.liveStreamId);

    if (closeLive) {
        effects.push(closeLive);
    }

    if (event.endedReason === 'END_OF_STREAM') {
        const step = advanceQueue(state.queue, state.repeatMode);

        if (step.item) {
            const generation = state.loadGeneration + 1;

            const prefetched = state.prefetchedNext;

            if (step.item.Id && prefetched?.itemId === step.item.Id) {
                return commitPlaybackLoad(
                    {
                        ...state,
                        loadGeneration: generation,
                        queue: step.queue,
                        recovery: createInitialRecoveryState(),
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
                    ...state,
                    ...createClearedPlaybackFields(),
                    loadGeneration: generation,
                    pendingItem: step.item,
                    phase: 'resolving',
                    queue: step.queue,
                    session: createEmptySession()
                },
                effects
            );
        }

        effects.push(
            { type: 'ClearClientSubtitle' },
            { type: 'ClearFontAttachments' },
            { type: 'ClearTrickplayCache' },
            { type: 'StartBackdropRotation' }
        );

        return transition(
            {
                ...state,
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

    effects.push(
        { type: 'ClearClientSubtitle' },
        { type: 'ClearFontAttachments' },
        { type: 'ClearTrickplayCache' }
    );

    const hasNext = getNextQueueItem(state.queue, state.repeatMode);

    if (hasNext) {
        return transition(
            {
                ...state,
                ...createClearedPlaybackFields(),
                phase: 'idle',
                session: patchPlaybackSession(state.session, {
                    liveStreamId: null,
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
            ...createClearedPlaybackFields(),
            overlayIntent: 'waiting',
            pendingItem: null,
            phase: 'idle',
            session: patchPlaybackSession(state.session, {
                liveStreamId: null,
                playNextItemBool: false
            })
        },
        effects
    );
}
