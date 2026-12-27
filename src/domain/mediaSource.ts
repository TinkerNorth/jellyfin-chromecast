import { readOwnProperty, readTrimmedString } from './guards';
import type {
    JellyfinItem,
    MediaSourceInfo,
    MediaStream,
    PlayMethod
} from './jellyfinTypes';
import { buildImageUrl, buildServerUrl } from './serverUrl';
import { classifyClientSubtitleFormat } from './subtitles';
import { parseTranscodingQuery } from './transcodingQuery';

export const TICKS_PER_SECOND = 10_000_000;

export type HlsSegmentFormat = 'FMP4' | 'TS';

export interface AudioTrackSpec {
    readonly language: string;
    readonly name: string;
    readonly trackId: number;
}

export interface ExternalSubtitleTrackSpec {
    readonly contentId: string;
    readonly contentType: 'application/ttml+xml' | 'text/vtt';
    readonly isClientRendered?: boolean;
    readonly isHlsInband?: boolean;
    readonly language: string;
    readonly name: string;
    readonly trackId: number;
}

export interface StreamInfo {
    readonly audioStreamIndex: number | null;
    readonly audioTracks: readonly AudioTrackSpec[];
    readonly canClientSeek: boolean;
    readonly contentType: string;
    readonly hlsSegmentFormat: HlsSegmentFormat | null;
    readonly isLive: boolean;
    readonly mediaSource: MediaSourceInfo;
    readonly playMethod: PlayMethod;
    readonly playerStartPositionTicks: number;
    readonly startPositionTicks: number;
    readonly subtitleStreamIndex: number | null;
    readonly tracks: readonly ExternalSubtitleTrackSpec[];
    readonly url: string;
}

/**
 * Convert Jellyfin 100-nanosecond ticks to seconds.
 * @param ticks - Duration or timestamp in ticks.
 * @returns Equivalent value in seconds.
 */
export function ticksToSeconds(ticks: number): number {
    return ticks / TICKS_PER_SECOND;
}

/**
 * Convert seconds to integer Jellyfin 100-nanosecond ticks.
 * @param seconds - Duration or timestamp in seconds.
 * @returns Rounded integer ticks.
 */
export function secondsToTicks(seconds: number): number {
    return Math.round(seconds * TICKS_PER_SECOND);
}

/**
 * Find a MediaStream matching both Type and Index.
 * @param streams - Candidate MediaStream entries.
 * @param type - Stream type (e.g. 'Audio', 'Subtitle', 'Video').
 * @param index - Numeric stream index.
 * @returns Matching MediaStream or undefined.
 */
export function getStreamByIndex(
    streams: readonly MediaStream[],
    type: string,
    index: number
): MediaStream | undefined {
    return streams.find(
        (stream) => stream.Type === type && stream.Index === index
    );
}

/**
 * Determine whether a MediaSourceInfo can be direct-played safely over Cast HTTP.
 * @param mediaSource - Candidate MediaSourceInfo.
 * @returns True when protocol is Http and no custom required headers are present.
 */
export function isDirectPlayEligible(mediaSource: MediaSourceInfo): boolean {
    if (mediaSource.Protocol !== 'Http') {
        return false;
    }

    const headers = mediaSource.RequiredHttpHeaders;

    if (
        headers === null ||
        headers === undefined ||
        Object.keys(headers).length === 0
    ) {
        return true;
    }

    return false;
}

/**
 * Return a normalized clone of a MediaSourceInfo without mutating the input DTO.
 * @param source - Candidate MediaSourceInfo.
 * @returns Frozen normalized MediaSourceInfo.
 */
export function normalizeMediaSource(source: MediaSourceInfo): MediaSourceInfo {
    const canDirectPlay =
        source.SupportsDirectPlay === true && isDirectPlayEligible(source);

    return Object.freeze({
        ...source,
        SupportsDirectPlay: canDirectPlay
    });
}

