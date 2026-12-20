import type { JellyfinAuthContext } from './client';
import type {
    GeneralCommandData,
    PlayRequestData,
    PlaystateRequestData,
    SyncPlayCommandData,
    SyncPlayGroupUpdateData
} from './types';

const WS_CONNECTING = 0;
const WS_OPEN = 1;
const DEFAULT_BASE_RECONNECT_MS = 2_000;
const DEFAULT_MAX_RECONNECT_MS = 30_000;
const DEFAULT_KEEPALIVE_TIMEOUT_SEC = 60;
const MIN_KEEPALIVE_INTERVAL_MS = 1_000;
const MAX_KEEPALIVE_INTERVAL_MS = 300_000;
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
    readonly maxReconnectMs?: number;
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

/**
 * Strip all trailing forward slashes from a pathname in linear time.
 * @param value - Input URL pathname string.
 * @returns Pathname without trailing '/' characters.
 */
function stripTrailingSlashes(value: string): string {
    let end = value.length;

    while (end > 0 && value[end - 1] === '/') {
        end -= 1;
    }

    return value.slice(0, end);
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

    if (!trimmedServer || !trimmedToken || !trimmedDeviceId) {
        return '';
    }

    let parsed: URL;

    try {
        parsed = new URL(trimmedServer);
    } catch {
        return '';
    }

    let wsProtocol: string;

    if (parsed.protocol === 'https:') {
        wsProtocol = 'wss:';
    } else if (parsed.protocol === 'http:') {
        wsProtocol = 'ws:';
    } else {
        return '';
    }

    const basePath = stripTrailingSlashes(parsed.pathname);
    const queryParts: string[] = [
        `ApiKey=${encodeRfc3986(trimmedToken)}`,
        `deviceId=${encodeRfc3986(trimmedDeviceId)}`
    ];
    const trimmedClient = identity?.client?.trim();
    const trimmedDevice = identity?.device?.trim();
    const trimmedVersion = identity?.version?.trim();

    if (trimmedClient) {
        queryParts.push(`client=${encodeRfc3986(trimmedClient)}`);
    }

    if (trimmedDevice) {
        queryParts.push(`device=${encodeRfc3986(trimmedDevice)}`);
    }

    if (trimmedVersion) {
        queryParts.push(`version=${encodeRfc3986(trimmedVersion)}`);
    }

    return `${wsProtocol}//${parsed.host}${basePath}/socket?${queryParts.join('&')}`;
}

/**
 * Check whether an unknown value is a non-null plain record object.
 * @param value - Unknown value to inspect.
 * @returns True when value is a non-null, non-array object.
 */
function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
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

interface ActiveSocket {
    readonly detach: () => void;
    readonly ws: WebSocketLike;
}

/**
 * Create a resilient Jellyfin WebSocket client supporting KeepAlive heartbeats,
 * exponential-backoff reconnection, and typed remote-control and SyncPlay dispatch.
 * @param deps - WebSocket factory, message handlers, and backoff timing configuration.
 * @returns Frozen JellyfinWebSocketClient lifecycle handle.
 */
