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

interface PgsCropRect {
    readonly height: number;
    readonly width: number;
    readonly x: number;
    readonly y: number;
}

interface PgsCompositionObject {
    readonly crop: PgsCropRect | null;
    readonly objectId: number;
    readonly windowId: number;
    readonly x: number;
    readonly y: number;
}

interface PendingPcs {
    readonly objects: readonly PgsCompositionObject[];
    readonly paletteId: number;
    readonly paletteUpdateOnly: boolean;
    readonly ptsSec: number;
    readonly videoHeight: number;
    readonly videoWidth: number;
}

interface CachedPgsObject {
    readonly height: number;
    readonly rleData: Uint8Array;
    readonly width: number;
}

interface PendingOdsAssembly {
    readonly chunks: Uint8Array[];
    readonly height: number;
    readonly width: number;
}

interface DraftPgsCue {
    endSec: number;
    readonly objects: readonly PgsCueObject[];
    readonly palette: PgsPalette;
    readonly paletteUpdateOnly: boolean;
    readonly startSec: number;
    readonly videoHeight: number;
    readonly videoWidth: number;
}

interface ResolvedObjectBounds {
    readonly dstX: number;
    readonly dstY: number;
    readonly height: number;
    readonly srcX: number;
    readonly srcY: number;
    readonly width: number;
}

export const DEFAULT_TRAILING_PGS_CUE_DURATION_SEC = 10;
export const MAX_PGS_OBJECT_PIXELS = 4096 * 2160;

const PGS_MAGIC_0 = 0x50;
const PGS_MAGIC_1 = 0x47;
const PGS_HEADER_SIZE = 13;
const PGS_PTS_CLOCK = 90_000;
const SD_VIDEO_HEIGHT_MAX = 576;

const SEGMENT_PDS = 0x14;
const SEGMENT_ODS = 0x15;
const SEGMENT_PCS = 0x16;
const SEGMENT_WDS = 0x17;
const SEGMENT_END = 0x80;

const PCS_EPOCH_START = 0x80;
const PCS_PALETTE_UPDATE_FLAG = 0x80;
const PCS_OBJECT_CROPPED_FLAG = 0x40;
const ODS_FLAG_FIRST = 0x80;
const ODS_FLAG_LAST = 0x40;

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
 * @param entryId - Palette index (0..255).
 * @param y - Luma component.
 * @param cr - Red-difference chroma component.
 * @param cb - Blue-difference chroma component.
 * @param alpha - Alpha component (0..255).
 * @param useBt601 - Whether to apply the BT.601 SD color matrix instead of BT.709.
 */
function writePaletteEntry(
    rgba: Uint32Array,
    entryId: number,
    y: number,
    cr: number,
    cb: number,
    alpha: number,
    useBt601: boolean
): void {
    const yAdj = 1.164383 * (y - 16);
    const cbAdj = cb - 128;
    const crAdj = cr - 128;
    const red = clampByte(
        useBt601 ? yAdj + 1.596027 * crAdj : yAdj + 1.792741 * crAdj
    );
    const green = clampByte(
        useBt601
            ? yAdj - 0.391762 * cbAdj - 0.812968 * crAdj
            : yAdj - 0.213249 * cbAdj - 0.532909 * crAdj
    );
    const blue = clampByte(
        useBt601 ? yAdj + 2.017232 * cbAdj : yAdj + 2.112402 * cbAdj
    );

    rgba[entryId] = ((red << 24) | (green << 16) | (blue << 8) | alpha) >>> 0;
}

/**
 * Parse a PGS Palette Definition Segment (0x14) and update the epoch palette cache copy-on-write.
 * @param view - DataView over the PGS stream.
 * @param start - Payload start byte offset.
 * @param end - Payload exclusive end byte offset.
 * @param palettes - Active epoch palette map.
 * @param videoHeight - Active stream vertical resolution for BT.601 vs BT.709 selection.
 */
