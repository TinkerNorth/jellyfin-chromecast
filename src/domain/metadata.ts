import { resolvePrimaryImageUrl } from './imageUrls';
import type { JellyfinItem, PlayMethod, RepeatMode } from './jellyfinTypes';
import {
    isAudiobookItem,
    resolveInitialActiveTrackIds,
    ticksToSeconds,
    type AudioTrackSpec,
    type ExternalSubtitleTrackSpec,
    type HlsSegmentFormat,
    type StreamInfo
} from './mediaSource';
import type { ReceiverPreferences } from './preferences';
import type { JellyfinAuthContext } from './serverUrl';

export interface MediaMetadataSpec {
    readonly albumArtist?: string;
    readonly albumName?: string;
    readonly artist?: string;
    readonly bookTitle?: string;
    readonly chapterNumber?: number;
    readonly chapterTitle?: string;
    readonly episode?: number;
    readonly kind:
        'audiobook' | 'generic' | 'movie' | 'music' | 'photo' | 'tvShow';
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
    readonly bitrate?: number;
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
    readonly audioTracks?: readonly AudioTrackSpec[];
    readonly autoplay: boolean;
    readonly contentId: string;
    readonly contentType: string;
    readonly currentTime?: number;
    readonly customData: MediaCustomData;
    readonly duration?: number;
    readonly hlsSegmentFormat: HlsSegmentFormat | null;
    readonly metadata: MediaMetadataSpec;
    readonly playbackRate?: number;
    readonly streamType: 'BUFFERED' | 'LIVE';
    readonly tracks: readonly ExternalSubtitleTrackSpec[];
}

export interface SessionTransferState {
    readonly auth: JellyfinAuthContext;
    readonly currentIndex: number;
    readonly playbackRate: number;
    readonly preferences: ReceiverPreferences;
    readonly queueItems: readonly JellyfinItem[];
    readonly repeatMode: RepeatMode;
    readonly startPositionTicks: number;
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
    return resolvePrimaryImageUrl(item, serverAddress);
}

/**
 * Resolve the display artist string for an audiobook item.
 * @param item - Jellyfin audiobook item.
 * @returns Joined artist list, AlbumArtist fallback, or undefined.
 */
function resolveAudiobookArtist(item: JellyfinItem): string | undefined {
    if (
        item.Artists !== null &&
        item.Artists !== undefined &&
        item.Artists.length > 0
    ) {
        return item.Artists.join(', ');
    }

    return item.AlbumArtist ?? undefined;
}

/**
 * Build an audiobook MediaMetadataSpec omitting unset optional properties.
 * @param item - Jellyfin audiobook item.
 * @param posterUrl - Resolved poster URL or null.
 * @param title - Display title.
 * @param releaseDate - Optional premiere/release date string.
 * @returns Frozen audiobook MediaMetadataSpec.
 */
function buildAudiobookMetadataSpec(
    item: JellyfinItem,
    posterUrl: string | null,
    title: string,
    releaseDate: string | undefined
): MediaMetadataSpec {
    const rawChapterTitle = item.Chapters?.[0]?.Name?.trim() ?? '';
    const chapterTitle =
        rawChapterTitle.length > 0 ? rawChapterTitle : undefined;
    const artist = resolveAudiobookArtist(item);
    const bookTitle = item.Album ?? item.Name ?? undefined;
    const chapterNumber =
        item.IndexNumber ?? (chapterTitle !== undefined ? 1 : undefined);

    return Object.freeze({
        ...(artist !== undefined ? { artist } : {}),
        ...(bookTitle !== undefined ? { bookTitle } : {}),
        ...(chapterNumber !== undefined ? { chapterNumber } : {}),
        ...(chapterTitle !== undefined ? { chapterTitle } : {}),
        kind: 'audiobook',
        posterUrl,
        ...(releaseDate !== undefined ? { releaseDate } : {}),
        title
    });
}

/**
 * Build a TV episode MediaMetadataSpec omitting unset optional properties.
 * @param item - Jellyfin Episode item.
 * @param posterUrl - Resolved poster URL or null.
 * @param title - Display title.
 * @param releaseDate - Optional premiere/release date string.
 * @returns Frozen tvShow MediaMetadataSpec.
 */
function buildEpisodeMetadataSpec(
    item: JellyfinItem,
    posterUrl: string | null,
    title: string,
    releaseDate: string | undefined
): MediaMetadataSpec {
    const episode = item.IndexNumber ?? undefined;
    const season = item.ParentIndexNumber ?? undefined;
    const seriesTitle = item.SeriesName ?? undefined;

    return Object.freeze({
        ...(episode !== undefined ? { episode } : {}),
        kind: 'tvShow',
        posterUrl,
        ...(releaseDate !== undefined ? { releaseDate } : {}),
        ...(season !== undefined ? { season } : {}),
        ...(seriesTitle !== undefined ? { seriesTitle } : {}),
        title
    });
}

/**
 * Build a music track MediaMetadataSpec omitting unset optional properties.
 * @param item - Jellyfin Audio item.
 * @param posterUrl - Resolved poster URL or null.
 * @param title - Display title.
 * @param releaseDate - Optional premiere/release date string.
 * @returns Frozen music MediaMetadataSpec.
 */
