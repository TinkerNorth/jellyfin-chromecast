import { afterEach, describe, expect, test, vi } from 'vitest';
import type { BusMessage } from '../../domain/state';
import { createCafRuntime } from '../cafRuntime';
import type {
    CastCustomMessageEvent,
    CastPlayerEventCallbacks,
    CastSystemEventCallbacks
} from '../types';
import {
    createLoadSpec,
    FakeHtmlMediaElement,
    installMockCaf,
    installMockNativeVideo,
    MockLoadRequestData,
    MockMediaInformation,
    MockPlaybackConfig,
    resetCafTestMocks,
    type MockNetworkRequest
} from './cafRuntimeTestHelpers';

afterEach(() => {
    resetCafTestMocks();
});

describe('createCafRuntime — lifecycle, config, events, and telemetry', () => {
    test('configures PlaybackConfig, pure video options, supportedCommands, and auth header injection on start()', () => {
        const env = installMockCaf();
        const runtime = createCafRuntime();

        runtime.start();

        const options = env.getStartOptions();

        expect(options).not.toBeNull();
        expect(options?.disableIdleTimeout).toBe(false);
        expect(options?.mediaElement).toBeUndefined();
        expect(options?.skipMplLoad).toBe(true);
        expect(options?.useShakaForHls).toBe(true);
        expect(options?.supportedCommands).toBe(
            12303 | 64 | 128 | 262144 | 4096 | 8192
        );
        expect(options?.playbackConfig?.autoPauseDuration).toBe(1);
        expect(options?.playbackConfig?.autoResumeDuration).toBe(5);
        expect(options?.playbackConfig?.enableSmoothLiveRefresh).toBe(true);
        expect(options?.playbackConfig?.initialBandwidth).toBeUndefined();
        expect(options?.playbackConfig?.segmentRequestRetryLimit).toBe(3);
        expect(options?.playbackConfig?.shakaConfig).toStrictEqual({
            streaming: {
                bufferBehind: 10,
                bufferingGoal: 20,
                rebufferingGoal: 2,
                retryParameters: {
                    backoffFactor: 2,
                    baseDelay: 500,
                    fuzzFactor: 0.3,
                    maxAttempts: 4,
                    timeout: 15_000
                },
                stallEnabled: true,
                stallThreshold: 1
            }
        });
        expect(env.clearedDefaultSlots()).toBe(false);
        expect(env.assignedButtons).toStrictEqual([]);

        const manifestHandler = options?.playbackConfig?.manifestRequestHandler;
        const segmentHandler = options?.playbackConfig?.segmentRequestHandler;
        const captionsHandler = options?.playbackConfig?.captionsRequestHandler;

        expect(manifestHandler).toBeDefined();
        expect(segmentHandler).toBeDefined();
        expect(captionsHandler).toBeDefined();

        const noProviderReq: MockNetworkRequest = {
            headers: { 'X-Keep': '1' },
            url: 'https://jf.example/master.m3u8'
        };

        manifestHandler?.(noProviderReq);
        expect(noProviderReq.headers).toStrictEqual({ 'X-Keep': '1' });

        const getAuthorizationHeader = vi.fn((url: string): string | null =>
            url.startsWith('https://jf.example/')
                ? 'MediaBrowser Token="tok-1"'
                : null
        );

        runtime.setAuthHeaderProvider({ getAuthorizationHeader });

        const missingUrlReq: MockNetworkRequest = { headers: { 'X-A': '1' } };

        segmentHandler?.(missingUrlReq);
        expect(getAuthorizationHeader).not.toHaveBeenCalled();
        expect(missingUrlReq.headers).toStrictEqual({ 'X-A': '1' });

        const foreignReq: MockNetworkRequest = {
            headers: { 'X-Existing': 'yes' },
            url: 'https://cdn.other.example/sub.vtt'
        };

        captionsHandler?.(foreignReq);
        expect(foreignReq.headers).toStrictEqual({ 'X-Existing': 'yes' });

        const matchingWithHeaders: MockNetworkRequest = {
            headers: { Range: 'bytes=0-100' },
            url: 'https://jf.example/Videos/1/seg0.m4s'
        };

        segmentHandler?.(matchingWithHeaders);
        expect(matchingWithHeaders.headers).toStrictEqual({
            Authorization: 'MediaBrowser Token="tok-1"',
            Range: 'bytes=0-100'
        });

        const matchingNoHeaders: MockNetworkRequest = {
            url: 'https://jf.example/Videos/1/sub.vtt'
        };

        captionsHandler?.(matchingNoHeaders);
        expect(matchingNoHeaders.headers).toStrictEqual({
            Authorization: 'MediaBrowser Token="tok-1"'
        });

        runtime.setAuthHeaderProvider(null);

        const afterClearReq: MockNetworkRequest = {
            url: 'https://jf.example/master.m3u8'
        };

        manifestHandler?.(afterClearReq);
        expect(afterClearReq.headers).toBeUndefined();
    });

    test('attaches pure <video id="video-player"> via options.mediaElement and falls back to <cast-media-player>', () => {
        const env = installMockCaf();
        const runtime = createCafRuntime();

        vi.stubGlobal('HTMLMediaElement', FakeHtmlMediaElement);

        const realVideo = new FakeHtmlMediaElement();
        let byIdResult: unknown = realVideo;
        let queryResult: unknown = null;

        vi.stubGlobal('document', {
            getElementById: (id: string): unknown =>
                id === 'video-player' ? byIdResult : null,
            querySelector: (): unknown => queryResult
        });

        runtime.start();
        expect(env.getStartOptions()?.mediaElement).toBe(realVideo);

        // Non-HTMLMediaElement stub with play() method
        const playStubVideo = { play: vi.fn() };

        byIdResult = playStubVideo;
        runtime.start();
        expect(env.getStartOptions()?.mediaElement).toBe(playStubVideo);

        // Non-HTMLMediaElement stub with tagName === 'VIDEO'
        const tagVideo = { tagName: 'VIDEO' };

        byIdResult = tagVideo;
        runtime.start();
        expect(env.getStartOptions()?.mediaElement).toBe(tagVideo);

        // Non-video element with id="video-player" (e.g. legacy <cast-media-player>) falls back
        const innerVideo = { tagName: 'VIDEO' };

        byIdResult = { tagName: 'CAST-MEDIA-PLAYER' };
        queryResult = { getMediaElement: (): unknown => innerVideo };
        runtime.start();
        expect(env.getStartOptions()?.mediaElement).toBe(innerVideo);

        // Missing both #video-player and <cast-media-player> leaves mediaElement unset
        byIdResult = null;
        queryResult = null;
        runtime.start();
        expect(env.getStartOptions()?.mediaElement).toBeUndefined();
    });

    test('updates CAF application state safely and ignores empty strings or CAF errors', () => {
        const env = installMockCaf();
        const runtime = createCafRuntime();

        runtime.setApplicationState?.('');
        runtime.setApplicationState?.('   ');
        expect(env.mocks.setApplicationState).not.toHaveBeenCalled();

        runtime.setApplicationState?.('  Playing Dune: Part Two  ');
        expect(env.mocks.setApplicationState).toHaveBeenCalledTimes(1);
        expect(env.mocks.setApplicationState).toHaveBeenCalledWith(
            'Playing Dune: Part Two'
        );

        env.mocks.setApplicationState.mockImplementationOnce(() => {
            throw new Error('Context unavailable');
        });
        expect(() => {
            runtime.setApplicationState?.('Ready to cast');
        }).not.toThrow();
    });

    test('applies fast, balanced, and stable buffer profiles before and after start() across standard and high-bitrate loads', () => {
        const env = installMockCaf();
        const runtime = createCafRuntime();

        const makeLoadReq = (bitrate: number): MockLoadRequestData => {
            const media = new MockMediaInformation();

            media.contentId = 'https://jf.example/Videos/1/stream.mp4';
            media.customData = { bitrate };

            const req = new MockLoadRequestData();

            req.media = media;

            return req;
        };

        // Calling setBufferProfile before start() configures initial PlaybackConfig.shakaConfig
        runtime.setBufferProfile?.('fast');
        runtime.start();

        expect(
            env.getStartOptions()?.playbackConfig?.shakaConfig
        ).toMatchObject({
            streaming: {
                bufferBehind: 6,
                bufferingGoal: 12,
                rebufferingGoal: 1
            }
        });

        const handler = env.getMediaPlaybackInfoHandler();

        expect(
            handler?.(makeLoadReq(20_000_000), new MockPlaybackConfig())
                .shakaConfig
        ).toMatchObject({
            streaming: {
                bufferBehind: 3,
                bufferingGoal: 6,
                rebufferingGoal: 1
            }
        });

        // Respects Math.max(profileGoal, autoResumeDurationSec)
        runtime.setAutoResumeDuration(15);
        expect(
            handler?.(makeLoadReq(20_000_000), new MockPlaybackConfig())
                .shakaConfig
        ).toMatchObject({
            streaming: {
                bufferBehind: 3,
                bufferingGoal: 15,
                rebufferingGoal: 1
            }
        });

        // Switch to 'stable' after start() updates activePlaybackConfig.shakaConfig and future loads
        runtime.setAutoResumeDuration(5);
        runtime.setBufferProfile?.('stable');

        expect(
            env.getStartOptions()?.playbackConfig?.shakaConfig
        ).toMatchObject({
            streaming: {
                bufferBehind: 12,
                bufferingGoal: 24,
                rebufferingGoal: 3
            }
        });
        expect(
            handler?.(makeLoadReq(25_000_000), new MockPlaybackConfig())
                .shakaConfig
        ).toMatchObject({
            streaming: {
                bufferBehind: 4,
                bufferingGoal: 10,
                rebufferingGoal: 3
            }
        });

        // Switch back to 'balanced' after start()
        runtime.setBufferProfile?.('balanced');
        expect(
            env.getStartOptions()?.playbackConfig?.shakaConfig
        ).toMatchObject({
            streaming: {
                bufferBehind: 10,
                bufferingGoal: 20,
                rebufferingGoal: 2
            }
        });
        expect(
            handler?.(makeLoadReq(25_000_000), new MockPlaybackConfig())
                .shakaConfig
        ).toMatchObject({
            streaming: {
                bufferBehind: 4,
                bufferingGoal: 8,
                rebufferingGoal: 2
            }
        });
    });

    test('sizes Shaka buffer and bandwidth dynamically per load without legacy CAF Controls slots', () => {
        const env = installMockCaf();
        const runtime = createCafRuntime();

        env.setDeviceCapabilities({
            display_supported: true,
            touch_input_supported: true
        });
        runtime.setStreamingBandwidthHint(0);
        runtime.setStreamingBandwidthHint(-5_000_000);
        runtime.setStreamingBandwidthHint(Number.NaN);
        runtime.setStreamingBandwidthHint(Number.POSITIVE_INFINITY);
        runtime.setStreamingBandwidthHint(12_000_000);
        runtime.setAutoResumeDuration(2);
        runtime.start();

        expect(env.clearedDefaultSlots()).toBe(false);
        expect(env.assignedButtons).toStrictEqual([]);
        expect(env.getStartOptions()?.playbackConfig?.initialBandwidth).toBe(
            12_000_000
        );
        expect(
            env.getStartOptions()?.playbackConfig?.shakaConfig
        ).toMatchObject({
            abr: { defaultBandwidthEstimate: 12_000_000 },
            streaming: { bufferBehind: 10, bufferingGoal: 20 }
        });

        const handler = env.getMediaPlaybackInfoHandler();

        expect(handler).toBeTypeOf('function');

        const makeLoadReq = (
            contentId: string,
            customData?: unknown
        ): MockLoadRequestData => {
            const media = new MockMediaInformation();

            media.contentId = contentId;
            media.customData = customData;

            const req = new MockLoadRequestData();

            req.media = media;

            return req;
        };

        const sharedConfig = new MockPlaybackConfig();
        const originalShaka = { streaming: { bufferBehind: 99 } };
        const originalManifestHandler = vi.fn();

        sharedConfig.manifestRequestHandler = originalManifestHandler;
        sharedConfig.shakaConfig = originalShaka;

        const explicitHighConfig = handler?.(
            makeLoadReq('https://jf.example/Videos/1/stream.mp4', {
                bitrate: 45_000_000
            }),
            sharedConfig
        );

        expect(explicitHighConfig).not.toBe(sharedConfig);
        expect(explicitHighConfig).toBeInstanceOf(MockPlaybackConfig);
        expect(explicitHighConfig?.manifestRequestHandler).toBe(
            originalManifestHandler
        );
        expect(sharedConfig.shakaConfig).toBe(originalShaka);
        expect(sharedConfig.autoResumeDuration).toBeUndefined();
        expect(explicitHighConfig?.autoResumeDuration).toBe(2);
        expect(explicitHighConfig?.enableSmoothLiveRefresh).toBe(true);
        expect(explicitHighConfig?.initialBandwidth).toBe(12_000_000);
        expect(explicitHighConfig?.shakaConfig).toMatchObject({
            abr: { defaultBandwidthEstimate: 12_000_000 },
            streaming: { bufferBehind: 4, bufferingGoal: 8 }
        });

        const missingMediaConfig = handler?.(
            new MockLoadRequestData(),
            new MockPlaybackConfig()
        );

        expect(missingMediaConfig?.initialBandwidth).toBe(12_000_000);
        expect(missingMediaConfig?.shakaConfig).toMatchObject({
            streaming: { bufferBehind: 10, bufferingGoal: 20 }
        });

        const hlsMid4kConfig = handler?.(
            makeLoadReq(
                'https://jf.example/videos/1/main.m3u8?VideoCodec=hevc&VideoBitrate=23049771',
                { bitrate: 0 }
            ),
            new MockPlaybackConfig()
        );

        expect(hlsMid4kConfig?.shakaConfig).toMatchObject({
            streaming: { bufferBehind: 4, bufferingGoal: 8 }
        });

        const hlsHighConfig = handler?.(
            makeLoadReq(
                'https://jf.example/videos/1/main.m3u8?VideoCodec=hevc&VideoBitrate=35711376',
                { bitrate: 0 }
            ),
            new MockPlaybackConfig()
        );

        expect(hlsHighConfig?.shakaConfig).toMatchObject({
            streaming: { bufferBehind: 4, bufferingGoal: 8 }
        });

        const hlsLowConfig = handler?.(
            makeLoadReq(
                'https://jf.example/videos/1/main.m3u8?VideoBitrate=12000000',
                'not-a-record'
            ),
            new MockPlaybackConfig()
        );

        expect(hlsLowConfig?.shakaConfig).toMatchObject({
            streaming: { bufferBehind: 10, bufferingGoal: 20 }
        });

        runtime.setStreamingBandwidthHint(40_000_000);
        runtime.setStreamingBandwidthHint(-1);
        expect(env.getStartOptions()?.playbackConfig?.initialBandwidth).toBe(
            40_000_000
        );

        const hintHighConfig = handler?.(
            makeLoadReq(
                'https://jf.example/videos/1/main.m3u8?VideoBitrate=0',
                undefined
            ),
            new MockPlaybackConfig()
        );

        expect(hintHighConfig?.initialBandwidth).toBe(40_000_000);
        expect(hintHighConfig?.shakaConfig).toMatchObject({
            abr: { defaultBandwidthEstimate: 40_000_000 },
            streaming: { bufferBehind: 4, bufferingGoal: 8 }
        });

        const envNoHint = installMockCaf();
        const runtimeNoHint = createCafRuntime();

        runtimeNoHint.start();

        const noHintHandler = envNoHint.getMediaPlaybackInfoHandler();
        const noHintConfig = noHintHandler?.(
            makeLoadReq('https://jf.example/Videos/1/stream.mp4'),
            new MockPlaybackConfig()
        );

        expect(noHintConfig?.initialBandwidth).toBeUndefined();
        expect(noHintConfig?.shakaConfig).toStrictEqual({
            streaming: {
                bufferBehind: 10,
                bufferingGoal: 20,
                rebufferingGoal: 2,
                retryParameters: {
                    backoffFactor: 2,
                    baseDelay: 500,
                    fuzzFactor: 0.3,
                    maxAttempts: 4,
                    timeout: 15_000
                },
                stallEnabled: true,
                stallThreshold: 1
            }
        });
    });

    test('subscribes to all 9 CAF player events including RATE_CHANGE, normalizes error/finished payloads, and unsubscribes cleanly', () => {
        const env = installMockCaf();
        const runtime = createCafRuntime();

        const onRateChange = vi.fn();
        const callbacks: CastPlayerEventCallbacks = {
            onBuffering: vi.fn(),
            onError: vi.fn(),
            onLoadComplete: vi.fn(),
            onMediaFinished: vi.fn(),
            onPaused: vi.fn(),
            onPlaying: vi.fn(),
            onRateChange,
            onTimeUpdate: vi.fn()
        };

        const unsubscribe = runtime.subscribePlayerEvents(callbacks);

        env.setCurrentTimeSec(15.5);
        env.setPlaybackRateValue(1.5);
        env.dispatchPlayerEvent('BUFFERING');
        env.dispatchPlayerEvent('PLAYER_LOADING');
        env.dispatchPlayerEvent('PLAYING');
        env.dispatchPlayerEvent('PAUSE');
        env.dispatchPlayerEvent('RATE_CHANGE');
        env.dispatchPlayerEvent('TIME_UPDATE');
        env.dispatchPlayerEvent('PLAYER_LOAD_COMPLETE');

        expect(callbacks.onBuffering).toHaveBeenCalledTimes(2);
        expect(callbacks.onPlaying).toHaveBeenCalledWith(15.5);
        expect(callbacks.onPaused).toHaveBeenCalledWith(15.5);
        expect(onRateChange).toHaveBeenCalledWith(1.5, 15.5);
        expect(callbacks.onTimeUpdate).toHaveBeenCalledWith(15.5);
        expect(callbacks.onLoadComplete).toHaveBeenCalledTimes(1);

        env.setCurrentTimeSec(22);
        env.dispatchPlayerEvent('ERROR', {
            detailedErrorCode: 904,
            severity: 1
        });
        env.dispatchPlayerEvent('ERROR', {
            reason: 'MEDIA_ERR_DECODE',
            severity: 2
        });
        env.dispatchPlayerEvent('ERROR', {
            detailedErrorCode: null,
            reason: { unexpected: true }
        });
        env.dispatchPlayerEvent('ERROR', null);

        expect(callbacks.onError).toHaveBeenNthCalledWith(1, {
            currentMediaTimeSec: 22,
            detailedErrorCode: '904',
            recoverable: true
        });
        expect(callbacks.onError).toHaveBeenNthCalledWith(2, {
            currentMediaTimeSec: 22,
            detailedErrorCode: 'MEDIA_ERR_DECODE',
            recoverable: false
        });
        expect(callbacks.onError).toHaveBeenNthCalledWith(3, {
            currentMediaTimeSec: 22,
            detailedErrorCode: 'PlaybackError',
            recoverable: false
        });
        expect(callbacks.onError).toHaveBeenNthCalledWith(4, {
            currentMediaTimeSec: 22,
            detailedErrorCode: 'PlaybackError',
            recoverable: false
        });

        env.setCurrentTimeSec(88);
        env.setMediaInformation({ customData: { playSessionId: 'ps-99' } });
        env.dispatchPlayerEvent('MEDIA_FINISHED', {
            currentMediaTime: 120.25,
            endedReason: 'END_OF_STREAM'
        });

        env.setMediaInformation({ customData: { playSessionId: '' } });
        env.dispatchPlayerEvent('MEDIA_FINISHED', {
            currentMediaTime: 'bad',
            endedReason: 404
        });

        env.setMediaInformation({ customData: 'not-a-record' });
        env.dispatchPlayerEvent('MEDIA_FINISHED', null);

        env.setMediaInformation(null);
        env.dispatchPlayerEvent('MEDIA_FINISHED', {});

        expect(callbacks.onMediaFinished).toHaveBeenNthCalledWith(1, {
            currentMediaTimeSec: 120.25,
            endedReason: 'END_OF_STREAM',
            playSessionId: 'ps-99'
        });
        expect(callbacks.onMediaFinished).toHaveBeenNthCalledWith(2, {
            currentMediaTimeSec: 88,
            endedReason: 'STOPPED',
            playSessionId: null
        });
        expect(callbacks.onMediaFinished).toHaveBeenNthCalledWith(3, {
            currentMediaTimeSec: 88,
            endedReason: 'STOPPED',
            playSessionId: null
        });
        expect(callbacks.onMediaFinished).toHaveBeenNthCalledWith(4, {
            currentMediaTimeSec: 88,
            endedReason: 'STOPPED',
            playSessionId: null
        });

        unsubscribe();

        for (const eventType of [
            'BUFFERING',
            'PLAYER_LOADING',
            'LOADED_DATA',
            'PLAYING',
            'PAUSE',
            'RATE_CHANGE',
            'TIME_UPDATE',
            'PLAYER_LOAD_COMPLETE',
            'ERROR',
            'MEDIA_FINISHED'
        ]) {
            expect(env.playerListeners.get(eventType)?.size ?? 0).toBe(0);
        }

        env.dispatchPlayerEvent('PLAYING');
        expect(callbacks.onPlaying).toHaveBeenCalledTimes(1);

        const unsubWithoutRate = runtime.subscribePlayerEvents({
            onBuffering: vi.fn(),
            onError: vi.fn(),
            onLoadComplete: vi.fn(),
            onMediaFinished: vi.fn(),
            onPaused: vi.fn(),
            onPlaying: vi.fn(),
            onTimeUpdate: vi.fn()
        });

        env.dispatchPlayerEvent('RATE_CHANGE');
        unsubWithoutRate();
    });

    test('handles CAF BUFFERING toggles, ignores zero-rate Shaka blips, and promotes ready <cast-media-player> video without rVFC', () => {
        const env = installMockCaf();
        const runtime = createCafRuntime();
        const onBuffering = vi.fn();
        const onLoadComplete = vi.fn();
        const onPlaying = vi.fn();
        const onRateChange = vi.fn();

        const unsubscribe = runtime.subscribePlayerEvents({
            onBuffering,
            onError: vi.fn(),
            onLoadComplete,
            onMediaFinished: vi.fn(),
            onPaused: vi.fn(),
            onPlaying,
            onRateChange,
            onTimeUpdate: vi.fn()
        });

        env.setCurrentTimeSec(1.25);

        // Without a DOM video element, isBuffering: true -> buffering and isBuffering: false while not paused/idle -> playing
        env.setPlayerState('BUFFERING');
        env.dispatchPlayerEvent('BUFFERING', { isBuffering: true });
        expect(onBuffering).toHaveBeenCalledTimes(1);
        expect(onPlaying).toHaveBeenCalledTimes(0);

        env.dispatchPlayerEvent('BUFFERING', { isBuffering: false });
        expect(onPlaying).toHaveBeenCalledTimes(1);
        expect(onPlaying).toHaveBeenLastCalledWith(1.25);

        // isBuffering: false while PAUSED or IDLE does not spuriously emit onPlaying
        // and isBuffering: true while PAUSED does not hijack paused state into buffering
        env.setPlayerState('PAUSED');
        env.dispatchPlayerEvent('BUFFERING', { isBuffering: true });
        expect(onBuffering).toHaveBeenCalledTimes(1);
        env.dispatchPlayerEvent('BUFFERING', { isBuffering: false });
        env.setPlayerState('IDLE');
        env.dispatchPlayerEvent('BUFFERING', { isBuffering: false });
        expect(onPlaying).toHaveBeenCalledTimes(1);

        // Shaka's internal playbackRate = 0 / NaN buffering pause is ignored on RATE_CHANGE
        env.setPlaybackRateValue(0);
        env.dispatchPlayerEvent('RATE_CHANGE');
        env.setPlaybackRateValue(Number.NaN);
        env.dispatchPlayerEvent('RATE_CHANGE');
        expect(onRateChange).not.toHaveBeenCalled();

        // Start a fresh media load transition before testing CAF LOADED_DATA / PLAYER_LOAD_COMPLETE paths
        env.dispatchPlayerEvent('PLAYER_LOADING');

        // Missing document, missing <cast-media-player>, missing getMediaElement, and missing readyState degrade safely
        env.dispatchPlayerEvent('LOADED_DATA');

        let queriedPlayer: unknown = null;

        vi.stubGlobal('document', {
            getElementById: (): unknown => null,
            querySelector: (): unknown => queriedPlayer
        });

        env.dispatchPlayerEvent('LOADED_DATA');

        queriedPlayer = {};
        env.dispatchPlayerEvent('LOADED_DATA');

        // Lightweight stub without readyState does not prematurely promote on LOADED_DATA,
        // but BUFFERING(false) treats missing readyState as available when actively playing
        const stubVideo = { ended: false, paused: false };

        queriedPlayer = {
            getMediaElement: (): typeof stubVideo => stubVideo
        };
        env.dispatchPlayerEvent('LOADED_DATA');
        expect(onPlaying).toHaveBeenCalledTimes(1);

        env.setPlayerState('BUFFERING');
        env.setCurrentTimeSec(1.5);
        env.dispatchPlayerEvent('BUFFERING', { isBuffering: false });
        expect(onPlaying).toHaveBeenCalledTimes(2);
        expect(onPlaying).toHaveBeenLastCalledWith(1.5);

        // <cast-media-player> video with readyState >= 2 and !paused promotes immediately on LOADED_DATA without calling rVFC
        const requestVideoFrameCallback = vi.fn();
        const readyVideo = {
            ended: false,
            paused: false,
            readyState: 3,
            requestVideoFrameCallback
        };

        queriedPlayer = {
            getMediaElement: (): typeof readyVideo => readyVideo
        };

        env.dispatchPlayerEvent('PLAYER_LOADING');
        env.setPlayerState('PLAYING');
        env.setCurrentTimeSec(0.04);
        env.dispatchPlayerEvent('LOADED_DATA');
        expect(requestVideoFrameCallback).not.toHaveBeenCalled();
        expect(onPlaying).toHaveBeenCalledTimes(3);
        expect(onPlaying).toHaveBeenLastCalledWith(0.04);

        // Once already notified playing, delayed CAF LOADED_DATA is a no-op
        env.dispatchPlayerEvent('LOADED_DATA');
        expect(onPlaying).toHaveBeenCalledTimes(3);

        // Paused or low-readyState video does not promote on PLAYER_LOAD_COMPLETE; ready video promotes immediately
        env.dispatchPlayerEvent('PLAYER_LOADING');
        readyVideo.paused = true;
        env.dispatchPlayerEvent('PLAYER_LOAD_COMPLETE');
        expect(onLoadComplete).toHaveBeenCalledTimes(1);
        expect(onPlaying).toHaveBeenCalledTimes(3);

        readyVideo.paused = false;
        readyVideo.readyState = 1;
        env.dispatchPlayerEvent('LOADED_DATA');
        expect(onPlaying).toHaveBeenCalledTimes(3);

        readyVideo.readyState = 2;
        env.setPlayerState('PAUSED');
        env.dispatchPlayerEvent('PLAYER_LOAD_COMPLETE');
        expect(onLoadComplete).toHaveBeenCalledTimes(2);
        expect(onPlaying).toHaveBeenCalledTimes(4);
        expect(requestVideoFrameCallback).not.toHaveBeenCalled();

        unsubscribe();
    });

    test('suppresses premature CAF BUFFERING(false) during initial seek and startup until <video> reaches readyState >= 2 and !paused, then promotes immediately on native timeupdate/loadeddata/canplay/playing', async () => {
        const env = installMockCaf();
        const runtime = createCafRuntime();
        const video = installMockNativeVideo({
            currentTime: 900,
            paused: true,
            readyState: 1
        });
        const onBuffering = vi.fn();
        const onLoadComplete = vi.fn();
        const onPlaying = vi.fn();

        const unsubscribe = runtime.subscribePlayerEvents({
            onBuffering,
            onError: vi.fn(),
            onLoadComplete,
            onMediaFinished: vi.fn(),
            onPaused: vi.fn(),
            onPlaying,
            onTimeUpdate: vi.fn()
        });

        // Simulate Chrome 90 CastOS initial seek: CAF Zk timer and Shaka fire BUFFERING(false) while readyState === 1 & paused === true
        env.setPlayerState('PLAYING');
        env.setCurrentTimeSec(900);
        env.dispatchPlayerEvent('BUFFERING', { isBuffering: false });
        expect(onPlaying).not.toHaveBeenCalled();

        // Even if video unpauses while still at HAVE_METADATA (readyState === 1), BUFFERING(false) and native events stay suppressed
        video.element.paused = false;
        env.dispatchPlayerEvent('BUFFERING', { isBuffering: false });
        video.dispatch('timeupdate');
        video.dispatch('loadeddata');
        video.dispatch('canplay');
        video.dispatch('playing');
        expect(onPlaying).not.toHaveBeenCalled();

        // Even if readyState >= 2 while video.ended === true, BUFFERING(false) and native events stay suppressed
        video.element.readyState = 4;
        video.element.ended = true;
        env.dispatchPlayerEvent('BUFFERING', { isBuffering: false });
        video.dispatch('timeupdate');
        expect(onPlaying).not.toHaveBeenCalled();

        // Moment <video> reaches readyState >= 2 && !paused && !ended, first native timeupdate promotes immediately (0 ms, no rVFC!)
        video.element.ended = false;
        video.element.readyState = 2;
        video.element.currentTime = 900.04;
        env.setPlayerState('IDLE');
        env.setCurrentTimeSec(0);
        video.dispatch('timeupdate');

        expect(onPlaying).toHaveBeenCalledTimes(1);
        expect(onPlaying).toHaveBeenLastCalledWith(900.04);
        expect(video.requestVideoFrameCallback).not.toHaveBeenCalled();

        // Subsequent native loadeddata/canplay/playing/timeupdate and delayed CAF LOADED_DATA/PLAYER_LOAD_COMPLETE/PLAYING are deduplicated
        env.setPlayerState('PLAYING');
        env.setCurrentTimeSec(901.2);
        video.dispatch('loadeddata');
        video.dispatch('canplay');
        video.dispatch('playing');
        video.dispatch('timeupdate');
        env.dispatchPlayerEvent('LOADED_DATA');
        env.dispatchPlayerEvent('PLAYER_LOAD_COMPLETE');
        env.dispatchPlayerEvent('PLAYING');

        expect(onPlaying).toHaveBeenCalledTimes(1);
        expect(onLoadComplete).toHaveBeenCalledTimes(1);

        // Native canplay promotes immediately on a new load after emptied clears the teardown barrier
        await runtime.loadMedia(createLoadSpec());
        video.dispatch('emptied');
        video.element.readyState = 3;
        video.element.currentTime = 0.08;
        env.setCurrentTimeSec(0);
        video.dispatch('canplay');

        expect(onPlaying).toHaveBeenCalledTimes(2);
        expect(onPlaying).toHaveBeenLastCalledWith(0.08);

        // Native loadeddata promotes immediately on a new load after loadstart clears the teardown barrier
        await runtime.loadMedia(createLoadSpec());
        video.dispatch('loadstart');
        video.element.readyState = 2;
        video.element.currentTime = 0.12;
        video.dispatch('loadeddata');

        expect(onPlaying).toHaveBeenCalledTimes(3);
        expect(onPlaying).toHaveBeenLastCalledWith(0.12);

        // Native playing promotes immediately on a new load after loadstart clears the teardown barrier (including audio-only streams)
        await runtime.loadMedia(
            createLoadSpec({
                contentType: 'AUDIO/FLAC',
                streamType: 'BUFFERED'
            })
        );
        video.dispatch('loadstart');
        video.element.readyState = 4;
        video.element.currentTime = Number.NaN;
        video.dispatch('playing');

        expect(onPlaying).toHaveBeenCalledTimes(4);
        expect(onPlaying).toHaveBeenLastCalledWith(0);
        expect(video.requestVideoFrameCallback).not.toHaveBeenCalled();

        unsubscribe();
    });

    test('handles mid-playback rebuffering, mid-playback seek recovery, pause/resume, and unsubscribes all 7 native listeners', () => {
        const env = installMockCaf();
        const runtime = createCafRuntime();
        const video = installMockNativeVideo({
            currentTime: 10,
            paused: false,
            readyState: 4
        });
        const onBuffering = vi.fn();
        const onPaused = vi.fn();
        const onPlaying = vi.fn();
        const onTimeUpdate = vi.fn();

        const unsubscribe = runtime.subscribePlayerEvents({
            onBuffering,
            onError: vi.fn(),
            onLoadComplete: vi.fn(),
            onMediaFinished: vi.fn(),
            onPaused,
            onPlaying,
            onTimeUpdate
        });

        // Initial reveal on native timeupdate
        env.setPlayerState('PLAYING');
        env.setCurrentTimeSec(10);
        video.dispatch('timeupdate');
        expect(onPlaying).toHaveBeenCalledTimes(1);
        expect(onPlaying).toHaveBeenLastCalledWith(10);

        // Mid-playback Buffering(true) keeps awaitingFirstFrame false so native events while Shaka holds playbackRate = 0 do not break out early
        env.setPlayerState('BUFFERING');
        env.dispatchPlayerEvent('BUFFERING', { isBuffering: true });
        expect(onBuffering).toHaveBeenCalledTimes(1);

        video.element.readyState = 2;
        video.dispatch('timeupdate');
        video.dispatch('canplay');
        video.dispatch('playing');
        expect(onPlaying).toHaveBeenCalledTimes(1);

        // Genuine mid-playback rebuffer recovery: CAF BUFFERING(false) with readyState === 4 and !paused resumes immediately
        video.element.readyState = 4;
        env.setCurrentTimeSec(12.5);
        env.dispatchPlayerEvent('BUFFERING', { isBuffering: false });
        expect(onPlaying).toHaveBeenCalledTimes(2);
        expect(onPlaying).toHaveBeenLastCalledWith(12.5);

        // Mid-playback in-place seek where Shaka fires premature BUFFERING(false) at readyState === 1:
        // stays buffered until <video> reaches readyState >= 2 and fires native canplay/timeupdate (even if CAF suppresses PLAYING)
        env.setPlayerState('BUFFERING');
        env.dispatchPlayerEvent('BUFFERING', { isBuffering: true });
        expect(onBuffering).toHaveBeenCalledTimes(2);

        video.element.readyState = 1;
        env.setPlayerState('PLAYING');
        env.dispatchPlayerEvent('BUFFERING', { isBuffering: false });
        expect(onPlaying).toHaveBeenCalledTimes(2);

        video.element.readyState = 4;
        video.element.currentTime = 300;
        env.setCurrentTimeSec(300);
        video.dispatch('canplay');
        expect(onPlaying).toHaveBeenCalledTimes(3);
        expect(onPlaying).toHaveBeenLastCalledWith(300);

        // Pause -> Resume resets notifiedPlaying and falls back to DOM currentTime when CAF time is 0
        env.setPlayerState('PAUSED');
        env.setCurrentTimeSec(0);
        video.element.paused = true;
        video.element.currentTime = 304.25;
        env.dispatchPlayerEvent('PAUSE');
        expect(onPaused).toHaveBeenCalledWith(304.25);

        video.element.paused = false;
        video.element.currentTime = 304.3;
        env.setPlayerState('PLAYING');
        env.dispatchPlayerEvent('PLAYING');
        expect(onPlaying).toHaveBeenCalledTimes(4);
        expect(onPlaying).toHaveBeenLastCalledWith(304.3);

        // All 7 native listeners are attached and cleanly removed on unsubscribe()
        expect(video.getListenerCount('emptied')).toBe(1);
        expect(video.getListenerCount('loadstart')).toBe(1);
        expect(video.getListenerCount('loadeddata')).toBe(1);
        expect(video.getListenerCount('canplay')).toBe(1);
        expect(video.getListenerCount('ratechange')).toBe(1);
        expect(video.getListenerCount('playing')).toBe(1);
        expect(video.getListenerCount('timeupdate')).toBe(1);

        unsubscribe();

        expect(video.getListenerCount('emptied')).toBe(0);
        expect(video.getListenerCount('loadstart')).toBe(0);
        expect(video.getListenerCount('loadeddata')).toBe(0);
        expect(video.getListenerCount('canplay')).toBe(0);
        expect(video.getListenerCount('ratechange')).toBe(0);
        expect(video.getListenerCount('playing')).toBe(0);
        expect(video.getListenerCount('timeupdate')).toBe(0);

        video.dispatch('playing');
        video.dispatch('canplay');
        video.dispatch('loadeddata');
        video.dispatch('ratechange');
        video.dispatch('timeupdate');
        expect(onPlaying).toHaveBeenCalledTimes(4);
        expect(onTimeUpdate).not.toHaveBeenCalled();

        // Media element stub exposing addEventListener without removeEventListener degrades safely
        const addOnlyVideo = {
            addEventListener: vi.fn(),
            tagName: 'VIDEO'
        };

        vi.stubGlobal('document', {
            getElementById: (id: string): unknown =>
                id === 'video-player' ? addOnlyVideo : null,
            querySelector: (): unknown => null
        });

        const unsubAddOnly = runtime.subscribePlayerEvents({
            onBuffering: vi.fn(),
            onError: vi.fn(),
            onLoadComplete: vi.fn(),
            onMediaFinished: vi.fn(),
            onPaused: vi.fn(),
            onPlaying: vi.fn(),
            onTimeUpdate: vi.fn()
        });

        expect(addOnlyVideo.addEventListener).not.toHaveBeenCalled();
        unsubAddOnly();
    });

    test('enforces stale teardown barrier across hot switches, blocks outgoing BUFFERING(false), preserves state on recoverable errors, cleans up stop/load rejection, and guards live DVR timestamps', async () => {
        const env = installMockCaf();
        const runtime = createCafRuntime();
        const video = installMockNativeVideo({
            currentTime: 0,
            paused: true,
            readyState: 0
        });
        const onError = vi.fn();
        const onPaused = vi.fn();
        const onPlaying = vi.fn();

        const unsubscribe = runtime.subscribePlayerEvents({
            onBuffering: vi.fn(),
            onError,
            onLoadComplete: vi.fn(),
            onMediaFinished: vi.fn(),
            onPaused,
            onPlaying,
            onTimeUpdate: vi.fn()
        });

        // 1. Cold start from idle <video> (readyState: 0, currentTime: 0, paused: true) does NOT arm teardown barrier
        env.setPlayerState('IDLE');
        env.setCurrentTimeSec(0);
        await runtime.loadMedia(createLoadSpec());

        // Recoverable CAF ERROR mid-startup MUST NOT disarm awaitingFirstFrame
        env.dispatchPlayerEvent('ERROR', {
            detailedErrorCode: 104,
            severity: 1
        });
        expect(onError).toHaveBeenLastCalledWith({
            currentMediaTimeSec: 0,
            detailedErrorCode: '104',
            recoverable: true
        });

        video.element.readyState = 3;
        video.element.paused = false;
        video.element.currentTime = 0.04;
        video.dispatch('playing');
        expect(onPlaying).toHaveBeenCalledTimes(1);
        expect(onPlaying).toHaveBeenLastCalledWith(0.04);

        // Recoverable CAF ERROR mid-playback MUST NOT re-arm awaitingFirstFrame
        env.dispatchPlayerEvent('ERROR', {
            detailedErrorCode: 105,
            severity: 1
        });
        env.dispatchPlayerEvent('PLAYING');
        expect(onPlaying).toHaveBeenCalledTimes(1);

        // 2. Hot switch from active playing Movie A (readyState: 4, paused: false, currentTime: 600) to Movie B blocks stale Movie A events, outgoing BUFFERING(false), & domTime
        // Even when playerManager.load() synchronously emits CAF MEDIA_FINISHED('INTERRUPTED') for outgoing Movie A!
        video.element.readyState = 4;
        video.element.paused = false;
        video.element.currentTime = 600;
        env.setPlayerState('PLAYING');
        env.setCurrentTimeSec(0);
        env.mocks.load.mockImplementationOnce(() => {
            env.dispatchPlayerEvent('MEDIA_FINISHED', {
                currentMediaTime: 600,
                endedReason: 'INTERRUPTED'
            });

            return Promise.resolve();
        });
        await runtime.loadMedia(createLoadSpec());

        // Subsequent PLAYER_LOADING while awaitingMediaReset is already true keeps barrier armed
        env.dispatchPlayerEvent('PLAYER_LOADING');
        video.dispatch('timeupdate');
        video.dispatch('loadeddata');
        video.dispatch('canplay');
        video.dispatch('playing');
        env.dispatchPlayerEvent('BUFFERING', { isBuffering: false });
        expect(onPlaying).toHaveBeenCalledTimes(1);

        // readBestCurrentTimeSec skips Movie A's stale domTime (600s) while awaitingMediaReset is true
        env.dispatchPlayerEvent('PAUSE');
        expect(onPaused).toHaveBeenLastCalledWith(0);

        // Even if CAF PLAYING arrives before emptied/loadstart, stale domTime (600s) is skipped and barrier clears cleanly
        env.dispatchPlayerEvent('PLAYING');
        expect(onPlaying).toHaveBeenCalledTimes(2);
        expect(onPlaying).toHaveBeenLastCalledWith(0);

        // CAF-initiated PLAYER_LOADING while outgoing video is active also arms awaitingMediaReset without loadMedia()
        video.element.readyState = 4;
        video.element.paused = false;
        video.element.currentTime = 605;
        env.dispatchPlayerEvent('PLAYER_LOADING');
        video.dispatch('timeupdate');
        env.dispatchPlayerEvent('BUFFERING', { isBuffering: false });
        expect(onPlaying).toHaveBeenCalledTimes(2);
        video.dispatch('emptied');
        video.element.currentTime = 0.2;
        video.dispatch('timeupdate');
        expect(onPlaying).toHaveBeenCalledTimes(3);
        expect(onPlaying).toHaveBeenLastCalledWith(0.2);

        // Check each independent condition of hasActiveOutgoingMedia:
        // (a) undefined readyState + NaN currentTime + paused: true -> no barrier
        delete video.element.readyState;
        video.element.currentTime = Number.NaN;
        video.element.paused = true;
        await runtime.loadMedia(createLoadSpec());
        video.element.readyState = 3;
        video.element.paused = false;
        video.element.currentTime = 1.1;
        video.dispatch('timeupdate');
        expect(onPlaying).toHaveBeenCalledTimes(4);
        expect(onPlaying).toHaveBeenLastCalledWith(1.1);

        // (b) readyState: 1 with currentTime: 0, paused: true -> arms barrier; CAF PLAYER_LOAD_COMPLETE clears it & promotes ready video
        video.element.readyState = 1;
        video.element.currentTime = 0;
        video.element.paused = true;
        await runtime.loadMedia(createLoadSpec());
        video.element.readyState = 3;
        video.element.paused = false;
        video.element.currentTime = 2.2;
        video.dispatch('timeupdate');
        expect(onPlaying).toHaveBeenCalledTimes(4);
        env.dispatchPlayerEvent('PLAYER_LOAD_COMPLETE');
        expect(onPlaying).toHaveBeenCalledTimes(5);
        expect(onPlaying).toHaveBeenLastCalledWith(2.2);

        // (c) readyState: 0 with currentTime: 12, paused: true -> arms barrier; CAF LOADED_DATA clears it & promotes ready video
        video.element.readyState = 0;
        video.element.currentTime = 12;
        video.element.paused = true;
        await runtime.loadMedia(createLoadSpec());
        video.element.readyState = 3;
        video.element.paused = false;
        video.dispatch('timeupdate');
        expect(onPlaying).toHaveBeenCalledTimes(5);
        env.dispatchPlayerEvent('LOADED_DATA');
        expect(onPlaying).toHaveBeenCalledTimes(6);
        expect(onPlaying).toHaveBeenLastCalledWith(12);

        // (d) readyState: 0, currentTime: 0, paused: false -> arms barrier; native loadstart clears it
        video.element.readyState = 0;
        video.element.currentTime = 0;
        video.element.paused = false;
        await runtime.loadMedia(createLoadSpec());
        video.element.readyState = 3;
        video.element.currentTime = 3.3;
        video.dispatch('timeupdate');
        expect(onPlaying).toHaveBeenCalledTimes(6);
        video.dispatch('loadstart');
        video.dispatch('timeupdate');
        expect(onPlaying).toHaveBeenCalledTimes(7);
        expect(onPlaying).toHaveBeenLastCalledWith(3.3);

        // 3. stop() disarms awaitingFirstFrame so stray native events cannot resurrect playback
        video.element.readyState = 0;
        video.element.currentTime = 0;
        video.element.paused = true;
        await runtime.loadMedia(createLoadSpec());
        runtime.stop();
        video.element.readyState = 4;
        video.element.paused = false;
        video.element.currentTime = 5;
        video.dispatch('playing');
        video.dispatch('timeupdate');
        expect(onPlaying).toHaveBeenCalledTimes(7);

        // 4. loadMedia() rejection triggers stopHooks, disarms awaitingFirstFrame & awaitingMediaReset, and rethrows
        video.element.readyState = 4;
        video.element.paused = false;
        video.element.currentTime = 50;
        env.mocks.load.mockRejectedValueOnce(new Error('CAF load rejected'));
        await expect(runtime.loadMedia(createLoadSpec())).rejects.toThrow(
            'CAF load rejected'
        );
        video.dispatch('timeupdate');
        expect(onPlaying).toHaveBeenCalledTimes(7);

        // 5. Non-recoverable CAF ERROR disarms awaitingFirstFrame
        video.element.readyState = 0;
        video.element.currentTime = 0;
        video.element.paused = true;
        await runtime.loadMedia(createLoadSpec());
        env.dispatchPlayerEvent('ERROR', {
            detailedErrorCode: 901,
            severity: 2
        });
        video.element.readyState = 3;
        video.element.paused = false;
        video.element.currentTime = 0.5;
        video.dispatch('playing');
        video.dispatch('timeupdate');
        expect(onPlaying).toHaveBeenCalledTimes(7);

        // 6. LIVE MediaLoadSpec promotes immediately at 0 ms while skipping raw Shaka live DVR domTime (3600s) when cafTime === 0
        video.element.readyState = 0;
        video.element.currentTime = 0;
        video.element.paused = true;
        await runtime.loadMedia(
            createLoadSpec({
                contentType: 'application/x-mpegurl',
                streamType: 'LIVE'
            })
        );
        video.element.readyState = 3;
        video.element.paused = false;
        video.element.currentTime = 3600;
        env.setCurrentTimeSec(0);
        video.dispatch('timeupdate');
        expect(onPlaying).toHaveBeenCalledTimes(8);
        expect(onPlaying).toHaveBeenLastCalledWith(0);

        unsubscribe();
    });

    test('blocks Shaka playbackRate=0 holds, promotes via native ratechange, disarms awaitingFirstFrame across pause while preserving native resume, and guards CAF TIME_UPDATE', async () => {
        const env = installMockCaf();
        const runtime = createCafRuntime();
        const video = installMockNativeVideo({
            currentTime: 0,
            paused: true,
            playbackRate: 1,
            readyState: 0
        });
        const onBuffering = vi.fn();
        const onPaused = vi.fn();
        const onPlaying = vi.fn();
        const onTimeUpdate = vi.fn();

        const unsubscribe = runtime.subscribePlayerEvents({
            onBuffering,
            onError: vi.fn(),
            onLoadComplete: vi.fn(),
            onMediaFinished: vi.fn(),
            onPaused,
            onPlaying,
            onTimeUpdate
        });

        // 1. Initial load: CAF TIME_UPDATE suppressed while rs=0/rs=1, while awaitingFirstFrame && paused, and while playbackRate===0
        await runtime.loadMedia(createLoadSpec());
        env.setCurrentTimeSec(0);
        env.dispatchPlayerEvent('TIME_UPDATE');
        expect(onTimeUpdate).not.toHaveBeenCalled();

        video.element.readyState = 1;
        env.setCurrentTimeSec(900);
        env.dispatchPlayerEvent('TIME_UPDATE');
        expect(onTimeUpdate).not.toHaveBeenCalled();

        // readyState=4 while still awaitingFirstFrame and paused=true -> TIME_UPDATE stays blocked
        video.element.readyState = 4;
        video.element.paused = true;
        video.element.playbackRate = 1;
        env.dispatchPlayerEvent('TIME_UPDATE');
        expect(onTimeUpdate).not.toHaveBeenCalled();

        // Shaka holds playbackRate=0 during startup buffering even with paused=false and readyState=4
        video.element.paused = false;
        video.element.playbackRate = 0;
        env.setPlayerState('PLAYING');
        env.dispatchPlayerEvent('BUFFERING', { isBuffering: false });
        video.dispatch('playing');
        video.dispatch('canplay');
        video.dispatch('loadeddata');
        video.dispatch('timeupdate');
        video.dispatch('ratechange');
        env.dispatchPlayerEvent('TIME_UPDATE');
        expect(onPlaying).not.toHaveBeenCalled();
        expect(onTimeUpdate).not.toHaveBeenCalled();

        // Instant Shaka restores playbackRate=1, native ratechange promotes at 0 ms!
        video.element.playbackRate = 1;
        video.element.currentTime = 900.08;
        env.setCurrentTimeSec(900.08);
        video.dispatch('ratechange');
        expect(onPlaying).toHaveBeenCalledTimes(1);
        expect(onPlaying).toHaveBeenLastCalledWith(900.08);

        // Normal active playback TIME_UPDATE passes through cleanly
        env.setCurrentTimeSec(901.5);
        env.dispatchPlayerEvent('TIME_UPDATE');
        expect(onTimeUpdate).toHaveBeenCalledTimes(1);
        expect(onTimeUpdate).toHaveBeenLastCalledWith(901.5);

        // 2. Mid-playback Shaka rebuffer (rs=4, paused=false, playbackRate=0):
        // CAF TIME_UPDATE and premature BUFFERING(false) are suppressed; restoring playbackRate=1 via ratechange promotes at 0 ms!
        env.setPlayerState('BUFFERING');
        env.dispatchPlayerEvent('BUFFERING', { isBuffering: true });
        expect(onBuffering).toHaveBeenCalledTimes(1);

        video.element.playbackRate = 0;
        env.setCurrentTimeSec(902);
        env.dispatchPlayerEvent('TIME_UPDATE');
        expect(onTimeUpdate).toHaveBeenCalledTimes(1);

        // CAF Zk 500ms timer emits BUFFERING(false) while Shaka still holds playbackRate=0 -> suppressed & arms awaitingFirstFrame
        env.setPlayerState('PLAYING');
        env.dispatchPlayerEvent('BUFFERING', { isBuffering: false });
        expect(onPlaying).toHaveBeenCalledTimes(1);

        // Native ratechange once Shaka restores playbackRate=1 promotes immediately at 0 ms
        video.element.playbackRate = 1;
        env.setCurrentTimeSec(902.2);
        video.dispatch('ratechange');
        expect(onPlaying).toHaveBeenCalledTimes(2);
        expect(onPlaying).toHaveBeenLastCalledWith(902.2);

        // 3. Stale awaitingFirstFrame from pre-pause suppressed BUFFERING(false) MUST NOT leak across PAUSE boundary,
        // while native 'playing' accelerates genuine pause-to-resume even while CAF still reports PAUSED!
        env.setPlayerState('BUFFERING');
        env.dispatchPlayerEvent('BUFFERING', { isBuffering: true });
        video.element.readyState = 1;
        env.setPlayerState('PLAYING');
        env.dispatchPlayerEvent('BUFFERING', { isBuffering: false });
        expect(onPlaying).toHaveBeenCalledTimes(2);

        // User pauses before recovery finishes -> onPaused disarms awaitingFirstFrame & arms awaitingResume
        env.setPlayerState('PAUSED');
        video.element.paused = true;
        video.element.readyState = 4;
        video.element.playbackRate = 1;
        env.setCurrentTimeSec(905);
        env.dispatchPlayerEvent('PAUSE');
        expect(onPaused).toHaveBeenCalledWith(905);

        // Paused seek AFTER first frame (awaitingFirstFrame===false, rs>=2, playbackRate===1) passes CAF TIME_UPDATE!
        env.setCurrentTimeSec(950);
        env.dispatchPlayerEvent('TIME_UPDATE');
        expect(onTimeUpdate).toHaveBeenCalledTimes(2);
        expect(onTimeUpdate).toHaveBeenLastCalledWith(950);

        // While paused, native playing/timeupdate/canplay/ratechange do NOT promote
        video.dispatch('playing');
        video.dispatch('timeupdate');
        video.dispatch('canplay');
        video.dispatch('ratechange');
        expect(onPlaying).toHaveBeenCalledTimes(2);

        // Even if unpaused while readyState < 2 or playbackRate === 0, native events stay blocked;
        // non-playing native events (timeupdate/canplay/loadeddata/ratechange) stay blocked because awaitingFirstFrame was disarmed in onPaused!
        video.element.paused = false;
        video.element.readyState = 4;
        video.element.playbackRate = 1;
        video.dispatch('timeupdate');
        video.dispatch('canplay');
        video.dispatch('loadeddata');
        video.dispatch('ratechange');
        expect(onPlaying).toHaveBeenCalledTimes(2);

        // Native 'playing' while playbackRate===0 or readyState<2 is blocked
        video.element.playbackRate = 0;
        video.dispatch('playing');
        video.element.playbackRate = 1;
        video.element.readyState = 1;
        video.dispatch('playing');
        expect(onPlaying).toHaveBeenCalledTimes(2);

        // Genuine pause-to-resume: native 'playing' with paused=false, playbackRate>0, readyState>=2 promotes immediately while CAF still reports PAUSED!
        video.element.readyState = 4;
        video.element.currentTime = 950.1;
        env.setCurrentTimeSec(0);
        video.dispatch('playing');
        expect(onPlaying).toHaveBeenCalledTimes(3);
        expect(onPlaying).toHaveBeenLastCalledWith(950.1);

        // 4. Hot-switch teardown barrier suppresses CAF TIME_UPDATE until emptied/loadstart clears awaitingMediaReset
        video.element.currentTime = 960;
        await runtime.loadMedia(createLoadSpec());
        env.setCurrentTimeSec(960);
        env.dispatchPlayerEvent('TIME_UPDATE');
        expect(onTimeUpdate).toHaveBeenCalledTimes(2);

        video.dispatch('emptied');
        video.element.readyState = 4;
        video.element.paused = false;
        video.element.playbackRate = 1;
        video.element.currentTime = 0.25;
        env.setCurrentTimeSec(0.25);
        video.dispatch('playing');
        expect(onPlaying).toHaveBeenCalledTimes(4);

        env.setCurrentTimeSec(0.5);
        env.dispatchPlayerEvent('TIME_UPDATE');
        expect(onTimeUpdate).toHaveBeenCalledTimes(3);
        expect(onTimeUpdate).toHaveBeenLastCalledWith(0.5);

        unsubscribe();
    });

    test('subscribes to READY, SENDER_CONNECTED, SENDER_DISCONNECTED, SHUTDOWN, and SYSTEM_VOLUME_CHANGED system events and unsubscribes all 5', () => {
        const env = installMockCaf();
        const runtime = createCafRuntime();

        const onSenderConnected = vi.fn();
        const onSenderDisconnected = vi.fn();
        const callbacks: CastSystemEventCallbacks = {
            onReady: vi.fn(),
            onSenderConnected,
            onSenderDisconnected,
            onShutdown: vi.fn(),
            onVolumeChanged: vi.fn()
        };

        const unsubscribe = runtime.subscribeSystemEvents(callbacks);

        env.dispatchSystemEvent('ready');
        env.setSenders([{ id: 'sender-1' }]);
        env.dispatchSystemEvent('senderconnected');
        env.setSenders([{ id: 'sender-1' }, { id: 'sender-2' }]);
        env.dispatchSystemEvent('senderconnected');
        env.setSenders([{ id: 'sender-1' }]);
        env.dispatchSystemEvent('senderdisconnected');
        env.setSenders([]);
        env.dispatchSystemEvent('senderdisconnected');
        env.dispatchSystemEvent('shutdown');
        env.dispatchSystemEvent('systemvolumechanged', {
            data: { level: 0.65, muted: true }
        });

        env.dispatchSystemEvent('systemvolumechanged', null);
        env.dispatchSystemEvent('systemvolumechanged', { data: null });
        env.dispatchSystemEvent('systemvolumechanged', {
            data: { level: 'loud', muted: false }
        });
        env.dispatchSystemEvent('systemvolumechanged', {
            data: { level: 0.5, muted: 'yes' }
        });

        expect(callbacks.onReady).toHaveBeenCalledTimes(1);
        expect(onSenderConnected).toHaveBeenNthCalledWith(1, 1);
        expect(onSenderConnected).toHaveBeenNthCalledWith(2, 2);
        expect(onSenderDisconnected).toHaveBeenNthCalledWith(1, 1);
        expect(onSenderDisconnected).toHaveBeenNthCalledWith(2, 0);
        expect(callbacks.onShutdown).toHaveBeenCalledTimes(1);
        expect(callbacks.onVolumeChanged).toHaveBeenCalledTimes(1);
        expect(callbacks.onVolumeChanged).toHaveBeenCalledWith(0.65, true);

        unsubscribe();

        expect(env.systemListeners.get('ready')?.size ?? 0).toBe(0);
        expect(env.systemListeners.get('senderconnected')?.size ?? 0).toBe(0);
        expect(env.systemListeners.get('senderdisconnected')?.size ?? 0).toBe(
            0
        );
        expect(env.systemListeners.get('shutdown')?.size ?? 0).toBe(0);
        expect(env.systemListeners.get('systemvolumechanged')?.size ?? 0).toBe(
            0
        );

        env.dispatchSystemEvent('ready');
        env.dispatchSystemEvent('senderconnected');
        env.dispatchSystemEvent('senderdisconnected');
        env.dispatchSystemEvent('shutdown');
        env.dispatchSystemEvent('systemvolumechanged', {
            data: { level: 0.2, muted: false }
        });

        expect(callbacks.onReady).toHaveBeenCalledTimes(1);
        expect(onSenderConnected).toHaveBeenCalledTimes(2);
        expect(onSenderDisconnected).toHaveBeenCalledTimes(2);
        expect(callbacks.onShutdown).toHaveBeenCalledTimes(1);
        expect(callbacks.onVolumeChanged).toHaveBeenCalledTimes(1);

        const unsubMinimal = runtime.subscribeSystemEvents({
            onReady: vi.fn(),
            onShutdown: vi.fn(),
            onVolumeChanged: vi.fn()
        });

        env.setSenders([{ id: 'sender-a' }]);
        expect(() => {
            env.dispatchSystemEvent('senderconnected');
            env.dispatchSystemEvent('senderdisconnected');
        }).not.toThrow();
        unsubMinimal();
    });

    test('syncs initial Cast system volume on READY safely after callbacks.onReady()', () => {
        const env = installMockCaf();
        const runtime = createCafRuntime();
        const trace: string[] = [];
        const onReady = vi.fn(() => {
            trace.push('onReady');
        });
        const onVolumeChanged = vi.fn((level: number, muted: boolean) => {
            trace.push(`volume:${level}:${muted}`);
        });

        const unsubscribe = runtime.subscribeSystemEvents({
            onReady,
            onShutdown: vi.fn(),
            onVolumeChanged
        });

        // 1. Valid initial volume (e.g. Chromecast Ultra at 46% unmuted) fires after onReady()
        env.setSystemVolumeProvider(() => ({ level: 0.46, muted: false }));
        env.dispatchSystemEvent('ready');
        expect(trace).toStrictEqual(['onReady', 'volume:0.46:false']);

        // 2. Muted zero volume and out-of-range finite levels clamp cleanly to [0, 1]
        env.setSystemVolumeProvider(() => ({ level: 0, muted: true }));
        env.dispatchSystemEvent('ready');
        expect(onVolumeChanged).toHaveBeenLastCalledWith(0, true);

        env.setSystemVolumeProvider(() => ({ level: 1.5, muted: false }));
        env.dispatchSystemEvent('ready');
        expect(onVolumeChanged).toHaveBeenLastCalledWith(1, false);

        env.setSystemVolumeProvider(() => ({ level: -0.25, muted: true }));
        env.dispatchSystemEvent('ready');
        expect(onVolumeChanged).toHaveBeenLastCalledWith(0, true);

        expect(onVolumeChanged).toHaveBeenCalledTimes(4);

        // 3. Missing getSystemVolume, throwing getter, and invalid payloads never call onVolumeChanged
        env.setSystemVolumeProvider(undefined);
        env.dispatchSystemEvent('ready');

        env.setSystemVolumeProvider(() => {
            throw new Error('System volume unavailable');
        });
        env.dispatchSystemEvent('ready');

        const invalidVolumes: readonly unknown[] = [
            null,
            undefined,
            '0.5',
            { level: Number.NaN, muted: false },
            { level: Number.POSITIVE_INFINITY, muted: false },
            { level: '0.46', muted: false },
            { level: 0.46, muted: 'false' }
        ];

        for (const payload of invalidVolumes) {
            env.setSystemVolumeProvider(() => payload);
            env.dispatchSystemEvent('ready');
        }

        expect(onVolumeChanged).toHaveBeenCalledTimes(4);
        unsubscribe();
    });

    test('reports connected sender count and device UI capabilities safely across edge cases', () => {
        const env = installMockCaf();
        const runtime = createCafRuntime();

        expect(runtime.getConnectedSenderCount).toBeTypeOf('function');
        expect(runtime.getDeviceUiCapabilities).toBeTypeOf('function');

        env.setSenders([]);
        expect(runtime.getConnectedSenderCount?.()).toBe(0);

        env.setSenders([{ id: 'sender-1' }, { id: 'sender-2' }]);
        expect(runtime.getConnectedSenderCount?.()).toBe(2);

        env.setSendersProvider(() => null);
        expect(runtime.getConnectedSenderCount?.()).toBe(0);

        env.setSendersProvider(() => undefined);
        expect(runtime.getConnectedSenderCount?.()).toBe(0);

        env.setSendersProvider(() => {
            throw new Error('CAF context not ready');
        });
        expect(runtime.getConnectedSenderCount?.()).toBe(0);

        env.setDeviceCapabilities({
            cast_lite_only: true,
            dpad_input_supported: true,
            touch_input_supported: true
        });

        const allEnabled = runtime.getDeviceUiCapabilities?.();

        expect(allEnabled).toStrictEqual({
            castLiteOnly: true,
            dpadInputSupported: true,
            touchInputSupported: true
        });
        expect(Object.isFrozen(allEnabled)).toBe(true);

        env.setDeviceCapabilities({
            dpad_input_supported: true
        });
        expect(runtime.getDeviceUiCapabilities?.()).toStrictEqual({
            castLiteOnly: false,
            dpadInputSupported: true,
            touchInputSupported: false
        });

        env.setDeviceCapabilities(null);
        expect(runtime.getDeviceUiCapabilities?.()).toStrictEqual({
            castLiteOnly: false,
            dpadInputSupported: false,
            touchInputSupported: false
        });

        env.setDeviceCapabilities(undefined);
        expect(runtime.getDeviceUiCapabilities?.()).toStrictEqual({
            castLiteOnly: false,
            dpadInputSupported: false,
            touchInputSupported: false
        });
    });

    test('forwards custom messages, senders, all 10 device capabilities, 5-param display checks, and player commands', () => {
        const env = installMockCaf();
        const runtime = createCafRuntime();

        const received: CastCustomMessageEvent[] = [];
        const unsubscribe = runtime.addCustomMessageListener(
            'urn:x-cast:com.connectsdk',
            (event) => {
                received.push(event);
            }
        );

        env.dispatchCustomMessage('urn:x-cast:com.connectsdk', {
            data: { command: 'Identify' },
            senderId: 'sender-a'
        });
        env.dispatchCustomMessage('urn:x-cast:com.connectsdk', {
            data: '{"command":"Stop"}'
        });

        expect(received).toStrictEqual([
            { data: { command: 'Identify' }, senderId: 'sender-a' },
            { data: '{"command":"Stop"}', senderId: undefined }
        ]);

        unsubscribe();
        env.dispatchCustomMessage('urn:x-cast:com.connectsdk', {
            data: { command: 'Ignored' },
            senderId: 'sender-b'
        });
        expect(received).toHaveLength(2);

        const outgoing: BusMessage = { message: 'ok', type: 'error' };

        runtime.sendCustomMessage('urn:x-cast:com.connectsdk', outgoing);
        expect(env.mocks.sendCustomMessage).toHaveBeenCalledWith(
            'urn:x-cast:com.connectsdk',
            undefined,
            outgoing
        );

        env.setSenders([]);
        expect(runtime.getPrimarySenderId()).toBeNull();
        env.setSenders([{ id: 'sender-first' }, { id: 'sender-second' }]);
        expect(runtime.getPrimarySenderId()).toBe('sender-first');

        env.setDeviceCapabilities({
            cast_lite_only: true,
            display_supported: true,
            dpad_input_supported: true,
            hi_res_audio_supported: true,
            is_dolby_atmos_supported: true,
            is_dv_supported: true,
            is_group: true,
            is_hdr_supported: true,
            sleep_timer_overlay_supported: true,
            touch_input_supported: true
        });
        expect(runtime.getRawDeviceCapabilities()).toStrictEqual({
            castLiteOnly: true,
            displaySupported: true,
            dolbyAtmosSupported: true,
            dpadInputSupported: true,
            dvSupported: true,
            hdrSupported: true,
            hiResAudioSupported: true,
            isGroup: true,
            sleepTimerOverlaySupported: true,
            touchInputSupported: true
        });

        env.setDeviceCapabilities({
            display_supported: true,
            hi_res_audio_supported: false,
            is_dolby_atmos_supported: true,
            is_dv_supported: false,
            is_hdr_supported: true
        });
        expect(runtime.getRawDeviceCapabilities()).toStrictEqual({
            castLiteOnly: false,
            displaySupported: true,
            dolbyAtmosSupported: true,
            dpadInputSupported: false,
            dvSupported: false,
            hdrSupported: true,
            hiResAudioSupported: false,
            isGroup: false,
            sleepTimerOverlaySupported: false,
            touchInputSupported: false
        });

        env.setDeviceCapabilities(null);
        expect(runtime.getRawDeviceCapabilities()).toStrictEqual({
            castLiteOnly: false,
            displaySupported: false,
            dolbyAtmosSupported: false,
            dpadInputSupported: false,
            dvSupported: false,
            hdrSupported: false,
            hiResAudioSupported: false,
            isGroup: false,
            sleepTimerOverlaySupported: false,
            touchInputSupported: false
        });

        env.setDeviceCapabilities(undefined);
        expect(runtime.getRawDeviceCapabilities()).toStrictEqual({
            castLiteOnly: false,
            displaySupported: false,
            dolbyAtmosSupported: false,
            dpadInputSupported: false,
            dvSupported: false,
            hdrSupported: false,
            hiResAudioSupported: false,
            isGroup: false,
            sleepTimerOverlaySupported: false,
            touchInputSupported: false
        });

        env.mocks.canDisplayType
            .mockReturnValueOnce(true)
            .mockReturnValueOnce(false);
        expect(
            runtime.canDisplayType('video/mp4', 'avc1.640029', 1920, 1080, 60)
        ).toBe(true);
        expect(runtime.canDisplayType('video/webm', 'av01.0.04M.08')).toBe(
            false
        );
        expect(env.mocks.canDisplayType).toHaveBeenNthCalledWith(
            1,
            'video/mp4',
            'avc1.640029',
            1920,
            1080,
            60
        );
        expect(env.mocks.canDisplayType).toHaveBeenNthCalledWith(
            2,
            'video/webm',
            'av01.0.04M.08',
            undefined,
            undefined,
            undefined
        );

        env.setCurrentTimeSec(305.5);
        expect(runtime.getCurrentTimeSec()).toBe(305.5);

        runtime.play();
        runtime.pause();
        runtime.seek(180);
        runtime.stop();

        expect(env.mocks.play).toHaveBeenCalledTimes(1);
        expect(env.mocks.pause).toHaveBeenCalledTimes(1);
        expect(env.mocks.seek).toHaveBeenCalledWith(180);
        expect(env.mocks.stop).toHaveBeenCalledTimes(1);
    });

    test('dynamically updates PlaybackConfig.autoResumeDuration before and after start() while ignoring invalid values', () => {
        const env = installMockCaf();
        const runtime = createCafRuntime();

        runtime.setAutoResumeDuration(2);
        runtime.setAutoResumeDuration(0);
        runtime.setAutoResumeDuration(-4);
        runtime.setAutoResumeDuration(Number.NaN);
        runtime.setAutoResumeDuration(Number.POSITIVE_INFINITY);

        runtime.start();
        expect(env.getStartOptions()?.playbackConfig?.autoResumeDuration).toBe(
            2
        );

        runtime.setAutoResumeDuration(5);
        expect(env.getStartOptions()?.playbackConfig?.autoResumeDuration).toBe(
            5
        );

        runtime.setAutoResumeDuration(2);
        expect(env.getStartOptions()?.playbackConfig?.autoResumeDuration).toBe(
            2
        );

        runtime.setAutoResumeDuration(0);
        runtime.setAutoResumeDuration(-1);
        runtime.setAutoResumeDuration(Number.NaN);
        expect(env.getStartOptions()?.playbackConfig?.autoResumeDuration).toBe(
            2
        );
    });

    test('normalizes CAF playerManager.getStats() telemetry and returns null when unavailable or throwing', () => {
        const env = installMockCaf();
        const runtime = createCafRuntime();

        env.setStatsProvider(() => ({
            decodedFrames: 1200,
            droppedFrames: 0,
            estimatedBandwidth: 25_000_000,
            height: 2160,
            stallsDetected: 1,
            streamBandwidth: 18_500_000,
            width: 3840
        }));

        const full = runtime.getPlaybackTelemetry();

        expect(full).toStrictEqual({
            decodedFrames: 1200,
            droppedFrames: 0,
            estimatedBandwidthBps: 25_000_000,
            height: 2160,
            stallsDetected: 1,
            streamBandwidthBps: 18_500_000,
            width: 3840
        });
        expect(Object.isFrozen(full)).toBe(true);

        env.setStatsProvider(() => ({
            decodedFrames: Number.NaN,
            droppedFrames: Number.POSITIVE_INFINITY,
            estimatedBandwidth: 'fast',
            height: undefined,
            stallsDetected: null,
            streamBandwidth: Number.NEGATIVE_INFINITY,
            width: 1920
        }));
        expect(runtime.getPlaybackTelemetry()).toStrictEqual({
            decodedFrames: null,
            droppedFrames: null,
            estimatedBandwidthBps: null,
            height: null,
            stallsDetected: null,
            streamBandwidthBps: null,
            width: 1920
        });

        env.setStatsProvider(() => null);
        expect(runtime.getPlaybackTelemetry()).toBeNull();

        env.setStatsProvider(() => undefined);
        expect(runtime.getPlaybackTelemetry()).toBeNull();

        env.setStatsProvider(() => 'not-stats');
        expect(runtime.getPlaybackTelemetry()).toBeNull();

        env.setStatsProvider(() => {
            throw new Error('Stats unavailable before load');
        });
        expect(runtime.getPlaybackTelemetry()).toBeNull();
    });

    test('binds native <video> listeners lazily on start, loadMedia, and PLAYER_LOADING, rebinds on element replacement, and cleans up on unsubscribe', async () => {
        const env = installMockCaf();
        const runtime = createCafRuntime();
        const onBuffering = vi.fn();
        const onPlaying = vi.fn();

        const createTrackedVideo = (): {
            readonly dispatch: (type: string) => void;
            readonly element: {
                readonly addEventListener: (
                    type: string,
                    listener: () => void
                ) => void;
                currentTime: number;
                ended: boolean;
                paused: boolean;
                playbackRate: number;
                readyState: number;
                readonly removeEventListener: (
                    type: string,
                    listener: () => void
                ) => void;
                readonly tagName: string;
            };
            readonly listenerCount: () => number;
        } => {
            const listeners = new Map<string, Set<() => void>>();

            return {
                dispatch: (type: string): void => {
                    for (const fn of [...(listeners.get(type) ?? [])]) {
                        fn();
                    }
                },
                element: {
                    addEventListener: (
                        type: string,
                        listener: () => void
                    ): void => {
                        let bucket = listeners.get(type);

                        if (bucket === undefined) {
                            bucket = new Set();
                            listeners.set(type, bucket);
                        }

                        bucket.add(listener);
                    },
                    currentTime: 0,
                    ended: false,
                    paused: false,
                    playbackRate: 1,
                    readyState: 4,
                    removeEventListener: (
                        type: string,
                        listener: () => void
                    ): void => {
                        listeners.get(type)?.delete(listener);
                    },
                    tagName: 'VIDEO'
                },
                listenerCount: (): number => {
                    let total = 0;

                    for (const bucket of listeners.values()) {
                        total += bucket.size;
                    }

                    return total;
                }
            };
        };

        let activeMediaElement: unknown = null;

        vi.stubGlobal('document', {
            getElementById: (): unknown => null,
            querySelector: (selector: string): unknown =>
                selector === 'cast-media-player'
                    ? { getMediaElement: (): unknown => activeMediaElement }
                    : null
        });

        // Subscribe BEFORE context.start() while <cast-media-player> has no <video> yet
        const unsubscribe = runtime.subscribePlayerEvents({
            onBuffering,
            onError: vi.fn(),
            onLoadComplete: vi.fn(),
            onMediaFinished: vi.fn(),
            onPaused: vi.fn(),
            onPlaying,
            onTimeUpdate: vi.fn()
        });

        // <cast-media-player> attaches videoA lazily right before start()
        const videoA = createTrackedVideo();

        activeMediaElement = videoA.element;
        runtime.start();
        expect(videoA.listenerCount()).toBe(7);

        videoA.element.currentTime = 2.5;
        videoA.dispatch('canplay');
        expect(onPlaying).toHaveBeenCalledTimes(1);
        expect(onPlaying).toHaveBeenLastCalledWith(2.5);

        // Replace videoA with videoB lazily before loadMedia() -> detaches videoA, binds videoB
        const videoB = createTrackedVideo();

        videoB.element.readyState = 4;
        videoB.element.currentTime = 5;
        activeMediaElement = videoB.element;
        await runtime.loadMedia(createLoadSpec());

        expect(videoA.listenerCount()).toBe(0);
        expect(videoB.listenerCount()).toBe(7);

        // Fire native reset + playing on videoB to prove live promotion after lazy rebind
        videoB.dispatch('emptied');
        videoB.dispatch('playing');
        expect(onPlaying).toHaveBeenCalledTimes(2);
        expect(onPlaying).toHaveBeenLastCalledWith(5);

        // Replace videoB with videoC lazily before PLAYER_LOADING -> rebinds on PLAYER_LOADING too
        const videoC = createTrackedVideo();

        activeMediaElement = videoC.element;
        env.dispatchPlayerEvent('PLAYER_LOADING');

        expect(videoB.listenerCount()).toBe(0);
        expect(videoC.listenerCount()).toBe(7);
        expect(onBuffering).toHaveBeenCalledTimes(1);

        // Replacing with a non-EventTarget stub detaches videoC cleanly without throwing
        activeMediaElement = { tagName: 'VIDEO' };
        env.dispatchPlayerEvent('PLAYER_LOADING');
        expect(videoC.listenerCount()).toBe(0);

        // Rebind to videoC, then unsubscribe -> all 7 listeners removed and start() does not rebind
        activeMediaElement = videoC.element;
        runtime.start();
        expect(videoC.listenerCount()).toBe(7);

        unsubscribe();
        expect(videoC.listenerCount()).toBe(0);

        runtime.start();
        expect(videoC.listenerCount()).toBe(0);
    });
});
