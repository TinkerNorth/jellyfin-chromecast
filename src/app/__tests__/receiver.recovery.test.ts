// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
    LEGACY_CONNECTSDK_NAMESPACE,
    TINKERNORTH_CUSTOM_NAMESPACE
} from '../../cast/connectSdkAdapter';
import type { JellyfinItem } from '../../jellyfin/types';
import type { WebSocketLike } from '../../jellyfin/websocket';
import type { FakeCastRuntime } from '../../test/fakeCastRuntime';
import { createDomRenderer } from '../../ui/renderer';
import {
    createReceiver,
    INITIAL_TRANSCODE_STALL_WATCHDOG_MS,
    STALL_WATCHDOG_MS,
    type ReceiverController
} from '../receiver';
import {
    createReceiverTestHarness,
    flushAsync,
    jsonOk,
    lastItem,
    MOVIE_A,
    MOVIE_B,
    parseCapturedPlaybackInfoRequest,
    readRequestHeaders,
    type CapturedPlaybackInfoRequest,
    type RecordedFetchCall
} from './receiverTestHelpers';

describe('createReceiver recovery ladder, error cards, and stall watchdog integration', () => {
    let createWebSocket: (url: string) => WebSocketLike;
    let now: number;
    let receiver: ReceiverController;
    let recordedCalls: RecordedFetchCall[];
    let runtime: FakeCastRuntime;

    beforeEach(() => {
        ({ createWebSocket, now, recordedCalls, runtime } =
            createReceiverTestHarness());
    });

    afterEach(() => {
        receiver.dispose();
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    test('executes surgical multi-step error recovery before showing fatal error banner, and handles stall watchdog nudge + escalation', async () => {
        vi.useFakeTimers();

        const playbackRequests: CapturedPlaybackInfoRequest[] = [];
        let forceTranscodeResponse = false;

        const fetchFn = vi.fn((url: string, init?: RequestInit) => {
            if (url.endsWith('/Items/movie-a')) {
                return Promise.resolve(jsonOk(MOVIE_A));
            }

            if (url.includes('/PlaybackInfo')) {
                const req = parseCapturedPlaybackInfoRequest(init?.body);

                playbackRequests.push(req);
                forceTranscodeResponse = req.EnableDirectPlay === false;

                return Promise.resolve(
                    jsonOk({
                        MediaSources: [
                            {
                                Container: forceTranscodeResponse
                                    ? 'mkv'
                                    : 'mp4',
                                Id: 'src-4k',
                                MediaStreams: [
                                    {
                                        Codec: 'hevc',
                                        Height: 2160,
                                        Index: 0,
                                        Type: 'Video',
                                        VideoRangeType: 'HDR10',
                                        Width: 3840
                                    },
                                    {
                                        Channels: 6,
                                        Codec: 'eac3',
                                        Index: 1,
                                        Type: 'Audio'
                                    }
                                ],
                                Protocol: 'Http',
                                RunTimeTicks: 36_000_000_000,
                                SupportsDirectPlay: !forceTranscodeResponse,
                                SupportsDirectStream: !forceTranscodeResponse,
                                SupportsTranscoding: true,
                                ...(forceTranscodeResponse
                                    ? {
                                          TranscodingContainer: 'mp4',
                                          TranscodingSubProtocol: 'hls',
                                          TranscodingUrl:
                                              '/videos/movie-a/tx.m3u8'
                                      }
                                    : {})
                            }
                        ],
                        PlaySessionId: `ps-rec-${playbackRequests.length}`
                    })
                );
            }

            return Promise.resolve(jsonOk({}));
        });

        receiver = createReceiver({
            castRuntime: runtime,
            clientVersion: '4.0.0',
            createWebSocket,
            fetchFn,
            nowMs: () => now,
            renderer: createDomRenderer(document, true)
        });
        receiver.start();

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'PlayNow',
            maxBitrate: 40_000_000,
            options: { items: [MOVIE_A] },
            serverAddress: 'https://jellyfin.example'
        });
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);

        expect(receiver.getState().phase).toBe('playing');
        expect(runtime.autoResumeDurationSec).toBe(2);

        // Stall watchdog: buffering arms timer; duplicate buffering preserves timer; non-advancing timeUpdate preserves buffering & timer; advancing timeUpdate recovers to playing and clears timer
        runtime.emitTimeUpdate(30);
        runtime.emitBuffering();
        runtime.emitBuffering();
        runtime.emitTimeUpdate(30);
        expect(receiver.getState().phase).toBe('buffering');
        await vi.advanceTimersByTimeAsync(STALL_WATCHDOG_MS - 1_000);
        expect(runtime.seekCalls).toHaveLength(0);
        expect(receiver.getState().phase).toBe('buffering');

        runtime.emitTimeUpdate(31);
        expect(receiver.getState().phase).toBe('playing');
        await vi.advanceTimersByTimeAsync(STALL_WATCHDOG_MS * 2);
        expect(runtime.seekCalls).toHaveLength(0);

        // Large advancing jump (>2.5s) while buffering stays buffering (avoids stale seek false-positive) while clearing stall watchdog
        runtime.emitBuffering();
        runtime.emitTimeUpdate(35);
        expect(receiver.getState().phase).toBe('buffering');
        await vi.advanceTimersByTimeAsync(STALL_WATCHDOG_MS * 2);
        expect(runtime.seekCalls).toHaveLength(0);

        // Real stall: buffering -> 15s fires nudge (+0.1s) -> 15s more escalates to HDR->SDR surgical recovery
        runtime.emitBuffering();
        await vi.advanceTimersByTimeAsync(STALL_WATCHDOG_MS);
        expect(runtime.seekCalls).toStrictEqual([35.1]);
        expect(receiver.getState().recovery.stallNudgeUsed).toBe(true);
        expect(receiver.getState().phase).toBe('buffering');

        await vi.advanceTimersByTimeAsync(STALL_WATCHDOG_MS);
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);
        expect(receiver.getState().recovery.overrides.disableHdr).toBe(true);
        expect(receiver.getState().phase).toBe('playing');

        // Continue surgical recovery: network retry -> audio stereo -> HEVC/AV1 disable -> forced transcode -> exhausted
        runtime.emitError(false, '102');
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);
        expect(receiver.getState().recovery.networkRetryCount).toBe(1);

        runtime.emitError(false, '301');
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);
        expect(receiver.getState().recovery.overrides.disableSurround).toBe(
            true
        );

        runtime.emitError(false, 'DECODE_HEVC');
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);
        expect(receiver.getState().recovery.overrides.disableHevc).toBe(true);
        expect(receiver.getState().recovery.overrides.disableAv1).toBe(true);

        runtime.emitError(false, 'DECODE_H264');
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);
        expect(receiver.getState().recovery.usedForceTranscode).toBe(true);
        expect(runtime.autoResumeDurationSec).toBe(5);

        runtime.emitError(false, 'TRANSCODE_FATAL');
        expect(receiver.getState().phase).toBe('idle');
        expect(receiver.getState().recoveryError).toMatchObject({
            kind: 'fatal',
            techCode: 'TRANSCODE_FATAL'
        });
        expect(document.body.classList.contains('error')).toBe(true);
        expect(
            document.getElementById('error-tech-footer')?.textContent
        ).toContain('TRANSCODE_FATAL');
        expect(document.getElementById('error-toast')).toBeNull();

        // Disposing while buffering cancels any armed stall watchdog cleanly
        const seeksBeforeDispose = runtime.seekCalls.length;

        runtime.emitBuffering();
        receiver.dispose();
        await vi.advanceTimersByTimeAsync(STALL_WATCHDOG_MS * 2);
        expect(runtime.seekCalls).toHaveLength(seeksBeforeDispose);
    });

    test('surfaces actionable TV error banners for localhost, HTTP 401, Shuffle, and InstantMix failures', async () => {
        let mode: 'http401' | 'mixFail' | 'networkLocalhost' | 'shuffleFail' =
            'networkLocalhost';

        const fetchFn = vi.fn((url: string) => {
            if (url.includes('/DisplayPreferences')) {
                return Promise.resolve(jsonOk({}));
            }

            if (mode === 'networkLocalhost') {
                return Promise.reject(new TypeError('Failed to fetch'));
            }

            if (mode === 'http401') {
                return Promise.resolve(
                    new Response('Unauthorized', {
                        status: 401,
                        statusText: 'Unauthorized'
                    })
                );
            }

            if (mode === 'shuffleFail' && url.includes('/Items?')) {
                return Promise.reject(new TypeError('Failed to fetch'));
            }

            if (mode === 'mixFail' && url.includes('/InstantMix')) {
                return Promise.resolve(
                    new Response('Server Error', {
                        status: 500,
                        statusText: 'Internal Server Error'
                    })
                );
            }

            return Promise.resolve(jsonOk({}));
        });

        receiver = createReceiver({
            castRuntime: runtime,
            clientVersion: '4.1.0',
            createWebSocket,
            fetchFn,
            nowMs: () => now,
            renderer: createDomRenderer(document, true)
        });
        receiver.start();
        runtime.emitReady();

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-diag-1',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [{ Id: 'ep-1', Type: 'Episode' }] },
            serverAddress: 'http://localhost:8096'
        });
        await flushAsync();

        expect(receiver.getState().recoveryError).toMatchObject({
            guidance:
                "Chromecast can't reach localhost. Connect using your server's LAN IP or domain.",
            kind: 'network'
        });
        expect(document.body.classList.contains('error')).toBe(true);
        expect(document.getElementById('error-guidance')?.textContent).toBe(
            "Chromecast can't reach localhost. Connect using your server's LAN IP or domain."
        );
        expect(lastItem(runtime.sentMessages)?.message).toStrictEqual({
            message:
                'Cannot reach localhost from Chromecast. Connect using your server LAN IP or domain.',
            type: 'connectionerror'
        });

        mode = 'http401';
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-diag-2',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [MOVIE_A] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        expect(receiver.getState().recoveryError).toMatchObject({
            headline: 'Your Jellyfin sign-in expired',
            kind: 'auth',
            techCode: 'HTTP 401 · ConnectionFailed'
        });
        expect(document.getElementById('error-headline')?.textContent).toBe(
            'Your Jellyfin sign-in expired'
        );
        expect(lastItem(runtime.sentMessages)?.message).toStrictEqual({
            message: 'ConnectionFailed',
            type: 'playbackerror'
        });

        mode = 'shuffleFail';
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-diag-2',
            command: 'Shuffle',
            options: { items: [{ Id: 'art-1', Type: 'MusicArtist' }] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        expect(receiver.getState().recoveryError).toMatchObject({
            guidance:
                'Secure connection failed. Check that your server uses a publicly trusted HTTPS certificate.',
            kind: 'network'
        });
        expect(document.getElementById('error-guidance')?.textContent).toBe(
            'Secure connection failed. Check that your server uses a publicly trusted HTTPS certificate.'
        );
        expect(lastItem(runtime.sentMessages)?.message).toStrictEqual({
            message:
                'HTTPS connection to Jellyfin failed. Verify a publicly trusted certificate (not self-signed) and CORS.',
            type: 'connectionerror'
        });

        mode = 'mixFail';
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-diag-2',
            command: 'InstantMix',
            options: { items: [{ Id: 'alb-1', Type: 'MusicAlbum' }] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        expect(receiver.getState().recoveryError).toMatchObject({
            headline: 'Your Jellyfin server ran into an error',
            kind: 'fatal',
            techCode: 'HTTP 500 · InstantMixFailed'
        });
        expect(document.getElementById('error-headline')?.textContent).toBe(
            'Your Jellyfin server ran into an error'
        );
        expect(lastItem(runtime.sentMessages)?.message).toStrictEqual({
            message: 'InstantMixFailed',
            type: 'playbackerror'
        });
    });

    test('stops transcoder pings and ActiveEncodings on failed transcode reload, and clears client subtitles and overlays on LoadFailed', async () => {
        vi.useFakeTimers();

        const trickplayAssMovie: JellyfinItem = {
            ...MOVIE_A,
            Trickplay: {
                'src-tx-ass': {
                    '320': {
                        Height: 180,
                        Interval: 10_000,
                        ThumbnailCount: 50,
                        TileHeight: 5,
                        TileWidth: 5,
                        Width: 320
                    }
                }
            }
        };
        const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
        const sampleAss = [
            '[Script Info]',
            'PlayResX: 1920',
            'PlayResY: 1080',
            '[V4+ Styles]',
            'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
            'Style: Default,Arial,48,&H00FFFFFF,&H000000FF,&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,2,2,2,10,10,10,1',
            '[Events]',
            'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
            'Dialogue: 0,0:00:01.00,0:00:30.00,Default,,0,0,0,,Line'
        ].join('\n');
        const revokeSpy = vi.spyOn(URL, 'revokeObjectURL');
        const subtitleRenderer = {
            clear: vi.fn(),
            dispose: vi.fn(),
            loadVtt: vi.fn(),
            renderAtTime: vi.fn(),
            setAssTrack: vi.fn(),
            setPgsTrack: vi.fn(),
            setVttStyle: vi.fn()
        };
        let failPlaybackInfo = false;
        let playbackSessionIndex = 0;

        const fetchFn = vi.fn((url: string, init?: RequestInit) => {
            recordedCalls.push({
                headers: readRequestHeaders(init),
                keepalive: init?.keepalive,
                method: init?.method ?? 'GET',
                signal: init?.signal,
                url
            });

            if (url.endsWith('/Items/movie-a')) {
                return Promise.resolve(jsonOk(trickplayAssMovie));
            }

            if (url.includes('/Items/movie-a/PlaybackInfo')) {
                if (failPlaybackInfo) {
                    return Promise.resolve(
                        new Response('Server Error', {
                            status: 500,
                            statusText: 'Internal Server Error'
                        })
                    );
                }

                playbackSessionIndex += 1;

                return Promise.resolve(
                    jsonOk({
                        MediaSources: [
                            {
                                Container: 'mkv',
                                DefaultAudioStreamIndex: 1,
                                DefaultSubtitleStreamIndex: 5,
                                Id: 'src-tx-ass',
                                MediaStreams: [
                                    { Codec: 'h264', Index: 0, Type: 'Video' },
                                    { Codec: 'aac', Index: 1, Type: 'Audio' },
                                    { Codec: 'aac', Index: 2, Type: 'Audio' },
                                    {
                                        Codec: 'ass',
                                        DeliveryMethod: 'External',
                                        DeliveryUrl: '/subs/en.ass',
                                        Index: 5,
                                        Type: 'Subtitle'
                                    }
                                ],
                                RunTimeTicks: 36_000_000_000,
                                SupportsDirectPlay: false,
                                SupportsDirectStream: false,
                                SupportsTranscoding: true,
                                TranscodingContainer: 'mp4',
                                TranscodingSubProtocol: 'hls',
                                TranscodingUrl: '/videos/movie-a/main.m3u8'
                            }
                        ],
                        PlaySessionId: `ps-tx-cleanup-${playbackSessionIndex}`
                    })
                );
            }

            if (url.endsWith('/subs/en.ass')) {
                return Promise.resolve(
                    new Response(sampleAss, { status: 200 })
                );
            }

            if (url.includes('/Videos/movie-a/Trickplay/320/0.jpg')) {
                return Promise.resolve(
                    new Response(jpegBytes, {
                        headers: { 'Content-Type': 'image/jpeg' },
                        status: 200
                    })
                );
            }

            return Promise.resolve(jsonOk({}));
        });

        receiver = createReceiver({
            castRuntime: runtime,
            clientVersion: '4.1.1',
            createWebSocket,
            fetchFn,
            nowMs: () => now,
            renderer: createDomRenderer(document, true),
            subtitleRenderer
        });
        receiver.start();
        runtime.emitReady();

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-cleanup',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [trickplayAssMovie] },
            serverAddress: 'https://jellyfin.example'
        });
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);

        expect(receiver.getState().phase).toBe('playing');
        expect(subtitleRenderer.setAssTrack).toHaveBeenCalledTimes(1);

        now += 6_000;
        await vi.advanceTimersByTimeAsync(5_000);

        const pingsBeforeFail = recordedCalls.filter((c) =>
            c.url.includes('/Sessions/Playing/Ping')
        ).length;

        expect(pingsBeforeFail).toBe(1);

        failPlaybackInfo = true;
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-cleanup',
            command: 'SetAudioStreamIndex',
            options: { index: 2 },
            serverAddress: 'https://jellyfin.example'
        });
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);

        expect(receiver.getState().phase).toBe('idle');
        expect(
            recordedCalls.some(
                (c) =>
                    c.method === 'DELETE' &&
                    c.url.includes('ActiveEncodings') &&
                    c.url.includes('playSessionId=ps-tx-cleanup-1')
            )
        ).toBe(true);
        expect(subtitleRenderer.clear).toHaveBeenCalledTimes(1);

        now += 20_000;
        await vi.advanceTimersByTimeAsync(10_000);

        const pingsAfterFail = recordedCalls.filter((c) =>
            c.url.includes('/Sessions/Playing/Ping')
        ).length;

        expect(pingsAfterFail).toBe(pingsBeforeFail);

        failPlaybackInfo = false;
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-cleanup',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [trickplayAssMovie] },
            serverAddress: 'https://jellyfin.example'
        });
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-cleanup',
            command: 'Seek',
            options: { position: 45 },
            serverAddress: 'https://jellyfin.example'
        });
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);

        const blobBeforeLoadFail = receiver.getState().trickplayBlobUrl;

        expect(blobBeforeLoadFail).toMatch(/^blob:/);

        subtitleRenderer.clear.mockClear();
        revokeSpy.mockClear();
        runtime.loadError = new Error('CAF load rejected');
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-cleanup',
            command: 'SetAudioStreamIndex',
            options: { index: 2 },
            serverAddress: 'https://jellyfin.example'
        });
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);

        expect(receiver.getState().phase).toBe('idle');
        expect(receiver.getState().trickplayBlobUrl).toBeNull();
        expect(receiver.getState().trickplayPreview).toBeNull();
        expect(subtitleRenderer.clear).toHaveBeenCalledTimes(2);
        expect(revokeSpy).toHaveBeenCalledWith(blobBeforeLoadFail);
        expect(
            document
                .getElementById('trickplay-preview')
                ?.classList.contains('d-none')
        ).toBe(true);
        expect(receiver.getState().recoveryError).toMatchObject({
            kind: 'fatal',
            techCode: 'LOAD_FAILED: CAF load rejected'
        });
        expect(document.body.classList.contains('error')).toBe(true);
        expect(
            document.getElementById('error-tech-footer')?.textContent
        ).toContain('LOAD_FAILED');
    });

    test('recovers from LoadMediaOnPlayer rejection via surgical recovery ladder, ignores stale rejections, and wires Cinema Intros', async () => {
        const introItem: JellyfinItem = {
            Id: 'intro-1',
            MediaType: 'Video',
            Name: 'Cinema Trailer',
            RunTimeTicks: 300_000_000,
            Type: 'Trailer'
        };
        const playbackReqs: CapturedPlaybackInfoRequest[] = [];
        let loadAttempts = 0;

        const fetchFn = vi.fn((url: string, init?: RequestInit) => {
            if (url.includes('/Items/movie-a/Intros')) {
                return Promise.resolve(jsonOk({ Items: [introItem] }));
            }

            if (url.endsWith('/Items/intro-1')) {
                return Promise.resolve(jsonOk(introItem));
            }

            if (url.endsWith('/Items/movie-a')) {
                return Promise.resolve(jsonOk(MOVIE_A));
            }

            if (url.endsWith('/Items/movie-b')) {
                return Promise.resolve(jsonOk(MOVIE_B));
            }

            if (url.includes('/PlaybackInfo')) {
                const body = parseCapturedPlaybackInfoRequest(init?.body);

                playbackReqs.push(body);

                const forceTx = body.EnableDirectPlay === false;

                return Promise.resolve(
                    jsonOk({
                        MediaSources: [
                            forceTx
                                ? {
                                      Container: 'mkv',
                                      Id: 'src-tx-fallback',
                                      SupportsDirectPlay: false,
                                      SupportsDirectStream: false,
                                      SupportsTranscoding: true,
                                      TranscodingContainer: 'mp4',
                                      TranscodingSubProtocol: 'hls',
                                      TranscodingUrl:
                                          '/videos/movie-a/fallback.m3u8'
                                  }
                                : {
                                      Container: 'mp4',
                                      Id: 'src-dp',
                                      Protocol: 'Http',
                                      SupportsDirectPlay: true
                                  }
                        ],
                        PlaySessionId: `ps-rec-${playbackReqs.length}`
                    })
                );
            }

            return Promise.resolve(jsonOk({}));
        });

        let rejectStaleLoad: ((err: Error) => void) | undefined;
        const originalLoadMedia = runtime.loadMedia.bind(runtime);

        vi.spyOn(runtime, 'loadMedia').mockImplementation((spec) => {
            loadAttempts += 1;

            if (loadAttempts === 1) {
                return Promise.reject(new Error('CAF refused DirectPlay load'));
            }

            if (
                spec.customData.itemId === 'movie-b' &&
                rejectStaleLoad === undefined
            ) {
                return new Promise<void>((_resolve, reject) => {
                    rejectStaleLoad = reject;
                });
            }

            return originalLoadMedia(spec);
        });

        receiver = createReceiver({
            castRuntime: runtime,
            clientVersion: '4.3.0',
            createWebSocket,
            fetchFn,
            nowMs: () => now,
            renderer: createDomRenderer(document, true)
        });
        receiver.start();
        runtime.emitReady();

        // DirectPlay loadMedia rejects -> PlayerError triggers surgical recovery to forceTranscode -> succeeds!
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-rec',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [MOVIE_A] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();
        await flushAsync();

        expect(loadAttempts).toBe(2);
        expect(playbackReqs[1]?.EnableDirectPlay).toBe(false);
        expect(receiver.getState().phase).toBe('playing');
        expect(receiver.getState().session.playMethod).toBe('Transcode');

        // Stale loadMedia rejection after superseding item is ignored
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-rec',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [MOVIE_B] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-rec',
            command: 'Stop',
            options: {},
            serverAddress: 'https://jellyfin.example'
        });
        rejectStaleLoad?.(new Error('stale rejection'));
        await flushAsync();
        expect(receiver.getState().phase).toBe('idle');
        expect(receiver.getState().recoveryError).toBeNull();

        // Enable Cinema Intros and play a single Movie -> prepends intro and tracks feature title
        runtime.receiveCustomMessage(TINKERNORTH_CUSTOM_NAMESPACE, {
            command: 'UpdatePreferences',
            preferences: { enableCinemaIntros: true }
        });
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-rec',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [MOVIE_A] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        expect(receiver.getState().queue.items.map((i) => i.Id)).toStrictEqual([
            'intro-1',
            'movie-a'
        ]);
        expect(receiver.getState().cinemaIntroFeatureTitle).toBe('Movie A');
    });

    test('uses 30s cold-start stall watchdog for initial Transcode buffering without pre-first-frame seek nudge', async () => {
        vi.useFakeTimers();
        runtime.autoEmitOnLoad = false;

        const playbackRequests: CapturedPlaybackInfoRequest[] = [];
        const fetchFn = vi.fn((url: string, init?: RequestInit) => {
            if (url.endsWith('/Items/movie-a')) {
                return Promise.resolve(jsonOk(MOVIE_A));
            }

            if (url.includes('/PlaybackInfo')) {
                const req = parseCapturedPlaybackInfoRequest(init?.body);

                playbackRequests.push(req);

                return Promise.resolve(
                    jsonOk({
                        MediaSources: [
                            {
                                Container: 'mkv',
                                Id: 'src-4k-dovi-tx',
                                MediaStreams: [
                                    {
                                        Codec: 'hevc',
                                        Height: 2160,
                                        Index: 0,
                                        Type: 'Video',
                                        VideoRangeType: 'DOVIWithHDR10',
                                        Width: 3840
                                    }
                                ],
                                RunTimeTicks: 36_000_000_000,
                                SupportsDirectPlay: false,
                                SupportsDirectStream: false,
                                SupportsTranscoding: true,
                                TranscodingContainer: 'mp4',
                                TranscodingSubProtocol: 'hls',
                                TranscodingUrl: '/videos/movie-a/tx.m3u8'
                            }
                        ],
                        PlaySessionId: `ps-cold-tx-${playbackRequests.length}`
                    })
                );
            }

            return Promise.resolve(jsonOk({}));
        });

        receiver = createReceiver({
            castRuntime: runtime,
            clientVersion: '4.5.6',
            createWebSocket,
            fetchFn,
            nowMs: () => now,
            renderer: createDomRenderer(document, true)
        });
        receiver.start();

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'PlayNow',
            maxBitrate: 40_000_000,
            options: { items: [MOVIE_A] },
            serverAddress: 'https://jellyfin.example'
        });
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);

        expect(receiver.getState().phase).toBe('loading');
        expect(receiver.getState().hasRenderedFirstFrame).toBe(false);
        expect(receiver.getState().session.playMethod).toBe('Transcode');
        expect(playbackRequests).toHaveLength(1);

        runtime.emitBuffering();
        expect(receiver.getState().phase).toBe('buffering');

        // At 15s (STALL_WATCHDOG_MS) and 29s, cold-start transcode is still within its 30s grace period
        await vi.advanceTimersByTimeAsync(STALL_WATCHDOG_MS);
        expect(receiver.getState().phase).toBe('buffering');
        expect(runtime.seekCalls).toStrictEqual([]);
        expect(receiver.getState().recovery.stallNudgeUsed).toBe(false);
        expect(playbackRequests).toHaveLength(1);

        await vi.advanceTimersByTimeAsync(
            INITIAL_TRANSCODE_STALL_WATCHDOG_MS - STALL_WATCHDOG_MS - 1_000
        );
        expect(receiver.getState().phase).toBe('buffering');
        expect(playbackRequests).toHaveLength(1);

        // At 30s (INITIAL_TRANSCODE_STALL_WATCHDOG_MS), stall fires and escalates directly without a +0.1s seek nudge
        await vi.advanceTimersByTimeAsync(1_000);
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);

        expect(runtime.seekCalls).toStrictEqual([]);
        expect(receiver.getState().recovery.stallNudgeUsed).toBe(false);
        expect(receiver.getState().recovery.overrides.disableDolbyVision).toBe(
            true
        );
        expect(playbackRequests).toHaveLength(2);
    });

    test('keeps 15s stall watchdog for initial DirectPlay buffering and mid-playback Transcode rebuffers', async () => {
        vi.useFakeTimers();
        runtime.autoEmitOnLoad = false;

        let mode: 'direct' | 'transcode' = 'direct';
        const playbackRequests: CapturedPlaybackInfoRequest[] = [];
        const fetchFn = vi.fn((url: string, init?: RequestInit) => {
            if (url.endsWith('/Items/movie-a')) {
                return Promise.resolve(jsonOk(MOVIE_A));
            }

            if (url.endsWith('/Items/movie-b')) {
                return Promise.resolve(jsonOk(MOVIE_B));
            }

            if (url.includes('/PlaybackInfo')) {
                const req = parseCapturedPlaybackInfoRequest(init?.body);

                playbackRequests.push(req);

                if (mode === 'direct') {
                    return Promise.resolve(
                        jsonOk({
                            MediaSources: [
                                {
                                    Container: 'mp4',
                                    Id: 'src-direct-hdr',
                                    MediaStreams: [
                                        {
                                            Codec: 'hevc',
                                            Height: 2160,
                                            Index: 0,
                                            Type: 'Video',
                                            VideoRangeType: 'HDR10',
                                            Width: 3840
                                        }
                                    ],
                                    Protocol: 'Http',
                                    RunTimeTicks: 36_000_000_000,
                                    SupportsDirectPlay: true,
                                    SupportsDirectStream: true,
                                    SupportsTranscoding: true
                                }
                            ],
                            PlaySessionId: `ps-dp-${playbackRequests.length}`
                        })
                    );
                }

                return Promise.resolve(
                    jsonOk({
                        MediaSources: [
                            {
                                Container: 'mkv',
                                Id: 'src-mid-tx',
                                MediaStreams: [
                                    {
                                        Codec: 'hevc',
                                        Height: 2160,
                                        Index: 0,
                                        Type: 'Video',
                                        VideoRangeType: 'HDR10',
                                        Width: 3840
                                    }
                                ],
                                RunTimeTicks: 42_000_000_000,
                                SupportsDirectPlay: false,
                                SupportsDirectStream: false,
                                SupportsTranscoding: true,
                                TranscodingContainer: 'mp4',
                                TranscodingSubProtocol: 'hls',
                                TranscodingUrl: '/videos/movie-b/tx.m3u8'
                            }
                        ],
                        PlaySessionId: `ps-tx-${playbackRequests.length}`
                    })
                );
            }

            return Promise.resolve(jsonOk({}));
        });

        receiver = createReceiver({
            castRuntime: runtime,
            clientVersion: '4.5.6',
            createWebSocket,
            fetchFn,
            nowMs: () => now,
            renderer: createDomRenderer(document, true)
        });
        receiver.start();

        // 1. Initial DirectPlay buffering still fires at 15s (and skips +0.1s nudge before first frame)
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'PlayNow',
            maxBitrate: 40_000_000,
            options: { items: [MOVIE_A] },
            serverAddress: 'https://jellyfin.example'
        });
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);

        expect(receiver.getState().hasRenderedFirstFrame).toBe(false);
        expect(receiver.getState().session.playMethod).toBe('DirectPlay');
        runtime.emitBuffering();

        await vi.advanceTimersByTimeAsync(STALL_WATCHDOG_MS - 1_000);
        expect(receiver.getState().phase).toBe('buffering');
        expect(playbackRequests).toHaveLength(1);

        await vi.advanceTimersByTimeAsync(1_000);
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);

        expect(runtime.seekCalls).toStrictEqual([]);
        expect(receiver.getState().recovery.stallNudgeUsed).toBe(false);
        expect(receiver.getState().recovery.overrides.disableHdr).toBe(true);
        expect(playbackRequests).toHaveLength(2);

        // 2. Mid-playback Transcode rebuffer (after hasRenderedFirstFrame === true) fires at 15s and issues +0.1s nudge first
        mode = 'transcode';
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'PlayNow',
            maxBitrate: 40_000_000,
            options: { items: [MOVIE_B] },
            serverAddress: 'https://jellyfin.example'
        });
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);

        expect(receiver.getState().session.playMethod).toBe('Transcode');
        runtime.emitPlaying(0);
        runtime.emitTimeUpdate(40);
        expect(receiver.getState().hasRenderedFirstFrame).toBe(true);

        const requestsBeforeRebuffer = playbackRequests.length;

        runtime.emitBuffering();
        expect(receiver.getState().phase).toBe('buffering');

        await vi.advanceTimersByTimeAsync(STALL_WATCHDOG_MS);
        expect(runtime.seekCalls).toStrictEqual([40.1]);
        expect(receiver.getState().recovery.stallNudgeUsed).toBe(true);
        expect(receiver.getState().phase).toBe('buffering');
        expect(playbackRequests).toHaveLength(requestsBeforeRebuffer);

        // Second 15s stall while still buffering escalates to surgical recovery
        await vi.advanceTimersByTimeAsync(STALL_WATCHDOG_MS);
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);

        expect(receiver.getState().recovery.overrides.disableHdr).toBe(true);
        expect(playbackRequests).toHaveLength(requestsBeforeRebuffer + 1);
    });

    test('uses 30s stall watchdog and skips +0.1s seek nudge during mid-playback Transcode stream reloads (isChangingStream === true)', async () => {
        vi.useFakeTimers();
        runtime.autoEmitOnLoad = false;

        const playbackRequests: CapturedPlaybackInfoRequest[] = [];
        const fetchFn = vi.fn((url: string, init?: RequestInit) => {
            if (url.endsWith('/Items/movie-a')) {
                return Promise.resolve(jsonOk(MOVIE_A));
            }

            if (url.includes('/PlaybackInfo')) {
                const req = parseCapturedPlaybackInfoRequest(init?.body);

                playbackRequests.push(req);

                return Promise.resolve(
                    jsonOk({
                        MediaSources: [
                            {
                                Container: 'mkv',
                                DefaultAudioStreamIndex: 1,
                                Id: 'src-mid-reload-tx',
                                MediaStreams: [
                                    {
                                        Codec: 'hevc',
                                        Height: 2160,
                                        Index: 0,
                                        Type: 'Video',
                                        VideoRangeType: 'HDR10',
                                        Width: 3840
                                    },
                                    {
                                        Channels: 6,
                                        Codec: 'eac3',
                                        Index: 1,
                                        Language: 'eng',
                                        Type: 'Audio'
                                    },
                                    {
                                        Channels: 6,
                                        Codec: 'eac3',
                                        Index: 2,
                                        Language: 'fra',
                                        Type: 'Audio'
                                    }
                                ],
                                RunTimeTicks: 36_000_000_000,
                                SupportsDirectPlay: false,
                                SupportsDirectStream: false,
                                SupportsTranscoding: true,
                                TranscodingContainer: 'mp4',
                                TranscodingSubProtocol: 'hls',
                                TranscodingUrl: '/videos/movie-a/tx.m3u8'
                            }
                        ],
                        PlaySessionId: `ps-reload-tx-${playbackRequests.length}`
                    })
                );
            }

            return Promise.resolve(jsonOk({}));
        });

        receiver = createReceiver({
            castRuntime: runtime,
            clientVersion: '4.5.6',
            createWebSocket,
            fetchFn,
            nowMs: () => now,
            renderer: createDomRenderer(document, true)
        });
        receiver.start();

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'PlayNow',
            maxBitrate: 40_000_000,
            options: { items: [MOVIE_A] },
            serverAddress: 'https://jellyfin.example'
        });
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);

        runtime.emitPlaying(0);
        runtime.emitTimeUpdate(60);
        expect(receiver.getState().hasRenderedFirstFrame).toBe(true);
        expect(receiver.getState().session.isChangingStream).toBe(false);
        expect(playbackRequests).toHaveLength(1);

        // Trigger a mid-playback Transcode stream reload via audio track switch
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'SetAudioStreamIndex',
            options: { index: 2 },
            serverAddress: 'https://jellyfin.example'
        });
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);

        expect(playbackRequests).toHaveLength(2);
        expect(receiver.getState().phase).toBe('loading');
        expect(receiver.getState().hasRenderedFirstFrame).toBe(true);
        expect(receiver.getState().session.isChangingStream).toBe(true);
        expect(receiver.getState().session.playMethod).toBe('Transcode');

        runtime.emitBuffering();
        expect(receiver.getState().phase).toBe('buffering');

        // At 15s (STALL_WATCHDOG_MS) and 29s, stream-reload Transcode is still inside its 30s grace window
        await vi.advanceTimersByTimeAsync(STALL_WATCHDOG_MS);
        expect(receiver.getState().phase).toBe('buffering');
        expect(runtime.seekCalls).toStrictEqual([]);
        expect(receiver.getState().recovery.stallNudgeUsed).toBe(false);
        expect(playbackRequests).toHaveLength(2);

        await vi.advanceTimersByTimeAsync(
            INITIAL_TRANSCODE_STALL_WATCHDOG_MS - STALL_WATCHDOG_MS - 1_000
        );
        expect(receiver.getState().phase).toBe('buffering');
        expect(playbackRequests).toHaveLength(2);

        // At 30s, stall fires, NEVER issues a bogus +0.1s PlayerSeek nudge, and escalates directly to recovery
        await vi.advanceTimersByTimeAsync(1_000);
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);

        expect(runtime.seekCalls).toStrictEqual([]);
        expect(receiver.getState().recovery.stallNudgeUsed).toBe(false);
        expect(receiver.getState().recovery.overrides.disableHdr).toBe(true);
        expect(playbackRequests).toHaveLength(3);
    });
});
