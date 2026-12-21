import { expect, vi } from 'vitest';
import {
    createJellyfinClient,
    JellyfinTimeoutError,
    type JellyfinAuthContext
} from '../client';
import type { PlaybackProgressPayload } from '../types';

export const AUTH: JellyfinAuthContext = Object.freeze({
    accessToken: 'token-abc',
    clientVersion: '3.0.0',
    deviceId: 'TGl2aW5nIFJvb20=',
    deviceName: 'Living Room',
    serverAddress: 'https://jellyfin.example/'
});

export const EMPTY_PROGRESS: PlaybackProgressPayload = {
    AudioStreamIndex: 1,
    CanSeek: true,
    IsMuted: false,
    IsPaused: false,
    ItemId: 'item-1',
    LiveStreamId: null,
    MediaSourceId: 'src-1',
    PlayMethod: 'DirectStream',
    PlaySessionId: 'ps-1',
    PositionTicks: 10_000_000,
    RepeatMode: 'RepeatNone',
    SubtitleStreamIndex: null,
    VolumeLevel: 100
};

/**
 * Create a JSON HTTP Response for fetch mocks.
 * @param body - Serializable response payload.
 * @param status - HTTP status code.
 * @returns Fetch Response instance.
 */
export function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        headers: { 'Content-Type': 'application/json' },
        status
    });
}

/**
 * Assert that an unknown rejection is a JellyfinTimeoutError and narrow its type without type assertions.
 * @param error - Caught error value.
 * @returns Narrowed JellyfinTimeoutError instance.
 */
export function assertTimeoutError(error: unknown): JellyfinTimeoutError {
    expect(error).toBeInstanceOf(JellyfinTimeoutError);

    if (!(error instanceof JellyfinTimeoutError)) {
        throw new Error('Expected JellyfinTimeoutError');
    }

    return error;
}

/**
 * Read a header value from a RequestInit headers object.
 * @param init - RequestInit passed to fetch.
 * @param key - Header name.
 * @returns Header value or undefined.
 */
export function getRequestHeader(
    init: RequestInit | undefined,
    key: string
): string | undefined {
    const headers = init?.headers;

    if (
        headers !== undefined &&
        typeof headers === 'object' &&
        !Array.isArray(headers) &&
        !(headers instanceof Headers)
    ) {
        return headers[key];
    }

    return undefined;
}

/**
 * Verify that an in-flight client call receives a linked AbortSignal that aborts when the caller aborts.
 * @param invoke - Callback invoking a JellyfinClient method with the provided AbortSignal.
 * @returns Promise resolving after abort propagation and cleanup are verified.
 */
export async function assertLinkedAbortSignal(
    invoke: (
        client: ReturnType<typeof createJellyfinClient>,
        signal: AbortSignal
    ) => Promise<unknown>
): Promise<void> {
    const controller = new AbortController();
    let capturedSignal: AbortSignal | undefined;
    const pendingFetch = vi.fn(
        (_url: string, init?: RequestInit) =>
            new Promise<Response>((_resolve, reject) => {
                capturedSignal = init?.signal ?? undefined;
                init?.signal?.addEventListener(
                    'abort',
                    () => {
                        reject(new DOMException('CallerAbort', 'AbortError'));
                    },
                    { once: true }
                );
            })
    );
    const client = createJellyfinClient(AUTH, pendingFetch);
    const pending = invoke(client, controller.signal);

    expect(capturedSignal).toBeInstanceOf(AbortSignal);
    expect(capturedSignal).not.toBe(controller.signal);
    expect(capturedSignal?.aborted).toBe(false);
    controller.abort();
    expect(capturedSignal?.aborted).toBe(true);
    await expect(pending).rejects.toThrow('CallerAbort');
}

/**
 * Await a promise expected to reject and return the thrown value without using Promise.prototype.catch.
 * @param promise - Promise expected to reject.
 * @returns Captured rejection value, or undefined if the promise unexpectedly resolved.
 */
export async function captureRejection(
    promise: Promise<unknown>
): Promise<unknown> {
    try {
        await promise;

        return undefined;
    } catch (error: unknown) {
        return error;
    }
}

/**
 * Reset fake timers, global stubs, and Vitest mocks between Jellyfin client test cases.
 */
export function resetJellyfinTestMocks(): void {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
}
