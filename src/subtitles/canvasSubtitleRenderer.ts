import type { AssCue, AssDocument, AssSpan } from './assParser';
import { findActiveAssCues } from './assParser';
import type { PgsCue } from './pgsParser';
import { findActivePgsCue } from './pgsParser';

export interface CanvasSubtitleRenderer {
    clear(): void;
    dispose(): void;
    renderAtTime(timeSec: number): void;
    setAssTrack(doc: AssDocument): void;
    setPgsTrack(cues: readonly PgsCue[]): void;
}

type ActiveTrack =
    | Readonly<{ cues: readonly PgsCue[]; kind: 'pgs' }>
    | Readonly<{ doc: AssDocument; kind: 'ass' }>
    | Readonly<{ kind: 'none' }>;

type HorizontalAlign = 'center' | 'left' | 'right';
type VerticalAlign = 'bottom' | 'middle' | 'top';

interface VisualFragment {
    readonly font: string;
    readonly fontSizePx: number;
    readonly span: AssSpan;
    readonly text: string;
    readonly width: number;
}

interface VisualLine {
    readonly fragments: readonly VisualFragment[];
    readonly height: number;
    readonly width: number;
}

const LINE_HEIGHT_MULTIPLIER = 1.25;
const EMPTY_RENDER_KEY = 'empty';

/**
 * Compute fade opacity (0..1) for an ASS cue at timeSec based on optional \fad(inMs, outMs).
 * @param cue - Active AssCue.
 * @param timeSec - Current playback timestamp in seconds.
 * @returns Opacity multiplier in [0, 1].
 */
function computeFadeOpacity(cue: AssCue, timeSec: number): number {
    if (!cue.fade) {
        return 1;
    }

    const elapsedMs = (timeSec - cue.startSec) * 1000;
    const remainingMs = (cue.endSec - timeSec) * 1000;
    let opacity = 1;

    if (cue.fade.inMs > 0 && elapsedMs < cue.fade.inMs) {
        opacity = Math.min(opacity, Math.max(0, elapsedMs / cue.fade.inMs));
    }

    if (cue.fade.outMs > 0 && remainingMs < cue.fade.outMs) {
        opacity = Math.min(opacity, Math.max(0, remainingMs / cue.fade.outMs));
    }

    return opacity;
}

/**
 * Build a CSS font shorthand string for an ASS text span scaled to canvas height.
 * @param span - Styled AssSpan.
 * @param fontName - Family name from the cue's AssStyle.
 * @param scaleY - Vertical scale factor from PlayResY to canvas height.
 * @returns CSS font string.
 */
function buildCanvasFont(
    span: AssSpan,
    fontName: string,
    scaleY: number
): string {
    const fontSizePx = Math.max(1, span.fontSize * scaleY);
    const italicPrefix = span.italic ? 'italic ' : '';
    const boldPrefix = span.bold ? 'bold ' : '';

    return `${italicPrefix}${boldPrefix}${fontSizePx}px "${fontName}", sans-serif`;
}

/**
 * Split styled spans across explicit hard line breaks ("\n" produced from ASS \N).
 * @param spans - Cue spans.
 * @returns Array of paragraph span arrays.
 */
function splitSpansIntoParagraphs(spans: readonly AssSpan[]): AssSpan[][] {
    let current: AssSpan[] = [];
    const paragraphs: AssSpan[][] = [current];

    for (const span of spans) {
        const parts = span.text.split('\n');

        for (const [index, part] of parts.entries()) {
            if (index > 0) {
                current = [];
                paragraphs.push(current);
            }

            if (part.length > 0) {
                current.push({
                    ...span,
                    text: part
                });
            }
        }
    }

    return paragraphs;
}

/**
 * Measure and word-wrap a single paragraph of styled spans into canvas visual lines.
 * @param ctx - Target 2D canvas context used for text measurement.
 * @param paragraph - Spans belonging to a single hard-break paragraph.
 * @param cue - Parent AssCue.
 * @param scaleY - Vertical scale factor from PlayResY to canvas height.
 * @param maxWidth - Maximum line width in canvas pixels, or null to disable automatic wrapping.
 * @returns Measured VisualLine records.
 */
