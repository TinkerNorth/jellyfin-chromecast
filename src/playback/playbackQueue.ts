import type { BaseItemDto } from '@jellyfin/sdk/lib/generated-client';
import { RepeatMode } from '@jellyfin/sdk/lib/generated-client';
import type { ItemIndex } from '../types/global';

export interface PlaybackQueue {
    readonly currentIndex: number;
    readonly items: readonly BaseItemDto[];
}

export interface QueueStepResult {
    readonly item: BaseItemDto | null;
    readonly queue: PlaybackQueue;
}

const EMPTY_QUEUE: PlaybackQueue = Object.freeze({
    currentIndex: -1,
    items: Object.freeze([])
});

/**
 * Create an empty immutable playback queue.
 * @returns Frozen empty PlaybackQueue.
 */
export function createEmptyQueue(): PlaybackQueue {
    return EMPTY_QUEUE;
}

/**
 * Create an immutable playback queue from a list of items and optional starting index.
 * @param items - Queue items.
 * @param startIndex - Initial zero-based item index.
 * @returns Frozen PlaybackQueue.
 */
export function createQueue(
    items: readonly BaseItemDto[],
    startIndex = 0
): PlaybackQueue {
    if (items.length === 0) {
        return EMPTY_QUEUE;
    }

    const clampedIndex = Math.max(0, Math.min(startIndex, items.length - 1));

    return Object.freeze({
        currentIndex: clampedIndex,
        items: Object.freeze([...items])
    });
}

/**
 * Return a new immutable queue with additional items appended.
 * @param queue - Existing queue.
 * @param items - Items to append.
 * @returns Frozen updated PlaybackQueue.
 */
export function enqueueItems(
    queue: PlaybackQueue,
    items: readonly BaseItemDto[]
): PlaybackQueue {
    if (items.length === 0) {
        return queue;
    }

    return Object.freeze({
        currentIndex: queue.currentIndex,
        items: Object.freeze([...queue.items, ...items])
    });
}

/**
 * Return the active item in the queue, or null if empty.
 * @param queue - Playback queue.
 * @returns Active item or null.
 */
export function getCurrentQueueItem(queue: PlaybackQueue): BaseItemDto | null {
    if (queue.currentIndex < 0 || queue.currentIndex >= queue.items.length) {
        return null;
    }

    return queue.items[queue.currentIndex];
}

/**
 * Compute the next item and index given the active repeat mode.
 * @param queue - Playback queue.
 * @param repeatMode - Active Jellyfin RepeatMode.
 * @returns Next ItemIndex or null when at end of queue.
 */
export function getNextQueueItem(
    queue: PlaybackQueue,
    repeatMode: RepeatMode
): ItemIndex | null {
    if (queue.items.length === 0) {
        return null;
    }

    let nextIndex: number;

    if (queue.currentIndex < 0) {
        nextIndex = 0;
    } else if (repeatMode === RepeatMode.RepeatOne) {
        nextIndex = queue.currentIndex;
    } else if (repeatMode === RepeatMode.RepeatAll) {
        nextIndex = (queue.currentIndex + 1) % queue.items.length;
    } else {
        nextIndex = queue.currentIndex + 1;
    }

    if (nextIndex >= queue.items.length) {
        return null;
    }

    return Object.freeze({
        index: nextIndex,
        item: queue.items[nextIndex]
    });
}

/**
 * Return true if advancing the queue would select an item.
 * @param queue - Playback queue.
 * @param repeatMode - Active Jellyfin RepeatMode.
 * @returns True if a next item exists.
 */
export function hasNextQueueItem(
    queue: PlaybackQueue,
    repeatMode: RepeatMode
): boolean {
    return getNextQueueItem(queue, repeatMode) !== null;
}

/**
 * Return true if retreating to a previous queue item is possible.
 * @param queue - Playback queue.
 * @returns True if currentIndex is greater than zero.
 */
export function hasPreviousQueueItem(queue: PlaybackQueue): boolean {
    return queue.items.length > 0 && queue.currentIndex > 0;
}

/**
 * Advance the queue by one step according to repeatMode, returning a new frozen queue.
 * @param queue - Existing queue.
 * @param repeatMode - Active Jellyfin RepeatMode.
 * @returns Immutable step result containing the new queue and selected item.
 */
export function advanceQueue(
    queue: PlaybackQueue,
    repeatMode: RepeatMode
): QueueStepResult {
    const next = getNextQueueItem(queue, repeatMode);

    if (!next) {
        return Object.freeze({ item: null, queue });
    }

    return Object.freeze({
        item: next.item,
        queue: Object.freeze({
            currentIndex: next.index,
            items: queue.items
        })
    });
}

/**
 * Move the queue back one item when possible, returning a new frozen queue.
 * @param queue - Existing queue.
 * @returns Immutable step result containing the new queue and selected item.
 */
export function retreatQueue(queue: PlaybackQueue): QueueStepResult {
    if (!hasPreviousQueueItem(queue)) {
        return Object.freeze({ item: null, queue });
    }

    const previousIndex = queue.currentIndex - 1;

    return Object.freeze({
        item: queue.items[previousIndex],
        queue: Object.freeze({
            currentIndex: previousIndex,
            items: queue.items
        })
    });
}
