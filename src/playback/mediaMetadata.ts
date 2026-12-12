import type {
    BaseItemDto,
    BaseItemPerson
} from '@jellyfin/sdk/lib/generated-client';
import type {
    GenericMediaMetadata,
    MovieMediaMetadata,
    MusicTrackMediaMetadata,
    PhotoMediaMetadata,
    TvShowMediaMetadata
} from 'chromecast-caf-receiver/cast.framework.messages';
import type { StreamInfo } from '../types/global';
import { TICKS_PER_SECOND } from './playbackSession';

export type CastMediaMetadata =
    | GenericMediaMetadata
    | MovieMediaMetadata
    | MusicTrackMediaMetadata
    | PhotoMediaMetadata
    | TvShowMediaMetadata;

/**
 * Convert a date string to ISO-8601 when parseable, or undefined for invalid input.
 * @param rawDate - Raw date string from Jellyfin metadata.
 * @returns ISO-8601 string or undefined.
 */
function toValidIsoDate(
    rawDate: string | null | undefined
): string | undefined {
    if (!rawDate) {
        return undefined;
    }

    const parsed = new Date(rawDate);

    if (Number.isNaN(parsed.getTime())) {
        return undefined;
    }

    return parsed.toISOString();
}

/**
 * Resolve the server-relative poster image path for CAF metadata artwork.
 * @param item - Jellyfin item.
 * @returns Relative Jellyfin image path, or null when no poster tag exists.
 */
export function resolveMetadataPosterPath(item: BaseItemDto): string | null {
    if (item.SeriesPrimaryImageTag && item.SeriesId) {
        return `Items/${item.SeriesId}/Images/Primary?tag=${item.SeriesPrimaryImageTag}`;
    }

    if (item.AlbumPrimaryImageTag && item.AlbumId) {
        return `Items/${item.AlbumId}/Images/Primary?tag=${item.AlbumPrimaryImageTag}`;
    }

    if (item.ImageTags?.Primary && item.Id) {
        return `Items/${item.Id}/Images/Primary?tag=${item.ImageTags.Primary}`;
    }

    return null;
}

/**
 * Build CAF TvShowMediaMetadata for a Jellyfin episode.
 * @param item - Episode item.
 * @returns Populated TvShowMediaMetadata.
 */
function buildEpisodeMetadata(item: BaseItemDto): TvShowMediaMetadata {
    const metadata = new cast.framework.messages.TvShowMediaMetadata();

    metadata.seriesTitle = item.SeriesName ?? undefined;

    const airdate = toValidIsoDate(item.PremiereDate);

    if (airdate) {
        metadata.originalAirdate = airdate;
    }

    if (item.IndexNumber != null) {
        metadata.episode = item.IndexNumber;
    }

    if (item.ParentIndexNumber != null) {
        metadata.season = item.ParentIndexNumber;
    }

    return metadata;
}

/**
 * Build CAF PhotoMediaMetadata for a Jellyfin photo item.
 * @param item - Photo item.
 * @returns Populated PhotoMediaMetadata.
 */
function buildPhotoMetadata(item: BaseItemDto): PhotoMediaMetadata {
    const metadata = new cast.framework.messages.PhotoMediaMetadata();
    const created = toValidIsoDate(item.PremiereDate);

    if (created) {
        metadata.creationDateTime = created;
    }

    return metadata;
}

/**
 * Build CAF MusicTrackMediaMetadata for a Jellyfin audio item.
 * @param item - Audio track item.
 * @returns Populated MusicTrackMediaMetadata.
 */
function buildAudioMetadata(item: BaseItemDto): MusicTrackMediaMetadata {
    const metadata = new cast.framework.messages.MusicTrackMediaMetadata();

    metadata.songName = item.Name ?? undefined;
    metadata.artist = item.Artists?.length ? item.Artists.join(', ') : '';
    metadata.albumArtist = item.AlbumArtist ?? undefined;
    metadata.albumName = item.Album ?? undefined;

    const releaseDate = toValidIsoDate(item.PremiereDate);

    if (releaseDate) {
        metadata.releaseDate = releaseDate;
    }

    if (item.IndexNumber != null) {
        metadata.trackNumber = item.IndexNumber;
    }

    if (item.ParentIndexNumber != null) {
        metadata.discNumber = item.ParentIndexNumber;
    }

    const composer = (item.People ?? []).find(
        (person: BaseItemPerson) => person.Type === 'Composer'
    );

    if (composer?.Name) {
        metadata.composer = composer.Name;
    }

    return metadata;
}

