// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
    LEGACY_CONNECTSDK_NAMESPACE,
    TINKERNORTH_CUSTOM_NAMESPACE
} from '../../cast/connectSdkAdapter';
import { readOwnProperty } from '../../domain/guards';
import type { JellyfinItem, PlaybackInfoResponse } from '../../jellyfin/types';
import type { WebSocketLike } from '../../jellyfin/websocket';
import type { FakeCastRuntime } from '../../test/fakeCastRuntime';
import type { FakeWebSocket } from '../../test/fakeWebSocket';
import { createDomRenderer } from '../../ui/renderer';
import { createReceiver, type ReceiverController } from '../receiver';
import {
    createReceiverTestHarness,
    flushAsync,
    jsonOk,
    lastItem,
    MOVIE_A,
    MOVIE_B,
    parseCapturedCapabilitiesPayload,
    parseCapturedPlaybackInfoRequest,
    parseJsonRecord,
    readRequestHeaders,
    type CapturedCapabilitiesPayload,
    type CapturedPlaybackInfoRequest,
    type RecordedFetchCall
} from './receiverTestHelpers';

describe('createReceiver playback, queue, bitrate, and live stream integration', () => {
    let createWebSocket: (url: string) => WebSocketLike;
    let now: number;
    let receiver: ReceiverController;
    let recordedCalls: RecordedFetchCall[];
    let runtime: FakeCastRuntime;
    let sockets: FakeWebSocket[];

    beforeEach(() => {
        ({ createWebSocket, now, recordedCalls, runtime, sockets } =
            createReceiverTestHarness());
    });

    afterEach(() => {
        receiver.dispose();
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    test('cross-server reauthentication releases playback only through the previous server', async () => {
        const fetchFn = vi.fn((url: string, init?: RequestInit) => {
            recordedCalls.push({
                headers: readRequestHeaders(init),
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
                                Id: 'src-old',
                                LiveStreamId: 'live-old',
                                SupportsTranscoding: true,
                                TranscodingContainer: 'mp4',
                                TranscodingSubProtocol: 'hls',
                                TranscodingUrl: '/videos/movie-a/main.m3u8'
                            }
                        ],
                        PlaySessionId: 'session-old'
                    })
                );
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
            accessToken: 'token-a',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [MOVIE_A] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();
        expect(runtime.loadSpecs).toHaveLength(1);

        recordedCalls = [];
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-b',
            command: 'Identify',
            maxBitrate: 20_000_000,
            options: {},
            serverAddress: 'https://jellyfin-b.example'
        });
        await flushAsync();

        for (const path of [
            '/Playing/Stopped',
            '/ActiveEncodings',
            '/LiveStreams/Close'
        ]) {
            const matched = recordedCalls.filter((call) =>
                call.url.includes(path)
            );

            expect(matched).toHaveLength(1);
            expect(matched[0]?.url).toMatch(/^https:\/\/jellyfin\.example\//u);
            expect(
                Object.values(matched[0]?.headers ?? {}).join(' ')
            ).toContain('token-a');
        }

        expect(
            recordedCalls.some((call) =>
                call.url.startsWith(
                    'https://jellyfin-b.example/DisplayPreferences/'
                )
            )
        ).toBe(true);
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
                headers: readRequestHeaders(init),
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
        expect(lastItem(runtime.appliedTextTracks)?.trackIndex).toBe(2);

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
                    m.message.message === 'LOAD_FAILED: CAF load rejected'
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
        expect(lastItem(runtime.sentMessages)?.message).toStrictEqual({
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
                const parsed = parseCapturedPlaybackInfoRequest(init?.body);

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
        const capabilitiesBodies: CapturedCapabilitiesPayload[] = [];

        const fetchFn = vi.fn((url: string, init?: RequestInit) => {
            if (url.includes('/Sessions/Capabilities/Full')) {
                capabilitiesBodies.push(
                    parseCapturedCapabilitiesPayload(init?.body)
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
                headers: readRequestHeaders(init),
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
            readonly keepalive?: boolean | undefined;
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

    test('applies PLAYBACK_RATE via interceptor, command, and CAF rate change while reporting PlaybackRate and forwarding subtitle language', async () => {
        const progressBodies: Record<string, unknown>[] = [];
        const fetchFn = vi.fn((url: string, init?: RequestInit) => {
            if (url.includes('/Sessions/Playing/Progress')) {
                progressBodies.push(parseJsonRecord(init?.body));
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

        expect(lastItem(runtime.appliedTextTracks)?.trackIndex).toBe(2);
        expect(lastItem(runtime.appliedTextTracks)?.language).toBe('eng');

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
        expect(
            readOwnProperty(lastItem(progressBodies) ?? {}, 'PlaybackRate')
        ).toBe(1.75);
        expect(lastItem(runtime.sentMessages)?.message).toMatchObject({
            data: {
                PlayState: {
                    PlaybackRate: 1.75
                }
            },
            type: 'playstatechange'
        });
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
        const playbackReqs: CapturedPlaybackInfoRequest[] = [];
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
                const req = parseCapturedPlaybackInfoRequest(init?.body);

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
        expect(lastItem(runtime.seekCalls)).toBe(60);

        runtime.currentTimeSec = 70;
        runtime.receiveCustomMessage(TINKERNORTH_CUSTOM_NAMESPACE, {
            command: 'PreviousChapter'
        });
        expect(lastItem(runtime.seekCalls)).toBe(60);

        runtime.currentTimeSec = 61;
        runtime.receiveCustomMessage(TINKERNORTH_CUSTOM_NAMESPACE, {
            command: 'PreviousChapter'
        });
        expect(lastItem(runtime.seekCalls)).toBe(0);

        runtime.currentTimeSec = 105;
        runtime.receiveCustomMessage(TINKERNORTH_CUSTOM_NAMESPACE, {
            command: 'SkipSegment'
        });
        expect(lastItem(runtime.seekCalls)).toBe(119.5);

        runtime.currentTimeSec = 42;
        runtime.receiveCustomMessage(TINKERNORTH_CUSTOM_NAMESPACE, {
            command: 'SetMediaSourceId',
            mediaSourceId: 'src-1080p'
        });
        await flushAsync();
        expect(lastItem(playbackReqs)?.MediaSourceId).toBe('src-1080p');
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
        expect(lastItem(runtime.loadSpecs)?.customData.itemId).toBe(
            'song-gap-2'
        );
    });

    test('loads resumed fMP4 HLS directly on castRuntime without pre-warm segment fetches and includes WebSocket identity params', async () => {
        const requestedUrls: string[] = [];
        const fetchFn = vi.fn((url: string) => {
            requestedUrls.push(url);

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
                                    '/videos/movie-a/master.m3u8?PlaySessionId=ps-direct-hls'
                            }
                        ],
                        PlaySessionId: 'ps-direct-hls'
                    })
                );
            }

            return Promise.resolve(jsonOk({}));
        });

        receiver = createReceiver({
            castRuntime: runtime,
            clientVersion: '4.5.2',
            createWebSocket,
            fetchFn,
            nowMs: () => now,
            renderer: createDomRenderer(document, true)
        });
        receiver.start();
        runtime.emitReady();

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-direct-hls',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: {
                items: [MOVIE_A],
                startPositionTicks: 10_060_000_000
            },
            receiverName: 'Living Room TV',
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        // Shaka drives HLS segment fetches directly without any receiver-side playlist or segment pre-warm
        expect(
            requestedUrls.some(
                (url) => url.includes('.m3u8') || url.includes('.mp4')
            )
        ).toBe(false);
        expect(runtime.loadSpecs).toHaveLength(1);
        expect(runtime.loadSpecs[0]?.contentId).toBe(
            'https://jellyfin.example/videos/movie-a/master.m3u8?PlaySessionId=ps-direct-hls'
        );
        expect(runtime.loadSpecs[0]?.currentTime).toBe(1006);
        expect(document.body.className).toBe('playback');

        // Verify WebSocket URL carries ApiKey, deviceId, client, %20-encoded device, and version
        expect(sockets).toHaveLength(1);
        expect(sockets[0]?.url).toBe(
            'wss://jellyfin.example/socket?ApiKey=tok-direct-hls&deviceId=TGl2aW5nIFJvb20gVFY%3D&client=Chromecast&device=Living%20Room%20TV&version=4.5.2'
        );
    });

    test('overlaps DisplayPreferences with getItem and bitrate probing on cold start while applying saved capability and bitrate overrides', async () => {
        runtime.rawCaps = {
            displaySupported: true,
            dolbyAtmosSupported: true,
            dvSupported: true,
            hdrSupported: true,
            hiResAudioSupported: true
        };
        runtime.canDisplayType = (
            mimeType: string,
            codec?: string
        ): boolean => {
            const codecName = codec ?? '';

            if (mimeType === 'audio/mp4') {
                return codecName === 'ec-3' || codecName === 'ac-3';
            }

            return (
                mimeType === 'video/mp4' &&
                (codecName.startsWith('hev1') || codecName.startsWith('avc1'))
            );
        };

        let resolvePrefs: ((response: Response) => void) | undefined;
        const requestedUrls: string[] = [];
        const playbackRequests: CapturedPlaybackInfoRequest[] = [];

        const fetchFn = vi.fn((url: string, init?: RequestInit) => {
            requestedUrls.push(url);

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
                    parseCapturedPlaybackInfoRequest(init?.body)
                );

                return Promise.resolve(
                    jsonOk({
                        MediaSources: [
                            {
                                Container: 'mp4',
                                Id: 'src-cold-start',
                                Protocol: 'Http',
                                SupportsDirectPlay: true
                            }
                        ],
                        PlaySessionId: 'ps-cold-start'
                    })
                );
            }

            return Promise.resolve(jsonOk({}));
        });

        receiver = createReceiver({
            castRuntime: runtime,
            clientVersion: '4.5.3',
            createWebSocket,
            fetchFn,
            nowMs: () => now,
            renderer: createDomRenderer(document, true)
        });
        receiver.start();
        runtime.emitReady();

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-parallel',
            command: 'PlayNow',
            options: { items: [MOVIE_A] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        // getItem and BitrateTest overlap concurrently while DisplayPreferences is still in flight
        expect(
            requestedUrls.some((url) => url.includes('/DisplayPreferences/'))
        ).toBe(true);
        expect(
            requestedUrls.some((url) => url.endsWith('/Items/movie-a'))
        ).toBe(true);
        expect(
            requestedUrls.some((url) => url.includes('/Playback/BitrateTest'))
        ).toBe(true);
        expect(playbackRequests).toHaveLength(0);

        resolvePrefs?.(
            jsonOk({
                CustomPrefs: {
                    disableHevc: 'true',
                    maxBitrateCap: '12000000'
                }
            })
        );
        await flushAsync();

        expect(playbackRequests).toHaveLength(1);
        expect(playbackRequests[0]?.MaxStreamingBitrate).toBe(12_000_000);
        expect(
            playbackRequests[0]?.DeviceProfile?.CodecProfiles.some(
                (cp) => cp.Type === 'Video' && cp.Codec === 'hevc'
            )
        ).toBe(false);
        expect(document.body.className).toBe('playback');
    });

    test('does not block cold start on slow BitrateTest when DisplayPreferences sets maxBitrateCap, clamps late bandwidth hint, and re-probes when cap is cleared via ReloadPreferences', async () => {
        let resolvePrefs: ((response: Response) => void) | undefined;
        let resolveBitrateTest: ((response: Response) => void) | undefined;
        let bitrateTestCalls = 0;
        const playbackRequests: CapturedPlaybackInfoRequest[] = [];

        const fetchFn = vi.fn((url: string, init?: RequestInit) => {
            if (url.includes('/DisplayPreferences/')) {
                return new Promise<Response>((resolve) => {
                    resolvePrefs = resolve;
                });
            }

            if (url.includes('/Playback/BitrateTest')) {
                bitrateTestCalls += 1;

                if (bitrateTestCalls === 1) {
                    return new Promise<Response>((resolve) => {
                        resolveBitrateTest = resolve;
                    });
                }

                return Promise.resolve(new Response(new Uint8Array(1_000_000)));
            }

            if (url.endsWith('/Items/movie-a')) {
                return Promise.resolve(jsonOk(MOVIE_A));
            }

            if (url.endsWith('/Items/movie-b')) {
                return Promise.resolve(jsonOk(MOVIE_B));
            }

            if (url.includes('/PlaybackInfo')) {
                playbackRequests.push(
                    parseCapturedPlaybackInfoRequest(init?.body)
                );

                return Promise.resolve(
                    jsonOk({
                        MediaSources: [
                            {
                                Container: 'mp4',
                                Id: `src-cap-${playbackRequests.length}`,
                                Protocol: 'Http',
                                SupportsDirectPlay: true
                            }
                        ],
                        PlaySessionId: `ps-cap-${playbackRequests.length}`
                    })
                );
            }

            return Promise.resolve(jsonOk({}));
        });

        receiver = createReceiver({
            castRuntime: runtime,
            clientVersion: '4.5.3',
            createWebSocket,
            fetchFn,
            nowMs: () => now,
            renderer: createDomRenderer(document, true)
        });
        receiver.start();
        runtime.emitReady();

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-cap-hint',
            command: 'PlayNow',
            options: { items: [MOVIE_A] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        // DisplayPreferences arrives with 12 Mbps cap while BitrateTest is still hanging!
        resolvePrefs?.(
            jsonOk({
                CustomPrefs: {
                    maxBitrateCap: '12000000'
                }
            })
        );
        await flushAsync();

        // Playback starts IMMEDIATELY without waiting for the hanging BitrateTest
        expect(playbackRequests).toHaveLength(1);
        expect(playbackRequests[0]?.MaxStreamingBitrate).toBe(12_000_000);
        expect(document.body.className).toBe('playback');

        // Late BitrateTest resolves at high speed (> 12 Mbps) -> streamingBandwidthHintBps stays clamped to active 12 Mbps cap
        resolveBitrateTest?.(new Response(new Uint8Array(1_000_000)));
        await flushAsync();
        expect(runtime.streamingBandwidthHintBps).toBe(12_000_000);

        // User clears maxBitrateCap back to Auto via ReloadPreferences and immediately switches to MOVIE_B
        runtime.receiveCustomMessage(TINKERNORTH_CUSTOM_NAMESPACE, {
            command: 'ReloadPreferences'
        });
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-cap-hint',
            command: 'PlayNow',
            options: { items: [MOVIE_B] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();

        resolvePrefs?.(
            jsonOk({
                CustomPrefs: {
                    maxBitrateCap: ''
                }
            })
        );
        await flushAsync();

        expect(playbackRequests).toHaveLength(2);
        expect(playbackRequests[1]?.MaxStreamingBitrate).toBeGreaterThan(
            12_000_000
        );
        expect(runtime.streamingBandwidthHintBps).toBeGreaterThan(12_000_000);
    });
});
