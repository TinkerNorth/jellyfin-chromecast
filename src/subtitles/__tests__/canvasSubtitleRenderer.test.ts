// @vitest-environment happy-dom

import { afterEach, describe, expect, test, vi } from 'vitest';
import {
    resolveVttRenderStyle,
    type VttRenderStyle
} from '../../domain/subtitles';
import * as assParser from '../assParser';
import { parseAssSubtitles } from '../assParser';
import { createCanvasSubtitleRenderer } from '../canvasSubtitleRenderer';
import * as pgsParser from '../pgsParser';
import type { PgsCue } from '../pgsParser';

interface ClearRectCall {
    readonly h: number;
    readonly w: number;
    readonly x: number;
    readonly y: number;
}

interface PutImageDataCall {
    readonly data: Uint8ClampedArray;
    readonly height: number;
    readonly width: number;
    readonly x: number;
    readonly y: number;
}

interface DrawImageCall {
    readonly dh: number;
    readonly dw: number;
    readonly dx: number;
    readonly dy: number;
    readonly globalAlpha: number;
    readonly sh: number;
    readonly sw: number;
    readonly sx: number;
    readonly sy: number;
}

interface TextDrawCall {
    readonly direction: string;
    readonly fillStyle: string;
    readonly font: string;
    readonly globalAlpha: number;
    readonly lineJoin: string;
    readonly lineWidth: number;
    readonly shadowColor: string;
    readonly shadowOffsetX: number;
    readonly shadowOffsetY: number;
    readonly strokeStyle: string;
    readonly text: string;
    readonly textAlign: string;
    readonly textBaseline: string;
    readonly x: number;
    readonly y: number;
}

interface FillCall {
    readonly fillStyle: string;
    readonly globalAlpha: number;
}

interface FillRectCall {
    readonly fillStyle: string;
    readonly globalAlpha: number;
    readonly h: number;
    readonly w: number;
    readonly x: number;
    readonly y: number;
}

interface ClipCall {
    readonly fillRule: string;
    readonly rects: readonly Readonly<{
        h: number;
        w: number;
        x: number;
        y: number;
    }>[];
}

interface CanvasContextState {
    direction: CanvasDirection;
    fillStyle: string;
    font: string;
    globalAlpha: number;
    lineJoin: CanvasLineJoin;
    lineWidth: number;
    shadowBlur: number;
    shadowColor: string;
    shadowOffsetX: number;
    shadowOffsetY: number;
    strokeStyle: string;
    textAlign: CanvasTextAlign;
    textBaseline: CanvasTextBaseline;
}

interface RecordedContext2D {
    asCanvasContext(): CanvasRenderingContext2D;
    readonly clearRectCalls: ClearRectCall[];
    readonly clipCalls: ClipCall[];
    readonly drawImageCalls: DrawImageCall[];
    readonly fillCalls: FillCall[];
    readonly fillRectCalls: FillRectCall[];
    readonly fillTextCalls: TextDrawCall[];
    readonly putImageDataCalls: PutImageDataCall[];
    readonly rotateCalls: number[];
    readonly scaleCalls: (readonly [number, number])[];
    readonly strokeTextCalls: TextDrawCall[];
    readonly translateCalls: (readonly [number, number])[];
}

/**
 * Create a deterministic in-memory CanvasRenderingContext2D mock recording every draw and transform call.
 * @returns RecordedContext2D wrapper exposing call logs and typed context view.
 */
function createRecordedContext2D(): RecordedContext2D {
    const clearRectCalls: ClearRectCall[] = [];
    const clipCalls: ClipCall[] = [];
    const drawImageCalls: DrawImageCall[] = [];
    const fillCalls: FillCall[] = [];
    const fillRectCalls: FillRectCall[] = [];
    const fillTextCalls: TextDrawCall[] = [];
    const putImageDataCalls: PutImageDataCall[] = [];
    const rotateCalls: number[] = [];
    const scaleCalls: (readonly [number, number])[] = [];
    const strokeTextCalls: TextDrawCall[] = [];
    const translateCalls: (readonly [number, number])[] = [];
    const stack: CanvasContextState[] = [];
    let currentPathRects: { h: number; w: number; x: number; y: number }[] = [];
    const state: CanvasContextState = {
        direction: 'ltr',
        fillStyle: '#000000',
        font: '10px sans-serif',
        globalAlpha: 1,
        lineJoin: 'miter',
        lineWidth: 1,
        shadowBlur: 0,
        shadowColor: 'transparent',
        shadowOffsetX: 0,
        shadowOffsetY: 0,
        strokeStyle: '#000000',
        textAlign: 'start',
        textBaseline: 'alphabetic'
    };

    const mock = {
        beginPath(): void {
            currentPathRects = [];
        },
        clearRect(x: number, y: number, w: number, h: number): void {
            clearRectCalls.push({ h, w, x, y });
        },
        clip(fillRule?: CanvasFillRule): void {
            clipCalls.push({
                fillRule: fillRule ?? 'nonzero',
                rects: [...currentPathRects]
            });
        },
        closePath(): void {
            return;
        },
        createImageData(width: number, height: number): ImageData {
            return {
                colorSpace: 'srgb',
                data: new Uint8ClampedArray(width * height * 4),
                height,
                width
            };
        },
        get direction(): CanvasDirection {
            return state.direction;
        },
        set direction(value: CanvasDirection) {
            state.direction = value;
        },
        drawImage(
            _image: CanvasImageSource,
            sx: number,
            sy: number,
            sw: number,
            sh: number,
            dx: number,
            dy: number,
            dw: number,
            dh: number
        ): void {
            drawImageCalls.push({
                dh,
                dw,
                dx,
                dy,
                globalAlpha: state.globalAlpha,
                sh,
                sw,
                sx,
                sy
            });
        },
        fill(): void {
            fillCalls.push({
                fillStyle: state.fillStyle,
                globalAlpha: state.globalAlpha
            });
        },
        fillRect(x: number, y: number, w: number, h: number): void {
            fillRectCalls.push({
                fillStyle: state.fillStyle,
                globalAlpha: state.globalAlpha,
                h,
                w,
                x,
                y
            });
        },
        get fillStyle(): string {
            return state.fillStyle;
        },
        set fillStyle(value: string) {
            state.fillStyle = value;
        },
        fillText(text: string, x: number, y: number): void {
            fillTextCalls.push({
                direction: state.direction,
                fillStyle: state.fillStyle,
                font: state.font,
                globalAlpha: state.globalAlpha,
                lineJoin: state.lineJoin,
                lineWidth: state.lineWidth,
                shadowColor: state.shadowColor,
                shadowOffsetX: state.shadowOffsetX,
                shadowOffsetY: state.shadowOffsetY,
                strokeStyle: state.strokeStyle,
                text,
                textAlign: state.textAlign,
                textBaseline: state.textBaseline,
                x,
                y
            });
        },
        get font(): string {
            return state.font;
        },
        set font(value: string) {
            state.font = value;
        },
        get globalAlpha(): number {
            return state.globalAlpha;
        },
        set globalAlpha(value: number) {
            state.globalAlpha = value;
        },
        get lineJoin(): CanvasLineJoin {
            return state.lineJoin;
        },
        set lineJoin(value: CanvasLineJoin) {
            state.lineJoin = value;
        },
        lineTo(_x: number, _y: number): void {
            return;
        },
        get lineWidth(): number {
            return state.lineWidth;
        },
        set lineWidth(value: number) {
            state.lineWidth = value;
        },
        measureText(text: string): Readonly<{ width: number }> {
            return { width: Array.from(text).length * 10 };
        },
        moveTo(_x: number, _y: number): void {
            return;
        },
        putImageData(imageData: ImageData, x: number, y: number): void {
            putImageDataCalls.push({
                data: new Uint8ClampedArray(imageData.data),
                height: imageData.height,
                width: imageData.width,
                x,
                y
            });
        },
        quadraticCurveTo(
            _cpx: number,
            _cpy: number,
            _x: number,
            _y: number
        ): void {
            return;
        },
        rect(x: number, y: number, w: number, h: number): void {
            currentPathRects.push({ h, w, x, y });
        },
        restore(): void {
            const previous = stack.pop();

            if (previous) {
                Object.assign(state, previous);
            }
        },
        rotate(angle: number): void {
            rotateCalls.push(angle);
        },
        save(): void {
            stack.push({ ...state });
        },
        scale(sx: number, sy: number): void {
            scaleCalls.push([sx, sy]);
        },
        get shadowBlur(): number {
            return state.shadowBlur;
        },
        set shadowBlur(value: number) {
            state.shadowBlur = value;
        },
        get shadowColor(): string {
            return state.shadowColor;
        },
        set shadowColor(value: string) {
            state.shadowColor = value;
        },
        get shadowOffsetX(): number {
            return state.shadowOffsetX;
        },
        set shadowOffsetX(value: number) {
            state.shadowOffsetX = value;
        },
        get shadowOffsetY(): number {
            return state.shadowOffsetY;
        },
        set shadowOffsetY(value: number) {
            state.shadowOffsetY = value;
        },
        get strokeStyle(): string {
            return state.strokeStyle;
        },
        set strokeStyle(value: string) {
            state.strokeStyle = value;
        },
        strokeText(text: string, x: number, y: number): void {
            strokeTextCalls.push({
                direction: state.direction,
                fillStyle: state.fillStyle,
                font: state.font,
                globalAlpha: state.globalAlpha,
                lineJoin: state.lineJoin,
                lineWidth: state.lineWidth,
                shadowColor: state.shadowColor,
                shadowOffsetX: state.shadowOffsetX,
                shadowOffsetY: state.shadowOffsetY,
                strokeStyle: state.strokeStyle,
                text,
                textAlign: state.textAlign,
                textBaseline: state.textBaseline,
                x,
                y
            });
        },
        get textAlign(): CanvasTextAlign {
            return state.textAlign;
        },
        set textAlign(value: CanvasTextAlign) {
            state.textAlign = value;
        },
        get textBaseline(): CanvasTextBaseline {
            return state.textBaseline;
        },
        set textBaseline(value: CanvasTextBaseline) {
            state.textBaseline = value;
        },
        translate(tx: number, ty: number): void {
            translateCalls.push([tx, ty]);
        }
    };

    return {
        asCanvasContext(): CanvasRenderingContext2D {
            return mock as unknown as CanvasRenderingContext2D;
        },
        clearRectCalls,
        clipCalls,
        drawImageCalls,
        fillCalls,
        fillRectCalls,
        fillTextCalls,
        putImageDataCalls,
        rotateCalls,
        scaleCalls,
        strokeTextCalls,
        translateCalls
    };
}

