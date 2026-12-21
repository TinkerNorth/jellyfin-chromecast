// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
    LEGACY_CONNECTSDK_NAMESPACE,
    TINKERNORTH_CUSTOM_NAMESPACE
} from '../../cast/connectSdkAdapter';
import { BREADCRUMBS_STORAGE_KEY } from '../../domain/breadcrumbs';
import type { JellyfinItem } from '../../jellyfin/types';
import type { WebSocketLike } from '../../jellyfin/websocket';
import { FakeCastRuntime } from '../../test/fakeCastRuntime';
import type { FakeWebSocket } from '../../test/fakeWebSocket';
import { createDomRenderer } from '../../ui/renderer';
import { createReceiver, type ReceiverController } from '../receiver';
import {
    createReceiverTestHarness,
    flushAsync,
    jsonOk,
    lastItem,
    MOVIE_A,
    parseCapturedCapabilitiesPayload,
    parseCapturedPlaybackInfoRequest,
    type CapturedCapabilitiesPayload,
    type CapturedPlaybackInfoRequest
} from './receiverTestHelpers';

describe('createReceiver audio tracks, subtitles, fonts, and offset integration', () => {
    let createWebSocket: (url: string) => WebSocketLike;
    let now: number;
    let receiver: ReceiverController;
    let runtime: FakeCastRuntime;
    let sockets: FakeWebSocket[];

    beforeEach(() => {
        ({ createWebSocket, now, runtime, sockets } =
            createReceiverTestHarness());
    });

    afterEach(() => {
        receiver.dispose();
        vi.useRealTimers();
        vi.restoreAllMocks();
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
        expect(lastItem(runtime.appliedTextTracks)?.trackIndex).toBeNull();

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

    test('switches multi-audio DirectStream tracks in-place without reload, reloads for Transcode or unavailable tracks, and supports EDIT_AUDIO_TRACKS by language', async () => {
        const playbackReqs: CapturedPlaybackInfoRequest[] = [];
        let forceTranscode = false;
        const fetchFn = vi.fn((url: string, init?: RequestInit) => {
            if (url.endsWith('/Items/movie-a')) {
                return Promise.resolve(jsonOk(MOVIE_A));
            }

            if (url.includes('/Items/movie-a/PlaybackInfo')) {
                playbackReqs.push(parseCapturedPlaybackInfoRequest(init?.body));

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

        expect(lastItem(runtime.appliedAudioTracks)).toStrictEqual({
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
        expect(lastItem(playbackReqs)?.AudioStreamIndex).toBe(2);

        const ws = sockets[0];

        ws?.emitJsonMessage({
            Data: { Arguments: { Index: 1 }, Name: 'SetAudioStreamIndex' },
            MessageType: 'GeneralCommand'
        });
        await flushAsync();
        expect(runtime.appliedAudioTracks).toHaveLength(
            appliedCountBeforeTranscodeSwitch
        );
        expect(playbackReqs).toHaveLength(reqCountBeforeTranscodeSwitch + 2);
        expect(lastItem(playbackReqs)?.AudioStreamIndex).toBe(1);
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
        const playbackReqs: CapturedPlaybackInfoRequest[] = [];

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
                const req = parseCapturedPlaybackInfoRequest(init?.body);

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
                    const clientSubsDisabled = !(
                        req.DeviceProfile?.SubtitleProfiles.some(
                            (p) => p.Format === 'pgssub'
                        ) ?? false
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

        const canvas = document.getElementById('subtitle-canvas');

        if (!(canvas instanceof HTMLCanvasElement)) {
            throw new Error('Expected subtitle canvas element');
        }

        const fillTextSpy = vi.fn();

        Object.defineProperty(canvas, 'getContext', {
            configurable: true,
            value: () => ({
                clearRect: vi.fn(),
                fillText: fillTextSpy,
                measureText: vi.fn(() => ({ width: 50 })),
                restore: vi.fn(),
                rotate: vi.fn(),
                save: vi.fn(),
                scale: vi.fn(),
                strokeText: vi.fn(),
                translate: vi.fn()
            })
        });

        runtime.rawCaps = {
            ...runtime.rawCaps,
            dvSupported: true,
            hdrSupported: true
        };
        runtime.canDisplayType = (mimeType: string, codecs?: string): boolean =>
            mimeType === 'video/mp4' &&
            (codecs === undefined ||
                codecs.length === 0 ||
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
            playbackReqs[1]?.DeviceProfile?.SubtitleProfiles.map(
                (p) => p.Format
            )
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
        const capabilityPosts: CapturedCapabilitiesPayload[] = [];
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

        const latestProfile = lastItem(capabilityPosts)?.DeviceProfile;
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
        ws?.emitJsonMessage({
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

        ws?.emitJsonMessage({
            Data: {
                Arguments: { deltaMs: '500' },
                Name: 'SetSubtitleOffset'
            },
            MessageType: 'GeneralCommand'
        });
        expect(receiver.getState().subtitleOffsetMs).toBe(-4_500);

        // Invalid / empty direct SetSubtitleOffset arguments are cleanly ignored
        ws?.emitJsonMessage({
            Data: {
                Arguments: {
                    deltaMs: Number.POSITIVE_INFINITY,
                    offsetMs: Number.NaN
                },
                Name: 'SetSubtitleOffset'
            },
            MessageType: 'GeneralCommand'
        });
        ws?.emitJsonMessage({
            Data: {
                Arguments: { deltaMs: '   ', offsetMs: 'bad' },
                Name: 'SetSubtitleOffset'
            },
            MessageType: 'GeneralCommand'
        });
        ws?.emitJsonMessage({
            Data: { Arguments: {}, Name: 'SetSubtitleOffset' },
            MessageType: 'GeneralCommand'
        });
        expect(receiver.getState().subtitleOffsetMs).toBe(-4_500);

        // SendString tunneled SetSubtitleOffset supports deltaMs, offsetMs (number & numeric string), and ignores invalid payloads
        runtime.emitTimeUpdate(12);
        ws?.emitJsonMessage({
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

        ws?.emitJsonMessage({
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

        ws?.emitJsonMessage({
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

        ws?.emitJsonMessage({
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
        ws?.emitJsonMessage({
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

        // Turning subtitles off resets subtitleOffsetMs to 0 and makes SetSubtitleOffset a clean no-op
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-sync',
            command: 'SetSubtitleStreamIndex',
            options: { index: -1 },
            serverAddress: 'https://jellyfin.example'
        });
        expect(receiver.getState().session.subtitleStreamIndex).toBe(-1);
        expect(receiver.getState().subtitleOffsetMs).toBe(0);
        runtime.receiveCustomMessage(TINKERNORTH_CUSTOM_NAMESPACE, {
            command: 'SetSubtitleOffset',
            deltaMs: 500
        });
        expect(receiver.getState().subtitleOffsetMs).toBe(0);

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
});
