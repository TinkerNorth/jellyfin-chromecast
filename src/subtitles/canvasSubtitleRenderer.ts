import {
    resolveVttRenderStyle,
    type VttRenderStyle
} from '../domain/subtitles';
import {
    evaluateAssCueOpacity,
    evaluateAssCuePosition,
    evaluateAssSpanStyle,
    findActiveAssCues,
    type AssCue,
    type AssDocument
} from './assParser';
import {
    buildAssEntryKey,
    renderAssCue,
    type CollisionBands,
    type EvaluatedAssCueEntry
} from './assRenderer';
import { findActivePgsCueIndex, type PgsCue } from './pgsParser';
import {
    PGS_BITMAP_CACHE_MAX_BYTES,
    PGS_BITMAP_CACHE_MAX_SIZE,
    PgsBitmapCache,
    renderPgsCue
} from './pgsRenderer';
import {
    areSameCueList,
    computeVideoViewport,
    MAX_SCRATCH_CANVAS_HEIGHT,
    MAX_SCRATCH_CANVAS_WIDTH,
    ScratchCanvasManager
} from './subtitleLayout';
import {
    findActiveVttCues,
    parseVtt,
    type ParsedVttDocument,
    type VttCue
} from './vttParser';
import { buildVttRenderKey, renderVttCues } from './vttRenderer';

export {
    MAX_SCRATCH_CANVAS_HEIGHT,
    MAX_SCRATCH_CANVAS_WIDTH,
    PGS_BITMAP_CACHE_MAX_BYTES,
    PGS_BITMAP_CACHE_MAX_SIZE
};

export interface CanvasSubtitleRendererOptions {
    readonly cancelAnimationFrame?: ((handle: number) => void) | undefined;
    readonly requestAnimationFrame?:
        ((onFrame: FrameRequestCallback) => number) | undefined;
}

export interface CanvasSubtitleRenderer {
    readonly clear: () => void;
    readonly dispose: () => void;
    readonly invalidateCache?: () => void;
    readonly loadVtt: (vttText: string, style?: VttRenderStyle) => void;
    readonly renderAtTime: (timeSec: number) => void;
    readonly setAssTrack: (doc: AssDocument) => void;
    readonly setPgsTrack: (cues: readonly PgsCue[]) => void;
    readonly setVerticalPosition?: (pct: number | null) => void;
    readonly setVideoAspectRatio?: (aspectRatio: number | null) => void;
    readonly setVttStyle?: (style: VttRenderStyle) => void;
    readonly startAnimationLoop?: (getTimeSec: () => number) => void;
    readonly stopAnimationLoop?: () => void;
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

const EMPTY_RENDER_KEY = 'empty';

/**
 * Synchronized canvas overlay subtitle renderer supporting Blu-ray PGS bitmaps, animated ASS/SSA, and WebVTT/SRT text.
 * Defers 2D context allocation until first active cue, bounds PGS/scratch memory, and spins rAF only while an active ASS cue is animated.
 */
export class CanvasSubtitleRendererController implements CanvasSubtitleRenderer {
    private animationFrameId: number | null = null;
    private animationTimeProvider: (() => number) | null = null;
    private readonly cancelFrame: ((handle: number) => void) | null;
    private readonly canvas: HTMLCanvasElement;
    private ctx: CanvasRenderingContext2D | null = null;
    private ctxAttempted = false;
    private disposed = false;
    private hasActiveAnimatedCue = false;
    private lastRenderKey = EMPTY_RENDER_KEY;
    private lastRenderedTimeSec: number | null = null;
    private lastStaticAssCues: readonly AssCue[] | null = null;
    private lastStaticAssViewportKey = '';
    private lastVttCues: readonly VttCue[] | null = null;
    private lastVttStyle: VttRenderStyle | null = null;
    private lastVttViewportKey = '';
    private readonly pgsBitmapCache = new PgsBitmapCache();
    private readonly requestFrame:
        ((onFrame: FrameRequestCallback) => number) | null;
    private readonly scratchManager: ScratchCanvasManager;
    private track: ActiveTrack = { kind: 'none' };
    private verticalPositionPct: number | null = null;
    private videoAspectRatio: number | null = null;

