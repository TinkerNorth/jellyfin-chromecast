import type { JellyfinItem, RepeatMode } from './jellyfinTypes';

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

    const safeStart = Number.isFinite(startIndex) ? Math.trunc(startIndex) : 0;
    const clampedIndex = Math.max(0, Math.min(safeStart, items.length - 1));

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
 * Return a new immutable queue with items inserted immediately after the currently active item.
 * Keeps currentIndex at -1 when the existing queue is empty so advancing starts at index 0.
 * @param queue - Existing queue.
 * @param items - Items to insert next.
 * @returns Frozen updated PlaybackQueue.
 */
export function insertNextItems(
    queue: PlaybackQueue,
    items: readonly JellyfinItem[]
): PlaybackQueue {
    if (items.length === 0) {
        return queue;
    }

    if (queue.items.length === 0) {
        return Object.freeze({
            currentIndex: -1,
            items: Object.freeze([...items])
        });
    }

    const insertAt = Math.max(
        0,
        Math.min(queue.currentIndex + 1, queue.items.length)
    );

    return Object.freeze({
        currentIndex: queue.currentIndex,
        items: Object.freeze([
            ...queue.items.slice(0, insertAt),
            ...items,
            ...queue.items.slice(insertAt)
        ])
    });
}

/**
 * Return a new immutable queue with the item at the given zero-based index removed.
 * Adjusts currentIndex so active playback stays anchored to the same item when unaffected.
 * @param queue - Existing queue.
 * @param index - Zero-based index of the item to remove.
 * @returns Frozen updated PlaybackQueue.
 */
export function removeQueueItem(
    queue: PlaybackQueue,
    index: number
): PlaybackQueue {
    if (queue.items[index] === undefined) {
        return queue;
    }

    const nextItems = [
        ...queue.items.slice(0, index),
        ...queue.items.slice(index + 1)
    ];

    if (nextItems.length === 0) {
        return EMPTY_QUEUE;
    }

    const nextCurrentIndex =
        index < queue.currentIndex
            ? queue.currentIndex - 1
            : index === queue.currentIndex
              ? Math.min(queue.currentIndex, nextItems.length - 1)
              : queue.currentIndex;

    return Object.freeze({
        currentIndex: nextCurrentIndex,
        items: Object.freeze(nextItems)
    });
}

/**
 * Return a new immutable queue with one item moved from fromIndex to toIndex.
 * Preserves active item tracking across every relative move direction.
 * @param queue - Existing queue.
 * @param fromIndex - Zero-based source index.
 * @param toIndex - Zero-based destination index.
 * @returns Frozen updated PlaybackQueue.
 */
export function reorderQueueItem(
    queue: PlaybackQueue,
    fromIndex: number,
    toIndex: number
): PlaybackQueue {
    const moved = queue.items[fromIndex];

    if (
        moved === undefined ||
        queue.items[toIndex] === undefined ||
        fromIndex === toIndex
    ) {
        return queue;
    }

    const nextItems = [...queue.items];

    nextItems.splice(fromIndex, 1);
    nextItems.splice(toIndex, 0, moved);

    let nextCurrentIndex = queue.currentIndex;

    if (queue.currentIndex === fromIndex) {
        nextCurrentIndex = toIndex;
    } else if (
        fromIndex < queue.currentIndex &&
        toIndex >= queue.currentIndex
    ) {
        nextCurrentIndex = queue.currentIndex - 1;
    } else if (
        fromIndex > queue.currentIndex &&
        toIndex <= queue.currentIndex
    ) {
        nextCurrentIndex = queue.currentIndex + 1;
    }

    return Object.freeze({
        currentIndex: nextCurrentIndex,
        items: Object.freeze(nextItems)
    });
}

/**
 * Jump directly to an arbitrary valid zero-based queue index.
 * @param queue - Existing queue.
 * @param index - Target zero-based item index.
 * @returns Frozen QueueStepResult with the selected item and updated queue.
 */
export function jumpToQueueIndex(
    queue: PlaybackQueue,
    index: number
): QueueStepResult {
    const item = queue.items[index];

    if (item === undefined) {
        return Object.freeze({ item: null, queue });
    }

    return Object.freeze({
        item,
        queue: Object.freeze({
            currentIndex: index,
            items: queue.items
        })
    });
}

/**
 * Fisher-Yates shuffle all upcoming queue items strictly after currentIndex in O(N) time without interrupting active playback.
 * @param queue - Existing queue.
 * @param randomFn - Optional uniform [0, 1) random generator for deterministic testing.
 * @returns Frozen updated PlaybackQueue.
 */
export function shuffleRemainingQueue(
    queue: PlaybackQueue,
    randomFn: () => number = Math.random
): PlaybackQueue {
    const startIndex = Math.max(0, queue.currentIndex + 1);

    if (queue.items.length - startIndex <= 1) {
        return queue;
    }

    const remaining = queue.items.slice(startIndex);

    for (let i = remaining.length - 1; i > 0; i -= 1) {
        const clamped = Math.min(Math.max(randomFn(), 0), 0.999999999);
        const j = Math.floor(clamped * (i + 1));

        if (i !== j) {
            const saved = remaining.slice(i, i + 1);

            remaining.copyWithin(i, j, j + 1);

            for (const item of saved) {
                remaining[j] = item;
            }
        }
    }

    return Object.freeze({
        currentIndex: queue.currentIndex,
        items: Object.freeze([
            ...queue.items.slice(0, startIndex),
            ...remaining
        ])
    });
}

/**
 * Return the currently active item in the queue, or null if empty.
 * @param queue - Playback queue.
 * @returns Active JellyfinItem or null.
 */
export function getCurrentQueueItem(queue: PlaybackQueue): JellyfinItem | null {
    return queue.items[queue.currentIndex] ?? null;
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

    const item = queue.items[nextIndex];

    if (item === undefined) {
        return null;
    }

    return Object.freeze({
        index: nextIndex,
        item
    });
}

/**
 * Check whether retreating to a previous item is possible.
 * @param queue - Playback queue.
 * @param repeatMode - Optional active Jellyfin RepeatMode.
 * @returns True when a valid previous item exists in the queue.
 */
export function hasPreviousQueueItem(
    queue: PlaybackQueue,
    repeatMode: RepeatMode = 'RepeatNone'
): boolean {
    if (
        repeatMode === 'RepeatAll' &&
        queue.currentIndex === 0 &&
        queue.items.length > 1
    ) {
        return true;
    }

    return queue.items[queue.currentIndex - 1] !== undefined;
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

    if (next === null) {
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
 * Retreat the queue by one item when possible, wrapping to the tail under RepeatAll.
 * @param queue - Existing queue.
 * @param repeatMode - Optional active Jellyfin RepeatMode.
 * @returns Frozen step result with updated queue and previous item.
 */
export function retreatQueue(
    queue: PlaybackQueue,
    repeatMode: RepeatMode = 'RepeatNone'
): QueueStepResult {
    const previousIndex =
        repeatMode === 'RepeatAll' &&
        queue.currentIndex === 0 &&
        queue.items.length > 1
            ? queue.items.length - 1
            : queue.currentIndex - 1;
    const item = queue.items[previousIndex];

    if (item === undefined) {
        return Object.freeze({ item: null, queue });
    }

    return Object.freeze({
        item,
        queue: Object.freeze({
            currentIndex: previousIndex,
            items: queue.items
        })
    });
}