/**
 * Direct streams and photos get receiver-built URLs. Transcodes require a path from Jellyfin.
 * @param source - Normalized source, after opening the live stream when required.
 * @param item - Optional item for identifying photo downloads.
 * @returns True when the receiver can build a stream URL.
 */
export function hasStreamPath(
    source: MediaSourceInfo,
    item?: JellyfinItem
): boolean {
    return (
        source.SupportsDirectPlay === true ||
        source.SupportsDirectStream === true ||
        isPhotoItem(item) ||
        readTrimmedString(source.TranscodingUrl) !== undefined
    );
}

/**
 * Choose the optimal playable MediaSourceInfo (preferredMediaSourceId if playable, else DirectPlay > DirectStream > Transcode).
 * @param versions - Candidate MediaSourceInfo list from Jellyfin PlaybackInfo.
 * @param preferredMediaSourceId - Optional preferred MediaSourceId to honor first when playable.
 * @param item - Optional item for identifying photo downloads.
 * @returns Normalized chosen MediaSourceInfo, or null if none can play.
 */
export function selectOptimalMediaSource(
    versions: readonly MediaSourceInfo[],
    preferredMediaSourceId?: string | null,
    item?: JellyfinItem
): MediaSourceInfo | null {
    const normalized = versions
        .map(normalizeMediaSource)
        .filter(
            (source) =>
                source.RequiresOpening === true || hasStreamPath(source, item)
        );

    if (
        preferredMediaSourceId !== null &&
        preferredMediaSourceId !== undefined &&
        preferredMediaSourceId.length > 0
    ) {
        const preferred = normalized.find(
            (s) =>
                s.Id === preferredMediaSourceId &&
                (s.SupportsDirectPlay === true ||
                    s.SupportsDirectStream === true ||
                    s.SupportsTranscoding === true)
        );

        if (preferred !== undefined) {
            return preferred;
        }
    }

    return (
        normalized.find((s) => s.SupportsDirectPlay === true) ??
        normalized.find((s) => s.SupportsDirectStream === true) ??
        normalized.find((s) => s.SupportsTranscoding === true) ??
        null
    );
}

/**
 * Check whether a media source uses HLS transcoding delivery.
 * @param mediaSource - Selected MediaSourceInfo.
 * @returns True when TranscodingSubProtocol is 'hls'.
 */
export function isHlsMediaSource(mediaSource: MediaSourceInfo): boolean {
    return mediaSource.TranscodingSubProtocol?.toLowerCase() === 'hls';
}

/**
 * Resolve the CAF HLS segment format for an HLS media source.
 * @param mediaSource - Selected MediaSourceInfo.
 * @returns 'FMP4', 'TS', or null for non-HLS streams.
 */
export function resolveHlsSegmentFormat(
    mediaSource: MediaSourceInfo
): HlsSegmentFormat | null {
    if (!isHlsMediaSource(mediaSource)) {
        return null;
    }

    const container =
        readTrimmedString(mediaSource.TranscodingContainer) ??
        parseTranscodingQuery(mediaSource.TranscodingUrl).segmentContainer;

    return container?.toLowerCase() === 'mp4' ? 'FMP4' : 'TS';
}

/**
 * Resolve initial CAF LoadRequestData.activeTrackIds so disabled, HLS in-band, or client-rendered subtitles stay inactive until load completes.
 * @param subtitleStreamIndex - Selected subtitle stream index, or null/-1 when disabled.
 * @param tracks - Optional registered CAF subtitle tracks to validate track presence and exclude non-sideloaded tracks.
 * @returns Active track ID list (empty when subtitles are off, HLS in-band, or client-rendered).
 */
