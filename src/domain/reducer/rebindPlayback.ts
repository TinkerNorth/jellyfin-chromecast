import type { JellyfinAuthContext } from '../serverUrl';
import {
    createInitialState,
    type ReceiverEffect,
    type ReceiverState
} from '../state';
import {
    buildLocalTeardownEffects,
    type ReduceResult,
    transition
} from './helpers';

/**
 * Detach server-owned resources, preserving only receiver hardware and UI context.
 * The app sends any prior-session reports before replacing the client.
 * @param state - State before authentication or session transfer.
 * @param auth - Incoming Jellyfin identity.
 * @returns Local teardown and a new generation on a server switch, otherwise null.
 */
export function detachPreviousServer(
    state: ReceiverState,
    auth: JellyfinAuthContext
): ReduceResult | null {
    if (
        state.auth === null ||
        state.auth.serverAddress === auth.serverAddress
    ) {
        return null;
    }

    const initial = createInitialState(state.bootStage);
    const effects: ReceiverEffect[] = [
        ...buildLocalTeardownEffects(),
        { type: 'CancelSleepTimer' },
        { type: 'StopBackdropRotation' }
    ];

    if (state.session.itemId !== null) {
        effects.push({ type: 'PlayerStop' });
    }

    return transition(
        {
            ...initial,
            ambientClock: state.ambientClock,
            breadcrumbs: state.breadcrumbs,
            connectedSenderCount: state.connectedSenderCount,
            isShuttingDown: state.isShuttingDown,
            loadGeneration: state.loadGeneration + 1,
            locale: state.locale,
            prefetchRevision: state.prefetchRevision,
            volume: state.volume
        },
        effects
    );
}

/**
 * Replay a pending queue or stream lookup with the new client after a rebind.
 * @param state - Updated auth and preferences, before the replacement request.
 * @param effects - Ordered authentication and preference-fetch effects.
 * @returns Same intent tagged with a fresh generation to reject late responses.
 */
export function restartPendingResolution(
    state: ReceiverState,
    effects: readonly ReceiverEffect[]
): ReduceResult {
    const generation = state.loadGeneration + 1;

    if (state.pendingQueueRequest !== null) {
        const request = { ...state.pendingQueueRequest, generation };

        return transition(
            {
                ...state,
                loadGeneration: generation,
                pendingQueueRequest: request
            },
            [...effects, request]
        );
    }

    if (state.pendingItem === null) {
        return transition(state, effects);
    }

    return transition({ ...state, loadGeneration: generation }, [
        ...effects,
        {
            generation,
            item: state.pendingItem,
            options: state.pendingPlayOptions ?? { items: [] },
            skipItemLookup: state.session.isChangingStream,
            type: 'ResolvePlayback'
        }
    ]);
}
