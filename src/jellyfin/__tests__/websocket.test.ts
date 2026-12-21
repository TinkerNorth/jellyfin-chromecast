import { afterEach, describe, expect, test, vi } from 'vitest';
import type { JellyfinAuthContext } from '../../domain/serverUrl';
import { FakeWebSocket } from '../../test/fakeWebSocket';
import type {
    GeneralCommandData,
    PlayRequestData,
    PlaystateRequestData,
    SyncPlayCommandData,
    SyncPlayGroupUpdateData
} from '../types';
import {
    buildWebSocketUrl,
    createJellyfinWebSocket,
    type WebSocketConnectionStatus
} from '../websocket';
import { parseGeneralCommandData } from '../wsParsers';

const AUTH_A: JellyfinAuthContext = Object.freeze({
    accessToken: 'token-1',
    clientVersion: '4.2.0',
    deviceId: 'device-1',
    deviceName: 'Living Room',
    serverAddress: 'https://jellyfin.example'
});

const AUTH_B: JellyfinAuthContext = Object.freeze({
    accessToken: 'token-2',
    clientVersion: '4.2.0',
    deviceId: 'device-2',
    deviceName: 'Bedroom',
    serverAddress: 'http://192.168.1.50:8096/jellyfin'
});

let capturedGlobalSockets: FakeWebSocket[] = [];

/**
 * Global WebSocket test double capturing constructed instances at module top-level.
 */
class StubGlobalWebSocket extends FakeWebSocket {
    /**
     * Register each created socket in the module capture array.
     * @param url - WebSocket connection URL.
     */
    public constructor(url: string) {
        super(url);
        capturedGlobalSockets.push(this);
    }
}