export function resolveInitialActiveTrackIds(
    subtitleStreamIndex: number | null,
    tracks?: readonly ExternalSubtitleTrackSpec[]
): readonly number[] {
    if (subtitleStreamIndex === null || subtitleStreamIndex < 0) {
        return Object.freeze([]);
    }

    if (tracks !== undefined) {
        const matched = tracks.find(
            (track) => track.trackId === subtitleStreamIndex
        );

        if (
            matched === undefined ||
            matched.isClientRendered === true ||
            matched.isHlsInband === true
        ) {
            return Object.freeze([]);
        }
    }

    return Object.freeze([subtitleStreamIndex]);
}

/**
 * Build audio track metadata specifications for CAF media track exposure.
 * @param mediaSource - Selected MediaSourceInfo.
 * @returns Frozen array of AudioTrackSpec entries.
 */
export function buildAudioTrackSpecs(
    mediaSource: MediaSourceInfo
): readonly AudioTrackSpec[] {
    const streams = mediaSource.MediaStreams ?? [];
    const tracks: AudioTrackSpec[] = [];

    for (const stream of streams) {
        if (
            stream.Type !== 'Audio' ||
            stream.Index === null ||
            stream.Index === undefined
        ) {
            continue;
        }

        tracks.push(
            Object.freeze({
                language: stream.Language ?? 'und',
                name: stream.DisplayTitle ?? `Audio ${stream.Index}`,
                trackId: stream.Index
            })
        );
    }

    return Object.freeze(tracks);
}

/**
 * Build an HLS in-band subtitle track specification when codec is VTT/WebVTT or unspecified.
 * @param stream - Subtitle MediaStream with DeliveryMethod === 'Hls'.
 * @param trackId - Numeric MediaStream index.
 * @returns Frozen ExternalSubtitleTrackSpec or null for non-VTT codecs.
 */
function buildHlsSubtitleTrack(
    stream: MediaStream,
    trackId: number
): ExternalSubtitleTrackSpec | null {
    const codec = stream.Codec?.trim().toLowerCase() ?? '';

    if (codec.length > 0 && codec !== 'vtt' && codec !== 'webvtt') {
        return null;
    }

    return Object.freeze({
        contentId: '',
        contentType: 'text/vtt',
        isHlsInband: true,
        language: stream.Language ?? 'und',
        name: stream.DisplayTitle ?? `Subtitle ${trackId}`,
        trackId
    });
}

/**
 * Build an external subtitle track specification for CAF track registration.
 * @param stream - Subtitle MediaStream with DeliveryMethod === 'External'.
 * @param trackId - Numeric MediaStream index.
 * @param serverAddress - Jellyfin server base URL.
 * @returns Frozen ExternalSubtitleTrackSpec or null when DeliveryUrl is absent.
 */
function buildExternalUrlSubtitleTrack(
    stream: MediaStream,
    trackId: number,
    serverAddress: string
): ExternalSubtitleTrackSpec | null {
    const deliveryUrl = stream.DeliveryUrl;

    if (
        deliveryUrl === null ||
        deliveryUrl === undefined ||
        deliveryUrl.length === 0
    ) {
        return null;
    }

    const isTtml =
        stream.Codec?.trim().toLowerCase() === 'ttml' ||
        /\.ttml(?:$|\?)/i.test(deliveryUrl);
    const isClientRendered =
        !isTtml && classifyClientSubtitleFormat(stream.Codec) !== null;
    const contentId =
        stream.IsExternalUrl === true
            ? deliveryUrl
            : buildServerUrl(serverAddress, deliveryUrl);

    return Object.freeze({
        contentId,
        contentType: isTtml ? 'application/ttml+xml' : 'text/vtt',
        ...(isClientRendered ? { isClientRendered: true } : {}),
        language: stream.Language ?? 'und',
        name: stream.DisplayTitle ?? `Subtitle ${trackId}`,
        trackId
    });
}

/**
 * Build a single ExternalSubtitleTrackSpec for a subtitle MediaStream, or null when skipped.
 * @param stream - Candidate MediaStream entry.
 * @param serverAddress - Jellyfin server base URL.
 * @returns Frozen ExternalSubtitleTrackSpec or null.
 */
