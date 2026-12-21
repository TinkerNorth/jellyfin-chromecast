import type { AssCue, AssPosition, EvaluatedAssSpan } from './assParser';
import {
    detectRtlDirection,
    LINE_HEIGHT_MULTIPLIER,
    sanitizeCssFontName,
    type HorizontalAlign,
    type VerticalAlign,
    type ViewportRect
} from './subtitleLayout';

export interface CollisionBands {
    bottomNextBottomY: number | null;
    middleNextTopY: number | null;
    topNextTopY: number | null;
}

export interface VisualFragment {
    readonly font: string;
    readonly fontSizePx: number;
    readonly rawWidth: number;
    readonly span: EvaluatedAssSpan;
    readonly text: string;
    readonly width: number;
}

export interface VisualLine {
    readonly fragments: readonly VisualFragment[];
    readonly height: number;
    readonly isRtl: boolean;
    readonly width: number;
}

interface ParagraphLayoutBuilder {
    readonly ctx: CanvasRenderingContext2D;
    fragments: VisualFragment[];
    readonly isRtl: boolean;
    lineHeight: number;
    readonly lines: VisualLine[];
    lineWidth: number;
    readonly maxWidth: number | null;
}

interface SpanLayoutMetrics {
    readonly font: string;
    readonly fontSizePx: number;
    readonly letterSpacingPx: number;
    readonly span: EvaluatedAssSpan;
    readonly spanLineHeight: number;
    readonly spanScaleX: number;
}

/**
 * Build a CSS font shorthand string for an evaluated ASS span scaled to viewport height.
 * @param span - Evaluated ASS text span.
 * @param scaleY - Vertical scale factor from PlayResY to viewport height.
 * @returns CSS font string.
 */
function buildCanvasFont(span: EvaluatedAssSpan, scaleY: number): string {
    const fontSizePx = Math.max(1, span.fontSize * scaleY);
    const italicPrefix = span.italic ? 'italic ' : '';
    const boldPrefix = span.bold ? 'bold ' : '';
    const safeFont = sanitizeCssFontName(span.fontName);

    return `${italicPrefix}${boldPrefix}${fontSizePx}px "${safeFont}", sans-serif`;
}

/**
 * Measure the unscaled horizontal advance width of text accounting for optional letter spacing.
 * @param ctx - Active 2D canvas context with font already set.
 * @param text - Text segment to measure.
 * @param letterSpacingPx - Extra inter-character spacing in pixels.
 * @returns Raw unscaled text width in pixels.
 */
function measureRunWidth(
    ctx: CanvasRenderingContext2D,
    text: string,
    letterSpacingPx: number
): number {
    const baseWidth = ctx.measureText(text).width;

    if (letterSpacingPx === 0) {
        return baseWidth;
    }

    const charCount = Array.from(text).length;

    return Math.max(
        0,
        baseWidth + Math.max(0, charCount - 1) * letterSpacingPx
    );
}

/**
 * Split evaluated spans across explicit hard line breaks ("\n" produced from ASS \N).
 * @param spans - Evaluated cue spans.
 * @returns Array of paragraph span arrays.
 */
