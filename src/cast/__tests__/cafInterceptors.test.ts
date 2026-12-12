// @vitest-environment happy-dom

import type {
    BaseItemDto,
    PlaybackInfoResponse
} from '@jellyfin/sdk/lib/generated-client';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
    installCastTestHarness,
    mountReceiverDom,
    type CastTestHarness
} from '../../test/castTestHarness';
import {
    LEGACY_CONNECTSDK_NAMESPACE,
    parseLegacyMessage
} from '../legacyConnectSdkAdapter';

const mockApiState = {
    getCurrentUser: vi.fn(),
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
    getUserApi: (): Record<string, unknown> => ({
        getCurrentUser: mockApiState.getCurrentUser
    }),
    getUserLibraryApi: (): Record<string, unknown> => ({
        getItem: mockApiState.getItem
    })
}));

const EP_1: BaseItemDto = {
    Id: 'ep-1',
    MediaType: 'Video',
    Name: 'Episode 1',
    RunTimeTicks: 36000000000,
    Type: 'Episode'
};

const EP_2: BaseItemDto = {
    Id: 'ep-2',
    MediaType: 'Video',
    Name: 'Episode 2',
    RunTimeTicks: 36000000000,
    Type: 'Episode'
};

/**
 * Drain pending microtasks and timers.
 * @returns Promise resolving after async work completes.
 */
