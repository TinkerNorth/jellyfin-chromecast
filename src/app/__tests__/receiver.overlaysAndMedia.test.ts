// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
    LEGACY_CONNECTSDK_NAMESPACE,
    TINKERNORTH_CUSTOM_NAMESPACE
} from '../../cast/connectSdkAdapter';
import { formatClockTime } from '../../domain/formatting';
import type { JellyfinItem, PlaybackInfoResponse } from '../../jellyfin/types';
import type { WebSocketLike } from '../../jellyfin/websocket';
import type { FakeCastRuntime } from '../../test/fakeCastRuntime';
import { createDomRenderer } from '../../ui/renderer';
import { createReceiver, type ReceiverController } from '../receiver';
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

describe('createReceiver ambient overlays, media modes, telemetry, and Trickplay integration', () => {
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

    test('loads DisplayPreferences, shows Continue Watching backdrop and ambient clock, and applies live TinkerNorth preference updates', async () => {
        now = new Date(2026, 5, 10, 15, 45).getTime();

        const recordedPlaybackReqs: CapturedPlaybackInfoRequest[] = [];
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
                    parseCapturedPlaybackInfoRequest(init?.body)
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
        expect(lastItem(runtime.sentMessages)).toMatchObject({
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
            recordedPlaybackReqs[0]?.DeviceProfile?.SubtitleProfiles.map(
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
        expect(lastItem(runtime.seekCalls)).toBe(40);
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
        expect(lastItem(runtime.seekCalls)).toBe(70);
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
                headers: readRequestHeaders(init),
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

                    if (url !== null && url.length > 0) {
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
});
