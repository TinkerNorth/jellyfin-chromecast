import { t } from '../i18n';
import type { JellyfinItem } from '../jellyfinTypes';
import { isPhotoItem } from '../mediaSource';
import { advanceQueue } from '../queue';
import { patchPlaybackSession } from '../reporting';
import type {
    PlayOptions,
    ReceiverEffect,
    ReceiverEvent,
    ReceiverState
} from '../state';
import {
    buildProgressPair,
    cancelErrorTimers,
    clampPlaybackRate,
    createOsdToast,
    createStartLoadingFields,
    OSD_STATUS_TOAST_DURATION_MS,
    OSD_TOAST_DURATION_MS,
    pausePhoto,
    recordBreadcrumb,
    type ReduceResult,
    transition,
    unpausePhoto
} from './helpers';
import { beginQueueStep, stopActivePlayback } from './playbackLifecycle';

export type PlaybackCommandEvent = Extract<
    ReceiverEvent,
    {
        readonly type:
            | 'InstantMixRequested'
            | 'PauseRequested'
            | 'PhotoAdvanceRequested'
            | 'PlayPauseRequested'
            | 'PlayRequested'
            | 'SetPlaybackRateRequested'
            | 'SetRepeatModeRequested'
            | 'ShuffleRequested'
            | 'StopRequested'
            | 'UnpauseRequested';
    }
>;

const PLAYBACK_COMMAND_TYPES: Readonly<
    Record<PlaybackCommandEvent['type'], true>
> = Object.freeze({
    InstantMixRequested: true,
    PauseRequested: true,
    PhotoAdvanceRequested: true,
    PlayPauseRequested: true,
    PlayRequested: true,
    SetPlaybackRateRequested: true,
    SetRepeatModeRequested: true,
    ShuffleRequested: true,
    StopRequested: true,
    UnpauseRequested: true
});

/**
 * Type guard identifying playback start, stop, transport, speed, repeat, and photo-advance events.
 * @param event - Incoming ReceiverEvent.
 * @returns True when event belongs to PlaybackCommandEvent.
 */
export function isPlaybackCommandEvent(
    event: ReceiverEvent
): event is PlaybackCommandEvent {
    return Object.prototype.hasOwnProperty.call(
        PLAYBACK_COMMAND_TYPES,
        event.type
    );
}

/**
 * Enter resolving phase for a new PlayNow, Shuffle, or InstantMix request with unified timer cancellation and backdrop stop.
 * @param state - Current ReceiverState.
 * @param pendingItem - Initial Jellyfin item to display on the resolving screen, if known.
 * @param options - Requested PlayOptions preserved for network retry.
 * @param buildResolveEffect - Factory constructing the generation-tagged resolution effect.
 * @returns Frozen ReduceResult entering the resolving phase.
 */
function beginInitialResolve(
    state: ReceiverState,
    pendingItem: JellyfinItem | null,
    options: PlayOptions,
    buildResolveEffect: (generation: number) => ReceiverEffect
): ReduceResult {
    const generation = state.loadGeneration + 1;

    return transition(
        {
            ...state,
            ...createStartLoadingFields(),
            cinemaIntroFeatureTitle: null,
            loadGeneration: generation,
            pendingItem,
            pendingPlayOptions: options,
            phase: 'resolving'
        },
        [
            ...cancelErrorTimers(),
            { timerId: 'buffering', type: 'CancelOverlayTimer' },
            { timerId: 'pause_dim', type: 'CancelOverlayTimer' },
            { timerId: 'osd', type: 'CancelOverlayTimer' },
            { type: 'StopBackdropRotation' },
            buildResolveEffect(generation)
        ]
    );
}

/**
 * Handle PlayNow, PlayNext, and PlayLast requests from senders.
 * @param state - Current ReceiverState.
 * @param event - Incoming PlayRequested event.
 * @returns Frozen ReduceResult.
 */
function handlePlayRequested(
    state: ReceiverState,
    event: Extract<PlaybackCommandEvent, { readonly type: 'PlayRequested' }>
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

    return beginInitialResolve(
        state,
        event.options.items[0] ?? null,
        event.options,
        (generation) => ({
            generation,
            mode: 'PlayNow',
            options: event.options,
            type: 'ResolvePlayItems'
        })
    );
}

/**
 * Initiate shuffle item resolution for the requested item.
 * @param state - Current ReceiverState.
 * @param event - Incoming ShuffleRequested event.
 * @returns Frozen ReduceResult.
 */
function handleShuffleRequested(
    state: ReceiverState,
    event: Extract<PlaybackCommandEvent, { readonly type: 'ShuffleRequested' }>
): ReduceResult {
    return beginInitialResolve(
        state,
        event.item,
        event.options,
        (generation) => ({
            generation,
            item: event.item,
            options: event.options,
            type: 'ResolveShuffle'
        })
    );
}

