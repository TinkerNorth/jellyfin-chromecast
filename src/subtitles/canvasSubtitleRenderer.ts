import {
    resolveVttRenderStyle,
    type VttRenderStyle
} from '../domain/subtitles';
import type {
    AssCue,
    AssDocument,
    AssPosition,
    EvaluatedAssSpan
} from './assParser';
import {
    evaluateAssCueOpacity,
    evaluateAssCuePosition,
    evaluateAssSpanStyle,
    findActiveAssCues
} from './assParser';
import type { PgsBitmap, PgsCue } from './pgsParser';
import { decodePgsCueBitmaps, findActivePgsCueIndex } from './pgsParser';
import {
    findActiveVttCues,
    parseVtt,
    type ParsedVttDocument,
    type VttCue,
    type VttTextRun
} from './vttParser';

export interface CanvasSubtitleRendererOptions {
    readonly cancelAnimationFrame?: (handle: number) => void;
    readonly requestAnimationFrame?: (onFrame: FrameRequestCallback) => number;
}

export interface CanvasSubtitleRenderer {
    clear(): void;
    dispose(): void;
    readonly invalidateCache?: () => void;
    readonly loadVtt: (vttText: string, style?: VttRenderStyle) => void;
    renderAtTime(timeSec: number): void;
    setAssTrack(doc: AssDocument): void;
    setPgsTrack(cues: readonly PgsCue[]): void;
    setVerticalPosition?(pct: number | null): void;
    setVideoAspectRatio?(aspectRatio: number | null): void;
    readonly setVttStyle?: (style: VttRenderStyle) => void;
    startAnimationLoop?(getTimeSec: () => number): void;
    stopAnimationLoop?(): void;
}

export interface CanvasSubtitleRendererController extends CanvasSubtitleRenderer {
    readonly invalidateCache: () => void;
    setVerticalPosition(pct: number | null): void;
    setVideoAspectRatio(aspectRatio: number | null): void;
    readonly setVttStyle: (style: VttRenderStyle) => void;
    startAnimationLoop(getTimeSec: () => number): void;
    stopAnimationLoop(): void;
}

type ActiveTrack =
    | Readonly<{ cues: readonly PgsCue[]; kind: 'pgs' }>
    | Readonly<{ doc: AssDocument; kind: 'ass' }>
    | Readonly<{
          doc: ParsedVttDocument;
          kind: 'vtt';
          style: VttRenderStyle;
      }>
    | Readonly<{ kind: 'none' }>;

type HorizontalAlign = 'center' | 'left' | 'right';
type VerticalAlign = 'bottom' | 'middle' | 'top';

interface ViewportRect {
    readonly height: number;
    readonly width: number;
    readonly x: number;
    readonly y: number;
}

interface VisualFragment {
    readonly font: string;
    readonly fontSizePx: number;
    readonly rawWidth: number;
    readonly span: EvaluatedAssSpan;
    readonly text: string;
    readonly width: number;
}

interface VisualLine {
    readonly fragments: readonly VisualFragment[];
    readonly height: number;
    readonly isRtl: boolean;
    readonly width: number;
}

interface CollisionBands {
    bottomNextBottomY: number | null;
    middleNextTopY: number | null;
    topNextTopY: number | null;
}

interface EvaluatedAssCueEntry {
    readonly cue: AssCue;
    readonly fadeOpacity: number;
    readonly position: AssPosition | null;
    readonly spans: readonly EvaluatedAssSpan[];
}

interface MutableVttVisualFragment {
    readonly font: string;
    readonly run: VttTextRun;
    text: string;
    width: number;
}

interface VttVisualLine {
    readonly fragments: readonly MutableVttVisualFragment[];
    readonly width: number;
}

const LINE_HEIGHT_MULTIPLIER = 1.25;
const EMPTY_RENDER_KEY = 'empty';
const PGS_BITMAP_CACHE_MAX_SIZE = 8;
const ASPECT_RATIO_EPSILON = 0.001;
const VTT_BASE_FONT_HEIGHT_RATIO = 0.048;
const VTT_MIN_FONT_SIZE_PX = 12;
const VTT_DEFAULT_BOTTOM_PCT = 90;
const VTT_HORIZONTAL_MARGIN_RATIO = 0.05;
const HEX_ALPHA_COLOR_PATTERN = /^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})$/;
const GENERIC_CSS_FONTS = new Set<string>([
    'cursive',
    'fantasy',
    'monospace',
    'sans-serif',
    'serif',
    'system-ui'
]);

