// @vitest-environment happy-dom

import { afterEach, describe, expect, test, vi } from 'vitest';
import {
    resolveVttRenderStyle,
    type VttRenderStyle
} from '../../domain/subtitles';
import * as assParser from '../assParser';
import { parseAssSubtitles } from '../assParser';
import {
    createCanvasSubtitleRenderer,
    MAX_SCRATCH_CANVAS_HEIGHT,
    MAX_SCRATCH_CANVAS_WIDTH,
    PGS_BITMAP_CACHE_MAX_BYTES
} from '../canvasSubtitleRenderer';
import * as pgsParser from '../pgsParser';
import type { PgsCue } from '../pgsParser';
import { PgsBitmapCache } from '../pgsRenderer';
import * as vttRenderer from '../vttRenderer';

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

/**
 * Return the final item of a readonly array safely under ES2021 target.
 * @param items - Input array.
 * @returns Last item or undefined when empty.
 */
function lastItem<T>(items: readonly T[]): T | undefined {
    return items[items.length - 1];
}

/**
 * Deterministic in-memory 2D canvas context mock recording every draw, clip, and transform call without type assertions.
 */
class RecordedCanvas2DContext {
    public readonly clearRectCalls: ClearRectCall[] = [];
    public readonly clipCalls: ClipCall[] = [];
    public readonly drawImageCalls: DrawImageCall[] = [];
    public readonly fillCalls: FillCall[] = [];
    public readonly fillRectCalls: FillRectCall[] = [];
    public readonly fillTextCalls: TextDrawCall[] = [];
    public readonly putImageDataCalls: PutImageDataCall[] = [];
    public readonly rotateCalls: number[] = [];
    public readonly scaleCalls: (readonly [number, number])[] = [];
    public readonly strokeTextCalls: TextDrawCall[] = [];
    public readonly translateCalls: (readonly [number, number])[] = [];

