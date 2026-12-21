import {
    clamp,
    extractRgbaAlpha,
    LEGACY_SSA_ALIGNMENT_MAP,
    NUMPAD_ALIGNMENT_MAP,
    parseAssAlphaLiteral,
    parseInlineAssColor,
    parseNumberList,
    replaceRgbaAlpha,
    type AssAlignment,
    type AssClipRect,
    type AssComplexFade,
    type AssFade,
    type AssKaraoke,
    type AssKaraokeMode,
    type AssMove,
    type AssPosition,
    type AssSpan,
    type AssStyle,
    type AssTransform
} from './assStyles';
import { parseTransformTag, tokenizeAssTags } from './assTransformTags';

export { tokenizeAssTags };

interface MutableTextParseState {
    alignment: AssAlignment;
    alpha: number;
    backColor: string;
    bold: boolean;
    border: number;
    clip: AssClipRect | null;
    complexFade: AssComplexFade | null;
    drawingMode: boolean;
    fade: AssFade | null;
    fontName: string;
    fontSize: number;
    italic: boolean;
    karaoke: AssKaraoke | null;
    karaokeOffsetMs: number;
    letterSpacing: number;
    move: AssMove | null;
    outlineColor: string;
    position: AssPosition | null;
    primaryColor: string;
    rotationZ: number;
    scaleX: number;
    scaleY: number;
    secondaryColor: string;
    shadow: number;
    strikeOut: boolean;
    transforms: AssTransform[];
    underline: boolean;
}

export interface ParsedAssText {
    readonly alignment: AssAlignment;
    readonly clip: AssClipRect | null;
    readonly complexFade: AssComplexFade | null;
    readonly fade: AssFade | null;
    readonly hasAnimation: boolean;
    readonly move: AssMove | null;
    readonly position: AssPosition | null;
    readonly spans: readonly AssSpan[];
    readonly text: string;
}

const EMPTY_TRANSFORMS: readonly AssTransform[] = Object.freeze([]);

/**
 * Reset inline span formatting fields on mutable text parse state to a target AssStyle.
 * @param state - Mutable dialogue text parse state.
 * @param targetStyle - Style whose properties become the active inline baseline.
 */
function resetSpanStateToStyle(
    state: MutableTextParseState,
    targetStyle: AssStyle
): void {
    state.alpha = 1;
    state.backColor = targetStyle.backColor;
    state.bold = targetStyle.bold;
    state.border = targetStyle.outline;
    state.fontName = targetStyle.fontName;
    state.fontSize = targetStyle.fontSize;
    state.italic = targetStyle.italic;
    state.letterSpacing = targetStyle.spacing;
    state.outlineColor = targetStyle.outlineColor;
    state.primaryColor = targetStyle.primaryColor;
    state.rotationZ = targetStyle.angle;
    state.scaleX = targetStyle.scaleX;
    state.scaleY = targetStyle.scaleY;
    state.secondaryColor = targetStyle.secondaryColor;
    state.shadow = targetStyle.shadow;
    state.strikeOut = targetStyle.strikeOut;
    state.transforms = [];
    state.underline = targetStyle.underline;
}

/**
 * Apply function-style cue tags (\t, \pos, \move, \fade, \fad, \clip, \iclip) to state.
 * @param tag - Override tag token without leading backslash.
 * @param state - Mutable formatting and cue override state.
 * @returns True when the tag matched one of the function-style tags.
 */
function applyFunctionOverrideTag(
    tag: string,
    state: MutableTextParseState
): boolean {
    if (!tag.endsWith(')')) {
        return false;
    }

    if (tag.startsWith('t(')) {
        const transform = parseTransformTag(tag.slice(2, -1), state);

        if (transform !== null) {
            state.transforms = [...state.transforms, transform];
        }

        return true;
    }

    if (tag.startsWith('pos(')) {
        const nums = parseNumberList(tag.slice(4, -1));

        if (nums?.length === 2) {
            state.position = Object.freeze({
                x: Number(nums[0]),
                y: Number(nums[1])
            });
            state.move = null;
        }

        return true;
    }

    if (tag.startsWith('move(')) {
        const nums = parseNumberList(tag.slice(5, -1));

        if (nums !== null && (nums.length === 4 || nums.length === 6)) {
            state.move = Object.freeze({
                t1Ms: nums.length === 6 ? Number(nums[4]) : null,
                t2Ms: nums.length === 6 ? Number(nums[5]) : null,
                x1: Number(nums[0]),
                x2: Number(nums[2]),
                y1: Number(nums[1]),
                y2: Number(nums[3])
            });
            state.position = null;
        }

        return true;
    }

    return applyFadeOrClipTag(tag, state);
}

