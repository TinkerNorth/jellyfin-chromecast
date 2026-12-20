import { afterEach, describe, expect, test, vi } from 'vitest';
import type { JellyfinAuthContext } from '../client';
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
    type WebSocketConnectionStatus,
    type WebSocketEventListener,
    type WebSocketEventType,
    type WebSocketLike
} from '../websocket';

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

/**
 * Deterministic in-memory WebSocketLike fake for lifecycle, timer, and listener leak tests.
 */
class FakeWebSocket implements WebSocketLike {
    public closeCalls = 0;
    public readyState = 0;
    public readonly sent: string[] = [];
    public throwOnClose = false;
    public throwOnSend = false;
    public readonly url: string;
    private readonly listeners = new Map<
        WebSocketEventType,
        Set<WebSocketEventListener>
    >();

    /**
     * Construct a FakeWebSocket capturing the requested connection URL.
     * @param url - WebSocket URL passed to the factory.
     */
    constructor(url: string) {
        this.url = url;
    }

    /**
     * Register an event listener for the given WebSocket event type.
     * @param type - Event type.
     * @param listener - Callback to register.
     */
    public addEventListener(
        type: WebSocketEventType,
        listener: WebSocketEventListener
    ): void {
        let set = this.listeners.get(type);

        if (!set) {
            set = new Set();
            this.listeners.set(type, set);
        }

        set.add(listener);
    }

    /**
     * Unregister an event listener for the given WebSocket event type.
     * @param type - Event type.
     * @param listener - Callback to remove.
     */
    public removeEventListener(
        type: WebSocketEventType,
        listener: WebSocketEventListener
    ): void {
        this.listeners.get(type)?.delete(listener);
    }

    /**
     * Record a sent frame or throw when configured to simulate send failure.
     * @param data - Outgoing WebSocket text frame.
     */
    public send(data: string): void {
        if (this.throwOnSend) {
            throw new Error('Socket send failed');
        }

        this.sent.push(data);
    }

    /**
     * Transition to CLOSED state or throw when configured to simulate close failure.
     */
    public close(): void {
        this.closeCalls += 1;
        this.readyState = 3;

        if (this.throwOnClose) {
            throw new Error('Socket close failed');
        }
    }

    /**
     * Transition to OPEN and dispatch the open event.
     */
    public emitOpen(): void {
        this.readyState = 1;
        this.dispatch('open', {});
    }

    /**
     * Dispatch a message event carrying the provided payload string.
     * @param data - Raw message string.
     */
    public emitMessage(data: string): void {
        this.dispatch('message', { data });
    }

    /**
     * Dispatch an arbitrary raw event payload to message listeners.
     * @param event - Arbitrary event value.
     */
    public emitRawMessage(event: unknown): void {
        this.dispatch('message', event);
    }

    /**
     * Dispatch an error event.
     */
    public emitError(): void {
        this.dispatch('error', {});
    }

    /**
     * Transition to CLOSED and dispatch a close event.
     */
    public emitClose(): void {
        this.readyState = 3;
        this.dispatch('close', {});
    }

    /**
     * Count all currently attached event listeners across every event type.
     * @returns Total attached listener count.
     */
    public totalListeners(): number {
        let count = 0;

        for (const set of this.listeners.values()) {
            count += set.size;
        }

        return count;
    }

    /**
     * Invoke registered listeners for an event type.
     * @param type - Event type to dispatch.
     * @param event - Event payload.
     */
    private dispatch(type: WebSocketEventType, event: unknown): void {
        const set = this.listeners.get(type);

        if (!set) {
            return;
        }

        for (const listener of [...set]) {
            listener(event);
        }
    }
}

