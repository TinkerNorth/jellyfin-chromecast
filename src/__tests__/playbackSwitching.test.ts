// @vitest-environment happy-dom

import type {
    BaseItemDto,
    PlaybackInfoResponse,
    PlaybackProgressInfo,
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
 * Create a manually resolvable promise for deterministic interleaving tests.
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

const MOVIE_A: BaseItemDto = {
    Id: 'movie-a',
    MediaType: 'Video',
    Name: 'Movie A',
    RunTimeTicks: 72000000000,
    Type: 'Movie'
};

const MOVIE_B: BaseItemDto = {
    Id: 'movie-b',
    MediaType: 'Video',
    Name: 'Movie B',
    RunTimeTicks: 54000000000,
    Type: 'Movie'
};

/**
 * Build a minimal PlaybackInfoResponse for a movie item.
 * @param itemId - Item identifier.
 * @param playSessionId - Play session identifier.
 * @returns Playback info response fixture.
 */
function makePlaybackInfo(
    itemId: string,
    playSessionId: string
): PlaybackInfoResponse {
    return {
        MediaSources: [
            {
                Container: 'mp4',
                Id: `${itemId}-source`,
                MediaStreams: [],
                RunTimeTicks: 54000000000,
                SupportsDirectPlay: false,
                SupportsDirectStream: true,
                SupportsTranscoding: true
            }
        ],
        PlaySessionId: playSessionId
    };
}

/**
 * Flush queued microtasks and short timers.
 * @returns Promise settling after microtask drain.
 */
async function flushAsync(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('movie switching and stop lifecycle', () => {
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

        mockApiState.getItem.mockImplementation(
            ({ itemId }: { itemId: string }) => {
                const item = itemId === 'movie-a' ? MOVIE_A : MOVIE_B;

                return Promise.resolve({ data: item });
            }
        );

        mockApiState.getPostedPlaybackInfo.mockImplementation(
            ({ itemId }: { itemId: string }) =>
                Promise.resolve({
                    data: makePlaybackInfo(itemId, `session-${itemId}`)
                })
        );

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

    test('switching from Movie A to Movie B keeps player visible and reports Movie A stopped', async () => {
        harness.playerManager.autoEmitOnLoad = true;

        harness.context.receiveCustomMessage(
            'urn:x-cast:com.connectsdk',
            'phone-1',
            {
                accessToken: 'token-1',
                command: 'PlayNow',
                options: { items: [MOVIE_A] },
                serverAddress: 'https://jellyfin.example'
            }
        );

        await flushAsync();

        expect(document.body.className).toBe(AppStatus.PlayingWithControls);
        expect(harness.playerManager.loadCalls).toHaveLength(1);
        expect(harness.playerManager.stopCalls).toHaveLength(0);

        harness.playerManager.setCurrentTimeSec(120);

        harness.context.receiveCustomMessage(
            'urn:x-cast:com.connectsdk',
            'phone-1',
            {
                accessToken: 'token-1',
                command: 'PlayNow',
                options: { items: [MOVIE_B] },
                serverAddress: 'https://jellyfin.example'
            }
        );

        await flushAsync();

        expect(harness.playerManager.stopCalls).toHaveLength(0);
        expect(harness.playerManager.loadCalls).toHaveLength(2);
        expect(document.body.className).toBe(AppStatus.PlayingWithControls);

        const stoppedCalls = mockApiState.reportPlaybackStopped.mock.calls.map(
            (call) =>
                (call[0] as { playbackStopInfo: PlaybackStopInfo })
                    .playbackStopInfo
        );

        expect(stoppedCalls).toHaveLength(1);
        expect(stoppedCalls[0].ItemId).toBe('movie-a');
        expect(stoppedCalls[0].PlaySessionId).toBe('session-movie-a');
        expect(stoppedCalls[0].PositionTicks).toBe(1200000000);
    });

    test('ABORT and delayed MEDIA_FINISHED from Movie A cannot hide Movie B behind screensaver', async () => {
        harness.playerManager.autoEmitOnLoad = false;

        harness.context.receiveCustomMessage(
            'urn:x-cast:com.connectsdk',
            'phone-1',
            {
                accessToken: 'token-1',
                command: 'PlayNow',
                options: { items: [MOVIE_A] },
                serverAddress: 'https://jellyfin.example'
            }
        );

        await flushAsync();
        harness.playerManager.setPlayerState(
            cast.framework.messages.PlayerState.PLAYING
        );
        await harness.playerManager.emit('PLAY');
        await harness.playerManager.emit('PLAYING');

        expect(document.body.className).toBe(AppStatus.PlayingWithControls);

        const slowStopReport = createDeferred<{
            data: Record<string, never>;
        }>();

        mockApiState.reportPlaybackStopped.mockReturnValueOnce(
            slowStopReport.promise
        );

        harness.context.receiveCustomMessage(
            'urn:x-cast:com.connectsdk',
            'phone-1',
            {
                accessToken: 'token-1',
                command: 'PlayNow',
                options: { items: [MOVIE_B] },
                serverAddress: 'https://jellyfin.example'
            }
        );

        await flushAsync();

        await harness.playerManager.emit('ABORT');
        await harness.playerManager.emit('MEDIA_FINISHED', {
            currentMediaTime: 45,
            endedReason: 'STOPPED'
        });
        await harness.playerManager.emit('MEDIA_FINISHED', {
            currentMediaTime: 45,
            endedReason: 'INTERRUPTED'
        });

        harness.playerManager.setPlayerState(
            cast.framework.messages.PlayerState.PLAYING
        );
        await harness.playerManager.emit('PLAY');
        await harness.playerManager.emit('PLAYING');

        slowStopReport.resolve({ data: {} });
        await flushAsync();

        expect(document.body.className).toBe(AppStatus.PlayingWithControls);
    });

    test('PLAY and PLAYING unconditionally exit Waiting and Details without re-entrant play()', async () => {
        const { DocumentManager } =
            await import('../components/documentManager');

        harness.context.receiveCustomMessage(
            'urn:x-cast:com.connectsdk',
            'phone-1',
            {
                accessToken: 'token-1',
                command: 'PlayNow',
                options: { items: [MOVIE_A] },
                serverAddress: 'https://jellyfin.example'
            }
        );

        await flushAsync();

        DocumentManager.setAppStatus(AppStatus.Waiting);
        await harness.playerManager.emit('PLAY');

        expect(document.body.className).toBe(AppStatus.PlayingWithControls);

        DocumentManager.setAppStatus(AppStatus.Details);
        await harness.playerManager.emit('PLAYING');

        expect(document.body.className).toBe(AppStatus.PlayingWithControls);

        await new Promise((resolve) => setTimeout(resolve, 40));

        expect(harness.playerManager.playCalls).toHaveLength(0);
    });

    test('explicit Stop while playing a multi-item playlist clears the queue and returns to Waiting', async () => {
        harness.playerManager.autoEmitOnLoad = true;
        harness.playerManager.autoEmitOnStop = true;

        harness.context.receiveCustomMessage(
            'urn:x-cast:com.connectsdk',
            'phone-1',
            {
                accessToken: 'token-1',
                command: 'PlayNow',
                options: { items: [MOVIE_A, MOVIE_B] },
                serverAddress: 'https://jellyfin.example'
            }
        );

        await flushAsync();

        expect(document.body.className).toBe(AppStatus.PlayingWithControls);

        harness.context.receiveCustomMessage(
            'urn:x-cast:com.connectsdk',
            'phone-1',
            {
                accessToken: 'token-1',
                command: 'Stop',
                options: {},
                serverAddress: 'https://jellyfin.example'
            }
        );

        await flushAsync();

        expect(harness.playerManager.stopCalls).toHaveLength(1);
        expect(document.body.className).toBe(AppStatus.Waiting);

        const lastStopPayload = mockApiState.reportPlaybackStopped.mock
            .calls[0]?.[0] as
            { playbackStopInfo: PlaybackProgressInfo } | undefined;

        expect(lastStopPayload?.playbackStopInfo.ItemId).toBe('movie-a');
    });

    test('PlayNow with an empty items array does not throw or load media', async () => {
        expect(() => {
            harness.context.receiveCustomMessage(
                'urn:x-cast:com.connectsdk',
                'phone-1',
                {
                    accessToken: 'token-1',
                    command: 'PlayNow',
                    options: { items: [] },
                    serverAddress: 'https://jellyfin.example'
                }
            );
        }).not.toThrow();

        await flushAsync();

        expect(harness.playerManager.loadCalls).toHaveLength(0);
    });
});
