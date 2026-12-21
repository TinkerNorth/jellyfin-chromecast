import {
    buildServerUrl,
    isSameServerOrigin,
    type JellyfinAuthContext
} from '../domain/serverUrl';

export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

export interface JellyfinClientOptions {
    readonly optionalRequestTimeoutMs?: number;
    readonly requestTimeoutMs?: number;
}

export const BITRATE_TEST_INITIAL_BYTES = 500_000;
export const BITRATE_TEST_LIMIT_BYTES = 10_000_000;
export const BITRATE_TEST_MIN_CEILING_BYTES = 1_000_000;
export const BITRATE_TEST_TIMEOUT_MS = 5_000;
export const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;
export const OPTIONAL_REQUEST_TIMEOUT_MS = 3_000;

/**
 * Return a monotonic timestamp in milliseconds via performance.now(), falling back to Date.now().
 * @returns Current timestamp in milliseconds.
 */
export function defaultNowMs(): number {
    return typeof performance !== 'undefined' &&
        typeof performance.now === 'function'
        ? performance.now()
        : Date.now();
}

/**
 * Build the Jellyfin MediaBrowser Authorization header value.
 * @param auth - Active Jellyfin authentication context.
 * @returns Formatted Authorization header string.
 */
export function buildAuthorizationHeader(auth: JellyfinAuthContext): string {
    const entries: readonly (readonly [string, string])[] = [
        ['Client', 'Chromecast'],
        ['Device', auth.deviceName],
        ['DeviceId', auth.deviceId],
        ['Version', auth.clientVersion],
        ['Token', auth.accessToken]
    ];
    const fields = entries
        .map(([key, value]) => `${key}="${encodeURIComponent(value)}"`)
        .join(', ');

    return `MediaBrowser ${fields}`;
}

/**
 * Resolve an absolute HTTP(S) URL as-is or join a server-relative path onto serverAddress.
 * @param serverAddress - Jellyfin server base URL.
 * @param url - Absolute or server-relative resource URL.
 * @returns Resolved resource URL.
 */
export function resolveResourceUrl(serverAddress: string, url: string): string {
    const trimmed = url.trim();

    if (/^https?:\/\//i.test(trimmed)) {
        return trimmed;
    }

    return buildServerUrl(serverAddress, trimmed);
}

/**
 * HTTP error thrown when a Jellyfin server endpoint responds with a non-2xx status.
 */
export class JellyfinHttpError extends Error {
    public readonly status: number;
    public readonly url: string;

    /**
     * Construct a JellyfinHttpError.
     * @param status - HTTP status code.
     * @param url - Request URL.
     * @param detail - Optional status text.
     */
    public constructor(status: number, url: string, detail?: string) {
        const suffix =
            detail !== undefined && detail.length > 0 ? ` ${detail}` : '';

        super(`Jellyfin request failed (${status}${suffix}): ${url}`);
        this.name = 'JellyfinHttpError';
        this.status = status;
        this.url = url;
    }
}

/**
 * Error thrown when a Jellyfin server request exceeds its timeout budget.
 */
export class JellyfinTimeoutError extends Error {
    public readonly timeoutMs: number;
    public readonly url: string;

    /**
     * Construct a JellyfinTimeoutError.
     * @param url - Request URL that timed out.
     * @param timeoutMs - Timeout duration in milliseconds.
     */
    public constructor(url: string, timeoutMs: number) {
        super(`Jellyfin request timed out after ${timeoutMs}ms: ${url}`);
        this.name = 'JellyfinTimeoutError';
        this.timeoutMs = timeoutMs;
        this.url = url;
    }
}

/**
 * Create an AbortSignal bounded by a timeout and optionally linked to an external AbortSignal.
 * @param timeoutMs - Timeout budget in milliseconds.
 * @param externalSignal - Optional caller AbortSignal whose cancellation propagates immediately.
 * @returns Frozen handle exposing the combined signal, timeout predicate, and cleanup callback.
 */
