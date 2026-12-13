export interface PgsBitmap {
    readonly height: number;
    readonly rgba: Uint8ClampedArray;
    readonly width: number;
    readonly x: number;
    readonly y: number;
}

export interface PgsCue {
    readonly bitmaps: readonly PgsBitmap[];
    readonly endSec: number;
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
    readonly ptsSec: number;
    readonly videoHeight: number;
    readonly videoWidth: number;
}

interface DecodedPgsObject {
    readonly height: number;
    readonly pixels: Uint8Array;
    readonly width: number;
}

interface PendingOdsAssembly {
    readonly chunks: Uint8Array[];
    readonly height: number;
    readonly width: number;
}

interface DraftPgsCue {
    readonly bitmaps: readonly PgsBitmap[];
    endSec: number;
    readonly startSec: number;
    readonly videoHeight: number;
    readonly videoWidth: number;
}

const PGS_MAGIC_0 = 0x50;
const PGS_MAGIC_1 = 0x47;
const PGS_HEADER_SIZE = 13;
const PGS_PTS_CLOCK = 90_000;

const SEGMENT_PDS = 0x14;
const SEGMENT_ODS = 0x15;
const SEGMENT_PCS = 0x16;
const SEGMENT_WDS = 0x17;
const SEGMENT_END = 0x80;

const PCS_EPOCH_START = 0x80;
const PCS_OBJECT_CROPPED_FLAG = 0x40;
const ODS_FLAG_FIRST = 0x80;
const ODS_FLAG_LAST = 0x40;

/**
 * Convert a single BT.709 limited-range YCbCr palette entry to clamped RGBA in place.
 * @param palette - Target 256-entry RGBA palette buffer.
 * @param entryId - Palette index (0..255).
 * @param y - Luma component.
 * @param cr - Red-difference chroma component.
 * @param cb - Blue-difference chroma component.
 * @param alpha - Alpha component (0..255).
 */
function writePaletteEntry(
    palette: Uint8ClampedArray,
    entryId: number,
    y: number,
    cr: number,
    cb: number,
    alpha: number
): void {
    const base = entryId * 4;
    const yAdj = y - 16;
    const cbAdj = cb - 128;
    const crAdj = cr - 128;

    palette[base] = Math.round(1.164383 * yAdj + 1.792741 * crAdj);
    palette[base + 1] = Math.round(
        1.164383 * yAdj - 0.213249 * cbAdj - 0.532909 * crAdj
    );
    palette[base + 2] = Math.round(1.164383 * yAdj + 2.112402 * cbAdj);
    palette[base + 3] = alpha;
}

/**
 * Parse a PGS Palette Definition Segment (0x14) and update the epoch palette cache.
 * @param view - DataView over the PGS stream.
 * @param start - Payload start byte offset.
 * @param end - Payload exclusive end byte offset.
 * @param palettes - Active epoch palette map.
 */
