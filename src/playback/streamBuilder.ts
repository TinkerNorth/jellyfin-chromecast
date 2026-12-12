import type {
    BaseItemDto,
    MediaSourceInfo,
    MediaStream
} from '@jellyfin/sdk/lib/generated-client';
import type { StreamInfo } from '../types/global';
import { TICKS_PER_SECOND } from './playbackSession';

export interface HlsSegmentFormatPair {
    readonly hlsSegmentFormat: framework.messages.HlsSegmentFormat;
    readonly hlsVideoSegmentFormat: framework.messages.HlsVideoSegmentFormat;
}

interface StreamDescriptor {
    readonly contentType: string;
    readonly hlsSegmentFormats?: HlsSegmentFormatPair;
    readonly isStatic: boolean;
    readonly playerStartPositionTicks: number;
    readonly startPositionTicks: number | null;
    readonly streamContainer: string | null | undefined;
    readonly url: string;
}

/**
 * Check whether a Jellyfin media source uses HLS transcoding delivery.
 * @param mediaSource - Jellyfin MediaSourceInfo.
 * @returns True when the source transcodes over HLS.
 */
export function isHlsMediaSource(mediaSource: MediaSourceInfo): boolean {
    return mediaSource.TranscodingSubProtocol === 'hls';
}

/**
 * Determine the CAF HLS segment format constants matching the server's segment container.
 * @param mediaSource - Jellyfin MediaSourceInfo for an HLS stream.
 * @returns Audio and video HLS segment format enum values.
 */
export function resolveHlsSegmentFormats(
    mediaSource: MediaSourceInfo
): HlsSegmentFormatPair {
    if (mediaSource.TranscodingContainer?.toLowerCase() === 'mp4') {
        return Object.freeze({
            hlsSegmentFormat: cast.framework.messages.HlsSegmentFormat.FMP4,
            hlsVideoSegmentFormat:
                cast.framework.messages.HlsVideoSegmentFormat.FMP4
        });
    }

    return Object.freeze({
        hlsSegmentFormat: cast.framework.messages.HlsSegmentFormat.TS,
        hlsVideoSegmentFormat:
            cast.framework.messages.HlsVideoSegmentFormat.MPEG2_TS
    });
}

/**
 * Compute initial CAF activeTrackIds so Shaka never fetches subtitles when captions are off.
 * @param subtitleStreamIndex - Selected subtitle stream index, or null/-1 when disabled.
 * @returns Single-element array when a subtitle track is selected, otherwise an empty array.
 */
export function resolveInitialActiveTrackIds(
    subtitleStreamIndex: number | null | undefined
): number[] {
    if (subtitleStreamIndex != null && subtitleStreamIndex >= 0) {
        return [subtitleStreamIndex];
    }

    return [];
}

/**
 * Format an optional URL media-fragment timestamp for seekable HTTP and HLS streams.
 * @param startPositionTicks - Start position in Jellyfin ticks, or null.
 * @returns `#t=<seconds>` suffix when startPositionTicks is positive, otherwise empty string.
 */
function buildSeekFragment(startPositionTicks: number | null): string {
    if (!startPositionTicks) {
        return '';
    }

    return `#t=${startPositionTicks / TICKS_PER_SECOND}`;
}

/**
 * Resolve URL, container, content type, and seek timing for a video media source.
 * @param item - Jellyfin video item.
 * @param mediaSource - Chosen media source.
 * @param startPosition - Requested start position in ticks.
 * @param resolveUrl - Resolves server-relative paths to absolute URLs.
 * @param accessToken - Active Jellyfin access token.
 * @returns Resolved video stream descriptor.
 */
function buildVideoStreamDescriptor(
    item: BaseItemDto,
    mediaSource: MediaSourceInfo,
    startPosition: number | null,
    resolveUrl: (path: string) => string,
    accessToken: string | undefined
): StreamDescriptor {
    const seekParam = buildSeekFragment(startPosition);

    if (mediaSource.SupportsDirectPlay && mediaSource.Path) {
        return {
            contentType: `video/${mediaSource.Container}`,
            isStatic: true,
            playerStartPositionTicks: startPosition ?? 0,
            startPositionTicks: startPosition,
            streamContainer: mediaSource.Container,
            url: mediaSource.Path
        };
    }

    if (mediaSource.SupportsDirectStream) {
        return {
            contentType: `video/${mediaSource.Container}`,
            isStatic: true,
            playerStartPositionTicks: startPosition ?? 0,
            startPositionTicks: startPosition,
            streamContainer: mediaSource.Container,
            url: resolveUrl(
                `videos/${item.Id}/stream.${mediaSource.Container}?mediaSourceId=${mediaSource.Id}&api_key=${accessToken}&static=true${seekParam}`
            )
        };
    }

    const baseTranscodingUrl = resolveUrl(mediaSource.TranscodingUrl ?? '');

    if (isHlsMediaSource(mediaSource)) {
        return {
            contentType: 'application/x-mpegURL',
            hlsSegmentFormats: resolveHlsSegmentFormats(mediaSource),
            isStatic: false,
            playerStartPositionTicks: startPosition ?? 0,
            startPositionTicks: startPosition,
            streamContainer: 'm3u8',
            url: `${baseTranscodingUrl}${seekParam}`
        };
    }

    const normalizedStart = baseTranscodingUrl
        .toLowerCase()
        .includes('copytimestamps=true')
        ? 0
        : startPosition;

    return {
        contentType: `video/${mediaSource.TranscodingContainer}`,
        isStatic: false,
        playerStartPositionTicks: 0,
        startPositionTicks: normalizedStart,
        streamContainer: mediaSource.TranscodingContainer,
        url: baseTranscodingUrl
    };
}

