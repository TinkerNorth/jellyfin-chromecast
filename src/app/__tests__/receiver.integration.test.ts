// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
    LEGACY_CONNECTSDK_NAMESPACE,
    TINKERNORTH_CUSTOM_NAMESPACE
} from '../../cast/connectSdkAdapter';
import { formatClockTime } from '../../domain/formatting';
import type {
    JellyfinItem,
    PlaybackInfoRequest,
    PlaybackInfoResponse
} from '../../jellyfin/types';
import { FakeCastRuntime, mountReceiverDom } from '../../test/fakeCastRuntime';
import { createDomRenderer } from '../../ui/renderer';
import {
    createReceiver,
    STALL_WATCHDOG_MS,
    type ReceiverController
} from '../receiver';

const MOVIE_A: JellyfinItem = {
    BackdropImageTags: ['bd-a'],
    Id: 'movie-a',
    ImageTags: { Primary: 'pri-a' },
    MediaType: 'Video',
    Name: 'Movie A',
    RunTimeTicks: 36_000_000_000,
    Type: 'Movie'
};

const MOVIE_B: JellyfinItem = {
    BackdropImageTags: ['bd-b'],
    Id: 'movie-b',
    ImageTags: { Primary: 'pri-b' },
    MediaType: 'Video',
    Name: 'Movie B',
    RunTimeTicks: 42_000_000_000,
    Type: 'Movie'
};

/**
 * Drain queued microtasks and macrotasks.
 * @returns Promise resolving once async handlers settle.
 */
