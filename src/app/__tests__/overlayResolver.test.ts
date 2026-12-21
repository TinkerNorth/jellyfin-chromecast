import { afterEach, describe, expect, test, vi } from 'vitest';
import { formatClockTime } from '../../domain/formatting';
import type { AmbientFeedSource } from '../../domain/preferences';
import type { ReceiverEvent } from '../../domain/state';
import {
    createJellyfinClient,
    type JellyfinClient
} from '../../jellyfin/client';
import type { JellyfinItem } from '../../jellyfin/types';
import {
    BACKDROP_POOL_TTL_MS,
    BACKDROP_ROTATION_MS,
    CLOCK_MIN_DELAY_MS,
    CLOCK_MINUTE_MS,
    computeNextMinuteDelayMs,
    createOverlayResolver,
    MAX_BROWSE_SHELF_ITEMS
} from '../overlayResolver';

const AUTH = Object.freeze({
    accessToken: 'tok-1',
    clientVersion: '4.0.0',
    deviceId: 'dev-1',
    deviceName: 'Cast',
    serverAddress: 'https://jf.example'
});

const SAMPLE_ITEM: JellyfinItem = {
    BackdropImageTags: ['bd-1'],
    Id: 'item-1',
    ImageTags: { Logo: 'logo-1', Primary: 'pri-1' },
    Name: 'Interstellar',
    Type: 'Movie'
};

const RESUME_EPISODE: JellyfinItem = {
    Id: 'ep-1',
    IndexNumber: 4,
    Name: 'The Signal',
    ParentBackdropImageTags: ['pbd-1'],
    ParentBackdropItemId: 'series-1',
    ParentIndexNumber: 2,
    Type: 'Episode'
};

const RESUME_MOVIE: JellyfinItem = {
    BackdropImageTags: ['bd-resume'],
    Id: 'resume-2',
    Name: 'Arrival',
    Type: 'Movie'
};

const NO_BACKDROP_ITEM: JellyfinItem = {
    Id: 'no-bd',
    Name: 'Missing Art',
    Type: 'Movie'
};

/**
 * Create a minimal mock JellyfinClient with overridable methods.
 * @param overrides - Partial method overrides.
 * @returns Mock JellyfinClient.
 */
function createMockClient(
    overrides: Partial<JellyfinClient> = {}
): JellyfinClient {
    const base = createJellyfinClient(AUTH, () =>
        Promise.resolve(new Response('{}', { status: 200 }))
    );

    return {
        ...base,
        getAmbientItems: vi.fn(() => Promise.resolve([])),
        getItem: vi.fn(() => Promise.resolve(SAMPLE_ITEM)),
        getItems: vi.fn(() => Promise.resolve({ Items: [SAMPLE_ITEM] })),
        ...overrides
    };
}

/**
 * Flush queued microtasks without advancing fake timers.
 * @returns Promise resolving after microtask ticks.
 */
async function flushMicrotasks(): Promise<void> {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
}