afterEach(() => {
    capturedGlobalSockets = [];
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('buildWebSocketUrl', () => {
    test('maps https and http origins to wss and ws while preserving ports, IPv6, and base paths', () => {
        expect(
            buildWebSocketUrl('https://jellyfin.example', 'token-1', 'device-1')
        ).toBe(
            'wss://jellyfin.example/socket?ApiKey=token-1&deviceId=device-1'
        );
        expect(
            buildWebSocketUrl(
                '  https://jellyfin.example///  ',
                'token-1',
                'device-1'
            )
        ).toBe(
            'wss://jellyfin.example/socket?ApiKey=token-1&deviceId=device-1'
        );
        expect(
            buildWebSocketUrl(
                'http://192.168.1.50:8096/jellyfin/',
                'token-2',
                'dev/1'
            )
        ).toBe(
            'ws://192.168.1.50:8096/jellyfin/socket?ApiKey=token-2&deviceId=dev%2F1'
        );
        expect(
            buildWebSocketUrl(
                'http://192.168.1.50:8096/jellyfin///',
                'token-2',
                'dev/1'
            )
        ).toBe(
            'ws://192.168.1.50:8096/jellyfin/socket?ApiKey=token-2&deviceId=dev%2F1'
        );
        expect(
            buildWebSocketUrl(
                'https://[::1]:8920/sub/path?ignored=1#hash',
                'token-3',
                'dev-3'
            )
        ).toBe(
            'wss://[::1]:8920/sub/path/socket?ApiKey=token-3&deviceId=dev-3'
        );
    });

    test('rejects unsupported protocols, invalid URLs, and blank credentials', () => {
        expect(
            buildWebSocketUrl('ftp://jellyfin.example', 'token-1', 'device-1')
        ).toBe('');
        expect(
            buildWebSocketUrl('ws://jellyfin.example', 'token-1', 'device-1')
        ).toBe('');
        expect(
            buildWebSocketUrl('wss://jellyfin.example', 'token-1', 'device-1')
        ).toBe('');
        expect(buildWebSocketUrl('not-a-url', 'token-1', 'device-1')).toBe('');
        expect(buildWebSocketUrl('', 'token-1', 'device-1')).toBe('');
        expect(buildWebSocketUrl('   ', 'token-1', 'device-1')).toBe('');
        expect(
            buildWebSocketUrl('https://jellyfin.example', '', 'device-1')
        ).toBe('');
        expect(
            buildWebSocketUrl('https://jellyfin.example', 'token-1', '   ')
        ).toBe('');
    });

    test('percent-encodes optional client, device, and version identity params with %20 and omits blank fields', () => {
        expect(
            buildWebSocketUrl(
                'https://jellyfin.example/jellyfin/',
                'token 1',
                'dev+1',
                {
                    client: 'Chromecast',
                    device: 'Living Room TV',
                    version: '4.5.1'
                }
            )
        ).toBe(
            'wss://jellyfin.example/jellyfin/socket?ApiKey=token%201&deviceId=dev%2B1&client=Chromecast&device=Living%20Room%20TV&version=4.5.1'
        );

        expect(
            buildWebSocketUrl('https://jellyfin.example', 'tok', 'dev-1', {
                client: '  Chromecast  ',
                device: 'Salón TV / 4K+',
                version: ' 4.5.1-beta '
            })
        ).toBe(
            'wss://jellyfin.example/socket?ApiKey=tok&deviceId=dev-1&client=Chromecast&device=Sal%C3%B3n%20TV%20%2F%204K%2B&version=4.5.1-beta'
        );

        expect(
            buildWebSocketUrl('https://jellyfin.example', 'tok', 'dev-1', {
                client: '   ',
                device: 'Kitchen Display',
                version: ''
            })
        ).toBe(
            'wss://jellyfin.example/socket?ApiKey=tok&deviceId=dev-1&device=Kitchen%20Display'
        );
        expect(
            buildWebSocketUrl('https://jellyfin.example', 'tok', 'dev-1', {})
        ).toBe('wss://jellyfin.example/socket?ApiKey=tok&deviceId=dev-1');
    });

    test('strictly RFC 3986 percent-encodes !, apostrophe, parentheses, and asterisk across all query values', () => {
        const wsUrl = buildWebSocketUrl(
            'https://jellyfin.example',
            "tok!(1)*'",
            "dev'(2)*!",
            {
                client: 'Chromecast*(1)',
                device: "Emir's TV (4K)!",
                version: "4.5.1*(beta)'!"
            }
        );

        expect(wsUrl).toBe(
            'wss://jellyfin.example/socket?ApiKey=tok%21%281%29%2A%27&deviceId=dev%27%282%29%2A%21&client=Chromecast%2A%281%29&device=Emir%27s%20TV%20%284K%29%21&version=4.5.1%2A%28beta%29%27%21'
        );

        const queryPart = wsUrl.split('?')[1] ?? '';
        const rawValues = queryPart
            .split('&')
            .map((pair) => pair.split('=')[1] ?? '');

        for (const encodedValue of rawValues) {
            expect(encodedValue).toMatch(/^[A-Za-z0-9._~%-]+$/);
        }
    });
});

describe('createJellyfinWebSocket', () => {
    test('uses default global WebSocket constructor when createWebSocket is omitted', () => {
        capturedGlobalSockets = [];
        vi.stubGlobal('WebSocket', StubGlobalWebSocket);

        const client = createJellyfinWebSocket({ handlers: {} });

        expect(Object.isFrozen(client)).toBe(true);
        expect(client.isConnected()).toBe(false);

        client.connect(AUTH_A);
        expect(capturedGlobalSockets).toHaveLength(1);
        expect(capturedGlobalSockets[0]?.url).toBe(
            'wss://jellyfin.example/socket?ApiKey=token-1&deviceId=device-1&client=Chromecast&device=Living%20Room&version=4.2.0'
        );
        expect(client.isConnected()).toBe(false);

        capturedGlobalSockets[0]?.emitOpen();
        expect(client.isConnected()).toBe(true);

        client.dispose();
        expect(client.isConnected()).toBe(false);
        expect(capturedGlobalSockets[0]?.totalListeners()).toBe(0);
    });

    test('deduplicates connect calls for identical credentials while connecting or open, and reconnects when credentials change or after disconnect', () => {
        const sockets: FakeWebSocket[] = [];
        const client = createJellyfinWebSocket({
            createWebSocket: (url) => {
                const ws = new FakeWebSocket(url);

                sockets.push(ws);

                return ws;
            },
            handlers: {}
        });

        client.connect(AUTH_A);
        client.connect({ ...AUTH_A });
        expect(sockets).toHaveLength(1);

        sockets[0]?.emitOpen();
        client.connect(AUTH_A);
        expect(sockets).toHaveLength(1);
        expect(client.isConnected()).toBe(true);

        client.connect(AUTH_B);
        expect(sockets).toHaveLength(2);
        expect(sockets[0]?.closeCalls).toBe(1);
        expect(sockets[0]?.totalListeners()).toBe(0);
        expect(sockets[1]?.url).toBe(
            'ws://192.168.1.50:8096/jellyfin/socket?ApiKey=token-2&deviceId=device-2&client=Chromecast&device=Bedroom&version=4.2.0'
        );

        sockets[1]?.emitOpen();
        client.connect({ ...AUTH_B, deviceName: 'Master Bedroom' });
        expect(sockets).toHaveLength(3);
        expect(sockets[1]?.closeCalls).toBe(1);
        expect(sockets[2]?.url).toBe(
            'ws://192.168.1.50:8096/jellyfin/socket?ApiKey=token-2&deviceId=device-2&client=Chromecast&device=Master%20Bedroom&version=4.2.0'
        );

        sockets[2]?.emitOpen();
        client.connect({
            ...AUTH_B,
            clientVersion: '4.6.0',
            deviceName: 'Master Bedroom'
        });
        expect(sockets).toHaveLength(4);
        expect(sockets[2]?.closeCalls).toBe(1);
        expect(sockets[3]?.url).toBe(
            'ws://192.168.1.50:8096/jellyfin/socket?ApiKey=token-2&deviceId=device-2&client=Chromecast&device=Master%20Bedroom&version=4.6.0'
        );

        client.disconnect();
        client.disconnect();
        expect(sockets[3]?.closeCalls).toBe(1);
        expect(sockets[3]?.totalListeners()).toBe(0);
        expect(client.isConnected()).toBe(false);

        client.connect(AUTH_B);
        expect(sockets).toHaveLength(5);

        client.connect({ ...AUTH_B, serverAddress: 'ftp://invalid.example' });
        expect(sockets).toHaveLength(5);
        expect(sockets[4]?.closeCalls).toBe(1);
        expect(sockets[4]?.totalListeners()).toBe(0);

        client.dispose();
        client.connect(AUTH_A);
        expect(sockets).toHaveLength(5);
    });

    test('handles ForceKeepAlive immediately, schedules periodic heartbeats, replaces prior intervals, and guards closed/throwing sends', async () => {
        vi.useFakeTimers();

        const sockets: FakeWebSocket[] = [];
        const client = createJellyfinWebSocket({
            createWebSocket: (url) => {
                const ws = new FakeWebSocket(url);

                sockets.push(ws);

                return ws;
            },
            handlers: {}
        });

        client.connect(AUTH_A);

        const first = sockets[0];

        expect(first).toBeDefined();
        first?.emitOpen();

        first?.emitMessage(
            JSON.stringify({ Data: 60, MessageType: 'ForceKeepAlive' })
        );
        expect(first?.sent).toStrictEqual(['{"MessageType":"KeepAlive"}']);
        expect(vi.getTimerCount()).toBe(1);

        await vi.advanceTimersByTimeAsync(29_999);
        expect(first?.sent).toHaveLength(1);

        await vi.advanceTimersByTimeAsync(1);
        expect(first?.sent).toHaveLength(2);

        first?.emitMessage(
            JSON.stringify({ Data: 1, MessageType: 'ForceKeepAlive' })
        );
        expect(first?.sent).toHaveLength(3);
        expect(vi.getTimerCount()).toBe(1);

        await vi.advanceTimersByTimeAsync(1_000);
        expect(first?.sent).toHaveLength(4);

        first?.emitMessage(
            JSON.stringify({ Data: 10_000_000, MessageType: 'ForceKeepAlive' })
        );
        expect(first?.sent).toHaveLength(5);

        await vi.advanceTimersByTimeAsync(299_999);
        expect(first?.sent).toHaveLength(5);

        await vi.advanceTimersByTimeAsync(1);
        expect(first?.sent).toHaveLength(6);

        first?.emitMessage(
            JSON.stringify({
                Data: Number.MAX_VALUE,
                MessageType: 'ForceKeepAlive'
            })
        );
        expect(first?.sent).toHaveLength(7);

        await vi.advanceTimersByTimeAsync(299_999);
        expect(first?.sent).toHaveLength(7);

        await vi.advanceTimersByTimeAsync(1);
        expect(first?.sent).toHaveLength(8);

        first?.emitMessage(
            JSON.stringify({ Data: -5, MessageType: 'ForceKeepAlive' })
        );
        expect(first?.sent).toHaveLength(9);

        await vi.advanceTimersByTimeAsync(30_000);
        expect(first?.sent).toHaveLength(10);

        if (first !== undefined) {
            first.throwOnSend = true;
        }

        await vi.advanceTimersByTimeAsync(30_000);
        expect(first?.sent).toHaveLength(10);

        if (first !== undefined) {
            first.throwOnSend = false;
            first.readyState = 2;
        }

        await vi.advanceTimersByTimeAsync(30_000);
        expect(first?.sent).toHaveLength(10);

        client.disconnect();
        expect(vi.getTimerCount()).toBe(0);
    });

    test('validates and dispatches Playstate, Play, GeneralCommand, SyncPlayCommand, and SyncPlayGroupUpdate while stripping invalid fields', () => {
        const playstateEvents: PlaystateRequestData[] = [];
        const playEvents: PlayRequestData[] = [];
        const generalEvents: GeneralCommandData[] = [];
        const syncPlayCommands: SyncPlayCommandData[] = [];
        const syncPlayUpdates: SyncPlayGroupUpdateData[] = [];
        const sockets: FakeWebSocket[] = [];
        const client = createJellyfinWebSocket({
            createWebSocket: (url) => {
                const ws = new FakeWebSocket(url);

                sockets.push(ws);

                return ws;
            },
            handlers: {
                onGeneralCommand: (data) => {
                    generalEvents.push(data);
                },
                onPlay: (data) => {
                    playEvents.push(data);
                },
                onPlaystate: (data) => {
                    playstateEvents.push(data);
                },
                onSyncPlayCommand: (data) => {
                    syncPlayCommands.push(data);
                },
                onSyncPlayGroupUpdate: (data) => {
                    syncPlayUpdates.push(data);
                }
            }
        });

        client.connect(AUTH_A);

        const ws = sockets[0];

        ws?.emitOpen();
        ws?.emitError();
        ws?.emitRawMessage(null);
        ws?.emitRawMessage('plain-string');
        ws?.emitRawMessage({ data: new ArrayBuffer(4) });
        ws?.emitMessage('');
        ws?.emitMessage('{not-valid-json');
        ws?.emitMessage('[]');
        ws?.emitMessage('null');
        ws?.emitMessage(JSON.stringify({ Data: {}, MessageType: 42 }));
        ws?.emitMessage(
            JSON.stringify({ Data: null, MessageType: 'Playstate' })
        );
        ws?.emitMessage(
            JSON.stringify({ Data: {}, MessageType: 'UnknownEvent' })
        );

        ws?.emitMessage(
            JSON.stringify({
                Data: { Command: 'Seek', SeekPositionTicks: 120_000_000 },
                MessageType: 'Playstate'
            })
        );
        ws?.emitMessage(
            JSON.stringify({
                Data: {
                    Command: 'InvalidCommand',
                    ControllingUserId: null,
                    SeekPositionTicks: null
                },
                MessageType: 'Playstate'
            })
        );
        ws?.emitMessage(
            JSON.stringify({
                Data: {
                    Command: 42,
                    ControllingUserId: 'user-1',
                    SeekPositionTicks: 'bad'
                },
                MessageType: 'Playstate'
            })
        );

        ws?.emitMessage(
            JSON.stringify({
                Data: { ItemIds: ['item-1'], PlayCommand: 'PlayNow' },
                MessageType: 'Play'
            })
        );
        ws?.emitMessage(
            JSON.stringify({
                Data: {
                    AudioStreamIndex: 1,
                    ItemIds: ['item-1', 99, null],
                    MediaSourceId: 'ms-1',
                    PlayCommand: 'PlayLast',
                    StartIndex: 0,
                    StartPositionTicks: 500,
                    SubtitleStreamIndex: null
                },
                MessageType: 'Play'
            })
        );
        ws?.emitMessage(
            JSON.stringify({
                Data: {
                    AudioStreamIndex: 'bad',
                    ItemIds: null,
                    MediaSourceId: 123,
                    PlayCommand: 'InvalidPlay'
                },
                MessageType: 'Play'
            })
        );
        ws?.emitMessage(
            JSON.stringify({
                Data: {
                    ItemIds: 'not-an-array'
                },
                MessageType: 'Play'
            })
        );

        ws?.emitMessage(
            JSON.stringify({
                Data: {
                    Arguments: {
                        Bad: null,
                        Index: 1,
                        NonFinite: Number.NaN,
                        Volume: '50'
                    },
                    ControllingUserId: 'u-1',
                    Name: 'SetVolume'
                },
                MessageType: 'GeneralCommand'
            })
        );
        ws?.emitMessage(
            JSON.stringify({
                Data: { Arguments: {}, Name: 'ReloadPreferences' },
                MessageType: 'GeneralCommand'
            })
        );
        ws?.emitMessage(
            JSON.stringify({
                Data: { Name: 'ToggleStats' },
                MessageType: 'GeneralCommand'
            })
        );
        ws?.emitMessage(
            JSON.stringify({
                Data: { Arguments: { Minutes: '30' }, Name: 'SetSleepTimer' },
                MessageType: 'GeneralCommand'
            })
        );
        ws?.emitMessage(
            JSON.stringify({
                Data: {
                    Arguments: { loaderStyle: 'ring-nord' },
                    Name: 'PreviewPreferences'
                },
                MessageType: 'GeneralCommand'
            })
        );
        ws?.emitMessage(
            JSON.stringify({
                Data: { Arguments: 'not-object', Name: 123 },
                MessageType: 'GeneralCommand'
            })
        );

        ws?.emitMessage(
            JSON.stringify({
                Data: {
                    Command: 'Unpause',
                    EmittedAt: '2026-01-01T00:00:00Z',
                    GroupId: 'grp-1',
                    PlaylistItemId: 'pl-1',
                    PositionTicks: 50_000_000,
                    When: '2026-01-01T00:00:01Z'
                },
                MessageType: 'SyncPlayCommand'
            })
        );
        ws?.emitMessage(
            JSON.stringify({
                Data: {
                    Command: 'Bogus',
                    GroupId: 99,
                    PositionTicks: 'bad'
                },
                MessageType: 'SyncPlayCommand'
            })
        );

        ws?.emitMessage(
            JSON.stringify({
                Data: {
                    Data: { State: 'Playing' },
                    GroupId: 'grp-1',
                    Type: 'StateUpdate'
                },
                MessageType: 'SyncPlayGroupUpdate'
            })
        );
        ws?.emitMessage(
            JSON.stringify({
                Data: { GroupId: 99, Type: false },
                MessageType: 'SyncPlayGroupUpdate'
            })
        );

        expect(playstateEvents).toStrictEqual([
            { Command: 'Seek', SeekPositionTicks: 120_000_000 },
            { ControllingUserId: null, SeekPositionTicks: null },
            { ControllingUserId: 'user-1' }
        ]);
        expect(playEvents).toStrictEqual([
            { ItemIds: ['item-1'], PlayCommand: 'PlayNow' },
            {
                AudioStreamIndex: 1,
                ItemIds: ['item-1'],
                MediaSourceId: 'ms-1',
                PlayCommand: 'PlayLast',
                StartIndex: 0,
                StartPositionTicks: 500,
                SubtitleStreamIndex: null
            },
            { ItemIds: null },
            {}
        ]);
        expect(generalEvents).toStrictEqual([
            {
                Arguments: { Index: '1', Volume: '50' },
                ControllingUserId: 'u-1',
                Name: 'SetVolume'
            },
            { Arguments: {}, Name: 'ReloadPreferences' },
            { Name: 'ToggleStats' },
            { Arguments: { Minutes: '30' }, Name: 'SetSleepTimer' },
            {
                Arguments: { loaderStyle: 'ring-nord' },
                Name: 'PreviewPreferences'
            },
            {}
        ]);
        expect(syncPlayCommands).toStrictEqual([
            {
                Command: 'Unpause',
                EmittedAt: '2026-01-01T00:00:00Z',
                GroupId: 'grp-1',
                PlaylistItemId: 'pl-1',
                PositionTicks: 50_000_000,
                When: '2026-01-01T00:00:01Z'
            },
            {}
        ]);
        expect(syncPlayUpdates).toStrictEqual([
            {
                Data: { State: 'Playing' },
                GroupId: 'grp-1',
                Type: 'StateUpdate'
            },
            {}
        ]);

        const noopSockets: FakeWebSocket[] = [];
        const noopClient = createJellyfinWebSocket({
            createWebSocket: (url) => {
                const next = new FakeWebSocket(url);

                noopSockets.push(next);

                return next;
            },
            handlers: {}
        });

        noopClient.connect(AUTH_A);
        noopSockets[0]?.emitMessage(
            JSON.stringify({
                Data: { Command: 'Pause' },
                MessageType: 'Playstate'
            })
        );
        noopSockets[0]?.emitMessage(
            JSON.stringify({
                Data: { PlayCommand: 'PlayNow' },
                MessageType: 'Play'
            })
        );
        noopSockets[0]?.emitMessage(
            JSON.stringify({
                Data: { Name: 'Mute' },
                MessageType: 'GeneralCommand'
            })
        );
        noopSockets[0]?.emitMessage(
            JSON.stringify({
                Data: { Command: 'Stop' },
                MessageType: 'SyncPlayCommand'
            })
        );
        noopSockets[0]?.emitMessage(
            JSON.stringify({
                Data: { Type: 'UserJoined' },
                MessageType: 'SyncPlayGroupUpdate'
            })
        );

        expect(
            parseGeneralCommandData({
                Arguments: {
                    Bad: Number.NaN,
                    Good: 2,
                    NegInf: Number.NEGATIVE_INFINITY
                }
            })
        ).toStrictEqual({ Arguments: { Good: '2' } });

        client.dispose();
        noopClient.dispose();
    });

    test('reconnects with jittered capped exponential backoff, resets attempts on open, handles constructor/close errors, and stops cleanly at maxReconnectAttempts', async () => {
        vi.useFakeTimers();

        const sockets: FakeWebSocket[] = [];
        let shouldThrowOnCreate = false;
        const client = createJellyfinWebSocket({
            baseReconnectMs: 2_000,
            createWebSocket: (url) => {
                if (shouldThrowOnCreate) {
                    throw new Error('WebSocket unavailable');
                }

                const ws = new FakeWebSocket(url);

                sockets.push(ws);

                return ws;
            },
            handlers: {},
            maxReconnectMs: 30_000,
            random: () => 1
        });

        client.connect(AUTH_A);
        expect(sockets).toHaveLength(1);

        const expectedDelays = [2_000, 4_000, 8_000, 16_000, 30_000, 30_000];

        for (const delay of expectedDelays) {
            const current = sockets[sockets.length - 1];

            current?.emitClose();
            expect(current?.totalListeners()).toBe(0);

            await vi.advanceTimersByTimeAsync(delay - 1);

            const beforeCount = sockets.length;

            await vi.advanceTimersByTimeAsync(1);
            expect(sockets).toHaveLength(beforeCount + 1);
        }

        const recovered = sockets[sockets.length - 1];

        recovered?.emitOpen();
        expect(client.isConnected()).toBe(true);

        recovered?.emitClose();
        await vi.advanceTimersByTimeAsync(2_000);
        expect(sockets).toHaveLength(expectedDelays.length + 2);

        const postRecovery = sockets[sockets.length - 1];

        postRecovery?.emitOpen();
        shouldThrowOnCreate = true;
        postRecovery?.emitClose();
        await vi.advanceTimersByTimeAsync(2_000);
        expect(sockets).toHaveLength(expectedDelays.length + 2);
        expect(vi.getTimerCount()).toBe(1);

        shouldThrowOnCreate = false;
        await vi.advanceTimersByTimeAsync(4_000);
        expect(sockets).toHaveLength(expectedDelays.length + 3);

        sockets[sockets.length - 1]?.emitClose();
        expect(vi.getTimerCount()).toBe(1);
        client.connect(AUTH_B);
        expect(vi.getTimerCount()).toBe(0);
        expect(sockets).toHaveLength(expectedDelays.length + 4);

        const throwingCloseSocket = sockets[sockets.length - 1];

        if (throwingCloseSocket !== undefined) {
            throwingCloseSocket.throwOnClose = true;
        }

        client.dispose();
        expect(vi.getTimerCount()).toBe(0);
        expect(sockets.every((ws) => ws.totalListeners() === 0)).toBe(true);

        // Verify jitter applies [0.75 * cap, cap] and NaN random safely falls back to 1.0
        const jitterSockets: FakeWebSocket[] = [];
        let randomValue = 0;
        const jitterClient = createJellyfinWebSocket({
            baseReconnectMs: 2_000,
            createWebSocket: (url) => {
                const ws = new FakeWebSocket(url);

                jitterSockets.push(ws);

                return ws;
            },
            handlers: {},
            maxReconnectMs: 30_000,
            random: () => randomValue
        });

        jitterClient.connect(AUTH_A);
        jitterSockets[0]?.emitClose();
        await vi.advanceTimersByTimeAsync(1_499);
        expect(jitterSockets).toHaveLength(1);
        await vi.advanceTimersByTimeAsync(1);
        expect(jitterSockets).toHaveLength(2);

        randomValue = Number.NaN;
        jitterSockets[1]?.emitClose();
        await vi.advanceTimersByTimeAsync(3_999);
        expect(jitterSockets).toHaveLength(2);
        await vi.advanceTimersByTimeAsync(1);
        expect(jitterSockets).toHaveLength(3);
        jitterClient.dispose();

        // Verify default Math.random jitter path + bounded maxReconnectAttempts cap
        const randomSpy = vi.spyOn(Math, 'random').mockReturnValue(0.5);
        const cappedSockets: FakeWebSocket[] = [];
        const cappedStatuses: {
            readonly attempt: number;
            readonly status: WebSocketConnectionStatus;
        }[] = [];
        const cappedClient = createJellyfinWebSocket({
            baseReconnectMs: 1_000,
            createWebSocket: (url) => {
                const ws = new FakeWebSocket(url);

                cappedSockets.push(ws);

                return ws;
            },
            handlers: {
                onStatusChange: (status, attempt) => {
                    cappedStatuses.push({ attempt, status });
                }
            },
            maxReconnectAttempts: 2,
            maxReconnectMs: 8_000
        });

        cappedClient.connect(AUTH_A);
        // Attempt 1 scheduled (delay = 1000 * 0.875 = 875ms)
        cappedSockets[0]?.emitClose();
        await vi.advanceTimersByTimeAsync(875);
        expect(cappedSockets).toHaveLength(2);

        // Attempt 2 scheduled (delay = 2000 * 0.875 = 1750ms)
        cappedSockets[1]?.emitClose();
        await vi.advanceTimersByTimeAsync(1_750);
        expect(cappedSockets).toHaveLength(3);

        // 3rd consecutive close without open hits maxReconnectAttempts=2 -> disconnects with zero pending timers
        cappedSockets[2]?.emitClose();
        expect(vi.getTimerCount()).toBe(0);
        expect(cappedStatuses).toStrictEqual([
            { attempt: 1, status: 'reconnecting' },
            { attempt: 2, status: 'reconnecting' },
            { attempt: 0, status: 'disconnected' }
        ]);
        expect(randomSpy).toHaveBeenCalledTimes(2);
        cappedClient.dispose();
    });

    test('emits onStatusChange transitions across open, reconnect backoff, active/reconnecting disconnect, and dispose', async () => {
        vi.useFakeTimers();

        const sockets: FakeWebSocket[] = [];
        const events: {
            readonly attempt: number;
            readonly connectedAtEmit: boolean;
            readonly status: WebSocketConnectionStatus;
        }[] = [];
        let shouldThrowOnCreate = false;
        const client = createJellyfinWebSocket({
            baseReconnectMs: 1_000,
            createWebSocket: (url) => {
                if (shouldThrowOnCreate) {
                    throw new Error('Socket creation failed');
                }

                const ws = new FakeWebSocket(url);

                sockets.push(ws);

                return ws;
            },
            handlers: {
                onStatusChange: (status, attempt) => {
                    events.push({
                        attempt,
                        connectedAtEmit: client.isConnected(),
                        status
                    });
                }
            },
            maxReconnectMs: 8_000,
            random: () => 1
        });

        client.disconnect();
        expect(events).toStrictEqual([]);

        client.connect(AUTH_A);
        sockets[0]?.emitOpen();
        expect(events).toStrictEqual([
            { attempt: 0, connectedAtEmit: true, status: 'connected' }
        ]);

        sockets[0]?.emitClose();
        expect(events[1]).toStrictEqual({
            attempt: 1,
            connectedAtEmit: false,
            status: 'reconnecting'
        });

        await vi.advanceTimersByTimeAsync(1_000);
        sockets[1]?.emitClose();
        expect(events[2]).toStrictEqual({
            attempt: 2,
            connectedAtEmit: false,
            status: 'reconnecting'
        });

        shouldThrowOnCreate = true;
        await vi.advanceTimersByTimeAsync(2_000);
        expect(events[3]).toStrictEqual({
            attempt: 3,
            connectedAtEmit: false,
            status: 'reconnecting'
        });

        shouldThrowOnCreate = false;
        await vi.advanceTimersByTimeAsync(4_000);
        sockets[2]?.emitOpen();
        expect(events[4]).toStrictEqual({
            attempt: 0,
            connectedAtEmit: true,
            status: 'connected'
        });

        client.disconnect();
        client.disconnect();
        expect(events[5]).toStrictEqual({
            attempt: 0,
            connectedAtEmit: false,
            status: 'disconnected'
        });
        expect(events).toHaveLength(6);

        client.connect(AUTH_A);
        sockets[3]?.emitClose();
        expect(events[6]).toStrictEqual({
            attempt: 1,
            connectedAtEmit: false,
            status: 'reconnecting'
        });
        expect(vi.getTimerCount()).toBe(1);

        client.disconnect();
        expect(vi.getTimerCount()).toBe(0);
        expect(events[7]).toStrictEqual({
            attempt: 0,
            connectedAtEmit: false,
            status: 'disconnected'
        });

        const reentrantSockets: FakeWebSocket[] = [];
        const reentrantStatuses: WebSocketConnectionStatus[] = [];
        const reentrantClient = createJellyfinWebSocket({
            baseReconnectMs: 1_000,
            createWebSocket: (url) => {
                const ws = new FakeWebSocket(url);

                reentrantSockets.push(ws);

                return ws;
            },
            handlers: {
                onStatusChange: (status) => {
                    reentrantStatuses.push(status);

                    if (status === 'reconnecting') {
                        reentrantClient.disconnect();
                    }
                }
            }
        });

        reentrantClient.connect(AUTH_A);
        reentrantSockets[0]?.emitClose();
        expect(reentrantStatuses).toStrictEqual([
            'reconnecting',
            'disconnected'
        ]);
        expect(vi.getTimerCount()).toBe(0);

        client.connect(AUTH_B);
        sockets[4]?.emitOpen();
        client.dispose();
        client.dispose();
        expect(events[8]).toStrictEqual({
            attempt: 0,
            connectedAtEmit: true,
            status: 'connected'
        });
        expect(events[9]).toStrictEqual({
            attempt: 0,
            connectedAtEmit: false,
            status: 'disconnected'
        });
        expect(events).toHaveLength(10);
        reentrantClient.dispose();
    });
});