    private currentPathRects: { h: number; w: number; x: number; y: number }[] =
        [];
    private readonly stack: CanvasContextState[] = [];
    private readonly state: CanvasContextState = {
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

    /**
     * Get the current text direction.
     * @returns CanvasDirection value.
     */
    public get direction(): CanvasDirection {
        return this.state.direction;
    }

    /**
     * Set the current text direction.
     * @param value - Next CanvasDirection value.
     */
    public set direction(value: CanvasDirection) {
        this.state.direction = value;
    }

    /**
     * Get the current fillStyle.
     * @returns CSS fill color string.
     */
    public get fillStyle(): string {
        return this.state.fillStyle;
    }

    /**
     * Set the current fillStyle.
     * @param value - CSS fill color string.
     */
    public set fillStyle(value: string) {
        this.state.fillStyle = value;
    }

    /**
     * Get the current CSS font shorthand.
     * @returns Font string.
     */
    public get font(): string {
        return this.state.font;
    }

    /**
     * Set the current CSS font shorthand.
     * @param value - Font string.
     */
    public set font(value: string) {
        this.state.font = value;
    }

    /**
     * Get the current globalAlpha multiplier.
     * @returns Alpha in [0, 1].
     */
    public get globalAlpha(): number {
        return this.state.globalAlpha;
    }

    /**
     * Set the current globalAlpha multiplier.
     * @param value - Alpha in [0, 1].
     */
    public set globalAlpha(value: number) {
        this.state.globalAlpha = value;
    }

    /**
     * Get the current lineJoin style.
     * @returns CanvasLineJoin value.
     */
    public get lineJoin(): CanvasLineJoin {
        return this.state.lineJoin;
    }

    /**
     * Set the current lineJoin style.
     * @param value - CanvasLineJoin value.
     */
    public set lineJoin(value: CanvasLineJoin) {
        this.state.lineJoin = value;
    }

    /**
     * Get the current stroke lineWidth.
     * @returns Line width in pixels.
     */
    public get lineWidth(): number {
        return this.state.lineWidth;
    }

    /**
     * Set the current stroke lineWidth.
     * @param value - Line width in pixels.
     */
    public set lineWidth(value: number) {
        this.state.lineWidth = value;
    }

    /**
     * Get the current shadowBlur radius.
     * @returns Shadow blur in pixels.
     */
    public get shadowBlur(): number {
        return this.state.shadowBlur;
    }

    /**
     * Set the current shadowBlur radius.
     * @param value - Shadow blur in pixels.
     */
    public set shadowBlur(value: number) {
        this.state.shadowBlur = value;
    }

    /**
     * Get the current shadowColor.
     * @returns CSS shadow color string.
     */
    public get shadowColor(): string {
        return this.state.shadowColor;
    }

    /**
     * Set the current shadowColor.
     * @param value - CSS shadow color string.
     */
    public set shadowColor(value: string) {
        this.state.shadowColor = value;
    }

    /**
     * Get the current horizontal shadow offset.
     * @returns Horizontal offset in pixels.
     */
    public get shadowOffsetX(): number {
        return this.state.shadowOffsetX;
    }

    /**
     * Set the current horizontal shadow offset.
     * @param value - Horizontal offset in pixels.
     */
    public set shadowOffsetX(value: number) {
        this.state.shadowOffsetX = value;
    }

    /**
     * Get the current vertical shadow offset.
     * @returns Vertical offset in pixels.
     */
    public get shadowOffsetY(): number {
        return this.state.shadowOffsetY;
    }

    /**
     * Set the current vertical shadow offset.
     * @param value - Vertical offset in pixels.
     */
    public set shadowOffsetY(value: number) {
        this.state.shadowOffsetY = value;
    }

    /**
     * Get the current strokeStyle.
     * @returns CSS stroke color string.
     */
    public get strokeStyle(): string {
        return this.state.strokeStyle;
    }

    /**
     * Set the current strokeStyle.
     * @param value - CSS stroke color string.
     */
    public set strokeStyle(value: string) {
        this.state.strokeStyle = value;
    }

    /**
     * Get the current textAlign setting.
     * @returns CanvasTextAlign value.
     */
    public get textAlign(): CanvasTextAlign {
        return this.state.textAlign;
    }

    /**
     * Set the current textAlign setting.
     * @param value - CanvasTextAlign value.
     */
    public set textAlign(value: CanvasTextAlign) {
        this.state.textAlign = value;
    }

    /**
     * Get the current textBaseline setting.
     * @returns CanvasTextBaseline value.
     */
    public get textBaseline(): CanvasTextBaseline {
        return this.state.textBaseline;
    }

    /**
     * Set the current textBaseline setting.
     * @param value - CanvasTextBaseline value.
     */
    public set textBaseline(value: CanvasTextBaseline) {
        this.state.textBaseline = value;
    }

    /**
     * Begin a new subpath, clearing recorded path rectangles.
     */
    public beginPath(): void {
        this.currentPathRects = [];
    }

    /**
     * Record a clearRect call.
     * @param x - Left coordinate.
     * @param y - Top coordinate.
     * @param w - Width in pixels.
     * @param h - Height in pixels.
     */
    public clearRect(x: number, y: number, w: number, h: number): void {
        this.clearRectCalls.push({ h, w, x, y });
    }

    /**
     * Record a clip operation with accumulated path rectangles.
     * @param fillRule - Optional CanvasFillRule.
     */
    public clip(fillRule?: CanvasFillRule): void {
        this.clipCalls.push({
            fillRule: fillRule ?? 'nonzero',
            rects: [...this.currentPathRects]
        });
    }

    /**
     * Close the current subpath (no-op).
     */
    public closePath(): void {
        return;
    }

    /**
     * Allocate an in-memory ImageData buffer.
     * @param width - Image width in pixels.
     * @param height - Image height in pixels.
     * @returns Synthetic ImageData object.
     */
    public createImageData(width: number, height: number): ImageData {
        return {
            colorSpace: 'srgb',
            data: new Uint8ClampedArray(width * height * 4),
            height,
            width
        };
    }

    /**
     * Record a 9-argument drawImage blit call.
     * @param _image - Source CanvasImageSource.
     * @param sx - Source X.
     * @param sy - Source Y.
     * @param sw - Source width.
     * @param sh - Source height.
     * @param dx - Destination X.
     * @param dy - Destination Y.
     * @param dw - Destination width.
     * @param dh - Destination height.
     */
    public drawImage(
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
        this.drawImageCalls.push({
            dh,
            dw,
            dx,
            dy,
            globalAlpha: this.state.globalAlpha,
            sh,
            sw,
            sx,
            sy
        });
    }

    /**
     * Record a path fill call.
     */
    public fill(): void {
        this.fillCalls.push({
            fillStyle: this.state.fillStyle,
            globalAlpha: this.state.globalAlpha
        });
    }

    /**
     * Record a fillRect call.
     * @param x - Left coordinate.
     * @param y - Top coordinate.
     * @param w - Width in pixels.
     * @param h - Height in pixels.
     */
    public fillRect(x: number, y: number, w: number, h: number): void {
        this.fillRectCalls.push({
            fillStyle: this.state.fillStyle,
            globalAlpha: this.state.globalAlpha,
            h,
            w,
            x,
            y
        });
    }

    /**
     * Record a fillText call capturing all current rendering state.
     * @param text - Drawn text string.
     * @param x - Anchor X coordinate.
     * @param y - Anchor Y coordinate.
     */
    public fillText(text: string, x: number, y: number): void {
        this.fillTextCalls.push({
            direction: this.state.direction,
            fillStyle: this.state.fillStyle,
            font: this.state.font,
            globalAlpha: this.state.globalAlpha,
            lineJoin: this.state.lineJoin,
            lineWidth: this.state.lineWidth,
            shadowColor: this.state.shadowColor,
            shadowOffsetX: this.state.shadowOffsetX,
            shadowOffsetY: this.state.shadowOffsetY,
            strokeStyle: this.state.strokeStyle,
            text,
            textAlign: this.state.textAlign,
            textBaseline: this.state.textBaseline,
            x,
            y
        });
    }

    /**
     * Record a path lineTo call (no-op).
     * @param _x - Target X coordinate.
     * @param _y - Target Y coordinate.
     */
    public lineTo(_x: number, _y: number): void {
        return;
    }

    /**
     * Measure text deterministically at 10px per Unicode code point.
     * @param text - Text to measure.
     * @returns Synthetic TextMetrics-like width object.
     */
    public measureText(text: string): Readonly<{ width: number }> {
        return { width: Array.from(text).length * 10 };
    }

    /**
     * Record a path moveTo call (no-op).
     * @param _x - Target X coordinate.
     * @param _y - Target Y coordinate.
     */
    public moveTo(_x: number, _y: number): void {
        return;
    }

    /**
     * Record a putImageData call copying RGBA bytes.
     * @param imageData - Source ImageData.
     * @param x - Destination X.
     * @param y - Destination Y.
     */
    public putImageData(imageData: ImageData, x: number, y: number): void {
        this.putImageDataCalls.push({
            data: new Uint8ClampedArray(imageData.data),
            height: imageData.height,
            width: imageData.width,
            x,
            y
        });
    }

    /**
     * Record a path quadraticCurveTo call (no-op).
     * @param _cpx - Control point X.
     * @param _cpy - Control point Y.
     * @param _x - End X.
     * @param _y - End Y.
     */
    public quadraticCurveTo(
        _cpx: number,
        _cpy: number,
        _x: number,
        _y: number
    ): void {
        return;
    }

    /**
     * Record a path rectangle.
     * @param x - Left coordinate.
     * @param y - Top coordinate.
     * @param w - Width.
     * @param h - Height.
     */
    public rect(x: number, y: number, w: number, h: number): void {
        this.currentPathRects.push({ h, w, x, y });
    }

    /**
     * Pop the saved rendering state from the context stack.
     */
    public restore(): void {
        const previous = this.stack.pop();

        if (previous !== undefined) {
            Object.assign(this.state, previous);
        }
    }

    /**
     * Record a rotation transform.
     * @param angle - Rotation angle in radians.
     */
    public rotate(angle: number): void {
        this.rotateCalls.push(angle);
    }

    /**
     * Push a snapshot of the current rendering state onto the stack.
     */
    public save(): void {
        this.stack.push({ ...this.state });
    }

    /**
     * Record a scale transform.
     * @param sx - Horizontal scale factor.
     * @param sy - Vertical scale factor.
     */
    public scale(sx: number, sy: number): void {
        this.scaleCalls.push([sx, sy]);
    }

    /**
     * Record a strokeText call capturing all current rendering state.
     * @param text - Drawn text string.
     * @param x - Anchor X coordinate.
     * @param y - Anchor Y coordinate.
     */
    public strokeText(text: string, x: number, y: number): void {
        this.strokeTextCalls.push({
            direction: this.state.direction,
            fillStyle: this.state.fillStyle,
            font: this.state.font,
            globalAlpha: this.state.globalAlpha,
            lineJoin: this.state.lineJoin,
            lineWidth: this.state.lineWidth,
            shadowColor: this.state.shadowColor,
            shadowOffsetX: this.state.shadowOffsetX,
            shadowOffsetY: this.state.shadowOffsetY,
            strokeStyle: this.state.strokeStyle,
            text,
            textAlign: this.state.textAlign,
            textBaseline: this.state.textBaseline,
            x,
            y
        });
    }

    /**
     * Record a translate transform.
     * @param tx - Horizontal translation.
     * @param ty - Vertical translation.
     */
    public translate(tx: number, ty: number): void {
        this.translateCalls.push([tx, ty]);
    }
}

/**
 * Create a happy-dom HTMLCanvasElement backed by a RecordedCanvas2DContext mock and spyable scratch canvas.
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
    ctx: RecordedCanvas2DContext;
    getContextSpy: ReturnType<typeof vi.fn>;
    scratchCanvas: HTMLCanvasElement;
    scratchContexts: RecordedCanvas2DContext[];
}> {
    const ctx = new RecordedCanvas2DContext();
    const scratch = new RecordedCanvas2DContext();
    const scratchContexts: RecordedCanvas2DContext[] = [];
    const canvas = document.createElement('canvas');
    const scratchCanvas = document.createElement('canvas');

    canvas.width = width;
    canvas.height = height;

    const getContextSpy = vi.fn((): RecordedCanvas2DContext | null =>
        options?.nullPrimaryContext === true ? null : ctx
    );

    Object.defineProperty(canvas, 'getContext', {
        configurable: true,
        value: getContextSpy
    });

    Object.defineProperty(scratchCanvas, 'getContext', {
        configurable: true,
        value: (): RecordedCanvas2DContext | null =>
            options?.nullScratchContext === true ? null : scratch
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

/**
 * Create a pre-decoded synthetic PgsCue with a specific RGBA byte footprint for LRU byte-budget tests.
 * @param width - Bitmap width in pixels.
 * @param height - Bitmap height in pixels.
 * @param startSec - Cue start time.
 * @param endSec - Cue end time.
 * @returns Frozen pre-decoded PgsCue.
 */
function makeSizedPgsCue(
    width: number,
    height: number,
    startSec: number,
    endSec: number
): PgsCue {
    return Object.freeze({
        bitmaps: Object.freeze([
            Object.freeze({
                height,
                rgba: new Uint8ClampedArray(width * height * 4),
                width,
                x: 0,
                y: 0
            })
        ]),
        endSec,
        objects: Object.freeze([]),
        palette: Object.freeze({
            id: 0,
            rgba: new Uint32Array(256),
            version: 0
        }),
        paletteUpdateOnly: false,
        startSec,
        videoHeight: 1080,
        videoWidth: 1920
    });
}

describe('PgsBitmapCache', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    test('enforces both entry count cap (<= 8) and byte budget cap (<= 24 MiB) and skips caching oversized cues', () => {
        expect(PGS_BITMAP_CACHE_MAX_BYTES).toBe(24 * 1024 * 1024);

        const decodeSpy = vi.spyOn(pgsParser, 'decodePgsCueBitmaps');
        const cache = new PgsBitmapCache();

        // Each 2048 x 1024 cue uses 8 MiB RGBA -> 3 cues fit exactly (24 MiB)
        const cue0 = makeSizedPgsCue(2048, 1024, 0, 1);
        const cue1 = makeSizedPgsCue(2048, 1024, 1, 2);
        const cue2 = makeSizedPgsCue(2048, 1024, 2, 3);
        const cue3 = makeSizedPgsCue(2048, 1024, 3, 4);

        cache.getOrDecode(0, cue0);
        cache.getOrDecode(1, cue1);
        cache.getOrDecode(2, cue2);
        expect(cache.getTotalBytes()).toBe(24 * 1024 * 1024);
        expect(decodeSpy).toHaveBeenCalledTimes(3);

        // Touch cue0 so cue1 becomes LRU
        cache.getOrDecode(0, cue0);
        expect(decodeSpy).toHaveBeenCalledTimes(3);

        // Adding cue3 (8 MiB) evicts LRU cue1 to stay within 24 MiB even though entry count is only 3 (< 8)
        cache.getOrDecode(3, cue3);
        expect(cache.getTotalBytes()).toBe(24 * 1024 * 1024);
        expect(decodeSpy).toHaveBeenCalledTimes(4);

        // cue0 is still cached; cue1 was evicted and must decode again
        cache.getOrDecode(0, cue0);
        expect(decodeSpy).toHaveBeenCalledTimes(4);
        cache.getOrDecode(1, cue1);
        expect(decodeSpy).toHaveBeenCalledTimes(5);

        // Single cue exceeding 24 MiB (e.g. full 4K 4096x2160 = ~33.75 MiB) returns bitmaps without polluting or exceeding cache budget
        const oversized4kCue = makeSizedPgsCue(4096, 2160, 10, 11);
        const oversizedResult = cache.getOrDecode(99, oversized4kCue);

        expect(oversizedResult).toHaveLength(1);
        expect(cache.getTotalBytes()).toBeLessThanOrEqual(
            PGS_BITMAP_CACHE_MAX_BYTES
        );
        expect(decodeSpy).toHaveBeenCalledTimes(6);

        // Second lookup of oversized cue misses because it was not retained in cache
        cache.getOrDecode(99, oversized4kCue);
        expect(decodeSpy).toHaveBeenCalledTimes(7);

        cache.clear();
        expect(cache.getTotalBytes()).toBe(0);
    });
});