    /**
     * Construct a subtitle renderer bound to an overlay HTMLCanvasElement.
     * @param canvas - Overlay HTMLCanvasElement to render subtitles onto.
     * @param options - Optional injected requestAnimationFrame/cancelAnimationFrame hooks.
     */
    public constructor(
        canvas: HTMLCanvasElement,
        options?: CanvasSubtitleRendererOptions
    ) {
        this.canvas = canvas;
        this.scratchManager = new ScratchCanvasManager(canvas);
        this.requestFrame =
            options?.requestAnimationFrame ??
            (typeof globalThis.requestAnimationFrame === 'function'
                ? (onFrame: FrameRequestCallback): number =>
                      globalThis.requestAnimationFrame(onFrame)
                : null);
        this.cancelFrame =
            options?.cancelAnimationFrame ??
            (typeof globalThis.cancelAnimationFrame === 'function'
                ? (handle: number): void => {
                      globalThis.cancelAnimationFrame(handle);
                  }
                : null);
    }

    /**
     * Clear the active subtitle track, stop animation, release scratch/bitmap caches, and clear the canvas.
     */
    public clear(): void {
        if (this.disposed) {
            return;
        }

        this.stopAnimationLoop();
        this.pgsBitmapCache.clear();
        this.scratchManager.release();
        this.track = { kind: 'none' };
        this.hasActiveAnimatedCue = false;
        this.lastRenderKey = EMPTY_RENDER_KEY;
        this.lastRenderedTimeSec = null;
        this.resetFastPathCaches();

        if (this.ctx !== null) {
            this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        }
    }

    /**
     * Permanently dispose this renderer, releasing all timers, caches, scratch canvas memory, and the 2D context reference.
     */
    public dispose(): void {
        if (this.disposed) {
            return;
        }

        this.stopAnimationLoop();
        this.disposed = true;
        this.pgsBitmapCache.clear();
        this.scratchManager.release();
        this.track = { kind: 'none' };
        this.hasActiveAnimatedCue = false;
        this.lastRenderKey = EMPTY_RENDER_KEY;
        this.lastRenderedTimeSec = null;
        this.resetFastPathCaches();

        if (this.ctx !== null) {
            this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
            this.ctx = null;
        }
    }

    /**
     * Invalidate render memoization caches so the next renderAtTime call forces a fresh redraw.
     */
    public invalidateCache(): void {
        if (this.disposed) {
            return;
        }

        this.invalidateRenderCache();
    }

    /**
     * Load a WebVTT or SRT subtitle track for canvas rendering and release previous track resources.
     * @param vttText - Raw WebVTT or SRT document text.
     * @param style - Optional VttRenderStyle override.
     */
    public loadVtt(vttText: string, style?: VttRenderStyle): void {
        if (this.disposed) {
            return;
        }

        this.cancelPendingFrame();
        this.pgsBitmapCache.clear();
        this.scratchManager.release();
        this.hasActiveAnimatedCue = false;
        this.lastRenderedTimeSec = null;
        this.track = {
            doc: parseVtt(vttText),
            kind: 'vtt',
            style: style ?? resolveVttRenderStyle(null)
        };
        this.invalidateRenderCache();

        if (this.ctx !== null) {
            this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        }
    }

    /**
     * Render the active subtitle track at the specified playback timestamp.
     * @param timeSec - Current media playback time in seconds.
     */
    public renderAtTime(timeSec: number): void {
        if (this.disposed || this.track.kind === 'none') {
            return;
        }

        switch (this.track.kind) {
            case 'pgs':
                this.renderPgsAtTime(this.track.cues, timeSec);
                break;
            case 'vtt':
                this.renderVttAtTime(this.track.doc, this.track.style, timeSec);
                break;
            case 'ass':
                this.renderAssAtTime(this.track.doc, timeSec);
                break;
        }
    }