/**
 * Create a happy-dom HTMLCanvasElement backed by a recorded 2D context mock and spyable getContext/scratch canvas.
 * @param width - Initial canvas pixel width.
 * @param height - Initial canvas pixel height.
 * @param options - Optional context availability flags.
 * @returns Canvas element, primary recorded context, getContext spy, scratch canvas, and captured scratch contexts.
 */
function createMockCanvas(
    width: number,
    height: number,
    options?: Readonly<{
        nullPrimaryContext?: boolean;
        nullScratchContext?: boolean;
    }>
): Readonly<{
    canvas: HTMLCanvasElement;
    ctx: RecordedContext2D;
    getContextSpy: ReturnType<typeof vi.fn>;
    scratchCanvas: HTMLCanvasElement;
    scratchContexts: RecordedContext2D[];
}> {
    const ctx = createRecordedContext2D();
    const scratch = createRecordedContext2D();
    const scratchContexts: RecordedContext2D[] = [];
    const canvas = document.createElement('canvas');
    const scratchCanvas = document.createElement('canvas');

    canvas.width = width;
    canvas.height = height;

    const getContextSpy = vi.fn((): CanvasRenderingContext2D | null =>
        options?.nullPrimaryContext ? null : ctx.asCanvasContext()
    );

    Object.defineProperty(canvas, 'getContext', {
        configurable: true,
        value: getContextSpy
    });

    Object.defineProperty(scratchCanvas, 'getContext', {
        configurable: true,
        value: (): CanvasRenderingContext2D | null =>
            options?.nullScratchContext ? null : scratch.asCanvasContext()
    });

    vi.spyOn(document, 'createElement').mockImplementation((): HTMLElement => {
        scratchContexts.push(scratch);

        return scratchCanvas;
    });

    return { canvas, ctx, getContextSpy, scratchCanvas, scratchContexts };
}

/**
 * Create a compact lazy PgsCue with RLE data for renderer testing.
 * @param options - Cue timing, video dimensions, palette version, and object placements.
 * @returns Frozen lazy PgsCue.
 */
function makeLazyPgsCue(
    options: Readonly<{
        endSec: number;
        objects?: readonly Readonly<{
            height?: number;
            width?: number;
            x: number;
            y: number;
        }>[];
        paletteVersion?: number;
        startSec: number;
        videoHeight?: number;
        videoWidth?: number;
    }>
): PgsCue {
    const paletteRgba = new Uint32Array(256);

    paletteRgba[1] = 0xff8040ff;

    const placements = options.objects ?? [
        { height: 1, width: 2, x: 100, y: 200 }
    ];

    return Object.freeze({
        endSec: options.endSec,
        objects: Object.freeze(
            placements.map((placement, index) => {
                const width = placement.width ?? 2;
                const height = placement.height ?? 1;
                const rle: number[] = [];

                for (let row = 0; row < height; row += 1) {
                    for (let col = 0; col < width; col += 1) {
                        rle.push(1);
                    }

                    rle.push(0, 0);
                }

                return Object.freeze({
                    cropHeight: 0,
                    cropped: false,
                    cropWidth: 0,
                    cropX: 0,
                    cropY: 0,
                    height,
                    objectId: index + 1,
                    paletteId: 0,
                    rleData: new Uint8Array(rle),
                    width,
                    window: null,
                    windowId: 0,
                    x: placement.x,
                    y: placement.y
                });
            })
        ),
        palette: Object.freeze({
            id: 0,
            rgba: paletteRgba,
            version: options.paletteVersion ?? 0
        }),
        paletteUpdateOnly: false,
        startSec: options.startSec,
        videoHeight: options.videoHeight ?? 1080,
        videoWidth: options.videoWidth ?? 1920
    });
}

