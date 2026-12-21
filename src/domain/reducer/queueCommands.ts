import { t } from '../i18n';
import {
    enqueueItems,
    getCurrentQueueItem,
    insertNextItems,
    jumpToQueueIndex,
    removeQueueItem,
    reorderQueueItem,
    retreatQueue,
    shuffleRemainingQueue
} from '../queue';
import type { ReceiverEffect, ReceiverEvent, ReceiverState } from '../state';
import {
    createOsdToast,
    OSD_TOAST_DURATION_MS,
    type ReduceResult,
    transition
} from './helpers';
import {
    advanceToNextTrack,
    beginQueueStep,
    stopActivePlayback
} from './playbackLifecycle';

export type QueueCommandEvent = Extract<
    ReceiverEvent,
    {
        readonly type:
            | 'JumpToQueueIndexRequested'
            | 'NextTrackRequested'
            | 'PreviousTrackRequested'
            | 'QueueItemsAppended'
            | 'QueueItemsInsertedNext'
            | 'RemoveQueueItemRequested'
            | 'ReorderQueueItemRequested'
            | 'ShuffleQueueRequested';
    }
>;

const QUEUE_COMMAND_TYPES: Readonly<Record<QueueCommandEvent['type'], true>> =
    Object.freeze({
        JumpToQueueIndexRequested: true,
        NextTrackRequested: true,
        PreviousTrackRequested: true,
        QueueItemsAppended: true,
        QueueItemsInsertedNext: true,
        RemoveQueueItemRequested: true,
        ReorderQueueItemRequested: true,
        ShuffleQueueRequested: true
    });

/**
 * Type guard identifying queue navigation and mutation ReceiverEvents.
 * @param event - Incoming ReceiverEvent.
 * @returns True when event belongs to QueueCommandEvent.
 */
export function isQueueCommandEvent(
    event: ReceiverEvent
): event is QueueCommandEvent {
    return Object.prototype.hasOwnProperty.call(
        QUEUE_COMMAND_TYPES,
        event.type
    );
}

/**
 * Retreat the playback queue to the previous item when available, honoring RepeatAll wrap-around.
 * @param state - Current ReceiverState.
 * @returns Frozen ReduceResult.
 */
function handlePreviousTrackRequested(state: ReceiverState): ReduceResult {
    return beginQueueStep(state, retreatQueue(state.queue, state.repeatMode));
}

/**
 * Append resolved PlayLast items to the end of the active playback queue and sync CAF queue metadata.
 * @param state - Current ReceiverState.
 * @param event - Incoming QueueItemsAppended event.
 * @returns Frozen ReduceResult.
 */
function handleQueueItemsAppended(
    state: ReceiverState,
    event: Extract<QueueCommandEvent, { readonly type: 'QueueItemsAppended' }>
): ReduceResult {
    const nextQueue = enqueueItems(state.queue, event.items);

    if (nextQueue === state.queue) {
        return transition(state);
    }

    return transition(
        {
            ...state,
            prefetchedNext: null,
            queue: nextQueue
        },
        [
            {
                currentIndex: nextQueue.currentIndex,
                items: nextQueue.items,
                type: 'SyncCastQueue'
            }
        ]
    );
}

/**
 * Insert resolved PlayNext items immediately after the currently active queue item and sync CAF queue metadata.
 * @param state - Current ReceiverState.
 * @param event - Incoming QueueItemsInsertedNext event.
 * @returns Frozen ReduceResult.
 */
function handleQueueItemsInsertedNext(
    state: ReceiverState,
    event: Extract<
        QueueCommandEvent,
        { readonly type: 'QueueItemsInsertedNext' }
    >
): ReduceResult {
    const nextQueue = insertNextItems(state.queue, event.items);

    if (nextQueue === state.queue) {
        return transition(state);
    }

    return transition(
        {
            ...state,
            prefetchedNext: null,
            queue: nextQueue
        },
        [
            {
                currentIndex: nextQueue.currentIndex,
                items: nextQueue.items,
                type: 'SyncCastQueue'
            }
        ]
    );
}

