export interface PgsBitmap {
    readonly height: number;
    readonly rgba: Uint8ClampedArray;
    readonly width: number;
    readonly x: number;
    readonly y: number;
}

export interface PgsWindow {
    readonly height: number;
    readonly width: number;
    readonly x: number;
    readonly y: number;
}

export interface PgsPalette {
    readonly id: number;
    readonly rgba: Uint32Array;
    readonly version: number;
}

export interface PgsCueObject {
    readonly cropHeight: number;
    readonly cropped: boolean;
    readonly cropWidth: number;
    readonly cropX: number;
    readonly cropY: number;
    readonly height: number;
    readonly objectId: number;
    readonly paletteId: number;
    readonly rleData: Uint8Array;
    readonly width: number;
    readonly window: PgsWindow | null;
    readonly windowId: number;
    readonly x: number;
    readonly y: number;
}

export interface PgsCue {
    readonly bitmaps?: readonly PgsBitmap[];
    readonly endSec: number;
    readonly objects: readonly PgsCueObject[];
    readonly palette: PgsPalette;
    readonly paletteUpdateOnly: boolean;
    readonly startSec: number;
    readonly videoHeight: number;
    readonly videoWidth: number;
}

export interface ResolvedObjectBounds {
    readonly dstX: number;
    readonly dstY: number;
    readonly height: number;
    readonly srcX: number;
    readonly srcY: number;
    readonly width: number;
}

export interface PaletteEntryInput {
    readonly alpha: number;
    readonly cb: number;
    readonly cr: number;
    readonly entryId: number;
    readonly useBt601: boolean;
    readonly y: number;
}

export const MAX_PGS_OBJECT_PIXELS = 4096 * 2160;
export const MAX_PGS_CUE_PIXELS = 4096 * 2160;
export const MAX_PGS_ODS_BYTES = 4 * 1024 * 1024;

/**
 * Clamp a numeric channel value into the unsigned 8-bit range [0, 255].
 * @param value - Unclamped color channel value.
 * @returns Integer byte value in [0, 255].
 */
function clampByte(value: number): number {
    if (value <= 0) {
        return 0;
    }

    if (value >= 255) {
        return 255;
    }

    return Math.round(value);
}

/**
 * Convert a single limited-range YCbCr palette entry to big-endian packed RGBA in place.
 * Uses BT.601 coefficients when useBt601 is true (SD height <= 576) and BT.709 otherwise.
 * @param rgba - Target 256-entry packed RGBA palette buffer.
 * @param entry - YCbCrA palette entry parameters.
 */
export function writePaletteEntry(
    rgba: Uint32Array,
    entry: PaletteEntryInput
): void {
    const yAdj = 1.164383 * (entry.y - 16);
    const cbAdj = entry.cb - 128;
    const crAdj = entry.cr - 128;
    const red = clampByte(
        entry.useBt601 ? yAdj + 1.596027 * crAdj : yAdj + 1.792741 * crAdj
    );
    const green = clampByte(
        entry.useBt601
            ? yAdj - 0.391762 * cbAdj - 0.812968 * crAdj
            : yAdj - 0.213249 * cbAdj - 0.532909 * crAdj
    );
    const blue = clampByte(
        entry.useBt601 ? yAdj + 2.017232 * cbAdj : yAdj + 2.112402 * cbAdj
    );

    rgba[entry.entryId] =
        ((red << 24) | (green << 16) | (blue << 8) | entry.alpha) >>> 0;
}

/**
 * Compute clipped source and destination bounds for a PGS cue object after PCS cropping and WDS window clipping.
 * @param cueObject - Compact PgsCueObject metadata.
 * @returns Effective source/destination rectangle or null when completely clipped out.
 */
export function resolveObjectBounds(
    cueObject: PgsCueObject
): ResolvedObjectBounds | null {
    let srcX = cueObject.cropped
        ? Math.min(cueObject.cropX, cueObject.width)
        : 0;
    let srcY = cueObject.cropped
        ? Math.min(cueObject.cropY, cueObject.height)
        : 0;
    let bmpWidth = cueObject.cropped
        ? Math.min(cueObject.cropWidth, cueObject.width - srcX)
        : cueObject.width;
    let bmpHeight = cueObject.cropped
        ? Math.min(cueObject.cropHeight, cueObject.height - srcY)
        : cueObject.height;
    let dstX = cueObject.x;
    let dstY = cueObject.y;

    if (cueObject.window !== null) {
        const win = cueObject.window;
        const clipLeft = Math.max(dstX, win.x);
        const clipTop = Math.max(dstY, win.y);
        const clipRight = Math.min(dstX + bmpWidth, win.x + win.width);
        const clipBottom = Math.min(dstY + bmpHeight, win.y + win.height);

        srcX += clipLeft - dstX;
        srcY += clipTop - dstY;
        bmpWidth = clipRight - clipLeft;
        bmpHeight = clipBottom - clipTop;
        dstX = clipLeft;
        dstY = clipTop;
    }

    if (bmpWidth <= 0 || bmpHeight <= 0) {
        return null;
    }

    return {
        dstX,
        dstY,
        height: bmpHeight,
        srcX,
        srcY,
        width: bmpWidth
    };
}

