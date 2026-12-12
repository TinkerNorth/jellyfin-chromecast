import { createEmptyQueue } from '../queue';
import { createEmptySession } from '../reporting';
import type { ReceiverEffect, ReceiverEvent, ReceiverState } from '../state';
import { buildProgressPair, type ReduceResult, transition } from './helpers';

/**
 * Store Jellyfin auth credentials, optional overrides, and report capabilities once per server/token pair.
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
        maxBitrateOverride:
            event.maxBitrate != null && event.maxBitrate > 0
                ? event.maxBitrate
                : state.maxBitrateOverride,
        subtitleAppearance: event.subtitleAppearance ?? state.subtitleAppearance
    };

    return transition(
        nextState,
        needsCapabilities ? [{ serverKey, type: 'ReportCapabilities' }] : []
    );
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
 * Gracefully shut down the receiver, flushing keepalive stop/encoding requests if a session is active.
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
        { type: 'StopTranscoderPing' }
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

    return transition(
        {
            ...state,
            details: null,
            loadGeneration: state.loadGeneration + 1,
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
