// @vitest-environment happy-dom

import type {
    BaseItemDto,
    PlaybackInfoResponse,
    PlaybackStopInfo
} from '@jellyfin/sdk/lib/generated-client';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
    installCastTestHarness,
    mountReceiverDom,
    type CastTestHarness
} from '../test/castTestHarness';
import { AppStatus } from '../types/appStatus';

interface Deferred<T> {
    readonly promise: Promise<T>;
    readonly resolve: (value: T) => void;
}

/**
 * Create a manually controlled deferred promise.
 * @returns Deferred promise handle.
 */
function createDeferred<T>(): Deferred<T> {
    let resolveFn!: (value: T) => void;
    const promise = new Promise<T>((resolve) => {
        resolveFn = resolve;
    });

    return Object.freeze({
        promise,
        resolve: resolveFn
    });
}

const mockApiState = {
    getBitrateTestBytes: vi.fn(),
    getItem: vi.fn(),
    getItems: vi.fn(),
    getPostedPlaybackInfo: vi.fn(),
    pingPlaybackSession: vi.fn(),
    postFullCapabilities: vi.fn(),
    reportPlaybackProgress: vi.fn(),
    reportPlaybackStart: vi.fn(),
    reportPlaybackStopped: vi.fn(),
    stopEncodingProcess: vi.fn()
};

vi.mock('@jellyfin/sdk/lib/utils/api', () => ({
    getHlsSegmentApi: (): Record<string, unknown> => ({
        stopEncodingProcess: mockApiState.stopEncodingProcess
    }),
    getInstantMixApi: (): Record<string, unknown> => ({}),
    getItemsApi: (): Record<string, unknown> => ({
        getItems: mockApiState.getItems
    }),
    getMediaInfoApi: (): Record<string, unknown> => ({
        getBitrateTestBytes: mockApiState.getBitrateTestBytes,
        getPostedPlaybackInfo: mockApiState.getPostedPlaybackInfo
    }),
    getPlaystateApi: (): Record<string, unknown> => ({
        pingPlaybackSession: mockApiState.pingPlaybackSession,
        reportPlaybackProgress: mockApiState.reportPlaybackProgress,
        reportPlaybackStart: mockApiState.reportPlaybackStart,
        reportPlaybackStopped: mockApiState.reportPlaybackStopped
    }),
    getSessionApi: (): Record<string, unknown> => ({
        postFullCapabilities: mockApiState.postFullCapabilities
    }),
    getTvShowsApi: (): Record<string, unknown> => ({}),
    getUserApi: (): Record<string, unknown> => ({}),
    getUserLibraryApi: (): Record<string, unknown> => ({
        getItem: mockApiState.getItem
    })
}));

const ITEM_A: BaseItemDto = {
    Id: 'item-a',
    MediaType: 'Video',
    Name: 'Item A',
    RunTimeTicks: 36000000000,
    Type: 'Movie'
};

const ITEM_B: BaseItemDto = {
    Id: 'item-b',
    MediaType: 'Video',
    Name: 'Item B',
    RunTimeTicks: 36000000000,
    Type: 'Movie'
};

/**
 * Create a direct-stream PlaybackInfoResponse for testing.
 * @param itemId - Item identifier.
 * @returns Playback info fixture.
 */
function makeInfo(itemId: string): PlaybackInfoResponse {
    return {
        MediaSources: [
            {
                Container: 'mp4',
                Id: `${itemId}-src`,
                MediaStreams: [],
                RunTimeTicks: 36000000000,
                SupportsDirectPlay: false,
                SupportsDirectStream: true,
                SupportsTranscoding: true
            }
        ],
        PlaySessionId: `session-${itemId}`
    };
}

/**
 * Drain queued microtasks and timers.
 * @returns Promise resolving after async ticks settle.
 */
