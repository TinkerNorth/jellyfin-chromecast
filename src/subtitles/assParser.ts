import {
    clamp,
    DEFAULT_STYLE,
    extractRgbaAlpha,
    getColumn,
    interpolateRgba,
    parseAssTimestamp,
    parseFormatMap,
    parseNumberField,
    parseStyleLine,
    replaceRgbaAlpha,
    splitWithRemainder,
    WRAP_STYLE_MAP,
    type AssAlignment,
    type AssClipRect,
    type AssComplexFade,
    type AssCue,
    type AssDocument,
    type AssFade,
    type AssKaraoke,
    type AssKaraokeMode,
    type AssMove,
    type AssPosition,
    type AssSpan,
    type AssStyle,
    type AssTransform,
    type AssTransformTarget,
    type AssWrapStyle,
    type EvaluatedAssSpan
} from './assStyles';
import { parseAssDialogueText, tokenizeAssTags } from './assTags';
import {
    createTimedCueIndex,
    queryTimedCueIndex,
    type TimedCueIndex
} from './cueIndex';

export { tokenizeAssTags };
export type {
    AssAlignment,
    AssClipRect,
    AssComplexFade,
    AssCue,
    AssDocument,
    AssFade,
    AssKaraoke,
    AssKaraokeMode,
    AssMove,
    AssPosition,
    AssSpan,
    AssStyle,
    AssTransform,
    AssTransformTarget,
    AssWrapStyle,
    EvaluatedAssSpan
};

type AssSection =
    'events' | 'none' | 'script-info' | 'v4-styles' | 'v4p-styles';

interface AssDocumentBuildState {
    readonly cues: AssCue[];
    eventsFormat: Map<string, number>;
    hasAnimatedCues: boolean;
    playResX: number;
    playResY: number;
    scaledBorderAndShadow: boolean;
    section: AssSection;
    styleFormat: Map<string, number>;
    readonly styles: Map<string, AssStyle>;
    wrapStyle: AssWrapStyle;
}

interface MutableEvaluatedSpanState {
    alpha: number;
    border: number;
    fontSize: number;
    outlineColor: string;
    primaryColor: string;
    rotationZ: number;
    scaleX: number;
    scaleY: number;
    shadow: number;
}

const DEFAULT_PLAY_RES_X = 384;
const DEFAULT_PLAY_RES_Y = 288;
const EMPTY_ASS_CUES: readonly AssCue[] = Object.freeze([]);
const CUE_INDEX_CACHE = new WeakMap<AssDocument, TimedCueIndex<AssCue>>();

/**
 * Resolve a dialogue's named style from the parsed style map without prototype lookups, supporting leading "*" aliases.
 * @param styleName - Style name referenced by a Dialogue line.
 * @param styles - Parsed styles map.
 * @returns Matching AssStyle or DEFAULT_STYLE fallback.
 */
function resolveDialogueStyle(
    styleName: string,
    styles: ReadonlyMap<string, AssStyle>
): AssStyle {
    const normalized = styleName.startsWith('*')
        ? styleName.slice(1)
        : styleName;

    return styles.get(normalized) ?? styles.get('Default') ?? DEFAULT_STYLE;
}

/**
 * Update the active ASS section state when encountering a bracketed section header line.
 * @param header - Lowercase trimmed text inside "[...]".
 * @param state - Mutable document builder state.
 */
function applySectionHeader(
    header: string,
    state: AssDocumentBuildState
): void {
    if (header === 'script info') {
        state.section = 'script-info';
    } else if (header === 'v4+ styles') {
        state.section = 'v4p-styles';
        state.styleFormat = new Map<string, number>();
    } else if (header === 'v4 styles') {
        state.section = 'v4-styles';
        state.styleFormat = new Map<string, number>();
    } else if (header === 'events') {
        state.section = 'events';
        state.eventsFormat = new Map<string, number>();
    } else {
        state.section = 'none';
    }
}

/**
 * Apply a single key/value directive from the [Script Info] section.
 * @param key - Lowercase directive name.
 * @param value - Trimmed directive value.
 * @param state - Mutable document builder state.
 */