function parsePdsSegment(
    view: DataView,
    start: number,
    end: number,
    palettes: Map<number, PgsPalette>,
    videoHeight: number
): void {
    if (end - start < 2) {
        return;
    }

    const paletteId = view.getUint8(start);
    const version = view.getUint8(start + 1);
    const previous = palettes.get(paletteId);
    const rgba = previous
        ? new Uint32Array(previous.rgba)
        : new Uint32Array(256);
    const useBt601 = videoHeight > 0 && videoHeight <= SD_VIDEO_HEIGHT_MAX;

    for (let pos = start + 2; pos + 5 <= end; pos += 5) {
        writePaletteEntry(
            rgba,
            view.getUint8(pos),
            view.getUint8(pos + 1),
            view.getUint8(pos + 2),
            view.getUint8(pos + 3),
            view.getUint8(pos + 4),
            useBt601
        );
    }

    palettes.set(
        paletteId,
        Object.freeze({
            id: paletteId,
            rgba,
            version
        })
    );
}

/**
 * Parse a PGS Window Definition Segment (0x17) and record window rectangles in epoch state.
 * @param view - DataView over the PGS stream.
 * @param start - Payload start byte offset.
 * @param end - Payload exclusive end byte offset.
 * @param windows - Active epoch window map.
 */
function parseWdsSegment(
    view: DataView,
    start: number,
    end: number,
    windows: Map<number, PgsWindow>
): void {
    if (end - start < 1) {
        return;
    }

    const windowCount = view.getUint8(start);
    let pos = start + 1;

    for (let index = 0; index < windowCount && pos + 9 <= end; index += 1) {
        const windowId = view.getUint8(pos);

        windows.set(
            windowId,
            Object.freeze({
                height: view.getUint16(pos + 7, false),
                width: view.getUint16(pos + 5, false),
                x: view.getUint16(pos + 1, false),
                y: view.getUint16(pos + 3, false)
            })
        );
        pos += 9;
    }
}

/**
 * Concatenate ordered binary chunks from one or more ODS fragments into a compact buffer.
 * @param chunks - Fragment slices in sequence order.
 * @returns Combined Uint8Array.
 */
function concatChunks(chunks: readonly Uint8Array[]): Uint8Array {
    let totalLength = 0;

    for (const chunk of chunks) {
        totalLength += chunk.byteLength;
    }

    const merged = new Uint8Array(totalLength);
    let offset = 0;

    for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.byteLength;
    }

    return merged;
}

/**
 * Decompress PGS run-length encoded bitmap data into 8-bit palette indices.
 * Rejects dimensions exceeding MAX_PGS_OBJECT_PIXELS to prevent unbounded memory allocations.
 * @param rle - Encoded RLE byte stream.
 * @param width - Object width in pixels.
 * @param height - Object height in pixels.
 * @returns Flat palette-index pixel array of length width * height, or null when dimensions exceed the ceiling.
 */
