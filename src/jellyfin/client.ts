import type {
    ClientCapabilitiesPayload,
    DisplayPreferencesDto,
    ItemsQuery,
    JellyfinItem,
    JellyfinItemsResult,
    JellyfinPlaystateCommand,
    JellyfinSessionSummary,
    JellyfinUser,
    LiveStreamResponse,
    LyricResponseDto,
    MediaSegmentsResult,
    OpenLiveStreamRequest,
    PlaybackInfoRequest,
    PlaybackInfoResponse,
    PlaybackProgressPayload
} from '../domain/jellyfinTypes';
import type { AmbientFeedSource } from '../domain/preferences';
import {
    buildImageUrl,
    buildServerUrl,
    encodeDeviceId,
    isSameServerOrigin,
    resolveDeviceIdentity,
    stripLeadingSlashes,
    stripTrailingSlashes,
    type ImageUrlOptions,
    type JellyfinAuthContext
} from '../domain/serverUrl';
import {
    decodeAmbientItems,
    decodeDisplayPreferencesDto,
    decodeJellyfinItem,
    decodeJellyfinItemsResult,
    decodeJellyfinUser,
    decodeLiveStreamResponse,
    decodeLyricResponseDto,
    decodeMediaSegmentsResult,
    decodePlaybackInfoResponse
} from './decoders';
import {
    buildItemsQueryParams,
    isFontAttachment,
    resolveAttachmentUrl
} from './queryHelpers';
import { filterCastSessions, mergeCastSessions } from './sessionParser';
import {
    buildAuthorizationHeader,
    createTimeoutSignal,
    DEFAULT_REQUEST_TIMEOUT_MS,
    defaultNowMs,
    isNotFoundOrMethodNotAllowed,
    JellyfinHttpError,
    JellyfinTimeoutError,
    JellyfinTransport,
    OPTIONAL_REQUEST_TIMEOUT_MS,
    type FetchFn,
    type JellyfinClientOptions
} from './transport';

export {
    buildAuthorizationHeader,
    buildImageUrl,
    buildItemsQueryParams,
    buildServerUrl,
    createTimeoutSignal,
    DEFAULT_REQUEST_TIMEOUT_MS,
    encodeDeviceId,
    isFontAttachment,
    isSameServerOrigin,
    JellyfinHttpError,
    JellyfinTimeoutError,
    OPTIONAL_REQUEST_TIMEOUT_MS,
    resolveAttachmentUrl,
    resolveDeviceIdentity,
    stripLeadingSlashes,
    stripTrailingSlashes,
    type FetchFn,
    type ImageUrlOptions,
    type JellyfinAuthContext,
    type JellyfinClientOptions
};

export type ServerAmbientFeedSource = Exclude<AmbientFeedSource, 'branded'>;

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
        feedSource: ServerAmbientFeedSource,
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
 * Check whether an optional AbortSignal is currently aborted without narrowing across await boundaries.
 * @param signal - Optional AbortSignal.
 * @returns True when signal is present and aborted.
 */
function isSignalAborted(signal?: AbortSignal): boolean {
    return signal?.aborted === true;
}

/**
 * Fetch-backed Jellyfin API client delegating HTTP transport and runtime validation.
 */
export class JellyfinHttpClient implements JellyfinClient {
    public readonly auth: JellyfinAuthContext;
    private readonly transport: JellyfinTransport;

    /**
     * Construct a JellyfinHttpClient wrapping a configured JellyfinTransport.
     * @param transport - Underlying Jellyfin HTTP transport.
     */
    public constructor(transport: JellyfinTransport) {
        this.auth = transport.auth;
        this.transport = transport;
    }

    /**
     * Close an open Jellyfin live stream.
     * @param liveStreamId - Active live stream identifier.
     * @param signal - Optional AbortSignal.
     * @param keepalive - Keep request alive during page unload.
     * @returns Promise resolving once closed.
     */
    public readonly closeLiveStream = async (
        liveStreamId: string,
        signal?: AbortSignal,
        keepalive = false
    ): Promise<void> => {
        if (liveStreamId.length === 0) {
            return;
        }

        await this.transport.request(
            'POST',
            `LiveStreams/Close?liveStreamId=${encodeURIComponent(liveStreamId)}`,
            undefined,
            signal,
            keepalive
        );
    };

