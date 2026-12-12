// @vitest-environment happy-dom

import type {
    BaseItemDto,
    PlaybackInfoDto,
    PlaybackInfoResponse
} from '@jellyfin/sdk/lib/generated-client';
import { RepeatMode } from '@jellyfin/sdk/lib/generated-client';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
    installCastTestHarness,
    mountReceiverDom,
    type CastTestHarness
} from '../test/castTestHarness';
import { JellyfinApi } from '../components/jellyfinApi';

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

const MOVIE: BaseItemDto = {
    Id: 'movie-1',
    MediaType: 'Video',
    Name: 'Movie 1',
    RunTimeTicks: 36000000000,
    Type: 'Movie'
};

/**
 * Create a direct-stream PlaybackInfoResponse.
 * @param sessionId - PlaySessionId to assign.
 * @returns Playback info fixture.
 */
function makeDirectStreamInfo(sessionId: string): PlaybackInfoResponse {
    return {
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
        PlaySessionId: sessionId
    };
}

/**
 * Create an HLS transcoding PlaybackInfoResponse.
 * @param sessionId - PlaySessionId to assign.
 * @returns Playback info fixture.
 */
function makeTranscodeInfo(sessionId: string): PlaybackInfoResponse {
    return {
        MediaSources: [
            {
                Container: 'mkv',
                Id: 'src-transcode',
                MediaStreams: [],
                RunTimeTicks: 36000000000,
                SupportsDirectPlay: false,
                SupportsDirectStream: false,
                SupportsTranscoding: true,
                TranscodingContainer: 'mp4',
                TranscodingSubProtocol: 'hls',
                TranscodingUrl: `/videos/movie-1/main.m3u8?PlaySessionId=${sessionId}`
            }
        ],
        PlaySessionId: sessionId
    };
}

/**
 * Drain queued microtasks and timers.
 * @returns Promise resolving after pending async work settles.
 */