function layoutParagraph(
    ctx: CanvasRenderingContext2D,
    paragraph: readonly AssSpan[],
    cue: AssCue,
    scaleY: number,
    maxWidth: number | null
): VisualLine[] {
    if (paragraph.length === 0) {
        const defaultHeight = Math.max(1, 20 * scaleY) * LINE_HEIGHT_MULTIPLIER;

        return [{ fragments: [], height: defaultHeight, width: 0 }];
    }

    const lines: VisualLine[] = [];
    let fragments: VisualFragment[] = [];
    let lineWidth = 0;
    let lineHeight = 0;

    /**
     * Commit the accumulated fragments as a completed visual line and reset line metrics.
     */
    function flushLine(): void {
        lines.push({
            fragments,
            height: lineHeight,
            width: lineWidth
        });
        fragments = [];
        lineWidth = 0;
        lineHeight = 0;
    }

    for (const span of paragraph) {
        const font = buildCanvasFont(span, cue.fontName, scaleY);
        const fontSizePx = Math.max(1, span.fontSize * scaleY);
        const spanLineHeight = fontSizePx * LINE_HEIGHT_MULTIPLIER;

        ctx.font = font;

        if (maxWidth === null) {
            const width = ctx.measureText(span.text).width;

            fragments.push({
                font,
                fontSizePx,
                span,
                text: span.text,
                width
            });
            lineWidth += width;
            lineHeight = Math.max(lineHeight, spanLineHeight);
            continue;
        }

        const tokens = span.text.split(/( +)/);

        for (const token of tokens) {
            if (token.length === 0) {
                continue;
            }

            const isSpace = token.startsWith(' ');

            if (isSpace && fragments.length === 0) {
                continue;
            }

            const tokenWidth = ctx.measureText(token).width;

            if (
                !isSpace &&
                fragments.length > 0 &&
                lineWidth + tokenWidth > maxWidth
            ) {
                flushLine();
            }

            fragments.push({
                font,
                fontSizePx,
                span,
                text: token,
                width: tokenWidth
            });
            lineWidth += tokenWidth;
            lineHeight = Math.max(lineHeight, spanLineHeight);
        }
    }

    if (fragments.length > 0) {
        flushLine();
    }

    return lines;
}

/**
 * Resolve horizontal alignment category from ASS numpad alignment 1..9.
 * @param alignment - ASS numpad alignment (1..9).
 * @returns HorizontalAlign ('left', 'center', or 'right').
 */
function resolveHorizontalAlign(
    alignment: AssCue['alignment']
): HorizontalAlign {
    const column = (alignment - 1) % 3;

    if (column === 0) {
        return 'left';
    }

    if (column === 1) {
        return 'center';
    }

    return 'right';
}

/**
 * Resolve vertical alignment category from ASS numpad alignment 1..9.
 * @param alignment - ASS numpad alignment (1..9).
 * @returns VerticalAlign ('bottom', 'middle', or 'top').
 */
function resolveVerticalAlign(alignment: AssCue['alignment']): VerticalAlign {
    if (alignment <= 3) {
        return 'bottom';
    }

    if (alignment <= 6) {
        return 'middle';
    }

    return 'top';
}

/**
 * Compute horizontal anchor coordinate for an ASS cue in canvas pixels.
 * @param cue - Active AssCue.
 * @param horizontalAlign - Derived horizontal alignment.
 * @param canvasWidth - Overlay canvas width in pixels.
 * @param scaleX - Horizontal scale factor from PlayResX to canvas width.
 * @returns Horizontal anchor coordinate in pixels.
 */
function resolveAnchorX(
    cue: AssCue,
    horizontalAlign: HorizontalAlign,
    canvasWidth: number,
    scaleX: number
): number {
    if (cue.position) {
        return cue.position.x * scaleX;
    }

    if (horizontalAlign === 'left') {
        return cue.marginL * scaleX;
    }

    if (horizontalAlign === 'right') {
        return canvasWidth - cue.marginR * scaleX;
    }

    return (cue.marginL * scaleX + (canvasWidth - cue.marginR * scaleX)) / 2;
}