    /**
     * Activate a parsed ASS/SSA subtitle track and release previous track scratch/bitmap resources.
     * @param doc - Parsed AssDocument.
     */
    public setAssTrack(doc: AssDocument): void {
        if (this.disposed) {
            return;
        }

        this.cancelPendingFrame();
        this.pgsBitmapCache.clear();
        this.scratchManager.release();
        this.lastRenderedTimeSec = null;
        this.track = { doc, kind: 'ass' };
        this.invalidateRenderCache();

        if (this.ctx !== null) {
            this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        }

        this.hasActiveAnimatedCue =
            this.animationTimeProvider !== null &&
            doc.hasAnimatedCues &&
            findActiveAssCues(doc, this.animationTimeProvider()).some(
                (cue) => cue.hasAnimation
            );
        this.scheduleNextFrame();
    }

    /**
     * Activate a parsed Blu-ray PGS subtitle track and release previous track resources.
     * @param cues - Time-ordered PgsCue list.
     */
    public setPgsTrack(cues: readonly PgsCue[]): void {
        if (this.disposed) {
            return;
        }

        this.cancelPendingFrame();
        this.pgsBitmapCache.clear();
        this.scratchManager.release();
        this.hasActiveAnimatedCue = false;
        this.lastRenderedTimeSec = null;
        this.track = { cues, kind: 'pgs' };
        this.invalidateRenderCache();

        if (this.ctx !== null) {
            this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        }
    }

    /**
     * Configure bottom-alignment vertical position percentage (0..100), or null to restore track defaults.
     * @param pct - Desired vertical baseline percentage or null.
     */
    public setVerticalPosition(pct: number | null): void {
        if (this.disposed) {
            return;
        }

        const normalized =
            pct !== null && Number.isFinite(pct)
                ? Math.max(0, Math.min(100, pct))
                : null;

        if (normalized !== this.verticalPositionPct) {
            this.verticalPositionPct = normalized;
            this.invalidateRenderCache();
        }
    }

    /**
     * Configure the active video content aspect ratio for letterbox/pillarbox positioning, or null for full canvas.
     * @param aspectRatio - Positive finite video width/height ratio, or null.
     */
    public setVideoAspectRatio(aspectRatio: number | null): void {
        if (this.disposed) {
            return;
        }

        const normalized =
            aspectRatio !== null &&
            Number.isFinite(aspectRatio) &&
            aspectRatio > 0
                ? aspectRatio
                : null;

        if (normalized !== this.videoAspectRatio) {
            this.videoAspectRatio = normalized;
            this.invalidateRenderCache();
        }
    }

    /**
     * Update the active WebVTT render style and immediately repaint if a VTT timestamp has been rendered.
     * @param style - New VttRenderStyle to apply.
     */
    public setVttStyle(style: VttRenderStyle): void {
        if (this.disposed || this.track.kind !== 'vtt') {
            return;
        }

        this.track = {
            doc: this.track.doc,
            kind: 'vtt',
            style
        };
        this.resetFastPathCaches();

        if (this.lastRenderedTimeSec !== null) {
            this.renderAtTime(this.lastRenderedTimeSec);
        }
    }

    /**
     * Register a playback time provider and begin 60 FPS animation ticks whenever an active ASS cue is animated.
     * @param getTimeSec - Callback returning current playback position in seconds.
     */
    public startAnimationLoop(getTimeSec: () => number): void {
        if (this.disposed) {
            return;
        }

        this.cancelPendingFrame();
        this.animationTimeProvider = getTimeSec;
        this.renderAtTime(getTimeSec());
    }

    /**
     * Stop the rAF animation loop and clear the registered playback time provider.
     */
    public stopAnimationLoop(): void {
        this.cancelPendingFrame();
        this.animationTimeProvider = null;
    }

    /**
     * Advance one animation frame tick and keep ticking only while an active ASS cue remains animated.
     */
    private readonly handleAnimationFrame = (): void => {
        this.animationFrameId = null;

        if (this.disposed || this.animationTimeProvider === null) {
            return;
        }

        this.renderAtTime(this.animationTimeProvider());
    };

