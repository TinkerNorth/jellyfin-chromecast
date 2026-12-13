import { buildServerUrl } from '../jellyfin/client';
import type {
    JellyfinItem,
    MediaSourceInfo,
    MediaStream,
    PlayMethod
} from '../jellyfin/types';
import { classifyClientSubtitleFormat } from './subtitles';

export const TICKS_PER_SECOND = 10_000_000;

export type HlsSegmentFormat = 'FMP4' | 'TS';

export interface ExternalSubtitleTrackSpec {
    readonly contentId: string;
    readonly contentType: 'text/vtt';
    readonly language: string;
    readonly name: string;
    readonly trackId: number;
}

export interface StreamInfo {
    readonly audioStreamIndex: number | null;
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
 * Choose the optimal playable MediaSourceInfo (DirectPlay > DirectStream > Transcode).
 * @param versions - Candidate MediaSourceInfo list from Jellyfin PlaybackInfo.
 * @returns Normalized chosen MediaSourceInfo, or null if none can play.
 */
export function selectOptimalMediaSource(
    versions: readonly MediaSourceInfo[]
): MediaSourceInfo | null {
    const normalized = versions.map(normalizeMediaSource);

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
 * Resolve initial CAF LoadRequestData.activeTrackIds so disabled or non-VTT subtitles stay inactive on CAF.
 * @param subtitleStreamIndex - Selected subtitle stream index, or null/-1 when disabled.
 * @param tracks - Optional registered CAF VTT subtitle tracks to validate track presence.
 * @returns Active track ID list (empty when subtitles are off or client-rendered).
 */
export function resolveInitialActiveTrackIds(
    subtitleStreamIndex: number | null,
    tracks?: readonly ExternalSubtitleTrackSpec[]
): readonly number[] {
    if (subtitleStreamIndex == null || subtitleStreamIndex < 0) {
        return Object.freeze([]);
    }

    if (
        tracks &&
        !tracks.some((track) => track.trackId === subtitleStreamIndex)
    ) {
        return Object.freeze([]);
    }

    return Object.freeze([subtitleStreamIndex]);
}

/**
 * Build pure external VTT subtitle track specifications for a media source.
 * Excludes client-rendered PGS/ASS/SSA tracks so CAF/Shaka never parses them as WebVTT.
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
        if (
            stream.Type !== 'Subtitle' ||
            stream.DeliveryMethod !== 'External' ||
            stream.Index == null ||
            !stream.DeliveryUrl ||
            classifyClientSubtitleFormat(stream.Codec) !== null
        ) {
            continue;
        }

        const contentId = stream.IsExternalUrl
            ? stream.DeliveryUrl
            : buildServerUrl(serverAddress, stream.DeliveryUrl);

        tracks.push(
            Object.freeze({
                contentId,
                contentType: 'text/vtt',
                language: stream.Language ?? 'und',
                name: stream.DisplayTitle ?? `Subtitle ${stream.Index}`,
                trackId: stream.Index
            })
        );
    }

    return Object.freeze(tracks);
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
    const requestedStart =
        startPositionTicks != null && Number.isFinite(startPositionTicks)
            ? Math.max(0, startPositionTicks)
            : 0;
    const isAudio = item.MediaType?.toLowerCase() === 'audio';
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
            api_key: accessToken,
            MediaSourceId: mediaSource.Id ?? '',
            Static: 'true'
        });

        return Object.freeze({
            audioStreamIndex,
            canClientSeek: true,
            contentType: resolveContentType(item, container, false),
            hlsSegmentFormat: null,
            isLive: Boolean(mediaSource.IsInfiniteStream),
            mediaSource,
            playerStartPositionTicks: requestedStart,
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
        canClientSeek: hls,
        contentType: resolveContentType(item, container, hls),
        hlsSegmentFormat: resolveHlsSegmentFormat(mediaSource),
        isLive: Boolean(mediaSource.IsInfiniteStream),
        mediaSource,
        playerStartPositionTicks: hls ? requestedStart : 0,
        playMethod: 'Transcode',
        startPositionTicks: requestedStart,
        subtitleStreamIndex,
        tracks,
        url: transcodingUrl ? buildServerUrl(serverAddress, transcodingUrl) : ''
    });
}