async function flushAsync(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Create a JSON Fetch Response.
 * @param body - Serializable payload.
 * @returns Fetch Response.
 */
function jsonOk(body: unknown): Response {
    return new Response(JSON.stringify(body), {
        headers: { 'Content-Type': 'application/json' },
        status: 200
    });
}

describe('createReceiver end-to-end integration', () => {
    let runtime: FakeCastRuntime;
    let receiver: ReceiverController;
    let recordedCalls: {
        readonly headers: Record<string, string>;
        readonly keepalive?: boolean;
        readonly method: string;
        readonly signal?: AbortSignal | null;
        readonly url: string;
    }[];
    let now: number;

    beforeEach(() => {
        mountReceiverDom(document);
        runtime = new FakeCastRuntime();
        runtime.autoEmitOnLoad = true;
        recordedCalls = [];
        now = 10_000;
    });

    afterEach(() => {
        receiver.dispose();
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    test('switches Movie A transcode to Movie B seamlessly, keeps UI out of waiting, sets activeTrackIds=[], and cleans up on dispose', async () => {
        const transcodeA: PlaybackInfoResponse = {
            MediaSources: [
                {
                    Container: 'mkv',
                    DefaultSubtitleStreamIndex: null,
                    Id: 'src-a',
                    MediaStreams: [
                        {
                            DeliveryMethod: 'External',
                            DeliveryUrl: '/subs/a.vtt',
                            DisplayTitle: 'English',
                            Index: 2,
                            Language: 'eng',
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
            PlaySessionId: 'ps-a'
        };
        const directB: PlaybackInfoResponse = {
            MediaSources: [
                {
                    Container: 'mp4',
                    DefaultSubtitleStreamIndex: null,
                    Id: 'src-b',
                    MediaStreams: [],
                    Protocol: 'Http',
                    RunTimeTicks: 42_000_000_000,
                    SupportsDirectPlay: true,
                    SupportsDirectStream: true,
                    SupportsTranscoding: true
                }
            ],
            PlaySessionId: 'ps-b'
        };

        const fetchFn = vi.fn((url: string, init?: RequestInit) => {
            recordedCalls.push({
                headers: (init?.headers ?? {}) as Record<string, string>,
                keepalive: init?.keepalive,
                method: init?.method ?? 'GET',
                signal: init?.signal,
                url
            });

            if (url.endsWith('/Items/movie-a')) {
                return Promise.resolve(jsonOk(MOVIE_A));
            }

            if (url.endsWith('/Items/movie-b')) {
                return Promise.resolve(jsonOk(MOVIE_B));
            }

            if (url.includes('/Items/movie-a/PlaybackInfo')) {
                return Promise.resolve(jsonOk(transcodeA));
            }

            if (url.includes('/Items/movie-b/PlaybackInfo')) {
                return Promise.resolve(jsonOk(directB));
            }

            return Promise.resolve(jsonOk({}));
        });

        receiver = createReceiver({
            castRuntime: runtime,
            clientVersion: '3.0.0',
            fetchFn,
            nowMs: () => now,
            renderer: createDomRenderer(document, true)
        });
        receiver.start();
        runtime.emitReady();

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [MOVIE_A] },
            receiverName: null,
            serverAddress: 'https://jellyfin.example'
        });

        await flushAsync();

        expect(document.body.className).toBe('playback');
        expect(runtime.loadSpecs).toHaveLength(1);
        expect(runtime.loadSpecs[0]?.activeTrackIds).toStrictEqual([]);
        expect(runtime.loadSpecs[0]?.hlsSegmentFormat).toBe('FMP4');

        const authProvider = runtime.getAuthHeaderProvider();

        expect(
            authProvider?.getAuthorizationHeader(
                'https://jellyfin.example/videos/movie-a/main.m3u8'
            )
        ).toContain('MediaBrowser ');
        expect(
            authProvider?.getAuthorizationHeader(
                'https://jellyfin.example.evil.com/videos/movie-a/main.m3u8'
            )
        ).toBeNull();
        expect(
            authProvider?.getAuthorizationHeader(
                'https://other-cdn.example/sub.vtt'
            )
        ).toBeNull();

        runtime.emitTimeUpdate(45);
        now += 6_000;
        runtime.emitTimeUpdate(51);

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'SetSubtitleStreamIndex',
            options: { index: 2 },
            serverAddress: 'https://jellyfin.example'
        });
        expect(runtime.appliedTextTracks.at(-1)?.trackIndex).toBe(2);

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'ToggleStats',
            options: {},
            serverAddress: 'https://jellyfin.example'
        });
        expect(
            document
                .getElementById('stats-overlay')
                ?.classList.contains('d-none')
        ).toBe(false);

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'PlayNow',
            options: { items: [MOVIE_B] },
            serverAddress: 'https://jellyfin.example'
        });

        await flushAsync();

        expect(document.body.className).toBe('playback');
        expect(runtime.loadSpecs).toHaveLength(2);
        expect(runtime.loadSpecs[1]?.customData.itemId).toBe('movie-b');
        expect(
            recordedCalls.some(
                (c) =>
                    c.method === 'DELETE' &&
                    c.url.includes('ActiveEncodings') &&
                    c.url.includes('playSessionId=ps-a')
            )
        ).toBe(true);
        expect(
            recordedCalls.some((c) =>
                c.url.includes('/Sessions/Playing/Stopped')
            )
        ).toBe(true);

        receiver.dispose();
        expect(runtime.customListenerCount()).toBe(0);
        expect(runtime.playerSubscriberCount()).toBe(0);
        expect(runtime.systemSubscriberCount()).toBe(0);
        expect(runtime.hasInterceptors()).toBe(false);
        expect(runtime.getAuthHeaderProvider()).toBeNull();
    });

    test('aborts superseded Movie A HTTP fetch via AbortSignal when PlayNow(B) arrives mid-flight', async () => {
        let movieASignal: AbortSignal | undefined;
        let resolveMovieA: ((res: Response) => void) | undefined;

        const fetchFn = vi.fn((url: string, init?: RequestInit) => {
            if (url.endsWith('/Items/movie-a')) {
                movieASignal = init?.signal ?? undefined;

                return new Promise<Response>((resolve, reject) => {
                    resolveMovieA = resolve;
                    init?.signal?.addEventListener('abort', () => {
                        reject(new DOMException('Aborted', 'AbortError'));
                    });
                });
            }

            if (url.endsWith('/Items/movie-b')) {
                return Promise.resolve(jsonOk(MOVIE_B));
            }

            if (url.includes('/Items/movie-b/PlaybackInfo')) {
                return Promise.resolve(
                    jsonOk({
                        MediaSources: [
                            {
                                Container: 'mp4',
                                Id: 'src-b',
                                Protocol: 'Http',
                                SupportsDirectPlay: true
                            }
                        ],
                        PlaySessionId: 'ps-b'
                    })
                );
            }

            return Promise.resolve(jsonOk({}));
        });

        receiver = createReceiver({
            castRuntime: runtime,
            clientVersion: '3.0.0',
            fetchFn,
            nowMs: () => now,
            renderer: createDomRenderer(document, true)
        });
        receiver.start();

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [MOVIE_A] },
            serverAddress: 'https://jellyfin.example'
        });

        await flushAsync();
        expect(document.body.className).toBe('loading');
        expect(movieASignal?.aborted).toBe(false);

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [MOVIE_B] },
            serverAddress: 'https://jellyfin.example'
        });

        await flushAsync();

        expect(movieASignal?.aborted).toBe(true);
        resolveMovieA?.(jsonOk(MOVIE_A));
        await flushAsync();

        expect(runtime.loadSpecs).toHaveLength(1);
        expect(runtime.loadSpecs[0]?.customData.itemId).toBe('movie-b');
        expect(document.body.className).toBe('playback');
    });

    test('handles CAF interceptors, LiveStream opening, Shuffle, InstantMix, smart Episodes, and errors', async () => {
        const fetchFn = vi.fn((url: string) => {
            if (url.includes('/Users/Me')) {
                return Promise.resolve(
                    jsonOk({
                        Configuration: { EnableNextEpisodeAutoPlay: true }
                    })
                );
            }

            if (url.includes('/Shows/series-1/Episodes')) {
                return Promise.resolve(
                    jsonOk({
                        Items: [
                            { Id: 'ep-1', Name: 'Ep 1', Type: 'Episode' },
                            { Id: 'ep-2', Name: 'Ep 2', Type: 'Episode' }
                        ]
                    })
                );
            }

            if (url.includes('/Items?')) {
                return Promise.resolve(
                    jsonOk({
                        Items: [
                            {
                                Id: 'ep-1',
                                Name: 'Ep 1',
                                SeriesId: 'series-1',
                                Type: 'Episode'
                            }
                        ]
                    })
                );
            }

            if (url.includes('/InstantMix')) {
                return Promise.resolve(jsonOk({ Items: [MOVIE_A] }));
            }

            if (url.endsWith('/Items/ep-1') || url.endsWith('/Items/ep-2')) {
                return Promise.resolve(
                    jsonOk({
                        Id: url.endsWith('/ep-1') ? 'ep-1' : 'ep-2',
                        MediaType: 'Video',
                        Name: 'Episode',
                        Type: 'Episode'
                    })
                );
            }

            if (url.includes('/PlaybackInfo')) {
                return Promise.resolve(
                    jsonOk({
                        MediaSources: [
                            {
                                Container: 'mkv',
                                Id: 'live-src',
                                MediaStreams: [
                                    {
                                        DeliveryMethod: 'Encode',
                                        Index: 3,
                                        Type: 'Subtitle'
                                    }
                                ],
                                OpenToken: 'open-1',
                                RequiresOpening: true,
                                SupportsTranscoding: true,
                                TranscodingContainer: 'mp4',
                                TranscodingSubProtocol: 'http',
                                TranscodingUrl: '/videos/ep-1/stream.mp4'
                            }
                        ],
                        PlaySessionId: 'ps-live'
                    })
                );
            }

            if (url.includes('/LiveStreams/Open')) {
                return Promise.resolve(
                    jsonOk({
                        MediaSource: {
                            Container: 'mkv',
                            Id: 'live-opened',
                            LiveStreamId: 'ls-1',
                            MediaStreams: [
                                {
                                    DeliveryMethod: 'Encode',
                                    Index: 3,
                                    Type: 'Subtitle'
                                }
                            ],
                            SupportsTranscoding: true,
                            TranscodingContainer: 'mp4',
                            TranscodingSubProtocol: 'http',
                            TranscodingUrl: '/videos/ep-1/live.mp4'
                        }
                    })
                );
            }

            return Promise.resolve(jsonOk(MOVIE_A));
        });

        receiver = createReceiver({
            castRuntime: runtime,
            clientVersion: '3.0.0',
            fetchFn,
            nowMs: () => now,
            renderer: createDomRenderer(document, true)
        });
        receiver.start();

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, '{bad-json');
        expect(
            runtime.sentMessages.some((m) => m.message.type === 'error')
        ).toBe(true);

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [{ Id: 'ep-1', Type: 'Episode' }] },
            serverAddress: 'https://jellyfin.example'
        });

        await flushAsync();

        expect(runtime.loadSpecs).toHaveLength(1);
        expect(runtime.loadSpecs[0]?.customData.liveStreamId).toBe('ls-1');

        expect(runtime.triggerSeekInterceptor(90)).toBe(true);
        await flushAsync();
        expect(runtime.loadSpecs).toHaveLength(2);

        expect(runtime.triggerEditTracksInterceptor([3])).toBe(true);
        await flushAsync();
        expect(runtime.loadSpecs).toHaveLength(3);

        expect(runtime.triggerQueueJumpInterceptor(1)).toBe(true);
        await flushAsync();
        expect(receiver.getState().queue.currentIndex).toBe(1);

        expect(runtime.triggerQueueJumpInterceptor(-1)).toBe(true);
        await flushAsync();
        expect(receiver.getState().queue.currentIndex).toBe(0);

        expect(runtime.triggerQueueJumpInterceptor(0)).toBe(false);

        runtime.emitVolumeChanged(0.6, false);
        expect(
            runtime.sentMessages.some((m) => m.message.type === 'volumechange')
        ).toBe(true);

        runtime.triggerStopInterceptor();
        expect(receiver.getState().phase).toBe('idle');

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'Shuffle',
            options: { items: [{ Id: 'art-1', Type: 'MusicArtist' }] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'InstantMix',
            options: { items: [{ Id: 'alb-1', Type: 'MusicAlbum' }] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();
        expect(runtime.loadSpecs.length).toBeGreaterThanOrEqual(4);
    });

    test('covers bitrate probe caching, DisplayContent, Identify backdrop rotation, PlayNext, PlaybackInfo errors, load failure, and transcoder ping', async () => {
        let playbackMode: 'errorCode' | 'networkFail' | 'noSources' | 'ok' =
            'ok';

        const fetchFn = vi.fn((url: string) => {
            if (url.includes('/Playback/BitrateTest')) {
                now += 2_500;

                return Promise.resolve(new Response(new ArrayBuffer(500_000)));
            }

            if (url.includes('/Items?')) {
                return Promise.resolve(jsonOk({ Items: [MOVIE_A] }));
            }

            if (url.endsWith('/Items/movie-a')) {
                return Promise.resolve(jsonOk(MOVIE_A));
            }

            if (url.includes('/PlaybackInfo')) {
                if (playbackMode === 'errorCode') {
                    return Promise.resolve(jsonOk({ ErrorCode: 'NotAllowed' }));
                }

                if (playbackMode === 'noSources') {
                    return Promise.resolve(
                        jsonOk({ MediaSources: [], PlaySessionId: 'ps-empty' })
                    );
                }

                if (playbackMode === 'networkFail') {
                    return Promise.reject(new Error('offline'));
                }

                return Promise.resolve(
                    jsonOk({
                        MediaSources: [
                            {
                                Container: 'mkv',
                                Id: 'src-tx',
                                SupportsTranscoding: true,
                                TranscodingContainer: 'mp4',
                                TranscodingSubProtocol: 'hls',
                                TranscodingUrl: '/videos/movie-a/main.m3u8'
                            }
                        ],
                        PlaySessionId: 'ps-ping-1'
                    })
                );
            }

            return Promise.resolve(jsonOk({}));
        });

        const renderer = createDomRenderer(document, true);
        const fastRenderer = {
            ...renderer,
            preloadImage: (url: string | null): Promise<string | null> =>
                Promise.resolve(url)
        };

        receiver = createReceiver({
            castRuntime: runtime,
            clientVersion: '3.0.0',
            fetchFn,
            nowMs: () => now,
            renderer: fastRenderer
        });
        receiver.start();

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'DisplayContent',
            options: { ItemId: 'movie-a' },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();
        expect(document.body.className).toBe('details');

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'Identify',
            options: {},
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();
        expect(document.body.className).toBe('waiting');
        expect(
            document.getElementById('waiting-description')?.textContent
        ).toBe('Movie A');

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'PlayNext',
            options: { items: [MOVIE_B] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();
        expect(receiver.getState().queue.items).toHaveLength(1);

        playbackMode = 'errorCode';
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'PlayNow',
            options: { items: [MOVIE_A] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();
        expect(
            runtime.sentMessages.some(
                (m) =>
                    m.message.type === 'playbackerror' &&
                    m.message.message === 'NotAllowed'
            )
        ).toBe(true);

        playbackMode = 'noSources';
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'PlayNow',
            options: { items: [MOVIE_A] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();
        expect(
            runtime.sentMessages.some(
                (m) =>
                    m.message.type === 'playbackerror' &&
                    m.message.message === 'NoCompatibleStream'
            )
        ).toBe(true);

        playbackMode = 'networkFail';
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'PlayNow',
            options: { items: [MOVIE_A] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();
        expect(
            runtime.sentMessages.some(
                (m) => m.message.type === 'connectionerror'
            )
        ).toBe(true);

        playbackMode = 'ok';
        runtime.loadError = new Error('CAF load rejected');
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'PlayNow',
            options: { items: [MOVIE_A] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();
        expect(
            runtime.sentMessages.some(
                (m) =>
                    m.message.type === 'playbackerror' &&
                    m.message.message === 'LoadFailed'
            )
        ).toBe(true);

        runtime.loadError = null;
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'PlayNow',
            options: { items: [MOVIE_A] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();
        expect(document.body.className).toBe('playback');

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'Seek',
            options: { position: 30 },
            serverAddress: 'https://jellyfin.example'
        });
        expect(runtime.seekCalls).toStrictEqual([30]);

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'Pause',
            options: {},
            serverAddress: 'https://jellyfin.example'
        });
        expect(runtime.pauseCalls).toHaveLength(1);

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'Unpause',
            options: {},
            serverAddress: 'https://jellyfin.example'
        });
        expect(runtime.playCalls).toHaveLength(1);

        runtime.emitBuffering();
        expect(receiver.getState().phase).toBe('buffering');

        runtime.emitError(false, 'DECODE_FAIL');
        expect(
            runtime.sentMessages.some(
                (m) =>
                    m.message.type === 'playbackerror' &&
                    m.message.message === 'DECODE_FAIL'
            )
        ).toBe(true);
    });

    test('flushes keepalive stop and ActiveEncodings on Cast SHUTDOWN and explicit shutdown() once and cleans up all listeners', async () => {
        const transcodePlayback: PlaybackInfoResponse = {
            MediaSources: [
                {
                    Container: 'mkv',
                    Id: 'src-tx',
                    SupportsTranscoding: true,
                    TranscodingContainer: 'mp4',
                    TranscodingSubProtocol: 'hls',
                    TranscodingUrl: '/videos/movie-a/main.m3u8'
                }
            ],
            PlaySessionId: 'ps-shutdown-1'
        };

        const fetchFn = vi.fn((url: string, init?: RequestInit) => {
            recordedCalls.push({
                headers: (init?.headers ?? {}) as Record<string, string>,
                keepalive: init?.keepalive,
                method: init?.method ?? 'GET',
                signal: init?.signal,
                url
            });

            if (url.endsWith('/Items/movie-a')) {
                return Promise.resolve(jsonOk(MOVIE_A));
            }

            if (url.includes('/PlaybackInfo')) {
                return Promise.resolve(jsonOk(transcodePlayback));
            }

            return Promise.resolve(jsonOk({}));
        });

        receiver = createReceiver({
            castRuntime: runtime,
            clientVersion: '3.1.0',
            fetchFn,
            nowMs: () => now,
            renderer: createDomRenderer(document, true)
        });
        receiver.start();
        receiver.start();

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [MOVIE_A] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        runtime.currentTimeSec = 120;
        runtime.emitShutdown();
        receiver.shutdown();
        receiver.dispose();

        const keepaliveStopCalls = recordedCalls.filter(
            (c) =>
                c.url.includes('/Sessions/Playing/Stopped') &&
                c.keepalive === true
        );
        const keepaliveEncodingCalls = recordedCalls.filter(
            (c) =>
                c.method === 'DELETE' &&
                c.url.includes('ActiveEncodings') &&
                c.url.includes('playSessionId=ps-shutdown-1') &&
                c.keepalive === true
        );

        expect(keepaliveStopCalls).toHaveLength(1);
        expect(keepaliveEncodingCalls).toHaveLength(1);
        expect(runtime.customListenerCount()).toBe(0);
        expect(runtime.playerSubscriberCount()).toBe(0);
        expect(runtime.systemSubscriberCount()).toBe(0);
        expect(runtime.hasInterceptors()).toBe(false);
        expect(runtime.getAuthHeaderProvider()).toBeNull();

        recordedCalls = [];

        const runtime2 = new FakeCastRuntime();

        runtime2.autoEmitOnLoad = true;

        const receiver2 = createReceiver({
            castRuntime: runtime2,
            clientVersion: '3.1.0',
            fetchFn,
            renderer: createDomRenderer(document, true)
        });

        receiver2.start();
        runtime2.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [MOVIE_A] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        receiver2.shutdown();
        receiver2.shutdown();
        receiver2.start();
        receiver2.dispatch({ type: 'ToggleStatsRequested' });

        expect(
            recordedCalls.filter(
                (c) =>
                    c.url.includes('/Sessions/Playing/Stopped') &&
                    c.keepalive === true
            )
        ).toHaveLength(1);
        expect(
            recordedCalls.filter(
                (c) =>
                    c.method === 'DELETE' &&
                    c.url.includes('ActiveEncodings') &&
                    c.keepalive === true
            )
        ).toHaveLength(1);
        expect(runtime2.customListenerCount()).toBe(0);
        expect(runtime2.hasInterceptors()).toBe(false);
    });

    test('runs transcoder ping interval with 5s gap throttling, swallows server failures, and stops pinging on Stop', async () => {
        vi.useFakeTimers();

        let pingCalls = 0;

        const fetchFn = vi.fn((url: string, init?: RequestInit) => {
            recordedCalls.push({
                headers: (init?.headers ?? {}) as Record<string, string>,
                keepalive: init?.keepalive,
                method: init?.method ?? 'GET',
                signal: init?.signal,
                url
            });

            if (url.endsWith('/Items/movie-a')) {
                return Promise.resolve(jsonOk(MOVIE_A));
            }

            if (url.includes('/PlaybackInfo')) {
                return Promise.resolve(
                    jsonOk({
                        MediaSources: [
                            {
                                Container: 'mkv',
                                Id: 'src-tx',
                                SupportsTranscoding: true,
                                TranscodingContainer: 'mp4',
                                TranscodingSubProtocol: 'hls',
                                TranscodingUrl: '/videos/movie-a/main.m3u8'
                            }
                        ],
                        PlaySessionId: 'ps-ping'
                    })
                );
            }

            if (url.includes('/Sessions/Playing/Ping')) {
                pingCalls += 1;

                return Promise.resolve(new Response('err', { status: 500 }));
            }

            if (url.includes('/Sessions/Capabilities/Full')) {
                return Promise.resolve(new Response('err', { status: 500 }));
            }

            if (url.includes('/Sessions/Playing')) {
                return Promise.resolve(new Response('err', { status: 500 }));
            }

            return Promise.resolve(jsonOk({}));
        });

        receiver = createReceiver({
            castRuntime: runtime,
            clientVersion: '3.1.0',
            fetchFn,
            nowMs: () => now,
            renderer: createDomRenderer(document, true)
        });
        receiver.start();

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [MOVIE_A] },
            serverAddress: 'https://jellyfin.example'
        });

        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);
        expect(receiver.getState().phase).toBe('playing');

        now += 3_000;
        await vi.advanceTimersByTimeAsync(1_000);
        expect(pingCalls).toBe(0);

        now += 2_500;
        await vi.advanceTimersByTimeAsync(1_000);
        expect(pingCalls).toBe(1);

        now += 1_000;
        await vi.advanceTimersByTimeAsync(1_000);
        expect(pingCalls).toBe(1);

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'Stop',
            options: {},
            serverAddress: 'https://jellyfin.example'
        });
        expect(runtime.stopCalls).toHaveLength(1);

        now += 10_000;
        await vi.advanceTimersByTimeAsync(2_000);
        expect(pingCalls).toBe(1);
    });

    test('handles PlayNow, PlayLast, Shuffle, and InstantMix failures, aborts, unsupported commands, and unauthenticated dispatches', async () => {
        let failMode: 'instantMix' | 'items' | 'none' = 'items';
        let hangItems = false;
        let resolveHung: ((res: Response) => void) | undefined;

        const fetchFn = vi.fn((url: string, init?: RequestInit) => {
            if (
                hangItems &&
                (url.includes('/Items?') || url.includes('/InstantMix'))
            ) {
                return new Promise<Response>((resolve, reject) => {
                    resolveHung = resolve;
                    init?.signal?.addEventListener('abort', () => {
                        reject(new DOMException('Aborted', 'AbortError'));
                    });
                });
            }

            if (url.includes('/Items?') && failMode === 'items') {
                return Promise.reject(new Error('items backend error'));
            }

            if (url.includes('/InstantMix')) {
                if (failMode === 'instantMix') {
                    return Promise.reject(new Error('mix backend error'));
                }

                return Promise.resolve(jsonOk({}));
            }

            return Promise.resolve(jsonOk({}));
        });

        receiver = createReceiver({
            castRuntime: runtime,
            clientVersion: '3.1.0',
            fetchFn,
            nowMs: () => now,
            renderer: createDomRenderer(document, true)
        });

        receiver.dispatch({
            mode: 'PlayNow',
            options: { items: [MOVIE_A] },
            type: 'PlayRequested'
        });
        receiver.dispatch({
            item: { Id: 'art-1', Type: 'MusicArtist' },
            options: { items: [{ Id: 'art-1', Type: 'MusicArtist' }] },
            type: 'ShuffleRequested'
        });
        receiver.dispatch({
            item: { Id: 'alb-1', Type: 'MusicAlbum' },
            options: { items: [{ Id: 'alb-1', Type: 'MusicAlbum' }] },
            type: 'InstantMixRequested'
        });
        receiver.dispatch({
            generation: receiver.getState().loadGeneration,
            items: [MOVIE_A],
            options: { items: [MOVIE_A] },
            type: 'PlayItemsResolved'
        });

        receiver.start();

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'UnknownCommand',
            options: {},
            serverAddress: 'https://jellyfin.example'
        });
        expect(runtime.sentMessages.at(-1)?.message).toStrictEqual({
            message: 'Unsupported command: UnknownCommand',
            type: 'error'
        });

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [{ Id: 'pl-1', Type: 'Playlist' }] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();
        expect(
            runtime.sentMessages.some(
                (m) =>
                    m.message.type === 'playbackerror' &&
                    m.message.message === 'ItemResolutionFailed'
            )
        ).toBe(true);

        const msgCountBeforePlayLast = runtime.sentMessages.length;

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'PlayLast',
            options: { items: [{ Id: 'pl-2', Type: 'Playlist' }] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();
        expect(runtime.sentMessages).toHaveLength(msgCountBeforePlayLast);

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'Shuffle',
            options: { items: [{ Id: 'art-1', Type: 'MusicArtist' }] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();
        expect(
            runtime.sentMessages.some(
                (m) =>
                    m.message.type === 'playbackerror' &&
                    m.message.message === 'ShuffleFailed'
            )
        ).toBe(true);

        failMode = 'instantMix';
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'InstantMix',
            options: { items: [{ Id: 'alb-1', Type: 'MusicAlbum' }] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();
        expect(
            runtime.sentMessages.some(
                (m) =>
                    m.message.type === 'playbackerror' &&
                    m.message.message === 'InstantMixFailed'
            )
        ).toBe(true);

        failMode = 'none';
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'InstantMix',
            options: { items: [{ Id: 'alb-1', Type: 'MusicAlbum' }] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();
        expect(receiver.getState().phase).toBe('idle');

        hangItems = true;

        const msgCountBeforeAborts = runtime.sentMessages.length;

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'PlayNow',
            options: { items: [{ Id: 'pl-hang', Type: 'Playlist' }] },
            serverAddress: 'https://jellyfin.example'
        });
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'Shuffle',
            options: { items: [{ Id: 'art-hang', Type: 'MusicArtist' }] },
            serverAddress: 'https://jellyfin.example'
        });
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'InstantMix',
            options: { items: [{ Id: 'alb-hang', Type: 'MusicAlbum' }] },
            serverAddress: 'https://jellyfin.example'
        });
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'PlayNext',
            options: { items: [{ Id: 'pl-next-hang', Type: 'Playlist' }] },
            serverAddress: 'https://jellyfin.example'
        });
        receiver.dispose();
        resolveHung?.(jsonOk({ Items: [MOVIE_A] }));
        await flushAsync();

        expect(runtime.sentMessages).toHaveLength(msgCountBeforeAborts);
    });

    test('ignores Shuffle and InstantMix resolutions that settle after abort or disposal', async () => {
        const resolvers: ((res: Response) => void)[] = [];
        const fetchFn = vi.fn((url: string) => {
            if (url.includes('/Items?') || url.includes('/InstantMix')) {
                return new Promise<Response>((resolve) => {
                    resolvers.push(resolve);
                });
            }

            return Promise.resolve(jsonOk({}));
        });

        receiver = createReceiver({
            castRuntime: runtime,
            clientVersion: '3.1.0',
            fetchFn,
            nowMs: () => now,
            renderer: createDomRenderer(document, true)
        });
        receiver.start();

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'Shuffle',
            maxBitrate: 20_000_000,
            options: { items: [{ Id: 'art-race', Type: 'MusicArtist' }] },
            serverAddress: 'https://jellyfin.example'
        });
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'InstantMix',
            options: { items: [{ Id: 'alb-race', Type: 'MusicAlbum' }] },
            serverAddress: 'https://jellyfin.example'
        });

        receiver.dispose();

        for (const resolve of resolvers) {
            resolve(jsonOk({ Items: [MOVIE_A] }));
        }

        await flushAsync();
        expect(runtime.loadSpecs).toHaveLength(0);
    });

    test('handles disposal cleanly before start, mid-capabilities probe, and mid-loadMedia rejection', async () => {
        let resolveProbe: ((res: Response) => void) | undefined;
        let rejectLoad: ((err: Error) => void) | undefined;

        const earlyReceiver = createReceiver({
            castRuntime: runtime,
            clientVersion: '3.1.0',
            renderer: createDomRenderer(document, true)
        });

        earlyReceiver.dispose();
        expect(runtime.customListenerCount()).toBe(0);

        const fetchFn = vi.fn((url: string) => {
            if (url.includes('/Playback/BitrateTest')) {
                return new Promise<Response>((resolve) => {
                    resolveProbe = resolve;
                });
            }

            if (url.endsWith('/Items/movie-a')) {
                return Promise.resolve(jsonOk(MOVIE_A));
            }

            if (url.includes('/PlaybackInfo')) {
                return Promise.resolve(
                    jsonOk({
                        MediaSources: [
                            {
                                Container: 'mp4',
                                Id: 'src-a',
                                Protocol: 'Http',
                                SupportsDirectPlay: true
                            }
                        ],
                        PlaySessionId: 'ps-a'
                    })
                );
            }

            return Promise.resolve(jsonOk({}));
        });

        vi.spyOn(runtime, 'loadMedia').mockImplementation(
            () =>
                new Promise<void>((_resolve, reject) => {
                    rejectLoad = reject;
                })
        );

        receiver = createReceiver({
            castRuntime: runtime,
            clientVersion: '3.1.0',
            fetchFn,
            nowMs: () => now,
            renderer: createDomRenderer(document, true)
        });
        receiver.start();

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'Identify',
            options: {},
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [MOVIE_A] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        const sentBeforeDispose = runtime.sentMessages.length;

        receiver.dispose();
        now += 2_500;
        resolveProbe?.(new Response(new ArrayBuffer(500_000)));
        rejectLoad?.(new Error('aborted load'));
        await flushAsync();

        expect(runtime.sentMessages).toHaveLength(sentBeforeDispose);
        expect(
            fetchFn.mock.calls.some(([u]) =>
                u.includes('/Sessions/Capabilities/Full')
            )
        ).toBe(false);
    });

    test('throttles server progress POSTs while still broadcasting sender playbackprogress on rapid TIME_UPDATE ticks', async () => {
        const fetchFn = vi.fn((url: string, init?: RequestInit) => {
            recordedCalls.push({
                headers: (init?.headers ?? {}) as Record<string, string>,
                keepalive: init?.keepalive,
                method: init?.method ?? 'GET',
                signal: init?.signal,
                url
            });

            if (url.endsWith('/Items/movie-a')) {
                return Promise.resolve(jsonOk(MOVIE_A));
            }

            if (url.includes('/PlaybackInfo')) {
                return Promise.resolve(
                    jsonOk({
                        MediaSources: [
                            {
                                Container: 'mp4',
                                Id: 'src-a',
                                Protocol: 'Http',
                                SupportsDirectPlay: true,
                                SupportsDirectStream: true
                            }
                        ],
                        PlaySessionId: 'ps-throttle'
                    })
                );
            }

            return Promise.resolve(jsonOk({}));
        });

        runtime.autoEmitOnLoad = true;
        receiver = createReceiver({
            castRuntime: runtime,
            clientVersion: '3.1.0',
            fetchFn,
            nowMs: () => now,
            renderer: createDomRenderer(document, true)
        });
        receiver.start();

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [MOVIE_A] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        recordedCalls = [];
        runtime.sentMessages.length = 0;

        now += 10_000;
        runtime.emitTimeUpdate(10);

        now += 1_000;
        runtime.emitTimeUpdate(11);
        await flushAsync();

        const serverProgressPosts = recordedCalls.filter((c) =>
            c.url.includes('/Sessions/Playing/Progress')
        );
        const busProgressMsgs = runtime.sentMessages.filter(
            (m) => m.message.type === 'playbackprogress'
        );

        expect(serverProgressPosts).toHaveLength(1);
        expect(busProgressMsgs).toHaveLength(2);
    });

    test('preserves idle-measured 4K bitrate when switching movies after 50+ minutes of active playback without mid-stream BitrateTest', async () => {
        let probeCalls = 0;
        const recordedBitrates: number[] = [];
        const fetchFn = vi.fn((url: string, init?: RequestInit) => {
            if (url.includes('/Playback/BitrateTest')) {
                const size = Number(new URL(url).searchParams.get('size'));

                probeCalls += 1;
                now += 100;

                return Promise.resolve(new Response(new ArrayBuffer(size)));
            }

            if (url.endsWith('/Items/movie-a')) {
                return Promise.resolve(jsonOk(MOVIE_A));
            }

            if (url.endsWith('/Items/movie-b')) {
                return Promise.resolve(jsonOk(MOVIE_B));
            }

            if (url.includes('/PlaybackInfo')) {
                const rawBody =
                    typeof init?.body === 'string' ? init.body : '{}';
                const parsed = JSON.parse(rawBody) as {
                    MaxStreamingBitrate?: number;
                };

                if (parsed.MaxStreamingBitrate !== undefined) {
                    recordedBitrates.push(parsed.MaxStreamingBitrate);
                }

                return Promise.resolve(
                    jsonOk({
                        MediaSources: [
                            {
                                Container: 'mp4',
                                Id: url.includes('movie-a') ? 'src-a' : 'src-b',
                                Protocol: 'Http',
                                SupportsDirectPlay: true,
                                SupportsDirectStream: true
                            }
                        ],
                        PlaySessionId: url.includes('movie-a') ? 'ps-a' : 'ps-b'
                    })
                );
            }

            return Promise.resolve(jsonOk({}));
        });

        runtime.autoEmitOnLoad = true;
        receiver = createReceiver({
            castRuntime: runtime,
            clientVersion: '3.1.2',
            fetchFn,
            nowMs: () => now,
            renderer: createDomRenderer(document, true)
        });
        receiver.start();

        // Start Movie A from idle (no sender maxBitrate override) -> probes 500k + 1M (short-circuits at 20M/40M hardware ceiling)
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'PlayNow',
            options: { items: [MOVIE_A] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        const probesAfterIdleStart = probeCalls;

        expect(probesAfterIdleStart).toBe(2);
        expect(recordedBitrates[0]).toBeGreaterThanOrEqual(20_000_000);

        // Simulate 51 minutes of continuous playback (well past 10m cache TTL), then switch directly to Movie B
        now += 51 * 60 * 1_000;
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'PlayNow',
            options: { items: [MOVIE_B] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        // Must NOT re-probe over active stream, and must keep the full idle-measured bitrate
        expect(probeCalls).toBe(probesAfterIdleStart);
        expect(recordedBitrates[1]).toBe(recordedBitrates[0]);
    });

    test('loads DisplayPreferences, shows Continue Watching backdrop and ambient clock, and applies live TinkerNorth preference updates', async () => {
        now = new Date(2026, 5, 10, 15, 45).getTime();

        const recordedPlaybackReqs: PlaybackInfoRequest[] = [];
        const resumeItem: JellyfinItem = {
            BackdropImageTags: ['bd-res'],
            Id: 'res-1',
            Name: 'Dune',
            Type: 'Movie'
        };

        const fetchFn = vi.fn((url: string, init?: RequestInit) => {
            if (url.includes('/DisplayPreferences/usersettings')) {
                return Promise.resolve(
                    jsonOk({
                        CustomPrefs: {
                            ambientClock24h: 'true',
                            enableHdr: 'false',
                            maxBitrateCap: '10000000',
                            showStatsOverlay: 'true'
                        }
                    })
                );
            }

            if (url.includes('/UserItems/Resume')) {
                return Promise.resolve(jsonOk({ Items: [resumeItem] }));
            }

            if (url.endsWith('/Items/movie-a')) {
                return Promise.resolve(jsonOk(MOVIE_A));
            }

            if (url.includes('/PlaybackInfo')) {
                recordedPlaybackReqs.push(
                    JSON.parse(
                        typeof init?.body === 'string' ? init.body : '{}'
                    ) as PlaybackInfoRequest
                );

                return Promise.resolve(
                    jsonOk({
                        MediaSources: [
                            {
                                Container: 'mp4',
                                Id: 'src-a',
                                Protocol: 'Http',
                                SupportsDirectPlay: true
                            }
                        ],
                        PlaySessionId: 'ps-pref'
                    })
                );
            }

            return Promise.resolve(jsonOk({}));
        });

        runtime.rawCaps = {
            ...runtime.rawCaps,
            dvSupported: true,
            hdrSupported: true
        };

        const baseRenderer = createDomRenderer(document, true);

        receiver = createReceiver({
            castRuntime: runtime,
            clientVersion: '4.0.0',
            fetchFn,
            nowMs: () => now,
            renderer: {
                ...baseRenderer,
                preloadImage: (url) => Promise.resolve(url)
            }
        });
        receiver.start();

        expect(document.getElementById('waiting-clock')?.textContent).toBe(
            formatClockTime(now, false)
        );

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'Identify',
            options: {},
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        expect(receiver.getState().preferences.ambientClock24h).toBe(true);
        expect(receiver.getState().statsVisible).toBe(true);
        expect(document.getElementById('waiting-clock')?.textContent).toBe(
            formatClockTime(now, true)
        );
        expect(document.getElementById('waiting-label')?.textContent).toBe(
            'Continue Watching'
        );
        expect(
            document.getElementById('waiting-description')?.textContent
        ).toBe('Dune');

        // Live preference patch via TinkerNorth namespace updates clock immediately and broadcasts ack
        runtime.receiveCustomMessage(TINKERNORTH_CUSTOM_NAMESPACE, {
            command: 'UpdatePreferences',
            preferences: {
                ambientClock24h: false,
                enableClientSubtitles: false,
                enableSurroundSound: false
            }
        });

        expect(document.getElementById('waiting-clock')?.textContent).toBe(
            formatClockTime(now, false)
        );
        expect(runtime.sentMessages.at(-1)).toMatchObject({
            message: {
                preferences: {
                    ambientClock24h: false,
                    enableClientSubtitles: false,
                    enableHdr: false,
                    enableSurroundSound: false,
                    maxBitrateCap: 10_000_000
                },
                type: 'preferenceschange'
            },
            namespace: TINKERNORTH_CUSTOM_NAMESPACE
        });

        // Updating a non-clock preference keeps ambientClock untouched
        runtime.receiveCustomMessage(TINKERNORTH_CUSTOM_NAMESPACE, {
            command: 'UpdatePreferences',
            preferences: { autoSkipRecap: true }
        });
        expect(receiver.getState().preferences.autoSkipRecap).toBe(true);

        // PlayNow applies maxBitrateCap + capability overrides into PlaybackInfo
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'PlayNow',
            options: { items: [MOVIE_A] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        expect(recordedPlaybackReqs[0]?.MaxStreamingBitrate).toBe(10_000_000);
        expect(
            recordedPlaybackReqs[0]?.DeviceProfile.SubtitleProfiles.map(
                (s) => s.Format
            )
        ).toStrictEqual(['vtt', 'vtt']);
        expect(runtime.autoResumeDurationSec).toBe(2);
    });

    test('auto-skips Intro segments, supports manual SkipSegment, prefetches Up-Next episode, and transitions gaplessly on END_OF_STREAM', async () => {
        const ep1: JellyfinItem = {
            BackdropImageTags: ['bd-1'],
            Id: 'ep-1',
            IndexNumber: 1,
            MediaType: 'Video',
            Name: 'Pilot',
            ParentIndexNumber: 1,
            RunTimeTicks: 1_200_000_000,
            SeriesName: 'Severance',
            Type: 'Episode'
        };
        const ep2: JellyfinItem = {
            BackdropImageTags: ['bd-2'],
            Id: 'ep-2',
            IndexNumber: 2,
            MediaType: 'Video',
            Name: 'Half Loop',
            ParentIndexNumber: 1,
            RunTimeTicks: 1_200_000_000,
            SeriesName: 'Severance',
            Type: 'Episode'
        };
        let playbackInfoCalls = 0;

        const fetchFn = vi.fn((url: string) => {
            if (url.endsWith('/Items/ep-1')) {
                return Promise.resolve(jsonOk(ep1));
            }

            if (url.endsWith('/Items/ep-2')) {
                return Promise.resolve(jsonOk(ep2));
            }

            if (url.includes('/MediaSegments/ep-1')) {
                return Promise.resolve(
                    jsonOk({
                        Items: [
                            {
                                EndTicks: 400_000_000,
                                Id: 'seg-intro',
                                StartTicks: 100_000_000,
                                Type: 'Intro'
                            },
                            {
                                EndTicks: 700_000_000,
                                Id: 'seg-recap',
                                StartTicks: 500_000_000,
                                Type: 'Recap'
                            },
                            {
                                EndTicks: 1_200_000_000,
                                Id: 'seg-outro',
                                StartTicks: 1_000_000_000,
                                Type: 'Outro'
                            }
                        ]
                    })
                );
            }

            if (url.includes('/PlaybackInfo')) {
                playbackInfoCalls += 1;

                const isEp2 = url.includes('/Items/ep-2/');

                return Promise.resolve(
                    jsonOk({
                        MediaSources: [
                            {
                                Container: 'mp4',
                                Id: isEp2 ? 'src-2' : 'src-1',
                                Protocol: 'Http',
                                RunTimeTicks: 1_200_000_000,
                                SupportsDirectPlay: true
                            }
                        ],
                        PlaySessionId: isEp2 ? 'ps-ep-2' : 'ps-ep-1'
                    })
                );
            }

            return Promise.resolve(jsonOk({}));
        });

        receiver = createReceiver({
            castRuntime: runtime,
            clientVersion: '4.0.0',
            fetchFn,
            nowMs: () => now,
            renderer: createDomRenderer(document, true)
        });
        receiver.start();

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [ep1, ep2] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        expect(playbackInfoCalls).toBe(1);
        expect(runtime.syncedQueue?.currentIndex).toBe(0);
        expect(runtime.syncedQueue?.items).toHaveLength(2);
        expect(receiver.getState().segments).toHaveLength(3);

        // Enter Intro -> automatic skip + segment toast
        runtime.emitTimeUpdate(15);
        expect(runtime.seekCalls.at(-1)).toBe(40);
        expect(document.getElementById('segment-toast')?.textContent).toBe(
            'Skipped Intro'
        );
        expect(
            document
                .getElementById('segment-toast')
                ?.classList.contains('d-none')
        ).toBe(false);

        // Enter Recap -> manual skip via TinkerNorth custom namespace
        runtime.emitTimeUpdate(55);
        runtime.receiveCustomMessage(TINKERNORTH_CUSTOM_NAMESPACE, {
            command: 'SkipSegment'
        });
        expect(runtime.seekCalls.at(-1)).toBe(70);
        expect(document.getElementById('segment-toast')?.textContent).toBe(
            'Skipped Recap'
        );

        // Enter Outro -> Up-Next card appears + background prefetch for ep-2
        runtime.emitTimeUpdate(105);
        await flushAsync();

        expect(
            document
                .getElementById('up-next-overlay')
                ?.classList.contains('d-none')
        ).toBe(false);
        expect(document.getElementById('up-next-title')?.textContent).toBe(
            'S1:E2: Half Loop'
        );
        expect(receiver.getState().prefetchedNext?.itemId).toBe('ep-2');
        expect(playbackInfoCalls).toBe(2);

        // Episode 1 finishes -> gapless instant load of prefetched Episode 2 with ZERO extra PlaybackInfo calls!
        runtime.emitMediaFinished('END_OF_STREAM', 120, 'ps-ep-1');
        await flushAsync();

        expect(playbackInfoCalls).toBe(2);
        expect(runtime.loadSpecs).toHaveLength(2);
        expect(runtime.loadSpecs[1]?.customData.itemId).toBe('ep-2');
        expect(runtime.syncedQueue?.currentIndex).toBe(1);
    });

    test('renders Music mode with synced lyrics and audio Cast queue sync', async () => {
        const track: JellyfinItem = {
            Album: 'Discovery',
            Artists: ['Daft Punk'],
            Id: 'song-1',
            ImageTags: { Primary: 'cover-1' },
            MediaType: 'Audio',
            Name: 'One More Time',
            RunTimeTicks: 3_200_000_000,
            Type: 'Audio'
        };

        const fetchFn = vi.fn((url: string) => {
            if (url.endsWith('/Items/song-1')) {
                return Promise.resolve(jsonOk(track));
            }

            if (url.includes('/Audio/song-1/Lyrics')) {
                return Promise.resolve(
                    jsonOk({
                        Lyrics: [
                            { Start: 100_000_000, Text: 'One more time' },
                            { Start: 200_000_000, Text: 'We gonna celebrate' }
                        ]
                    })
                );
            }

            if (url.includes('/PlaybackInfo')) {
                return Promise.resolve(
                    jsonOk({
                        MediaSources: [
                            {
                                Container: 'flac',
                                Id: 'src-song',
                                MediaStreams: [
                                    {
                                        BitDepth: 24,
                                        Channels: 2,
                                        Codec: 'flac',
                                        Index: 0,
                                        SampleRate: 96_000,
                                        Type: 'Audio'
                                    }
                                ],
                                Protocol: 'Http',
                                RunTimeTicks: 3_200_000_000,
                                SupportsDirectPlay: true
                            }
                        ],
                        PlaySessionId: 'ps-song'
                    })
                );
            }

            return Promise.resolve(jsonOk({}));
        });

        receiver = createReceiver({
            castRuntime: runtime,
            clientVersion: '4.0.0',
            fetchFn,
            nowMs: () => now,
            renderer: createDomRenderer(document, true)
        });
        receiver.start();

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [track] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        expect(document.body.className).toBe('music');
        expect(document.getElementById('music-title')?.textContent).toBe(
            'One More Time'
        );
        expect(document.getElementById('music-artist')?.textContent).toBe(
            'Daft Punk'
        );
        expect(runtime.syncedQueue?.items[0]?.contentType).toBe('audio/mp4');

        runtime.emitTimeUpdate(12);
        expect(document.getElementById('music-lyric-active')?.textContent).toBe(
            'One more time'
        );
        expect(document.getElementById('music-lyric-next')?.textContent).toBe(
            'We gonna celebrate'
        );

        runtime.emitTimeUpdate(25);
        expect(document.getElementById('music-lyric-prev')?.textContent).toBe(
            'One more time'
        );
        expect(document.getElementById('music-lyric-active')?.textContent).toBe(
            'We gonna celebrate'
        );
    });

    test('loads, renders, switches, clears, and disposes PGS and ASS client-side subtitles', async () => {
        const subtitleRenderer = {
            clear: vi.fn(),
            dispose: vi.fn(),
            renderAtTime: vi.fn(),
            setAssTrack: vi.fn(),
            setPgsTrack: vi.fn()
        };
        const assText = [
            '[Script Info]',
            'PlayResX: 1920',
            'PlayResY: 1080',
            '[Events]',
            'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
            'Dialogue: 0,0:00:05.00,0:00:20.00,Default,,0,0,0,,Anime line'
        ].join('\n');

        const fetchFn = vi.fn((url: string) => {
            if (url.endsWith('/Items/movie-a')) {
                return Promise.resolve(jsonOk(MOVIE_A));
            }

            if (url.includes('/PlaybackInfo')) {
                return Promise.resolve(
                    jsonOk({
                        MediaSources: [
                            {
                                Container: 'mp4',
                                DefaultSubtitleStreamIndex: 4,
                                Id: 'src-sub',
                                MediaStreams: [
                                    {
                                        Codec: 'pgssub',
                                        DeliveryMethod: 'External',
                                        DeliveryUrl: '/subs/track4.sup',
                                        DisplayTitle: 'English PGS',
                                        Index: 4,
                                        Type: 'Subtitle'
                                    },
                                    {
                                        Codec: 'ass',
                                        DeliveryMethod: 'External',
                                        DeliveryUrl: '/subs/track5.ass',
                                        DisplayTitle: 'Japanese ASS',
                                        Index: 5,
                                        Type: 'Subtitle'
                                    }
                                ],
                                Protocol: 'Http',
                                RunTimeTicks: 36_000_000_000,
                                SupportsDirectPlay: true
                            }
                        ],
                        PlaySessionId: 'ps-sub'
                    })
                );
            }

            if (url.endsWith('/subs/track4.sup')) {
                return Promise.resolve(
                    new Response(new Uint8Array([0x50, 0x47]))
                );
            }

            if (url.endsWith('/subs/track5.ass')) {
                return Promise.resolve(new Response(assText, { status: 200 }));
            }

            return Promise.resolve(jsonOk({}));
        });

        receiver = createReceiver({
            castRuntime: runtime,
            clientVersion: '4.0.0',
            fetchFn,
            nowMs: () => now,
            renderer: createDomRenderer(document, true),
            subtitleRenderer
        });
        receiver.start();

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [MOVIE_A] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        expect(subtitleRenderer.setPgsTrack).toHaveBeenCalledTimes(1);
        expect(runtime.appliedTextTracks.at(-1)?.trackIndex).toBeNull();

        runtime.emitTimeUpdate(12);
        expect(subtitleRenderer.renderAtTime).toHaveBeenLastCalledWith(12);

        // Switch to ASS track via native CAF EDIT_TRACKS_INFO interceptor
        expect(runtime.triggerEditTracksInterceptor([5])).toBe(true);
        await flushAsync();
        expect(subtitleRenderer.setAssTrack).toHaveBeenCalledTimes(1);
        expect(subtitleRenderer.renderAtTime).toHaveBeenLastCalledWith(12);

        // Disable subtitles clears the canvas
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'SetSubtitleStreamIndex',
            options: { index: -1 },
            serverAddress: 'https://jellyfin.example'
        });
        expect(subtitleRenderer.clear).toHaveBeenCalledTimes(1);

        receiver.dispose();
        expect(subtitleRenderer.dispose).toHaveBeenCalledTimes(1);
    });

    test('executes surgical multi-step error recovery before showing fatal error banner, and handles stall watchdog nudge + escalation', async () => {
        vi.useFakeTimers();

        const playbackRequests: PlaybackInfoRequest[] = [];
        let forceTranscodeResponse = false;

        const fetchFn = vi.fn((url: string, init?: RequestInit) => {
            if (url.endsWith('/Items/movie-a')) {
                return Promise.resolve(jsonOk(MOVIE_A));
            }

            if (url.includes('/PlaybackInfo')) {
                const req = JSON.parse(
                    typeof init?.body === 'string' ? init.body : '{}'
                ) as PlaybackInfoRequest;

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

        // Stall watchdog: buffering arms timer; duplicate buffering preserves timer; non-advancing timeUpdate preserves timer; advancing timeUpdate clears timer
        runtime.emitTimeUpdate(30);
        runtime.emitBuffering();
        runtime.emitBuffering();
        runtime.emitTimeUpdate(30);
        await vi.advanceTimersByTimeAsync(STALL_WATCHDOG_MS - 1_000);
        expect(runtime.seekCalls).toHaveLength(0);

        runtime.emitTimeUpdate(35);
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
        expect(document.getElementById('error-toast')?.textContent).toBe(
            'Playback failed (TRANSCODE_FATAL)'
        );
        expect(
            document.getElementById('error-toast')?.classList.contains('d-none')
        ).toBe(false);

        // Disposing while buffering cancels any armed stall watchdog cleanly
        const seeksBeforeDispose = runtime.seekCalls.length;

        runtime.emitBuffering();
        receiver.dispose();
        await vi.advanceTimersByTimeAsync(STALL_WATCHDOG_MS * 2);
        expect(runtime.seekCalls).toHaveLength(seeksBeforeDispose);
    });

    test('polls live playback telemetry when stats overlay is visible and handles SyncCastQueue without auth or item Id', async () => {
        const fetchFn = vi.fn((url: string) => {
            if (url.endsWith('/Items/movie-a')) {
                return Promise.resolve(jsonOk(MOVIE_A));
            }

            if (url.includes('/PlaybackInfo')) {
                return Promise.resolve(
                    jsonOk({
                        MediaSources: [
                            {
                                Container: 'mp4',
                                Id: 'src-a',
                                Protocol: 'Http',
                                SupportsDirectPlay: true
                            }
                        ],
                        PlaySessionId: 'ps-tel'
                    })
                );
            }

            return Promise.resolve(jsonOk({}));
        });

        receiver = createReceiver({
            castRuntime: runtime,
            clientVersion: '4.0.0',
            fetchFn,
            nowMs: () => now,
            renderer: createDomRenderer(document, true)
        });

        // Direct PlaybackReady dispatch while unauthenticated exercises SyncCastQueue fallbacks (no auth, missing Id)
        receiver.dispatch({
            items: [{ Name: 'Nameless Video', Type: 'Movie' }],
            type: 'QueueItemsAppended'
        });
        receiver.dispatch({
            currentMediaTimeSec: 0,
            generation: receiver.getState().loadGeneration,
            item: { Name: 'Nameless Video', Type: 'Movie' },
            loadSpec: {
                activeTrackIds: [],
                autoplay: false,
                contentId: 'https://jellyfin.example/v.mp4',
                contentType: 'video/mp4',
                customData: {
                    audioStreamIndex: null,
                    canClientSeek: true,
                    itemId: 'm-1',
                    liveStreamId: null,
                    mediaSourceId: 's-1',
                    playMethod: 'DirectPlay',
                    playSessionId: 'ps-0',
                    runtimeTicks: 100_000_000,
                    startPositionTicks: 0,
                    subtitleStreamIndex: null
                },
                hlsSegmentFormat: null,
                metadata: { kind: 'movie', posterUrl: null, title: 'Nameless' },
                streamType: 'BUFFERED',
                tracks: []
            },
            mediaSource: { Container: 'mp4', Id: 's-1' },
            type: 'PlaybackReady'
        });
        expect(runtime.syncedQueue?.items[0]?.contentId).toBe('queue-1');

        receiver.start();
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [MOVIE_A] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        runtime.receiveCustomMessage(TINKERNORTH_CUSTOM_NAMESPACE, {
            command: 'ToggleStats'
        });

        // Telemetry null when state.telemetry is already null -> no redundant update
        runtime.telemetry = null;
        runtime.emitTimeUpdate(10);
        expect(receiver.getState().telemetry).toBeNull();

        // Non-null telemetry populates live diagnostics
        runtime.telemetry = {
            decodedFrames: 300,
            droppedFrames: 2,
            estimatedBandwidthBps: 25_000_000,
            height: 1080,
            stallsDetected: 1,
            streamBandwidthBps: 18_000_000,
            width: 1920
        };
        runtime.emitTimeUpdate(11);
        expect(receiver.getState().telemetry?.droppedFrames).toBe(2);
        expect(document.getElementById('stats-overlay')?.textContent).toContain(
            'Live: 25.0 Mbps'
        );
        expect(document.getElementById('stats-overlay')?.textContent).toContain(
            'Dropped 2 / 300'
        );

        // Telemetry returning to null clears stale telemetry
        runtime.telemetry = null;
        runtime.emitTimeUpdate(12);
        expect(receiver.getState().telemetry).toBeNull();
    });

    test('refreshes HDMI capabilities on CAF READY and waits for in-flight DisplayPreferences before first PlaybackInfo', async () => {
        runtime.rawCaps = {
            displaySupported: false,
            dolbyAtmosSupported: false,
            dvSupported: false,
            hdrSupported: false,
            hiResAudioSupported: false
        };

        let resolvePrefs: ((response: Response) => void) | undefined;
        const playbackRequests: {
            readonly DeviceProfile?: {
                readonly CodecProfiles?: readonly {
                    readonly Codec?: string;
                    readonly Conditions?: readonly {
                        readonly Property?: string;
                        readonly Value?: string;
                    }[];
                    readonly Type?: string;
                }[];
                readonly TranscodingProfiles?: readonly {
                    readonly AudioCodec?: string;
                    readonly Container?: string;
                    readonly Protocol?: string;
                    readonly Type?: string;
                }[];
            };
            readonly MaxStreamingBitrate?: number;
        }[] = [];

        const fetchFn = vi.fn((url: string, init?: RequestInit) => {
            if (url.includes('/DisplayPreferences/')) {
                return new Promise<Response>((resolve) => {
                    resolvePrefs = resolve;
                });
            }

            if (url.includes('/Playback/BitrateTest')) {
                return Promise.resolve(new Response(new Uint8Array(1_000_000)));
            }

            if (url.endsWith('/Items/movie-a')) {
                return Promise.resolve(jsonOk(MOVIE_A));
            }

            if (url.includes('/PlaybackInfo')) {
                playbackRequests.push(
                    JSON.parse(
                        typeof init?.body === 'string' ? init.body : '{}'
                    ) as (typeof playbackRequests)[number]
                );

                return Promise.resolve(
                    jsonOk({
                        MediaSources: [
                            {
                                Container: 'mp4',
                                Id: 'src-a',
                                Protocol: 'Http',
                                SupportsDirectPlay: true
                            }
                        ],
                        PlaySessionId: 'ps-ready'
                    })
                );
            }

            return Promise.resolve(jsonOk({}));
        });

        const renderer = createDomRenderer(document, false);

        expect(document.body.style.display).toBe('none');

        receiver = createReceiver({
            castRuntime: runtime,
            clientVersion: '4.0.1',
            fetchFn,
            nowMs: () => now,
            renderer
        });
        receiver.start();

        // Simulate CAF READY exposing full 4K HDR + surround EDID capabilities
        runtime.rawCaps = {
            displaySupported: true,
            dolbyAtmosSupported: true,
            dvSupported: true,
            hdrSupported: true,
            hiResAudioSupported: true
        };
        runtime.canDisplayType = (
            mimeType: string,
            codec?: string,
            width?: number,
            height?: number
        ): boolean => {
            const codecName = codec ?? '';

            if ((width ?? 0) > 3840 || (height ?? 0) > 2160) {
                return false;
            }

            if (mimeType === 'audio/mp4') {
                return codecName === 'ec-3' || codecName === 'ac-3';
            }

            return (
                mimeType === 'video/mp4' &&
                (codecName.startsWith('hev1') ||
                    codecName.startsWith('avc1') ||
                    codecName.startsWith('dvhe.08'))
            );
        };
        runtime.emitReady();
        expect(document.body.style.display).toBe('');

        // First PlayNow waits for in-flight DisplayPreferences before requesting PlaybackInfo
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-ready',
            command: 'PlayNow',
            options: { items: [MOVIE_A] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();
        expect(playbackRequests).toHaveLength(0);

        // Aborting first PlayNow with Stop while preferences are still in flight never calls PlaybackInfo
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            command: 'Stop'
        });
        await flushAsync();
        expect(playbackRequests).toHaveLength(0);

        // Start a fresh PlayNow while preferences are still pending, then resolve preferences with custom cap
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-ready',
            command: 'PlayNow',
            options: { items: [MOVIE_A] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();
        expect(playbackRequests).toHaveLength(0);

        resolvePrefs?.(
            jsonOk({
                CustomPrefs: {
                    maxBitrateCap: '15000000'
                }
            })
        );
        await flushAsync();

        const [firstRequest] = playbackRequests;

        expect(playbackRequests).toHaveLength(1);
        expect(firstRequest?.MaxStreamingBitrate).toBe(15_000_000);

        const hlsFmp4 = firstRequest?.DeviceProfile?.TranscodingProfiles?.find(
            (p) =>
                p.Type === 'Video' &&
                p.Protocol === 'hls' &&
                p.Container === 'mp4'
        );

        expect(hlsFmp4?.AudioCodec).toBe('eac3,ac3,aac');

        const hevcHdr = firstRequest?.DeviceProfile?.CodecProfiles?.some(
            (cp) =>
                cp.Type === 'Video' &&
                cp.Codec === 'hevc' &&
                cp.Conditions?.some(
                    (c) =>
                        c.Property === 'VideoRangeType' &&
                        c.Value?.includes('HDR10')
                )
        );

        expect(hevcHdr).toBe(true);
    });

    test('samples live telemetry on PlayerPlaying, PlayerPaused, and ToggleStatsRequested while deduplicating unchanged samples', async () => {
        const grinchTranscode: PlaybackInfoResponse = {
            MediaSources: [
                {
                    Bitrate: 65_426_973,
                    Container: 'mkv',
                    DefaultAudioStreamIndex: 1,
                    Id: 'src-grinch',
                    MediaStreams: [
                        {
                            BitRate: 60_524_721,
                            Codec: 'hevc',
                            Height: 2160,
                            Index: 0,
                            Type: 'Video',
                            VideoRangeType: 'HDR10',
                            Width: 3840
                        },
                        {
                            BitRate: 4_288_624,
                            Channels: 8,
                            Codec: 'truehd',
                            Index: 1,
                            Type: 'Audio'
                        }
                    ],
                    RunTimeTicks: 51_491_200_000,
                    SupportsDirectPlay: false,
                    SupportsDirectStream: false,
                    SupportsTranscoding: true,
                    TranscodingContainer: 'mp4',
                    TranscodingSubProtocol: 'hls',
                    TranscodingUrl:
                        '/videos/movie-a/main.m3u8?VideoCodec=hevc,h264&AudioCodec=aac,opus,flac&VideoBitrate=35711376&AudioBitrate=4288624&MaxWidth=3840&MaxHeight=2160&SegmentContainer=mp4&hevc-rangetype=SDR&aac-audiochannels=2&TranscodeReasons=AudioCodecNotSupported,ContainerBitrateExceedsLimit'
                }
            ],
            PlaySessionId: 'ps-grinch-live'
        };
        const fetchFn = vi.fn((url: string) => {
            if (url.endsWith('/Items/movie-a')) {
                return Promise.resolve(jsonOk(MOVIE_A));
            }

            if (url.includes('/Items/movie-a/PlaybackInfo')) {
                return Promise.resolve(jsonOk(grinchTranscode));
            }

            return Promise.resolve(jsonOk({}));
        });

        runtime.telemetry = {
            decodedFrames: 1200,
            droppedFrames: 0,
            estimatedBandwidthBps: 35_900_000,
            height: 2160,
            stallsDetected: 0,
            streamBandwidthBps: 35_967_376,
            width: 3840
        };

        receiver = createReceiver({
            castRuntime: runtime,
            clientVersion: '4.0.3',
            fetchFn,
            nowMs: () => now,
            renderer: createDomRenderer(document, true)
        });
        receiver.start();
        runtime.emitReady();

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-stats',
            command: 'PlayNow',
            options: { items: [MOVIE_A] },
            serverAddress: 'https://jellyfin.example'
        });

        await flushAsync();

        const badges = Array.from(
            document.querySelectorAll('#media-badges .mediaBadge')
        ).map((el) => el.textContent);

        expect(badges).toStrictEqual([
            '4K',
            'HDR10 → SDR',
            'HEVC',
            '7.1 TrueHD → 2.0 AAC',
            'Transcode'
        ]);
        expect(receiver.getState().telemetry).toStrictEqual(runtime.telemetry);

        runtime.emitPaused(45);
        runtime.telemetry = {
            ...runtime.telemetry,
            decodedFrames: 1500
        };
        runtime.receiveCustomMessage(TINKERNORTH_CUSTOM_NAMESPACE, {
            command: 'ToggleStats'
        });

        const statsText =
            document.getElementById('stats-overlay')?.textContent ?? '';

        expect(statsText).toContain(
            'Play Method: Transcode (Audio codec, Bitrate limit)'
        );
        expect(statsText).toContain(
            'Video: HEVC • HDR10 → SDR (Tone-mapped) • 3840×2160'
        );
        expect(statsText).toContain('Audio: TrueHD 7.1 → AAC 2.0 • MKV → MP4');
        expect(statsText).toContain(
            'Bitrate: 65.4 → 36.0 Mbps (Live: 35.9 Mbps)'
        );
        expect(statsText).toContain('TV Output: 3840×2160 • SDR • Stereo 2.0');
        expect(statsText).toContain('Frames: Dropped 0 / 1500 • Stalls 0');

        runtime.telemetry = null;
        runtime.emitTimeUpdate(46);
        expect(receiver.getState().telemetry).toBeNull();

        runtime.emitTimeUpdate(47);
        expect(receiver.getState().telemetry).toBeNull();
    });

    test('fetches Trickplay tiles with Authorization header (no api_key query param), renders blob URL, and revokes on stop', async () => {
        const trickplayMovie: JellyfinItem = {
            ...MOVIE_A,
            Trickplay: {
                'src-tp': {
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
        const revokeSpy = vi.spyOn(URL, 'revokeObjectURL');

        const fetchFn = vi.fn((url: string, init?: RequestInit) => {
            recordedCalls.push({
                headers: (init?.headers ?? {}) as Record<string, string>,
                keepalive: init?.keepalive,
                method: init?.method ?? 'GET',
                signal: init?.signal,
                url
            });

            if (url.endsWith('/Items/movie-a')) {
                return Promise.resolve(jsonOk(trickplayMovie));
            }

            if (url.includes('/Items/movie-a/PlaybackInfo')) {
                return Promise.resolve(
                    jsonOk({
                        MediaSources: [
                            {
                                Container: 'mp4',
                                Id: 'src-tp',
                                Protocol: 'Http',
                                RunTimeTicks: 36_000_000_000,
                                SupportsDirectPlay: true,
                                SupportsDirectStream: true,
                                SupportsTranscoding: true
                            }
                        ],
                        PlaySessionId: 'ps-tp'
                    })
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
            clientVersion: '4.1.0',
            fetchFn,
            nowMs: () => now,
            renderer: createDomRenderer(document, true)
        });
        receiver.start();
        runtime.emitReady();

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-tp-1',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [trickplayMovie] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-tp-1',
            command: 'Seek',
            options: { position: 45 },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        const tileCall = recordedCalls.find((call) =>
            call.url.includes('/Trickplay/320/0.jpg')
        );

        expect(tileCall).toBeDefined();
        expect(tileCall?.url).toBe(
            'https://jellyfin.example/Videos/movie-a/Trickplay/320/0.jpg?mediaSourceId=src-tp'
        );
        expect(tileCall?.url).not.toContain('api_key');
        expect(tileCall?.headers['Authorization']).toContain(
            'Token="token-tp-1"'
        );

        const trickplayEl = document.getElementById('trickplay-preview');

        expect(trickplayEl?.classList.contains('d-none')).toBe(false);
        expect(trickplayEl?.style.backgroundImage).toMatch(/^url\("blob:/);
        expect(trickplayEl?.style.backgroundPosition).toBe('-1280px 0px');

        const blobUrl = receiver.getState().trickplayBlobUrl;

        expect(blobUrl).toMatch(/^blob:/);

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-tp-1',
            command: 'Stop',
            options: {},
            serverAddress: 'https://jellyfin.example'
        });
        expect(revokeSpy).toHaveBeenCalledWith(blobUrl);
        expect(trickplayEl?.classList.contains('d-none')).toBe(true);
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

        expect(document.getElementById('error-toast')?.textContent).toBe(
            'Cannot reach localhost from Chromecast. Connect using your server LAN IP or domain.'
        );
        expect(runtime.sentMessages.at(-1)?.message).toStrictEqual({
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

        expect(document.getElementById('error-toast')?.textContent).toBe(
            'Jellyfin rejected authentication (HTTP 401). Reconnect in your Jellyfin app.'
        );
        expect(runtime.sentMessages.at(-1)?.message).toStrictEqual({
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

        expect(document.getElementById('error-toast')?.textContent).toBe(
            'HTTPS connection to Jellyfin failed. Verify a publicly trusted certificate (not self-signed) and CORS.'
        );
        expect(runtime.sentMessages.at(-1)?.message).toStrictEqual({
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

        expect(document.getElementById('error-toast')?.textContent).toBe(
            'Jellyfin server error (HTTP 500). Check your server logs.'
        );
        expect(runtime.sentMessages.at(-1)?.message).toStrictEqual({
            message: 'InstantMixFailed',
            type: 'playbackerror'
        });
    });

    test('preserves Trickplay blob URL across same-item reloads and revokes blobs while cancelling enrichments on item switch, native CAF stop, MediaFinished, and exhausted error', async () => {
        const trickplayMovie: JellyfinItem = {
            ...MOVIE_A,
            Trickplay: {
                'src-tp-prog': {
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
        const revokeSpy = vi.spyOn(URL, 'revokeObjectURL');
        let hangReloadPlaybackInfo = false;
        let hangSegments = false;
        let lastReloadSignal: AbortSignal | undefined;
        let lastSegmentsSignal: AbortSignal | undefined;
        let playbackSessionCount = 0;

        const fetchFn = vi.fn((url: string, init?: RequestInit) => {
            if (url.endsWith('/Items/movie-a')) {
                return Promise.resolve(jsonOk(trickplayMovie));
            }

            if (url.endsWith('/Items/movie-b')) {
                return Promise.resolve(jsonOk(MOVIE_B));
            }

            if (url.includes('/MediaSegments/movie-a') && hangSegments) {
                lastSegmentsSignal = init?.signal ?? undefined;

                return new Promise<Response>((_resolve, reject) => {
                    init?.signal?.addEventListener(
                        'abort',
                        () => {
                            reject(new DOMException('Aborted', 'AbortError'));
                        },
                        { once: true }
                    );
                });
            }

            if (url.includes('/Items/movie-a/PlaybackInfo')) {
                if (hangReloadPlaybackInfo) {
                    lastReloadSignal = init?.signal ?? undefined;

                    return new Promise<Response>((_resolve, reject) => {
                        init?.signal?.addEventListener(
                            'abort',
                            () => {
                                reject(
                                    new DOMException('Aborted', 'AbortError')
                                );
                            },
                            { once: true }
                        );
                    });
                }

                playbackSessionCount += 1;

                return Promise.resolve(
                    jsonOk({
                        MediaSources: [
                            {
                                Container: 'mkv',
                                DefaultAudioStreamIndex: 1,
                                Id: 'src-tp-prog',
                                MediaStreams: [
                                    { Codec: 'h264', Index: 0, Type: 'Video' },
                                    { Codec: 'aac', Index: 1, Type: 'Audio' },
                                    { Codec: 'aac', Index: 2, Type: 'Audio' }
                                ],
                                RunTimeTicks: 36_000_000_000,
                                SupportsDirectPlay: false,
                                SupportsDirectStream: false,
                                SupportsTranscoding: true,
                                TranscodingContainer: 'mp4',
                                TranscodingSubProtocol: 'http',
                                TranscodingUrl: '/videos/movie-a/stream.mp4'
                            }
                        ],
                        PlaySessionId: `ps-tp-prog-${playbackSessionCount}`
                    })
                );
            }

            if (url.includes('/Items/movie-b/PlaybackInfo')) {
                return Promise.resolve(
                    jsonOk({
                        MediaSources: [
                            {
                                Container: 'mp4',
                                Id: 'src-b',
                                Protocol: 'Http',
                                RunTimeTicks: 42_000_000_000,
                                SupportsDirectPlay: true,
                                SupportsDirectStream: true,
                                SupportsTranscoding: true
                            }
                        ],
                        PlaySessionId: 'ps-movie-b'
                    })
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
            fetchFn,
            nowMs: () => now,
            renderer: createDomRenderer(document, true)
        });
        receiver.start();
        runtime.emitReady();

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-tp-reload',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [trickplayMovie] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-tp-reload',
            command: 'Seek',
            options: { position: 45 },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        const firstBlobUrl = receiver.getState().trickplayBlobUrl;
        const trickplayEl = document.getElementById('trickplay-preview');

        expect(firstBlobUrl).toMatch(/^blob:/);
        expect(revokeSpy).not.toHaveBeenCalled();
        expect(trickplayEl?.classList.contains('d-none')).toBe(false);
        expect(trickplayEl?.style.backgroundImage).toBe(
            `url("${firstBlobUrl ?? ''}")`
        );

        now += 500;
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-tp-reload',
            command: 'SetAudioStreamIndex',
            options: { index: 2 },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        expect(revokeSpy).not.toHaveBeenCalled();
        expect(receiver.getState().trickplayBlobUrl).toBe(firstBlobUrl);
        expect(trickplayEl?.classList.contains('d-none')).toBe(false);
        expect(trickplayEl?.style.backgroundImage).toBe(
            `url("${firstBlobUrl ?? ''}")`
        );

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-tp-reload',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [MOVIE_B] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        expect(revokeSpy).toHaveBeenCalledWith(firstBlobUrl);
        expect(receiver.getState().trickplayBlobUrl).toBeNull();
        expect(trickplayEl?.classList.contains('d-none')).toBe(true);

        revokeSpy.mockClear();
        hangSegments = true;
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-tp-reload',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [trickplayMovie] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        const segmentsSignalBeforeNativeStop = lastSegmentsSignal;

        expect(segmentsSignalBeforeNativeStop?.aborted).toBe(false);

        hangReloadPlaybackInfo = true;
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-tp-reload',
            command: 'Seek',
            options: { position: 45 },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        const secondBlobUrl = receiver.getState().trickplayBlobUrl;
        const reloadSignalBeforeNativeStop = lastReloadSignal;

        expect(secondBlobUrl).toMatch(/^blob:/);
        expect(reloadSignalBeforeNativeStop?.aborted).toBe(false);

        runtime.triggerStopInterceptor();
        expect(receiver.getState().phase).toBe('idle');
        expect(revokeSpy).toHaveBeenCalledWith(secondBlobUrl);
        expect(reloadSignalBeforeNativeStop?.aborted).toBe(true);
        expect(segmentsSignalBeforeNativeStop?.aborted).toBe(true);

        revokeSpy.mockClear();
        hangReloadPlaybackInfo = false;
        hangSegments = true;
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-tp-reload',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [trickplayMovie] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        const segmentsSignalBeforeEos = lastSegmentsSignal;

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-tp-reload',
            command: 'Seek',
            options: { position: 45 },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        const thirdBlobUrl = receiver.getState().trickplayBlobUrl;
        const segmentsSignalAfterReload = lastSegmentsSignal;

        expect(thirdBlobUrl).toMatch(/^blob:/);
        expect(segmentsSignalBeforeEos?.aborted).toBe(true);
        expect(segmentsSignalAfterReload?.aborted).toBe(false);

        runtime.emitMediaFinished('END_OF_STREAM');
        expect(receiver.getState().phase).toBe('idle');
        expect(revokeSpy).toHaveBeenCalledWith(thirdBlobUrl);
        expect(segmentsSignalAfterReload?.aborted).toBe(true);

        revokeSpy.mockClear();
        hangSegments = true;
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-tp-reload',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [trickplayMovie] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-tp-reload',
            command: 'Seek',
            options: { position: 45 },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        const fourthBlobUrl = receiver.getState().trickplayBlobUrl;
        const segmentsSignalBeforeError = lastSegmentsSignal;

        expect(fourthBlobUrl).toMatch(/^blob:/);
        expect(segmentsSignalBeforeError?.aborted).toBe(false);

        runtime.emitError(false, 'FATAL_DECODE');
        expect(receiver.getState().phase).toBe('idle');
        expect(revokeSpy).toHaveBeenCalledWith(fourthBlobUrl);
        expect(segmentsSignalBeforeError?.aborted).toBe(true);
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
            renderAtTime: vi.fn(),
            setAssTrack: vi.fn(),
            setPgsTrack: vi.fn()
        };
        let failPlaybackInfo = false;
        let playbackSessionIndex = 0;

        const fetchFn = vi.fn((url: string, init?: RequestInit) => {
            recordedCalls.push({
                headers: (init?.headers ?? {}) as Record<string, string>,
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
        await vi.advanceTimersByTimeAsync(1_000);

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
        expect(subtitleRenderer.clear).toHaveBeenCalledTimes(1);
        expect(revokeSpy).toHaveBeenCalledWith(blobBeforeLoadFail);
        expect(
            document
                .getElementById('trickplay-preview')
                ?.classList.contains('d-none')
        ).toBe(true);
        expect(document.getElementById('error-toast')?.textContent).toBe(
            'Playback failed (LoadFailed)'
        );
    });
});