describe('createCanvasSubtitleRenderer', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    test('defers 2D context allocation lazily until first active draw and releases scratch canvas on clear/dispose', () => {
        const { canvas, ctx, getContextSpy, scratchCanvas } = createMockCanvas(
            1920,
            1080
        );
        const renderer = createCanvasSubtitleRenderer(canvas);

        expect(getContextSpy).toHaveBeenCalledTimes(0);

        renderer.renderAtTime(1);
        renderer.setPgsTrack([makeLazyPgsCue({ endSec: 5, startSec: 2 })]);
        renderer.renderAtTime(0.5);
        expect(getContextSpy).toHaveBeenCalledTimes(0);

        renderer.clear();
        expect(getContextSpy).toHaveBeenCalledTimes(0);

        renderer.setPgsTrack([makeLazyPgsCue({ endSec: 5, startSec: 2 })]);
        renderer.renderAtTime(3.0);
        expect(getContextSpy).toHaveBeenCalledTimes(1);
        expect(scratchCanvas.width).toBe(2);
        expect(scratchCanvas.height).toBe(1);

        renderer.clear();
        expect(scratchCanvas.width).toBe(0);
        expect(scratchCanvas.height).toBe(0);
        expect(ctx.clearRectCalls).toHaveLength(2);

        renderer.dispose();
        expect(ctx.clearRectCalls).toHaveLength(3);
    });

    test('degrades safely to no-op when canvas.getContext("2d") returns null', () => {
        const { canvas } = createMockCanvas(1280, 720, {
            nullPrimaryContext: true
        });
        const renderer = createCanvasSubtitleRenderer(canvas);
        const assDoc = parseAssSubtitles(
            '[Events]\nFormat: Start, End, Text\nDialogue: 0:00:00.00,0:00:05.00,Hello'
        );

        expect(() => {
            renderer.setPgsTrack([makeLazyPgsCue({ endSec: 5, startSec: 1 })]);
            renderer.renderAtTime(2);
            renderer.setAssTrack(assDoc);
            renderer.renderAtTime(2);
            renderer.clear();
            renderer.dispose();
        }).not.toThrow();
    });

    test('composites overlapping PGS objects via scratch drawImage, preserves 4:3/ultrawide aspect ratios, and caches decoded bitmaps in an 8-entry LRU', () => {
        const { canvas, ctx, scratchContexts } = createMockCanvas(1920, 1080);
        const renderer = createCanvasSubtitleRenderer(canvas);
        const decodeSpy = vi.spyOn(pgsParser, 'decodePgsCueBitmaps');
        const overlapCue = makeLazyPgsCue({
            endSec: 2,
            objects: [
                { height: 2, width: 4, x: 100, y: 900 },
                { height: 2, width: 4, x: 101, y: 900 }
            ],
            startSec: 1
        });
        const pillarboxCue = makeLazyPgsCue({
            endSec: 4,
            objects: [{ height: 2, width: 4, x: 10, y: 20 }],
            startSec: 3,
            videoHeight: 1080,
            videoWidth: 1440
        });
        const zeroDimsCue = makeLazyPgsCue({
            endSec: 6,
            objects: [{ height: 1, width: 2, x: 10, y: 20 }],
            startSec: 5,
            videoHeight: 0,
            videoWidth: 0
        });

        renderer.setPgsTrack([overlapCue, pillarboxCue, zeroDimsCue]);

        renderer.renderAtTime(1.5);
        expect(ctx.putImageDataCalls).toHaveLength(0);
        expect(ctx.drawImageCalls).toHaveLength(2);
        expect(ctx.drawImageCalls[0]).toMatchObject({
            dh: 2,
            dw: 4,
            dx: 100,
            dy: 900
        });
        expect(ctx.drawImageCalls[1]).toMatchObject({
            dh: 2,
            dw: 4,
            dx: 101,
            dy: 900
        });
        expect(scratchContexts).toHaveLength(1);

        renderer.renderAtTime(1.8);
        expect(ctx.drawImageCalls).toHaveLength(2);

        renderer.renderAtTime(3.5);
        expect(ctx.drawImageCalls).toHaveLength(3);
        expect(ctx.drawImageCalls[2]).toMatchObject({
            dh: 2,
            dw: 4,
            dx: 250,
            dy: 20
        });

        renderer.setVideoAspectRatio(2.4);
        renderer.renderAtTime(3.5);
        expect(ctx.drawImageCalls).toHaveLength(4);
        expect(ctx.drawImageCalls[3]?.dy).toBeGreaterThan(140);

        renderer.setVideoAspectRatio(null);
        renderer.renderAtTime(5.5);
        expect(ctx.drawImageCalls).toHaveLength(5);
        expect(ctx.drawImageCalls[4]).toMatchObject({
            dh: 1,
            dw: 2,
            dx: 10,
            dy: 20
        });

        renderer.renderAtTime(7.0);
        renderer.renderAtTime(7.5);
        expect(ctx.clearRectCalls).toHaveLength(5);

        decodeSpy.mockClear();

        const manyCues: PgsCue[] = [];

        for (let idx = 0; idx < 10; idx += 1) {
            manyCues.push(
                makeLazyPgsCue({
                    endSec: idx * 2 + 1,
                    startSec: idx * 2
                })
            );
        }

        renderer.setPgsTrack(manyCues);

        for (let idx = 0; idx < 8; idx += 1) {
            renderer.renderAtTime(idx * 2 + 0.5);
        }

        expect(decodeSpy).toHaveBeenCalledTimes(8);

        renderer.renderAtTime(0.5);
        expect(decodeSpy).toHaveBeenCalledTimes(8);

        renderer.renderAtTime(16.5);
        expect(decodeSpy).toHaveBeenCalledTimes(9);

        renderer.renderAtTime(0.5);
        expect(decodeSpy).toHaveBeenCalledTimes(9);

        renderer.renderAtTime(2.5);
        expect(decodeSpy).toHaveBeenCalledTimes(10);
    });

    test('skips PGS bitmaps safely when scratch canvas 2D context is unavailable', () => {
        const { canvas, ctx } = createMockCanvas(960, 540, {
            nullScratchContext: true
        });
        const renderer = createCanvasSubtitleRenderer(canvas);

        renderer.setPgsTrack([makeLazyPgsCue({ endSec: 5, startSec: 1 })]);
        renderer.renderAtTime(2);

        expect(ctx.clearRectCalls).toHaveLength(1);
        expect(ctx.drawImageCalls).toHaveLength(0);
    });

    test('renders ASS cues across all 9 numpad alignments, honors setVerticalPosition, and stacks overlapping cues cleanly', () => {
        const { canvas, ctx } = createMockCanvas(1280, 720);
        const renderer = createCanvasSubtitleRenderer(canvas);
        const lines = [
            '[Script Info]',
            'PlayResX: 1280',
            'PlayResY: 720',
            '[V4+ Styles]',
            'Format: Name, Fontname, Fontsize, PrimaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, Alignment, MarginL, MarginR, MarginV, Outline, Shadow, BorderStyle',
            'Style: Default, Arial, 20, &H00FFFFFF, &H00000000, &H00000000, 0, 0, 0, 0, 2, 40, 60, 50, 2, 2, 1',
            '[Events]',
            'Format: Layer, Start, End, Style, Text'
        ];

        for (let alignment = 1; alignment <= 9; alignment += 1) {
            const startSec = alignment;
            const endSec = alignment + 0.9;

            lines.push(
                `Dialogue: 0,0:00:0${startSec}.00,0:00:0${endSec}0,Default,{\\an${alignment}}0123456789`
            );
        }

        lines.push(
            'Dialogue: 0,0:00:20.00,0:00:22.00,Default,{\\an2}BottomOne',
            'Dialogue: 1,0:00:20.00,0:00:22.00,Default,{\\an2}BottomTwo',
            'Dialogue: 0,0:00:23.00,0:00:25.00,Default,{\\an8}TopOne',
            'Dialogue: 1,0:00:23.00,0:00:25.00,Default,{\\an8}TopTwo',
            'Dialogue: 0,0:00:26.00,0:00:28.00,Default,{\\an5}MidOne',
            'Dialogue: 1,0:00:26.00,0:00:28.00,Default,{\\an5}MidTwo'
        );

        const doc = parseAssSubtitles(lines.join('\n'));

        renderer.setAssTrack(doc);

        const expectedByAlignment: readonly (readonly [
            number,
            number,
            number
        ])[] = [
            [1, 40, 645],
            [2, 580, 645],
            [3, 1120, 645],
            [4, 40, 347.5],
            [5, 580, 347.5],
            [6, 1120, 347.5],
            [7, 40, 50],
            [8, 580, 50],
            [9, 1120, 50]
        ];

        for (const [alignment, expectedX, expectedY] of expectedByAlignment) {
            const beforeCount = ctx.fillTextCalls.length;

            renderer.renderAtTime(alignment + 0.1);
            expect(ctx.fillTextCalls).toHaveLength(beforeCount + 1);
            expect(ctx.fillTextCalls[beforeCount]?.x).toBeCloseTo(expectedX, 5);
            expect(ctx.fillTextCalls[beforeCount]?.y).toBeCloseTo(expectedY, 5);
        }

        const beforeBottomStack = ctx.fillTextCalls.length;

        renderer.renderAtTime(21.0);
        expect(ctx.fillTextCalls[beforeBottomStack]?.y).toBeCloseTo(645, 5);
        expect(ctx.fillTextCalls[beforeBottomStack + 1]?.y).toBeCloseTo(620, 5);

        const beforeTopStack = ctx.fillTextCalls.length;

        renderer.renderAtTime(24.0);
        expect(ctx.fillTextCalls[beforeTopStack]?.y).toBeCloseTo(50, 5);
        expect(ctx.fillTextCalls[beforeTopStack + 1]?.y).toBeCloseTo(75, 5);

        const beforeMidStack = ctx.fillTextCalls.length;

        renderer.renderAtTime(27.0);
        expect(ctx.fillTextCalls[beforeMidStack]?.y).toBeCloseTo(347.5, 5);
        expect(ctx.fillTextCalls[beforeMidStack + 1]?.y).toBeCloseTo(372.5, 5);

        renderer.setVerticalPosition(80);
        renderer.setVerticalPosition(80);

        const beforeVertPos = ctx.fillTextCalls.length;

        renderer.renderAtTime(2.1);
        expect(ctx.fillTextCalls[beforeVertPos]?.y).toBeCloseTo(
            720 * 0.8 - 25,
            5
        );

        renderer.setVerticalPosition(Number.NaN);

        const beforeResetVert = ctx.fillTextCalls.length;

        renderer.renderAtTime(2.1);
        expect(ctx.fillTextCalls[beforeResetVert]?.y).toBeCloseTo(645, 5);
    });

    test('wraps CJK/long unbroken tokens at character boundaries, respects WrapStyle=2, and draws RTL Arabic/Hebrew cleanly', () => {
        const { canvas, ctx } = createMockCanvas(200, 100);
        const renderer = createCanvasSubtitleRenderer(canvas);
        const doc = parseAssSubtitles(
            [
                '[Script Info]',
                'PlayResX: 200',
                'PlayResY: 100',
                '[V4+ Styles]',
                'Format: Name, Fontname, Fontsize, MarginL, MarginR, MarginV, Outline, Shadow',
                'Style: Default, Arial, 16, 20, 20, 10, 0, 0',
                '[Events]',
                'Format: Layer, Start, End, Style, Text',
                'Dialogue: 0,0:00:01.00,0:00:02.00,Default,{\\pos(100,50)\\an8}TopPos\\N\\NSecond',
                'Dialogue: 0,0:00:01.50,0:00:02.00,Default,{\\pos(100,50)\\an5}MidPos',
                'Dialogue: 0,0:00:02.00,0:00:03.00,Default,{\\pos(100,50)\\an2}BotPos',
                'Dialogue: 0,0:00:03.00,0:00:04.00,Default,   AlphaBetaGamma Delta\\hZeta',
                'Dialogue: 0,0:00:05.00,0:00:06.00,Default,A あいうえおかきくけこさしすせそたちつてと',
                'Dialogue: 0,0:00:06.00,0:00:07.00,Default,{\\b1}あいうえおかきくけこさしすせそた{\\b0}ちつてとなにぬねのはひふへほまみむ',
                'Dialogue: 0,0:00:07.00,0:00:08.00,Default,{\\fsp2}あいうえおかきくけこさしすせそ',
                'Dialogue: 0,0:00:09.00,0:00:10.00,Default,123 {\\b1}שלום {\\b0}עולם',
                'Dialogue: 0,0:00:11.00,0:00:12.00,Default,12345',
                'Dialogue: 0,0:00:13.00,0:00:14.00,Default,{\\b1}   {\\b0}'
            ].join('\n')
        );

        renderer.setAssTrack(doc);

        renderer.renderAtTime(1.2);
        expect(ctx.fillTextCalls[0]?.y).toBeCloseTo(50, 5);
        expect(
            (ctx.fillTextCalls[1]?.y ?? 0) - (ctx.fillTextCalls[0]?.y ?? 0)
        ).toBeGreaterThan(35);

        renderer.renderAtTime(1.7);
        expect(ctx.fillTextCalls.at(-1)?.text).toBe('MidPos');
        expect(ctx.fillTextCalls.at(-1)?.y).toBeCloseTo(40, 5);

        const beforeBotPos = ctx.fillTextCalls.length;

        renderer.renderAtTime(2.5);
        expect(ctx.fillTextCalls[beforeBotPos]?.y).toBeCloseTo(30, 5);

        const beforeWrap = ctx.fillTextCalls.length;

        renderer.renderAtTime(3.5);
        expect(
            ctx.fillTextCalls.slice(beforeWrap).map((call) => call.text)
        ).toEqual(['AlphaBetaGamma', ' ', 'Delta\u00A0Zeta']);

        const beforeCjk = ctx.fillTextCalls.length;

        renderer.renderAtTime(5.5);

        const cjkLines = ctx.fillTextCalls.slice(beforeCjk);

        expect(cjkLines.length).toBeGreaterThanOrEqual(3);
        expect(cjkLines.map((call) => call.text).join('')).toBe(
            'A あいうえおかきくけこさしすせそたちつてと'
        );

        const beforeMixedCjk = ctx.fillTextCalls.length;

        renderer.renderAtTime(6.5);
        expect(
            ctx.fillTextCalls
                .slice(beforeMixedCjk)
                .map((call) => call.text)
                .join('')
        ).toBe(
            'あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむ'
        );

        const beforeCjkSpacing = ctx.fillTextCalls.length;

        renderer.renderAtTime(7.5);
        expect(ctx.fillTextCalls.length).toBeGreaterThan(beforeCjkSpacing);

        const beforeRtl = ctx.fillTextCalls.length;

        renderer.renderAtTime(9.5);

        const rtlDraws = ctx.fillTextCalls.slice(beforeRtl);

        expect(rtlDraws.map((call) => call.text)).toEqual([
            '123',
            ' ',
            'שלום',
            ' ',
            'עולם'
        ]);
        expect(rtlDraws[0]?.direction).toBe('rtl');
        expect(rtlDraws[0]?.textAlign).toBe('right');
        expect((rtlDraws[0]?.x ?? 0) > (rtlDraws[2]?.x ?? 0)).toBe(true);
        expect((rtlDraws[2]?.x ?? 0) > (rtlDraws[4]?.x ?? 0)).toBe(true);

        const beforeDigits = ctx.fillTextCalls.length;

        renderer.renderAtTime(11.5);
        expect(ctx.fillTextCalls[beforeDigits]?.direction).toBe('ltr');

        const beforeSpaces = ctx.fillTextCalls.length;

        renderer.renderAtTime(13.5);
        expect(ctx.fillTextCalls).toHaveLength(beforeSpaces);

        const noWrapDoc = parseAssSubtitles(
            [
                '[Script Info]',
                'PlayResX: 200',
                'PlayResY: 100',
                'WrapStyle: 2',
                '[Events]',
                'Format: Start, End, Text',
                'Dialogue: 0:00:01.00,0:00:02.00,VeryLongLineThatShouldNotAutoWrapAtAll'
            ].join('\n')
        );

        renderer.setAssTrack(noWrapDoc);

        const beforeNoWrap = ctx.fillTextCalls.length;

        renderer.renderAtTime(1.5);
        expect(ctx.fillTextCalls.slice(beforeNoWrap)).toHaveLength(1);
    });

    test('renders alpha-safe stroke+fill via scratch canvas, opaque BorderStyle=3 boxes, escaped fonts, transforms, clip/iclip, and karaoke sweeps', () => {
        const { canvas, ctx, scratchContexts } = createMockCanvas(1280, 720);
        const renderer = createCanvasSubtitleRenderer(canvas);
        const doc = parseAssSubtitles(
            [
                '[Script Info]',
                'PlayResX: 1280',
                'PlayResY: 720',
                'ScaledBorderAndShadow: no',
                '[V4+ Styles]',
                'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, Alignment, MarginL, MarginR, MarginV, Outline, Shadow, BorderStyle',
                'Style: Outlined, Inter "Quote"\\Test, 30, &H00FFFFFF, &H0000FFFF, &H000000FF, &H80000000, 1, 1, 1, 1, 2, 10, 10, 10, 3, 4, 1',
                'Style: BoxOutline, Inter, 30, &H00FFFFFF, &H0000FFFF, &H00112233, &H80000000, 0, 0, 0, 0, 2, 10, 10, 10, 2, 5, 3',
                'Style: BoxFallback, Inter, 30, &H00FFFFFF, &H0000FFFF, &HFF000000, &H80445566, 0, 0, 0, 0, 2, 10, 10, 10, 2, 5, 3',
                '[Events]',
                'Format: Layer, Start, End, Style, Text',
                'Dialogue: 0,0:00:01.00,0:00:05.00,Outlined,{\\fad(1000,1000)\\frz30\\fscx120\\fscy80\\fsp2\\clip(10,20,300,400)}FadeRot',
                'Dialogue: 0,0:00:06.00,0:00:07.00,BoxOutline,BoxWithOutline\\N\\NSecond',
                'Dialogue: 0,0:00:08.00,0:00:09.00,BoxFallback,{\\iclip(10,20,300,400)\\fn   }FallbackBox',
                'Dialogue: 0,0:00:10.00,0:00:14.00,Outlined,{\\kf100}Sweep{\\ko100\\u1}Later',
                'Dialogue: 0,0:00:15.00,0:00:19.00,Outlined,{\\kf100}שלום',
                'Dialogue: 0,0:00:20.00,0:00:22.00,Outlined,{\\alpha&HFF&}Invisible{\\alpha&H00&}Visible',
                'Dialogue: 0,0:00:23.00,0:00:24.00,BoxOutline,{\\frz20\\u1}RotOnly{\\frz0\\u0\\fscy120\\s1}ScaleYStrike'
            ].join('\n')
        );

        renderer.setAssTrack(doc);

        renderer.renderAtTime(1.0);
        expect(ctx.fillTextCalls).toHaveLength(0);

        renderer.renderAtTime(1.5);
        expect(ctx.clipCalls).toHaveLength(1);
        expect(ctx.clipCalls[0]?.fillRule).toBe('nonzero');
        expect(ctx.drawImageCalls).toHaveLength(1);
        expect(ctx.drawImageCalls[0]?.globalAlpha).toBeCloseTo(0.5, 4);

        const scratchCtx = scratchContexts[0];

        expect(scratchCtx?.rotateCalls).toHaveLength(1);
        expect(scratchCtx?.scaleCalls).toEqual([[1.2, 0.8]]);
        expect(scratchCtx?.strokeTextCalls[0]?.font).toBe(
            'italic bold 30px "Inter \\"Quote\\"\\\\Test", sans-serif'
        );
        expect(scratchCtx?.strokeTextCalls[0]?.globalAlpha).toBe(1);

        renderer.renderAtTime(2.5);
        expect(ctx.strokeTextCalls.length).toBeGreaterThan(0);

        const rectsBeforeBox = ctx.fillRectCalls.length;

        renderer.renderAtTime(6.5);
        expect(ctx.fillRectCalls[rectsBeforeBox]?.fillStyle).toBe(
            'rgba(51, 34, 17, 1)'
        );
        expect(ctx.fillTextCalls.at(-1)?.shadowOffsetX).toBe(0);

        const rectsBeforeFallback = ctx.fillRectCalls.length;

        renderer.renderAtTime(8.5);
        expect(ctx.fillRectCalls[rectsBeforeFallback]?.fillStyle).toBe(
            'rgba(102, 85, 68, 0.498)'
        );
        expect(ctx.clipCalls.at(-1)?.fillRule).toBe('evenodd');
        expect(ctx.fillTextCalls.at(-1)?.font).toBe('30px "Inter", sans-serif');

        const baseCue = doc.cues[2];
        const baseSpan = baseCue?.spans[0];

        if (baseCue && baseSpan) {
            renderer.setAssTrack(
                Object.freeze({
                    ...doc,
                    cues: Object.freeze([
                        Object.freeze({
                            ...baseCue,
                            spans: Object.freeze([
                                Object.freeze({
                                    ...baseSpan,
                                    fontName: '   '
                                })
                            ])
                        })
                    ])
                })
            );
            renderer.renderAtTime(8.5);
            expect(ctx.fillTextCalls.at(-1)?.font).toBe(
                '30px "Arial", sans-serif'
            );
            renderer.setAssTrack(doc);
        }

        const clipsBeforeKaraoke = ctx.clipCalls.length;

        renderer.renderAtTime(10.5);
        expect(ctx.clipCalls.length).toBeGreaterThan(clipsBeforeKaraoke);

        const laterFill = ctx.fillTextCalls.at(-1);

        expect(laterFill?.text).toBe('Later');
        expect(laterFill?.fillStyle).toBe('rgba(255, 255, 0, 1)');

        renderer.renderAtTime(15.5);
        expect(ctx.fillTextCalls.at(-1)?.direction).toBe('rtl');

        const fillsBeforeAlphaZero = ctx.fillTextCalls.length;

        renderer.renderAtTime(21.0);
        expect(
            ctx.fillTextCalls
                .slice(fillsBeforeAlphaZero)
                .map((call) => call.text)
        ).toEqual(['Visible']);

        renderer.renderAtTime(23.5);
        expect(ctx.rotateCalls.length).toBeGreaterThanOrEqual(1);
        expect(ctx.scaleCalls.at(-1)).toEqual([1, 1.2]);

        const clearsBeforeGap = ctx.clearRectCalls.length;

        renderer.renderAtTime(99.0);
        expect(ctx.clearRectCalls).toHaveLength(clearsBeforeGap + 1);
        renderer.renderAtTime(100.0);
        expect(ctx.clearRectCalls).toHaveLength(clearsBeforeGap + 1);
    });

    test('falls back to direct draw for semi-transparent stroked ASS text when scratch context is null', () => {
        const { canvas, ctx } = createMockCanvas(640, 360, {
            nullScratchContext: true
        });
        const renderer = createCanvasSubtitleRenderer(canvas);
        const doc = parseAssSubtitles(
            '[Events]\nFormat: Start, End, Text\nDialogue: 0:00:00.00,0:00:04.00,{\\fad(1000,0)}DirectFallback'
        );

        renderer.setAssTrack(doc);
        renderer.renderAtTime(0.5);

        expect(ctx.drawImageCalls).toHaveLength(0);
        expect(ctx.strokeTextCalls).toHaveLength(1);
        expect(ctx.fillTextCalls).toHaveLength(1);
        expect(ctx.fillTextCalls[0]?.globalAlpha).toBeCloseTo(0.5, 4);
    });

    test('manages smooth rAF animation loops for animated ASS tracks and stops cleanly on pause, track switch, clear, and dispose', () => {
        const { canvas, ctx } = createMockCanvas(640, 360);
        const queuedFrames = new Map<number, FrameRequestCallback>();
        let nextFrameId = 1;
        const requestAnimationFrame = vi.fn(
            (onFrame: FrameRequestCallback): number => {
                const id = nextFrameId;

                nextFrameId += 1;
                queuedFrames.set(id, onFrame);

                return id;
            }
        );
        const cancelAnimationFrame = vi.fn((handle: number): void => {
            queuedFrames.delete(handle);
        });
        const renderer = createCanvasSubtitleRenderer(canvas, {
            cancelAnimationFrame,
            requestAnimationFrame
        });
        const staticDoc = parseAssSubtitles(
            '[Events]\nFormat: Start, End, Text\nDialogue: 0:00:00.00,0:00:05.00,StaticLine'
        );
        const animatedDoc = parseAssSubtitles(
            '[Events]\nFormat: Start, End, Text\nDialogue: 0:00:00.00,0:00:05.00,{\\move(0,0,100,100)}Moving'
        );

        let nowSec = 1.0;
        const getTime = (): number => nowSec;

        renderer.setAssTrack(staticDoc);
        renderer.startAnimationLoop(getTime);
        expect(requestAnimationFrame).toHaveBeenCalledTimes(0);

        renderer.setAssTrack(animatedDoc);
        expect(requestAnimationFrame).toHaveBeenCalledTimes(1);

        const firstFrame = queuedFrames.get(1);

        nowSec = 2.0;
        firstFrame?.(16);
        expect(requestAnimationFrame).toHaveBeenCalledTimes(2);
        expect(ctx.fillTextCalls.at(-1)?.text).toBe('Moving');

        const staleFrame = queuedFrames.get(2);

        renderer.stopAnimationLoop();
        expect(cancelAnimationFrame).toHaveBeenCalledWith(2);

        staleFrame?.(32);
        expect(requestAnimationFrame).toHaveBeenCalledTimes(2);

        renderer.startAnimationLoop(getTime);
        expect(requestAnimationFrame).toHaveBeenCalledTimes(3);

        renderer.setPgsTrack([makeLazyPgsCue({ endSec: 5, startSec: 0 })]);
        expect(cancelAnimationFrame).toHaveBeenCalledWith(3);

        renderer.setAssTrack(animatedDoc);
        expect(requestAnimationFrame).toHaveBeenCalledTimes(4);

        renderer.dispose();
        expect(cancelAnimationFrame).toHaveBeenCalledWith(4);

        renderer.setAssTrack(animatedDoc);
        renderer.setPgsTrack([]);
        renderer.setVerticalPosition(50);
        renderer.setVideoAspectRatio(1.5);
        renderer.invalidateCache();
        renderer.startAnimationLoop(getTime);
        renderer.renderAtTime(1.0);
        renderer.clear();
        renderer.dispose();
        expect(requestAnimationFrame).toHaveBeenCalledTimes(4);
    });

    test('expands vertical scratch padding proportionally to scaleY for tall faded text, supports invalidateCache, and skips static span re-evaluation across rAF frames', () => {
        const { canvas, ctx, scratchCanvas, scratchContexts } =
            createMockCanvas(1280, 720);
        const queuedFrames = new Map<number, FrameRequestCallback>();
        let nextFrameId = 1;
        const renderer = createCanvasSubtitleRenderer(canvas, {
            cancelAnimationFrame: (handle: number): void => {
                queuedFrames.delete(handle);
            },
            requestAnimationFrame: (onFrame: FrameRequestCallback): number => {
                const id = nextFrameId;

                nextFrameId += 1;
                queuedFrames.set(id, onFrame);

                return id;
            }
        });
        const doc = parseAssSubtitles(
            [
                '[Script Info]',
                'PlayResX: 1280',
                'PlayResY: 720',
                'ScaledBorderAndShadow: no',
                '[V4+ Styles]',
                'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, Alignment, MarginL, MarginR, MarginV, Outline, Shadow, BorderStyle',
                'Style: Tall, Arial, 40, &H00FFFFFF, &H0000FFFF, &H00000000, &H80000000, 0, 0, 0, 0, 2, 20, 20, 40, 2, 2, 1',
                '[Events]',
                'Format: Layer, Start, End, Style, Text',
                'Dialogue: 0,0:00:01.00,0:00:05.00,Tall,{\\fad(1000,0)\\fscy200}TallFade',
                'Dialogue: 0,0:00:06.00,0:00:10.00,Tall,StaticLine',
                'Dialogue: 1,0:00:08.00,0:00:10.00,Tall,SecondStatic',
                'Dialogue: 0,0:00:11.00,0:00:14.00,Tall,DifferentStatic'
            ].join('\n')
        );
        const evalSpanSpy = vi.spyOn(assParser, 'evaluateAssSpanStyle');

        renderer.setAssTrack(doc);

        // Tall \fad + \fscy200: fontSizePx=40, scaleY=200 (2x), lineHeight=40*2*1.25=100
        // baseEdgePad = 2*2 + 2 + 4 = 10; verticalScaleOverhang = 40*(2-1)/2 = 20
        // padY = ceil(10*2 + 20) = 40 -> scratch.height = 100 + 80 = 180 (zero top clip!)
        renderer.renderAtTime(1.5);
        expect(ctx.drawImageCalls).toHaveLength(1);
        expect(scratchCanvas.height).toBe(180);
        expect(ctx.drawImageCalls[0]?.sh).toBe(180);
        expect(ctx.drawImageCalls[0]?.dh).toBe(180);
        expect(scratchContexts[0]?.strokeTextCalls[0]?.y).toBe(40);

        // Animated cue plateau (fadeOpacity=1 at t=2.5 and t=3.0) hits renderKey === lastRenderKey memoization
        renderer.renderAtTime(2.5);

        const clearsAfterPlateauFirst = ctx.clearRectCalls.length;

        renderer.renderAtTime(3.0);
        expect(ctx.clearRectCalls).toHaveLength(clearsAfterPlateauFirst);

        // Static cue fast path during rAF loop: skips span evaluation and canvas redraw on unchanged cues
        let nowSec = 6.5;

        renderer.startAnimationLoop(() => nowSec);

        const fillsAfterStaticFirst = ctx.fillTextCalls.length;
        const evalCallsAfterStaticFirst = evalSpanSpy.mock.calls.length;

        nowSec = 6.6;
        queuedFrames.get(1)?.(16);
        expect(ctx.fillTextCalls).toHaveLength(fillsAfterStaticFirst);
        expect(evalSpanSpy).toHaveBeenCalledTimes(evalCallsAfterStaticFirst);

        // Canvas resize invalidates viewportKey and forces redraw on the same static cue
        canvas.width = 1920;
        renderer.renderAtTime(6.6);
        expect(ctx.fillTextCalls.length).toBeGreaterThan(fillsAfterStaticFirst);

        // invalidateCache() forces immediate redraw (e.g. after async MKV font load) on same timestamp
        const fillsBeforeInvalidate = ctx.fillTextCalls.length;

        renderer.invalidateCache();
        renderer.renderAtTime(6.6);
        expect(ctx.fillTextCalls.length).toBeGreaterThan(fillsBeforeInvalidate);

        // Adding an overlapping second static cue (length mismatch) triggers fresh redraw
        const fillsBeforeOverlap = ctx.fillTextCalls.length;

        renderer.renderAtTime(8.5);
        expect(ctx.fillTextCalls.length).toBe(fillsBeforeOverlap + 2);

        // Transitioning to a different single static cue (reference mismatch) triggers fresh redraw
        renderer.renderAtTime(6.5);

        const fillsBeforeDifferent = ctx.fillTextCalls.length;

        renderer.renderAtTime(12.0);
        expect(ctx.fillTextCalls.length).toBe(fillsBeforeDifferent + 1);
        expect(ctx.fillTextCalls.at(-1)?.text).toBe('DifferentStatic');

        renderer.dispose();
    });

    test('uses globalThis rAF defaults when options are omitted and handles missing globalThis rAF safely', () => {
        const { canvas } = createMockCanvas(640, 360);
        const animatedDoc = parseAssSubtitles(
            '[Events]\nFormat: Start, End, Text\nDialogue: 0:00:00.00,0:00:05.00,{\\fad(500,500)}Fade'
        );
        const rafSpy = vi
            .spyOn(globalThis, 'requestAnimationFrame')
            .mockReturnValue(77);
        const cafSpy = vi
            .spyOn(globalThis, 'cancelAnimationFrame')
            .mockImplementation(() => undefined);

        const defaultRenderer = createCanvasSubtitleRenderer(canvas);

        defaultRenderer.setAssTrack(animatedDoc);
        defaultRenderer.startAnimationLoop(() => 0.25);
        expect(rafSpy).toHaveBeenCalledTimes(1);
        defaultRenderer.stopAnimationLoop();
        expect(cafSpy).toHaveBeenCalledWith(77);
        defaultRenderer.dispose();

        const originalRaf = globalThis.requestAnimationFrame;
        const originalCaf = globalThis.cancelAnimationFrame;

        try {
            Object.defineProperty(globalThis, 'requestAnimationFrame', {
                configurable: true,
                value: undefined
            });
            Object.defineProperty(globalThis, 'cancelAnimationFrame', {
                configurable: true,
                value: undefined
            });

            const noRafRenderer = createCanvasSubtitleRenderer(canvas);

            noRafRenderer.setAssTrack(animatedDoc);
            noRafRenderer.startAnimationLoop(() => 0.25);
            noRafRenderer.stopAnimationLoop();
            noRafRenderer.dispose();
        } finally {
            Object.defineProperty(globalThis, 'requestAnimationFrame', {
                configurable: true,
                value: originalRaf
            });
            Object.defineProperty(globalThis, 'cancelAnimationFrame', {
                configurable: true,
                value: originalCaf
            });
        }
    });

    test('renders WebVTT cues with style caching, rounded background pills, all 5 edge types, inline bold/italic/underline, and live setVttStyle updates', () => {
        const { canvas, ctx, getContextSpy } = createMockCanvas(1920, 1080);
        const renderer = createCanvasSubtitleRenderer(canvas);
        const vtt = [
            'WEBVTT',
            '',
            '00:00:01.000 --> 00:00:05.000',
            '<b>Bold</b> <i>Italic</i> <u>Under</u>',
            '',
            '00:00:06.000 --> 00:00:09.000 align:left line:15%',
            'Top Left',
            '',
            '00:00:10.000 --> 00:00:14.000 align:right',
            'Right Aligned'
        ].join('\n');

        // Calling setVttStyle before VTT track is loaded is safely ignored
        renderer.setVttStyle(resolveVttRenderStyle(null));

        // Loading VTT defers 2D context allocation; updating style before first render does not draw yet
        const outlineStyle: VttRenderStyle = {
            backgroundColor: '#000000BF',
            edgeColor: '#111111FF',
            edgeType: 'OUTLINE',
            fontFamily: 'Roboto',
            fontScale: 1.2,
            foregroundColor: '#B8B8B8FF',
            verticalOffsetPct: 5
        };

        renderer.loadVtt(vtt);
        renderer.setVttStyle(outlineStyle);
        renderer.renderAtTime(0.5);
        expect(getContextSpy).toHaveBeenCalledTimes(0);

        renderer.renderAtTime(2.0);
        expect(getContextSpy).toHaveBeenCalledTimes(1);
        expect(ctx.fillCalls).toHaveLength(1);
        expect(ctx.fillCalls[0]?.fillStyle).toBe('#000000BF');
        expect(ctx.strokeTextCalls.length).toBeGreaterThanOrEqual(3);
        expect(ctx.strokeTextCalls[0]?.strokeStyle).toBe('#111111FF');
        expect(ctx.strokeTextCalls[0]?.font).toBe(
            'bold 62px "Roboto", sans-serif'
        );
        expect(ctx.fillTextCalls[0]?.fillStyle).toBe('#B8B8B8FF');
        expect(
            ctx.fillTextCalls.some((c) => c.font.startsWith('italic '))
        ).toBe(true);
        expect(ctx.fillRectCalls).toHaveLength(1);

        // Unchanged active cue + style signature skips repaint
        const clearsAfterFirst = ctx.clearRectCalls.length;

        renderer.renderAtTime(2.5);
        expect(ctx.clearRectCalls).toHaveLength(clearsAfterFirst);

        // setVttStyle re-renders immediately at the active timestamp across every edgeType and background alpha variant
        const edgeVariants: readonly Readonly<{
            backgroundColor: string;
            edgeType: VttRenderStyle['edgeType'];
            expectBackground: boolean;
        }>[] = [
            {
                backgroundColor: '#00000000',
                edgeType: 'DROP_SHADOW',
                expectBackground: false
            },
            {
                backgroundColor: 'transparent',
                edgeType: 'RAISED',
                expectBackground: false
            },
            {
                backgroundColor: 'rgba(0, 0, 0, 0)',
                edgeType: 'DEPRESSED',
                expectBackground: false
            },
            {
                backgroundColor: 'rgba(0, 0, 0, 0.5)',
                edgeType: 'NONE',
                expectBackground: true
            }
        ];

        for (const variant of edgeVariants) {
            const fillsBefore = ctx.fillCalls.length;
            const textsBefore = ctx.fillTextCalls.length;

            renderer.setVttStyle({
                ...outlineStyle,
                backgroundColor: variant.backgroundColor,
                edgeType: variant.edgeType,
                fontFamily: 'sans-serif'
            });

            expect(ctx.fillTextCalls.length).toBeGreaterThan(textsBefore);
            expect(ctx.fillCalls.length - fillsBefore).toBe(
                variant.expectBackground ? 1 : 0
            );

            const draw = ctx.fillTextCalls[textsBefore];

            if (variant.edgeType === 'DROP_SHADOW') {
                expect(draw?.shadowOffsetX).toBeGreaterThan(0);
            } else if (variant.edgeType === 'RAISED') {
                expect(draw?.shadowOffsetY).toBeGreaterThan(0);
            } else if (variant.edgeType === 'DEPRESSED') {
                expect(draw?.shadowOffsetX).toBeLessThan(0);
                expect(draw?.shadowOffsetY).toBeLessThan(0);
            } else {
                expect(draw?.shadowOffsetX).toBe(0);
            }
        }

        // Explicit linePct + left alignment
        const beforeTopLeft = ctx.fillTextCalls.length;

        renderer.renderAtTime(7.0);
        expect(ctx.fillTextCalls[beforeTopLeft]?.text).toBe('Top Left');
        expect(ctx.fillTextCalls[beforeTopLeft]?.x).toBeCloseTo(1920 * 0.05, 4);
        expect(ctx.fillTextCalls[beforeTopLeft]?.y).toBeCloseTo(1080 * 0.15, 4);

        // Right alignment
        const beforeRight = ctx.fillTextCalls.length;

        renderer.renderAtTime(11.0);
        expect(ctx.fillTextCalls[beforeRight]?.text).toBe('Right Aligned');
        expect(ctx.fillTextCalls[beforeRight]?.x).toBeCloseTo(
            1920 - 1920 * 0.05 - 130,
            4
        );

        // Gap clears once and memoizes empty frame
        const clearsBeforeGap = ctx.clearRectCalls.length;

        renderer.renderAtTime(20.0);
        expect(ctx.clearRectCalls).toHaveLength(clearsBeforeGap + 1);
        renderer.renderAtTime(21.0);
        expect(ctx.clearRectCalls).toHaveLength(clearsBeforeGap + 1);

        // Reloading VTT while context already exists clears immediately
        const clearsBeforeReload = ctx.clearRectCalls.length;

        renderer.loadVtt(vtt);
        expect(ctx.clearRectCalls).toHaveLength(clearsBeforeReload + 1);

        // Disposed renderer ignores loadVtt and setVttStyle
        renderer.dispose();
        renderer.loadVtt(vtt);
        renderer.setVttStyle(outlineStyle);
    });

    test('wraps VTT words and long unbroken tokens inside letterboxed video rect, stacks multiple cues bottom-up, and honors verticalPosition/offset', () => {
        const { canvas, ctx } = createMockCanvas(200, 200);
        const renderer = createCanvasSubtitleRenderer(canvas);
        const vtt = [
            'WEBVTT',
            '',
            '00:00:01.000 --> 00:00:05.000',
            'First bottom cue',
            '',
            '00:00:01.000 --> 00:00:05.000',
            'Second stacked cue',
            '',
            '00:00:06.000 --> 00:00:10.000',
            '   AlphaBetaGamma Delta',
            '',
            '00:00:11.000 --> 00:00:15.000',
            'Hi SuperLongUnbrokenTokenThatExceedsViewport',
            '',
            '00:00:16.000 --> 00:00:20.000',
            'SuperLongUnbrokenTokenAtStartOfLine',
            '',
            '00:00:21.000 --> 00:00:25.000',
            '<b>   </b>'
        ].join('\n');

        // 2:1 aspect ratio inside 200x200 => active video rect x=0, y=50, w=200, h=100
        renderer.setVideoAspectRatio(2);
        renderer.loadVtt(vtt, resolveVttRenderStyle(null));

        // Multi-cue bottom-up stacking: second cue sits strictly above first cue
        renderer.renderAtTime(2.0);
        expect(ctx.fillTextCalls).toHaveLength(2);

        const firstY = ctx.fillTextCalls[0]?.y ?? 0;
        const secondY = ctx.fillTextCalls[1]?.y ?? 0;

        expect(secondY).toBeLessThan(firstY);

        // Positive verticalOffsetPct shifts bottom-aligned cues upward
        const beforePositiveOffset = ctx.fillTextCalls.length;

        renderer.setVttStyle(
            resolveVttRenderStyle(null, { verticalOffsetPct: 10 })
        );
        expect(ctx.fillTextCalls[beforePositiveOffset]?.y ?? 0).toBeLessThan(
            firstY
        );

        // Explicit setVerticalPosition shifts bottom baseline cleanly
        renderer.setVerticalPosition(70);

        const beforeVertPos = ctx.fillTextCalls.length;

        renderer.renderAtTime(2.0);
        expect(ctx.fillTextCalls[beforeVertPos]?.y ?? 0).toBeLessThan(
            ctx.fillTextCalls[beforePositiveOffset]?.y ?? 0
        );

        // Space-delimited word wrapping skips leading spaces
        const beforeWordWrap = ctx.fillTextCalls.length;

        renderer.renderAtTime(7.0);

        const wordWrapCalls = ctx.fillTextCalls.slice(beforeWordWrap);

        expect(wordWrapCalls.map((c) => c.text)).toEqual([
            'AlphaBetaGamma ',
            'Delta'
        ]);
        expect(wordWrapCalls[1]?.y).toBeGreaterThan(wordWrapCalls[0]?.y ?? 0);

        // Long unbroken token after existing fragment flushes previous line then breaks by grapheme
        const beforeLongAfter = ctx.fillTextCalls.length;

        renderer.renderAtTime(12.0);

        const longAfterCalls = ctx.fillTextCalls.slice(beforeLongAfter);

        expect(longAfterCalls.length).toBeGreaterThanOrEqual(3);
        expect(longAfterCalls[0]?.text).toBe('Hi ');
        expect(longAfterCalls.map((c) => c.text).join('')).toBe(
            'Hi SuperLongUnbrokenTokenThatExceedsViewport'
        );

        // Long unbroken token at start of line breaks cleanly across lines
        const beforeLongStart = ctx.fillTextCalls.length;

        renderer.renderAtTime(17.0);

        const longStartCalls = ctx.fillTextCalls.slice(beforeLongStart);

        expect(longStartCalls.length).toBeGreaterThanOrEqual(2);
        expect(longStartCalls.map((c) => c.text).join('')).toBe(
            'SuperLongUnbrokenTokenAtStartOfLine'
        );

        // Whitespace-only cue produces zero draw calls without throwing
        const beforeWhitespace = ctx.fillTextCalls.length;

        renderer.renderAtTime(22.0);
        expect(ctx.fillTextCalls).toHaveLength(beforeWhitespace);
    });

    test('degrades safely to no-op for VTT tracks when canvas 2D context is unavailable', () => {
        const { canvas } = createMockCanvas(1280, 720, {
            nullPrimaryContext: true
        });
        const renderer = createCanvasSubtitleRenderer(canvas);

        expect(() => {
            renderer.loadVtt('WEBVTT\n\n00:00:01.000 --> 00:00:04.000\nHello');
            renderer.renderAtTime(2.0);
        }).not.toThrow();
    });
});