export function createTimeoutSignal(
    timeoutMs: number,
    externalSignal?: AbortSignal
): Readonly<{
    cleanup: () => void;
    didTimeout: () => boolean;
    signal: AbortSignal;
}> {
    const controller = new AbortController();
    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const onExternalAbort = (): void => {
        clearTimeout(timer);
        controller.abort();
    };

    if (externalSignal?.aborted === true) {
        controller.abort();
    } else {
        timer = setTimeout(() => {
            timedOut = true;
            externalSignal?.removeEventListener('abort', onExternalAbort);
            controller.abort();
        }, timeoutMs);

        if (externalSignal !== undefined) {
            externalSignal.addEventListener('abort', onExternalAbort, {
                once: true
            });
        }
    }

    const cleanup = (): void => {
        clearTimeout(timer);
        externalSignal?.removeEventListener('abort', onExternalAbort);
    };

    return Object.freeze({
        cleanup,
        didTimeout: (): boolean => timedOut,
        signal: controller.signal
    });
}

/**
 * Check whether an error is a Jellyfin 404 Not Found or 405 Method Not Allowed HTTP error.
 * @param error - Caught error value.
 * @returns True when the error represents HTTP 404 or 405 from Jellyfin.
 */
export function isNotFoundOrMethodNotAllowed(error: unknown): boolean {
    return (
        error instanceof JellyfinHttpError &&
        (error.status === 404 || error.status === 405)
    );
}

/**
 * Parse a verified HTTP Response body as unknown JSON, cleanly returning null on 204/205 or empty bodies.
 * @param response - Verified 2xx fetch Response.
 * @returns Decoded JSON value, or null when the body is empty or No Content.
 */
async function parseJsonResponseBody(response: Response): Promise<unknown> {
    if (response.status === 204 || response.status === 205) {
        return null;
    }

    const rawText = await response.text();

    if (rawText.trim().length === 0) {
        return null;
    }

    const parsed: unknown = JSON.parse(rawText);

    return parsed;
}

/**
 * Construct a RequestInit object omitting undefined optional fields for exactOptionalPropertyTypes compliance.
 * @param method - HTTP verb.
 * @param headers - Optional request headers.
 * @param body - Optional JSON-serializable body.
 * @param signal - Optional active AbortSignal.
 * @param keepalive - Optional keepalive flag.
 * @returns Fetch RequestInit object.
 */
function buildRequestInit(
    method: 'DELETE' | 'GET' | 'POST',
    headers: Readonly<Record<string, string>> | undefined,
    body: unknown,
    signal: AbortSignal | undefined,
    keepalive: boolean
): RequestInit {
    return {
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        ...(headers !== undefined ? { headers } : {}),
        ...(keepalive ? { keepalive: true } : {}),
        method,
        ...(signal !== undefined ? { signal } : {})
    };
}

/**
 * Low-level HTTP transport handling Jellyfin authentication headers, unified timeouts,
 * empty/204 JSON responses, same-origin resource fetches, and BitrateTest measurement.
 */
export class JellyfinTransport {
    public readonly auth: JellyfinAuthContext;
    public readonly optionalRequestTimeoutMs: number;
    public readonly requestTimeoutMs: number;

    private readonly authHeader: string;
    private readonly fetchFn: FetchFn;
    private readonly nowMs: () => number;

    /**
     * Construct a JellyfinTransport bound to an auth context and fetch implementation.
     * @param auth - Jellyfin authentication context.
     * @param fetchFn - Fetch implementation.
     * @param nowMs - Clock function returning milliseconds.
     * @param options - Optional timeout overrides.
     */
    public constructor(
        auth: JellyfinAuthContext,
        fetchFn: FetchFn,
        nowMs: () => number,
        options?: JellyfinClientOptions
    ) {
        this.auth = auth;
        this.authHeader = buildAuthorizationHeader(auth);
        this.fetchFn = fetchFn;
        this.nowMs = nowMs;
        this.requestTimeoutMs =
            options?.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
        this.optionalRequestTimeoutMs =
            options?.optionalRequestTimeoutMs ?? OPTIONAL_REQUEST_TIMEOUT_MS;
    }

    /**
     * Perform an authenticated request and validate the HTTP status.
     * @param method - HTTP verb.
     * @param path - Relative Jellyfin endpoint path.
     * @param body - Optional JSON-serializable body.
     * @param signal - Optional AbortSignal.
     * @param keepalive - Keep request alive during page unload/shutdown.
     * @returns Verified Response object.
     */
    public async request(
        method: 'DELETE' | 'GET' | 'POST',
        path: string,
        body?: unknown,
        signal?: AbortSignal,
        keepalive = false
    ): Promise<Response> {
        const url = buildServerUrl(this.auth.serverAddress, path);

        return this.runWithTimeout(
            url,
            this.requestTimeoutMs,
            signal,
            keepalive,
            (activeSignal) =>
                this.sendAuthorizedRequest(
                    method,
                    url,
                    body,
                    activeSignal,
                    keepalive
                )
        );
    }