function buildSingleExternalSubtitleTrack(
    stream: MediaStream,
    serverAddress: string
): ExternalSubtitleTrackSpec | null {
    if (
        stream.Type !== 'Subtitle' ||
        stream.Index === null ||
        stream.Index === undefined
    ) {
        return null;
    }

    if (stream.DeliveryMethod === 'Hls') {
        return buildHlsSubtitleTrack(stream, stream.Index);
    }

    if (stream.DeliveryMethod === 'External') {
        return buildExternalUrlSubtitleTrack(
            stream,
            stream.Index,
            serverAddress
        );
    }

    return null;
}

/**
 * Build subtitle track specifications for CAF (HLS in-band VTT plus external subtitle entries).
 * External tracks matching a client-rendered format (VTT/SRT/PGS/ASS/SSA, excluding TTML) set
 * `isClientRendered: true` so CAF/Shaka never eagerly downloads sideloaded subtitle URLs at load time
 * while still advertising trackId, language, and name in Cast track pickers.
 * @param mediaSource - Selected MediaSourceInfo.
 * @param serverAddress - Jellyfin server base URL.
 * @returns Frozen array of ExternalSubtitleTrackSpec entries.
 */
export function buildExternalSubtitleTracks(
    mediaSource: MediaSourceInfo,
    serverAddress: string
): readonly ExternalSubtitleTrackSpec[] {
    const streams = mediaSource.MediaStreams ?? [];
    const tracks: ExternalSubtitleTrackSpec[] = [];

    for (const stream of streams) {
        const spec = buildSingleExternalSubtitleTrack(stream, serverAddress);

        if (spec !== null) {
            tracks.push(spec);
        }
    }

    return Object.freeze(tracks);
}

/**
 * Determine whether a Jellyfin item represents a static photo.
 * @param item - Candidate Jellyfin item.
 * @returns True when Type is 'Photo' or MediaType is 'photo'.
 */
export function isPhotoItem(item: JellyfinItem | null | undefined): boolean {
    return item?.Type === 'Photo' || item?.MediaType?.toLowerCase() === 'photo';
}

/**
 * Determine whether a Jellyfin item represents an audiobook.
 * @param item - Candidate Jellyfin item.
 * @returns True when Type is 'AudioBook' or MediaType is 'book'.
 */
export function isAudiobookItem(
    item: JellyfinItem | null | undefined
): boolean {
    return (
        item?.Type === 'AudioBook' || item?.MediaType?.toLowerCase() === 'book'
    );
}

/**
 * Determine whether a Jellyfin item should use audio stream endpoints and MIME types.
 * Treats both MediaType='Audio' and audiobooks (including Type='AudioBook' with MediaType='Book') as audio.
 * @param item - Jellyfin item.
 * @returns True when item is an audio or audiobook stream.
 */
function isAudioStreamItem(item: JellyfinItem): boolean {
    return item.MediaType?.toLowerCase() === 'audio' || isAudiobookItem(item);
}

/**
 * Determine whether a Jellyfin item or media source represents a Live TV channel or stream.
 * @param item - Candidate Jellyfin item.
 * @param mediaSource - Optional MediaSourceInfo to check IsInfiniteStream.
 * @returns True when infinite stream or Live TV channel type.
 */
export function isLiveTvItem(
    item: JellyfinItem | null | undefined,
    mediaSource?: MediaSourceInfo | null
): boolean {
    return (
        mediaSource?.IsInfiniteStream === true ||
        item?.Type === 'TvChannel' ||
        item?.Type === 'LiveTvChannel'
    );
}

/**
 * Resolve the MIME content type for a Jellyfin item and container.
 * @param item - Jellyfin item.
 * @param container - File/stream container extension.
 * @param isHls - True when served over HLS.
 * @returns MIME type string.
 */
