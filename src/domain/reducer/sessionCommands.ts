import { resolveLocale } from '../i18n';
import {
    parseReceiverPreferences,
    type ReceiverPreferences
} from '../preferences';
import { createEmptyQueue, createQueue, getCurrentQueueItem } from '../queue';
import { createEmptySession } from '../reporting';
import type { ReceiverEffect, ReceiverEvent, ReceiverState } from '../state';
import {
    buildProgressPair,
    clampPlaybackRate,
    createClearedPlaybackFields,
    maybeCloseLiveStreamEffect,
    type ReduceResult,
    transition
} from './helpers';

/**
 * Store Jellyfin auth credentials, optional overrides, and report capabilities/fetch preferences/connect WebSocket once per server/token pair.
 * @param state - Current ReceiverState.
 * @param event - Incoming Authenticate event.
 * @returns Frozen ReduceResult.
 */
export function handleAuthenticate(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'Authenticate' }>
): ReduceResult {
    const serverKey = `${event.auth.serverAddress}|${event.auth.accessToken}`;
    const needsCapabilities = state.capabilitiesReportedKey !== serverKey;
    const nextState: ReceiverState = {
        ...state,
        auth: event.auth,
        capabilitiesReportedKey: serverKey,
        ...(event.locale !== undefined
            ? { locale: resolveLocale(event.locale) }
            : {}),
        maxBitrateOverride:
            event.maxBitrate != null && event.maxBitrate > 0
                ? event.maxBitrate
                : state.maxBitrateOverride,
        subtitleAppearance: event.subtitleAppearance ?? state.subtitleAppearance
    };

    return transition(
        nextState,
        needsCapabilities
            ? [
                  { serverKey, type: 'ReportCapabilities' },
                  { type: 'FetchPreferences' },
                  { auth: event.auth, type: 'ConnectWebSocket' }
              ]
            : []
    );
}

/**
 * Update the formatted ambient clock string displayed on idle/waiting screens.
 * @param state - Current ReceiverState.
 * @param event - Incoming ClockTick event.
 * @returns Frozen ReduceResult.
 */
export function handleClockTick(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'ClockTick' }>
): ReduceResult {
    return transition({
        ...state,
        ambientClock: event.formattedTime
    });
}

/**
 * Determine whether any DeviceProfile-affecting receiver preference changed.
 * @param prev - Previous ReceiverPreferences.
 * @param next - Updated ReceiverPreferences.
 * @returns True when Jellyfin capabilities should be re-reported.
 */
function didProfilePreferencesChange(
    prev: ReceiverPreferences,
    next: ReceiverPreferences
): boolean {
    return (
        prev.enableClientSubtitles !== next.enableClientSubtitles ||
        prev.enableHdr !== next.enableHdr ||
        prev.enableSurroundSound !== next.enableSurroundSound ||
        prev.maxBitrateCap !== next.maxBitrateCap
    );
}

/**
 * Store loaded Jellyfin DisplayPreferences, sync statsVisible, and re-report capabilities if profile overrides changed.
 * @param state - Current ReceiverState.
 * @param event - Incoming PreferencesLoaded event.
 * @returns Frozen ReduceResult.
 */
export function handlePreferencesLoaded(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'PreferencesLoaded' }>
): ReduceResult {
    const statsChanged =
        event.preferences.showStatsOverlay !==
        state.preferences.showStatsOverlay;
    const effects: ReceiverEffect[] = [];

    if (
        state.auth &&
        didProfilePreferencesChange(state.preferences, event.preferences)
    ) {
        effects.push({
            serverKey: `${state.auth.serverAddress}|${state.auth.accessToken}`,
            type: 'ReportCapabilities'
        });
    }

    return transition(
        {
            ...state,
            preferences: event.preferences,
            statsVisible: statsChanged
                ? event.preferences.showStatsOverlay
                : state.statsVisible
        },
        effects
    );
}

/**
 * Merge a partial preferences patch from a Cast sender, sync statsVisible, broadcast the update, and re-report capabilities if needed.
 * @param state - Current ReceiverState.
 * @param event - Incoming UpdatePreferencesRequested event.
 * @returns Frozen ReduceResult.
 */
