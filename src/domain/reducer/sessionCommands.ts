import { resolveLocale, t } from '../i18n';
import { DEFAULT_RECEIVER_PREFERENCES } from '../preferences';
import { createEmptyQueue, createQueue, getCurrentQueueItem } from '../queue';
import { createEmptySession } from '../reporting';
import { areAuthContextsEqual, type JellyfinAuthContext } from '../serverUrl';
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
    createClearedPlaybackFields,
    createOsdToast,
    EMPTY_SYNC_PLAY,
    isActivePlaybackPhase,
    localSessionCleanup,
    maybeCloseLiveStreamEffect,
    OSD_STATUS_TOAST_DURATION_MS,
    OSD_TOAST_DURATION_MS,
    type ReduceResult,
    transition
} from './helpers';
import { didProfilePreferencesChange } from './prefetch';
import {
    detachPreviousServer,
    restartPendingResolution
} from './rebindPlayback';

export type SessionCommandEvent = Extract<
    ReceiverEvent,
    {
        readonly type:
            | 'Authenticate'
            | 'BootStageChanged'
            | 'ClockTick'
            | 'IdentifyRequested'
            | 'ResumeSessionRequested'
            | 'SenderConnected'
            | 'SenderDisconnected'
            | 'ShutdownRequested'
            | 'SystemVolumeChanged'
            | 'ToggleStatsRequested'
            | 'UnsupportedCommand';
    }
>;

const SESSION_COMMAND_TYPES: Readonly<
    Record<SessionCommandEvent['type'], true>
> = Object.freeze({
    Authenticate: true,
    BootStageChanged: true,
    ClockTick: true,
    IdentifyRequested: true,
    ResumeSessionRequested: true,
    SenderConnected: true,
    SenderDisconnected: true,
    ShutdownRequested: true,
    SystemVolumeChanged: true,
    ToggleStatsRequested: true,
    UnsupportedCommand: true
});

/**
 * Type guard identifying session-lifecycle ReceiverEvents owned by this module.
 * @param event - Incoming ReceiverEvent.
 * @returns True when event belongs to SessionCommandEvent.
 */
export function isSessionCommandEvent(
    event: ReceiverEvent
): event is SessionCommandEvent {
    return Object.prototype.hasOwnProperty.call(
        SESSION_COMMAND_TYPES,
        event.type
    );
}

/**
 * Build network teardown for the client that owns the outgoing session.
 * @param state - Current ReceiverState before applying the transferred session.
 * @returns Teardown effects for any active superseded session.
 */
export function buildResumeTeardownEffects(
    state: ReceiverState
): readonly ReceiverEffect[] {
    if (state.session.itemId === null) {
        return [];
    }

    const effects: ReceiverEffect[] = [];

    if (state.session.playSessionId !== null) {
        const { params, senderData } = buildProgressPair(
            state,
            state.currentMediaTimeSec
        );

        effects.push({ params, senderData, type: 'ReportStopped' });
    }

    if (
        state.session.playMethod === 'Transcode' &&
        state.session.playSessionId !== null
    ) {
        effects.push({
            playSessionId: state.session.playSessionId,
            type: 'StopActiveEncodings'
        });
    }

    const closeLive = maybeCloseLiveStreamEffect(state.session.liveStreamId);

    if (closeLive !== null) {
        effects.push(closeLive);
    }

    return effects;
}

/**
 * Keep a sender's constraint through ordinary commands and active token refreshes.
 * @param state - Receiver state before authentication.
 * @param event - Sender credentials and optional bitrate limit.
 * @returns The current sender's bitrate limit or null for automatic selection.
 */
function resolveSenderBitrate(
    state: ReceiverState,
    event: Extract<SessionCommandEvent, { readonly type: 'Authenticate' }>
): number | null {
    const bitrate = event.maxBitrate ?? 0;

    if (bitrate > 0) {
        return bitrate;
    }

    if (
        state.auth?.serverAddress !== event.auth.serverAddress ||
        (event.senderId ?? state.senderId) !== state.senderId ||
        (state.phase === 'idle' &&
            state.auth.accessToken !== event.auth.accessToken)
    ) {
        return null;
    }

    return state.maxBitrateOverride;
}

/**
 * Keep the known TV identity when an intermittent sender omits the name.
 * @param previous - Existing Jellyfin identity, if any.
 * @param event - Authentication details from the current command.
 * @returns The unchanged identity or a replacement with updated credentials.
 */