export function createJellyfinWebSocket(
    deps: JellyfinWebSocketDeps
): JellyfinWebSocketClient {
    const createSocket: WebSocketFactory =
        deps.createWebSocket ??
        ((url: string): WebSocketLike => new WebSocket(url));
    const baseReconnectMs = deps.baseReconnectMs ?? DEFAULT_BASE_RECONNECT_MS;
    const maxReconnectMs = deps.maxReconnectMs ?? DEFAULT_MAX_RECONNECT_MS;

    let active: ActiveSocket | null = null;
    let activeAuthKey: string | null = null;
    let disposed = false;
    let keepAliveTimer: ReturnType<typeof setInterval> | undefined;
    let reconnectAttempt = 0;
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;

    /**
     * Cancel any active keepalive interval timer.
     */
    function clearKeepAlive(): void {
        if (keepAliveTimer !== undefined) {
            clearInterval(keepAliveTimer);
            keepAliveTimer = undefined;
        }
    }

    /**
     * Cancel any pending reconnect backoff timer.
     */
    function clearReconnect(): void {
        if (reconnectTimer !== undefined) {
            clearTimeout(reconnectTimer);
            reconnectTimer = undefined;
        }
    }

    /**
     * Send a Jellyfin KeepAlive frame when the active socket is open.
     */
    function sendKeepAlive(): void {
        if (active?.ws.readyState !== WS_OPEN) {
            return;
        }

        try {
            active.ws.send(KEEPALIVE_PAYLOAD);
        } catch {
            return;
        }
    }

    /**
     * Respond to Jellyfin's ForceKeepAlive directive and schedule periodic heartbeats.
     * @param data - Server timeout value in seconds from the ForceKeepAlive payload.
     */
    function handleForceKeepAlive(data: unknown): void {
        clearKeepAlive();
        sendKeepAlive();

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

        keepAliveTimer = setInterval(sendKeepAlive, intervalMs);
    }

    /**
     * Detach all event listeners from the active socket and optionally close it.
     * @param closeSocket - True to call socket.close() after detaching listeners.
     */
    function teardownSocket(closeSocket: boolean): void {
        clearKeepAlive();

        const current = active;

        if (!current) {
            return;
        }

        active = null;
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
     * Schedule an exponential-backoff reconnect attempt for the given auth context.
     * @param auth - Active Jellyfin authentication context.
     */
    function scheduleReconnect(auth: JellyfinAuthContext): void {
        clearReconnect();

        const delayMs = Math.min(
            maxReconnectMs,
            baseReconnectMs * 2 ** reconnectAttempt
        );

        reconnectAttempt += 1;
        reconnectTimer = setTimeout(() => {
            reconnectTimer = undefined;
            openSocket(auth);
        }, delayMs);
        deps.handlers.onStatusChange?.('reconnecting', reconnectAttempt);
    }

    /**
     * Reset reconnect backoff and notify listeners once a socket finishes opening.
     */
    function onOpen(): void {
        reconnectAttempt = 0;
        deps.handlers.onStatusChange?.('connected', 0);
    }

    /**
     * Ignore low-level socket error events since close events drive reconnection.
     */
    function onError(): void {
        return;
    }

    /**
     * Parse and route incoming Jellyfin WebSocket frames to registered handlers.
     * @param event - Incoming WebSocket message event.
     */
    function onMessage(event: unknown): void {
        const rawText = extractMessageText(event);

        if (!rawText) {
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
            handleForceKeepAlive(data);

            return;
        }

        if (!isRecord(data)) {
            return;
        }

        switch (messageType) {
            case 'GeneralCommand':
                deps.handlers.onGeneralCommand?.(data);
                break;
            case 'Play':
                deps.handlers.onPlay?.(data);
                break;
            case 'Playstate':
                deps.handlers.onPlaystate?.(data);
                break;
            case 'SyncPlayCommand':
                deps.handlers.onSyncPlayCommand?.(data);
                break;
            case 'SyncPlayGroupUpdate':
                deps.handlers.onSyncPlayGroupUpdate?.(data);
                break;
            default:
                break;
        }
    }

    /**
     * Construct and bind a new WebSocket connection for the provided auth context.
     * @param auth - Jellyfin authentication context.
     */
    function openSocket(auth: JellyfinAuthContext): void {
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

        if (!url) {
            activeAuthKey = null;

            return;
        }

        let nextSocket: WebSocketLike;

        try {
            nextSocket = createSocket(url);
        } catch {
            scheduleReconnect(auth);

            return;
        }

        const handleClose = (): void => {
            teardownSocket(false);
            scheduleReconnect(auth);
        };

        active = {
            detach: (): void => {
                nextSocket.removeEventListener('open', onOpen);
                nextSocket.removeEventListener('message', onMessage);
                nextSocket.removeEventListener('error', onError);
                nextSocket.removeEventListener('close', handleClose);
            },
            ws: nextSocket
        };
        nextSocket.addEventListener('open', onOpen);
        nextSocket.addEventListener('message', onMessage);
        nextSocket.addEventListener('error', onError);
        nextSocket.addEventListener('close', handleClose);
    }

    /**
     * Close the active connection, cancel all timers, and suppress automatic reconnection.
     */
    function disconnect(): void {
        const wasActive = active !== null || activeAuthKey !== null;

        activeAuthKey = null;
        reconnectAttempt = 0;
        clearReconnect();
        teardownSocket(true);

        if (wasActive) {
            deps.handlers.onStatusChange?.('disconnected', 0);
        }
    }

    /**
     * Connect or reconnect the WebSocket using the given Jellyfin authentication context.
     * No-ops when already connecting or open with identical credentials.
     * @param auth - Active Jellyfin authentication context.
     */
    function connect(auth: JellyfinAuthContext): void {
        if (disposed) {
            return;
        }

        const nextKey = buildAuthKey(auth);

        if (
            activeAuthKey === nextKey &&
            active !== null &&
            (active.ws.readyState === WS_CONNECTING ||
                active.ws.readyState === WS_OPEN)
        ) {
            return;
        }

        clearReconnect();
        teardownSocket(true);
        reconnectAttempt = 0;
        activeAuthKey = nextKey;
        openSocket(auth);
    }

    /**
     * Permanently shut down the WebSocket client and release all timers and listeners.
     */
    function dispose(): void {
        disposed = true;
        disconnect();
    }

    /**
     * Check whether the underlying WebSocket is currently in the OPEN state.
     * @returns True when the socket is open.
     */
    function isConnected(): boolean {
        return active?.ws.readyState === WS_OPEN;
    }

    return Object.freeze({
        connect,
        disconnect,
        dispose,
        isConnected
    });
}
