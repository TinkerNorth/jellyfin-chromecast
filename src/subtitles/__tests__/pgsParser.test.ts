import { describe, expect, test } from 'vitest';
import {
    decodePgsCueBitmaps,
    DEFAULT_TRAILING_PGS_CUE_DURATION_SEC,
    findActivePgsCue,
    findActivePgsCueIndex,
    MAX_PGS_CUE_PIXELS,
    MAX_PGS_OBJECT_PIXELS,
    MAX_PGS_ODS_BYTES,
    parsePgsSup,
    type PgsCue
} from '../pgsParser';

/**
 * Assert that a test value is defined and return it with narrowed type.
 * @param value - Value expected to be defined.
 * @returns Non-undefined value.
 */
function requireDefined<T>(value: T | undefined): T {
    if (value === undefined) {
        throw new Error('Expected test value to be defined');
    }

    return value;
}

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
        paletteUpdateFlag?: number;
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
    out.push(options.paletteUpdateFlag ?? 0x00);
    out.push(options.paletteId ?? 0);
    out.push(options.objects.length);

    for (const obj of options.objects) {
        pushUint16(out, obj.objectId);
        out.push(obj.windowId ?? 0);
        out.push(obj.crop !== undefined ? 0x40 : 0x00);
        pushUint16(out, obj.x);
        pushUint16(out, obj.y);

        if (obj.crop !== undefined) {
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
 * @param version - Optional palette version byte (defaults to 0).
 * @returns Encoded PDS payload byte array.
 */
function buildPdsPayload(
    paletteId: number,
    entries: readonly (readonly [number, number, number, number, number])[],
    version = 0
): number[] {
    const out: number[] = [paletteId, version];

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

describe('parsePgsSup and decodePgsCueBitmaps', () => {
    test('stores compact lazy cues without upfront RGBA buffers and decodes BT.709 HD palettes on demand', () => {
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
                buildPdsPayload(
                    0,
                    [
                        [1, 16, 128, 128, 255],
                        [2, 235, 128, 128, 255],
                        [3, 63, 240, 102, 200],
                        [4, 173, 26, 42, 255],
                        [5, 32, 118, 240, 128],
                        [6, 255, 255, 255, 255],
                        [7, 0, 0, 0, 255]
                    ],
                    3
                )
            ),
            buildPgsPacket(
                1.5,
                SEG_ODS,
                buildOdsFirstPayload(
                    1,
                    0xc0,
                    7,
                    1,
                    [1, 2, 3, 4, 5, 6, 7, 0x00, 0x00]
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
        expect(cue?.bitmaps).toBeUndefined();
        expect(cue?.startSec).toBeCloseTo(1.5, 5);
        expect(cue?.endSec).toBeCloseTo(4.25, 5);
        expect(cue?.videoWidth).toBe(1920);
        expect(cue?.videoHeight).toBe(1080);
        expect(cue?.palette.id).toBe(0);
        expect(cue?.palette.version).toBe(3);
        expect(cue?.objects).toHaveLength(1);
        expect(cue?.objects[0]?.rleData.byteLength).toBe(9);
        expect(cue?.objects[0]?.window).toEqual({
            height: 2,
            width: 6,
            x: 100,
            y: 900
        });

        const bitmaps = cue !== undefined ? decodePgsCueBitmaps(cue) : [];

        expect(Object.isFrozen(bitmaps)).toBe(true);
        expect(bitmaps).toHaveLength(1);

        const bitmap = bitmaps[0];

        expect(Object.isFrozen(bitmap)).toBe(true);
        expect(bitmap?.x).toBe(100);
        expect(bitmap?.y).toBe(900);
        expect(bitmap?.width).toBe(6);
        expect(bitmap?.height).toBe(1);

        const rgba = Array.from(bitmap?.rgba ?? []);

        expect(rgba.slice(0, 4)).toEqual([0, 0, 0, 255]);
        expect(rgba.slice(4, 8)).toEqual([255, 255, 255, 255]);
        expect(rgba[8]).toBe(255);
        expect(rgba[9]).toBeLessThanOrEqual(2);
        expect(rgba[10]).toBe(0);
        expect(rgba[11]).toBe(200);
        expect(rgba[12]).toBe(0);
        expect(rgba[13]).toBe(255);
        expect(rgba[14]).toBeLessThanOrEqual(2);
        expect(rgba[15]).toBe(255);
        expect(rgba[16]).toBeLessThanOrEqual(2);
        expect(rgba[17]).toBe(0);
        expect(rgba[18]).toBe(255);
        expect(rgba[19]).toBe(128);
        expect(rgba[20]).toBe(255);
        expect(rgba[22]).toBe(255);
        expect(rgba[23]).toBe(255);
    });

    test('selects BT.601 YCbCr color matrix for SD streams (videoHeight <= 576) and BT.709 for HD', () => {
        const buildColorSampleStream = (
            videoWidth: number,
            videoHeight: number
        ): Uint8Array =>
            concatBuffers([
                buildPgsPacket(
                    1.0,
                    SEG_PCS,
                    buildPcsPayload({
                        objects: [{ objectId: 1, x: 0, y: 0 }],
                        videoHeight,
                        videoWidth
                    })
                ),
                buildPgsPacket(
                    1.0,
                    SEG_PDS,
                    buildPdsPayload(0, [
                        [1, 81, 240, 90, 255],
                        [2, 145, 34, 54, 255],
                        [3, 41, 110, 240, 255]
                    ])
                ),
                buildPgsPacket(
                    1.0,
                    SEG_ODS,
                    buildOdsFirstPayload(1, 0xc0, 3, 1, [1, 2, 3, 0, 0])
                ),
                buildPgsPacket(1.0, SEG_END, [])
            ]);

        const sdCues = parsePgsSup(buildColorSampleStream(720, 576));
        const hdCues = parsePgsSup(buildColorSampleStream(1920, 1080));
        const sdRgba = Array.from(
            decodePgsCueBitmaps(requireDefined(sdCues[0]))[0]?.rgba ?? []
        );
        const hdRgba = Array.from(
            decodePgsCueBitmaps(requireDefined(hdCues[0]))[0]?.rgba ?? []
        );

        expect(sdRgba[0]).toBeGreaterThanOrEqual(253);
        expect(sdRgba[1]).toBe(0);
        expect(sdRgba[2]).toBe(0);
        expect(sdRgba[3]).toBe(255);

        expect(sdRgba[4]).toBe(0);
        expect(sdRgba[5]).toBe(255);
        expect(sdRgba[6]).toBeLessThanOrEqual(2);

        expect(hdRgba[1]).toBeGreaterThan(15);
    });

    test('clips composition objects to WDS window definitions and combines with PCS cropping', () => {
        const rle = [
            1, 2, 1, 2, 0, 0, 2, 1, 2, 1, 0, 0, 1, 1, 2, 2, 0, 0, 2, 2, 1, 1, 0,
            0
        ];

        const stream = concatBuffers([
            buildPgsPacket(
                2.0,
                SEG_PCS,
                buildPcsPayload({
                    objects: [
                        {
                            objectId: 1,
                            windowId: 1,
                            x: 99,
                            y: 99
                        },
                        {
                            crop: { height: 3, width: 3, x: 1, y: 1 },
                            objectId: 1,
                            windowId: 2,
                            x: 200,
                            y: 200
                        },
                        {
                            objectId: 1,
                            windowId: 3,
                            x: 10,
                            y: 10
                        }
                    ]
                })
            ),
            buildPgsPacket(
                2.0,
                SEG_WDS,
                buildWdsPayload([
                    { height: 2, id: 1, width: 2, x: 100, y: 100 },
                    { height: 2, id: 2, width: 2, x: 201, y: 200 },
                    { height: 2, id: 3, width: 2, x: 500, y: 500 }
                ])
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
                buildOdsFirstPayload(1, 0xc0, 4, 4, rle)
            ),
            buildPgsPacket(2.0, SEG_END, [])
        ]);

        const cues = parsePgsSup(stream);

        expect(cues).toHaveLength(1);
        expect(cues[0]?.objects).toHaveLength(2);

        const bitmaps = decodePgsCueBitmaps(requireDefined(cues[0]));

        expect(bitmaps).toHaveLength(2);
        expect(bitmaps[0]?.x).toBe(100);
        expect(bitmaps[0]?.y).toBe(100);
        expect(bitmaps[0]?.width).toBe(2);
        expect(bitmaps[0]?.height).toBe(2);
        expect(Array.from(bitmaps[0]?.rgba ?? [])).toEqual([
            255, 255, 255, 255, 0, 0, 0, 255, 255, 255, 255, 255, 0, 0, 0, 255
        ]);

        expect(bitmaps[1]?.x).toBe(201);
        expect(bitmaps[1]?.y).toBe(200);
        expect(bitmaps[1]?.width).toBe(2);
        expect(bitmaps[1]?.height).toBe(2);
        expect(Array.from(bitmaps[1]?.rgba ?? [])).toEqual([
            0, 0, 0, 255, 255, 255, 255, 255, 0, 0, 0, 255, 0, 0, 0, 255
        ]);
    });

    test('supports palette-only animation updates without discarding cached RLE objects and isolates palette snapshots', () => {
        const stream = concatBuffers([
            buildPgsPacket(
                1.0,
                SEG_PCS,
                buildPcsPayload({
                    objects: [{ objectId: 1, x: 50, y: 60 }],
                    paletteId: 0,
                    paletteUpdateFlag: 0x00,
                    state: 0x80
                })
            ),
            buildPgsPacket(
                1.0,
                SEG_PDS,
                buildPdsPayload(0, [[1, 235, 128, 128, 255]], 1)
            ),
            buildPgsPacket(
                1.0,
                SEG_ODS,
                buildOdsFirstPayload(1, 0xc0, 1, 1, [1, 0, 0])
            ),
            buildPgsPacket(1.0, SEG_END, []),

            buildPgsPacket(
                2.0,
                SEG_PCS,
                buildPcsPayload({
                    objects: [],
                    paletteId: 0,
                    paletteUpdateFlag: 0x80,
                    state: 0x00
                })
            ),
            buildPgsPacket(
                2.0,
                SEG_PDS,
                buildPdsPayload(0, [[1, 235, 128, 128, 128]], 2)
            ),
            buildPgsPacket(2.0, SEG_END, []),

            buildPgsPacket(
                3.0,
                SEG_PCS,
                buildPcsPayload({
                    objects: [{ objectId: 1, x: 50, y: 60 }],
                    paletteId: 0,
                    paletteUpdateFlag: 0x80,
                    state: 0x80
                })
            ),
            buildPgsPacket(
                3.0,
                SEG_PDS,
                buildPdsPayload(0, [[1, 16, 128, 128, 64]], 3)
            ),
            buildPgsPacket(3.0, SEG_END, []),

            buildPgsPacket(
                4.0,
                SEG_PCS,
                buildPcsPayload({
                    objects: [],
                    paletteId: 0,
                    paletteUpdateFlag: 0x00,
                    state: 0x00
                })
            ),
            buildPgsPacket(4.0, SEG_END, [])
        ]);

        const cues = parsePgsSup(stream);

        expect(cues).toHaveLength(3);
        expect(cues[0]?.palette.version).toBe(1);
        expect(cues[0]?.paletteUpdateOnly).toBe(false);
        expect(cues[1]?.palette.version).toBe(2);
        expect(cues[1]?.paletteUpdateOnly).toBe(true);
        expect(cues[2]?.palette.version).toBe(3);
        expect(cues[2]?.paletteUpdateOnly).toBe(true);

        expect(
            Array.from(
                decodePgsCueBitmaps(requireDefined(cues[0]))[0]?.rgba ?? []
            )
        ).toEqual([255, 255, 255, 255]);
        expect(
            Array.from(
                decodePgsCueBitmaps(requireDefined(cues[1]))[0]?.rgba ?? []
            )
        ).toEqual([255, 255, 255, 128]);
        expect(
            Array.from(
                decodePgsCueBitmaps(requireDefined(cues[2]))[0]?.rgba ?? []
            )
        ).toEqual([0, 0, 0, 64]);
    });

    test('decompresses all PGS RLE opcodes including short/long zero and color runs, single pixels, and EOL', () => {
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
        const bitmap = decodePgsCueBitmaps(requireDefined(cues[0]))[0];

        expect(bitmap?.width).toBe(300);
        expect(bitmap?.height).toBe(2);

        const rgba = bitmap?.rgba ?? new Uint8ClampedArray();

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
        expect(Array.from(rgba.slice(300 * 4, 300 * 4 + 4))).toEqual([
            0, 0, 0, 0
        ]);
        expect(Array.from(rgba.slice(599 * 4, 599 * 4 + 4))).toEqual([
            0, 0, 0, 255
        ]);
    });

    test('reassembles multi-fragment ODS packets, drops assemblies exceeding MAX_PGS_ODS_BYTES, and ignores orphan fragments', () => {
        const chunk1 = [0x01, 0x02];
        const chunk2 = [0x00, 0x00];
        const chunk3 = [0x02, 0x01, 0x00, 0x00];

        const oversizedPackets: Uint8Array[] = [
            buildPgsPacket(
                3.0,
                SEG_PCS,
                buildPcsPayload({
                    objects: [
                        { objectId: 7, x: 10, y: 20 },
                        { objectId: 8, x: 30, y: 40 }
                    ]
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
            )
        ];

        // Object 8 sends > 4 MiB of malformed non-isLast ODS continuation chunks and must be dropped
        const largeChunkBytes = new Array<number>(65_000).fill(0x01);

        oversizedPackets.push(
            buildPgsPacket(
                3.0,
                SEG_ODS,
                buildOdsFirstPayload(8, 0x80, 10, 10, largeChunkBytes)
            )
        );

        const continuationCount =
            Math.ceil(MAX_PGS_ODS_BYTES / largeChunkBytes.length) + 1;

        for (let idx = 0; idx < continuationCount; idx += 1) {
            oversizedPackets.push(
                buildPgsPacket(
                    3.0,
                    SEG_ODS,
                    buildOdsContinuationPayload(8, 0x00, largeChunkBytes)
                )
            );
        }

        oversizedPackets.push(
            buildPgsPacket(
                3.0,
                SEG_ODS,
                buildOdsContinuationPayload(8, 0x40, [0x00, 0x00])
            ),
            buildPgsPacket(3.0, SEG_END, [])
        );

        const cues = parsePgsSup(concatBuffers(oversizedPackets));

        expect(cues).toHaveLength(1);
        expect(cues[0]?.objects.map((obj) => obj.objectId)).toEqual([7]);

        const bitmap = decodePgsCueBitmaps(requireDefined(cues[0]))[0];

        expect(bitmap?.width).toBe(2);
        expect(bitmap?.height).toBe(2);
        expect(Array.from(bitmap?.rgba ?? [])).toEqual([
            255, 255, 255, 255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255, 255
        ]);
    });

    test('applies PCS object cropping and ignores empty or out-of-bounds crop rectangles', () => {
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
        expect(cues[0]?.objects).toHaveLength(1);

        const cropped = decodePgsCueBitmaps(requireDefined(cues[0]))[0];

        expect(cropped?.x).toBe(50);
        expect(cropped?.y).toBe(60);
        expect(cropped?.width).toBe(2);
        expect(cropped?.height).toBe(2);
        expect(Array.from(cropped?.rgba ?? [])).toEqual([
            0, 0, 0, 255, 255, 255, 255, 255, 255, 255, 255, 255, 0, 0, 0, 255
        ]);
    });

    test('preserves caches on Acquisition/Normal states, clears caches on Epoch Start, and handles missing objects/palettes', () => {
        const stream = concatBuffers([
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
        expect(
            Array.from(
                decodePgsCueBitmaps(requireDefined(cues[0]))[0]?.rgba ?? []
            )
        ).toEqual([255, 255, 255, 255]);

        expect(cues[1]?.startSec).toBeCloseTo(2.0, 5);
        expect(cues[1]?.endSec).toBeCloseTo(3.0, 5);
        expect(
            Array.from(
                decodePgsCueBitmaps(requireDefined(cues[1]))[0]?.rgba ?? []
            )
        ).toEqual([0, 0, 0, 255]);
    });

    test('resyncs byte-by-byte across corrupt non-PG bytes and bogus headers, and caps unclosed trailing cues', () => {
        const leadingGarbage = new Uint8Array([0x00, 0xff, 0x50, 0x00, 0x11]);
        const bogusPgHeader = new Uint8Array(13);

        bogusPgHeader[0] = 0x50;
        bogusPgHeader[1] = 0x47;
        bogusPgHeader[11] = 0xff;
        bogusPgHeader[12] = 0xff;

        const stream = concatBuffers([
            leadingGarbage,
            bogusPgHeader,
            buildPgsPacket(
                12.5,
                SEG_PCS,
                buildPcsPayload({
                    objects: [{ objectId: 1, x: 0, y: 0 }],
                    videoHeight: 0,
                    videoWidth: 0
                })
            ),
            new Uint8Array([0xde, 0xad, 0xbe, 0xef]),
            buildPgsPacket(
                12.5,
                SEG_PDS,
                buildPdsPayload(0, [[1, 235, 128, 128, 255]])
            ),
            buildPgsPacket(
                12.5,
                SEG_ODS,
                buildOdsFirstPayload(1, 0xc0, 1, 1, [1, 0, 0])
            ),
            buildPgsPacket(12.5, SEG_END, [])
        ]);

        const cues = parsePgsSup(stream);

        expect(cues).toHaveLength(1);
        expect(cues[0]?.startSec).toBeCloseTo(12.5, 5);
        expect(cues[0]?.endSec).toBeCloseTo(
            12.5 + DEFAULT_TRAILING_PGS_CUE_DURATION_SEC,
            5
        );
        expect(
            Array.from(
                decodePgsCueBitmaps(requireDefined(cues[0]))[0]?.rgba ?? []
            )
        ).toEqual([255, 255, 255, 255]);
    });

    test('handles pre-decoded bitmaps, empty synthetic cue objects, truncated segments, and malformed RLE safely', () => {
        expect(parsePgsSup(new Uint8Array(0))).toEqual([]);
        expect(parsePgsSup(new Uint8Array([0x50, 0x47, 0x00]))).toEqual([]);
        expect(parsePgsSup(new Uint8Array(13))).toEqual([]);

        const badSecondMagic = new Uint8Array(13);

        badSecondMagic[0] = 0x50;
        badSecondMagic[1] = 0x00;
        expect(parsePgsSup(badSecondMagic)).toEqual([]);

        const preDecodedBitmap = Object.freeze({
            height: 1,
            rgba: new Uint8ClampedArray([255, 0, 0, 255]),
            width: 1,
            x: 1,
            y: 2
        });
        const preDecodedCue: PgsCue = Object.freeze({
            bitmaps: Object.freeze([preDecodedBitmap]),
            endSec: 5,
            objects: Object.freeze([]),
            palette: Object.freeze({
                id: 0,
                rgba: new Uint32Array(256),
                version: 0
            }),
            paletteUpdateOnly: false,
            startSec: 1,
            videoHeight: 1080,
            videoWidth: 1920
        });

        expect(decodePgsCueBitmaps(preDecodedCue)).toEqual([preDecodedBitmap]);

        const clippedSyntheticCue: PgsCue = Object.freeze({
            endSec: 5,
            objects: Object.freeze([
                Object.freeze({
                    cropHeight: 0,
                    cropped: false,
                    cropWidth: 0,
                    cropX: 0,
                    cropY: 0,
                    height: 0,
                    objectId: 1,
                    paletteId: 0,
                    rleData: new Uint8Array(0),
                    width: 0,
                    window: null,
                    windowId: 0,
                    x: 0,
                    y: 0
                })
            ]),
            palette: Object.freeze({
                id: 0,
                rgba: new Uint32Array(256),
                version: 0
            }),
            paletteUpdateOnly: false,
            startSec: 1,
            videoHeight: 1080,
            videoWidth: 1920
        });

        expect(decodePgsCueBitmaps(clippedSyntheticCue)).toEqual([]);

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
            buildPgsPacket(0.1, SEG_END, []),
            buildPgsPacket(0.2, 0x99, [0x01, 0x02]),
            buildPgsPacket(0.3, SEG_PCS, [0x01, 0x02]),
            buildPgsPacket(0.3, SEG_WDS, []),
            buildPgsPacket(0.3, SEG_PDS, [0x00]),
            buildPgsPacket(0.3, SEG_ODS, [0x00, 0x01]),
            buildPgsPacket(0.3, SEG_ODS, [0x00, 0x01, 0x00, 0xc0, 0x00]),
            buildPgsPacket(0.4, SEG_PCS, truncatedPcsEntry),
            buildPgsPacket(0.4, SEG_END, []),
            buildPgsPacket(0.5, SEG_PCS, truncatedPcsCrop),
            buildPgsPacket(0.5, SEG_END, []),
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
            truncatedTail
        ]);

        const cues = parsePgsSup(stream);

        expect(cues).toHaveLength(1);
        expect(decodePgsCueBitmaps(requireDefined(cues[0]))).toHaveLength(3);
        expect(cues[0]?.endSec).toBeCloseTo(
            1.0 + DEFAULT_TRAILING_PGS_CUE_DURATION_SEC,
            5
        );
    });

    test('enforces MAX_PGS_OBJECT_PIXELS and per-cue MAX_PGS_CUE_PIXELS ceilings during parse and lazy decode', () => {
        expect(MAX_PGS_OBJECT_PIXELS).toBe(4096 * 2160);
        expect(MAX_PGS_CUE_PIXELS).toBe(4096 * 2160);

        const stream = concatBuffers([
            buildPgsPacket(
                1.0,
                SEG_PCS,
                buildPcsPayload({
                    objects: [
                        { objectId: 1, x: 0, y: 0 },
                        { objectId: 2, x: 0, y: 0 },
                        { objectId: 3, x: 0, y: 0 },
                        { objectId: 4, x: 10, y: 20 }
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
                buildOdsFirstPayload(1, 0xc0, 65535, 65535, [0x00, 0x00])
            ),
            buildPgsPacket(
                1.0,
                SEG_ODS,
                buildOdsFirstPayload(2, 0x80, 4096, 2161, [0x01])
            ),
            buildPgsPacket(
                1.0,
                SEG_ODS,
                buildOdsContinuationPayload(2, 0x40, [0x00, 0x00])
            ),
            buildPgsPacket(
                1.0,
                SEG_ODS,
                buildOdsFirstPayload(3, 0xc0, 4096, 2160, [0x00, 0x00])
            ),
            buildPgsPacket(
                1.0,
                SEG_ODS,
                buildOdsFirstPayload(4, 0xc0, 1, 1, [0x01, 0x00, 0x00])
            ),
            buildPgsPacket(1.0, SEG_END, [])
        ]);

        const cues = parsePgsSup(stream);

        expect(cues).toHaveLength(1);
        expect(cues[0]?.objects.map((obj) => obj.objectId)).toEqual([3, 4]);

        const paletteRgba = new Uint32Array(256);

        paletteRgba[1] = 0xffffffff;

        const syntheticOversizedCue: PgsCue = Object.freeze({
            endSec: 5,
            objects: Object.freeze([
                // Exceeds MAX_PGS_CUE_PIXELS directly (5000x5000 > 4096x2160)
                Object.freeze({
                    cropHeight: 0,
                    cropped: false,
                    cropWidth: 0,
                    cropX: 0,
                    cropY: 0,
                    height: 5000,
                    objectId: 10,
                    paletteId: 0,
                    rleData: new Uint8Array([0x01, 0x00, 0x00]),
                    width: 5000,
                    window: null,
                    windowId: 0,
                    x: 0,
                    y: 0
                }),
                // Cropped bounds fit inside MAX_PGS_CUE_PIXELS (10x10), but source object exceeds MAX_PGS_OBJECT_PIXELS
                Object.freeze({
                    cropHeight: 10,
                    cropped: true,
                    cropWidth: 10,
                    cropX: 0,
                    cropY: 0,
                    height: 5000,
                    objectId: 11,
                    paletteId: 0,
                    rleData: new Uint8Array([0x01, 0x00, 0x00]),
                    width: 5000,
                    window: null,
                    windowId: 0,
                    x: 0,
                    y: 0
                }),
                // Two 3000x2000 objects: first fits (6M <= 8.84M), second pushes total to 12M > 8.84M so it is skipped
                Object.freeze({
                    cropHeight: 0,
                    cropped: false,
                    cropWidth: 0,
                    cropX: 0,
                    cropY: 0,
                    height: 2000,
                    objectId: 12,
                    paletteId: 0,
                    rleData: new Uint8Array([0x00, 0x00]),
                    width: 3000,
                    window: null,
                    windowId: 0,
                    x: 1,
                    y: 2
                }),
                Object.freeze({
                    cropHeight: 0,
                    cropped: false,
                    cropWidth: 0,
                    cropX: 0,
                    cropY: 0,
                    height: 2000,
                    objectId: 13,
                    paletteId: 0,
                    rleData: new Uint8Array([0x00, 0x00]),
                    width: 3000,
                    window: null,
                    windowId: 0,
                    x: 3,
                    y: 4
                }),
                // Small 1x1 object still fits within remaining per-cue budget
                Object.freeze({
                    cropHeight: 0,
                    cropped: false,
                    cropWidth: 0,
                    cropX: 0,
                    cropY: 0,
                    height: 1,
                    objectId: 14,
                    paletteId: 0,
                    rleData: new Uint8Array([0x01, 0x00, 0x00]),
                    width: 1,
                    window: null,
                    windowId: 0,
                    x: 5,
                    y: 6
                })
            ]),
            palette: Object.freeze({
                id: 0,
                rgba: paletteRgba,
                version: 0
            }),
            paletteUpdateOnly: false,
            startSec: 1,
            videoHeight: 1080,
            videoWidth: 1920
        });

        const decoded = decodePgsCueBitmaps(syntheticOversizedCue);

        expect(decoded).toHaveLength(2);
        expect(decoded[0]?.width).toBe(3000);
        expect(decoded[0]?.height).toBe(2000);
        expect(decoded[1]?.x).toBe(5);
        expect(decoded[1]?.y).toBe(6);
        expect(decoded[1]?.width).toBe(1);
        expect(decoded[1]?.height).toBe(1);
    });

    test('sorts non-monotonic PTS cues ascending and clamps overlapping endSec bounds so binary search stays valid', () => {
        const stream = concatBuffers([
            // Cue at 10s..12s arrives first
            buildPgsPacket(
                10.0,
                SEG_PCS,
                buildPcsPayload({
                    objects: [{ objectId: 1, x: 10, y: 10 }],
                    state: 0x80
                })
            ),
            buildPgsPacket(
                10.0,
                SEG_PDS,
                buildPdsPayload(0, [[1, 235, 128, 128, 255]])
            ),
            buildPgsPacket(
                10.0,
                SEG_ODS,
                buildOdsFirstPayload(1, 0xc0, 1, 1, [1, 0, 0])
            ),
            buildPgsPacket(10.0, SEG_END, []),
            buildPgsPacket(
                12.0,
                SEG_PCS,
                buildPcsPayload({ objects: [], state: 0x00 })
            ),
            buildPgsPacket(12.0, SEG_END, []),

            // Corrupted resync emits cue at 5s..14s (out of order AND overlapping 10s!)
            buildPgsPacket(
                5.0,
                SEG_PCS,
                buildPcsPayload({
                    objects: [{ objectId: 1, x: 20, y: 20 }],
                    state: 0x00
                })
            ),
            buildPgsPacket(5.0, SEG_END, []),
            buildPgsPacket(
                14.0,
                SEG_PCS,
                buildPcsPayload({ objects: [], state: 0x00 })
            ),
            buildPgsPacket(14.0, SEG_END, []),

            // Later cue at 15s..18s
            buildPgsPacket(
                15.0,
                SEG_PCS,
                buildPcsPayload({
                    objects: [{ objectId: 1, x: 30, y: 30 }],
                    state: 0x00
                })
            ),
            buildPgsPacket(15.0, SEG_END, []),
            buildPgsPacket(
                18.0,
                SEG_PCS,
                buildPcsPayload({ objects: [], state: 0x00 })
            ),
            buildPgsPacket(18.0, SEG_END, [])
        ]);

        const cues = parsePgsSup(stream);

        expect(cues).toHaveLength(3);
        expect(cues.map((cue) => [cue.startSec, cue.endSec])).toEqual([
            [5, 10],
            [10, 12],
            [15, 18]
        ]);

        expect(findActivePgsCueIndex(cues, 6.0)).toBe(0);
        expect(findActivePgsCueIndex(cues, 11.0)).toBe(1);
        expect(findActivePgsCueIndex(cues, 13.0)).toBe(-1);
        expect(findActivePgsCueIndex(cues, 16.0)).toBe(2);
    });
});

describe('findActivePgsCue and findActivePgsCueIndex', () => {
    test('performs binary search accurately across before, start, inside, gap, end, capped trailing end, and non-finite times', () => {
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
        expect(findActivePgsCueIndex([], 1.0)).toBe(-1);
        expect(findActivePgsCue(cues, Number.NaN)).toBeNull();
        expect(findActivePgsCue(cues, Number.POSITIVE_INFINITY)).toBeNull();

        expect(findActivePgsCue(cues, 0.5)).toBeNull();
        expect(findActivePgsCueIndex(cues, 1.0)).toBe(0);
        expect(findActivePgsCue(cues, 2.5)?.startSec).toBeCloseTo(1.0, 5);
        expect(findActivePgsCue(cues, 3.0)).toBeNull();
        expect(findActivePgsCue(cues, 4.0)).toBeNull();
        expect(findActivePgsCueIndex(cues, 5.0)).toBe(1);
        expect(findActivePgsCue(cues, 6.99)?.startSec).toBeCloseTo(5.0, 5);
        expect(findActivePgsCue(cues, 7.0)).toBeNull();
        expect(findActivePgsCueIndex(cues, 10.0)).toBe(2);
        expect(findActivePgsCue(cues, 19.9)?.startSec).toBeCloseTo(10.0, 5);
        expect(findActivePgsCue(cues, 20.0)).toBeNull();
    });
});
