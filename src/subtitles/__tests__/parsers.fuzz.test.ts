import { describe, expect, test } from 'vitest';
import {
    evaluateAssCueOpacity,
    evaluateAssCuePosition,
    evaluateAssSpanStyle,
    findActiveAssCues,
    parseAssSubtitles,
    tokenizeAssTags
} from '../assParser';
import {
    decodePgsCueBitmaps,
    findActivePgsCue,
    findActivePgsCueIndex,
    MAX_PGS_CUE_PIXELS,
    MAX_PGS_OBJECT_PIXELS,
    MAX_PGS_ODS_BYTES,
    parsePgsSup
} from '../pgsParser';
import { findActiveVttCues, parseVtt, parseVttTimestamp } from '../vttParser';

const FUZZ_ITERATIONS = 160;
const PGS_SEGMENT_PDS = 0x14;
const PGS_SEGMENT_ODS = 0x15;
const PGS_SEGMENT_PCS = 0x16;
const PGS_SEGMENT_WDS = 0x17;
const PGS_SEGMENT_END = 0x80;

/**
 * Create a deterministic seeded Mulberry32 PRNG returning floats in [0, 1).
 * @param seed - Initial 32-bit unsigned seed.
 * @returns Stateful PRNG function.
 */
function createSeededRng(seed: number): () => number {
    let state = seed >>> 0;

    return (): number => {
        state = (state + 0x6d2b79f5) >>> 0;

        let t = Math.imul(state ^ (state >>> 15), 1 | state);

        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;

        return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
    };
}

/**
 * Generate a deterministic integer in [min, max] inclusive.
 * @param rng - Seeded PRNG function.
 * @param min - Minimum integer value.
 * @param max - Maximum integer value.
 * @returns Random integer within [min, max].
 */
function randInt(rng: () => number, min: number, max: number): number {
    return min + Math.floor(rng() * (max - min + 1));
}

/**
 * Build a binary PGS segment packet with `PG` magic, 32-bit PTS, zero DTS, segment type, and big-endian size.
 * @param segmentType - PGS segment type byte (0x14..0x80).
 * @param pts - 90 kHz presentation timestamp.
 * @param payload - Raw segment payload bytes.
 * @returns Encoded PGS packet.
 */
function encodePgsSegment(
    segmentType: number,
    pts: number,
    payload: Uint8Array
): Uint8Array {
    const packet = new Uint8Array(13 + payload.byteLength);
    const view = new DataView(packet.buffer);

    packet[0] = 0x50;
    packet[1] = 0x47;
    view.setUint32(2, pts >>> 0, false);
    view.setUint32(6, 0, false);
    packet[10] = segmentType & 0xff;
    view.setUint16(11, payload.byteLength & 0xffff, false);
    packet.set(payload, 13);

    return packet;
}

/**
 * Concatenate an ordered list of Uint8Array buffers into one contiguous buffer.
 * @param parts - Binary buffers to concatenate.
 * @returns Merged Uint8Array.
 */
function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
    let total = 0;

    for (const part of parts) {
        total += part.byteLength;
    }

    const out = new Uint8Array(total);
    let offset = 0;

    for (const part of parts) {
        out.set(part, offset);
        offset += part.byteLength;
    }

    return out;
}

/**
 * Construct a minimal single-entry PGS Palette Definition Segment payload.
 * @param paletteId - Palette identifier byte.
 * @returns PDS payload bytes.
 */
function buildPdsPayload(paletteId: number): Uint8Array {
    return new Uint8Array([paletteId, 0, 1, 235, 128, 128, 255]);
}

/**
 * Construct a single-fragment PGS Object Definition Segment payload.
 * @param objectId - 16-bit object identifier.
 * @param width - Object width in pixels.
 * @param height - Object height in pixels.
 * @param rle - Compact RLE byte stream.
 * @returns ODS payload bytes.
 */
