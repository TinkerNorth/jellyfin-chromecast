// @vitest-environment happy-dom

import type {
    BaseItemDto,
    PlaybackInfoDto,
    PlaybackInfoResponse
} from '@jellyfin/sdk/lib/generated-client';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
    installCastTestHarness,
    mountReceiverDom,
    type CastTestHarness
} from '../test/castTestHarness';

const mockApiState = {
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
    getUserApi: (): Record<string, unknown> => ({}),
    getUserLibraryApi: (): Record<string, unknown> => ({
        getItem: mockApiState.getItem
    })
}));

const MOVIE: BaseItemDto = {
    Id: 'movie-sub',
    MediaType: 'Video',
    Name: 'Subtitled Movie',
    RunTimeTicks: 36000000000,
    Type: 'Movie'
};

/**
 * Drain queued microtasks and timers.
 * @returns Promise resolving after async work settles.
 */
async function flushAsync(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('subtitles and server-seeked stream loading', () => {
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
        mockApiState.getItems.mockResolvedValue({ data: { Items: [] } });
        mockApiState.getItem.mockResolvedValue({ data: MOVIE });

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

    test('enabling external VTT subtitles mid-playback works when playback started with subtitles off', async () => {
        harness.playerManager.autoEmitOnLoad = true;

        const info: PlaybackInfoResponse = {
            MediaSources: [
                {
                    Container: 'mp4',
                    DefaultSubtitleStreamIndex: null,
                    Id: 'src-1',
                    MediaStreams: [
                        {
                            DeliveryMethod: 'External',
                            DeliveryUrl: '/subs/en.vtt',
                            DisplayTitle: 'English',
                            Index: 0,
                            Language: 'eng',
                            Type: 'Subtitle'
                        }
                    ],
                    RunTimeTicks: 36000000000,
                    SupportsDirectPlay: false,
                    SupportsDirectStream: true,
                    SupportsTranscoding: true
                }
            ],
            PlaySessionId: 'sess-sub-1'
        };

        mockApiState.getPostedPlaybackInfo.mockResolvedValue({ data: info });

        harness.context.receiveCustomMessage(
            'urn:x-cast:com.connectsdk',
            'phone-1',
            {
                accessToken: 'token-1',
                command: 'PlayNow',
                options: { items: [MOVIE] },
                serverAddress: 'https://jellyfin.example'
            }
        );

        await flushAsync();

        expect(
            harness.playerManager.textTracksManager.getTracks()
        ).toHaveLength(1);
        expect(
            harness.playerManager.textTracksManager.getActiveIds()
        ).toStrictEqual([]);

        harness.context.receiveCustomMessage(
            'urn:x-cast:com.connectsdk',
            'phone-1',
            {
                accessToken: 'token-1',
                command: 'SetSubtitleStreamIndex',
                options: { index: 0 },
                serverAddress: 'https://jellyfin.example'
            }
        );

        await flushAsync();

        expect(
            harness.playerManager.textTracksManager.getActiveIds()
        ).toStrictEqual([0]);
        expect(harness.playerManager.loadCalls).toHaveLength(1);
    });

    test('switching from burned-in Encode subtitles to External subtitles reloads the stream', async () => {
        harness.playerManager.autoEmitOnLoad = true;

        const info: PlaybackInfoResponse = {
            MediaSources: [
                {
                    Container: 'mkv',
                    DefaultSubtitleStreamIndex: 3,
                    Id: 'src-encode',
                    MediaStreams: [
                        {
                            DeliveryMethod: 'External',
                            DeliveryUrl: '/subs/en.vtt',
                            Index: 2,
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
                    SupportsDirectStream: false,
                    SupportsTranscoding: true,
                    TranscodingContainer: 'mp4',
                    TranscodingSubProtocol: 'hls',
                    TranscodingUrl: '/videos/movie-sub/main.m3u8'
                }
            ],
            PlaySessionId: 'sess-encode-1'
        };

        mockApiState.getPostedPlaybackInfo.mockResolvedValue({ data: info });

        harness.context.receiveCustomMessage(
            'urn:x-cast:com.connectsdk',
            'phone-1',
            {
                accessToken: 'token-1',
                command: 'PlayNow',
                options: { items: [MOVIE] },
                serverAddress: 'https://jellyfin.example'
            }
        );

        await flushAsync();

        harness.context.receiveCustomMessage(
            'urn:x-cast:com.connectsdk',
            'phone-1',
            {
                accessToken: 'token-1',
                command: 'SetSubtitleStreamIndex',
                options: { index: 2 },
                serverAddress: 'https://jellyfin.example'
            }
        );

        await flushAsync();

        expect(harness.playerManager.loadCalls).toHaveLength(2);

        const secondDto = (
            mockApiState.getPostedPlaybackInfo.mock.calls[1][0] as {
                playbackInfoDto: PlaybackInfoDto;
            }
        ).playbackInfoDto;

        expect(secondDto.SubtitleStreamIndex).toBe(2);
    });

    test('server-seeked progressive transcode does not double-seek via loadRequestData.currentTime', async () => {
        const progressiveTranscode: PlaybackInfoResponse = {
            MediaSources: [
                {
                    Container: 'mkv',
                    Id: 'src-prog',
                    MediaStreams: [],
                    RunTimeTicks: 36000000000,
                    SupportsDirectPlay: false,
                    SupportsDirectStream: false,
                    SupportsTranscoding: true,
                    TranscodingContainer: 'mp4',
                    TranscodingSubProtocol: 'http',
                    TranscodingUrl:
                        '/videos/movie-sub/stream.mp4?StartTimeTicks=6000000000'
                }
            ],
            PlaySessionId: 'sess-prog'
        };

        mockApiState.getPostedPlaybackInfo.mockResolvedValue({
            data: progressiveTranscode
        });

        harness.context.receiveCustomMessage(
            'urn:x-cast:com.connectsdk',
            'phone-1',
            {
                accessToken: 'token-1',
                command: 'PlayNow',
                options: {
                    items: [MOVIE],
                    startPositionTicks: 6000000000
                },
                serverAddress: 'https://jellyfin.example'
            }
        );

        await flushAsync();

        expect(harness.playerManager.loadCalls).toHaveLength(1);
        expect(harness.playerManager.loadCalls[0].currentTime).toBeUndefined();
    });
});