    /**
     * Lazily acquire the 2D rendering context on the first real draw call.
     * @returns CanvasRenderingContext2D or null when unavailable.
     */
    private ensureContext(): CanvasRenderingContext2D | null {
        if (!this.ctxAttempted) {
            this.ctxAttempted = true;
            this.ctx = this.canvas.getContext('2d');
        }

        return this.ctx;
    }

    /**
     * Reset fast-path cue reference caches without altering lastRenderKey.
     */
    private resetFastPathCaches(): void {
        this.lastStaticAssCues = null;
        this.lastStaticAssViewportKey = '';
        this.lastVttCues = null;
        this.lastVttStyle = null;
        this.lastVttViewportKey = '';
    }

    /**
     * Invalidate both string render memoization and fast-path reference caches.
     */
    private invalidateRenderCache(): void {
        this.lastRenderKey = '';
        this.resetFastPathCaches();
    }

    /**
     * Clear the canvas only when non-empty content was previously rendered and a context exists.
     */
    private clearIfNeeded(): void {
        if (this.lastRenderKey !== EMPTY_RENDER_KEY) {
            if (this.ctx !== null) {
                this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
            }

            this.lastRenderKey = EMPTY_RENDER_KEY;
        }

        this.resetFastPathCaches();
    }

    /**
     * Cancel any pending animation frame callback without clearing the time provider.
     */
    private cancelPendingFrame(): void {
        if (this.animationFrameId !== null) {
            this.cancelFrame?.(this.animationFrameId);
            this.animationFrameId = null;
        }
    }

    /**
     * Schedule the next animation frame only while an ASS track has a currently active animated cue.
     */
    private scheduleNextFrame(): void {
        if (
            this.disposed ||
            this.animationFrameId !== null ||
            this.animationTimeProvider === null ||
            this.requestFrame === null ||
            this.track.kind !== 'ass' ||
            !this.hasActiveAnimatedCue
        ) {
            return;
        }

        this.animationFrameId = this.requestFrame(this.handleAnimationFrame);
    }

    /**
     * Render the active Blu-ray PGS cue at timeSec, skipping redundant repaints via render-key memoization.
     * @param cues - Active PGS cue list.
     * @param timeSec - Current playback time in seconds.
     */
    private renderPgsAtTime(cues: readonly PgsCue[], timeSec: number): void {
        const cueIndex = findActivePgsCueIndex(cues, timeSec);
        const cue = cues[cueIndex];

        if (cue === undefined) {
            this.clearIfNeeded();

            return;
        }

        const renderKey = `pgs:${cueIndex}:${cue.palette.id}:${cue.palette.version}:${this.canvas.width}x${this.canvas.height}:${this.videoAspectRatio ?? 'auto'}`;

        if (renderKey === this.lastRenderKey) {
            return;
        }

        const context = this.ensureContext();

        if (context === null) {
            return;
        }

        const bitmaps = this.pgsBitmapCache.getOrDecode(cueIndex, cue);

        context.clearRect(0, 0, this.canvas.width, this.canvas.height);
        renderPgsCue({
            bitmaps,
            canvas: this.canvas,
            ctx: context,
            cue,
            scratchManager: this.scratchManager,
            videoAspectRatio: this.videoAspectRatio
        });
        this.lastRenderKey = renderKey;
    }

