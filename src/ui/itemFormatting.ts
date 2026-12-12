import type { BaseItemDto } from '@jellyfin/sdk/lib/generated-client';
import { TICKS_PER_SECOND } from '../playback/playbackSession';

export const MISC_INFO_SEPARATOR = '\u00A0\u00A0\u00A0\u00A0';

export type ImageUrlBuilder = (
    itemId: string,
    imageType: string,
    imageTag: string
) => string;

export type PlayedIndicatorState =
    | { readonly kind: 'hidden' }
    | { readonly kind: 'played' }
    | { readonly count: number; readonly kind: 'count' };

export interface ProgressBarState {
    readonly percentage: number;
    readonly visible: boolean;
}

export type CriticVerdict = 'fresh' | 'rotten' | null;

/**
 * Resolve the primary poster artwork URL for a Jellyfin item, including played overlay query when applicable.
 * @param item - Jellyfin item.
 * @param createImageUrl - Image URL factory.
 * @returns Image URL or null when unavailable.
 */
export function resolvePrimaryImageUrl(
    item: BaseItemDto,
    createImageUrl: ImageUrlBuilder
): string | null {
    let src: string | null = null;

    if (item.AlbumPrimaryImageTag && item.AlbumId) {
        src = createImageUrl(
            item.AlbumId,
            'Primary',
            item.AlbumPrimaryImageTag
        );
    } else if (item.ImageTags?.Primary && item.Id) {
        src = createImageUrl(item.Id, 'Primary', item.ImageTags.Primary);
    }

    if (
        src != null &&
        item.UserData?.PlayedPercentage &&
        item.UserData.PlayedPercentage < 100 &&
        !item.IsFolder
    ) {
        src += `&PercentPlayed=${item.UserData.PlayedPercentage}`;
    }

    return src;
}

/**
 * Resolve the backdrop artwork URL for a Jellyfin item or its parent series/album.
 * @param item - Jellyfin item or null.
 * @param createImageUrl - Image URL factory.
 * @returns Backdrop image URL or null when unavailable.
 */
export function resolveBackdropImageUrl(
    item: BaseItemDto | null,
    createImageUrl: ImageUrlBuilder
): string | null {
    if (!item) {
        return null;
    }

    if (item.BackdropImageTags?.length && item.Id) {
        return createImageUrl(item.Id, 'Backdrop', item.BackdropImageTags[0]);
    }

    if (item.ParentBackdropItemId && item.ParentBackdropImageTags?.length) {
        return createImageUrl(
            item.ParentBackdropItemId,
            'Backdrop',
            item.ParentBackdropImageTags[0]
        );
    }

    return null;
}

/**
 * Resolve the clear-logo artwork URL for a Jellyfin item or its parent series.
 * @param item - Jellyfin item.
 * @param createImageUrl - Image URL factory.
 * @returns Logo image URL or null when unavailable.
 */
export function resolveLogoImageUrl(
    item: BaseItemDto,
    createImageUrl: ImageUrlBuilder
): string | null {
    if (item.ImageTags?.Logo && item.Id) {
        return createImageUrl(item.Id, 'Logo', item.ImageTags.Logo);
    }

    if (item.ParentLogoItemId && item.ParentLogoImageTag) {
        return createImageUrl(
            item.ParentLogoItemId,
            'Logo',
            item.ParentLogoImageTag
        );
    }

    return null;
}

/**
 * Format the headline title shown on the details overlay.
 * @param item - Jellyfin item.
 * @returns Formatted title string.
 */
export function formatDisplayName(item: BaseItemDto): string {
    const baseName = item.EpisodeTitle ?? item.Name ?? '';

    if (item.Type === 'TvChannel') {
        return item.Number ? `${item.Number} ${baseName}` : baseName;
    }

    if (
        item.Type === 'Episode' &&
        item.IndexNumber != null &&
        item.ParentIndexNumber != null
    ) {
        const episodeRange = item.IndexNumberEnd
            ? `S${item.ParentIndexNumber}, E${item.IndexNumber}-${item.IndexNumberEnd}`
            : `S${item.ParentIndexNumber}, E${item.IndexNumber}`;

        return `${episodeRange} - ${baseName}`;
    }

    return baseName;
}

/**
 * Format a duration in Jellyfin ticks as h:mm:ss or m:ss.
 * @param ticks - Duration in Jellyfin ticks.
 * @returns Human-readable elapsed/total runtime string.
 */