/**
 * Build CAF MovieMediaMetadata for a Jellyfin movie item.
 * @param item - Movie item.
 * @returns Populated MovieMediaMetadata.
 */
function buildMovieMetadata(item: BaseItemDto): MovieMediaMetadata {
    const metadata = new cast.framework.messages.MovieMediaMetadata();
    const releaseDate = toValidIsoDate(item.PremiereDate);

    if (releaseDate) {
        metadata.releaseDate = releaseDate;
    }

    if (item.Studios?.length && item.Studios[0].Name) {
        metadata.studio = item.Studios[0].Name;
    }

    return metadata;
}

/**
 * Build CAF GenericMediaMetadata for any other Jellyfin item type.
 * @param item - Generic Jellyfin item.
 * @returns Populated GenericMediaMetadata.
 */
function buildGenericMetadata(item: BaseItemDto): GenericMediaMetadata {
    const metadata = new cast.framework.messages.GenericMediaMetadata();
    const releaseDate = toValidIsoDate(item.PremiereDate);

    if (releaseDate) {
        metadata.releaseDate = releaseDate;
    }

    return metadata;
}

/**
 * Build CAF-native metadata for a Jellyfin item.
 * @param item - Jellyfin item.
 * @param resolveUrl - Resolves server-relative artwork paths to absolute URLs.
 * @returns CAF MediaMetadata instance with title and poster image attached.
 */
export function buildMediaMetadata(
    item: BaseItemDto,
    resolveUrl: (path: string) => string
): CastMediaMetadata {
    let metadata: CastMediaMetadata;

    switch (item.Type) {
        case 'Episode':
            metadata = buildEpisodeMetadata(item);
            break;
        case 'Photo':
            metadata = buildPhotoMetadata(item);
            break;
        case 'Audio':
            metadata = buildAudioMetadata(item);
            break;
        case 'Movie':
            metadata = buildMovieMetadata(item);
            break;
        default:
            metadata = buildGenericMetadata(item);
            break;
    }

    const posterPath = resolveMetadataPosterPath(item);
    const posterUrl = posterPath ? resolveUrl(posterPath) : '';

    metadata.title = item.Name ?? '????';
    metadata.images = [new cast.framework.messages.Image(posterUrl)];

    return metadata;
}

/**
 * Build a CAF MediaInformation object from stream descriptors and item metadata.
 * @param playSessionId - Jellyfin PlaySessionId.
 * @param item - Jellyfin item being loaded.
 * @param streamInfo - Resolved StreamInfo.
 * @param metadata - Pre-built CAF MediaMetadata.
 * @returns CAF MediaInformation ready for LoadRequestData.
 */
export function buildMediaInformation(
    playSessionId: string,
    item: BaseItemDto,
    streamInfo: StreamInfo,
    metadata: CastMediaMetadata
): framework.messages.MediaInformation {
    const mediaInfo = new cast.framework.messages.MediaInformation();

    mediaInfo.contentId = streamInfo.url;
    mediaInfo.contentType = streamInfo.contentType;
    mediaInfo.customData = {
        audioStreamIndex: streamInfo.audioStreamIndex,
        canClientSeek: streamInfo.canClientSeek,
        canSeek: streamInfo.canSeek,
        itemId: item.Id,
        liveStreamId: streamInfo.mediaSource?.LiveStreamId ?? null,
        mediaSourceId: streamInfo.mediaSource?.Id ?? null,
        playMethod: streamInfo.isStatic ? 'DirectStream' : 'Transcode',
        playSessionId,
        runtimeTicks: streamInfo.mediaSource?.RunTimeTicks ?? null,
        startPositionTicks: streamInfo.startPositionTicks ?? 0,
        subtitleStreamIndex: streamInfo.subtitleStreamIndex
    };
    mediaInfo.metadata = metadata;

    if (streamInfo.hlsSegmentFormat) {
        mediaInfo.hlsSegmentFormat = streamInfo.hlsSegmentFormat;
    }

    if (streamInfo.hlsVideoSegmentFormat) {
        mediaInfo.hlsVideoSegmentFormat = streamInfo.hlsVideoSegmentFormat;
    }

    mediaInfo.streamType = cast.framework.messages.StreamType.BUFFERED;
    mediaInfo.tracks = streamInfo.tracks;

    if (streamInfo.mediaSource?.RunTimeTicks) {
        mediaInfo.duration = Math.floor(
            streamInfo.mediaSource.RunTimeTicks / TICKS_PER_SECOND
        );
    }

    return mediaInfo;
}