    /**
     * Render active WebVTT cues at timeSec using fast-path reference equality before serializing render keys.
     * @param doc - Active ParsedVttDocument.
     * @param style - Active VttRenderStyle.
     * @param timeSec - Current playback time in seconds.
     */
    private renderVttAtTime(
        doc: ParsedVttDocument,
        style: VttRenderStyle,
        timeSec: number
    ): void {
        this.lastRenderedTimeSec = timeSec;

        const activeCues = findActiveVttCues(doc, timeSec);

        if (activeCues.length === 0) {
            this.clearIfNeeded();

            return;
        }

        const viewportKey = `${this.canvas.width}x${this.canvas.height}:${this.videoAspectRatio ?? 'auto'}:${this.verticalPositionPct ?? 'auto'}`;

        if (
            this.lastVttCues !== null &&
            this.lastVttStyle === style &&
            viewportKey === this.lastVttViewportKey &&
            areSameCueList(activeCues, this.lastVttCues)
        ) {
            return;
        }

        const renderKey = buildVttRenderKey(activeCues, style, viewportKey);

        if (renderKey === this.lastRenderKey) {
            this.lastVttCues = activeCues;
            this.lastVttStyle = style;
            this.lastVttViewportKey = viewportKey;

            return;
        }

        const context = this.ensureContext();

        if (context === null) {
            return;
        }

        const viewport = computeVideoViewport(
            this.canvas.width,
            this.canvas.height,
            this.videoAspectRatio
        );

        context.clearRect(0, 0, this.canvas.width, this.canvas.height);
        renderVttCues({
            ctx: context,
            cues: activeCues,
            style,
            verticalPositionPct: this.verticalPositionPct,
            viewport
        });
        this.lastRenderKey = renderKey;
        this.lastVttCues = activeCues;
        this.lastVttStyle = style;
        this.lastVttViewportKey = viewportKey;
    }

    /**
     * Render active ASS/SSA cues at timeSec and manage active-cue-only rAF scheduling.
     * @param doc - Active AssDocument.
     * @param timeSec - Current playback time in seconds.
     */
    private renderAssAtTime(doc: AssDocument, timeSec: number): void {
        const activeCues = findActiveAssCues(doc, timeSec);

        if (activeCues.length === 0) {
            this.hasActiveAnimatedCue = false;
            this.clearIfNeeded();

            return;
        }

        const hasAnimatedActive = activeCues.some((cue) => cue.hasAnimation);

        this.hasActiveAnimatedCue = hasAnimatedActive;

        const viewportKey = `${this.canvas.width}x${this.canvas.height}:${this.videoAspectRatio ?? 'auto'}:${this.verticalPositionPct ?? 'auto'}`;

        if (
            !hasAnimatedActive &&
            this.lastStaticAssCues !== null &&
            viewportKey === this.lastStaticAssViewportKey &&
            areSameCueList(activeCues, this.lastStaticAssCues)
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

        if (renderKey === this.lastRenderKey) {
            this.scheduleNextFrame();

            return;
        }

        const context = this.ensureContext();

        if (context === null) {
            this.hasActiveAnimatedCue = false;

            return;
        }

        const viewport = computeVideoViewport(
            this.canvas.width,
            this.canvas.height,
            this.videoAspectRatio
        );
        const collisionBands: CollisionBands = {
            bottomNextBottomY: null,
            middleNextTopY: null,
            topNextTopY: null
        };

        context.clearRect(0, 0, this.canvas.width, this.canvas.height);

        for (const entry of entries) {
            renderAssCue({
                collisionBands,
                ctx: context,
                doc,
                entry,
                scratchManager: this.scratchManager,
                verticalPositionPct: this.verticalPositionPct,
                viewport
            });
        }

        this.lastRenderKey = renderKey;
        this.lastStaticAssCues = hasAnimatedActive ? null : activeCues;
        this.lastStaticAssViewportKey = hasAnimatedActive ? '' : viewportKey;
        this.scheduleNextFrame();
    }
}

/**
 * Create a synchronized canvas overlay renderer supporting lazy-decoded Blu-ray PGS bitmaps, animated ASS/SSA, and WebVTT/SRT text.
 * @param canvas - Overlay HTMLCanvasElement to render subtitles onto.
 * @param options - Optional injected requestAnimationFrame/cancelAnimationFrame hooks.
 * @returns CanvasSubtitleRendererController instance.
 */
export function createCanvasSubtitleRenderer(
    canvas: HTMLCanvasElement,
    options?: CanvasSubtitleRendererOptions
): CanvasSubtitleRendererController {
    return new CanvasSubtitleRendererController(canvas, options);
}
