export type AssAlignment = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
export type AssWrapStyle = 0 | 1 | 2 | 3;
export type AssKaraokeMode = 'k' | 'kf' | 'ko';

export interface AssStyle {
    readonly alignment: AssAlignment;
    readonly angle: number;
    readonly backColor: string;
    readonly bold: boolean;
    readonly borderStyle: number;
    readonly fontName: string;
    readonly fontSize: number;
    readonly italic: boolean;
    readonly marginL: number;
    readonly marginR: number;
    readonly marginV: number;
    readonly name: string;
    readonly outline: number;
    readonly outlineColor: string;
    readonly primaryColor: string;
    readonly scaleX: number;
    readonly scaleY: number;
    readonly secondaryColor: string;
    readonly shadow: number;
    readonly spacing: number;
    readonly strikeOut: boolean;
    readonly underline: boolean;
}

export interface AssPosition {
    readonly x: number;
    readonly y: number;
}

export interface AssMove {
    readonly t1Ms: number | null;
    readonly t2Ms: number | null;
    readonly x1: number;
    readonly x2: number;
    readonly y1: number;
    readonly y2: number;
}

export interface AssFade {
    readonly inMs: number;
    readonly outMs: number;
}

export interface AssComplexFade {
    readonly a1: number;
    readonly a2: number;
    readonly a3: number;
    readonly t1Ms: number;
    readonly t2Ms: number;
    readonly t3Ms: number;
    readonly t4Ms: number;
}

export interface AssClipRect {
    readonly inverse: boolean;
    readonly x1: number;
    readonly x2: number;
    readonly y1: number;
    readonly y2: number;
}

export interface AssKaraoke {
    readonly durationMs: number;
    readonly mode: AssKaraokeMode;
    readonly startMs: number;
}

export interface AssTransformTarget {
    readonly alpha?: number;
    readonly border?: number;
    readonly fontSize?: number;
    readonly outlineColor?: string;
    readonly primaryAlpha?: number;
    readonly primaryColor?: string;
    readonly rotationZ?: number;
    readonly scaleX?: number;
    readonly scaleY?: number;
    readonly shadow?: number;
}

export interface AssTransform {
    readonly accel: number;
    readonly t1Ms: number | null;
    readonly t2Ms: number | null;
    readonly target: AssTransformTarget;
}

export interface AssSpan {
    readonly alpha: number;
    readonly backColor: string;
    readonly bold: boolean;
    readonly border: number;
    readonly fontName: string;
    readonly fontSize: number;
    readonly italic: boolean;
    readonly karaoke: AssKaraoke | null;
    readonly letterSpacing: number;
    readonly outlineColor: string;
    readonly primaryColor: string;
    readonly rotationZ: number;
    readonly scaleX: number;
    readonly scaleY: number;
    readonly secondaryColor: string;
    readonly shadow: number;
    readonly strikeOut: boolean;
    readonly text: string;
    readonly transforms: readonly AssTransform[];
    readonly underline: boolean;
}

export interface EvaluatedAssSpan {
    readonly alpha: number;
    readonly backColor: string;
    readonly bold: boolean;
    readonly border: number;
    readonly fontName: string;
    readonly fontSize: number;
    readonly italic: boolean;
    readonly karaokeMode: AssKaraokeMode | null;
    readonly karaokeProgress: number | null;
    readonly letterSpacing: number;
    readonly outlineColor: string;
    readonly primaryColor: string;
    readonly rotationZ: number;
    readonly scaleX: number;
    readonly scaleY: number;
    readonly secondaryColor: string;
    readonly shadow: number;
    readonly strikeOut: boolean;
    readonly text: string;
    readonly underline: boolean;
}

export interface AssCue {
    readonly alignment: AssAlignment;
    readonly backColor: string;
    readonly borderStyle: number;
    readonly clip: AssClipRect | null;
    readonly complexFade: AssComplexFade | null;
    readonly endSec: number;
    readonly fade: AssFade | null;
    readonly fontName: string;
    readonly hasAnimation: boolean;
    readonly layer: number;
    readonly marginL: number;
    readonly marginR: number;
    readonly marginV: number;
    readonly move: AssMove | null;
    readonly outline: number;
    readonly position: AssPosition | null;
    readonly shadow: number;
    readonly spans: readonly AssSpan[];
    readonly startSec: number;
    readonly styleName: string;
    readonly text: string;
}

export interface AssDocument {
    readonly cues: readonly AssCue[];
    readonly hasAnimatedCues: boolean;
    readonly playResX: number;
    readonly playResY: number;
    readonly scaledBorderAndShadow: boolean;
    readonly styles: Readonly<Record<string, AssStyle>>;
    readonly wrapStyle: AssWrapStyle;
}

interface RgbaChannels {
    readonly a: number;
    readonly b: number;
    readonly g: number;
    readonly r: number;
}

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

