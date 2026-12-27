import {
    isAmbientCommandEvent,
    reduceAmbientCommand
} from './reducer/ambientCommands';
import {
    isEnrichmentEvent,
    reduceEnrichmentEvent
} from './reducer/enrichmentEvents';
import type { ReduceResult } from './reducer/helpers';
import {
    isPlaybackCommandEvent,
    reducePlaybackCommand
} from './reducer/playbackCommands';
import {
    isPlayerLifecycleEvent,
    reducePlayerLifecycleEvent
} from './reducer/playerLifecycleEvents';
import {
    isPlayerProgressEvent,
    reducePlayerProgressEvent
} from './reducer/playerProgressEvents';
import { reducePlayerRecoveryEvent } from './reducer/playerRecoveryEvents';
import { invalidateStalePrefetch } from './reducer/prefetch';
import {
    isQueueCommandEvent,
    reduceQueueCommand
} from './reducer/queueCommands';
import { isSeekCommandEvent, reduceSeekCommand } from './reducer/seekCommands';
import {
    isSessionCommandEvent,
    reduceSessionCommand
} from './reducer/sessionCommands';
import {
    isStreamTrackCommandEvent,
    reduceStreamTrackCommand
} from './reducer/streamTrackCommands';
import {
    isSyncPlayCommandEvent,
    reduceSyncPlayCommand
} from './reducer/syncPlayCommands';
import type { ReceiverEvent, ReceiverState } from './state';

export type { ReduceResult } from './reducer/helpers';

/**
 * Pure finite-state-machine reducer for the entire Cast receiver lifecycle.
 * Dispatches exhaustively across domain sub-reducers so TypeScript verifies every ReceiverEvent variant at compile time.
 * @param state - Current immutable ReceiverState.
 * @param event - Incoming ReceiverEvent.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult containing the next state and side effects.
 */
function reduceEvent(
    state: ReceiverState,
    event: ReceiverEvent,
    nowMs: number
): ReduceResult {
    if (isSessionCommandEvent(event)) {
        return reduceSessionCommand(state, event, nowMs);
    }

    if (isAmbientCommandEvent(event)) {
        return reduceAmbientCommand(state, event, nowMs);
    }

    if (isSyncPlayCommandEvent(event)) {
        return reduceSyncPlayCommand(state, event, nowMs);
    }

    if (isPlaybackCommandEvent(event)) {
        return reducePlaybackCommand(state, event, nowMs);
    }

    if (isQueueCommandEvent(event)) {
        return reduceQueueCommand(state, event, nowMs);
    }

    if (isSeekCommandEvent(event)) {
        return reduceSeekCommand(state, event, nowMs);
    }

    if (isStreamTrackCommandEvent(event)) {
        return reduceStreamTrackCommand(state, event, nowMs);
    }

    if (isPlayerLifecycleEvent(event)) {
        return reducePlayerLifecycleEvent(state, event, nowMs);
    }

    if (isPlayerProgressEvent(event)) {
        return reducePlayerProgressEvent(state, event, nowMs);
    }

    if (isEnrichmentEvent(event)) {
        return reduceEnrichmentEvent(state, event);
    }

    return reducePlayerRecoveryEvent(state, event, nowMs);
}

/**
 * Apply the event and expire speculative playback if its inputs changed.
 * @param state - Current immutable receiver state.
 * @param event - Incoming receiver event.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Updated state and ordered effects.
 */
export function reduceReceiver(
    state: ReceiverState,
    event: ReceiverEvent,
    nowMs: number
): ReduceResult {
    return invalidateStalePrefetch(state, reduceEvent(state, event, nowMs));
}