function resolveAuthContext(
    previous: JellyfinAuthContext | null,
    event: Extract<SessionCommandEvent, { readonly type: 'Authenticate' }>
): JellyfinAuthContext {
    const { auth } = event;
    const candidate =
        event.receiverNameMissing === true &&
        previous?.serverAddress === auth.serverAddress
            ? Object.freeze({
                  ...auth,
                  deviceId: previous.deviceId,
                  deviceName: previous.deviceName
              })
            : auth;

    return previous !== null && areAuthContextsEqual(previous, candidate)
        ? previous
        : candidate;
}

/**
 * Drop retry and skip targets that belong to a previous Jellyfin account.
 * @param state - Receiver state before authentication.
 * @param auth - Incoming Jellyfin credentials.
 * @returns The original state unless idle recovery could cross accounts.
 */
function discardForeignRecovery(
    state: ReceiverState,
    auth: JellyfinAuthContext
): ReceiverState {
    if (
        state.phase !== 'idle' ||
        state.recoveryError === null ||
        state.auth?.accessToken === auth.accessToken
    ) {
        return state;
    }

    return {
        ...state,
        ...createClearedPlaybackFields(),
        loadGeneration: state.loadGeneration + 1,
        pendingItem: null,
        queue: createEmptyQueue()
    };
}

/**
 * Rebind the client when its credentials or receiver identity changes and report updated limits.
 * @param state - Current ReceiverState.
 * @param event - Incoming Authenticate event.
 * @returns Frozen ReduceResult.
 */
function handleAuthenticate(
    state: ReceiverState,
    event: Extract<SessionCommandEvent, { readonly type: 'Authenticate' }>
): ReduceResult {
    const nextAuth = resolveAuthContext(state.auth, event);
    const detached = detachPreviousServer(state, nextAuth);
    const current = detached?.state ?? discardForeignRecovery(state, nextAuth);
    const clearError =
        current !== state || state.recoveryError?.kind === 'auth';
    const resetPreferences = state.auth !== null && state.auth !== nextAuth;
    const preferences = resetPreferences
        ? DEFAULT_RECEIVER_PREFERENCES
        : state.preferences;
    const maxBitrateOverride = resolveSenderBitrate(state, event);
    const nextState: ReceiverState = {
        ...current,
        auth: nextAuth,
        ...(clearError ? { recoveryError: null } : {}),
        ...(event.locale !== undefined
            ? { locale: resolveLocale(event.locale) }
            : {}),
        maxBitrateOverride,
        preferences,
        senderId: event.senderId ?? current.senderId,
        statsVisible: resetPreferences
            ? preferences.showStatsOverlay
            : state.statsVisible,
        subtitleAppearance:
            event.subtitleAppearance ??
            (resetPreferences ? null : state.subtitleAppearance)
    };
    const effects: ReceiverEffect[] = [];

    if (detached !== null) {
        effects.push(...detached.effects, {
            currentIndex: current.queue.currentIndex,
            items: current.queue.items,
            type: 'SyncCastQueue'
        });
    } else if (clearError) {
        effects.push(...cancelErrorTimers());
    }

    return finishAuthentication(state, nextState, nextAuth, effects);
}

/**
 * Fetch new settings before issuing replacement requests under changed credentials.
 * @param state - Original receiver state.
 * @param nextState - Updated identity, playback state and sender limit.
 * @param auth - Incoming Jellyfin client identity.
 * @param effects - Local cleanup effects to run before rebinding.
 * @returns Authentication transition and optional replacement request.
 */
function finishAuthentication(
    state: ReceiverState,
    nextState: ReceiverState,
    auth: JellyfinAuthContext,
    effects: ReceiverEffect[]
): ReduceResult {
    const { preferences } = nextState;

    if (state.auth !== auth) {
        if (state.preferences.bufferProfile !== preferences.bufferProfile) {
            effects.push({
                profile: preferences.bufferProfile,
                type: 'ApplyBufferProfile'
            });
        }

        effects.push(
            { type: 'ReportCapabilities' },
            { type: 'FetchPreferences' },
            {
                feedSource: preferences.ambientFeedSource,
                type: 'FetchBrowseItems'
            },
            { auth, type: 'ConnectWebSocket' }
        );
    } else if (
        didProfilePreferencesChange(
            state,
            preferences,
            nextState.maxBitrateOverride
        )
    ) {
        effects.push({ type: 'ReportCapabilities' });
    } else {
        return transition(nextState, effects);
    }

    if (nextState.phase === 'resolving') {
        return restartPendingResolution(nextState, effects);
    }

    return transition(nextState, effects);
}

