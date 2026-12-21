import { decodePgsCueBitmaps, type PgsBitmap, type PgsCue } from './pgsParser';
import {
    computeVideoViewport,
    type ScratchCanvasManager
} from './subtitleLayout';

export const PGS_BITMAP_CACHE_MAX_SIZE = 8;
export const PGS_BITMAP_CACHE_MAX_BYTES = 24 * 1024 * 1024;

interface CachedPgsEntry {
    readonly bitmaps: readonly PgsBitmap[];
    readonly byteSize: number;
}

export interface PgsRenderParams {
    readonly bitmaps: readonly PgsBitmap[];
    readonly canvas: HTMLCanvasElement;
    readonly ctx: CanvasRenderingContext2D;
    readonly cue: PgsCue;
    readonly scratchManager: ScratchCanvasManager;
    readonly videoAspectRatio: number | null;
}

/**
 * Compute total RGBA pixel buffer byte size across all decoded bitmaps of a PGS cue.
 * @param bitmaps - Decoded PgsBitmap list.
 * @returns Total byte size of RGBA backing buffers.
 */
function computeBitmapsByteSize(bitmaps: readonly PgsBitmap[]): number {
    let total = 0;

    for (const bitmap of bitmaps) {
        total += bitmap.rgba.byteLength;
    }

    return total;
}

/**
 * Bounded LRU cache for decoded PGS cue bitmaps enforcing both entry-count and total RGBA byte-budget limits.
 */
export class PgsBitmapCache {
    private readonly entries = new Map<number, CachedPgsEntry>();
    private readonly maxBytes: number;
    private readonly maxEntries: number;
    private totalBytes = 0;

    /**
     * Create a PGS bitmap LRU cache with entry count and byte budget limits.
     * @param maxEntries - Maximum number of cached cues (defaults to 8).
     * @param maxBytes - Maximum total RGBA bytes held across cached cues (defaults to 24 MiB).
     */
    public constructor(
        maxEntries = PGS_BITMAP_CACHE_MAX_SIZE,
        maxBytes = PGS_BITMAP_CACHE_MAX_BYTES
    ) {
        this.maxEntries = maxEntries;
        this.maxBytes = maxBytes;
    }

    /**
     * Return the current total RGBA byte footprint stored in the cache.
     * @returns Cached byte total.
     */
    public getTotalBytes(): number {
        return this.totalBytes;
    }

    /**
     * Retrieve decoded RGBA bitmaps for a PGS cue, decoding lazily on cache miss and evicting LRU entries within limits.
     * @param cueIndex - Index of the cue within the active PGS track.
     * @param cue - Active PgsCue to decode on miss.
     * @returns Frozen array of decoded PgsBitmap objects.
     */
    public getOrDecode(cueIndex: number, cue: PgsCue): readonly PgsBitmap[] {
        const cached = this.entries.get(cueIndex);

        if (cached !== undefined) {
            this.entries.delete(cueIndex);
            this.entries.set(cueIndex, cached);

            return cached.bitmaps;
        }

        const decoded = decodePgsCueBitmaps(cue);
        const byteSize = computeBitmapsByteSize(decoded);

        if (byteSize > this.maxBytes) {
            return decoded;
        }

        while (
            this.entries.size >= this.maxEntries ||
            this.totalBytes + byteSize > this.maxBytes
        ) {
            this.evictOldest();
        }

        this.entries.set(cueIndex, { bitmaps: decoded, byteSize });
        this.totalBytes += byteSize;

        return decoded;
    }

    /**
     * Release all cached PGS bitmaps and reset the tracked byte footprint.
     */
    public clear(): void {
        this.entries.clear();
        this.totalBytes = 0;
    }

    /**
     * Remove the least-recently-used entry from the cache map and deduct its byte size.
     */
    private evictOldest(): void {
        for (const [oldestKey, oldestEntry] of this.entries) {
            this.entries.delete(oldestKey);
            this.totalBytes -= oldestEntry.byteSize;
            break;
        }
    }
}

/**
 * Composite a PGS cue's decoded RGBA bitmaps onto the overlay canvas using alpha-blended drawImage.
 * Preserves video aspect ratio (pillarbox/letterbox) and reuses the scratch canvas without redundant reallocations.
 * @param params - Active canvas, context, cue, decoded bitmaps, aspect ratio, and scratch canvas manager.
 */
export function renderPgsCue(params: PgsRenderParams): void {
    const { bitmaps, canvas, ctx, cue, scratchManager, videoAspectRatio } =
        params;
    const hasVideoDims = cue.videoWidth > 0 && cue.videoHeight > 0;
    const effectiveAspect =
        videoAspectRatio ??
        (hasVideoDims ? cue.videoWidth / cue.videoHeight : null);
    const viewport = computeVideoViewport(
        canvas.width,
        canvas.height,
        effectiveAspect
    );
    const scaleX =
        hasVideoDims && viewport.width > 0
            ? viewport.width / cue.videoWidth
            : 1;
    const scaleY =
        hasVideoDims && viewport.height > 0
            ? viewport.height / cue.videoHeight
            : 1;

    for (const bitmap of bitmaps) {
        const surface = scratchManager.acquire(
            bitmap.width,
            bitmap.height,
            false
        );

        if (surface === null) {
            continue;
        }

        const imageData = surface.ctx.createImageData(
            bitmap.width,
            bitmap.height
        );

        imageData.data.set(bitmap.rgba);
        surface.ctx.putImageData(imageData, 0, 0);
        ctx.drawImage(
            surface.canvas,
            0,
            0,
            bitmap.width,
            bitmap.height,
            viewport.x + bitmap.x * scaleX,
            viewport.y + bitmap.y * scaleY,
            bitmap.width * scaleX,
            bitmap.height * scaleY
        );
    }
}
