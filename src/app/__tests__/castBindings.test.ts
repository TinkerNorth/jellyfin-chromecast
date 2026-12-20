import { describe, expect, test, vi } from 'vitest';
import {
    LEGACY_CONNECTSDK_NAMESPACE,
    TINKERNORTH_CUSTOM_NAMESPACE
} from '../../cast/connectSdkAdapter';
import { createQueue } from '../../domain/queue';
import {
    createInitialState,
    type ReceiverEvent,
    type ReceiverState
} from '../../domain/state';
import { FakeCastRuntime } from '../../test/fakeCastRuntime';
import { bindCastRuntime } from '../castBindings';

describe('bindCastRuntime', () => {
    test('wires system, player, interceptor, and ConnectSDK events and cleans up idempotently', () => {
        const runtime = new FakeCastRuntime();
        const events: ReceiverEvent[] = [];
        const onReady = vi.fn();
        const onShutdown = vi.fn();
        let state: ReceiverState = createInitialState();

        const unbind = bindCastRuntime({
            castRuntime: runtime,
            clientVersion: '3.1.0',
            dispatch: (event) => {
                events.push(event);
            },
            getState: () => state,
            nowMs: () => 99_000,
            onReady,
            onShutdown
        });

        runtime.emitReady();
        expect(onReady).toHaveBeenCalledTimes(1);

        runtime.currentTimeSec = 15;
        runtime.emitVolumeChanged(0.5, true);
        runtime.emitBuffering();
        runtime.emitError(true, 'RECOVERABLE_1');
        runtime.emitPaused(20);
        runtime.emitPlaying(21);
        runtime.emitRateChange(1.5, 21.5);
        runtime.emitTimeUpdate(22);
        runtime.emitMediaFinished('END_OF_STREAM', 25, 'ps-1');
        runtime.autoEmitOnLoad = true;
        void runtime.loadMedia({
            activeTrackIds: [],
            autoplay: false,
            contentId: 'https://jf.example/video.mp4',
            contentType: 'video/mp4',
            currentTime: 22,
            customData: {
                audioStreamIndex: null,
                canClientSeek: true,
                itemId: 'movie-1',
                liveStreamId: null,
                mediaSourceId: 'src-1',
                playMethod: 'DirectPlay',
                playSessionId: 'ps-1',
                runtimeTicks: 36_000_000_000,
                startPositionTicks: 0,
                subtitleStreamIndex: null
            },
            hlsSegmentFormat: null,
            metadata: {
                kind: 'movie',
                posterUrl: null,
                title: 'Movie'
            },
            streamType: 'BUFFERED',
            tracks: []
        });

        expect(events.map((e) => e.type)).toStrictEqual([
            'BootStageChanged',
            'BootStageChanged',
            'SystemVolumeChanged',
            'PlayerBuffering',
            'PlayerError',
            'PlayerPaused',
            'PlayerPlaying',
            'PlayerRateChanged',
            'PlayerTimeUpdate',
            'MediaFinished',
            'PlayerLoadComplete'
        ]);
        expect(events[0]).toStrictEqual({
            stage: 'checking_tv',
            type: 'BootStageChanged'
        });
        expect(events[1]).toStrictEqual({
            stage: 'ready',
            type: 'BootStageChanged'
        });
        expect(events[7]).toStrictEqual({
            currentMediaTimeSec: 21.5,
            playbackRate: 1.5,
            type: 'PlayerRateChanged'
        });

        expect(runtime.triggerEditTracksInterceptor([2])).toBe(false);
        expect(runtime.invokeEditAudioTracks('en')).toBe(false);
        expect(runtime.triggerSeekInterceptor(50)).toBe(false);
        expect(runtime.triggerQueueJumpInterceptor(0)).toBe(false);
        expect(runtime.triggerQueueJumpInterceptor(1)).toBe(true);
        expect(runtime.triggerQueueJumpInterceptor(-1)).toBe(true);
        runtime.triggerStopInterceptor();

        expect(events.slice(-3)).toStrictEqual([
            { type: 'NextTrackRequested' },
            { type: 'PreviousTrackRequested' },
            { fromNativeCaf: true, type: 'StopRequested' }
        ]);

        state = {
            ...state,
            session: {
                ...state.session,
                canClientSeek: true,
                itemId: 'movie-1',
                mediaSource: null,
                subtitleStreamIndex: null
            }
        };
        expect(runtime.triggerSeekInterceptor(40)).toBe(false);
        expect(events.at(-1)).toStrictEqual({
            positionSec: 40,
            type: 'NativeSeekPerformed'
        });
        expect(runtime.triggerEditTracksInterceptor([])).toBe(false);
        expect(runtime.invokeEditAudioTracks()).toBe(false);
        expect(runtime.invokeEditAudioTracks('   ')).toBe(false);
        expect(runtime.invokeEditAudioTracks('en')).toBe(false);

        state = {
            ...state,
            auth: {
                accessToken: 'token-1',
                clientVersion: '4.0.0',
                deviceId: 'dev-1',
                deviceName: 'Cast',
                serverAddress: 'https://jf.example'
            },
            session: {
                ...state.session,
                audioStreamIndex: 10,
                canClientSeek: false,
                itemId: 'movie-1',
                mediaSource: {
                    Id: 'ms-1',
                    MediaStreams: [
                        {
                            Codec: 'aac',
                            Index: 10,
                            Language: 'eng',
                            Type: 'Audio'
                        },
                        {
                            Codec: 'aac',
                            Index: 11,
                            Language: 'jpn',
                            Type: 'Audio'
                        },
                        {
                            Codec: 'aac',
                            Index: 12,
                            Language: 'en',
                            Type: 'Audio'
                        },
                        {
                            Codec: 'aac',
                            Index: 13,
                            Language: null,
                            Type: 'Audio'
                        },
                        {
                            Codec: 'aac',
                            Index: null,
                            Language: 'deu',
                            Type: 'Audio'
                        },
                        {
                            Codec: 'vtt',
                            DeliveryMethod: 'External',
                            DeliveryUrl: '/subs/2.vtt',
                            Index: 2,
                            Type: 'Subtitle'
                        },
                        {
                            DeliveryMethod: 'Encode',
                            Index: 3,
                            Type: 'Subtitle'
                        },
                        {
                            Codec: 'pgssub',
                            DeliveryMethod: 'External',
                            DeliveryUrl: '/subs/4.sup',
                            Index: 4,
                            Type: 'Subtitle'
                        },
                        {
                            Codec: 'ass',
                            DeliveryMethod: 'External',
                            DeliveryUrl: '/subs/5.ass',
                            Index: 5,
                            Type: 'Subtitle'
                        },
                        {
                            Codec: 'vtt',
                            DeliveryMethod: 'Hls',
                            Index: 6,
                            Type: 'Subtitle'
                        }
                    ]
                },
                subtitleStreamIndex: 3
            }
        };

        expect(runtime.triggerSeekInterceptor(40)).toBe(true);
        expect(events.at(-1)).toStrictEqual({
            currentMediaTimeSec: 22,
            positionTicks: 400_000_000,
            type: 'SeekRequested'
        });

        expect(runtime.triggerEditTracksInterceptor([])).toBe(true);
        expect(events.at(-1)).toStrictEqual({
            currentMediaTimeSec: 22,
            index: -1,
            type: 'SetSubtitleStreamIndexRequested'
        });

        state = {
            ...state,
            session: {
                ...state.session,
                subtitleStreamIndex: null
            }
        };
        expect(runtime.triggerEditTracksInterceptor([10, 2])).toBe(true);
        expect(events.at(-1)).toStrictEqual({
            currentMediaTimeSec: 22,
            index: 2,
            type: 'SetSubtitleStreamIndexRequested'
        });
        expect(runtime.triggerEditTracksInterceptor([10, 6])).toBe(false);
        expect(events.at(-1)).toStrictEqual({
            currentMediaTimeSec: 22,
            index: 6,
            type: 'SetSubtitleStreamIndexRequested'
        });
        expect(runtime.triggerEditTracksInterceptor([3])).toBe(true);
        expect(runtime.triggerEditTracksInterceptor([4])).toBe(true);
        expect(runtime.triggerEditTracksInterceptor([5])).toBe(true);
        expect(events.at(-1)).toStrictEqual({
            currentMediaTimeSec: 22,
            index: 5,
            type: 'SetSubtitleStreamIndexRequested'
        });

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, '{bad-json');
        expect(runtime.sentMessages.at(-1)?.message).toStrictEqual({
            message: 'Invalid JSON message payload from sender',
            type: 'error'
        });

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            command: 'PlayNow'
        });
        expect(runtime.sentMessages.at(-1)?.message.type).toBe('error');

        runtime.primarySenderId = null;
        runtime.receiveCustomMessage(
            LEGACY_CONNECTSDK_NAMESPACE,
            {
                accessToken: 'token-1',
                command: 'Pause',
                options: {},
                serverAddress: 'https://jf.example'
            },
            'sender-from-event'
        );
        expect(events.at(-2)).toMatchObject({
            auth: { deviceId: 'sender-from-event' },
            type: 'Authenticate'
        });
        expect(events.at(-1)).toStrictEqual({ type: 'PauseRequested' });

        runtime.receiveCustomMessage(TINKERNORTH_CUSTOM_NAMESPACE, {
            command: 'UpdatePreferences',
            preferences: { ambientClock24h: true, autoSkipIntro: false }
        });
        expect(events.at(-1)).toStrictEqual({
            patch: { ambientClock24h: true, autoSkipIntro: false },
            type: 'UpdatePreferencesRequested'
        });

        runtime.receiveCustomMessage(TINKERNORTH_CUSTOM_NAMESPACE, {
            command: 'SkipSegment'
        });
        expect(events.at(-1)).toStrictEqual({
            currentMediaTimeSec: 22,
            type: 'SkipActiveSegmentRequested'
        });

        runtime.receiveCustomMessage(TINKERNORTH_CUSTOM_NAMESPACE, {
            command: 'ToggleStats'
        });
        expect(events.at(-1)).toStrictEqual({ type: 'ToggleStatsRequested' });

        runtime.receiveCustomMessage(TINKERNORTH_CUSTOM_NAMESPACE, '{bad-json');
        expect(runtime.sentMessages.at(-1)).toStrictEqual({
            message: {
                message: 'Invalid TinkerNorth message payload',
                type: 'error'
            },
            namespace: TINKERNORTH_CUSTOM_NAMESPACE
        });

        runtime.receiveCustomMessage(TINKERNORTH_CUSTOM_NAMESPACE, {
            command: 'UnknownAction'
        });
        expect(runtime.sentMessages.at(-1)).toStrictEqual({
            message: {
                message: 'Unsupported TinkerNorth command: UnknownAction',
                type: 'error'
            },
            namespace: TINKERNORTH_CUSTOM_NAMESPACE
        });

        unbind();
        unbind();
        expect(runtime.customListenerCount()).toBe(0);
        expect(runtime.playerSubscriberCount()).toBe(0);
        expect(runtime.systemSubscriberCount()).toBe(0);
        expect(runtime.hasInterceptors()).toBe(false);
    });

    test('handles in-place vs reload audio switching across EDIT_TRACKS_INFO, EDIT_AUDIO_TRACKS, and ConnectSDK', () => {
        const runtime = new FakeCastRuntime();
        const events: ReceiverEvent[] = [];
        let state: ReceiverState = {
            ...createInitialState(),
            auth: {
                accessToken: 'token-audio-1',
                clientVersion: '4.2.0',
                deviceId: 'dev-1',
                deviceName: 'Cast',
                serverAddress: 'https://jf.example'
            },
            session: {
                ...createInitialState().session,
                audioStreamIndex: 1,
                canClientSeek: true,
                itemId: 'movie-audio',
                mediaSource: {
                    Id: 'ms-audio',
                    MediaStreams: [
                        {
                            Codec: 'h264',
                            Index: 0,
                            Type: 'Video'
                        },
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
                            Language: 'es',
                            Type: 'Audio'
                        },
                        {
                            Codec: 'aac',
                            Index: 4,
                            Language: 'de-DE',
                            Type: 'Audio'
                        },
                        {
                            Codec: 'ass',
                            DeliveryMethod: 'External',
                            DeliveryUrl: '/subs/5.ass',
                            Index: 5,
                            Type: 'Subtitle'
                        },
                        {
                            Codec: 'vtt',
                            DeliveryMethod: 'Hls',
                            Index: 6,
                            Type: 'Subtitle'
                        }
                    ]
                },
                playMethod: 'DirectStream',
                subtitleStreamIndex: null
            }
        };

        const unbind = bindCastRuntime({
            castRuntime: runtime,
            clientVersion: '4.2.0',
            dispatch: (event) => {
                events.push(event);
            },
            getState: () => state,
            nowMs: () => 50_000,
            onReady: vi.fn(),
            onShutdown: vi.fn()
        });

        runtime.currentTimeSec = 30;
        runtime.setAudioTracks([
            { language: 'eng', trackId: 101 },
            { language: 'jpn', trackId: 102 }
        ]);

        expect(runtime.triggerEditTracksInterceptor([2])).toBe(false);
        expect(events).toStrictEqual([
            {
                currentMediaTimeSec: 30,
                index: 2,
                inPlaceTrackId: 102,
                type: 'SetAudioStreamIndexRequested'
            }
        ]);

        events.length = 0;
        expect(runtime.triggerEditTracksInterceptor([2, 5])).toBe(true);
        expect(events).toStrictEqual([
            {
                currentMediaTimeSec: 30,
                index: 2,
                inPlaceTrackId: 102,
                type: 'SetAudioStreamIndexRequested'
            },
            {
                currentMediaTimeSec: 30,
                index: 5,
                type: 'SetSubtitleStreamIndexRequested'
            }
        ]);

        events.length = 0;
        expect(runtime.triggerEditTracksInterceptor([3])).toBe(true);
        expect(events).toStrictEqual([
            {
                currentMediaTimeSec: 30,
                index: 3,
                type: 'SetAudioStreamIndexRequested'
            }
        ]);

        events.length = 0;
        expect(runtime.invokeEditAudioTracks('JPN')).toBe(true);
        expect(events).toStrictEqual([
            {
                currentMediaTimeSec: 30,
                index: 2,
                inPlaceTrackId: 102,
                type: 'SetAudioStreamIndexRequested'
            }
        ]);

        events.length = 0;
        expect(runtime.invokeEditAudioTracks('de')).toBe(true);
        expect(events).toStrictEqual([
            {
                currentMediaTimeSec: 30,
                index: 4,
                type: 'SetAudioStreamIndexRequested'
            }
        ]);

        events.length = 0;
        expect(runtime.invokeEditAudioTracks('es_MX')).toBe(true);
        expect(events).toStrictEqual([
            {
                currentMediaTimeSec: 30,
                index: 3,
                type: 'SetAudioStreamIndexRequested'
            }
        ]);

        events.length = 0;
        expect(runtime.invokeEditAudioTracks('fra')).toBe(false);
        expect(events).toStrictEqual([]);

        // Regression test: exact / hyphen-delimited matching must not confuse es with est or ar with arm
        state = {
            ...state,
            session: {
                ...state.session,
                mediaSource: {
                    Id: 'ms-lang-boundary',
                    MediaStreams: [
                        {
                            Codec: 'aac',
                            Index: 1,
                            Language: 'est',
                            Type: 'Audio'
                        },
                        {
                            Codec: 'aac',
                            Index: 2,
                            Language: 'arm',
                            Type: 'Audio'
                        }
                    ]
                }
            }
        };
        expect(runtime.invokeEditAudioTracks('es')).toBe(false);
        expect(runtime.invokeEditAudioTracks('ar')).toBe(false);
        expect(events).toStrictEqual([]);

        // Restore multi-audio mediaSource and verify ConnectSDK + Transcode reload guards
        state = {
            ...state,
            session: {
                ...state.session,
                mediaSource: {
                    Id: 'ms-audio',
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
                            Language: 'es',
                            Type: 'Audio'
                        }
                    ]
                },
                playMethod: 'DirectStream'
            }
        };

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-audio-1',
            command: 'SetAudioStreamIndex',
            options: { index: 2 },
            serverAddress: 'https://jf.example'
        });
        expect(events.at(-1)).toStrictEqual({
            currentMediaTimeSec: 30,
            index: 2,
            inPlaceTrackId: 102,
            type: 'SetAudioStreamIndexRequested'
        });

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-audio-1',
            command: 'SetAudioStreamIndex',
            options: { index: 3 },
            serverAddress: 'https://jf.example'
        });
        expect(events.at(-1)).toStrictEqual({
            currentMediaTimeSec: 30,
            index: 3,
            type: 'SetAudioStreamIndexRequested'
        });

        // Regression test: Transcode streams NEVER switch audio in-place (always reload)
        state = {
            ...state,
            session: {
                ...state.session,
                playMethod: 'Transcode'
            }
        };
        events.length = 0;
        expect(runtime.triggerEditTracksInterceptor([2])).toBe(true);
        expect(events).toStrictEqual([
            {
                currentMediaTimeSec: 30,
                index: 2,
                type: 'SetAudioStreamIndexRequested'
            }
        ]);

        events.length = 0;
        expect(runtime.invokeEditAudioTracks('jpn')).toBe(true);
        expect(events).toStrictEqual([
            {
                currentMediaTimeSec: 30,
                index: 2,
                type: 'SetAudioStreamIndexRequested'
            }
        ]);

        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-audio-1',
            command: 'SetAudioStreamIndex',
            options: { index: 2 },
            serverAddress: 'https://jf.example'
        });
        expect(events.at(-1)).toStrictEqual({
            currentMediaTimeSec: 30,
            index: 2,
            type: 'SetAudioStreamIndexRequested'
        });

        state = {
            ...state,
            session: {
                ...state.session,
                mediaSource: null,
                playMethod: 'DirectPlay'
            }
        };
        runtime.receiveCustomMessage(LEGACY_CONNECTSDK_NAMESPACE, {
            accessToken: 'token-audio-1',
            command: 'SetAudioStreamIndex',
            options: { index: 2 },
            serverAddress: 'https://jf.example'
        });
        expect(events.at(-1)).toStrictEqual({
            currentMediaTimeSec: 30,
            index: 2,
            type: 'SetAudioStreamIndexRequested'
        });

        unbind();
    });

    test('handles SET_PLAYBACK_RATE and STREAM_TRANSFER store/resume interceptors', () => {
        const runtime = new FakeCastRuntime();
        const events: ReceiverEvent[] = [];
        let state: ReceiverState = createInitialState();

        const unbind = bindCastRuntime({
            castRuntime: runtime,
            clientVersion: '4.2.0',
            dispatch: (event) => {
                events.push(event);
            },
            getState: () => state,
            nowMs: () => 50_000,
            onReady: vi.fn(),
            onShutdown: vi.fn()
        });

        expect(runtime.invokeSetPlaybackRate(1.75)).toBe(false);
        expect(events.at(-1)).toStrictEqual({
            fromNativeCaf: true,
            playbackRate: 1.75,
            type: 'SetPlaybackRateRequested'
        });

        expect(runtime.invokeStoreSession()).toBeNull();

        state = {
            ...state,
            auth: {
                accessToken: 'token-transfer-1',
                clientVersion: '4.2.0',
                deviceId: 'dev-1',
                deviceName: 'Living Room TV',
                serverAddress: 'https://jf.example'
            }
        };
        expect(runtime.invokeStoreSession()).toBeNull();

        state = {
            ...state,
            playbackRate: 1.25,
            queue: createQueue(
                [
                    { Id: 'item-1', Name: 'First' },
                    { Id: 'item-2', Name: 'Second' }
                ],
                1
            ),
            repeatMode: 'RepeatAll',
            session: {
                ...state.session,
                canClientSeek: false,
                startPositionTicks: 100_000_000
            }
        };
        runtime.currentTimeSec = 15;

        const stored = runtime.invokeStoreSession();

        expect(stored).toStrictEqual({
            auth: state.auth,
            currentIndex: 1,
            playbackRate: 1.25,
            preferences: state.preferences,
            queueItems: state.queue.items,
            repeatMode: 'RepeatAll',
            startPositionTicks: 250_000_000
        });
        expect(Object.isFrozen(stored)).toBe(true);

        if (!stored) {
            throw new Error('Expected stored SessionTransferState');
        }

        expect(runtime.invokeResumeSession(stored)).toBe(true);
        expect(events.at(-1)).toStrictEqual({
            transferState: stored,
            type: 'ResumeSessionRequested'
        });

        unbind();
    });

    test('dispatches ShutdownRequested, unbinds all listeners, and invokes onShutdown once on Cast SHUTDOWN', () => {
        const runtime = new FakeCastRuntime();
        const events: ReceiverEvent[] = [];
        const onShutdown = vi.fn();

        bindCastRuntime({
            castRuntime: runtime,
            clientVersion: '3.1.0',
            dispatch: (event) => {
                events.push(event);
            },
            getState: () => createInitialState(),
            nowMs: () => 50_000,
            onReady: vi.fn(),
            onShutdown
        });

        runtime.currentTimeSec = 77;
        runtime.emitShutdown();
        runtime.emitShutdown();

        expect(events).toStrictEqual([
            { currentMediaTimeSec: 77, type: 'ShutdownRequested' }
        ]);
        expect(onShutdown).toHaveBeenCalledTimes(1);
        expect(runtime.customListenerCount()).toBe(0);
        expect(runtime.playerSubscriberCount()).toBe(0);
        expect(runtime.systemSubscriberCount()).toBe(0);
        expect(runtime.hasInterceptors()).toBe(false);
    });

    test('uses nowMs fallback deviceId when neither primarySenderId nor messageEvent.senderId is present', () => {
        const runtime = new FakeCastRuntime();
        const events: ReceiverEvent[] = [];
        let capturedListener:
            ((event: { data: unknown; senderId?: string }) => void) | undefined;

        const originalAdd = runtime.addCustomMessageListener.bind(runtime);

        vi.spyOn(runtime, 'addCustomMessageListener').mockImplementation(
            (ns, listener) => {
                if (ns === LEGACY_CONNECTSDK_NAMESPACE) {
                    capturedListener = listener;
                }

                return originalAdd(ns, listener);
            }
        );

        runtime.primarySenderId = null;

        const unbind = bindCastRuntime({
            castRuntime: runtime,
            clientVersion: '3.1.0',
            dispatch: (event) => {
                events.push(event);
            },
            getState: () => createInitialState(),
            nowMs: () => 123_456,
            onReady: vi.fn(),
            onShutdown: vi.fn()
        });

        capturedListener?.({
            data: {
                accessToken: 'token-1',
                command: 'ToggleStats',
                options: {},
                serverAddress: 'https://jf.example'
            }
        });

        expect(events[0]).toMatchObject({
            auth: { deviceId: '123456' },
            type: 'Authenticate'
        });
        expect(events[1]).toStrictEqual({ type: 'ToggleStatsRequested' });

        unbind();
    });

    test('wires sender connect/disconnect, device UI capabilities, and boot stage progression on READY', () => {
        const runtime = new FakeCastRuntime();
        let capturedSystemCallbacks:
            Parameters<FakeCastRuntime['subscribeSystemEvents']>[0] | undefined;
        let connectedSenders = 2;
        const uiCaps = Object.freeze({
            castLiteOnly: false,
            dpadInputSupported: true,
            touchInputSupported: false
        });
        const originalSubscribe = runtime.subscribeSystemEvents.bind(runtime);
        const runtimeWithExtras = Object.assign(runtime, {
            getConnectedSenderCount: (): number => connectedSenders,
            getDeviceUiCapabilities: () => uiCaps
        });

        vi.spyOn(runtimeWithExtras, 'subscribeSystemEvents').mockImplementation(
            (callbacks) => {
                capturedSystemCallbacks = callbacks;

                return originalSubscribe(callbacks);
            }
        );

        const trace: string[] = [];
        const events: ReceiverEvent[] = [];
        const onDeviceUiCapabilities = vi.fn(() => {
            trace.push('uiCaps');
        });
        const onReady = vi.fn(() => {
            trace.push('onReady');
        });

        const unbind = bindCastRuntime({
            castRuntime: runtimeWithExtras,
            clientVersion: '4.3.0',
            dispatch: (event) => {
                events.push(event);

                if (event.type === 'BootStageChanged') {
                    trace.push(`boot:${event.stage}`);
                } else if (event.type === 'SenderConnected') {
                    trace.push(`sender:${event.senderCount}`);
                }
            },
            getState: () => createInitialState('starting'),
            nowMs: () => 10_000,
            onDeviceUiCapabilities,
            onReady,
            onShutdown: vi.fn()
        });

        runtimeWithExtras.emitReady();

        expect(onDeviceUiCapabilities).toHaveBeenCalledWith(uiCaps);
        expect(trace).toStrictEqual([
            'boot:checking_tv',
            'uiCaps',
            'sender:2',
            'onReady',
            'boot:ready'
        ]);

        capturedSystemCallbacks?.onSenderConnected?.(3);
        capturedSystemCallbacks?.onSenderDisconnected?.(1);
        expect(events.slice(-2)).toStrictEqual([
            { senderCount: 3, type: 'SenderConnected' },
            { senderCount: 1, type: 'SenderDisconnected' }
        ]);

        connectedSenders = 0;
        events.length = 0;

        const unbindNoCallback = bindCastRuntime({
            castRuntime: runtimeWithExtras,
            clientVersion: '4.3.0',
            dispatch: (event) => {
                events.push(event);
            },
            getState: () => createInitialState('starting'),
            nowMs: () => 10_000,
            onReady: vi.fn(),
            onShutdown: vi.fn()
        });

        unbind();
        runtimeWithExtras.emitReady();

        expect(events).toStrictEqual([
            { stage: 'checking_tv', type: 'BootStageChanged' },
            { stage: 'ready', type: 'BootStageChanged' }
        ]);

        unbindNoCallback();
    });

    test('resolves Shaka HLS in-band CAF text tracks without clobbering to -1 or colliding with audio track IDs', () => {
        const runtime = new FakeCastRuntime();
        const events: ReceiverEvent[] = [];
        let state: ReceiverState = {
            ...createInitialState(),
            auth: {
                accessToken: 'tok-hls-sub',
                clientVersion: '4.4.0',
                deviceId: 'dev-1',
                deviceName: 'Cast Ultra',
                serverAddress: 'https://jf.example'
            },
            session: {
                ...createInitialState().session,
                audioStreamIndex: 1,
                canClientSeek: true,
                itemId: 'movie-hls',
                mediaSource: {
                    Id: 'ms-hls',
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
                            Codec: 'vtt',
                            DeliveryMethod: 'Hls',
                            Index: 6,
                            Language: 'en',
                            Type: 'Subtitle'
                        },
                        {
                            Codec: 'vtt',
                            DeliveryMethod: 'Hls',
                            Index: 8,
                            Language: null,
                            Type: 'Subtitle'
                        },
                        {
                            Codec: 'vtt',
                            DeliveryMethod: 'Hls',
                            Index: 7,
                            Language: 'fr',
                            Type: 'Subtitle'
                        },
                        {
                            Codec: 'vtt',
                            DeliveryMethod: 'Hls',
                            Index: null,
                            Language: 'de',
                            Type: 'Subtitle'
                        }
                    ]
                },
                playMethod: 'Transcode',
                subtitleStreamIndex: null
            }
        };

        const unbind = bindCastRuntime({
            castRuntime: runtime,
            clientVersion: '4.4.0',
            dispatch: (event) => {
                events.push(event);
            },
            getState: () => state,
            nowMs: () => 50_000,
            onReady: vi.fn(),
            onShutdown: vi.fn()
        });

        runtime.currentTimeSec = 42;
        runtime.setTextTracks([
            { language: 'en-US', trackId: 2 },
            { language: 'fr-CA', trackId: 101 },
            { language: 'es', trackId: 102 },
            { trackId: 103 }
        ]);

        // Shaka trackId 2 collides numerically with Audio stream Index 2 -> treated as text track, not audio switch!
        expect(runtime.triggerEditTracksInterceptor([2])).toBe(false);
        expect(events).toStrictEqual([
            {
                currentMediaTimeSec: 42,
                index: 6,
                type: 'SetSubtitleStreamIndexRequested'
            }
        ]);

        // Shaka trackId 101 matches Jellyfin HLS Subtitle Index 7 via RFC 5646 language prefix (fr-CA -> fr)
        events.length = 0;
        expect(runtime.triggerEditTracksInterceptor([101])).toBe(false);
        expect(events).toStrictEqual([
            {
                currentMediaTimeSec: 42,
                index: 7,
                type: 'SetSubtitleStreamIndexRequested'
            }
        ]);

        // Unmatched language or missing language on CAF text track falls back to first HLS subtitle stream
        events.length = 0;
        expect(runtime.triggerEditTracksInterceptor([102])).toBe(false);
        expect(events).toStrictEqual([
            {
                currentMediaTimeSec: 42,
                index: 6,
                type: 'SetSubtitleStreamIndexRequested'
            }
        ]);

        events.length = 0;
        expect(runtime.triggerEditTracksInterceptor([103])).toBe(false);
        expect(events).toStrictEqual([
            {
                currentMediaTimeSec: 42,
                index: 6,
                type: 'SetSubtitleStreamIndexRequested'
            }
        ]);

        // Empty activeTrackIds explicitly disables subtitles
        events.length = 0;
        expect(runtime.triggerEditTracksInterceptor([])).toBe(false);
        expect(events).toStrictEqual([
            {
                currentMediaTimeSec: 42,
                index: -1,
                type: 'SetSubtitleStreamIndexRequested'
            }
        ]);

        // CAF text track selected when MediaSource has NO HLS subtitle streams resolves to -1
        state = {
            ...state,
            session: {
                ...state.session,
                mediaSource: {
                    Id: 'ms-no-hls',
                    MediaStreams: [
                        {
                            Codec: 'aac',
                            Index: 1,
                            Language: 'eng',
                            Type: 'Audio'
                        },
                        {
                            Codec: 'srt',
                            DeliveryMethod: 'Encode',
                            Index: 3,
                            Language: 'en',
                            Type: 'Subtitle'
                        }
                    ]
                }
            }
        };
        events.length = 0;
        expect(runtime.triggerEditTracksInterceptor([101])).toBe(false);
        expect(events).toStrictEqual([
            {
                currentMediaTimeSec: 42,
                index: -1,
                type: 'SetSubtitleStreamIndexRequested'
            }
        ]);

        unbind();

        // Runtime without optional getTextTracks degrades gracefully
        const runtimeWithoutTextTracks = new FakeCastRuntime();

        Reflect.set(runtimeWithoutTextTracks, 'getTextTracks', undefined);
        events.length = 0;

        const unbindNoText = bindCastRuntime({
            castRuntime: runtimeWithoutTextTracks,
            clientVersion: '4.4.0',
            dispatch: (event) => {
                events.push(event);
            },
            getState: () => state,
            nowMs: () => 50_000,
            onReady: vi.fn(),
            onShutdown: vi.fn()
        });

        expect(
            runtimeWithoutTextTracks.triggerEditTracksInterceptor([99])
        ).toBe(false);
        expect(events).toStrictEqual([
            {
                currentMediaTimeSec: 0,
                index: -1,
                type: 'SetSubtitleStreamIndexRequested'
            }
        ]);

        unbindNoText();
    });

    test('suppresses all CAF player lifecycle callbacks when isPlayerEventSuppressed returns true while still forwarding system and stop events', () => {
        const runtime = new FakeCastRuntime();
        const events: ReceiverEvent[] = [];
        let suppressed = true;

        const unbind = bindCastRuntime({
            castRuntime: runtime,
            clientVersion: '4.5.1',
            dispatch: (event) => {
                events.push(event);
            },
            getState: () => createInitialState(),
            isPlayerEventSuppressed: () => suppressed,
            nowMs: () => 10_000,
            onReady: vi.fn(),
            onShutdown: vi.fn()
        });

        runtime.autoEmitOnLoad = true;
        runtime.emitBuffering();
        runtime.emitError(false, 'STALE_ERR');
        runtime.emitMediaFinished('STOPPED', 10, 'ps-old');
        runtime.emitPaused(11);
        runtime.emitPlaying(12);
        runtime.emitRateChange(1.5, 13);
        runtime.emitTimeUpdate(14);
        void runtime.loadMedia({
            activeTrackIds: [],
            autoplay: false,
            contentId: 'https://jf.example/v.mp4',
            contentType: 'video/mp4',
            customData: {
                audioStreamIndex: null,
                canClientSeek: true,
                itemId: 'm-1',
                liveStreamId: null,
                mediaSourceId: 's-1',
                playMethod: 'DirectPlay',
                playSessionId: 'ps-1',
                runtimeTicks: 100_000_000,
                startPositionTicks: 0,
                subtitleStreamIndex: null
            },
            hlsSegmentFormat: null,
            metadata: { kind: 'movie', posterUrl: null, title: 'M' },
            streamType: 'BUFFERED',
            tracks: []
        });

        // All 8 player events were suppressed
        expect(events).toStrictEqual([]);

        // System events and interceptors are NOT suppressed
        runtime.triggerStopInterceptor();
        expect(events).toStrictEqual([
            { fromNativeCaf: true, type: 'StopRequested' }
        ]);

        // Clearing suppression resumes normal player event dispatch
        events.length = 0;
        suppressed = false;
        runtime.emitBuffering();
        runtime.emitPlaying(15);
        runtime.emitTimeUpdate(16);
        expect(events.map((event) => event.type)).toStrictEqual([
            'PlayerBuffering',
            'PlayerPlaying',
            'PlayerTimeUpdate'
        ]);

        unbind();
    });
});
