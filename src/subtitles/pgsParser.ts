import {
    decodePgsCueBitmaps,
    MAX_PGS_CUE_PIXELS,
    MAX_PGS_OBJECT_PIXELS,
    MAX_PGS_ODS_BYTES,
    resolveObjectBounds,
    writePaletteEntry,
    type PgsBitmap,
    type PgsCue,
    type PgsCueObject,
    type PgsPalette,
    type PgsWindow
} from './pgsRle';

export {
    decodePgsCueBitmaps,
    MAX_PGS_CUE_PIXELS,
    MAX_PGS_OBJECT_PIXELS,
    MAX_PGS_ODS_BYTES
};
export type { PgsBitmap, PgsCue, PgsCueObject, PgsPalette, PgsWindow };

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
    totalBytes: number;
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

interface PgsEpochState {
    readonly objects: Map<number, CachedPgsObject>;
    readonly palettes: Map<number, PgsPalette>;
    readonly pendingOds: Map<number, PendingOdsAssembly>;
    readonly windows: Map<number, PgsWindow>;
}

interface PgsParseState {
    readonly cues: DraftPgsCue[];
    currentVideoHeight: number;
    readonly epoch: PgsEpochState;
    lastActiveObjects: readonly PgsCompositionObject[];
    pendingPcs: PendingPcs | null;
}

interface SegmentSlice {
    readonly end: number;
    readonly ptsSec: number;
    readonly segmentType: number;
    readonly start: number;
}

export const DEFAULT_TRAILING_PGS_CUE_DURATION_SEC = 10;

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
    const rgba =
        previous !== undefined
            ? new Uint32Array(previous.rgba)
            : new Uint32Array(256);
    const useBt601 = videoHeight > 0 && videoHeight <= SD_VIDEO_HEIGHT_MAX;

    for (let pos = start + 2; pos + 5 <= end; pos += 5) {
        writePaletteEntry(rgba, {
            alpha: view.getUint8(pos + 4),
            cb: view.getUint8(pos + 3),
            cr: view.getUint8(pos + 2),
            entryId: view.getUint8(pos),
            useBt601,
            y: view.getUint8(pos + 1)
        });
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
 * @param totalLength - Precomputed total byte length across all chunks.
 * @returns Combined Uint8Array.
 */
function concatChunks(
    chunks: readonly Uint8Array[],
    totalLength: number
): Uint8Array {
    const merged = new Uint8Array(totalLength);
    let offset = 0;

    for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.byteLength;
    }

    return merged;
}

/**
 * Parse a PGS Object Definition Segment (0x15), retaining compact RLE bytes with a strict per-object byte cap.
 * @param bytes - Full PGS stream buffer.
 * @param view - DataView over the PGS stream.
 * @param start - Payload start byte offset.
 * @param end - Payload exclusive end byte offset.
 * @param epoch - Active epoch object and pending-ODS caches.
 */
function parseOdsSegment(
    bytes: Uint8Array,
    view: DataView,
    start: number,
    end: number,
    epoch: PgsEpochState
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
            epoch.pendingOds.delete(objectId);

            return;
        }

        const firstChunk = bytes.subarray(start + 11, end);

        assembly = {
            chunks: [firstChunk],
            height,
            totalBytes: firstChunk.byteLength,
            width
        };
        epoch.pendingOds.set(objectId, assembly);
    } else {
        assembly = epoch.pendingOds.get(objectId);

        if (assembly === undefined) {
            return;
        }

        const chunk = bytes.subarray(start + 4, end);

        if (assembly.totalBytes + chunk.byteLength > MAX_PGS_ODS_BYTES) {
            epoch.pendingOds.delete(objectId);

            return;
        }

        assembly.chunks.push(chunk);
        assembly.totalBytes += chunk.byteLength;
    }

    if (isLast) {
        epoch.pendingOds.delete(objectId);
        epoch.objects.set(objectId, {
            height: assembly.height,
            rleData: concatChunks(assembly.chunks, assembly.totalBytes),
            width: assembly.width
        });
    }
}

