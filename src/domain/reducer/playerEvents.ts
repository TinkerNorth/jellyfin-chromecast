import type { MediaStream } from '../../jellyfin/types';
import { resolveDeliveredStream } from '../deliveredStream';
import { formatDisplayName } from '../formatting';
import { t } from '../i18n';
import {
    getStreamByIndex,
    isPhotoItem,
    secondsToTicks,
    ticksToSeconds
} from '../mediaSource';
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
    buildStructuredRecoveryError,
    formatResolutionFailureBanner,
    type RecoveryErrorState
} from '../recoveryErrors';
import {
    computePositionTicks,
    createEmptySession,
    evaluateProgressThrottle,
    patchPlaybackSession,
    type PlaybackSession
} from '../reporting';
import { evaluateMediaSegments, formatSegmentSkipLabel } from '../segments';
import type {
    PlayOptions,
    ReceiverEffect,
    ReceiverEvent,
    ReceiverState
} from '../state';
import { resolveClientSubtitleSpec } from '../subtitles';
import {
    beginQueueStep,
    beginStreamReload,
    BUFFERING_DEBOUNCE_MS,
    buildProgressPair,
    buildReloadOptions,
    cancelErrorTimers,
    clampPlaybackRate,
    commitPlaybackLoad,
    createClearedPlaybackFields,
    createOsdToast,
    createStartLoadingFields,
    ERROR_AUTO_RETURN_MS,
    ERROR_SKIP_NEXT_MS,
    getClientSubtitleOptions,
    maybeCloseLiveStreamEffect,
    NETWORK_RETRY_DELAYS_MS,
    OSD_RECOVERY_TOAST_DURATION_MS,
    OSD_STATUS_TOAST_DURATION_MS,
    OSD_TOAST_DURATION_MS,
    PHOTO_CAPTION_DURATION_MS,
    recordBreadcrumb,
    type ReduceResult,
    resolveMediaBadgesVisibleUntilMs,
    resolveNextCinemaIntroFeatureTitle,
    resolvePhotoUrl,
    SEGMENT_TOAST_DURATION_MS,
    transition
} from './helpers';

const FIRST_FRAME_TIME_ADVANCE_MAX_SEC = 2.5;
const STALL_NUDGE_OFFSET_SEC = 0.1;
const UP_NEXT_MIN_DURATION_SEC = 60;

/**
 * Determine whether incoming CAF player phase events belong to a superseded resolution or tearing-down stop transition.
 * Preserves native-CAF PlayerPlaying/PlayerPaused from clean idle (where session.itemId is null).
 * @param state - Current ReceiverState.
 * @returns True when player phase events should be ignored as stale.
 */
function isStalePlayerEvent(state: ReceiverState): boolean {
    return (
        state.phase === 'resolving' ||
        (state.phase === 'idle' &&
            state.session.itemId !== null &&
            state.session.mediaSource === null)
    );
}

/**
 * Look up the active subtitle MediaStream from the session's MediaSource metadata.
 * @param session - Active PlaybackSession.
 * @returns Matching subtitle MediaStream or undefined.
 */
function getActiveSubtitleStream(
    session: PlaybackSession
): MediaStream | undefined {
    const subIdx = session.subtitleStreamIndex;

    return subIdx != null && subIdx >= 0
        ? getStreamByIndex(
              session.mediaSource?.MediaStreams ?? [],
              'Subtitle',
              subIdx
          )
        : undefined;
}

/**
 * Check whether the session's active subtitle track is client-rendered (VTT/PGS/ASS/SSA).
 * @param state - Current ReceiverState.
 * @returns True when an external client-rendered subtitle track is currently selected and enabled.
 */
function isSessionClientSubtitleActive(state: ReceiverState): boolean {
    return (
        resolveClientSubtitleSpec(
            getActiveSubtitleStream(state.session),
            state.auth?.serverAddress ?? '',
            getClientSubtitleOptions(
                state.preferences,
                state.recovery.overrides
            )
        ) !== null
    );
}