/**
 * Update the receiver startup boot stage, starting ambient backdrop rotation once ready if idle and authenticated.
 * @param state - Current ReceiverState.
 * @param event - Incoming BootStageChanged event.
 * @returns Frozen ReduceResult.
 */
function handleBootStageChanged(
    state: ReceiverState,
    event: Extract<SessionCommandEvent, { readonly type: 'BootStageChanged' }>
): ReduceResult {
    const nextState: ReceiverState = {
        ...state,
        bootStage: event.stage
    };

    if (
        event.stage === 'ready' &&
        state.auth !== null &&
        state.phase === 'idle' &&
        state.preferences.showAmbientFanart
    ) {
        return transition(nextState, [{ type: 'StartBackdropRotation' }]);
    }

    return transition(nextState);
}

/**
 * Update the formatted ambient clock string displayed on idle/waiting screens.
 * @param state - Current ReceiverState.
 * @param event - Incoming ClockTick event.
 * @returns Frozen ReduceResult.
 */
function handleClockTick(
    state: ReceiverState,
    event: Extract<SessionCommandEvent, { readonly type: 'ClockTick' }>
): ReduceResult {
    return transition({
        ...state,
        ambientClock: event.formattedTime
    });
}

/**
 * Respond to a sender Identify handshake by clearing errors and starting backdrops when idle, or reporting current play state.
 * @param state - Current ReceiverState.
 * @param event - Incoming IdentifyRequested event.
 * @returns Frozen ReduceResult.
 */
function handleIdentifyRequested(
    state: ReceiverState,
    event: Extract<SessionCommandEvent, { readonly type: 'IdentifyRequested' }>
): ReduceResult {
    if (state.phase === 'idle') {
        return transition(
            {
                ...state,
                detailsLoadingItemId: null,
                overlayIntent: 'waiting',
                recoveryError: null
            },
            [...cancelErrorTimers(), { type: 'StartBackdropRotation' }]
        );
    }

    if (state.phase === 'playing' || state.phase === 'paused') {
        const { params, senderData } = buildProgressPair(
            state,
            event.currentMediaTimeSec
        );

        return transition(state, [
            {
                broadcastType: 'playstatechange',
                params,
                reportToServer: false,
                senderData,
                type: 'ReportProgress'
            }
        ]);
    }

    return transition(state);
}

/**
 * Record CAF system volume updates, emit a volume OSD toast during active playback when changed, and report to senders and server when authenticated.
 * @param state - Current ReceiverState.
 * @param event - Incoming SystemVolumeChanged event.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
function handleSystemVolumeChanged(
    state: ReceiverState,
    event: Extract<
        SessionCommandEvent,
        { readonly type: 'SystemVolumeChanged' }
    >,
    nowMs: number
): ReduceResult {
    const volumeChanged =
        event.level !== state.volume.level ||
        event.muted !== state.volume.muted;
    const shouldShowToast = isActivePlaybackPhase(state.phase) && volumeChanged;
    const osd = shouldShowToast
        ? createOsdToast(
              'volume',
              'frost',
              event.muted
                  ? t('mutedBadge', state.locale)
                  : t('volumeLabel', state.locale, {
                        percent: Math.round(event.level * 100)
                    }),
              nowMs,
              OSD_TOAST_DURATION_MS
          )
        : null;
    const nextState: ReceiverState = {
        ...state,
        ...(osd !== null ? { osdToast: osd.toast } : {}),
        volume: Object.freeze({
            level: event.level,
            muted: event.muted
        })
    };
    const effects: ReceiverEffect[] = [];

    if (nextState.auth !== null) {
        const { params, senderData } = buildProgressPair(
            nextState,
            event.currentMediaTimeSec
        );

        effects.push({
            broadcastType: 'volumechange',
            params,
            reportToServer: nextState.session.itemId !== null,
            senderData,
            type: 'ReportProgress'
        });
    }

    if (osd !== null) {
        effects.push(osd.effect);
    }

    return transition(nextState, effects);
}

/**
 * Toggle visibility of the playback diagnostics overlay.
 * @param state - Current ReceiverState.
 * @returns Frozen ReduceResult.
 */
