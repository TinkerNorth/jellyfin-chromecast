import {
    extractHlsVariantUrl,
    MIN_HLS_PREWARM_START_SEC,
    selectHlsResumePrewarmSegment
} from '../domain/hlsPrewarm';
import type {
    ClientCapabilitiesPayload,
    DisplayPreferencesDto,
    ItemsQuery,
    JellyfinItem,
    JellyfinItemsResult,
    JellyfinPlaystateCommand,
    JellyfinSessionSummary,
    JellyfinSessionTrackOption,
    JellyfinUser,
    LiveStreamResponse,
    LyricResponseDto,
    MediaAttachment,
    MediaSegmentsResult,
    OpenLiveStreamRequest,
    PlaybackInfoRequest,
    PlaybackInfoResponse,
    PlaybackProgressPayload
} from './types';

export type AmbientFeedSource = 'favorites' | 'latest' | 'random' | 'resume';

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
const FONT_CODECS = new Set(['otf', 'ttc', 'ttf', 'woff', 'woff2']);
const FONT_EXTENSION_RE = /\.(?:otf|ttc|ttf|woff2?)$/i;
const FONT_MIME_RE = /font|truetype|opentype/i;

export const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;
export const HLS_PREWARM_SEGMENT_TIMEOUT_MS = 25_000;
export const OPTIONAL_REQUEST_TIMEOUT_MS = 3_000;

export interface ImageUrlOptions {
    readonly maxHeight?: number;
    readonly maxWidth?: number;
    readonly quality?: number;
}

export interface JellyfinClientOptions {
    readonly optionalRequestTimeoutMs?: number;
    readonly requestTimeoutMs?: number;
}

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
 * Strip all trailing forward slashes from a string in linear time.
 * @param value - Input URL or pathname string.
 * @returns String without trailing '/' characters.
 */
function stripTrailingSlashes(value: string): string {
    let end = value.length;

    while (end > 0 && value[end - 1] === '/') {
        end -= 1;
    }

    return value.slice(0, end);
}

/**
 * Strip all leading forward slashes from a string in linear time.
 * @param value - Input relative path string.
 * @returns String without leading '/' characters.
 */
function stripLeadingSlashes(value: string): string {
    let start = 0;

    while (start < value.length && value[start] === '/') {
        start += 1;
    }

    return value.slice(start);
}

/**
 * Check whether a URL protocol string is HTTP or HTTPS.
 * @param protocol - Parsed URL protocol (including trailing colon).
 * @returns True only for 'http:' or 'https:'.
 */
function isHttpProtocol(protocol: string): boolean {
    return protocol === 'http:' || protocol === 'https:';
}

/**
 * Join a Jellyfin server base URL and relative path without duplicate slashes.
 * @param serverAddress - Jellyfin server origin/base URL.
 * @param path - Relative API or media path.
 * @returns Normalized absolute URL, or empty string when serverAddress is blank.
 */
export function buildServerUrl(serverAddress: string, path: string): string {
    const base = stripTrailingSlashes(serverAddress.trim());

    if (!base) {
        return '';
    }

    const cleanPath = stripLeadingSlashes(path);

    return `${base}/${cleanPath}`;
}

/**
 * Check whether a request URL belongs to the configured Jellyfin server origin and base path.
 * Prevents prefix-bypass leaks such as https://jf.example.evil.com matching https://jf.example
 * and rejects non-HTTP(S) opaque-origin URLs whose URL.origin serializes to "null".
 * @param serverAddress - Authenticated Jellyfin server base URL.
 * @param requestUrl - Outgoing CAF or fetch request URL.
 * @returns True only when both URLs use http(s), origin matches, and pathname stays within the server base path.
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

        if (
            !isHttpProtocol(expected.protocol) ||
            !isHttpProtocol(actual.protocol)
        ) {
            return false;
        }

        if (expected.origin !== actual.origin) {
            return false;
        }

        const expectedBasePath = stripTrailingSlashes(expected.pathname);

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
 * @param options - Optional image sizing and quality constraints.
 * @returns Complete image URL.
 */
