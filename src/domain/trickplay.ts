import { readOwnProperty } from './guards';
import type { JellyfinItem, TrickplayInfo } from './jellyfinTypes';
import { buildServerUrl } from './serverUrl';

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
 * Uses own-property lookup on `item.Trickplay` to prevent prototype-chain collisions on untrusted mediaSourceId keys.
 * @param item - Active JellyfinItem containing optional Trickplay metadata.
 * @param mediaSourceId - Active MediaSourceId key inside item.Trickplay.
 * @param timeSec - Target seek timestamp in seconds.
 * @param serverAddress - Jellyfin server base URL.
 * @returns Frozen TrickplayTilePreview or null when unavailable.
 */
export function resolveTrickplayPreview(
    item: JellyfinItem | null,
    mediaSourceId: string | null,
    timeSec: number,
    serverAddress: string
): TrickplayTilePreview | null {
    const itemId = item?.Id;
    const trickplay = item?.Trickplay;

    if (
        itemId === undefined ||
        itemId.length === 0 ||
        trickplay === null ||
        trickplay === undefined ||
        serverAddress.trim().length === 0
    ) {
        return null;
    }

    const matchedVariants =
        mediaSourceId !== null && mediaSourceId.length > 0
            ? readOwnProperty(trickplay, mediaSourceId)
            : undefined;
    const sourceEntry =
        mediaSourceId !== null && matchedVariants !== undefined
            ? ([mediaSourceId, matchedVariants] as const)
            : Object.entries(trickplay)[0];

    if (sourceEntry === undefined) {
        return null;
    }

    const [resolvedSourceId, bySource] = sourceEntry;
    const info = selectTrickplayVariant(bySource);

    if (info === null) {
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
    const url = buildServerUrl(
        serverAddress,
        `Videos/${encodeURIComponent(itemId)}/Trickplay/${info.Width}/${tileIndex}.jpg?${params.toString()}`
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