/**
 * Apply fade (\fad, \fade) or clip (\clip, \iclip) function tags to state.
 * @param tag - Function-style override tag ending in ")".
 * @param state - Mutable formatting and cue override state.
 * @returns True when the tag matched a fade or clip directive.
 */
function applyFadeOrClipTag(
    tag: string,
    state: MutableTextParseState
): boolean {
    if (tag.startsWith('fade(')) {
        const nums = parseNumberList(tag.slice(5, -1));

        if (nums?.length === 7) {
            state.complexFade = Object.freeze({
                a1: clamp(Number(nums[0]), 0, 255),
                a2: clamp(Number(nums[1]), 0, 255),
                a3: clamp(Number(nums[2]), 0, 255),
                t1Ms: Math.max(0, Number(nums[3])),
                t2Ms: Math.max(0, Number(nums[4])),
                t3Ms: Math.max(0, Number(nums[5])),
                t4Ms: Math.max(0, Number(nums[6]))
            });
            state.fade = null;
        }

        return true;
    }

    if (tag.startsWith('fad(')) {
        const nums = parseNumberList(tag.slice(4, -1));

        if (nums?.length === 2) {
            const inMs = Number(nums[0]);
            const outMs = Number(nums[1]);

            if (inMs >= 0 && outMs >= 0) {
                state.fade = Object.freeze({ inMs, outMs });
                state.complexFade = null;
            }
        }

        return true;
    }

    if (tag.startsWith('clip(') || tag.startsWith('iclip(')) {
        const inverse = tag.startsWith('iclip(');
        const nums = parseNumberList(tag.slice(inverse ? 6 : 5, -1));

        if (nums?.length === 4) {
            const rawX1 = Number(nums[0]);
            const rawY1 = Number(nums[1]);
            const rawX2 = Number(nums[2]);
            const rawY2 = Number(nums[3]);

            state.clip = Object.freeze({
                inverse,
                x1: Math.min(rawX1, rawX2),
                x2: Math.max(rawX1, rawX2),
                y1: Math.min(rawY1, rawY2),
                y2: Math.max(rawY1, rawY2)
            });
        }

        return true;
    }

    return false;
}

/**
 * Apply channel-specific alpha tags (\1a..\4a) and overall \alpha tag to state.
 * @param tag - Override tag token without leading backslash.
 * @param state - Mutable parse state.
 * @param style - Base AssStyle for bare channel resets.
 * @returns True when the tag matched an alpha override.
 */
function applyAlphaOverrideTag(
    tag: string,
    state: MutableTextParseState,
    style: AssStyle
): boolean {
    if (tag === 'alpha') {
        state.alpha = 1;

        return true;
    }

    if (tag.startsWith('alpha')) {
        const parsed = parseAssAlphaLiteral(tag.slice(5));

        if (parsed !== null) {
            state.alpha = parsed;
        }

        return true;
    }

    if (!/^[1-4]a/.test(tag)) {
        return false;
    }

    const channel = tag.charAt(0);
    const rest = tag.slice(2);
    const isReset = rest.length === 0;
    const parsedAlpha = isReset ? null : parseAssAlphaLiteral(rest);

    if (!isReset && parsedAlpha === null) {
        return true;
    }

    if (channel === '1') {
        state.primaryColor = replaceRgbaAlpha(
            state.primaryColor,
            parsedAlpha ?? extractRgbaAlpha(style.primaryColor)
        );
    } else if (channel === '2') {
        state.secondaryColor = replaceRgbaAlpha(
            state.secondaryColor,
            parsedAlpha ?? extractRgbaAlpha(style.secondaryColor)
        );
    } else if (channel === '3') {
        state.outlineColor = replaceRgbaAlpha(
            state.outlineColor,
            parsedAlpha ?? extractRgbaAlpha(style.outlineColor)
        );
    } else {
        state.backColor = replaceRgbaAlpha(
            state.backColor,
            parsedAlpha ?? extractRgbaAlpha(style.backColor)
        );
    }

    return true;
}

/**
 * Apply color channel override tags (\c, \1c..\4c) to state.
 * @param tag - Override tag token without leading backslash.
 * @param state - Mutable parse state.
 * @param style - Base AssStyle for bare resets.
 * @returns True when the tag matched a color override.
 */