/**
 * Parse a PGS Presentation Composition Segment (0x16) and reset epoch caches on Epoch Start.
 * Preserves cached RLE objects and windows during palette-only animation updates.
 * @param view - DataView over the PGS stream.
 * @param slice - Active PCS payload slice metadata.
 * @param epoch - Active epoch caches to reset on full Epoch Start.
 * @returns Parsed PendingPcs or null if the segment is truncated.
 */
function parsePcsSegment(
    view: DataView,
    slice: SegmentSlice,
    epoch: PgsEpochState
): PendingPcs | null {
    const { end, ptsSec, start } = slice;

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
        epoch.palettes.clear();
        epoch.objects.clear();
        epoch.pendingOds.clear();
        epoch.windows.clear();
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
 * Resolve visible compact PgsCueObject entries from a display set's composition objects and epoch caches.
 * @param compObjects - Active PCS composition objects.
 * @param paletteId - Active PCS palette identifier.
 * @param epoch - Active epoch object and window caches.
 * @returns Array of visible frozen PgsCueObject records.
 */
function resolveVisibleCueObjects(
    compObjects: readonly PgsCompositionObject[],
    paletteId: number,
    epoch: PgsEpochState
): PgsCueObject[] {
    const cueObjects: PgsCueObject[] = [];

    for (const compObj of compObjects) {
        const cachedObject = epoch.objects.get(compObj.objectId);

        if (cachedObject === undefined) {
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
            paletteId,
            rleData: cachedObject.rleData,
            width: cachedObject.width,
            window: epoch.windows.get(compObj.windowId) ?? null,
            windowId: compObj.windowId,
            x: compObj.x,
            y: compObj.y
        });

        if (resolveObjectBounds(cueObject) !== null) {
            cueObjects.push(cueObject);
        }
    }

    return cueObjects;
}

/**
 * Finalize a completed PGS display set on END (0x80), closing any open previous cue and storing compact RLE references.
 * @param pendingPcs - Active presentation composition segment for the display set.
 * @param state - Mutable PGS parse state holding epoch caches and accumulated draft cues.
 * @returns Updated list of active composition objects for subsequent palette-only updates.
 */
