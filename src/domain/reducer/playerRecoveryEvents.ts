import { resolveDeliveredStream } from '../deliveredStream';
import { formatDisplayName } from '../formatting';
import { t } from '../i18n';
import type { JellyfinItem } from '../jellyfinTypes';
import { getNextQueueItem } from '../queue';
import { computeNextRecoveryStep } from '../recovery';
import {
    buildStructuredRecoveryError,
    formatResolutionFailureBanner,
    type RecoveryErrorState,
    type StructuredErrorInput
} from '../recoveryErrors';
import {
    computePositionTicks,
    createEmptySession,
    patchPlaybackSession
} from '../reporting';
import type {
    PlayOptions,
    ReceiverEffect,
    ReceiverEvent,
    ReceiverState
} from '../state';
import {
    buildReloadOptions,
    createClearedPlaybackFields,
    ERROR_AUTO_RETURN_MS,
    ERROR_SKIP_NEXT_MS,
    isPlaybackPending,
    NETWORK_RETRY_DELAYS_MS,
    recordBreadcrumb,
    type ReduceResult,
    transition
} from './helpers';
import {
    beginStreamReload,
    buildBaseTeardownEffects
} from './playbackLifecycle';

export type PlayerRecoveryEvent = Extract<
    ReceiverEvent,
    {
        readonly type:
            | 'ClientSubtitleLoadFailed'
            | 'ErrorScreenExpired'
            | 'NetworkRetryTriggered'
            | 'PlaybackResolutionFailed'
            | 'PlaybackStalled'
            | 'PlayerError';
    }
>;

interface ResolutionFailureOutcome {
    readonly nextPendingItem: ReceiverState['pendingItem'];
    readonly nextRetryAttempt: number;
    readonly recoveryError: RecoveryErrorState;
    readonly timerEffect: ReceiverEffect;
}

const STALL_NUDGE_OFFSET_SEC = 0.1;

/**
 * Build shared optional-safe StructuredErrorInput fields under exactOptionalPropertyTypes.
 * @param errorCode - Technical error code.
 * @param locale - Active receiver locale.
 * @param itemTitle - Optional display title of the failed item.
 * @param serverAddress - Optional active Jellyfin server address.
 * @returns Base StructuredErrorInput object.
 */
function buildStructuredErrorBase(
    errorCode: string,
    locale: ReceiverState['locale'],
    itemTitle: string | undefined,
    serverAddress: string | undefined
): StructuredErrorInput {
    return {
        errorCode,
        ...(itemTitle !== undefined ? { itemTitle } : {}),
        locale,
        ...(serverAddress !== undefined ? { serverAddress } : {})
    };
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
    const isClientSubtitleActive = state.session.hasActiveClientSubtitle;

    return {
        ...(detailedErrorCode !== undefined ? { detailedErrorCode } : {}),
        isClientSubtitleActive,
        isDolbyVisionActive: delivered?.hdrLabel === 'Dolby Vision',
        isHdrActive: delivered?.isHdrDelivered ?? false,
        isHevcOrAv1Active,
        isSurroundActive: (delivered?.audioChannels ?? 0) > 2,
        isTranscoding: state.session.playMethod === 'Transcode'
    };
}

/**
 * Clean up playback, cancel all transient overlay timers, build a structured fatal error card, schedule auto-return, and broadcast playbackerror once recovery is exhausted.
 * @param state - Current ReceiverState.
 * @param nowMs - Current timestamp in milliseconds.
 * @param detailedErrorCode - Optional CAF error code broadcast to senders.
 * @returns Frozen ReduceResult returning to idle with a structured RecoveryErrorState.
 */
