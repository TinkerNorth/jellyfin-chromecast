import { afterEach, describe, expect, test, vi } from 'vitest';
import type { ReceiverEvent } from '../../domain/state';
import {
    createJellyfinClient,
    type JellyfinClient
} from '../../jellyfin/client';
import type { JellyfinItem } from '../../jellyfin/types';
import {
    BACKDROP_ROTATION_MS,
    createOverlayResolver
} from '../overlayResolver';

const AUTH = Object.freeze({
    accessToken: 'tok-1',
    clientVersion: '3.1.0',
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
            displaySupported: false,
            getClient: () => client,
            isDisposed: () => false,
            preloadImage
        });

        audioOnly.startWaitingBackdropRotation();
        await audioOnly.resolveDetails('item-1');
        expect(client.getItems).not.toHaveBeenCalled();
        expect(client.getItem).not.toHaveBeenCalled();

        const unauthenticated = createOverlayResolver({
            dispatch,
            displaySupported: true,
            getClient: () => null,
            isDisposed: () => false,
            preloadImage
        });

        unauthenticated.startWaitingBackdropRotation();
        await unauthenticated.resolveDetails('item-1');
        expect(dispatch).not.toHaveBeenCalled();

        const disposedResolver = createOverlayResolver({
            dispatch,
            displaySupported: true,
            getClient: () => client,
            isDisposed: () => true,
            preloadImage
        });

        disposedResolver.startWaitingBackdropRotation();
        await disposedResolver.resolveDetails('item-1');
        expect(client.getItems).not.toHaveBeenCalled();
        expect(client.getItem).not.toHaveBeenCalled();
    });

    test('rotates waiting backdrops every 30s, handles empty items, aborts on stopAll, and swallows errors', async () => {
        vi.useFakeTimers();

        const events: ReceiverEvent[] = [];
        let activeClient: JellyfinClient | null = null;
        let disposed = false;
        let fetchCount = 0;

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
            displaySupported: true,
            getClient: () => activeClient,
            isDisposed: () => disposed,
            preloadImage
        });

        resolver.startWaitingBackdropRotation();
        await flushMicrotasks();

        expect(events).toHaveLength(1);
        expect(events[0]).toStrictEqual({
            backdrop: {
                imageUrl:
                    'https://jf.example/Items/item-1/Images/Backdrop/0?tag=bd-1',
                title: 'Interstellar'
            },
            type: 'WaitingBackdropLoaded'
        });

        await vi.advanceTimersByTimeAsync(BACKDROP_ROTATION_MS);
        expect(events).toHaveLength(2);
        expect(events[1]).toStrictEqual({
            backdrop: { imageUrl: null, title: '' },
            type: 'WaitingBackdropLoaded'
        });

        await vi.advanceTimersByTimeAsync(BACKDROP_ROTATION_MS);
        expect(events).toHaveLength(2);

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

    test('aborts waiting-backdrop dispatch when stopAll fires after getItems or after preloadImage', async () => {
        const events: ReceiverEvent[] = [];
        let resolveItems:
            ((res: { Items: readonly JellyfinItem[] }) => void) | undefined;
        let resolvePreload: ((url: string | null) => void) | undefined;

        const client = createMockClient({
            getItems: vi.fn(
                () =>
                    new Promise<{ Items: readonly JellyfinItem[] }>(
                        (resolve) => {
                            resolveItems = resolve;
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
            displaySupported: true,
            getClient: () => client,
            isDisposed: () => false,
            preloadImage
        });

        resolver.startWaitingBackdropRotation();
        resolver.stopAll();
        resolveItems?.({ Items: [SAMPLE_ITEM] });
        await flushMicrotasks();
        expect(preloadImage).not.toHaveBeenCalled();
        expect(events).toHaveLength(0);

        resolver.startWaitingBackdropRotation();
        resolveItems?.({ Items: [SAMPLE_ITEM] });
        await flushMicrotasks();
        expect(preloadImage).toHaveBeenCalledTimes(1);

        resolver.stopAll();
        resolvePreload?.('https://jf.example/backdrop.jpg');
        await flushMicrotasks();
        expect(events).toHaveLength(0);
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
            displaySupported: true,
            getClient: () => client,
            isDisposed: () => false,
            preloadImage
        });

        await resolver.resolveDetails('item-1');
        expect(events).toHaveLength(1);
        expect(events[0]).toStrictEqual({
            details: {
                backdropUrl:
                    'https://jf.example/Items/item-1/Images/Backdrop/0?tag=bd-1',
                item: SAMPLE_ITEM,
                logoUrl:
                    'https://jf.example/Items/item-1/Images/Logo/0?tag=logo-1',
                posterUrl:
                    'https://jf.example/Items/item-1/Images/Primary/0?tag=pri-1'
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
            displaySupported: true,
            getClient: () => slowClient,
            isDisposed: () => false,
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
            displaySupported: true,
            getClient: () => createMockClient(),
            isDisposed: () => false,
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
            displaySupported: true,
            getClient: () =>
                createMockClient({
                    getItem: vi.fn(() => Promise.reject(new Error('500')))
                }),
            isDisposed: () => false,
            preloadImage
        });

        await failingResolver.resolveDetails('item-err');
        expect(events).toHaveLength(1);
    });
});
