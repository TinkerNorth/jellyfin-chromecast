import type { JellyfinItem, RepeatMode } from '../jellyfin/types';

export interface PlaybackQueue {
    readonly currentIndex: number;
    readonly items: readonly JellyfinItem[];
}

export interface IndexedQueueItem {
    readonly index: number;
    readonly item: JellyfinItem;
}

export interface QueueStepResult {
    readonly item: JellyfinItem | null;
    readonly queue: PlaybackQueue;
}

const EMPTY_QUEUE: PlaybackQueue = Object.freeze({
    currentIndex: -1,
    items: Object.freeze([])
});

/**
 * Return the singleton empty immutable playback queue.
 * @returns Frozen empty PlaybackQueue.
 */
export function createEmptyQueue(): PlaybackQueue {
    return EMPTY_QUEUE;
}

/**
 * Create an immutable playback queue from a list of items and starting index.
 * @param items - Queue items.
 * @param startIndex - Initial zero-based item index.
 * @returns Frozen PlaybackQueue.
 */
export function createQueue(
    items: readonly JellyfinItem[],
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
    items: readonly JellyfinItem[]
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
 * Return the currently active item in the queue, or null if empty.
 * @param queue - Playback queue.
 * @returns Active JellyfinItem or null.
 */
export function getCurrentQueueItem(queue: PlaybackQueue): JellyfinItem | null {
    if (queue.currentIndex < 0 || queue.currentIndex >= queue.items.length) {
        return null;
    }

    return queue.items[queue.currentIndex];
}

/**
 * Compute the next item and index given the active repeat mode.
 * @param queue - Playback queue.
 * @param repeatMode - Active Jellyfin RepeatMode.
 * @returns Next IndexedQueueItem or null when at end of queue.
 */
export function getNextQueueItem(
    queue: PlaybackQueue,
    repeatMode: RepeatMode
): IndexedQueueItem | null {
    if (queue.items.length === 0) {
        return null;
    }

    let nextIndex: number;

    if (queue.currentIndex < 0) {
        nextIndex = 0;
    } else if (repeatMode === 'RepeatOne') {
        nextIndex = queue.currentIndex;
    } else if (repeatMode === 'RepeatAll') {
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
 * Check whether advancing the queue would select an item.
 * @param queue - Playback queue.
 * @param repeatMode - Active Jellyfin RepeatMode.
 * @returns True when a next item exists.
 */
export function hasNextQueueItem(
    queue: PlaybackQueue,
    repeatMode: RepeatMode
): boolean {
    return getNextQueueItem(queue, repeatMode) !== null;
}

/**
 * Check whether retreating to a previous item is possible.
 * @param queue - Playback queue.
 * @returns True when currentIndex is greater than zero.
 */
export function hasPreviousQueueItem(queue: PlaybackQueue): boolean {
    return queue.items.length > 0 && queue.currentIndex > 0;
}

/**
 * Advance the queue by one step according to repeatMode.
 * @param queue - Existing queue.
 * @param repeatMode - Active Jellyfin RepeatMode.
 * @returns Frozen step result with updated queue and next item.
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
 * Retreat the queue by one item when possible.
 * @param queue - Existing queue.
 * @returns Frozen step result with updated queue and previous item.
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
