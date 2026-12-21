import { readOwnProperty } from './guards';
import type { JellyfinItem } from './jellyfinTypes';
import { isAudiobookItem } from './mediaSource';
import {
    buildImageUrl,
    buildServerUrl,
    type ImageUrlOptions
} from './serverUrl';

export type PosterAspect = 'portrait' | 'square' | 'wide';

const PRIMARY_IMAGE_OPTIONS: ImageUrlOptions = Object.freeze({
    maxWidth: 600,
    quality: 85
});
const BACKDROP_IMAGE_OPTIONS: ImageUrlOptions = Object.freeze({
    maxWidth: 1920,
    quality: 85
});
const LOGO_IMAGE_OPTIONS: ImageUrlOptions = Object.freeze({
    maxWidth: 800,
    quality: 85
});
const THUMBNAIL_IMAGE_OPTIONS: ImageUrlOptions = Object.freeze({
    maxWidth: 320,
    quality: 80
});

/**
 * Safely read an own image tag string from a Jellyfin item's ImageTags record.
 * @param item - Jellyfin item.
 * @param tagKey - Image tag name (e.g. 'Primary', 'Thumb', 'Logo').
 * @returns Non-empty tag string, or null when absent.
 */
function readImageTag(item: JellyfinItem, tagKey: string): string | null {
    const tags = item.ImageTags;

    if (tags === null || tags === undefined) {
        return null;
    }

    const value = readOwnProperty(tags, tagKey);

    return value !== undefined && value.length > 0 ? value : null;
}

/**
 * Check whether an optional string is a non-empty string.
 * @param value - Candidate string, null, or undefined.
 * @returns True when value is a non-empty string.
 */
function hasText(value: string | null | undefined): value is string {
    return typeof value === 'string' && value.length > 0;
}

/**
 * Resolve a primary/album/series (and optional thumb) artwork URL with shared sizing options.
 * @param item - Jellyfin item.
 * @param serverAddress - Jellyfin server base URL.
 * @param options - Sizing and quality options for buildImageUrl.
 * @param includeThumb - True to check ImageTags.Thumb between Primary and Album/Series fallbacks.
 * @returns Artwork URL or null.
 */
function resolvePrimaryWithOptions(
    item: JellyfinItem,
    serverAddress: string,
    options: ImageUrlOptions,
    includeThumb: boolean
): string | null {
    const itemId = item.Id;

    if (hasText(itemId)) {
        const primaryTag = readImageTag(item, 'Primary');

        if (primaryTag !== null) {
            return buildImageUrl(
                serverAddress,
                itemId,
                'Primary',
                primaryTag,
                0,
                options
            );
        }

        if (includeThumb) {
            const thumbTag = readImageTag(item, 'Thumb');

            if (thumbTag !== null) {
                return buildImageUrl(
                    serverAddress,
                    itemId,
                    'Thumb',
                    thumbTag,
                    0,
                    options
                );
            }
        }
    }

    if (hasText(item.AlbumPrimaryImageTag) && hasText(item.AlbumId)) {
        return buildImageUrl(
            serverAddress,
            item.AlbumId,
            'Primary',
            item.AlbumPrimaryImageTag,
            0,
            options
        );
    }

    if (hasText(item.SeriesPrimaryImageTag) && hasText(item.SeriesId)) {
        return buildImageUrl(
            serverAddress,
            item.SeriesId,
            'Primary',
            item.SeriesPrimaryImageTag,
            0,
            options
        );
    }

    return null;
}

/**
 * Resolve an item or parent backdrop artwork URL with shared sizing options.
 * @param item - Jellyfin item.
 * @param serverAddress - Jellyfin server base URL.
 * @param options - Sizing and quality options for buildImageUrl.
 * @returns Backdrop URL or null.
 */
function resolveBackdropWithOptions(
    item: JellyfinItem,
    serverAddress: string,
    options: ImageUrlOptions
): string | null {
    const ownTag = item.BackdropImageTags?.[0];

    if (hasText(ownTag) && hasText(item.Id)) {
        return buildImageUrl(
            serverAddress,
            item.Id,
            'Backdrop',
            ownTag,
            0,
            options
        );
    }

    const parentTag = item.ParentBackdropImageTags?.[0];

    if (hasText(parentTag) && hasText(item.ParentBackdropItemId)) {
        return buildImageUrl(
            serverAddress,
            item.ParentBackdropItemId,
            'Backdrop',
            parentTag,
            0,
            options
        );
    }

    return null;
}

/**
 * Resolve the card poster aspect ratio for a Jellyfin item type.
 * @param item - Optional Jellyfin item.
 * @returns 'portrait', 'square', or 'wide'.
 */