function finalizeDisplaySet(
    pendingPcs: PendingPcs,
    state: PgsParseState
): readonly PgsCompositionObject[] {
    const previousCue = state.cues[state.cues.length - 1];

    if (previousCue?.endSec === Number.POSITIVE_INFINITY) {
        previousCue.endSec = Math.max(previousCue.startSec, pendingPcs.ptsSec);
    }

    const effectiveCompObjects =
        pendingPcs.objects.length === 0 && pendingPcs.paletteUpdateOnly
            ? state.lastActiveObjects
            : pendingPcs.objects;

    if (effectiveCompObjects.length === 0) {
        return [];
    }

    const palette = state.epoch.palettes.get(pendingPcs.paletteId);

    if (palette === undefined) {
        return [];
    }

    const cueObjects = resolveVisibleCueObjects(
        effectiveCompObjects,
        pendingPcs.paletteId,
        state.epoch
    );

    if (cueObjects.length === 0) {
        return [];
    }

    state.cues.push({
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

/**
 * Dispatch a single parsed PGS segment payload into the stream parse state.
 * @param bytes - Full PGS stream buffer.
 * @param view - DataView over the PGS stream.
 * @param slice - Current segment header and payload bounds.
 * @param state - Mutable PGS parse state.
 */
function dispatchPgsSegment(
    bytes: Uint8Array,
    view: DataView,
    slice: SegmentSlice,
    state: PgsParseState
): void {
    switch (slice.segmentType) {
        case SEGMENT_PCS: {
            state.pendingPcs = parsePcsSegment(view, slice, state.epoch);

            if (state.pendingPcs !== null) {
                if (state.pendingPcs.videoHeight > 0) {
                    state.currentVideoHeight = state.pendingPcs.videoHeight;
                }

                if (
                    !state.pendingPcs.paletteUpdateOnly &&
                    view.getUint8(slice.start + 7) === PCS_EPOCH_START
                ) {
                    state.lastActiveObjects = [];
                }
            }

            break;
        }
        case SEGMENT_WDS: {
            parseWdsSegment(view, slice.start, slice.end, state.epoch.windows);
            break;
        }
        case SEGMENT_PDS: {
            parsePdsSegment(
                view,
                slice.start,
                slice.end,
                state.epoch.palettes,
                state.currentVideoHeight
            );
            break;
        }
        case SEGMENT_ODS: {
            parseOdsSegment(bytes, view, slice.start, slice.end, state.epoch);
            break;
        }
        case SEGMENT_END: {
            if (state.pendingPcs !== null) {
                state.lastActiveObjects = finalizeDisplaySet(
                    state.pendingPcs,
                    state
                );
                state.pendingPcs = null;
            }

            break;
        }
        default: {
            break;
        }
    }
}

/**
 * Normalize draft PGS cues into monotonic ascending startSec order and clamp overlapping endSec bounds.
 * Preserves stable order and ensures findActivePgsCueIndex binary search remains sound after non-monotonic PTS resyncs.
 * @param cues - Mutable list of draft PGS cues.
 * @returns Frozen array of immutable PgsCue objects.
 */
function finalizeCueList(cues: DraftPgsCue[]): readonly PgsCue[] {
    const trailingCue = cues[cues.length - 1];

    if (trailingCue?.endSec === Number.POSITIVE_INFINITY) {
        trailingCue.endSec =
            trailingCue.startSec + DEFAULT_TRAILING_PGS_CUE_DURATION_SEC;
    }

    cues.sort((left, right) => left.startSec - right.startSec);

    for (let index = 0; index + 1 < cues.length; index += 1) {
        const current = cues[index];
        const next = cues[index + 1];

        if (
            current !== undefined &&
            next !== undefined &&
            current.endSec > next.startSec
        ) {
            current.endSec = next.startSec;
        }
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
 * Parse a binary Blu-ray PGS (.sup) subtitle stream into compact, lazy-decoded, time-ordered cues.
 * Resyncs cleanly across corrupted non-PG bytes, enforces byte/pixel DoS ceilings, and sorts cues by startSec.
 * @param bytes - Raw PGS (.sup) file contents.
 * @returns Frozen array of compact PgsCue records decoded on demand via decodePgsCueBitmaps.
 */
export function parsePgsSup(bytes: Uint8Array): readonly PgsCue[] {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const state: PgsParseState = {
        cues: [],
        currentVideoHeight: 1080,
        epoch: {
            objects: new Map<number, CachedPgsObject>(),
            palettes: new Map<number, PgsPalette>(),
            pendingOds: new Map<number, PendingOdsAssembly>(),
            windows: new Map<number, PgsWindow>()
        },
        lastActiveObjects: [],
        pendingPcs: null
    };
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
        const segmentType = view.getUint8(offset + 10);
        const segmentSize = view.getUint16(offset + 11, false);
        const start = offset + PGS_HEADER_SIZE;
        const end = start + segmentSize;

        if (end > bytes.byteLength) {
            offset += 1;
            continue;
        }

        dispatchPgsSegment(
            bytes,
            view,
            {
                end,
                ptsSec: pts / PGS_PTS_CLOCK,
                segmentType,
                start
            },
            state
        );
        offset = end;
    }

    return finalizeCueList(state.cues);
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

        if (entry !== undefined && entry.startSec <= timeSec) {
            candidateIndex = mid;
            low = mid + 1;
        } else {
            high = mid - 1;
        }
    }

    const candidate = cues[candidateIndex];

    if (candidate !== undefined && timeSec < candidate.endSec) {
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