function handleToggleStatsRequested(state: ReceiverState): ReduceResult {
    return transition({
        ...state,
        statsVisible: !state.statsVisible
    });
}

/**
 * Update the count of connected Cast senders when a sender joins.
 * @param state - Current ReceiverState.
 * @param event - Incoming SenderConnected event.
 * @returns Frozen ReduceResult.
 */
function handleSenderConnected(
    state: ReceiverState,
    event: Extract<SessionCommandEvent, { readonly type: 'SenderConnected' }>
): ReduceResult {
    return transition({
        ...state,
        connectedSenderCount: Math.max(0, event.senderCount)
    });
}

/**
 * Update connected Cast sender count on disconnect and show a subtle frost OSD toast if the last controller left during active playback.
 * @param state - Current ReceiverState.
 * @param event - Incoming SenderDisconnected event.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
function handleSenderDisconnected(
    state: ReceiverState,
    event: Extract<
        SessionCommandEvent,
        { readonly type: 'SenderDisconnected' }
    >,
    nowMs: number
): ReduceResult {
    const count = Math.max(0, event.senderCount);

    if (count === 0 && isActivePlaybackPhase(state.phase)) {
        const osd = createOsdToast(
            'disconnect',
            'frost',
            t('controllerDisconnected', state.locale),
            nowMs,
            OSD_STATUS_TOAST_DURATION_MS
        );

        return transition(
            {
                ...state,
                connectedSenderCount: 0,
                osdToast: osd.toast
            },
            [osd.effect]
        );
    }

    return transition({
        ...state,
        connectedSenderCount: count
    });
}

/**
 * Restore transferred Cast session state (auth, preferences, queue, repeat mode, playback rate), tearing down any active session and applying buffer profile.
 * @param state - Current ReceiverState.
 * @param event - Incoming ResumeSessionRequested event.
 * @returns Frozen ReduceResult.
 */
function handleResumeSessionRequested(
    state: ReceiverState,
    event: Extract<
        SessionCommandEvent,
        { readonly type: 'ResumeSessionRequested' }
    >
): ReduceResult {
    const { transferState } = event;
    const nextQueue = createQueue(
        transferState.queueItems,
        transferState.currentIndex
    );
    const activeItem = getCurrentQueueItem(nextQueue);
    const playbackRate = clampPlaybackRate(transferState.playbackRate);
    const startPositionTicks =
        Number.isFinite(transferState.startPositionTicks) &&
        transferState.startPositionTicks > 0
            ? Math.round(transferState.startPositionTicks)
            : 0;
    const detached = detachPreviousServer(state, transferState.auth);
    const baseEffects: ReceiverEffect[] = [
        ...(detached?.effects ?? [
            ...cancelErrorTimers(),
            ...buildResumeTeardownEffects(state),
            ...(state.session.itemId !== null ? localSessionCleanup() : [])
        ]),
        {
            profile: transferState.preferences.bufferProfile,
            type: 'ApplyBufferProfile'
        },
        { auth: transferState.auth, type: 'ConnectWebSocket' },
        { type: 'ReportCapabilities' },
        {
            currentIndex: nextQueue.currentIndex,
            items: nextQueue.items,
            type: 'SyncCastQueue'
        }
    ];
    const generation = state.loadGeneration + 1;
    const baseState: ReceiverState = {
        ...(detached?.state ?? state),
        ...createClearedPlaybackFields(),
        auth: transferState.auth,
        detailsLoadingItemId: null,
        loadGeneration: generation,
        maxBitrateOverride: null,
        pendingItem: null,
        phase: 'idle',
        playbackRate,
        preferences: transferState.preferences,
        queue: nextQueue,
        repeatMode: transferState.repeatMode,
        senderId: null,
        session: createEmptySession(),
        statsVisible: transferState.preferences.showStatsOverlay
    };

    if (activeItem === null) {
        return transition(baseState, baseEffects);
    }

    const resumeOptions: PlayOptions = Object.freeze({
        items: transferState.queueItems,
        startIndex: nextQueue.currentIndex,
        startPositionTicks
    });

    return transition(
        {
            ...baseState,
            pendingItem: activeItem,
            pendingPlayOptions: resumeOptions,
            phase: 'resolving'
        },
        [
            ...baseEffects,
            { type: 'StopBackdropRotation' },
            {
                generation,
                item: activeItem,
                options: resumeOptions,
                skipItemLookup: false,
                type: 'ResolvePlayback'
            }
        ]
    );
}

