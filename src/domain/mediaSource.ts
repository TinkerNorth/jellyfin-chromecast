import { buildImageUrl, buildServerUrl } from '../jellyfin/client';
import type {
    JellyfinItem,
    MediaSourceInfo,
    MediaStream,
    PlayMethod
} from '../jellyfin/types';
import { classifyClientSubtitleFormat } from './subtitles';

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

    if (!headers || Object.keys(headers).length === 0) {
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
        Boolean(source.SupportsDirectPlay) && isDirectPlayEligible(source);

    return Object.freeze({
        ...source,
        SupportsDirectPlay: canDirectPlay
    });
}

/**
 * Choose the optimal playable MediaSourceInfo (preferredMediaSourceId if playable, else DirectPlay > DirectStream > Transcode).
 * @param versions - Candidate MediaSourceInfo list from Jellyfin PlaybackInfo.
 * @param preferredMediaSourceId - Optional preferred MediaSourceId to honor first when playable.
 * @returns Normalized chosen MediaSourceInfo, or null if none can play.
 */
export function selectOptimalMediaSource(
    versions: readonly MediaSourceInfo[],
    preferredMediaSourceId?: string | null
): MediaSourceInfo | null {
    const normalized = versions.map(normalizeMediaSource);

    if (preferredMediaSourceId) {
        const preferred = normalized.find(
            (s) =>
                s.Id === preferredMediaSourceId &&
                (Boolean(s.SupportsDirectPlay) ||
                    Boolean(s.SupportsDirectStream) ||
                    Boolean(s.SupportsTranscoding))
        );

        if (preferred) {
            return preferred;
        }
    }

    return (
        normalized.find((s) => s.SupportsDirectPlay) ??
        normalized.find((s) => s.SupportsDirectStream) ??
        normalized.find((s) => s.SupportsTranscoding) ??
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

    return mediaSource.TranscodingContainer?.toLowerCase() === 'mp4'
        ? 'FMP4'
        : 'TS';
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
    if (subtitleStreamIndex == null || subtitleStreamIndex < 0) {
        return Object.freeze([]);
    }

    if (tracks) {
        const matched = tracks.find(
            (track) => track.trackId === subtitleStreamIndex
        );

        if (!matched || matched.isClientRendered || matched.isHlsInband) {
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
        if (stream.Type !== 'Audio' || stream.Index == null) {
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
 * Build subtitle track specifications for CAF (external VTT/TTML, HLS in-band VTT, and client-rendered PGS/ASS/SSA metadata entries).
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
        if (stream.Type !== 'Subtitle' || stream.Index == null) {
            continue;
        }

        if (stream.DeliveryMethod === 'Hls') {
            const codec = stream.Codec?.trim().toLowerCase();

            if (codec && codec !== 'vtt' && codec !== 'webvtt') {
                continue;
            }

            tracks.push(
                Object.freeze({
                    contentId: '',
                    contentType: 'text/vtt',
                    isHlsInband: true,
                    language: stream.Language ?? 'und',
                    name: stream.DisplayTitle ?? `Subtitle ${stream.Index}`,
                    trackId: stream.Index
                })
            );
            continue;
        }

        if (stream.DeliveryMethod !== 'External' || !stream.DeliveryUrl) {
            continue;
        }

        if (classifyClientSubtitleFormat(stream.Codec) !== null) {
            tracks.push(
                Object.freeze({
                    contentId: '',
                    contentType: 'text/vtt',
                    isClientRendered: true,
                    language: stream.Language ?? 'und',
                    name: stream.DisplayTitle ?? `Subtitle ${stream.Index}`,
                    trackId: stream.Index
                })
            );
            continue;
        }

        const isTtml =
            stream.Codec?.trim().toLowerCase() === 'ttml' ||
            /\.ttml(?:$|\?)/i.test(stream.DeliveryUrl);
        const contentId = stream.IsExternalUrl
            ? stream.DeliveryUrl
            : buildServerUrl(serverAddress, stream.DeliveryUrl);

        tracks.push(
            Object.freeze({
                contentId,
                contentType: isTtml ? 'application/ttml+xml' : 'text/vtt',
                language: stream.Language ?? 'und',
                name: stream.DisplayTitle ?? `Subtitle ${stream.Index}`,
                trackId: stream.Index
            })
        );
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
        Boolean(mediaSource?.IsInfiniteStream) ||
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

    const mediaType =
        item.MediaType?.toLowerCase() === 'audio' ? 'audio' : 'video';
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

    return `${mediaType}/${normalized || 'mp4'}`;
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
        const itemId = item.Id ?? '';
        const primaryTag = item.ImageTags?.['Primary'];
        let photoUrl = '';

        if (itemId) {
            if (primaryTag) {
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

    const requestedStart =
        startPositionTicks != null && Number.isFinite(startPositionTicks)
            ? Math.max(0, startPositionTicks)
            : 0;
    const isAudio = item.MediaType?.toLowerCase() === 'audio';
    const isLive = Boolean(mediaSource.IsInfiniteStream);
    const audioTracks = buildAudioTrackSpecs(mediaSource);
    const tracks = buildExternalSubtitleTracks(mediaSource, serverAddress);
    const subtitleStreamIndex = mediaSource.DefaultSubtitleStreamIndex ?? null;
    const audioStreamIndex = mediaSource.DefaultAudioStreamIndex ?? null;

    if (mediaSource.SupportsDirectPlay || mediaSource.SupportsDirectStream) {
        const playMethod: PlayMethod = mediaSource.SupportsDirectPlay
            ? 'DirectPlay'
            : 'DirectStream';
        const container = mediaSource.Container ?? (isAudio ? 'mp3' : 'mp4');
        const endpointPrefix = isAudio ? 'Audio' : 'Videos';
        const params = new URLSearchParams({
            ApiKey: accessToken,
            MediaSourceId: mediaSource.Id ?? '',
            Static: 'true'
        });

        return Object.freeze({
            audioStreamIndex,
            audioTracks,
            canClientSeek: !isLive,
            contentType: resolveContentType(item, container, false),
            hlsSegmentFormat: null,
            isLive,
            mediaSource,
            playerStartPositionTicks: isLive ? 0 : requestedStart,
            playMethod,
            startPositionTicks: requestedStart,
            subtitleStreamIndex,
            tracks,
            url: buildServerUrl(
                serverAddress,
                `${endpointPrefix}/${encodeURIComponent(item.Id ?? '')}/stream.${encodeURIComponent(container)}?${params.toString()}`
            )
        });
    }

    const hls = isHlsMediaSource(mediaSource);
    const transcodingUrl = mediaSource.TranscodingUrl ?? '';
    const container = mediaSource.TranscodingContainer ?? 'mp4';

    return Object.freeze({
        audioStreamIndex,
        audioTracks,
        canClientSeek: hls && !isLive,
        contentType: resolveContentType(item, container, hls),
        hlsSegmentFormat: resolveHlsSegmentFormat(mediaSource),
        isLive,
        mediaSource,
        playerStartPositionTicks: hls && !isLive ? requestedStart : 0,
        playMethod: 'Transcode',
        startPositionTicks: requestedStart,
        subtitleStreamIndex,
        tracks,
        url: transcodingUrl ? buildServerUrl(serverAddress, transcodingUrl) : ''
    });
}
