import { buildImageUrl } from '../jellyfin/client';
import type { JellyfinItem, PlayMethod } from '../jellyfin/types';
import {
    resolveInitialActiveTrackIds,
    ticksToSeconds,
    type ExternalSubtitleTrackSpec,
    type HlsSegmentFormat,
    type StreamInfo
} from './mediaSource';

export interface MediaMetadataSpec {
    readonly albumArtist?: string;
    readonly albumName?: string;
    readonly artist?: string;
    readonly episode?: number;
    readonly kind: 'generic' | 'movie' | 'music' | 'photo' | 'tvShow';
    readonly posterUrl: string | null;
    readonly releaseDate?: string;
    readonly season?: number;
    readonly seriesTitle?: string;
    readonly subtitle?: string;
    readonly title: string;
}

export interface EffectiveOutputCapabilities {
    readonly displaySupported: boolean;
    readonly dvSupported: boolean;
    readonly hdrSupported: boolean;
    readonly surroundSupported: boolean;
}

export interface MediaCustomData {
    readonly audioStreamIndex: number | null;
    readonly canClientSeek: boolean;
    readonly itemId: string;
    readonly liveStreamId: string | null;
    readonly mediaSourceId: string;
    readonly outputCapabilities?: EffectiveOutputCapabilities;
    readonly playMethod: PlayMethod;
    readonly playSessionId: string;
    readonly runtimeTicks: number;
    readonly startPositionTicks: number;
    readonly subtitleStreamIndex: number | null;
}

export interface MediaLoadSpec {
    readonly activeTrackIds: readonly number[];
    readonly autoplay: boolean;
    readonly contentId: string;
    readonly contentType: string;
    readonly currentTime?: number;
    readonly customData: MediaCustomData;
    readonly duration?: number;
    readonly hlsSegmentFormat: HlsSegmentFormat | null;
    readonly metadata: MediaMetadataSpec;
    readonly streamType: 'BUFFERED' | 'LIVE';
    readonly tracks: readonly ExternalSubtitleTrackSpec[];
}

/**
 * Resolve the best poster image URL for Cast MediaMetadata cards.
 * @param item - Jellyfin item.
 * @param serverAddress - Jellyfin server base URL.
 * @returns Poster URL or null.
 */
export function resolveMetadataPosterUrl(
    item: JellyfinItem,
    serverAddress: string
): string | null {
    const primaryTag = item.ImageTags?.['Primary'];

    if (primaryTag && item.Id) {
        return buildImageUrl(serverAddress, item.Id, 'Primary', primaryTag);
    }

    if (item.AlbumPrimaryImageTag && item.AlbumId) {
        return buildImageUrl(
            serverAddress,
            item.AlbumId,
            'Primary',
            item.AlbumPrimaryImageTag
        );
    }

    if (item.SeriesPrimaryImageTag && item.SeriesId) {
        return buildImageUrl(
            serverAddress,
            item.SeriesId,
            'Primary',
            item.SeriesPrimaryImageTag
        );
    }

    return null;
}

/**
 * Build a pure MediaMetadataSpec describing a Jellyfin item for Cast displays.
 * @param item - Jellyfin item.
 * @param serverAddress - Jellyfin server base URL.
 * @returns Frozen MediaMetadataSpec.
 */
export function buildMediaMetadataSpec(
    item: JellyfinItem,
    serverAddress: string
): MediaMetadataSpec {
    const posterUrl = resolveMetadataPosterUrl(item, serverAddress);
    const title = item.Name ?? '';
    const releaseDate = item.PremiereDate ?? undefined;

    switch (item.Type) {
        case 'Episode':
            return Object.freeze({
                episode: item.IndexNumber ?? undefined,
                kind: 'tvShow',
                posterUrl,
                releaseDate,
                season: item.ParentIndexNumber ?? undefined,
                seriesTitle: item.SeriesName ?? undefined,
                title
            });
        case 'Movie':
            return Object.freeze({
                kind: 'movie',
                posterUrl,
                releaseDate,
                subtitle: item.OfficialRating ?? undefined,
                title
            });
        case 'Audio':
            return Object.freeze({
                albumArtist: item.AlbumArtist ?? undefined,
                albumName: item.Album ?? undefined,
                artist: item.Artists?.join(', ') ?? undefined,
                kind: 'music',
                posterUrl,
                releaseDate,
                title
            });
        case 'Photo':
            return Object.freeze({
                kind: 'photo',
                posterUrl,
                title
            });
        default:
            return Object.freeze({
                kind: 'generic',
                posterUrl,
                releaseDate,
                title
            });
    }
}

/**
 * Build a complete pure MediaLoadSpec from a Jellyfin item and StreamInfo.
 * @param playSessionId - Jellyfin PlaySessionId.
 * @param item - Jellyfin item being loaded.
 * @param streamInfo - Built StreamInfo.
 * @param serverAddress - Jellyfin server base URL.
 * @param outputCapabilities - Optional effective Cast/HDMI output capabilities negotiated for this session.
 * @returns Frozen MediaLoadSpec ready for the CAF player adapter.
 */
export function buildMediaLoadSpec(
    playSessionId: string,
    item: JellyfinItem,
    streamInfo: StreamInfo,
    serverAddress: string,
    outputCapabilities?: EffectiveOutputCapabilities
): MediaLoadSpec {
    const runtimeTicks =
        streamInfo.mediaSource.RunTimeTicks ?? item.RunTimeTicks ?? 0;
    const duration =
        !streamInfo.isLive && runtimeTicks > 0
            ? ticksToSeconds(runtimeTicks)
            : undefined;
    const currentTime =
        streamInfo.canClientSeek && streamInfo.playerStartPositionTicks > 0
            ? ticksToSeconds(streamInfo.playerStartPositionTicks)
            : undefined;

    const customData: MediaCustomData = Object.freeze({
        audioStreamIndex: streamInfo.audioStreamIndex,
        canClientSeek: streamInfo.canClientSeek,
        itemId: item.Id ?? '',
        liveStreamId: streamInfo.mediaSource.LiveStreamId ?? null,
        mediaSourceId: streamInfo.mediaSource.Id ?? '',
        ...(outputCapabilities
            ? { outputCapabilities: Object.freeze({ ...outputCapabilities }) }
            : {}),
        playMethod: streamInfo.playMethod,
        playSessionId,
        runtimeTicks,
        startPositionTicks: streamInfo.startPositionTicks,
        subtitleStreamIndex: streamInfo.subtitleStreamIndex
    });

    return Object.freeze({
        activeTrackIds: resolveInitialActiveTrackIds(
            streamInfo.subtitleStreamIndex,
            streamInfo.tracks
        ),
        autoplay: true,
        contentId: streamInfo.url,
        contentType: streamInfo.contentType,
        currentTime,
        customData,
        duration,
        hlsSegmentFormat: streamInfo.hlsSegmentFormat,
        metadata: buildMediaMetadataSpec(item, serverAddress),
        streamType: streamInfo.isLive ? 'LIVE' : 'BUFFERED',
        tracks: streamInfo.tracks
    });
}
