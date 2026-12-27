// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
    LEGACY_CONNECTSDK_NAMESPACE,
    TINKERNORTH_CUSTOM_NAMESPACE
} from '../../cast/connectSdkAdapter';
import { BREADCRUMBS_STORAGE_KEY } from '../../domain/breadcrumbs';
import { reduceReceiver } from '../../domain/reducer';
import type { ReceiverEffect } from '../../domain/state';
import type { PlaybackInfoResponse } from '../../jellyfin/types';
import type { WebSocketLike } from '../../jellyfin/websocket';
import { FakeCastRuntime } from '../../test/fakeCastRuntime';
import type { FakeWebSocket } from '../../test/fakeWebSocket';
import { createDomRenderer } from '../../ui/renderer';
import { formatLoadMediaErrorCode } from '../effectExecutor';
import { createReceiver, type ReceiverController } from '../receiver';
import { ReceiverTimerManager } from '../receiverTimers';
import {
    createReceiverTestHarness,
    flushAsync,
    jsonOk,
    lastItem,
    MOVIE_A,
    MOVIE_B,
    parseCapturedPlaybackInfoRequest,
    parseJsonRecord,
    readRequestHeaders,
    type CapturedPlaybackInfoRequest,
    type RecordedFetchCall
} from './receiverTestHelpers';