function applyScriptInfoDirective(
    key: string,
    value: string,
    state: AssDocumentBuildState
): void {
    if (key === 'playresx') {
        const parsed = parseNumberField(value, state.playResX);

        if (parsed > 0) {
            state.playResX = parsed;
        }
    } else if (key === 'playresy') {
        const parsed = parseNumberField(value, state.playResY);

        if (parsed > 0) {
            state.playResY = parsed;
        }
    } else if (key === 'wrapstyle') {
        const parsedWrap = WRAP_STYLE_MAP.get(value);

        if (parsedWrap !== undefined) {
            state.wrapStyle = parsedWrap;
        }
    } else if (key === 'scaledborderandshadow') {
        const lower = value.toLowerCase();

        if (lower === 'yes' || lower === '1') {
            state.scaledBorderAndShadow = true;
        } else if (lower === 'no' || lower === '0') {
            state.scaledBorderAndShadow = false;
        }
    }
}

/**
 * Apply a Dialogue directive row from the [Events] section into the document cues list.
 * @param value - Payload following "Dialogue:".
 * @param state - Mutable document builder state.
 */
function applyDialogueDirective(
    value: string,
    state: AssDocumentBuildState
): void {
    const { eventsFormat, styles } = state;
    const fields = splitWithRemainder(value, eventsFormat.size);
    const startSec = parseAssTimestamp(
        getColumn(fields, eventsFormat, 'start')
    );
    const endSec = parseAssTimestamp(getColumn(fields, eventsFormat, 'end'));
    const rawText = getColumn(fields, eventsFormat, 'text');

    if (
        startSec === null ||
        endSec === null ||
        endSec <= startSec ||
        rawText === undefined
    ) {
        return;
    }

    const rawStyleName = getColumn(fields, eventsFormat, 'style')?.trim() ?? '';
    const styleName = rawStyleName.length > 0 ? rawStyleName : 'Default';
    const style = resolveDialogueStyle(styleName, styles);
    const parsedText = parseAssDialogueText(rawText, style, styles);

    if (parsedText.spans.length === 0) {
        return;
    }

    if (parsedText.hasAnimation) {
        state.hasAnimatedCues = true;
    }

    const layer = Math.trunc(
        parseNumberField(getColumn(fields, eventsFormat, 'layer'), 0)
    );
    const rawMarginL = parseNumberField(
        getColumn(fields, eventsFormat, 'marginl'),
        0
    );
    const rawMarginR = parseNumberField(
        getColumn(fields, eventsFormat, 'marginr'),
        0
    );
    const rawMarginV = parseNumberField(
        getColumn(fields, eventsFormat, 'marginv'),
        0
    );

    state.cues.push(
        Object.freeze({
            alignment: parsedText.alignment,
            backColor: style.backColor,
            borderStyle: style.borderStyle,
            clip: parsedText.clip,
            complexFade: parsedText.complexFade,
            endSec,
            fade: parsedText.fade,
            fontName: style.fontName,
            hasAnimation: parsedText.hasAnimation,
            layer,
            marginL: rawMarginL > 0 ? rawMarginL : style.marginL,
            marginR: rawMarginR > 0 ? rawMarginR : style.marginR,
            marginV: rawMarginV > 0 ? rawMarginV : style.marginV,
            move: parsedText.move,
            outline: style.outline,
            position: parsedText.position,
            shadow: style.shadow,
            spans: parsedText.spans,
            startSec,
            styleName: style.name,
            text: parsedText.text
        })
    );
}

/**
 * Dispatch a parsed key/value directive line according to the active ASS section.
 * @param key - Lowercase directive key.
 * @param value - Trimmed directive value.
 * @param state - Mutable document builder state.
 */