export function buildImageUrl(
    serverAddress: string,
    itemId: string,
    imageType: string,
    imageTag: string,
    index = 0,
    options?: ImageUrlOptions
): string {
    const basePath = `Items/${encodeURIComponent(itemId)}/Images/${encodeURIComponent(imageType)}/${index}?tag=${encodeURIComponent(imageTag)}`;

    if (!options) {
        return buildServerUrl(serverAddress, basePath);
    }

    const params = new URLSearchParams();

    if (
        options.maxWidth !== undefined &&
        Number.isFinite(options.maxWidth) &&
        options.maxWidth > 0
    ) {
        params.set(
            'maxWidth',
            String(Math.max(1, Math.round(options.maxWidth)))
        );
    }

    if (
        options.maxHeight !== undefined &&
        Number.isFinite(options.maxHeight) &&
        options.maxHeight > 0
    ) {
        params.set(
            'maxHeight',
            String(Math.max(1, Math.round(options.maxHeight)))
        );
    }

    if (
        options.quality !== undefined &&
        Number.isFinite(options.quality) &&
        options.quality > 0
    ) {
        params.set(
            'quality',
            String(Math.min(100, Math.max(1, Math.round(options.quality))))
        );
    }

    const extra = params.toString();

    return buildServerUrl(
        serverAddress,
        extra ? `${basePath}&${extra}` : basePath
    );
}

/**
 * Determine whether a Jellyfin MediaAttachment represents an embedded subtitle font.
 * @param attachment - Jellyfin MediaAttachment metadata.
 * @returns True when MimeType, Codec, or FileName indicates a supported font file.
 */
export function isFontAttachment(attachment: MediaAttachment): boolean {
    const mime = attachment.MimeType?.trim();

    if (mime && FONT_MIME_RE.test(mime)) {
        return true;
    }

    const codec = attachment.Codec?.trim().toLowerCase();

    if (codec && FONT_CODECS.has(codec)) {
        return true;
    }

    const fileName = attachment.FileName?.trim();

    if (fileName && FONT_EXTENSION_RE.test(fileName)) {
        return true;
    }

    return false;
}

/**
 * Resolve the download URL for a Jellyfin MediaAttachment.
 * @param serverAddress - Jellyfin server base URL.
 * @param itemId - Jellyfin item identifier.
 * @param mediaSourceId - Jellyfin media source identifier.
 * @param attachment - Jellyfin MediaAttachment metadata.
 * @returns Resolved attachment URL, or empty string when insufficient metadata is provided.
 */