describe('overlayResolver', () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    test('no-ops cleanly on audio-only devices, unauthenticated clients, or disposed receivers', async () => {
        const dispatch = vi.fn();
        const preloadImage = vi.fn((url: string | null) =>
            Promise.resolve(url)
        );
        const client = createMockClient();

        const audioOnly = createOverlayResolver({
            dispatch,
            getClient: () => client,
            getClock24h: () => false,
            getDisplaySupported: () => false,
            isDisposed: () => false,
            isIdle: () => true,
            nowMs: () => Date.UTC(2026, 0, 1, 14, 30),
            preloadImage
        });

        audioOnly.startClock();
        audioOnly.refreshClock();
        audioOnly.startWaitingBackdropRotation();
        await audioOnly.fetchBrowseItems('resume');
        await audioOnly.resolveDetails('item-1');
        expect(client.getAmbientItems).not.toHaveBeenCalled();
        expect(client.getItems).not.toHaveBeenCalled();
        expect(client.getItem).not.toHaveBeenCalled();
        expect(dispatch).not.toHaveBeenCalled();

        const unauthenticated = createOverlayResolver({
            dispatch,
            getClient: () => null,
            getClock24h: () => false,
            getDisplaySupported: () => true,
            isDisposed: () => false,
            isIdle: () => true,
            nowMs: () => Date.UTC(2026, 0, 1, 14, 30),
            preloadImage
        });

        unauthenticated.startWaitingBackdropRotation();
        await unauthenticated.fetchBrowseItems('resume');
        await unauthenticated.resolveDetails('item-1');
        expect(dispatch).not.toHaveBeenCalled();

        const disposedResolver = createOverlayResolver({
            dispatch,
            getClient: () => client,
            getClock24h: () => false,
            getDisplaySupported: () => true,
            isDisposed: () => true,
            isIdle: () => true,
            nowMs: () => Date.UTC(2026, 0, 1, 14, 30),
            preloadImage
        });

        disposedResolver.startClock();
        disposedResolver.refreshClock();
        disposedResolver.startWaitingBackdropRotation();
        await disposedResolver.fetchBrowseItems('resume');
        await disposedResolver.resolveDetails('item-1');
        expect(client.getAmbientItems).not.toHaveBeenCalled();
        expect(client.getItems).not.toHaveBeenCalled();
        expect(client.getItem).not.toHaveBeenCalled();
        expect(dispatch).not.toHaveBeenCalled();
    });

    test('caches Continue Watching candidate pool for 5 minutes, rotates without re-fetching, and falls back to PG-13 library items after TTL expiry or failure', async () => {
        vi.useFakeTimers();

        const events: ReceiverEvent[] = [];
        let now = Date.UTC(2026, 0, 1, 10, 0);
        let resumeMode: 'empty' | 'error' | 'noBackdrop' | 'ok' = 'ok';
        const client = createMockClient({
            getAmbientItems: vi.fn(() => {
                if (resumeMode === 'ok') {
                    return Promise.resolve([
                        NO_BACKDROP_ITEM,
                        RESUME_EPISODE,
                        RESUME_EPISODE,
                        RESUME_MOVIE
                    ]);
                }

                if (resumeMode === 'noBackdrop') {
                    return Promise.resolve([NO_BACKDROP_ITEM]);
                }

                if (resumeMode === 'empty') {
                    return Promise.resolve([]);
                }

                return Promise.reject(new Error('resume endpoint offline'));
            }),
            getItems: vi.fn(() => Promise.resolve({ Items: [SAMPLE_ITEM] }))
        });
        const resolver = createOverlayResolver({
            dispatch: (event) => {
                events.push(event);
            },
            getClient: () => client,
            getClock24h: () => false,
            getDisplaySupported: () => true,
            isDisposed: () => false,
            isIdle: () => true,
            nowMs: () => now,
            preloadImage: (url) => Promise.resolve(url)
        });

        resolver.startWaitingBackdropRotation();
        await flushMicrotasks();

        expect(client.getAmbientItems).toHaveBeenCalledTimes(1);
        expect(client.getAmbientItems).toHaveBeenCalledWith(
            'resume',
            null,
            expect.any(AbortSignal)
        );
        expect(client.getItems).not.toHaveBeenCalled();
        expect(events[0]).toStrictEqual({
            backdrop: {
                imageUrl:
                    'https://jf.example/Items/series-1/Images/Backdrop/0?tag=pbd-1&maxWidth=1920&quality=85',
                label: 'Continue Watching',
                title: 'S2:E4: The Signal'
            },
            type: 'WaitingBackdropLoaded'
        });

        now += BACKDROP_ROTATION_MS;
        await vi.advanceTimersByTimeAsync(BACKDROP_ROTATION_MS);
        expect(client.getAmbientItems).toHaveBeenCalledTimes(1);
        expect(events[1]).toStrictEqual({
            backdrop: {
                imageUrl:
                    'https://jf.example/Items/resume-2/Images/Backdrop/0?tag=bd-resume&maxWidth=1920&quality=85',
                label: 'Continue Watching',
                title: 'Arrival'
            },
            type: 'WaitingBackdropLoaded'
        });

        now += BACKDROP_POOL_TTL_MS;
        resumeMode = 'noBackdrop';
        await vi.advanceTimersByTimeAsync(BACKDROP_ROTATION_MS);
        expect(client.getAmbientItems).toHaveBeenCalledTimes(2);
        expect(client.getItems).toHaveBeenCalledTimes(1);
        expect(events[2]).toStrictEqual({
            backdrop: {
                imageUrl:
                    'https://jf.example/Items/item-1/Images/Backdrop/0?tag=bd-1&maxWidth=1920&quality=85',
                label: '',
                title: 'Interstellar'
            },
            type: 'WaitingBackdropLoaded'
        });

        now += BACKDROP_POOL_TTL_MS;
        resumeMode = 'error';
        await vi.advanceTimersByTimeAsync(BACKDROP_ROTATION_MS);
        expect(client.getItems).toHaveBeenCalledTimes(2);
        expect(events[3]).toMatchObject({
            backdrop: { label: '', title: 'Interstellar' },
            type: 'WaitingBackdropLoaded'
        });

        now += BACKDROP_POOL_TTL_MS;
        resumeMode = 'empty';
        await vi.advanceTimersByTimeAsync(BACKDROP_ROTATION_MS);
        expect(client.getItems).toHaveBeenCalledTimes(3);

        resolver.stopAll();
    });

    test('enriches single-item resume pool with fallback library backdrops, refreshes on client switch, and preserves last good backdrop on preload failure', async () => {
        vi.useFakeTimers();

        const events: ReceiverEvent[] = [];
        let now = Date.UTC(2026, 0, 1, 11, 0);
        let preloadMode: 'null' | 'ok' | 'reject' = 'ok';
        const clientA = createMockClient({
            getAmbientItems: vi.fn(() => Promise.resolve([RESUME_MOVIE])),
            getItems: vi.fn(() =>
                Promise.resolve({
                    Items: [NO_BACKDROP_ITEM, RESUME_MOVIE, SAMPLE_ITEM]
                })
            )
        });
        const clientB = createMockClient({
            getAmbientItems: vi.fn(() => Promise.resolve([])),
            getItems: vi.fn(() => Promise.resolve({ Items: [SAMPLE_ITEM] }))
        });
        let activeClient: JellyfinClient = clientA;

        const resolver = createOverlayResolver({
            dispatch: (event) => {
                events.push(event);
            },
            getClient: () => activeClient,
            getClock24h: () => false,
            getDisplaySupported: () => true,
            isDisposed: () => false,
            isIdle: () => true,
            nowMs: () => now,
            preloadImage: (url) => {
                if (preloadMode === 'null') {
                    return Promise.resolve(null);
                }

                if (preloadMode === 'reject') {
                    return Promise.reject(new Error('decode error'));
                }

                return Promise.resolve(url);
            }
        });

        resolver.startWaitingBackdropRotation();
        await flushMicrotasks();

        expect(clientA.getAmbientItems).toHaveBeenCalledTimes(1);
        expect(clientA.getItems).toHaveBeenCalledTimes(1);
        expect(events).toHaveLength(1);
        expect(events[0]).toStrictEqual({
            backdrop: {
                imageUrl:
                    'https://jf.example/Items/resume-2/Images/Backdrop/0?tag=bd-resume&maxWidth=1920&quality=85',
                label: 'Continue Watching',
                title: 'Arrival'
            },
            type: 'WaitingBackdropLoaded'
        });

        now += BACKDROP_ROTATION_MS;
        await vi.advanceTimersByTimeAsync(BACKDROP_ROTATION_MS);
        expect(clientA.getAmbientItems).toHaveBeenCalledTimes(1);
        expect(clientA.getItems).toHaveBeenCalledTimes(1);
        expect(events).toHaveLength(2);
        expect(events[1]).toStrictEqual({
            backdrop: {
                imageUrl:
                    'https://jf.example/Items/item-1/Images/Backdrop/0?tag=bd-1&maxWidth=1920&quality=85',
                label: '',
                title: 'Interstellar'
            },
            type: 'WaitingBackdropLoaded'
        });

        preloadMode = 'null';
        now += BACKDROP_ROTATION_MS;
        await vi.advanceTimersByTimeAsync(BACKDROP_ROTATION_MS);
        expect(events).toHaveLength(2);

        preloadMode = 'reject';
        now += BACKDROP_ROTATION_MS;
        await vi.advanceTimersByTimeAsync(BACKDROP_ROTATION_MS);
        expect(events).toHaveLength(2);

        preloadMode = 'ok';
        activeClient = clientB;
        now += BACKDROP_ROTATION_MS;
        await vi.advanceTimersByTimeAsync(BACKDROP_ROTATION_MS);
        expect(clientB.getAmbientItems).toHaveBeenCalledTimes(1);
        expect(clientB.getItems).toHaveBeenCalledTimes(1);
        expect(events).toHaveLength(3);
        expect(events[2]).toStrictEqual({
            backdrop: {
                imageUrl:
                    'https://jf.example/Items/item-1/Images/Backdrop/0?tag=bd-1&maxWidth=1920&quality=85',
                label: '',
                title: 'Interstellar'
            },
            type: 'WaitingBackdropLoaded'
        });

        resolver.stopAll();
    });

    test('rotates waiting backdrops every 30s, keeps existing backdrop on empty/error refreshes, aborts on stopAll, and swallows errors', async () => {
        vi.useFakeTimers();

        const events: ReceiverEvent[] = [];
        let activeClient: JellyfinClient | null = null;
        let disposed = false;
        let fetchCount = 0;
        let now = Date.UTC(2026, 0, 1, 9, 15);

        const client = createMockClient({
            getItems: vi.fn(() => {
                fetchCount += 1;

                if (fetchCount === 1) {
                    return Promise.resolve({ Items: [SAMPLE_ITEM] });
                }

                if (fetchCount === 2) {
                    return Promise.resolve({});
                }

                return Promise.reject(new Error('temporary outage'));
            })
        });

        activeClient = client;

        const preloadImage = vi.fn((url: string | null) =>
            Promise.resolve(url)
        );
        const resolver = createOverlayResolver({
            dispatch: (event) => {
                events.push(event);
            },
            getClient: () => activeClient,
            getClock24h: () => false,
            getDisplaySupported: () => true,
            isDisposed: () => disposed,
            isIdle: () => true,
            nowMs: () => now,
            preloadImage
        });

        resolver.startWaitingBackdropRotation();
        await flushMicrotasks();

        expect(events).toHaveLength(1);
        expect(events[0]).toStrictEqual({
            backdrop: {
                imageUrl:
                    'https://jf.example/Items/item-1/Images/Backdrop/0?tag=bd-1&maxWidth=1920&quality=85',
                label: '',
                title: 'Interstellar'
            },
            type: 'WaitingBackdropLoaded'
        });

        now += BACKDROP_POOL_TTL_MS;
        await vi.advanceTimersByTimeAsync(BACKDROP_ROTATION_MS);
        expect(fetchCount).toBe(2);
        expect(events).toHaveLength(1);

        now += BACKDROP_ROTATION_MS;
        await vi.advanceTimersByTimeAsync(BACKDROP_ROTATION_MS);
        expect(fetchCount).toBe(3);
        expect(events).toHaveLength(1);

        activeClient = null;
        await vi.advanceTimersByTimeAsync(BACKDROP_ROTATION_MS);
        expect(fetchCount).toBe(3);

        activeClient = client;
        disposed = true;
        await vi.advanceTimersByTimeAsync(BACKDROP_ROTATION_MS);
        expect(fetchCount).toBe(3);

        resolver.stopAll();
        disposed = false;
        await vi.advanceTimersByTimeAsync(BACKDROP_ROTATION_MS * 2);
        expect(fetchCount).toBe(3);
    });

    test('aborts waiting-backdrop dispatch when stopAll fires during getAmbientItems, getItems, or preloadImage', async () => {
        const events: ReceiverEvent[] = [];
        let resolveAmbient:
            ((items: readonly JellyfinItem[]) => void) | undefined;
        let rejectAmbient: ((err: Error) => void) | undefined;
        let resolveItems:
            ((res: { Items: readonly JellyfinItem[] }) => void) | undefined;
        let rejectItems: ((err: Error) => void) | undefined;
        let resolvePreload: ((url: string | null) => void) | undefined;
        let ambientPending = true;

        const client = createMockClient({
            getAmbientItems: vi.fn(() => {
                if (ambientPending) {
                    return new Promise<readonly JellyfinItem[]>(
                        (resolve, reject) => {
                            resolveAmbient = resolve;
                            rejectAmbient = reject;
                        }
                    );
                }

                return Promise.resolve([]);
            }),
            getItems: vi.fn(
                () =>
                    new Promise<{ Items: readonly JellyfinItem[] }>(
                        (resolve, reject) => {
                            resolveItems = resolve;
                            rejectItems = reject;
                        }
                    )
            )
        });

        const preloadImage = vi.fn(
            () =>
                new Promise<string | null>((resolve) => {
                    resolvePreload = resolve;
                })
        );

        const resolver = createOverlayResolver({
            dispatch: (event) => {
                events.push(event);
            },
            getClient: () => client,
            getClock24h: () => false,
            getDisplaySupported: () => true,
            isDisposed: () => false,
            isIdle: () => true,
            nowMs: () => Date.UTC(2026, 0, 1, 9, 15),
            preloadImage
        });

        resolver.startWaitingBackdropRotation();
        resolver.stopAll();
        resolveAmbient?.([RESUME_MOVIE]);
        await flushMicrotasks();
        expect(client.getItems).not.toHaveBeenCalled();
        expect(events).toHaveLength(0);

        resolver.startWaitingBackdropRotation();
        resolver.stopAll();
        rejectAmbient?.(new Error('aborted ambient'));
        await flushMicrotasks();
        expect(client.getItems).not.toHaveBeenCalled();
        expect(events).toHaveLength(0);

        ambientPending = false;
        resolver.startWaitingBackdropRotation();
        await flushMicrotasks();
        resolver.stopAll();
        resolveItems?.({ Items: [SAMPLE_ITEM] });
        await flushMicrotasks();
        expect(preloadImage).not.toHaveBeenCalled();
        expect(events).toHaveLength(0);

        resolver.startWaitingBackdropRotation();
        await flushMicrotasks();
        resolver.stopAll();
        rejectItems?.(new Error('aborted items'));
        await flushMicrotasks();
        expect(preloadImage).not.toHaveBeenCalled();
        expect(events).toHaveLength(0);

        resolver.startWaitingBackdropRotation();
        await flushMicrotasks();
        resolveItems?.({ Items: [SAMPLE_ITEM] });
        await flushMicrotasks();
        expect(preloadImage).toHaveBeenCalledTimes(1);

        resolver.stopAll();
        resolvePreload?.('https://jf.example/backdrop.jpg');
        await flushMicrotasks();
        expect(events).toHaveLength(0);
    });

    test('forwards optional getLocale to formatClockTime and localizes ambient Continue Watching label', async () => {
        const events: ReceiverEvent[] = [];
        const now = new Date(2026, 3, 15, 14, 5).getTime();
        let activeLocale: string | null = 'fr-CA';
        const client = createMockClient({
            getAmbientItems: vi.fn(() =>
                Promise.resolve([RESUME_EPISODE, RESUME_MOVIE])
            )
        });

        const resolver = createOverlayResolver({
            dispatch: (event) => {
                events.push(event);
            },
            getClient: () => client,
            getClock24h: () => true,
            getDisplaySupported: () => true,
            getLocale: () => activeLocale,
            isDisposed: () => false,
            isIdle: () => true,
            nowMs: () => now,
            preloadImage: (url) => Promise.resolve(url)
        });

        resolver.refreshClock();
        expect(events[0]).toStrictEqual({
            formattedTime: formatClockTime(now, true, 'fr-CA'),
            type: 'ClockTick'
        });

        resolver.startWaitingBackdropRotation();
        await flushMicrotasks();
        expect(events[1]).toMatchObject({
            backdrop: {
                label: 'Reprendre la lecture',
                title: 'S2:E4: The Signal'
            },
            type: 'WaitingBackdropLoaded'
        });

        activeLocale = 'de';
        resolver.refreshClock();
        expect(events[2]).toStrictEqual({
            formattedTime: formatClockTime(now, true, 'de'),
            type: 'ClockTick'
        });

        resolver.stopAll();
    });

    test('aligns ambient wall clock to exact minute boundaries with 1s floor, refreshes on 12h/24h toggle, survives stopBackdropRotation, and clears on stopAll', async () => {
        vi.useFakeTimers();

        expect(
            computeNextMinuteDelayMs(
                new Date(2026, 3, 15, 14, 5, 0, 0).getTime()
            )
        ).toBe(CLOCK_MINUTE_MS);
        expect(
            computeNextMinuteDelayMs(
                new Date(2026, 3, 15, 14, 5, 45, 0).getTime()
            )
        ).toBe(15_000);
        expect(
            computeNextMinuteDelayMs(
                new Date(2026, 3, 15, 14, 5, 59, 500).getTime()
            )
        ).toBe(CLOCK_MIN_DELAY_MS);

        const events: ReceiverEvent[] = [];
        let now = new Date(2026, 3, 15, 14, 5, 45, 0).getTime();
        let use24h = false;
        let disposed = false;
        let idle = true;
        const client = createMockClient();

        const resolver = createOverlayResolver({
            dispatch: (event) => {
                events.push(event);
            },
            getClient: () => client,
            getClock24h: () => use24h,
            getDisplaySupported: () => true,
            isDisposed: () => disposed,
            isIdle: () => idle,
            nowMs: () => now,
            preloadImage: (url) => Promise.resolve(url)
        });

        resolver.startClock();
        expect(events).toStrictEqual([
            { formattedTime: formatClockTime(now, false), type: 'ClockTick' }
        ]);

        use24h = true;
        resolver.refreshClock();
        expect(events[events.length - 1]).toStrictEqual({
            formattedTime: formatClockTime(now, true),
            type: 'ClockTick'
        });

        resolver.startClock();
        expect(events).toHaveLength(3);

        resolver.stopBackdropRotation();
        await vi.advanceTimersByTimeAsync(14_999);
        expect(events).toHaveLength(3);

        now += 15_000;
        await vi.advanceTimersByTimeAsync(1);
        expect(events).toHaveLength(4);
        expect(events[events.length - 1]).toStrictEqual({
            formattedTime: formatClockTime(now, true),
            type: 'ClockTick'
        });

        idle = false;
        now += CLOCK_MINUTE_MS;
        await vi.advanceTimersByTimeAsync(CLOCK_MINUTE_MS);
        expect(events).toHaveLength(4);

        idle = true;
        resolver.refreshClock();
        expect(events).toHaveLength(5);
        expect(events[events.length - 1]).toStrictEqual({
            formattedTime: formatClockTime(now, true),
            type: 'ClockTick'
        });

        disposed = true;
        now += CLOCK_MINUTE_MS;
        await vi.advanceTimersByTimeAsync(CLOCK_MINUTE_MS);
        expect(events).toHaveLength(5);

        disposed = false;
        resolver.startClock();
        expect(events).toHaveLength(6);
        resolver.stopAll();
        await vi.advanceTimersByTimeAsync(CLOCK_MINUTE_MS * 2);
        expect(events).toHaveLength(6);
    });

    test('respects shouldRotateFanart toggle before starting and during active backdrop rotation', async () => {
        vi.useFakeTimers();

        const events: ReceiverEvent[] = [];
        let rotateFanart = false;
        const client = createMockClient({
            getAmbientItems: vi.fn(() =>
                Promise.resolve([RESUME_EPISODE, RESUME_MOVIE])
            )
        });

        const resolver = createOverlayResolver({
            dispatch: (event) => {
                events.push(event);
            },
            getClient: () => client,
            getClock24h: () => false,
            getDisplaySupported: () => true,
            isDisposed: () => false,
            isIdle: () => true,
            nowMs: () => Date.UTC(2026, 0, 1, 12, 0),
            preloadImage: (url) => Promise.resolve(url),
            shouldRotateFanart: () => rotateFanart
        });

        resolver.startWaitingBackdropRotation();
        await flushMicrotasks();
        expect(client.getAmbientItems).not.toHaveBeenCalled();
        expect(events).toHaveLength(0);

        rotateFanart = true;
        resolver.startWaitingBackdropRotation();
        await flushMicrotasks();
        expect(events).toHaveLength(1);

        rotateFanart = false;
        await vi.advanceTimersByTimeAsync(BACKDROP_ROTATION_MS);
        expect(events).toHaveLength(1);

        resolver.stopAll();
    });

    test('resolves DisplayContent artwork, cancels cleanly before/after preload, and swallows errors', async () => {
        const events: ReceiverEvent[] = [];
        const preloadImage = vi.fn((url: string | null) =>
            Promise.resolve(url)
        );
        const client = createMockClient();

        const resolver = createOverlayResolver({
            dispatch: (event) => {
                events.push(event);
            },
            getClient: () => client,
            getClock24h: () => false,
            getDisplaySupported: () => true,
            isDisposed: () => false,
            isIdle: () => true,
            nowMs: () => Date.UTC(2026, 0, 1, 9, 15),
            preloadImage
        });

        await resolver.resolveDetails('item-1');
        expect(events).toHaveLength(1);
        expect(events[0]).toStrictEqual({
            details: {
                backdropUrl:
                    'https://jf.example/Items/item-1/Images/Backdrop/0?tag=bd-1&maxWidth=1920&quality=85',
                item: SAMPLE_ITEM,
                logoUrl:
                    'https://jf.example/Items/item-1/Images/Logo/0?tag=logo-1&maxWidth=800&quality=85',
                posterUrl:
                    'https://jf.example/Items/item-1/Images/Primary/0?tag=pri-1&maxWidth=600&quality=85'
            },
            type: 'DetailsLoaded'
        });

        let resolveItem: ((item: JellyfinItem) => void) | undefined;
        const slowClient = createMockClient({
            getItem: vi.fn(
                () =>
                    new Promise<JellyfinItem>((resolve) => {
                        resolveItem = resolve;
                    })
            )
        });
        const slowResolver = createOverlayResolver({
            dispatch: (event) => {
                events.push(event);
            },
            getClient: () => slowClient,
            getClock24h: () => false,
            getDisplaySupported: () => true,
            isDisposed: () => false,
            isIdle: () => true,
            nowMs: () => Date.UTC(2026, 0, 1, 9, 15),
            preloadImage
        });

        const pendingGetItem = slowResolver.resolveDetails('item-2');

        slowResolver.stopAll();
        resolveItem?.(SAMPLE_ITEM);
        await pendingGetItem;
        expect(events).toHaveLength(1);

        const artResolvers: ((url: string | null) => void)[] = [];
        const slowPreload = vi.fn(
            () =>
                new Promise<string | null>((resolve) => {
                    artResolvers.push(resolve);
                })
        );
        const preloadAbortResolver = createOverlayResolver({
            dispatch: (event) => {
                events.push(event);
            },
            getClient: () => createMockClient(),
            getClock24h: () => false,
            getDisplaySupported: () => true,
            isDisposed: () => false,
            isIdle: () => true,
            nowMs: () => Date.UTC(2026, 0, 1, 9, 15),
            preloadImage: slowPreload
        });

        const pendingPreload = preloadAbortResolver.resolveDetails('item-3');

        await flushMicrotasks();
        preloadAbortResolver.stopAll();

        for (const resolveArt of artResolvers) {
            resolveArt('https://jf.example/art.jpg');
        }

        await pendingPreload;
        expect(events).toHaveLength(1);

        const failingResolver = createOverlayResolver({
            dispatch: (event) => {
                events.push(event);
            },
            getClient: () =>
                createMockClient({
                    getItem: vi.fn(() => Promise.reject(new Error('500')))
                }),
            getClock24h: () => false,
            getDisplaySupported: () => true,
            isDisposed: () => false,
            isIdle: () => true,
            nowMs: () => Date.UTC(2026, 0, 1, 9, 15),
            preloadImage
        });

        await failingResolver.resolveDetails('item-err');
        expect(events).toHaveLength(1);

        const failedIds: string[] = [];
        let rejectItem: ((err: Error) => void) | undefined;
        let disposedOnFailure = false;
        let failureMode: 'null' | 'reject' | 'slowReject' = 'reject';
        const nullItemClient = createJellyfinClient(AUTH, () =>
            Promise.resolve(new Response('null', { status: 200 }))
        );
        const failureClient = createMockClient({
            getItem: vi.fn((itemId: string, signal?: AbortSignal) => {
                if (failureMode === 'null') {
                    return nullItemClient.getItem(itemId, signal);
                }

                if (failureMode === 'slowReject') {
                    return new Promise<JellyfinItem>((_resolve, reject) => {
                        rejectItem = reject;
                    });
                }

                return Promise.reject(new Error('404'));
            })
        });
        const callbackResolver = createOverlayResolver({
            dispatch: (event) => {
                events.push(event);
            },
            getClient: () => failureClient,
            getClock24h: () => false,
            getDisplaySupported: () => true,
            isDisposed: () => disposedOnFailure,
            isIdle: () => true,
            nowMs: () => Date.UTC(2026, 0, 1, 9, 15),
            onDetailsFailed: (itemId) => {
                failedIds.push(itemId);
            },
            preloadImage
        });

        await callbackResolver.resolveDetails('missing-404');
        expect(failedIds).toStrictEqual(['missing-404']);

        failureMode = 'null';
        await callbackResolver.resolveDetails('null-item');
        expect(failedIds).toStrictEqual(['missing-404', 'null-item']);

        failureMode = 'slowReject';

        const abortedFail = callbackResolver.resolveDetails('aborted-err');

        callbackResolver.stopAll();
        rejectItem?.(new Error('aborted'));
        await abortedFail;
        expect(failedIds).toStrictEqual(['missing-404', 'null-item']);

        const disposedFail = callbackResolver.resolveDetails('disposed-err');

        disposedOnFailure = true;
        rejectItem?.(new Error('after dispose'));
        await disposedFail;
        expect(failedIds).toStrictEqual(['missing-404', 'null-item']);
    });

    test('supports custom shouldUpdateClock gating independently of isIdle and keeps waiting backdrops gated on isIdle', async () => {
        vi.useFakeTimers();

        const events: ReceiverEvent[] = [];
        let idle = false;
        let clockEnabled = true;
        let now = new Date(2026, 3, 15, 21, 15, 45, 0).getTime();
        const client = createMockClient({
            getAmbientItems: vi.fn(() =>
                Promise.resolve([RESUME_EPISODE, RESUME_MOVIE])
            )
        });

        const resolver = createOverlayResolver({
            dispatch: (event) => {
                events.push(event);
            },
            getClient: () => client,
            getClock24h: () => true,
            getDisplaySupported: () => true,
            isDisposed: () => false,
            isIdle: () => idle,
            nowMs: () => now,
            preloadImage: (url) => Promise.resolve(url),
            shouldUpdateClock: () => clockEnabled
        });

        // Clock ticks live while not idle (e.g. Music / Audiobook / OLED Pause Dimmer)
        resolver.startClock();
        expect(events).toStrictEqual([
            { formattedTime: formatClockTime(now, true), type: 'ClockTick' }
        ]);

        now += 15_000;
        await vi.advanceTimersByTimeAsync(15_000);
        expect(events).toHaveLength(2);
        expect(events[1]).toStrictEqual({
            formattedTime: formatClockTime(now, true),
            type: 'ClockTick'
        });

        // Waiting backdrop fetch stays gated when isIdle() is false
        resolver.startWaitingBackdropRotation();
        await flushMicrotasks();
        expect(client.getAmbientItems).not.toHaveBeenCalled();

        // Disabling shouldUpdateClock suppresses further clock ticks
        clockEnabled = false;
        now += CLOCK_MINUTE_MS;
        await vi.advanceTimersByTimeAsync(CLOCK_MINUTE_MS);
        expect(events).toHaveLength(2);

        // Returning to idle resumes waiting backdrop rotation
        idle = true;
        await vi.advanceTimersByTimeAsync(BACKDROP_ROTATION_MS);
        expect(client.getAmbientItems).toHaveBeenCalledTimes(1);

        resolver.stopAll();
    });

    test('aborts in-flight resolveDetails requests in startWaitingBackdropRotation even when ambient fanart is disabled', async () => {
        const events: ReceiverEvent[] = [];
        let capturedSignal: AbortSignal | undefined;
        let resolveItem: ((item: JellyfinItem) => void) | undefined;

        const client = createMockClient({
            getItem: vi.fn((_itemId: string, signal?: AbortSignal) => {
                capturedSignal = signal;

                return new Promise<JellyfinItem>((resolve) => {
                    resolveItem = resolve;
                });
            })
        });

        const resolver = createOverlayResolver({
            dispatch: (event) => {
                events.push(event);
            },
            getClient: () => client,
            getClock24h: () => false,
            getDisplaySupported: () => true,
            isDisposed: () => false,
            isIdle: () => true,
            nowMs: () => Date.UTC(2026, 0, 1, 12, 0),
            preloadImage: (url) => Promise.resolve(url),
            shouldRotateFanart: () => false
        });

        const pendingDetails = resolver.resolveDetails('item-1');

        expect(capturedSignal?.aborted).toBe(false);

        resolver.startWaitingBackdropRotation();
        expect(capturedSignal?.aborted).toBe(true);

        resolveItem?.(SAMPLE_ITEM);
        await pendingDetails;

        expect(client.getAmbientItems).not.toHaveBeenCalled();
        expect(events).toStrictEqual([]);
    });

    test('supports ambient feed sources, branded clear mode, feed cache invalidation, and custom rotation intervals', async () => {
        vi.useFakeTimers();

        const events: ReceiverEvent[] = [];
        let feedSource: AmbientFeedSource = 'branded';
        let rotationMs = 15_000;
        let now = Date.UTC(2026, 0, 1, 10, 0);
        const latestItem: JellyfinItem = {
            BackdropImageTags: ['bd-latest'],
            Id: 'latest-1',
            Name: 'Dune',
            Type: 'Movie'
        };
        const latestItem2: JellyfinItem = {
            BackdropImageTags: ['bd-latest-2'],
            Id: 'latest-2',
            Name: 'Blade Runner',
            Type: 'Movie'
        };
        const client = createMockClient({
            getAmbientItems: vi.fn((source) => {
                if (source === 'latest') {
                    return Promise.resolve([latestItem, latestItem2]);
                }

                return Promise.resolve([RESUME_EPISODE, RESUME_MOVIE]);
            })
        });

        const resolver = createOverlayResolver({
            dispatch: (event) => {
                events.push(event);
            },
            getAmbientFeedSource: () => feedSource,
            getAmbientRotationMs: () => rotationMs,
            getClient: () => client,
            getClock24h: () => false,
            getDisplaySupported: () => true,
            isDisposed: () => false,
            isIdle: () => true,
            nowMs: () => now,
            preloadImage: (url) => Promise.resolve(url)
        });

        // Branded feed clears waiting backdrop cleanly without calling getAmbientItems
        resolver.startWaitingBackdropRotation();
        await flushMicrotasks();
        expect(client.getAmbientItems).not.toHaveBeenCalled();
        expect(events).toStrictEqual([
            {
                backdrop: { imageUrl: null, label: '', title: '' },
                type: 'WaitingBackdropLoaded'
            }
        ]);

        // Switching to 'latest' with 15s custom rotation interval fetches latest feed and rotates every 15s
        feedSource = 'latest';
        resolver.startWaitingBackdropRotation();
        await flushMicrotasks();
        expect(client.getAmbientItems).toHaveBeenCalledWith(
            'latest',
            null,
            expect.any(AbortSignal)
        );
        expect(events[1]).toStrictEqual({
            backdrop: {
                imageUrl:
                    'https://jf.example/Items/latest-1/Images/Backdrop/0?tag=bd-latest&maxWidth=1920&quality=85',
                label: '',
                title: 'Dune'
            },
            type: 'WaitingBackdropLoaded'
        });

        now += 15_000;
        await vi.advanceTimersByTimeAsync(15_000);
        expect(events[2]).toStrictEqual({
            backdrop: {
                imageUrl:
                    'https://jf.example/Items/latest-2/Images/Backdrop/0?tag=bd-latest-2&maxWidth=1920&quality=85',
                label: '',
                title: 'Blade Runner'
            },
            type: 'WaitingBackdropLoaded'
        });

        // Changing feedSource dynamically invalidates cache and resets cursor
        feedSource = 'resume';
        now += 15_000;
        await vi.advanceTimersByTimeAsync(15_000);
        expect(client.getAmbientItems).toHaveBeenCalledWith(
            'resume',
            null,
            expect.any(AbortSignal)
        );
        expect(events[3]).toMatchObject({
            backdrop: {
                label: 'Continue Watching',
                title: 'S2:E4: The Signal'
            },
            type: 'WaitingBackdropLoaded'
        });

        // Flipping to branded while timer is active clears waiting backdrop on tick
        feedSource = 'branded';
        now += 15_000;
        await vi.advanceTimersByTimeAsync(15_000);
        expect(events[4]).toStrictEqual({
            backdrop: { imageUrl: null, label: '', title: '' },
            type: 'WaitingBackdropLoaded'
        });

        // Non-positive rotationMs falls back safely to BACKDROP_ROTATION_MS (30s)
        feedSource = 'latest';
        rotationMs = 0;
        resolver.startWaitingBackdropRotation();
        await flushMicrotasks();
        expect(events).toHaveLength(6);

        await vi.advanceTimersByTimeAsync(15_000);
        expect(events).toHaveLength(6);

        await vi.advanceTimersByTimeAsync(15_000);
        expect(events).toHaveLength(7);

        resolver.stopAll();
    });

    test('fetches interactive browse shelf items (capped at 8, branded falls back to resume) and aborts on re-fetch or stopAll', async () => {
        expect(MAX_BROWSE_SHELF_ITEMS).toBe(8);

        const events: ReceiverEvent[] = [];
        let disposed = false;
        let fetchMode: 'error' | 'ok' | 'slow' = 'ok';
        let resolveSlow: ((items: readonly JellyfinItem[]) => void) | undefined;

        const episodeWithSeries: JellyfinItem = {
            Id: 'ep-browse',
            IndexNumber: 3,
            Name: 'Pilot',
            ParentBackdropImageTags: ['pbd-1'],
            ParentBackdropItemId: 'series-9',
            ParentIndexNumber: 1,
            SeriesName: 'Andor',
            Type: 'Episode',
            UserData: { PlayedPercentage: 42.6 }
        };
        const movieWithPoster: JellyfinItem = {
            Id: 'mov-browse',
            ImageTags: { Primary: 'pri-mov' },
            Name: 'Interstellar',
            OfficialRating: 'PG-13',
            ProductionYear: 2014,
            Type: 'Movie',
            UserData: { PlayedPercentage: 100 }
        };
        const extraMovies: JellyfinItem[] = Array.from(
            { length: 9 },
            (_, idx) => ({
                Id: `extra-${idx + 1}`,
                Name: `Extra ${idx + 1}`,
                Type: 'Movie'
            })
        );

        const client = createMockClient({
            getAmbientItems: vi.fn((source) => {
                if (fetchMode === 'error') {
                    return Promise.reject(new Error('browse offline'));
                }

                if (fetchMode === 'slow') {
                    return new Promise<readonly JellyfinItem[]>((resolve) => {
                        resolveSlow = resolve;
                    });
                }

                if (source === 'resume') {
                    return Promise.resolve([
                        { Name: 'Missing ID', Type: 'Movie' },
                        episodeWithSeries,
                        movieWithPoster,
                        ...extraMovies
                    ]);
                }

                return Promise.resolve([movieWithPoster]);
            })
        });

        const resolver = createOverlayResolver({
            dispatch: (event) => {
                events.push(event);
            },
            getClient: () => client,
            getClock24h: () => false,
            getDisplaySupported: () => true,
            isDisposed: () => disposed,
            isIdle: () => true,
            nowMs: () => Date.UTC(2026, 0, 1, 12, 0),
            preloadImage: (url) => Promise.resolve(url)
        });

        // Branded maps to 'resume' so interactive shelf still renders Continue Watching
        await resolver.fetchBrowseItems('branded');
        expect(client.getAmbientItems).toHaveBeenCalledWith(
            'resume',
            null,
            expect.any(AbortSignal)
        );
        expect(events).toHaveLength(1);
        expect(events[0]?.type).toBe('BrowseItemsLoaded');

        if (events[0]?.type === 'BrowseItemsLoaded') {
            expect(events[0].items).toHaveLength(8);
            expect(events[0].items[0]).toStrictEqual({
                id: 'ep-browse',
                imageUrl:
                    'https://jf.example/Items/series-9/Images/Backdrop/0?tag=pbd-1&maxWidth=1920&quality=85',
                item: episodeWithSeries,
                progressPct: 43,
                subtitle: 'Andor',
                title: 'S1:E3: Pilot'
            });
            expect(events[0].items[1]).toStrictEqual({
                id: 'mov-browse',
                imageUrl:
                    'https://jf.example/Items/mov-browse/Images/Primary/0?tag=pri-mov&maxWidth=600&quality=85',
                item: movieWithPoster,
                progressPct: null,
                subtitle: '2014  •  PG-13',
                title: 'Interstellar'
            });
        }

        // Explicit non-branded feed passes through directly
        await resolver.fetchBrowseItems('favorites');
        expect(client.getAmbientItems).toHaveBeenLastCalledWith(
            'favorites',
            null,
            expect.any(AbortSignal)
        );
        expect(events).toHaveLength(2);

        // Errors are swallowed without dispatching
        fetchMode = 'error';
        await resolver.fetchBrowseItems('latest');
        expect(events).toHaveLength(2);

        // Re-fetching aborts prior in-flight browse fetch
        fetchMode = 'slow';

        const firstSlow = resolver.fetchBrowseItems('latest');
        const resolveFirst = resolveSlow;
        const secondSlow = resolver.fetchBrowseItems('random');
        const resolveSecond = resolveSlow;

        resolveFirst?.([episodeWithSeries]);
        await firstSlow;
        expect(events).toHaveLength(2);

        resolveSecond?.([movieWithPoster]);
        await secondSlow;
        expect(events).toHaveLength(3);

        // stopAll aborts in-flight browse fetch
        const abortedBrowse = resolver.fetchBrowseItems('resume');

        resolver.stopAll();
        resolveSlow?.([movieWithPoster]);
        await abortedBrowse;
        expect(events).toHaveLength(3);

        // Disposal suppresses dispatch
        const disposedBrowse = resolver.fetchBrowseItems('resume');

        disposed = true;
        resolveSlow?.([movieWithPoster]);
        await disposedBrowse;
        expect(events).toHaveLength(3);
    });

    test('chains setTimeout after fetchWaitingBackdrop settles so slow networks never starve or cancel in-flight fetches', async () => {
        vi.useFakeTimers();

        const events: ReceiverEvent[] = [];
        let now = Date.UTC(2026, 0, 1, 15, 0);
        let fetchSignal: AbortSignal | undefined;
        let resolveSlowPreload: ((url: string | null) => void) | undefined;
        let preloadCalls = 0;

        const client = createMockClient({
            getAmbientItems: vi.fn(
                (
                    _source: unknown,
                    _userId: string | null,
                    signal?: AbortSignal
                ) => {
                    fetchSignal = signal;

                    return Promise.resolve([RESUME_EPISODE, RESUME_MOVIE]);
                }
            )
        });
        const preloadImage = vi.fn((url: string | null) => {
            preloadCalls += 1;

            if (preloadCalls === 1) {
                return new Promise<string | null>((resolve) => {
                    resolveSlowPreload = resolve;
                });
            }

            return Promise.resolve(url);
        });

        const resolver = createOverlayResolver({
            dispatch: (event) => {
                events.push(event);
            },
            getClient: () => client,
            getClock24h: () => false,
            getDisplaySupported: () => true,
            isDisposed: () => false,
            isIdle: () => true,
            nowMs: () => now,
            preloadImage
        });

        resolver.startWaitingBackdropRotation();
        await flushMicrotasks();
        expect(preloadCalls).toBe(1);

        // Advance well past BACKDROP_ROTATION_MS (45s > 30s): in-flight fetch must NOT be cancelled or overlapped
        now += 45_000;
        await vi.advanceTimersByTimeAsync(45_000);
        expect(fetchSignal?.aborted).toBe(false);
        expect(preloadCalls).toBe(1);
        expect(events).toHaveLength(0);

        // Slow preload finally completes -> dispatches backdrop and ONLY NOW arms the next 30s timeout
        resolveSlowPreload?.('https://jf.example/slow-1.jpg');
        await flushMicrotasks();
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({
            backdrop: { imageUrl: 'https://jf.example/slow-1.jpg' },
            type: 'WaitingBackdropLoaded'
        });

        // 29.999s after settlement: second rotation has NOT fired yet
        now += BACKDROP_ROTATION_MS - 1;
        await vi.advanceTimersByTimeAsync(BACKDROP_ROTATION_MS - 1);
        expect(preloadCalls).toBe(1);

        // At 30.000s after settlement: second rotation fires cleanly
        now += 1;
        await vi.advanceTimersByTimeAsync(1);
        expect(preloadCalls).toBe(2);
        expect(events).toHaveLength(2);

        resolver.stopAll();
    });
});