    /**
     * Perform an authenticated request and decode its JSON body as unknown within a single timeout budget.
     * @param method - HTTP verb.
     * @param path - Relative Jellyfin endpoint path.
     * @param body - Optional JSON-serializable payload.
     * @param signal - Optional AbortSignal.
     * @param timeoutMs - Timeout budget in milliseconds.
     * @returns Parsed JSON value or null on 204/empty body.
     */
    public async requestJson(
        method: 'GET' | 'POST',
        path: string,
        body?: unknown,
        signal?: AbortSignal,
        timeoutMs = this.requestTimeoutMs
    ): Promise<unknown> {
        const url = buildServerUrl(this.auth.serverAddress, path);

        return this.runWithTimeout(
            url,
            timeoutMs,
            signal,
            false,
            async (activeSignal): Promise<unknown> => {
                const response = await this.sendAuthorizedRequest(
                    method,
                    url,
                    body,
                    activeSignal,
                    false
                );

                return parseJsonResponseBody(response);
            }
        );
    }

    /**
     * Perform an authenticated JSON request and decode it through a strongly typed runtime validator.
     * @param method - HTTP verb.
     * @param path - Relative Jellyfin endpoint path.
     * @param decoder - Runtime validator converting unknown JSON into T.
     * @param body - Optional JSON-serializable request payload.
     * @param signal - Optional AbortSignal.
     * @param timeoutMs - Timeout budget in milliseconds.
     * @returns Validated value of type T.
     */
    public async requestValidatedJson<T>(
        method: 'GET' | 'POST',
        path: string,
        decoder: (raw: unknown) => T,
        body?: unknown,
        signal?: AbortSignal,
        timeoutMs = this.requestTimeoutMs
    ): Promise<T> {
        const raw = await this.requestJson(
            method,
            path,
            body,
            signal,
            timeoutMs
        );

        return decoder(raw);
    }

    /**
     * Fetch and decode a subtitle or media resource within a single timeout, attaching Authorization only for same-server URLs.
     * @param url - Absolute or server-relative resource URL.
     * @param signal - Optional AbortSignal.
     * @param readBody - Body decoder invoked on the verified Response.
     * @returns Decoded resource payload.
     */
    public async fetchResource<T>(
        url: string,
        signal: AbortSignal | undefined,
        readBody: (response: Response) => Promise<T>
    ): Promise<T> {
        const resolvedUrl = resolveResourceUrl(this.auth.serverAddress, url);
        const sameOrigin = isSameServerOrigin(
            this.auth.serverAddress,
            resolvedUrl
        );

        return this.runWithTimeout(
            resolvedUrl,
            this.requestTimeoutMs,
            signal,
            false,
            async (activeSignal): Promise<T> => {
                const init = buildRequestInit(
                    'GET',
                    sameOrigin ? { Authorization: this.authHeader } : undefined,
                    undefined,
                    activeSignal,
                    false
                );
                const response = await this.fetchFn(resolvedUrl, init);

                if (!response.ok) {
                    throw new JellyfinHttpError(
                        response.status,
                        resolvedUrl,
                        response.statusText
                    );
                }

                return readBody(response);
            }
        );
    }

    /**
     * Measure download throughput in bits/sec using Jellyfin's BitrateTest endpoint and actual transferred byteLength.
     * @param byteSize - Requested payload size in bytes.
     * @param signal - Optional caller AbortSignal.
     * @returns Measured bitrate in bits per second.
     */
    public async measureDownloadSpeed(
        byteSize: number,
        signal?: AbortSignal
    ): Promise<number> {
        const startMs = this.nowMs();
        const url = buildServerUrl(
            this.auth.serverAddress,
            `Playback/BitrateTest?size=${byteSize}`
        );
        const actualBytes = await this.runWithTimeout(
            url,
            BITRATE_TEST_TIMEOUT_MS,
            signal,
            false,
            async (activeSignal): Promise<number> => {
                const response = await this.sendAuthorizedRequest(
                    'GET',
                    url,
                    undefined,
                    activeSignal,
                    false
                );
                const buffer = await response.arrayBuffer();

                return buffer.byteLength;
            }
        );
        const elapsedSeconds = Math.max((this.nowMs() - startMs) / 1000, 0.001);

        return Math.round((actualBytes / elapsedSeconds) * 8);
    }