interface ParsedAssText {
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

interface AssCueIndex {
    cachedActive: readonly AssCue[];
    cachedFromSec: number;
    cachedUntilSec: number;
    readonly prefixMaxEnd: Float64Array;
    readonly sortedCues: readonly AssCue[];
}

type AssSection =
    'events' | 'none' | 'script-info' | 'v4-styles' | 'v4p-styles';

const DEFAULT_PLAY_RES_X = 384;
const DEFAULT_PLAY_RES_Y = 288;
const EMPTY_ASS_CUES: readonly AssCue[] = Object.freeze([]);
const EMPTY_TRANSFORMS: readonly AssTransform[] = Object.freeze([]);
const CUE_INDEX_CACHE = new WeakMap<AssDocument, AssCueIndex>();

const DEFAULT_STYLE: AssStyle = Object.freeze({
    alignment: 2,
    angle: 0,
    backColor: 'rgba(0, 0, 0, 1)',
    bold: false,
    borderStyle: 1,
    fontName: 'Arial',
    fontSize: 20,
    italic: false,
    marginL: 10,
    marginR: 10,
    marginV: 10,
    name: 'Default',
    outline: 2,
    outlineColor: 'rgba(0, 0, 0, 1)',
    primaryColor: 'rgba(255, 255, 255, 1)',
    scaleX: 100,
    scaleY: 100,
    secondaryColor: 'rgba(255, 255, 0, 1)',
    shadow: 2,
    spacing: 0,
    strikeOut: false,
    underline: false
});

const NUMPAD_ALIGNMENT: Readonly<Record<string, AssAlignment>> = Object.freeze({
    '1': 1,
    '2': 2,
    '3': 3,
    '4': 4,
    '5': 5,
    '6': 6,
    '7': 7,
    '8': 8,
    '9': 9
});

const LEGACY_SSA_ALIGNMENT: Readonly<Record<string, AssAlignment>> =
    Object.freeze({
        '1': 1,
        '2': 2,
        '3': 3,
        '5': 7,
        '6': 8,
        '7': 9,
        '9': 4,
        '10': 5,
        '11': 6
    });

const WRAP_STYLES: Readonly<Record<string, AssWrapStyle>> = Object.freeze({
    '0': 0,
    '1': 1,
    '2': 2,
    '3': 3
});

const RGBA_PATTERN = /^rgba\((\d+),\s*(\d+),\s*(\d+),\s*([0-9.]+)\)$/;

/**
 * Clamp a number into the closed interval [min, max].
 * @param value - Value to clamp.
 * @param min - Minimum allowed value.
 * @param max - Maximum allowed value.
 * @returns Clamped numeric value.
 */
function clamp(value: number, min: number, max: number): number {
    return Math.max(min, Math.min(max, value));
}

/**
 * Parse a normalized CSS rgba(r, g, b, a) string produced by this parser into numeric channels.
 * @param rgba - CSS rgba() string.
 * @returns Parsed RgbaChannels or null when malformed.
 */
function parseRgbaChannels(rgba: string): RgbaChannels | null {
    const match = RGBA_PATTERN.exec(rgba);

    if (!match) {
        return null;
    }

    return {
        a: Number(match[4]),
        b: Number(match[3]),
        g: Number(match[2]),
        r: Number(match[1])
    };
}

/**
 * Format numeric RGBA channels back into a normalized CSS rgba() string.
 * @param r - Red channel 0..255.
 * @param g - Green channel 0..255.
 * @param b - Blue channel 0..255.
 * @param a - Alpha channel 0..1.
 * @returns CSS rgba(r, g, b, a) string.
 */
function formatRgba(r: number, g: number, b: number, a: number): string {
    const red = Math.round(clamp(r, 0, 255));
    const green = Math.round(clamp(g, 0, 255));
    const blue = Math.round(clamp(b, 0, 255));
    const alpha = Number(clamp(a, 0, 1).toFixed(4));

    return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
}

/**
 * Extract the alpha component from a CSS rgba() string, defaulting to 1 when unparseable.
 * @param rgba - CSS rgba() string.
 * @returns Alpha component in [0, 1].
 */
function extractRgbaAlpha(rgba: string): number {
    const parsed = parseRgbaChannels(rgba);

    return parsed ? parsed.a : 1;
}

/**
 * Replace only the alpha component of an existing CSS rgba() string while preserving RGB.
 * @param rgba - Existing CSS rgba() string.
 * @param alpha - Replacement alpha in [0, 1].
 * @returns Updated CSS rgba() string.
 */
function replaceRgbaAlpha(rgba: string, alpha: number): string {
    const parsed = parseRgbaChannels(rgba);

    if (!parsed) {
        return rgba;
    }

    return formatRgba(parsed.r, parsed.g, parsed.b, alpha);
}

/**
 * Linearly interpolate between two CSS rgba() colors at progress in [0, 1].
 * @param fromRgba - Starting CSS rgba() color.
 * @param toRgba - Target CSS rgba() color.
 * @param progress - Interpolation factor in [0, 1].
 * @returns Interpolated CSS rgba() color string.
 */
function interpolateRgba(
    fromRgba: string,
    toRgba: string,
    progress: number
): string {
    const from = parseRgbaChannels(fromRgba);
    const to = parseRgbaChannels(toRgba);

    if (!from || !to) {
        return progress >= 1 ? toRgba : fromRgba;
    }

    return formatRgba(
        from.r + (to.r - from.r) * progress,
        from.g + (to.g - from.g) * progress,
        from.b + (to.b - from.b) * progress,
        from.a + (to.a - from.a) * progress
    );
}

/**
 * Parse an ASS hex alpha literal (&HXX&) into CSS opacity in [0, 1] (00 = 1 opaque, FF = 0 transparent).
 * @param raw - Raw ASS hex alpha literal.
 * @returns Opacity in [0, 1] or null if malformed.
 */
function parseAssAlphaLiteral(raw: string): number | null {
    const match = /^&[Hh]([0-9a-fA-F]{1,2})&?$/.exec(raw.trim());

    if (!match) {
        return null;
    }

    const alphaByte = parseInt(String(match[1]), 16);

    return Number(((255 - alphaByte) / 255).toFixed(4));
}

/**
 * Convert a style-level ASS color literal (&HAABBGGRR, &HBBGGRR&, or SSA decimal) to CSS rgba().
 * @param raw - Raw color token from a Style line.
 * @param fallback - Fallback CSS color string when raw is malformed.
 * @returns CSS rgba(r, g, b, a) string.
 */
function parseAssStyleColor(raw: string, fallback: string): string {
    const trimmed = raw.trim();
    let value: number;

    if (/^&[Hh][0-9a-fA-F]{1,8}&?$/.test(trimmed)) {
        const hex = trimmed.slice(2).replace(/&$/, '');

        value = parseInt(hex, 16) >>> 0;
    } else if (/^-?\d+$/.test(trimmed)) {
        value = Number(trimmed) >>> 0;
    } else {
        return fallback;
    }

    const alphaByte = (value >>> 24) & 0xff;
    const blue = (value >>> 16) & 0xff;
    const green = (value >>> 8) & 0xff;
    const red = value & 0xff;
    const alpha = Number(((255 - alphaByte) / 255).toFixed(4));

    return formatRgba(red, green, blue, alpha);
}

/**
 * Convert an inline ASS color override (&HBBGGRR& or &HAABBGGRR&) to CSS rgba().
 * Preserves existing alpha when 6 or fewer hex digits are supplied.
 * @param raw - Raw inline color literal.
 * @param currentRgba - Active channel CSS rgba() color whose alpha is preserved for RGB-only tags.
 * @returns Updated CSS rgba() string.
 */
function parseInlineAssColor(raw: string, currentRgba: string): string | null {
    const match = /^&[Hh]([0-9a-fA-F]{1,8})&?$/.exec(raw.trim());

    if (!match) {
        return null;
    }

    const hex = String(match[1]);
    const value = parseInt(hex, 16) >>> 0;
    const blue = (value >>> 16) & 0xff;
    const green = (value >>> 8) & 0xff;
    const red = value & 0xff;
    const alpha =
        hex.length > 6
            ? Number(((255 - ((value >>> 24) & 0xff)) / 255).toFixed(4))
            : extractRgbaAlpha(currentRgba);

    return formatRgba(red, green, blue, alpha);
}

/**
 * Parse a finite number from a raw ASS field, returning fallback when invalid.
 * @param raw - Raw string field.
 * @param fallback - Default value used when raw is empty or non-numeric.
 * @returns Parsed number or fallback.
 */
function parseNumberField(raw: string | undefined, fallback: number): number {
    if (raw === undefined) {
        return fallback;
    }

    const trimmed = raw.trim();

    if (!trimmed) {
        return fallback;
    }

    const parsed = Number(trimmed);

    return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * Parse an ASS boolean flag field (0 is false; non-zero numeric values such as -1 or 1 are true).
 * @param raw - Raw string field.
 * @param fallback - Default value when missing or invalid.
 * @returns Parsed boolean flag.
 */
function parseAssFlag(raw: string | undefined, fallback: boolean): boolean {
    if (raw === undefined) {
        return fallback;
    }

    const trimmed = raw.trim();

    if (!trimmed) {
        return fallback;
    }

    const parsed = Number(trimmed);

    return Number.isFinite(parsed) ? parsed !== 0 : fallback;
}

/**
 * Parse an ASS/SSA alignment value into standard numpad alignment 1..9.
 * @param raw - Raw alignment column value.
 * @param legacySsa - Whether the value originates from a legacy [V4 Styles] section.
 * @returns Normalized AssAlignment (defaults to 2).
 */
function parseAlignment(
    raw: string | undefined,
    legacySsa: boolean
): AssAlignment {
    if (raw === undefined) {
        return 2;
    }

    const key = raw.trim();
    const table = legacySsa ? LEGACY_SSA_ALIGNMENT : NUMPAD_ALIGNMENT;

    return table[key] ?? 2;
}

/**
 * Parse an ASS/SSA Format header into a lowercase field-name to column-index map.
 * @param payload - Text following "Format:".
 * @returns Map of normalized field name to column index.
 */
function parseFormatMap(payload: string): Map<string, number> {
    const map = new Map<string, number>();

    for (const [index, column] of payload.split(',').entries()) {
        const name = column.trim().toLowerCase();

        if (name) {
            map.set(name, index);
        }
    }

    return map;
}

/**
 * Split a comma-delimited line into at most maxColumns entries, preserving commas in the final field.
 * @param payload - Delimited payload after the directive colon.
 * @param maxColumns - Maximum number of columns defined by the active Format header.
 * @returns Array of split column values.
 */
function splitWithRemainder(payload: string, maxColumns: number): string[] {
    const fields: string[] = [];
    let start = 0;

    for (let col = 0; col < maxColumns - 1; col += 1) {
        const commaIdx = payload.indexOf(',', start);

        if (commaIdx === -1) {
            break;
        }

        fields.push(payload.slice(start, commaIdx));
        start = commaIdx + 1;
    }

    fields.push(payload.slice(start));

    return fields;
}

/**
 * Resolve a column value by normalized field name using a Format map.
 * @param fields - Parsed row fields.
 * @param format - Active Format column map.
 * @param fieldName - Lowercase ASS column name.
 * @returns Raw field string or undefined when absent.
 */
function getColumn(
    fields: readonly string[],
    format: ReadonlyMap<string, number>,
    fieldName: string
): string | undefined {
    const index = format.get(fieldName);

    return index === undefined ? undefined : fields[index];
}

/**
 * Parse a Style directive line from [V4+ Styles] or [V4 Styles] into a frozen AssStyle.
 * @param payload - Text following "Style:".
 * @param format - Active style Format map.
 * @param legacySsa - Whether the section is legacy [V4 Styles].
 * @returns Frozen AssStyle or null when the style name is missing.
 */
function parseStyleLine(
    payload: string,
    format: ReadonlyMap<string, number>,
    legacySsa: boolean
): AssStyle | null {
    const fields = payload.split(',');
    const name = getColumn(fields, format, 'name')?.trim();

    if (!name) {
        return null;
    }

    const rawFontName = getColumn(fields, format, 'fontname')?.trim() ?? '';
    const fontName =
        rawFontName.length > 0 ? rawFontName : DEFAULT_STYLE.fontName;
    const rawFontSize = parseNumberField(
        getColumn(fields, format, 'fontsize'),
        DEFAULT_STYLE.fontSize
    );
    const fontSize = rawFontSize > 0 ? rawFontSize : DEFAULT_STYLE.fontSize;
    const primaryRaw = getColumn(fields, format, 'primarycolour') ?? '';
    const secondaryRaw = getColumn(fields, format, 'secondarycolour') ?? '';
    const outlineRaw = getColumn(fields, format, 'outlinecolour') ?? '';
    const backRaw = getColumn(fields, format, 'backcolour') ?? '';

    return Object.freeze({
        alignment: parseAlignment(
            getColumn(fields, format, 'alignment'),
            legacySsa
        ),
        angle: parseNumberField(
            getColumn(fields, format, 'angle'),
            DEFAULT_STYLE.angle
        ),
        backColor: parseAssStyleColor(backRaw, DEFAULT_STYLE.backColor),
        bold: parseAssFlag(
            getColumn(fields, format, 'bold'),
            DEFAULT_STYLE.bold
        ),
        borderStyle: parseNumberField(
            getColumn(fields, format, 'borderstyle'),
            DEFAULT_STYLE.borderStyle
        ),
        fontName,
        fontSize,
        italic: parseAssFlag(
            getColumn(fields, format, 'italic'),
            DEFAULT_STYLE.italic
        ),
        marginL: Math.max(
            0,
            parseNumberField(
                getColumn(fields, format, 'marginl'),
                DEFAULT_STYLE.marginL
            )
        ),
        marginR: Math.max(
            0,
            parseNumberField(
                getColumn(fields, format, 'marginr'),
                DEFAULT_STYLE.marginR
            )
        ),
        marginV: Math.max(
            0,
            parseNumberField(
                getColumn(fields, format, 'marginv'),
                DEFAULT_STYLE.marginV
            )
        ),
        name,
        outline: Math.max(
            0,
            parseNumberField(
                getColumn(fields, format, 'outline'),
                DEFAULT_STYLE.outline
            )
        ),
        outlineColor: parseAssStyleColor(
            outlineRaw,
            DEFAULT_STYLE.outlineColor
        ),
        primaryColor: parseAssStyleColor(
            primaryRaw,
            DEFAULT_STYLE.primaryColor
        ),
        scaleX: Math.max(
            0,
            parseNumberField(
                getColumn(fields, format, 'scalex'),
                DEFAULT_STYLE.scaleX
            )
        ),
        scaleY: Math.max(
            0,
            parseNumberField(
                getColumn(fields, format, 'scaley'),
                DEFAULT_STYLE.scaleY
            )
        ),
        secondaryColor: parseAssStyleColor(
            secondaryRaw,
            DEFAULT_STYLE.secondaryColor
        ),
        shadow: Math.max(
            0,
            parseNumberField(
                getColumn(fields, format, 'shadow'),
                DEFAULT_STYLE.shadow
            )
        ),
        spacing: parseNumberField(
            getColumn(fields, format, 'spacing'),
            DEFAULT_STYLE.spacing
        ),
        strikeOut: parseAssFlag(
            getColumn(fields, format, 'strikeout'),
            DEFAULT_STYLE.strikeOut
        ),
        underline: parseAssFlag(
            getColumn(fields, format, 'underline'),
            DEFAULT_STYLE.underline
        )
    });
}

/**
 * Parse an ASS timestamp (H:MM:SS.cc) into seconds.
 * @param raw - Raw timestamp string.
 * @returns Timestamp in seconds, or null if malformed.
 */
function parseAssTimestamp(raw: string | undefined): number | null {
    if (raw === undefined) {
        return null;
    }

    const trimmed = raw.trim();

    if (!/^\d+:\d{1,2}:\d{1,2}\.\d{1,3}$/.test(trimmed)) {
        return null;
    }

    const firstColon = trimmed.indexOf(':');
    const secondColon = trimmed.indexOf(':', firstColon + 1);
    const dot = trimmed.indexOf('.', secondColon + 1);
    const hours = Number(trimmed.slice(0, firstColon));
    const minutes = Number(trimmed.slice(firstColon + 1, secondColon));
    const seconds = Number(trimmed.slice(secondColon + 1, dot));
    const fraction = Number(`0.${trimmed.slice(dot + 1)}`);

    return hours * 3600 + minutes * 60 + seconds + fraction;
}

/**
 * Parse a comma-separated list of finite numbers from inside tag parentheses.
 * @param inner - Substring inside parentheses.
 * @returns Array of finite numbers or null when any token is empty or non-numeric.
 */
function parseNumberList(inner: string): number[] | null {
    const parts = inner.split(',');
    const values: number[] = [];

    for (const part of parts) {
        const trimmed = part.trim();

        if (!trimmed) {
            return null;
        }

        const value = Number(trimmed);

        if (!Number.isFinite(value)) {
            return null;
        }

        values.push(value);
    }

    return values;
}

/**
 * Tokenize an ASS override block (contents inside {...}) while balancing nested parentheses.
 * Keeps nested \t(...) animations intact as a single token so inner modifiers never leak statically.
 * @param tagBlock - Raw override block contents excluding surrounding braces.
 * @returns Array of trimmed tag tokens without leading backslashes.
 */
export function tokenizeAssTags(tagBlock: string): string[] {
    const tokens: string[] = [];
    let current = '';
    let parenDepth = 0;
    let inTag = false;

    for (let index = 0; index < tagBlock.length; index += 1) {
        const ch = tagBlock.charAt(index);

        if (ch === '\\' && parenDepth === 0) {
            if (inTag) {
                const trimmed = current.trim();

                if (trimmed.length > 0) {
                    tokens.push(trimmed);
                }
            }

            inTag = true;
            current = '';
            continue;
        }

        if (!inTag) {
            continue;
        }

        if (ch === '(') {
            parenDepth += 1;
        } else if (ch === ')' && parenDepth > 0) {
            parenDepth -= 1;
        }

        current += ch;
    }

    if (inTag) {
        const trimmed = current.trim();

        if (trimmed.length > 0) {
            tokens.push(trimmed);
        }
    }

    return tokens;
}

/**
 * Parse a \t([t1,t2,[accel,]]\modifiers) override tag into a structured AssTransform.
 * @param inner - Substring inside \t(...).
 * @param state - Current mutable parse state used to preserve RGB alpha on inline color targets.
 * @returns Frozen AssTransform or null when malformed or containing no supported modifiers.
 */
function parseTransformTag(
    inner: string,
    state: MutableTextParseState
): AssTransform | null {
    const backslashIdx = inner.indexOf('\\');

    if (backslashIdx === -1) {
        return null;
    }

    const prefix = inner.slice(0, backslashIdx).trim();
    const modifiersBlock = inner.slice(backslashIdx);
    let t1Ms: number | null = null;
    let t2Ms: number | null = null;
    let accel = 1;

    if (prefix.length > 0) {
        const cleanedPrefix = prefix.endsWith(',')
            ? prefix.slice(0, -1)
            : prefix;
        const numbers = parseNumberList(cleanedPrefix);

        if (!numbers) {
            return null;
        }

        if (numbers.length === 1) {
            accel = Number(numbers[0]);
        } else if (numbers.length === 2) {
            t1Ms = Number(numbers[0]);
            t2Ms = Number(numbers[1]);
        } else if (numbers.length === 3) {
            t1Ms = Number(numbers[0]);
            t2Ms = Number(numbers[1]);
            accel = Number(numbers[2]);
        } else {
            return null;
        }
    }

    if (accel <= 0) {
        return null;
    }

    const modifierTokens = tokenizeAssTags(modifiersBlock);
    const mutableTarget: {
        alpha?: number;
        border?: number;
        fontSize?: number;
        outlineColor?: string;
        primaryAlpha?: number;
        primaryColor?: string;
        rotationZ?: number;
        scaleX?: number;
        scaleY?: number;
        shadow?: number;
    } = {};
    let hasTarget = false;

    for (const token of modifierTokens) {
        if (token.startsWith('alpha')) {
            const parsed = parseAssAlphaLiteral(token.slice(5));

            if (parsed !== null) {
                mutableTarget.alpha = parsed;
                hasTarget = true;
            }
        } else if (token.startsWith('1a')) {
            const parsed = parseAssAlphaLiteral(token.slice(2));

            if (parsed !== null) {
                mutableTarget.primaryAlpha = parsed;
                hasTarget = true;
            }
        } else if (token.startsWith('1c') || token.startsWith('c')) {
            const rawColor = token.startsWith('1c')
                ? token.slice(2)
                : token.slice(1);
            const parsedColor = parseInlineAssColor(
                rawColor,
                state.primaryColor
            );

            if (parsedColor !== null) {
                mutableTarget.primaryColor = parsedColor;
                hasTarget = true;
            }
        } else if (token.startsWith('3c')) {
            const parsedColor = parseInlineAssColor(
                token.slice(2),
                state.outlineColor
            );

            if (parsedColor !== null) {
                mutableTarget.outlineColor = parsedColor;
                hasTarget = true;
            }
        } else if (/^fscx\d+(?:\.\d+)?$/.test(token)) {
            mutableTarget.scaleX = Number(token.slice(4));
            hasTarget = true;
        } else if (/^fscy\d+(?:\.\d+)?$/.test(token)) {
            mutableTarget.scaleY = Number(token.slice(4));
            hasTarget = true;
        } else if (/^fs\d+(?:\.\d+)?$/.test(token)) {
            const size = Number(token.slice(2));

            if (size > 0) {
                mutableTarget.fontSize = size;
                hasTarget = true;
            }
        } else if (/^(?:frz|fr)-?\d+(?:\.\d+)?$/.test(token)) {
            const numPart = token.startsWith('frz')
                ? token.slice(3)
                : token.slice(2);

            mutableTarget.rotationZ = Number(numPart);
            hasTarget = true;
        } else if (/^bord\d+(?:\.\d+)?$/.test(token)) {
            mutableTarget.border = Number(token.slice(4));
            hasTarget = true;
        } else if (/^shad\d+(?:\.\d+)?$/.test(token)) {
            mutableTarget.shadow = Number(token.slice(4));
            hasTarget = true;
        }
    }

    if (!hasTarget) {
        return null;
    }

    return Object.freeze({
        accel,
        t1Ms,
        t2Ms,
        target: Object.freeze(mutableTarget)
    });
}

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
 * Apply a single ASS override tag (without its leading backslash) to the mutable text parse state.
 * @param tag - Override tag token such as "b1", "pos(100,200)", "move(0,0,100,100)", or "t(0,500,\alpha&HFF&)".
 * @param state - Mutable formatting and cue override state.
 * @param style - Base AssStyle for bare resets.
 * @param styles - Document styles map used by \r[StyleName].
 */
function applyOverrideTag(
    tag: string,
    state: MutableTextParseState,
    style: AssStyle,
    styles: Readonly<Record<string, AssStyle>>
): void {
    if (tag.startsWith('t(') && tag.endsWith(')')) {
        const transform = parseTransformTag(tag.slice(2, -1), state);

        if (transform) {
            state.transforms = [...state.transforms, transform];
        }

        return;
    }

    if (tag.startsWith('pos(') && tag.endsWith(')')) {
        const nums = parseNumberList(tag.slice(4, -1));

        if (nums?.length === 2) {
            state.position = Object.freeze({
                x: Number(nums[0]),
                y: Number(nums[1])
            });
            state.move = null;
        }

        return;
    }

    if (tag.startsWith('move(') && tag.endsWith(')')) {
        const nums = parseNumberList(tag.slice(5, -1));

        if (nums && (nums.length === 4 || nums.length === 6)) {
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

        return;
    }

    if (tag.startsWith('fade(') && tag.endsWith(')')) {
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

        return;
    }

    if (tag.startsWith('fad(') && tag.endsWith(')')) {
        const nums = parseNumberList(tag.slice(4, -1));

        if (nums?.length === 2) {
            const inMs = Number(nums[0]);
            const outMs = Number(nums[1]);

            if (inMs >= 0 && outMs >= 0) {
                state.fade = Object.freeze({ inMs, outMs });
                state.complexFade = null;
            }
        }

        return;
    }

    if (
        (tag.startsWith('clip(') || tag.startsWith('iclip(')) &&
        tag.endsWith(')')
    ) {
        const inverse = tag.startsWith('iclip(');
        const inner = tag.slice(inverse ? 6 : 5, -1);
        const nums = parseNumberList(inner);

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

        return;
    }

    if (tag.startsWith('r')) {
        const targetName = tag.slice(1).trim();
        const normalizedName = targetName.startsWith('*')
            ? targetName.slice(1)
            : targetName;
        const targetStyle =
            normalizedName.length > 0
                ? (styles[normalizedName] ?? style)
                : style;

        resetSpanStateToStyle(state, targetStyle);

        return;
    }

    if (tag.length === 3 && tag.startsWith('an')) {
        const mapped = NUMPAD_ALIGNMENT[tag.slice(2)];

        if (mapped !== undefined) {
            state.alignment = mapped;
        }

        return;
    }

    if (tag === 'alpha') {
        state.alpha = 1;

        return;
    }

    if (tag.startsWith('alpha')) {
        const parsed = parseAssAlphaLiteral(tag.slice(5));

        if (parsed !== null) {
            state.alpha = parsed;
        }

        return;
    }

    if (/^a\d+$/.test(tag)) {
        const mapped = LEGACY_SSA_ALIGNMENT[tag.slice(1)];

        if (mapped !== undefined) {
            state.alignment = mapped;
        }

        return;
    }

    if (/^[1-4]a/.test(tag)) {
        const channel = tag.charAt(0);
        const rest = tag.slice(2);
        const isReset = rest.length === 0;
        const parsedAlpha = isReset ? null : parseAssAlphaLiteral(rest);

        if (!isReset && parsedAlpha === null) {
            return;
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

        return;
    }

    if (tag === 'c' || tag === '1c') {
        state.primaryColor = style.primaryColor;

        return;
    }

    if (tag === '2c') {
        state.secondaryColor = style.secondaryColor;

        return;
    }

    if (tag === '3c') {
        state.outlineColor = style.outlineColor;

        return;
    }

    if (tag === '4c') {
        state.backColor = style.backColor;

        return;
    }

    if (tag.startsWith('1c') || tag.startsWith('c')) {
        const colorRaw = tag.startsWith('1c') ? tag.slice(2) : tag.slice(1);
        const parsedColor = parseInlineAssColor(colorRaw, state.primaryColor);

        if (parsedColor !== null) {
            state.primaryColor = parsedColor;
        }

        return;
    }

    if (tag.startsWith('2c')) {
        const parsedColor = parseInlineAssColor(
            tag.slice(2),
            state.secondaryColor
        );

        if (parsedColor !== null) {
            state.secondaryColor = parsedColor;
        }

        return;
    }

    if (tag.startsWith('3c')) {
        const parsedColor = parseInlineAssColor(
            tag.slice(2),
            state.outlineColor
        );

        if (parsedColor !== null) {
            state.outlineColor = parsedColor;
        }

        return;
    }

    if (tag.startsWith('4c')) {
        const parsedColor = parseInlineAssColor(tag.slice(2), state.backColor);

        if (parsedColor !== null) {
            state.backColor = parsedColor;
        }

        return;
    }

    if (tag.startsWith('fn')) {
        const nextFont = tag.slice(2).trim();

        state.fontName = nextFont.length > 0 ? nextFont : style.fontName;

        return;
    }

    if (tag === 'fscx') {
        state.scaleX = style.scaleX;

        return;
    }

    if (/^fscx\d+(?:\.\d+)?$/.test(tag)) {
        state.scaleX = Number(tag.slice(4));

        return;
    }

    if (tag === 'fscy') {
        state.scaleY = style.scaleY;

        return;
    }

    if (/^fscy\d+(?:\.\d+)?$/.test(tag)) {
        state.scaleY = Number(tag.slice(4));

        return;
    }

    if (tag === 'fsp') {
        state.letterSpacing = style.spacing;

        return;
    }

    if (/^fsp-?\d+(?:\.\d+)?$/.test(tag)) {
        state.letterSpacing = Number(tag.slice(3));

        return;
    }

    if (tag === 'fs') {
        state.fontSize = style.fontSize;

        return;
    }

    if (/^fs\d+(?:\.\d+)?$/.test(tag)) {
        const size = Number(tag.slice(2));

        if (size > 0) {
            state.fontSize = size;
        }

        return;
    }

    if (tag === 'frz' || tag === 'fr') {
        state.rotationZ = style.angle;

        return;
    }

    if (/^(?:frz|fr)-?\d+(?:\.\d+)?$/.test(tag)) {
        const numPart = tag.startsWith('frz') ? tag.slice(3) : tag.slice(2);

        state.rotationZ = Number(numPart);

        return;
    }

    if (tag === 'bord') {
        state.border = style.outline;

        return;
    }

    if (/^bord\d+(?:\.\d+)?$/.test(tag)) {
        state.border = Number(tag.slice(4));

        return;
    }

    if (tag === 'shad') {
        state.shadow = style.shadow;

        return;
    }

    if (/^shad\d+(?:\.\d+)?$/.test(tag)) {
        state.shadow = Number(tag.slice(4));

        return;
    }

    if (tag === 'b') {
        state.bold = style.bold;

        return;
    }

    if (/^b\d+$/.test(tag)) {
        state.bold = Number(tag.slice(1)) !== 0;

        return;
    }

    if (tag === 'i') {
        state.italic = style.italic;

        return;
    }

    if (tag === 'i0' || tag === 'i1') {
        state.italic = tag === 'i1';

        return;
    }

    if (tag === 'u') {
        state.underline = style.underline;

        return;
    }

    if (tag === 'u0' || tag === 'u1') {
        state.underline = tag === 'u1';

        return;
    }

    if (tag === 's') {
        state.strikeOut = style.strikeOut;

        return;
    }

    if (tag === 's0' || tag === 's1') {
        state.strikeOut = tag === 's1';

        return;
    }

    const karaokeMatch = /^(kf|ko|K|k)(\d+(?:\.\d+)?)$/.exec(tag);

    if (karaokeMatch) {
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
function parseAssDialogueText(
    rawText: string,
    style: AssStyle,
    styles: Readonly<Record<string, AssStyle>>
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
        const tokens = tokenizeAssTags(tagBlock);

        for (const token of tokens) {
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

/**
 * Resolve a dialogue's named style from the parsed style map, supporting leading "*" aliases.
 * @param styleName - Style name referenced by a Dialogue line.
 * @param styles - Parsed styles map.
 * @returns Matching AssStyle or DEFAULT_STYLE fallback.
 */
function resolveDialogueStyle(
    styleName: string,
    styles: Readonly<Record<string, AssStyle>>
): AssStyle {
    const normalized = styleName.startsWith('*')
        ? styleName.slice(1)
        : styleName;

    return styles[normalized] ?? styles['Default'] ?? DEFAULT_STYLE;
}

/**
 * Build a sorted start-time and prefix-max-end acceleration index for an AssDocument.
 * @param cues - Document cue array.
 * @returns Mutable AssCueIndex cache record.
 */
function buildCueIndex(cues: readonly AssCue[]): AssCueIndex {
    const sortedCues = [...cues].sort(
        (left, right) => left.startSec - right.startSec
    );
    const prefixMaxEnd = new Float64Array(sortedCues.length);
    let maxEnd = Number.NEGATIVE_INFINITY;

    for (const [index, cue] of sortedCues.entries()) {
        if (cue.endSec > maxEnd) {
            maxEnd = cue.endSec;
        }

        prefixMaxEnd[index] = maxEnd;
    }

    return {
        cachedActive: EMPTY_ASS_CUES,
        cachedFromSec: Number.POSITIVE_INFINITY,
        cachedUntilSec: Number.NEGATIVE_INFINITY,
        prefixMaxEnd,
        sortedCues: Object.freeze(sortedCues)
    };
}

/**
 * Retrieve or lazily construct the search index for an AssDocument.
 * @param doc - Parsed or constructed AssDocument.
 * @returns AssCueIndex for O(log N + k) active cue queries.
 */
function getCueIndex(doc: AssDocument): AssCueIndex {
    let index = CUE_INDEX_CACHE.get(doc);

    if (!index) {
        index = buildCueIndex(doc.cues);
        CUE_INDEX_CACHE.set(doc, index);
    }

    return index;
}

/**
 * Parse an ASS/SSA subtitle document string into an immutable AssDocument.
 * @param text - Full ASS/SSA subtitle text content.
 * @returns Frozen AssDocument with resolution, layout settings, styles, and parsed cues.
 */
export function parseAssSubtitles(text: string): AssDocument {
    const normalized = text.startsWith('\uFEFF') ? text.slice(1) : text;
    const lines = normalized.split(/\r\n|\n|\r/);
    let section: AssSection = 'none';
    let playResX = DEFAULT_PLAY_RES_X;
    let playResY = DEFAULT_PLAY_RES_Y;
    let scaledBorderAndShadow = true;
    let wrapStyle: AssWrapStyle = 0;
    let styleFormat = new Map<string, number>();
    let eventsFormat = new Map<string, number>();
    const styles: Record<string, AssStyle> = {};
    const cues: AssCue[] = [];
    let hasAnimatedCues = false;

    for (const rawLine of lines) {
        const line = rawLine.trim();

        if (!line || line.startsWith(';') || line.startsWith('!:')) {
            continue;
        }

        if (line.startsWith('[') && line.endsWith(']')) {
            const header = line.slice(1, -1).trim().toLowerCase();

            if (header === 'script info') {
                section = 'script-info';
            } else if (header === 'v4+ styles') {
                section = 'v4p-styles';
                styleFormat = new Map<string, number>();
            } else if (header === 'v4 styles') {
                section = 'v4-styles';
                styleFormat = new Map<string, number>();
            } else if (header === 'events') {
                section = 'events';
                eventsFormat = new Map<string, number>();
            } else {
                section = 'none';
            }

            continue;
        }

        const colonIdx = line.indexOf(':');

        if (colonIdx === -1) {
            continue;
        }

        const key = line.slice(0, colonIdx).trim().toLowerCase();
        const value = line.slice(colonIdx + 1).trim();

        if (section === 'script-info') {
            if (key === 'playresx') {
                const parsed = parseNumberField(value, playResX);

                if (parsed > 0) {
                    playResX = parsed;
                }
            } else if (key === 'playresy') {
                const parsed = parseNumberField(value, playResY);

                if (parsed > 0) {
                    playResY = parsed;
                }
            } else if (key === 'wrapstyle') {
                const parsedWrap = WRAP_STYLES[value];

                if (parsedWrap !== undefined) {
                    wrapStyle = parsedWrap;
                }
            } else if (key === 'scaledborderandshadow') {
                const lower = value.toLowerCase();

                if (lower === 'yes' || lower === '1') {
                    scaledBorderAndShadow = true;
                } else if (lower === 'no' || lower === '0') {
                    scaledBorderAndShadow = false;
                }
            }

            continue;
        }

        if (section === 'v4p-styles' || section === 'v4-styles') {
            if (key === 'format') {
                styleFormat = parseFormatMap(value);
            } else if (key === 'style' && styleFormat.size > 0) {
                const style = parseStyleLine(
                    value,
                    styleFormat,
                    section === 'v4-styles'
                );

                if (style) {
                    styles[style.name] = style;
                }
            }

            continue;
        }

        if (section === 'events') {
            if (key === 'format') {
                eventsFormat = parseFormatMap(value);
            } else if (key === 'dialogue' && eventsFormat.size > 0) {
                const fields = splitWithRemainder(value, eventsFormat.size);
                const startSec = parseAssTimestamp(
                    getColumn(fields, eventsFormat, 'start')
                );
                const endSec = parseAssTimestamp(
                    getColumn(fields, eventsFormat, 'end')
                );
                const rawText = getColumn(fields, eventsFormat, 'text');

                if (
                    startSec === null ||
                    endSec === null ||
                    endSec <= startSec ||
                    rawText === undefined
                ) {
                    continue;
                }

                const rawStyleName =
                    getColumn(fields, eventsFormat, 'style')?.trim() ?? '';
                const styleName =
                    rawStyleName.length > 0 ? rawStyleName : 'Default';
                const style = resolveDialogueStyle(styleName, styles);
                const parsedText = parseAssDialogueText(rawText, style, styles);

                if (parsedText.spans.length === 0) {
                    continue;
                }

                if (parsedText.hasAnimation) {
                    hasAnimatedCues = true;
                }

                const layer = Math.trunc(
                    parseNumberField(
                        getColumn(fields, eventsFormat, 'layer'),
                        0
                    )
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

                cues.push(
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
        }
    }

    return Object.freeze({
        cues: Object.freeze(cues),
        hasAnimatedCues,
        playResX,
        playResY,
        scaledBorderAndShadow,
        styles: Object.freeze(styles),
        wrapStyle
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

    if (cue.complexFade) {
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

    if (!cue.fade) {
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
    if (cue.move) {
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
    let alpha = span.alpha;
    let border = span.border;
    let fontSize = span.fontSize;
    let outlineColor = span.outlineColor;
    let primaryColor = span.primaryColor;
    let rotationZ = span.rotationZ;
    let scaleX = span.scaleX;
    let scaleY = span.scaleY;
    let shadow = span.shadow;

    for (const transform of span.transforms) {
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

        if (target.alpha !== undefined) {
            alpha += (target.alpha - alpha) * progress;
        }

        if (target.border !== undefined) {
            border += (target.border - border) * progress;
        }

        if (target.fontSize !== undefined) {
            fontSize += (target.fontSize - fontSize) * progress;
        }

        if (target.outlineColor !== undefined) {
            outlineColor = interpolateRgba(
                outlineColor,
                target.outlineColor,
                progress
            );
        }

        if (target.primaryColor !== undefined) {
            primaryColor = interpolateRgba(
                primaryColor,
                target.primaryColor,
                progress
            );
        }

        if (target.primaryAlpha !== undefined) {
            const currentAlpha = extractRgbaAlpha(primaryColor);

            primaryColor = replaceRgbaAlpha(
                primaryColor,
                currentAlpha + (target.primaryAlpha - currentAlpha) * progress
            );
        }

        if (target.rotationZ !== undefined) {
            rotationZ += (target.rotationZ - rotationZ) * progress;
        }

        if (target.scaleX !== undefined) {
            scaleX += (target.scaleX - scaleX) * progress;
        }

        if (target.scaleY !== undefined) {
            scaleY += (target.scaleY - scaleY) * progress;
        }

        if (target.shadow !== undefined) {
            shadow += (target.shadow - shadow) * progress;
        }
    }

    let karaokeProgress: number | null = null;
    let karaokeMode: AssKaraokeMode | null = null;

    if (span.karaoke) {
        karaokeMode = span.karaoke.mode;

        if (elapsedMs < span.karaoke.startMs) {
            karaokeProgress = 0;
        } else if (
            span.karaoke.durationMs <= 0 ||
            elapsedMs >= span.karaoke.startMs + span.karaoke.durationMs ||
            span.karaoke.mode !== 'kf'
        ) {
            karaokeProgress = 1;
        } else {
            karaokeProgress =
                (elapsedMs - span.karaoke.startMs) / span.karaoke.durationMs;
        }
    }

    return {
        alpha,
        backColor: span.backColor,
        bold: span.bold,
        border,
        fontName: span.fontName,
        fontSize,
        italic: span.italic,
        karaokeMode,
        karaokeProgress,
        letterSpacing: span.letterSpacing,
        outlineColor,
        primaryColor,
        rotationZ,
        scaleX,
        scaleY,
        secondaryColor: span.secondaryColor,
        shadow,
        strikeOut: span.strikeOut,
        text: span.text,
        underline: span.underline
    };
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

    const index = getCueIndex(doc);

    if (timeSec >= index.cachedFromSec && timeSec < index.cachedUntilSec) {
        return index.cachedActive;
    }

    const { prefixMaxEnd, sortedCues } = index;
    let low = 0;
    let high = sortedCues.length - 1;
    let upperBound = -1;

    while (low <= high) {
        const mid = (low + high) >>> 1;
        const entry = sortedCues[mid];

        if (entry && entry.startSec <= timeSec) {
            upperBound = mid;
            low = mid + 1;
        } else {
            high = mid - 1;
        }
    }

    const nextCue = sortedCues[upperBound + 1];
    let validUntilSec = nextCue ? nextCue.startSec : Number.POSITIVE_INFINITY;

    if (upperBound < 0) {
        index.cachedActive = EMPTY_ASS_CUES;
        index.cachedFromSec = timeSec;
        index.cachedUntilSec = validUntilSec;

        return EMPTY_ASS_CUES;
    }

    const active: AssCue[] = [];

    for (let cursor = upperBound; cursor >= 0; cursor -= 1) {
        const maxEndAtCursor = Number(prefixMaxEnd[cursor]);

        if (maxEndAtCursor <= timeSec) {
            break;
        }

        const candidate = sortedCues[cursor];

        if (candidate && candidate.endSec > timeSec) {
            active.push(candidate);

            if (candidate.endSec < validUntilSec) {
                validUntilSec = candidate.endSec;
            }
        }
    }

    let result: readonly AssCue[];

    if (active.length === 0) {
        result = EMPTY_ASS_CUES;
    } else {
        active.reverse();
        active.sort((left, right) => left.layer - right.layer);
        result = Object.freeze(active);
    }

    index.cachedActive = result;
    index.cachedFromSec = timeSec;
    index.cachedUntilSec = validUntilSec;

    return result;
}