export function handleUpdatePreferencesRequested(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'UpdatePreferencesRequested' }>
): ReduceResult {
    const nextPrefs = parseReceiverPreferences(event.patch, state.preferences);
    const statsChanged =
        nextPrefs.showStatsOverlay !== state.preferences.showStatsOverlay;
    const effects: ReceiverEffect[] = [
        {
            message: {
                preferences: nextPrefs,
                type: 'preferenceschange'
            },
            type: 'BroadcastBus'
        }
    ];

    if (
        state.auth &&
        didProfilePreferencesChange(state.preferences, nextPrefs)
    ) {
        effects.push({
            serverKey: `${state.auth.serverAddress}|${state.auth.accessToken}`,
            type: 'ReportCapabilities'
        });
    }

    return transition(
        {
            ...state,
            preferences: nextPrefs,
            statsVisible: statsChanged
                ? nextPrefs.showStatsOverlay
                : state.statsVisible
        },
        effects
    );
}

/**
 * Store the latest live playback telemetry sample for diagnostics.
 * @param state - Current ReceiverState.
 * @param event - Incoming TelemetryUpdated event.
 * @returns Frozen ReduceResult.
 */
export function handleTelemetryUpdated(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'TelemetryUpdated' }>
): ReduceResult {
    return transition({
        ...state,
        telemetry: event.telemetry
    });
}

/**
 * Request item details resolution when idle.
 * @param state - Current ReceiverState.
 * @param event - Incoming DisplayContentRequested event.
 * @returns Frozen ReduceResult.
 */
export function handleDisplayContentRequested(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'DisplayContentRequested' }>
): ReduceResult {
    if (state.phase !== 'idle') {
        return transition(state);
    }

    return transition(state, [
        { itemId: event.itemId, type: 'ResolveDetails' }
    ]);
}

/**
 * Display loaded item details overlay while idle.
 * @param state - Current ReceiverState.
 * @param event - Incoming DetailsLoaded event.
 * @returns Frozen ReduceResult.
 */
export function handleDetailsLoaded(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'DetailsLoaded' }>
): ReduceResult {
    if (state.phase !== 'idle') {
        return transition(state);
    }

    return transition({
        ...state,
        details: event.details,
        overlayIntent: 'details'
    });
}

/**
 * Update the current waiting-screen backdrop state.
 * @param state - Current ReceiverState.
 * @param event - Incoming WaitingBackdropLoaded event.
 * @returns Frozen ReduceResult.
 */
export function handleWaitingBackdropLoaded(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'WaitingBackdropLoaded' }>
): ReduceResult {
    return transition({
        ...state,
        waitingBackdrop: event.backdrop
    });
}

/**
 * Respond to a sender Identify handshake by starting backdrops when idle or reporting current play state.
 * @param state - Current ReceiverState.
 * @param event - Incoming IdentifyRequested event.
 * @returns Frozen ReduceResult.
 */