afterEach(() => {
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

        // Partial identity & blank fields omitted cleanly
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
        const created: FakeWebSocket[] = [];

        /**
         * Global WebSocket test double capturing constructed instances.
         */
        class StubGlobalWebSocket extends FakeWebSocket {
            /**
             * Register each created socket in the test capture array.
             * @param url - WebSocket connection URL.
             */
            constructor(url: string) {
                super(url);
                created.push(this);
            }
        }

        vi.stubGlobal('WebSocket', StubGlobalWebSocket);

        const client = createJellyfinWebSocket({ handlers: {} });

        expect(Object.isFrozen(client)).toBe(true);
        expect(client.isConnected()).toBe(false);

        client.connect(AUTH_A);
        expect(created).toHaveLength(1);
        expect(created[0]?.url).toBe(
            'wss://jellyfin.example/socket?ApiKey=token-1&deviceId=device-1&client=Chromecast&device=Living%20Room&version=4.2.0'
        );
        expect(client.isConnected()).toBe(false);

        created[0]?.emitOpen();
        expect(client.isConnected()).toBe(true);

        client.dispose();
        expect(client.isConnected()).toBe(false);
        expect(created[0]?.totalListeners()).toBe(0);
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

        // Updating deviceName or clientVersion triggers a clean reconnect with updated identity params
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

        if (first) {
            first.throwOnSend = true;
        }

        await vi.advanceTimersByTimeAsync(30_000);
        expect(first?.sent).toHaveLength(10);

        if (first) {
            first.throwOnSend = false;
            first.readyState = 2;
        }

        await vi.advanceTimersByTimeAsync(30_000);
        expect(first?.sent).toHaveLength(10);

        client.disconnect();
        expect(vi.getTimerCount()).toBe(0);
    });

    test('dispatches Playstate, Play, GeneralCommand, SyncPlayCommand, and SyncPlayGroupUpdate while ignoring malformed or unknown frames', () => {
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
                Data: { ItemIds: ['item-1'], PlayCommand: 'PlayNow' },
                MessageType: 'Play'
            })
        );
        ws?.emitMessage(
            JSON.stringify({
                Data: { Arguments: { Volume: '50' }, Name: 'SetVolume' },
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
                Data: {
                    Command: 'Unpause',
                    GroupId: 'grp-1',
                    PositionTicks: 50_000_000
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

        expect(playstateEvents).toStrictEqual([
            { Command: 'Seek', SeekPositionTicks: 120_000_000 }
        ]);
        expect(playEvents).toStrictEqual([
            { ItemIds: ['item-1'], PlayCommand: 'PlayNow' }
        ]);
        expect(generalEvents).toStrictEqual([
            { Arguments: { Volume: '50' }, Name: 'SetVolume' },
            { Arguments: {}, Name: 'ReloadPreferences' },
            { Name: 'ToggleStats' },
            { Arguments: { Minutes: '30' }, Name: 'SetSleepTimer' },
            {
                Arguments: { loaderStyle: 'ring-nord' },
                Name: 'PreviewPreferences'
            }
        ]);
        expect(syncPlayCommands).toStrictEqual([
            {
                Command: 'Unpause',
                GroupId: 'grp-1',
                PositionTicks: 50_000_000
            }
        ]);
        expect(syncPlayUpdates).toStrictEqual([
            {
                Data: { State: 'Playing' },
                GroupId: 'grp-1',
                Type: 'StateUpdate'
            }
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

        client.dispose();
        noopClient.dispose();
    });

    test('reconnects with capped exponential backoff, resets attempts on open, handles constructor/close errors, and leaks zero timers or listeners', async () => {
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
            maxReconnectMs: 30_000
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

        if (throwingCloseSocket) {
            throwingCloseSocket.throwOnClose = true;
        }

        client.dispose();
        expect(vi.getTimerCount()).toBe(0);
        expect(sockets.every((ws) => ws.totalListeners() === 0)).toBe(true);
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
            maxReconnectMs: 8_000
        });

        // Disconnecting before any connect attempt should not emit disconnected
        client.disconnect();
        expect(events).toStrictEqual([]);

        client.connect(AUTH_A);
        sockets[0]?.emitOpen();
        expect(events).toStrictEqual([
            { attempt: 0, connectedAtEmit: true, status: 'connected' }
        ]);

        // Socket closes -> reconnecting attempt 1
        sockets[0]?.emitClose();
        expect(events[1]).toStrictEqual({
            attempt: 1,
            connectedAtEmit: false,
            status: 'reconnecting'
        });

        // First retry creates socket 1 which fails -> reconnecting attempt 2
        await vi.advanceTimersByTimeAsync(1_000);
        sockets[1]?.emitClose();
        expect(events[2]).toStrictEqual({
            attempt: 2,
            connectedAtEmit: false,
            status: 'reconnecting'
        });

        // Second retry throws in constructor -> reconnecting attempt 3
        shouldThrowOnCreate = true;
        await vi.advanceTimersByTimeAsync(2_000);
        expect(events[3]).toStrictEqual({
            attempt: 3,
            connectedAtEmit: false,
            status: 'reconnecting'
        });

        // Third retry succeeds and opens -> resets attempt and emits connected
        shouldThrowOnCreate = false;
        await vi.advanceTimersByTimeAsync(4_000);
        sockets[2]?.emitOpen();
        expect(events[4]).toStrictEqual({
            attempt: 0,
            connectedAtEmit: true,
            status: 'connected'
        });

        // Explicit disconnect while open emits disconnected once with isConnected() === false
        client.disconnect();
        client.disconnect();
        expect(events[5]).toStrictEqual({
            attempt: 0,
            connectedAtEmit: false,
            status: 'disconnected'
        });
        expect(events).toHaveLength(6);

        // Disconnect while waiting on a reconnect timer (active === null, activeAuthKey !== null)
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

        // Re-entrant disconnect inside onStatusChange('reconnecting') cancels scheduled timer cleanly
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

        // dispose() emits disconnected once when connected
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