/**
 * Initiate instant-mix resolution for the requested seed item.
 * @param state - Current ReceiverState.
 * @param event - Incoming InstantMixRequested event.
 * @returns Frozen ReduceResult.
 */
function handleInstantMixRequested(
    state: ReceiverState,
    event: Extract<
        PlaybackCommandEvent,
        { readonly type: 'InstantMixRequested' }
    >
): ReduceResult {
    return beginInitialResolve(
        state,
        event.item,
        event.options,
        (generation) => ({
            generation,
            item: event.item,
            options: event.options,
            type: 'ResolveInstantMix'
        })
    );
}

/**
 * Stop active playback and invalidate in-flight loads, cancelling all transient overlay timers.
 * @param state - Current ReceiverState.
 * @param event - Incoming StopRequested event.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
function handleStopRequested(
    state: ReceiverState,
    event: Extract<PlaybackCommandEvent, { readonly type: 'StopRequested' }>,
    nowMs: number
): ReduceResult {
    return stopActivePlayback(state, event.fromNativeCaf, nowMs);
}

/**
 * Advance an active playing photo slideshow to the next queued item, or pause gracefully at the end.
 * @param state - Current ReceiverState.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
function handlePhotoAdvanceRequested(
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
        step.item !== null &&
        state.repeatMode !== 'RepeatOne' &&
        step.queue.currentIndex !== state.queue.currentIndex
    ) {
        return beginQueueStep(state, step);
    }

    return pausePhoto(state, nowMs);
}

/**
 * Clamp and apply a requested playback speed multiplier on state/session (ignoring Photo items), emit a speed OSD toast when changed, and update CAF when not originating from native CAF.
 * @param state - Current ReceiverState.
 * @param event - Incoming SetPlaybackRateRequested event.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
function handleSetPlaybackRateRequested(
    state: ReceiverState,
    event: Extract<
        PlaybackCommandEvent,
        { readonly type: 'SetPlaybackRateRequested' }
    >,
    nowMs: number
): ReduceResult {
    if (isPhotoItem(state.session.item)) {
        return transition(state);
    }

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
        ...(osd !== null ? { osdToast: osd.toast } : {}),
        playbackRate,
        session: patchPlaybackSession(state.session, { playbackRate })
    };
    const effects: ReceiverEffect[] = [];

    if (event.fromNativeCaf !== true) {
        effects.push({
            playbackRate,
            type: 'SetPlayerPlaybackRate'
        });
    }

    if (osd !== null) {
        effects.push(osd.effect);
    }

    return transition(nextState, effects);
}

/**
 * Update the queue repeat mode, emit a repeat OSD toast, and broadcast the change to senders (and server when playing).
 * @param state - Current ReceiverState.
 * @param event - Incoming SetRepeatModeRequested event.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
function handleSetRepeatModeRequested(
    state: ReceiverState,
    event: Extract<
        PlaybackCommandEvent,
        { readonly type: 'SetRepeatModeRequested' }
    >,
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
            reportToServer: nextState.session.itemId !== null,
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
function handlePlayPauseRequested(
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
function handlePauseRequested(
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
function handleUnpauseRequested(
    state: ReceiverState,
    nowMs: number
): ReduceResult {
    if (isPhotoItem(state.session.item)) {
        return unpausePhoto(state, nowMs);
    }

    return transition(state, [{ type: 'PlayerPlay' }]);
}

/**
 * Exhaustive sub-dispatcher for playback start, stop, transport, speed, repeat, and photo-advance ReceiverEvents.
 * @param state - Current immutable ReceiverState.
 * @param event - Narrowed PlaybackCommandEvent.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
export function reducePlaybackCommand(
    state: ReceiverState,
    event: PlaybackCommandEvent,
    nowMs: number
): ReduceResult {
    switch (event.type) {
        case 'InstantMixRequested':
            return handleInstantMixRequested(state, event);
        case 'PauseRequested':
            return handlePauseRequested(state, nowMs);
        case 'PhotoAdvanceRequested':
            return handlePhotoAdvanceRequested(state, nowMs);
        case 'PlayPauseRequested':
            return handlePlayPauseRequested(state, nowMs);
        case 'PlayRequested':
            return handlePlayRequested(state, event);
        case 'SetPlaybackRateRequested':
            return handleSetPlaybackRateRequested(state, event, nowMs);
        case 'SetRepeatModeRequested':
            return handleSetRepeatModeRequested(state, event, nowMs);
        case 'ShuffleRequested':
            return handleShuffleRequested(state, event);
        case 'StopRequested':
            return handleStopRequested(state, event, nowMs);
        case 'UnpauseRequested':
            return handleUnpauseRequested(state, nowMs);
    }
}