function applyColorOverrideTag(
    tag: string,
    state: MutableTextParseState,
    style: AssStyle
): boolean {
    const channelMatch = /^([1-4]?)c(.*)$/.exec(tag);

    if (channelMatch === null) {
        return false;
    }

    const channel = channelMatch[1] === '' ? '1' : String(channelMatch[1]);
    const colorRaw = String(channelMatch[2]);

    if (channel === '1') {
        state.primaryColor =
            colorRaw.length === 0
                ? style.primaryColor
                : (parseInlineAssColor(colorRaw, state.primaryColor) ??
                  state.primaryColor);
    } else if (channel === '2') {
        state.secondaryColor =
            colorRaw.length === 0
                ? style.secondaryColor
                : (parseInlineAssColor(colorRaw, state.secondaryColor) ??
                  state.secondaryColor);
    } else if (channel === '3') {
        state.outlineColor =
            colorRaw.length === 0
                ? style.outlineColor
                : (parseInlineAssColor(colorRaw, state.outlineColor) ??
                  state.outlineColor);
    } else {
        state.backColor =
            colorRaw.length === 0
                ? style.backColor
                : (parseInlineAssColor(colorRaw, state.backColor) ??
                  state.backColor);
    }

    return true;
}

/**
 * Apply font name, font size, scale, and spacing override tags (\fn, \fs, \fscx, \fscy, \fsp) to state.
 * @param tag - Override tag token without leading backslash.
 * @param state - Mutable parse state.
 * @param style - Base AssStyle for bare resets.
 * @returns True when the tag matched a font or scale/spacing directive.
 */
function applyFontMetricTag(
    tag: string,
    state: MutableTextParseState,
    style: AssStyle
): boolean {
    if (tag.startsWith('fn')) {
        const nextFont = tag.slice(2).trim();

        state.fontName = nextFont.length > 0 ? nextFont : style.fontName;

        return true;
    }

    if (tag === 'fscx' || /^fscx\d+(?:\.\d+)?$/.test(tag)) {
        state.scaleX = tag === 'fscx' ? style.scaleX : Number(tag.slice(4));

        return true;
    }

    if (tag === 'fscy' || /^fscy\d+(?:\.\d+)?$/.test(tag)) {
        state.scaleY = tag === 'fscy' ? style.scaleY : Number(tag.slice(4));

        return true;
    }

    if (tag === 'fsp' || /^fsp-?\d+(?:\.\d+)?$/.test(tag)) {
        state.letterSpacing =
            tag === 'fsp' ? style.spacing : Number(tag.slice(3));

        return true;
    }

    if (tag === 'fs') {
        state.fontSize = style.fontSize;

        return true;
    }

    if (/^fs\d+(?:\.\d+)?$/.test(tag)) {
        const size = Number(tag.slice(2));

        if (size > 0) {
            state.fontSize = size;
        }

        return true;
    }

    return false;
}

/**
 * Apply rotation (\frz/\fr), border (\bord), and shadow (\shad) override tags to state.
 * @param tag - Override tag token without leading backslash.
 * @param state - Mutable parse state.
 * @param style - Base AssStyle for bare resets.
 * @returns True when the tag matched rotation, border, or shadow.
 */
function applyRotationOrOutlineTag(
    tag: string,
    state: MutableTextParseState,
    style: AssStyle
): boolean {
    if (tag === 'frz' || tag === 'fr') {
        state.rotationZ = style.angle;

        return true;
    }

    if (/^(?:frz|fr)-?\d+(?:\.\d+)?$/.test(tag)) {
        const numPart = tag.startsWith('frz') ? tag.slice(3) : tag.slice(2);

        state.rotationZ = Number(numPart);

        return true;
    }

    if (tag === 'bord' || /^bord\d+(?:\.\d+)?$/.test(tag)) {
        state.border = tag === 'bord' ? style.outline : Number(tag.slice(4));

        return true;
    }

    if (tag === 'shad' || /^shad\d+(?:\.\d+)?$/.test(tag)) {
        state.shadow = tag === 'shad' ? style.shadow : Number(tag.slice(4));

        return true;
    }

    return false;
}

/**
 * Match a binary toggle tag (e.g. "i", "i0", "i1") and resolve its updated boolean value.
 * @param tag - Override tag token without leading backslash.
 * @param prefix - Single-letter toggle tag prefix ("i", "u", or "s").
 * @param baseValue - Style baseline boolean used when the bare tag resets the flag.
 * @returns Resolved boolean value when matched, or null when tag does not match prefix.
 */
function parseBinaryToggleTag(
    tag: string,
    prefix: string,
    baseValue: boolean
): boolean | null {
    if (tag === prefix) {
        return baseValue;
    }

    if (tag === `${prefix}0`) {
        return false;
    }

    if (tag === `${prefix}1`) {
        return true;
    }

    return null;
}