function applySectionDirective(
    key: string,
    value: string,
    state: AssDocumentBuildState
): void {
    if (state.section === 'script-info') {
        applyScriptInfoDirective(key, value, state);

        return;
    }

    if (state.section === 'v4p-styles' || state.section === 'v4-styles') {
        if (key === 'format') {
            state.styleFormat = parseFormatMap(value);
        } else if (key === 'style' && state.styleFormat.size > 0) {
            const style = parseStyleLine(
                value,
                state.styleFormat,
                state.section === 'v4-styles'
            );

            if (style !== null) {
                state.styles.set(style.name, style);
            }
        }

        return;
    }

    if (state.section === 'events') {
        if (key === 'format') {
            state.eventsFormat = parseFormatMap(value);
        } else if (key === 'dialogue' && state.eventsFormat.size > 0) {
            applyDialogueDirective(value, state);
        }
    }
}

/**
 * Parse an ASS/SSA subtitle document string into an immutable AssDocument.
 * @param text - Full ASS/SSA subtitle text content.
 * @returns Frozen AssDocument with resolution, layout settings, styles map, and parsed cues.
 */
export function parseAssSubtitles(text: string): AssDocument {
    const normalized = text.startsWith('\uFEFF') ? text.slice(1) : text;
    const lines = normalized.split(/\r\n|\n|\r/);
    const state: AssDocumentBuildState = {
        cues: [],
        eventsFormat: new Map<string, number>(),
        hasAnimatedCues: false,
        playResX: DEFAULT_PLAY_RES_X,
        playResY: DEFAULT_PLAY_RES_Y,
        scaledBorderAndShadow: true,
        section: 'none',
        styleFormat: new Map<string, number>(),
        styles: new Map<string, AssStyle>(),
        wrapStyle: 0
    };

    for (const rawLine of lines) {
        const line = rawLine.trim();

        if (
            line.length === 0 ||
            line.startsWith(';') ||
            line.startsWith('!:')
        ) {
            continue;
        }

        if (line.startsWith('[') && line.endsWith(']')) {
            applySectionHeader(line.slice(1, -1).trim().toLowerCase(), state);
            continue;
        }

        const colonIdx = line.indexOf(':');

        if (colonIdx === -1) {
            continue;
        }

        const key = line.slice(0, colonIdx).trim().toLowerCase();
        const value = line.slice(colonIdx + 1).trim();

        applySectionDirective(key, value, state);
    }

    return Object.freeze({
        cues: Object.freeze(state.cues),
        hasAnimatedCues: state.hasAnimatedCues,
        playResX: state.playResX,
        playResY: state.playResY,
        scaledBorderAndShadow: state.scaledBorderAndShadow,
        styles: Object.freeze(state.styles),
        wrapStyle: state.wrapStyle
    });
}

/**
 * Evaluate the effective opacity multiplier (0..1) for an ASS cue at timeSec from \fad or \fade.
 * @param cue - Active AssCue.
 * @param timeSec - Current playback timestamp in seconds.
 * @returns Opacity multiplier in [0, 1].
 */