async function flushAsync(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('CAF message interceptors and legacy ConnectSDK adapter', () => {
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
        mockApiState.stopEncodingProcess.mockResolvedValue({ data: {} });
        mockApiState.getCurrentUser.mockResolvedValue({
            data: { Configuration: { EnableNextEpisodeAutoPlay: false } }
        });
        mockApiState.getItems.mockResolvedValue({ data: { Items: [] } });
        mockApiState.getItem.mockImplementation(
            ({ itemId }: { itemId: string }) =>
                Promise.resolve({ data: itemId === 'ep-1' ? EP_1 : EP_2 })
        );

        const { startReceiver } =
            await import('../../components/maincontroller');

        disposeReceiver = startReceiver(
            harness.context as unknown as framework.CastReceiverContext
        ).dispose;
    });

    afterEach(async () => {
        const { DocumentManager } =
            await import('../../components/documentManager');
        const { stopPingInterval } =
            await import('../../components/jellyfinActions');

        DocumentManager.clearBackdropInterval();
        stopPingInterval();
        disposeReceiver?.();
        window.MaxBitrate = undefined;
    });

    test('SEEK interceptor passes client-seekable streams through and server-seeks progressive transcodes', async () => {
        const progressiveInfo: PlaybackInfoResponse = {
            MediaSources: [
                {
                    Container: 'mkv',
                    Id: 'prog-src',
                    MediaStreams: [],
                    RunTimeTicks: 36000000000,
                    SupportsDirectPlay: false,
                    SupportsDirectStream: false,
                    SupportsTranscoding: true,
                    TranscodingContainer: 'mp4',
                    TranscodingSubProtocol: 'http',
                    TranscodingUrl: '/videos/ep-1/stream.mp4'
                }
            ],
            PlaySessionId: 'prog-sess'
        };

        mockApiState.getPostedPlaybackInfo.mockResolvedValue({
            data: progressiveInfo
        });

        harness.context.receiveCustomMessage(
            LEGACY_CONNECTSDK_NAMESPACE,
            'phone-1',
            JSON.stringify({
                accessToken: 'token-1',
                command: 'PlayNow',
                options: { items: [EP_1] },
                serverAddress: 'https://jellyfin.example'
            })
        );

        await flushAsync();

        const result = await harness.playerManager.invokeInterceptor('SEEK', {
            currentTime: 90
        });

        await flushAsync();

        expect(result).toBeNull();
        expect(harness.playerManager.loadCalls).toHaveLength(2);
        expect(mockApiState.stopEncodingProcess).toHaveBeenCalledWith(
            expect.objectContaining({ playSessionId: 'prog-sess' })
        );
    });

    test('QUEUE_UPDATE jump advances and retreats queue, and native STOP clears queue', async () => {
        const info: PlaybackInfoResponse = {
            MediaSources: [
                {
                    Container: 'mp4',
                    Id: 'src-direct',
                    MediaStreams: [],
                    RunTimeTicks: 36000000000,
                    SupportsDirectPlay: false,
                    SupportsDirectStream: true,
                    SupportsTranscoding: true
                }
            ],
            PlaySessionId: 'sess-queue'
        };

        mockApiState.getPostedPlaybackInfo.mockResolvedValue({ data: info });
        harness.playerManager.autoEmitOnLoad = true;

        harness.context.receiveCustomMessage(
            LEGACY_CONNECTSDK_NAMESPACE,
            'phone-1',
            {
                accessToken: 'token-1',
                command: 'PlayNow',
                options: { items: [EP_1, EP_2] },
                serverAddress: 'https://jellyfin.example'
            }
        );

        await flushAsync();

        const nextResult = await harness.playerManager.invokeInterceptor(
            'QUEUE_UPDATE',
            { jump: 1 }
        );

        await flushAsync();

        expect(nextResult).toBeNull();
        expect(
            harness.playerManager.loadCalls[1].media?.customData?.itemId
        ).toBe('ep-2');

        const prevResult = await harness.playerManager.invokeInterceptor(
            'QUEUE_UPDATE',
            { jump: -1 }
        );

        await flushAsync();

        expect(prevResult).toBeNull();
        expect(
            harness.playerManager.loadCalls[2].media?.customData?.itemId
        ).toBe('ep-1');

        const zeroJumpReq = { jump: 0 };
        const zeroJumpResult = await harness.playerManager.invokeInterceptor(
            'QUEUE_UPDATE',
            zeroJumpReq
        );

        expect(zeroJumpResult).toBe(zeroJumpReq);

        const clientSeekReq = { currentTime: 45 };
        const clientSeekResult = await harness.playerManager.invokeInterceptor(
            'SEEK',
            clientSeekReq
        );

        expect(clientSeekResult).toBe(clientSeekReq);

        await harness.playerManager.invokeInterceptor('STOP', {});

        const { PlaybackManager } =
            await import('../../components/playbackManager');

        expect(PlaybackManager.playbackQueue.items).toHaveLength(0);
    });

    test('EDIT_TRACKS_INFO passes through when idle or external, and reloads on burned-in Encode', async () => {
        const idleReq = { activeTrackIds: [1] };

        expect(
            await harness.playerManager.invokeInterceptor(
                'EDIT_TRACKS_INFO',
                idleReq
            )
        ).toBe(idleReq);

        const info: PlaybackInfoResponse = {
            MediaSources: [
                {
                    Container: 'mp4',
                    Id: 'src-sub-tracks',
                    MediaStreams: [
                        {
                            DeliveryMethod: 'External',
                            DeliveryUrl: '/subs/en.vtt',
                            DisplayTitle: 'English',
                            Index: 2,
                            Language: 'eng',
                            Type: 'Subtitle'
                        },
                        {
                            DeliveryMethod: 'Encode',
                            Index: 3,
                            Type: 'Subtitle'
                        }
                    ],
                    RunTimeTicks: 36000000000,
                    SupportsDirectPlay: false,
                    SupportsDirectStream: true,
                    SupportsTranscoding: true
                }
            ],
            PlaySessionId: 'sess-tracks'
        };

        mockApiState.getPostedPlaybackInfo.mockResolvedValue({ data: info });
        harness.playerManager.autoEmitOnLoad = true;

        harness.context.receiveCustomMessage(
            LEGACY_CONNECTSDK_NAMESPACE,
            'phone-1',
            {
                accessToken: 'token-1',
                command: 'PlayNow',
                maxBitrate: 15000000,
                options: { items: [EP_1] },
                receiverName: null,
                serverAddress: 'https://jellyfin.example',
                subtitleAppearance: { fontSize: 'large' }
            }
        );

        await flushAsync();

        expect(window.MaxBitrate).toBe(15000000);
        expect(window.subtitleAppearance).toStrictEqual({ fontSize: 'large' });

        const extReq = { activeTrackIds: [2] };
        const extRes = await harness.playerManager.invokeInterceptor(
            'EDIT_TRACKS_INFO',
            extReq
        );

        expect(extRes).toBe(extReq);

        const disableReq = { activeTrackIds: [] };
        const disableRes = await harness.playerManager.invokeInterceptor(
            'EDIT_TRACKS_INFO',
            disableReq
        );

        expect(disableRes).toBe(disableReq);

        const encodeRes = await harness.playerManager.invokeInterceptor(
            'EDIT_TRACKS_INFO',
            { activeTrackIds: [3] }
        );

        await flushAsync();

        expect(encodeRes).toBeNull();
        expect(harness.playerManager.loadCalls).toHaveLength(2);
    });

    test('legacy adapter handles malformed JSON, non-objects, and missing required params safely', () => {
        expect(parseLegacyMessage(null)).toBeNull();
        expect(parseLegacyMessage(42)).toBeNull();

        expect(() => {
            harness.context.receiveCustomMessage(
                LEGACY_CONNECTSDK_NAMESPACE,
                'chromium-1',
                '{not-valid-json'
            );
        }).not.toThrow();

        harness.context.receiveCustomMessage(
            LEGACY_CONNECTSDK_NAMESPACE,
            'chromium-1',
            { command: 'PlayNow' }
        );

        expect(
            harness.context.sentMessages.filter(
                (m) => (m.message as { type: string }).type === 'error'
            )
        ).toHaveLength(2);
    });

    test('dispose clears all registered CAF message interceptors', () => {
        expect(harness.playerManager.interceptors.size).toBe(4);

        disposeReceiver?.();
        disposeReceiver = undefined;

        expect(harness.playerManager.interceptors.size).toBe(0);
    });
});
