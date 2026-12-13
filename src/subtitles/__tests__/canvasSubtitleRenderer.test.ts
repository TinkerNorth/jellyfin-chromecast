// @vitest-environment happy-dom

import { afterEach, describe, expect, test, vi } from 'vitest';
import { parseAssSubtitles } from '../assParser';
import { createCanvasSubtitleRenderer } from '../canvasSubtitleRenderer';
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
    readonly sh: number;
    readonly sw: number;
    readonly sx: number;
    readonly sy: number;
}

interface TextDrawCall {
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

interface FillRectCall {
    readonly fillStyle: string;
    readonly globalAlpha: number;
    readonly h: number;
    readonly w: number;
    readonly x: number;
    readonly y: number;
}

interface CanvasContextState {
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
    readonly drawImageCalls: DrawImageCall[];
    readonly fillRectCalls: FillRectCall[];
    readonly fillTextCalls: TextDrawCall[];
    readonly putImageDataCalls: PutImageDataCall[];
    readonly strokeTextCalls: TextDrawCall[];
}

/**
 * Create a deterministic in-memory CanvasRenderingContext2D mock recording every draw call.
 * @returns RecordedContext2D wrapper exposing call logs and typed context view.
 */
function createRecordedContext2D(): RecordedContext2D {
    const clearRectCalls: ClearRectCall[] = [];
    const drawImageCalls: DrawImageCall[] = [];
    const fillRectCalls: FillRectCall[] = [];
    const fillTextCalls: TextDrawCall[] = [];
    const putImageDataCalls: PutImageDataCall[] = [];
    const strokeTextCalls: TextDrawCall[] = [];
    const stack: CanvasContextState[] = [];
    const state: CanvasContextState = {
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
        clearRect(x: number, y: number, w: number, h: number): void {
            clearRectCalls.push({ h, w, x, y });
        },
        createImageData(width: number, height: number): ImageData {
            return {
                colorSpace: 'srgb',
                data: new Uint8ClampedArray(width * height * 4),
                height,
                width
            };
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
            drawImageCalls.push({ dh, dw, dx, dy, sh, sw, sx, sy });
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
        get lineWidth(): number {
            return state.lineWidth;
        },
        set lineWidth(value: number) {
            state.lineWidth = value;
        },
        measureText(text: string): Readonly<{ width: number }> {
            return { width: text.length * 10 };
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
        restore(): void {
            const previous = stack.pop();

            if (previous) {
                Object.assign(state, previous);
            }
        },
        save(): void {
            stack.push({ ...state });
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
        }
    };

    return {
        asCanvasContext(): CanvasRenderingContext2D {
            return mock as unknown as CanvasRenderingContext2D;
        },
        clearRectCalls,
        drawImageCalls,
        fillRectCalls,
        fillTextCalls,
        putImageDataCalls,
        strokeTextCalls
    };
}

/**
 * Create a happy-dom HTMLCanvasElement backed by a recorded 2D context mock and optional scratch canvas hook.
 * @param width - Initial canvas pixel width.
 * @param height - Initial canvas pixel height.
 * @param options - Optional context availability flags.
 * @returns Canvas element, primary recorded context, and captured scratch contexts.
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
    scratchContexts: RecordedContext2D[];
}> {
    const ctx = createRecordedContext2D();
    const scratch = createRecordedContext2D();
    const scratchContexts: RecordedContext2D[] = [];
    const canvas = document.createElement('canvas');
    const scratchCanvas = document.createElement('canvas');

    canvas.width = width;
    canvas.height = height;

    Object.defineProperty(canvas, 'getContext', {
        configurable: true,
        value: (): CanvasRenderingContext2D | null =>
            options?.nullPrimaryContext ? null : ctx.asCanvasContext()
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

    return { canvas, ctx, scratchContexts };
}

/**
 * Create a synthetic frozen PgsCue for renderer testing.
 * @param options - Cue timing, video dimensions, and bitmap placement.
 * @returns Frozen PgsCue.
 */
function makePgsCue(
    options: Readonly<{
        endSec: number;
        height?: number;
        startSec: number;
        videoHeight?: number;
        videoWidth?: number;
        width?: number;
        x?: number;
        y?: number;
    }>
): PgsCue {
    const width = options.width ?? 2;
    const height = options.height ?? 1;
    const rgba = new Uint8ClampedArray(width * height * 4);

    rgba.set([255, 128, 64, 255], 0);

    return Object.freeze({
        bitmaps: Object.freeze([
            Object.freeze({
                height,
                rgba,
                width,
                x: options.x ?? 100,
                y: options.y ?? 200
            })
        ]),
        endSec: options.endSec,
        startSec: options.startSec,
        videoHeight: options.videoHeight ?? 1080,
        videoWidth: options.videoWidth ?? 1920
    });
}

describe('createCanvasSubtitleRenderer', () => {
    afterEach(() => {
        vi.restoreAllMocks();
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
            renderer.setPgsTrack([makePgsCue({ endSec: 5, startSec: 1 })]);
            renderer.renderAtTime(2);
            renderer.setAssTrack(assDoc);
            renderer.renderAtTime(2);
            renderer.clear();
            renderer.dispose();
        }).not.toThrow();
    });

    test('renders PGS bitmaps unscaled via putImageData, scales via scratch drawImage, and memoizes unchanged frames', () => {
        const { canvas, ctx, scratchContexts } = createMockCanvas(1920, 1080);
        const renderer = createCanvasSubtitleRenderer(canvas);
        const cue1 = makePgsCue({
            endSec: 4,
            height: 2,
            startSec: 1,
            width: 4,
            x: 100,
            y: 900
        });
        const cueZeroDims = makePgsCue({
            endSec: 8,
            height: 1,
            startSec: 6,
            videoHeight: 0,
            videoWidth: 0,
            width: 2,
            x: 10,
            y: 20
        });

        // Rendering with no track set does nothing
        renderer.renderAtTime(2);
        expect(ctx.clearRectCalls).toHaveLength(0);

        renderer.setPgsTrack([cue1, cueZeroDims]);
        expect(ctx.clearRectCalls).toHaveLength(1);

        // First render at 1.5s blits 1:1 via putImageData
        renderer.renderAtTime(1.5);
        expect(ctx.clearRectCalls).toHaveLength(2);
        expect(ctx.putImageDataCalls).toHaveLength(1);
        expect(ctx.putImageDataCalls[0]?.x).toBe(100);
        expect(ctx.putImageDataCalls[0]?.y).toBe(900);
        expect(
            Array.from(ctx.putImageDataCalls[0]?.data.slice(0, 4) ?? [])
        ).toEqual([255, 128, 64, 255]);

        // Repeated frame inside same cue performs ZERO clears and ZERO redraws
        renderer.renderAtTime(2.0);
        renderer.renderAtTime(3.9);
        expect(ctx.clearRectCalls).toHaveLength(2);
        expect(ctx.putImageDataCalls).toHaveLength(1);

        // Resizing canvas invalidates memo key and switches to scaled scratch drawImage
        canvas.width = 960;
        canvas.height = 540;
        renderer.renderAtTime(2.5);
        expect(ctx.clearRectCalls).toHaveLength(3);
        expect(ctx.drawImageCalls).toHaveLength(1);
        expect(ctx.drawImageCalls[0]).toEqual({
            dh: 1,
            dw: 2,
            dx: 50,
            dy: 450,
            sh: 2,
            sw: 4,
            sx: 0,
            sy: 0
        });
        expect(scratchContexts).toHaveLength(1);
        expect(scratchContexts[0]?.putImageDataCalls).toHaveLength(1);

        // Moving into inactive gap clears once, then memoizes empty state
        renderer.renderAtTime(4.5);
        expect(ctx.clearRectCalls).toHaveLength(4);
        renderer.renderAtTime(5.0);
        expect(ctx.clearRectCalls).toHaveLength(4);

        // Cue with videoWidth=0 / videoHeight=0 falls back to scale 1 (direct putImageData)
        renderer.renderAtTime(6.5);
        expect(ctx.putImageDataCalls).toHaveLength(2);
        expect(ctx.putImageDataCalls[1]?.x).toBe(10);
        expect(ctx.putImageDataCalls[1]?.y).toBe(20);
    });

    test('skips scaled PGS bitmap safely when scratch canvas 2D context is unavailable', () => {
        const { canvas, ctx } = createMockCanvas(960, 540, {
            nullScratchContext: true
        });
        const renderer = createCanvasSubtitleRenderer(canvas);

        renderer.setPgsTrack([makePgsCue({ endSec: 5, startSec: 1 })]);
        renderer.renderAtTime(2);

        expect(ctx.clearRectCalls).toHaveLength(2);
        expect(ctx.drawImageCalls).toHaveLength(0);
    });

    test('renders ASS cues across all 9 numpad alignments at exact expected coordinates', () => {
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

        const doc = parseAssSubtitles(lines.join('\n'));

        renderer.setAssTrack(doc);

        // Text width = 10 chars * 10px = 100px; line height = 20 * 1.25 = 25px
        // Horizontal anchors: left=40, center=(40+1220)/2=630 (-> x=580), right=1220 (-> x=1120)
        // Vertical tops: top=50, middle=360-12.5=347.5, bottom=720-50-25=645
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

            const draw = ctx.fillTextCalls[beforeCount];

            expect(draw?.x).toBeCloseTo(expectedX, 5);
            expect(draw?.y).toBeCloseTo(expectedY, 5);
        }
    });

    test('supports ASS \\pos(x,y), hard \\N line breaks, empty lines, and margin word wrapping', () => {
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
                // Positioned cue: wraps disabled, explicit \N + empty line \N\N
                'Dialogue: 0,0:00:01.00,0:00:02.00,Default,{\\pos(100,50)\\an5}LongPositionedTextThatDoesNotWrap\\N\\NSecond',
                // Non-positioned cue: maxWidth = 200 - 40 = 160px; wraps words, skips leading spaces, keeps \h together
                'Dialogue: 0,0:00:03.00,0:00:04.00,Default,   AlphaBetaGamma DeltaEpsilon\\hZeta',
                // Whitespace-only span (inside override tags so line trimming preserves spaces) emits no fillText
                'Dialogue: 0,0:00:05.00,0:00:06.00,Default,{\\b1}   {\\b0}'
            ].join('\n')
        );

        renderer.setAssTrack(doc);

        // Positioned cue with 3 visual lines (text, empty line, text)
        renderer.renderAtTime(1.5);
        expect(ctx.fillTextCalls.map((call) => call.text)).toEqual([
            'LongPositionedTextThatDoesNotWrap',
            'Second'
        ]);
        expect(ctx.fillTextCalls[0]?.x).toBeCloseTo(100 - (33 * 10) / 2, 5);
        // Second line starts two visual line heights below first (due to empty middle line)
        expect(
            (ctx.fillTextCalls[1]?.y ?? 0) - (ctx.fillTextCalls[0]?.y ?? 0)
        ).toBeGreaterThan(35);

        // Word-wrapped cue: 'AlphaBetaGamma' (140px) + ' ' (10px) + 'DeltaEpsilon\u00A0Zeta' (170px) > 160px -> wraps!
        const beforeWrap = ctx.fillTextCalls.length;

        renderer.renderAtTime(3.5);

        const wrappedTexts = ctx.fillTextCalls
            .slice(beforeWrap)
            .map((call) => call.text);

        expect(wrappedTexts).toEqual([
            'AlphaBetaGamma',
            ' ',
            'DeltaEpsilon\u00A0Zeta'
        ]);
        expect(
            (ctx.fillTextCalls[beforeWrap + 2]?.y ?? 0) >
                (ctx.fillTextCalls[beforeWrap]?.y ?? 0)
        ).toBe(true);

        // Whitespace-only cue emits no text draws
        const beforeEmpty = ctx.fillTextCalls.length;

        renderer.renderAtTime(5.5);
        expect(ctx.fillTextCalls).toHaveLength(beforeEmpty);
    });

    test('interpolates \\fad(inMs, outMs) opacity, respects span alpha, sorts layers, and memoizes steady frames', () => {
        const { canvas, ctx } = createMockCanvas(640, 360);
        const renderer = createCanvasSubtitleRenderer(canvas);
        const doc = parseAssSubtitles(
            [
                '[Script Info]',
                'PlayResX: 640',
                'PlayResY: 360',
                '[Events]',
                'Format: Layer, Start, End, Style, Text',
                'Dialogue: 10,0:00:01.00,0:00:05.00,Default,{\\fad(1000,1000)}Top',
                'Dialogue: 0,0:00:01.00,0:00:05.00,Default,{\\alpha&HFF&}Hidden{\\alpha&H00&}Bottom',
                'Dialogue: 0,0:00:06.00,0:00:08.00,Default,{\\fad(0,500)}OutOnly',
                'Dialogue: 0,0:00:09.00,0:00:11.00,Default,{\\fad(500,0)}InOnly'
            ].join('\n')
        );

        renderer.setAssTrack(doc);

        // t=1.0: Top fadeOpacity=0 (skipped), Bottom has no fade (drawn), Hidden span skipped
        renderer.renderAtTime(1.0);
        expect(ctx.fillTextCalls.map((c) => c.text)).toEqual(['Bottom']);

        // t=1.5: Top fadeOpacity=0.5, Bottom drawn before Top (layer 0 < layer 10)
        const beforeMidFade = ctx.fillTextCalls.length;

        renderer.renderAtTime(1.5);
        expect(
            ctx.fillTextCalls.slice(beforeMidFade).map((c) => c.text)
        ).toEqual(['Bottom', 'Top']);
        expect(ctx.fillTextCalls[beforeMidFade + 1]?.globalAlpha).toBeCloseTo(
            0.5,
            4
        );

        // t=2.5 & t=3.0: Steady plateau -> first draws at alpha=1, second is memoized (ZERO redraws!)
        const beforePlateau = ctx.clearRectCalls.length;

        renderer.renderAtTime(2.5);
        expect(ctx.clearRectCalls).toHaveLength(beforePlateau + 1);
        expect(ctx.fillTextCalls.at(-1)?.globalAlpha).toBe(1);

        renderer.renderAtTime(3.0);
        expect(ctx.clearRectCalls).toHaveLength(beforePlateau + 1);

        // t=4.5: Fade-out half way -> alpha=0.5
        renderer.renderAtTime(4.5);
        expect(ctx.fillTextCalls.at(-1)?.globalAlpha).toBeCloseTo(0.5, 4);

        // t=5.5: No active cues -> clears once, second call memoized
        const beforeGap = ctx.clearRectCalls.length;

        renderer.renderAtTime(5.5);
        expect(ctx.clearRectCalls).toHaveLength(beforeGap + 1);
        renderer.renderAtTime(5.6);
        expect(ctx.clearRectCalls).toHaveLength(beforeGap + 1);

        // OutOnly (\fad(0,500)) at t=7.75 -> alpha=0.5
        renderer.renderAtTime(7.75);
        expect(ctx.fillTextCalls.at(-1)?.globalAlpha).toBeCloseTo(0.5, 4);

        // InOnly (\fad(500,0)) at t=9.25 -> alpha=0.5
        renderer.renderAtTime(9.25);
        expect(ctx.fillTextCalls.at(-1)?.globalAlpha).toBeCloseTo(0.5, 4);
    });

    test('renders outline stroke, drop shadow, opaque BorderStyle=3 box, bold/italic fonts, underline, and strikeout', () => {
        const { canvas, ctx } = createMockCanvas(1280, 720);
        const renderer = createCanvasSubtitleRenderer(canvas);
        const doc = parseAssSubtitles(
            [
                '[Script Info]',
                'PlayResX: 1280',
                'PlayResY: 720',
                '[V4+ Styles]',
                'Format: Name, Fontname, Fontsize, PrimaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, Alignment, MarginL, MarginR, MarginV, Outline, Shadow, BorderStyle',
                'Style: Outlined, Inter, 30, &H00FFFFFF, &H000000FF, &H80000000, 1, 1, 1, 1, 2, 10, 10, 10, 3, 4, 1',
                'Style: ShadowOnly, Inter, 30, &H00FFFFFF, &H00000000, &H80000000, 0, 0, 0, 0, 2, 10, 10, 10, 0, 4, 1',
                'Style: OpaqueBox, Inter, 30, &H00FFFFFF, &H00000000, &H80000000, 0, 0, 0, 0, 2, 10, 10, 10, 2, 0, 3',
                '[Events]',
                'Format: Layer, Start, End, Style, Text',
                'Dialogue: 0,0:00:01.00,0:00:02.00,Outlined,Styled',
                'Dialogue: 0,0:00:03.00,0:00:04.00,ShadowOnly,{\\u1}Under{\\u0}{\\s1}Strike{\\s0}',
                'Dialogue: 0,0:00:05.00,0:00:06.00,OpaqueBox,Boxed\\N\\NLine'
            ].join('\n')
        );

        renderer.setAssTrack(doc);

        // Cue 1: Outline + shadow + bold + italic + underline + strikeout
        renderer.renderAtTime(1.5);
        expect(ctx.strokeTextCalls).toHaveLength(1);
        expect(ctx.strokeTextCalls[0]?.font).toBe(
            'italic bold 30px "Inter", sans-serif'
        );
        expect(ctx.strokeTextCalls[0]?.lineWidth).toBe(6);
        expect(ctx.strokeTextCalls[0]?.strokeStyle).toBe('rgba(255, 0, 0, 1)');
        expect(ctx.strokeTextCalls[0]?.shadowOffsetX).toBe(4);
        expect(ctx.strokeTextCalls[0]?.shadowOffsetY).toBe(4);
        expect(ctx.fillTextCalls[0]?.shadowColor).toBe('transparent');
        // Two fillRect calls: underline + strikeout
        expect(ctx.fillRectCalls).toHaveLength(2);
        expect(ctx.fillRectCalls[0]?.w).toBe(60);
        expect(ctx.fillRectCalls[1]?.w).toBe(60);

        // Cue 2: ShadowOnly (outline=0) with separate underline-only and strikeout-only spans
        renderer.renderAtTime(3.5);
        expect(ctx.strokeTextCalls).toHaveLength(1);
        expect(ctx.fillTextCalls[1]?.text).toBe('Under');
        expect(ctx.fillTextCalls[1]?.shadowOffsetX).toBe(4);
        expect(ctx.fillTextCalls[1]?.shadowOffsetY).toBe(4);
        expect(ctx.fillTextCalls[2]?.text).toBe('Strike');
        expect(ctx.fillTextCalls[2]?.x).toBe(
            (ctx.fillTextCalls[1]?.x ?? 0) + 50
        );
        // One underline rect for 'Under' (width 50) and one strikeout rect for 'Strike' (width 60)
        expect(ctx.fillRectCalls).toHaveLength(4);
        expect(ctx.fillRectCalls[2]?.w).toBe(50);
        expect(ctx.fillRectCalls[3]?.w).toBe(60);
        expect(
            (ctx.fillRectCalls[2]?.y ?? 0) > (ctx.fillRectCalls[3]?.y ?? 0)
        ).toBe(true);

        // Cue 3: BorderStyle=3 -> opaque background fillRect for non-empty lines, no strokeText
        const rectsBeforeBox = ctx.fillRectCalls.length;

        renderer.renderAtTime(5.5);
        expect(ctx.strokeTextCalls).toHaveLength(1);
        expect(ctx.fillRectCalls).toHaveLength(rectsBeforeBox + 2);
        expect(ctx.fillRectCalls[rectsBeforeBox]?.fillStyle).toBe(
            'rgba(0, 0, 0, 0.498)'
        );
    });

    test('handles track switching, clear(), and dispose() lifecycle cleanly', () => {
        const { canvas, ctx } = createMockCanvas(1920, 1080);
        const renderer = createCanvasSubtitleRenderer(canvas);
        const assDoc = parseAssSubtitles(
            '[Events]\nFormat: Start, End, Text\nDialogue: 0:00:01.00,0:00:05.00,Hello'
        );
        const pgsCue = makePgsCue({ endSec: 5, startSec: 1 });

        renderer.setPgsTrack([pgsCue]);
        renderer.renderAtTime(2);
        expect(ctx.putImageDataCalls).toHaveLength(1);

        renderer.setAssTrack(assDoc);
        renderer.renderAtTime(2);
        expect(ctx.fillTextCalls).toHaveLength(1);

        renderer.clear();

        const clearsAfterClear = ctx.clearRectCalls.length;

        renderer.renderAtTime(2);
        expect(ctx.clearRectCalls).toHaveLength(clearsAfterClear);
        expect(ctx.fillTextCalls).toHaveLength(1);

        // Dispose clears once and permanently ignores further calls
        renderer.dispose();

        const clearsAfterDispose = ctx.clearRectCalls.length;

        expect(clearsAfterDispose).toBe(clearsAfterClear + 1);

        renderer.setPgsTrack([pgsCue]);
        renderer.setAssTrack(assDoc);
        renderer.renderAtTime(2);
        renderer.clear();
        renderer.dispose();

        expect(ctx.clearRectCalls).toHaveLength(clearsAfterDispose);
        expect(ctx.putImageDataCalls).toHaveLength(1);
        expect(ctx.fillTextCalls).toHaveLength(1);
    });
});
