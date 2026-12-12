import type { BaseItemDto } from '@jellyfin/sdk/lib/generated-client';
import { RepeatMode } from '@jellyfin/sdk/lib/generated-client';
import { describe, expect, test } from 'vitest';
import {
    advanceQueue,
    createEmptyQueue,
    createQueue,
    enqueueItems,
    getCurrentQueueItem,
    getNextQueueItem,
    hasNextQueueItem,
    hasPreviousQueueItem,
    retreatQueue
} from '../playbackQueue';

const ITEMS: readonly BaseItemDto[] = [
    { Id: 'ep-1', Name: 'Episode 1' },
    { Id: 'ep-2', Name: 'Episode 2' },
    { Id: 'ep-3', Name: 'Episode 3' }
];

describe('PlaybackQueue immutable transitions', () => {
    test('createQueue clamps out-of-range startIndex and freezes queue state', () => {
        const queue = createQueue(ITEMS, 99);

        expect(Object.isFrozen(queue)).toBe(true);
        expect(Object.isFrozen(queue.items)).toBe(true);
        expect(queue.currentIndex).toBe(2);
        expect(getCurrentQueueItem(queue)?.Id).toBe('ep-3');
    });

    test('advanceQueue and retreatQueue respect RepeatNone boundaries without mutating prior queue', () => {
        const initial = createQueue(ITEMS, 0);
        const step1 = advanceQueue(initial, RepeatMode.RepeatNone);

        expect(initial.currentIndex).toBe(0);
        expect(step1.item?.Id).toBe('ep-2');
        expect(step1.queue.currentIndex).toBe(1);

        const step2 = advanceQueue(step1.queue, RepeatMode.RepeatNone);

        expect(step2.item?.Id).toBe('ep-3');
        expect(hasNextQueueItem(step2.queue, RepeatMode.RepeatNone)).toBe(
            false
        );

        const step3 = advanceQueue(step2.queue, RepeatMode.RepeatNone);

        expect(step3.item).toBeNull();
        expect(step3.queue).toBe(step2.queue);

        const back = retreatQueue(step2.queue);

        expect(back.item?.Id).toBe('ep-2');
        expect(hasPreviousQueueItem(initial)).toBe(false);
    });

    test('RepeatOne replays the current item and RepeatAll wraps around', () => {
        const atEnd = createQueue(ITEMS, 2);

        expect(getNextQueueItem(atEnd, RepeatMode.RepeatOne)).toStrictEqual({
            index: 2,
            item: ITEMS[2]
        });

        expect(getNextQueueItem(atEnd, RepeatMode.RepeatAll)).toStrictEqual({
            index: 0,
            item: ITEMS[0]
        });
    });

    test('enqueueItems appends immutably and handles empty queues', () => {
        const empty = createEmptyQueue();
        const queued = enqueueItems(empty, [ITEMS[0]]);

        expect(empty.items).toHaveLength(0);
        expect(queued.items).toHaveLength(1);
        expect(getNextQueueItem(queued, RepeatMode.RepeatNone)).toStrictEqual({
            index: 0,
            item: ITEMS[0]
        });
    });
});