async function flushAsync(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('session concurrency, cancellation, and end-of-stream reporting', () => {
    let harness: CastTestHarness;
    let disposeReceiver: (() => void) | undefined;

    beforeEach(async () => {
        vi.clearAllMocks();
        harness = installCastTestHarness();
        mountReceiverDom();
        window.MaxBitrate = 20000000;

        mockApiState.postFullCapabilities.mockResolvedValue({ data: {} });
        mockApiState.reportPlaybackStart.mockResolvedValue({ data: {} });
        mockApiState.reportPlaybackProgress.mockResolvedValue({ data: {} });
        mockApiState.reportPlaybackStopped.mockResolvedValue({ data: {} });
        mockApiState.pingPlaybackSession.mockResolvedValue({ data: {} });
        mockApiState.getItems.mockResolvedValue({ data: { Items: [] } });

        const { startReceiver } = await import('../components/maincontroller');

        disposeReceiver = startReceiver(
            harness.context as unknown as framework.CastReceiverContext
        ).dispose;
    });

    afterEach(async () => {
        const { DocumentManager } =
            await import('../components/documentManager');
        const { stopPingInterval } =
            await import('../components/jellyfinActions');

        DocumentManager.clearBackdropInterval();
        stopPingInterval();
        disposeReceiver?.();
        window.MaxBitrate = undefined;
    });

    test('out-of-order PlayNow responses discard the superseded earlier request', async () => {
        const slowInfoA = createDeferred<{ data: PlaybackInfoResponse }>();
        const fastInfoB = createDeferred<{ data: PlaybackInfoResponse }>();

        mockApiState.getItem.mockImplementation(
            ({ itemId }: { itemId: string }) =>
                Promise.resolve({ data: itemId === 'item-a' ? ITEM_A : ITEM_B })
        );
        mockApiState.getPostedPlaybackInfo.mockImplementation(
            ({ itemId }: { itemId: string }) =>
                itemId === 'item-a' ? slowInfoA.promise : fastInfoB.promise
        );

        harness.context.receiveCustomMessage(
            'urn:x-cast:com.connectsdk',
            'phone-1',
            {
                accessToken: 'token-1',
                command: 'PlayNow',
                options: { items: [ITEM_A] },
                serverAddress: 'https://jellyfin.example'
            }
        );

        harness.context.receiveCustomMessage(
            'urn:x-cast:com.connectsdk',
            'phone-1',
            {
                accessToken: 'token-1',
                command: 'PlayNow',
                options: { items: [ITEM_B] },
                serverAddress: 'https://jellyfin.example'
            }
        );

        fastInfoB.resolve({ data: makeInfo('item-b') });
        await flushAsync();

        expect(harness.playerManager.loadCalls).toHaveLength(1);
        expect(
            harness.playerManager.loadCalls[0].media?.customData?.itemId
        ).toBe('item-b');

        slowInfoA.resolve({ data: makeInfo('item-a') });
        await flushAsync();

        expect(harness.playerManager.loadCalls).toHaveLength(1);
        expect(
            harness.playerManager.loadCalls[0].media?.customData?.itemId
        ).toBe('item-b');
    });

    test('late DisplayContent response cannot hide an active playback session', async () => {
        const slowDetailsItem = createDeferred<{ data: BaseItemDto }>();

        mockApiState.getItem.mockImplementation(
            ({ itemId }: { itemId: string }) => {
                if (itemId === 'item-a') {
                    return slowDetailsItem.promise;
                }

                return Promise.resolve({ data: ITEM_B });
            }
        );
        mockApiState.getPostedPlaybackInfo.mockResolvedValue({
            data: makeInfo('item-b')
        });

        harness.playerManager.autoEmitOnLoad = true;

        harness.context.receiveCustomMessage(
            'urn:x-cast:com.connectsdk',
            'phone-1',
            {
                accessToken: 'token-1',
                command: 'DisplayContent',
                options: { ItemId: 'item-a' },
                serverAddress: 'https://jellyfin.example'
            }
        );

        harness.context.receiveCustomMessage(
            'urn:x-cast:com.connectsdk',
            'phone-1',
            {
                accessToken: 'token-1',
                command: 'PlayNow',
                options: { items: [ITEM_B] },
                serverAddress: 'https://jellyfin.example'
            }
        );

        await flushAsync();

        expect(document.body.className).toBe(AppStatus.PlayingWithControls);

        slowDetailsItem.resolve({ data: ITEM_A });
        await flushAsync();

        expect(document.body.className).toBe(AppStatus.PlayingWithControls);
    });

    test('END_OF_STREAM reports exact integer stop ticks before advancing to the next playlist item', async () => {
        harness.playerManager.autoEmitOnLoad = true;

        mockApiState.getItem.mockImplementation(
            ({ itemId }: { itemId: string }) =>
                Promise.resolve({ data: itemId === 'item-a' ? ITEM_A : ITEM_B })
        );
        mockApiState.getPostedPlaybackInfo.mockImplementation(
            ({ itemId }: { itemId: string }) =>
                Promise.resolve({ data: makeInfo(itemId) })
        );

        harness.context.receiveCustomMessage(
            'urn:x-cast:com.connectsdk',
            'phone-1',
            {
                accessToken: 'token-1',
                command: 'PlayNow',
                options: { items: [ITEM_A, ITEM_B] },
                serverAddress: 'https://jellyfin.example'
            }
        );

        await flushAsync();

        harness.playerManager.setCurrentTimeSec(100.25);
        harness.playerManager.setPlayerState(
            cast.framework.messages.PlayerState.IDLE
        );

        await harness.playerManager.emit('MEDIA_FINISHED', {
            currentMediaTime: undefined,
            endedReason: 'END_OF_STREAM'
        });

        await flushAsync();

        const stopCalls = mockApiState.reportPlaybackStopped.mock.calls.map(
            (call) =>
                (call[0] as { playbackStopInfo: PlaybackStopInfo })
                    .playbackStopInfo
        );

        expect(stopCalls[0].ItemId).toBe('item-a');
        expect(stopCalls[0].PlaySessionId).toBe('session-item-a');
        expect(stopCalls[0].PositionTicks).toBe(1002500000);
        expect(harness.playerManager.loadCalls).toHaveLength(2);
        expect(
            harness.playerManager.loadCalls[1].media?.customData?.itemId
        ).toBe('item-b');
    });

    test('getPlaybackInfo network failure sends only connectionerror and clears isChangingStream', async () => {
        const { PlaybackManager } =
            await import('../components/playbackManager');

        mockApiState.getItem.mockResolvedValue({ data: ITEM_A });
        mockApiState.getPostedPlaybackInfo.mockRejectedValue(
            new Error('Network down')
        );

        PlaybackManager.updateSession({ isChangingStream: true });

        harness.context.receiveCustomMessage(
            'urn:x-cast:com.connectsdk',
            'phone-1',
            {
                accessToken: 'token-1',
                command: 'PlayNow',
                options: { items: [ITEM_A] },
                serverAddress: 'https://jellyfin.example'
            }
        );

        await flushAsync();

        const messageTypes = harness.context.sentMessages.map(
            (entry) => (entry.message as { type: string }).type
        );

        expect(messageTypes).toStrictEqual(['connectionerror']);
        expect(PlaybackManager.isLoading()).toBe(false);
        expect(PlaybackManager.playbackState.isChangingStream).toBe(false);
    });
});