function buildSingleOdsPayload(
    objectId: number,
    width: number,
    height: number,
    rle: Uint8Array
): Uint8Array {
    const payload = new Uint8Array(11 + rle.byteLength);
    const view = new DataView(payload.buffer);
    const dataLen = rle.byteLength + 4;

    view.setUint16(0, objectId, false);
    payload[2] = 0;
    payload[3] = 0xc0;
    payload[4] = (dataLen >>> 16) & 0xff;
    payload[5] = (dataLen >>> 8) & 0xff;
    payload[6] = dataLen & 0xff;
    view.setUint16(7, width, false);
    view.setUint16(9, height, false);
    payload.set(rle, 11);

    return payload;
}

/**
 * Construct a PGS Presentation Composition Segment payload referencing `objectCount` placements of `objectId`.
 * @param videoWidth - Composition video width.
 * @param videoHeight - Composition video height.
 * @param paletteId - Active palette ID.
 * @param objectId - Object ID to repeat across placements.
 * @param objectCount - Number of composition object records (0..255).
 * @returns PCS payload bytes.
 */
function buildPcsPayload(
    videoWidth: number,
    videoHeight: number,
    paletteId: number,
    objectId: number,
    objectCount: number
): Uint8Array {
    const payload = new Uint8Array(11 + objectCount * 8);
    const view = new DataView(payload.buffer);

    view.setUint16(0, videoWidth, false);
    view.setUint16(2, videoHeight, false);
    payload[4] = 0x10;
    view.setUint16(5, 1, false);
    payload[7] = 0x80;
    payload[8] = 0x00;
    payload[9] = paletteId;
    payload[10] = objectCount & 0xff;

    for (let i = 0; i < objectCount; i += 1) {
        const base = 11 + i * 8;

        view.setUint16(base, objectId, false);
        payload[base + 2] = 0;
        payload[base + 3] = 0;
        view.setUint16(base + 4, (i * 4) % Math.max(1, videoWidth), false);
        view.setUint16(base + 6, (i * 4) % Math.max(1, videoHeight), false);
    }

    return payload;
}

/**
 * Mutate a seed text string deterministically with random insertions, deletions, and hostile tokens.
 * @param rng - Seeded PRNG function.
 * @param seedText - Base valid subtitle text.
 * @param tokens - Pool of adversarial tokens to splice in.
 * @returns Deterministically mutated text.
 */
function mutateText(
    rng: () => number,
    seedText: string,
    tokens: readonly string[]
): string {
    let text = seedText;
    const ops = randInt(rng, 2, 12);

    for (let i = 0; i < ops; i += 1) {
        const pos = randInt(rng, 0, text.length);
        const mode = randInt(rng, 0, 3);

        if (mode === 0) {
            const token = tokens[randInt(rng, 0, tokens.length - 1)] ?? '';

            text = `${text.slice(0, pos)}${token}${text.slice(pos)}`;
        } else if (mode === 1 && text.length > 0) {
            const delLen = randInt(rng, 1, Math.min(24, text.length - pos));

            text = `${text.slice(0, pos)}${text.slice(pos + delLen)}`;
        } else if (mode === 2) {
            const code = randInt(rng, 0, 255);

            text = `${text.slice(0, pos)}${String.fromCharCode(code)}${text.slice(pos)}`;
        } else {
            const chunkEnd = Math.min(text.length, pos + randInt(rng, 1, 20));

            text = `${text.slice(0, pos)}${text.slice(pos, chunkEnd)}${text.slice(pos)}`;
        }
    }

    return text;
}

/**
 * Verify that `Object.prototype` has not been polluted by any parser fuzz case.
 */
function assertPrototypeClean(): void {
    expect(
        Object.prototype.hasOwnProperty.call(Object.prototype, 'polluted')
    ).toBe(false);
    expect(
        Object.prototype.hasOwnProperty.call(Object.prototype, 'alignment')
    ).toBe(false);
    expect(
        Object.prototype.hasOwnProperty.call(Object.prototype, 'fontSize')
    ).toBe(false);
}