export function splitSpansIntoParagraphs(
    spans: readonly EvaluatedAssSpan[]
): EvaluatedAssSpan[][] {
    let current: EvaluatedAssSpan[] = [];
    const paragraphs: EvaluatedAssSpan[][] = [current];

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
 * Commit accumulated fragments in a paragraph layout builder into a visual line.
 * @param builder - Mutable paragraph layout builder.
 */
function flushAssLine(builder: ParagraphLayoutBuilder): void {
    builder.lines.push({
        fragments: builder.fragments,
        height: builder.lineHeight,
        isRtl: builder.isRtl,
        width: builder.lineWidth
    });
    builder.fragments = [];
    builder.lineWidth = 0;
    builder.lineHeight = 0;
}

/**
 * Push a measured fragment onto the active line of a paragraph layout builder.
 * @param builder - Mutable paragraph layout builder.
 * @param metrics - Precomputed span layout metrics.
 * @param text - Fragment display text.
 * @param rawWidth - Unscaled advance width in pixels.
 * @param width - Horizontally scaled advance width in pixels.
 */
function pushAssFragment(
    builder: ParagraphLayoutBuilder,
    metrics: SpanLayoutMetrics,
    text: string,
    rawWidth: number,
    width: number
): void {
    builder.fragments.push({
        font: metrics.font,
        fontSizePx: metrics.fontSizePx,
        rawWidth,
        span: metrics.span,
        text,
        width
    });
    builder.lineWidth += width;
    builder.lineHeight = Math.max(builder.lineHeight, metrics.spanLineHeight);
}

/**
 * Wrap an unbroken token wider than maxWidth at character boundaries (for CJK, Thai, and long words).
 * @param builder - Mutable paragraph layout builder with non-null maxWidth.
 * @param metrics - Active span metrics.
 * @param token - Unbroken token exceeding maxWidth.
 * @param maxWidth - Maximum line width in pixels.
 */
function appendOversizedAssToken(
    builder: ParagraphLayoutBuilder,
    metrics: SpanLayoutMetrics,
    token: string,
    maxWidth: number
): void {
    const previousFragment = builder.fragments[builder.fragments.length - 1];

    if (previousFragment?.text.endsWith(' ') === true) {
        flushAssLine(builder);
    }

    let chunk = '';
    let chunkRawWidth = 0;
    let chunkWidth = 0;

    for (const ch of Array.from(token)) {
        const charRawWidth = builder.ctx.measureText(ch).width;
        const extraSpacing = chunk.length > 0 ? metrics.letterSpacingPx : 0;
        const nextRawWidth = Math.max(
            0,
            chunkRawWidth + charRawWidth + extraSpacing
        );
        const nextWidth = nextRawWidth * metrics.spanScaleX;
        const deltaWidth = nextWidth - chunkWidth;

        if (
            builder.lineWidth + chunkWidth > 0 &&
            builder.lineWidth + chunkWidth + deltaWidth > maxWidth
        ) {
            if (chunk.length > 0) {
                pushAssFragment(
                    builder,
                    metrics,
                    chunk,
                    chunkRawWidth,
                    chunkWidth
                );
                chunk = '';
                chunkRawWidth = 0;
            }

            flushAssLine(builder);
        }

        const effectiveSpacing = chunk.length > 0 ? metrics.letterSpacingPx : 0;

        chunk += ch;
        chunkRawWidth = Math.max(
            0,
            chunkRawWidth + charRawWidth + effectiveSpacing
        );
        chunkWidth = chunkRawWidth * metrics.spanScaleX;
    }

    pushAssFragment(builder, metrics, chunk, chunkRawWidth, chunkWidth);
}

/**
 * Append a single span into a paragraph layout builder, wrapping tokens when maxWidth is finite.
 * @param builder - Mutable paragraph layout builder.
 * @param metrics - Precomputed span layout metrics.
 */
function layoutSpanIntoBuilder(
    builder: ParagraphLayoutBuilder,
    metrics: SpanLayoutMetrics
): void {
    builder.ctx.font = metrics.font;

    if (builder.maxWidth === null) {
        const rawWidth = measureRunWidth(
            builder.ctx,
            metrics.span.text,
            metrics.letterSpacingPx
        );

        pushAssFragment(
            builder,
            metrics,
            metrics.span.text,
            rawWidth,
            rawWidth * metrics.spanScaleX
        );

        return;
    }

    const maxWidth = builder.maxWidth;

    for (const token of metrics.span.text.split(/( +)/)) {
        if (token.length === 0) {
            continue;
        }

        const isSpace = token.startsWith(' ');

        if (isSpace && builder.fragments.length === 0) {
            continue;
        }

        const rawTokenWidth = measureRunWidth(
            builder.ctx,
            token,
            metrics.letterSpacingPx
        );
        const tokenWidth = rawTokenWidth * metrics.spanScaleX;

        if (isSpace || builder.lineWidth + tokenWidth <= maxWidth) {
            pushAssFragment(builder, metrics, token, rawTokenWidth, tokenWidth);
        } else if (tokenWidth <= maxWidth) {
            flushAssLine(builder);
            pushAssFragment(builder, metrics, token, rawTokenWidth, tokenWidth);
        } else {
            appendOversizedAssToken(builder, metrics, token, maxWidth);
        }
    }
}

/**
 * Measure and wrap a single paragraph of evaluated spans into visual lines.
 * Supports word wrapping for space-delimited text and grapheme-level breaking for CJK/Thai/long unbroken tokens.
 * @param ctx - Target 2D canvas context used for text measurement.
 * @param paragraph - Spans belonging to a single hard-break paragraph.
 * @param scaleX - Horizontal scale factor from PlayResX to viewport width.
 * @param scaleY - Vertical scale factor from PlayResY to viewport height.
 * @param maxWidth - Maximum line width in canvas pixels, or null to disable automatic wrapping.
 * @returns Measured VisualLine records.
 */
export function layoutAssParagraph(
    ctx: CanvasRenderingContext2D,
    paragraph: readonly EvaluatedAssSpan[],
    scaleX: number,
    scaleY: number,
    maxWidth: number | null
): VisualLine[] {
    if (paragraph.length === 0) {
        const defaultHeight = Math.max(1, 20 * scaleY) * LINE_HEIGHT_MULTIPLIER;

        return [
            { fragments: [], height: defaultHeight, isRtl: false, width: 0 }
        ];
    }

    const builder: ParagraphLayoutBuilder = {
        ctx,
        fragments: [],
        isRtl: detectRtlDirection(paragraph.map((span) => span.text)),
        lineHeight: 0,
        lines: [],
        lineWidth: 0,
        maxWidth
    };

    for (const span of paragraph) {
        const fontSizePx = Math.max(1, span.fontSize * scaleY);
        const spanScaleY = Math.max(0.01, span.scaleY / 100);
        const metrics: SpanLayoutMetrics = {
            font: buildCanvasFont(span, scaleY),
            fontSizePx,
            letterSpacingPx: span.letterSpacing * scaleX,
            span,
            spanLineHeight: fontSizePx * spanScaleY * LINE_HEIGHT_MULTIPLIER,
            spanScaleX: span.scaleX / 100
        };

        layoutSpanIntoBuilder(builder, metrics);
    }

    if (builder.fragments.length > 0) {
        flushAssLine(builder);
    }

    return builder.lines;
}

/**
 * Resolve horizontal alignment category from ASS numpad alignment 1..9.
 * @param alignment - ASS numpad alignment (1..9).
 * @returns HorizontalAlign ('left', 'center', or 'right').
 */
export function resolveAssHorizontalAlign(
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
export function resolveAssVerticalAlign(
    alignment: AssCue['alignment']
): VerticalAlign {
    if (alignment <= 3) {
        return 'bottom';
    }

    if (alignment <= 6) {
        return 'middle';
    }

    return 'top';
}

/**
 * Compute horizontal anchor coordinate for an ASS cue inside the video viewport.
 * @param cue - Active AssCue.
 * @param position - Evaluated explicit position (\pos or \move), or null.
 * @param horizontalAlign - Derived horizontal alignment.
 * @param viewport - Active video ViewportRect.
 * @param scaleX - Horizontal scale factor from PlayResX to viewport width.
 * @returns Horizontal anchor coordinate in pixels.
 */
export function resolveAssAnchorX(
    cue: AssCue,
    position: AssPosition | null,
    horizontalAlign: HorizontalAlign,
    viewport: ViewportRect,
    scaleX: number
): number {
    if (position !== null) {
        return viewport.x + position.x * scaleX;
    }

    if (horizontalAlign === 'left') {
        return viewport.x + cue.marginL * scaleX;
    }

    if (horizontalAlign === 'right') {
        return viewport.x + viewport.width - cue.marginR * scaleX;
    }

    return (
        viewport.x +
        (cue.marginL * scaleX + (viewport.width - cue.marginR * scaleX)) / 2
    );
}

/**
 * Compute vertical block top coordinate for an ASS cue, stacking colliding non-positioned cues cleanly.
 * @param params - Cue alignment, evaluated position, viewport metrics, and mutable collision bands.
 * @returns Top Y coordinate of the cue block in pixels.
 */
export function resolveAssBlockTopY(
    params: Readonly<{
        collisionBands: CollisionBands;
        cue: AssCue;
        position: AssPosition | null;
        scaleY: number;
        totalHeight: number;
        verticalAlign: VerticalAlign;
        verticalPositionPct: number | null;
        viewport: ViewportRect;
    }>
): number {
    const {
        collisionBands,
        cue,
        position,
        scaleY,
        totalHeight,
        verticalAlign,
        verticalPositionPct,
        viewport
    } = params;

    if (position !== null) {
        const anchorY = viewport.y + position.y * scaleY;

        if (verticalAlign === 'top') {
            return anchorY;
        }

        if (verticalAlign === 'middle') {
            return anchorY - totalHeight / 2;
        }

        return anchorY - totalHeight;
    }

    if (verticalAlign === 'top') {
        const desiredTop = viewport.y + cue.marginV * scaleY;
        const effectiveTop =
            collisionBands.topNextTopY === null
                ? desiredTop
                : Math.max(desiredTop, collisionBands.topNextTopY);

        collisionBands.topNextTopY = effectiveTop + totalHeight;

        return effectiveTop;
    }

    if (verticalAlign === 'middle') {
        const desiredTop = viewport.y + viewport.height / 2 - totalHeight / 2;
        const effectiveTop =
            collisionBands.middleNextTopY === null
                ? desiredTop
                : Math.max(desiredTop, collisionBands.middleNextTopY);

        collisionBands.middleNextTopY = effectiveTop + totalHeight;

        return effectiveTop;
    }

    const desiredBottom =
        verticalPositionPct !== null
            ? viewport.y + (viewport.height * verticalPositionPct) / 100
            : viewport.y + viewport.height - cue.marginV * scaleY;
    const effectiveBottom =
        collisionBands.bottomNextBottomY === null
            ? desiredBottom
            : Math.min(desiredBottom, collisionBands.bottomNextBottomY);
    const topY = effectiveBottom - totalHeight;

    collisionBands.bottomNextBottomY = topY;

    return topY;
}
