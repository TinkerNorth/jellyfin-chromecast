export type HorizontalAlign = 'center' | 'left' | 'right';
export type VerticalAlign = 'bottom' | 'middle' | 'top';

export interface ViewportRect {
    readonly height: number;
    readonly width: number;
    readonly x: number;
    readonly y: number;
}

export interface ScratchCanvasSurface {
    readonly canvas: HTMLCanvasElement;
    readonly ctx: CanvasRenderingContext2D;
}

export const LINE_HEIGHT_MULTIPLIER = 1.25;
export const MAX_SCRATCH_CANVAS_WIDTH = 3840;
export const MAX_SCRATCH_CANVAS_HEIGHT = 2160;

const ASPECT_RATIO_EPSILON = 0.001;
const FIRST_STRONG_DIRECTION_PATTERN =
    /[A-Za-z\u00C0-\u024F\u0400-\u04FF\u0590-\u08FF\u200E\u200F\uFB50-\uFDFF\uFE70-\uFEFF]/;
const RTL_CHARACTER_PATTERN = /[\u0590-\u08FF\u200F\uFB50-\uFDFF\uFE70-\uFEFF]/;

/**
 * Compute a letterboxed or pillarboxed viewport rectangle inside the canvas matching contentAspectRatio.
 * @param canvasWidth - Full overlay canvas width in pixels.
 * @param canvasHeight - Full overlay canvas height in pixels.
 * @param contentAspectRatio - Target video aspect ratio (width / height), or null for full canvas.
 * @returns Active ViewportRect inside the canvas.
 */
export function computeVideoViewport(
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
 * @param fontName - Raw subtitle font family name.
 * @returns Sanitized font family name safe for interpolation inside CSS double quotes.
 */
export function sanitizeCssFontName(fontName: string): string {
    const cleaned = fontName
        .replaceAll('\\', '\\\\')
        .replaceAll('"', '\\"')
        .replaceAll('\r', '')
        .replaceAll('\n', '')
        .trim();

    return cleaned.length > 0 ? cleaned : 'Arial';
}

/**
 * Check whether a normalized CSS rgba() color string is fully transparent (alpha === 0).
 * @param rgba - CSS rgba() string.
 * @returns True when alpha is 0.
 */
export function isColorTransparent(rgba: string): boolean {
    return /,\s*0(?:\.0+)?\)$/.test(rgba.trim());
}

/**
 * Compute left X starting position for a single visual line relative to its anchor.
 * @param anchorX - Cue horizontal anchor coordinate.
 * @param horizontalAlign - Derived horizontal alignment.
 * @param lineWidth - Measured line width in pixels.
 * @returns Left X coordinate for drawing the line.
 */
export function resolveLineStartX(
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
 * Detect whether a sequence of text fragments has right-to-left base direction from its first strong directional character.
 * @param texts - Ordered text fragments of a paragraph or logical line.
 * @returns True when the first strong directional character belongs to an RTL script or RLM mark.
 */
export function detectRtlDirection(texts: readonly string[]): boolean {
    for (const text of texts) {
        const match = FIRST_STRONG_DIRECTION_PATTERN.exec(text);

        if (match !== null) {
            return RTL_CHARACTER_PATTERN.test(match[0]);
        }
    }

    return false;
}

/**
 * Check whether two ordered cue lists contain the exact same element references.
 * @param a - Current active cue list.
 * @param b - Previously rendered cue list.
 * @returns True when both lists have identical length and element-by-element references.
 */
export function areSameCueList<T>(a: readonly T[], b: readonly T[]): boolean {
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
 * Manages a lazily created offscreen scratch canvas, reusing existing backing stores without reallocating on smaller draws.
 */
export class ScratchCanvasManager {
    private canvas: HTMLCanvasElement | null = null;
    private ctx: CanvasRenderingContext2D | null = null;
    private readonly ownerCanvas: HTMLCanvasElement;

    /**
     * Create a scratch canvas manager bound to the overlay canvas's ownerDocument.
     * @param ownerCanvas - Primary overlay HTMLCanvasElement.
     */
    public constructor(ownerCanvas: HTMLCanvasElement) {
        this.ownerCanvas = ownerCanvas;
    }

    /**
     * Acquire a scratch canvas surface at least (requiredWidth x requiredHeight), reusing existing dimensions when big enough.
     * Clears only the dirty rectangle when reusing an already-allocated backing store for alpha compositing.
     * @param requiredWidth - Minimum required surface width in pixels.
     * @param requiredHeight - Minimum required surface height in pixels.
     * @param clearBeforeUse - Whether to clear the dirty rect when reusing an existing backing store.
     * @returns ScratchCanvasSurface or null when 2D context creation fails.
     */
    public acquire(
        requiredWidth: number,
        requiredHeight: number,
        clearBeforeUse: boolean
    ): ScratchCanvasSurface | null {
        const width = Math.max(1, Math.ceil(requiredWidth));
        const height = Math.max(1, Math.ceil(requiredHeight));
        let createdFresh = false;

        if (this.canvas === null) {
            const created =
                this.ownerCanvas.ownerDocument.createElement('canvas');

            created.width = width;
            created.height = height;
            this.canvas = created;
            this.ctx = created.getContext('2d');
            createdFresh = true;
        }

        if (this.ctx === null) {
            return null;
        }

        if (!createdFresh) {
            if (this.canvas.width < width || this.canvas.height < height) {
                this.canvas.width = Math.max(this.canvas.width, width);
                this.canvas.height = Math.max(this.canvas.height, height);
            } else if (clearBeforeUse) {
                this.ctx.clearRect(0, 0, width, height);
            }
        }

        return { canvas: this.canvas, ctx: this.ctx };
    }

    /**
     * Zero-size and release the offscreen scratch canvas to reclaim GPU/backing-store memory.
     */
    public release(): void {
        if (this.canvas !== null) {
            this.canvas.width = 0;
            this.canvas.height = 0;
            this.canvas = null;
            this.ctx = null;
        }
    }
}