    /**
     * Measure sustainable download bitrate via Jellyfin BitrateTest.
     * @param signal - Optional AbortSignal.
     * @param maxBitrateCeiling - Optional hardware bitrate ceiling.
     * @returns Sustained bitrate in bits per second.
     */
    public readonly detectBitrate = (
        signal?: AbortSignal,
        maxBitrateCeiling?: number
    ): Promise<number> =>
        this.transport.detectBitrate(signal, maxBitrateCeiling);

    /**
     * Fetch a binary asset (subtitle stream or font attachment) as Uint8Array.
     * @param url - Absolute or server-relative resource URL.
     * @param signal - Optional AbortSignal.
     * @returns Binary payload bytes.
     */
    public readonly fetchBinary = (
        url: string,
        signal?: AbortSignal
    ): Promise<Uint8Array> =>
        this.transport.fetchResource(
            url,
            signal,
            async (response) => new Uint8Array(await response.arrayBuffer())
        );

    /**
     * Fetch a text resource (e.g. ASS/WebVTT subtitle file) as string.
     * @param url - Absolute or server-relative resource URL.
     * @param signal - Optional AbortSignal.
     * @returns Response body text.
     */
    public readonly fetchText = (
        url: string,
        signal?: AbortSignal
    ): Promise<string> =>
        this.transport.fetchResource(url, signal, (response) =>
            response.text()
        );