/**
 * Gracefully shut down the receiver with shutdown fade state, flushing keepalive stop/encoding/live-stream requests if a session is active.
 * @param state - Current ReceiverState.
 * @param event - Incoming ShutdownRequested event.
 * @returns Frozen ReduceResult returning to idle with invalidated loadGeneration.
 */
function handleShutdownRequested(
    state: ReceiverState,
    event: Extract<SessionCommandEvent, { readonly type: 'ShutdownRequested' }>
): ReduceResult {
    const effects: ReceiverEffect[] = [
        ...cancelErrorTimers(),
        { timerId: 'syncplay_resync', type: 'CancelOverlayTimer' },
        { type: 'CancelSleepTimer' },
        { type: 'StopBackdropRotation' },
        { type: 'StopTranscoderPing' },
        { type: 'ClearClientSubtitle' },
        { type: 'ClearFontAttachments' },
        { type: 'ClearTrickplayCache' },
        { type: 'DisconnectWebSocket' }
    ];

    if (state.session.itemId !== null) {
        const { params, senderData } = buildProgressPair(
            state,
            event.currentMediaTimeSec
        );

        effects.push({
            keepalive: true,
            params,
            senderData,
            type: 'ReportStopped'
        });

        if (state.session.playSessionId !== null) {
            effects.push({
                keepalive: true,
                playSessionId: state.session.playSessionId,
                type: 'StopActiveEncodings'
            });
        }
    }

    const closeLive = maybeCloseLiveStreamEffect(
        state.session.liveStreamId,
        true
    );

    if (closeLive !== null) {
        effects.push(closeLive);
    }

    return transition(
        {
            ...state,
            ...createClearedPlaybackFields(),
            details: null,
            detailsLoadingItemId: null,
            isShuttingDown: true,
            loadGeneration: state.loadGeneration + 1,
            overlayIntent: 'waiting',
            pendingItem: null,
            phase: 'idle',
            playbackRate: 1,
            queue: createEmptyQueue(),
            session: createEmptySession(),
            sleepTimer: null,
            syncPlay: EMPTY_SYNC_PLAY
        },
        effects
    );
}

/**
 * Broadcast an error for an unrecognized sender command.
 * @param state - Current ReceiverState.
 * @param event - Incoming UnsupportedCommand event.
 * @returns Frozen ReduceResult.
 */
function handleUnsupportedCommand(
    state: ReceiverState,
    event: Extract<SessionCommandEvent, { readonly type: 'UnsupportedCommand' }>
): ReduceResult {
    return transition(state, [
        {
            message: {
                message: `Unsupported command: ${event.command}`,
                type: 'error'
            },
            type: 'BroadcastBus'
        }
    ]);
}

/**
 * Exhaustive sub-dispatcher for session-lifecycle ReceiverEvents.
 * @param state - Current immutable ReceiverState.
 * @param event - Narrowed SessionCommandEvent.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
export function reduceSessionCommand(
    state: ReceiverState,
    event: SessionCommandEvent,
    nowMs: number
): ReduceResult {
    switch (event.type) {
        case 'Authenticate':
            return handleAuthenticate(state, event);
        case 'BootStageChanged':
            return handleBootStageChanged(state, event);
        case 'ClockTick':
            return handleClockTick(state, event);
        case 'IdentifyRequested':
            return handleIdentifyRequested(state, event);
        case 'ResumeSessionRequested':
            return handleResumeSessionRequested(state, event);
        case 'SenderConnected':
            return handleSenderConnected(state, event);
        case 'SenderDisconnected':
            return handleSenderDisconnected(state, event, nowMs);
        case 'ShutdownRequested':
            return handleShutdownRequested(state, event);
        case 'SystemVolumeChanged':
            return handleSystemVolumeChanged(state, event, nowMs);
        case 'ToggleStatsRequested':
            return handleToggleStatsRequested(state);
        case 'UnsupportedCommand':
            return handleUnsupportedCommand(state, event);
    }
}