/**
 * Compute vertical block top coordinate for an ASS cue in canvas pixels.
 * @param cue - Active AssCue.
 * @param verticalAlign - Derived vertical alignment.
 * @param canvasHeight - Overlay canvas height in pixels.
 * @param scaleY - Vertical scale factor from PlayResY to canvas height.
 * @param totalHeight - Combined height of all wrapped visual lines in pixels.
 * @returns Top Y coordinate of the cue block in pixels.
 */
function resolveBlockTopY(
    cue: AssCue,
    verticalAlign: VerticalAlign,
    canvasHeight: number,
    scaleY: number,
    totalHeight: number
): number {
    let anchorY: number;

    if (cue.position) {
        anchorY = cue.position.y * scaleY;
    } else if (verticalAlign === 'top') {
        anchorY = cue.marginV * scaleY;
    } else if (verticalAlign === 'bottom') {
        anchorY = canvasHeight - cue.marginV * scaleY;
    } else {
        anchorY = canvasHeight / 2;
    }

    if (verticalAlign === 'top') {
        return anchorY;
    }

    if (verticalAlign === 'middle') {
        return anchorY - totalHeight / 2;
    }

    return anchorY - totalHeight;
}

/**
 * Compute left X starting position for a single visual line relative to its anchor.
 * @param anchorX - Cue horizontal anchor coordinate.
 * @param horizontalAlign - Derived horizontal alignment.
 * @param lineWidth - Measured line width in pixels.
 * @returns Left X coordinate for drawing the line.
 */
function resolveLineStartX(
    anchorX: number,
    horizontalAlign: HorizontalAlign,
    lineWidth: number
): number {
    if (horizontalAlign === 'left') {
        return anchorX;
    }

    if (horizontalAlign === 'center') {
        return anchorX - lineWidth / 2;
    }

    return anchorX - lineWidth;
}

/**
 * Draw a single active ASS cue onto the 2D canvas context.
 * @param ctx - Target 2D canvas context.
 * @param canvas - Target HTMLCanvasElement.
 * @param doc - Parent AssDocument providing PlayResX/PlayResY.
 * @param cue - Active AssCue to render.
 * @param fadeOpacity - Precomputed fade opacity multiplier (0..1).
 */