export function evaluateAssCueOpacity(cue: AssCue, timeSec: number): number {
    const elapsedMs = (timeSec - cue.startSec) * 1000;

    if (cue.complexFade !== null) {
        const { a1, a2, a3, t1Ms, t2Ms, t3Ms, t4Ms } = cue.complexFade;
        let alphaByte: number;

        if (elapsedMs <= t1Ms) {
            alphaByte = a1;
        } else if (elapsedMs < t2Ms) {
            const ratio = (elapsedMs - t1Ms) / (t2Ms - t1Ms);

            alphaByte = a1 + (a2 - a1) * ratio;
        } else if (elapsedMs <= t3Ms) {
            alphaByte = a2;
        } else if (elapsedMs < t4Ms) {
            const ratio = (elapsedMs - t3Ms) / (t4Ms - t3Ms);

            alphaByte = a2 + (a3 - a2) * ratio;
        } else {
            alphaByte = a3;
        }

        return clamp((255 - alphaByte) / 255, 0, 1);
    }

    if (cue.fade === null) {
        return 1;
    }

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
 * Evaluate the explicit script-space position for an ASS cue at timeSec from \move or \pos.
 * @param cue - Active AssCue.
 * @param timeSec - Current playback timestamp in seconds.
 * @returns Script-space AssPosition or null when cue uses margin alignment.
 */
export function evaluateAssCuePosition(
    cue: AssCue,
    timeSec: number
): AssPosition | null {
    if (cue.move !== null) {
        const elapsedMs = (timeSec - cue.startSec) * 1000;
        const durationMs = (cue.endSec - cue.startSec) * 1000;
        const startMs = cue.move.t1Ms ?? 0;
        const endMs = cue.move.t2Ms ?? durationMs;
        let ratio: number;

        if (endMs <= startMs) {
            ratio = elapsedMs >= startMs ? 1 : 0;
        } else {
            ratio = clamp((elapsedMs - startMs) / (endMs - startMs), 0, 1);
        }

        return {
            x: cue.move.x1 + (cue.move.x2 - cue.move.x1) * ratio,
            y: cue.move.y1 + (cue.move.y2 - cue.move.y1) * ratio
        };
    }

    return cue.position;
}

/**
 * Apply color and alpha \t(...) targets onto mutable evaluated span state.
 * @param state - Mutable evaluated span properties updated in place.
 * @param target - Parsed AssTransformTarget.
 * @param progress - Accelerated transform interpolation progress in [0, 1].
 */
function applyTransformColorTargets(
    state: MutableEvaluatedSpanState,
    target: AssTransformTarget,
    progress: number
): void {
    if (target.alpha !== undefined) {
        state.alpha += (target.alpha - state.alpha) * progress;
    }

    if (target.outlineColor !== undefined) {
        state.outlineColor = interpolateRgba(
            state.outlineColor,
            target.outlineColor,
            progress
        );
    }

    if (target.primaryColor !== undefined) {
        state.primaryColor = interpolateRgba(
            state.primaryColor,
            target.primaryColor,
            progress
        );
    }

    if (target.primaryAlpha !== undefined) {
        const currentAlpha = extractRgbaAlpha(state.primaryColor);

        state.primaryColor = replaceRgbaAlpha(
            state.primaryColor,
            currentAlpha + (target.primaryAlpha - currentAlpha) * progress
        );
    }
}

/**
 * Apply a single \t(...) transform interpolation onto mutable evaluated span properties.
 * @param state - Mutable evaluated span properties updated in place.
 * @param transform - Parsed AssTransform entry.
 * @param elapsedMs - Milliseconds elapsed since cue start.
 * @param durationMs - Total cue duration in milliseconds.
 */
function applyAssTransform(
    state: MutableEvaluatedSpanState,
    transform: AssTransform,
    elapsedMs: number,
    durationMs: number
): void {
    const startMs = transform.t1Ms ?? 0;
    const endMs = transform.t2Ms ?? durationMs;
    const rawProgress =
        endMs <= startMs
            ? elapsedMs >= startMs
                ? 1
                : 0
            : clamp((elapsedMs - startMs) / (endMs - startMs), 0, 1);
    const progress =
        transform.accel === 1
            ? rawProgress
            : Math.pow(rawProgress, transform.accel);
    const { target } = transform;

    applyTransformColorTargets(state, target, progress);

    if (target.border !== undefined) {
        state.border += (target.border - state.border) * progress;
    }

    if (target.fontSize !== undefined) {
        state.fontSize += (target.fontSize - state.fontSize) * progress;
    }

    if (target.rotationZ !== undefined) {
        state.rotationZ += (target.rotationZ - state.rotationZ) * progress;
    }

    if (target.scaleX !== undefined) {
        state.scaleX += (target.scaleX - state.scaleX) * progress;
    }

    if (target.scaleY !== undefined) {
        state.scaleY += (target.scaleY - state.scaleY) * progress;
    }

    if (target.shadow !== undefined) {
        state.shadow += (target.shadow - state.shadow) * progress;
    }
}

/**
 * Evaluate karaoke sweep progress for a span at the current cue elapsed time.
 * @param karaoke - Span karaoke timing specification or null.
 * @param elapsedMs - Milliseconds elapsed since cue start.
 * @returns Progress in [0, 1], or null when span has no karaoke tag.
 */
function evaluateKaraokeProgress(
    karaoke: AssKaraoke | null,
    elapsedMs: number
): number | null {
    if (karaoke === null) {
        return null;
    }

    if (elapsedMs < karaoke.startMs) {
        return 0;
    }

    if (
        karaoke.durationMs <= 0 ||
        elapsedMs >= karaoke.startMs + karaoke.durationMs ||
        karaoke.mode !== 'kf'
    ) {
        return 1;
    }

    return (elapsedMs - karaoke.startMs) / karaoke.durationMs;
}

/**
 * Evaluate an ASS span's effective animated styling (\t transforms and karaoke progress) at timeSec.
 * @param span - Parsed AssSpan.
 * @param cue - Parent AssCue providing start and end times.
 * @param timeSec - Current playback timestamp in seconds.
 * @returns EvaluatedAssSpan ready for layout and drawing.
 */
export function evaluateAssSpanStyle(
    span: AssSpan,
    cue: AssCue,
    timeSec: number
): EvaluatedAssSpan {
    const elapsedMs = (timeSec - cue.startSec) * 1000;
    const durationMs = (cue.endSec - cue.startSec) * 1000;
    const evaluated: MutableEvaluatedSpanState = {
        alpha: span.alpha,
        border: span.border,
        fontSize: span.fontSize,
        outlineColor: span.outlineColor,
        primaryColor: span.primaryColor,
        rotationZ: span.rotationZ,
        scaleX: span.scaleX,
        scaleY: span.scaleY,
        shadow: span.shadow
    };

    for (const transform of span.transforms) {
        applyAssTransform(evaluated, transform, elapsedMs, durationMs);
    }

    return {
        alpha: evaluated.alpha,
        backColor: span.backColor,
        bold: span.bold,
        border: evaluated.border,
        fontName: span.fontName,
        fontSize: evaluated.fontSize,
        italic: span.italic,
        karaokeMode: span.karaoke !== null ? span.karaoke.mode : null,
        karaokeProgress: evaluateKaraokeProgress(span.karaoke, elapsedMs),
        letterSpacing: span.letterSpacing,
        outlineColor: evaluated.outlineColor,
        primaryColor: evaluated.primaryColor,
        rotationZ: evaluated.rotationZ,
        scaleX: evaluated.scaleX,
        scaleY: evaluated.scaleY,
        secondaryColor: span.secondaryColor,
        shadow: evaluated.shadow,
        strikeOut: span.strikeOut,
        text: span.text,
        underline: span.underline
    };
}

/**
 * Retrieve or lazily construct the search index for an AssDocument.
 * @param doc - Parsed or constructed AssDocument.
 * @returns TimedCueIndex for O(log N + k) active cue queries.
 */
function getCueIndex(doc: AssDocument): TimedCueIndex<AssCue> {
    let index = CUE_INDEX_CACHE.get(doc);

    if (index === undefined) {
        index = createTimedCueIndex(doc.cues, EMPTY_ASS_CUES);
        CUE_INDEX_CACHE.set(doc, index);
    }

    return index;
}

/**
 * Sort active ASS cues in place by ascending rendering layer.
 * @param active - Mutable array of active ASS cues.
 */
function sortAssCuesByLayer(active: AssCue[]): void {
    active.sort((left, right) => left.layer - right.layer);
}

/**
 * Find all active ASS cues at the given playback timestamp, sorted by layer ascending.
 * Uses binary search with prefix-max-end pruning and validity-window caching to avoid per-frame allocations.
 * @param doc - Parsed AssDocument.
 * @param timeSec - Current playback position in seconds.
 * @returns Frozen array of active AssCue records sorted by layer ascending.
 */
export function findActiveAssCues(
    doc: AssDocument,
    timeSec: number
): readonly AssCue[] {
    if (!Number.isFinite(timeSec) || doc.cues.length === 0) {
        return EMPTY_ASS_CUES;
    }

    return queryTimedCueIndex(
        getCueIndex(doc),
        timeSec,
        EMPTY_ASS_CUES,
        sortAssCuesByLayer
    );
}