    /**
     * Adaptively double bitrate probe size until transfer exceeds 2s, meets the hardware ceiling on >=1 MB, or hits 10 MB.
     * @param signal - Optional AbortSignal.
     * @param maxBitrateCeiling - Optional hardware bitrate ceiling to short-circuit fast LAN probes.
     * @param byteSize - Current probe size in bytes.
     * @returns Safe sustained streaming bitrate (80% of measured throughput).
     */
    public async detectBitrate(
        signal?: AbortSignal,
        maxBitrateCeiling?: number,
        byteSize = BITRATE_TEST_INITIAL_BYTES
    ): Promise<number> {
        const clampedBytes = Math.min(byteSize, BITRATE_TEST_LIMIT_BYTES);
        const bitrate = await this.measureDownloadSpeed(clampedBytes, signal);
        const safeBitrate = Math.round(bitrate * 0.8);
        const reachedHardwareCeiling =
            maxBitrateCeiling !== undefined &&
            clampedBytes >= BITRATE_TEST_MIN_CEILING_BYTES &&
            safeBitrate >= maxBitrateCeiling;

        if (
            reachedHardwareCeiling ||
            bitrate * (2 / 8) < clampedBytes ||
            clampedBytes >= BITRATE_TEST_LIMIT_BYTES
        ) {
            return safeBitrate;
        }

        return this.detectBitrate(signal, maxBitrateCeiling, clampedBytes * 2);
    }

    /**
     * Execute an async HTTP operation under a unified timeout covering both fetch and body reads.
     * @param url - Resolved request URL for timeout diagnostics.
     * @param timeoutMs - Timeout budget in milliseconds.
     * @param signal - Optional caller AbortSignal.
     * @param keepalive - When true, bypasses the timeout timer and forwards signal directly.
     * @param task - Async operation receiving the active AbortSignal.
     * @returns Resolved value of the task.
     */
    private async runWithTimeout<T>(
        url: string,
        timeoutMs: number,
        signal: AbortSignal | undefined,
        keepalive: boolean,
        task: (activeSignal: AbortSignal | undefined) => Promise<T>
    ): Promise<T> {
        if (keepalive) {
            return task(signal);
        }

        const timeout = createTimeoutSignal(timeoutMs, signal);
        const listeners: (() => void)[] = [];
        const timeoutPromise = new Promise<never>((_resolve, reject) => {
            const onAbort = (): void => {
                if (timeout.didTimeout()) {
                    reject(new JellyfinTimeoutError(url, timeoutMs));
                }
            };

            timeout.signal.addEventListener('abort', onAbort, { once: true });
            listeners.push(onAbort);
        });

        try {
            return await Promise.race([task(timeout.signal), timeoutPromise]);
        } catch (error: unknown) {
            if (timeout.didTimeout()) {
                throw new JellyfinTimeoutError(url, timeoutMs);
            }

            throw error;
        } finally {
            for (const listener of listeners) {
                timeout.signal.removeEventListener('abort', listener);
            }

            timeout.cleanup();
        }
    }

    /**
     * Send an authenticated request and validate its HTTP status code.
     * @param method - HTTP verb.
     * @param url - Resolved Jellyfin endpoint URL.
     * @param body - Optional JSON-serializable payload.
     * @param activeSignal - Optional active AbortSignal.
     * @param keepalive - Keep request alive during page unload/shutdown.
     * @returns Verified Response object.
     */
    private async sendAuthorizedRequest(
        method: 'DELETE' | 'GET' | 'POST',
        url: string,
        body: unknown,
        activeSignal: AbortSignal | undefined,
        keepalive: boolean
    ): Promise<Response> {
        const headers: Record<string, string> = {
            Authorization: this.authHeader
        };

        if (body !== undefined) {
            headers['Content-Type'] = 'application/json';
        }

        const init = buildRequestInit(
            method,
            headers,
            body,
            activeSignal,
            keepalive
        );
        const response = await this.fetchFn(url, init);

        if (!response.ok) {
            throw new JellyfinHttpError(
                response.status,
                url,
                response.statusText
            );
        }

        return response;
    }
}