    /**
     * Fetch active Chromecast sessions from GET /Sessions with user-scoped read-only fallback.
     * @param signal - Optional AbortSignal.
     * @param userId - Optional Jellyfin user ID.
     * @returns Frozen list of active Chromecast session summaries.
     */
    public readonly getActiveCastSessions = async (
        signal?: AbortSignal,
        userId?: string | null
    ): Promise<readonly JellyfinSessionSummary[]> => {
        const trimmedUserId = userId?.trim();
        const hasUserId =
            trimmedUserId !== undefined && trimmedUserId.length > 0;
        const primaryPath = hasUserId
            ? `Sessions?activeWithinSeconds=960&controllableByUserId=${encodeURIComponent(trimmedUserId)}`
            : 'Sessions?activeWithinSeconds=960';
        const primarySessions = filterCastSessions(
            await this.transport.requestJson(
                'GET',
                primaryPath,
                undefined,
                signal
            ),
            false
        );

        if (!hasUserId || isSignalAborted(signal)) {
            return primarySessions;
        }

        let fallbackRaw: unknown;

        try {
            fallbackRaw = await this.transport.requestJson(
                'GET',
                'Sessions?activeWithinSeconds=960',
                undefined,
                signal
            );
        } catch (error: unknown) {
            if (isSignalAborted(signal)) {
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
    };

    /**
     * Fetch items for the idle ambient screen or browse shelf based on the chosen feed source.
     * @param feedSource - Active server ambient feed source.
     * @param userId - Optional Jellyfin user ID.
     * @param signal - Optional AbortSignal.
     * @returns Frozen array of JellyfinItem entries.
     */
    public readonly getAmbientItems = async (
        feedSource: ServerAmbientFeedSource,
        userId: string | null,
        signal?: AbortSignal
    ): Promise<readonly JellyfinItem[]> => {
        if (feedSource === 'resume') {
            const result = await this.getResumeItems(5, signal);

            return Object.freeze([...(result.Items ?? [])]);
        }

        const trimmedUserId = userId?.trim();
        let path: string;

        switch (feedSource) {
            case 'latest':
                path =
                    trimmedUserId !== undefined && trimmedUserId.length > 0
                        ? `Users/${encodeURIComponent(trimmedUserId)}/Items/Latest?Limit=8&Fields=MediaSources,Chapters&ImageTypeLimit=1&EnableImageTypes=Backdrop,Primary`
                        : 'Items/Latest?Limit=8&Fields=MediaSources,Chapters&ImageTypeLimit=1&EnableImageTypes=Backdrop,Primary';
                break;
            case 'favorites':
                path =
                    'Items?Filters=IsFavorite&Recursive=true&Limit=8&IncludeItemTypes=Movie,Series&Fields=Overview&ImageTypes=Backdrop';
                break;
            case 'random':
                path =
                    'Items?SortBy=Random&Recursive=true&Limit=8&IncludeItemTypes=Movie,Series&Fields=Overview&ImageTypes=Backdrop';
                break;
        }

        return this.transport.requestValidatedJson(
            'GET',
            path,
            decodeAmbientItems,
            undefined,
            signal,
            this.transport.optionalRequestTimeoutMs
        );
    };

    /**
     * Fetch synchronized lyrics for an audio item, returning null on HTTP 404 or empty responses.
     * @param itemId - Jellyfin audio item identifier.
     * @param signal - Optional AbortSignal.
     * @returns LyricResponseDto or null.
     */
    public readonly getAudioLyrics = async (
        itemId: string,
        signal?: AbortSignal
    ): Promise<LyricResponseDto | null> => {
        try {
            return await this.transport.requestValidatedJson(
                'GET',
                `Audio/${encodeURIComponent(itemId)}/Lyrics`,
                decodeLyricResponseDto,
                undefined,
                signal,
                this.transport.optionalRequestTimeoutMs
            );
        } catch (error: unknown) {
            if (error instanceof JellyfinHttpError && error.status === 404) {
                return null;
            }

            throw error;
        }
    };

    /**
     * Fetch the currently authenticated Jellyfin user profile.
     * @param signal - Optional AbortSignal.
     * @returns Validated JellyfinUser.
     */
    public readonly getCurrentUser = (
        signal?: AbortSignal
    ): Promise<JellyfinUser> =>
        this.transport.requestValidatedJson(
            'GET',
            'Users/Me',
            decodeJellyfinUser,
            undefined,
            signal
        );

    /**
     * Fetch DisplayPreferences for a client and preferences ID, returning null on 404 or empty body.
     * @param clientName - DisplayPreferences client namespace.
     * @param id - DisplayPreferences document ID.
     * @param signal - Optional AbortSignal.
     * @returns Validated DisplayPreferencesDto or null.
     */
    public readonly getDisplayPreferences = async (
        clientName: string,
        id: string,
        signal?: AbortSignal
    ): Promise<DisplayPreferencesDto | null> => {
        try {
            return await this.transport.requestValidatedJson(
                'GET',
                `DisplayPreferences/${encodeURIComponent(id)}?client=${encodeURIComponent(clientName)}`,
                decodeDisplayPreferencesDto,
                undefined,
                signal,
                this.transport.optionalRequestTimeoutMs
            );
        } catch (error: unknown) {
            if (error instanceof JellyfinHttpError && error.status === 404) {
                return null;
            }

            throw error;
        }
    };

    /**
     * Fetch non-missing episodes for a TV series.
     * @param seriesId - Jellyfin series identifier.
     * @param signal - Optional AbortSignal.
     * @returns Validated JellyfinItemsResult.
     */
    public readonly getEpisodes = (
        seriesId: string,
        signal?: AbortSignal
    ): Promise<JellyfinItemsResult> =>
        this.transport.requestValidatedJson(
            'GET',
            `Shows/${encodeURIComponent(seriesId)}/Episodes?IsMissing=false`,
            decodeJellyfinItemsResult,
            undefined,
            signal
        );

    /**
     * Fetch an InstantMix playlist seeded from a supported music item.
     * @param item - Seed JellyfinItem.
     * @param signal - Optional AbortSignal.
     * @returns Validated JellyfinItemsResult.
     */
    public readonly getInstantMix = (
        item: JellyfinItem,
        signal?: AbortSignal
    ): Promise<JellyfinItemsResult> => {
        if (item.Id === undefined || item.Id.length === 0) {
            return Promise.reject(new Error('Item ID not provided'));
        }

        if (
            item.Type === undefined ||
            item.Type === null ||
            !INSTANT_MIX_TYPES.has(item.Type)
        ) {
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

        return this.transport.requestValidatedJson(
            'GET',
            `Items/${encodeURIComponent(item.Id)}/InstantMix?${params.toString()}`,
            decodeJellyfinItemsResult,
            undefined,
            signal
        );
    };

    /**
     * Fetch cinema intros for a feature item, falling back to the user-scoped endpoint on 404/405.
     * @param itemId - Feature item identifier.
     * @param userId - Optional Jellyfin user ID for fallback endpoint.
     * @param signal - Optional AbortSignal.
     * @returns Validated JellyfinItemsResult.
     */
    public readonly getIntros = async (
        itemId: string,
        userId?: string | null,
        signal?: AbortSignal
    ): Promise<JellyfinItemsResult> => {
        const encodedItemId = encodeURIComponent(itemId);

        try {
            return await this.transport.requestValidatedJson(
                'GET',
                `Items/${encodedItemId}/Intros`,
                decodeJellyfinItemsResult,
                undefined,
                signal,
                this.transport.optionalRequestTimeoutMs
            );
        } catch (error: unknown) {
            if (!isNotFoundOrMethodNotAllowed(error)) {
                throw error;
            }
        }

        if (userId === undefined || userId === null || userId.length === 0) {
            return Object.freeze({ Items: Object.freeze([]) });
        }

        try {
            return await this.transport.requestValidatedJson(
                'GET',
                `Users/${encodeURIComponent(userId)}/Items/${encodedItemId}/Intros`,
                decodeJellyfinItemsResult,
                undefined,
                signal,
                this.transport.optionalRequestTimeoutMs
            );
        } catch (error: unknown) {
            if (isNotFoundOrMethodNotAllowed(error)) {
                return Object.freeze({ Items: Object.freeze([]) });
            }

            throw error;
        }
    };

    /**
     * Fetch a single Jellyfin item by ID.
     * @param itemId - Jellyfin item identifier.
     * @param signal - Optional AbortSignal.
     * @returns Validated JellyfinItem.
     */
    public readonly getItem = (
        itemId: string,
        signal?: AbortSignal
    ): Promise<JellyfinItem> =>
        this.transport.requestValidatedJson(
            'GET',
            `Items/${encodeURIComponent(itemId)}`,
            decodeJellyfinItem,
            undefined,
            signal
        );

    /**
     * Query Jellyfin items matching an ItemsQuery.
     * @param query - Strongly typed items query.
     * @param signal - Optional AbortSignal.
     * @returns Validated JellyfinItemsResult.
     */
    public readonly getItems = (
        query: ItemsQuery,
        signal?: AbortSignal
    ): Promise<JellyfinItemsResult> =>
        this.transport.requestValidatedJson(
            'GET',
            `Items?${buildItemsQueryParams(query).toString()}`,
            decodeJellyfinItemsResult,
            undefined,
            signal
        );

    /**
     * Fetch MediaSegments (intro/outro/recap markers) for an item, returning an empty list on 404/405.
     * @param itemId - Jellyfin item identifier.
     * @param signal - Optional AbortSignal.
     * @returns Validated MediaSegmentsResult.
     */
    public readonly getMediaSegments = async (
        itemId: string,
        signal?: AbortSignal
    ): Promise<MediaSegmentsResult> => {
        try {
            return await this.transport.requestValidatedJson(
                'GET',
                `MediaSegments/${encodeURIComponent(itemId)}`,
                decodeMediaSegmentsResult,
                undefined,
                signal,
                this.transport.optionalRequestTimeoutMs
            );
        } catch (error: unknown) {
            if (isNotFoundOrMethodNotAllowed(error)) {
                return Object.freeze({ Items: Object.freeze([]) });
            }

            throw error;
        }
    };

    /**
     * Request PlaybackInfo media sources and play session ID for an item.
     * @param itemId - Jellyfin item identifier.
     * @param body - PlaybackInfoRequest payload including DeviceProfile.
     * @param signal - Optional AbortSignal.
     * @returns Validated PlaybackInfoResponse.
     */
    public readonly getPlaybackInfo = (
        itemId: string,
        body: PlaybackInfoRequest,
        signal?: AbortSignal
    ): Promise<PlaybackInfoResponse> =>
        this.transport.requestValidatedJson(
            'POST',
            `Items/${encodeURIComponent(itemId)}/PlaybackInfo`,
            decodePlaybackInfoResponse,
            body,
            signal
        );

    /**
     * Fetch resumable video items for Continue Watching ambient rotation.
     * @param limit - Maximum number of items to return.
     * @param signal - Optional AbortSignal.
     * @returns Validated JellyfinItemsResult containing resumable video items.
     */
    public readonly getResumeItems = (
        limit: number,
        signal?: AbortSignal
    ): Promise<JellyfinItemsResult> =>
        this.transport.requestValidatedJson(
            'GET',
            `UserItems/Resume?Limit=${limit}&Fields=MediaSources,Chapters&ImageTypes=Backdrop&MediaTypes=Video`,
            decodeJellyfinItemsResult,
            undefined,
            signal,
            this.transport.optionalRequestTimeoutMs
        );

    /**
     * Open a Jellyfin live TV or external stream.
     * @param body - OpenLiveStreamRequest payload.
     * @param signal - Optional AbortSignal.
     * @returns Validated LiveStreamResponse.
     */
    public readonly openLiveStream = (
        body: OpenLiveStreamRequest,
        signal?: AbortSignal
    ): Promise<LiveStreamResponse> =>
        this.transport.requestValidatedJson(
            'POST',
            'LiveStreams/Open',
            decodeLiveStreamResponse,
            body,
            signal
        );

    /**
     * Send a keepalive ping for an active Jellyfin transcoding playback session.
     * @param playSessionId - Active PlaySessionId.
     * @param signal - Optional AbortSignal.
     * @returns Promise resolving when acknowledged.
     */
    public readonly pingPlaybackSession = async (
        playSessionId: string,
        signal?: AbortSignal
    ): Promise<void> => {
        await this.postVoid(
            `Sessions/Playing/Ping?playSessionId=${encodeURIComponent(playSessionId)}`,
            undefined,
            signal
        );
    };

    /**
     * Report full client capabilities and DeviceProfile to Jellyfin.
     * @param capabilities - ClientCapabilitiesPayload to publish.
     * @param signal - Optional AbortSignal.
     * @returns Promise resolving when acknowledged.
     */
    public readonly postFullCapabilities = async (
        capabilities: ClientCapabilitiesPayload,
        signal?: AbortSignal
    ): Promise<void> => {
        await this.postVoid('Sessions/Capabilities/Full', capabilities, signal);
    };

    /**
     * Report periodic playback progress to Jellyfin.
     * @param payload - PlaybackProgressPayload snapshot.
     * @param signal - Optional AbortSignal.
     * @returns Promise resolving when acknowledged.
     */
    public readonly reportPlaybackProgress = async (
        payload: PlaybackProgressPayload,
        signal?: AbortSignal
    ): Promise<void> => {
        await this.postVoid('Sessions/Playing/Progress', payload, signal);
    };

    /**
     * Report playback start to Jellyfin.
     * @param payload - PlaybackProgressPayload snapshot.
     * @param signal - Optional AbortSignal.
     * @returns Promise resolving when acknowledged.
     */
    public readonly reportPlaybackStart = async (
        payload: PlaybackProgressPayload,
        signal?: AbortSignal
    ): Promise<void> => {
        await this.postVoid('Sessions/Playing', payload, signal);
    };

    /**
     * Report playback stop to Jellyfin.
     * @param payload - Final PlaybackProgressPayload snapshot.
     * @param signal - Optional AbortSignal.
     * @param keepalive - Keep request alive during unload/shutdown.
     * @returns Promise resolving when acknowledged.
     */
    public readonly reportPlaybackStopped = async (
        payload: PlaybackProgressPayload,
        signal?: AbortSignal,
        keepalive = false
    ): Promise<void> => {
        await this.postVoid(
            'Sessions/Playing/Stopped',
            payload,
            signal,
            keepalive
        );
    };

    /**
     * Dispatch a remote Playstate command to an active Jellyfin session.
     * @param sessionId - Target Jellyfin session ID.
     * @param command - JellyfinPlaystateCommand to invoke.
     * @param seekPositionTicks - Target position in ticks when command is Seek.
     * @param signal - Optional AbortSignal.
     * @returns Promise resolving when dispatched.
     */
    public readonly sendPlaystateCommand = async (
        sessionId: string,
        command: JellyfinPlaystateCommand,
        seekPositionTicks?: number,
        signal?: AbortSignal
    ): Promise<void> => {
        const trimmedSessionId = sessionId.trim();

        if (trimmedSessionId.length === 0) {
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

            await this.transport.request(
                'POST',
                `${basePath}?seekPositionTicks=${Math.max(0, Math.round(seekPositionTicks))}`,
                undefined,
                signal
            );

            return;
        }

        await this.transport.request('POST', basePath, undefined, signal);
    };

    /**
     * Dispatch a GeneralCommand payload to an active Jellyfin session.
     * @param sessionId - Target Jellyfin session ID.
     * @param name - GeneralCommand name.
     * @param args - Optional string command arguments.
     * @param signal - Optional AbortSignal.
     * @returns Promise resolving when dispatched.
     */
    public readonly sendSessionCommand = async (
        sessionId: string,
        name: string,
        args?: Readonly<Record<string, string>>,
        signal?: AbortSignal
    ): Promise<void> => {
        const trimmedSessionId = sessionId.trim();

        if (trimmedSessionId.length === 0) {
            return;
        }

        await this.transport.request(
            'POST',
            `Sessions/${encodeURIComponent(trimmedSessionId)}/Command`,
            {
                Arguments: args ?? {},
                Name: name
            },
            signal
        );
    };

    /**
     * Stop active FFmpeg transcoding sessions for a PlaySessionId.
     * @param playSessionId - Active PlaySessionId.
     * @param signal - Optional AbortSignal.
     * @param keepalive - Keep request alive during unload/shutdown.
     * @returns Promise resolving when stopped.
     */
    public readonly stopActiveEncodings = async (
        playSessionId: string,
        signal?: AbortSignal,
        keepalive = false
    ): Promise<void> => {
        if (playSessionId.length === 0) {
            return;
        }

        const params = new URLSearchParams({
            deviceId: this.auth.deviceId,
            playSessionId
        });

        await this.transport.request(
            'DELETE',
            `Videos/ActiveEncodings?${params.toString()}`,
            undefined,
            signal,
            keepalive
        );
    };

    /**
     * Persist updated DisplayPreferences for a client and preferences ID.
     * @param clientName - DisplayPreferences client namespace.
     * @param id - DisplayPreferences document ID.
     * @param payload - DisplayPreferencesDto payload to save.
     * @param signal - Optional AbortSignal.
     * @returns Promise resolving when saved.
     */
    public readonly updateDisplayPreferences = async (
        clientName: string,
        id: string,
        payload: DisplayPreferencesDto,
        signal?: AbortSignal
    ): Promise<void> => {
        await this.postVoid(
            `DisplayPreferences/${encodeURIComponent(id)}?client=${encodeURIComponent(clientName)}`,
            payload,
            signal
        );
    };

    /**
     * Issue a fire-and-verify POST request discarding the response body.
     * @param path - Relative Jellyfin endpoint path.
     * @param body - Optional JSON payload.
     * @param signal - Optional AbortSignal.
     * @param keepalive - Keep request alive during page unload.
     * @returns Promise resolving when acknowledged.
     */
    private async postVoid(
        path: string,
        body?: unknown,
        signal?: AbortSignal,
        keepalive = false
    ): Promise<void> {
        await this.transport.request('POST', path, body, signal, keepalive);
    }
}

/**
 * Create a zero-dependency fetch-backed Jellyfin API client bound to an auth context.
 * @param auth - Jellyfin server URL, token, and device identity.
 * @param fetchFn - Fetch implementation (defaults to globalThis.fetch).
 * @param nowMs - Monotonic clock function for bitrate timing (defaults to performance.now()).
 * @param options - Optional request timeout configuration overrides.
 * @returns Immutable JellyfinClient instance.
 */
export function createJellyfinClient(
    auth: JellyfinAuthContext,
    fetchFn: FetchFn = (input, init): Promise<Response> => fetch(input, init),
    nowMs: () => number = defaultNowMs,
    options?: JellyfinClientOptions
): JellyfinClient {
    return Object.freeze(
        new JellyfinHttpClient(
            new JellyfinTransport(auth, fetchFn, nowMs, options)
        )
    );
}
