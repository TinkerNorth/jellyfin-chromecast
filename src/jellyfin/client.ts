import type {
    ClientCapabilitiesPayload,
    DisplayPreferencesDto,
    ItemsQuery,
    JellyfinItem,
    JellyfinItemsResult,
    JellyfinUser,
    LiveStreamResponse,
    LyricResponseDto,
    MediaSegmentsResult,
    OpenLiveStreamRequest,
    PlaybackInfoRequest,
    PlaybackInfoResponse,
    PlaybackProgressPayload
} from './types';

export interface JellyfinAuthContext {
    readonly accessToken: string;
    readonly clientVersion: string;
    readonly deviceId: string;
    readonly deviceName: string;
    readonly serverAddress: string;
}

export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

const INSTANT_MIX_TYPES = new Set([
    'Audio',
    'MusicAlbum',
    'MusicArtist',
    'MusicGenre',
    'Playlist'
]);

const DEFAULT_REQUIRED_FIELDS = [
    'MediaSources',
    'Chapters',
    'Trickplay'
] as const;
const BITRATE_TEST_LIMIT_BYTES = 10_000_000;
const BITRATE_TEST_INITIAL_BYTES = 500_000;
const BITRATE_TEST_MIN_CEILING_BYTES = 1_000_000;
const BITRATE_TEST_TIMEOUT_MS = 5_000;

/**
 * Encode a UTF-8 device name to base64 for stable Jellyfin device IDs.
 * @param value - Plain UTF-8 device name.
 * @returns Base64-encoded identifier string.
 */
export function encodeDeviceId(value: string): string {
    const bytes = new TextEncoder().encode(value);
    let binary = '';

    for (const byte of bytes) {
        binary += String.fromCharCode(byte);
    }

    return btoa(binary);
}

/**
 * Resolve deviceName and deviceId from an optional sender-provided receiver name.
 * @param receiverName - Optional receiver name sent by the Cast sender.
 * @param fallbackId - Fallback identifier (typically Cast sender ID or timestamp).
 * @returns Frozen device identity pair.
 */
