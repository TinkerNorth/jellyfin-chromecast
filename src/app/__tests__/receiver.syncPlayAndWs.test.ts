// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { LEGACY_CONNECTSDK_NAMESPACE } from '../../cast/connectSdkAdapter';
import { BREADCRUMBS_STORAGE_KEY } from '../../domain/breadcrumbs';
import { reduceReceiver } from '../../domain/reducer';
import { deriveViewModel } from '../../domain/viewModel';
import type { JellyfinItem } from '../../jellyfin/types';
import type { WebSocketLike } from '../../jellyfin/websocket';
import { FakeCastRuntime } from '../../test/fakeCastRuntime';
import type { FakeWebSocket } from '../../test/fakeWebSocket';
import { createDomRenderer } from '../../ui/renderer';
import { createReceiver, type ReceiverController } from '../receiver';
import {
    createReceiverTestHarness,
    jsonOk,
    lastItem,
    MOVIE_A,
    MOVIE_B,
    parseCapturedCapabilitiesPayload,
    parseCapturedPlaybackInfoRequest,
    type CapturedCapabilitiesPayload,
    type CapturedPlaybackInfoRequest
} from './receiverTestHelpers';

describe('createReceiver WebSocket commands and SyncPlay integration', () => {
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

    test('handles Jellyfin WebSocket remote Playstate, Play, GeneralCommand, SyncPlayGroupUpdate, and scheduled SyncPlayCommand', async () => {
        vi.useFakeTimers();

        const movieC: JellyfinItem = {
            Id: 'movie-c',
            MediaType: 'Video',
            Name: 'Movie C',
            RunTimeTicks: 30_000_000_000,
            Type: 'Movie'
        };
        const playbackReqs: CapturedPlaybackInfoRequest[] = [];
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
                playbackReqs.push(parseCapturedPlaybackInfoRequest(init?.body));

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

        ws?.emitJsonMessage({ Data: {}, MessageType: 'Play' });
        ws?.emitJsonMessage({ Data: { ItemIds: [] }, MessageType: 'Play' });
        ws?.emitJsonMessage({
            Data: { ItemIds: 'not-array', PlayCommand: 'PlayNow' },
            MessageType: 'Play'
        });
        ws?.emitJsonMessage({
            Data: { ItemIds: [123, '', '   '], PlayCommand: 'PlayNow' },
            MessageType: 'Play'
        });
        ws?.emitJsonMessage({
            Data: {
                Arguments: 'not-an-object',
                Name: 'SetAudioStreamIndex'
            },
            MessageType: 'GeneralCommand'
        });
        ws?.emitJsonMessage({
            Data: { Arguments: ['not-a-record'], Name: 'SetRepeatMode' },
            MessageType: 'GeneralCommand'
        });
        ws?.emitJsonMessage({
            Data: { Arguments: { Index: null }, Name: 'SetAudioStreamIndex' },
            MessageType: 'GeneralCommand'
        });
        ws?.emitJsonMessage({
            Data: { Arguments: { Index: 1.5 }, Name: 'SetAudioStreamIndex' },
            MessageType: 'GeneralCommand'
        });
        ws?.emitJsonMessage({
            Data: { Arguments: { Index: '1' }, Name: 'SetAudioStreamIndex' },
            MessageType: 'GeneralCommand'
        });
        ws?.emitJsonMessage({
            Data: { ItemIds: ['movie-a'], PlayCommand: 'Unknown' },
            MessageType: 'Play'
        });
        ws?.emitJsonMessage({
            Data: {
                Command: 'Seek',
                PositionTicks: 'not-a-number',
                When: 12345
            },
            MessageType: 'SyncPlayCommand'
        });
        ws?.emitJsonMessage({
            Data: { GroupId: 999, Type: 'GroupJoined' },
            MessageType: 'SyncPlayGroupUpdate'
        });
        ws?.emitJsonMessage({
            Data: { GroupId: '', Type: 'GroupJoined' },
            MessageType: 'SyncPlayGroupUpdate'
        });
        expect(receiver.getState().syncPlay.groupId).toBeNull();

        ws?.emitJsonMessage({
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
        expect(lastItem(playbackReqs)?.AudioStreamIndex).toBe(1);
        expect(lastItem(playbackReqs)?.SubtitleStreamIndex).toBe(4);
        expect(lastItem(playbackReqs)?.StartTimeTicks).toBe(100_000_000);

        ws?.emitJsonMessage({
            Data: { ItemIds: ['movie-c'], PlayCommand: 'PlayNext' },
            MessageType: 'Play'
        });
        await vi.advanceTimersByTimeAsync(0);
        expect(receiver.getState().queue.items.map((i) => i.Id)).toStrictEqual([
            'movie-a',
            'movie-c',
            'movie-b'
        ]);

        ws?.emitJsonMessage({
            Data: { ItemIds: ['movie-a'], PlayCommand: 'PlayLast' },
            MessageType: 'Play'
        });
        await vi.advanceTimersByTimeAsync(0);
        expect(receiver.getState().queue.items).toHaveLength(4);

        ws?.emitJsonMessage({
            Data: { Command: 'Pause' },
            MessageType: 'Playstate'
        });
        expect(runtime.pauseCalls).toHaveLength(1);

        ws?.emitJsonMessage({
            Data: { Command: 'PlayPause' },
            MessageType: 'Playstate'
        });
        expect(runtime.playCalls).toHaveLength(1);

        ws?.emitJsonMessage({
            Data: { Command: 'Unpause' },
            MessageType: 'Playstate'
        });
        expect(runtime.playCalls).toHaveLength(2);

        ws?.emitJsonMessage({
            Data: { Command: 'Seek', SeekPositionTicks: null },
            MessageType: 'Playstate'
        });
        ws?.emitJsonMessage({
            Data: { Command: 'Seek', SeekPositionTicks: 500_000_000 },
            MessageType: 'Playstate'
        });
        expect(lastItem(runtime.seekCalls)).toBe(50);

        ws?.emitJsonMessage({
            Data: { Command: 'Rewind' },
            MessageType: 'Playstate'
        });
        expect(lastItem(runtime.seekCalls)).toBe(20);

        ws?.emitJsonMessage({
            Data: { Command: 'FastForward' },
            MessageType: 'Playstate'
        });
        expect(lastItem(runtime.seekCalls)).toBe(50);

        ws?.emitJsonMessage({
            Data: { Command: 'NextTrack' },
            MessageType: 'Playstate'
        });
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);
        expect(receiver.getState().queue.currentIndex).toBe(1);

        ws?.emitJsonMessage({
            Data: { Command: 'PreviousTrack' },
            MessageType: 'Playstate'
        });
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);
        expect(receiver.getState().queue.currentIndex).toBe(0);

        ws?.emitJsonMessage({
            Data: { Command: 'UnknownPlaystate' },
            MessageType: 'Playstate'
        });

        runtime.setAudioTracks([
            { language: 'eng', trackId: 101 },
            { language: 'jpn', trackId: 102 }
        ]);
        ws?.emitJsonMessage({
            Data: { Arguments: { Index: '' }, Name: 'SetAudioStreamIndex' },
            MessageType: 'GeneralCommand'
        });
        ws?.emitJsonMessage({
            Data: { Arguments: { Index: 'abc' }, Name: 'SetAudioStreamIndex' },
            MessageType: 'GeneralCommand'
        });
        ws?.emitJsonMessage({
            Data: { Arguments: { Index: '2' }, Name: 'SetAudioStreamIndex' },
            MessageType: 'GeneralCommand'
        });
        expect(runtime.activeAudioTrackId).toBe(102);

        ws?.emitJsonMessage({
            Data: { Arguments: { Index: 1 }, Name: 'SetAudioStreamIndex' },
            MessageType: 'GeneralCommand'
        });
        expect(runtime.activeAudioTrackId).toBe(101);

        ws?.emitJsonMessage({
            Data: { Arguments: { Index: '3' }, Name: 'SetAudioStreamIndex' },
            MessageType: 'GeneralCommand'
        });
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);
        expect(lastItem(playbackReqs)?.AudioStreamIndex).toBe(3);

        ws?.emitJsonMessage({
            Data: { Arguments: {}, Name: 'SetSubtitleStreamIndex' },
            MessageType: 'GeneralCommand'
        });
        ws?.emitJsonMessage({
            Data: {
                Arguments: { Index: '4' },
                Name: 'SetSubtitleStreamIndex'
            },
            MessageType: 'GeneralCommand'
        });
        expect(lastItem(runtime.appliedTextTracks)?.trackIndex).toBe(4);

        ws?.emitJsonMessage({
            Data: {
                Arguments: { RepeatMode: 'RepeatAll' },
                Name: 'SetRepeatMode'
            },
            MessageType: 'GeneralCommand'
        });
        expect(receiver.getState().repeatMode).toBe('RepeatAll');

        ws?.emitJsonMessage({
            Data: {
                Arguments: { RepeatMode: 'RepeatOne' },
                Name: 'SetRepeatMode'
            },
            MessageType: 'GeneralCommand'
        });
        expect(receiver.getState().repeatMode).toBe('RepeatOne');

        ws?.emitJsonMessage({
            Data: {
                Arguments: { RepeatMode: 'Other' },
                Name: 'SetRepeatMode'
            },
            MessageType: 'GeneralCommand'
        });
        expect(receiver.getState().repeatMode).toBe('RepeatNone');

        ws?.emitJsonMessage({
            Data: { Name: 'SetShuffleQueue' },
            MessageType: 'GeneralCommand'
        });
        ws?.emitJsonMessage({
            Data: { Name: 'UnknownGeneral' },
            MessageType: 'GeneralCommand'
        });

        ws?.emitJsonMessage({
            Data: { GroupId: 'group-42', Type: 'GroupJoined' },
            MessageType: 'SyncPlayGroupUpdate'
        });
        expect(receiver.getState().syncPlay.groupId).toBe('group-42');

        ws?.emitJsonMessage({
            Data: { Type: 'GroupLeft' },
            MessageType: 'SyncPlayGroupUpdate'
        });
        expect(receiver.getState().syncPlay.groupId).toBeNull();

        ws?.emitJsonMessage({
            Data: { GroupId: 'group-99', Type: 'GroupJoined' },
            MessageType: 'SyncPlayGroupUpdate'
        });
        ws?.emitJsonMessage({
            Data: { Type: 'NotInGroup' },
            MessageType: 'SyncPlayGroupUpdate'
        });
        expect(receiver.getState().syncPlay.groupId).toBeNull();

        ws?.emitJsonMessage({
            Data: { Type: 'OtherUpdate' },
            MessageType: 'SyncPlayGroupUpdate'
        });

        ws?.emitJsonMessage({
            Data: { Command: 'Pause' },
            MessageType: 'SyncPlayCommand'
        });
        expect(runtime.pauseCalls).toHaveLength(2);

        ws?.emitJsonMessage({
            Data: { Command: 'Unpause', PositionTicks: 600_000_000 },
            MessageType: 'SyncPlayCommand'
        });
        expect(lastItem(runtime.seekCalls)).toBe(60);
        expect(runtime.playCalls).toHaveLength(3);

        ws?.emitJsonMessage({
            Data: { Command: 'Unpause' },
            MessageType: 'SyncPlayCommand'
        });
        expect(runtime.playCalls).toHaveLength(4);

        ws?.emitJsonMessage({
            Data: { Command: 'Seek', PositionTicks: 750_000_000 },
            MessageType: 'SyncPlayCommand'
        });
        expect(lastItem(runtime.seekCalls)).toBe(75);

        ws?.emitJsonMessage({
            Data: { Command: 'Seek', PositionTicks: null },
            MessageType: 'SyncPlayCommand'
        });
        ws?.emitJsonMessage({
            Data: { Command: 'UnknownSyncPlay' },
            MessageType: 'SyncPlayCommand'
        });

        const futureIso = new Date(now + 2_000).toISOString();

        ws?.emitJsonMessage({
            Data: { Command: 'Pause', When: futureIso },
            MessageType: 'SyncPlayCommand'
        });
        expect(runtime.pauseCalls).toHaveLength(2);

        const farFutureIso = new Date(now + 30_000).toISOString();

        ws?.emitJsonMessage({
            Data: { Command: 'Pause', When: farFutureIso },
            MessageType: 'SyncPlayCommand'
        });
        await vi.advanceTimersByTimeAsync(9_999);
        expect(runtime.pauseCalls).toHaveLength(2);
        await vi.advanceTimersByTimeAsync(1);
        expect(runtime.pauseCalls).toHaveLength(3);

        ws?.emitJsonMessage({
            Data: {
                Command: 'Pause',
                When: new Date(now + 5_000).toISOString()
            },
            MessageType: 'SyncPlayCommand'
        });
        ws?.emitJsonMessage({
            Data: { Command: 'Stop' },
            MessageType: 'Playstate'
        });
        expect(receiver.getState().phase).toBe('idle');
        await vi.advanceTimersByTimeAsync(5_000);
        expect(runtime.pauseCalls).toHaveLength(3);

        ws?.emitJsonMessage({
            Data: { ItemIds: ['movie-a'], PlayCommand: 'PlayShuffle' },
            MessageType: 'Play'
        });
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);
        expect(receiver.getState().phase).toBe('playing');

        ws?.emitJsonMessage({
            Data: { ItemIds: ['song-mix'], PlayCommand: 'PlayInstantMix' },
            MessageType: 'Play'
        });
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);
        expect(receiver.getState().phase).toBe('playing');

        ws?.emitJsonMessage({
            Data: { Command: 'Stop' },
            MessageType: 'SyncPlayCommand'
        });
        expect(receiver.getState().phase).toBe('idle');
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
        activeWs?.emitJsonMessage({
            Data: { Data: { State: 'Playing' }, Type: 'StateUpdate' },
            MessageType: 'SyncPlayGroupUpdate'
        });
        expect(receiver.getState().syncPlay.groupId).toBeNull();

        activeWs?.emitJsonMessage({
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
            activeWs?.emitJsonMessage({
                Data: {
                    Data: { State: serverState },
                    Type: 'StateUpdate'
                },
                MessageType: 'SyncPlayGroupUpdate'
            });
            expect(receiver.getState().syncPlay.groupState).toBe(expected);
        }

        activeWs?.emitJsonMessage({
            Data: {
                Data: { Participants: 'not-an-array', State: 'Waiting' },
                GroupId: 'grp-rich-1',
                Type: 'StateUpdate'
            },
            MessageType: 'SyncPlayGroupUpdate'
        });
        expect(receiver.getState().syncPlay.groupState).toBe('waiting');

        // SyncPlayCommandPending thresholds: <=250ms skips pending, >250ms dispatches for Pause/Seek/Unpause and skips Stop
        activeWs?.emitJsonMessage({
            Data: {
                Command: 'Pause',
                When: new Date(now + 200).toISOString()
            },
            MessageType: 'SyncPlayCommand'
        });
        expect(receiver.getState().syncPlay.pendingSyncUntilMs).toBeNull();

        activeWs?.emitJsonMessage({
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

        activeWs?.emitJsonMessage({
            Data: {
                Command: 'Unpause',
                When: new Date(now + 1_200).toISOString()
            },
            MessageType: 'SyncPlayCommand'
        });
        expect(receiver.getState().syncPlay.pendingSyncUntilMs).toBe(
            now + 1_200
        );

        activeWs?.emitJsonMessage({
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
        expect(
            deriveViewModel(receiver.getState(), now).recoveryError
        ).toBeNull();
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
        ws?.emitJsonMessage({
            Data: { Arguments: {}, Name: 'ReloadPreferences' },
            MessageType: 'GeneralCommand'
        });
        await vi.advanceTimersByTimeAsync(0);
        expect(prefsFetchCount).toBe(2);

        // ToggleStats toggles stats overlay
        expect(receiver.getState().statsVisible).toBe(false);
        ws?.emitJsonMessage({
            Data: { Arguments: {}, Name: 'ToggleStats' },
            MessageType: 'GeneralCommand'
        });
        expect(receiver.getState().statsVisible).toBe(true);

        // SetSleepTimer handles valid and invalid modes over WebSocket
        ws?.emitJsonMessage({
            Data: {
                Arguments: { minutes: '20', mode: 'minutes' },
                Name: 'SetSleepTimer'
            },
            MessageType: 'GeneralCommand'
        });
        expect(receiver.getState().sleepTimer?.totalMinutes).toBe(20);

        ws?.emitJsonMessage({
            Data: {
                Arguments: { mode: 'end_of_item' },
                Name: 'SetSleepTimer'
            },
            MessageType: 'GeneralCommand'
        });
        expect(receiver.getState().sleepTimer?.mode).toBe('end_of_item');

        ws?.emitJsonMessage({
            Data: {
                Arguments: { mode: 'off' },
                Name: 'SetSleepTimer'
            },
            MessageType: 'GeneralCommand'
        });
        expect(receiver.getState().sleepTimer).toBeNull();

        ws?.emitJsonMessage({
            Data: {
                Arguments: { mode: 'invalid' },
                Name: 'SetSleepTimer'
            },
            MessageType: 'GeneralCommand'
        });
        expect(receiver.getState().sleepTimer).toBeNull();

        // PreviewPreferences parses valid JSON patches, updates ambient feed/rotation live, and ignores invalid patches
        ws?.emitJsonMessage({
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
        ws?.emitJsonMessage({
            Data: {
                Arguments: { patch: JSON.stringify({ unknownKey: true }) },
                Name: 'PreviewPreferences'
            },
            MessageType: 'GeneralCommand'
        });
        ws?.emitJsonMessage({
            Data: {
                Arguments: { patch: '[1,2,3]' },
                Name: 'PreviewPreferences'
            },
            MessageType: 'GeneralCommand'
        });
        ws?.emitJsonMessage({
            Data: {
                Arguments: { patch: '{not-valid-json' },
                Name: 'PreviewPreferences'
            },
            MessageType: 'GeneralCommand'
        });
        ws?.emitJsonMessage({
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

        const capabilitiesBodies: CapturedCapabilitiesPayload[] = [];
        let prefsFetchCount = 0;

        const fetchFn = vi.fn((url: string, init?: RequestInit) => {
            if (url.includes('/Sessions/Capabilities/Full')) {
                if (typeof init?.body === 'string') {
                    capabilitiesBodies.push(
                        parseCapturedCapabilitiesPayload(init.body)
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
                        ? parseCapturedPlaybackInfoRequest(init.body)
                              .SubtitleStreamIndex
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

        ws?.emitJsonMessage({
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

        ws?.emitJsonMessage({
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
        ws?.emitJsonMessage({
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
        ws?.emitJsonMessage({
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

        ws?.emitJsonMessage({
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

        ws?.emitJsonMessage({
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

        ws?.emitJsonMessage({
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

        ws?.emitJsonMessage({
            Data: { Arguments: {}, Name: 'SendString' },
            MessageType: 'GeneralCommand'
        });
        ws?.emitJsonMessage({
            Data: { Arguments: { String: '' }, Name: 'SendString' },
            MessageType: 'GeneralCommand'
        });
        ws?.emitJsonMessage({
            Data: {
                Arguments: { String: 'x'.repeat(32_769) },
                Name: 'SendString'
            },
            MessageType: 'GeneralCommand'
        });
        ws?.emitJsonMessage({
            Data: {
                Arguments: { String: 'plain user chat text' },
                Name: 'SendString'
            },
            MessageType: 'GeneralCommand'
        });
        ws?.emitJsonMessage({
            Data: { Arguments: { String: '[1,2,3]' }, Name: 'SendString' },
            MessageType: 'GeneralCommand'
        });
        ws?.emitJsonMessage({
            Data: {
                Arguments: { String: JSON.stringify({ foo: 'bar' }) },
                Name: 'SendString'
            },
            MessageType: 'GeneralCommand'
        });
        ws?.emitJsonMessage({
            Data: {
                Arguments: { String: JSON.stringify({ tinkernorth: 123 }) },
                Name: 'SendString'
            },
            MessageType: 'GeneralCommand'
        });
        ws?.emitJsonMessage({
            Data: {
                Arguments: {
                    String: JSON.stringify({ tinkernorth: 'UnknownCommand' })
                },
                Name: 'SendString'
            },
            MessageType: 'GeneralCommand'
        });
        ws?.emitJsonMessage({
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
});
