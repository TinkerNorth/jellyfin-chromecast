import { formatDisplayName } from '../formatting';
import { t } from '../i18n';
import type { MediaStream } from '../jellyfinTypes';
import { getStreamByIndex, isPhotoItem } from '../mediaSource';
import { createQueue, getCurrentQueueItem } from '../queue';
import { patchPlaybackSession, type PlaybackSession } from '../reporting';
import type {
    PlayOptions,
    ReceiverEffect,
    ReceiverEvent,
    ReceiverState
} from '../state';
import {
    BUFFERING_DEBOUNCE_MS,
    buildProgressPair,
    clampPlaybackRate,
    createOsdToast,
    createStartLoadingFields,
    isPlaybackPending,
    OSD_RECOVERY_TOAST_DURATION_MS,
    OSD_TOAST_DURATION_MS,
    recordBreadcrumb,
    type ReduceResult,
    resolveMediaBadgesVisibleUntilMs,
    transition
} from './helpers';
import { commitPlaybackLoad } from './playbackLifecycle';

export type PlayerLifecycleEvent = Extract<
    ReceiverEvent,
    {
        readonly type:
            | 'PlaybackReady'
            | 'PlayerBuffering'
            | 'PlayerLoadComplete'
            | 'PlayerPaused'
            | 'PlayerPlaying'
            | 'PlayerRateChanged'
            | 'PlayItemsResolved';
    }
>;

const PLAYER_LIFECYCLE_EVENT_TYPES: Readonly<
    Record<PlayerLifecycleEvent['type'], true>
> = Object.freeze({
    PlaybackReady: true,
    PlayerBuffering: true,
    PlayerLoadComplete: true,
    PlayerPaused: true,
    PlayerPlaying: true,
    PlayerRateChanged: true,
    PlayItemsResolved: true
});

/**
 * Type guard identifying player startup, buffering, playing, paused, and rate-change ReceiverEvents.
 * @param event - Incoming ReceiverEvent.
 * @returns True when event belongs to PlayerLifecycleEvent.
 */
export function isPlayerLifecycleEvent(
    event: ReceiverEvent
): event is PlayerLifecycleEvent {
    return Object.prototype.hasOwnProperty.call(
        PLAYER_LIFECYCLE_EVENT_TYPES,
        event.type
    );
}

/**
 * Determine whether incoming CAF player phase events belong to a superseded resolution or tearing-down stop transition.
 * Preserves native-CAF PlayerPlaying/PlayerPaused from clean idle (where session.itemId is null).
 * @param state - Current ReceiverState.
 * @returns True when player phase events should be ignored as stale.
 */