describe('createReceiver lifecycle, boot, shutdown, and fencing integration', () => {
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
                headers: readRequestHeaders(init),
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
                headers: readRequestHeaders(init),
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

        const reports = (): number =>
            fetchFn.mock.calls.filter(([url]) =>
                url.includes('/Sessions/Capabilities/Full')
            ).length;

        expect(reports()).toBe(1);
        expect(runtime.streamingBandwidthHintBps).toBe(20_000_000);

        const sentBeforeDispose = runtime.sentMessages.length;

        receiver.dispose();
        now += 2_500;
        resolveProbe?.(new Response(new ArrayBuffer(500_000)));
        rejectLoad?.(new Error('aborted load'));
        await flushAsync();

        expect(runtime.sentMessages).toHaveLength(sentBeforeDispose);
        expect(reports()).toBe(1);
    });

    test('throttles server progress POSTs while still broadcasting sender playbackprogress on rapid TIME_UPDATE ticks', async () => {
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

    test('refreshes HDMI capabilities on CAF READY and waits for in-flight DisplayPreferences before first PlaybackInfo', async () => {
        runtime.rawCaps = {
            displaySupported: false,
            dolbyAtmosSupported: false,
            dvSupported: false,
            hdrSupported: false,
            hiResAudioSupported: false
        };

        let resolvePrefs: ((response: Response) => void) | undefined;
        const playbackRequests: CapturedPlaybackInfoRequest[] = [];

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

        // First PlayNow overlaps getItem + BitrateTest with in-flight DisplayPreferences, holding PlaybackInfo
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-ready',
            command: 'PlayNow',
            options: { items: [MOVIE_A] },
            serverAddress: 'https://jellyfin.example'
        });
        await flushAsync();
        expect(playbackRequests).toHaveLength(0);
        expect(
            fetchFn.mock.calls.some(([u]) => u.endsWith('/Items/movie-a'))
        ).toBe(true);
        expect(
            fetchFn.mock.calls.some(([u]) =>
                u.includes('/Playback/BitrateTest')
            )
        ).toBe(true);

        // Aborting first PlayNow with Stop while preferences are still in flight never calls PlaybackInfo
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-cap-2',
            command: 'Stop',
            options: {},
            serverAddress: 'https://jellyfin-b.example'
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

        const hlsFmp4 = firstRequest?.DeviceProfile?.TranscodingProfiles.filter(
            (p) =>
                p.Type === 'Video' &&
                p.Protocol === 'hls' &&
                p.Container === 'mp4'
        );

        expect(hlsFmp4).toMatchObject([
            { AudioCodec: 'eac3,ac3,aac', VideoCodec: 'hevc' },
            { AudioCodec: 'eac3,ac3,aac', VideoCodec: 'h264' }
        ]);

        const hevcHdr = firstRequest?.DeviceProfile?.CodecProfiles.some(
            (cp) =>
                cp.Type === 'Video' &&
                cp.Codec === 'hevc' &&
                cp.Conditions?.some(
                    (c) =>
                        c.Property === 'VideoRangeType' &&
                        c.Value?.includes('HDR10') === true
                ) === true
        );

        expect(hevcHdr).toBe(true);
    });

    test('transfers full Cast session state via STREAM_TRANSFER and resumes seamlessly on a fresh receiver', async () => {
        const recordedPlaybackReqs: CapturedPlaybackInfoRequest[] = [];
        const fetchFn = vi.fn((url: string, init?: RequestInit) => {
            if (url.endsWith('/Items/movie-a')) {
                return Promise.resolve(jsonOk(MOVIE_A));
            }

            if (url.endsWith('/Items/movie-b')) {
                return Promise.resolve(jsonOk(MOVIE_B));
            }

            if (url.includes('/PlaybackInfo')) {
                recordedPlaybackReqs.push(
                    parseCapturedPlaybackInfoRequest(init?.body)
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
        expect(
            transfer !== null ? runtime2.invokeResumeSession(transfer) : false
        ).toBe(true);
        await flushAsync();

        expect(receiver2.getState().auth?.accessToken).toBe('token-transfer-1');
        expect(receiver2.getState().queue.currentIndex).toBe(1);
        expect(receiver2.getState().repeatMode).toBe('RepeatAll');
        expect(receiver2.getState().playbackRate).toBe(1.5);
        expect(receiver2.getState().preferences.autoSkipRecap).toBe(true);
        expect(lastItem(recordedPlaybackReqs)?.StartTimeTicks).toBe(
            450_000_000
        );
        expect(runtime2.loadSpecs[0]?.customData.itemId).toBe('movie-b');
        expect(runtime2.loadSpecs[0]?.playbackRate).toBe(1.5);
        expect(runtime2.playbackRate).toBe(1.5);
        expect(sockets).toHaveLength(2);

        receiver2.dispose();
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
                progressBodies.push(parseJsonRecord(init?.body));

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

    test('P0 #1: drains synchronous re-entrant dispatches strictly in FIFO order after active effects finish and clears queue on mid-dispatch disposal', () => {
        const trace: string[] = [];
        const fetchFn = vi.fn(() => Promise.resolve(jsonOk({})));

        vi.spyOn(runtime, 'setApplicationState').mockImplementation(
            (statusText) => {
                trace.push(`appState:${statusText}`);
            }
        );

        receiver = createReceiver({
            castRuntime: runtime,
            clientVersion: '5.0.0',
            createWebSocket,
            fetchFn,
            nowMs: () => now,
            reduce: (currentState, event, timestampMs) => {
                trace.push(`reduce:${event.type}`);

                const base = reduceReceiver(currentState, event, timestampMs);

                if (event.type === 'Authenticate') {
                    const extraEffect: ReceiverEffect = Object.freeze({
                        statusText: 'AfterReportEffect',
                        type: 'SetApplicationState'
                    });

                    return Object.freeze({
                        effects: Object.freeze([...base.effects, extraEffect]),
                        state: base.state
                    });
                }

                return base;
            },
            renderer: createDomRenderer(document, true)
        });
        receiver.start();

        trace.length = 0;
        receiver.dispatch({
            auth: {
                accessToken: 'tok-fifo',
                clientVersion: '5.0.0',
                deviceId: 'dev-fifo',
                deviceName: 'Living Room',
                serverAddress: 'https://jellyfin.example'
            },
            type: 'Authenticate'
        });

        // ReportCapabilities synchronously calls dispatch(BootStageChanged), which MUST be queued
        // until AFTER SetApplicationState('AfterReportEffect') runs in the outer Authenticate pass.
        const appStateIdx = trace.indexOf('appState:AfterReportEffect');
        const bootStageIdx = trace.indexOf('reduce:BootStageChanged');

        expect(appStateIdx).toBeGreaterThan(-1);
        expect(bootStageIdx).toBeGreaterThan(appStateIdx);

        // Branded-mode StartBackdropRotation synchronously enqueues WaitingBackdropLoaded in FIFO order
        trace.length = 0;
        receiver.dispatch({
            patch: { ambientFeedSource: 'branded' },
            type: 'UpdatePreferencesRequested'
        });
        expect(trace).toContain('reduce:UpdatePreferencesRequested');
        expect(trace).toContain('reduce:WaitingBackdropLoaded');
        expect(trace.indexOf('reduce:WaitingBackdropLoaded')).toBeGreaterThan(
            trace.indexOf('reduce:UpdatePreferencesRequested')
        );

        // Mid-dispatch disposal (simulated via ShutdownRequested triggering side-effect disposal) stops draining remaining queued events
        let secondReceiver: ReceiverController | null = null;
        const disposedTrace: string[] = [];

        secondReceiver = createReceiver({
            castRuntime: new FakeCastRuntime(),
            clientVersion: '5.0.0',
            createWebSocket,
            fetchFn,
            nowMs: () => now,
            reduce: (currentState, event, timestampMs) => {
                disposedTrace.push(event.type);

                if (event.type === 'ToggleStatsRequested') {
                    secondReceiver?.dispatch({ type: 'NextTrackRequested' });
                    secondReceiver?.dispose();
                }

                return reduceReceiver(currentState, event, timestampMs);
            },
            renderer: createDomRenderer(document, true)
        });
        secondReceiver.dispatch({ type: 'ToggleStatsRequested' });
        expect(disposedTrace).toStrictEqual(['ToggleStatsRequested']);
    });

    test('P0 #2: preserves JellyfinClient, auth provider, and 5-minute backdrop pool across structurally identical Authenticate payloads while rebuilding on credential changes', async () => {
        vi.useFakeTimers();

        let resumeFetchCount = 0;
        const fetchFn = vi.fn((url: string) => {
            if (url.includes('/UserItems/Resume')) {
                resumeFetchCount += 1;

                return Promise.resolve(
                    jsonOk({
                        Items: [
                            {
                                BackdropImageTags: ['bd-a'],
                                Id: 'resume-a',
                                Name: 'Resume A',
                                Type: 'Movie'
                            },
                            {
                                BackdropImageTags: ['bd-b'],
                                Id: 'resume-b',
                                Name: 'Resume B',
                                Type: 'Movie'
                            }
                        ]
                    })
                );
            }

            return Promise.resolve(jsonOk({}));
        });
        const setAuthSpy = vi.spyOn(runtime, 'setAuthHeaderProvider');
        const baseRenderer = createDomRenderer(document, true);

        receiver = createReceiver({
            castRuntime: runtime,
            clientVersion: '5.0.0',
            createWebSocket,
            fetchFn,
            nowMs: () => now,
            renderer: {
                ...baseRenderer,
                preloadImage: (url) => Promise.resolve(url)
            }
        });
        receiver.start();

        // First Authenticate establishes JellyfinClient + auth header provider + waiting backdrop pool
        receiver.dispatch({
            auth: Object.freeze({
                accessToken: 'tok-same',
                clientVersion: '5.0.0',
                deviceId: 'dev-same',
                deviceName: 'Cast TV',
                serverAddress: 'https://jellyfin.example'
            }),
            type: 'Authenticate'
        });
        await vi.advanceTimersByTimeAsync(0);
        expect(setAuthSpy).toHaveBeenCalledTimes(1);

        const resumeFetchesAfterFirstAuth = resumeFetchCount;

        expect(resumeFetchesAfterFirstAuth).toBeGreaterThan(0);

        // Second Authenticate with a fresh object having identical field values must NOT rebuild JellyfinClient or bust backdrop pool
        receiver.dispatch({
            auth: Object.freeze({
                accessToken: 'tok-same',
                clientVersion: '5.0.0',
                deviceId: 'dev-same',
                deviceName: 'Cast TV',
                serverAddress: 'https://jellyfin.example'
            }),
            type: 'Authenticate'
        });
        now += 30_000;
        await vi.advanceTimersByTimeAsync(30_000);
        expect(setAuthSpy).toHaveBeenCalledTimes(1);
        expect(resumeFetchCount).toBe(resumeFetchesAfterFirstAuth);

        // Changing accessToken rebuilds JellyfinClient and updates the Cast auth header provider
        receiver.dispatch({
            auth: Object.freeze({
                accessToken: 'tok-rotated',
                clientVersion: '5.0.0',
                deviceId: 'dev-same',
                deviceName: 'Cast TV',
                serverAddress: 'https://jellyfin.example'
            }),
            type: 'Authenticate'
        });
        await vi.advanceTimersByTimeAsync(0);
        expect(setAuthSpy).toHaveBeenCalledTimes(2);
        expect(
            runtime
                .getAuthHeaderProvider()
                ?.getAuthorizationHeader('https://jellyfin.example/Items')
        ).toContain('Token="tok-rotated"');
    });

    test('P0 #3: aborts and generation-fences PlayNext/PlayLast queue item resolutions and superseded ReportCapabilities requests', async () => {
        const playlistSignals: (AbortSignal | null | undefined)[] = [];
        const resolvePlaylists: ((res: Response) => void)[] = [];
        const capabilitiesSignals: (AbortSignal | null | undefined)[] = [];
        const resolveCapabilities: ((res: Response) => void)[] = [];

        const fetchFn = vi.fn((url: string, init?: RequestInit) => {
            if (url.includes('/Playback/BitrateTest')) {
                return Promise.resolve(new Response(new Uint8Array(100_000)));
            }

            if (url.includes('/Sessions/Capabilities/Full')) {
                capabilitiesSignals.push(init?.signal);

                return new Promise<Response>((resolve) => {
                    resolveCapabilities.push(resolve);
                });
            }

            if (url.includes('ParentId=pl-')) {
                playlistSignals.push(init?.signal);

                return new Promise<Response>((resolve) => {
                    resolvePlaylists.push(resolve);
                });
            }

            if (url.endsWith('/Items/movie-a')) {
                return Promise.resolve(jsonOk(MOVIE_A));
            }

            if (url.endsWith('/Items/movie-b')) {
                return Promise.resolve(jsonOk(MOVIE_B));
            }

            if (url.includes('/PlaybackInfo')) {
                return Promise.resolve(
                    jsonOk({
                        MediaSources: [
                            {
                                Container: 'mp4',
                                Id: 'src-fence',
                                Protocol: 'Http',
                                SupportsDirectPlay: true
                            }
                        ],
                        PlaySessionId: 'ps-fence'
                    })
                );
            }

            return Promise.resolve(jsonOk({}));
        });

        runtime.autoEmitOnLoad = true;
        receiver = createReceiver({
            castRuntime: runtime,
            clientVersion: '5.0.0',
            createWebSocket,
            fetchFn,
            nowMs: () => now,
            renderer: createDomRenderer(document, true)
        });
        receiver.start();

        // 1. Superseded Authenticate aborts prior ReportCapabilities without prematurely marking bootStage ready
        receiver.dispatch({
            auth: {
                accessToken: 'tok-cap-1',
                clientVersion: '5.0.0',
                deviceId: 'dev-1',
                deviceName: 'Cast',
                serverAddress: 'https://jellyfin-a.example'
            },
            type: 'Authenticate'
        });
        await flushAsync();
        expect(capabilitiesSignals).toHaveLength(1);
        expect(capabilitiesSignals[0]?.aborted).toBe(false);
        expect(receiver.getState().bootStage).toBe('contacting_jellyfin');

        receiver.dispatch({
            auth: {
                accessToken: 'tok-cap-2',
                clientVersion: '5.0.0',
                deviceId: 'dev-1',
                deviceName: 'Cast',
                serverAddress: 'https://jellyfin-b.example'
            },
            type: 'Authenticate'
        });
        await flushAsync();
        expect(capabilitiesSignals[0]?.aborted).toBe(true);
        expect(capabilitiesSignals).toHaveLength(2);

        // Resolving stale first capability post must NOT flip bootStage to ready
        resolveCapabilities[0]?.(jsonOk({}));
        await flushAsync();
        expect(receiver.getState().bootStage).toBe('contacting_jellyfin');

        // Resolving current second capability post transitions bootStage to ready
        resolveCapabilities[1]?.(jsonOk({}));
        await flushAsync();
        expect(receiver.getState().bootStage).toBe('ready');

        // 2. Start playing Movie A, then queue a Playlist via PlayNext and hit Stop -> aborts PlayNext & rejects stale items
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-cap-2',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [MOVIE_A] },
            serverAddress: 'https://jellyfin-b.example'
        });
        await flushAsync();
        expect(receiver.getState().phase).toBe('playing');

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-cap-2',
            command: 'PlayNext',
            options: { items: [{ Id: 'pl-stop', Type: 'Playlist' }] },
            serverAddress: 'https://jellyfin-b.example'
        });
        await flushAsync();
        expect(playlistSignals).toHaveLength(1);
        expect(playlistSignals[0]?.aborted).toBe(false);

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-cap-2',
            command: 'Stop',
            options: {},
            serverAddress: 'https://jellyfin-b.example'
        });
        expect(playlistSignals[0]?.aborted).toBe(true);
        resolvePlaylists[0]?.(jsonOk({ Items: [MOVIE_B] }));
        await flushAsync();
        expect(receiver.getState().queue.items).toHaveLength(0);

        // 3. PlayLast while playing Movie A is fenced out when a new PlayNow(Movie B) advances loadGeneration
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-cap-2',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [MOVIE_A] },
            serverAddress: 'https://jellyfin-b.example'
        });
        await flushAsync();

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-cap-2',
            command: 'PlayLast',
            options: { items: [{ Id: 'pl-gen', Type: 'Playlist' }] },
            serverAddress: 'https://jellyfin-b.example'
        });
        await flushAsync();
        expect(playlistSignals).toHaveLength(2);

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-cap-2',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [MOVIE_B] },
            serverAddress: 'https://jellyfin-b.example'
        });
        await flushAsync();

        // Stale PlayLast resolves after PlayNow(B) changed loadGeneration -> must be ignored
        resolvePlaylists[1]?.(
            jsonOk({ Items: [{ Id: 'stale-item', Type: 'Movie' }] })
        );
        await flushAsync();
        expect(receiver.getState().queue.items.map((i) => i.Id)).toStrictEqual([
            'movie-b'
        ]);

        // 4. PlayNow deferred playlist resolving after Stop/abort is ignored cleanly
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-cap-2',
            command: 'PlayNow',
            maxBitrate: 20_000_000,
            options: { items: [{ Id: 'pl-playnow-abort', Type: 'Playlist' }] },
            serverAddress: 'https://jellyfin-b.example'
        });
        await flushAsync();
        expect(playlistSignals).toHaveLength(3);
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-cap-2',
            command: 'Stop',
            options: {},
            serverAddress: 'https://jellyfin-b.example'
        });
        expect(playlistSignals[2]?.aborted).toBe(true);
        resolvePlaylists[2]?.(jsonOk({ Items: [MOVIE_A] }));
        await flushAsync();
        expect(receiver.getState().phase).toBe('idle');

        // 5. PlayLast in-flight during dispose() is aborted cleanly
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'tok-cap-2',
            command: 'PlayLast',
            options: { items: [{ Id: 'pl-dispose', Type: 'Playlist' }] },
            serverAddress: 'https://jellyfin-b.example'
        });
        await flushAsync();
        expect(playlistSignals).toHaveLength(4);
        expect(playlistSignals[3]?.aborted).toBe(false);

        receiver.dispose();
        expect(playlistSignals[3]?.aborted).toBe(true);
    });

    test('P1 #6 & P1 #7: preserves real LoadMediaOnPlayer diagnostics and supports injected breadcrumbStorage overrides', async () => {
        const customNameErr = new Error('   ');

        customNameErr.name = 'MediaLoadError';
        expect(formatLoadMediaErrorCode(new Error('Shaka error 3016'))).toBe(
            'LOAD_FAILED: Shaka error 3016'
        );
        expect(formatLoadMediaErrorCode(customNameErr)).toBe(
            'LOAD_FAILED: MediaLoadError'
        );
        expect(formatLoadMediaErrorCode(new Error('   '))).toBe('LOAD_FAILED');
        expect(formatLoadMediaErrorCode('  CODEC_UNSUPPORTED \n ')).toBe(
            'LOAD_FAILED: CODEC_UNSUPPORTED'
        );
        expect(formatLoadMediaErrorCode('   ')).toBe('LOAD_FAILED');
        expect(formatLoadMediaErrorCode({ detailedErrorCode: 905 })).toBe(
            'LOAD_FAILED: 905'
        );
        expect(formatLoadMediaErrorCode({ code: 'LOAD_CANCELLED' })).toBe(
            'LOAD_FAILED: LOAD_CANCELLED'
        );
        expect(formatLoadMediaErrorCode({ reason: 'NETWORK_LOST' })).toBe(
            'LOAD_FAILED: NETWORK_LOST'
        );
        expect(formatLoadMediaErrorCode({ message: 'bad manifest' })).toBe(
            'LOAD_FAILED: bad manifest'
        );
        expect(formatLoadMediaErrorCode({ message: '   ' })).toBe(
            'LOAD_FAILED'
        );
        expect(formatLoadMediaErrorCode({})).toBe('LOAD_FAILED');
        expect(formatLoadMediaErrorCode(null)).toBe('LOAD_FAILED');

        // Edge-case guards: malformed WebSocket frames (missing Name/Command, fractional integer arg) and unauthenticated paused heartbeat
        const ws = lastItem(sockets);

        // Ensure a receiver with WebSocket is active to test wsCommandRouter guards
        const stored = new Map<string, string>([
            [
                BREADCRUMBS_STORAGE_KEY,
                JSON.stringify([
                    { detail: 'injected', kind: 'boot', timestampMs: 2_000 }
                ])
            ]
        ]);
        const customPrimary = {
            getItem: (key: string): string | null => stored.get(key) ?? null,
            setItem: (key: string, value: string): void => {
                stored.set(key, value);
            }
        };

        localStorage.clear();
        sessionStorage.clear();

        receiver = createReceiver({
            breadcrumbStorage: customPrimary,
            castRuntime: runtime,
            clientVersion: '5.0.0',
            createWebSocket,
            fallbackBreadcrumbStorage: null,
            fetchFn: vi.fn(() => Promise.resolve(jsonOk({}))),
            nowMs: () => now,
            renderer: createDomRenderer(document, true)
        });
        expect(receiver.getState().breadcrumbs).toStrictEqual([
            { detail: 'injected', kind: 'boot', timestampMs: 2_000 }
        ]);
        receiver.dispatch({
            attempt: 1,
            status: 'reconnecting',
            type: 'WebSocketStatusChanged'
        });
        expect(stored.get(BREADCRUMBS_STORAGE_KEY)).toContain('"kind":"ws"');
        expect(localStorage.getItem(BREADCRUMBS_STORAGE_KEY)).toBeNull();

        receiver.dispatch({
            auth: {
                accessToken: 'tok-ws-edge',
                clientVersion: '5.0.0',
                deviceId: 'dev-ws-edge',
                deviceName: 'Cast',
                serverAddress: 'https://jellyfin.example'
            },
            type: 'Authenticate'
        });

        const activeWs = lastItem(sockets);

        expect(activeWs).not.toBe(ws);
        activeWs?.emitJsonMessage({ Data: {}, MessageType: 'GeneralCommand' });
        activeWs?.emitJsonMessage({
            Data: {
                Arguments: {
                    String: JSON.stringify({
                        minutes: 12.5,
                        mode: 'minutes',
                        tinkernorth: 'SetSleepTimer'
                    })
                },
                Name: 'SendString'
            },
            MessageType: 'GeneralCommand'
        });
        activeWs?.emitJsonMessage({
            Data: { When: new Date(now + 1_000).toISOString() },
            MessageType: 'SyncPlayCommand'
        });

        vi.useFakeTimers();

        const timerManager = new ReceiverTimerManager({
            dispatch: vi.fn(),
            getClient: (): null => null,
            getCurrentTimeSec: (): number => 0,
            getState: (): ReturnType<ReceiverController['getState']> =>
                receiver.getState(),
            nowMs: (): number => now,
            renderCurrent: vi.fn()
        });

        timerManager.startPausedProgressTimer();
        await vi.advanceTimersByTimeAsync(60_000);
        timerManager.dispose();
    });
});
