import {
    layoutAssParagraph,
    resolveAssAnchorX,
    resolveAssBlockTopY,
    resolveAssHorizontalAlign,
    resolveAssVerticalAlign,
    splitSpansIntoParagraphs,
    type CollisionBands,
    type VisualFragment,
    type VisualLine
} from './assLayout';
import type {
    AssCue,
    AssDocument,
    AssPosition,
    EvaluatedAssSpan
} from './assParser';
import {
    isColorTransparent,
    MAX_SCRATCH_CANVAS_HEIGHT,
    MAX_SCRATCH_CANVAS_WIDTH,
    resolveLineStartX,
    type HorizontalAlign,
    type ScratchCanvasManager,
    type ViewportRect
} from './subtitleLayout';

export type { CollisionBands };

export interface EvaluatedAssCueEntry {
    readonly cue: AssCue;
    readonly fadeOpacity: number;
    readonly position: AssPosition | null;
    readonly spans: readonly EvaluatedAssSpan[];
}

export interface AssCueRenderParams {
    readonly collisionBands: CollisionBands;
    readonly ctx: CanvasRenderingContext2D;
    readonly doc: AssDocument;
    readonly entry: EvaluatedAssCueEntry;
    readonly scratchManager: ScratchCanvasManager;
    readonly verticalPositionPct: number | null;
    readonly viewport: ViewportRect;
}

interface TextPaintParams {
    readonly anchorX: number;
    readonly ctx: CanvasRenderingContext2D;
    readonly isRtl: boolean;
    readonly letterSpacingPx: number;
    readonly mode: 'fill' | 'stroke';
    readonly text: string;
    readonly y: number;
}

interface FragmentDrawParams {
    readonly cue: AssCue;
    readonly doc: AssDocument;
    readonly fragment: VisualFragment;
    readonly isRtl: boolean;
    readonly lineHeight: number;
    readonly originX: number;
    readonly originY: number;
    readonly scaleX: number;
    readonly scaleY: number;
    readonly targetAlpha: number;
    readonly targetCtx: CanvasRenderingContext2D;
}

interface AlphaSafeFragmentParams {
    readonly borderScale: number;
    readonly ctx: CanvasRenderingContext2D;
    readonly cue: AssCue;
    readonly cursorY: number;
    readonly doc: AssDocument;
    readonly effectiveAlpha: number;
    readonly fragment: VisualFragment;
    readonly isRtl: boolean;
    readonly lineHeight: number;
    readonly originX: number;
    readonly scaleX: number;
    readonly scaleY: number;
    readonly scratchManager: ScratchCanvasManager;
    readonly viewport: ViewportRect;
}

interface ClampedScratchRect {
    readonly drawH: number;
    readonly drawPadX: number;
    readonly drawPadY: number;
    readonly drawW: number;
}

/**
 * Draw a text string either as a single call or stepped character-by-character for letter spacing.
 * @param params - Paint context, text, coordinates, spacing, direction, and mode.
 */