function isStalePlayerEvent(state: ReceiverState): boolean {
    return (
        isPlaybackPending(state) ||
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

    return subIdx !== null && subIdx >= 0
        ? getStreamByIndex(
              session.mediaSource?.MediaStreams ?? [],
              'Subtitle',
              subIdx
          )
        : undefined;
}

/**
 * Populate the playback queue from resolved items, capture optional Cinema Intro feature title, and resolve the start item.
 * @param state - Current ReceiverState.
 * @param event - Incoming PlayItemsResolved event.
 * @returns Frozen ReduceResult.
 */
function handlePlayItemsResolved(
    state: ReceiverState,
    event: Extract<PlayerLifecycleEvent, { readonly type: 'PlayItemsResolved' }>
): ReduceResult {
    if (event.generation !== state.loadGeneration) {
        return transition(state);
    }

    const nextQueue = createQueue(event.items, event.options.startIndex ?? 0);
    const firstItem = getCurrentQueueItem(nextQueue);

    if (firstItem === null) {
        return transition({
            ...state,
            ...createStartLoadingFields(state.session),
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
    const cinemaIntroFeatureTitle =
        featureItem !== undefined ? formatDisplayName(featureItem) : null;
    const resolvedOptions: PlayOptions = Object.freeze({
        ...event.options,
        items: event.items
    });

    return transition(
        {
            ...state,
            ...createStartLoadingFields(state.session),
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
function handlePlaybackReady(
    state: ReceiverState,
    event: Extract<PlayerLifecycleEvent, { readonly type: 'PlaybackReady' }>,
    nowMs: number
): ReduceResult {
    if (event.generation !== state.loadGeneration) {
        return transition(state);
    }

    return commitPlaybackLoad(
        {
            ...state,
            breadcrumbs: recordBreadcrumb(
                state,
                'playback_ready',
                event.loadSpec.customData.playMethod,
                nowMs
            )
        },
        event,
        nowMs
    );
}

/**
 * Apply initial CAF VTT subtitle track selection and appearance once CAF finishes loading media.
 * Passes null when the active subtitle track is rendered by the client canvas or burned in by the server.
 * @param state - Current ReceiverState.
 * @returns Frozen ReduceResult.
 */
function handlePlayerLoadComplete(state: ReceiverState): ReduceResult {
    const subIdx = state.session.subtitleStreamIndex;
    const activeSubStream = getActiveSubtitleStream(state.session);
    const isBurnedIn = activeSubStream?.DeliveryMethod === 'Encode';
    const isClientRendered = state.session.hasActiveClientSubtitle;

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
function handlePlayerBuffering(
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
 * Compute updated breadcrumbs when playback enters or resumes the playing phase.
 * @param state - Current ReceiverState.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Updated diagnostic breadcrumb trail.
 */
function buildPlayingBreadcrumbs(
    state: ReceiverState,
    nowMs: number
): ReceiverState['breadcrumbs'] {
    if (state.recoveryReason !== null) {
        return recordBreadcrumb(
            state,
            'recovered',
            state.recoveryReason,
            nowMs
        );
    }

    if (!state.hasRenderedFirstFrame) {
        return recordBreadcrumb(state, 'playing', 'first_frame', nowMs);
    }

    return state.breadcrumbs;
}

/**
 * Build the active-session playing transition with start/resume reporting, transcoder ping, and optional recovery toast.
 * @param state - Current ReceiverState.
 * @param clearedSession - Session with isChangingStream cleared and non-null itemId.
 * @param nextBreadcrumbs - Updated diagnostic breadcrumbs.
 * @param currentMediaTimeSec - Current media time in seconds.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
function buildActivePlayingResult(
    state: ReceiverState,
    clearedSession: PlaybackSession,
    nextBreadcrumbs: ReceiverState['breadcrumbs'],
    currentMediaTimeSec: number,
    nowMs: number
): ReduceResult {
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
        currentMediaTimeSec,
        hasRenderedFirstFrame: true,
        mediaBadgesVisibleUntilMs: clearedSession.hasReportedStart
            ? state.mediaBadgesVisibleUntilMs
            : resolveMediaBadgesVisibleUntilMs(nowMs, state.preferences),
        networkRetryAttempt: 0,
        ...(recoveryOsd !== null ? { osdToast: recoveryOsd.toast } : {}),
        pausedSinceMs: null,
        pendingItem: null,
        phase: 'playing',
        progressThrottle: clearedSession.hasReportedStart
            ? state.progressThrottle
            : Object.freeze({
                  lastSenderReportMs: nowMs,
                  lastServerReportMs: nowMs
              }),
        recoveryReason: null,
        session: clearedSession.hasReportedStart
            ? clearedSession
            : patchPlaybackSession(clearedSession, {
                  hasReportedStart: true
              })
    };
    const { params, senderData } = buildProgressPair(
        nextStateBase,
        currentMediaTimeSec
    );
    const effects: ReceiverEffect[] = [{ type: 'StopBackdropRotation' }];

    if (!clearedSession.hasReportedStart) {
        effects.push({ params, senderData, type: 'ReportStart' });

        if (
            clearedSession.playMethod === 'Transcode' &&
            clearedSession.playSessionId !== null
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

    if (recoveryOsd !== null) {
        effects.push(recoveryOsd.effect);
    }

    return transition(nextStateBase, effects);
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
    event: Extract<PlayerLifecycleEvent, { readonly type: 'PlayerPlaying' }>,
    nowMs: number
): ReduceResult {
    if (isStalePlayerEvent(state)) {
        return transition(state);
    }

    const clearedSession = patchPlaybackSession(state.session, {
        isChangingStream: false
    });
    const nextBreadcrumbs = buildPlayingBreadcrumbs(state, nowMs);

    if (clearedSession.itemId === null) {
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
            [
                { type: 'StopBackdropRotation' },
                { timerId: 'buffering', type: 'CancelOverlayTimer' },
                { timerId: 'pause_dim', type: 'CancelOverlayTimer' }
            ]
        );
    }

    return buildActivePlayingResult(
        state,
        clearedSession,
        nextBreadcrumbs,
        event.currentMediaTimeSec,
        nowMs
    );
}

/**
 * Transition to paused, record pausedSinceMs for OLED dimmer timer, cancel photo slideshow timer when needed, and report playstatechange.
 * @param state - Current ReceiverState.
 * @param event - Incoming PlayerPaused event.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
function handlePlayerPaused(
    state: ReceiverState,
    event: Extract<PlayerLifecycleEvent, { readonly type: 'PlayerPaused' }>,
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

    if (state.session.isChangingStream || state.session.itemId === null) {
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
function handlePlayerRateChanged(
    state: ReceiverState,
    event: Extract<
        PlayerLifecycleEvent,
        { readonly type: 'PlayerRateChanged' }
    >,
    nowMs: number
): ReduceResult {
    const playbackRate = clampPlaybackRate(event.playbackRate);
    const isActive =
        !state.session.isChangingStream &&
        state.session.itemId !== null &&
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
        ...(osd !== null ? { osdToast: osd.toast } : {}),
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

    if (osd !== null) {
        effects.push(osd.effect);
    }

    return transition(nextState, effects);
}

/**
 * Exhaustive sub-dispatcher for player startup, buffering, playing, paused, and rate-change ReceiverEvents.
 * @param state - Current immutable ReceiverState.
 * @param event - Narrowed PlayerLifecycleEvent.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
export function reducePlayerLifecycleEvent(
    state: ReceiverState,
    event: PlayerLifecycleEvent,
    nowMs: number
): ReduceResult {
    switch (event.type) {
        case 'PlaybackReady':
            return handlePlaybackReady(state, event, nowMs);
        case 'PlayerBuffering':
            return handlePlayerBuffering(state, nowMs);
        case 'PlayerLoadComplete':
            return handlePlayerLoadComplete(state);
        case 'PlayerPaused':
            return handlePlayerPaused(state, event, nowMs);
        case 'PlayerPlaying':
            return handlePlayerPlaying(state, event, nowMs);
        case 'PlayerRateChanged':
            return handlePlayerRateChanged(state, event, nowMs);
        case 'PlayItemsResolved':
            return handlePlayItemsResolved(state, event);
    }
}
