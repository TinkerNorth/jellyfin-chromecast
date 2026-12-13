import { describe, expect, test } from 'vitest';
import { findActivePgsCue, parsePgsSup } from '../pgsParser';

const SEG_PDS = 0x14;
const SEG_ODS = 0x15;
const SEG_PCS = 0x16;
const SEG_WDS = 0x17;
const SEG_END = 0x80;

interface PcsObjectInput {
    readonly crop?: Readonly<{
        height: number;
        width: number;
        x: number;
        y: number;
    }>;
    readonly objectId: number;
    readonly windowId?: number;
    readonly x: number;
    readonly y: number;
}

/**
 * Push a 16-bit big-endian unsigned integer into a byte array.
 * @param out - Target byte array.
 * @param value - 16-bit unsigned value.
 */
function pushUint16(out: number[], value: number): void {
    out.push((value >>> 8) & 0xff, value & 0xff);
}

/**
 * Push a 24-bit big-endian unsigned integer into a byte array.
 * @param out - Target byte array.
 * @param value - 24-bit unsigned value.
 */
function pushUint24(out: number[], value: number): void {
    out.push((value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff);
}

/**
 * Build a complete PGS packet with PG magic, 90 kHz PTS, DTS=0, type, size, and payload.
 * @param ptsSec - Presentation timestamp in seconds.
 * @param segmentType - PGS segment identifier byte.
 * @param payload - Raw segment payload bytes.
 * @returns Encoded PGS packet buffer.
 */
function buildPgsPacket(
    ptsSec: number,
    segmentType: number,
    payload: readonly number[]
): Uint8Array {
    const packet = new Uint8Array(13 + payload.length);
    const view = new DataView(packet.buffer);
    const pts = Math.round(ptsSec * 90_000);

    packet[0] = 0x50;
    packet[1] = 0x47;
    view.setUint32(2, pts, false);
    view.setUint32(6, 0, false);
    packet[10] = segmentType;
    view.setUint16(11, payload.length, false);
    packet.set(payload, 13);

    return packet;
}

/**
 * Concatenate multiple Uint8Array buffers into a single contiguous Uint8Array.
 * @param buffers - Buffers to join in order.
 * @returns Combined Uint8Array.
 */
function concatBuffers(buffers: readonly Uint8Array[]): Uint8Array {
    let total = 0;

    for (const buf of buffers) {
        total += buf.byteLength;
    }

    const merged = new Uint8Array(total);
    let offset = 0;

    for (const buf of buffers) {
        merged.set(buf, offset);
        offset += buf.byteLength;
    }

    return merged;
}

/**
 * Build a Presentation Composition Segment (0x16) payload.
 * @param options - Composition parameters and object placements.
 * @returns Encoded PCS payload byte array.
 */
function buildPcsPayload(
    options: Readonly<{
        objects: readonly PcsObjectInput[];
        paletteId?: number;
        state?: number;
        videoHeight?: number;
        videoWidth?: number;
    }>
): number[] {
    const out: number[] = [];

    pushUint16(out, options.videoWidth ?? 1920);
    pushUint16(out, options.videoHeight ?? 1080);
    out.push(0x10);
    pushUint16(out, 1);
    out.push(options.state ?? 0x80);
    out.push(0x00);
    out.push(options.paletteId ?? 0);
    out.push(options.objects.length);

    for (const obj of options.objects) {
        pushUint16(out, obj.objectId);
        out.push(obj.windowId ?? 0);
        out.push(obj.crop ? 0x40 : 0x00);
        pushUint16(out, obj.x);
        pushUint16(out, obj.y);

        if (obj.crop) {
            pushUint16(out, obj.crop.x);
            pushUint16(out, obj.crop.y);
            pushUint16(out, obj.crop.width);
            pushUint16(out, obj.crop.height);
        }
    }

    return out;
}

/**
 * Build a Window Definition Segment (0x17) payload.
 * @param windows - List of window rectangles.
 * @returns Encoded WDS payload byte array.
 */
function buildWdsPayload(
    windows: readonly Readonly<{
        height: number;
        id: number;
        width: number;
        x: number;
        y: number;
    }>[]
): number[] {
    const out: number[] = [windows.length];

    for (const win of windows) {
        out.push(win.id);
        pushUint16(out, win.x);
        pushUint16(out, win.y);
        pushUint16(out, win.width);
        pushUint16(out, win.height);
    }

    return out;
}

/**
 * Build a Palette Definition Segment (0x14) payload.
 * @param paletteId - Palette ID byte.
 * @param entries - Tuple entries of [id, Y, Cr, Cb, Alpha].
 * @returns Encoded PDS payload byte array.
 */
function buildPdsPayload(
    paletteId: number,
    entries: readonly (readonly [number, number, number, number, number])[]
): number[] {
    const out: number[] = [paletteId, 0];

    for (const [id, y, cr, cb, alpha] of entries) {
        out.push(id, y, cr, cb, alpha);
    }

    return out;
}

/**
 * Build the first or single-fragment Object Definition Segment (0x15) payload.
 * @param objectId - Object ID.
 * @param sequenceFlag - Sequence flag byte (0xC0 single, 0x80 first).
 * @param width - Object width in pixels.
 * @param height - Object height in pixels.
 * @param rleBytes - Initial RLE chunk bytes.
 * @param totalRleBytes - Total RLE byte length across all fragments.
 * @returns Encoded ODS payload byte array.
 */
function buildOdsFirstPayload(
    objectId: number,
    sequenceFlag: number,
    width: number,
    height: number,
    rleBytes: readonly number[],
    totalRleBytes = rleBytes.length
): number[] {
    const out: number[] = [];

    pushUint16(out, objectId);
    out.push(0, sequenceFlag);
    pushUint24(out, totalRleBytes + 4);
    pushUint16(out, width);
    pushUint16(out, height);
    out.push(...rleBytes);

    return out;
}

/**
 * Build a continuation (0x00) or last-fragment (0x40) ODS payload.
 * @param objectId - Object ID.
 * @param sequenceFlag - Sequence flag byte (0x00 continuation, 0x40 last).
 * @param rleBytes - RLE chunk bytes.
 * @returns Encoded ODS payload byte array.
 */
function buildOdsContinuationPayload(
    objectId: number,
    sequenceFlag: number,
    rleBytes: readonly number[]
): number[] {
    const out: number[] = [];

    pushUint16(out, objectId);
    out.push(0, sequenceFlag);
    out.push(...rleBytes);

    return out;
}

describe('parsePgsSup', () => {
    test('parses Epoch Start display set with BT.709 YCbCr palette conversion, WDS, and empty clear display set', () => {
        const stream = concatBuffers([
            buildPgsPacket(
                1.5,
                SEG_PCS,
                buildPcsPayload({
                    objects: [{ objectId: 1, x: 100, y: 900 }],
                    paletteId: 0,
                    state: 0x80,
                    videoHeight: 1080,
                    videoWidth: 1920
                })
            ),
            buildPgsPacket(
                1.5,
                SEG_WDS,
                buildWdsPayload([
                    { height: 2, id: 0, width: 6, x: 100, y: 900 }
                ])
            ),
            buildPgsPacket(
                1.5,
                SEG_PDS,
                buildPdsPayload(0, [
                    [1, 16, 128, 128, 255],
                    [2, 235, 128, 128, 255],
                    [3, 63, 240, 102, 200],
                    [4, 173, 26, 42, 255],
                    [5, 32, 118, 240, 128],
                    [6, 255, 255, 255, 255]
                ])
            ),
            buildPgsPacket(
                1.5,
                SEG_ODS,
                buildOdsFirstPayload(
                    1,
                    0xc0,
                    6,
                    1,
                    [1, 2, 3, 4, 5, 6, 0x00, 0x00]
                )
            ),
            buildPgsPacket(1.5, SEG_END, []),
            buildPgsPacket(
                4.25,
                SEG_PCS,
                buildPcsPayload({
                    objects: [],
                    paletteId: 0,
                    state: 0x00
                })
            ),
            buildPgsPacket(4.25, SEG_END, [])
        ]);

        const cues = parsePgsSup(stream);

        expect(Object.isFrozen(cues)).toBe(true);
        expect(cues).toHaveLength(1);

        const cue = cues[0];

        expect(cue).toBeDefined();
        expect(Object.isFrozen(cue)).toBe(true);
        expect(cue?.startSec).toBeCloseTo(1.5, 5);
        expect(cue?.endSec).toBeCloseTo(4.25, 5);
        expect(cue?.videoWidth).toBe(1920);
        expect(cue?.videoHeight).toBe(1080);
        expect(cue?.bitmaps).toHaveLength(1);

        const bitmap = cue?.bitmaps[0];

        expect(Object.isFrozen(bitmap)).toBe(true);
        expect(bitmap?.x).toBe(100);
        expect(bitmap?.y).toBe(900);
        expect(bitmap?.width).toBe(6);
        expect(bitmap?.height).toBe(1);

        const rgba = Array.from(bitmap?.rgba ?? []);

        // Index 1: Black (0, 0, 0, 255)
        expect(rgba.slice(0, 4)).toEqual([0, 0, 0, 255]);
        // Index 2: White (255, 255, 255, 255)
        expect(rgba.slice(4, 8)).toEqual([255, 255, 255, 255]);
        // Index 3: Red (~255, ~1, 0, 200)
        expect(rgba[8]).toBe(255);
        expect(rgba[9]).toBeLessThanOrEqual(2);
        expect(rgba[10]).toBe(0);
        expect(rgba[11]).toBe(200);
        // Index 4: Green (0, 255, ~1, 255)
        expect(rgba[12]).toBe(0);
        expect(rgba[13]).toBe(255);
        expect(rgba[14]).toBeLessThanOrEqual(2);
        expect(rgba[15]).toBe(255);
        // Index 5: Blue (~1, 0, 255, 128)
        expect(rgba[16]).toBeLessThanOrEqual(2);
        expect(rgba[17]).toBe(0);
        expect(rgba[18]).toBe(255);
        expect(rgba[19]).toBe(128);
        // Index 6: Clamped overflow stays within 0..255
        expect(rgba[20]).toBe(255);
        expect(rgba[22]).toBe(255);
        expect(rgba[23]).toBe(255);
    });

    test('decompresses all PGS RLE opcodes including short/long zero and color runs, single pixels, and EOL', () => {
        // Row 0 (width 300):
        // - 1 single pixel (color 1) at x=0
        // - short zero run of 3 pixels: [0x00, 0x03] -> x=1..3 transparent
        // - short color run of 4 pixels of color 2: [0x00, 0x84, 0x02] -> x=4..7
        // - long zero run of 128 pixels: [0x00, 0x40, 0x80] -> x=8..135 transparent
        // - long color run of 164 pixels of color 1: [0x00, 0xC0, 0xA4, 0x01] -> x=136..299
        // - extra single pixel beyond width (color 2) clipped cleanly
        // - EOL: [0x00, 0x00]
        // Row 1 (width 300):
        // - long zero run of 299: [0x00, 0x41, 0x2B]
        // - single pixel color 2 at x=299
        // - extra short color run overflowing end of row (count=0): [0x00, 0x83, 0x01]
        // - EOL: [0x00, 0x00]
        const rleBytes = [
            0x01, 0x00, 0x03, 0x00, 0x84, 0x02, 0x00, 0x40, 0x80, 0x00, 0xc0,
            0xa4, 0x01, 0x02, 0x00, 0x00, 0x00, 0x41, 0x2b, 0x02, 0x00, 0x83,
            0x01, 0x00, 0x00
        ];

        const stream = concatBuffers([
            buildPgsPacket(
                2.0,
                SEG_PCS,
                buildPcsPayload({
                    objects: [{ objectId: 10, x: 0, y: 0 }]
                })
            ),
            buildPgsPacket(
                2.0,
                SEG_PDS,
                buildPdsPayload(0, [
                    [1, 235, 128, 128, 255],
                    [2, 16, 128, 128, 255]
                ])
            ),
            buildPgsPacket(
                2.0,
                SEG_ODS,
                buildOdsFirstPayload(10, 0xc0, 300, 2, rleBytes)
            ),
            buildPgsPacket(2.0, SEG_END, [])
        ]);

        const cues = parsePgsSup(stream);
        const bitmap = cues[0]?.bitmaps[0];

        expect(bitmap?.width).toBe(300);
        expect(bitmap?.height).toBe(2);

        const rgba = bitmap?.rgba ?? new Uint8ClampedArray();

        // Row 0 checks
        expect(Array.from(rgba.slice(0, 4))).toEqual([255, 255, 255, 255]);
        expect(Array.from(rgba.slice(4, 8))).toEqual([0, 0, 0, 0]);
        expect(Array.from(rgba.slice(16, 20))).toEqual([0, 0, 0, 255]);
        expect(Array.from(rgba.slice(32, 36))).toEqual([0, 0, 0, 0]);
        expect(Array.from(rgba.slice(136 * 4, 136 * 4 + 4))).toEqual([
            255, 255, 255, 255
        ]);
        expect(Array.from(rgba.slice(299 * 4, 299 * 4 + 4))).toEqual([
            255, 255, 255, 255
        ]);

        // Row 1 checks: x=0..298 transparent, x=299 black
        expect(Array.from(rgba.slice(300 * 4, 300 * 4 + 4))).toEqual([
            0, 0, 0, 0
        ]);
        expect(Array.from(rgba.slice(599 * 4, 599 * 4 + 4))).toEqual([
            0, 0, 0, 255
        ]);
    });

    test('reassembles multi-fragment ODS packets (first, continuation, last) and ignores orphan fragments', () => {
        const chunk1 = [0x01, 0x02];
        const chunk2 = [0x00, 0x00];
        const chunk3 = [0x02, 0x01, 0x00, 0x00];

        const stream = concatBuffers([
            buildPgsPacket(
                3.0,
                SEG_PCS,
                buildPcsPayload({
                    objects: [{ objectId: 7, x: 10, y: 20 }]
                })
            ),
            buildPgsPacket(
                3.0,
                SEG_PDS,
                buildPdsPayload(0, [
                    [1, 235, 128, 128, 255],
                    [2, 16, 128, 128, 255]
                ])
            ),
            // Orphan continuation and last fragments for unknown objectId 99
            buildPgsPacket(
                3.0,
                SEG_ODS,
                buildOdsContinuationPayload(99, 0x00, [0x01])
            ),
            buildPgsPacket(
                3.0,
                SEG_ODS,
                buildOdsContinuationPayload(99, 0x40, [0x01])
            ),
            // Valid 3-fragment object 7
            buildPgsPacket(
                3.0,
                SEG_ODS,
                buildOdsFirstPayload(
                    7,
                    0x80,
                    2,
                    2,
                    chunk1,
                    chunk1.length + chunk2.length + chunk3.length
                )
            ),
            buildPgsPacket(
                3.0,
                SEG_ODS,
                buildOdsContinuationPayload(7, 0x00, chunk2)
            ),
            buildPgsPacket(
                3.0,
                SEG_ODS,
                buildOdsContinuationPayload(7, 0x40, chunk3)
            ),
            buildPgsPacket(3.0, SEG_END, [])
        ]);

        const cues = parsePgsSup(stream);
        const bitmap = cues[0]?.bitmaps[0];

        expect(bitmap?.width).toBe(2);
        expect(bitmap?.height).toBe(2);
        expect(Array.from(bitmap?.rgba ?? [])).toEqual([
            255, 255, 255, 255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255, 255
        ]);
    });

    test('applies PCS object cropping and ignores empty/out-of-bounds crop rectangles', () => {
        // 4x2 object:
        // row 0: 1, 2, 1, 2
        // row 1: 2, 1, 2, 1
        const rle = [1, 2, 1, 2, 0, 0, 2, 1, 2, 1, 0, 0];

        const stream = concatBuffers([
            buildPgsPacket(
                5.0,
                SEG_PCS,
                buildPcsPayload({
                    objects: [
                        {
                            crop: { height: 2, width: 2, x: 1, y: 0 },
                            objectId: 1,
                            x: 50,
                            y: 60
                        },
                        {
                            crop: { height: 2, width: 2, x: 10, y: 10 },
                            objectId: 1,
                            x: 80,
                            y: 90
                        }
                    ]
                })
            ),
            buildPgsPacket(
                5.0,
                SEG_PDS,
                buildPdsPayload(0, [
                    [1, 235, 128, 128, 255],
                    [2, 16, 128, 128, 255]
                ])
            ),
            buildPgsPacket(
                5.0,
                SEG_ODS,
                buildOdsFirstPayload(1, 0xc0, 4, 2, rle)
            ),
            buildPgsPacket(5.0, SEG_END, [])
        ]);

        const cues = parsePgsSup(stream);

        expect(cues).toHaveLength(1);
        expect(cues[0]?.bitmaps).toHaveLength(1);

        const cropped = cues[0]?.bitmaps[0];

        expect(cropped?.x).toBe(50);
        expect(cropped?.y).toBe(60);
        expect(cropped?.width).toBe(2);
        expect(cropped?.height).toBe(2);
        // Sub-rect (x=1..2, y=0..1): row 0 = [2, 1], row 1 = [1, 2]
        expect(Array.from(cropped?.rgba ?? [])).toEqual([
            0, 0, 0, 255, 255, 255, 255, 255, 255, 255, 255, 255, 0, 0, 0, 255
        ]);
    });

    test('preserves caches on Acquisition/Normal states, updates palettes incrementally, and clears caches on Epoch Start', () => {
        const stream = concatBuffers([
            // Cue 1 (Epoch Start at 1.0s): defines palette 0 entry 1 (white) and object 1
            buildPgsPacket(
                1.0,
                SEG_PCS,
                buildPcsPayload({
                    objects: [{ objectId: 1, x: 0, y: 0 }],
                    paletteId: 0,
                    state: 0x80
                })
            ),
            buildPgsPacket(
                1.0,
                SEG_PDS,
                buildPdsPayload(0, [[1, 235, 128, 128, 255]])
            ),
            buildPgsPacket(
                1.0,
                SEG_ODS,
                buildOdsFirstPayload(1, 0xc0, 1, 1, [1, 0, 0])
            ),
            buildPgsPacket(1.0, SEG_END, []),

            // Cue 2 (Acquisition Point 0x40 at 2.0s): reuses object 1 and updates palette 0 entry 1 to black
            buildPgsPacket(
                2.0,
                SEG_PCS,
                buildPcsPayload({
                    objects: [{ objectId: 1, x: 5, y: 5 }],
                    paletteId: 0,
                    state: 0x40
                })
            ),
            buildPgsPacket(
                2.0,
                SEG_PDS,
                buildPdsPayload(0, [[1, 16, 128, 128, 255]])
            ),
            buildPgsPacket(2.0, SEG_END, []),

            // Cue 3 (Epoch Start 0x80 at 3.0s): clears caches, references old object 1 (missing) + missing palette
            buildPgsPacket(
                3.0,
                SEG_PCS,
                buildPcsPayload({
                    objects: [{ objectId: 1, x: 0, y: 0 }],
                    paletteId: 0,
                    state: 0x80
                })
            ),
            buildPgsPacket(3.0, SEG_END, []),

            // Cue 4 (Normal at 4.0s): defines palette 0, references missing object 999 -> emits no cue
            buildPgsPacket(
                4.0,
                SEG_PCS,
                buildPcsPayload({
                    objects: [{ objectId: 999, x: 0, y: 0 }],
                    paletteId: 0,
                    state: 0x00
                })
            ),
            buildPgsPacket(
                4.0,
                SEG_PDS,
                buildPdsPayload(0, [[1, 235, 128, 128, 255]])
            ),
            buildPgsPacket(4.0, SEG_END, [])
        ]);

        const cues = parsePgsSup(stream);

        expect(cues).toHaveLength(2);
        expect(cues[0]?.startSec).toBeCloseTo(1.0, 5);
        expect(cues[0]?.endSec).toBeCloseTo(2.0, 5);
        expect(Array.from(cues[0]?.bitmaps[0]?.rgba ?? [])).toEqual([
            255, 255, 255, 255
        ]);

        expect(cues[1]?.startSec).toBeCloseTo(2.0, 5);
        expect(cues[1]?.endSec).toBeCloseTo(3.0, 5);
        expect(Array.from(cues[1]?.bitmaps[0]?.rgba ?? [])).toEqual([
            0, 0, 0, 255
        ]);
    });

    test('handles truncated headers, invalid magic, truncated payloads, unknown segments, and truncated RLE safely', () => {
        // Empty input
        expect(parsePgsSup(new Uint8Array(0))).toEqual([]);

        // Truncated header (< 13 bytes)
        expect(parsePgsSup(new Uint8Array([0x50, 0x47, 0x00]))).toEqual([]);

        // Invalid first and second magic bytes
        expect(parsePgsSup(new Uint8Array(13))).toEqual([]);

        const badSecondMagic = new Uint8Array(13);

        badSecondMagic[0] = 0x50;
        badSecondMagic[1] = 0x00;
        expect(parsePgsSup(badSecondMagic)).toEqual([]);

        // Valid cue followed by various malformed/truncated segments and finally a truncated payload
        const truncatedPcsEntry = buildPcsPayload({
            objects: [{ objectId: 1, x: 0, y: 0 }]
        }).slice(0, 15);
        const truncatedPcsCrop = buildPcsPayload({
            objects: [
                {
                    crop: { height: 2, width: 2, x: 0, y: 0 },
                    objectId: 1,
                    x: 0,
                    y: 0
                }
            ]
        }).slice(0, 22);

        const truncatedTail = buildPgsPacket(9.0, SEG_END, [1, 2, 3]).slice(
            0,
            14
        );

        const stream = concatBuffers([
            // Standalone END without PCS
            buildPgsPacket(0.1, SEG_END, []),
            // Unknown segment type 0x99
            buildPgsPacket(0.2, 0x99, [0x01, 0x02]),
            // Truncated PCS (<11), WDS (<1), PDS (<2), ODS (<4), ODS first (<11)
            buildPgsPacket(0.3, SEG_PCS, [0x01, 0x02]),
            buildPgsPacket(0.3, SEG_WDS, []),
            buildPgsPacket(0.3, SEG_PDS, [0x00]),
            buildPgsPacket(0.3, SEG_ODS, [0x00, 0x01]),
            buildPgsPacket(0.3, SEG_ODS, [0x00, 0x01, 0x00, 0xc0, 0x00]),
            // Truncated PCS object entry & truncated PCS crop entry
            buildPgsPacket(0.4, SEG_PCS, truncatedPcsEntry),
            buildPgsPacket(0.4, SEG_END, []),
            buildPgsPacket(0.5, SEG_PCS, truncatedPcsCrop),
            buildPgsPacket(0.5, SEG_END, []),
            // Truncated RLE sequences: trailing 0x00, truncated long run, truncated color run
            buildPgsPacket(
                1.0,
                SEG_PCS,
                buildPcsPayload({
                    objects: [
                        { objectId: 1, x: 0, y: 0 },
                        { objectId: 2, x: 0, y: 0 },
                        { objectId: 3, x: 0, y: 0 }
                    ]
                })
            ),
            buildPgsPacket(
                1.0,
                SEG_PDS,
                buildPdsPayload(0, [[1, 235, 128, 128, 255]])
            ),
            buildPgsPacket(
                1.0,
                SEG_ODS,
                buildOdsFirstPayload(1, 0xc0, 2, 1, [0x01, 0x00])
            ),
            buildPgsPacket(
                1.0,
                SEG_ODS,
                buildOdsFirstPayload(2, 0xc0, 2, 1, [0x00, 0x41])
            ),
            buildPgsPacket(
                1.0,
                SEG_ODS,
                buildOdsFirstPayload(3, 0xc0, 2, 1, [0x00, 0x85])
            ),
            buildPgsPacket(1.0, SEG_END, []),
            // Packet claiming more bytes than remain
            truncatedTail
        ]);

        const cues = parsePgsSup(stream);

        expect(cues).toHaveLength(1);
        expect(cues[0]?.bitmaps).toHaveLength(3);
        expect(cues[0]?.endSec).toBe(Number.POSITIVE_INFINITY);
    });
});

describe('findActivePgsCue', () => {
    test('performs binary search accurately across before, start, inside, gap, end, after, and non-finite times', () => {
        const stream = concatBuffers([
            buildPgsPacket(
                1.0,
                SEG_PCS,
                buildPcsPayload({ objects: [{ objectId: 1, x: 0, y: 0 }] })
            ),
            buildPgsPacket(
                1.0,
                SEG_PDS,
                buildPdsPayload(0, [[1, 235, 128, 128, 255]])
            ),
            buildPgsPacket(
                1.0,
                SEG_ODS,
                buildOdsFirstPayload(1, 0xc0, 1, 1, [1, 0, 0])
            ),
            buildPgsPacket(1.0, SEG_END, []),
            buildPgsPacket(
                3.0,
                SEG_PCS,
                buildPcsPayload({ objects: [], state: 0x00 })
            ),
            buildPgsPacket(3.0, SEG_END, []),

            buildPgsPacket(
                5.0,
                SEG_PCS,
                buildPcsPayload({
                    objects: [{ objectId: 1, x: 10, y: 10 }],
                    state: 0x00
                })
            ),
            buildPgsPacket(5.0, SEG_END, []),
            buildPgsPacket(
                7.0,
                SEG_PCS,
                buildPcsPayload({ objects: [], state: 0x00 })
            ),
            buildPgsPacket(7.0, SEG_END, []),

            buildPgsPacket(
                10.0,
                SEG_PCS,
                buildPcsPayload({
                    objects: [{ objectId: 1, x: 20, y: 20 }],
                    state: 0x00
                })
            ),
            buildPgsPacket(10.0, SEG_END, [])
        ]);

        const cues = parsePgsSup(stream);

        expect(cues).toHaveLength(3);
        expect(findActivePgsCue([], 1.0)).toBeNull();
        expect(findActivePgsCue(cues, Number.NaN)).toBeNull();
        expect(findActivePgsCue(cues, Number.POSITIVE_INFINITY)).toBeNull();

        expect(findActivePgsCue(cues, 0.5)).toBeNull();
        expect(findActivePgsCue(cues, 1.0)?.startSec).toBeCloseTo(1.0, 5);
        expect(findActivePgsCue(cues, 2.5)?.startSec).toBeCloseTo(1.0, 5);
        expect(findActivePgsCue(cues, 3.0)).toBeNull();
        expect(findActivePgsCue(cues, 4.0)).toBeNull();
        expect(findActivePgsCue(cues, 5.0)?.startSec).toBeCloseTo(5.0, 5);
        expect(findActivePgsCue(cues, 6.99)?.startSec).toBeCloseTo(5.0, 5);
        expect(findActivePgsCue(cues, 7.0)).toBeNull();
        expect(findActivePgsCue(cues, 10.0)?.startSec).toBeCloseTo(10.0, 5);
        expect(findActivePgsCue(cues, 999.0)?.startSec).toBeCloseTo(10.0, 5);
    });
});
