import { buildImageUrl } from '../jellyfin/client';
import type { JellyfinItem } from '../jellyfin/types';
import { getStreamByIndex, TICKS_PER_SECOND } from './mediaSource';
import type { PlaybackSession } from './reporting';

export type PlayedIndicatorState =
    | Readonly<{ count: number; kind: 'count' }>
    | Readonly<{ kind: 'hidden' }>
    | Readonly<{ kind: 'played' }>;

export interface ProgressBarState {
    readonly percentage: number;
    readonly visible: boolean;
}

export type CriticVerdict = 'fresh' | 'rotten' | null;

export interface PlaybackStatsSummary {
    readonly audioCodec: string;
    readonly bitrateMbps: string;
    readonly container: string;
    readonly playMethod: string;
    readonly playSessionId: string;
    readonly resolution: string;
    readonly subtitle: string;
    readonly videoCodec: string;
}

export interface UpNextPreview {
    readonly artworkUrl: string | null;
    readonly subtitle: string;
    readonly title: string;
}

/**
 * Resolve the primary poster URL for a Jellyfin item.
 * @param item - Jellyfin item.
 * @param serverAddress - Jellyfin server base URL.
 * @returns Image URL or null.
 */
export function resolvePrimaryImageUrl(
    item: JellyfinItem,
    serverAddress: string
): string | null {
    if (item.ImageTags?.Primary && item.Id) {
        return buildImageUrl(
            serverAddress,
            item.Id,
            'Primary',
            item.ImageTags.Primary
        );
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
 * Resolve the backdrop artwork URL for a Jellyfin item.
 * @param item - Jellyfin item, or null.
 * @param serverAddress - Jellyfin server base URL.
 * @returns Backdrop URL or null.
 */
export function resolveBackdropImageUrl(
    item: JellyfinItem | null,
    serverAddress: string
): string | null {
    if (!item) {
        return null;
    }

    if (item.BackdropImageTags?.[0] && item.Id) {
        return buildImageUrl(
            serverAddress,
            item.Id,
            'Backdrop',
            item.BackdropImageTags[0]
        );
    }

    if (item.ParentBackdropImageTags?.[0] && item.ParentBackdropItemId) {
        return buildImageUrl(
            serverAddress,
            item.ParentBackdropItemId,
            'Backdrop',
            item.ParentBackdropImageTags[0]
        );
    }

    return null;
}

/**
 * Resolve the clear logo image URL for a Jellyfin item.
 * @param item - Jellyfin item.
 * @param serverAddress - Jellyfin server base URL.
 * @returns Logo URL or null.
 */
export function resolveLogoImageUrl(
    item: JellyfinItem,
    serverAddress: string
): string | null {
    if (item.ImageTags?.Logo && item.Id) {
        return buildImageUrl(
            serverAddress,
            item.Id,
            'Logo',
            item.ImageTags.Logo
        );
    }

    if (item.ParentLogoImageTag && item.ParentLogoItemId) {
        return buildImageUrl(
            serverAddress,
            item.ParentLogoItemId,
            'Logo',
            item.ParentLogoImageTag
        );
    }

    return null;
}

/**
 * Format a human-readable display title including season/episode numbering for episodes.
 * @param item - Jellyfin item.
 * @returns Formatted title string.
 */
export function formatDisplayName(item: JellyfinItem): string {
    const baseName = item.Name ?? '';

    if (item.Type !== 'Episode') {
        return baseName;
    }

    const parts: string[] = [];

    if (item.ParentIndexNumber != null) {
        parts.push(`S${item.ParentIndexNumber}`);
    }

    if (item.IndexNumber != null) {
        const rangeEnd =
            item.IndexNumberEnd != null ? `-${item.IndexNumberEnd}` : '';

        parts.push(`E${item.IndexNumber}${rangeEnd}`);
    }

    const prefix = parts.length > 0 ? `${parts.join(':')}: ` : '';

    return `${prefix}${baseName}`;
}

/**
 * Format a runtime duration in Jellyfin ticks into hours/minutes or seconds.
 * @param ticks - Runtime duration in ticks.
 * @returns Human-readable duration string.
 */
export function formatRunningTime(ticks: number): string {
    const totalSeconds = Math.max(0, Math.round(ticks / TICKS_PER_SECOND));

    if (totalSeconds < 60) {
        return `${totalSeconds}s`;
    }

    const totalMinutes = Math.round(totalSeconds / 60);

    if (totalMinutes < 60) {
        return `${totalMinutes}m`;
    }

    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;

    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
}

/**
 * Build the secondary metadata badge line (year, rating, runtime).
 * @param item - Jellyfin item.
 * @returns Joined metadata string.
 */
export function formatMiscInfo(item: JellyfinItem): string {
    const tokens: string[] = [];

    if (item.Type === 'Series') {
        if (item.ProductionYear) {
            if (item.Status === 'Continuing') {
                tokens.push(`${item.ProductionYear} - Present`);
            } else if (item.EndDate) {
                const endYear = new Date(item.EndDate).getUTCFullYear();

                tokens.push(
                    endYear && endYear !== item.ProductionYear
                        ? `${item.ProductionYear} - ${endYear}`
                        : `${item.ProductionYear}`
                );
            } else {
                tokens.push(`${item.ProductionYear}`);
            }
        }
    } else if (item.ProductionYear) {
        tokens.push(`${item.ProductionYear}`);
    }

    if (item.OfficialRating) {
        tokens.push(item.OfficialRating);
    }

    if (item.RunTimeTicks && item.Type !== 'Series') {
        tokens.push(formatRunningTime(item.RunTimeTicks));
    }

    return tokens.join('  •  ');
}

/**
 * Determine which played/unplayed badge should appear on an item's artwork.
 * @param item - Jellyfin item.
 * @returns Frozen PlayedIndicatorState.
 */
export function resolvePlayedIndicator(
    item: JellyfinItem
): PlayedIndicatorState {
    const userData = item.UserData;

    if (!userData) {
        return Object.freeze({ kind: 'hidden' });
    }

    if (userData.Played) {
        return Object.freeze({ kind: 'played' });
    }

    if (userData.UnplayedItemCount && userData.UnplayedItemCount > 0) {
        return Object.freeze({
            count: userData.UnplayedItemCount,
            kind: 'count'
        });
    }

    return Object.freeze({ kind: 'hidden' });
}

/**
 * Derive progress bar visibility and clamped percentage for an item.
 * @param item - Jellyfin item.
 * @returns Frozen ProgressBarState.
 */
export function resolveProgressBarState(item: JellyfinItem): ProgressBarState {
    const pct = item.UserData?.PlayedPercentage;

    if (pct == null || !Number.isFinite(pct) || pct <= 0 || pct >= 100) {
        return Object.freeze({ percentage: 0, visible: false });
    }

    return Object.freeze({
        percentage: Math.max(0, Math.min(100, Math.round(pct))),
        visible: true
    });
}

/**
 * Map a Rotten Tomatoes critic score to 'fresh', 'rotten', or null.
 * @param criticRating - Numeric critic score (0-100).
 * @returns CriticVerdict.
 */
export function resolveCriticVerdict(
    criticRating: number | null | undefined
): CriticVerdict {
    if (criticRating == null) {
        return null;
    }

    return criticRating >= 60 ? 'fresh' : 'rotten';
}

/**
 * Derive an on-screen diagnostic summary of the active playback stream.
 * @param session - Active PlaybackSession.
 * @returns Frozen PlaybackStatsSummary or null when idle.
 */
export function buildPlaybackStats(
    session: PlaybackSession
): PlaybackStatsSummary | null {
    if (!session.itemId || !session.mediaSource) {
        return null;
    }

    const streams = session.mediaSource.MediaStreams ?? [];
    const videoStream = streams.find((s) => s.Type === 'Video');
    const audioStream =
        session.audioStreamIndex != null
            ? getStreamByIndex(streams, 'Audio', session.audioStreamIndex)
            : streams.find((s) => s.Type === 'Audio');
    const subtitleStream =
        session.subtitleStreamIndex != null && session.subtitleStreamIndex >= 0
            ? getStreamByIndex(streams, 'Subtitle', session.subtitleStreamIndex)
            : undefined;
    const resolution =
        videoStream?.Width && videoStream.Height
            ? `${videoStream.Width}×${videoStream.Height}`
            : 'N/A';
    const bitrateMbps = session.mediaSource.Bitrate
        ? `${(session.mediaSource.Bitrate / 1_000_000).toFixed(1)} Mbps`
        : 'N/A';

    return Object.freeze({
        audioCodec: (audioStream?.Codec ?? 'N/A').toUpperCase(),
        bitrateMbps,
        container: (
            session.mediaSource.TranscodingContainer ??
            session.mediaSource.Container ??
            'N/A'
        ).toUpperCase(),
        playMethod: session.playMethod ?? 'Unknown',
        playSessionId: session.playSessionId ?? 'N/A',
        resolution,
        subtitle: subtitleStream
            ? (subtitleStream.DisplayTitle ?? subtitleStream.Language ?? 'On')
            : 'Off',
        videoCodec: (videoStream?.Codec ?? 'N/A').toUpperCase()
    });
}

/**
 * Derive an Up-Next preview card model for the next item in the queue.
 * @param nextItem - Next JellyfinItem in the playback queue, or null.
 * @param serverAddress - Jellyfin server base URL.
 * @returns Frozen UpNextPreview or null.
 */
export function buildUpNextPreview(
    nextItem: JellyfinItem | null,
    serverAddress: string
): UpNextPreview | null {
    if (!nextItem) {
        return null;
    }

    return Object.freeze({
        artworkUrl:
            resolveBackdropImageUrl(nextItem, serverAddress) ??
            resolvePrimaryImageUrl(nextItem, serverAddress),
        subtitle: nextItem.SeriesName ?? formatMiscInfo(nextItem),
        title: formatDisplayName(nextItem)
    });
}