function resolveContentType(
    item: JellyfinItem,
    container: string,
    isHls: boolean
): string {
    if (isHls) {
        return 'application/x-mpegurl';
    }

    const mediaType = isAudioStreamItem(item) ? 'audio' : 'video';
    const normalized = container.toLowerCase();

    if (normalized === 'm4v') {
        return 'video/mp4';
    }

    if (normalized === 'm4a') {
        return 'audio/mp4';
    }

    if (normalized === 'mp3') {
        return 'audio/mpeg';
    }

    return `${mediaType}/${normalized.length > 0 ? normalized : 'mp4'}`;
}

/**
 * Build a StreamInfo descriptor for a static Jellyfin photo item.
 * @param item - Jellyfin photo item.
 * @param mediaSource - Selected MediaSourceInfo.
 * @param serverAddress - Jellyfin server base URL.
 * @param accessToken - Jellyfin API key used for Download fallback.
 * @returns Frozen StreamInfo.
 */
function buildPhotoStreamInfo(
    item: JellyfinItem,
    mediaSource: MediaSourceInfo,
    serverAddress: string,
    accessToken: string
): StreamInfo {
    const itemId = item.Id ?? '';
    const primaryTag =
        item.ImageTags !== null && item.ImageTags !== undefined
            ? readOwnProperty(item.ImageTags, 'Primary')
            : undefined;
    let photoUrl = '';

    if (itemId.length > 0) {
        if (primaryTag !== undefined && primaryTag.length > 0) {
            photoUrl = buildImageUrl(
                serverAddress,
                itemId,
                'Primary',
                primaryTag
            );
        } else {
            const downloadParams = new URLSearchParams({
                ApiKey: accessToken
            });

            photoUrl = buildServerUrl(
                serverAddress,
                `Items/${encodeURIComponent(itemId)}/Download?${downloadParams.toString()}`
            );
        }
    }

    return Object.freeze({
        audioStreamIndex: null,
        audioTracks: Object.freeze([]),
        canClientSeek: false,
        contentType: 'image/jpeg',
        hlsSegmentFormat: null,
        isLive: false,
        mediaSource,
        playerStartPositionTicks: 0,
        playMethod: 'DirectPlay',
        startPositionTicks: 0,
        subtitleStreamIndex: null,
        tracks: Object.freeze([]),
        url: photoUrl
    });
}

interface SharedStreamContext {
    readonly audioStreamIndex: number | null;
    readonly audioTracks: readonly AudioTrackSpec[];
    readonly isAudio: boolean;
    readonly isLive: boolean;
    readonly requestedStart: number;
    readonly subtitleStreamIndex: number | null;
    readonly tracks: readonly ExternalSubtitleTrackSpec[];
}

/**
 * Build a StreamInfo descriptor for DirectPlay or DirectStream delivery.
 * @param item - Jellyfin item being played.
 * @param mediaSource - Selected normalized MediaSourceInfo.
 * @param ctx - Precomputed track and timing context.
 * @param serverAddress - Jellyfin server base URL.
 * @param accessToken - Jellyfin API token for direct stream URLs.
 * @returns Frozen StreamInfo.
 */
function buildDirectStreamInfo(
    item: JellyfinItem,
    mediaSource: MediaSourceInfo,
    ctx: SharedStreamContext,
    serverAddress: string,
    accessToken: string
): StreamInfo {
    const playMethod: PlayMethod =
        mediaSource.SupportsDirectPlay === true ? 'DirectPlay' : 'DirectStream';
    const container = mediaSource.Container ?? (ctx.isAudio ? 'mp3' : 'mp4');
    const endpointPrefix = ctx.isAudio ? 'Audio' : 'Videos';
    const params = new URLSearchParams({
        ApiKey: accessToken,
        MediaSourceId: mediaSource.Id ?? '',
        Static: 'true'
    });

    return Object.freeze({
        audioStreamIndex: ctx.audioStreamIndex,
        audioTracks: ctx.audioTracks,
        canClientSeek: !ctx.isLive,
        contentType: resolveContentType(item, container, false),
        hlsSegmentFormat: null,
        isLive: ctx.isLive,
        mediaSource,
        playerStartPositionTicks: ctx.isLive ? 0 : ctx.requestedStart,
        playMethod,
        startPositionTicks: ctx.requestedStart,
        subtitleStreamIndex: ctx.subtitleStreamIndex,
        tracks: ctx.tracks,
        url: buildServerUrl(
            serverAddress,
            `${endpointPrefix}/${encodeURIComponent(item.Id ?? '')}/stream.${encodeURIComponent(container)}?${params.toString()}`
        )
    });
}

