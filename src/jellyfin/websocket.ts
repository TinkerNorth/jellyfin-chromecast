import { isRecord } from '../domain/guards';
import type {
    GeneralCommandData,
    PlayRequestData,
    PlaystateRequestData,
    SyncPlayCommandData,
    SyncPlayGroupUpdateData
} from '../domain/jellyfinTypes';
import {
    stripTrailingSlashes,
    type JellyfinAuthContext
} from '../domain/serverUrl';
import {
    parseGeneralCommandData,
    parsePlayRequestData,
    parsePlaystateRequestData,
    parseSyncPlayCommandData,
    parseSyncPlayGroupUpdateData
} from './wsParsers';

const WS_CONNECTING = 0;
const WS_OPEN = 1;
const DEFAULT_BASE_RECONNECT_MS = 2_000;
const DEFAULT_MAX_RECONNECT_MS = 30_000;
const DEFAULT_MAX_RECONNECT_ATTEMPTS = 12;
const DEFAULT_KEEPALIVE_TIMEOUT_SEC = 60;
const MIN_KEEPALIVE_INTERVAL_MS = 1_000;
const MAX_KEEPALIVE_INTERVAL_MS = 300_000;
const JITTER_FLOOR_FACTOR = 0.75;
const JITTER_SPAN_FACTOR = 0.25;
const KEEPALIVE_PAYLOAD = JSON.stringify({ MessageType: 'KeepAlive' });

export type WebSocketEventType = 'close' | 'error' | 'message' | 'open';

export type WebSocketEventListener = (event: unknown) => void;

export interface WebSocketLike {
    readonly addEventListener: (
        type: WebSocketEventType,
        listener: WebSocketEventListener
    ) => void;
    readonly close: (code?: number, reason?: string) => void;
    readonly readyState: number;
    readonly removeEventListener: (
        type: WebSocketEventType,
        listener: WebSocketEventListener
    ) => void;
    readonly send: (data: string) => void;
}

export type WebSocketFactory = (url: string) => WebSocketLike;

export type WebSocketConnectionStatus =
    'connected' | 'disconnected' | 'reconnecting';

export interface JellyfinWebSocketHandlers {
    readonly onGeneralCommand?: (data: GeneralCommandData) => void;
    readonly onPlay?: (data: PlayRequestData) => void;
    readonly onPlaystate?: (data: PlaystateRequestData) => void;
    readonly onStatusChange?: (
        status: WebSocketConnectionStatus,
        attempt: number
    ) => void;
    readonly onSyncPlayCommand?: (data: SyncPlayCommandData) => void;
    readonly onSyncPlayGroupUpdate?: (data: SyncPlayGroupUpdateData) => void;
}

export interface JellyfinWebSocketDeps {
    readonly baseReconnectMs?: number;
    readonly createWebSocket?: WebSocketFactory;
    readonly handlers: JellyfinWebSocketHandlers;
    readonly maxReconnectAttempts?: number;
    readonly maxReconnectMs?: number;
    readonly random?: () => number;
}

export interface JellyfinWebSocketClient {
    readonly connect: (auth: JellyfinAuthContext) => void;
    readonly disconnect: () => void;
    readonly dispose: () => void;
    readonly isConnected: () => boolean;
}

export interface WebSocketIdentityParams {
    readonly client?: string;
    readonly device?: string;
    readonly version?: string;
}

interface ActiveSocket {
    readonly detach: () => void;
    readonly ws: WebSocketLike;
}

/**
 * Percent-encode a query value strictly per RFC 3986 unreserved characters (A-Z, a-z, 0-9, '-', '.', '_', '~').
 * Encodes !, ', (, ), and * on top of encodeURIComponent so every encoded value matches ^[A-Za-z0-9._~%-]+$.
 * @param value - Raw query parameter value.
 * @returns Strictly RFC 3986 percent-encoded string.
 */