/**
 * Resolve URL, container, content type, and seek timing for an audio media source.
 * @param item - Jellyfin audio item.
 * @param mediaSource - Chosen media source.
 * @param startPosition - Requested start position in ticks.
 * @param resolveUrl - Resolves server-relative paths to absolute URLs.
 * @param accessToken - Active Jellyfin access token.
 * @returns Resolved audio stream descriptor.
 */
function buildAudioStreamDescriptor(
    item: BaseItemDto,
    mediaSource: MediaSourceInfo,
    startPosition: number | null,
    resolveUrl: (path: string) => string,
    accessToken: string | undefined
): StreamDescriptor {
    const seekParam = buildSeekFragment(startPosition);

    if (mediaSource.SupportsDirectPlay && mediaSource.Path) {
        return {
            contentType: `audio/${mediaSource.Container}`,
            isStatic: true,
            playerStartPositionTicks: startPosition ?? 0,
            startPositionTicks: startPosition,
            streamContainer: mediaSource.Container,
            url: mediaSource.Path
        };
    }

    if (mediaSource.SupportsDirectStream) {
        const outputContainer = (mediaSource.Container ?? '').toLowerCase();

        return {
            contentType: `audio/${mediaSource.Container}`,
            isStatic: true,
            playerStartPositionTicks: startPosition ?? 0,
            startPositionTicks: startPosition,
            streamContainer: mediaSource.Container,
            url: resolveUrl(
                `Audio/${item.Id}/stream.${outputContainer}?mediaSourceId=${mediaSource.Id}&api_key=${accessToken}&static=true${seekParam}`
            )
        };
    }

    return {
        contentType: `audio/${mediaSource.TranscodingContainer}`,
        isStatic: false,
        playerStartPositionTicks: 0,
        startPositionTicks: startPosition,
        streamContainer: mediaSource.TranscodingContainer,
        url: resolveUrl(mediaSource.TranscodingUrl ?? '')
    };
}

/**
 * Build CAF text Track objects for every external VTT subtitle stream on a media source.
 * @param mediaStreams - MediaStreams from MediaSourceInfo.
 * @param resolveUrl - Resolves server-relative DeliveryUrl paths to absolute URLs.
 * @returns Array of CAF Track descriptors.
 */
export function buildExternalSubtitleTracks(
    mediaStreams: readonly MediaStream[],
    resolveUrl: (path: string) => string
): framework.messages.Track[] {
    const tracks: framework.messages.Track[] = [];

    for (const stream of mediaStreams) {
        if (
            stream.Type !== 'Subtitle' ||
            !stream.DeliveryUrl ||
            stream.Index == null
        ) {
            continue;
        }

        const track = new cast.framework.messages.Track(
            stream.Index,
            cast.framework.messages.TrackType.TEXT
        );

        track.trackContentId = stream.IsExternalUrl
            ? stream.DeliveryUrl
            : resolveUrl(stream.DeliveryUrl);

        if (stream.Language) {
            track.language = stream.Language;
        }

        if (stream.DisplayTitle) {
            track.name = stream.DisplayTitle;
        }

        track.trackContentType = 'text/vtt';
        track.subtype = cast.framework.messages.TextTrackType.SUBTITLES;
        tracks.push(track);
    }

    return tracks;
}

/**
 * Build complete StreamInfo for a Jellyfin item and media source.
 * @param item - Jellyfin item to play.
 * @param mediaSource - Selected MediaSourceInfo.
 * @param startPosition - Requested start position in ticks, or null.
 * @param resolveUrl - Resolves server-relative paths to absolute URLs.
 * @param accessToken - Active Jellyfin access token.
 * @returns Immutable StreamInfo ready for CAF MediaInformation creation.
 */
export function buildStreamInfo(
    item: BaseItemDto,
    mediaSource: MediaSourceInfo,
    startPosition: number | null,
    resolveUrl: (path: string) => string,
    accessToken: string | undefined
): StreamInfo {
    const isVideo = item.MediaType?.toLowerCase() === 'video';
    const descriptor = isVideo
        ? buildVideoStreamDescriptor(
              item,
              mediaSource,
              startPosition,
              resolveUrl,
              accessToken
          )
        : buildAudioStreamDescriptor(
              item,
              mediaSource,
              startPosition,
              resolveUrl,
              accessToken
          );
    const canSeek = (mediaSource.RunTimeTicks ?? 0) > 0;
    const tracks = buildExternalSubtitleTracks(
        mediaSource.MediaStreams ?? [],
        resolveUrl
    );

    return Object.freeze({
        audioStreamIndex: mediaSource.DefaultAudioStreamIndex ?? null,
        canClientSeek:
            descriptor.isStatic ||
            (canSeek && descriptor.streamContainer === 'm3u8'),
        canSeek,
        contentType: descriptor.contentType,
        hlsSegmentFormat: descriptor.hlsSegmentFormats?.hlsSegmentFormat,
        hlsVideoSegmentFormat:
            descriptor.hlsSegmentFormats?.hlsVideoSegmentFormat,
        isStatic: descriptor.isStatic,
        mediaSource,
        playerStartPositionTicks: descriptor.playerStartPositionTicks,
        startPositionTicks: descriptor.startPositionTicks,
        streamContainer: descriptor.streamContainer,
        subtitleStreamIndex: mediaSource.DefaultSubtitleStreamIndex ?? null,
        tracks,
        url: descriptor.url
    });
}