/**
 * Remove a queue item by zero-based index, invalidating prefetch and syncing CAF queue metadata.
 * @param state - Current ReceiverState.
 * @param event - Incoming RemoveQueueItemRequested event.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
function handleRemoveQueueItemRequested(
    state: ReceiverState,
    event: Extract<
        QueueCommandEvent,
        { readonly type: 'RemoveQueueItemRequested' }
    >,
    nowMs: number
): ReduceResult {
    const nextQueue = removeQueueItem(state.queue, event.index);

    if (nextQueue === state.queue) {
        return transition(state);
    }

    const syncEffect: ReceiverEffect = {
        currentIndex: nextQueue.currentIndex,
        items: nextQueue.items,
        type: 'SyncCastQueue'
    };

    if (
        event.index === state.queue.currentIndex &&
        state.session.itemId !== null
    ) {
        const replacement = getCurrentQueueItem(nextQueue);

        if (replacement !== null) {
            return beginQueueStep(
                state,
                Object.freeze({
                    item: replacement,
                    queue: nextQueue
                }),
                [syncEffect]
            );
        }

        const stopResult = stopActivePlayback(state, false, nowMs);

        return transition(stopResult.state, [
            ...stopResult.effects,
            syncEffect
        ]);
    }

    return transition(
        {
            ...state,
            prefetchedNext: null,
            queue: nextQueue
        },
        [syncEffect]
    );
}

/**
 * Reorder a queue item from fromIndex to toIndex, invalidating prefetch and syncing CAF queue metadata.
 * @param state - Current ReceiverState.
 * @param event - Incoming ReorderQueueItemRequested event.
 * @returns Frozen ReduceResult.
 */
function handleReorderQueueItemRequested(
    state: ReceiverState,
    event: Extract<
        QueueCommandEvent,
        { readonly type: 'ReorderQueueItemRequested' }
    >
): ReduceResult {
    const nextQueue = reorderQueueItem(
        state.queue,
        event.fromIndex,
        event.toIndex
    );

    if (nextQueue === state.queue) {
        return transition(state);
    }

    return transition(
        {
            ...state,
            prefetchedNext: null,
            queue: nextQueue
        },
        [
            {
                currentIndex: nextQueue.currentIndex,
                items: nextQueue.items,
                type: 'SyncCastQueue'
            }
        ]
    );
}

/**
 * Jump directly to an arbitrary valid zero-based queue index and begin resolving playback.
 * @param state - Current ReceiverState.
 * @param event - Incoming JumpToQueueIndexRequested event.
 * @returns Frozen ReduceResult.
 */
function handleJumpToQueueIndexRequested(
    state: ReceiverState,
    event: Extract<
        QueueCommandEvent,
        { readonly type: 'JumpToQueueIndexRequested' }
    >
): ReduceResult {
    return beginQueueStep(state, jumpToQueueIndex(state.queue, event.index));
}

/**
 * Shuffle all remaining upcoming queue items without interrupting active playback and show a shuffle OSD toast.
 * @param state - Current ReceiverState.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
function handleShuffleQueueRequested(
    state: ReceiverState,
    nowMs: number
): ReduceResult {
    const nextQueue = shuffleRemainingQueue(state.queue);

    if (nextQueue === state.queue) {
        return transition(state);
    }

    const osd = createOsdToast(
        'shuffle',
        'frost',
        t('shuffleOn', state.locale),
        nowMs,
        OSD_TOAST_DURATION_MS
    );

    return transition(
        {
            ...state,
            osdToast: osd.toast,
            prefetchedNext: null,
            queue: nextQueue
        },
        [
            {
                currentIndex: nextQueue.currentIndex,
                items: nextQueue.items,
                type: 'SyncCastQueue'
            },
            osd.effect
        ]
    );
}

/**
 * Exhaustive sub-dispatcher for queue navigation and mutation ReceiverEvents.
 * @param state - Current immutable ReceiverState.
 * @param event - Narrowed QueueCommandEvent.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
export function reduceQueueCommand(
    state: ReceiverState,
    event: QueueCommandEvent,
    nowMs: number
): ReduceResult {
    switch (event.type) {
        case 'JumpToQueueIndexRequested':
            return handleJumpToQueueIndexRequested(state, event);
        case 'NextTrackRequested':
            return advanceToNextTrack(state, nowMs);
        case 'PreviousTrackRequested':
            return handlePreviousTrackRequested(state);
        case 'QueueItemsAppended':
            return handleQueueItemsAppended(state, event);
        case 'QueueItemsInsertedNext':
            return handleQueueItemsInsertedNext(state, event);
        case 'RemoveQueueItemRequested':
            return handleRemoveQueueItemRequested(state, event, nowMs);
        case 'ReorderQueueItemRequested':
            return handleReorderQueueItemRequested(state, event);
        case 'ShuffleQueueRequested':
            return handleShuffleQueueRequested(state, nowMs);
    }
}
