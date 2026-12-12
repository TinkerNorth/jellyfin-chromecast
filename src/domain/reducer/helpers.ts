import { getNextQueueItem, type QueueStepResult } from '../queue';
import {
    buildReportingParams,
    buildSenderReportingData,
    patchPlaybackSession
} from '../reporting';
import type { PlayOptions, ReceiverEffect, ReceiverState } from '../state';

export interface ReduceResult {
    readonly effects: readonly ReceiverEffect[];
    readonly state: ReceiverState;
}

/**
 * Freeze and return a ReduceResult pair.
 * @param state - Next immutable ReceiverState.
 * @param effects - Side effects to execute.
 * @returns Frozen ReduceResult.
 */
export function transition(
    state: ReceiverState,
    effects: readonly ReceiverEffect[] = []
): ReduceResult {
    return Object.freeze({
        effects: Object.freeze(effects.map((effect) => Object.freeze(effect))),
        state: Object.freeze(state)
    });
}

/**
 * Resolve the MediaType of the next queued item when playNextItemBool is active.
 * @param state - Current ReceiverState.
 * @returns Next item MediaType or undefined.
 */
export function resolveNextMediaType(state: ReceiverState): string | undefined {
    if (!state.session.playNextItemBool) {
        return undefined;
    }

    return (
        getNextQueueItem(state.queue, state.repeatMode)?.item.MediaType ??
        undefined
    );
}

/**
 * Build both server and sender reporting structures for the current state and time.
 * @param state - Current ReceiverState.
 * @param mediaTimeSec - Current player media time in seconds.
 * @returns Frozen server params and sender reporting payload.
 */
export function buildProgressPair(
    state: ReceiverState,
    mediaTimeSec: number
): Readonly<{
    params: ReturnType<typeof buildReportingParams>;
    senderData: ReturnType<typeof buildSenderReportingData>;
}> {
    const params = buildReportingParams(
        state.session,
        mediaTimeSec,
        state.phase === 'paused',
        state.volume,
        state.repeatMode
    );
    const senderData = buildSenderReportingData(
        state.session,
        params,
        resolveNextMediaType(state)
    );

    return Object.freeze({ params, senderData });
}

/**
 * Build stream-reload PlayOptions preserving active session identifiers and stream indices.
 * @param session - Current PlaybackSession.
 * @param overrides - Fields overriding the active session defaults.
 * @returns PlayOptions for beginStreamReload.
 */
export function buildReloadOptions(
    session: ReceiverState['session'],
    overrides: Partial<Omit<PlayOptions, 'items'>>
): PlayOptions {
    return {
        audioStreamIndex: session.audioStreamIndex ?? undefined,
        items: [],
        liveStreamId: session.liveStreamId ?? undefined,
        mediaSourceId: session.mediaSourceId ?? undefined,
        subtitleStreamIndex: session.subtitleStreamIndex ?? undefined,
        ...overrides
    };
}

/**
 * Begin a stream reload for the currently active item (seek, audio/subtitle switch, or fallback).
 * @param state - Current ReceiverState.
 * @param options - Stream reload PlayOptions.
 * @param markFallback - True when triggering one-shot forced transcode fallback.
 * @returns ReduceResult scheduling playback resolution.
 */
export function beginStreamReload(
    state: ReceiverState,
    options: PlayOptions,
    markFallback = false
): ReduceResult {
    if (!state.session.item) {
        return transition(state);
    }

    const generation = state.loadGeneration + 1;
    const nextSession = patchPlaybackSession(state.session, {
        hasFallenBackToTranscode:
            markFallback || state.session.hasFallenBackToTranscode,
        isChangingStream: true
    });

    return transition(
        {
            ...state,
            loadGeneration: generation,
            pendingItem: state.session.item,
            phase: 'resolving',
            session: nextSession
        },
        [
            { type: 'StopBackdropRotation' },
            {
                generation,
                item: state.session.item,
                options,
                skipItemLookup: true,
                type: 'ResolvePlayback'
            }
        ]
    );
}

/**
 * Transition to resolving the next or previous queue item when a queue step yields an item.
 * @param state - Current ReceiverState.
 * @param step - Computed QueueStepResult.
 * @returns ReduceResult scheduling playback resolution or no-op.
 */
export function beginQueueStep(
    state: ReceiverState,
    step: QueueStepResult
): ReduceResult {
    if (!step.item) {
        return transition(state);
    }

    const generation = state.loadGeneration + 1;

    return transition(
        {
            ...state,
            loadGeneration: generation,
            pendingItem: step.item,
            phase: 'resolving',
            queue: step.queue
        },
        [
            { type: 'StopBackdropRotation' },
            {
                generation,
                item: step.item,
                options: { items: [] },
                skipItemLookup: false,
                type: 'ResolvePlayback'
            }
        ]
    );
}
