import { buildServerUrl } from '../jellyfin/client';
import type { JellyfinItem, TrickplayInfo } from '../jellyfin/types';

export interface TrickplayTilePreview {
    readonly height: number;
    readonly offsetX: number;
    readonly offsetY: number;
    readonly tileIndex: number;
    readonly timestampSec: number;
    readonly url: string;
    readonly width: number;
}

/**
 * Select the best Trickplay resolution tier (preferring ~320px wide tiles for TV seek previews).
 * @param variants - Map of width key -> TrickplayInfo.
 * @returns Chosen TrickplayInfo or null.
 */
function selectTrickplayVariant(
    variants: Readonly<Record<string, TrickplayInfo>>
): TrickplayInfo | null {
    const candidates = Object.values(variants).filter(
        (info) =>
            info.Width > 0 &&
            info.Height > 0 &&
            info.TileWidth > 0 &&
            info.TileHeight > 0 &&
            info.Interval > 0 &&
            info.ThumbnailCount > 0
    );

    candidates.sort(
        (a, b) => Math.abs(a.Width - 320) - Math.abs(b.Width - 320)
    );

    const [best] = candidates;

    return best ?? null;
}

/**
 * Resolve the Jellyfin Trickplay tile sprite URL and crop offset for a target seek timestamp.
 * @param item - Active JellyfinItem containing optional Trickplay metadata.
 * @param mediaSourceId - Active MediaSourceId key inside item.Trickplay.
 * @param timeSec - Target seek timestamp in seconds.
 * @param serverAddress - Jellyfin server base URL.
 * @param accessToken - Optional Jellyfin API token appended for authenticated CSS sprite fetches.
 * @returns Frozen TrickplayTilePreview or null when unavailable.
 */
export function resolveTrickplayPreview(
    item: JellyfinItem | null,
    mediaSourceId: string | null,
    timeSec: number,
    serverAddress: string,
    accessToken = ''
): TrickplayTilePreview | null {
    if (!item?.Id || !item.Trickplay || !serverAddress.trim()) {
        return null;
    }

    const matchedVariants = mediaSourceId
        ? item.Trickplay[mediaSourceId]
        : undefined;
    const sourceEntry =
        mediaSourceId && matchedVariants
            ? ([mediaSourceId, matchedVariants] as const)
            : Object.entries(item.Trickplay)[0];

    if (!sourceEntry) {
        return null;
    }

    const [resolvedSourceId, bySource] = sourceEntry;
    const info = selectTrickplayVariant(bySource);

    if (!info) {
        return null;
    }

    const clampedSec = Number.isFinite(timeSec) ? Math.max(0, timeSec) : 0;
    const rawThumbIndex = Math.floor((clampedSec * 1000) / info.Interval);
    const thumbIndex = Math.min(
        Math.max(0, rawThumbIndex),
        info.ThumbnailCount - 1
    );
    const thumbsPerTile = info.TileWidth * info.TileHeight;
    const tileIndex = Math.floor(thumbIndex / thumbsPerTile);
    const offsetInTile = thumbIndex % thumbsPerTile;
    const col = offsetInTile % info.TileWidth;
    const row = Math.floor(offsetInTile / info.TileWidth);

    const params = new URLSearchParams({ mediaSourceId: resolvedSourceId });

    if (accessToken) {
        params.set('api_key', accessToken);
    }

    const url = buildServerUrl(
        serverAddress,
        `Videos/${encodeURIComponent(item.Id)}/Trickplay/${info.Width}/${tileIndex}.jpg?${params.toString()}`
    );

    return Object.freeze({
        height: info.Height,
        offsetX: col * info.Width,
        offsetY: row * info.Height,
        tileIndex,
        timestampSec: clampedSec,
        url,
        width: info.Width
    });
}
