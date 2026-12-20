// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
    LEGACY_CONNECTSDK_NAMESPACE,
    TINKERNORTH_CUSTOM_NAMESPACE
} from '../../cast/connectSdkAdapter';
import { BREADCRUMBS_STORAGE_KEY } from '../../domain/breadcrumbs';
import { formatClockTime } from '../../domain/formatting';
import { reduceReceiver } from '../../domain/reducer';
import type {
    ClientCapabilitiesPayload,
    JellyfinItem,
    PlaybackInfoRequest,
    PlaybackInfoResponse
} from '../../jellyfin/types';
import type {
    WebSocketEventListener,
    WebSocketEventType,
    WebSocketLike
} from '../../jellyfin/websocket';
import { FakeCastRuntime, mountReceiverDom } from '../../test/fakeCastRuntime';
import { createDomRenderer } from '../../ui/renderer';
import {
    createReceiver,
    STALL_WATCHDOG_MS,
    type ReceiverController
} from '../receiver';

/**
 * In-memory WebSocketLike test double capturing connections and simulating server frames.
 */
class FakeWebSocket implements WebSocketLike {
    public closed = false;
    public readyState = 1;
    public readonly sent: string[] = [];
    public readonly url: string;
    private readonly listeners = new Map<
        WebSocketEventType,
        Set<WebSocketEventListener>
    >();

    /**
     * Construct a FakeWebSocket bound to a Jellyfin WebSocket URL.
     * @param url - Resolved WebSocket endpoint URL.
     */
    constructor(url: string) {
        this.url = url;
    }

    /**
     * Register a socket event listener.
     * @param type - Socket event name.
     * @param listener - Callback handler.
     */
    public addEventListener(
        type: WebSocketEventType,
        listener: WebSocketEventListener
    ): void {
        let bucket = this.listeners.get(type);

        if (!bucket) {
            bucket = new Set();
            this.listeners.set(type, bucket);
        }

        bucket.add(listener);
    }

    /**
     * Mark the fake socket closed.
     */
    public close(): void {
        this.closed = true;
        this.readyState = 3;
    }

    /**
     * Emit a WebSocket close event to registered close listeners.
     */
    public emitClose(): void {
        this.readyState = 3;

        for (const listener of [...(this.listeners.get('close') ?? [])]) {
            listener({});
        }
    }

    /**
     * Emit a WebSocket open event to registered open listeners.
     */
    public emitOpen(): void {
        this.readyState = 1;

        for (const listener of [...(this.listeners.get('open') ?? [])]) {
            listener({});
        }
    }

    /**
     * Emit a serialized JSON message event to registered message listeners.
     * @param payload - Serializable Jellyfin WebSocket frame.
     */
    public emitMessage(payload: unknown): void {
        const event = { data: JSON.stringify(payload) };

        for (const listener of [...(this.listeners.get('message') ?? [])]) {
            listener(event);
        }
    }

    /**
     * Unregister a socket event listener.
     * @param type - Socket event name.
     * @param listener - Callback handler to remove.
     */
    public removeEventListener(
        type: WebSocketEventType,
        listener: WebSocketEventListener
    ): void {
        this.listeners.get(type)?.delete(listener);
    }