/**
 * Decompress PGS run-length encoded bitmap data into 8-bit palette indices without DataView overhead.
 * Rejects dimensions exceeding MAX_PGS_OBJECT_PIXELS to prevent unbounded memory allocations.
 * @param rle - Encoded RLE byte stream.
 * @param width - Object width in pixels.
 * @param height - Object height in pixels.
 * @returns Flat palette-index pixel array of length width * height, or null when dimensions exceed the ceiling.
 */
export function decodePgsRle(
    rle: Uint8Array,
    width: number,
    height: number
): Uint8Array | null {
    if (width * height > MAX_PGS_OBJECT_PIXELS) {
        return null;
    }

    const pixels = new Uint8Array(width * height);
    const length = rle.byteLength;
    let pos = 0;
    let x = 0;
    let y = 0;

    while (pos < length && y < height) {
        const byte1 = Number(rle[pos]);

        pos += 1;

        if (byte1 !== 0) {
            if (x < width) {
                pixels[y * width + x] = byte1;
                x += 1;
            }

            continue;
        }

        if (pos >= length) {
            break;
        }

        const byte2 = Number(rle[pos]);

        pos += 1;

        if (byte2 === 0) {
            x = 0;
            y += 1;
            continue;
        }

        const isLong = (byte2 & 0x40) !== 0;
        const hasColor = (byte2 & 0x80) !== 0;
        let runLength = byte2 & 0x3f;

        if (isLong) {
            if (pos >= length) {
                break;
            }

            runLength = (runLength << 8) | Number(rle[pos]);
            pos += 1;
        }

        let color = 0;

        if (hasColor) {
            if (pos >= length) {
                break;
            }

            color = Number(rle[pos]);
            pos += 1;
        }

        const count = Math.min(runLength, width - x);

        if (color !== 0 && count > 0) {
            const rowStart = y * width + x;

            pixels.fill(color, rowStart, rowStart + count);
        }

        x += count;
    }

    return pixels;
}

/**
 * Decode a single compact PgsCueObject into an RGBA PgsBitmap by writing bytes directly into Uint8ClampedArray.
 * @param cueObject - Compact RLE object and placement metadata.
 * @param palette - Active PgsPalette containing 256 packed RGBA entries.
 * @param bounds - Precomputed clipped source and destination bounds.
 * @returns Frozen PgsBitmap or null when the underlying RLE dimensions exceed safety limits.
 */
function decodeCueObjectBitmap(
    cueObject: PgsCueObject,
    palette: PgsPalette,
    bounds: ResolvedObjectBounds
): PgsBitmap | null {
    const pixels = decodePgsRle(
        cueObject.rleData,
        cueObject.width,
        cueObject.height
    );

    if (pixels === null) {
        return null;
    }

    const paletteRgba = palette.rgba;
    const rgba = new Uint8ClampedArray(bounds.width * bounds.height * 4);
    let dstByte = 0;

    for (let row = 0; row < bounds.height; row += 1) {
        const srcRowStart = (bounds.srcY + row) * cueObject.width + bounds.srcX;
        const srcRowEnd = srcRowStart + bounds.width;

        for (let srcIdx = srcRowStart; srcIdx < srcRowEnd; srcIdx += 1) {
            const paletteIndex = Number(pixels[srcIdx]);
            const packed = Number(paletteRgba[paletteIndex]);

            rgba[dstByte] = (packed >>> 24) & 0xff;
            rgba[dstByte + 1] = (packed >>> 16) & 0xff;
            rgba[dstByte + 2] = (packed >>> 8) & 0xff;
            rgba[dstByte + 3] = packed & 0xff;
            dstByte += 4;
        }
    }

    return Object.freeze({
        height: bounds.height,
        rgba,
        width: bounds.width,
        x: bounds.dstX,
        y: bounds.dstY
    });
}

/**
 * Lazily decode all visible RGBA bitmaps for a PGS cue on demand, enforcing MAX_PGS_CUE_PIXELS per cue.
 * @param cue - Compact PgsCue from parsePgsSup or pre-decoded synthetic PgsCue.
 * @returns Frozen array of decoded PgsBitmap records.
 */
export function decodePgsCueBitmaps(cue: PgsCue): readonly PgsBitmap[] {
    if (cue.bitmaps !== undefined) {
        return cue.bitmaps;
    }

    const bitmaps: PgsBitmap[] = [];
    let totalCuePixels = 0;

    for (const cueObject of cue.objects) {
        const bounds = resolveObjectBounds(cueObject);

        if (bounds === null) {
            continue;
        }

        const bitmapPixels = bounds.width * bounds.height;

        if (totalCuePixels + bitmapPixels > MAX_PGS_CUE_PIXELS) {
            continue;
        }

        const bitmap = decodeCueObjectBitmap(cueObject, cue.palette, bounds);

        if (bitmap !== null) {
            totalCuePixels += bitmapPixels;
            bitmaps.push(bitmap);
        }
    }

    return Object.freeze(bitmaps);
}
