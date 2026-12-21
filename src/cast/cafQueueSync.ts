import { isRecord } from '../domain/guards';
import { buildCafQueueItem } from './cafMetadata';
import { tryCafCall, tryCafRead } from './cafSdkBoundary';
import type { CastQueueSyncItem } from './types';

interface PendingQueueSync {
    readonly currentIndex: number;
    readonly items: readonly CastQueueSyncItem[];
}

/**
 * Safely read CAF's QueueManager instance from PlayerManager.
 * @param playerManager - Active CAF PlayerManager instance.
 * @returns QueueManager instance, or null when unavailable or throwing.
 */
function readQueueManager(
    playerManager: framework.PlayerManager
): framework.QueueManager | null {
    const result = tryCafRead(() => playerManager.getQueueManager());

    return result.ok ? (result.value ?? null) : null;
}

/**
 * Safely read all numeric queue item IDs from CAF's QueueManager.
 * @param queueManager - Active CAF QueueManager instance.
 * @returns Numeric queue item IDs currently present in CAF, or null when CAF throws.
 */
function readQueueItemIds(
    queueManager: framework.QueueManager
): number[] | null {
    const rawResult = tryCafRead((): unknown => queueManager.getItems());

    if (!rawResult.ok) {
        return null;
    }

    const existingItems: readonly unknown[] = Array.isArray(rawResult.value)
        ? rawResult.value
        : [];
    const ids: number[] = [];

    for (const entry of existingItems) {
        if (isRecord(entry) && typeof entry['itemId'] === 'number') {
            ids.push(entry['itemId']);
        }
    }

    return ids;
}

/**
 * Safely read the active queue item ID from CAF's QueueManager.
 * @param queueManager - Active CAF QueueManager instance.
 * @returns Active numeric itemId, undefined when absent, or null when CAF throws.
 */
function readCurrentQueueItemId(
    queueManager: framework.QueueManager
): number | null | undefined {
    const result = tryCafRead(() => queueManager.getCurrentItem());

    if (!result.ok) {
        return null;
    }

    return result.value?.itemId;
}

/**
 * Coordinates synthetic queue placeholder synchronization against CAF's QueueManager,
 * deferring updates while a media load is in flight or before CAF assigns a currentItemId.
 */
export class CafQueueSyncController {
    private loadInFlight = false;
    private pendingQueueSync: PendingQueueSync | null = null;
    private readonly playerManager: framework.PlayerManager;

    /**
     * Create a queue synchronization controller bound to a CAF PlayerManager.
     * @param playerManager - Active CAF PlayerManager instance.
     */
    public constructor(playerManager: framework.PlayerManager) {
        this.playerManager = playerManager;
    }

    /**
     * Update whether a media load is currently in flight.
     * @param inFlight - True while loadMedia() is awaiting playerManager.load().
     */
    public setLoadInFlight(inFlight: boolean): void {
        this.loadInFlight = inFlight;
    }

    /**
     * Clear any deferred queue synchronization request.
     */
    public clearPending(): void {
        this.pendingQueueSync = null;
    }

    /**
     * Remove synthetic queue placeholder items from CAF's QueueManager safely.
     * @param removeCurrent - When true, also remove the current queue item.
     */
    public clearPlaceholders(removeCurrent: boolean): void {
        const queueManager = readQueueManager(this.playerManager);

        if (queueManager === null) {
            return;
        }

        const currentItemId = removeCurrent
            ? undefined
            : readCurrentQueueItemId(queueManager);

        if (currentItemId === null) {
            return;
        }

        const existingIds = readQueueItemIds(queueManager);

        if (existingIds === null) {
            return;
        }

        const removableIds = existingIds.filter((id) => id !== currentItemId);

        if (removableIds.length > 0) {
            tryCafCall(() => {
                queueManager.removeItems(removableIds);
            });
        }
    }

    /**
     * Synchronize surrounding placeholder queue items around the active CAF queue item.
     * Defers synchronization while a load is in flight or CAF has no active currentItemId yet.
     * @param items - Ordered queue items to reflect around the active item.
     * @param currentIndex - Zero-based index of the currently playing item.
     * @returns True when synchronization completed immediately, false when unavailable, deferred, or failed.
     */
    public applyQueueSync(
        items: readonly CastQueueSyncItem[],
        currentIndex: number
    ): boolean {
        if (items.length === 0) {
            this.pendingQueueSync = null;

            if (!this.loadInFlight) {
                this.clearPlaceholders(true);
            }

            return !this.loadInFlight;
        }

        if (this.loadInFlight) {
            this.pendingQueueSync = { currentIndex, items };

            return false;
        }

        const queueManager = readQueueManager(this.playerManager);

        if (queueManager === null) {
            return false;
        }

        const existingIds = readQueueItemIds(queueManager);

        if (existingIds === null) {
            return false;
        }

        const currentItemId = readCurrentQueueItemId(queueManager);

        if (currentItemId === null) {
            return false;
        }

        if (typeof currentItemId !== 'number') {
            this.pendingQueueSync = { currentIndex, items };

            return false;
        }

        const synced = this.replaceSurroundingItems(
            queueManager,
            existingIds,
            currentItemId,
            items,
            currentIndex
        );

        if (!synced) {
            return false;
        }

        this.pendingQueueSync = null;

        return true;
    }

    /**
     * Flush any deferred queue synchronization once CAF finishes loading and exposes an active queue item.
     */
    public flushPending(): void {
        if (this.loadInFlight || this.pendingQueueSync === null) {
            return;
        }

        const pending = this.pendingQueueSync;

        this.applyQueueSync(pending.items, pending.currentIndex);
    }

    /**
     * Replace placeholder items before and after the active CAF queue item.
     * @param queueManager - Active CAF QueueManager instance.
     * @param existingIds - All numeric item IDs currently in CAF's queue.
     * @param currentItemId - Active CAF queue item ID to preserve.
     * @param items - Ordered Jellyfin queue items.
     * @param currentIndex - Zero-based active item index.
     * @returns True when every required QueueManager mutation succeeded.
     */
    private replaceSurroundingItems(
        queueManager: framework.QueueManager,
        existingIds: readonly number[],
        currentItemId: number,
        items: readonly CastQueueSyncItem[],
        currentIndex: number
    ): boolean {
        const safeStartIndex = Number.isFinite(currentIndex)
            ? Math.max(0, Math.min(Math.trunc(currentIndex), items.length - 1))
            : 0;
        const removableIds = existingIds.filter((id) => id !== currentItemId);

        if (
            removableIds.length > 0 &&
            !tryCafCall(() => {
                queueManager.removeItems(removableIds);
            })
        ) {
            return false;
        }

        const prevItems = items.slice(0, safeStartIndex).map(buildCafQueueItem);
        const nextItems = items
            .slice(safeStartIndex + 1)
            .map(buildCafQueueItem);

        if (
            prevItems.length > 0 &&
            !tryCafCall(() => {
                queueManager.insertItems(prevItems, currentItemId);
            })
        ) {
            return false;
        }

        if (
            nextItems.length > 0 &&
            !tryCafCall(() => {
                queueManager.insertItems(nextItems);
            })
        ) {
            return false;
        }

        return true;
    }
}