describe('ASS/SSA Parser Adversarial & Seeded Fuzzing', () => {
    const SEED_ASS = [
        '[Script Info]',
        'PlayResX: 1920',
        'PlayResY: 1080',
        'WrapStyle: 0',
        'ScaledBorderAndShadow: yes',
        '',
        '[V4+ Styles]',
        'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, Alignment, MarginL, MarginR, MarginV, Outline, Shadow, BorderStyle',
        'Style: Default,Roboto,54,&H00FFFFFF,&H0000FFFF,&H00000000,&H80000000,0,0,0,0,100,100,0,0,2,20,20,20,2,1,1',
        '',
        '[Events]',
        'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
        'Dialogue: 0,0:00:01.00,0:00:05.00,Default,,0,0,0,,{\\an8\\fad(100,200)\\t(0,500,\\fscx120)}Hello\\NWorld'
    ].join('\n');

    test('resists prototype-pollution names in styles, \\r overrides, alignment, and WrapStyle', () => {
        const hostileNames = [
            '__proto__',
            'constructor',
            'toString',
            'valueOf',
            'hasOwnProperty',
            'prototype'
        ];
        const styleLines = hostileNames.map(
            (name) =>
                `Style: ${name},Arial,48,&H00FFFFFF,&H0000FFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,2,10,10,10,2,1,1`
        );
        const dialogueLines = hostileNames.map(
            (name, idx) =>
                `Dialogue: 0,0:00:0${idx}.00,0:00:0${idx + 1}.50,${name},,0,0,0,,{\\r${name}\\an${name}\\a${name}}Payload ${name}`
        );
        const script = [
            '[Script Info]',
            'PlayResX: 1920',
            'PlayResY: 1080',
            'WrapStyle: __proto__',
            'WrapStyle: constructor',
            'WrapStyle: toString',
            '[V4+ Styles]',
            'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, Alignment, MarginL, MarginR, MarginV, Outline, Shadow, BorderStyle',
            ...styleLines,
            '[Events]',
            'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
            ...dialogueLines
        ].join('\n');
        const doc = parseAssSubtitles(script);

        expect(Object.isFrozen(doc)).toBe(true);
        expect(Object.isFrozen(doc.cues)).toBe(true);
        expect(doc.cues.length).toBe(hostileNames.length);
        assertPrototypeClean();
    });

    test('survives extreme ASS overrides, deeply nested/unbalanced braces, \\t chains, and invalid timestamps', () => {
        const deepOpen = '{'.repeat(120);
        const deepClose = '}'.repeat(120);
        const nestedTransforms = `${'\\t(0,500,'.repeat(25)}\\alpha&HFF&${')'.repeat(25)}`;
        const stressScript = [
            '[Script Info]',
            'PlayResX: 999999999',
            'PlayResY: -50',
            '[V4+ Styles]',
            'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, Alignment, MarginL, MarginR, MarginV, Outline, Shadow, BorderStyle',
            'Style: Default,Arial,99999,&HFFFFFFFF,&H00000000,&H00000000,&H00000000,-1,-1,-1,-1,9999,9999,999,9999,2,0,0,0,500,500,3',
            '[Events]',
            'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
            'Dialogue: 0,0:00:01.00,0:00:04.00,Default,,0,0,0,,{\\fscx9999\\fscy9999\\bord500\\shad500\\fad(100,100)\\move(0,0,1920,1080,0,3000)}Extreme',
            `Dialogue: 0,0:00:02.00,0:00:06.00,Default,,0,0,0,,${deepOpen}\\b1${deepClose}{unclosed\\i1{nested}text`,
            `Dialogue: 0,0:00:03.00,0:00:07.00,Default,,0,0,0,,{${nestedTransforms}}Chained`,
            'Dialogue: 0,9:99:99.99,9:99:99.99,Default,,0,0,0,,Invalid minutes/seconds',
            'Dialogue: 0,0:00:10.00,0:00:05.00,Default,,0,0,0,,Reversed timestamps',
            'Dialogue: 0,-1:00:00.00,0:00:02.00,Default,,0,0,0,,Negative timestamp'
        ].join('\n');

        expect(tokenizeAssTags(nestedTransforms).length).toBeGreaterThan(0);

        const doc = parseAssSubtitles(stressScript);

        expect(Number.isFinite(doc.playResX) && doc.playResX > 0).toBe(true);
        expect(Number.isFinite(doc.playResY) && doc.playResY > 0).toBe(true);

        for (const cue of doc.cues) {
            expect(Number.isFinite(cue.startSec)).toBe(true);
            expect(Number.isFinite(cue.endSec)).toBe(true);
            expect(cue.endSec).toBeGreaterThan(cue.startSec);

            const opacity = evaluateAssCueOpacity(
                cue,
                (cue.startSec + cue.endSec) / 2
            );
            const position = evaluateAssCuePosition(
                cue,
                (cue.startSec + cue.endSec) / 2
            );

            expect(Number.isFinite(opacity)).toBe(true);

            if (position !== null) {
                expect(Number.isFinite(position.x)).toBe(true);
                expect(Number.isFinite(position.y)).toBe(true);
            }

            for (const span of cue.spans) {
                const evaluated = evaluateAssSpanStyle(
                    span,
                    cue,
                    (cue.startSec + cue.endSec) / 2
                );

                expect(Number.isFinite(evaluated.alpha)).toBe(true);
                expect(Number.isFinite(evaluated.border)).toBe(true);
                expect(Number.isFinite(evaluated.fontSize)).toBe(true);
                expect(Number.isFinite(evaluated.scaleX)).toBe(true);
                expect(Number.isFinite(evaluated.scaleY)).toBe(true);
                expect(Number.isFinite(evaluated.shadow)).toBe(true);
            }
        }

        assertPrototypeClean();
    });

    test('handles 160 deterministic seeded ASS script mutations with finite outputs and zero uncaught exceptions', () => {
        const rng = createSeededRng(0xa55f0021);
        const tokens = [
            '{\\fscx9999\\fscy9999\\bord500\\fad(100,100)}',
            '{\\t(0,500,\\alpha&HFF&\\clip(1,2,3,4))}',
            '{\\r__proto__}',
            '{\\rconstructor}',
            '{\\pos(100,200)}',
            '{\\move(0,0,100,100,0,999)}',
            '{\\k50}',
            '{\\p1}m 0 0 l 10 10{\\p0}',
            '{{{{',
            '}}}}',
            '9:99:99.99',
            '\r\nDialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,',
            '\n[V4 Styles]\n',
            '\n[Events]\n',
            '\\N'
        ];

        for (let i = 0; i < FUZZ_ITERATIONS; i += 1) {
            const mutated = mutateText(rng, SEED_ASS, tokens);
            const doc = parseAssSubtitles(mutated);

            expect(Object.isFrozen(doc)).toBe(true);
            expect(Number.isFinite(doc.playResX) && doc.playResX > 0).toBe(
                true
            );
            expect(Number.isFinite(doc.playResY) && doc.playResY > 0).toBe(
                true
            );

            for (const cue of doc.cues) {
                expect(Number.isFinite(cue.startSec)).toBe(true);
                expect(Number.isFinite(cue.endSec)).toBe(true);
                expect(cue.endSec).toBeGreaterThan(cue.startSec);
            }

            expect(findActiveAssCues(doc, 2.0)).toBeDefined();
            expect(findActiveAssCues(doc, Number.NaN)).toEqual([]);
        }

        assertPrototypeClean();
    });
});