const FIRST_STRONG_DIRECTION_PATTERN =
    /[A-Za-z\u00C0-\u024F\u0400-\u04FF\u0590-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const RTL_CHARACTER_PATTERN = /[\u0590-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;

/**
 * Compute a letterboxed or pillarboxed viewport rectangle inside the canvas matching contentAspectRatio.
 * @param canvasWidth - Full overlay canvas width in pixels.
 * @param canvasHeight - Full overlay canvas height in pixels.
 * @param contentAspectRatio - Target video aspect ratio (width / height), or null for full canvas.
 * @returns Active ViewportRect inside the canvas.
 */
function computeVideoViewport(
    canvasWidth: number,
    canvasHeight: number,
    contentAspectRatio: number | null
): ViewportRect {
    if (
        contentAspectRatio === null ||
        contentAspectRatio <= 0 ||
        canvasWidth <= 0 ||
        canvasHeight <= 0
    ) {
        return {
            height: canvasHeight,
            width: canvasWidth,
            x: 0,
            y: 0
        };
    }

    const canvasAspect = canvasWidth / canvasHeight;

    if (Math.abs(canvasAspect - contentAspectRatio) < ASPECT_RATIO_EPSILON) {
        return {
            height: canvasHeight,
            width: canvasWidth,
            x: 0,
            y: 0
        };
    }

    if (canvasAspect > contentAspectRatio) {
        const viewWidth = canvasHeight * contentAspectRatio;

        return {
            height: canvasHeight,
            width: viewWidth,
            x: (canvasWidth - viewWidth) / 2,
            y: 0
        };
    }

    const viewHeight = canvasWidth / contentAspectRatio;

    return {
        height: viewHeight,
        width: canvasWidth,
        x: 0,
        y: (canvasHeight - viewHeight) / 2
    };
}

/**
 * Escape backslashes, quotes, and line breaks in an untrusted CSS font family name.
 * @param fontName - Raw ASS font family name.
 * @returns Sanitized font family name safe for interpolation inside CSS double quotes.
 */
function sanitizeCssFontName(fontName: string): string {
    const cleaned = fontName
        .replaceAll('\\', '\\\\')
        .replaceAll('"', '\\"')
        .replaceAll('\r', '')
        .replaceAll('\n', '')
        .trim();

    return cleaned.length > 0 ? cleaned : 'Arial';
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
 * Detect whether a paragraph has right-to-left base direction using its first strong directional character.
 * @param paragraph - Spans belonging to one hard-break paragraph.
 * @returns True when the first strong directional character belongs to an RTL script (Arabic/Hebrew).
 */
function isRtlParagraph(paragraph: readonly EvaluatedAssSpan[]): boolean {
    for (const span of paragraph) {
        const match = FIRST_STRONG_DIRECTION_PATTERN.exec(span.text);

        if (match) {
            return RTL_CHARACTER_PATTERN.test(match[0]);
        }
    }

    return false;
}

/**
 * Check whether a normalized CSS rgba() color string is fully transparent (alpha === 0).
 * @param rgba - CSS rgba() string.
 * @returns True when alpha is 0.
 */
function isColorTransparent(rgba: string): boolean {
    return /,\s*0(?:\.0+)?\)$/.test(rgba.trim());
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
function splitSpansIntoParagraphs(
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
 * Measure and wrap a single paragraph of evaluated spans into visual lines.
 * Supports word wrapping for space-delimited text and grapheme-level breaking for CJK/Thai/long unbroken tokens.
 * @param ctx - Target 2D canvas context used for text measurement.
 * @param paragraph - Spans belonging to a single hard-break paragraph.
 * @param scaleX - Horizontal scale factor from PlayResX to viewport width.
 * @param scaleY - Vertical scale factor from PlayResY to viewport height.
 * @param maxWidth - Maximum line width in canvas pixels, or null to disable automatic wrapping.
 * @returns Measured VisualLine records.
 */
function layoutParagraph(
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

    const isRtl = isRtlParagraph(paragraph);
    const lines: VisualLine[] = [];
    let fragments: VisualFragment[] = [];
    let lineWidth = 0;
    let lineHeight = 0;

    /**
     * Commit accumulated fragments as a completed visual line and reset running metrics.
     */
    function flushLine(): void {
        lines.push({
            fragments,
            height: lineHeight,
            isRtl,
            width: lineWidth
        });
        fragments = [];
        lineWidth = 0;
        lineHeight = 0;
    }

    /**
     * Append a measured text fragment onto the current line.
     * @param span - Evaluated span metadata.
     * @param font - CSS font string.
     * @param fontSizePx - Scaled font size in pixels.
     * @param spanLineHeight - Scaled line height in pixels.
     * @param text - Fragment text.
     * @param rawWidth - Unscaled text width in pixels.
     * @param width - Horizontally scaled fragment width in pixels.
     */
    function pushFragment(
        span: EvaluatedAssSpan,
        font: string,
        fontSizePx: number,
        spanLineHeight: number,
        text: string,
        rawWidth: number,
        width: number
    ): void {
        fragments.push({
            font,
            fontSizePx,
            rawWidth,
            span,
            text,
            width
        });
        lineWidth += width;
        lineHeight = Math.max(lineHeight, spanLineHeight);
    }

    for (const span of paragraph) {
        const font = buildCanvasFont(span, scaleY);
        const fontSizePx = Math.max(1, span.fontSize * scaleY);
        const spanScaleX = span.scaleX / 100;
        const spanScaleY = Math.max(0.01, span.scaleY / 100);
        const spanLineHeight = fontSizePx * spanScaleY * LINE_HEIGHT_MULTIPLIER;
        const letterSpacingPx = span.letterSpacing * scaleX;

        ctx.font = font;

        if (maxWidth === null) {
            const rawWidth = measureRunWidth(ctx, span.text, letterSpacingPx);

            pushFragment(
                span,
                font,
                fontSizePx,
                spanLineHeight,
                span.text,
                rawWidth,
                rawWidth * spanScaleX
            );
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

            const rawTokenWidth = measureRunWidth(ctx, token, letterSpacingPx);
            const tokenWidth = rawTokenWidth * spanScaleX;

            if (isSpace || lineWidth + tokenWidth <= maxWidth) {
                pushFragment(
                    span,
                    font,
                    fontSizePx,
                    spanLineHeight,
                    token,
                    rawTokenWidth,
                    tokenWidth
                );
                continue;
            }

            if (tokenWidth <= maxWidth) {
                flushLine();
                pushFragment(
                    span,
                    font,
                    fontSizePx,
                    spanLineHeight,
                    token,
                    rawTokenWidth,
                    tokenWidth
                );
                continue;
            }

            const previousFragment = fragments[fragments.length - 1];

            if (previousFragment?.text.endsWith(' ')) {
                flushLine();
            }

            let chunk = '';
            let chunkRawWidth = 0;
            let chunkWidth = 0;

            for (const ch of Array.from(token)) {
                const charRawWidth = ctx.measureText(ch).width;
                const extraSpacing = chunk.length > 0 ? letterSpacingPx : 0;
                const nextRawWidth = Math.max(
                    0,
                    chunkRawWidth + charRawWidth + extraSpacing
                );
                const nextWidth = nextRawWidth * spanScaleX;
                const deltaWidth = nextWidth - chunkWidth;

                if (
                    lineWidth + chunkWidth > 0 &&
                    lineWidth + chunkWidth + deltaWidth > maxWidth
                ) {
                    if (chunk.length > 0) {
                        pushFragment(
                            span,
                            font,
                            fontSizePx,
                            spanLineHeight,
                            chunk,
                            chunkRawWidth,
                            chunkWidth
                        );
                        chunk = '';
                        chunkRawWidth = 0;
                    }

                    flushLine();
                }

                const effectiveSpacing = chunk.length > 0 ? letterSpacingPx : 0;

                chunk += ch;
                chunkRawWidth = Math.max(
                    0,
                    chunkRawWidth + charRawWidth + effectiveSpacing
                );
                chunkWidth = chunkRawWidth * spanScaleX;
            }

            pushFragment(
                span,
                font,
                fontSizePx,
                spanLineHeight,
                chunk,
                chunkRawWidth,
                chunkWidth
            );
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
 * Compute horizontal anchor coordinate for an ASS cue inside the video viewport.
 * @param cue - Active AssCue.
 * @param position - Evaluated explicit position (\pos or \move), or null.
 * @param horizontalAlign - Derived horizontal alignment.
 * @param viewport - Active video ViewportRect.
 * @param scaleX - Horizontal scale factor from PlayResX to viewport width.
 * @returns Horizontal anchor coordinate in pixels.
 */
function resolveAnchorX(
    cue: AssCue,
    position: AssPosition | null,
    horizontalAlign: HorizontalAlign,
    viewport: ViewportRect,
    scaleX: number
): number {
    if (position) {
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
 * @param cue - Active AssCue.
 * @param position - Evaluated explicit position (\pos or \move), or null.
 * @param verticalAlign - Derived vertical alignment.
 * @param viewport - Active video ViewportRect.
 * @param scaleY - Vertical scale factor from PlayResY to viewport height.
 * @param totalHeight - Combined height of all wrapped visual lines in pixels.
 * @param verticalPositionPct - Optional bottom-alignment vertical position percentage (0..100).
 * @param collisionBands - Mutable vertical band occupancy tracker for the current frame.
 * @returns Top Y coordinate of the cue block in pixels.
 */
function resolveBlockTopY(
    cue: AssCue,
    position: AssPosition | null,
    verticalAlign: VerticalAlign,
    viewport: ViewportRect,
    scaleY: number,
    totalHeight: number,
    verticalPositionPct: number | null,
    collisionBands: CollisionBands
): number {
    if (position) {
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
 * Draw a text string either as a single call or stepped character-by-character for letter spacing.
 * @param ctx - Target 2D canvas context.
 * @param text - Text content to paint.
 * @param anchorX - Text anchor X coordinate.
 * @param y - Text top Y coordinate.
 * @param letterSpacingPx - Extra inter-character spacing in pixels.
 * @param isRtl - Whether paragraph direction is RTL.
 * @param mode - Paint mode ('fill' or 'stroke').
 */
function paintTextRun(
    ctx: CanvasRenderingContext2D,
    text: string,
    anchorX: number,
    y: number,
    letterSpacingPx: number,
    isRtl: boolean,
    mode: 'fill' | 'stroke'
): void {
    if (letterSpacingPx !== 0 && !isRtl) {
        let charX = anchorX;

        for (const ch of Array.from(text)) {
            if (mode === 'stroke') {
                ctx.strokeText(ch, charX, y);
            } else {
                ctx.fillText(ch, charX, y);
            }

            charX += ctx.measureText(ch).width + letterSpacingPx;
        }

        return;
    }

    if (mode === 'stroke') {
        ctx.strokeText(text, anchorX, y);
    } else {
        ctx.fillText(text, anchorX, y);
    }
}

/**
 * Draw a single styled ASS visual fragment onto a target 2D canvas context.
 * Handles transforms (\fscx, \fscy, \frz), letter spacing (\fsp), RTL direction, karaoke fills, outlines, shadows, and decorations.
 * @param targetCtx - Target 2D canvas context (primary or offscreen scratch).
 * @param fragment - Measured VisualFragment.
 * @param cue - Parent AssCue.
 * @param doc - Parent AssDocument.
 * @param scaleX - Horizontal scale factor.
 * @param scaleY - Vertical scale factor.
 * @param lineHeight - Height of the visual line in pixels.
 * @param originX - Left edge X coordinate of the fragment.
 * @param originY - Top edge Y coordinate of the fragment.
 * @param targetAlpha - Global alpha to apply during drawing.
 * @param isRtl - Whether the line uses RTL text direction.
 */
function drawFragmentCore(
    targetCtx: CanvasRenderingContext2D,
    fragment: VisualFragment,
    cue: AssCue,
    doc: AssDocument,
    scaleX: number,
    scaleY: number,
    lineHeight: number,
    originX: number,
    originY: number,
    targetAlpha: number,
    isRtl: boolean
): void {
    const { span } = fragment;
    const borderScale = doc.scaledBorderAndShadow ? scaleY : 1;
    const letterSpacingPx = span.letterSpacing * scaleX;
    const hasShadow = span.shadow > 0 && cue.borderStyle !== 3;
    const suppressKoOutline =
        span.karaokeMode === 'ko' && span.karaokeProgress === 0;
    const hasOutline =
        span.border > 0 && cue.borderStyle !== 3 && !suppressKoOutline;

    targetCtx.save();
    targetCtx.globalAlpha = targetAlpha;

    const hasTransform =
        span.rotationZ !== 0 || span.scaleX !== 100 || span.scaleY !== 100;
    const centerX = originX + fragment.width / 2;
    const centerY = originY + fragment.fontSizePx / 2;

    if (hasTransform) {
        targetCtx.translate(centerX, centerY);

        if (span.rotationZ !== 0) {
            targetCtx.rotate((-span.rotationZ * Math.PI) / 180);
        }

        if (span.scaleX !== 100 || span.scaleY !== 100) {
            targetCtx.scale(span.scaleX / 100, span.scaleY / 100);
        }

        targetCtx.translate(-centerX, -centerY);
    }

    targetCtx.font = fragment.font;
    targetCtx.direction = isRtl ? 'rtl' : 'ltr';
    targetCtx.textAlign = isRtl ? 'right' : 'left';
    targetCtx.textBaseline = 'top';

    const textAnchorX = isRtl
        ? centerX + fragment.rawWidth / 2
        : centerX - fragment.rawWidth / 2;
    const decoLeftX = centerX - fragment.rawWidth / 2;

    if (hasShadow) {
        targetCtx.shadowColor = span.backColor;
        targetCtx.shadowOffsetX = span.shadow * borderScale;
        targetCtx.shadowOffsetY = span.shadow * borderScale;
        targetCtx.shadowBlur = 0;
    }

    if (hasOutline) {
        targetCtx.lineJoin = 'round';
        targetCtx.lineWidth = span.border * 2 * borderScale;
        targetCtx.strokeStyle = span.outlineColor;
        paintTextRun(
            targetCtx,
            fragment.text,
            textAnchorX,
            originY,
            letterSpacingPx,
            isRtl,
            'stroke'
        );
        targetCtx.shadowColor = 'transparent';
        targetCtx.shadowOffsetX = 0;
        targetCtx.shadowOffsetY = 0;
    }

    if (span.karaokeProgress === null || span.karaokeProgress >= 1) {
        targetCtx.fillStyle = span.primaryColor;
        paintTextRun(
            targetCtx,
            fragment.text,
            textAnchorX,
            originY,
            letterSpacingPx,
            isRtl,
            'fill'
        );
    } else if (span.karaokeProgress <= 0) {
        targetCtx.fillStyle = span.secondaryColor;
        paintTextRun(
            targetCtx,
            fragment.text,
            textAnchorX,
            originY,
            letterSpacingPx,
            isRtl,
            'fill'
        );
    } else {
        targetCtx.fillStyle = span.secondaryColor;
        paintTextRun(
            targetCtx,
            fragment.text,
            textAnchorX,
            originY,
            letterSpacingPx,
            isRtl,
            'fill'
        );

        const revealWidth = fragment.rawWidth * span.karaokeProgress;
        const revealX = isRtl
            ? decoLeftX + fragment.rawWidth - revealWidth
            : decoLeftX;

        targetCtx.save();
        targetCtx.shadowColor = 'transparent';
        targetCtx.beginPath();
        targetCtx.rect(revealX, originY, revealWidth, lineHeight);
        targetCtx.clip();
        targetCtx.fillStyle = span.primaryColor;
        paintTextRun(
            targetCtx,
            fragment.text,
            textAnchorX,
            originY,
            letterSpacingPx,
            isRtl,
            'fill'
        );
        targetCtx.restore();
    }

    if (span.underline || span.strikeOut) {
        targetCtx.shadowColor = 'transparent';
        targetCtx.shadowOffsetX = 0;
        targetCtx.shadowOffsetY = 0;
        targetCtx.fillStyle =
            span.karaokeProgress !== null && span.karaokeProgress <= 0
                ? span.secondaryColor
                : span.primaryColor;

        const thickness = Math.max(1, fragment.fontSizePx * 0.06);

        if (span.underline) {
            targetCtx.fillRect(
                decoLeftX,
                originY + fragment.fontSizePx * 0.95,
                fragment.rawWidth,
                thickness
            );
        }

        if (span.strikeOut) {
            targetCtx.fillRect(
                decoLeftX,
                originY + fragment.fontSizePx * 0.52,
                fragment.rawWidth,
                thickness
            );
        }
    }

    targetCtx.restore();
}

/**
 * Draw a single active ASS cue onto the 2D canvas context with collision stacking, clipping, and alpha-safe compositing.
 * @param ctx - Target 2D canvas context.
 * @param doc - Parent AssDocument providing PlayResX/PlayResY and layout rules.
 * @param entry - Pre-evaluated cue, fade opacity, position, and animated spans.
 * @param viewport - Active video ViewportRect inside the overlay canvas.
 * @param verticalPositionPct - Optional bottom-alignment vertical position percentage (0..100).
 * @param collisionBands - Mutable vertical band occupancy tracker for stacking simultaneous cues.
 * @param getScratchCanvas - Lazy scratch canvas provider for alpha-safe stroke+fill compositing.
 */
function renderAssCue(
    ctx: CanvasRenderingContext2D,
    doc: AssDocument,
    entry: EvaluatedAssCueEntry,
    viewport: ViewportRect,
    verticalPositionPct: number | null,
    collisionBands: CollisionBands,
    getScratchCanvas: () => HTMLCanvasElement
): void {
    const { cue, fadeOpacity, position, spans } = entry;

    if (fadeOpacity <= 0) {
        return;
    }

    const scaleX = viewport.width / doc.playResX;
    const scaleY = viewport.height / doc.playResY;
    const borderScale = doc.scaledBorderAndShadow ? scaleY : 1;
    const disableWrap = position !== null || doc.wrapStyle === 2;
    const maxWidth = disableWrap
        ? null
        : Math.max(1, viewport.width - (cue.marginL + cue.marginR) * scaleX);
    const paragraphs = splitSpansIntoParagraphs(spans);
    const visualLines: VisualLine[] = [];

    for (const paragraph of paragraphs) {
        for (const line of layoutParagraph(
            ctx,
            paragraph,
            scaleX,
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
    const anchorX = resolveAnchorX(
        cue,
        position,
        horizontalAlign,
        viewport,
        scaleX
    );
    let cursorY = resolveBlockTopY(
        cue,
        position,
        verticalAlign,
        viewport,
        scaleY,
        totalHeight,
        verticalPositionPct,
        collisionBands
    );

    if (cue.clip) {
        const clipX = viewport.x + cue.clip.x1 * scaleX;
        const clipY = viewport.y + cue.clip.y1 * scaleY;
        const clipW = Math.max(0, (cue.clip.x2 - cue.clip.x1) * scaleX);
        const clipH = Math.max(0, (cue.clip.y2 - cue.clip.y1) * scaleY);

        ctx.save();
        ctx.beginPath();

        if (cue.clip.inverse) {
            ctx.rect(viewport.x, viewport.y, viewport.width, viewport.height);
            ctx.rect(clipX, clipY, clipW, clipH);
            ctx.clip('evenodd');
        } else {
            ctx.rect(clipX, clipY, clipW, clipH);
            ctx.clip();
        }
    }

    for (const line of visualLines) {
        const lineStartX = resolveLineStartX(
            anchorX,
            horizontalAlign,
            line.width
        );
        const firstFragment = line.width > 0 ? line.fragments[0] : undefined;

        if (cue.borderStyle === 3 && firstFragment) {
            const boxPad = firstFragment.span.border * borderScale;
            const boxColor = isColorTransparent(firstFragment.span.outlineColor)
                ? cue.backColor
                : firstFragment.span.outlineColor;

            ctx.save();
            ctx.globalAlpha = fadeOpacity;
            ctx.fillStyle = boxColor;
            ctx.fillRect(
                lineStartX - boxPad,
                cursorY,
                line.width + boxPad * 2,
                line.height
            );
            ctx.restore();
        }

        let cursorX = line.isRtl ? lineStartX + line.width : lineStartX;

        for (const fragment of line.fragments) {
            const originX = line.isRtl ? cursorX - fragment.width : cursorX;
            const effectiveAlpha = fadeOpacity * fragment.span.alpha;

            if (effectiveAlpha > 0) {
                const suppressKoOutline =
                    fragment.span.karaokeMode === 'ko' &&
                    fragment.span.karaokeProgress === 0;
                const hasOutline =
                    fragment.span.border > 0 &&
                    cue.borderStyle !== 3 &&
                    !suppressKoOutline;

                if (effectiveAlpha < 1 && hasOutline) {
                    const scaleXFactor = Math.max(
                        1,
                        fragment.span.scaleX / 100
                    );
                    const scaleYFactor = Math.max(
                        1,
                        fragment.span.scaleY / 100
                    );
                    const rotationPad =
                        fragment.span.rotationZ !== 0
                            ? Math.ceil(
                                  Math.hypot(fragment.width, line.height) / 2
                              )
                            : 0;
                    const baseEdgePad =
                        fragment.span.border * 2 * borderScale +
                        fragment.span.shadow * borderScale +
                        4;
                    const padX =
                        Math.ceil(baseEdgePad * scaleXFactor) + rotationPad;
                    const verticalScaleOverhang =
                        (fragment.fontSizePx * (scaleYFactor - 1)) / 2;
                    const padY =
                        Math.ceil(
                            baseEdgePad * scaleYFactor + verticalScaleOverhang
                        ) + rotationPad;
                    const scratch = getScratchCanvas();

                    scratch.width = Math.max(
                        1,
                        Math.ceil(fragment.width + padX * 2)
                    );
                    scratch.height = Math.max(
                        1,
                        Math.ceil(line.height + padY * 2)
                    );

                    const scratchCtx = scratch.getContext('2d');

                    if (scratchCtx) {
                        drawFragmentCore(
                            scratchCtx,
                            fragment,
                            cue,
                            doc,
                            scaleX,
                            scaleY,
                            line.height,
                            padX,
                            padY,
                            1,
                            line.isRtl
                        );
                        ctx.save();
                        ctx.globalAlpha = effectiveAlpha;
                        ctx.drawImage(
                            scratch,
                            0,
                            0,
                            scratch.width,
                            scratch.height,
                            originX - padX,
                            cursorY - padY,
                            scratch.width,
                            scratch.height
                        );
                        ctx.restore();
                    } else {
                        drawFragmentCore(
                            ctx,
                            fragment,
                            cue,
                            doc,
                            scaleX,
                            scaleY,
                            line.height,
                            originX,
                            cursorY,
                            effectiveAlpha,
                            line.isRtl
                        );
                    }
                } else {
                    drawFragmentCore(
                        ctx,
                        fragment,
                        cue,
                        doc,
                        scaleX,
                        scaleY,
                        line.height,
                        originX,
                        cursorY,
                        effectiveAlpha,
                        line.isRtl
                    );
                }
            }

            cursorX = line.isRtl
                ? cursorX - fragment.width
                : cursorX + fragment.width;
        }

        cursorY += line.height;
    }

    if (cue.clip) {
        ctx.restore();
    }
}

/**
 * Composite a PGS cue's decoded RGBA bitmaps onto the overlay canvas using alpha-blended drawImage.
 * Preserves video aspect ratio (pillarbox/letterbox) and prevents overlapping PGS objects from erasing each other.
 * @param ctx - Target 2D canvas context.
 * @param canvas - Target HTMLCanvasElement.
 * @param cue - Active PgsCue metadata.
 * @param bitmaps - Decoded RGBA PgsBitmap list for the cue.
 * @param videoAspectRatio - Optional explicit video aspect ratio override.
 * @param getScratchCanvas - Lazy scratch canvas provider for source-over alpha blits.
 */
function renderPgsCue(
    ctx: CanvasRenderingContext2D,
    canvas: HTMLCanvasElement,
    cue: PgsCue,
    bitmaps: readonly PgsBitmap[],
    videoAspectRatio: number | null,
    getScratchCanvas: () => HTMLCanvasElement
): void {
    const hasVideoDims = cue.videoWidth > 0 && cue.videoHeight > 0;
    const effectiveAspect =
        videoAspectRatio ??
        (hasVideoDims ? cue.videoWidth / cue.videoHeight : null);
    const viewport = computeVideoViewport(
        canvas.width,
        canvas.height,
        effectiveAspect
    );
    const scaleX =
        hasVideoDims && viewport.width > 0
            ? viewport.width / cue.videoWidth
            : 1;
    const scaleY =
        hasVideoDims && viewport.height > 0
            ? viewport.height / cue.videoHeight
            : 1;

    for (const bitmap of bitmaps) {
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
            viewport.x + bitmap.x * scaleX,
            viewport.y + bitmap.y * scaleY,
            bitmap.width * scaleX,
            bitmap.height * scaleY
        );
    }
}

/**
 * Check whether two ordered active ASS cue lists contain the exact same AssCue references.
 * @param a - Current active ASS cue list.
 * @param b - Previously rendered static ASS cue list.
 * @returns True when both lists have identical length and element-by-element references.
 */
function areSameCueList(a: readonly AssCue[], b: readonly AssCue[]): boolean {
    if (a.length !== b.length) {
        return false;
    }

    for (let index = 0; index < a.length; index += 1) {
        if (a[index] !== b[index]) {
            return false;
        }
    }

    return true;
}

/**
 * Serialize an evaluated ASS cue entry into a deterministic render memoization fragment.
 * @param entry - Pre-evaluated ASS cue entry.
 * @returns Compact render-key string capturing all visual state.
 */
function buildAssEntryKey(entry: EvaluatedAssCueEntry): string {
    const { cue, fadeOpacity, position, spans } = entry;
    const posKey = position
        ? `${Math.round(position.x * 10)},${Math.round(position.y * 10)}`
        : 'auto';
    const dynamicSpanKey = cue.hasAnimation
        ? spans
              .map(
                  (span) =>
                      `${Math.round(span.alpha * 1000)}:${Math.round(span.fontSize * 10)}:${span.primaryColor}:${span.outlineColor}:${Math.round(span.border * 10)}:${Math.round(span.shadow * 10)}:${Math.round(span.scaleX * 10)}:${Math.round(span.scaleY * 10)}:${Math.round(span.rotationZ * 10)}:${span.karaokeProgress === null ? 'n' : Math.round(span.karaokeProgress * 1000)}`
              )
              .join(',')
        : 'static';

    return `${cue.layer}:${cue.startSec}:${cue.endSec}:${Math.round(fadeOpacity * 1000)}:${posKey}:${dynamicSpanKey}:${cue.text}`;
}

/**
 * Determine whether a CSS color string has non-zero opacity.
 * @param color - CSS hex (#RRGGBB / #RRGGBBAA), rgba(), or keyword color string.
 * @returns True when the color renders visibly (alpha > 0).
 */
function hasVisibleAlpha(color: string): boolean {
    const trimmed = color.trim();

    if (trimmed.toLowerCase() === 'transparent') {
        return false;
    }

    const hexAlphaMatch = HEX_ALPHA_COLOR_PATTERN.exec(trimmed);

    if (hexAlphaMatch) {
        return parseInt(String(hexAlphaMatch[1]), 16) > 0;
    }

    return !isColorTransparent(trimmed);
}

/**
 * Build a CSS font shorthand string for a WebVTT text run.
 * @param run - Styled VttTextRun.
 * @param fontSizePx - Computed pixel font size.
 * @param fontFamily - Configured font family name or generic CSS keyword.
 * @returns CSS font string.
 */
function buildVttRunFont(
    run: VttTextRun,
    fontSizePx: number,
    fontFamily: string
): string {
    const italicPrefix = run.italic ? 'italic ' : '';
    const boldPrefix = run.bold ? 'bold ' : '';
    const trimmedFamily = fontFamily.trim();
    const familyCss = GENERIC_CSS_FONTS.has(trimmedFamily.toLowerCase())
        ? trimmedFamily.toLowerCase()
        : `"${sanitizeCssFontName(trimmedFamily)}", sans-serif`;

    return `${italicPrefix}${boldPrefix}${fontSizePx}px ${familyCss}`;
}

/**
 * Fill a rounded rectangle using Chrome 90 compatible quadraticCurveTo path primitives.
 * @param ctx - Target 2D canvas context with fillStyle already configured.
 * @param x - Left edge X coordinate.
 * @param y - Top edge Y coordinate.
 * @param width - Box width in pixels.
 * @param height - Box height in pixels.
 * @param radius - Desired corner radius in pixels.
 */
function drawRoundedRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    width: number,
    height: number,
    radius: number
): void {
    const r = Math.max(0, Math.min(radius, width / 2, height / 2));

    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + width - r, y);
    ctx.quadraticCurveTo(x + width, y, x + width, y + r);
    ctx.lineTo(x + width, y + height - r);
    ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
    ctx.lineTo(x + r, y + height);
    ctx.quadraticCurveTo(x, y + height, x, y + height - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
    ctx.fill();
}

/**
 * Measure and word-wrap a single logical WebVTT line of styled text runs into visual lines.
 * Supports space-delimited word wrapping and grapheme-level breaking for long unbroken tokens.
 * @param ctx - Target 2D canvas context used for text measurement.
 * @param runs - Styled VttTextRun sequence for one logical line.
 * @param fontSizePx - Computed pixel font size.
 * @param fontFamily - Active font family from VttRenderStyle.
 * @param maxWidth - Maximum line width inside the active video viewport.
 * @returns Measured VttVisualLine array.
 */
function layoutVttLine(
    ctx: CanvasRenderingContext2D,
    runs: readonly VttTextRun[],
    fontSizePx: number,
    fontFamily: string,
    maxWidth: number
): VttVisualLine[] {
    const visualLines: VttVisualLine[] = [];
    let fragments: MutableVttVisualFragment[] = [];
    let lineWidth = 0;

    /**
     * Commit accumulated VTT fragments as a completed visual line and reset running metrics.
     */
    function flushLine(): void {
        visualLines.push({ fragments, width: lineWidth });
        fragments = [];
        lineWidth = 0;
    }

    /**
     * Append a measured VTT fragment onto the active visual line, coalescing adjacent tokens from the same run.
     * @param run - Source VttTextRun.
     * @param font - CSS font string.
     * @param text - Fragment text.
     * @param width - Measured width in pixels.
     */
    function pushFragment(
        run: VttTextRun,
        font: string,
        text: string,
        width: number
    ): void {
        const previous = fragments[fragments.length - 1];

        if (previous?.run === run) {
            previous.text += text;
            previous.width += width;
        } else {
            fragments.push({ font, run, text, width });
        }

        lineWidth += width;
    }

    for (const run of runs) {
        const font = buildVttRunFont(run, fontSizePx, fontFamily);

        ctx.font = font;

        const tokens = run.text.split(/( +)/);

        for (const token of tokens) {
            if (token.length === 0) {
                continue;
            }

            const isSpace = token.startsWith(' ');

            if (isSpace && fragments.length === 0) {
                continue;
            }

            const tokenWidth = ctx.measureText(token).width;

            if (isSpace || lineWidth + tokenWidth <= maxWidth) {
                pushFragment(run, font, token, tokenWidth);
                continue;
            }

            if (tokenWidth <= maxWidth) {
                flushLine();
                pushFragment(run, font, token, tokenWidth);
                continue;
            }

            if (fragments.length > 0) {
                flushLine();
            }

            let chunk = '';
            let chunkWidth = 0;

            for (const ch of Array.from(token)) {
                const charWidth = ctx.measureText(ch).width;

                if (chunk.length > 0 && chunkWidth + charWidth > maxWidth) {
                    pushFragment(run, font, chunk, chunkWidth);
                    flushLine();
                    chunk = '';
                    chunkWidth = 0;
                }

                chunk += ch;
                chunkWidth += charWidth;
            }

            pushFragment(run, font, chunk, chunkWidth);
        }
    }

    if (fragments.length > 0) {
        flushLine();
    }

    return visualLines;
}

/**
 * Draw a single styled WebVTT text fragment with edge styling and optional underline decoration.
 * @param ctx - Target 2D canvas context.
 * @param fragment - Measured VttVisualFragment.
 * @param style - Active VttRenderStyle.
 * @param fontSizePx - Computed pixel font size.
 * @param x - Left edge X coordinate.
 * @param y - Top edge Y coordinate.
 */
function drawVttFragment(
    ctx: CanvasRenderingContext2D,
    fragment: MutableVttVisualFragment,
    style: VttRenderStyle,
    fontSizePx: number,
    x: number,
    y: number
): void {
    ctx.save();
    ctx.font = fragment.font;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';

    switch (style.edgeType) {
        case 'OUTLINE':
            ctx.lineJoin = 'round';
            ctx.lineWidth = Math.max(2, fontSizePx * 0.1);
            ctx.strokeStyle = style.edgeColor;
            ctx.strokeText(fragment.text, x, y);
            break;
        case 'DROP_SHADOW':
            ctx.shadowColor = style.edgeColor;
            ctx.shadowBlur = Math.max(2, fontSizePx * 0.08);
            ctx.shadowOffsetX = Math.max(1, fontSizePx * 0.05);
            ctx.shadowOffsetY = Math.max(1, fontSizePx * 0.05);
            break;
        case 'RAISED':
            ctx.shadowColor = style.edgeColor;
            ctx.shadowBlur = 0;
            ctx.shadowOffsetX = Math.max(1, fontSizePx * 0.04);
            ctx.shadowOffsetY = Math.max(1, fontSizePx * 0.06);
            break;
        case 'DEPRESSED':
            ctx.shadowColor = style.edgeColor;
            ctx.shadowBlur = 0;
            ctx.shadowOffsetX = -Math.max(1, fontSizePx * 0.04);
            ctx.shadowOffsetY = -Math.max(1, fontSizePx * 0.06);
            break;
        case 'NONE':
            break;
    }

    ctx.fillStyle = style.foregroundColor;
    ctx.fillText(fragment.text, x, y);

    if (fragment.run.underline) {
        ctx.shadowColor = 'transparent';
        ctx.shadowBlur = 0;
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = 0;
        ctx.fillRect(
            x,
            y + fontSizePx * 0.95,
            fragment.width,
            Math.max(1, fontSizePx * 0.06)
        );
    }

    ctx.restore();
}

/**
 * Render active WebVTT cues inside the active video viewport with bottom-up multi-cue stacking.
 * Positive verticalOffsetPct shifts bottom-aligned cues upward; negative values lower them.
 * @param ctx - Target 2D canvas context.
 * @param cues - Active VttCue list at the current timestamp.
 * @param style - Active VttRenderStyle.
 * @param viewport - Active video ViewportRect inside the overlay canvas.
 * @param verticalPositionPct - Optional bottom-alignment vertical position percentage (0..100).
 */
function renderVttCues(
    ctx: CanvasRenderingContext2D,
    cues: readonly VttCue[],
    style: VttRenderStyle,
    viewport: ViewportRect,
    verticalPositionPct: number | null
): void {
    const fontSizePx = Math.max(
        VTT_MIN_FONT_SIZE_PX,
        Math.round(
            viewport.height * VTT_BASE_FONT_HEIGHT_RATIO * style.fontScale
        )
    );
    const lineHeight = fontSizePx * LINE_HEIGHT_MULTIPLIER;
    const marginX = viewport.width * VTT_HORIZONTAL_MARGIN_RATIO;
    const maxWidth = Math.max(1, viewport.width - marginX * 2);
    const drawBackground = hasVisibleAlpha(style.backgroundColor);
    const boxPadX = Math.round(fontSizePx * 0.3);
    const boxPadY = Math.round(fontSizePx * 0.12);
    const boxRadius = Math.round(fontSizePx * 0.18);
    const cueGap = Math.round(fontSizePx * 0.25);
    const baseBottomPct = verticalPositionPct ?? VTT_DEFAULT_BOTTOM_PCT;
    const effectiveBottomPct = Math.max(
        10,
        Math.min(98, baseBottomPct - style.verticalOffsetPct)
    );
    let nextBottomY = viewport.y + (viewport.height * effectiveBottomPct) / 100;

    for (const cue of cues) {
        const visualLines: VttVisualLine[] = [];

        for (const logicalLine of cue.lines) {
            for (const wrapped of layoutVttLine(
                ctx,
                logicalLine,
                fontSizePx,
                style.fontFamily,
                maxWidth
            )) {
                visualLines.push(wrapped);
            }
        }

        if (visualLines.length === 0) {
            continue;
        }

        const blockHeight = visualLines.length * lineHeight;
        let cursorY: number;

        if (cue.linePct !== null) {
            const desiredTopY =
                viewport.y + (viewport.height * cue.linePct) / 100;

            cursorY = Math.max(
                viewport.y,
                Math.min(
                    viewport.y + viewport.height - blockHeight,
                    desiredTopY
                )
            );
        } else {
            cursorY = nextBottomY - blockHeight;
            nextBottomY = cursorY - cueGap;
        }

        const anchorX =
            cue.align === 'left'
                ? viewport.x + marginX
                : cue.align === 'right'
                  ? viewport.x + viewport.width - marginX
                  : viewport.x + viewport.width / 2;

        for (const line of visualLines) {
            const lineStartX = resolveLineStartX(
                anchorX,
                cue.align,
                line.width
            );

            if (drawBackground) {
                ctx.save();
                ctx.fillStyle = style.backgroundColor;
                drawRoundedRect(
                    ctx,
                    lineStartX - boxPadX,
                    cursorY - boxPadY,
                    line.width + boxPadX * 2,
                    fontSizePx + boxPadY * 2,
                    boxRadius
                );
                ctx.restore();
            }

            let cursorX = lineStartX;

            for (const fragment of line.fragments) {
                drawVttFragment(
                    ctx,
                    fragment,
                    style,
                    fontSizePx,
                    cursorX,
                    cursorY
                );
                cursorX += fragment.width;
            }

            cursorY += lineHeight;
        }
    }
}

/**
 * Serialize active WebVTT cues, viewport geometry, and render style into a deterministic cache key.
 * @param cues - Active VttCue list.
 * @param style - Active VttRenderStyle.
 * @param viewportKey - Serialized viewport/position signature.
 * @returns Compact render-key string.
 */
function buildVttRenderKey(
    cues: readonly VttCue[],
    style: VttRenderStyle,
    viewportKey: string
): string {
    const styleKey = `${style.backgroundColor}:${style.edgeColor}:${style.edgeType}:${style.fontFamily}:${style.fontScale}:${style.foregroundColor}:${style.verticalOffsetPct}`;
    const cuesKey = cues
        .map(
            (cue) =>
                `${cue.startSec}:${cue.endSec}:${cue.align}:${cue.linePct ?? 'auto'}:${cue.lines
                    .map((line) =>
                        line
                            .map(
                                (run) =>
                                    `${Number(run.bold)}${Number(run.italic)}${Number(run.underline)}${run.text}`
                            )
                            .join('')
                    )
                    .join('\n')}`
        )
        .join('|');

    return `vtt:${viewportKey}:${styleKey}:${cuesKey}`;
}

/**
 * Create a synchronized canvas overlay renderer supporting lazy-decoded Blu-ray PGS bitmaps and animated ASS/SSA text.
 * Defers 2D context allocation until an active cue actually renders and cleans up scratch memory on clear/dispose.
 * @param canvas - Overlay HTMLCanvasElement to render subtitles onto.
 * @param options - Optional injected requestAnimationFrame/cancelAnimationFrame hooks.
 * @returns CanvasSubtitleRendererController instance.
 */
export function createCanvasSubtitleRenderer(
    canvas: HTMLCanvasElement,
    options?: CanvasSubtitleRendererOptions
): CanvasSubtitleRendererController {
    const requestFrame: ((onFrame: FrameRequestCallback) => number) | null =
        options?.requestAnimationFrame ??
        (typeof globalThis.requestAnimationFrame === 'function'
            ? (onFrame: FrameRequestCallback): number =>
                  globalThis.requestAnimationFrame(onFrame)
            : null);
    const cancelFrame: ((handle: number) => void) | null =
        options?.cancelAnimationFrame ??
        (typeof globalThis.cancelAnimationFrame === 'function'
            ? (handle: number): void => {
                  globalThis.cancelAnimationFrame(handle);
              }
            : null);

    const pgsBitmapCache = new Map<number, readonly PgsBitmap[]>();
    let ctx: CanvasRenderingContext2D | null = null;
    let ctxAttempted = false;
    let track: ActiveTrack = { kind: 'none' };
    let lastRenderKey = EMPTY_RENDER_KEY;
    let lastRenderedTimeSec: number | null = null;
    let lastStaticAssCues: readonly AssCue[] | null = null;
    let lastStaticAssViewportKey = '';
    let scratchCanvas: HTMLCanvasElement | null = null;
    let verticalPositionPct: number | null = null;
    let videoAspectRatio: number | null = null;
    let animationFrameId: number | null = null;
    let animationTimeProvider: (() => number) | null = null;
    let disposed = false;

    /**
     * Lazily acquire the 2D rendering context on the first real draw call.
     * @returns CanvasRenderingContext2D or null when unavailable.
     */
    function ensureContext(): CanvasRenderingContext2D | null {
        if (!ctxAttempted) {
            ctxAttempted = true;
            ctx = canvas.getContext('2d');
        }

        return ctx;
    }

    /**
     * Lazily create and reuse a scratch canvas from the target canvas's ownerDocument.
     * @returns Reusable offscreen HTMLCanvasElement.
     */
    function getScratchCanvas(): HTMLCanvasElement {
        scratchCanvas ??= canvas.ownerDocument.createElement('canvas');

        return scratchCanvas;
    }

    /**
     * Zero-size and release the offscreen scratch canvas to reclaim GPU/backing-store memory.
     */
    function releaseScratchCanvas(): void {
        if (scratchCanvas) {
            scratchCanvas.width = 0;
            scratchCanvas.height = 0;
            scratchCanvas = null;
        }
    }

    /**
     * Retrieve decoded RGBA bitmaps for a PGS cue through an 8-entry LRU cache.
     * @param cueIndex - Index of the cue within the active PGS track.
     * @param cue - Active PgsCue to decode on cache miss.
     * @returns Frozen array of decoded PgsBitmap objects.
     */
    function getCachedPgsBitmaps(
        cueIndex: number,
        cue: PgsCue
    ): readonly PgsBitmap[] {
        const cached = pgsBitmapCache.get(cueIndex);

        if (cached !== undefined) {
            pgsBitmapCache.delete(cueIndex);
            pgsBitmapCache.set(cueIndex, cached);

            return cached;
        }

        const decoded = decodePgsCueBitmaps(cue);

        if (pgsBitmapCache.size >= PGS_BITMAP_CACHE_MAX_SIZE) {
            for (const oldestKey of pgsBitmapCache.keys()) {
                pgsBitmapCache.delete(oldestKey);
                break;
            }
        }

        pgsBitmapCache.set(cueIndex, decoded);

        return decoded;
    }

    /**
     * Invalidate render memoization keys so the next renderAtTime call forces a fresh redraw.
     */
    function invalidateRenderCache(): void {
        lastRenderKey = '';
        lastStaticAssCues = null;
        lastStaticAssViewportKey = '';
    }

    /**
     * Clear the canvas only when non-empty content was previously rendered and a context exists.
     */
    function clearIfNeeded(): void {
        if (lastRenderKey !== EMPTY_RENDER_KEY) {
            if (ctx) {
                ctx.clearRect(0, 0, canvas.width, canvas.height);
            }

            lastRenderKey = EMPTY_RENDER_KEY;
        }

        lastStaticAssCues = null;
        lastStaticAssViewportKey = '';
    }

    /**
     * Cancel any pending animation frame callback without clearing the time provider.
     */
    function cancelPendingFrame(): void {
        if (animationFrameId !== null) {
            cancelFrame?.(animationFrameId);
            animationFrameId = null;
        }
    }

    /**
     * Stop the rAF animation loop and clear the registered playback time provider.
     */
    function stopAnimationLoop(): void {
        cancelPendingFrame();
        animationTimeProvider = null;
    }

    /**
     * Advance one animation frame tick and reschedule while animated ASS playback remains active.
     */
    function handleAnimationFrame(): void {
        animationFrameId = null;

        if (disposed || animationTimeProvider === null) {
            return;
        }

        renderAtTime(animationTimeProvider());
        scheduleNextFrame();
    }

    /**
     * Schedule the next animation frame when an animated ASS track and time provider are both active.
     */
    function scheduleNextFrame(): void {
        if (
            disposed ||
            animationFrameId !== null ||
            animationTimeProvider === null ||
            requestFrame === null ||
            track.kind !== 'ass' ||
            !track.doc.hasAnimatedCues
        ) {
            return;
        }

        animationFrameId = requestFrame(handleAnimationFrame);
    }

    /**
     * Render the active subtitle track at the specified playback timestamp.
     * @param timeSec - Current media playback time in seconds.
     */
    function renderAtTime(timeSec: number): void {
        if (disposed || track.kind === 'none') {
            return;
        }

        if (track.kind === 'pgs') {
            const cueIndex = findActivePgsCueIndex(track.cues, timeSec);
            const cue = track.cues[cueIndex];

            if (!cue) {
                clearIfNeeded();

                return;
            }

            const renderKey = `pgs:${cueIndex}:${cue.palette.id}:${cue.palette.version}:${canvas.width}x${canvas.height}:${videoAspectRatio ?? 'auto'}`;

            if (renderKey === lastRenderKey) {
                return;
            }

            const context = ensureContext();

            if (!context) {
                return;
            }

            const bitmaps = getCachedPgsBitmaps(cueIndex, cue);

            context.clearRect(0, 0, canvas.width, canvas.height);
            renderPgsCue(
                context,
                canvas,
                cue,
                bitmaps,
                videoAspectRatio,
                getScratchCanvas
            );
            lastRenderKey = renderKey;

            return;
        }

        if (track.kind === 'vtt') {
            lastRenderedTimeSec = timeSec;

            const activeCues = findActiveVttCues(track.doc, timeSec);

            if (activeCues.length === 0) {
                clearIfNeeded();

                return;
            }

            const viewportKey = `${canvas.width}x${canvas.height}:${videoAspectRatio ?? 'auto'}:${verticalPositionPct ?? 'auto'}`;
            const renderKey = buildVttRenderKey(
                activeCues,
                track.style,
                viewportKey
            );

            if (renderKey === lastRenderKey) {
                return;
            }

            const context = ensureContext();

            if (!context) {
                return;
            }

            const viewport = computeVideoViewport(
                canvas.width,
                canvas.height,
                videoAspectRatio
            );

            context.clearRect(0, 0, canvas.width, canvas.height);
            renderVttCues(
                context,
                activeCues,
                track.style,
                viewport,
                verticalPositionPct
            );
            lastRenderKey = renderKey;

            return;
        }

        const activeCues = findActiveAssCues(track.doc, timeSec);

        if (activeCues.length === 0) {
            clearIfNeeded();

            return;
        }

        const hasAnimatedActive = activeCues.some((cue) => cue.hasAnimation);
        const viewportKey = `${canvas.width}x${canvas.height}:${videoAspectRatio ?? 'auto'}:${verticalPositionPct ?? 'auto'}`;

        if (
            !hasAnimatedActive &&
            lastStaticAssCues !== null &&
            viewportKey === lastStaticAssViewportKey &&
            areSameCueList(activeCues, lastStaticAssCues)
        ) {
            return;
        }

        const entries: EvaluatedAssCueEntry[] = activeCues.map((cue) => ({
            cue,
            fadeOpacity: evaluateAssCueOpacity(cue, timeSec),
            position: evaluateAssCuePosition(cue, timeSec),
            spans: cue.spans.map((span) =>
                evaluateAssSpanStyle(span, cue, timeSec)
            )
        }));
        const renderKey = `ass:${viewportKey}:${entries
            .map((entry) => buildAssEntryKey(entry))
            .join('|')}`;

        if (renderKey === lastRenderKey) {
            return;
        }

        const context = ensureContext();

        if (!context) {
            return;
        }

        const viewport = computeVideoViewport(
            canvas.width,
            canvas.height,
            videoAspectRatio
        );
        const collisionBands: CollisionBands = {
            bottomNextBottomY: null,
            middleNextTopY: null,
            topNextTopY: null
        };

        context.clearRect(0, 0, canvas.width, canvas.height);

        for (const entry of entries) {
            renderAssCue(
                context,
                track.doc,
                entry,
                viewport,
                verticalPositionPct,
                collisionBands,
                getScratchCanvas
            );
        }

        lastRenderKey = renderKey;
        lastStaticAssCues = hasAnimatedActive ? null : activeCues;
        lastStaticAssViewportKey = hasAnimatedActive ? '' : viewportKey;
    }

    return {
        clear(): void {
            if (disposed) {
                return;
            }

            stopAnimationLoop();
            pgsBitmapCache.clear();
            releaseScratchCanvas();
            track = { kind: 'none' };
            lastRenderKey = EMPTY_RENDER_KEY;
            lastRenderedTimeSec = null;
            lastStaticAssCues = null;
            lastStaticAssViewportKey = '';

            if (ctx) {
                ctx.clearRect(0, 0, canvas.width, canvas.height);
            }
        },
        dispose(): void {
            if (disposed) {
                return;
            }

            stopAnimationLoop();
            disposed = true;
            pgsBitmapCache.clear();
            releaseScratchCanvas();
            track = { kind: 'none' };
            lastRenderKey = EMPTY_RENDER_KEY;
            lastRenderedTimeSec = null;
            lastStaticAssCues = null;
            lastStaticAssViewportKey = '';

            if (ctx) {
                ctx.clearRect(0, 0, canvas.width, canvas.height);
                ctx = null;
            }
        },
        invalidateCache(): void {
            if (disposed) {
                return;
            }

            invalidateRenderCache();
        },
        loadVtt(vttText: string, style?: VttRenderStyle): void {
            if (disposed) {
                return;
            }

            cancelPendingFrame();
            pgsBitmapCache.clear();
            lastRenderedTimeSec = null;
            track = {
                doc: parseVtt(vttText),
                kind: 'vtt',
                style: style ?? resolveVttRenderStyle(null)
            };
            invalidateRenderCache();

            if (ctx) {
                ctx.clearRect(0, 0, canvas.width, canvas.height);
            }
        },
        renderAtTime,
        setAssTrack(doc: AssDocument): void {
            if (disposed) {
                return;
            }

            cancelPendingFrame();
            pgsBitmapCache.clear();
            lastRenderedTimeSec = null;
            track = { doc, kind: 'ass' };
            invalidateRenderCache();

            if (ctx) {
                ctx.clearRect(0, 0, canvas.width, canvas.height);
            }

            scheduleNextFrame();
        },
        setPgsTrack(cues: readonly PgsCue[]): void {
            if (disposed) {
                return;
            }

            cancelPendingFrame();
            pgsBitmapCache.clear();
            lastRenderedTimeSec = null;
            track = { cues, kind: 'pgs' };
            invalidateRenderCache();

            if (ctx) {
                ctx.clearRect(0, 0, canvas.width, canvas.height);
            }
        },
        setVerticalPosition(pct: number | null): void {
            if (disposed) {
                return;
            }

            const normalized =
                pct !== null && Number.isFinite(pct)
                    ? Math.max(0, Math.min(100, pct))
                    : null;

            if (normalized !== verticalPositionPct) {
                verticalPositionPct = normalized;
                invalidateRenderCache();
            }
        },
        setVideoAspectRatio(aspectRatio: number | null): void {
            if (disposed) {
                return;
            }

            const normalized =
                aspectRatio !== null &&
                Number.isFinite(aspectRatio) &&
                aspectRatio > 0
                    ? aspectRatio
                    : null;

            if (normalized !== videoAspectRatio) {
                videoAspectRatio = normalized;
                invalidateRenderCache();
            }
        },
        setVttStyle(style: VttRenderStyle): void {
            if (disposed || track.kind !== 'vtt') {
                return;
            }

            track = {
                doc: track.doc,
                kind: 'vtt',
                style
            };
            invalidateRenderCache();

            if (lastRenderedTimeSec !== null) {
                renderAtTime(lastRenderedTimeSec);
            }
        },
        startAnimationLoop(getTimeSec: () => number): void {
            if (disposed) {
                return;
            }

            cancelPendingFrame();
            animationTimeProvider = getTimeSec;
            renderAtTime(getTimeSec());
            scheduleNextFrame();
        },
        stopAnimationLoop
    };
}