async function flushAsync(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('reporting, transcode cleanup, error recovery, and identity hardening', () => {
    let harness: CastTestHarness;
    let disposeReceiver: (() => void) | undefined;

    beforeEach(async () => {
        vi.clearAllMocks();
        harness = installCastTestHarness();
        mountReceiverDom();
        window.MaxBitrate = 20000000;
        JellyfinApi.serverAddress = undefined;
        JellyfinApi.accessToken = undefined;

        mockApiState.postFullCapabilities.mockResolvedValue({ data: {} });
        mockApiState.reportPlaybackStart.mockResolvedValue({ data: {} });
        mockApiState.reportPlaybackProgress.mockResolvedValue({ data: {} });
        mockApiState.reportPlaybackStopped.mockResolvedValue({ data: {} });
        mockApiState.pingPlaybackSession.mockResolvedValue({ data: {} });
        mockApiState.stopEncodingProcess.mockResolvedValue({ data: {} });
        mockApiState.getItems.mockResolvedValue({ data: { Items: [] } });
        mockApiState.getItem.mockResolvedValue({ data: MOVIE });
        mockApiState.getPostedPlaybackInfo.mockResolvedValue({
            data: makeDirectStreamInfo('sess-1')
        });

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

    test('reports playback start once per session, deduplicates pause, and broadcasts to all senders', async () => {
        harness.playerManager.autoEmitOnLoad = true;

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

        expect(mockApiState.reportPlaybackStart).toHaveBeenCalledTimes(1);
        expect(
            harness.context.sentMessages.every((m) => m.senderId === undefined)
        ).toBe(true);

        mockApiState.reportPlaybackProgress.mockClear();

        await harness.playerManager.emit('PAUSE');

        expect(mockApiState.reportPlaybackProgress).toHaveBeenCalledTimes(1);

        await harness.playerManager.emit('PLAYING');

        expect(mockApiState.reportPlaybackStart).toHaveBeenCalledTimes(1);
        expect(mockApiState.reportPlaybackProgress).toHaveBeenCalledTimes(2);
    });

    test('SetRepeatMode does not leak repeatmodechange onto subsequent commands', async () => {
        harness.context.receiveCustomMessage(
            'urn:x-cast:com.connectsdk',
            'phone-1',
            {
                accessToken: 'token-1',
                command: 'SetRepeatMode',
                options: { RepeatMode: RepeatMode.RepeatAll },
                serverAddress: 'https://jellyfin.example'
            }
        );

        await flushAsync();
        harness.context.sentMessages.length = 0;

        harness.context.receiveCustomMessage(
            'urn:x-cast:com.connectsdk',
            'phone-1',
            {
                accessToken: 'token-1',
                command: 'Pause',
                options: {},
                serverAddress: 'https://jellyfin.example'
            }
        );

        await flushAsync();

        const types = harness.context.sentMessages.map(
            (m) => (m.message as { type: string }).type
        );

        expect(types).not.toContain('repeatmodechange');
    });

    test('stops active FFmpeg encodings when stopping a transcoded playback session', async () => {
        harness.playerManager.autoEmitOnLoad = true;
        mockApiState.getPostedPlaybackInfo.mockResolvedValue({
            data: makeTranscodeInfo('transcode-sess-1')
        });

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
                command: 'Stop',
                options: {},
                serverAddress: 'https://jellyfin.example'
            }
        );

        await flushAsync();

        expect(mockApiState.stopEncodingProcess).toHaveBeenCalledTimes(1);
        expect(mockApiState.stopEncodingProcess).toHaveBeenCalledWith(
            expect.objectContaining({
                playSessionId: 'transcode-sess-1'
            })
        );
    });

    test('CRITICAL player error falls back from DirectStream to forced transcoding once, then reports error', async () => {
        harness.playerManager.autoEmitOnLoad = true;

        mockApiState.getPostedPlaybackInfo
            .mockResolvedValueOnce({
                data: makeDirectStreamInfo('direct-sess')
            })
            .mockResolvedValueOnce({
                data: makeTranscodeInfo('fallback-transcode-sess')
            });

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

        await harness.playerManager.emit('ERROR', {
            detailedErrorCode: 102,
            severity: cast.framework.events.ErrorSeverity.CRITICAL
        });

        await flushAsync();

        expect(mockApiState.getPostedPlaybackInfo).toHaveBeenCalledTimes(2);

        const secondRequest = (
            mockApiState.getPostedPlaybackInfo.mock.calls[1][0] as {
                playbackInfoDto: PlaybackInfoDto;
            }
        ).playbackInfoDto;

        expect(secondRequest.EnableDirectPlay).toBe(false);
        expect(secondRequest.EnableDirectStream).toBe(false);

        harness.context.sentMessages.length = 0;

        await harness.playerManager.emit('ERROR', {
            detailedErrorCode: 104,
            severity: cast.framework.events.ErrorSeverity.CRITICAL
        });

        await flushAsync();

        expect(mockApiState.getPostedPlaybackInfo).toHaveBeenCalledTimes(2);
        expect(mockApiState.stopEncodingProcess).toHaveBeenCalledWith(
            expect.objectContaining({
                playSessionId: 'fallback-transcode-sess'
            })
        );
        expect(
            harness.context.sentMessages.map(
                (m) => (m.message as { type: string }).type
            )
        ).toContain('playbackerror');
    });

    test('getMaxBitrate catches detectBitrate failures and deduplicates concurrent probes', async () => {
        const { getMaxBitrate } = await import('../components/maincontroller');

        window.MaxBitrate = undefined;
        JellyfinApi.setServerInfo('token-1', 'https://jellyfin.example');

        mockApiState.getBitrateTestBytes.mockRejectedValue(
            new Error('Timeout')
        );

        const [first, second] = await Promise.all([
            getMaxBitrate(),
            getMaxBitrate()
        ]);

        expect(first).toBe(120000000);
        expect(second).toBe(120000000);
        expect(mockApiState.getBitrateTestBytes).toHaveBeenCalledTimes(1);
    });

    test('non-Latin receiver names produce distinct non-empty deviceIds and early volume events do not crash', () => {
        expect(() => {
            harness.context.emitSystemEvent('systemvolumechanged', {
                data: { level: 0.5, muted: false }
            });
        }).not.toThrow();

        JellyfinApi.setServerInfo(
            'token-1',
            'https://jellyfin.example',
            'リビング TV'
        );

        const firstId = JellyfinApi.deviceId;

        JellyfinApi.setServerInfo(
            'token-1',
            'https://jellyfin.example',
            '寝室 TV'
        );

        const secondId = JellyfinApi.deviceId;

        expect(firstId.length).toBeGreaterThan(0);
        expect(secondId.length).toBeGreaterThan(0);
        expect(firstId).not.toBe(secondId);
    });

    test('unknown commands broadcast an error instead of starting playback', async () => {
        harness.context.receiveCustomMessage(
            'urn:x-cast:com.connectsdk',
            'phone-1',
            {
                accessToken: 'token-1',
                command: 'FutureUnknownCommand',
                options: {},
                serverAddress: 'https://jellyfin.example'
            }
        );

        await flushAsync();

        expect(harness.playerManager.loadCalls).toHaveLength(0);
        expect(
            harness.context.sentMessages.some(
                (m) => (m.message as { type: string }).type === 'error'
            )
        ).toBe(true);
    });
});