function parsePdsSegment(
    view: DataView,
    start: number,
    end: number,
    palettes: Map<number, Uint8ClampedArray>
): void {
    if (end - start < 2) {
        return;
    }

    const paletteId = view.getUint8(start);
    const palette = palettes.get(paletteId) ?? new Uint8ClampedArray(256 * 4);

    palettes.set(paletteId, palette);

    for (let pos = start + 2; pos + 5 <= end; pos += 5) {
        writePaletteEntry(
            palette,
            view.getUint8(pos),
            view.getUint8(pos + 1),
            view.getUint8(pos + 2),
            view.getUint8(pos + 3),
            view.getUint8(pos + 4)
        );
    }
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
    windows: Map<number, PgsCropRect>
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
 * Concatenate ordered binary chunks from one or more ODS fragments into a contiguous buffer.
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
 * @param rle - Encoded RLE byte stream.
 * @param width - Object width in pixels.
 * @param height - Object height in pixels.
 * @returns Flat palette-index pixel array of length width * height.
 */
function decodePgsRle(
    rle: Uint8Array,
    width: number,
    height: number
): Uint8Array {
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
 * Parse a PGS Object Definition Segment (0x15), assembling single or multi-fragment objects.
 * @param bytes - Full PGS stream buffer.
 * @param view - DataView over the PGS stream.
 * @param start - Payload start byte offset.
 * @param end - Payload exclusive end byte offset.
 * @param pendingOds - In-progress multi-fragment object assembly cache.
 * @param objects - Completed epoch object bitmap cache.
 */
function parseOdsSegment(
    bytes: Uint8Array,
    view: DataView,
    start: number,
    end: number,
    pendingOds: Map<number, PendingOdsAssembly>,
    objects: Map<number, DecodedPgsObject>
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

        const rle = concatChunks(assembly.chunks);
        const pixels = decodePgsRle(rle, assembly.width, assembly.height);

        objects.set(objectId, {
            height: assembly.height,
            pixels,
            width: assembly.width
        });
    }
}

/**
 * Parse a PGS Presentation Composition Segment (0x16) and reset epoch caches on Epoch Start.
 * @param view - DataView over the PGS stream.
 * @param start - Payload start byte offset.
 * @param end - Payload exclusive end byte offset.
 * @param ptsSec - Presentation timestamp in seconds.
 * @param palettes - Active epoch palette map.
 * @param objects - Active epoch decoded object map.
 * @param pendingOds - Active multi-fragment ODS map.
 * @param windows - Active epoch window map.
 * @returns Parsed PendingPcs or null if the segment is truncated.
 */
function parsePcsSegment(
    view: DataView,
    start: number,
    end: number,
    ptsSec: number,
    palettes: Map<number, Uint8ClampedArray>,
    objects: Map<number, DecodedPgsObject>,
    pendingOds: Map<number, PendingOdsAssembly>,
    windows: Map<number, PgsCropRect>
): PendingPcs | null {
    if (end - start < 11) {
        return null;
    }

    const videoWidth = view.getUint16(start, false);
    const videoHeight = view.getUint16(start + 2, false);
    const compositionState = view.getUint8(start + 7);
    const paletteId = view.getUint8(start + 9);
    const objectCount = view.getUint8(start + 10);

    if (compositionState === PCS_EPOCH_START) {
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
        ptsSec,
        videoHeight,
        videoWidth
    };
}

/**
 * Materialize an RGBA PgsBitmap for a composition object using the active palette and optional crop.
 * @param obj - Decoded indexed bitmap object.
 * @param palette - Active 256-entry RGBA palette.
 * @param compObj - Composition placement and crop specification.
 * @returns Frozen PgsBitmap or null if resulting dimensions are empty.
 */
function buildBitmap(
    obj: DecodedPgsObject,
    palette: Uint8ClampedArray,
    compObj: PgsCompositionObject
): PgsBitmap | null {
    const srcX = compObj.crop ? Math.min(compObj.crop.x, obj.width) : 0;
    const srcY = compObj.crop ? Math.min(compObj.crop.y, obj.height) : 0;
    const bmpWidth = compObj.crop
        ? Math.min(compObj.crop.width, obj.width - srcX)
        : obj.width;
    const bmpHeight = compObj.crop
        ? Math.min(compObj.crop.height, obj.height - srcY)
        : obj.height;

    if (bmpWidth <= 0 || bmpHeight <= 0) {
        return null;
    }

    const rgba = new Uint8ClampedArray(bmpWidth * bmpHeight * 4);
    const pixelView = new DataView(
        obj.pixels.buffer,
        obj.pixels.byteOffset,
        obj.pixels.byteLength
    );
    const paletteView = new DataView(
        palette.buffer,
        palette.byteOffset,
        palette.byteLength
    );
    const rgbaView = new DataView(
        rgba.buffer,
        rgba.byteOffset,
        rgba.byteLength
    );

    for (let row = 0; row < bmpHeight; row += 1) {
        const srcRowOffset = (srcY + row) * obj.width + srcX;
        const dstRowOffset = row * bmpWidth;

        for (let col = 0; col < bmpWidth; col += 1) {
            const paletteIndex = pixelView.getUint8(srcRowOffset + col);

            rgbaView.setUint32(
                (dstRowOffset + col) * 4,
                paletteView.getUint32(paletteIndex * 4, false),
                false
            );
        }
    }

    return Object.freeze({
        height: bmpHeight,
        rgba,
        width: bmpWidth,
        x: compObj.x,
        y: compObj.y
    });
}

/**
 * Finalize a completed PGS display set on END (0x80), closing any open previous cue.
 * @param pendingPcs - Active presentation composition segment for the display set.
 * @param palettes - Active epoch palette map.
 * @param objects - Active epoch decoded object map.
 * @param cues - Mutable list of draft cues accumulated so far.
 */
function finalizeDisplaySet(
    pendingPcs: PendingPcs,
    palettes: ReadonlyMap<number, Uint8ClampedArray>,
    objects: ReadonlyMap<number, DecodedPgsObject>,
    cues: DraftPgsCue[]
): void {
    const previousCue = cues[cues.length - 1];

    if (previousCue?.endSec === Number.POSITIVE_INFINITY) {
        previousCue.endSec = Math.max(previousCue.startSec, pendingPcs.ptsSec);
    }

    if (pendingPcs.objects.length === 0) {
        return;
    }

    const palette = palettes.get(pendingPcs.paletteId);

    if (!palette) {
        return;
    }

    const bitmaps: PgsBitmap[] = [];

    for (const compObj of pendingPcs.objects) {
        const obj = objects.get(compObj.objectId);

        if (!obj) {
            continue;
        }

        const bitmap = buildBitmap(obj, palette, compObj);

        if (bitmap) {
            bitmaps.push(bitmap);
        }
    }

    if (bitmaps.length > 0) {
        cues.push({
            bitmaps: Object.freeze(bitmaps),
            endSec: Number.POSITIVE_INFINITY,
            startSec: pendingPcs.ptsSec,
            videoHeight: pendingPcs.videoHeight,
            videoWidth: pendingPcs.videoWidth
        });
    }
}

/**
 * Parse a binary Blu-ray PGS (.sup) subtitle stream into immutable, time-ordered RGBA cues.
 * Stops safely without throwing on truncated or malformed packets.
 * @param bytes - Raw PGS (.sup) file contents.
 * @returns Frozen array of PgsCue records.
 */
export function parsePgsSup(bytes: Uint8Array): readonly PgsCue[] {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const palettes = new Map<number, Uint8ClampedArray>();
    const objects = new Map<number, DecodedPgsObject>();
    const pendingOds = new Map<number, PendingOdsAssembly>();
    const windows = new Map<number, PgsCropRect>();
    const cues: DraftPgsCue[] = [];
    let pendingPcs: PendingPcs | null = null;
    let offset = 0;

    while (offset + PGS_HEADER_SIZE <= bytes.byteLength) {
        if (
            view.getUint8(offset) !== PGS_MAGIC_0 ||
            view.getUint8(offset + 1) !== PGS_MAGIC_1
        ) {
            break;
        }

        const pts = view.getUint32(offset + 2, false);
        const ptsSec = pts / PGS_PTS_CLOCK;
        const segmentType = view.getUint8(offset + 10);
        const segmentSize = view.getUint16(offset + 11, false);
        const payloadStart = offset + PGS_HEADER_SIZE;
        const payloadEnd = payloadStart + segmentSize;

        if (payloadEnd > bytes.byteLength) {
            break;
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
                break;
            }
            case SEGMENT_WDS: {
                parseWdsSegment(view, payloadStart, payloadEnd, windows);
                break;
            }
            case SEGMENT_PDS: {
                parsePdsSegment(view, payloadStart, payloadEnd, palettes);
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
                    finalizeDisplaySet(pendingPcs, palettes, objects, cues);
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

    return Object.freeze(
        cues.map((cue) =>
            Object.freeze({
                bitmaps: cue.bitmaps,
                endSec: cue.endSec,
                startSec: cue.startSec,
                videoHeight: cue.videoHeight,
                videoWidth: cue.videoWidth
            })
        )
    );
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
    if (cues.length === 0 || !Number.isFinite(timeSec)) {
        return null;
    }

    let low = 0;
    let high = cues.length - 1;
    let candidate: PgsCue | null = null;

    while (low <= high) {
        const mid = (low + high) >>> 1;
        const entry = cues[mid];

        if (entry && entry.startSec <= timeSec) {
            candidate = entry;
            low = mid + 1;
        } else {
            high = mid - 1;
        }
    }

    if (candidate && timeSec < candidate.endSec) {
        return candidate;
    }

    return null;
}