/**
 * Apply boolean style toggle tags (\b, \i, \u, \s) to state.
 * @param tag - Override tag token without leading backslash.
 * @param state - Mutable parse state.
 * @param style - Base AssStyle for bare resets.
 * @returns True when the tag matched a boolean style flag.
 */
function applyBooleanStyleFlagTag(
    tag: string,
    state: MutableTextParseState,
    style: AssStyle
): boolean {
    if (tag === 'b' || /^b\d+$/.test(tag)) {
        state.bold = tag === 'b' ? style.bold : Number(tag.slice(1)) !== 0;

        return true;
    }

    const italic = parseBinaryToggleTag(tag, 'i', style.italic);

    if (italic !== null) {
        state.italic = italic;

        return true;
    }

    const underline = parseBinaryToggleTag(tag, 'u', style.underline);

    if (underline !== null) {
        state.underline = underline;

        return true;
    }

    const strikeOut = parseBinaryToggleTag(tag, 's', style.strikeOut);

    if (strikeOut !== null) {
        state.strikeOut = strikeOut;

        return true;
    }

    return false;
}

/**
 * Apply karaoke timing (\k/\K/\kf/\ko) and vector drawing mode (\p) tags to state.
 * @param tag - Override tag token without leading backslash.
 * @param state - Mutable parse state.
 */
function applyKaraokeOrDrawingTag(
    tag: string,
    state: MutableTextParseState
): void {
    const karaokeMatch = /^(kf|ko|K|k)(\d+(?:\.\d+)?)$/.exec(tag);

    if (karaokeMatch !== null) {
        const prefix = karaokeMatch[1];
        const durationMs = Number(karaokeMatch[2]) * 10;
        const mode: AssKaraokeMode =
            prefix === 'k' ? 'k' : prefix === 'ko' ? 'ko' : 'kf';

        state.karaoke = Object.freeze({
            durationMs,
            mode,
            startMs: state.karaokeOffsetMs
        });
        state.karaokeOffsetMs += durationMs;

        return;
    }

    if (/^p\d+$/.test(tag)) {
        state.drawingMode = Number(tag.slice(1)) !== 0;
    }
}

/**
 * Apply style reset (\r[StyleName]) or alignment (\anN, \aN) tags using Map lookups only.
 * @param tag - Override tag token without leading backslash.
 * @param state - Mutable formatting and cue override state.
 * @param style - Base AssStyle for bare resets.
 * @param styles - Document styles map used by \r[StyleName].
 * @returns True when the tag matched reset or alignment.
 */
function applyResetOrAlignmentTag(
    tag: string,
    state: MutableTextParseState,
    style: AssStyle,
    styles: ReadonlyMap<string, AssStyle>
): boolean {
    if (tag.startsWith('r')) {
        const targetName = tag.slice(1).trim();
        const normalizedName = targetName.startsWith('*')
            ? targetName.slice(1)
            : targetName;
        const targetStyle =
            normalizedName.length > 0
                ? (styles.get(normalizedName) ?? style)
                : style;

        resetSpanStateToStyle(state, targetStyle);

        return true;
    }

    if (tag.length === 3 && tag.startsWith('an')) {
        const mapped = NUMPAD_ALIGNMENT_MAP.get(tag.slice(2));

        if (mapped !== undefined) {
            state.alignment = mapped;
        }

        return true;
    }

    if (/^a\d+$/.test(tag)) {
        const mapped = LEGACY_SSA_ALIGNMENT_MAP.get(tag.slice(1));

        if (mapped !== undefined) {
            state.alignment = mapped;
        }

        return true;
    }

    return false;
}

/**
 * Apply a single ASS override tag (without its leading backslash) to the mutable text parse state.
 * Uses Map lookups exclusively for style resets and alignment codes so untrusted names never walk Object.prototype.
 * @param tag - Override tag token such as "b1", "pos(100,200)", or "rAlt".
 * @param state - Mutable formatting and cue override state.
 * @param style - Base AssStyle for bare resets.
 * @param styles - Document styles map used by \r[StyleName].
 */
function applyOverrideTag(
    tag: string,
    state: MutableTextParseState,
    style: AssStyle,
    styles: ReadonlyMap<string, AssStyle>
): void {
    if (
        applyFunctionOverrideTag(tag, state) ||
        applyResetOrAlignmentTag(tag, state, style, styles) ||
        applyAlphaOverrideTag(tag, state, style) ||
        applyColorOverrideTag(tag, state, style) ||
        applyFontMetricTag(tag, state, style) ||
        applyRotationOrOutlineTag(tag, state, style) ||
        applyBooleanStyleFlagTag(tag, state, style)
    ) {
        return;
    }

    applyKaraokeOrDrawingTag(tag, state);
}