describe('createCanvasSubtitleRenderer', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    test('defers 2D context allocation lazily until first active draw and releases scratch canvas on track switches, clear, and dispose', () => {
        const { canvas, ctx, getContextSpy, scratchCanvas } = createMockCanvas(
            1920,
            1080
        );
        const renderer = createCanvasSubtitleRenderer(canvas);
        const fadedAssDoc = parseAssSubtitles(
            '[Events]\nFormat: Start, End, Text\nDialogue: 0:00:01.00,0:00:05.00,{\\fad(1000,0)}Fading'
        );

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

        // Track switch to ASS releases the PGS scratch backing store
        renderer.setAssTrack(fadedAssDoc);
        expect(scratchCanvas.width).toBe(0);
        expect(scratchCanvas.height).toBe(0);

        // Rendering semi-transparent outlined ASS allocates scratch again
        renderer.renderAtTime(1.5);
        expect(scratchCanvas.width).toBeGreaterThan(0);
        expect(scratchCanvas.height).toBeGreaterThan(0);

        // Track switch to VTT releases the ASS scratch backing store
        renderer.loadVtt('WEBVTT\n\n00:00:01.000 --> 00:00:04.000\nHello');
        expect(scratchCanvas.width).toBe(0);
        expect(scratchCanvas.height).toBe(0);

        // Track switch back to PGS also releases any scratch allocation
        renderer.setAssTrack(fadedAssDoc);
        renderer.renderAtTime(1.5);
        expect(scratchCanvas.width).toBeGreaterThan(0);
        renderer.setPgsTrack([makeLazyPgsCue({ endSec: 5, startSec: 2 })]);
        expect(scratchCanvas.width).toBe(0);
        expect(scratchCanvas.height).toBe(0);

        renderer.renderAtTime(3.0);
        renderer.clear();
        expect(scratchCanvas.width).toBe(0);
        expect(scratchCanvas.height).toBe(0);

        const clearsBeforeDispose = ctx.clearRectCalls.length;

        renderer.dispose();
        expect(ctx.clearRectCalls).toHaveLength(clearsBeforeDispose + 1);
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
        expect(lastItem(ctx.fillTextCalls)?.text).toBe('MidPos');
        expect(lastItem(ctx.fillTextCalls)?.y).toBeCloseTo(40, 5);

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
        expect(lastItem(ctx.fillTextCalls)?.shadowOffsetX).toBe(0);

        const rectsBeforeFallback = ctx.fillRectCalls.length;

        renderer.renderAtTime(8.5);
        expect(ctx.fillRectCalls[rectsBeforeFallback]?.fillStyle).toBe(
            'rgba(102, 85, 68, 0.498)'
        );
        expect(lastItem(ctx.clipCalls)?.fillRule).toBe('evenodd');
        expect(lastItem(ctx.fillTextCalls)?.font).toBe(
            '30px "Inter", sans-serif'
        );

        const baseCue = doc.cues[2];
        const baseSpan = baseCue?.spans[0];

        if (baseCue !== undefined && baseSpan !== undefined) {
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
            expect(lastItem(ctx.fillTextCalls)?.font).toBe(
                '30px "Arial", sans-serif'
            );
            renderer.setAssTrack(doc);
        }

        const clipsBeforeKaraoke = ctx.clipCalls.length;

        renderer.renderAtTime(10.5);
        expect(ctx.clipCalls.length).toBeGreaterThan(clipsBeforeKaraoke);

        const laterFill = lastItem(ctx.fillTextCalls);

        expect(laterFill?.text).toBe('Later');
        expect(laterFill?.fillStyle).toBe('rgba(255, 255, 0, 1)');

        renderer.renderAtTime(15.5);
        expect(lastItem(ctx.fillTextCalls)?.direction).toBe('rtl');

        const fillsBeforeAlphaZero = ctx.fillTextCalls.length;

        renderer.renderAtTime(21.0);
        expect(
            ctx.fillTextCalls
                .slice(fillsBeforeAlphaZero)
                .map((call) => call.text)
        ).toEqual(['Visible']);

        renderer.renderAtTime(23.5);
        expect(ctx.rotateCalls.length).toBeGreaterThanOrEqual(1);
        expect(lastItem(ctx.scaleCalls)).toEqual([1, 1.2]);

        const clearsBeforeGap = ctx.clearRectCalls.length;

        renderer.renderAtTime(99.0);
        expect(ctx.clearRectCalls).toHaveLength(clearsBeforeGap + 1);
        renderer.renderAtTime(100.0);
        expect(ctx.clearRectCalls).toHaveLength(clearsBeforeGap + 1);
    });

    test('clamps extreme ASS scratch canvas dimensions to viewport and 4K GPU ceiling, and reuses scratch canvas without resizing when big enough', () => {
        const { canvas, ctx, scratchCanvas, scratchContexts } =
            createMockCanvas(1280, 720);
        const renderer = createCanvasSubtitleRenderer(canvas);
        const doc = parseAssSubtitles(
            [
                '[Script Info]',
                'PlayResX: 1280',
                'PlayResY: 720',
                'ScaledBorderAndShadow: no',
                '[V4+ Styles]',
                'Format: Name, Fontname, Fontsize, Outline, Shadow, BorderStyle',
                'Style: Default, Arial, 40, 2, 2, 1',
                '[Events]',
                'Format: Start, End, Style, Text',
                // Extreme override would otherwise request > 10,000px wide/tall scratch canvas
                'Dialogue: 0:00:01.00,0:00:03.00,Default,{\\pos(640,360)\\fad(1000,0)\\fscx2000\\fscy2000\\bord200}ExtremeOverride',
                // Smaller faded fragment reuses existing scratch backing store via clearRect without resizing
                'Dialogue: 0:00:04.00,0:00:06.00,Default,{\\fad(1000,0)}Small',
                // Medium then larger fragment exercises growing an existing scratch canvas
                'Dialogue: 0:00:07.00,0:00:09.00,Default,{\\fad(1000,0)}Hi',
                'Dialogue: 0:00:10.00,0:00:12.00,Default,{\\fad(1000,0)\\fscy250}MuchTallerTextHere'
            ].join('\n')
        );

        renderer.setAssTrack(doc);
        renderer.renderAtTime(1.5);

        expect(scratchCanvas.width).toBe(1280);
        expect(scratchCanvas.height).toBe(720);
        expect(ctx.drawImageCalls[0]?.sw).toBe(1280);
        expect(ctx.drawImageCalls[0]?.sh).toBe(720);

        const scratchCtx = scratchContexts[0];
        const clearsBeforeSmall = scratchCtx?.clearRectCalls.length ?? 0;
        const widthSetterSpy = vi.spyOn(scratchCanvas, 'width', 'set');
        const heightSetterSpy = vi.spyOn(scratchCanvas, 'height', 'set');

        // Reusing already-large scratch backing store does NOT reassign width/height, only clears the dirty rect
        renderer.renderAtTime(4.5);
        expect(widthSetterSpy).toHaveBeenCalledTimes(0);
        expect(heightSetterSpy).toHaveBeenCalledTimes(0);
        expect(scratchCtx?.clearRectCalls).toHaveLength(clearsBeforeSmall + 1);

        const dirtyClear = lastItem(scratchCtx?.clearRectCalls ?? []);

        expect(dirtyClear?.x).toBe(0);
        expect(dirtyClear?.y).toBe(0);
        expect(dirtyClear?.w).toBeLessThan(1280);
        expect(dirtyClear?.h).toBeLessThan(720);
        expect(ctx.drawImageCalls[1]?.sw).toBe(dirtyClear?.w);
        expect(ctx.drawImageCalls[1]?.sh).toBe(dirtyClear?.h);

        widthSetterSpy.mockRestore();
        heightSetterSpy.mockRestore();

        // Release on track reset, allocate small scratch, then grow when a larger fragment arrives
        renderer.setAssTrack(doc);
        renderer.renderAtTime(7.5);

        const smallWidth = scratchCanvas.width;
        const smallHeight = scratchCanvas.height;

        renderer.renderAtTime(10.5);
        expect(scratchCanvas.width).toBeGreaterThan(smallWidth);
        expect(scratchCanvas.height).toBeGreaterThan(smallHeight);

        // Even on an oversized synthetic 5000x3000 canvas, scratch canvas never exceeds 3840x2160
        canvas.width = 5000;
        canvas.height = 3000;
        renderer.setAssTrack(doc);
        renderer.renderAtTime(1.5);

        expect(scratchCanvas.width).toBe(MAX_SCRATCH_CANVAS_WIDTH);
        expect(scratchCanvas.height).toBe(MAX_SCRATCH_CANVAS_HEIGHT);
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

    test('runs rAF loop ONLY while an active ASS cue is animated, waking on animated cues and stopping during static cues/gaps', () => {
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
        const mixedDoc = parseAssSubtitles(
            [
                '[Events]',
                'Format: Start, End, Text',
                'Dialogue: 0:00:00.00,0:00:05.00,{\\move(0,0,100,100)}Moving',
                'Dialogue: 0:00:06.00,0:00:10.00,StaticLater',
                'Dialogue: 0:00:12.00,0:00:16.00,{\\fad(1000,1000)}PlateauFade'
            ].join('\n')
        );

        let nowSec = 7.0;
        const getTime = (): number => nowSec;

        // Static-only track never schedules rAF
        renderer.setAssTrack(staticDoc);
        renderer.startAnimationLoop(getTime);
        expect(requestAnimationFrame).toHaveBeenCalledTimes(0);

        // Mixed track loaded while playback is inside a static cue (t=7.0) does NOT spin rAF!
        renderer.setAssTrack(mixedDoc);
        expect(requestAnimationFrame).toHaveBeenCalledTimes(0);

        // timeupdate entering an active animated cue (t=1.0) automatically wakes up rAF!
        nowSec = 1.0;
        renderer.renderAtTime(nowSec);
        expect(requestAnimationFrame).toHaveBeenCalledTimes(1);

        // A second renderAtTime while frame 1 is still pending does not double-schedule rAF
        renderer.renderAtTime(1.1);
        expect(requestAnimationFrame).toHaveBeenCalledTimes(1);

        // rAF tick advances animated cue smoothly
        const firstFrame = queuedFrames.get(1);

        nowSec = 2.0;
        firstFrame?.(16);
        expect(requestAnimationFrame).toHaveBeenCalledTimes(2);
        expect(lastItem(ctx.fillTextCalls)?.text).toBe('Moving');

        // Advancing past the animated cue into static dialogue (t=7.0) STOPS rAF automatically!
        const secondFrame = queuedFrames.get(2);

        nowSec = 7.0;
        secondFrame?.(32);
        expect(requestAnimationFrame).toHaveBeenCalledTimes(2);
        expect(lastItem(ctx.fillTextCalls)?.text).toBe('StaticLater');

        // Animated cue plateau (t=14.0 -> fadeOpacity=1 unchanged) keeps rAF alive for upcoming fade-out!
        nowSec = 14.0;
        renderer.renderAtTime(14.0);
        expect(requestAnimationFrame).toHaveBeenCalledTimes(3);

        const plateauFrame = queuedFrames.get(3);

        nowSec = 14.1;
        plateauFrame?.(48);
        expect(requestAnimationFrame).toHaveBeenCalledTimes(4);

        const staleFrame = queuedFrames.get(4);

        renderer.stopAnimationLoop();
        expect(cancelAnimationFrame).toHaveBeenCalledWith(4);

        staleFrame?.(64);
        expect(requestAnimationFrame).toHaveBeenCalledTimes(4);

        // Starting animation loop during an active animated cue schedules immediately
        nowSec = 2.0;
        renderer.startAnimationLoop(getTime);
        expect(requestAnimationFrame).toHaveBeenCalledTimes(5);

        renderer.setPgsTrack([makeLazyPgsCue({ endSec: 5, startSec: 0 })]);
        expect(cancelAnimationFrame).toHaveBeenCalledWith(5);

        // Switching back to mixedDoc while getTime()=2.0 is inside Moving schedules immediately
        renderer.setAssTrack(mixedDoc);
        expect(requestAnimationFrame).toHaveBeenCalledTimes(6);

        renderer.dispose();
        expect(cancelAnimationFrame).toHaveBeenCalledWith(6);

        renderer.setAssTrack(mixedDoc);
        renderer.setPgsTrack([]);
        renderer.setVerticalPosition(50);
        renderer.setVideoAspectRatio(1.5);
        renderer.invalidateCache();
        renderer.startAnimationLoop(getTime);
        renderer.renderAtTime(1.0);
        renderer.clear();
        renderer.dispose();
        expect(requestAnimationFrame).toHaveBeenCalledTimes(6);
    });

    test('expands vertical scratch padding proportionally to scaleY for tall faded text, supports invalidateCache, and skips static span re-evaluation', () => {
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

        // Static cue at t=6.5 does not spin rAF, and subsequent timeupdate at t=6.6 skips span evaluation and redraw
        const nowSec = 6.5;

        renderer.startAnimationLoop(() => nowSec);
        expect(queuedFrames.size).toBe(0);

        const fillsAfterStaticFirst = ctx.fillTextCalls.length;
        const evalCallsAfterStaticFirst = evalSpanSpy.mock.calls.length;

        renderer.renderAtTime(6.6);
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
        expect(lastItem(ctx.fillTextCalls)?.text).toBe('DifferentStatic');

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

    test('renders WebVTT cues with fast-path caching, RTL direction, rounded background pills, all 5 edge types, and live setVttStyle updates', () => {
        const { canvas, ctx, getContextSpy } = createMockCanvas(1920, 1080);
        const renderer = createCanvasSubtitleRenderer(canvas);
        const vttKeySpy = vi.spyOn(vttRenderer, 'buildVttRenderKey');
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
            'Right Aligned',
            '',
            '00:00:15.000 --> 00:00:18.000',
            '123 <b>שלום</b> <u>עולם</u>'
        ].join('\n');

        renderer.setVttStyle(resolveVttRenderStyle(null));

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
        expect(ctx.fillTextCalls[0]?.direction).toBe('ltr');
        expect(ctx.fillTextCalls[0]?.textAlign).toBe('left');
        expect(
            ctx.fillTextCalls.some((c) => c.font.startsWith('italic '))
        ).toBe(true);
        expect(ctx.fillRectCalls).toHaveLength(1);

        // Unchanged active cue + style reference hits fast-path without calling buildVttRenderKey or repainting
        const clearsAfterFirst = ctx.clearRectCalls.length;
        const keyCallsAfterFirst = vttKeySpy.mock.calls.length;

        renderer.renderAtTime(2.5);
        expect(ctx.clearRectCalls).toHaveLength(clearsAfterFirst);
        expect(vttKeySpy).toHaveBeenCalledTimes(keyCallsAfterFirst);

        // Passing a fresh style object with identical property values deduplicates via buildVttRenderKey without repainting
        renderer.setVttStyle({ ...outlineStyle });
        expect(ctx.clearRectCalls).toHaveLength(clearsAfterFirst);
        expect(vttKeySpy).toHaveBeenCalledTimes(keyCallsAfterFirst + 1);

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

        const beforeTopLeft = ctx.fillTextCalls.length;

        renderer.renderAtTime(7.0);
        expect(ctx.fillTextCalls[beforeTopLeft]?.text).toBe('Top Left');
        expect(ctx.fillTextCalls[beforeTopLeft]?.x).toBeCloseTo(1920 * 0.05, 4);
        expect(ctx.fillTextCalls[beforeTopLeft]?.y).toBeCloseTo(1080 * 0.15, 4);

        const beforeRight = ctx.fillTextCalls.length;

        renderer.renderAtTime(11.0);
        expect(ctx.fillTextCalls[beforeRight]?.text).toBe('Right Aligned');
        expect(ctx.fillTextCalls[beforeRight]?.x).toBeCloseTo(
            1920 - 1920 * 0.05 - 130,
            4
        );

        // RTL Hebrew VTT cue sets direction='rtl', textAlign='right', places fragments right-to-left, and underlines cleanly
        const beforeRtl = ctx.fillTextCalls.length;
        const rectsBeforeRtl = ctx.fillRectCalls.length;

        renderer.renderAtTime(16.0);

        const rtlDraws = ctx.fillTextCalls.slice(beforeRtl);

        expect(rtlDraws.map((call) => call.text)).toEqual([
            '123 ',
            'שלום',
            ' ',
            'עולם'
        ]);
        expect(rtlDraws[0]?.direction).toBe('rtl');
        expect(rtlDraws[0]?.textAlign).toBe('right');
        expect((rtlDraws[0]?.x ?? 0) > (rtlDraws[1]?.x ?? 0)).toBe(true);
        expect((rtlDraws[1]?.x ?? 0) > (rtlDraws[3]?.x ?? 0)).toBe(true);
        expect(ctx.fillRectCalls.length).toBe(rectsBeforeRtl + 1);

        const clearsBeforeGap = ctx.clearRectCalls.length;

        renderer.renderAtTime(20.0);
        expect(ctx.clearRectCalls).toHaveLength(clearsBeforeGap + 1);
        renderer.renderAtTime(21.0);
        expect(ctx.clearRectCalls).toHaveLength(clearsBeforeGap + 1);

        const clearsBeforeReload = ctx.clearRectCalls.length;

        renderer.loadVtt(vtt);
        expect(ctx.clearRectCalls).toHaveLength(clearsBeforeReload + 1);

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

        renderer.setVideoAspectRatio(2);
        renderer.loadVtt(vtt, resolveVttRenderStyle(null));

        renderer.renderAtTime(2.0);
        expect(ctx.fillTextCalls).toHaveLength(2);

        const firstY = ctx.fillTextCalls[0]?.y ?? 0;
        const secondY = ctx.fillTextCalls[1]?.y ?? 0;

        expect(secondY).toBeLessThan(firstY);

        const beforePositiveOffset = ctx.fillTextCalls.length;

        renderer.setVttStyle(
            resolveVttRenderStyle(null, { verticalOffsetPct: 10 })
        );
        expect(ctx.fillTextCalls[beforePositiveOffset]?.y ?? 0).toBeLessThan(
            firstY
        );

        renderer.setVerticalPosition(70);

        const beforeVertPos = ctx.fillTextCalls.length;

        renderer.renderAtTime(2.0);
        expect(ctx.fillTextCalls[beforeVertPos]?.y ?? 0).toBeLessThan(
            ctx.fillTextCalls[beforePositiveOffset]?.y ?? 0
        );

        const beforeWordWrap = ctx.fillTextCalls.length;

        renderer.renderAtTime(7.0);

        const wordWrapCalls = ctx.fillTextCalls.slice(beforeWordWrap);

        expect(wordWrapCalls.map((c) => c.text)).toEqual([
            'AlphaBetaGamma ',
            'Delta'
        ]);
        expect(wordWrapCalls[1]?.y).toBeGreaterThan(wordWrapCalls[0]?.y ?? 0);

        const beforeLongAfter = ctx.fillTextCalls.length;

        renderer.renderAtTime(12.0);

        const longAfterCalls = ctx.fillTextCalls.slice(beforeLongAfter);

        expect(longAfterCalls.length).toBeGreaterThanOrEqual(3);
        expect(longAfterCalls[0]?.text).toBe('Hi ');
        expect(longAfterCalls.map((c) => c.text).join('')).toBe(
            'Hi SuperLongUnbrokenTokenThatExceedsViewport'
        );

        const beforeLongStart = ctx.fillTextCalls.length;

        renderer.renderAtTime(17.0);

        const longStartCalls = ctx.fillTextCalls.slice(beforeLongStart);

        expect(longStartCalls.length).toBeGreaterThanOrEqual(2);
        expect(longStartCalls.map((c) => c.text).join('')).toBe(
            'SuperLongUnbrokenTokenAtStartOfLine'
        );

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