function decodePgsRle(
    rle: Uint8Array,
    width: number,
    height: number
): Uint8Array | null {
    if (width * height > MAX_PGS_OBJECT_PIXELS) {
        return null;
    }

    const pixels = new Uint8Array(width * height);
    const rleView = new DataView(rle.buffer, rle.byteOffset, rle.byteLength);
    let pos = 0;
    let x = 0;
    let y = 0;

    while (pos < rle.byteLength && y < height) {
        const byte1 = rleView.getUint8(pos);

        pos += 1;

        if (byte1 !== 0) {
            if (x < width) {
                pixels[y * width + x] = byte1;
                x += 1;
            }

            continue;
        }

        if (pos >= rle.byteLength) {
            break;
        }

        const byte2 = rleView.getUint8(pos);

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
            if (pos >= rle.byteLength) {
                break;
            }

            runLength = (runLength << 8) | rleView.getUint8(pos);
            pos += 1;
        }

        let color = 0;

        if (hasColor) {
            if (pos >= rle.byteLength) {
                break;
            }

            color = rleView.getUint8(pos);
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
 * Parse a PGS Object Definition Segment (0x15), retaining compact RLE bytes for lazy decoding.
 * @param bytes - Full PGS stream buffer.
 * @param view - DataView over the PGS stream.
 * @param start - Payload start byte offset.
 * @param end - Payload exclusive end byte offset.
 * @param pendingOds - In-progress multi-fragment object assembly cache.
 * @param objects - Completed epoch RLE object cache.
 */
function parseOdsSegment(
    bytes: Uint8Array,
    view: DataView,
    start: number,
    end: number,
    pendingOds: Map<number, PendingOdsAssembly>,
    objects: Map<number, CachedPgsObject>
): void {
    if (end - start < 4) {
        return;
    }

    const objectId = view.getUint16(start, false);
    const sequenceFlag = view.getUint8(start + 3);
    const isFirst = (sequenceFlag & ODS_FLAG_FIRST) !== 0;
    const isLast = (sequenceFlag & ODS_FLAG_LAST) !== 0;
    let assembly: PendingOdsAssembly | undefined;

    if (isFirst) {
        if (end - start < 11) {
            return;
        }

        const width = view.getUint16(start + 7, false);
        const height = view.getUint16(start + 9, false);

        if (width * height > MAX_PGS_OBJECT_PIXELS) {
            pendingOds.delete(objectId);

            return;
        }

        assembly = {
            chunks: [bytes.subarray(start + 11, end)],
            height,
            width
        };
        pendingOds.set(objectId, assembly);
    } else {
        assembly = pendingOds.get(objectId);

        if (!assembly) {
            return;
        }

        assembly.chunks.push(bytes.subarray(start + 4, end));
    }

    if (isLast) {
        pendingOds.delete(objectId);
        objects.set(objectId, {
            height: assembly.height,
            rleData: concatChunks(assembly.chunks),
            width: assembly.width
        });
    }
}

/**
 * Parse a PGS Presentation Composition Segment (0x16) and reset epoch caches on Epoch Start.
 * Preserves cached RLE objects and windows during palette-only animation updates.
 * @param view - DataView over the PGS stream.
 * @param start - Payload start byte offset.
 * @param end - Payload exclusive end byte offset.
 * @param ptsSec - Presentation timestamp in seconds.
 * @param palettes - Active epoch palette map.
 * @param objects - Active epoch RLE object map.
 * @param pendingOds - Active multi-fragment ODS map.
 * @param windows - Active epoch window map.
 * @returns Parsed PendingPcs or null if the segment is truncated.
 */
function parsePcsSegment(
    view: DataView,
    start: number,
    end: number,
    ptsSec: number,
    palettes: Map<number, PgsPalette>,
    objects: Map<number, CachedPgsObject>,
    pendingOds: Map<number, PendingOdsAssembly>,
    windows: Map<number, PgsWindow>
): PendingPcs | null {
    if (end - start < 11) {
        return null;
    }

    const videoWidth = view.getUint16(start, false);
    const videoHeight = view.getUint16(start + 2, false);
    const compositionState = view.getUint8(start + 7);
    const paletteUpdateOnly =
        (view.getUint8(start + 8) & PCS_PALETTE_UPDATE_FLAG) !== 0;
    const paletteId = view.getUint8(start + 9);
    const objectCount = view.getUint8(start + 10);

    if (compositionState === PCS_EPOCH_START && !paletteUpdateOnly) {
        palettes.clear();
        objects.clear();
        pendingOds.clear();
        windows.clear();
    }

    const compObjects: PgsCompositionObject[] = [];
    let pos = start + 11;

    for (let index = 0; index < objectCount; index += 1) {
        if (pos + 8 > end) {
            break;
        }

        const objectId = view.getUint16(pos, false);
        const windowId = view.getUint8(pos + 2);
        const croppedFlag = view.getUint8(pos + 3);
        const x = view.getUint16(pos + 4, false);
        const y = view.getUint16(pos + 6, false);

        pos += 8;

        let crop: PgsCropRect | null = null;

        if ((croppedFlag & PCS_OBJECT_CROPPED_FLAG) !== 0) {
            if (pos + 8 > end) {
                break;
            }

            crop = Object.freeze({
                height: view.getUint16(pos + 6, false),
                width: view.getUint16(pos + 4, false),
                x: view.getUint16(pos, false),
                y: view.getUint16(pos + 2, false)
            });
            pos += 8;
        }

        compObjects.push(
            Object.freeze({
                crop,
                objectId,
                windowId,
                x,
                y
            })
        );
    }

    return {
        objects: compObjects,
        paletteId,
        paletteUpdateOnly,
        ptsSec,
        videoHeight,
        videoWidth
    };
}

/**
 * Compute clipped source and destination bounds for a PGS cue object after PCS cropping and WDS window clipping.
 * @param cueObject - Compact PgsCueObject metadata.
 * @returns Effective source/destination rectangle or null when completely clipped out.
 */
function resolveObjectBounds(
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

    if (cueObject.window) {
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
 * Decode a single compact PgsCueObject into an RGBA PgsBitmap using the cue palette.
 * @param cueObject - Compact RLE object and placement metadata.
 * @param palette - Active PgsPalette containing 256 packed RGBA entries.
 * @returns Frozen PgsBitmap or null when clipped dimensions are empty.
 */
function decodeCueObjectBitmap(
    cueObject: PgsCueObject,
    palette: PgsPalette
): PgsBitmap | null {
    const bounds = resolveObjectBounds(cueObject);

    if (!bounds) {
        return null;
    }

    const pixels = decodePgsRle(
        cueObject.rleData,
        cueObject.width,
        cueObject.height
    );

    if (!pixels) {
        return null;
    }

    const pixelView = new DataView(
        pixels.buffer,
        pixels.byteOffset,
        pixels.byteLength
    );
    const rgba = new Uint8ClampedArray(bounds.width * bounds.height * 4);
    const rgbaView = new DataView(
        rgba.buffer,
        rgba.byteOffset,
        rgba.byteLength
    );

    for (let row = 0; row < bounds.height; row += 1) {
        const srcRowOffset =
            (bounds.srcY + row) * cueObject.width + bounds.srcX;
        const dstRowOffset = row * bounds.width;

        for (let col = 0; col < bounds.width; col += 1) {
            const paletteIndex = pixelView.getUint8(srcRowOffset + col);
            const packed = Number(palette.rgba[paletteIndex]);

            rgbaView.setUint32((dstRowOffset + col) * 4, packed, false);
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
 * Lazily decode all visible RGBA bitmaps for a PGS cue on demand, applying PCS cropping and WDS clipping.
 * @param cue - Compact PgsCue from parsePgsSup or pre-decoded synthetic PgsCue.
 * @returns Frozen array of decoded PgsBitmap records.
 */
export function decodePgsCueBitmaps(cue: PgsCue): readonly PgsBitmap[] {
    if (cue.bitmaps !== undefined) {
        return cue.bitmaps;
    }

    const bitmaps: PgsBitmap[] = [];

    for (const cueObject of cue.objects) {
        const bitmap = decodeCueObjectBitmap(cueObject, cue.palette);

        if (bitmap) {
            bitmaps.push(bitmap);
        }
    }

    return Object.freeze(bitmaps);
}

/**
 * Finalize a completed PGS display set on END (0x80), closing any open previous cue and storing compact RLE references.
 * @param pendingPcs - Active presentation composition segment for the display set.
 * @param palettes - Active epoch palette map.
 * @param objects - Active epoch RLE object map.
 * @param windows - Active epoch WDS window map.
 * @param lastActiveObjects - Previous active display set's composition objects for palette-only animation updates.
 * @param cues - Mutable list of draft cues accumulated so far.
 * @returns Updated list of active composition objects for subsequent palette-only updates.
 */
function finalizeDisplaySet(
    pendingPcs: PendingPcs,
    palettes: ReadonlyMap<number, PgsPalette>,
    objects: ReadonlyMap<number, CachedPgsObject>,
    windows: ReadonlyMap<number, PgsWindow>,
    lastActiveObjects: readonly PgsCompositionObject[],
    cues: DraftPgsCue[]
): readonly PgsCompositionObject[] {
    const previousCue = cues[cues.length - 1];

    if (previousCue?.endSec === Number.POSITIVE_INFINITY) {
        previousCue.endSec = Math.max(previousCue.startSec, pendingPcs.ptsSec);
    }

    const effectiveCompObjects =
        pendingPcs.objects.length === 0 && pendingPcs.paletteUpdateOnly
            ? lastActiveObjects
            : pendingPcs.objects;

    if (effectiveCompObjects.length === 0) {
        return [];
    }

    const palette = palettes.get(pendingPcs.paletteId);

    if (!palette) {
        return [];
    }

    const cueObjects: PgsCueObject[] = [];

    for (const compObj of effectiveCompObjects) {
        const cachedObject = objects.get(compObj.objectId);

        if (!cachedObject) {
            continue;
        }

        const cueObject: PgsCueObject = Object.freeze({
            cropHeight: compObj.crop?.height ?? 0,
            cropped: compObj.crop !== null,
            cropWidth: compObj.crop?.width ?? 0,
            cropX: compObj.crop?.x ?? 0,
            cropY: compObj.crop?.y ?? 0,
            height: cachedObject.height,
            objectId: compObj.objectId,
            paletteId: pendingPcs.paletteId,
            rleData: cachedObject.rleData,
            width: cachedObject.width,
            window: windows.get(compObj.windowId) ?? null,
            windowId: compObj.windowId,
            x: compObj.x,
            y: compObj.y
        });

        if (resolveObjectBounds(cueObject) !== null) {
            cueObjects.push(cueObject);
        }
    }

    if (cueObjects.length > 0) {
        cues.push({
            endSec: Number.POSITIVE_INFINITY,
            objects: Object.freeze(cueObjects),
            palette,
            paletteUpdateOnly: pendingPcs.paletteUpdateOnly,
            startSec: pendingPcs.ptsSec,
            videoHeight: pendingPcs.videoHeight,
            videoWidth: pendingPcs.videoWidth
        });

        return effectiveCompObjects;
    }

    return [];
}

/**
 * Parse a binary Blu-ray PGS (.sup) subtitle stream into compact, lazy-decoded, time-ordered cues.
 * Resyncs cleanly across corrupted non-PG bytes and caps any unclosed trailing cue duration.
 * @param bytes - Raw PGS (.sup) file contents.
 * @returns Frozen array of compact PgsCue records decoded on demand via decodePgsCueBitmaps.
 */
export function parsePgsSup(bytes: Uint8Array): readonly PgsCue[] {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const palettes = new Map<number, PgsPalette>();
    const objects = new Map<number, CachedPgsObject>();
    const pendingOds = new Map<number, PendingOdsAssembly>();
    const windows = new Map<number, PgsWindow>();
    const cues: DraftPgsCue[] = [];
    let lastActiveObjects: readonly PgsCompositionObject[] = [];
    let pendingPcs: PendingPcs | null = null;
    let currentVideoHeight = 1080;
    let offset = 0;

    while (offset + PGS_HEADER_SIZE <= bytes.byteLength) {
        if (
            view.getUint8(offset) !== PGS_MAGIC_0 ||
            view.getUint8(offset + 1) !== PGS_MAGIC_1
        ) {
            offset += 1;
            continue;
        }

        const pts = view.getUint32(offset + 2, false);
        const ptsSec = pts / PGS_PTS_CLOCK;
        const segmentType = view.getUint8(offset + 10);
        const segmentSize = view.getUint16(offset + 11, false);
        const payloadStart = offset + PGS_HEADER_SIZE;
        const payloadEnd = payloadStart + segmentSize;

        if (payloadEnd > bytes.byteLength) {
            offset += 1;
            continue;
        }

        switch (segmentType) {
            case SEGMENT_PCS: {
                pendingPcs = parsePcsSegment(
                    view,
                    payloadStart,
                    payloadEnd,
                    ptsSec,
                    palettes,
                    objects,
                    pendingOds,
                    windows
                );

                if (pendingPcs) {
                    if (pendingPcs.videoHeight > 0) {
                        currentVideoHeight = pendingPcs.videoHeight;
                    }

                    if (
                        !pendingPcs.paletteUpdateOnly &&
                        view.getUint8(payloadStart + 7) === PCS_EPOCH_START
                    ) {
                        lastActiveObjects = [];
                    }
                }

                break;
            }
            case SEGMENT_WDS: {
                parseWdsSegment(view, payloadStart, payloadEnd, windows);
                break;
            }
            case SEGMENT_PDS: {
                parsePdsSegment(
                    view,
                    payloadStart,
                    payloadEnd,
                    palettes,
                    currentVideoHeight
                );
                break;
            }
            case SEGMENT_ODS: {
                parseOdsSegment(
                    bytes,
                    view,
                    payloadStart,
                    payloadEnd,
                    pendingOds,
                    objects
                );
                break;
            }
            case SEGMENT_END: {
                if (pendingPcs) {
                    lastActiveObjects = finalizeDisplaySet(
                        pendingPcs,
                        palettes,
                        objects,
                        windows,
                        lastActiveObjects,
                        cues
                    );
                    pendingPcs = null;
                }

                break;
            }
            default: {
                break;
            }
        }

        offset = payloadEnd;
    }

    const trailingCue = cues[cues.length - 1];

    if (trailingCue?.endSec === Number.POSITIVE_INFINITY) {
        trailingCue.endSec =
            trailingCue.startSec + DEFAULT_TRAILING_PGS_CUE_DURATION_SEC;
    }

    return Object.freeze(
        cues.map((cue) =>
            Object.freeze({
                endSec: cue.endSec,
                objects: cue.objects,
                palette: cue.palette,
                paletteUpdateOnly: cue.paletteUpdateOnly,
                startSec: cue.startSec,
                videoHeight: cue.videoHeight,
                videoWidth: cue.videoWidth
            })
        )
    );
}

/**
 * Find the index of the active PGS cue at the given playback timestamp using binary search.
 * @param cues - Time-ordered PgsCue list from parsePgsSup.
 * @param timeSec - Current playback position in seconds.
 * @returns Zero-based index of the active PgsCue or -1 when no cue covers timeSec.
 */
export function findActivePgsCueIndex(
    cues: readonly PgsCue[],
    timeSec: number
): number {
    if (cues.length === 0 || !Number.isFinite(timeSec)) {
        return -1;
    }

    let low = 0;
    let high = cues.length - 1;
    let candidateIndex = -1;

    while (low <= high) {
        const mid = (low + high) >>> 1;
        const entry = cues[mid];

        if (entry && entry.startSec <= timeSec) {
            candidateIndex = mid;
            low = mid + 1;
        } else {
            high = mid - 1;
        }
    }

    const candidate = cues[candidateIndex];

    if (candidate && timeSec < candidate.endSec) {
        return candidateIndex;
    }

    return -1;
}

/**
 * Find the active PGS cue at the given playback timestamp using binary search.
 * @param cues - Time-ordered PgsCue list from parsePgsSup.
 * @param timeSec - Current playback position in seconds.
 * @returns Active PgsCue or null when no cue covers timeSec.
 */
export function findActivePgsCue(
    cues: readonly PgsCue[],
    timeSec: number
): PgsCue | null {
    const index = findActivePgsCueIndex(cues, timeSec);

    return cues[index] ?? null;
}
