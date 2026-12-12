// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { LEGACY_CONNECTSDK_NAMESPACE } from '../../cast/connectSdkAdapter';
import type { JellyfinItem, PlaybackInfoResponse } from '../../jellyfin/types';
import { FakeCastRuntime, mountReceiverDom } from '../../test/fakeCastRuntime';
import { createDomRenderer } from '../../ui/renderer';
import { createReceiver, type ReceiverController } from '../receiver';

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
        expect(runtime.loadSpecs[0].activeTrackIds).toStrictEqual([]);
        expect(runtime.loadSpecs[0].hlsSegmentFormat).toBe('FMP4');

        const authProvider = runtime.getAuthHeaderProvider();

        expect(
            authProvider?.getAuthorizationHeader(
                'https://jellyfin.example/videos/movie-a/main.m3u8'
            )
        ).toContain('MediaBrowser ');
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
        expect(runtime.loadSpecs[1].customData.itemId).toBe('movie-b');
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
        expect(runtime.loadSpecs[0].customData.itemId).toBe('movie-b');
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
        expect(runtime.loadSpecs[0].customData.liveStreamId).toBe('ls-1');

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
});