    /**
     * Record an outgoing frame sent over the socket.
     * @param data - Serialized payload.
     */
    public send(data: string): void {
        this.sent.push(data);
    }
}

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
    let sockets: FakeWebSocket[];

    const createWebSocket = (url: string): WebSocketLike => {
        const socket = new FakeWebSocket(url);

        sockets.push(socket);

        return socket;
    };

    beforeEach(() => {
        localStorage.clear();
        sessionStorage.clear();
        mountReceiverDom(document);
        runtime = new FakeCastRuntime();
        runtime.autoEmitOnLoad = true;
        recordedCalls = [];
        now = 10_000;
        sockets = [];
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
            createWebSocket,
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
            createWebSocket,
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
            createWebSocket,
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
            createWebSocket,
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
                    m.message.message === 'LOAD_FAILED'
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
            createWebSocket,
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
        expect(document.body.classList.contains('is-shutting-down')).toBe(true);
        receiver.shutdown();
        receiver.dispose();
        expect(document.body.classList.contains('is-shutting-down')).toBe(true);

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
            createWebSocket,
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
        expect(document.body.classList.contains('is-shutting-down')).toBe(true);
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
            createWebSocket,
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
        await vi.advanceTimersByTimeAsync(5_000);
        expect(pingCalls).toBe(0);

        now += 2_500;
        await vi.advanceTimersByTimeAsync(5_000);
        expect(pingCalls).toBe(1);

        now += 1_000;
        await vi.advanceTimersByTimeAsync(5_000);
        expect(pingCalls).toBe(1);

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'Stop',
            options: {},
            serverAddress: 'https://jellyfin.example'
        });
        expect(runtime.stopCalls).toHaveLength(1);

        now += 10_000;
        await vi.advanceTimersByTimeAsync(10_000);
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
            createWebSocket,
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
            createWebSocket,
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
            createWebSocket,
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
            createWebSocket,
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
            createWebSocket,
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
            createWebSocket,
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
            createWebSocket,
            fetchFn,
            nowMs: () => now,
            renderer: {
                ...baseRenderer,
                preloadImage: (url) => Promise.resolve(url)
            }
        });
        receiver.start();
        expect(receiver.getState().bootStage).toBe('starting');
        expect(document.body.className).toBe('boot');

        runtime.emitReady();
        expect(receiver.getState().bootStage).toBe('ready');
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
        ).toStrictEqual(['vtt']);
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
            createWebSocket,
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
            createWebSocket,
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
            loadVtt: vi.fn(),
            renderAtTime: vi.fn(),
            setAssTrack: vi.fn(),
            setPgsTrack: vi.fn(),
            setVttStyle: vi.fn()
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
            createWebSocket,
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
        expect(receiver.getState().errorBanner).toBe(
            'Playback failed (TRANSCODE_FATAL)'
        );
        expect(document.body.classList.contains('error')).toBe(true);
        expect(
            document.getElementById('error-tech-footer')?.textContent
        ).toContain('TRANSCODE_FATAL');
        expect(
            document.getElementById('error-toast')?.classList.contains('d-none')
        ).toBe(true);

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
            createWebSocket,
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
            '2 / 300'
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
            createWebSocket,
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
            createWebSocket,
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

        expect(statsText).toContain('Transcode (Audio codec, Bitrate limit)');
        expect(statsText).toContain(
            'HEVC • HDR10 → SDR (Tone-mapped) • 3840×2160'
        );
        expect(statsText).toContain('TrueHD 7.1 → AAC 2.0 • MKV → MP4');
        expect(statsText).toContain('65.4 → 40.0 Mbps (Live: 35.9 Mbps)');
        expect(statsText).toContain('3840×2160 • SDR • Stereo 2.0');
        expect(statsText).toContain('0 / 1500');
        expect(statsText).toContain('Stalls0');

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
            createWebSocket,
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

        expect(receiver.getState().errorBanner).toBe(
            'Cannot reach localhost from Chromecast. Connect using your server LAN IP or domain.'
        );
        expect(document.body.classList.contains('error')).toBe(true);
        expect(document.getElementById('error-guidance')?.textContent).toBe(
            "Chromecast can't reach localhost. Connect using your server's LAN IP or domain."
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

        expect(receiver.getState().errorBanner).toBe(
            'Jellyfin rejected authentication (HTTP 401). Reconnect in your Jellyfin app.'
        );
        expect(document.getElementById('error-headline')?.textContent).toBe(
            'Your Jellyfin sign-in expired'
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

        expect(receiver.getState().errorBanner).toBe(
            'HTTPS connection to Jellyfin failed. Verify a publicly trusted certificate (not self-signed) and CORS.'
        );
        expect(document.getElementById('error-guidance')?.textContent).toBe(
            'Secure connection failed. Check that your server uses a publicly trusted HTTPS certificate.'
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

        expect(receiver.getState().errorBanner).toBe(
            'Jellyfin server error (HTTP 500). Check your server logs.'
        );
        expect(document.getElementById('error-headline')?.textContent).toBe(
            'Your Jellyfin server ran into an error'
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
            createWebSocket,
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
        expect(segmentsSignalAfterReload).toBe(segmentsSignalBeforeEos);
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
        expect(receiver.getState().errorBanner).toBe(
            'Playback failed (LOAD_FAILED)'
        );
        expect(document.body.classList.contains('error')).toBe(true);
        expect(
            document.getElementById('error-tech-footer')?.textContent
        ).toContain('LOAD_FAILED');
    });

    test('inserts PlayNext immediately after active item, appends PlayLast to end, reports Photo capabilities, updates bandwidth hint, and avoids redundant telemetry re-render', async () => {
        const movieC: JellyfinItem = {
            Id: 'movie-c',
            MediaType: 'Video',
            Name: 'Movie C',
            RunTimeTicks: 30_000_000_000,
            Type: 'Movie'
        };
        const movieD: JellyfinItem = {
            Id: 'movie-d',
            MediaType: 'Video',
            Name: 'Movie D',
            RunTimeTicks: 30_000_000_000,
            Type: 'Movie'
        };
        const capabilitiesBodies: ClientCapabilitiesPayload[] = [];

        const fetchFn = vi.fn((url: string, init?: RequestInit) => {
            if (url.includes('/Sessions/Capabilities/Full')) {
                capabilitiesBodies.push(
                    JSON.parse(
                        typeof init?.body === 'string' ? init.body : '{}'
                    ) as ClientCapabilitiesPayload
                );

                return Promise.resolve(jsonOk({}));
            }

            if (url.endsWith('/Items/movie-a')) {
                return Promise.resolve(jsonOk(MOVIE_A));
            }

            if (url.includes('/Items/movie-a/PlaybackInfo')) {
                return Promise.resolve(
                    jsonOk({
                        MediaSources: [
                            {
                                Container: 'mp4',
                                Id: 'src-a',
                                Protocol: 'Http',
                                RunTimeTicks: 36_000_000_000,
                                SupportsDirectPlay: true
                            }
                        ],
                        PlaySessionId: 'ps-q-1'
                    })
                );
            }

            return Promise.resolve(jsonOk({}));
        });

        const baseRenderer = createDomRenderer(document, true);
        const renderSpy = vi.fn(baseRenderer.render);
        const trackedRenderer = {
            ...baseRenderer,
            render: renderSpy
        };

        receiver = createReceiver({
            castRuntime: runtime,
            clientVersion: '4.2.0',
            createWebSocket,
            fetchFn,
            nowMs: () => now,
            renderer: trackedRenderer
        });
        receiver.start();
        runtime.emitReady();

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-queue-1',
            command: 'PlayNow',
            maxBitrate: 18_500_000,
            options: { items: [MOVIE_A, MOVIE_B] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        expect(capabilitiesBodies[0]?.PlayableMediaTypes).toStrictEqual([
            'Audio',
            'Photo',
            'Video'
        ]);
        expect(runtime.streamingBandwidthHintBps).toBe(18_500_000);
        expect(sockets).toHaveLength(1);
        expect(sockets[0]?.url).toContain(
            'wss://jellyfin.example/socket?ApiKey=token-queue-1'
        );

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-queue-1',
            command: 'PlayNext',
            options: { items: [movieC] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        expect(receiver.getState().queue.items.map((i) => i.Id)).toStrictEqual([
            'movie-a',
            'movie-c',
            'movie-b'
        ]);
        expect(
            runtime.syncedQueue?.items.map((i) => i.contentId)
        ).toStrictEqual(['movie-a', 'movie-c', 'movie-b']);
        expect(runtime.syncedQueue?.currentIndex).toBe(0);

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-queue-1',
            command: 'PlayLast',
            options: { items: [movieD] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        expect(receiver.getState().queue.items.map((i) => i.Id)).toStrictEqual([
            'movie-a',
            'movie-c',
            'movie-b',
            'movie-d'
        ]);
        expect(
            runtime.syncedQueue?.items.map((i) => i.contentId)
        ).toStrictEqual(['movie-a', 'movie-c', 'movie-b', 'movie-d']);

        runtime.telemetry = {
            decodedFrames: 100,
            droppedFrames: 1,
            estimatedBandwidthBps: 19_000_000,
            height: 1080,
            stallsDetected: 0,
            streamBandwidthBps: 12_000_000,
            width: 1920
        };
        renderSpy.mockClear();
        runtime.receiveCustomMessage(TINKERNORTH_CUSTOM_NAMESPACE, {
            command: 'ToggleStats'
        });

        expect(renderSpy).toHaveBeenCalledTimes(1);
        expect(receiver.getState().telemetry?.decodedFrames).toBe(100);
        expect(document.getElementById('stats-overlay')?.textContent).toContain(
            '1 / 100'
        );
    });

    test('closes LiveStreams on Stop, item switch, MediaFinished, fatal PlayerError, and SHUTDOWN with keepalive', async () => {
        let liveCounter = 0;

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

            if (url.includes('/PlaybackInfo')) {
                const isB = url.includes('/Items/movie-b/');

                if (isB) {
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
                            PlaySessionId: 'ps-direct-b'
                        })
                    );
                }

                return Promise.resolve(
                    jsonOk({
                        MediaSources: [
                            {
                                Container: 'mkv',
                                Id: 'src-live',
                                OpenToken: 'open-live',
                                RequiresOpening: true,
                                SupportsTranscoding: true,
                                TranscodingContainer: 'mp4',
                                TranscodingSubProtocol: 'hls',
                                TranscodingUrl: '/videos/movie-a/live.m3u8'
                            }
                        ],
                        PlaySessionId: `ps-live-${liveCounter + 1}`
                    })
                );
            }

            if (url.includes('/LiveStreams/Open')) {
                liveCounter += 1;

                return Promise.resolve(
                    jsonOk({
                        MediaSource: {
                            Container: 'mkv',
                            Id: 'src-live-open',
                            LiveStreamId: `ls-${liveCounter}`,
                            SupportsTranscoding: true,
                            TranscodingContainer: 'mp4',
                            TranscodingSubProtocol: 'hls',
                            TranscodingUrl: `/videos/movie-a/live-${liveCounter}.m3u8`
                        }
                    })
                );
            }

            return Promise.resolve(jsonOk({}));
        });

        receiver = createReceiver({
            castRuntime: runtime,
            clientVersion: '4.2.0',
            createWebSocket,
            fetchFn,
            nowMs: () => now,
            renderer: createDomRenderer(document, true)
        });
        receiver.start();

        const playLive = async (): Promise<void> => {
            runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
                accessToken: 'token-live-1',
                command: 'PlayNow',
                maxBitrate: 20_000_000,
                options: { items: [MOVIE_A] },
                serverAddress: 'https://jellyfin.example'
            });
            await flushAsync();
        };

        const closedLiveStreams = (): readonly {
            readonly keepalive?: boolean;
            readonly url: string;
        }[] =>
            recordedCalls.filter(
                (c) =>
                    c.method === 'POST' && c.url.includes('/LiveStreams/Close')
            );

        await playLive();
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-live-1',
            command: 'Stop',
            options: {},
            serverAddress: 'https://jellyfin.example'
        });
        expect(
            closedLiveStreams().some((c) => c.url.includes('liveStreamId=ls-1'))
        ).toBe(true);

        await playLive();
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-live-1',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [MOVIE_B] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();
        expect(
            closedLiveStreams().some((c) => c.url.includes('liveStreamId=ls-2'))
        ).toBe(true);

        await playLive();
        runtime.emitMediaFinished('END_OF_STREAM', 30, 'ps-live-3');
        expect(
            closedLiveStreams().some((c) => c.url.includes('liveStreamId=ls-3'))
        ).toBe(true);

        await playLive();
        runtime.emitError(false, 'FATAL_LIVE_ERR');
        expect(
            closedLiveStreams().some((c) => c.url.includes('liveStreamId=ls-4'))
        ).toBe(true);

        await playLive();
        runtime.emitShutdown();
        expect(
            closedLiveStreams().some(
                (c) =>
                    c.url.includes('liveStreamId=ls-5') && c.keepalive === true
            )
        ).toBe(true);
        expect(sockets[0]?.closed).toBe(true);
    });

    test('transfers full Cast session state via STREAM_TRANSFER and resumes seamlessly on a fresh receiver', async () => {
        const recordedPlaybackReqs: PlaybackInfoRequest[] = [];
        const fetchFn = vi.fn((url: string, init?: RequestInit) => {
            if (url.endsWith('/Items/movie-a')) {
                return Promise.resolve(jsonOk(MOVIE_A));
            }

            if (url.endsWith('/Items/movie-b')) {
                return Promise.resolve(jsonOk(MOVIE_B));
            }

            if (url.includes('/PlaybackInfo')) {
                recordedPlaybackReqs.push(
                    JSON.parse(
                        typeof init?.body === 'string' ? init.body : '{}'
                    ) as PlaybackInfoRequest
                );

                const isB = url.includes('/Items/movie-b/');

                return Promise.resolve(
                    jsonOk({
                        MediaSources: [
                            {
                                Container: 'mp4',
                                Id: isB ? 'src-b' : 'src-a',
                                Protocol: 'Http',
                                RunTimeTicks: 42_000_000_000,
                                SupportsDirectPlay: true
                            }
                        ],
                        PlaySessionId: isB ? 'ps-tr-b' : 'ps-tr-a'
                    })
                );
            }

            return Promise.resolve(jsonOk({}));
        });

        receiver = createReceiver({
            castRuntime: runtime,
            clientVersion: '4.2.0',
            createWebSocket,
            fetchFn,
            nowMs: () => now,
            renderer: createDomRenderer(document, true)
        });
        receiver.start();

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-transfer-1',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: {
                items: [MOVIE_A, MOVIE_B],
                startIndex: 1
            },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-transfer-1',
            command: 'SetRepeatMode',
            options: { RepeatMode: 'RepeatAll' },
            serverAddress: 'https://jellyfin.example'
        });
        runtime.receiveCustomMessage(TINKERNORTH_CUSTOM_NAMESPACE, {
            command: 'UpdatePreferences',
            preferences: { ambientClock24h: true, autoSkipRecap: true }
        });
        runtime.receiveCustomMessage(TINKERNORTH_CUSTOM_NAMESPACE, {
            command: 'SetPlaybackRate',
            rate: 1.5
        });
        runtime.currentTimeSec = 45;

        const transfer = runtime.invokeStoreSession();

        expect(transfer).not.toBeNull();
        expect(transfer?.currentIndex).toBe(1);
        expect(transfer?.playbackRate).toBe(1.5);
        expect(transfer?.repeatMode).toBe('RepeatAll');
        expect(transfer?.startPositionTicks).toBe(450_000_000);
        expect(transfer?.preferences.ambientClock24h).toBe(true);
        expect(transfer?.queueItems.map((i) => i.Id)).toStrictEqual([
            'movie-a',
            'movie-b'
        ]);

        const runtime2 = new FakeCastRuntime();

        runtime2.autoEmitOnLoad = true;

        const receiver2 = createReceiver({
            castRuntime: runtime2,
            clientVersion: '4.2.0',
            createWebSocket,
            fetchFn,
            nowMs: () => now,
            renderer: createDomRenderer(document, true)
        });

        receiver2.start();
        expect(transfer ? runtime2.invokeResumeSession(transfer) : false).toBe(
            true
        );
        await flushAsync();

        expect(receiver2.getState().auth?.accessToken).toBe('token-transfer-1');
        expect(receiver2.getState().queue.currentIndex).toBe(1);
        expect(receiver2.getState().repeatMode).toBe('RepeatAll');
        expect(receiver2.getState().playbackRate).toBe(1.5);
        expect(receiver2.getState().preferences.autoSkipRecap).toBe(true);
        expect(recordedPlaybackReqs.at(-1)?.StartTimeTicks).toBe(450_000_000);
        expect(runtime2.loadSpecs[0]?.customData.itemId).toBe('movie-b');
        expect(runtime2.loadSpecs[0]?.playbackRate).toBe(1.5);
        expect(runtime2.playbackRate).toBe(1.5);
        expect(sockets).toHaveLength(2);

        receiver2.dispose();
    });

    test('applies PLAYBACK_RATE via interceptor, command, and CAF rate change while reporting PlaybackRate and forwarding subtitle language', async () => {
        const progressBodies: Record<string, unknown>[] = [];
        const fetchFn = vi.fn((url: string, init?: RequestInit) => {
            if (url.includes('/Sessions/Playing/Progress')) {
                progressBodies.push(
                    JSON.parse(
                        typeof init?.body === 'string' ? init.body : '{}'
                    ) as Record<string, unknown>
                );
            }

            if (url.endsWith('/Items/movie-a')) {
                return Promise.resolve(jsonOk(MOVIE_A));
            }

            if (url.includes('/Items/movie-a/PlaybackInfo')) {
                return Promise.resolve(
                    jsonOk({
                        MediaSources: [
                            {
                                Container: 'mp4',
                                DefaultSubtitleStreamIndex: 2,
                                Id: 'src-rate',
                                MediaStreams: [
                                    {
                                        Codec: 'vtt',
                                        DeliveryMethod: 'Hls',
                                        Index: 2,
                                        Language: 'eng',
                                        Type: 'Subtitle'
                                    }
                                ],
                                Protocol: 'Http',
                                RunTimeTicks: 36_000_000_000,
                                SupportsDirectPlay: true
                            }
                        ],
                        PlaySessionId: 'ps-rate'
                    })
                );
            }

            return Promise.resolve(jsonOk({}));
        });

        receiver = createReceiver({
            castRuntime: runtime,
            clientVersion: '4.2.0',
            createWebSocket,
            fetchFn,
            nowMs: () => now,
            renderer: createDomRenderer(document, true)
        });
        receiver.start();

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-rate-1',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [MOVIE_A] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        expect(runtime.appliedTextTracks.at(-1)?.trackIndex).toBe(2);
        expect(runtime.appliedTextTracks.at(-1)?.language).toBe('eng');

        expect(runtime.invokeSetPlaybackRate(1.5)).toBe(false);
        expect(runtime.playbackRateCalls).toStrictEqual([]);
        expect(receiver.getState().playbackRate).toBe(1.5);

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-rate-1',
            command: 'SetPlaybackRate',
            options: { rate: 2 },
            serverAddress: 'https://jellyfin.example'
        });
        expect(runtime.playbackRateCalls).toStrictEqual([2]);

        // Verify FakeCastRuntime clamps playback rate to CAF v3 [0.5, 2.0] bounds
        runtime.setPlaybackRate(0.25);
        runtime.setPlaybackRate(4);
        expect(runtime.playbackRateCalls).toStrictEqual([2, 0.5, 2]);

        runtime.emitRateChange(1.75, 20);
        expect(receiver.getState().playbackRate).toBe(1.75);
        expect(progressBodies.at(-1)?.['PlaybackRate']).toBe(1.75);
        expect(runtime.sentMessages.at(-1)?.message).toMatchObject({
            data: {
                PlayState: {
                    PlaybackRate: 1.75
                }
            },
            type: 'playstatechange'
        });
    });

    test('switches multi-audio DirectStream tracks in-place without reload, reloads for Transcode or unavailable tracks, and supports EDIT_AUDIO_TRACKS by language', async () => {
        const playbackReqs: PlaybackInfoRequest[] = [];
        let forceTranscode = false;
        const fetchFn = vi.fn((url: string, init?: RequestInit) => {
            if (url.endsWith('/Items/movie-a')) {
                return Promise.resolve(jsonOk(MOVIE_A));
            }

            if (url.includes('/Items/movie-a/PlaybackInfo')) {
                playbackReqs.push(
                    JSON.parse(
                        typeof init?.body === 'string' ? init.body : '{}'
                    ) as PlaybackInfoRequest
                );

                return Promise.resolve(
                    jsonOk({
                        MediaSources: [
                            {
                                Container: 'mkv',
                                DefaultAudioStreamIndex: 1,
                                Id: 'src-audio',
                                MediaStreams: [
                                    { Codec: 'h264', Index: 0, Type: 'Video' },
                                    {
                                        Codec: 'aac',
                                        Index: 1,
                                        Language: 'eng',
                                        Type: 'Audio'
                                    },
                                    {
                                        Codec: 'aac',
                                        Index: 2,
                                        Language: 'jpn',
                                        Type: 'Audio'
                                    },
                                    {
                                        Codec: 'aac',
                                        Index: 3,
                                        Language: 'spa',
                                        Type: 'Audio'
                                    }
                                ],
                                RunTimeTicks: 36_000_000_000,
                                SupportsDirectStream: !forceTranscode,
                                SupportsTranscoding: true,
                                TranscodingContainer: 'mp4',
                                TranscodingSubProtocol: 'hls',
                                TranscodingUrl: '/videos/movie-a/main.m3u8'
                            }
                        ],
                        PlaySessionId: `ps-aud-${playbackReqs.length}`
                    })
                );
            }

            return Promise.resolve(jsonOk({}));
        });

        receiver = createReceiver({
            castRuntime: runtime,
            clientVersion: '4.2.0',
            createWebSocket,
            fetchFn,
            nowMs: () => now,
            renderer: createDomRenderer(document, true)
        });
        receiver.start();

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-audio-1',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [MOVIE_A] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        runtime.setAudioTracks([
            { language: 'eng', trackId: 101 },
            { language: 'jpn', trackId: 102 }
        ]);
        expect(playbackReqs).toHaveLength(1);
        expect(runtime.loadSpecs).toHaveLength(1);

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-audio-1',
            command: 'SetAudioStreamIndex',
            options: { index: 2 },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        expect(runtime.appliedAudioTracks.at(-1)).toStrictEqual({
            language: 'jpn',
            trackId: 102
        });
        expect(runtime.activeAudioTrackId).toBe(102);
        expect(playbackReqs).toHaveLength(1);
        expect(runtime.loadSpecs).toHaveLength(1);

        expect(runtime.invokeEditAudioTracks('eng')).toBe(true);
        await flushAsync();
        expect(runtime.activeAudioTrackId).toBe(101);
        expect(playbackReqs).toHaveLength(1);

        expect(runtime.invokeEditAudioTracks('spa')).toBe(true);
        await flushAsync();
        expect(playbackReqs).toHaveLength(2);
        expect(playbackReqs[1]?.AudioStreamIndex).toBe(3);
        expect(runtime.loadSpecs).toHaveLength(2);

        // Transcode streams ALWAYS reload on audio switches (never false-positive in-place)
        forceTranscode = true;
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-audio-1',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [MOVIE_A] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();
        expect(receiver.getState().session.playMethod).toBe('Transcode');

        const appliedCountBeforeTranscodeSwitch =
            runtime.appliedAudioTracks.length;
        const reqCountBeforeTranscodeSwitch = playbackReqs.length;

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-audio-1',
            command: 'SetAudioStreamIndex',
            options: { index: 2 },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();
        expect(runtime.appliedAudioTracks).toHaveLength(
            appliedCountBeforeTranscodeSwitch
        );
        expect(playbackReqs).toHaveLength(reqCountBeforeTranscodeSwitch + 1);
        expect(playbackReqs.at(-1)?.AudioStreamIndex).toBe(2);

        const ws = sockets[0];

        ws?.emitMessage({
            Data: { Arguments: { Index: 1 }, Name: 'SetAudioStreamIndex' },
            MessageType: 'GeneralCommand'
        });
        await flushAsync();
        expect(runtime.appliedAudioTracks).toHaveLength(
            appliedCountBeforeTranscodeSwitch
        );
        expect(playbackReqs).toHaveLength(reqCountBeforeTranscodeSwitch + 2);
        expect(playbackReqs.at(-1)?.AudioStreamIndex).toBe(1);
    });

    test('triggers Trickplay preview and chapter label on native CAF seek', async () => {
        const chapterMovie: JellyfinItem = {
            ...MOVIE_A,
            Chapters: [
                { Name: 'Opening', StartPositionTicks: 0 },
                { Name: 'The Heist', StartPositionTicks: 600_000_000 },
                { Name: 'Finale', StartPositionTicks: 1_800_000_000 }
            ],
            Trickplay: {
                'src-chap': {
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
        const fetchFn = vi.fn((url: string) => {
            if (url.endsWith('/Items/movie-a')) {
                return Promise.resolve(jsonOk(chapterMovie));
            }

            if (url.includes('/Items/movie-a/PlaybackInfo')) {
                return Promise.resolve(
                    jsonOk({
                        MediaSources: [
                            {
                                Container: 'mp4',
                                Id: 'src-chap',
                                Protocol: 'Http',
                                RunTimeTicks: 3_600_000_000,
                                SupportsDirectPlay: true
                            }
                        ],
                        PlaySessionId: 'ps-chap'
                    })
                );
            }

            if (url.includes('/Trickplay/320/0.jpg')) {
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
            clientVersion: '4.2.0',
            createWebSocket,
            fetchFn,
            nowMs: () => now,
            renderer: createDomRenderer(document, true)
        });
        receiver.start();

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-chap-1',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [chapterMovie] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        expect(runtime.triggerSeekInterceptor(95)).toBe(false);
        await flushAsync();

        const trickplayEl = document.getElementById('trickplay-preview');

        expect(trickplayEl?.classList.contains('d-none')).toBe(false);
        expect(document.getElementById('trickplay-time')?.textContent).toBe(
            '1:35'
        );
        expect(document.getElementById('trickplay-chapter')?.textContent).toBe(
            'The Heist'
        );
    });

    test('supports NextChapter/PreviousChapter, Outro credits skip (client-seek and reload), SetMediaSourceId multi-version switch, and music gapless prefetch', async () => {
        const chapterMovie: JellyfinItem = {
            ...MOVIE_A,
            Chapters: [
                { Name: 'Ch 1', StartPositionTicks: 0 },
                { Name: 'Ch 2', StartPositionTicks: 600_000_000 },
                { Name: 'Ch 3', StartPositionTicks: 1_800_000_000 }
            ],
            RunTimeTicks: 1_200_000_000
        };
        const song1: JellyfinItem = {
            Id: 'song-gap-1',
            MediaType: 'Audio',
            Name: 'Track One',
            RunTimeTicks: 600_000_000,
            Type: 'Audio'
        };
        const song2: JellyfinItem = {
            Id: 'song-gap-2',
            MediaType: 'Audio',
            Name: 'Track Two',
            RunTimeTicks: 600_000_000,
            Type: 'Audio'
        };
        const playbackReqs: PlaybackInfoRequest[] = [];
        let forceHttpNonSeekable = false;

        const fetchFn = vi.fn((url: string, init?: RequestInit) => {
            if (url.endsWith('/Items/movie-a')) {
                return Promise.resolve(jsonOk(chapterMovie));
            }

            if (url.endsWith('/Items/song-gap-1')) {
                return Promise.resolve(jsonOk(song1));
            }

            if (url.endsWith('/Items/song-gap-2')) {
                return Promise.resolve(jsonOk(song2));
            }

            if (url.includes('/MediaSegments/movie-a')) {
                return Promise.resolve(
                    jsonOk({
                        Items: [
                            {
                                EndTicks: 1_200_000_000,
                                Id: 'seg-outro-1',
                                StartTicks: 1_000_000_000,
                                Type: 'Outro'
                            }
                        ]
                    })
                );
            }

            if (url.includes('/PlaybackInfo')) {
                const req = JSON.parse(
                    typeof init?.body === 'string' ? init.body : '{}'
                ) as PlaybackInfoRequest;

                playbackReqs.push(req);

                if (url.includes('/song-gap-')) {
                    const isSecond = url.includes('song-gap-2');

                    return Promise.resolve(
                        jsonOk({
                            MediaSources: [
                                {
                                    Container: 'mp3',
                                    Id: isSecond ? 'src-song-2' : 'src-song-1',
                                    Protocol: 'Http',
                                    RunTimeTicks: 600_000_000,
                                    SupportsDirectPlay: true
                                }
                            ],
                            PlaySessionId: isSecond ? 'ps-s2' : 'ps-s1'
                        })
                    );
                }

                if (forceHttpNonSeekable) {
                    return Promise.resolve(
                        jsonOk({
                            MediaSources: [
                                {
                                    Container: 'mkv',
                                    Id: 'src-http-tx',
                                    RunTimeTicks: 1_200_000_000,
                                    SupportsTranscoding: true,
                                    TranscodingContainer: 'mp4',
                                    TranscodingSubProtocol: 'http',
                                    TranscodingUrl: '/videos/movie-a/tx.mp4'
                                }
                            ],
                            PlaySessionId: `ps-tx-${playbackReqs.length}`
                        })
                    );
                }

                return Promise.resolve(
                    jsonOk({
                        MediaSources: [
                            {
                                Container: 'mp4',
                                Id: 'src-4k',
                                Protocol: 'Http',
                                RunTimeTicks: 1_200_000_000,
                                SupportsDirectPlay: true
                            },
                            {
                                Container: 'mp4',
                                Id: 'src-1080p',
                                Protocol: 'Http',
                                RunTimeTicks: 1_200_000_000,
                                SupportsDirectPlay: true
                            }
                        ],
                        PlaySessionId: `ps-mv-${playbackReqs.length}`
                    })
                );
            }

            return Promise.resolve(jsonOk({}));
        });

        receiver = createReceiver({
            castRuntime: runtime,
            clientVersion: '4.2.0',
            createWebSocket,
            fetchFn,
            nowMs: () => now,
            renderer: createDomRenderer(document, true)
        });
        receiver.start();

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-chap-2',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [chapterMovie] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        runtime.currentTimeSec = 10;
        runtime.receiveCustomMessage(TINKERNORTH_CUSTOM_NAMESPACE, {
            command: 'NextChapter'
        });
        expect(runtime.seekCalls.at(-1)).toBe(60);

        runtime.currentTimeSec = 70;
        runtime.receiveCustomMessage(TINKERNORTH_CUSTOM_NAMESPACE, {
            command: 'PreviousChapter'
        });
        expect(runtime.seekCalls.at(-1)).toBe(60);

        runtime.currentTimeSec = 61;
        runtime.receiveCustomMessage(TINKERNORTH_CUSTOM_NAMESPACE, {
            command: 'PreviousChapter'
        });
        expect(runtime.seekCalls.at(-1)).toBe(0);

        runtime.currentTimeSec = 105;
        runtime.receiveCustomMessage(TINKERNORTH_CUSTOM_NAMESPACE, {
            command: 'SkipSegment'
        });
        expect(runtime.seekCalls.at(-1)).toBe(119.5);

        runtime.currentTimeSec = 42;
        runtime.receiveCustomMessage(TINKERNORTH_CUSTOM_NAMESPACE, {
            command: 'SetMediaSourceId',
            mediaSourceId: 'src-1080p'
        });
        await flushAsync();
        expect(playbackReqs.at(-1)?.MediaSourceId).toBe('src-1080p');
        expect(receiver.getState().session.mediaSourceId).toBe('src-1080p');

        forceHttpNonSeekable = true;
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-chap-2',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [chapterMovie] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        const stopCallsBeforeOutroSkip = runtime.stopCalls.length;

        runtime.currentTimeSec = 105;
        runtime.receiveCustomMessage(TINKERNORTH_CUSTOM_NAMESPACE, {
            command: 'SkipSegment'
        });
        await flushAsync();
        expect(receiver.getState().phase).toBe('idle');
        expect(runtime.stopCalls).toHaveLength(stopCallsBeforeOutroSkip + 1);

        forceHttpNonSeekable = false;
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-chap-2',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [song1, song2] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        const reqsBeforePrefetch = playbackReqs.length;

        runtime.emitTimeUpdate(40);
        await flushAsync();
        expect(receiver.getState().prefetchedNext?.itemId).toBe('song-gap-2');
        expect(playbackReqs.length).toBe(reqsBeforePrefetch + 1);

        runtime.emitMediaFinished('END_OF_STREAM', 60, 'ps-s1');
        await flushAsync();
        expect(playbackReqs.length).toBe(reqsBeforePrefetch + 1);
        expect(runtime.loadSpecs.at(-1)?.customData.itemId).toBe('song-gap-2');
    });

    test('handles Jellyfin WebSocket remote Playstate, Play, GeneralCommand, SyncPlayGroupUpdate, and scheduled SyncPlayCommand', async () => {
        vi.useFakeTimers();

        const movieC: JellyfinItem = {
            Id: 'movie-c',
            MediaType: 'Video',
            Name: 'Movie C',
            RunTimeTicks: 30_000_000_000,
            Type: 'Movie'
        };
        const playbackReqs: PlaybackInfoRequest[] = [];
        const fetchFn = vi.fn((url: string, init?: RequestInit) => {
            if (url.endsWith('/Items/movie-a')) {
                return Promise.resolve(jsonOk(MOVIE_A));
            }

            if (url.endsWith('/Items/movie-b')) {
                return Promise.resolve(jsonOk(MOVIE_B));
            }

            if (url.endsWith('/Items/movie-c')) {
                return Promise.resolve(jsonOk(movieC));
            }

            if (url.endsWith('/Items/song-mix')) {
                return Promise.resolve(
                    jsonOk({
                        Id: 'song-mix',
                        MediaType: 'Audio',
                        Name: 'Mix Seed',
                        Type: 'Audio'
                    })
                );
            }

            if (url.includes('/InstantMix')) {
                return Promise.resolve(jsonOk({ Items: [MOVIE_A] }));
            }

            if (url.includes('/Items?')) {
                return Promise.resolve(jsonOk({ Items: [MOVIE_A, MOVIE_B] }));
            }

            if (url.includes('/PlaybackInfo')) {
                playbackReqs.push(
                    JSON.parse(
                        typeof init?.body === 'string' ? init.body : '{}'
                    ) as PlaybackInfoRequest
                );

                return Promise.resolve(
                    jsonOk({
                        MediaSources: [
                            {
                                Container: 'mp4',
                                DefaultAudioStreamIndex: 1,
                                Id: 'src-ws',
                                MediaStreams: [
                                    {
                                        Codec: 'aac',
                                        Index: 1,
                                        Language: 'eng',
                                        Type: 'Audio'
                                    },
                                    {
                                        Codec: 'aac',
                                        Index: 2,
                                        Language: 'jpn',
                                        Type: 'Audio'
                                    },
                                    {
                                        Codec: 'aac',
                                        Index: 3,
                                        Language: 'spa',
                                        Type: 'Audio'
                                    },
                                    {
                                        Codec: 'vtt',
                                        DeliveryMethod: 'Hls',
                                        Index: 4,
                                        Language: 'eng',
                                        Type: 'Subtitle'
                                    }
                                ],
                                Protocol: 'Http',
                                RunTimeTicks: 36_000_000_000,
                                SupportsDirectPlay: true
                            }
                        ],
                        PlaySessionId: `ps-ws-${playbackReqs.length}`
                    })
                );
            }

            return Promise.resolve(jsonOk({}));
        });

        receiver = createReceiver({
            castRuntime: runtime,
            clientVersion: '4.2.0',
            createWebSocket,
            fetchFn,
            nowMs: () => now,
            renderer: createDomRenderer(document, true)
        });
        receiver.start();

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-ws-1',
            command: 'Identify',
            maxBitrate: 20_000_000,
            options: {},
            serverAddress: 'https://jellyfin.example'
        });
        await vi.advanceTimersByTimeAsync(0);

        const ws = sockets[0];

        expect(ws).toBeDefined();

        ws?.emitMessage({ Data: {}, MessageType: 'Play' });
        ws?.emitMessage({ Data: { ItemIds: [] }, MessageType: 'Play' });
        ws?.emitMessage({
            Data: { ItemIds: 'not-array', PlayCommand: 'PlayNow' },
            MessageType: 'Play'
        });
        ws?.emitMessage({
            Data: { ItemIds: [123, '', '   '], PlayCommand: 'PlayNow' },
            MessageType: 'Play'
        });
        ws?.emitMessage({
            Data: {
                Arguments: 'not-an-object',
                Name: 'SetAudioStreamIndex'
            },
            MessageType: 'GeneralCommand'
        });
        ws?.emitMessage({
            Data: { Arguments: ['not-a-record'], Name: 'SetRepeatMode' },
            MessageType: 'GeneralCommand'
        });
        ws?.emitMessage({
            Data: { Arguments: { Index: null }, Name: 'SetAudioStreamIndex' },
            MessageType: 'GeneralCommand'
        });
        ws?.emitMessage({
            Data: { Arguments: { Index: 1.5 }, Name: 'SetAudioStreamIndex' },
            MessageType: 'GeneralCommand'
        });
        ws?.emitMessage({
            Data: { Arguments: { Index: '1' }, Name: 'SetAudioStreamIndex' },
            MessageType: 'GeneralCommand'
        });
        ws?.emitMessage({
            Data: { ItemIds: ['movie-a'], PlayCommand: 'Unknown' },
            MessageType: 'Play'
        });
        ws?.emitMessage({
            Data: {
                Command: 'Seek',
                PositionTicks: 'not-a-number',
                When: 12345
            },
            MessageType: 'SyncPlayCommand'
        });
        ws?.emitMessage({
            Data: { GroupId: 999, Type: 'GroupJoined' },
            MessageType: 'SyncPlayGroupUpdate'
        });
        ws?.emitMessage({
            Data: { GroupId: '', Type: 'GroupJoined' },
            MessageType: 'SyncPlayGroupUpdate'
        });
        expect(receiver.getState().syncPlayGroupId).toBeNull();

        ws?.emitMessage({
            Data: {
                AudioStreamIndex: 1,
                ItemIds: ['movie-a', 'movie-b'],
                MediaSourceId: 'src-ws',
                PlayCommand: 'PlayNow',
                StartIndex: 0,
                StartPositionTicks: 100_000_000,
                SubtitleStreamIndex: 4
            },
            MessageType: 'Play'
        });
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);

        expect(receiver.getState().phase).toBe('playing');
        expect(playbackReqs.at(-1)?.AudioStreamIndex).toBe(1);
        expect(playbackReqs.at(-1)?.SubtitleStreamIndex).toBe(4);
        expect(playbackReqs.at(-1)?.StartTimeTicks).toBe(100_000_000);

        ws?.emitMessage({
            Data: { ItemIds: ['movie-c'], PlayCommand: 'PlayNext' },
            MessageType: 'Play'
        });
        await vi.advanceTimersByTimeAsync(0);
        expect(receiver.getState().queue.items.map((i) => i.Id)).toStrictEqual([
            'movie-a',
            'movie-c',
            'movie-b'
        ]);

        ws?.emitMessage({
            Data: { ItemIds: ['movie-a'], PlayCommand: 'PlayLast' },
            MessageType: 'Play'
        });
        await vi.advanceTimersByTimeAsync(0);
        expect(receiver.getState().queue.items).toHaveLength(4);

        ws?.emitMessage({
            Data: { Command: 'Pause' },
            MessageType: 'Playstate'
        });
        expect(runtime.pauseCalls).toHaveLength(1);

        ws?.emitMessage({
            Data: { Command: 'PlayPause' },
            MessageType: 'Playstate'
        });
        expect(runtime.playCalls).toHaveLength(1);

        ws?.emitMessage({
            Data: { Command: 'Unpause' },
            MessageType: 'Playstate'
        });
        expect(runtime.playCalls).toHaveLength(2);

        ws?.emitMessage({
            Data: { Command: 'Seek', SeekPositionTicks: null },
            MessageType: 'Playstate'
        });
        ws?.emitMessage({
            Data: { Command: 'Seek', SeekPositionTicks: 500_000_000 },
            MessageType: 'Playstate'
        });
        expect(runtime.seekCalls.at(-1)).toBe(50);

        ws?.emitMessage({
            Data: { Command: 'Rewind' },
            MessageType: 'Playstate'
        });
        expect(runtime.seekCalls.at(-1)).toBe(20);

        ws?.emitMessage({
            Data: { Command: 'FastForward' },
            MessageType: 'Playstate'
        });
        expect(runtime.seekCalls.at(-1)).toBe(50);

        ws?.emitMessage({
            Data: { Command: 'NextTrack' },
            MessageType: 'Playstate'
        });
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);
        expect(receiver.getState().queue.currentIndex).toBe(1);

        ws?.emitMessage({
            Data: { Command: 'PreviousTrack' },
            MessageType: 'Playstate'
        });
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);
        expect(receiver.getState().queue.currentIndex).toBe(0);

        ws?.emitMessage({
            Data: { Command: 'UnknownPlaystate' },
            MessageType: 'Playstate'
        });

        runtime.setAudioTracks([
            { language: 'eng', trackId: 101 },
            { language: 'jpn', trackId: 102 }
        ]);
        ws?.emitMessage({
            Data: { Arguments: { Index: '' }, Name: 'SetAudioStreamIndex' },
            MessageType: 'GeneralCommand'
        });
        ws?.emitMessage({
            Data: { Arguments: { Index: 'abc' }, Name: 'SetAudioStreamIndex' },
            MessageType: 'GeneralCommand'
        });
        ws?.emitMessage({
            Data: { Arguments: { Index: '2' }, Name: 'SetAudioStreamIndex' },
            MessageType: 'GeneralCommand'
        });
        expect(runtime.activeAudioTrackId).toBe(102);

        ws?.emitMessage({
            Data: { Arguments: { Index: 1 }, Name: 'SetAudioStreamIndex' },
            MessageType: 'GeneralCommand'
        });
        expect(runtime.activeAudioTrackId).toBe(101);

        ws?.emitMessage({
            Data: { Arguments: { Index: '3' }, Name: 'SetAudioStreamIndex' },
            MessageType: 'GeneralCommand'
        });
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);
        expect(playbackReqs.at(-1)?.AudioStreamIndex).toBe(3);

        ws?.emitMessage({
            Data: { Arguments: {}, Name: 'SetSubtitleStreamIndex' },
            MessageType: 'GeneralCommand'
        });
        ws?.emitMessage({
            Data: {
                Arguments: { Index: '4' },
                Name: 'SetSubtitleStreamIndex'
            },
            MessageType: 'GeneralCommand'
        });
        expect(runtime.appliedTextTracks.at(-1)?.trackIndex).toBe(4);

        ws?.emitMessage({
            Data: {
                Arguments: { RepeatMode: 'RepeatAll' },
                Name: 'SetRepeatMode'
            },
            MessageType: 'GeneralCommand'
        });
        expect(receiver.getState().repeatMode).toBe('RepeatAll');

        ws?.emitMessage({
            Data: {
                Arguments: { RepeatMode: 'RepeatOne' },
                Name: 'SetRepeatMode'
            },
            MessageType: 'GeneralCommand'
        });
        expect(receiver.getState().repeatMode).toBe('RepeatOne');

        ws?.emitMessage({
            Data: {
                Arguments: { RepeatMode: 'Other' },
                Name: 'SetRepeatMode'
            },
            MessageType: 'GeneralCommand'
        });
        expect(receiver.getState().repeatMode).toBe('RepeatNone');

        ws?.emitMessage({
            Data: { Name: 'SetShuffleQueue' },
            MessageType: 'GeneralCommand'
        });
        ws?.emitMessage({
            Data: { Name: 'UnknownGeneral' },
            MessageType: 'GeneralCommand'
        });

        ws?.emitMessage({
            Data: { GroupId: 'group-42', Type: 'GroupJoined' },
            MessageType: 'SyncPlayGroupUpdate'
        });
        expect(receiver.getState().syncPlayGroupId).toBe('group-42');

        ws?.emitMessage({
            Data: { Type: 'GroupLeft' },
            MessageType: 'SyncPlayGroupUpdate'
        });
        expect(receiver.getState().syncPlayGroupId).toBeNull();

        ws?.emitMessage({
            Data: { GroupId: 'group-99', Type: 'GroupJoined' },
            MessageType: 'SyncPlayGroupUpdate'
        });
        ws?.emitMessage({
            Data: { Type: 'NotInGroup' },
            MessageType: 'SyncPlayGroupUpdate'
        });
        expect(receiver.getState().syncPlayGroupId).toBeNull();

        ws?.emitMessage({
            Data: { Type: 'OtherUpdate' },
            MessageType: 'SyncPlayGroupUpdate'
        });

        ws?.emitMessage({
            Data: { Command: 'Pause' },
            MessageType: 'SyncPlayCommand'
        });
        expect(runtime.pauseCalls).toHaveLength(2);

        ws?.emitMessage({
            Data: { Command: 'Unpause', PositionTicks: 600_000_000 },
            MessageType: 'SyncPlayCommand'
        });
        expect(runtime.seekCalls.at(-1)).toBe(60);
        expect(runtime.playCalls).toHaveLength(3);

        ws?.emitMessage({
            Data: { Command: 'Unpause' },
            MessageType: 'SyncPlayCommand'
        });
        expect(runtime.playCalls).toHaveLength(4);

        ws?.emitMessage({
            Data: { Command: 'Seek', PositionTicks: 750_000_000 },
            MessageType: 'SyncPlayCommand'
        });
        expect(runtime.seekCalls.at(-1)).toBe(75);

        ws?.emitMessage({
            Data: { Command: 'Seek', PositionTicks: null },
            MessageType: 'SyncPlayCommand'
        });
        ws?.emitMessage({
            Data: { Command: 'UnknownSyncPlay' },
            MessageType: 'SyncPlayCommand'
        });

        const futureIso = new Date(now + 2_000).toISOString();

        ws?.emitMessage({
            Data: { Command: 'Pause', When: futureIso },
            MessageType: 'SyncPlayCommand'
        });
        expect(runtime.pauseCalls).toHaveLength(2);

        const farFutureIso = new Date(now + 30_000).toISOString();

        ws?.emitMessage({
            Data: { Command: 'Pause', When: farFutureIso },
            MessageType: 'SyncPlayCommand'
        });
        await vi.advanceTimersByTimeAsync(9_999);
        expect(runtime.pauseCalls).toHaveLength(2);
        await vi.advanceTimersByTimeAsync(1);
        expect(runtime.pauseCalls).toHaveLength(3);

        ws?.emitMessage({
            Data: {
                Command: 'Pause',
                When: new Date(now + 5_000).toISOString()
            },
            MessageType: 'SyncPlayCommand'
        });
        ws?.emitMessage({
            Data: { Command: 'Stop' },
            MessageType: 'Playstate'
        });
        expect(receiver.getState().phase).toBe('idle');
        await vi.advanceTimersByTimeAsync(5_000);
        expect(runtime.pauseCalls).toHaveLength(3);

        ws?.emitMessage({
            Data: { ItemIds: ['movie-a'], PlayCommand: 'PlayShuffle' },
            MessageType: 'Play'
        });
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);
        expect(receiver.getState().phase).toBe('playing');

        ws?.emitMessage({
            Data: { ItemIds: ['song-mix'], PlayCommand: 'PlayInstantMix' },
            MessageType: 'Play'
        });
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);
        expect(receiver.getState().phase).toBe('playing');

        ws?.emitMessage({
            Data: { Command: 'Stop' },
            MessageType: 'SyncPlayCommand'
        });
        expect(receiver.getState().phase).toBe('idle');
    });

    test('loads and cleans MKV font attachments, syncs seek-offset rAF ASS subtitles with verticalPosition, and runs ClientSubtitleLoadFailed and DV->HDR10->SDR recovery', async () => {
        const fontCleanups: (() => void)[] = [];
        const registeredFonts: string[] = [];
        const registerFontFace = vi.fn(
            (family: string): Promise<(() => void) | undefined> => {
                registeredFonts.push(family);

                const cleanup = vi.fn();

                fontCleanups.push(cleanup);

                return Promise.resolve(cleanup);
            }
        );
        let nextFrameId = 1;
        const rafCallbacks = new Map<number, FrameRequestCallback>();
        const requestAnimationFrameMock = vi.fn(
            (onFrame: FrameRequestCallback): number => {
                const id = nextFrameId;

                nextFrameId += 1;
                rafCallbacks.set(id, onFrame);

                return id;
            }
        );
        const cancelAnimationFrameMock = vi.fn((id: number): void => {
            rafCallbacks.delete(id);
        });

        const animatedAss = [
            '[Script Info]',
            'PlayResX: 1920',
            'PlayResY: 1080',
            '[V4+ Styles]',
            'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
            'Style: Default,CustomFont,48,&H00FFFFFF,&H000000FF,&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,2,2,2,10,10,10,1',
            '[Events]',
            'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
            'Dialogue: 0,0:01:40.00,0:02:10.00,Default,,0,0,0,,{\\fad(200,200)}Seek offset animated line'
        ].join('\n');

        let scenario: 'assFonts' | 'dvRecovery' | 'pgsFail' = 'assFonts';
        const playbackReqs: PlaybackInfoRequest[] = [];

        const fetchFn = vi.fn((url: string, init?: RequestInit) => {
            if (url.endsWith('/Items/movie-a')) {
                return Promise.resolve(jsonOk(MOVIE_A));
            }

            if (url.includes('/Attachments/10')) {
                return Promise.resolve(
                    new Response(new Uint8Array([0, 1, 0, 0]))
                );
            }

            if (url.endsWith('/subs/anim.ass')) {
                return Promise.resolve(new Response(animatedAss));
            }

            if (url.endsWith('/subs/broken.sup')) {
                return Promise.resolve(
                    new Response('Internal Error', { status: 500 })
                );
            }

            if (url.includes('/PlaybackInfo')) {
                const req = JSON.parse(
                    typeof init?.body === 'string' ? init.body : '{}'
                ) as PlaybackInfoRequest;

                playbackReqs.push(req);

                if (scenario === 'assFonts') {
                    return Promise.resolve(
                        jsonOk({
                            MediaSources: [
                                {
                                    Container: 'mkv',
                                    DefaultSubtitleStreamIndex: 5,
                                    Id: 'src-ass-http',
                                    MediaAttachments: [
                                        {
                                            FileName: 'CustomFont.ttf',
                                            Index: 10,
                                            MimeType:
                                                'application/x-truetype-font'
                                        }
                                    ],
                                    MediaStreams: [
                                        {
                                            Codec: 'ass',
                                            DeliveryMethod: 'External',
                                            DeliveryUrl: '/subs/anim.ass',
                                            Index: 5,
                                            Type: 'Subtitle'
                                        }
                                    ],
                                    RunTimeTicks: 3_600_000_000,
                                    SupportsTranscoding: true,
                                    TranscodingContainer: 'mp4',
                                    TranscodingSubProtocol: 'http',
                                    TranscodingUrl: '/videos/movie-a/tx.mp4'
                                }
                            ],
                            PlaySessionId: 'ps-ass-http'
                        })
                    );
                }

                if (scenario === 'pgsFail') {
                    const clientSubsDisabled =
                        !req.DeviceProfile.SubtitleProfiles.some(
                            (p) => p.Format === 'pgssub'
                        );

                    return Promise.resolve(
                        jsonOk({
                            MediaSources: [
                                {
                                    Container: 'mkv',
                                    DefaultSubtitleStreamIndex: 4,
                                    Id: 'src-pgs-fail',
                                    MediaStreams: [
                                        clientSubsDisabled
                                            ? {
                                                  Codec: 'pgssub',
                                                  DeliveryMethod: 'Encode',
                                                  Index: 4,
                                                  Type: 'Subtitle'
                                              }
                                            : {
                                                  Codec: 'pgssub',
                                                  DeliveryMethod: 'External',
                                                  DeliveryUrl:
                                                      '/subs/broken.sup',
                                                  Index: 4,
                                                  Type: 'Subtitle'
                                              }
                                    ],
                                    Protocol: 'Http',
                                    RunTimeTicks: 3_600_000_000,
                                    SupportsDirectPlay: !clientSubsDisabled,
                                    SupportsTranscoding: true,
                                    ...(clientSubsDisabled
                                        ? {
                                              TranscodingContainer: 'mp4',
                                              TranscodingSubProtocol: 'hls',
                                              TranscodingUrl:
                                                  '/videos/movie-a/sub-burn.m3u8'
                                          }
                                        : {})
                                }
                            ],
                            PlaySessionId: `ps-pgs-${playbackReqs.length}`
                        })
                    );
                }

                return Promise.resolve(
                    jsonOk({
                        MediaSources: [
                            {
                                Container: 'mp4',
                                Id: 'src-dv',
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
                                Protocol: 'Http',
                                RunTimeTicks: 3_600_000_000,
                                SupportsDirectPlay: true
                            }
                        ],
                        PlaySessionId: `ps-dv-${playbackReqs.length}`
                    })
                );
            }

            return Promise.resolve(jsonOk({}));
        });

        const canvas = document.getElementById(
            'subtitle-canvas'
        ) as HTMLCanvasElement;
        const fillTextSpy = vi.fn();

        vi.spyOn(canvas, 'getContext').mockReturnValue({
            clearRect: vi.fn(),
            fillText: fillTextSpy,
            measureText: vi.fn(() => ({ width: 50 })),
            restore: vi.fn(),
            rotate: vi.fn(),
            save: vi.fn(),
            scale: vi.fn(),
            strokeText: vi.fn(),
            translate: vi.fn()
        } as unknown as CanvasRenderingContext2D);

        runtime.rawCaps = {
            ...runtime.rawCaps,
            dvSupported: true,
            hdrSupported: true
        };
        runtime.canDisplayType = (mimeType: string, codecs?: string): boolean =>
            mimeType === 'video/mp4' &&
            (!codecs ||
                codecs.startsWith('avc1') ||
                codecs.startsWith('hev1') ||
                codecs.startsWith('dvhe.08'));

        receiver = createReceiver({
            cancelAnimationFrame: cancelAnimationFrameMock,
            castRuntime: runtime,
            clientVersion: '4.2.0',
            createWebSocket,
            fetchFn,
            nowMs: () => now,
            registerFontFace,
            renderer: createDomRenderer(document, true),
            requestAnimationFrame: requestAnimationFrameMock
        });
        receiver.start();

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-sub-1',
            command: 'PlayNow',
            maxBitrate: 40_000_000,
            options: {
                items: [MOVIE_A],
                startPositionTicks: 1_000_000_000
            },
            serverAddress: 'https://jellyfin.example',
            subtitleAppearance: { verticalPosition: 85 }
        });
        await flushAsync();

        expect(registeredFonts).toStrictEqual(['CustomFont']);
        expect(requestAnimationFrameMock).toHaveBeenCalled();

        runtime.emitTimeUpdate(5);
        expect(
            fillTextSpy.mock.calls.map(([text]) => String(text)).join('')
        ).toBe('Seek offset animated line');
        expect(fillTextSpy.mock.calls[0]?.[2]).toBe(858);

        const pendingRaf = [...rafCallbacks.values()][0];

        pendingRaf?.(16);
        expect(requestAnimationFrameMock.mock.calls.length).toBeGreaterThan(1);

        runtime.emitPaused(6);
        expect(cancelAnimationFrameMock).toHaveBeenCalled();

        runtime.emitPlaying(6);
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-sub-1',
            command: 'SetSubtitleStreamIndex',
            options: { index: -1 },
            serverAddress: 'https://jellyfin.example'
        });
        expect(fontCleanups[0]).toHaveBeenCalledTimes(1);

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-sub-1',
            command: 'SetSubtitleStreamIndex',
            options: { index: 5 },
            serverAddress: 'https://jellyfin.example',
            subtitleAppearance: { textColor: '#FFFFFFFF' }
        });
        await flushAsync();
        expect(registeredFonts).toStrictEqual(['CustomFont', 'CustomFont']);

        scenario = 'pgsFail';
        playbackReqs.length = 0;
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-sub-1',
            command: 'PlayNow',
            maxBitrate: 40_000_000,
            options: { items: [MOVIE_A] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        expect(
            receiver.getState().recovery.overrides.disableClientSubtitles
        ).toBe(true);
        expect(playbackReqs).toHaveLength(2);
        expect(
            playbackReqs[1]?.DeviceProfile.SubtitleProfiles.map((p) => p.Format)
        ).toStrictEqual(['vtt']);

        scenario = 'dvRecovery';
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-sub-1',
            command: 'PlayNow',
            maxBitrate: 40_000_000,
            options: { items: [MOVIE_A] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        expect(receiver.getState().recovery.overrides.disableDolbyVision).toBe(
            false
        );

        runtime.emitError(false, 'DECODE_DV');
        await flushAsync();
        expect(receiver.getState().recovery.overrides.disableDolbyVision).toBe(
            true
        );
        expect(receiver.getState().recovery.overrides.disableHdr).toBe(false);

        runtime.emitError(false, 'DECODE_HDR10');
        await flushAsync();
        expect(receiver.getState().recovery.overrides.disableHdr).toBe(true);
    });

    test('wires subtitleRenderer.setVideoAspectRatio across video dimensions, invalid dimensions, audio, idle, and dispose', async () => {
        const setVideoAspectRatio = vi.fn();
        const subtitleRenderer = {
            clear: vi.fn(),
            dispose: vi.fn(),
            loadVtt: vi.fn(),
            renderAtTime: vi.fn(),
            setAssTrack: vi.fn(),
            setPgsTrack: vi.fn(),
            setVideoAspectRatio,
            setVttStyle: vi.fn()
        };
        const audioTrack: JellyfinItem = {
            Id: 'song-ar',
            MediaType: 'Audio',
            Name: 'Audio Track',
            RunTimeTicks: 1_800_000_000,
            Type: 'Audio'
        };
        let videoDims: { Height?: number | null; Width?: number | null } = {
            Height: 800,
            Width: 1920
        };

        const fetchFn = vi.fn((url: string) => {
            if (url.endsWith('/Items/movie-a')) {
                return Promise.resolve(jsonOk(MOVIE_A));
            }

            if (url.endsWith('/Items/song-ar')) {
                return Promise.resolve(jsonOk(audioTrack));
            }

            if (url.includes('/Items/song-ar/PlaybackInfo')) {
                return Promise.resolve(
                    jsonOk({
                        MediaSources: [
                            {
                                Container: 'mp3',
                                Id: 'src-audio-ar',
                                MediaStreams: [
                                    {
                                        Codec: 'mp3',
                                        Index: 0,
                                        Type: 'Audio'
                                    },
                                    {
                                        Codec: 'mjpeg',
                                        Height: 600,
                                        Index: 1,
                                        Type: 'Video',
                                        Width: 600
                                    }
                                ],
                                Protocol: 'Http',
                                SupportsDirectPlay: true
                            }
                        ],
                        PlaySessionId: 'ps-audio-ar'
                    })
                );
            }

            if (url.includes('/Items/movie-a/PlaybackInfo')) {
                return Promise.resolve(
                    jsonOk({
                        MediaSources: [
                            {
                                Container: 'mp4',
                                Id: 'src-ar',
                                MediaStreams: [
                                    {
                                        Codec: 'h264',
                                        Index: 0,
                                        Type: 'Video',
                                        ...videoDims
                                    }
                                ],
                                Protocol: 'Http',
                                SupportsDirectPlay: true
                            }
                        ],
                        PlaySessionId: 'ps-ar'
                    })
                );
            }

            return Promise.resolve(jsonOk({}));
        });

        receiver = createReceiver({
            castRuntime: runtime,
            clientVersion: '4.2.0',
            createWebSocket,
            fetchFn,
            nowMs: () => now,
            renderer: createDomRenderer(document, true),
            subtitleRenderer
        });
        receiver.start();

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-ar-1',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [MOVIE_A] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();
        expect(setVideoAspectRatio).toHaveBeenLastCalledWith(2.4);

        videoDims = { Height: 1080, Width: 0 };
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-ar-1',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [MOVIE_A] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();
        expect(setVideoAspectRatio).toHaveBeenLastCalledWith(null);

        videoDims = { Height: 0, Width: 1920 };
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-ar-1',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [MOVIE_A] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();
        expect(setVideoAspectRatio).toHaveBeenLastCalledWith(null);

        videoDims = { Height: 1080, Width: 1920 };
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-ar-1',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [MOVIE_A] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();
        expect(setVideoAspectRatio).toHaveBeenLastCalledWith(1920 / 1080);

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-ar-1',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [audioTrack] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();
        expect(setVideoAspectRatio).toHaveBeenLastCalledWith(null);

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-ar-1',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [MOVIE_A] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();
        expect(setVideoAspectRatio).toHaveBeenLastCalledWith(1920 / 1080);

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-ar-1',
            command: 'Stop',
            options: {},
            serverAddress: 'https://jellyfin.example'
        });
        expect(setVideoAspectRatio).toHaveBeenLastCalledWith(null);

        const callsBeforeDispose = setVideoAspectRatio.mock.calls.length;

        receiver.dispose();
        expect(setVideoAspectRatio).toHaveBeenCalledTimes(
            callsBeforeDispose + 1
        );
        expect(setVideoAspectRatio).toHaveBeenLastCalledWith(null);
    });

    test('tracks boot stages, device UI capabilities, sender connect/disconnect, DetailsLoadFailed, and live showAmbientFanart toggles', async () => {
        const uiCaps = Object.freeze({
            castLiteOnly: false,
            dpadInputSupported: true,
            touchInputSupported: true
        });
        let capturedSystemCallbacks:
            Parameters<FakeCastRuntime['subscribeSystemEvents']>[0] | undefined;
        const originalSubscribe = runtime.subscribeSystemEvents.bind(runtime);
        const extendedRuntime = Object.assign(runtime, {
            getConnectedSenderCount: (): number => 1,
            getDeviceUiCapabilities: () => uiCaps
        });

        vi.spyOn(extendedRuntime, 'subscribeSystemEvents').mockImplementation(
            (callbacks) => {
                capturedSystemCallbacks = callbacks;

                return originalSubscribe(callbacks);
            }
        );

        let failItemFetch = false;
        let backdropFetches = 0;

        const fetchFn = vi.fn((url: string) => {
            if (url.includes('/UserItems/Resume')) {
                backdropFetches += 1;

                return Promise.resolve(jsonOk({ Items: [MOVIE_A] }));
            }

            if (url.includes('/Items?')) {
                backdropFetches += 1;

                return Promise.resolve(jsonOk({ Items: [MOVIE_A] }));
            }

            if (url.endsWith('/Items/missing-item') && failItemFetch) {
                return Promise.resolve(
                    new Response('Not Found', { status: 404 })
                );
            }

            if (url.endsWith('/Items/movie-a')) {
                return Promise.resolve(jsonOk(MOVIE_A));
            }

            return Promise.resolve(jsonOk({}));
        });

        const setDeviceUiCapabilities = vi.fn();
        const baseRenderer = createDomRenderer(document, true);

        receiver = createReceiver({
            castRuntime: extendedRuntime,
            clientVersion: '4.3.0',
            createWebSocket,
            fetchFn,
            nowMs: () => now,
            renderer: {
                ...baseRenderer,
                preloadImage: (url) => Promise.resolve(url),
                setDeviceUiCapabilities
            }
        });
        receiver.start();

        expect(setDeviceUiCapabilities).toHaveBeenCalledWith(uiCaps);
        expect(receiver.getState().bootStage).toBe('starting');

        extendedRuntime.emitReady();
        expect(setDeviceUiCapabilities).toHaveBeenCalledTimes(2);
        expect(receiver.getState().bootStage).toBe('ready');
        expect(receiver.getState().connectedSenderCount).toBe(1);

        capturedSystemCallbacks?.onSenderConnected?.(2);
        expect(receiver.getState().connectedSenderCount).toBe(2);
        capturedSystemCallbacks?.onSenderDisconnected?.(0);
        expect(receiver.getState().connectedSenderCount).toBe(0);

        // DisplayContent failure dispatches DetailsLoadFailed and clears detailsLoadingItemId
        failItemFetch = true;
        extendedRuntime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-boot',
            command: 'DisplayContent',
            options: { ItemId: 'missing-item' },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();
        expect(receiver.getState().detailsLoadingItemId).toBeNull();
        expect(receiver.getState().overlayIntent).toBe('waiting');

        // Start fanart rotation, toggle showAmbientFanart off then on while idle in waiting
        extendedRuntime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-boot',
            command: 'Identify',
            options: {},
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        const fetchesAfterIdentify = backdropFetches;

        expect(fetchesAfterIdentify).toBeGreaterThan(0);

        extendedRuntime.receiveCustomMessage(TINKERNORTH_CUSTOM_NAMESPACE, {
            command: 'UpdatePreferences',
            preferences: { showAmbientFanart: false }
        });
        expect(receiver.getState().preferences.showAmbientFanart).toBe(false);

        extendedRuntime.receiveCustomMessage(TINKERNORTH_CUSTOM_NAMESPACE, {
            command: 'UpdatePreferences',
            preferences: { showAmbientFanart: true }
        });
        await flushAsync();
        expect(receiver.getState().preferences.showAmbientFanart).toBe(true);

        // Toggle off, enter details overlay, then toggle back on -> stays in details without rotating
        extendedRuntime.receiveCustomMessage(TINKERNORTH_CUSTOM_NAMESPACE, {
            command: 'UpdatePreferences',
            preferences: { showAmbientFanart: false }
        });
        extendedRuntime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-boot',
            command: 'DisplayContent',
            options: { ItemId: 'movie-a' },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();
        expect(receiver.getState().overlayIntent).toBe('details');

        extendedRuntime.receiveCustomMessage(TINKERNORTH_CUSTOM_NAMESPACE, {
            command: 'UpdatePreferences',
            preferences: { showAmbientFanart: true }
        });
        await flushAsync();
        expect(receiver.getState().overlayIntent).toBe('details');
    });

    test('recovers from LoadMediaOnPlayer rejection via surgical recovery ladder, ignores stale rejections, and wires Cinema Intros', async () => {
        const introItem: JellyfinItem = {
            Id: 'intro-1',
            MediaType: 'Video',
            Name: 'Cinema Trailer',
            RunTimeTicks: 300_000_000,
            Type: 'Trailer'
        };
        const playbackReqs: PlaybackInfoRequest[] = [];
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
                const body = JSON.parse(
                    typeof init?.body === 'string' ? init.body : '{}'
                ) as PlaybackInfoRequest;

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

            if (spec.customData.itemId === 'movie-b' && !rejectStaleLoad) {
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

    test('orchestrates Photo slideshow PrefetchPhoto, PhotoLoaded, photo_slide/photo_caption timers, error/abort guards, and overlay timer cleanup', async () => {
        vi.useFakeTimers();

        const photo1: JellyfinItem = {
            Id: 'photo-1',
            ImageTags: { Primary: 'ptag-1' },
            MediaType: 'Photo',
            Name: 'Sunset',
            Type: 'Photo'
        };
        const photo2: JellyfinItem = {
            Id: 'photo-2',
            ImageTags: { Primary: 'ptag-2' },
            MediaType: 'Photo',
            Name: 'Mountains',
            Type: 'Photo'
        };
        const photo3: JellyfinItem = {
            Id: 'photo-3',
            ImageTags: { Primary: 'ptag-3' },
            MediaType: 'Photo',
            Name: 'Ocean',
            Type: 'Photo'
        };

        const fetchFn = vi.fn((url: string) => {
            if (url.endsWith('/Items/photo-1')) {
                return Promise.resolve(jsonOk(photo1));
            }

            if (url.endsWith('/Items/photo-2')) {
                return Promise.resolve(jsonOk(photo2));
            }

            if (url.endsWith('/Items/photo-3')) {
                return Promise.resolve(jsonOk(photo3));
            }

            if (url.endsWith('/Items/movie-a')) {
                return Promise.resolve(jsonOk(MOVIE_A));
            }

            if (url.includes('/PlaybackInfo')) {
                return Promise.resolve(
                    jsonOk({
                        MediaSources: [
                            {
                                Container: 'jpg',
                                Id: 'src-photo',
                                Protocol: 'Http',
                                SupportsDirectPlay: true
                            }
                        ],
                        PlaySessionId: 'ps-photo'
                    })
                );
            }

            return Promise.resolve(jsonOk({}));
        });

        let preloadMode: 'defer' | 'null' | 'reject' | 'resolve' = 'resolve';
        let resolveDeferredPreload: ((url: string | null) => void) | undefined;
        let lastPreloadSignal: AbortSignal | undefined;
        const preloadedUrls: string[] = [];
        const baseRenderer = createDomRenderer(document, true);

        receiver = createReceiver({
            castRuntime: runtime,
            clientVersion: '4.3.0',
            createWebSocket,
            fetchFn,
            nowMs: () => now,
            renderer: {
                ...baseRenderer,
                preloadImage: (url, signal) => {
                    lastPreloadSignal = signal;

                    if (url) {
                        preloadedUrls.push(url);
                    }

                    if (preloadMode === 'null') {
                        return Promise.resolve(null);
                    }

                    if (preloadMode === 'reject') {
                        return Promise.reject(new Error('decode failed'));
                    }

                    if (preloadMode === 'defer') {
                        return new Promise<string | null>((resolve) => {
                            resolveDeferredPreload = resolve;
                        });
                    }

                    return Promise.resolve(url);
                }
            }
        });
        receiver.start();
        runtime.emitReady();

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-photo',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [photo1, photo2, photo3] },
            serverAddress: 'https://jellyfin.example'
        });
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);

        expect(lastPreloadSignal).toBeInstanceOf(AbortSignal);
        expect(receiver.getState().phase).toBe('playing');
        expect(receiver.getState().session.itemId).toBe('photo-1');
        expect(receiver.getState().photoCaptionVisibleUntilMs).toBeGreaterThan(
            0
        );
        // Current photo loaded AND next photo prefetched silently in background
        expect(preloadedUrls.some((u) => u.includes('/Items/photo-1/'))).toBe(
            true
        );
        expect(preloadedUrls.some((u) => u.includes('/Items/photo-2/'))).toBe(
            true
        );

        // photo_caption timer fires -> OverlayTimerExpired clears caption
        now += 4_000;
        await vi.advanceTimersByTimeAsync(4_000);
        expect(receiver.getState().photoCaptionVisibleUntilMs).toBe(0);

        // photo_slide timer fires -> PhotoAdvanceRequested advances to photo-2
        now += 4_000;
        await vi.advanceTimersByTimeAsync(4_000);
        await vi.advanceTimersByTimeAsync(0);
        expect(receiver.getState().session.itemId).toBe('photo-2');
        expect(receiver.getState().phase).toBe('playing');

        // Rejecting preloadImage fails cleanly into HTTP 404 recovery card on last photo
        preloadMode = 'reject';
        now += 8_000;
        await vi.advanceTimersByTimeAsync(8_000);
        await vi.advanceTimersByTimeAsync(0);
        expect(receiver.getState().phase).toBe('idle');
        expect(receiver.getState().recoveryError).toMatchObject({
            kind: 'not_found',
            techCode: 'HTTP 404 · PhotoLoadFailed'
        });

        // Broken photo returning null (404) with another slide queued shows skip countdown and auto-skips to photo-2
        preloadMode = 'null';
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-photo',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [photo1, photo2] },
            serverAddress: 'https://jellyfin.example'
        });
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);
        expect(receiver.getState().phase).toBe('idle');
        expect(receiver.getState().recoveryError).toMatchObject({
            kind: 'not_found',
            nextItemTitle: 'Mountains',
            techCode: 'HTTP 404 · PhotoLoadFailed'
        });
        expect(document.getElementById('error-countdown')?.textContent).toBe(
            'Skipping to next item in 5s…'
        );

        // 1-second live error countdown tick updates DOM text
        now += 1_000;
        await vi.advanceTimersByTimeAsync(1_000);
        expect(document.getElementById('error-countdown')?.textContent).toBe(
            'Skipping to next item in 4s…'
        );

        // After remaining 4s, skip_next fires and loads photo-2
        preloadMode = 'resolve';
        now += 4_000;
        await vi.advanceTimersByTimeAsync(4_000);
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);
        expect(receiver.getState().session.itemId).toBe('photo-2');
        expect(receiver.getState().phase).toBe('playing');

        // Deferred preloadImage superseded by Stop aborts signal and does not dispatch stale PhotoLoaded
        preloadMode = 'defer';
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-photo',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [photo1] },
            serverAddress: 'https://jellyfin.example'
        });
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);
        expect(receiver.getState().phase).toBe('loading');

        const stopSignal = lastPreloadSignal;

        expect(stopSignal?.aborted).toBe(false);

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-photo',
            command: 'Stop',
            options: {},
            serverAddress: 'https://jellyfin.example'
        });
        expect(stopSignal?.aborted).toBe(true);
        resolveDeferredPreload?.('https://jellyfin.example/photo-1.jpg');
        await vi.advanceTimersByTimeAsync(0);
        expect(receiver.getState().phase).toBe('idle');

        // Deferred preloadImage superseded by PlayNow aborts previous photo prefetch signal
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-photo',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [photo1, MOVIE_A] },
            serverAddress: 'https://jellyfin.example'
        });
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);

        const playSignal = lastPreloadSignal;

        expect(playSignal?.aborted).toBe(false);

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-photo',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [photo1, MOVIE_A] },
            serverAddress: 'https://jellyfin.example'
        });
        expect(playSignal?.aborted).toBe(true);
        resolveDeferredPreload?.('https://jellyfin.example/photo-1.jpg');
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);

        // Stale preload resolving while phase is no longer 'loading' (paused mid-load) is ignored
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-photo',
            command: 'Pause',
            options: {},
            serverAddress: 'https://jellyfin.example'
        });
        expect(receiver.getState().phase).toBe('paused');
        resolveDeferredPreload?.('https://jellyfin.example/photo-1.jpg');
        await vi.advanceTimersByTimeAsync(0);
        expect(receiver.getState().phase).toBe('paused');

        // Stale preload resolving after NextTrack switches to a loading Video (itemId mismatch) is ignored
        runtime.autoEmitOnLoad = false;
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-photo',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [photo1, MOVIE_A] },
            serverAddress: 'https://jellyfin.example'
        });
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);
        expect(receiver.getState().phase).toBe('loading');
        expect(receiver.getState().session.itemId).toBe('photo-1');

        const stalePhotoResolver = resolveDeferredPreload;

        runtime.triggerQueueJumpInterceptor(1);
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);
        expect(receiver.getState().phase).toBe('loading');
        expect(receiver.getState().session.itemId).toBe('movie-a');

        stalePhotoResolver?.('https://jellyfin.example/photo-1.jpg');
        await vi.advanceTimersByTimeAsync(0);
        expect(receiver.getState().phase).toBe('loading');
        expect(receiver.getState().session.itemId).toBe('movie-a');

        // Also cover overlay timer cleanup and pending photo prefetch abort on dispose()
        runtime.autoEmitOnLoad = true;
        preloadMode = 'resolve';
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-photo',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [photo1, photo2] },
            serverAddress: 'https://jellyfin.example'
        });
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);
        expect(receiver.getState().phase).toBe('playing');

        // Pausing cancels active photo_slide & photo_caption timers
        runtime.emitPaused(0);
        expect(receiver.getState().phase).toBe('paused');

        // Deferred photo preload aborted when dispose() runs
        preloadMode = 'defer';
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-photo',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [photo1] },
            serverAddress: 'https://jellyfin.example'
        });
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);

        const disposeSignal = lastPreloadSignal;

        receiver.dispose();
        expect(disposeSignal?.aborted).toBe(true);
        resolveDeferredPreload?.('https://jellyfin.example/photo-1.jpg');
        await vi.advanceTimersByTimeAsync(200_000);
    });

    test('handles WebSocket status changes, rich SyncPlayGroupUpdate metadata, SyncPlayCommandPending countdowns, and error/network retry timers', async () => {
        vi.useFakeTimers();

        let playbackMode: 'http500' | 'networkFail' | 'ok' = 'networkFail';
        const fetchFn = vi.fn((url: string) => {
            if (url.endsWith('/Items/movie-a')) {
                return Promise.resolve(jsonOk(MOVIE_A));
            }

            if (url.includes('/PlaybackInfo')) {
                if (playbackMode === 'networkFail') {
                    return Promise.reject(new TypeError('Failed to fetch'));
                }

                if (playbackMode === 'http500') {
                    return Promise.resolve(
                        new Response('Server Error', { status: 500 })
                    );
                }

                return Promise.resolve(
                    jsonOk({
                        MediaSources: [
                            {
                                Container: 'mp4',
                                Id: 'src-ok',
                                Protocol: 'Http',
                                SupportsDirectPlay: true
                            }
                        ],
                        PlaySessionId: 'ps-ws-sync'
                    })
                );
            }

            return Promise.resolve(jsonOk({}));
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

        // Trigger network failure -> network_retry timer fires -> retries and succeeds!
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-ws-sync',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [MOVIE_A] },
            serverAddress: 'https://jellyfin.example'
        });
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);
        expect(receiver.getState().recoveryError?.kind).toBe('network');

        playbackMode = 'ok';
        now += 3_000;
        await vi.advanceTimersByTimeAsync(3_000);
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);
        expect(receiver.getState().phase).toBe('playing');

        // WebSocket status transitions: connected -> reconnecting -> connected
        const ws = sockets[0];

        ws?.emitOpen();
        expect(receiver.getState().wsStatus).toBe('connected');
        expect(receiver.getState().wsReconnectAttempt).toBe(0);

        ws?.emitClose();
        expect(receiver.getState().wsStatus).toBe('reconnecting');
        expect(receiver.getState().wsReconnectAttempt).toBe(1);

        now += 2_000;
        await vi.advanceTimersByTimeAsync(2_000);

        const activeWs = sockets[1];

        activeWs?.emitOpen();
        expect(receiver.getState().wsStatus).toBe('connected');
        expect(receiver.getState().wsReconnectAttempt).toBe(0);

        // Rich SyncPlayGroupUpdate parsing (GroupJoined + StateUpdate across all states + no-group guard)
        activeWs?.emitMessage({
            Data: { Data: { State: 'Playing' }, Type: 'StateUpdate' },
            MessageType: 'SyncPlayGroupUpdate'
        });
        expect(receiver.getState().syncPlayGroupId).toBeNull();

        activeWs?.emitMessage({
            Data: {
                Data: {
                    GroupName: 'Friday Watch Party',
                    Participants: [' Alice ', '', 42, 'Bob'],
                    State: 'Waiting'
                },
                GroupId: 'grp-rich-1',
                Type: 'GroupJoined'
            },
            MessageType: 'SyncPlayGroupUpdate'
        });
        expect(receiver.getState().syncPlay).toMatchObject({
            groupId: 'grp-rich-1',
            groupName: 'Friday Watch Party',
            groupState: 'waiting',
            participants: ['Alice', 'Bob']
        });

        for (const [serverState, expected] of [
            ['Idle', 'idle'],
            ['Paused', 'paused'],
            ['Playing', 'playing'],
            ['UnknownState', 'playing']
        ] as const) {
            activeWs?.emitMessage({
                Data: {
                    Data: { State: serverState },
                    Type: 'StateUpdate'
                },
                MessageType: 'SyncPlayGroupUpdate'
            });
            expect(receiver.getState().syncPlay.groupState).toBe(expected);
        }

        activeWs?.emitMessage({
            Data: {
                Data: { Participants: 'not-an-array', State: 'Waiting' },
                GroupId: 'grp-rich-1',
                Type: 'StateUpdate'
            },
            MessageType: 'SyncPlayGroupUpdate'
        });
        expect(receiver.getState().syncPlay.groupState).toBe('waiting');

        // SyncPlayCommandPending thresholds: <=250ms skips pending, >250ms dispatches for Pause/Seek/Unpause and skips Stop
        activeWs?.emitMessage({
            Data: {
                Command: 'Pause',
                When: new Date(now + 200).toISOString()
            },
            MessageType: 'SyncPlayCommand'
        });
        expect(receiver.getState().syncPlay.pendingSyncUntilMs).toBeNull();

        activeWs?.emitMessage({
            Data: {
                Command: 'Seek',
                PositionTicks: 300_000_000,
                When: new Date(now + 1_000).toISOString()
            },
            MessageType: 'SyncPlayCommand'
        });
        expect(receiver.getState().syncPlay.pendingSyncUntilMs).toBe(
            now + 1_000
        );

        activeWs?.emitMessage({
            Data: {
                Command: 'Unpause',
                When: new Date(now + 1_200).toISOString()
            },
            MessageType: 'SyncPlayCommand'
        });
        expect(receiver.getState().syncPlay.pendingSyncUntilMs).toBe(
            now + 1_200
        );

        activeWs?.emitMessage({
            Data: {
                Command: 'Stop',
                When: new Date(now + 1_500).toISOString()
            },
            MessageType: 'SyncPlayCommand'
        });
        now += 1_500;
        await vi.advanceTimersByTimeAsync(1_500);
        expect(receiver.getState().phase).toBe('idle');

        // Trigger HTTP 500 error -> error_return timer (60s) ticks every second then fires ErrorScreenExpired
        playbackMode = 'http500';
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-ws-sync',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [MOVIE_A] },
            serverAddress: 'https://jellyfin.example'
        });
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);
        expect(receiver.getState().recoveryError).not.toBeNull();
        expect(document.getElementById('error-countdown')?.textContent).toBe(
            'Returning to ambient screen in 60s'
        );

        // Live 1s countdown ticks down smoothly and stays idempotent across unrelated dispatches
        now += 1_000;
        await vi.advanceTimersByTimeAsync(1_000);
        expect(document.getElementById('error-countdown')?.textContent).toBe(
            'Returning to ambient screen in 59s'
        );
        runtime.emitVolumeChanged(0.5, false);
        now += 1_000;
        await vi.advanceTimersByTimeAsync(1_000);
        expect(document.getElementById('error-countdown')?.textContent).toBe(
            'Returning to ambient screen in 58s'
        );

        now += 58_000;
        await vi.advanceTimersByTimeAsync(58_000);
        expect(receiver.getState().recoveryError).toBeNull();
        expect(receiver.getState().errorBanner).toBeNull();
    });

    test('keeps ambient clock live across OLED Pause Dimmer, Music, Audiobook, and locale changes without ticking during active video', async () => {
        vi.useFakeTimers();

        now = new Date(2026, 3, 15, 20, 10, 0, 0).getTime();

        const track: JellyfinItem = {
            Album: 'Discovery',
            Artists: ['Daft Punk'],
            Id: 'track-clock-1',
            MediaType: 'Audio',
            Name: 'Aerodynamic',
            RunTimeTicks: 2_120_000_000,
            Type: 'Audio'
        };
        const audiobook: JellyfinItem = {
            Artists: ['Frank Herbert'],
            Id: 'book-clock-1',
            MediaType: 'Audio',
            Name: 'Dune Audiobook',
            RunTimeTicks: 72_000_000_000,
            Type: 'AudioBook'
        };
        const untypedVideo: JellyfinItem = {
            Id: 'untyped-vid-1',
            Name: 'Clip Without MediaType',
            RunTimeTicks: 600_000_000,
            Type: 'Video'
        };

        const fetchFn = vi.fn((url: string) => {
            if (url.endsWith('/Items/movie-a')) {
                return Promise.resolve(jsonOk(MOVIE_A));
            }

            if (url.endsWith('/Items/track-clock-1')) {
                return Promise.resolve(jsonOk(track));
            }

            if (url.endsWith('/Items/book-clock-1')) {
                return Promise.resolve(jsonOk(audiobook));
            }

            if (url.endsWith('/Items/untyped-vid-1')) {
                return Promise.resolve(jsonOk(untypedVideo));
            }

            if (url.includes('/PlaybackInfo')) {
                return Promise.resolve(
                    jsonOk({
                        MediaSources: [
                            {
                                Container: 'mp4',
                                Id: 'src-clock',
                                Protocol: 'Http',
                                SupportsDirectPlay: true
                            }
                        ],
                        PlaySessionId: 'ps-clock'
                    })
                );
            }

            return Promise.resolve(jsonOk({}));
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

        expect(receiver.getState().ambientClock).toBe(
            formatClockTime(now, false, 'en')
        );

        // Locale change on Authenticate immediately refreshes ambient clock
        receiver.dispatch({
            auth: {
                accessToken: 'tok-clock',
                clientVersion: '4.3.0',
                deviceId: 'dev-clock',
                deviceName: 'Cast',
                serverAddress: 'https://jellyfin.example'
            },
            locale: 'es',
            type: 'Authenticate'
        });
        expect(receiver.getState().ambientClock).toBe(
            formatClockTime(now, false, 'es')
        );

        // Start video playback -> clock does NOT tick while video is actively playing
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-clock',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [MOVIE_A] },
            serverAddress: 'https://jellyfin.example'
        });
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);
        expect(receiver.getState().phase).toBe('playing');

        const frozenVideoClock = receiver.getState().ambientClock;

        now += 60_000;
        await vi.advanceTimersByTimeAsync(60_000);
        expect(receiver.getState().ambientClock).toBe(frozenVideoClock);

        // Entering pause refreshes clock immediately and ticks live on OLED Pause Dimmer
        runtime.emitPaused(15);
        expect(receiver.getState().phase).toBe('paused');
        expect(receiver.getState().ambientClock).toBe(
            formatClockTime(now, false, 'es')
        );

        now += 60_000;
        await vi.advanceTimersByTimeAsync(60_000);
        expect(receiver.getState().ambientClock).toBe(
            formatClockTime(now, false, 'es')
        );
        expect(document.getElementById('pause-dim-clock')?.textContent).toBe(
            formatClockTime(now, false, 'es')
        );

        // Music playback refreshes clock immediately and ticks live every minute
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-clock',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [track] },
            serverAddress: 'https://jellyfin.example'
        });
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);
        expect(receiver.getState().phase).toBe('playing');

        now += 60_000;
        await vi.advanceTimersByTimeAsync(60_000);
        expect(receiver.getState().ambientClock).toBe(
            formatClockTime(now, false, 'es')
        );

        // Audiobook playback also keeps clock ticking live every minute
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-clock',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [audiobook] },
            serverAddress: 'https://jellyfin.example'
        });
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);
        expect(receiver.getState().phase).toBe('playing');

        now += 60_000;
        await vi.advanceTimersByTimeAsync(60_000);
        expect(receiver.getState().ambientClock).toBe(
            formatClockTime(now, false, 'es')
        );

        // Video item without MediaType does not tick clock during active playback
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-clock',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [untypedVideo] },
            serverAddress: 'https://jellyfin.example'
        });
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);

        const frozenUntypedClock = receiver.getState().ambientClock;

        now += 60_000;
        await vi.advanceTimersByTimeAsync(60_000);
        expect(receiver.getState().ambientClock).toBe(frozenUntypedClock);
    });

    test('sends a 60-second paused progress heartbeat to keep Jellyfin sessions alive and stops on resume or dispose', async () => {
        vi.useFakeTimers();

        now = 50_000;

        const progressBodies: Record<string, unknown>[] = [];
        const fetchFn = vi.fn((url: string, init?: RequestInit) => {
            if (url.endsWith('/Items/movie-a')) {
                return Promise.resolve(jsonOk(MOVIE_A));
            }

            if (url.includes('/PlaybackInfo')) {
                return Promise.resolve(
                    jsonOk({
                        MediaSources: [
                            {
                                Container: 'mp4',
                                Id: 'src-pause-hb',
                                Protocol: 'Http',
                                SupportsDirectPlay: true
                            }
                        ],
                        PlaySessionId: 'ps-pause-hb'
                    })
                );
            }

            if (url.includes('/Sessions/Playing/Progress')) {
                const rawBody =
                    typeof init?.body === 'string' ? init.body : '{}';

                progressBodies.push(
                    JSON.parse(rawBody) as Record<string, unknown>
                );

                return Promise.resolve(new Response(null, { status: 204 }));
            }

            return Promise.resolve(jsonOk({}));
        });

        receiver = createReceiver({
            castRuntime: runtime,
            clientVersion: '4.3.2',
            createWebSocket,
            fetchFn,
            nowMs: () => now,
            renderer: createDomRenderer(document, true)
        });
        receiver.start();
        runtime.emitReady();

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-hb',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [MOVIE_A] },
            serverAddress: 'https://jellyfin.example'
        });
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);
        expect(receiver.getState().phase).toBe('playing');

        progressBodies.length = 0;

        // Entering pause sends immediate playstatechange and arms the 60s heartbeat
        runtime.emitPaused(42);
        expect(receiver.getState().phase).toBe('paused');
        expect(progressBodies).toHaveLength(1);
        expect(progressBodies[0]?.['IsPaused']).toBe(true);

        // Additional events while paused do not duplicate the interval timer
        runtime.emitVolumeChanged(0.5, false);
        expect(progressBodies).toHaveLength(2);

        now += 60_000;
        await vi.advanceTimersByTimeAsync(60_000);
        expect(progressBodies).toHaveLength(3);
        expect(progressBodies[2]).toMatchObject({
            IsPaused: true,
            ItemId: MOVIE_A.Id,
            PlaySessionId: 'ps-pause-hb',
            PositionTicks: 420_000_000,
            VolumeLevel: 50
        });

        now += 60_000;
        await vi.advanceTimersByTimeAsync(60_000);
        expect(progressBodies).toHaveLength(4);
        expect(progressBodies[3]?.['IsPaused']).toBe(true);

        // Resuming stops the paused heartbeat immediately
        runtime.emitPlaying(42);
        expect(receiver.getState().phase).toBe('playing');
        expect(progressBodies).toHaveLength(5);
        expect(progressBodies[4]?.['IsPaused']).toBe(false);

        now += 120_000;
        await vi.advanceTimersByTimeAsync(120_000);
        expect(progressBodies).toHaveLength(5);

        // Pausing again and disposing tears down the heartbeat cleanly
        runtime.emitPaused(90);
        expect(progressBodies).toHaveLength(6);
        receiver.dispose();

        now += 120_000;
        await vi.advanceTimersByTimeAsync(120_000);
        expect(progressBodies).toHaveLength(6);
    });

    test('loads VTT client subtitles with HDR dimming, updates live VTT style, applies buffer profile, and propagates v4.4 capability overrides', async () => {
        const subtitleRenderer = {
            clear: vi.fn(),
            dispose: vi.fn(),
            loadVtt: vi.fn(),
            renderAtTime: vi.fn(),
            setAssTrack: vi.fn(),
            setPgsTrack: vi.fn(),
            setVttStyle: vi.fn()
        };
        const capabilityPosts: ClientCapabilitiesPayload[] = [];
        const sampleVtt =
            'WEBVTT\n\n00:00:01.000 --> 00:00:10.000\nHDR dimmed caption';

        runtime.rawCaps = {
            ...runtime.rawCaps,
            dvSupported: true,
            hdrSupported: true
        };

        const fetchFn = vi.fn((url: string, init?: RequestInit) => {
            if (url.includes('/Sessions/Capabilities/Full')) {
                capabilityPosts.push(
                    JSON.parse(
                        typeof init?.body === 'string' ? init.body : '{}'
                    ) as ClientCapabilitiesPayload
                );

                return Promise.resolve(jsonOk({}));
            }

            if (url.endsWith('/Items/movie-a')) {
                return Promise.resolve(jsonOk(MOVIE_A));
            }

            if (url.includes('/Items/movie-a/PlaybackInfo')) {
                return Promise.resolve(
                    jsonOk({
                        MediaSources: [
                            {
                                Container: 'mp4',
                                DefaultSubtitleStreamIndex: 2,
                                Id: 'src-hdr-vtt',
                                MediaStreams: [
                                    {
                                        Codec: 'hevc',
                                        Height: 2160,
                                        Index: 0,
                                        Type: 'Video',
                                        VideoRange: 'HDR',
                                        VideoRangeType: 'HDR10',
                                        Width: 3840
                                    },
                                    {
                                        Codec: 'vtt',
                                        DeliveryMethod: 'External',
                                        DeliveryUrl: '/subs/hdr.vtt',
                                        DisplayTitle: 'English VTT',
                                        Index: 2,
                                        Language: 'eng',
                                        Type: 'Subtitle'
                                    }
                                ],
                                Protocol: 'Http',
                                RunTimeTicks: 36_000_000_000,
                                SupportsDirectPlay: true
                            }
                        ],
                        PlaySessionId: 'ps-hdr-vtt'
                    })
                );
            }

            if (url.endsWith('/subs/hdr.vtt')) {
                return Promise.resolve(
                    new Response(sampleVtt, { status: 200 })
                );
            }

            return Promise.resolve(jsonOk({}));
        });

        receiver = createReceiver({
            castRuntime: runtime,
            clientVersion: '4.4.0',
            createWebSocket,
            fetchFn,
            nowMs: () => now,
            renderer: createDomRenderer(document, true),
            subtitleRenderer
        });
        receiver.start();
        runtime.emitReady();

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-vtt',
            command: 'PlayNow',
            maxBitrate: 40_000_000,
            options: { items: [MOVIE_A] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        expect(subtitleRenderer.loadVtt).toHaveBeenCalledTimes(1);
        expect(subtitleRenderer.loadVtt).toHaveBeenCalledWith(
            sampleVtt,
            expect.objectContaining({
                foregroundColor: '#B8B8B8FF',
                verticalOffsetPct: 0
            })
        );

        runtime.receiveCustomMessage(TINKERNORTH_CUSTOM_NAMESPACE, {
            command: 'UpdatePreferences',
            preferences: {
                bufferProfile: 'fast',
                disableDolbyVision: true,
                disableHevc: true,
                enableAssSubtitles: false,
                enablePgsSubtitles: false,
                forceStereoDownmix: true,
                maxResolutionCap: '1080p',
                subtitleBgOpacity: 75,
                subtitleHdrDimming: false,
                subtitleOverrideMode: 'override',
                subtitleTextColor: '#FFE066',
                subtitleVerticalOffset: -6
            }
        });
        await flushAsync();

        expect(runtime.bufferProfiles).toContain('fast');
        expect(subtitleRenderer.setVttStyle).toHaveBeenLastCalledWith(
            expect.objectContaining({
                backgroundColor: '#000000BF',
                foregroundColor: '#FFE066FF',
                verticalOffsetPct: -6
            })
        );

        const latestProfile = capabilityPosts.at(-1)?.DeviceProfile;
        const subtitleFormats =
            latestProfile?.SubtitleProfiles.map((p) => p.Format) ?? [];

        expect(subtitleFormats).not.toContain('ass');
        expect(subtitleFormats).not.toContain('pgssub');

        runtime.receiveCustomMessage(TINKERNORTH_CUSTOM_NAMESPACE, {
            command: 'UpdatePreferences',
            preferences: { enableClientSubtitles: false }
        });
        await flushAsync();
        expect(capabilityPosts.length).toBeGreaterThanOrEqual(3);
    });

    test('schedules, cancels, expires, and disposes sleep timers cleanly', async () => {
        vi.useFakeTimers();

        const fetchFn = vi.fn((url: string) => {
            if (url.endsWith('/Items/movie-a')) {
                return Promise.resolve(jsonOk(MOVIE_A));
            }

            if (url.includes('/Items/movie-a/PlaybackInfo')) {
                return Promise.resolve(
                    jsonOk({
                        MediaSources: [
                            {
                                Container: 'mp4',
                                Id: 'src-sleep',
                                Protocol: 'Http',
                                RunTimeTicks: 36_000_000_000,
                                SupportsDirectPlay: true
                            }
                        ],
                        PlaySessionId: 'ps-sleep'
                    })
                );
            }

            return Promise.resolve(jsonOk({}));
        });

        receiver = createReceiver({
            castRuntime: runtime,
            clientVersion: '4.4.0',
            createWebSocket,
            fetchFn,
            nowMs: () => now,
            renderer: createDomRenderer(document, true)
        });
        receiver.start();
        runtime.emitReady();

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-sleep',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [MOVIE_A] },
            serverAddress: 'https://jellyfin.example'
        });
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);
        expect(receiver.getState().phase).toBe('playing');

        // Arm sleep timer then cancel before it expires
        runtime.receiveCustomMessage(TINKERNORTH_CUSTOM_NAMESPACE, {
            command: 'SetSleepTimer',
            options: { minutes: 15, mode: 'minutes' }
        });
        expect(receiver.getState().sleepTimer?.mode).toBe('minutes');

        runtime.receiveCustomMessage(TINKERNORTH_CUSTOM_NAMESPACE, {
            command: 'SetSleepTimer',
            options: { mode: 'off' }
        });
        expect(receiver.getState().sleepTimer).toBeNull();

        now += 15 * 60_000;
        await vi.advanceTimersByTimeAsync(15 * 60_000);
        expect(receiver.getState().phase).toBe('playing');
        expect(runtime.stopCalls).toHaveLength(0);

        // Arm sleep timer and let it expire
        runtime.receiveCustomMessage(TINKERNORTH_CUSTOM_NAMESPACE, {
            command: 'SetSleepTimer',
            options: { minutes: 10, mode: 'minutes' }
        });

        now += 10 * 60_000;
        await vi.advanceTimersByTimeAsync(10 * 60_000);
        expect(runtime.pauseCalls).toHaveLength(1);
        expect(receiver.getState().phase).toBe('paused');
        expect(receiver.getState().sleepTimer).toBeNull();

        // Resume, arm sleep timer, and verify dispose clears pending timeout
        runtime.emitPlaying(120);
        runtime.receiveCustomMessage(TINKERNORTH_CUSTOM_NAMESPACE, {
            command: 'SetSleepTimer',
            options: { minutes: 5, mode: 'minutes' }
        });
        receiver.dispose();

        now += 5 * 60_000;
        await vi.advanceTimersByTimeAsync(5 * 60_000);
        expect(runtime.pauseCalls).toHaveLength(1);
    });

    test('handles WebSocket remote commands, persisted breadcrumbs, browse shelf, ambient feed/rotation updates, and SetApplicationState deduplication', async () => {
        vi.useFakeTimers();

        let prefsFetchCount = 0;
        let emitCustomAppState = false;
        let customStatusText = 'Custom Status';

        const latestMovie: JellyfinItem = {
            BackdropImageTags: ['bd-latest'],
            Id: 'latest-1',
            ImageTags: { Primary: 'pri-latest' },
            Name: 'Latest Hit',
            ProductionYear: 2026,
            Type: 'Movie'
        };

        const fetchFn = vi.fn((url: string) => {
            if (url.includes('/DisplayPreferences/usersettings')) {
                prefsFetchCount += 1;

                return Promise.resolve(
                    jsonOk({
                        CustomPrefs: {
                            ambientFeedSource: 'resume',
                            ambientRotationSec: '30',
                            bufferProfile: 'balanced'
                        }
                    })
                );
            }

            if (url.includes('/UserItems/Resume')) {
                return Promise.resolve(jsonOk({ Items: [MOVIE_A, MOVIE_B] }));
            }

            if (url.includes('/Items/Latest')) {
                return Promise.resolve(jsonOk([latestMovie]));
            }

            return Promise.resolve(jsonOk({}));
        });

        const renderer = createDomRenderer(document, true);
        const fastRenderer = {
            ...renderer,
            preloadImage: (url: string | null): Promise<string | null> =>
                Promise.resolve(url)
        };

        localStorage.clear();
        sessionStorage.clear();

        receiver = createReceiver({
            castRuntime: runtime,
            clientVersion: '4.4.0',
            createWebSocket,
            fetchFn,
            nowMs: () => now,
            reduce: (s, e, t) => {
                const base = reduceReceiver(s, e, t);

                if (emitCustomAppState) {
                    return Object.freeze({
                        effects: Object.freeze([
                            ...base.effects,
                            Object.freeze({
                                statusText: customStatusText,
                                type: 'SetApplicationState'
                            }),
                            Object.freeze({
                                statusText: customStatusText,
                                type: 'SetApplicationState'
                            })
                        ]),
                        state: base.state
                    });
                }

                return base;
            },
            renderer: fastRenderer
        });
        receiver.start();
        runtime.emitReady();

        expect(runtime.applicationStates).toStrictEqual([
            'Ready to cast • TinkerNorth'
        ]);

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-ws-v44',
            command: 'Identify',
            options: {},
            serverAddress: 'https://jellyfin.example'
        });
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);

        expect(receiver.getState().browseItems).toHaveLength(2);
        expect(prefsFetchCount).toBe(1);

        const ws = sockets[0];

        expect(ws).toBeDefined();
        ws?.emitOpen();

        // Persisted localStorage breadcrumbs updated on WebSocket status change
        expect(localStorage.getItem(BREADCRUMBS_STORAGE_KEY)).toContain(
            '"kind":"ws"'
        );

        // ReloadPreferences triggers fresh DisplayPreferences fetch
        ws?.emitMessage({
            Data: { Arguments: {}, Name: 'ReloadPreferences' },
            MessageType: 'GeneralCommand'
        });
        await vi.advanceTimersByTimeAsync(0);
        expect(prefsFetchCount).toBe(2);

        // ToggleStats toggles stats overlay
        expect(receiver.getState().statsVisible).toBe(false);
        ws?.emitMessage({
            Data: { Arguments: {}, Name: 'ToggleStats' },
            MessageType: 'GeneralCommand'
        });
        expect(receiver.getState().statsVisible).toBe(true);

        // SetSleepTimer handles valid and invalid modes over WebSocket
        ws?.emitMessage({
            Data: {
                Arguments: { minutes: '20', mode: 'minutes' },
                Name: 'SetSleepTimer'
            },
            MessageType: 'GeneralCommand'
        });
        expect(receiver.getState().sleepTimer?.totalMinutes).toBe(20);

        ws?.emitMessage({
            Data: {
                Arguments: { mode: 'end_of_item' },
                Name: 'SetSleepTimer'
            },
            MessageType: 'GeneralCommand'
        });
        expect(receiver.getState().sleepTimer?.mode).toBe('end_of_item');

        ws?.emitMessage({
            Data: {
                Arguments: { mode: 'off' },
                Name: 'SetSleepTimer'
            },
            MessageType: 'GeneralCommand'
        });
        expect(receiver.getState().sleepTimer).toBeNull();

        ws?.emitMessage({
            Data: {
                Arguments: { mode: 'invalid' },
                Name: 'SetSleepTimer'
            },
            MessageType: 'GeneralCommand'
        });
        expect(receiver.getState().sleepTimer).toBeNull();

        // PreviewPreferences parses valid JSON patches, updates ambient feed/rotation live, and ignores invalid patches
        ws?.emitMessage({
            Data: {
                Arguments: {
                    patch: JSON.stringify({
                        ambientFeedSource: 'latest',
                        ambientRotationSec: 15,
                        bufferProfile: 'stable',
                        tvTheme: 'oled'
                    })
                },
                Name: 'PreviewPreferences'
            },
            MessageType: 'GeneralCommand'
        });
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);
        expect(receiver.getState().preferences.tvTheme).toBe('oled');
        expect(receiver.getState().preferences.ambientFeedSource).toBe(
            'latest'
        );
        expect(receiver.getState().preferences.ambientRotationSec).toBe(15);
        expect(runtime.bufferProfiles).toContain('stable');
        expect(receiver.getState().browseItems[0]?.id).toBe('latest-1');

        // Empty/unknown keys, non-object JSON, malformed JSON, and non-string patch are handled safely
        ws?.emitMessage({
            Data: {
                Arguments: { patch: JSON.stringify({ unknownKey: true }) },
                Name: 'PreviewPreferences'
            },
            MessageType: 'GeneralCommand'
        });
        ws?.emitMessage({
            Data: {
                Arguments: { patch: '[1,2,3]' },
                Name: 'PreviewPreferences'
            },
            MessageType: 'GeneralCommand'
        });
        ws?.emitMessage({
            Data: {
                Arguments: { patch: '{not-valid-json' },
                Name: 'PreviewPreferences'
            },
            MessageType: 'GeneralCommand'
        });
        ws?.emitMessage({
            Data: {
                Arguments: { patch: 123 },
                Name: 'PreviewPreferences'
            },
            MessageType: 'GeneralCommand'
        });

        // SetApplicationState effect is deduplicated against lastCastAppStatusText
        emitCustomAppState = true;
        customStatusText = 'Custom Status';
        receiver.dispatch({ type: 'ToggleStatsRequested' });
        expect(
            runtime.applicationStates.filter((s) => s === 'Custom Status')
        ).toHaveLength(1);
    });

    test('hydrates crash breadcrumbs on startup, advertises SupportedCommands, tunnels SendString commands safely, and updates live HLS subtitle styles', async () => {
        vi.useFakeTimers();

        sessionStorage.setItem(
            BREADCRUMBS_STORAGE_KEY,
            JSON.stringify([
                {
                    detail: 'prior crash recovery',
                    kind: 'error',
                    timestampMs: 5_000
                }
            ])
        );

        const capabilitiesBodies: { SupportedCommands?: string[] }[] = [];
        let prefsFetchCount = 0;

        const fetchFn = vi.fn((url: string, init?: RequestInit) => {
            if (url.includes('/Sessions/Capabilities/Full')) {
                if (typeof init?.body === 'string') {
                    capabilitiesBodies.push(
                        JSON.parse(init.body) as {
                            SupportedCommands?: string[];
                        }
                    );
                }

                return Promise.resolve(jsonOk({}));
            }

            if (url.includes('/DisplayPreferences/usersettings')) {
                prefsFetchCount += 1;

                return Promise.resolve(
                    jsonOk({
                        CustomPrefs: {
                            ambientFeedSource: 'resume',
                            tvTheme: 'nord'
                        }
                    })
                );
            }

            if (url.endsWith('/Items/movie-a')) {
                return Promise.resolve(jsonOk(MOVIE_A));
            }

            if (url.includes('/PlaybackInfo')) {
                const requestedSubIndex =
                    typeof init?.body === 'string'
                        ? (
                              JSON.parse(init.body) as {
                                  SubtitleStreamIndex?: number;
                              }
                          ).SubtitleStreamIndex
                        : undefined;

                return Promise.resolve(
                    jsonOk({
                        MediaSources: [
                            {
                                Container: 'ts',
                                DefaultSubtitleStreamIndex:
                                    requestedSubIndex ?? 4,
                                Id: 'src-hls-sub',
                                MediaStreams: [
                                    {
                                        Codec: 'h264',
                                        Height: 1080,
                                        Index: 0,
                                        Type: 'Video',
                                        Width: 1920
                                    },
                                    {
                                        Codec: 'aac',
                                        Index: 1,
                                        Language: 'eng',
                                        Type: 'Audio'
                                    },
                                    {
                                        Codec: 'vtt',
                                        DeliveryMethod: 'Hls',
                                        DisplayTitle: 'English (HLS)',
                                        Index: 4,
                                        Language: 'en',
                                        Type: 'Subtitle'
                                    },
                                    {
                                        Codec: 'vtt',
                                        DeliveryMethod: 'External',
                                        DeliveryUrl: '/subs/5.vtt',
                                        DisplayTitle: 'Spanish (External)',
                                        Index: 5,
                                        Language: 'es',
                                        Type: 'Subtitle'
                                    },
                                    {
                                        Codec: 'pgssub',
                                        DeliveryMethod: 'Encode',
                                        DisplayTitle: 'French (Burned)',
                                        Index: 6,
                                        Language: 'fr',
                                        Type: 'Subtitle'
                                    }
                                ],
                                Protocol: 'Http',
                                RunTimeTicks: 36_000_000_000,
                                SupportsDirectPlay: false,
                                SupportsDirectStream: false,
                                SupportsTranscoding: true,
                                TranscodingContainer: 'ts',
                                TranscodingSubProtocol: 'hls',
                                TranscodingUrl: '/videos/movie-a/hls.m3u8'
                            }
                        ],
                        PlaySessionId: 'ps-hls-style'
                    })
                );
            }

            if (url.includes('/subs/5.vtt')) {
                return Promise.resolve(
                    new Response(
                        'WEBVTT\n\n00:00:01.000 --> 00:00:05.000\nHola'
                    )
                );
            }

            return Promise.resolve(jsonOk({}));
        });

        receiver = createReceiver({
            castRuntime: runtime,
            clientVersion: '4.4.0',
            createWebSocket,
            fetchFn,
            nowMs: () => now,
            renderer: createDomRenderer(document, true)
        });

        // Initial breadcrumbs hydrated from sessionStorage before start()
        expect(receiver.getState().breadcrumbs).toStrictEqual([
            {
                detail: 'prior crash recovery',
                kind: 'error',
                timestampMs: 5_000
            }
        ]);

        receiver.start();

        // Style change while unauthenticated (auth === null) updates VTT style safely without calling applyTextTrack
        receiver.dispatch({
            patch: {
                subtitleFontSize: 'small',
                subtitleOverrideMode: 'override'
            },
            type: 'PreviewPreferencesRequested'
        });
        expect(runtime.appliedTextTracks).toHaveLength(0);

        // Play item with default HLS in-band subtitle (Index 4, Language 'en')
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-sendstring',
            command: 'PlayNow',
            maxBitrate: 40_000_000,
            options: { items: [MOVIE_A] },
            serverAddress: 'https://jellyfin.example'
        });
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);

        // Verify SupportedCommands advertised in postFullCapabilities
        expect(capabilitiesBodies[0]?.SupportedCommands).toStrictEqual([
            'SendString',
            'ToggleStats',
            'SetAudioStreamIndex',
            'SetSubtitleStreamIndex',
            'SetRepeatMode',
            'SetShuffleQueue'
        ]);

        const ws = sockets[0];

        expect(ws).toBeDefined();
        ws?.emitOpen();

        // SendString: ReloadPreferences triggers DisplayPreferences refresh
        const prefsBeforeReload = prefsFetchCount;

        ws?.emitMessage({
            Data: {
                Arguments: {
                    String: JSON.stringify({
                        tinkernorth: 'ReloadPreferences'
                    })
                },
                Name: 'SendString'
            },
            MessageType: 'GeneralCommand'
        });
        await vi.advanceTimersByTimeAsync(0);
        expect(prefsFetchCount).toBe(prefsBeforeReload + 1);

        // SendString: PreviewPreferences with plain object patch updates preferences AND live CAF HLS text track style
        const appliedCountBeforePreview = runtime.appliedTextTracks.length;

        ws?.emitMessage({
            Data: {
                Arguments: {
                    String: JSON.stringify({
                        patch: {
                            subtitleBgOpacity: 75,
                            subtitleFontSize: 'large',
                            subtitleOverrideMode: 'override',
                            subtitleTextColor: '#FFEEAA',
                            tvTheme: 'cinema'
                        },
                        tinkernorth: 'PreviewPreferences'
                    })
                },
                Name: 'SendString'
            },
            MessageType: 'GeneralCommand'
        });
        expect(receiver.getState().preferences.tvTheme).toBe('cinema');
        expect(runtime.appliedTextTracks.length).toBe(
            appliedCountBeforePreview + 1
        );

        const lastApplied =
            runtime.appliedTextTracks[runtime.appliedTextTracks.length - 1];

        expect(lastApplied?.trackIndex).toBe(4);
        expect(lastApplied?.language).toBe('en');
        expect(lastApplied?.style.fontScale).toBe(1.2);
        expect(lastApplied?.style.foregroundColor).toBe('#FFEEAAFF');

        // SendString: PreviewPreferences with JSON-string patch also works
        ws?.emitMessage({
            Data: {
                Arguments: {
                    String: JSON.stringify({
                        patch: JSON.stringify({
                            subtitleFontSize: 'extralarge',
                            tvTheme: 'jellyfin'
                        }),
                        tinkernorth: 'PreviewPreferences'
                    })
                },
                Name: 'SendString'
            },
            MessageType: 'GeneralCommand'
        });
        expect(receiver.getState().preferences.tvTheme).toBe('jellyfin');
        expect(
            runtime.appliedTextTracks[runtime.appliedTextTracks.length - 1]
                ?.style.fontScale
        ).toBe(1.4);

        // SendString: SetSleepTimer supports numeric minutes, string minutes, end_of_item, and off
        ws?.emitMessage({
            Data: {
                Arguments: {
                    String: JSON.stringify({
                        minutes: 25,
                        mode: 'minutes',
                        tinkernorth: 'SetSleepTimer'
                    })
                },
                Name: 'SendString'
            },
            MessageType: 'GeneralCommand'
        });
        expect(receiver.getState().sleepTimer?.totalMinutes).toBe(25);

        ws?.emitMessage({
            Data: {
                Arguments: {
                    String: JSON.stringify({
                        minutes: '15',
                        mode: 'minutes',
                        tinkernorth: 'SetSleepTimer'
                    })
                },
                Name: 'SendString'
            },
            MessageType: 'GeneralCommand'
        });
        expect(receiver.getState().sleepTimer?.totalMinutes).toBe(15);

        ws?.emitMessage({
            Data: {
                Arguments: {
                    String: JSON.stringify({
                        mode: 'end_of_item',
                        tinkernorth: 'SetSleepTimer'
                    })
                },
                Name: 'SendString'
            },
            MessageType: 'GeneralCommand'
        });
        expect(receiver.getState().sleepTimer?.mode).toBe('end_of_item');

        ws?.emitMessage({
            Data: {
                Arguments: {
                    String: JSON.stringify({
                        mode: 'off',
                        tinkernorth: 'SetSleepTimer'
                    })
                },
                Name: 'SendString'
            },
            MessageType: 'GeneralCommand'
        });
        expect(receiver.getState().sleepTimer).toBeNull();

        // SendString safety: non-string, empty, oversized, plain text, array, non-TinkerNorth JSON, non-string tinkernorth, unknown command are cleanly ignored
        const prefsBeforeInvalid = prefsFetchCount;

        ws?.emitMessage({
            Data: { Arguments: {}, Name: 'SendString' },
            MessageType: 'GeneralCommand'
        });
        ws?.emitMessage({
            Data: { Arguments: { String: '' }, Name: 'SendString' },
            MessageType: 'GeneralCommand'
        });
        ws?.emitMessage({
            Data: {
                Arguments: { String: 'x'.repeat(32_769) },
                Name: 'SendString'
            },
            MessageType: 'GeneralCommand'
        });
        ws?.emitMessage({
            Data: {
                Arguments: { String: 'plain user chat text' },
                Name: 'SendString'
            },
            MessageType: 'GeneralCommand'
        });
        ws?.emitMessage({
            Data: { Arguments: { String: '[1,2,3]' }, Name: 'SendString' },
            MessageType: 'GeneralCommand'
        });
        ws?.emitMessage({
            Data: {
                Arguments: { String: JSON.stringify({ foo: 'bar' }) },
                Name: 'SendString'
            },
            MessageType: 'GeneralCommand'
        });
        ws?.emitMessage({
            Data: {
                Arguments: { String: JSON.stringify({ tinkernorth: 123 }) },
                Name: 'SendString'
            },
            MessageType: 'GeneralCommand'
        });
        ws?.emitMessage({
            Data: {
                Arguments: {
                    String: JSON.stringify({ tinkernorth: 'UnknownCommand' })
                },
                Name: 'SendString'
            },
            MessageType: 'GeneralCommand'
        });
        ws?.emitMessage({
            Data: {
                Arguments: { patch: 'x'.repeat(32_769) },
                Name: 'PreviewPreferences'
            },
            MessageType: 'GeneralCommand'
        });
        expect(prefsFetchCount).toBe(prefsBeforeInvalid);
        expect(receiver.getState().sleepTimer).toBeNull();

        // Switch to client-rendered External VTT subtitle (Index 5): style preview does NOT call applyTextTrack
        receiver.dispatch({
            currentMediaTimeSec: 10,
            index: 5,
            type: 'SetSubtitleStreamIndexRequested'
        });
        await vi.advanceTimersByTimeAsync(0);

        const appliedCountClientSub = runtime.appliedTextTracks.length;

        receiver.dispatch({
            patch: { subtitleFontSize: 'small' },
            type: 'PreviewPreferencesRequested'
        });
        expect(runtime.appliedTextTracks.length).toBe(appliedCountClientSub);

        // Switch to burned-in Encode subtitle (Index 6): style preview does NOT call applyTextTrack
        receiver.dispatch({
            currentMediaTimeSec: 12,
            index: 6,
            type: 'SetSubtitleStreamIndexRequested'
        });
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);
        expect(receiver.getState().session.subtitleStreamIndex).toBe(6);

        const appliedCountEncodeSub = runtime.appliedTextTracks.length;

        receiver.dispatch({
            patch: { subtitleFontSize: 'normal' },
            type: 'PreviewPreferencesRequested'
        });
        expect(runtime.appliedTextTracks.length).toBe(appliedCountEncodeSub);

        // Missing MediaStream metadata for an active subtitle index still passes undefined language safely
        receiver.dispose();

        const runtimeMissingStream = new FakeCastRuntime();

        receiver = createReceiver({
            castRuntime: runtimeMissingStream,
            clientVersion: '4.4.0',
            createWebSocket,
            fetchFn,
            nowMs: () => now,
            reduce: (s, e, t) => {
                const base = reduceReceiver(s, e, t);

                if (e.type === 'PreviewPreferencesRequested') {
                    return Object.freeze({
                        effects: base.effects,
                        state: Object.freeze({
                            ...base.state,
                            session: Object.freeze({
                                ...base.state.session,
                                mediaSource: null,
                                subtitleStreamIndex: 99
                            })
                        })
                    });
                }

                return base;
            },
            renderer: createDomRenderer(document, true)
        });
        receiver.start();
        receiver.dispatch({
            patch: {
                subtitleFontSize: 'large',
                subtitleOverrideMode: 'override'
            },
            type: 'PreviewPreferencesRequested'
        });
        expect(runtimeMissingStream.appliedTextTracks).toHaveLength(1);
        expect(runtimeMissingStream.appliedTextTracks[0]?.trackIndex).toBe(99);
        expect(
            runtimeMissingStream.appliedTextTracks[0]?.language
        ).toBeUndefined();
    });

    test('persists crash-surviving breadcrumbs to localStorage across fresh receiver instances and applies live subtitleOffsetMs via custom bus and WebSocket', async () => {
        vi.useFakeTimers();

        const startAnimationLoop = vi.fn<(provider: () => number) => void>();
        const subtitleRenderer = {
            clear: vi.fn(),
            dispose: vi.fn(),
            invalidateCache: vi.fn(),
            loadVtt: vi.fn(),
            renderAtTime: vi.fn(),
            setAssTrack: vi.fn(),
            setPgsTrack: vi.fn(),
            setVerticalPosition: vi.fn(),
            setVideoAspectRatio: vi.fn(),
            setVttStyle: vi.fn(),
            startAnimationLoop,
            stopAnimationLoop: vi.fn()
        };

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
                                DefaultSubtitleStreamIndex: 2,
                                Id: 'src-sub-sync',
                                MediaStreams: [
                                    {
                                        Codec: 'h264',
                                        Height: 1080,
                                        Index: 0,
                                        Type: 'Video',
                                        Width: 1920
                                    },
                                    {
                                        Codec: 'aac',
                                        Index: 1,
                                        Language: 'eng',
                                        Type: 'Audio'
                                    },
                                    {
                                        Codec: 'vtt',
                                        DeliveryMethod: 'External',
                                        DeliveryUrl: '/subs/sync.vtt',
                                        DisplayTitle: 'English',
                                        Index: 2,
                                        Language: 'en',
                                        Type: 'Subtitle'
                                    }
                                ],
                                Protocol: 'Http',
                                RunTimeTicks: 36_000_000_000,
                                SupportsDirectPlay: true,
                                SupportsDirectStream: true,
                                SupportsTranscoding: true
                            }
                        ],
                        PlaySessionId: 'ps-sub-sync'
                    })
                );
            }

            if (url.includes('/subs/sync.vtt')) {
                return Promise.resolve(
                    new Response(
                        'WEBVTT\n\n00:00:01.000 --> 00:00:30.000\nSync cue'
                    )
                );
            }

            return Promise.resolve(jsonOk({}));
        });

        receiver = createReceiver({
            castRuntime: runtime,
            clientVersion: '4.5.0',
            createWebSocket,
            fetchFn,
            nowMs: () => now,
            renderer: createDomRenderer(document, true),
            subtitleRenderer
        });
        receiver.start();
        runtime.emitReady();

        // While idle before playback starts, SetSubtitleOffset cleanly no-ops
        runtime.receiveCustomMessage(TINKERNORTH_CUSTOM_NAMESPACE, {
            command: 'SetSubtitleOffset',
            deltaMs: 500
        });
        expect(receiver.getState().subtitleOffsetMs).toBe(0);

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-sync',
            command: 'PlayNow',
            options: { items: [MOVIE_A] },
            serverAddress: 'https://jellyfin.example'
        });
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);

        const capturedTimeProvider = startAnimationLoop.mock.calls[0]?.[0];

        expect(capturedTimeProvider).toBeDefined();

        runtime.emitTimeUpdate(10);
        expect(subtitleRenderer.renderAtTime).toHaveBeenLastCalledWith(10);
        expect(capturedTimeProvider?.()).toBe(10);

        // TinkerNorth custom namespace SetSubtitleOffset shifts render time immediately
        runtime.receiveCustomMessage(TINKERNORTH_CUSTOM_NAMESPACE, {
            command: 'SetSubtitleOffset',
            deltaMs: 1_500
        });
        expect(receiver.getState().subtitleOffsetMs).toBe(1_500);
        expect(subtitleRenderer.renderAtTime).toHaveBeenLastCalledWith(11.5);
        expect(capturedTimeProvider?.()).toBe(11.5);

        // Subsequent PlayerTimeUpdate incorporates the active subtitleOffsetMs
        runtime.emitTimeUpdate(12);
        expect(subtitleRenderer.renderAtTime).toHaveBeenLastCalledWith(13.5);

        const ws = sockets[0];

        expect(ws).toBeDefined();
        ws?.emitOpen();

        // Direct GeneralCommand SetSubtitleOffset with numeric offsetMs & deltaMs and numeric strings
        runtime.emitTimeUpdate(3);
        ws?.emitMessage({
            Data: {
                Arguments: { offsetMs: -15_000 },
                Name: 'SetSubtitleOffset'
            },
            MessageType: 'GeneralCommand'
        });
        expect(receiver.getState().subtitleOffsetMs).toBe(-5_000);
        // Clamped at 0 when effective time (3) + offset (-5) < 0
        expect(subtitleRenderer.renderAtTime).toHaveBeenLastCalledWith(0);
        expect(capturedTimeProvider?.()).toBe(0);

        ws?.emitMessage({
            Data: {
                Arguments: { deltaMs: '500' },
                Name: 'SetSubtitleOffset'
            },
            MessageType: 'GeneralCommand'
        });
        expect(receiver.getState().subtitleOffsetMs).toBe(-4_500);

        // Invalid / empty direct SetSubtitleOffset arguments are cleanly ignored
        ws?.emitMessage({
            Data: {
                Arguments: {
                    deltaMs: Number.POSITIVE_INFINITY,
                    offsetMs: Number.NaN
                },
                Name: 'SetSubtitleOffset'
            },
            MessageType: 'GeneralCommand'
        });
        ws?.emitMessage({
            Data: {
                Arguments: { deltaMs: '   ', offsetMs: 'bad' },
                Name: 'SetSubtitleOffset'
            },
            MessageType: 'GeneralCommand'
        });
        ws?.emitMessage({
            Data: { Arguments: {}, Name: 'SetSubtitleOffset' },
            MessageType: 'GeneralCommand'
        });
        expect(receiver.getState().subtitleOffsetMs).toBe(-4_500);

        // SendString tunneled SetSubtitleOffset supports deltaMs, offsetMs (number & numeric string), and ignores invalid payloads
        runtime.emitTimeUpdate(12);
        ws?.emitMessage({
            Data: {
                Arguments: {
                    String: JSON.stringify({
                        offsetMs: 0,
                        tinkernorth: 'SetSubtitleOffset'
                    })
                },
                Name: 'SendString'
            },
            MessageType: 'GeneralCommand'
        });
        expect(receiver.getState().subtitleOffsetMs).toBe(0);
        expect(subtitleRenderer.renderAtTime).toHaveBeenLastCalledWith(12);

        ws?.emitMessage({
            Data: {
                Arguments: {
                    String: JSON.stringify({
                        deltaMs: 750,
                        tinkernorth: 'SetSubtitleOffset'
                    })
                },
                Name: 'SendString'
            },
            MessageType: 'GeneralCommand'
        });
        expect(receiver.getState().subtitleOffsetMs).toBe(750);
        expect(subtitleRenderer.renderAtTime).toHaveBeenLastCalledWith(12.75);

        ws?.emitMessage({
            Data: {
                Arguments: {
                    String: JSON.stringify({
                        offsetMs: '2000',
                        tinkernorth: 'SetSubtitleOffset'
                    })
                },
                Name: 'SendString'
            },
            MessageType: 'GeneralCommand'
        });
        expect(receiver.getState().subtitleOffsetMs).toBe(2_000);
        expect(subtitleRenderer.renderAtTime).toHaveBeenLastCalledWith(14);

        ws?.emitMessage({
            Data: {
                Arguments: {
                    String: JSON.stringify({
                        deltaMs: 'NaN',
                        offsetMs: null,
                        tinkernorth: 'SetSubtitleOffset'
                    })
                },
                Name: 'SendString'
            },
            MessageType: 'GeneralCommand'
        });
        ws?.emitMessage({
            Data: {
                Arguments: {
                    String: '{"deltaMs":1e309,"offsetMs":-1e309,"tinkernorth":"SetSubtitleOffset"}'
                },
                Name: 'SendString'
            },
            MessageType: 'GeneralCommand'
        });
        expect(receiver.getState().subtitleOffsetMs).toBe(2_000);

        // Breadcrumbs written to localStorage survive a simulated tab crash/relaunch (sessionStorage wiped)
        // and playback_ready omits media titles so viewing history is never persisted
        const storedBeforeCrash = localStorage.getItem(BREADCRUMBS_STORAGE_KEY);

        expect(storedBeforeCrash).toContain('"kind":"subtitle_sync"');
        expect(storedBeforeCrash).toContain(
            '"detail":"DirectPlay","kind":"playback_ready"'
        );
        expect(storedBeforeCrash).not.toContain(MOVIE_A.Name ?? 'Movie A');

        // Turning subtitles off makes SetSubtitleOffset a clean no-op
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-sync',
            command: 'SetSubtitleStreamIndex',
            options: { index: -1 },
            serverAddress: 'https://jellyfin.example'
        });
        expect(receiver.getState().session.subtitleStreamIndex).toBe(-1);
        runtime.receiveCustomMessage(TINKERNORTH_CUSTOM_NAMESPACE, {
            command: 'SetSubtitleOffset',
            deltaMs: 500
        });
        expect(receiver.getState().subtitleOffsetMs).toBe(2_000);

        receiver.dispose();
        sessionStorage.clear();

        const freshRuntime = new FakeCastRuntime();
        const freshReceiver = createReceiver({
            castRuntime: freshRuntime,
            clientVersion: '4.5.0',
            createWebSocket,
            fetchFn,
            nowMs: () => now,
            renderer: createDomRenderer(document, true)
        });

        receiver = freshReceiver;
        expect(
            freshReceiver
                .getState()
                .breadcrumbs.some((entry) => entry.kind === 'subtitle_sync')
        ).toBe(true);
    });

    test('pre-warms fMP4 HLS resume segment before castRuntime.loadMedia and includes WebSocket identity params', async () => {
        const eventLog: string[] = [];
        const rangeHeaders: (string | undefined)[] = [];
        const masterPlaylist = [
            '#EXTM3U',
            '#EXT-X-STREAM-INF:BANDWIDTH=10000000',
            'main.m3u8?PlaySessionId=ps-prewarm'
        ].join('\n');
        const mediaPlaylist = [
            '#EXTM3U',
            '#EXT-X-VERSION:7',
            '#EXT-X-MAP:URI="seg_-1.mp4?PlaySessionId=ps-prewarm"',
            '#EXTINF:3.0,',
            'seg_0.mp4?PlaySessionId=ps-prewarm',
            '#EXTINF:3.0,',
            'seg_1.mp4?PlaySessionId=ps-prewarm',
            '#EXTINF:3.0,',
            'seg_2.mp4?PlaySessionId=ps-prewarm',
            '#EXTINF:3.0,',
            'seg_3.mp4?PlaySessionId=ps-prewarm',
            '#EXTINF:3.0,',
            'seg_4.mp4?PlaySessionId=ps-prewarm',
            '#EXTINF:3.0,',
            'seg_5.mp4?PlaySessionId=ps-prewarm',
            '#EXT-X-ENDLIST'
        ].join('\n');

        const originalLoadMedia = runtime.loadMedia.bind(runtime);

        vi.spyOn(runtime, 'loadMedia').mockImplementation((spec) => {
            eventLog.push(`loadMedia:${spec.contentId}`);

            return originalLoadMedia(spec);
        });

        const fetchFn = vi.fn((url: string, init?: RequestInit) => {
            if (url.endsWith('/Items/movie-a')) {
                return Promise.resolve(jsonOk(MOVIE_A));
            }

            if (url.includes('/Items/movie-a/PlaybackInfo')) {
                return Promise.resolve(
                    jsonOk({
                        MediaSources: [
                            {
                                Container: 'mkv',
                                Id: 'src-fmp4',
                                RunTimeTicks: 36_000_000_000,
                                SupportsDirectPlay: false,
                                SupportsDirectStream: false,
                                SupportsTranscoding: true,
                                TranscodingContainer: 'mp4',
                                TranscodingSubProtocol: 'hls',
                                TranscodingUrl:
                                    '/videos/movie-a/master.m3u8?PlaySessionId=ps-prewarm'
                            }
                        ],
                        PlaySessionId: 'ps-prewarm'
                    })
                );
            }

            if (url.includes('/videos/movie-a/master.m3u8')) {
                eventLog.push('fetch:master');

                return Promise.resolve(
                    new Response(masterPlaylist, { status: 200 })
                );
            }

            if (url.includes('/videos/movie-a/main.m3u8')) {
                eventLog.push('fetch:variant');

                return Promise.resolve(
                    new Response(mediaPlaylist, { status: 200 })
                );
            }

            if (url.includes('/videos/movie-a/seg_3.mp4')) {
                const headers = init?.headers as
                    Record<string, string> | undefined;

                rangeHeaders.push(headers?.['Range']);
                eventLog.push('fetch:seg_3');

                return Promise.resolve(
                    new Response(new Uint8Array([0]), { status: 206 })
                );
            }

            return Promise.resolve(jsonOk({}));
        });

        receiver = createReceiver({
            castRuntime: runtime,
            clientVersion: '4.5.1',
            createWebSocket,
            fetchFn,
            nowMs: () => now,
            renderer: createDomRenderer(document, true)
        });
        receiver.start();
        runtime.emitReady();

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-prewarm',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: {
                items: [MOVIE_A],
                startPositionTicks: 140_000_000
            },
            receiverName: 'Living Room TV',
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        expect(eventLog).toStrictEqual([
            'fetch:master',
            'fetch:variant',
            'fetch:seg_3',
            'loadMedia:https://jellyfin.example/videos/movie-a/master.m3u8?PlaySessionId=ps-prewarm'
        ]);
        expect(rangeHeaders).toStrictEqual(['bytes=0-0']);
        expect(runtime.loadSpecs).toHaveLength(1);
        expect(runtime.loadSpecs[0]?.currentTime).toBe(14);
        expect(document.body.className).toBe('playback');

        // Verify WebSocket URL carries ApiKey, deviceId, client, %20-encoded device, and version
        expect(sockets).toHaveLength(1);
        expect(sockets[0]?.url).toBe(
            'wss://jellyfin.example/socket?ApiKey=tok-prewarm&deviceId=TGl2aW5nIFJvb20gVFY%3D&client=Chromecast&device=Living%20Room%20TV&version=4.5.1'
        );
    });

    test('falls through to loadMedia when pre-warm fails, skips ineligible loads, and cancels stale loads on stop/supersede/dispose/unauth', async () => {
        let prewarmMode: 'hang' | 'malformed' | 'network' | 'ok' | 'server500' =
            'server500';
        let prewarmSignal: AbortSignal | undefined;
        let resolveHangingPrewarm: ((res: Response) => void) | undefined;
        let playlistFetchCount = 0;

        const fetchFn = vi.fn((url: string, init?: RequestInit) => {
            if (url.endsWith('/Items/movie-a')) {
                return Promise.resolve(jsonOk(MOVIE_A));
            }

            if (url.endsWith('/Items/movie-b')) {
                return Promise.resolve(jsonOk(MOVIE_B));
            }

            if (url.includes('/Items/movie-a/PlaybackInfo')) {
                return Promise.resolve(
                    jsonOk({
                        MediaSources: [
                            {
                                Container: 'mkv',
                                Id: 'src-fmp4-a',
                                RunTimeTicks: 36_000_000_000,
                                SupportsDirectPlay: false,
                                SupportsDirectStream: false,
                                SupportsTranscoding: true,
                                TranscodingContainer: 'mp4',
                                TranscodingSubProtocol: 'hls',
                                TranscodingUrl:
                                    '/videos/movie-a/master.m3u8?PlaySessionId=ps-a'
                            }
                        ],
                        PlaySessionId: 'ps-a'
                    })
                );
            }

            if (url.includes('/Items/movie-b/PlaybackInfo')) {
                return Promise.resolve(
                    jsonOk({
                        MediaSources: [
                            {
                                Container: 'mp4',
                                Id: 'src-dp-b',
                                Protocol: 'Http',
                                RunTimeTicks: 42_000_000_000,
                                SupportsDirectPlay: true
                            }
                        ],
                        PlaySessionId: 'ps-b'
                    })
                );
            }

            if (url.includes('/Items/ts-item')) {
                if (url.includes('/PlaybackInfo')) {
                    return Promise.resolve(
                        jsonOk({
                            MediaSources: [
                                {
                                    Container: 'mkv',
                                    Id: 'src-ts',
                                    RunTimeTicks: 36_000_000_000,
                                    SupportsTranscoding: true,
                                    TranscodingContainer: 'ts',
                                    TranscodingSubProtocol: 'hls',
                                    TranscodingUrl:
                                        '/videos/ts-item/master.m3u8'
                                }
                            ],
                            PlaySessionId: 'ps-ts'
                        })
                    );
                }

                return Promise.resolve(
                    jsonOk({ ...MOVIE_A, Id: 'ts-item', Name: 'TS Movie' })
                );
            }

            if (url.includes('/Items/live-item')) {
                if (url.includes('/PlaybackInfo')) {
                    return Promise.resolve(
                        jsonOk({
                            MediaSources: [
                                {
                                    Container: 'mkv',
                                    Id: 'src-live',
                                    IsInfiniteStream: true,
                                    SupportsTranscoding: true,
                                    TranscodingContainer: 'mp4',
                                    TranscodingSubProtocol: 'hls',
                                    TranscodingUrl:
                                        '/videos/live-item/master.m3u8'
                                }
                            ],
                            PlaySessionId: 'ps-live'
                        })
                    );
                }

                return Promise.resolve(
                    jsonOk({
                        Id: 'live-item',
                        MediaType: 'Video',
                        Name: 'Live Channel',
                        Type: 'TvChannel'
                    })
                );
            }

            if (url.includes('.m3u8')) {
                playlistFetchCount += 1;

                if (prewarmMode === 'server500') {
                    return Promise.resolve(
                        new Response('error', { status: 500 })
                    );
                }

                if (prewarmMode === 'network') {
                    return Promise.reject(new TypeError('network down'));
                }

                if (prewarmMode === 'malformed') {
                    return Promise.resolve(
                        new Response('#EXTM3U\n# not a variant\n', {
                            status: 200
                        })
                    );
                }

                if (prewarmMode === 'hang') {
                    prewarmSignal = init?.signal ?? undefined;

                    return new Promise<Response>((resolve, reject) => {
                        resolveHangingPrewarm = resolve;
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

                return Promise.resolve(
                    new Response('#EXTM3U\n', { status: 200 })
                );
            }

            return Promise.resolve(jsonOk({}));
        });

        receiver = createReceiver({
            castRuntime: runtime,
            clientVersion: '4.5.1',
            createWebSocket,
            fetchFn,
            nowMs: () => now,
            renderer: createDomRenderer(document, true)
        });

        // Unauthenticated PlaybackReady with eligible fMP4 resume skips pre-warm cleanly (client === null)
        receiver.dispatch({
            currentMediaTimeSec: 0,
            generation: receiver.getState().loadGeneration,
            item: MOVIE_A,
            loadSpec: {
                activeTrackIds: [],
                autoplay: true,
                contentId:
                    'https://jellyfin.example/videos/movie-a/master.m3u8',
                contentType: 'application/x-mpegurl',
                currentTime: 60,
                customData: {
                    audioStreamIndex: null,
                    canClientSeek: true,
                    itemId: 'movie-a',
                    liveStreamId: null,
                    mediaSourceId: 'src-unauth',
                    playMethod: 'Transcode',
                    playSessionId: 'ps-unauth',
                    runtimeTicks: 36_000_000_000,
                    startPositionTicks: 600_000_000,
                    subtitleStreamIndex: null
                },
                hlsSegmentFormat: 'FMP4',
                metadata: { kind: 'movie', posterUrl: null, title: 'Movie A' },
                streamType: 'BUFFERED',
                tracks: []
            },
            mediaSource: { Container: 'mkv', Id: 'src-unauth' },
            type: 'PlaybackReady'
        });
        await flushAsync();
        expect(playlistFetchCount).toBe(0);
        expect(runtime.loadSpecs).toHaveLength(1);

        receiver.start();

        // 1. Pre-warm failures (500, network error, malformed playlist) gracefully fall through to loadMedia
        for (const mode of ['server500', 'network', 'malformed'] as const) {
            prewarmMode = mode;

            const loadsBefore = runtime.loadSpecs.length;

            runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
                accessToken: 'tok-1',
                command: 'PlayNow',
                maxBitrate: 20_000_000,
                options: {
                    items: [MOVIE_A],
                    startPositionTicks: 200_000_000
                },
                serverAddress: 'https://jellyfin.example'
            });
            await flushAsync();
            expect(runtime.loadSpecs).toHaveLength(loadsBefore + 1);
            expect(document.body.className).toBe('playback');
        }

        // 2. DirectPlay >= 12s, Live TV, TS HLS >= 12s, and fMP4 HLS < 12s (0s and 9s) skip pre-warm completely
        const playlistCountBeforeSkips = playlistFetchCount;

        // DirectPlay at 60s
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [MOVIE_B], startPositionTicks: 600_000_000 },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        // TS HLS at 60s
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: {
                items: [{ Id: 'ts-item', Type: 'Movie' }],
                startPositionTicks: 600_000_000
            },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        // Live TV
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: {
                items: [{ Id: 'live-item', Type: 'TvChannel' }],
                startPositionTicks: 600_000_000
            },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        // fMP4 HLS starting at 0s and 9s (< 12s)
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [MOVIE_A], startPositionTicks: 0 },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [MOVIE_A], startPositionTicks: 90_000_000 },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        expect(playlistFetchCount).toBe(playlistCountBeforeSkips);

        // 3a. Stopping during in-flight pre-warm aborts pre-warm and NEVER calls loadMedia
        prewarmMode = 'hang';

        const loadsBeforeStop = runtime.loadSpecs.length;

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [MOVIE_A], startPositionTicks: 300_000_000 },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();
        expect(prewarmSignal?.aborted).toBe(false);
        expect(runtime.loadSpecs).toHaveLength(loadsBeforeStop);

        runtime.triggerStopInterceptor();
        await flushAsync();
        expect(prewarmSignal?.aborted).toBe(true);
        expect(runtime.loadSpecs).toHaveLength(loadsBeforeStop);

        // 3b. Direct PlaybackReady (activeLoadAbort was initially null) owns a fresh AbortController that aborts immediately on StopRequested
        const loadsBeforeDirectStop = runtime.loadSpecs.length;
        const previousPrewarmSignal = prewarmSignal;

        receiver.dispatch({
            currentMediaTimeSec: 0,
            generation: receiver.getState().loadGeneration,
            item: MOVIE_A,
            loadSpec: {
                activeTrackIds: [],
                autoplay: true,
                contentId:
                    'https://jellyfin.example/videos/movie-a/master.m3u8',
                contentType: 'application/x-mpegurl',
                currentTime: 45,
                customData: {
                    audioStreamIndex: null,
                    canClientSeek: true,
                    itemId: 'movie-a',
                    liveStreamId: null,
                    mediaSourceId: 'src-gen',
                    playMethod: 'Transcode',
                    playSessionId: 'ps-gen',
                    runtimeTicks: 36_000_000_000,
                    startPositionTicks: 450_000_000,
                    subtitleStreamIndex: null
                },
                hlsSegmentFormat: 'FMP4',
                metadata: { kind: 'movie', posterUrl: null, title: 'Movie A' },
                streamType: 'BUFFERED',
                tracks: []
            },
            mediaSource: { Container: 'mkv', Id: 'src-gen' },
            type: 'PlaybackReady'
        });
        await flushAsync();
        expect(prewarmSignal).not.toBe(previousPrewarmSignal);
        expect(prewarmSignal?.aborted).toBe(false);
        runtime.triggerStopInterceptor();
        expect(prewarmSignal?.aborted).toBe(true);
        await flushAsync();
        expect(runtime.loadSpecs).toHaveLength(loadsBeforeDirectStop);

        // 3b2. Generation guard (state.loadGeneration !== effect.generation) when NextTrack gaplessly loads a prefetched DirectPlay item while pre-warm is still in flight
        const loadsBeforePrefetchedNext = runtime.loadSpecs.length;

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: {
                items: [MOVIE_A, MOVIE_B],
                startPositionTicks: 300_000_000
            },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();
        expect(prewarmSignal?.aborted).toBe(false);

        receiver.dispatch({
            prefetched: {
                item: MOVIE_B,
                itemId: 'movie-b',
                loadSpec: {
                    activeTrackIds: [],
                    autoplay: true,
                    contentId:
                        'https://jellyfin.example/videos/movie-b/stream.mp4',
                    contentType: 'video/mp4',
                    customData: {
                        audioStreamIndex: null,
                        canClientSeek: true,
                        itemId: 'movie-b',
                        liveStreamId: null,
                        mediaSourceId: 'src-dp-b',
                        playMethod: 'DirectPlay',
                        playSessionId: 'ps-prefetched-b',
                        runtimeTicks: 42_000_000_000,
                        startPositionTicks: 0,
                        subtitleStreamIndex: null
                    },
                    hlsSegmentFormat: null,
                    metadata: {
                        kind: 'movie',
                        posterUrl: null,
                        title: 'Movie B'
                    },
                    streamType: 'BUFFERED',
                    tracks: []
                },
                mediaSource: { Container: 'mp4', Id: 'src-dp-b' }
            },
            type: 'NextItemPrefetched'
        });
        runtime.triggerQueueJumpInterceptor(1);
        await flushAsync();
        expect(receiver.getState().session.itemId).toBe('movie-b');
        expect(runtime.loadSpecs).toHaveLength(loadsBeforePrefetchedNext + 1);
        expect(prewarmSignal?.aborted).toBe(false);

        resolveHangingPrewarm?.(new Response('#EXTM3U\n', { status: 200 }));
        await flushAsync();
        expect(runtime.loadSpecs).toHaveLength(loadsBeforePrefetchedNext + 1);
        expect(runtime.loadSpecs.at(-1)?.customData.itemId).toBe('movie-b');

        // 3c. Superseding PlayNow(B) during in-flight pre-warm cancels Movie A and loads only Movie B
        const loadsBeforeSupersede = runtime.loadSpecs.length;

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [MOVIE_A], startPositionTicks: 300_000_000 },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [MOVIE_B] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();
        expect(runtime.loadSpecs).toHaveLength(loadsBeforeSupersede + 1);
        expect(runtime.loadSpecs.at(-1)?.customData.itemId).toBe('movie-b');

        // 3d. Disposing during in-flight pre-warm aborts pre-warm and NEVER calls loadMedia
        const loadsBeforeDispose = runtime.loadSpecs.length;

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-1',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [MOVIE_A], startPositionTicks: 300_000_000 },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();
        receiver.dispose();
        await flushAsync();
        expect(runtime.loadSpecs).toHaveLength(loadsBeforeDispose);
    });

    test('stops previous stream before prewarmHlsResume, suppresses stale CAF player events during pre-warm, and accepts live events after loadMedia', async () => {
        const eventLog: string[] = [];
        let resolvePrewarmSeg: ((response: Response) => void) | undefined;

        const masterPlaylistB = [
            '#EXTM3U',
            '#EXT-X-STREAM-INF:BANDWIDTH=10000000',
            'main.m3u8?PlaySessionId=ps-movie-b'
        ].join('\n');
        const mediaPlaylistB = [
            '#EXTM3U',
            '#EXT-X-VERSION:7',
            '#EXT-X-MAP:URI="seg_-1.mp4?PlaySessionId=ps-movie-b"',
            '#EXTINF:3.0,',
            'seg_0.mp4?PlaySessionId=ps-movie-b',
            '#EXTINF:3.0,',
            'seg_1.mp4?PlaySessionId=ps-movie-b',
            '#EXTINF:3.0,',
            'seg_2.mp4?PlaySessionId=ps-movie-b',
            '#EXTINF:3.0,',
            'seg_3.mp4?PlaySessionId=ps-movie-b',
            '#EXTINF:3.0,',
            'seg_4.mp4?PlaySessionId=ps-movie-b',
            '#EXTINF:3.0,',
            'seg_5.mp4?PlaySessionId=ps-movie-b',
            '#EXTINF:3.0,',
            'seg_6.mp4?PlaySessionId=ps-movie-b',
            '#EXTINF:3.0,',
            'seg_7.mp4?PlaySessionId=ps-movie-b',
            '#EXTINF:3.0,',
            'seg_8.mp4?PlaySessionId=ps-movie-b',
            '#EXT-X-ENDLIST'
        ].join('\n');

        runtime.autoEmitOnStop = true;

        const originalStop = runtime.stop.bind(runtime);
        const originalLoadMedia = runtime.loadMedia.bind(runtime);

        vi.spyOn(runtime, 'stop').mockImplementation(() => {
            eventLog.push('stop');
            originalStop();
        });
        vi.spyOn(runtime, 'loadMedia').mockImplementation((spec) => {
            eventLog.push(`loadMedia:${spec.customData.itemId}`);

            return originalLoadMedia(spec);
        });

        const fetchFn = vi.fn((url: string) => {
            if (url.endsWith('/Items/movie-a')) {
                return Promise.resolve(jsonOk(MOVIE_A));
            }

            if (url.endsWith('/Items/movie-b')) {
                return Promise.resolve(jsonOk(MOVIE_B));
            }

            if (url.includes('/Items/movie-a/PlaybackInfo')) {
                return Promise.resolve(
                    jsonOk({
                        MediaSources: [
                            {
                                Container: 'mp4',
                                Id: 'src-a',
                                Protocol: 'Http',
                                RunTimeTicks: 36_000_000_000,
                                SupportsDirectPlay: true
                            }
                        ],
                        PlaySessionId: 'ps-movie-a'
                    })
                );
            }

            if (url.includes('/Items/movie-b/PlaybackInfo')) {
                return Promise.resolve(
                    jsonOk({
                        MediaSources: [
                            {
                                Container: 'mkv',
                                Id: 'src-b-fmp4',
                                RunTimeTicks: 42_000_000_000,
                                SupportsDirectPlay: false,
                                SupportsDirectStream: false,
                                SupportsTranscoding: true,
                                TranscodingContainer: 'mp4',
                                TranscodingSubProtocol: 'hls',
                                TranscodingUrl:
                                    '/videos/movie-b/master.m3u8?PlaySessionId=ps-movie-b'
                            }
                        ],
                        PlaySessionId: 'ps-movie-b'
                    })
                );
            }

            if (url.includes('/videos/movie-b/master.m3u8')) {
                eventLog.push('fetch:master');

                return Promise.resolve(
                    new Response(masterPlaylistB, { status: 200 })
                );
            }

            if (url.includes('/videos/movie-b/main.m3u8')) {
                eventLog.push('fetch:variant');

                return Promise.resolve(
                    new Response(mediaPlaylistB, { status: 200 })
                );
            }

            if (url.includes('/videos/movie-b/seg_7.mp4')) {
                eventLog.push('fetch:seg_7');

                return new Promise<Response>((resolve) => {
                    resolvePrewarmSeg = resolve;
                });
            }

            return Promise.resolve(jsonOk({}));
        });

        receiver = createReceiver({
            castRuntime: runtime,
            clientVersion: '4.5.1',
            createWebSocket,
            fetchFn,
            nowMs: () => now,
            renderer: createDomRenderer(document, true)
        });
        receiver.start();
        runtime.emitReady();

        // Start actively playing Movie A
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-bleed',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [MOVIE_A] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();
        runtime.emitTimeUpdate(120);
        expect(receiver.getState().phase).toBe('playing');
        expect(receiver.getState().session.itemId).toBe('movie-a');

        // Clear eventLog before switching to resumed fMP4 HLS Movie B
        eventLog.length = 0;

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-bleed',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: {
                items: [MOVIE_B],
                startPositionTicks: 240_000_000
            },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        // castRuntime.stop() ran BEFORE prewarmHlsResume fetches, and synchronous STOPPED MediaFinished was suppressed
        expect(eventLog).toStrictEqual([
            'stop',
            'fetch:master',
            'fetch:variant',
            'fetch:seg_7'
        ]);
        expect(receiver.getState().phase).toBe('loading');
        expect(receiver.getState().session.itemId).toBe('movie-b');
        expect(runtime.loadSpecs).toHaveLength(1);

        // Emit every stale dying-stream CAF callback during in-flight pre-warm
        runtime.emitError(false, 'STALE_MOVIE_A_ERROR');
        runtime.emitTimeUpdate(999);
        runtime.emitBuffering();
        runtime.emitPaused(999);
        runtime.emitPlaying(999);
        runtime.emitRateChange(2, 999);
        runtime.emitMediaFinished('END_OF_STREAM', 999, 'ps-movie-a');

        // None of those stale events mutated Movie B's loading FSM state (resume position stays 24s, not 999s)
        expect(receiver.getState().phase).toBe('loading');
        expect(receiver.getState().session.itemId).toBe('movie-b');
        expect(receiver.getState().errorBanner).toBeNull();
        expect(receiver.getState().currentMediaTimeSec).toBe(24);
        expect(receiver.getState().playbackRate).toBe(1);

        // Complete pre-warm -> prewarmingLoadGeneration clears cleanly -> loadMedia(movie-b) runs
        resolvePrewarmSeg?.(new Response(new Uint8Array([0]), { status: 206 }));
        await flushAsync();

        expect(eventLog).toStrictEqual([
            'stop',
            'fetch:master',
            'fetch:variant',
            'fetch:seg_7',
            'loadMedia:movie-b'
        ]);
        expect(runtime.loadSpecs).toHaveLength(2);
        expect(runtime.loadSpecs[1]?.customData.itemId).toBe('movie-b');
        expect(runtime.loadSpecs[1]?.currentTime).toBe(24);
        expect(receiver.getState().phase).toBe('playing');
        expect(receiver.getState().session.itemId).toBe('movie-b');

        // Live Movie B player events are now accepted normally
        runtime.emitTimeUpdate(25);
        expect(receiver.getState().currentMediaTimeSec).toBe(25);
        runtime.emitPaused(26);
        expect(receiver.getState().phase).toBe('paused');
        runtime.emitPlaying(26);
        expect(receiver.getState().phase).toBe('playing');
    });
});