export function resolvePosterAspect(
    item: JellyfinItem | null | undefined
): PosterAspect {
    if (item === null || item === undefined) {
        return 'portrait';
    }

    if (
        item.Type === 'Episode' ||
        item.Type === 'TvChannel' ||
        item.Type === 'LiveTvChannel' ||
        item.Type === 'MusicVideo' ||
        item.Type === 'Video'
    ) {
        return 'wide';
    }

    if (
        isAudiobookItem(item) ||
        item.Type === 'Audio' ||
        item.Type === 'MusicAlbum' ||
        item.Type === 'MusicArtist' ||
        item.Type === 'Playlist' ||
        item.MediaType?.toLowerCase() === 'audio'
    ) {
        return 'square';
    }

    return 'portrait';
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
    const logoTag = readImageTag(item, 'Logo');

    if (logoTag !== null && hasText(item.Id)) {
        return buildImageUrl(
            serverAddress,
            item.Id,
            'Logo',
            logoTag,
            0,
            LOGO_IMAGE_OPTIONS
        );
    }

    if (hasText(item.ParentLogoImageTag) && hasText(item.ParentLogoItemId)) {
        return buildImageUrl(
            serverAddress,
            item.ParentLogoItemId,
            'Logo',
            item.ParentLogoImageTag,
            0,
            LOGO_IMAGE_OPTIONS
        );
    }

    return null;
}

/**
 * Resolve the clear logo URL for a nullable Jellyfin item, supporting item and parent series logos.
 * @param item - Optional Jellyfin item.
 * @param serverAddress - Jellyfin server base URL.
 * @returns Logo image URL or null.
 */
export function resolveItemLogoUrl(
    item: JellyfinItem | null | undefined,
    serverAddress: string
): string | null {
    if (item === null || item === undefined) {
        return null;
    }

    return resolveLogoImageUrl(item, serverAddress);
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
    return resolvePrimaryWithOptions(
        item,
        serverAddress,
        PRIMARY_IMAGE_OPTIONS,
        false
    );
}

/**
 * Resolve a 600px poster/artwork URL for a nullable Jellyfin item (Primary, Thumb, AlbumPrimary, or SeriesPrimary).
 * @param item - Optional Jellyfin item.
 * @param serverAddress - Jellyfin server base URL.
 * @returns Poster image URL or null.
 */
export function resolveItemPosterUrl(
    item: JellyfinItem | null | undefined,
    serverAddress: string
): string | null {
    if (item === null || item === undefined) {
        return null;
    }

    return resolvePrimaryWithOptions(
        item,
        serverAddress,
        PRIMARY_IMAGE_OPTIONS,
        true
    );
}

/**
 * Resolve the preferred square artwork URL for an audio track or album item.
 * @param item - Jellyfin audio item.
 * @param serverAddress - Jellyfin server base URL.
 * @returns Artwork URL or null.
 */
export function resolveAudioArtworkUrl(
    item: JellyfinItem,
    serverAddress: string
): string | null {
    if (hasText(item.AlbumId) && hasText(item.AlbumPrimaryImageTag)) {
        return buildImageUrl(
            serverAddress,
            item.AlbumId,
            'Primary',
            item.AlbumPrimaryImageTag,
            0,
            PRIMARY_IMAGE_OPTIONS
        );
    }

    return resolvePrimaryImageUrl(item, serverAddress);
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
    if (item === null) {
        return null;
    }

    return resolveBackdropWithOptions(
        item,
        serverAddress,
        BACKDROP_IMAGE_OPTIONS
    );
}

/**
 * Resolve a compact 320px thumbnail artwork URL for Up-Next cards (preferring backdrop over primary artwork).
 * @param item - Jellyfin item, or null.
 * @param serverAddress - Jellyfin server base URL.
 * @returns Resized thumbnail URL or null.
 */
export function resolveThumbnailImageUrl(
    item: JellyfinItem | null,
    serverAddress: string
): string | null {
    if (item === null) {
        return null;
    }

    return (
        resolveBackdropWithOptions(
            item,
            serverAddress,
            THUMBNAIL_IMAGE_OPTIONS
        ) ??
        resolvePrimaryWithOptions(
            item,
            serverAddress,
            THUMBNAIL_IMAGE_OPTIONS,
            false
        )
    );
}

/**
 * Resolve a high-resolution display URL for a Jellyfin Photo item.
 * @param item - Jellyfin photo item.
 * @param serverAddress - Jellyfin server base URL.
 * @param accessToken - Optional API key for Download fallback when ImageTags.Primary is absent.
 * @returns Photo URL or empty string.
 */
export function resolvePhotoDisplayUrl(
    item: JellyfinItem,
    serverAddress: string,
    accessToken?: string
): string {
    if (!hasText(item.Id)) {
        return '';
    }

    const primaryTag = readImageTag(item, 'Primary');

    if (primaryTag !== null) {
        return buildImageUrl(
            serverAddress,
            item.Id,
            'Primary',
            primaryTag,
            0,
            BACKDROP_IMAGE_OPTIONS
        );
    }

    if (hasText(accessToken)) {
        const params = new URLSearchParams({ ApiKey: accessToken });

        return buildServerUrl(
            serverAddress,
            `Items/${encodeURIComponent(item.Id)}/Download?${params.toString()}`
        );
    }

    return '';
}
