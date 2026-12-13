import { describe, expect, test, vi } from 'vitest';
import {
    LEGACY_CONNECTSDK_NAMESPACE,
    TINKERNORTH_CUSTOM_NAMESPACE
} from '../../cast/connectSdkAdapter';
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
            'SystemVolumeChanged',
            'PlayerBuffering',
            'PlayerError',
            'PlayerPaused',
            'PlayerPlaying',
            'PlayerTimeUpdate',
            'MediaFinished',
            'PlayerLoadComplete'
        ]);

        expect(runtime.triggerEditTracksInterceptor([2])).toBe(false);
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
        expect(runtime.triggerEditTracksInterceptor([])).toBe(false);

        state = {
            ...state,
            auth: {
                accessToken: 'tok-1',
                clientVersion: '4.0.0',
                deviceId: 'dev-1',
                deviceName: 'Cast',
                serverAddress: 'https://jf.example'
            },
            session: {
                ...state.session,
                canClientSeek: false,
                itemId: 'movie-1',
                mediaSource: {
                    Id: 'ms-1',
                    MediaStreams: [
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
        expect(runtime.triggerEditTracksInterceptor([2])).toBe(false);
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
                accessToken: 'tok-1',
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
                accessToken: 'tok-1',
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
});