export function formatRunningTime(ticks: number): string {
    const ticksPerMinute = TICKS_PER_SECOND * 60;
    const ticksPerHour = ticksPerMinute * 60;
    const parts: string[] = [];
    const hours = Math.floor(ticks / ticksPerHour);

    if (hours > 0) {
        parts.push(hours.toString());
    }

    let remaining = ticks - hours * ticksPerHour;
    const minutes = Math.floor(remaining / ticksPerMinute);

    remaining -= minutes * ticksPerMinute;

    if (minutes < 10 && hours > 0) {
        parts.push(`0${minutes.toString()}`);
    } else {
        parts.push(minutes.toString());
    }

    const seconds = Math.floor(remaining / TICKS_PER_SECOND);

    parts.push(seconds < 10 ? `0${seconds.toString()}` : seconds.toString());

    return parts.join(':');
}

/**
 * Format the series year range label (`2020-Present`, `2018-2022`, or `2021`).
 * @param item - Series item with ProductionYear set.
 * @returns Formatted series year string.
 */
function formatSeriesYearRange(item: BaseItemDto): string {
    const year = item.ProductionYear?.toString() ?? '';

    if (item.Status === 'Continuing') {
        return `${year}-Present`;
    }

    if (item.EndDate) {
        const parsedEnd = new Date(item.EndDate);

        if (
            !Number.isNaN(parsedEnd.getTime()) &&
            parsedEnd.getFullYear() !== item.ProductionYear
        ) {
            return `${year}-${parsedEnd.getFullYear()}`;
        }
    }

    return year;
}

/**
 * Format the metadata badges line (date, year, runtime, rating, 3D) for the details screen.
 * @param item - Jellyfin item.
 * @returns Separator-joined metadata string.
 */
export function formatMiscInfo(item: BaseItemDto): string {
    const info: string[] = [];

    if (item.Type === 'Episode' && item.PremiereDate) {
        const parsed = new Date(item.PremiereDate);

        if (!Number.isNaN(parsed.getTime())) {
            info.push(parsed.toLocaleDateString());
        }
    }

    if (item.StartDate) {
        const parsed = new Date(item.StartDate);

        if (!Number.isNaN(parsed.getTime())) {
            info.push(parsed.toLocaleDateString());
        }
    }

    if (item.ProductionYear && item.Type === 'Series') {
        info.push(formatSeriesYearRange(item));
    }

    if (item.Type !== 'Series' && item.Type !== 'Episode') {
        if (item.ProductionYear) {
            info.push(item.ProductionYear.toString());
        } else if (item.PremiereDate) {
            const parsed = new Date(item.PremiereDate);

            if (!Number.isNaN(parsed.getTime())) {
                info.push(parsed.getFullYear().toString());
            }
        }
    }

    if (item.RunTimeTicks && item.Type !== 'Series') {
        if (item.Type === 'Audio') {
            info.push(formatRunningTime(item.RunTimeTicks));
        } else {
            const minutes = item.RunTimeTicks / 600000000 || 1;

            info.push(`${Math.round(minutes)}min`);
        }
    }

    if (
        item.OfficialRating &&
        item.Type !== 'Season' &&
        item.Type !== 'Episode'
    ) {
        info.push(item.OfficialRating);
    }

    if (item.Video3DFormat) {
        info.push('3D');
    }

    return info.join(MISC_INFO_SEPARATOR);
}

/**
 * Derive the played/unplayed badge state for a Jellyfin item.
 * @param item - Jellyfin item.
 * @returns Discriminated union describing badge display state.
 */
export function resolvePlayedIndicator(
    item: BaseItemDto
): PlayedIndicatorState {
    if (item.UserData?.Played) {
        return Object.freeze({ kind: 'played' });
    }

    if (item.UserData?.UnplayedItemCount) {
        return Object.freeze({
            count: item.UserData.UnplayedItemCount,
            kind: 'count'
        });
    }

    return Object.freeze({ kind: 'hidden' });
}

/**
 * Derive progress bar visibility and value for a Jellyfin item.
 * @param item - Jellyfin item.
 * @returns Frozen ProgressBarState.
 */
export function resolveProgressBarState(item: BaseItemDto): ProgressBarState {
    const percentage = item.UserData?.PlayedPercentage ?? 0;

    if (percentage > 0 && percentage < 100 && !item.IsFolder) {
        return Object.freeze({ percentage, visible: true });
    }

    return Object.freeze({ percentage: 0, visible: false });
}

/**
 * Classify a critic score as fresh (>= 60), rotten (< 60), or absent.
 * @param criticRating - Numeric critic rating or null/undefined.
 * @returns Verdict token or null.
 */
export function resolveCriticVerdict(
    criticRating: number | null | undefined
): CriticVerdict {
    if (criticRating == null) {
        return null;
    }

    return criticRating >= 60 ? 'fresh' : 'rotten';
}