export function resolveAttachmentUrl(
    serverAddress: string,
    itemId: string,
    mediaSourceId: string,
    attachment: MediaAttachment
): string {
    const deliveryUrl = attachment.DeliveryUrl?.trim();

    if (deliveryUrl) {
        return resolveResourceUrl(serverAddress, deliveryUrl);
    }

    if (itemId && mediaSourceId && attachment.Index !== undefined) {
        return buildServerUrl(
            serverAddress,
            `Videos/${encodeURIComponent(itemId)}/${encodeURIComponent(mediaSourceId)}/Attachments/${attachment.Index}`
        );
    }

    return '';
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
    constructor(url: string, timeoutMs: number) {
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

    if (externalSignal?.aborted) {
        controller.abort();
    } else {
        timer = setTimeout(() => {
            timedOut = true;
            externalSignal?.removeEventListener('abort', onExternalAbort);
            controller.abort();
        }, timeoutMs);

        if (externalSignal) {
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
function isNotFoundOrMethodNotAllowed(error: unknown): boolean {
    return (
        error instanceof JellyfinHttpError &&
        (error.status === 404 || error.status === 405)
    );
}

/**
 * Narrow an unknown value to a non-null, non-array object record.
 * @param value - Unknown runtime value.
 * @returns True when value is a plain object record.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Read a trimmed non-empty string from an unknown value.
 * @param value - Unknown runtime value.
 * @returns Trimmed non-empty string, or null when absent or blank.
 */
function readNonEmptyString(value: unknown): string | null {
    if (typeof value !== 'string') {
        return null;
    }

    const trimmed = value.trim();

    return trimmed.length > 0 ? trimmed : null;
}

/**
 * Read a finite numeric value from an unknown value.
 * @param value - Unknown runtime value.
 * @returns Finite number, or null when non-numeric or non-finite.
 */
function readFiniteNumber(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * Parse Audio and Subtitle track options from a raw Jellyfin NowPlayingItem record.
 * @param nowPlaying - Raw NowPlayingItem object or null.
 * @returns Frozen pair of frozen audioStreams and subtitleStreams option lists.
 */
function parseSessionTracks(
    nowPlaying: Record<string, unknown> | null
): Readonly<{
    audioStreams: readonly JellyfinSessionTrackOption[];
    subtitleStreams: readonly JellyfinSessionTrackOption[];
}> {
    const rawStreams = nowPlaying?.['MediaStreams'];

    if (!Array.isArray(rawStreams)) {
        return Object.freeze({
            audioStreams: Object.freeze([]),
            subtitleStreams: Object.freeze([])
        });
    }

    const audioStreams: JellyfinSessionTrackOption[] = [];
    const subtitleStreams: JellyfinSessionTrackOption[] = [];

    for (const rawStream of rawStreams) {
        if (!isRecord(rawStream)) {
            continue;
        }

        const type = rawStream['Type'];

        if (type !== 'Audio' && type !== 'Subtitle') {
            continue;
        }

        const index = readFiniteNumber(rawStream['Index']);

        if (index === null) {
            continue;
        }

        const language = readNonEmptyString(rawStream['Language']);
        const displayTitle =
            readNonEmptyString(rawStream['DisplayTitle']) ??
            readNonEmptyString(rawStream['Title']) ??
            language ??
            readNonEmptyString(rawStream['Codec']) ??
            `Track ${index}`;
        const option: JellyfinSessionTrackOption = Object.freeze({
            displayTitle,
            index,
            isDefault: Boolean(rawStream['IsDefault']),
            language
        });

        if (type === 'Audio') {
            audioStreams.push(option);
        } else {
            subtitleStreams.push(option);
        }
    }

    return Object.freeze({
        audioStreams: Object.freeze(audioStreams),
        subtitleStreams: Object.freeze(subtitleStreams)
    });
}

/**
 * Parse non-empty TranscodeReasons strings from a raw Jellyfin TranscodingInfo record.
 * @param transcodingInfo - Raw TranscodingInfo object or null.
 * @returns Frozen array of non-empty transcode reason strings.
 */
function parseTranscodeReasons(
    transcodingInfo: Record<string, unknown> | null
): readonly string[] {
    const rawReasons = transcodingInfo?.['TranscodeReasons'];

    if (!Array.isArray(rawReasons)) {
        return Object.freeze([]);
    }

    const reasons: string[] = [];

    for (const rawReason of rawReasons) {
        const reason = readNonEmptyString(rawReason);

        if (reason) {
            reasons.push(reason);
        }
    }

    return Object.freeze(reasons);
}

/**
 * Parse and enrich a raw Jellyfin /Sessions entry into an immutable JellyfinSessionSummary.
 * @param entry - Raw session object from Jellyfin GET /Sessions.
 * @param clientName - Verified non-empty Client name for the session.
 * @returns Frozen enriched JellyfinSessionSummary.
 */
function parseCastSession(
    entry: Record<string, unknown>,
    clientName: string
): JellyfinSessionSummary {
    const playState = isRecord(entry['PlayState']) ? entry['PlayState'] : null;
    const nowPlaying = isRecord(entry['NowPlayingItem'])
        ? entry['NowPlayingItem']
        : null;
    const transcodingInfo = isRecord(entry['TranscodingInfo'])
        ? entry['TranscodingInfo']
        : null;
    const audioStreamIndex = readFiniteNumber(playState?.['AudioStreamIndex']);
    const subtitleStreamIndex = readFiniteNumber(
        playState?.['SubtitleStreamIndex']
    );
    const playMethod = readNonEmptyString(playState?.['PlayMethod']);
    const positionTicks = readFiniteNumber(playState?.['PositionTicks']);
    const isPaused =
        typeof playState?.['IsPaused'] === 'boolean'
            ? playState['IsPaused']
            : null;
    const runtimeTicks = readFiniteNumber(nowPlaying?.['RunTimeTicks']);
    const { audioStreams, subtitleStreams } = parseSessionTracks(nowPlaying);
    const transcodeReasons = parseTranscodeReasons(transcodingInfo);
    const supportsRemoteControl =
        typeof entry['SupportsRemoteControl'] === 'boolean'
            ? entry['SupportsRemoteControl']
            : null;

    return Object.freeze({
        ApplicationVersion: readNonEmptyString(entry['ApplicationVersion']),
        audioStreamIndex,
        audioStreams,
        Client: clientName,
        DeviceId: readNonEmptyString(entry['DeviceId']),
        DeviceName: readNonEmptyString(entry['DeviceName']),
        Id: readNonEmptyString(entry['Id']),
        NowPlayingItem: nowPlaying ? (nowPlaying as JellyfinItem) : null,
        playMethod,
        PlayState: playState
            ? Object.freeze({
                  AudioStreamIndex: audioStreamIndex,
                  IsPaused: isPaused,
                  PlayMethod: playMethod,
                  PositionTicks: positionTicks,
                  SubtitleStreamIndex: subtitleStreamIndex
              })
            : null,
        positionTicks,
        runtimeTicks,
        subtitleStreamIndex,
        subtitleStreams,
        SupportsRemoteControl: supportsRemoteControl,
        transcodeReasons,
        TranscodingInfo: transcodingInfo
            ? Object.freeze({
                  Bitrate: readFiniteNumber(transcodingInfo['Bitrate']),
                  TranscodeReasons: transcodeReasons,
                  VideoCodec: readNonEmptyString(transcodingInfo['VideoCodec'])
              })
            : null
    });
}

/**
 * Normalize a Jellyfin GUID string by removing hyphens and lowercasing for format-agnostic comparison.
 * @param value - Raw Jellyfin GUID or user ID string.
 * @returns Lowercase hyphen-stripped identifier.
 */
function normalizeGuid(value: string): string {
    return value.replace(/-/g, '').toLowerCase();
}

/**
 * Filter and parse raw Jellyfin /Sessions entries into immutable Chromecast session summaries.
 * @param sessions - Unknown decoded JSON payload from Jellyfin GET /Sessions.
 * @param allowReadOnly - When true, retains Chromecast sessions whose SupportsRemoteControl is false.
 * @param requiredUserId - Optional Jellyfin UserId that must match entry.UserId (normalized GUID) for multi-user privacy.
 * @returns Frozen list of matching JellyfinSessionSummary entries.
 */
function filterCastSessions(
    sessions: unknown,
    allowReadOnly: boolean,
    requiredUserId?: string
): readonly JellyfinSessionSummary[] {
    if (!Array.isArray(sessions)) {
        return Object.freeze([]);
    }

    const normalizedRequiredUserId =
        requiredUserId !== undefined ? normalizeGuid(requiredUserId) : null;
    const parsed: JellyfinSessionSummary[] = [];

    for (const entry of sessions) {
        if (!isRecord(entry)) {
            continue;
        }

        const clientName = readNonEmptyString(entry['Client']);

        if (!clientName?.toLowerCase().includes('chromecast')) {
            continue;
        }

        if (!allowReadOnly && entry['SupportsRemoteControl'] === false) {
            continue;
        }

        if (normalizedRequiredUserId !== null) {
            const entryUserId = readNonEmptyString(entry['UserId']);

            if (
                !entryUserId ||
                normalizeGuid(entryUserId) !== normalizedRequiredUserId
            ) {
                continue;
            }
        }

        parsed.push(parseCastSession(entry, clientName));
    }

    return Object.freeze(parsed);
}

/**
 * Merge primary controllable Chromecast sessions with user-scoped fallback sessions, deduplicating by session Id.
 * @param primary - Controllable Chromecast sessions returned by the primary query.
 * @param fallback - User-scoped Chromecast sessions (including read-only) returned by the fallback query.
 * @returns Frozen deduplicated list preserving primary sessions first.
 */
function mergeCastSessions(
    primary: readonly JellyfinSessionSummary[],
    fallback: readonly JellyfinSessionSummary[]
): readonly JellyfinSessionSummary[] {
    if (fallback.length === 0) {
        return primary;
    }

    const seenIds = new Set<string>();
    const merged: JellyfinSessionSummary[] = [];

    for (const session of [...primary, ...fallback]) {
        const sessionId = session.Id;

        if (sessionId) {
            if (seenIds.has(sessionId)) {
                continue;
            }

            seenIds.add(sessionId);
        }

        merged.push(session);
    }

    return Object.freeze(merged);
}

export interface JellyfinClient {
    readonly auth: JellyfinAuthContext;
    readonly closeLiveStream: (
        liveStreamId: string,
        signal?: AbortSignal,
        keepalive?: boolean
    ) => Promise<void>;
    readonly detectBitrate: (
        signal?: AbortSignal,
        maxBitrateCeiling?: number
    ) => Promise<number>;
    readonly fetchBinary: (
        url: string,
        signal?: AbortSignal
    ) => Promise<Uint8Array>;
    readonly fetchText: (url: string, signal?: AbortSignal) => Promise<string>;
    readonly getActiveCastSessions: (
        signal?: AbortSignal,
        userId?: string | null
    ) => Promise<readonly JellyfinSessionSummary[]>;
    readonly getAmbientItems: (
        feedSource: AmbientFeedSource,
        userId: string | null,
        signal?: AbortSignal
    ) => Promise<readonly JellyfinItem[]>;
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
    readonly getIntros: (
        itemId: string,
        userId?: string | null,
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
    readonly prewarmHlsResume: (
        masterUrl: string,
        startPositionSec: number,
        signal?: AbortSignal
    ) => Promise<boolean>;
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
    readonly sendPlaystateCommand: (
        sessionId: string,
        command: JellyfinPlaystateCommand,
        seekPositionTicks?: number,
        signal?: AbortSignal
    ) => Promise<void>;
    readonly sendSessionCommand: (
        sessionId: string,
        name: string,
        args?: Readonly<Record<string, string>>,
        signal?: AbortSignal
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
 * @param options - Optional request timeout configuration overrides.
 * @returns Immutable JellyfinClient instance.
 */
export function createJellyfinClient(
    auth: JellyfinAuthContext,
    fetchFn: FetchFn = (input, init): Promise<Response> => fetch(input, init),
    nowMs: () => number = (): number => Date.now(),
    options?: JellyfinClientOptions
): JellyfinClient {
    const authHeader = buildAuthorizationHeader(auth);
    const requestTimeoutMs =
        options?.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    const optionalRequestTimeoutMs =
        options?.optionalRequestTimeoutMs ?? OPTIONAL_REQUEST_TIMEOUT_MS;

    /**
     * Execute an async HTTP operation under a unified timeout covering both fetch and body reads.
     * @param url - Resolved request URL for timeout diagnostics.
     * @param timeoutMs - Timeout budget in milliseconds.
     * @param signal - Optional caller AbortSignal.
     * @param keepalive - When true, bypasses the timeout timer and forwards signal directly.
     * @param task - Async operation receiving the active AbortSignal.
     * @returns Resolved value of the task.
     */
    async function runWithTimeout<T>(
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
    async function sendAuthorizedRequest(
        method: 'DELETE' | 'GET' | 'POST',
        url: string,
        body: unknown,
        activeSignal: AbortSignal | undefined,
        keepalive: boolean
    ): Promise<Response> {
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
            signal: activeSignal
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

        return runWithTimeout(
            url,
            requestTimeoutMs,
            signal,
            keepalive,
            (activeSignal) =>
                sendAuthorizedRequest(
                    method,
                    url,
                    body,
                    activeSignal,
                    keepalive
                )
        );
    }

    /**
     * Perform an authenticated request and decode its JSON body within a single timeout budget.
     * @param method - HTTP verb.
     * @param path - Relative Jellyfin endpoint path.
     * @param body - Optional JSON-serializable payload.
     * @param signal - Optional AbortSignal.
     * @param timeoutMs - Timeout budget in milliseconds.
     * @returns Parsed response body.
     */
    async function requestJson<T>(
        method: 'GET' | 'POST',
        path: string,
        body?: unknown,
        signal?: AbortSignal,
        timeoutMs = requestTimeoutMs
    ): Promise<T> {
        const url = buildServerUrl(auth.serverAddress, path);

        return runWithTimeout(
            url,
            timeoutMs,
            signal,
            false,
            async (activeSignal): Promise<T> => {
                const response = await sendAuthorizedRequest(
                    method,
                    url,
                    body,
                    activeSignal,
                    false
                );

                return (await response.json()) as T;
            }
        );
    }

    /**
     * Fetch and decode a subtitle or media resource within a single timeout, attaching Authorization only for same-server URLs.
     * @param url - Absolute or server-relative resource URL.
     * @param signal - Optional AbortSignal.
     * @param readBody - Body decoder invoked on the verified Response.
     * @returns Decoded resource payload.
     */
    async function fetchResource<T>(
        url: string,
        signal: AbortSignal | undefined,
        readBody: (response: Response) => Promise<T>
    ): Promise<T> {
        const resolvedUrl = resolveResourceUrl(auth.serverAddress, url);
        const sameOrigin = isSameServerOrigin(auth.serverAddress, resolvedUrl);

        return runWithTimeout(
            resolvedUrl,
            requestTimeoutMs,
            signal,
            false,
            async (activeSignal): Promise<T> => {
                const response = await fetchFn(resolvedUrl, {
                    ...(sameOrigin
                        ? { headers: { Authorization: authHeader } }
                        : {}),
                    method: 'GET',
                    signal: activeSignal
                });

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
     * Measure download throughput in bits/sec using Jellyfin's BitrateTest endpoint.
     * @param byteSize - Payload size in bytes.
     * @param signal - Optional caller AbortSignal.
     * @returns Measured bitrate in bits per second.
     */
    async function measureDownloadSpeed(
        byteSize: number,
        signal?: AbortSignal
    ): Promise<number> {
        const startMs = nowMs();
        const url = buildServerUrl(
            auth.serverAddress,
            `Playback/BitrateTest?size=${byteSize}`
        );

        await runWithTimeout(
            url,
            BITRATE_TEST_TIMEOUT_MS,
            signal,
            false,
            async (activeSignal): Promise<void> => {
                const response = await sendAuthorizedRequest(
                    'GET',
                    url,
                    undefined,
                    activeSignal,
                    false
                );

                await response.arrayBuffer();
            }
        );

        const elapsedSeconds = Math.max((nowMs() - startMs) / 1000, 0.001);

        return Math.round((byteSize / elapsedSeconds) * 8);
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

    /**
     * Fetch a same-origin HLS playlist as text under the standard request timeout with Authorization attached.
     * @param url - Verified same-origin HLS playlist URL.
     * @param signal - Optional caller AbortSignal.
     * @returns Raw playlist text.
     */
    async function fetchPrewarmPlaylist(
        url: string,
        signal: AbortSignal | undefined
    ): Promise<string> {
        return runWithTimeout(
            url,
            requestTimeoutMs,
            signal,
            false,
            async (activeSignal): Promise<string> => {
                const response = await sendAuthorizedRequest(
                    'GET',
                    url,
                    undefined,
                    activeSignal,
                    false
                );

                return response.text();
            }
        );
    }

    /**
     * Pre-warm Jellyfin's FFmpeg fMP4 HLS transcoder near a resume timestamp using a 1-byte Range request.
     * Never throws so pre-warm failures fall through gracefully to normal CAF playback.
     * @param masterUrl - Absolute HLS master playlist URL on the authenticated Jellyfin server.
     * @param startPositionSec - Target resume position in seconds.
     * @param signal - Optional caller AbortSignal.
     * @returns True when the pre-warm segment request succeeded (HTTP 2xx), false otherwise.
     */
    async function prewarmHlsResume(
        masterUrl: string,
        startPositionSec: number,
        signal?: AbortSignal
    ): Promise<boolean> {
        if (
            signal?.aborted ||
            !Number.isFinite(startPositionSec) ||
            startPositionSec < MIN_HLS_PREWARM_START_SEC ||
            !isSameServerOrigin(auth.serverAddress, masterUrl)
        ) {
            return false;
        }

        try {
            const masterPlaylist = await fetchPrewarmPlaylist(
                masterUrl,
                signal
            );
            const variantUrl = extractHlsVariantUrl(masterPlaylist, masterUrl);

            if (
                !variantUrl ||
                !isSameServerOrigin(auth.serverAddress, variantUrl)
            ) {
                return false;
            }

            const mediaPlaylist = await fetchPrewarmPlaylist(
                variantUrl,
                signal
            );
            const segmentUrl = selectHlsResumePrewarmSegment(
                mediaPlaylist,
                variantUrl,
                startPositionSec
            );

            if (
                !segmentUrl ||
                !isSameServerOrigin(auth.serverAddress, segmentUrl)
            ) {
                return false;
            }

            return await runWithTimeout(
                segmentUrl,
                HLS_PREWARM_SEGMENT_TIMEOUT_MS,
                signal,
                false,
                async (activeSignal): Promise<boolean> => {
                    const response = await fetchFn(segmentUrl, {
                        headers: {
                            Authorization: authHeader,
                            Range: 'bytes=0-0'
                        },
                        method: 'GET',
                        signal: activeSignal
                    });

                    if (response.body) {
                        try {
                            await response.body.cancel();
                        } catch {
                            // Ignore body cancellation errors once headers have arrived.
                        }
                    }

                    return response.ok;
                }
            );
        } catch {
            return false;
        }
    }

    /**
     * Fetch resumable video items for Continue Watching ambient rotation.
     * @param limit - Maximum number of items to return.
     * @param signal - Optional AbortSignal.
     * @returns JellyfinItemsResult containing resumable video items.
     */
    function getResumeItems(
        limit: number,
        signal?: AbortSignal
    ): Promise<JellyfinItemsResult> {
        return requestJson<JellyfinItemsResult>(
            'GET',
            `UserItems/Resume?Limit=${limit}&Fields=MediaSources,Chapters&ImageTypes=Backdrop&MediaTypes=Video`,
            undefined,
            signal,
            optionalRequestTimeoutMs
        );
    }

    return Object.freeze({
        auth,
        closeLiveStream: async (
            liveStreamId: string,
            signal?: AbortSignal,
            keepalive = false
        ): Promise<void> => {
            if (!liveStreamId) {
                return;
            }

            await request(
                'POST',
                `LiveStreams/Close?liveStreamId=${encodeURIComponent(liveStreamId)}`,
                undefined,
                signal,
                keepalive
            );
        },
        detectBitrate: (
            signal?: AbortSignal,
            maxBitrateCeiling?: number
        ): Promise<number> => detectBitrate(signal, maxBitrateCeiling),
        fetchBinary: (url: string, signal?: AbortSignal): Promise<Uint8Array> =>
            fetchResource(
                url,
                signal,
                async (response) => new Uint8Array(await response.arrayBuffer())
            ),
        fetchText: (url: string, signal?: AbortSignal): Promise<string> =>
            fetchResource(url, signal, (response) => response.text()),
        getActiveCastSessions: async (
            signal?: AbortSignal,
            userId?: string | null
        ): Promise<readonly JellyfinSessionSummary[]> => {
            const trimmedUserId = userId?.trim();
            const primaryPath = trimmedUserId
                ? `Sessions?activeWithinSeconds=960&controllableByUserId=${encodeURIComponent(trimmedUserId)}`
                : 'Sessions?activeWithinSeconds=960';
            const primarySessions = filterCastSessions(
                await requestJson<unknown>(
                    'GET',
                    primaryPath,
                    undefined,
                    signal
                ),
                false
            );

            if (!trimmedUserId || signal?.aborted) {
                return primarySessions;
            }

            let fallbackRaw: unknown;

            try {
                fallbackRaw = await requestJson<unknown>(
                    'GET',
                    'Sessions?activeWithinSeconds=960',
                    undefined,
                    signal
                );
            } catch (error: unknown) {
                if (signal?.aborted) {
                    throw error;
                }

                return primarySessions;
            }

            const fallbackSessions = filterCastSessions(
                fallbackRaw,
                true,
                trimmedUserId
            );

            return mergeCastSessions(primarySessions, fallbackSessions);
        },
        getAmbientItems: async (
            feedSource: AmbientFeedSource,
            userId: string | null,
            signal?: AbortSignal
        ): Promise<readonly JellyfinItem[]> => {
            switch (feedSource) {
                case 'resume': {
                    const result = await getResumeItems(5, signal);

                    return Object.freeze([...(result.Items ?? [])]);
                }
                case 'latest': {
                    const trimmedUserId = userId?.trim();
                    const latestPath = trimmedUserId
                        ? `Users/${encodeURIComponent(trimmedUserId)}/Items/Latest?Limit=8&Fields=MediaSources,Chapters&ImageTypeLimit=1&EnableImageTypes=Backdrop,Primary`
                        : 'Items/Latest?Limit=8&Fields=MediaSources,Chapters&ImageTypeLimit=1&EnableImageTypes=Backdrop,Primary';
                    const response = await requestJson<
                        JellyfinItem[] | JellyfinItemsResult
                    >(
                        'GET',
                        latestPath,
                        undefined,
                        signal,
                        optionalRequestTimeoutMs
                    );

                    if (Array.isArray(response)) {
                        return Object.freeze([...response]);
                    }

                    return Object.freeze([...(response.Items ?? [])]);
                }
                case 'favorites': {
                    const result = await requestJson<JellyfinItemsResult>(
                        'GET',
                        'Items?Filters=IsFavorite&Recursive=true&Limit=8&IncludeItemTypes=Movie,Series&Fields=Overview&ImageTypes=Backdrop',
                        undefined,
                        signal,
                        optionalRequestTimeoutMs
                    );

                    return Object.freeze([...(result.Items ?? [])]);
                }
                case 'random': {
                    const result = await requestJson<JellyfinItemsResult>(
                        'GET',
                        'Items?SortBy=Random&Recursive=true&Limit=8&IncludeItemTypes=Movie,Series&Fields=Overview&ImageTypes=Backdrop',
                        undefined,
                        signal,
                        optionalRequestTimeoutMs
                    );

                    return Object.freeze([...(result.Items ?? [])]);
                }
            }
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
                    signal,
                    optionalRequestTimeoutMs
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
                    signal,
                    optionalRequestTimeoutMs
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
        getIntros: async (
            itemId: string,
            userId?: string | null,
            signal?: AbortSignal
        ): Promise<JellyfinItemsResult> => {
            const encodedItemId = encodeURIComponent(itemId);

            try {
                return await requestJson<JellyfinItemsResult>(
                    'GET',
                    `Items/${encodedItemId}/Intros`,
                    undefined,
                    signal,
                    optionalRequestTimeoutMs
                );
            } catch (error: unknown) {
                if (!isNotFoundOrMethodNotAllowed(error)) {
                    throw error;
                }
            }

            if (!userId) {
                return Object.freeze({ Items: Object.freeze([]) });
            }

            try {
                return await requestJson<JellyfinItemsResult>(
                    'GET',
                    `Users/${encodeURIComponent(userId)}/Items/${encodedItemId}/Intros`,
                    undefined,
                    signal,
                    optionalRequestTimeoutMs
                );
            } catch (error: unknown) {
                if (isNotFoundOrMethodNotAllowed(error)) {
                    return Object.freeze({ Items: Object.freeze([]) });
                }

                throw error;
            }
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
                    signal,
                    optionalRequestTimeoutMs
                );
            } catch (error: unknown) {
                if (isNotFoundOrMethodNotAllowed(error)) {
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
        getResumeItems,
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
        prewarmHlsResume,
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
        sendPlaystateCommand: async (
            sessionId: string,
            command: JellyfinPlaystateCommand,
            seekPositionTicks?: number,
            signal?: AbortSignal
        ): Promise<void> => {
            const trimmedSessionId = sessionId.trim();

            if (!trimmedSessionId) {
                return;
            }

            const basePath = `Sessions/${encodeURIComponent(trimmedSessionId)}/Playing/${encodeURIComponent(command)}`;

            if (command === 'Seek') {
                if (
                    typeof seekPositionTicks !== 'number' ||
                    !Number.isFinite(seekPositionTicks)
                ) {
                    return;
                }

                await request(
                    'POST',
                    `${basePath}?seekPositionTicks=${Math.max(0, Math.round(seekPositionTicks))}`,
                    undefined,
                    signal
                );

                return;
            }

            await request('POST', basePath, undefined, signal);
        },
        sendSessionCommand: async (
            sessionId: string,
            name: string,
            args?: Readonly<Record<string, string>>,
            signal?: AbortSignal
        ): Promise<void> => {
            const trimmedSessionId = sessionId.trim();

            if (!trimmedSessionId) {
                return;
            }

            await request(
                'POST',
                `Sessions/${encodeURIComponent(trimmedSessionId)}/Command`,
                {
                    Arguments: args ?? {},
                    Name: name
                },
                signal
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