/**
 * Extract active video, audio, and client-subtitle stream traits needed for surgical multi-step error recovery.
 * @param state - Current ReceiverState.
 * @param detailedErrorCode - Optional CAF detailed error code.
 * @returns Recovery evaluation context object.
 */
function buildRecoveryContext(
    state: ReceiverState,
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
    const delivered = resolveDeliveredStream(state.session);
    const videoCodec = delivered?.videoCodec?.toLowerCase();
    const isHevcOrAv1Active =
        videoCodec === 'hevc' || videoCodec === 'h265' || videoCodec === 'av1';
    const isClientSubtitleActive = isSessionClientSubtitleActive(state);

    return {
        detailedErrorCode,
        isClientSubtitleActive,
        isDolbyVisionActive: delivered?.hdrLabel === 'Dolby Vision',
        isHdrActive: delivered?.isHdrDelivered ?? false,
        isHevcOrAv1Active,
        isSurroundActive: (delivered?.audioChannels ?? 0) > 2,
        isTranscoding: state.session.playMethod === 'Transcode'
    };
}

/**
 * Clean up playback, build a structured fatal error card, schedule auto-return, and broadcast playbackerror once recovery is exhausted.
 * @param state - Current ReceiverState.
 * @param errorBanner - Human-readable error message for the legacy TV error banner.
 * @param nowMs - Current timestamp in milliseconds.
 * @param detailedErrorCode - Optional CAF error code broadcast to senders.
 * @returns Frozen ReduceResult returning to idle with a structured RecoveryErrorState.
 */
