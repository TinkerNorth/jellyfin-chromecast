import type { VttRenderStyle } from '../domain/subtitles';
import {
    detectRtlDirection,
    isColorTransparent,
    LINE_HEIGHT_MULTIPLIER,
    resolveLineStartX,
    sanitizeCssFontName,
    type ViewportRect
} from './subtitleLayout';
import type { VttCue, VttTextRun } from './vttParser';

export interface VttRenderParams {
    readonly ctx: CanvasRenderingContext2D;
    readonly cues: readonly VttCue[];
    readonly style: VttRenderStyle;
    readonly verticalPositionPct: number | null;
    readonly viewport: ViewportRect;
}

interface MutableVttVisualFragment {
    readonly font: string;
    readonly run: VttTextRun;
    text: string;
    width: number;
}

interface VttVisualLine {
    readonly fragments: readonly MutableVttVisualFragment[];
    readonly isRtl: boolean;
    readonly width: number;
}

interface VttLineBuilder {
    readonly ctx: CanvasRenderingContext2D;
    fragments: MutableVttVisualFragment[];
    readonly isRtl: boolean;
    lineWidth: number;
    readonly maxWidth: number;
    readonly visualLines: VttVisualLine[];
}

interface VttFragmentDrawParams {
    readonly ctx: CanvasRenderingContext2D;
    readonly fontSizePx: number;
    readonly fragment: MutableVttVisualFragment;
    readonly isRtl: boolean;
    readonly originX: number;
    readonly style: VttRenderStyle;
    readonly y: number;
}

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

    if (hexAlphaMatch !== null) {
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
 * @param rect - Rectangle coordinates and corner radius.
 */
function drawRoundedRect(
    ctx: CanvasRenderingContext2D,
    rect: Readonly<{
        height: number;
        radius: number;
        width: number;
        x: number;
        y: number;
    }>
): void {
    const { height, radius, width, x, y } = rect;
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
 * Commit accumulated VTT fragments as a completed visual line and reset running metrics.
 * @param builder - Active mutable VTT line builder state.
 */
function flushVttLine(builder: VttLineBuilder): void {
    builder.visualLines.push({
        fragments: builder.fragments,
        isRtl: builder.isRtl,
        width: builder.lineWidth
    });
    builder.fragments = [];
    builder.lineWidth = 0;
}

/**
 * Append a measured VTT fragment onto the active visual line, coalescing adjacent tokens from the same run.
 * @param builder - Active mutable VTT line builder state.
 * @param run - Source VttTextRun.
 * @param font - CSS font string.
 * @param text - Fragment text.
 * @param width - Measured width in pixels.
 */
function pushVttFragment(
    builder: VttLineBuilder,
    run: VttTextRun,
    font: string,
    text: string,
    width: number
): void {
    const previous = builder.fragments[builder.fragments.length - 1];

    if (previous?.run === run) {
        previous.text += text;
        previous.width += width;
    } else {
        builder.fragments.push({ font, run, text, width });
    }

    builder.lineWidth += width;
}

/**
 * Break an oversized unbroken token across visual lines at grapheme boundaries.
 * @param builder - Active mutable VTT line builder state.
 * @param run - Source VttTextRun.
 * @param font - CSS font string.
 * @param token - Unbroken token wider than maxWidth.
 */
function appendOversizedVttToken(
    builder: VttLineBuilder,
    run: VttTextRun,
    font: string,
    token: string
): void {
    if (builder.fragments.length > 0) {
        flushVttLine(builder);
    }

    let chunk = '';
    let chunkWidth = 0;

    for (const ch of Array.from(token)) {
        const charWidth = builder.ctx.measureText(ch).width;

        if (chunk.length > 0 && chunkWidth + charWidth > builder.maxWidth) {
            pushVttFragment(builder, run, font, chunk, chunkWidth);
            flushVttLine(builder);
            chunk = '';
            chunkWidth = 0;
        }

        chunk += ch;
        chunkWidth += charWidth;
    }

    pushVttFragment(builder, run, font, chunk, chunkWidth);
}

/**
 * Measure and word-wrap a single logical WebVTT line of styled text runs into visual lines with RTL direction metadata.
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
    const builder: VttLineBuilder = {
        ctx,
        fragments: [],
        isRtl: detectRtlDirection(runs.map((run) => run.text)),
        lineWidth: 0,
        maxWidth,
        visualLines: []
    };

    for (const run of runs) {
        const font = buildVttRunFont(run, fontSizePx, fontFamily);

        ctx.font = font;

        for (const token of run.text.split(/( +)/)) {
            if (token.length === 0) {
                continue;
            }

            const isSpace = token.startsWith(' ');

            if (isSpace && builder.fragments.length === 0) {
                continue;
            }

            const tokenWidth = ctx.measureText(token).width;

            if (isSpace || builder.lineWidth + tokenWidth <= maxWidth) {
                pushVttFragment(builder, run, font, token, tokenWidth);
            } else if (tokenWidth <= maxWidth) {
                flushVttLine(builder);
                pushVttFragment(builder, run, font, token, tokenWidth);
            } else {
                appendOversizedVttToken(builder, run, font, token);
            }
        }
    }

    if (builder.fragments.length > 0) {
        flushVttLine(builder);
    }

    return builder.visualLines;
}

/**
 * Draw a single styled WebVTT text fragment with RTL support, edge styling, and optional underline decoration.
 * @param params - Fragment drawing geometry, direction, style, and context.
 */
function drawVttFragment(params: VttFragmentDrawParams): void {
    const { ctx, fontSizePx, fragment, isRtl, originX, style, y } = params;
    const textAnchorX = isRtl ? originX + fragment.width : originX;

    ctx.save();
    ctx.font = fragment.font;
    ctx.direction = isRtl ? 'rtl' : 'ltr';
    ctx.textAlign = isRtl ? 'right' : 'left';
    ctx.textBaseline = 'top';

    switch (style.edgeType) {
        case 'OUTLINE':
            ctx.lineJoin = 'round';
            ctx.lineWidth = Math.max(2, fontSizePx * 0.1);
            ctx.strokeStyle = style.edgeColor;
            ctx.strokeText(fragment.text, textAnchorX, y);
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
    ctx.fillText(fragment.text, textAnchorX, y);

    if (fragment.run.underline) {
        ctx.shadowColor = 'transparent';
        ctx.shadowBlur = 0;
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = 0;
        ctx.fillRect(
            originX,
            y + fontSizePx * 0.95,
            fragment.width,
            Math.max(1, fontSizePx * 0.06)
        );
    }

    ctx.restore();
}

/**
 * Render active WebVTT cues inside the active video viewport with bottom-up multi-cue stacking and RTL support.
 * Positive verticalOffsetPct shifts bottom-aligned cues upward; negative values lower them.
 * @param params - Target canvas context, active cues, style, viewport, and optional vertical baseline override.
 */
export function renderVttCues(params: VttRenderParams): void {
    const { ctx, cues, style, verticalPositionPct, viewport } = params;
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
                drawRoundedRect(ctx, {
                    height: fontSizePx + boxPadY * 2,
                    radius: boxRadius,
                    width: line.width + boxPadX * 2,
                    x: lineStartX - boxPadX,
                    y: cursorY - boxPadY
                });
                ctx.restore();
            }

            let cursorX = line.isRtl ? lineStartX + line.width : lineStartX;

            for (const fragment of line.fragments) {
                const originX = line.isRtl ? cursorX - fragment.width : cursorX;

                drawVttFragment({
                    ctx,
                    fontSizePx,
                    fragment,
                    isRtl: line.isRtl,
                    originX,
                    style,
                    y: cursorY
                });
                cursorX = line.isRtl
                    ? cursorX - fragment.width
                    : cursorX + fragment.width;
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
export function buildVttRenderKey(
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