describe('PGS (.sup) Parser & Lazy Decoder Adversarial & Seeded Fuzzing', () => {
    test('caps total decoded pixels on 255-object OOM-bomb PCS to MAX_PGS_CUE_PIXELS', () => {
        const ods = encodePgsSegment(
            PGS_SEGMENT_ODS,
            90_000,
            buildSingleOdsPayload(1, 1024, 1024, new Uint8Array([0x00, 0x00]))
        );
        const pds = encodePgsSegment(
            PGS_SEGMENT_PDS,
            90_000,
            buildPdsPayload(0)
        );
        const pcs = encodePgsSegment(
            PGS_SEGMENT_PCS,
            90_000,
            buildPcsPayload(1920, 1080, 0, 1, 255)
        );
        const end = encodePgsSegment(
            PGS_SEGMENT_END,
            90_000,
            new Uint8Array(0)
        );
        const stream = concatBytes([pcs, pds, ods, end]);
        const cues = parsePgsSup(stream);

        expect(cues.length).toBe(1);

        const cue = cues[0];

        expect(cue).toBeDefined();

        if (cue !== undefined) {
            const bitmaps = decodePgsCueBitmaps(cue);
            let totalPixels = 0;

            for (const bitmap of bitmaps) {
                totalPixels += bitmap.width * bitmap.height;
                expect(bitmap.rgba.byteLength).toBe(
                    bitmap.width * bitmap.height * 4
                );
            }

            expect(totalPixels).toBeGreaterThan(0);
            expect(totalPixels).toBeLessThanOrEqual(MAX_PGS_CUE_PIXELS);
        }
    });

    test('rejects oversized ODS dimensions (> MAX_PGS_OBJECT_PIXELS) and multi-fragment ODS bombs (> MAX_PGS_ODS_BYTES)', () => {
        const hugeDimOds = encodePgsSegment(
            PGS_SEGMENT_ODS,
            90_000,
            buildSingleOdsPayload(1, 4097, 2160, new Uint8Array([0x01]))
        );
        const pcs = encodePgsSegment(
            PGS_SEGMENT_PCS,
            90_000,
            buildPcsPayload(3840, 2160, 0, 1, 1)
        );
        const pds = encodePgsSegment(
            PGS_SEGMENT_PDS,
            90_000,
            buildPdsPayload(0)
        );
        const end = encodePgsSegment(
            PGS_SEGMENT_END,
            90_000,
            new Uint8Array(0)
        );

        expect(4097 * 2160).toBeGreaterThan(MAX_PGS_OBJECT_PIXELS);
        expect(parsePgsSup(concatBytes([pcs, pds, hugeDimOds, end]))).toEqual(
            []
        );

        const firstFragPayload = new Uint8Array(11 + 60_000);
        const firstView = new DataView(firstFragPayload.buffer);

        firstView.setUint16(0, 2, false);
        firstFragPayload[3] = 0x80;
        firstView.setUint16(7, 64, false);
        firstView.setUint16(9, 64, false);

        const contFragPayload = new Uint8Array(4 + 60_000);
        const contView = new DataView(contFragPayload.buffer);

        contView.setUint16(0, 2, false);
        contFragPayload[3] = 0x00;

        const lastFragPayload = new Uint8Array(4 + 16);
        const lastView = new DataView(lastFragPayload.buffer);

        lastView.setUint16(0, 2, false);
        lastFragPayload[3] = 0x40;

        const fragCount = Math.ceil(MAX_PGS_ODS_BYTES / 60_000) + 2;
        const segments: Uint8Array[] = [
            encodePgsSegment(
                PGS_SEGMENT_PCS,
                180_000,
                buildPcsPayload(1920, 1080, 0, 2, 1)
            ),
            encodePgsSegment(PGS_SEGMENT_PDS, 180_000, buildPdsPayload(0)),
            encodePgsSegment(PGS_SEGMENT_ODS, 180_000, firstFragPayload)
        ];

        for (let i = 0; i < fragCount; i += 1) {
            segments.push(
                encodePgsSegment(PGS_SEGMENT_ODS, 180_000, contFragPayload)
            );
        }

        segments.push(
            encodePgsSegment(PGS_SEGMENT_ODS, 180_000, lastFragPayload),
            encodePgsSegment(PGS_SEGMENT_END, 180_000, new Uint8Array(0))
        );

        expect(parsePgsSup(concatBytes(segments))).toEqual([]);
    });

    test('normalizes non-monotonic / out-of-order PTS streams into monotonic startSec order', () => {
        const ptsValues = [900_000, 90_000, 450_000, 0, 270_000, 0x7fff_ffff];
        const parts: Uint8Array[] = [];

        for (const pts of ptsValues) {
            parts.push(
                encodePgsSegment(
                    PGS_SEGMENT_PCS,
                    pts,
                    buildPcsPayload(1920, 1080, 0, 1, 1)
                ),
                encodePgsSegment(PGS_SEGMENT_PDS, pts, buildPdsPayload(0)),
                encodePgsSegment(
                    PGS_SEGMENT_ODS,
                    pts,
                    buildSingleOdsPayload(1, 4, 2, new Uint8Array([1, 1, 0, 0]))
                ),
                encodePgsSegment(PGS_SEGMENT_END, pts, new Uint8Array(0))
            );
        }

        const cues = parsePgsSup(concatBytes(parts));

        expect(cues.length).toBe(ptsValues.length);

        for (let i = 0; i < cues.length; i += 1) {
            const current = cues[i];
            const next = cues[i + 1];

            expect(current).toBeDefined();

            if (current !== undefined) {
                expect(Number.isFinite(current.startSec)).toBe(true);
                expect(Number.isFinite(current.endSec)).toBe(true);
                expect(current.endSec).toBeGreaterThanOrEqual(current.startSec);

                if (next !== undefined) {
                    expect(current.startSec).toBeLessThanOrEqual(next.startSec);
                    expect(current.endSec).toBeLessThanOrEqual(next.startSec);
                }
            }
        }

        expect(findActivePgsCueIndex(cues, 1.0)).toBeGreaterThanOrEqual(0);
        expect(findActivePgsCue(cues, Number.NaN)).toBeNull();
    });

    test('handles 160 deterministic seeded binary PGS mutations with bounded allocations and monotonic cues', () => {
        const rng = createSeededRng(0x965f0022);
        const validSeed = concatBytes([
            encodePgsSegment(
                PGS_SEGMENT_PCS,
                90_000,
                buildPcsPayload(1920, 1080, 0, 1, 1)
            ),
            encodePgsSegment(
                PGS_SEGMENT_WDS,
                90_000,
                new Uint8Array([1, 0, 0, 0, 0, 0, 0, 100, 0, 100])
            ),
            encodePgsSegment(PGS_SEGMENT_PDS, 90_000, buildPdsPayload(0)),
            encodePgsSegment(
                PGS_SEGMENT_ODS,
                90_000,
                buildSingleOdsPayload(
                    1,
                    8,
                    4,
                    new Uint8Array([0, 0x84, 1, 0, 0, 1, 1, 0, 0])
                )
            ),
            encodePgsSegment(PGS_SEGMENT_END, 90_000, new Uint8Array(0))
        ]);

        for (let i = 0; i < FUZZ_ITERATIONS; i += 1) {
            const len = randInt(rng, 0, validSeed.byteLength + 96);
            const buf = new Uint8Array(len);

            if (i % 3 === 0) {
                for (let b = 0; b < len; b += 1) {
                    buf[b] = randInt(rng, 0, 255);
                }

                if (len >= 2) {
                    buf[0] = 0x50;
                    buf[1] = 0x47;
                }
            } else {
                const copyLen = Math.min(len, validSeed.byteLength);

                buf.set(validSeed.subarray(0, copyLen), 0);

                const flips = randInt(rng, 1, 16);

                for (let f = 0; f < flips && len > 0; f += 1) {
                    buf[randInt(rng, 0, len - 1)] = randInt(rng, 0, 255);
                }
            }

            const cues = parsePgsSup(buf);

            expect(Object.isFrozen(cues)).toBe(true);

            for (let c = 0; c < cues.length; c += 1) {
                const cue = cues[c];
                const next = cues[c + 1];

                if (cue === undefined) {
                    continue;
                }

                expect(Number.isFinite(cue.startSec)).toBe(true);
                expect(Number.isFinite(cue.endSec)).toBe(true);

                if (next !== undefined) {
                    expect(cue.startSec).toBeLessThanOrEqual(next.startSec);
                }

                const bitmaps = decodePgsCueBitmaps(cue);
                let totalPixels = 0;

                for (const bmp of bitmaps) {
                    totalPixels += bmp.width * bmp.height;
                    expect(Number.isFinite(bmp.x)).toBe(true);
                    expect(Number.isFinite(bmp.y)).toBe(true);
                }

                expect(totalPixels).toBeLessThanOrEqual(MAX_PGS_CUE_PIXELS);
            }
        }

        assertPrototypeClean();
    });
});