export function handleIdentifyRequested(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'IdentifyRequested' }>
): ReduceResult {
    if (state.phase === 'idle') {
        return transition(
            {
                ...state,
                overlayIntent: 'waiting'
            },
            [{ type: 'StartBackdropRotation' }]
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
 * Record CAF system volume updates and report to senders and server when authenticated.
 * @param state - Current ReceiverState.
 * @param event - Incoming SystemVolumeChanged event.
 * @returns Frozen ReduceResult.
 */
export function handleSystemVolumeChanged(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'SystemVolumeChanged' }>
): ReduceResult {
    const nextState: ReceiverState = {
        ...state,
        volume: Object.freeze({
            level: event.level,
            muted: event.muted
        })
    };

    if (!nextState.auth) {
        return transition(nextState);
    }

    const { params, senderData } = buildProgressPair(
        nextState,
        event.currentMediaTimeSec
    );

    return transition(nextState, [
        {
            broadcastType: 'volumechange',
            params,
            reportToServer: Boolean(nextState.session.itemId),
            senderData,
            type: 'ReportProgress'
        }
    ]);
}

/**
 * Toggle visibility of the playback diagnostics overlay.
 * @param state - Current ReceiverState.
 * @returns Frozen ReduceResult.
 */
export function handleToggleStatsRequested(state: ReceiverState): ReduceResult {
    return transition({
        ...state,
        statsVisible: !state.statsVisible
    });
}

/**
 * Track active Jellyfin SyncPlay group membership changes.
 * @param state - Current ReceiverState.
 * @param event - Incoming SyncPlayStateChanged event.
 * @returns Frozen ReduceResult.
 */
export function handleSyncPlayStateChanged(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'SyncPlayStateChanged' }>
): ReduceResult {
    return transition({
        ...state,
        syncPlayGroupId: event.groupId
    });
}

/**
 * Restore transferred Cast session state (auth, preferences, queue, repeat mode, playback rate) and resume playback.
 * @param state - Current ReceiverState.
 * @param event - Incoming ResumeSessionRequested event.
 * @returns Frozen ReduceResult.
 */
export function handleResumeSessionRequested(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'ResumeSessionRequested' }>
): ReduceResult {
    const { transferState } = event;
    const serverKey = `${transferState.auth.serverAddress}|${transferState.auth.accessToken}`;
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
    const teardownEffects: ReceiverEffect[] = [];

    if (state.session.itemId) {
        teardownEffects.push(
            { type: 'StopTranscoderPing' },
            { type: 'ClearClientSubtitle' },
            { type: 'ClearFontAttachments' },
            { type: 'ClearTrickplayCache' }
        );

        if (
            state.session.playMethod === 'Transcode' &&
            state.session.playSessionId
        ) {
            teardownEffects.push({
                playSessionId: state.session.playSessionId,
                type: 'StopActiveEncodings'
            });
        }

        const closeLive = maybeCloseLiveStreamEffect(
            state.session.liveStreamId
        );

        if (closeLive) {
            teardownEffects.push(closeLive);
        }
    }

    const baseEffects: ReceiverEffect[] = [
        ...teardownEffects,
        { auth: transferState.auth, type: 'ConnectWebSocket' },
        { serverKey, type: 'ReportCapabilities' },
        {
            currentIndex: nextQueue.currentIndex,
            items: nextQueue.items,
            type: 'SyncCastQueue'
        }
    ];
    const generation = state.loadGeneration + 1;

    if (!activeItem) {
        return transition(
            {
                ...state,
                ...createClearedPlaybackFields(),
                auth: transferState.auth,
                capabilitiesReportedKey: serverKey,
                loadGeneration: generation,
                pendingItem: null,
                phase: 'idle',
                playbackRate,
                preferences: transferState.preferences,
                queue: nextQueue,
                repeatMode: transferState.repeatMode,
                session: createEmptySession(),
                statsVisible: transferState.preferences.showStatsOverlay
            },
            baseEffects
        );
    }

    return transition(
        {
            ...state,
            ...createClearedPlaybackFields(),
            auth: transferState.auth,
            capabilitiesReportedKey: serverKey,
            loadGeneration: generation,
            pendingItem: activeItem,
            phase: 'resolving',
            playbackRate,
            preferences: transferState.preferences,
            queue: nextQueue,
            repeatMode: transferState.repeatMode,
            session: createEmptySession(),
            statsVisible: transferState.preferences.showStatsOverlay
        },
        [
            ...baseEffects,
            { type: 'StopBackdropRotation' },
            {
                generation,
                item: activeItem,
                options: {
                    items: transferState.queueItems,
                    startIndex: nextQueue.currentIndex,
                    startPositionTicks
                },
                skipItemLookup: false,
                type: 'ResolvePlayback'
            }
        ]
    );
}

/**
 * Gracefully shut down the receiver, flushing keepalive stop/encoding/live-stream requests if a session is active.
 * @param state - Current ReceiverState.
 * @param event - Incoming ShutdownRequested event.
 * @returns Frozen ReduceResult returning to idle with invalidated loadGeneration.
 */
export function handleShutdownRequested(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'ShutdownRequested' }>
): ReduceResult {
    const effects: ReceiverEffect[] = [
        { type: 'StopBackdropRotation' },
        { type: 'StopTranscoderPing' },
        { type: 'ClearClientSubtitle' },
        { type: 'ClearFontAttachments' },
        { type: 'ClearTrickplayCache' },
        { type: 'DisconnectWebSocket' }
    ];

    if (state.session.itemId) {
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

        if (state.session.playSessionId) {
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

    if (closeLive) {
        effects.push(closeLive);
    }

    return transition(
        {
            ...state,
            ...createClearedPlaybackFields(),
            details: null,
            loadGeneration: state.loadGeneration + 1,
            overlayIntent: 'waiting',
            pendingItem: null,
            phase: 'idle',
            playbackRate: 1,
            queue: createEmptyQueue(),
            session: createEmptySession(),
            syncPlayGroupId: null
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
export function handleUnsupportedCommand(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'UnsupportedCommand' }>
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