function renderAssCue(
    ctx: CanvasRenderingContext2D,
    canvas: HTMLCanvasElement,
    doc: AssDocument,
    cue: AssCue,
    fadeOpacity: number
): void {
    if (fadeOpacity <= 0) {
        return;
    }

    const scaleX = canvas.width / doc.playResX;
    const scaleY = canvas.height / doc.playResY;
    const maxWidth = cue.position
        ? null
        : Math.max(1, canvas.width - (cue.marginL + cue.marginR) * scaleX);
    const paragraphs = splitSpansIntoParagraphs(cue.spans);
    const visualLines: VisualLine[] = [];

    for (const paragraph of paragraphs) {
        for (const line of layoutParagraph(
            ctx,
            paragraph,
            cue,
            scaleY,
            maxWidth
        )) {
            visualLines.push(line);
        }
    }

    let totalHeight = 0;

    for (const line of visualLines) {
        totalHeight += line.height;
    }

    const horizontalAlign = resolveHorizontalAlign(cue.alignment);
    const verticalAlign = resolveVerticalAlign(cue.alignment);
    const anchorX = resolveAnchorX(cue, horizontalAlign, canvas.width, scaleX);
    let cursorY = resolveBlockTopY(
        cue,
        verticalAlign,
        canvas.height,
        scaleY,
        totalHeight
    );

    for (const line of visualLines) {
        const lineStartX = resolveLineStartX(
            anchorX,
            horizontalAlign,
            line.width
        );

        if (cue.borderStyle === 3 && line.width > 0) {
            const boxPad = cue.outline * scaleY;

            ctx.save();
            ctx.globalAlpha = fadeOpacity;
            ctx.fillStyle = cue.backColor;
            ctx.fillRect(
                lineStartX - boxPad,
                cursorY,
                line.width + boxPad * 2,
                line.height
            );
            ctx.restore();
        }

        let cursorX = lineStartX;

        for (const fragment of line.fragments) {
            const effectiveAlpha = fadeOpacity * fragment.span.alpha;

            if (effectiveAlpha > 0) {
                ctx.save();
                ctx.font = fragment.font;
                ctx.textAlign = 'left';
                ctx.textBaseline = 'top';
                ctx.globalAlpha = effectiveAlpha;

                const hasShadow = cue.shadow > 0;
                const hasOutline = cue.outline > 0 && cue.borderStyle !== 3;

                if (hasShadow) {
                    ctx.shadowColor = cue.backColor;
                    ctx.shadowOffsetX = cue.shadow * scaleY;
                    ctx.shadowOffsetY = cue.shadow * scaleY;
                    ctx.shadowBlur = 0;
                }

                if (hasOutline) {
                    ctx.lineJoin = 'round';
                    ctx.lineWidth = cue.outline * 2 * scaleY;
                    ctx.strokeStyle = fragment.span.outlineColor;
                    ctx.strokeText(fragment.text, cursorX, cursorY);
                    ctx.shadowColor = 'transparent';
                    ctx.shadowOffsetX = 0;
                    ctx.shadowOffsetY = 0;
                }

                ctx.fillStyle = fragment.span.primaryColor;
                ctx.fillText(fragment.text, cursorX, cursorY);

                if (fragment.span.underline || fragment.span.strikeOut) {
                    ctx.shadowColor = 'transparent';
                    ctx.shadowOffsetX = 0;
                    ctx.shadowOffsetY = 0;

                    const thickness = Math.max(1, fragment.fontSizePx * 0.06);

                    if (fragment.span.underline) {
                        ctx.fillRect(
                            cursorX,
                            cursorY + fragment.fontSizePx * 0.95,
                            fragment.width,
                            thickness
                        );
                    }

                    if (fragment.span.strikeOut) {
                        ctx.fillRect(
                            cursorX,
                            cursorY + fragment.fontSizePx * 0.52,
                            fragment.width,
                            thickness
                        );
                    }
                }

                ctx.restore();
            }

            cursorX += fragment.width;
        }

        cursorY += line.height;
    }
}

/**
 * Blit a PGS cue's RGBA bitmaps onto the overlay canvas, scaling cleanly when resolutions differ.
 * @param ctx - Target 2D canvas context.
 * @param canvas - Target HTMLCanvasElement.
 * @param cue - Active PgsCue to draw.
 * @param getScratchCanvas - Lazy scratch canvas provider for scaled drawImage blits.
 */
function renderPgsCue(
    ctx: CanvasRenderingContext2D,
    canvas: HTMLCanvasElement,
    cue: PgsCue,
    getScratchCanvas: () => HTMLCanvasElement
): void {
    const scaleX =
        cue.videoWidth > 0 && canvas.width > 0
            ? canvas.width / cue.videoWidth
            : 1;
    const scaleY =
        cue.videoHeight > 0 && canvas.height > 0
            ? canvas.height / cue.videoHeight
            : 1;
    const isUnscaled = scaleX === 1 && scaleY === 1;

    for (const bitmap of cue.bitmaps) {
        if (isUnscaled) {
            const imageData = ctx.createImageData(bitmap.width, bitmap.height);

            imageData.data.set(bitmap.rgba);
            ctx.putImageData(imageData, bitmap.x, bitmap.y);
            continue;
        }

        const scratch = getScratchCanvas();

        scratch.width = bitmap.width;
        scratch.height = bitmap.height;

        const scratchCtx = scratch.getContext('2d');

        if (!scratchCtx) {
            continue;
        }

        const imageData = scratchCtx.createImageData(
            bitmap.width,
            bitmap.height
        );

        imageData.data.set(bitmap.rgba);
        scratchCtx.putImageData(imageData, 0, 0);
        ctx.drawImage(
            scratch,
            0,
            0,
            bitmap.width,
            bitmap.height,
            bitmap.x * scaleX,
            bitmap.y * scaleY,
            bitmap.width * scaleX,
            bitmap.height * scaleY
        );
    }
}