describe('WebVTT / SRT Parser Adversarial & Seeded Fuzzing', () => {
    const SEED_VTT = [
        'WEBVTT',
        '',
        '00:00:01.000 --> 00:00:04.500 align:center line:85%',
        '<b>Hello</b> <i>&amp;</i> <u>world</u>',
        '',
        '2',
        '00:00:05,000 --> 00:00:08,250 align:start',
        'Line two with <c.yellow>class</c> and &#x2605;'
    ].join('\n');

    test('resists prototype pollution, XSS tags, invalid numeric entities, and malformed timestamps', () => {
        const hostileVtt = [
            'WEBVTT',
            '',
            '00:00:01.000 --> 00:00:03.000 align:__proto__ line:999%',
            '__proto__ constructor toString valueOf hasOwnProperty',
            '',
            '00:00:04.000 --> 00:00:06.000 align:constructor line:-500%',
            '<script>alert(1)</script><img src=x onerror=alert(1)>&__proto__;&constructor;&#0;&#55296;&#x110000;',
            '',
            '00:00:07.000 --> 00:00:09.000 align:toString',
            `${'<b><i><u>'.repeat(40)}Unclosed inline formatting`,
            '',
            '99:99:99.999 --> 99:99:99.999',
            'Invalid timestamp cue'
        ].join('\n');
        const doc = parseVtt(hostileVtt);

        expect(Object.isFrozen(doc)).toBe(true);
        expect(Object.isFrozen(doc.cues)).toBe(true);
        expect(doc.cues.length).toBe(3);

        for (const cue of doc.cues) {
            expect(['center', 'left', 'right']).toContain(cue.align);
            expect(Number.isFinite(cue.startSec)).toBe(true);
            expect(Number.isFinite(cue.endSec)).toBe(true);
            expect(cue.endSec).toBeGreaterThan(cue.startSec);

            if (cue.linePct !== null) {
                expect(cue.linePct).toBeGreaterThanOrEqual(5);
                expect(cue.linePct).toBeLessThanOrEqual(95);
            }
        }

        expect(parseVttTimestamp('99:99:99.999')).toBeNull();
        expect(parseVttTimestamp('__proto__')).toBeNull();
        assertPrototypeClean();
    });

    test('handles 160 deterministic seeded VTT/SRT mutations with monotonic cues and finite bounds', () => {
        const rng = createSeededRng(0x077f0023);
        const tokens = [
            '\n\n00:00:02.000 --> 00:00:03.500 align:__proto__ line:120%\n',
            '<b><i><u>',
            '</b></i></u>',
            '<00:00:02.500>',
            '<script>',
            '&__proto__;',
            '&#xD800;',
            '&#999999999;',
            '-->',
            'NOTE comment\n',
            'STYLE\n::cue { color: red }\n',
            '\r\n\r\n'
        ];

        for (let i = 0; i < FUZZ_ITERATIONS; i += 1) {
            const mutated = mutateText(rng, SEED_VTT, tokens);
            const doc = parseVtt(mutated);

            expect(Object.isFrozen(doc)).toBe(true);
            expect(Object.isFrozen(doc.cues)).toBe(true);

            for (let c = 0; c < doc.cues.length; c += 1) {
                const cue = doc.cues[c];
                const next = doc.cues[c + 1];

                if (cue === undefined) {
                    continue;
                }

                expect(Number.isFinite(cue.startSec)).toBe(true);
                expect(Number.isFinite(cue.endSec)).toBe(true);
                expect(cue.endSec).toBeGreaterThan(cue.startSec);

                if (cue.linePct !== null) {
                    expect(Number.isFinite(cue.linePct)).toBe(true);
                    expect(cue.linePct).toBeGreaterThanOrEqual(5);
                    expect(cue.linePct).toBeLessThanOrEqual(95);
                }

                if (next !== undefined) {
                    expect(cue.startSec).toBeLessThanOrEqual(next.startSec);
                }
            }

            expect(findActiveVttCues(doc, 2.5)).toBeDefined();
            expect(findActiveVttCues(doc, Number.NaN)).toEqual([]);
        }

        assertPrototypeClean();
    });
});