function buildMusicMetadataSpec(
    item: JellyfinItem,
    posterUrl: string | null,
    title: string,
    releaseDate: string | undefined
): MediaMetadataSpec {
    const albumArtist = item.AlbumArtist ?? undefined;
    const albumName = item.Album ?? undefined;
    const artist = item.Artists?.join(', ') ?? undefined;

    return Object.freeze({
        ...(albumArtist !== undefined ? { albumArtist } : {}),
        ...(albumName !== undefined ? { albumName } : {}),
        ...(artist !== undefined ? { artist } : {}),
        kind: 'music',
        posterUrl,
        ...(releaseDate !== undefined ? { releaseDate } : {}),
        title
    });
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

    if (isAudiobookItem(item)) {
        return buildAudiobookMetadataSpec(item, posterUrl, title, releaseDate);
    }

    switch (item.Type) {
        case 'Episode':
            return buildEpisodeMetadataSpec(
                item,
                posterUrl,
                title,
                releaseDate
            );
        case 'Movie': {
            const subtitle = item.OfficialRating ?? undefined;

            return Object.freeze({
                kind: 'movie',
                posterUrl,
                ...(releaseDate !== undefined ? { releaseDate } : {}),
                ...(subtitle !== undefined ? { subtitle } : {}),
                title
            });
        }
        case 'Audio':
            return buildMusicMetadataSpec(item, posterUrl, title, releaseDate);
        case 'Photo':
            return Object.freeze({
                kind: 'photo',
                posterUrl,
                title
            });
        case null:
        case undefined:
        default:
            return Object.freeze({
                kind: 'generic',
                posterUrl,
                ...(releaseDate !== undefined ? { releaseDate } : {}),
                title
            });
    }
}

/**
 * Build frozen MediaCustomData attached to a CAF media load request.
 * @param playSessionId - Jellyfin PlaySessionId.
 * @param item - Jellyfin item being loaded.
 * @param streamInfo - Built StreamInfo.
 * @param runtimeTicks - Effective runtime in Jellyfin ticks.
 * @param outputCapabilities - Optional effective Cast/HDMI output capabilities.
 * @returns Frozen MediaCustomData.
 */
function buildMediaCustomData(
    playSessionId: string,
    item: JellyfinItem,
    streamInfo: StreamInfo,
    runtimeTicks: number,
    outputCapabilities?: EffectiveOutputCapabilities
): MediaCustomData {
    const rawBitrate = streamInfo.mediaSource.Bitrate;
    const bitrate =
        typeof rawBitrate === 'number' &&
        Number.isFinite(rawBitrate) &&
        rawBitrate > 0
            ? rawBitrate
            : undefined;

    return Object.freeze({
        audioStreamIndex: streamInfo.audioStreamIndex,
        ...(bitrate !== undefined ? { bitrate } : {}),
        canClientSeek: streamInfo.canClientSeek,
        itemId: item.Id ?? '',
        liveStreamId: streamInfo.mediaSource.LiveStreamId ?? null,
        mediaSourceId: streamInfo.mediaSource.Id ?? '',
        ...(outputCapabilities !== undefined
            ? { outputCapabilities: Object.freeze({ ...outputCapabilities }) }
            : {}),
        playMethod: streamInfo.playMethod,
        playSessionId,
        runtimeTicks,
        startPositionTicks: streamInfo.startPositionTicks,
        subtitleStreamIndex: streamInfo.subtitleStreamIndex
    });
}

/**
 * Build a complete pure MediaLoadSpec from a Jellyfin item and StreamInfo.
 * @param playSessionId - Jellyfin PlaySessionId.
 * @param item - Jellyfin item being loaded.
 * @param streamInfo - Built StreamInfo.
 * @param serverAddress - Jellyfin server base URL.
 * @param outputCapabilities - Optional effective Cast/HDMI output capabilities negotiated for this session.
 * @param playbackRate - Optional initial playback speed multiplier.
 * @returns Frozen MediaLoadSpec ready for the CAF player adapter.
 */
export function buildMediaLoadSpec(
    playSessionId: string,
    item: JellyfinItem,
    streamInfo: StreamInfo,
    serverAddress: string,
    outputCapabilities?: EffectiveOutputCapabilities,
    playbackRate?: number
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

    return Object.freeze({
        activeTrackIds: resolveInitialActiveTrackIds(
            streamInfo.subtitleStreamIndex,
            streamInfo.tracks
        ),
        audioTracks: streamInfo.audioTracks,
        autoplay: true,
        contentId: streamInfo.url,
        contentType: streamInfo.contentType,
        ...(currentTime !== undefined ? { currentTime } : {}),
        customData: buildMediaCustomData(
            playSessionId,
            item,
            streamInfo,
            runtimeTicks,
            outputCapabilities
        ),
        ...(duration !== undefined ? { duration } : {}),
        hlsSegmentFormat: streamInfo.hlsSegmentFormat,
        metadata: buildMediaMetadataSpec(item, serverAddress),
        ...(playbackRate !== undefined ? { playbackRate } : {}),
        streamType: streamInfo.isLive ? 'LIVE' : 'BUFFERED',
        tracks: streamInfo.tracks
    });
}