/**
 * Expand ASS text escapes (\N hard newline, \n soft space, \h non-breaking space).
 * @param text - Plain text segment outside override braces.
 * @returns Escaped display text.
 */
function expandAssEscapes(text: string): string {
    return text
        .replaceAll('\\N', '\n')
        .replaceAll('\\n', ' ')
        .replaceAll('\\h', '\u00A0');
}

/**
 * Create a frozen AssSpan snapshot from the current dialogue text parse state.
 * @param state - Active mutable parse state.
 * @param text - Expanded display text for the span.
 * @returns Frozen AssSpan.
 */
function buildSpanSnapshot(
    state: MutableTextParseState,
    text: string
): AssSpan {
    const span: AssSpan = Object.freeze({
        alpha: state.alpha,
        backColor: state.backColor,
        bold: state.bold,
        border: state.border,
        fontName: state.fontName,
        fontSize: state.fontSize,
        italic: state.italic,
        karaoke: state.karaoke,
        letterSpacing: state.letterSpacing,
        outlineColor: state.outlineColor,
        primaryColor: state.primaryColor,
        rotationZ: state.rotationZ,
        scaleX: state.scaleX,
        scaleY: state.scaleY,
        secondaryColor: state.secondaryColor,
        shadow: state.shadow,
        strikeOut: state.strikeOut,
        text,
        transforms:
            state.transforms.length > 0
                ? Object.freeze([...state.transforms])
                : EMPTY_TRANSFORMS,
        underline: state.underline
    });

    state.karaoke = null;

    return span;
}

/**
 * Parse a dialogue Text field containing inline {...} override tags and \N/\n/\h escapes.
 * Treats unclosed "{" as literal text instead of truncating the remainder of the line.
 * @param rawText - Raw ASS dialogue text field.
 * @param style - Base AssStyle for initial formatting state.
 * @param styles - Document styles map for \r[StyleName] resets.
 * @returns Parsed overrides, styled spans, animation flag, and concatenated plain text.
 */
export function parseAssDialogueText(
    rawText: string,
    style: AssStyle,
    styles: ReadonlyMap<string, AssStyle>
): ParsedAssText {
    const state: MutableTextParseState = {
        alignment: style.alignment,
        alpha: 1,
        backColor: style.backColor,
        bold: style.bold,
        border: style.outline,
        clip: null,
        complexFade: null,
        drawingMode: false,
        fade: null,
        fontName: style.fontName,
        fontSize: style.fontSize,
        italic: style.italic,
        karaoke: null,
        karaokeOffsetMs: 0,
        letterSpacing: style.spacing,
        move: null,
        outlineColor: style.outlineColor,
        position: null,
        primaryColor: style.primaryColor,
        rotationZ: style.angle,
        scaleX: style.scaleX,
        scaleY: style.scaleY,
        secondaryColor: style.secondaryColor,
        shadow: style.shadow,
        strikeOut: style.strikeOut,
        transforms: [],
        underline: style.underline
    };
    const spans: AssSpan[] = [];
    const plainChunks: string[] = [];
    let cursor = 0;

    while (cursor < rawText.length) {
        const openBrace = rawText.indexOf('{', cursor);
        const closeBrace =
            openBrace === -1 ? -1 : rawText.indexOf('}', openBrace + 1);

        if (openBrace === -1 || closeBrace === -1) {
            if (!state.drawingMode) {
                const expanded = expandAssEscapes(rawText.slice(cursor));

                spans.push(buildSpanSnapshot(state, expanded));
                plainChunks.push(expanded);
            }

            break;
        }

        if (openBrace > cursor && !state.drawingMode) {
            const expanded = expandAssEscapes(rawText.slice(cursor, openBrace));

            spans.push(buildSpanSnapshot(state, expanded));
            plainChunks.push(expanded);
        }

        const tagBlock = rawText.slice(openBrace + 1, closeBrace);

        for (const token of tokenizeAssTags(tagBlock)) {
            applyOverrideTag(token, state, style, styles);
        }

        cursor = closeBrace + 1;
    }

    const hasSpanAnimation = spans.some(
        (span) => span.transforms.length > 0 || span.karaoke !== null
    );
    const hasAnimation =
        state.fade !== null ||
        state.complexFade !== null ||
        state.move !== null ||
        hasSpanAnimation;

    return {
        alignment: state.alignment,
        clip: state.clip,
        complexFade: state.complexFade,
        fade: state.fade,
        hasAnimation,
        move: state.move,
        position: state.position,
        spans: Object.freeze(spans),
        text: plainChunks.join('')
    };
}