function encodeRfc3986(value: string): string {
    return encodeURIComponent(value).replace(
        /[!'()*]/g,
        (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`
    );
}

/**
 * Map an HTTP(S) URL protocol string to its WebSocket protocol counterpart.
 * @param protocol - Parsed URL protocol including trailing colon.
 * @returns 'wss:', 'ws:', or null for unsupported protocols.
 */
function resolveWebSocketProtocol(protocol: string): 'ws:' | 'wss:' | null {
    if (protocol === 'https:') {
        return 'wss:';
    }

    if (protocol === 'http:') {
        return 'ws:';
    }

    return null;
}

/**
 * Append optional trimmed RFC 3986 identity query parameters when present.
 * @param queryParts - Destination query parameter list.
 * @param identity - Optional client/device/version identity parameters.
 */
function appendIdentityParams(
    queryParts: string[],
    identity?: WebSocketIdentityParams
): void {
    const optionalFields: readonly (readonly [string, string | undefined])[] = [
        ['client', identity?.client],
        ['device', identity?.device],
        ['version', identity?.version]
    ];

    for (const [key, rawValue] of optionalFields) {
        const trimmed = rawValue?.trim();

        if (trimmed !== undefined && trimmed.length > 0) {
            queryParts.push(`${key}=${encodeRfc3986(trimmed)}`);
        }
    }
}

/**
 * Build a Jellyfin WebSocket URL from an HTTP(S) server address, session credentials, and optional device identity.
 * Maps https: to wss: and http: to ws:, preserves any base path, strictly RFC 3986 percent-encodes query values,
 * and rejects unsupported protocols.
 * @param serverAddress - Jellyfin server origin/base URL.
 * @param accessToken - Active Jellyfin API access token.
 * @param deviceId - Stable Jellyfin device identifier.
 * @param identity - Optional client, device, and version identity parameters for reverse-proxy session binding.
 * @returns WebSocket endpoint URL, or empty string when inputs are invalid.
 */
export function buildWebSocketUrl(
    serverAddress: string,
    accessToken: string,
    deviceId: string,
    identity?: WebSocketIdentityParams
): string {
    const trimmedServer = serverAddress.trim();
    const trimmedToken = accessToken.trim();
    const trimmedDeviceId = deviceId.trim();

    if (
        trimmedServer.length === 0 ||
        trimmedToken.length === 0 ||
        trimmedDeviceId.length === 0
    ) {
        return '';
    }

    let parsed: URL;

    try {
        parsed = new URL(trimmedServer);
    } catch {
        return '';
    }

    const wsProtocol = resolveWebSocketProtocol(parsed.protocol);

    if (wsProtocol === null) {
        return '';
    }

    const basePath = stripTrailingSlashes(parsed.pathname);
    const queryParts: string[] = [
        `ApiKey=${encodeRfc3986(trimmedToken)}`,
        `deviceId=${encodeRfc3986(trimmedDeviceId)}`
    ];

    appendIdentityParams(queryParts, identity);

    return `${wsProtocol}//${parsed.host}${basePath}/socket?${queryParts.join('&')}`;
}

/**
 * Extract the raw JSON message string from a WebSocket message event.
 * @param event - Incoming WebSocket event payload.
 * @returns String message data, or null for non-string or malformed events.
 */
function extractMessageText(event: unknown): string | null {
    if (!isRecord(event)) {
        return null;
    }

    const raw = event['data'];

    return typeof raw === 'string' ? raw : null;
}

/**
 * Build a stable deduplication key for a Jellyfin authentication context.
 * @param auth - Jellyfin authentication context.
 * @returns Pipe-delimited identity key covering serverAddress, accessToken, deviceId, deviceName, and clientVersion.
 */
function buildAuthKey(auth: JellyfinAuthContext): string {
    return `${auth.serverAddress.trim()}|${auth.accessToken.trim()}|${auth.deviceId.trim()}|${auth.deviceName.trim()}|${auth.clientVersion.trim()}`;
}

/**
 * Compute a jittered exponential backoff delay bounded within [0.75 * cap, cap].
 * @param baseMs - Initial backoff duration in milliseconds.
 * @param maxMs - Upper backoff ceiling in milliseconds.
 * @param attempt - Zero-based retry attempt index.
 * @param randomValue - Random scalar in [0, 1].
 * @returns Jittered delay in milliseconds.
 */
function computeJitteredBackoffMs(
    baseMs: number,
    maxMs: number,
    attempt: number,
    randomValue: number
): number {
    const capped = Math.min(maxMs, baseMs * 2 ** attempt);
    const clampedRandom = Number.isFinite(randomValue)
        ? Math.min(1, Math.max(0, randomValue))
        : 1;

    return Math.round(
        capped * (JITTER_FLOOR_FACTOR + JITTER_SPAN_FACTOR * clampedRandom)
    );
}

/**
 * Stateful Jellyfin WebSocket lifecycle controller with KeepAlive heartbeats,
 * jittered capped exponential backoff, bounded retry exhaustion, and validated command dispatch.
 */
export class JellyfinWebSocketController implements JellyfinWebSocketClient {
    private active: ActiveSocket | null = null;
    private activeAuthKey: string | null = null;
    private readonly baseReconnectMs: number;
    private readonly createSocket: WebSocketFactory;
    private disposed = false;
    private readonly handlers: JellyfinWebSocketHandlers;
    private keepAliveTimer: ReturnType<typeof setInterval> | undefined;
    private readonly maxReconnectAttempts: number;
    private readonly maxReconnectMs: number;
    private readonly random: () => number;
    private reconnectAttempt = 0;
    private reconnectTimer: ReturnType<typeof setTimeout> | undefined;

    /**
     * Construct a JellyfinWebSocketController from dependencies and timing options.
     * @param deps - WebSocket factory, message handlers, and reconnect configuration.
     */
    public constructor(deps: JellyfinWebSocketDeps) {
        this.createSocket =
            deps.createWebSocket ??
            ((url: string): WebSocketLike => new WebSocket(url));
        this.baseReconnectMs =
            deps.baseReconnectMs ?? DEFAULT_BASE_RECONNECT_MS;
        this.maxReconnectMs = deps.maxReconnectMs ?? DEFAULT_MAX_RECONNECT_MS;
        this.maxReconnectAttempts =
            deps.maxReconnectAttempts ?? DEFAULT_MAX_RECONNECT_ATTEMPTS;
        this.random = deps.random ?? ((): number => Math.random());
        this.handlers = deps.handlers;
    }

    /**
     * Connect or reconnect the WebSocket using the given Jellyfin authentication context.
     * No-ops when already connecting or open with identical credentials.
     * @param auth - Active Jellyfin authentication context.
     */
    public readonly connect = (auth: JellyfinAuthContext): void => {
        if (this.disposed) {
            return;
        }

        const nextKey = buildAuthKey(auth);

        if (
            this.activeAuthKey === nextKey &&
            this.active !== null &&
            (this.active.ws.readyState === WS_CONNECTING ||
                this.active.ws.readyState === WS_OPEN)
        ) {
            return;
        }

        this.clearReconnect();
        this.teardownSocket(true);
        this.reconnectAttempt = 0;
        this.activeAuthKey = nextKey;
        this.openSocket(auth);
    };

    /**
     * Close the active connection, cancel all timers, and suppress automatic reconnection.
     */
    public readonly disconnect = (): void => {
        const wasActive = this.active !== null || this.activeAuthKey !== null;

        this.activeAuthKey = null;
        this.reconnectAttempt = 0;
        this.clearReconnect();
        this.teardownSocket(true);

        if (wasActive) {
            this.handlers.onStatusChange?.('disconnected', 0);
        }
    };

    /**
     * Permanently shut down the WebSocket client and release all timers and listeners.
     */
    public readonly dispose = (): void => {
        this.disposed = true;
        this.disconnect();
    };

    /**
     * Check whether the underlying WebSocket is currently in the OPEN state.
     * @returns True when the socket is open.
     */
    public readonly isConnected = (): boolean =>
        this.active?.ws.readyState === WS_OPEN;

    /**
     * Cancel any active keepalive interval timer.
     */
    private clearKeepAlive(): void {
        if (this.keepAliveTimer !== undefined) {
            clearInterval(this.keepAliveTimer);
            this.keepAliveTimer = undefined;
        }
    }

    /**
     * Cancel any pending reconnect backoff timer.
     */
    private clearReconnect(): void {
        if (this.reconnectTimer !== undefined) {
            clearTimeout(this.reconnectTimer);
            this.reconnectTimer = undefined;
        }
    }

    /**
     * Send a Jellyfin KeepAlive frame when the active socket is open.
     */
    private readonly sendKeepAlive = (): void => {
        if (this.active?.ws.readyState !== WS_OPEN) {
            return;
        }

        try {
            this.active.ws.send(KEEPALIVE_PAYLOAD);
        } catch {
            return;
        }
    };

    /**
     * Respond to Jellyfin's ForceKeepAlive directive and schedule periodic heartbeats.
     * @param data - Server timeout value in seconds from the ForceKeepAlive payload.
     */
    private handleForceKeepAlive(data: unknown): void {
        this.clearKeepAlive();
        this.sendKeepAlive();

        const timeoutSec =
            typeof data === 'number' && Number.isFinite(data) && data > 0
                ? data
                : DEFAULT_KEEPALIVE_TIMEOUT_SEC;
        const intervalMs = Math.min(
            MAX_KEEPALIVE_INTERVAL_MS,
            Math.max(
                MIN_KEEPALIVE_INTERVAL_MS,
                Math.floor((timeoutSec * 1_000) / 2)
            )
        );

        this.keepAliveTimer = setInterval(this.sendKeepAlive, intervalMs);
    }

    /**
     * Detach all event listeners from the active socket and optionally close it.
     * @param closeSocket - True to call socket.close() after detaching listeners.
     */
    private teardownSocket(closeSocket: boolean): void {
        this.clearKeepAlive();

        const current = this.active;

        if (current === null) {
            return;
        }

        this.active = null;
        current.detach();

        if (closeSocket) {
            try {
                current.ws.close();
            } catch {
                return;
            }
        }
    }

    /**
     * Schedule a jittered exponential-backoff reconnect attempt unless consecutive retries hit the cap.
     * @param auth - Active Jellyfin authentication context.
     */
    private scheduleReconnect(auth: JellyfinAuthContext): void {
        this.clearReconnect();

        if (this.reconnectAttempt >= this.maxReconnectAttempts) {
            this.activeAuthKey = null;
            this.reconnectAttempt = 0;
            this.handlers.onStatusChange?.('disconnected', 0);

            return;
        }

        const delayMs = computeJitteredBackoffMs(
            this.baseReconnectMs,
            this.maxReconnectMs,
            this.reconnectAttempt,
            this.random()
        );

        this.reconnectAttempt += 1;
        this.reconnectTimer = setTimeout(() => {
            this.reconnectTimer = undefined;
            this.openSocket(auth);
        }, delayMs);
        this.handlers.onStatusChange?.('reconnecting', this.reconnectAttempt);
    }

    /**
     * Reset reconnect backoff and notify listeners once a socket finishes opening.
     */
    private readonly onOpen = (): void => {
        this.reconnectAttempt = 0;
        this.handlers.onStatusChange?.('connected', 0);
    };

    /**
     * Ignore low-level socket error events since close events drive reconnection.
     */
    private readonly onError = (): void => {
        return;
    };

    /**
     * Dispatch a validated WebSocket data record to its matching typed handler.
     * @param messageType - Jellyfin WebSocket MessageType name.
     * @param data - Validated plain object record from message.Data.
     */
    private dispatchTypedFrame(
        messageType: string,
        data: Readonly<Record<string, unknown>>
    ): void {
        switch (messageType) {
            case 'GeneralCommand':
                this.handlers.onGeneralCommand?.(parseGeneralCommandData(data));
                break;
            case 'Play':
                this.handlers.onPlay?.(parsePlayRequestData(data));
                break;
            case 'Playstate':
                this.handlers.onPlaystate?.(parsePlaystateRequestData(data));
                break;
            case 'SyncPlayCommand':
                this.handlers.onSyncPlayCommand?.(
                    parseSyncPlayCommandData(data)
                );
                break;
            case 'SyncPlayGroupUpdate':
                this.handlers.onSyncPlayGroupUpdate?.(
                    parseSyncPlayGroupUpdateData(data)
                );
                break;
            default:
                break;
        }
    }

    /**
     * Parse and route incoming Jellyfin WebSocket frames to registered handlers.
     * @param event - Incoming WebSocket message event.
     */
    private readonly onMessage = (event: unknown): void => {
        const rawText = extractMessageText(event);

        if (rawText === null || rawText.length === 0) {
            return;
        }

        let parsed: unknown;

        try {
            parsed = JSON.parse(rawText);
        } catch {
            return;
        }

        if (!isRecord(parsed)) {
            return;
        }

        const messageType = parsed['MessageType'];
        const data = parsed['Data'];

        if (typeof messageType !== 'string') {
            return;
        }

        if (messageType === 'ForceKeepAlive') {
            this.handleForceKeepAlive(data);

            return;
        }

        if (isRecord(data)) {
            this.dispatchTypedFrame(messageType, data);
        }
    };

    /**
     * Construct and bind a new WebSocket connection for the provided auth context.
     * @param auth - Jellyfin authentication context.
     */
    private openSocket(auth: JellyfinAuthContext): void {
        const url = buildWebSocketUrl(
            auth.serverAddress,
            auth.accessToken,
            auth.deviceId,
            {
                client: 'Chromecast',
                device: auth.deviceName,
                version: auth.clientVersion
            }
        );

        if (url.length === 0) {
            this.activeAuthKey = null;

            return;
        }

        let nextSocket: WebSocketLike;

        try {
            nextSocket = this.createSocket(url);
        } catch {
            this.scheduleReconnect(auth);

            return;
        }

        const handleClose = (): void => {
            this.teardownSocket(false);
            this.scheduleReconnect(auth);
        };

        this.active = {
            detach: (): void => {
                nextSocket.removeEventListener('open', this.onOpen);
                nextSocket.removeEventListener('message', this.onMessage);
                nextSocket.removeEventListener('error', this.onError);
                nextSocket.removeEventListener('close', handleClose);
            },
            ws: nextSocket
        };
        nextSocket.addEventListener('open', this.onOpen);
        nextSocket.addEventListener('message', this.onMessage);
        nextSocket.addEventListener('error', this.onError);
        nextSocket.addEventListener('close', handleClose);
    }
}

/**
 * Create a resilient Jellyfin WebSocket client supporting KeepAlive heartbeats,
 * jittered exponential-backoff reconnection, and typed remote-control and SyncPlay dispatch.
 * @param deps - WebSocket factory, message handlers, and backoff timing configuration.
 * @returns Frozen JellyfinWebSocketClient lifecycle handle.
 */
export function createJellyfinWebSocket(
    deps: JellyfinWebSocketDeps
): JellyfinWebSocketClient {
    const controller = new JellyfinWebSocketController(deps);

    return Object.freeze({
        connect: controller.connect,
        disconnect: controller.disconnect,
        dispose: controller.dispose,
        isConnected: controller.isConnected
    });
}