function buildExhaustedFailureResult(
    state: ReceiverState,
    errorBanner: string,
    nowMs: number,
    detailedErrorCode?: string
): ReduceResult {
    const session = state.session;
    const effects: ReceiverEffect[] = [
        ...cancelErrorTimers(),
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

    const recoveryError = buildStructuredRecoveryError({
        autoReturnAtMs: nowMs + ERROR_AUTO_RETURN_MS,
        errorCode: detailedErrorCode ?? 'MediaError',
        isStall: detailedErrorCode === 'PlaybackStalled',
        itemTitle: session.item ? formatDisplayName(session.item) : undefined,
        locale: state.locale,
        serverAddress: state.auth?.serverAddress
    });

    effects.push(
        {
            message: {
                message: detailedErrorCode ?? 'PlaybackError',
                type: 'playbackerror'
            },
            type: 'BroadcastBus'
        },
        {
            delayMs: ERROR_AUTO_RETURN_MS,
            timerId: 'error_return',
            type: 'ScheduleOverlayTimer'
        }
    );

    return transition(
        {
            ...state,
            ...createClearedPlaybackFields(),
            errorBanner,
            loadGeneration: state.loadGeneration + 1,
            pendingItem: null,
            phase: 'idle',
            recoveryError,
            session: createEmptySession()
        },
        effects
    );
}

/**
 * Run surgical multi-step playback recovery or tear down playback when recovery is exhausted.
 * @param state - Current ReceiverState.
 * @param currentMediaTimeSec - Current CAF playback time in seconds.
 * @param nowMs - Current timestamp in milliseconds.
 * @param detailedErrorCode - Optional CAF error code or stall marker.
 * @returns Frozen ReduceResult.
 */
function runRecoveryOrFail(
    state: ReceiverState,
    currentMediaTimeSec: number,
    nowMs: number,
    detailedErrorCode?: string
): ReduceResult {
    const session = state.session;

    if (session.item) {
        const step = computeNextRecoveryStep(
            state.recovery,
            buildRecoveryContext(state, detailedErrorCode)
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
                    recovery: step.nextRecovery,
                    recoveryError: null,
                    recoveryReason: step.reason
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
            nowMs,
            detailedErrorCode
        );
    }

    return buildExhaustedFailureResult(
        state,
        `Playback failed (${detailedErrorCode ?? 'MediaError'})`,
        nowMs,
        detailedErrorCode
    );
}

/**
 * Clear an active error screen after its auto-return timeout and resume ambient waiting rotation when authenticated.
 * @param state - Current ReceiverState.
 * @returns Frozen ReduceResult.
 */
export function handleErrorScreenExpired(state: ReceiverState): ReduceResult {
    if (
        state.phase !== 'idle' ||
        (state.recoveryError === null && state.errorBanner === null)
    ) {
        return transition(state);
    }

    return transition(
        {
            ...state,
            errorBanner: null,
            networkRetryAttempt: 0,
            overlayIntent: 'waiting',
            pendingPlayOptions: null,
            recoveryError: null
        },
        state.auth !== null ? [{ type: 'StartBackdropRotation' }] : []
    );
}

/**
 * Retry playback resolution automatically after a network retry backoff timer elapses.
 * @param state - Current ReceiverState.
 * @returns Frozen ReduceResult.
 */
export function handleNetworkRetryTriggered(
    state: ReceiverState
): ReduceResult {
    if (state.recoveryError?.kind !== 'network') {
        return transition(state);
    }

    const retryItem = state.pendingItem ?? state.session.item;

    if (!retryItem) {
        return transition({
            ...state,
            errorBanner: null,
            networkRetryAttempt: 0,
            pendingPlayOptions: null,
            recoveryError: null
        });
    }

    const generation = state.loadGeneration + 1;
    const retryOptions: PlayOptions = state.pendingPlayOptions ?? {
        items: [retryItem]
    };

    return transition(
        {
            ...state,
            bufferingSinceMs: null,
            errorBanner: null,
            hasRenderedFirstFrame: false,
            loadGeneration: generation,
            pausedSinceMs: null,
            pendingItem: retryItem,
            phase: 'resolving',
            recoveryError: null
        },
        [
            { type: 'StopBackdropRotation' },
            {
                generation,
                item: retryItem,
                options: retryOptions,
                skipItemLookup: false,
                type: 'ResolvePlayback'
            }
        ]
    );
}

/**
 * Expire transient HUD overlays (toasts, trickplay, photo caption, SyncPlay resync) and advance skipped error items when overlay timers fire.
 * @param state - Current ReceiverState.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
export function handleOverlayTimerExpired(
    state: ReceiverState,
    nowMs: number
): ReduceResult {
    if (
        state.recoveryError?.skipNextAtMs !== undefined &&
        nowMs >= state.recoveryError.skipNextAtMs
    ) {
        const step = advanceQueue(state.queue, state.repeatMode);

        if (step.item) {
            return beginQueueStep(state, step);
        }

        return handleErrorScreenExpired(state);
    }

    const clearSegmentToast =
        state.segmentToast !== null && nowMs >= state.segmentToast.expiresAtMs;
    const clearOsdToast =
        state.osdToast !== null && nowMs >= state.osdToast.expiresAtMs;
    const clearTrickplay =
        state.trickplayPreview !== null &&
        nowMs >= state.trickplayVisibleUntilMs;
    const clearPhotoCaption =
        state.photoCaptionVisibleUntilMs > 0 &&
        nowMs >= state.photoCaptionVisibleUntilMs;
    const clearPendingSync =
        state.syncPlay.pendingSyncUntilMs !== null &&
        nowMs >= state.syncPlay.pendingSyncUntilMs;

    if (
        !clearSegmentToast &&
        !clearOsdToast &&
        !clearTrickplay &&
        !clearPhotoCaption &&
        !clearPendingSync
    ) {
        return transition(state);
    }

    return transition({
        ...state,
        ...(clearOsdToast ? { osdToast: null } : {}),
        ...(clearPhotoCaption ? { photoCaptionVisibleUntilMs: 0 } : {}),
        ...(clearSegmentToast ? { segmentToast: null } : {}),
        ...(clearPendingSync
            ? {
                  syncPlay: Object.freeze({
                      ...state.syncPlay,
                      pendingSyncUntilMs: null
                  })
              }
            : {}),
        ...(clearTrickplay
            ? {
                  trickplayBlobUrl: null,
                  trickplayPreview: null,
                  trickplayVisibleUntilMs: 0
              }
            : {})
    });
}

/**
 * Mark an active photo as rendered, start caption fade and slideshow advance timers, and prefetch the next photo in the queue.
 * @param state - Current ReceiverState.
 * @param event - Incoming PhotoLoaded event.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
export function handlePhotoLoaded(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'PhotoLoaded' }>,
    nowMs: number
): ReduceResult {
    const item = state.session.item;

    if (!item || !isPhotoItem(item) || item.Id !== event.itemId) {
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
        nextEntry &&
        nextEntry.index !== state.queue.currentIndex &&
        isPhotoItem(nextEntry.item)
    ) {
        const nextUrl = resolvePhotoUrl(
            nextEntry.item,
            state.auth?.serverAddress ?? '',
            state.auth?.accessToken
        );

        if (nextUrl) {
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
 * Populate the playback queue from resolved items, capture optional Cinema Intro feature title, and resolve the start item.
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
            ...createStartLoadingFields(),
            cinemaIntroFeatureTitle: null,
            pendingItem: null,
            phase: 'idle'
        });
    }

    const introCount = event.cinemaIntroCount ?? 0;
    const featureItem =
        introCount > 0 && nextQueue.currentIndex < introCount
            ? nextQueue.items[introCount]
            : undefined;
    const cinemaIntroFeatureTitle = featureItem
        ? formatDisplayName(featureItem)
        : null;
    const resolvedOptions: PlayOptions = Object.freeze({
        ...event.options,
        items: event.items
    });

    return transition(
        {
            ...state,
            ...createStartLoadingFields(),
            cinemaIntroFeatureTitle,
            pendingItem: firstItem,
            pendingPlayOptions: resolvedOptions,
            phase: 'resolving',
            queue: nextQueue
        },
        [
            {
                generation: event.generation,
                item: firstItem,
                options: resolvedOptions,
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

    const title = formatDisplayName(event.item);
    const detail = title
        ? `${event.loadSpec.customData.playMethod} ${title}`
        : event.loadSpec.customData.playMethod;

    return commitPlaybackLoad(
        {
            ...state,
            breadcrumbs: recordBreadcrumb(
                state,
                'playback_ready',
                detail,
                nowMs
            )
        },
        event,
        nowMs
    );
}

/**
 * Handle failed item or PlaybackInfo resolution for the active load generation with structured error cards and backoff/skip timers.
 * @param state - Current ReceiverState.
 * @param event - Incoming PlaybackResolutionFailed event.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
export function handlePlaybackResolutionFailed(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'PlaybackResolutionFailed' }>,
    nowMs: number
): ReduceResult {
    if (event.generation !== state.loadGeneration) {
        return transition(state);
    }

    const effects: ReceiverEffect[] = [
        ...cancelErrorTimers(),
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

    const failedItem = state.pendingItem ?? state.session.item;
    const itemTitle = failedItem ? formatDisplayName(failedItem) : undefined;
    const isNetwork =
        event.httpStatus === undefined &&
        (event.isConnectionError || Boolean(event.isTimeout));
    const isNotFound =
        event.httpStatus === 404 ||
        event.errorCode === 'NoCompatibleStream' ||
        event.errorCode === 'NO_PLAYABLE_SOURCE';

    let nextPendingItem: ReceiverState['pendingItem'] = null;
    let nextRetryAttempt = 0;
    let recoveryError: RecoveryErrorState;

    if (isNetwork) {
        const retryDelayMs =
            failedItem !== null
                ? NETWORK_RETRY_DELAYS_MS[state.networkRetryAttempt]
                : undefined;

        if (retryDelayMs !== undefined) {
            nextRetryAttempt = state.networkRetryAttempt + 1;
            nextPendingItem = failedItem;
            recoveryError = buildStructuredRecoveryError({
                errorCode: event.errorCode,
                isConnectionError: event.isConnectionError,
                isTimeout: event.isTimeout,
                itemTitle,
                locale: state.locale,
                maxRetries: NETWORK_RETRY_DELAYS_MS.length,
                nextRetryAtMs: nowMs + retryDelayMs,
                retryAttempt: nextRetryAttempt,
                serverAddress: state.auth?.serverAddress
            });
            effects.push({
                delayMs: retryDelayMs,
                timerId: 'network_retry',
                type: 'ScheduleOverlayTimer'
            });
        } else {
            recoveryError = buildStructuredRecoveryError({
                autoReturnAtMs: nowMs + ERROR_AUTO_RETURN_MS,
                errorCode: event.errorCode,
                isConnectionError: event.isConnectionError,
                isTimeout: event.isTimeout,
                itemTitle,
                locale: state.locale,
                maxRetries: NETWORK_RETRY_DELAYS_MS.length,
                retryAttempt: state.networkRetryAttempt,
                serverAddress: state.auth?.serverAddress
            });
            effects.push({
                delayMs: ERROR_AUTO_RETURN_MS,
                timerId: 'error_return',
                type: 'ScheduleOverlayTimer'
            });
        }
    } else if (isNotFound) {
        const nextEntry = getNextQueueItem(state.queue, state.repeatMode);
        const hasDistinctNext =
            nextEntry !== null && nextEntry.index !== state.queue.currentIndex;

        if (hasDistinctNext) {
            recoveryError = buildStructuredRecoveryError({
                errorCode: event.errorCode,
                httpStatus: event.httpStatus,
                isConnectionError: false,
                itemTitle,
                locale: state.locale,
                nextItemTitle: formatDisplayName(nextEntry.item),
                serverAddress: state.auth?.serverAddress,
                skipNextAtMs: nowMs + ERROR_SKIP_NEXT_MS
            });
            effects.push({
                delayMs: ERROR_SKIP_NEXT_MS,
                timerId: 'skip_next',
                type: 'ScheduleOverlayTimer'
            });
        } else {
            recoveryError = buildStructuredRecoveryError({
                autoReturnAtMs: nowMs + ERROR_AUTO_RETURN_MS,
                errorCode: event.errorCode,
                httpStatus: event.httpStatus,
                isConnectionError: false,
                itemTitle,
                locale: state.locale,
                serverAddress: state.auth?.serverAddress
            });
            effects.push({
                delayMs: ERROR_AUTO_RETURN_MS,
                timerId: 'error_return',
                type: 'ScheduleOverlayTimer'
            });
        }
    } else {
        recoveryError = buildStructuredRecoveryError({
            autoReturnAtMs: nowMs + ERROR_AUTO_RETURN_MS,
            errorCode: event.errorCode,
            httpStatus: event.httpStatus,
            isConnectionError: event.isConnectionError,
            isTimeout: event.isTimeout,
            itemTitle,
            locale: state.locale,
            serverAddress: state.auth?.serverAddress
        });
        effects.push({
            delayMs: ERROR_AUTO_RETURN_MS,
            timerId: 'error_return',
            type: 'ScheduleOverlayTimer'
        });
    }

    const failureDetail =
        event.httpStatus !== undefined
            ? `HTTP ${event.httpStatus} ${event.errorCode}`
            : event.errorCode;

    return transition(
        {
            ...state,
            ...createClearedPlaybackFields(),
            breadcrumbs: recordBreadcrumb(
                state,
                'resolve_failed',
                failureDetail,
                nowMs
            ),
            errorBanner,
            loadGeneration: state.loadGeneration + 1,
            networkRetryAttempt: nextRetryAttempt,
            pendingItem: nextPendingItem,
            pendingPlayOptions:
                nextPendingItem !== null ? state.pendingPlayOptions : null,
            phase: 'idle',
            recoveryError,
            session: createEmptySession()
        },
        effects
    );
}

/**
 * Apply initial CAF VTT subtitle track selection and appearance once CAF finishes loading media.
 * Passes null when the active subtitle track is rendered by the client canvas or burned in by the server.
 * @param state - Current ReceiverState.
 * @returns Frozen ReduceResult.
 */
export function handlePlayerLoadComplete(state: ReceiverState): ReduceResult {
    const subIdx = state.session.subtitleStreamIndex;
    const activeSubStream = getActiveSubtitleStream(state.session);
    const isBurnedIn = activeSubStream?.DeliveryMethod === 'Encode';
    const isClientRendered =
        resolveClientSubtitleSpec(
            activeSubStream,
            state.auth?.serverAddress ?? '',
            getClientSubtitleOptions(
                state.preferences,
                state.recovery.overrides
            )
        ) !== null;

    return transition(state, [
        {
            appearance: state.subtitleAppearance,
            trackIndex: isClientRendered || isBurnedIn ? null : subIdx,
            type: 'ApplyTextTrack'
        }
    ]);
}

/**
 * Transition playback phase to buffering, scheduling the 300ms rebuffer debounce timer once the first frame has rendered.
 * @param state - Current ReceiverState.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
export function handlePlayerBuffering(
    state: ReceiverState,
    nowMs: number
): ReduceResult {
    if (isStalePlayerEvent(state)) {
        return transition(state);
    }

    if (state.hasRenderedFirstFrame) {
        return transition(
            {
                ...state,
                bufferingSinceMs: state.bufferingSinceMs ?? nowMs,
                pausedSinceMs: null,
                phase: 'buffering'
            },
            [
                {
                    delayMs: BUFFERING_DEBOUNCE_MS,
                    timerId: 'buffering',
                    type: 'ScheduleOverlayTimer'
                }
            ]
        );
    }

    return transition({
        ...state,
        bufferingSinceMs: null,
        phase: 'buffering'
    });
}

/**
 * Transition to playing, mark first frame rendered, cancel pause/rebuffer timers, surface recovery confirmation toast, and report start/resume.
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
    if (isStalePlayerEvent(state)) {
        return transition(state);
    }

    const effects: ReceiverEffect[] = [{ type: 'StopBackdropRotation' }];
    const clearedSession = patchPlaybackSession(state.session, {
        isChangingStream: false
    });
    const nextBreadcrumbs =
        state.recoveryReason !== null
            ? recordBreadcrumb(state, 'recovered', state.recoveryReason, nowMs)
            : !state.hasRenderedFirstFrame
              ? recordBreadcrumb(state, 'playing', 'first_frame', nowMs)
              : state.breadcrumbs;

    if (!clearedSession.itemId) {
        effects.push(
            { timerId: 'buffering', type: 'CancelOverlayTimer' },
            { timerId: 'pause_dim', type: 'CancelOverlayTimer' }
        );

        return transition(
            {
                ...state,
                breadcrumbs: nextBreadcrumbs,
                bufferingSinceMs: null,
                currentMediaTimeSec: event.currentMediaTimeSec,
                hasRenderedFirstFrame: true,
                networkRetryAttempt: 0,
                pausedSinceMs: null,
                pendingItem: null,
                phase: 'playing',
                recoveryReason: null,
                session: clearedSession
            },
            effects
        );
    }

    const recoveryOsd =
        state.recoveryReason !== null
            ? createOsdToast(
                  'recovery',
                  'amber',
                  t('playbackRecovered', state.locale),
                  nowMs,
                  OSD_RECOVERY_TOAST_DURATION_MS,
                  state.recoveryReason
              )
            : null;
    const nextStateBase: ReceiverState = {
        ...state,
        breadcrumbs: nextBreadcrumbs,
        bufferingSinceMs: null,
        currentMediaTimeSec: event.currentMediaTimeSec,
        hasRenderedFirstFrame: true,
        mediaBadgesVisibleUntilMs: clearedSession.hasReportedStart
            ? state.mediaBadgesVisibleUntilMs
            : resolveMediaBadgesVisibleUntilMs(nowMs, state.preferences),
        networkRetryAttempt: 0,
        ...(recoveryOsd ? { osdToast: recoveryOsd.toast } : {}),
        pausedSinceMs: null,
        pendingItem: null,
        phase: 'playing',
        recoveryReason: null,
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

    effects.push(
        { timerId: 'buffering', type: 'CancelOverlayTimer' },
        { timerId: 'pause_dim', type: 'CancelOverlayTimer' }
    );

    if (recoveryOsd) {
        effects.push(recoveryOsd.effect);
    }

    return transition(nextStateBase, effects);
}

/**
 * Transition to paused, record pausedSinceMs for OLED dimmer timer, cancel photo slideshow timer when needed, and report playstatechange.
 * @param state - Current ReceiverState.
 * @param event - Incoming PlayerPaused event.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
export function handlePlayerPaused(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'PlayerPaused' }>,
    nowMs: number
): ReduceResult {
    if (isStalePlayerEvent(state)) {
        return transition(state);
    }

    const isPhoto = isPhotoItem(state.session.item);
    const wasLoadingOrBuffering =
        state.phase === 'loading' || state.phase === 'buffering';
    const nextState: ReceiverState = {
        ...state,
        bufferingSinceMs: null,
        currentMediaTimeSec: event.currentMediaTimeSec,
        hasRenderedFirstFrame:
            state.hasRenderedFirstFrame || wasLoadingOrBuffering,
        pausedSinceMs: nowMs,
        phase: 'paused',
        ...(isPhoto ? { photoCaptionVisibleUntilMs: 0 } : {})
    };
    const effects: ReceiverEffect[] = [];

    if (wasLoadingOrBuffering) {
        effects.push({ timerId: 'buffering', type: 'CancelOverlayTimer' });
    }

    if (isPhoto) {
        effects.push(
            { timerId: 'photo_slide', type: 'CancelOverlayTimer' },
            { timerId: 'photo_caption', type: 'CancelOverlayTimer' }
        );
    }

    if (state.session.isChangingStream || !state.session.itemId) {
        return transition(nextState, effects);
    }

    const { params, senderData } = buildProgressPair(
        nextState,
        event.currentMediaTimeSec
    );

    effects.push({
        broadcastType: 'playstatechange',
        params,
        reportToServer: true,
        senderData,
        type: 'ReportProgress'
    });

    if (state.preferences.pauseDimDelaySec > 0) {
        effects.push({
            delayMs: state.preferences.pauseDimDelaySec * 1_000,
            timerId: 'pause_dim',
            type: 'ScheduleOverlayTimer'
        });
    }

    return transition(nextState, effects);
}

/**
 * Record a CAF playback rate change event, emit a speed OSD toast when changed, and report playstatechange when active.
 * @param state - Current ReceiverState.
 * @param event - Incoming PlayerRateChanged event.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
export function handlePlayerRateChanged(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'PlayerRateChanged' }>,
    nowMs: number
): ReduceResult {
    const playbackRate = clampPlaybackRate(event.playbackRate);
    const isActive =
        !state.session.isChangingStream &&
        Boolean(state.session.itemId) &&
        state.session.hasReportedStart;
    const osd =
        isActive && playbackRate !== state.playbackRate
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
        currentMediaTimeSec: event.currentMediaTimeSec,
        ...(osd ? { osdToast: osd.toast } : {}),
        playbackRate,
        session: patchPlaybackSession(state.session, { playbackRate })
    };

    if (!isActive) {
        return transition(nextState);
    }

    const { params, senderData } = buildProgressPair(
        nextState,
        event.currentMediaTimeSec
    );
    const effects: ReceiverEffect[] = [
        {
            broadcastType: 'playstatechange',
            params,
            reportToServer: true,
            senderData,
            type: 'ReportProgress'
        }
    ];

    if (osd) {
        effects.push(osd.effect);
    }

    return transition(nextState, effects);
}

/**
 * Track current media time, auto-skip intro/recap segments with expiry timers, trigger Up-Next/prefetch, and throttle progress reports.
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

    const currentMediaTimeSec = event.currentMediaTimeSec;

    if (
        (state.phase === 'buffering' ||
            (!state.hasRenderedFirstFrame && state.phase === 'loading')) &&
        currentMediaTimeSec > 0 &&
        currentMediaTimeSec > state.currentMediaTimeSec &&
        currentMediaTimeSec - state.currentMediaTimeSec <=
            FIRST_FRAME_TIME_ADVANCE_MAX_SEC
    ) {
        return handlePlayerPlaying(
            state,
            {
                currentMediaTimeSec,
                type: 'PlayerPlaying'
            },
            nowMs
        );
    }

    const effects: ReceiverEffect[] = [];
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
    let nextSkippedIds = state.skippedSegmentIds;
    let nextSegmentToast = state.segmentToast;

    if (evaluation.autoSkipSegment) {
        const segmentTimerEffect: ReceiverEffect = {
            delayMs: SEGMENT_TOAST_DURATION_MS,
            timerId: 'segment_toast',
            type: 'ScheduleOverlayTimer'
        };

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
            const reload = beginStreamReload(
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

            return transition(reload.state, [
                ...reload.effects,
                segmentTimerEffect
            ]);
        }

        effects.push(
            {
                positionSec: evaluation.autoSkipSegment.endSec,
                type: 'PlayerSeek'
            },
            segmentTimerEffect
        );
    }

    const isVideo = state.session.item?.MediaType?.toLowerCase() !== 'audio';
    const nextQueueEntry = getNextQueueItem(state.queue, state.repeatMode);
    const isNextVideo =
        isVideo &&
        nextQueueEntry !== null &&
        nextQueueEntry.item.MediaType?.toLowerCase() !== 'audio';
    const remainingSec = durationSec - effectiveTimeSec;
    const upNextWindowSec = state.preferences.upNextWindowSec;
    const inUpNextWindow =
        isNextVideo &&
        (evaluation.inOutro ||
            (durationSec > UP_NEXT_MIN_DURATION_SEC &&
                remainingSec <= upNextWindowSec));
    const inPrefetchWindow =
        nextQueueEntry !== null &&
        (evaluation.inOutro ||
            (durationSec > 0 && remainingSec <= upNextWindowSec));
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
 * Handle player errors with surgical multi-step downgrade recovery before failing to idle with a structured error card.
 * @param state - Current ReceiverState.
 * @param event - Incoming PlayerError event.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
export function handlePlayerError(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'PlayerError' }>,
    nowMs: number
): ReduceResult {
    if (event.recoverable) {
        return transition(state);
    }

    return runRecoveryOrFail(
        {
            ...state,
            breadcrumbs: recordBreadcrumb(
                state,
                'player_error',
                event.detailedErrorCode ?? 'MediaError',
                nowMs
            )
        },
        event.currentMediaTimeSec,
        nowMs,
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
    const isClientSubtitleActive = isSessionClientSubtitleActive(state);

    if (isClientSubtitleActive && state.session.item !== null) {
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
                recovery: nextRecovery,
                recoveryError: null,
                recoveryReason: 'Falling back to server-rendered subtitles'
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
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
export function handlePlaybackStalled(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'PlaybackStalled' }>,
    nowMs: number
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
        nowMs,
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
                { type: 'ClearTrickplayCache' },
                { type: 'StartBackdropRotation' },
                osd.effect
            );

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

        if (step?.item) {
            const generation = state.loadGeneration + 1;
            const nextCinemaIntroFeatureTitle =
                resolveNextCinemaIntroFeatureTitle(
                    state.cinemaIntroFeatureTitle,
                    step.queue
                );
            const prefetched = state.prefetchedNext;

            if (step.item.Id && prefetched?.itemId === step.item.Id) {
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

        effects.push(
            { type: 'ClearClientSubtitle' },
            { type: 'ClearFontAttachments' },
            { type: 'ClearTrickplayCache' },
            { type: 'StartBackdropRotation' }
        );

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

    effects.push(
        { type: 'ClearClientSubtitle' },
        { type: 'ClearFontAttachments' },
        { type: 'ClearTrickplayCache' }
    );

    const hasNext = getNextQueueItem(state.queue, state.repeatMode);

    if (hasNext) {
        return transition(
            {
                ...withBreadcrumb,
                ...createClearedPlaybackFields(),
                phase: 'idle',
                session: patchPlaybackSession(state.session, {
                    liveStreamId: null,
                    mediaSource: null,
                    playNextItemBool: true
                })
            },
            effects
        );
    }

    effects.push({ type: 'StartBackdropRotation' });

    return transition(
        {
            ...withBreadcrumb,
            ...createClearedPlaybackFields(),
            overlayIntent: 'waiting',
            pendingItem: null,
            phase: 'idle',
            session: patchPlaybackSession(state.session, {
                liveStreamId: null,
                mediaSource: null,
                playNextItemBool: false
            })
        },
        effects
    );
}