/**
 * Create a synchronized canvas overlay renderer supporting both Blu-ray PGS bitmaps and ASS/SSA text.
 * Safely degrades to a no-op when the canvas cannot acquire a 2D rendering context.
 * @param canvas - Overlay HTMLCanvasElement to render subtitles onto.
 * @returns CanvasSubtitleRenderer controller instance.
 */
export function createCanvasSubtitleRenderer(
    canvas: HTMLCanvasElement
): CanvasSubtitleRenderer {
    const ctx = canvas.getContext('2d');
    let track: ActiveTrack = { kind: 'none' };
    let lastRenderKey = EMPTY_RENDER_KEY;
    let scratchCanvas: HTMLCanvasElement | null = null;
    let disposed = false;

    /**
     * Lazily create and reuse a scratch canvas from the target canvas's ownerDocument.
     * @returns Reusable offscreen HTMLCanvasElement.
     */
    function getScratchCanvas(): HTMLCanvasElement {
        scratchCanvas ??= canvas.ownerDocument.createElement('canvas');

        return scratchCanvas;
    }

    /**
     * Clear the canvas only when non-empty content was previously rendered.
     * @param context - Active 2D rendering context.
     */
    function clearIfNeeded(context: CanvasRenderingContext2D): void {
        if (lastRenderKey !== EMPTY_RENDER_KEY) {
            context.clearRect(0, 0, canvas.width, canvas.height);
            lastRenderKey = EMPTY_RENDER_KEY;
        }
    }

    return {
        clear(): void {
            if (disposed) {
                return;
            }

            track = { kind: 'none' };
            lastRenderKey = EMPTY_RENDER_KEY;

            if (ctx) {
                ctx.clearRect(0, 0, canvas.width, canvas.height);
            }
        },
        dispose(): void {
            if (disposed) {
                return;
            }

            disposed = true;
            track = { kind: 'none' };
            lastRenderKey = EMPTY_RENDER_KEY;
            scratchCanvas = null;

            if (ctx) {
                ctx.clearRect(0, 0, canvas.width, canvas.height);
            }
        },
        renderAtTime(timeSec: number): void {
            if (disposed || !ctx) {
                return;
            }

            if (track.kind === 'none') {
                return;
            }

            if (track.kind === 'pgs') {
                const cue = findActivePgsCue(track.cues, timeSec);

                if (!cue) {
                    clearIfNeeded(ctx);

                    return;
                }

                const renderKey = `pgs:${cue.startSec}:${cue.endSec}:${canvas.width}x${canvas.height}`;

                if (renderKey === lastRenderKey) {
                    return;
                }

                ctx.clearRect(0, 0, canvas.width, canvas.height);
                renderPgsCue(ctx, canvas, cue, getScratchCanvas);
                lastRenderKey = renderKey;

                return;
            }

            const activeCues = findActiveAssCues(track.doc, timeSec);

            if (activeCues.length === 0) {
                clearIfNeeded(ctx);

                return;
            }

            const entries = activeCues.map((cue) => ({
                cue,
                fadeOpacity: computeFadeOpacity(cue, timeSec)
            }));
            const renderKey = `ass:${canvas.width}x${canvas.height}:${entries
                .map(
                    ({ cue, fadeOpacity }) =>
                        `${cue.layer}:${cue.startSec}:${cue.endSec}:${Math.round(fadeOpacity * 1000)}:${cue.text}`
                )
                .join('|')}`;

            if (renderKey === lastRenderKey) {
                return;
            }

            ctx.clearRect(0, 0, canvas.width, canvas.height);

            for (const { cue, fadeOpacity } of entries) {
                renderAssCue(ctx, canvas, track.doc, cue, fadeOpacity);
            }

            lastRenderKey = renderKey;
        },
        setAssTrack(doc: AssDocument): void {
            if (disposed) {
                return;
            }

            track = { doc, kind: 'ass' };
            lastRenderKey = '';

            if (ctx) {
                ctx.clearRect(0, 0, canvas.width, canvas.height);
            }
        },
        setPgsTrack(cues: readonly PgsCue[]): void {
            if (disposed) {
                return;
            }

            track = { cues, kind: 'pgs' };
            lastRenderKey = '';

            if (ctx) {
                ctx.clearRect(0, 0, canvas.width, canvas.height);
            }
        }
    };
}