/**
 * Build a StreamInfo descriptor for transcoded (HLS or HTTP progressive) delivery.
 * @param item - Jellyfin item being played.
 * @param mediaSource - Selected normalized MediaSourceInfo.
 * @param ctx - Precomputed track and timing context.
 * @param serverAddress - Jellyfin server base URL.
 * @returns Frozen StreamInfo.
 */
function buildTranscodeStreamInfo(
    item: JellyfinItem,
    mediaSource: MediaSourceInfo,
    ctx: SharedStreamContext,
    serverAddress: string
): StreamInfo {
    const hls = isHlsMediaSource(mediaSource);
    const transcodingUrl = readTrimmedString(mediaSource.TranscodingUrl) ?? '';
    const container = mediaSource.TranscodingContainer ?? 'mp4';

    return Object.freeze({
        audioStreamIndex: ctx.audioStreamIndex,
        audioTracks: ctx.audioTracks,
        canClientSeek: hls && !ctx.isLive,
        contentType: resolveContentType(item, container, hls),
        hlsSegmentFormat: resolveHlsSegmentFormat(mediaSource),
        isLive: ctx.isLive,
        mediaSource,
        playerStartPositionTicks: hls && !ctx.isLive ? ctx.requestedStart : 0,
        playMethod: 'Transcode',
        startPositionTicks: ctx.requestedStart,
        subtitleStreamIndex: ctx.subtitleStreamIndex,
        tracks: ctx.tracks,
        url:
            transcodingUrl.length > 0
                ? buildServerUrl(serverAddress, transcodingUrl)
                : ''
    });
}

/**
 * Build an immutable StreamInfo descriptor for loading a media source on CAF.
 * @param item - Jellyfin item being played.
 * @param mediaSource - Selected normalized MediaSourceInfo.
 * @param startPositionTicks - Requested start position in ticks, or null.
 * @param serverAddress - Jellyfin server base URL.
 * @param accessToken - Jellyfin API token appended for direct stream URLs.
 * @returns Frozen StreamInfo.
 */
export function buildStreamInfo(
    item: JellyfinItem,
    mediaSource: MediaSourceInfo,
    startPositionTicks: number | null,
    serverAddress: string,
    accessToken: string
): StreamInfo {
    if (isPhotoItem(item)) {
        return buildPhotoStreamInfo(
            item,
            mediaSource,
            serverAddress,
            accessToken
        );
    }

    const ctx: SharedStreamContext = {
        audioStreamIndex: mediaSource.DefaultAudioStreamIndex ?? null,
        audioTracks: buildAudioTrackSpecs(mediaSource),
        isAudio: isAudioStreamItem(item),
        isLive: mediaSource.IsInfiniteStream === true,
        requestedStart:
            startPositionTicks !== null && Number.isFinite(startPositionTicks)
                ? Math.max(0, startPositionTicks)
                : 0,
        subtitleStreamIndex: mediaSource.DefaultSubtitleStreamIndex ?? null,
        tracks: buildExternalSubtitleTracks(mediaSource, serverAddress)
    };

    if (
        mediaSource.SupportsDirectPlay === true ||
        mediaSource.SupportsDirectStream === true
    ) {
        return buildDirectStreamInfo(
            item,
            mediaSource,
            ctx,
            serverAddress,
            accessToken
        );
    }

    return buildTranscodeStreamInfo(item, mediaSource, ctx, serverAddress);
}