function paintTextRun(params: TextPaintParams): void {
    const { anchorX, ctx, isRtl, letterSpacingPx, mode, text, y } = params;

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
 * Apply optional rotation and non-uniform scaling around the fragment center on the canvas context.
 * @param targetCtx - Active 2D canvas context.
 * @param span - Evaluated span providing rotationZ, scaleX, and scaleY.
 * @param centerX - Fragment center X coordinate.
 * @param centerY - Fragment center Y coordinate.
 */
function applyFragmentTransform(
    targetCtx: CanvasRenderingContext2D,
    span: EvaluatedAssSpan,
    centerX: number,
    centerY: number
): void {
    if (span.rotationZ === 0 && span.scaleX === 100 && span.scaleY === 100) {
        return;
    }

    targetCtx.translate(centerX, centerY);

    if (span.rotationZ !== 0) {
        targetCtx.rotate((-span.rotationZ * Math.PI) / 180);
    }

    if (span.scaleX !== 100 || span.scaleY !== 100) {
        targetCtx.scale(span.scaleX / 100, span.scaleY / 100);
    }

    targetCtx.translate(-centerX, -centerY);
}

/**
 * Paint the fill layer of an ASS fragment, handling normal, unrevealed, and partial karaoke sweeps.
 * @param params - Fragment drawing geometry and context.
 * @param textAnchorX - Horizontal text drawing anchor.
 * @param decoLeftX - Left edge X coordinate of the unscaled fragment.
 * @param letterSpacingPx - Scaled letter spacing in pixels.
 */
function paintFragmentFill(
    params: FragmentDrawParams,
    textAnchorX: number,
    decoLeftX: number,
    letterSpacingPx: number
): void {
    const { fragment, isRtl, lineHeight, originY, targetCtx } = params;
    const { span } = fragment;

    if (span.karaokeProgress === null || span.karaokeProgress >= 1) {
        targetCtx.fillStyle = span.primaryColor;
        paintTextRun({
            anchorX: textAnchorX,
            ctx: targetCtx,
            isRtl,
            letterSpacingPx,
            mode: 'fill',
            text: fragment.text,
            y: originY
        });

        return;
    }

    targetCtx.fillStyle = span.secondaryColor;
    paintTextRun({
        anchorX: textAnchorX,
        ctx: targetCtx,
        isRtl,
        letterSpacingPx,
        mode: 'fill',
        text: fragment.text,
        y: originY
    });

    if (span.karaokeProgress <= 0) {
        return;
    }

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
    paintTextRun({
        anchorX: textAnchorX,
        ctx: targetCtx,
        isRtl,
        letterSpacingPx,
        mode: 'fill',
        text: fragment.text,
        y: originY
    });
    targetCtx.restore();
}

/**
 * Draw underline and/or strikeout rectangles for an ASS fragment when enabled.
 * @param targetCtx - Active 2D canvas context.
 * @param fragment - Measured VisualFragment.
 * @param decoLeftX - Left edge X coordinate of the unscaled fragment.
 * @param originY - Top Y coordinate of the fragment.
 */
function paintFragmentDecorations(
    targetCtx: CanvasRenderingContext2D,
    fragment: VisualFragment,
    decoLeftX: number,
    originY: number
): void {
    const { span } = fragment;

    if (!span.underline && !span.strikeOut) {
        return;
    }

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

/**
 * Draw a single styled ASS visual fragment onto a target 2D canvas context.
 * Handles transforms (\fscx, \fscy, \frz), letter spacing (\fsp), RTL direction, karaoke fills, outlines, shadows, and decorations.
 * @param params - Fragment drawing geometry, style, alpha, and target 2D context.
 */
function drawFragmentCore(params: FragmentDrawParams): void {
    const {
        cue,
        doc,
        fragment,
        isRtl,
        originX,
        originY,
        scaleX,
        scaleY,
        targetAlpha,
        targetCtx
    } = params;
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

    const centerX = originX + fragment.width / 2;
    const centerY = originY + fragment.fontSizePx / 2;

    applyFragmentTransform(targetCtx, span, centerX, centerY);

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
        paintTextRun({
            anchorX: textAnchorX,
            ctx: targetCtx,
            isRtl,
            letterSpacingPx,
            mode: 'stroke',
            text: fragment.text,
            y: originY
        });
        targetCtx.shadowColor = 'transparent';
        targetCtx.shadowOffsetX = 0;
        targetCtx.shadowOffsetY = 0;
    }

    paintFragmentFill(params, textAnchorX, decoLeftX, letterSpacingPx);
    paintFragmentDecorations(targetCtx, fragment, decoLeftX, originY);
    targetCtx.restore();
}

/**
 * Compute clamped scratch canvas dimensions and local draw padding for a semi-transparent stroked ASS fragment.
 * Clamps width and height to both the viewport and the 4K GPU texture ceiling to prevent OOM on extreme overrides.
 * @param fragment - Measured VisualFragment.
 * @param lineHeight - Height of the visual line in pixels.
 * @param borderScale - Scaled border/shadow multiplier.
 * @param viewport - Active video ViewportRect.
 * @returns Clamped scratch dimensions and draw offsets.
 */
function computeClampedScratchRect(
    fragment: VisualFragment,
    lineHeight: number,
    borderScale: number,
    viewport: ViewportRect
): ClampedScratchRect {
    const scaleXFactor = Math.max(1, fragment.span.scaleX / 100);
    const scaleYFactor = Math.max(1, fragment.span.scaleY / 100);
    const rotationPad =
        fragment.span.rotationZ !== 0
            ? Math.ceil(Math.hypot(fragment.width, lineHeight) / 2)
            : 0;
    const baseEdgePad =
        fragment.span.border * 2 * borderScale +
        fragment.span.shadow * borderScale +
        4;
    const padX = Math.ceil(baseEdgePad * scaleXFactor) + rotationPad;
    const verticalScaleOverhang =
        (fragment.fontSizePx * (scaleYFactor - 1)) / 2;
    const padY =
        Math.ceil(baseEdgePad * scaleYFactor + verticalScaleOverhang) +
        rotationPad;
    const maxScratchW = Math.min(
        MAX_SCRATCH_CANVAS_WIDTH,
        Math.max(1, Math.ceil(viewport.width))
    );
    const maxScratchH = Math.min(
        MAX_SCRATCH_CANVAS_HEIGHT,
        Math.max(1, Math.ceil(viewport.height))
    );
    const drawW = Math.min(
        Math.max(1, Math.ceil(fragment.width + padX * 2)),
        maxScratchW
    );
    const drawH = Math.min(
        Math.max(1, Math.ceil(lineHeight + padY * 2)),
        maxScratchH
    );

    return {
        drawH,
        drawPadX: Math.max(
            0,
            Math.min(padX, Math.floor((drawW - fragment.width) / 2))
        ),
        drawPadY: Math.max(
            0,
            Math.min(padY, Math.floor((drawH - lineHeight) / 2))
        ),
        drawW
    };
}

/**
 * Composite a semi-transparent stroked ASS fragment through a clamped, reusable scratch canvas to avoid stroke bleed-through.
 * @param params - Active cue, fragment, alpha, viewport bounds, and scratch canvas manager.
 */
function drawAlphaSafeStrokedFragment(params: AlphaSafeFragmentParams): void {
    const {
        borderScale,
        ctx,
        cue,
        cursorY,
        doc,
        effectiveAlpha,
        fragment,
        isRtl,
        lineHeight,
        originX,
        scaleX,
        scaleY,
        scratchManager,
        viewport
    } = params;
    const rect = computeClampedScratchRect(
        fragment,
        lineHeight,
        borderScale,
        viewport
    );
    const surface = scratchManager.acquire(rect.drawW, rect.drawH, true);

    if (surface === null) {
        drawFragmentCore({
            cue,
            doc,
            fragment,
            isRtl,
            lineHeight,
            originX,
            originY: cursorY,
            scaleX,
            scaleY,
            targetAlpha: effectiveAlpha,
            targetCtx: ctx
        });

        return;
    }

    drawFragmentCore({
        cue,
        doc,
        fragment,
        isRtl,
        lineHeight,
        originX: rect.drawPadX,
        originY: rect.drawPadY,
        scaleX,
        scaleY,
        targetAlpha: 1,
        targetCtx: surface.ctx
    });
    ctx.save();
    ctx.globalAlpha = effectiveAlpha;
    ctx.drawImage(
        surface.canvas,
        0,
        0,
        rect.drawW,
        rect.drawH,
        originX - rect.drawPadX,
        cursorY - rect.drawPadY,
        rect.drawW,
        rect.drawH
    );
    ctx.restore();
}

/**
 * Apply an ASS \clip or \iclip rectangular clipping region onto the canvas context.
 * @param ctx - Target 2D canvas context.
 * @param clip - Non-null ASS clip rectangle.
 * @param viewport - Active video ViewportRect.
 * @param scaleX - Horizontal PlayResX scale factor.
 * @param scaleY - Vertical PlayResY scale factor.
 */
function applyCueClipRegion(
    ctx: CanvasRenderingContext2D,
    clip: NonNullable<AssCue['clip']>,
    viewport: ViewportRect,
    scaleX: number,
    scaleY: number
): void {
    const clipX = viewport.x + clip.x1 * scaleX;
    const clipY = viewport.y + clip.y1 * scaleY;
    const clipW = Math.max(0, (clip.x2 - clip.x1) * scaleX);
    const clipH = Math.max(0, (clip.y2 - clip.y1) * scaleY);

    ctx.save();
    ctx.beginPath();

    if (clip.inverse) {
        ctx.rect(viewport.x, viewport.y, viewport.width, viewport.height);
        ctx.rect(clipX, clipY, clipW, clipH);
        ctx.clip('evenodd');
    } else {
        ctx.rect(clipX, clipY, clipW, clipH);
        ctx.clip();
    }
}

/**
 * Render all fragments of a single measured ASS visual line onto the canvas context.
 * @param params - Active cue, document, line, positioning, and scratch canvas manager.
 */
function renderVisualLine(
    params: Readonly<{
        anchorX: number;
        borderScale: number;
        ctx: CanvasRenderingContext2D;
        cue: AssCue;
        cursorY: number;
        doc: AssDocument;
        fadeOpacity: number;
        horizontalAlign: HorizontalAlign;
        line: VisualLine;
        scaleX: number;
        scaleY: number;
        scratchManager: ScratchCanvasManager;
        viewport: ViewportRect;
    }>
): void {
    const {
        anchorX,
        borderScale,
        ctx,
        cue,
        cursorY,
        doc,
        fadeOpacity,
        horizontalAlign,
        line,
        scaleX,
        scaleY,
        scratchManager,
        viewport
    } = params;
    const lineStartX = resolveLineStartX(anchorX, horizontalAlign, line.width);
    const firstFragment = line.width > 0 ? line.fragments[0] : undefined;

    if (cue.borderStyle === 3 && firstFragment !== undefined) {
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
                drawAlphaSafeStrokedFragment({
                    borderScale,
                    ctx,
                    cue,
                    cursorY,
                    doc,
                    effectiveAlpha,
                    fragment,
                    isRtl: line.isRtl,
                    lineHeight: line.height,
                    originX,
                    scaleX,
                    scaleY,
                    scratchManager,
                    viewport
                });
            } else {
                drawFragmentCore({
                    cue,
                    doc,
                    fragment,
                    isRtl: line.isRtl,
                    lineHeight: line.height,
                    originX,
                    originY: cursorY,
                    scaleX,
                    scaleY,
                    targetAlpha: effectiveAlpha,
                    targetCtx: ctx
                });
            }
        }

        cursorX = line.isRtl
            ? cursorX - fragment.width
            : cursorX + fragment.width;
    }
}