export function resolveDeviceIdentity(
    receiverName: string | null | undefined,
    fallbackId: string
): Readonly<{ deviceId: string; deviceName: string }> {
    const trimmed = typeof receiverName === 'string' ? receiverName.trim() : '';

    if (trimmed.length > 0) {
        return Object.freeze({
            deviceId: encodeDeviceId(trimmed),
            deviceName: trimmed
        });
    }

    return Object.freeze({
        deviceId: fallbackId,
        deviceName: 'Google Cast'
    });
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
 * Join a Jellyfin server base URL and relative path without duplicate slashes.
 * @param serverAddress - Jellyfin server origin/base URL.
 * @param path - Relative API or media path.
 * @returns Normalized absolute URL, or empty string when serverAddress is blank.
 */
export function buildServerUrl(serverAddress: string, path: string): string {
    const base = serverAddress.trim().replace(/\/+$/, '');

    if (!base) {
        return '';
    }

    const cleanPath = path.replace(/^\/+/, '');

    return `${base}/${cleanPath}`;
}

/**
 * Check whether a request URL belongs to the configured Jellyfin server origin and base path.
 * Prevents prefix-bypass leaks such as https://jf.example.evil.com matching https://jf.example.
 * @param serverAddress - Authenticated Jellyfin server base URL.
 * @param requestUrl - Outgoing CAF or fetch request URL.
 * @returns True only when origin matches and pathname stays within the server base path.
 */
export function isSameServerOrigin(
    serverAddress: string,
    requestUrl: string
): boolean {
    const trimmedServer = serverAddress.trim();

    if (!trimmedServer || !requestUrl.trim()) {
        return false;
    }

    try {
        const expected = new URL(trimmedServer);
        const actual = new URL(requestUrl);

        if (expected.origin !== actual.origin) {
            return false;
        }

        const expectedBasePath = expected.pathname.replace(/\/+$/, '');

        if (!expectedBasePath) {
            return true;
        }

        return (
            actual.pathname === expectedBasePath ||
            actual.pathname.startsWith(`${expectedBasePath}/`)
        );
    } catch {
        return false;
    }
}

/**
 * Build an authenticated Jellyfin image URL for a given item and tag.
 * @param serverAddress - Jellyfin server base URL.
 * @param itemId - Jellyfin item identifier.
 * @param imageType - Image category (Primary, Backdrop, Logo).
 * @param imageTag - Cache-busting Jellyfin image tag.
 * @param index - Image index (defaults to 0).
 * @returns Complete image URL.
 */
export function buildImageUrl(
    serverAddress: string,
    itemId: string,
    imageType: string,
    imageTag: string,
    index = 0
): string {
    return buildServerUrl(
        serverAddress,
        `Items/${encodeURIComponent(itemId)}/Images/${encodeURIComponent(imageType)}/${index}?tag=${encodeURIComponent(imageTag)}`
    );
}

/**
 * Serialize an ItemsQuery into URLSearchParams for Jellyfin's /Items endpoint.
 * @param query - Strongly typed items query.
 * @returns Populated URLSearchParams instance.
 */
export function buildItemsQueryParams(query: ItemsQuery): URLSearchParams {
    const params = new URLSearchParams();
    const fields = query.fields ?? DEFAULT_REQUIRED_FIELDS;
    const excludeLocationTypes = query.excludeLocationTypes ?? ['Virtual'];

    params.set('ExcludeLocationTypes', excludeLocationTypes.join(','));
    params.set('Fields', fields.join(','));
    params.set('Limit', String(query.limit ?? 100));

    if (query.artistIds?.length) {
        params.set('ArtistIds', query.artistIds.join(','));
    }

    if (query.filters?.length) {
        params.set('Filters', query.filters.join(','));
    }

    if (query.genres?.length) {
        params.set('Genres', query.genres.join(','));
    }

    if (query.ids?.length) {
        params.set('Ids', query.ids.join(','));
    }

    if (query.imageTypes?.length) {
        params.set('ImageTypes', query.imageTypes.join(','));
    }

    if (query.includeItemTypes?.length) {
        params.set('IncludeItemTypes', query.includeItemTypes.join(','));
    }

    if (query.maxOfficialRating) {
        params.set('MaxOfficialRating', query.maxOfficialRating);
    }

    if (query.mediaTypes?.length) {
        params.set('MediaTypes', query.mediaTypes.join(','));
    }

    if (query.parentId) {
        params.set('ParentId', query.parentId);
    }

    if (query.recursive !== undefined) {
        params.set('Recursive', String(query.recursive));
    }

    if (query.sortBy?.length) {
        params.set('SortBy', query.sortBy.join(','));
    }

    return params;
}

/**
 * Resolve an absolute HTTP(S) URL as-is or join a server-relative path onto serverAddress.
 * @param serverAddress - Jellyfin server base URL.
 * @param url - Absolute or server-relative resource URL.
 * @returns Resolved resource URL.
 */
function resolveResourceUrl(serverAddress: string, url: string): string {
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
    constructor(status: number, url: string, detail?: string) {
        super(
            `Jellyfin request failed (${status}${detail ? ` ${detail}` : ''}): ${url}`
        );
        this.name = 'JellyfinHttpError';
        this.status = status;
        this.url = url;
    }
}

export interface JellyfinClient {
    readonly auth: JellyfinAuthContext;
    readonly detectBitrate: (
        signal?: AbortSignal,
        maxBitrateCeiling?: number
    ) => Promise<number>;
    readonly fetchBinary: (
        url: string,
        signal?: AbortSignal
    ) => Promise<Uint8Array>;
    readonly fetchText: (url: string, signal?: AbortSignal) => Promise<string>;
    readonly getAudioLyrics: (
        itemId: string,
        signal?: AbortSignal
    ) => Promise<LyricResponseDto | null>;
    readonly getCurrentUser: (signal?: AbortSignal) => Promise<JellyfinUser>;
    readonly getDisplayPreferences: (
        clientName: string,
        id: string,
        signal?: AbortSignal
    ) => Promise<DisplayPreferencesDto | null>;
    readonly getEpisodes: (
        seriesId: string,
        signal?: AbortSignal
    ) => Promise<JellyfinItemsResult>;
    readonly getInstantMix: (
        item: JellyfinItem,
        signal?: AbortSignal
    ) => Promise<JellyfinItemsResult>;
    readonly getItem: (
        itemId: string,
        signal?: AbortSignal
    ) => Promise<JellyfinItem>;
    readonly getItems: (
        query: ItemsQuery,
        signal?: AbortSignal
    ) => Promise<JellyfinItemsResult>;
    readonly getMediaSegments: (
        itemId: string,
        signal?: AbortSignal
    ) => Promise<MediaSegmentsResult>;
    readonly getPlaybackInfo: (
        itemId: string,
        request: PlaybackInfoRequest,
        signal?: AbortSignal
    ) => Promise<PlaybackInfoResponse>;
    readonly getResumeItems: (
        limit: number,
        signal?: AbortSignal
    ) => Promise<JellyfinItemsResult>;
    readonly openLiveStream: (
        request: OpenLiveStreamRequest,
        signal?: AbortSignal
    ) => Promise<LiveStreamResponse>;
    readonly pingPlaybackSession: (
        playSessionId: string,
        signal?: AbortSignal
    ) => Promise<void>;
    readonly postFullCapabilities: (
        capabilities: ClientCapabilitiesPayload,
        signal?: AbortSignal
    ) => Promise<void>;
    readonly reportPlaybackProgress: (
        payload: PlaybackProgressPayload,
        signal?: AbortSignal
    ) => Promise<void>;
    readonly reportPlaybackStart: (
        payload: PlaybackProgressPayload,
        signal?: AbortSignal
    ) => Promise<void>;
    readonly reportPlaybackStopped: (
        payload: PlaybackProgressPayload,
        signal?: AbortSignal,
        keepalive?: boolean
    ) => Promise<void>;
    readonly stopActiveEncodings: (
        playSessionId: string,
        signal?: AbortSignal,
        keepalive?: boolean
    ) => Promise<void>;
    readonly updateDisplayPreferences: (
        clientName: string,
        id: string,
        payload: DisplayPreferencesDto,
        signal?: AbortSignal
    ) => Promise<void>;
}

/**
 * Create a zero-dependency fetch-backed Jellyfin API client bound to an auth context.
 * @param auth - Jellyfin server URL, token, and device identity.
 * @param fetchFn - Fetch implementation (defaults to globalThis.fetch).
 * @param nowMs - Monotonic/wall clock function for bitrate timing.
 * @returns Immutable JellyfinClient instance.
 */
export function createJellyfinClient(
    auth: JellyfinAuthContext,
    fetchFn: FetchFn = (input, init): Promise<Response> => fetch(input, init),
    nowMs: () => number = (): number => Date.now()
): JellyfinClient {
    const authHeader = buildAuthorizationHeader(auth);

    /**
     * Perform an authenticated request and validate the HTTP status.
     * @param method - HTTP verb.
     * @param path - Relative Jellyfin endpoint path.
     * @param body - Optional JSON-serializable body.
     * @param signal - Optional AbortSignal.
     * @param keepalive - Keep request alive during page unload/shutdown.
     * @returns Verified Response object.
     */
    async function request(
        method: 'DELETE' | 'GET' | 'POST',
        path: string,
        body?: unknown,
        signal?: AbortSignal,
        keepalive = false
    ): Promise<Response> {
        const url = buildServerUrl(auth.serverAddress, path);
        const headers: Record<string, string> = {
            Authorization: authHeader
        };

        if (body !== undefined) {
            headers['Content-Type'] = 'application/json';
        }

        const response = await fetchFn(url, {
            body: body !== undefined ? JSON.stringify(body) : undefined,
            headers,
            ...(keepalive ? { keepalive: true } : {}),
            method,
            signal
        });

        if (!response.ok) {
            throw new JellyfinHttpError(
                response.status,
                url,
                response.statusText
            );
        }

        return response;
    }

    /**
     * Perform an authenticated request and decode its JSON body.
     * @param method - HTTP verb.
     * @param path - Relative Jellyfin endpoint path.
     * @param body - Optional JSON-serializable payload.
     * @param signal - Optional AbortSignal.
     * @returns Parsed response body.
     */
    async function requestJson<T>(
        method: 'GET' | 'POST',
        path: string,
        body?: unknown,
        signal?: AbortSignal
    ): Promise<T> {
        const response = await request(method, path, body, signal);

        return (await response.json()) as T;
    }

    /**
     * Fetch a subtitle or media resource, attaching Authorization only for same-server URLs.
     * @param url - Absolute or server-relative resource URL.
     * @param signal - Optional AbortSignal.
     * @returns Verified Response object.
     */
    async function fetchResource(
        url: string,
        signal?: AbortSignal
    ): Promise<Response> {
        const resolvedUrl = resolveResourceUrl(auth.serverAddress, url);
        const sameOrigin = isSameServerOrigin(auth.serverAddress, resolvedUrl);
        const response = await fetchFn(resolvedUrl, {
            ...(sameOrigin ? { headers: { Authorization: authHeader } } : {}),
            method: 'GET',
            signal
        });

        if (!response.ok) {
            throw new JellyfinHttpError(
                response.status,
                resolvedUrl,
                response.statusText
            );
        }

        return response;
    }

    /**
     * Measure download throughput in bits/sec using Jellyfin's BitrateTest endpoint.
     * @param byteSize - Payload size in bytes.
     * @param signal - Optional caller AbortSignal.
     * @returns Measured bitrate in bits per second.
     */
    async function measureDownloadSpeed(
        byteSize: number,
        signal?: AbortSignal
    ): Promise<number> {
        const timeoutController = new AbortController();
        const timer = setTimeout(() => {
            timeoutController.abort();
        }, BITRATE_TEST_TIMEOUT_MS);

        const onExternalAbort = (): void => {
            timeoutController.abort();
        };

        if (signal) {
            if (signal.aborted) {
                timeoutController.abort();
            } else {
                signal.addEventListener('abort', onExternalAbort, {
                    once: true
                });
            }
        }

        const startMs = nowMs();

        try {
            const response = await request(
                'GET',
                `Playback/BitrateTest?size=${byteSize}`,
                undefined,
                timeoutController.signal
            );

            await response.arrayBuffer();

            const elapsedSeconds = Math.max((nowMs() - startMs) / 1000, 0.001);

            return Math.round((byteSize / elapsedSeconds) * 8);
        } finally {
            clearTimeout(timer);
            signal?.removeEventListener('abort', onExternalAbort);
        }
    }

    /**
     * Adaptively double bitrate probe size until transfer exceeds 2s, meets the hardware ceiling on >=1 MB, or hits 10 MB.
     * @param signal - Optional AbortSignal.
     * @param maxBitrateCeiling - Optional hardware bitrate ceiling to short-circuit fast LAN probes.
     * @param byteSize - Current probe size in bytes.
     * @returns Safe sustained streaming bitrate (80% of measured throughput).
     */
    async function detectBitrate(
        signal?: AbortSignal,
        maxBitrateCeiling?: number,
        byteSize = BITRATE_TEST_INITIAL_BYTES
    ): Promise<number> {
        const clampedBytes = Math.min(byteSize, BITRATE_TEST_LIMIT_BYTES);
        const bitrate = await measureDownloadSpeed(clampedBytes, signal);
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

        return detectBitrate(signal, maxBitrateCeiling, clampedBytes * 2);
    }

    return Object.freeze({
        auth,
        detectBitrate: (
            signal?: AbortSignal,
            maxBitrateCeiling?: number
        ): Promise<number> => detectBitrate(signal, maxBitrateCeiling),
        fetchBinary: async (
            url: string,
            signal?: AbortSignal
        ): Promise<Uint8Array> => {
            const response = await fetchResource(url, signal);

            return new Uint8Array(await response.arrayBuffer());
        },
        fetchText: async (
            url: string,
            signal?: AbortSignal
        ): Promise<string> => {
            const response = await fetchResource(url, signal);

            return response.text();
        },
        getAudioLyrics: async (
            itemId: string,
            signal?: AbortSignal
        ): Promise<LyricResponseDto | null> => {
            try {
                return await requestJson<LyricResponseDto>(
                    'GET',
                    `Audio/${encodeURIComponent(itemId)}/Lyrics`,
                    undefined,
                    signal
                );
            } catch (error: unknown) {
                if (
                    error instanceof JellyfinHttpError &&
                    error.status === 404
                ) {
                    return null;
                }

                throw error;
            }
        },
        getCurrentUser: (signal?: AbortSignal): Promise<JellyfinUser> =>
            requestJson<JellyfinUser>('GET', 'Users/Me', undefined, signal),
        getDisplayPreferences: async (
            clientName: string,
            id: string,
            signal?: AbortSignal
        ): Promise<DisplayPreferencesDto | null> => {
            try {
                return await requestJson<DisplayPreferencesDto>(
                    'GET',
                    `DisplayPreferences/${encodeURIComponent(id)}?client=${encodeURIComponent(clientName)}`,
                    undefined,
                    signal
                );
            } catch (error: unknown) {
                if (
                    error instanceof JellyfinHttpError &&
                    error.status === 404
                ) {
                    return null;
                }

                throw error;
            }
        },
        getEpisodes: (
            seriesId: string,
            signal?: AbortSignal
        ): Promise<JellyfinItemsResult> =>
            requestJson<JellyfinItemsResult>(
                'GET',
                `Shows/${encodeURIComponent(seriesId)}/Episodes?IsMissing=false`,
                undefined,
                signal
            ),
        getInstantMix: (
            item: JellyfinItem,
            signal?: AbortSignal
        ): Promise<JellyfinItemsResult> => {
            if (!item.Id) {
                return Promise.reject(new Error('Item ID not provided'));
            }

            if (!item.Type || !INSTANT_MIX_TYPES.has(item.Type)) {
                return Promise.reject(
                    new Error(
                        `InstantMix: Unknown item type: ${item.Type ?? 'undefined'}`
                    )
                );
            }

            const params = new URLSearchParams({
                Fields: DEFAULT_REQUIRED_FIELDS.join(','),
                Limit: '50'
            });

            return requestJson<JellyfinItemsResult>(
                'GET',
                `Items/${encodeURIComponent(item.Id)}/InstantMix?${params.toString()}`,
                undefined,
                signal
            );
        },
        getItem: (
            itemId: string,
            signal?: AbortSignal
        ): Promise<JellyfinItem> =>
            requestJson<JellyfinItem>(
                'GET',
                `Items/${encodeURIComponent(itemId)}`,
                undefined,
                signal
            ),
        getItems: (
            query: ItemsQuery,
            signal?: AbortSignal
        ): Promise<JellyfinItemsResult> =>
            requestJson<JellyfinItemsResult>(
                'GET',
                `Items?${buildItemsQueryParams(query).toString()}`,
                undefined,
                signal
            ),
        getMediaSegments: async (
            itemId: string,
            signal?: AbortSignal
        ): Promise<MediaSegmentsResult> => {
            try {
                return await requestJson<MediaSegmentsResult>(
                    'GET',
                    `MediaSegments/${encodeURIComponent(itemId)}`,
                    undefined,
                    signal
                );
            } catch (error: unknown) {
                if (
                    error instanceof JellyfinHttpError &&
                    (error.status === 404 || error.status === 405)
                ) {
                    return Object.freeze({ Items: Object.freeze([]) });
                }

                throw error;
            }
        },
        getPlaybackInfo: (
            itemId: string,
            body: PlaybackInfoRequest,
            signal?: AbortSignal
        ): Promise<PlaybackInfoResponse> =>
            requestJson<PlaybackInfoResponse>(
                'POST',
                `Items/${encodeURIComponent(itemId)}/PlaybackInfo`,
                body,
                signal
            ),
        getResumeItems: (
            limit: number,
            signal?: AbortSignal
        ): Promise<JellyfinItemsResult> =>
            requestJson<JellyfinItemsResult>(
                'GET',
                `UserItems/Resume?Limit=${limit}&Fields=MediaSources,Chapters&ImageTypes=Backdrop&MediaTypes=Video`,
                undefined,
                signal
            ),
        openLiveStream: (
            body: OpenLiveStreamRequest,
            signal?: AbortSignal
        ): Promise<LiveStreamResponse> =>
            requestJson<LiveStreamResponse>(
                'POST',
                'LiveStreams/Open',
                body,
                signal
            ),
        pingPlaybackSession: async (
            playSessionId: string,
            signal?: AbortSignal
        ): Promise<void> => {
            await request(
                'POST',
                `Sessions/Playing/Ping?playSessionId=${encodeURIComponent(playSessionId)}`,
                undefined,
                signal
            );
        },
        postFullCapabilities: async (
            capabilities: ClientCapabilitiesPayload,
            signal?: AbortSignal
        ): Promise<void> => {
            await request(
                'POST',
                'Sessions/Capabilities/Full',
                capabilities,
                signal
            );
        },
        reportPlaybackProgress: async (
            payload: PlaybackProgressPayload,
            signal?: AbortSignal
        ): Promise<void> => {
            await request('POST', 'Sessions/Playing/Progress', payload, signal);
        },
        reportPlaybackStart: async (
            payload: PlaybackProgressPayload,
            signal?: AbortSignal
        ): Promise<void> => {
            await request('POST', 'Sessions/Playing', payload, signal);
        },
        reportPlaybackStopped: async (
            payload: PlaybackProgressPayload,
            signal?: AbortSignal,
            keepalive = false
        ): Promise<void> => {
            await request(
                'POST',
                'Sessions/Playing/Stopped',
                payload,
                signal,
                keepalive
            );
        },
        stopActiveEncodings: async (
            playSessionId: string,
            signal?: AbortSignal,
            keepalive = false
        ): Promise<void> => {
            if (!playSessionId) {
                return;
            }

            const params = new URLSearchParams({
                deviceId: auth.deviceId,
                playSessionId
            });

            await request(
                'DELETE',
                `Videos/ActiveEncodings?${params.toString()}`,
                undefined,
                signal,
                keepalive
            );
        },
        updateDisplayPreferences: async (
            clientName: string,
            id: string,
            payload: DisplayPreferencesDto,
            signal?: AbortSignal
        ): Promise<void> => {
            await request(
                'POST',
                `DisplayPreferences/${encodeURIComponent(id)}?client=${encodeURIComponent(clientName)}`,
                payload,
                signal
            );
        }
    });
}