function buildExhaustedFailureResult(
    state: ReceiverState,
    nowMs: number,
    detailedErrorCode?: string
): ReduceResult {
    const effects = buildBaseTeardownEffects(state.session);
    const itemTitle =
        state.session.item !== null
            ? formatDisplayName(state.session.item)
            : undefined;
    const recoveryError = buildStructuredRecoveryError({
        ...buildStructuredErrorBase(
            detailedErrorCode ?? 'MediaError',
            state.locale,
            itemTitle,
            state.auth?.serverAddress
        ),
        autoReturnAtMs: nowMs + ERROR_AUTO_RETURN_MS,
        isStall: detailedErrorCode === 'PlaybackStalled'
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

    if (session.item !== null) {
        const step = computeNextRecoveryStep(
            state.recovery,
            buildRecoveryContext(state, detailedErrorCode),
            state.locale
        );

        if (step.kind === 'retry') {
            const positionTicks = computePositionTicks(
                session,
                currentMediaTimeSec
            );

            return beginStreamReload(
                {
                    ...state,
                    recovery: step.nextRecovery,
                    recoveryError: null,
                    recoveryReason: step.reason
                },
                buildReloadOptions(session, {
                    ...(step.forceTranscode ? { forceTranscode: true } : {}),
                    startPositionTicks: positionTicks
                })
            );
        }

        return buildExhaustedFailureResult(state, nowMs, detailedErrorCode);
    }

    return buildExhaustedFailureResult(state, nowMs, detailedErrorCode);
}

/**
 * Build the structured error card and retry/return timer for a network resolution failure.
 * @param state - Current ReceiverState.
 * @param event - Incoming PlaybackResolutionFailed event.
 * @param itemTitle - Optional display title of the failed item.
 * @param failedItem - Failed item retained for retry when retries remain.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns ResolutionFailureOutcome for network backoff or exhaustion.
 */
function buildNetworkFailureOutcome(
    state: ReceiverState,
    event: Extract<
        PlayerRecoveryEvent,
        { readonly type: 'PlaybackResolutionFailed' }
    >,
    itemTitle: string | undefined,
    failedItem: JellyfinItem | null,
    nowMs: number
): ResolutionFailureOutcome {
    const retryDelayMs =
        failedItem !== null
            ? NETWORK_RETRY_DELAYS_MS[state.networkRetryAttempt]
            : undefined;
    const baseInput = {
        ...buildStructuredErrorBase(
            event.errorCode,
            state.locale,
            itemTitle,
            state.auth?.serverAddress
        ),
        isConnectionError: event.isConnectionError,
        ...(event.isTimeout !== undefined
            ? { isTimeout: event.isTimeout }
            : {}),
        maxRetries: NETWORK_RETRY_DELAYS_MS.length
    };

    if (retryDelayMs !== undefined) {
        const nextRetryAttempt = state.networkRetryAttempt + 1;

        return {
            nextPendingItem: failedItem,
            nextRetryAttempt,
            recoveryError: buildStructuredRecoveryError({
                ...baseInput,
                nextRetryAtMs: nowMs + retryDelayMs,
                retryAttempt: nextRetryAttempt
            }),
            timerEffect: {
                delayMs: retryDelayMs,
                timerId: 'network_retry',
                type: 'ScheduleOverlayTimer'
            }
        };
    }

    return {
        nextPendingItem: null,
        nextRetryAttempt: 0,
        recoveryError: buildStructuredRecoveryError({
            ...baseInput,
            autoReturnAtMs: nowMs + ERROR_AUTO_RETURN_MS,
            retryAttempt: state.networkRetryAttempt
        }),
        timerEffect: {
            delayMs: ERROR_AUTO_RETURN_MS,
            timerId: 'error_return',
            type: 'ScheduleOverlayTimer'
        }
    };
}

/**
 * Build the structured error card and skip-next or auto-return timer for a 404/unplayable resolution failure.
 * @param state - Current ReceiverState.
 * @param event - Incoming PlaybackResolutionFailed event.
 * @param itemTitle - Optional display title of the failed item.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns ResolutionFailureOutcome for auto-skip or auto-return.
 */
function buildNotFoundFailureOutcome(
    state: ReceiverState,
    event: Extract<
        PlayerRecoveryEvent,
        { readonly type: 'PlaybackResolutionFailed' }
    >,
    itemTitle: string | undefined,
    nowMs: number
): ResolutionFailureOutcome {
    const nextEntry = getNextQueueItem(state.queue, state.repeatMode);
    const hasDistinctNext =
        nextEntry !== null && nextEntry.index !== state.queue.currentIndex;
    const baseInput = {
        ...buildStructuredErrorBase(
            event.errorCode,
            state.locale,
            itemTitle,
            state.auth?.serverAddress
        ),
        ...(event.httpStatus !== undefined
            ? { httpStatus: event.httpStatus }
            : {}),
        isConnectionError: false
    };

    if (hasDistinctNext) {
        return {
            nextPendingItem: null,
            nextRetryAttempt: 0,
            recoveryError: buildStructuredRecoveryError({
                ...baseInput,
                nextItemTitle: formatDisplayName(nextEntry.item),
                skipNextAtMs: nowMs + ERROR_SKIP_NEXT_MS
            }),
            timerEffect: {
                delayMs: ERROR_SKIP_NEXT_MS,
                timerId: 'skip_next',
                type: 'ScheduleOverlayTimer'
            }
        };
    }

    return {
        nextPendingItem: null,
        nextRetryAttempt: 0,
        recoveryError: buildStructuredRecoveryError({
            ...baseInput,
            autoReturnAtMs: nowMs + ERROR_AUTO_RETURN_MS
        }),
        timerEffect: {
            delayMs: ERROR_AUTO_RETURN_MS,
            timerId: 'error_return',
            type: 'ScheduleOverlayTimer'
        }
    };
}

/**
 * Build the structured error card and auto-return timer for generic HTTP/auth/server resolution failures.
 * @param state - Current ReceiverState.
 * @param event - Incoming PlaybackResolutionFailed event.
 * @param itemTitle - Optional display title of the failed item.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns ResolutionFailureOutcome scheduling auto-return.
 */
function buildGenericFailureOutcome(
    state: ReceiverState,
    event: Extract<
        PlayerRecoveryEvent,
        { readonly type: 'PlaybackResolutionFailed' }
    >,
    itemTitle: string | undefined,
    nowMs: number
): ResolutionFailureOutcome {
    return {
        nextPendingItem: null,
        nextRetryAttempt: 0,
        recoveryError: buildStructuredRecoveryError({
            ...buildStructuredErrorBase(
                event.errorCode,
                state.locale,
                itemTitle,
                state.auth?.serverAddress
            ),
            autoReturnAtMs: nowMs + ERROR_AUTO_RETURN_MS,
            ...(event.httpStatus !== undefined
                ? { httpStatus: event.httpStatus }
                : {}),
            isConnectionError: event.isConnectionError,
            ...(event.isTimeout !== undefined
                ? { isTimeout: event.isTimeout }
                : {})
        }),
        timerEffect: {
            delayMs: ERROR_AUTO_RETURN_MS,
            timerId: 'error_return',
            type: 'ScheduleOverlayTimer'
        }
    };
}

/**
 * Clear an active error screen after its auto-return timeout and resume ambient waiting rotation when authenticated.
 * @param state - Current ReceiverState.
 * @returns Frozen ReduceResult.
 */
function handleErrorScreenExpired(state: ReceiverState): ReduceResult {
    if (state.phase !== 'idle' || state.recoveryError === null) {
        return transition(state);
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

/**
 * Retry playback resolution automatically after a network retry backoff timer elapses.
 * @param state - Current ReceiverState.
 * @returns Frozen ReduceResult.
 */
function handleNetworkRetryTriggered(state: ReceiverState): ReduceResult {
    if (state.recoveryError?.kind !== 'network') {
        return transition(state);
    }

    const retryItem = state.pendingItem ?? state.session.item;

    if (retryItem === null) {
        return transition({
            ...state,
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
 * Classify a PlaybackResolutionFailed event and compute its structured recovery error and follow-up timer.
 * @param state - Current ReceiverState.
 * @param event - Incoming PlaybackResolutionFailed event.
 * @param failedItem - Failed item, if known.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Selected ResolutionFailureOutcome.
 */
function selectResolutionFailureOutcome(
    state: ReceiverState,
    event: Extract<
        PlayerRecoveryEvent,
        { readonly type: 'PlaybackResolutionFailed' }
    >,
    failedItem: JellyfinItem | null,
    nowMs: number
): ResolutionFailureOutcome {
    const itemTitle =
        failedItem !== null ? formatDisplayName(failedItem) : undefined;
    const isNetwork =
        event.httpStatus === undefined &&
        (event.isConnectionError || event.isTimeout === true);

    if (isNetwork) {
        return buildNetworkFailureOutcome(
            state,
            event,
            itemTitle,
            failedItem,
            nowMs
        );
    }

    const isNotFound =
        event.httpStatus === 404 ||
        event.errorCode === 'NoCompatibleStream' ||
        event.errorCode === 'NO_PLAYABLE_SOURCE';

    if (isNotFound) {
        return buildNotFoundFailureOutcome(state, event, itemTitle, nowMs);
    }

    return buildGenericFailureOutcome(state, event, itemTitle, nowMs);
}

/**
 * Keep the requested tracks and position, dropping a tuner closed by teardown.
 * @param state - State before the failed load releases the previous session.
 * @returns Retry options with only a closed live stream identifier removed.
 */
function buildRetryOptions(state: ReceiverState): PlayOptions | null {
    if (state.pendingPlayOptions === null) {
        return null;
    }

    const { liveStreamId, ...remaining } = state.pendingPlayOptions;

    return liveStreamId === state.session.liveStreamId
        ? Object.freeze(remaining)
        : state.pendingPlayOptions;
}

/**
 * Handle failed item or PlaybackInfo resolution for the active load generation with full overlay timer cleanup, structured error cards, and backoff/skip timers.
 * @param state - Current ReceiverState.
 * @param event - Incoming PlaybackResolutionFailed event.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
function handlePlaybackResolutionFailed(
    state: ReceiverState,
    event: Extract<
        PlayerRecoveryEvent,
        { readonly type: 'PlaybackResolutionFailed' }
    >,
    nowMs: number
): ReduceResult {
    if (event.generation !== state.loadGeneration) {
        return transition(state);
    }

    const effects = buildBaseTeardownEffects(state.session);
    const connectionBanner = event.isConnectionError
        ? formatResolutionFailureBanner({
              errorCode: event.errorCode,
              ...(event.httpStatus !== undefined
                  ? { httpStatus: event.httpStatus }
                  : {}),
              isConnectionError: event.isConnectionError,
              ...(event.isTimeout !== undefined
                  ? { isTimeout: event.isTimeout }
                  : {}),
              ...(state.auth !== null
                  ? { serverAddress: state.auth.serverAddress }
                  : {})
          })
        : null;

    effects.push({
        message:
            connectionBanner !== null
                ? { message: connectionBanner, type: 'connectionerror' }
                : {
                      message: event.errorCode,
                      type: 'playbackerror'
                  },
        type: 'BroadcastBus'
    });

    const failedItem = state.pendingItem ?? state.session.item;
    const outcome = selectResolutionFailureOutcome(
        state,
        event,
        failedItem,
        nowMs
    );

    effects.push(outcome.timerEffect);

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
            loadGeneration: state.loadGeneration + 1,
            networkRetryAttempt: outcome.nextRetryAttempt,
            pendingItem: outcome.nextPendingItem,
            ...(outcome.nextPendingItem !== null
                ? {
                      pendingPlayOptions: buildRetryOptions(state),
                      recovery: state.recovery,
                      recoveryReason: state.recoveryReason
                  }
                : {}),
            phase: 'idle',
            recoveryError: outcome.recoveryError,
            session: createEmptySession()
        },
        effects
    );
}

/**
 * Handle player errors with surgical multi-step downgrade recovery before failing to idle with a structured error card.
 * @param state - Current ReceiverState.
 * @param event - Incoming PlayerError event.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
function handlePlayerError(
    state: ReceiverState,
    event: Extract<PlayerRecoveryEvent, { readonly type: 'PlayerError' }>,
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
function handleClientSubtitleLoadFailed(
    state: ReceiverState,
    event: Extract<
        PlayerRecoveryEvent,
        { readonly type: 'ClientSubtitleLoadFailed' }
    >
): ReduceResult {
    if (state.session.itemId === null) {
        return transition(state);
    }

    const cleanupEffects: readonly ReceiverEffect[] = [
        { type: 'ClearClientSubtitle' },
        { type: 'ClearFontAttachments' }
    ];

    if (!state.session.hasActiveClientSubtitle) {
        return transition(state, cleanupEffects);
    }

    const clearedSession = patchPlaybackSession(state.session, {
        hasActiveClientSubtitle: false
    });

    if (state.session.item !== null) {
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
                recovery: nextRecovery,
                recoveryError: null,
                recoveryReason: t('recoveryFallbackSubtitles', state.locale),
                session: clearedSession
            },
            buildReloadOptions(state.session, {
                startPositionTicks: positionTicks
            }),
            cleanupEffects
        );
    }

    return transition(
        {
            ...state,
            session: clearedSession
        },
        cleanupEffects
    );
}

/**
 * Recover from playback stalls: steady-state mid-playback stalls first nudge the playhead by +0.1s on client-seekable streams, while cold-start or reload stalls proceed directly to surgical recovery.
 * @param state - Current ReceiverState.
 * @param event - Incoming PlaybackStalled event.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
function handlePlaybackStalled(
    state: ReceiverState,
    event: Extract<PlayerRecoveryEvent, { readonly type: 'PlaybackStalled' }>,
    nowMs: number
): ReduceResult {
    if (state.session.itemId === null) {
        return transition(state);
    }

    if (
        state.hasRenderedFirstFrame &&
        !state.session.isChangingStream &&
        state.session.canClientSeek &&
        !state.recovery.stallNudgeUsed
    ) {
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
 * Exhaustive sub-dispatcher for error-recovery, stall, and retry ReceiverEvents.
 * @param state - Current immutable ReceiverState.
 * @param event - Narrowed PlayerRecoveryEvent.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
export function reducePlayerRecoveryEvent(
    state: ReceiverState,
    event: PlayerRecoveryEvent,
    nowMs: number
): ReduceResult {
    if (
        isPlaybackPending(state) &&
        (event.type === 'PlayerError' ||
            event.type === 'PlaybackStalled' ||
            event.type === 'ClientSubtitleLoadFailed')
    ) {
        return transition(state);
    }

    switch (event.type) {
        case 'ClientSubtitleLoadFailed':
            return handleClientSubtitleLoadFailed(state, event);
        case 'ErrorScreenExpired':
            return handleErrorScreenExpired(state);
        case 'NetworkRetryTriggered':
            return handleNetworkRetryTriggered(state);
        case 'PlaybackResolutionFailed':
            return handlePlaybackResolutionFailed(state, event, nowMs);
        case 'PlaybackStalled':
            return handlePlaybackStalled(state, event, nowMs);
        case 'PlayerError':
            return handlePlayerError(state, event, nowMs);
    }
}