/**
 * Draw a single active ASS cue onto the 2D canvas context with collision stacking, clipping, and clamped alpha-safe compositing.
 * @param params - Active cue entry, document, canvas context, viewport, collision bands, and scratch manager.
 */
export function renderAssCue(params: AssCueRenderParams): void {
    const {
        collisionBands,
        ctx,
        doc,
        entry,
        scratchManager,
        verticalPositionPct,
        viewport
    } = params;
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
    const visualLines: VisualLine[] = [];

    for (const paragraph of splitSpansIntoParagraphs(spans)) {
        for (const line of layoutAssParagraph(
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

    const horizontalAlign = resolveAssHorizontalAlign(cue.alignment);
    const verticalAlign = resolveAssVerticalAlign(cue.alignment);
    const anchorX = resolveAssAnchorX(
        cue,
        position,
        horizontalAlign,
        viewport,
        scaleX
    );
    let cursorY = resolveAssBlockTopY({
        collisionBands,
        cue,
        position,
        scaleY,
        totalHeight,
        verticalAlign,
        verticalPositionPct,
        viewport
    });

    if (cue.clip !== null) {
        applyCueClipRegion(ctx, cue.clip, viewport, scaleX, scaleY);
    }

    for (const line of visualLines) {
        renderVisualLine({
            anchorX,
            borderScale,
            ctx,
            cue,
            cursorY,
            doc,
            fadeOpacity,
            horizontalAlign,
            line,
            scaleX,
            scaleY,
            scratchManager,
            viewport
        });
        cursorY += line.height;
    }

    if (cue.clip !== null) {
        ctx.restore();
    }
}

/**
 * Serialize an evaluated ASS cue entry into a deterministic render memoization fragment.
 * @param entry - Pre-evaluated ASS cue entry.
 * @returns Compact render-key string capturing all visual state.
 */
export function buildAssEntryKey(entry: EvaluatedAssCueEntry): string {
    const { cue, fadeOpacity, position, spans } = entry;
    const posKey =
        position !== null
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
