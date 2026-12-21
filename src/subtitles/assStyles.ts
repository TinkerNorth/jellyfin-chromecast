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
    readonly styles: ReadonlyMap<string, AssStyle>;
    readonly wrapStyle: AssWrapStyle;
}

interface RgbaChannels {
    readonly a: number;
    readonly b: number;
    readonly g: number;
    readonly r: number;
}

export const DEFAULT_STYLE: AssStyle = Object.freeze({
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

export const NUMPAD_ALIGNMENT_MAP: ReadonlyMap<string, AssAlignment> = new Map<
    string,
    AssAlignment
>([
    ['1', 1],
    ['2', 2],
    ['3', 3],
    ['4', 4],
    ['5', 5],
    ['6', 6],
    ['7', 7],
    ['8', 8],
    ['9', 9]
]);

export const LEGACY_SSA_ALIGNMENT_MAP: ReadonlyMap<string, AssAlignment> =
    new Map<string, AssAlignment>([
        ['1', 1],
        ['2', 2],
        ['3', 3],
        ['5', 7],
        ['6', 8],
        ['7', 9],
        ['9', 4],
        ['10', 5],
        ['11', 6]
    ]);

export const WRAP_STYLE_MAP: ReadonlyMap<string, AssWrapStyle> = new Map<
    string,
    AssWrapStyle
>([
    ['0', 0],
    ['1', 1],
    ['2', 2],
    ['3', 3]
]);

const RGBA_PATTERN = /^rgba\((\d+),\s*(\d+),\s*(\d+),\s*([0-9.]+)\)$/;

/**
 * Clamp a number into the closed interval [min, max].
 * @param value - Value to clamp.
 * @param min - Minimum allowed value.
 * @param max - Maximum allowed value.
 * @returns Clamped numeric value.
 */
export function clamp(value: number, min: number, max: number): number {
    return Math.max(min, Math.min(max, value));
}

/**
 * Parse a normalized CSS rgba(r, g, b, a) string produced by this parser into numeric channels.
 * @param rgba - CSS rgba() string.
 * @returns Parsed RgbaChannels or null when malformed.
 */
function parseRgbaChannels(rgba: string): RgbaChannels | null {
    const match = RGBA_PATTERN.exec(rgba);

    if (match === null) {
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
export function extractRgbaAlpha(rgba: string): number {
    const parsed = parseRgbaChannels(rgba);

    return parsed !== null ? parsed.a : 1;
}

/**
 * Replace only the alpha component of an existing CSS rgba() string while preserving RGB.
 * @param rgba - Existing CSS rgba() string.
 * @param alpha - Replacement alpha in [0, 1].
 * @returns Updated CSS rgba() string.
 */
export function replaceRgbaAlpha(rgba: string, alpha: number): string {
    const parsed = parseRgbaChannels(rgba);

    if (parsed === null) {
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
export function interpolateRgba(
    fromRgba: string,
    toRgba: string,
    progress: number
): string {
    const from = parseRgbaChannels(fromRgba);
    const to = parseRgbaChannels(toRgba);

    if (from === null || to === null) {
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
export function parseAssAlphaLiteral(raw: string): number | null {
    const match = /^&[Hh]([0-9a-fA-F]{1,2})&?$/.exec(raw.trim());

    if (match === null) {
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
export function parseAssStyleColor(raw: string, fallback: string): string {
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
 * @returns Updated CSS rgba() string or null when malformed.
 */
export function parseInlineAssColor(
    raw: string,
    currentRgba: string
): string | null {
    const match = /^&[Hh]([0-9a-fA-F]{1,8})&?$/.exec(raw.trim());

    if (match === null) {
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
export function parseNumberField(
    raw: string | undefined,
    fallback: number
): number {
    if (raw === undefined) {
        return fallback;
    }

    const trimmed = raw.trim();

    if (trimmed.length === 0) {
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
export function parseAssFlag(
    raw: string | undefined,
    fallback: boolean
): boolean {
    if (raw === undefined) {
        return fallback;
    }

    const trimmed = raw.trim();

    if (trimmed.length === 0) {
        return fallback;
    }

    const parsed = Number(trimmed);

    return Number.isFinite(parsed) ? parsed !== 0 : fallback;
}

/**
 * Parse an ASS/SSA alignment value into standard numpad alignment 1..9 without prototype lookups.
 * @param raw - Raw alignment column value.
 * @param legacySsa - Whether the value originates from a legacy [V4 Styles] section.
 * @returns Normalized AssAlignment (defaults to 2).
 */
export function parseAlignment(
    raw: string | undefined,
    legacySsa: boolean
): AssAlignment {
    if (raw === undefined) {
        return 2;
    }

    const key = raw.trim();
    const table = legacySsa ? LEGACY_SSA_ALIGNMENT_MAP : NUMPAD_ALIGNMENT_MAP;

    return table.get(key) ?? 2;
}

/**
 * Parse an ASS/SSA Format header into a lowercase field-name to column-index map.
 * @param payload - Text following "Format:".
 * @returns Map of normalized field name to column index.
 */
export function parseFormatMap(payload: string): Map<string, number> {
    const map = new Map<string, number>();

    for (const [index, column] of payload.split(',').entries()) {
        const name = column.trim().toLowerCase();

        if (name.length > 0) {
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
export function splitWithRemainder(
    payload: string,
    maxColumns: number
): string[] {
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
export function getColumn(
    fields: readonly string[],
    format: ReadonlyMap<string, number>,
    fieldName: string
): string | undefined {
    const index = format.get(fieldName);

    return index === undefined ? undefined : fields[index];
}

/**
 * Parse a non-negative numeric style column with fallback clamping.
 * @param fields - Split style row columns.
 * @param format - Active Format column map.
 * @param fieldName - Lowercase ASS column name.
 * @param fallback - Default value when absent or invalid.
 * @returns Clamped non-negative numeric field value.
 */
function parseNonNegativeColumn(
    fields: readonly string[],
    format: ReadonlyMap<string, number>,
    fieldName: string,
    fallback: number
): number {
    return Math.max(
        0,
        parseNumberField(getColumn(fields, format, fieldName), fallback)
    );
}

/**
 * Parse the four RGBA color columns of an ASS Style line.
 * @param fields - Split style row columns.
 * @param format - Active Format column map.
 * @returns Normalized CSS rgba() colors for primary, secondary, outline, and back channels.
 */
function parseStyleColors(
    fields: readonly string[],
    format: ReadonlyMap<string, number>
): Readonly<{
    backColor: string;
    outlineColor: string;
    primaryColor: string;
    secondaryColor: string;
}> {
    return {
        backColor: parseAssStyleColor(
            getColumn(fields, format, 'backcolour') ?? '',
            DEFAULT_STYLE.backColor
        ),
        outlineColor: parseAssStyleColor(
            getColumn(fields, format, 'outlinecolour') ?? '',
            DEFAULT_STYLE.outlineColor
        ),
        primaryColor: parseAssStyleColor(
            getColumn(fields, format, 'primarycolour') ?? '',
            DEFAULT_STYLE.primaryColor
        ),
        secondaryColor: parseAssStyleColor(
            getColumn(fields, format, 'secondarycolour') ?? '',
            DEFAULT_STYLE.secondaryColor
        )
    };
}

/**
 * Parse the four boolean text-decoration flags of an ASS Style line.
 * @param fields - Split style row columns.
 * @param format - Active Format column map.
 * @returns Parsed bold, italic, strikeOut, and underline flags.
 */
function parseStyleFlags(
    fields: readonly string[],
    format: ReadonlyMap<string, number>
): Readonly<{
    bold: boolean;
    italic: boolean;
    strikeOut: boolean;
    underline: boolean;
}> {
    return {
        bold: parseAssFlag(
            getColumn(fields, format, 'bold'),
            DEFAULT_STYLE.bold
        ),
        italic: parseAssFlag(
            getColumn(fields, format, 'italic'),
            DEFAULT_STYLE.italic
        ),
        strikeOut: parseAssFlag(
            getColumn(fields, format, 'strikeout'),
            DEFAULT_STYLE.strikeOut
        ),
        underline: parseAssFlag(
            getColumn(fields, format, 'underline'),
            DEFAULT_STYLE.underline
        )
    };
}

/**
 * Parse a Style directive line from [V4+ Styles] or [V4 Styles] into a frozen AssStyle.
 * @param payload - Text following "Style:".
 * @param format - Active style Format map.
 * @param legacySsa - Whether the section is legacy [V4 Styles].
 * @returns Frozen AssStyle or null when the style name is missing.
 */
export function parseStyleLine(
    payload: string,
    format: ReadonlyMap<string, number>,
    legacySsa: boolean
): AssStyle | null {
    const fields = payload.split(',');
    const name = getColumn(fields, format, 'name')?.trim() ?? '';

    if (name.length === 0) {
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
    const colors = parseStyleColors(fields, format);
    const flags = parseStyleFlags(fields, format);

    return Object.freeze({
        alignment: parseAlignment(
            getColumn(fields, format, 'alignment'),
            legacySsa
        ),
        angle: parseNumberField(
            getColumn(fields, format, 'angle'),
            DEFAULT_STYLE.angle
        ),
        backColor: colors.backColor,
        bold: flags.bold,
        borderStyle: parseNumberField(
            getColumn(fields, format, 'borderstyle'),
            DEFAULT_STYLE.borderStyle
        ),
        fontName,
        fontSize,
        italic: flags.italic,
        marginL: parseNonNegativeColumn(
            fields,
            format,
            'marginl',
            DEFAULT_STYLE.marginL
        ),
        marginR: parseNonNegativeColumn(
            fields,
            format,
            'marginr',
            DEFAULT_STYLE.marginR
        ),
        marginV: parseNonNegativeColumn(
            fields,
            format,
            'marginv',
            DEFAULT_STYLE.marginV
        ),
        name,
        outline: parseNonNegativeColumn(
            fields,
            format,
            'outline',
            DEFAULT_STYLE.outline
        ),
        outlineColor: colors.outlineColor,
        primaryColor: colors.primaryColor,
        scaleX: parseNonNegativeColumn(
            fields,
            format,
            'scalex',
            DEFAULT_STYLE.scaleX
        ),
        scaleY: parseNonNegativeColumn(
            fields,
            format,
            'scaley',
            DEFAULT_STYLE.scaleY
        ),
        secondaryColor: colors.secondaryColor,
        shadow: parseNonNegativeColumn(
            fields,
            format,
            'shadow',
            DEFAULT_STYLE.shadow
        ),
        spacing: parseNumberField(
            getColumn(fields, format, 'spacing'),
            DEFAULT_STYLE.spacing
        ),
        strikeOut: flags.strikeOut,
        underline: flags.underline
    });
}

/**
 * Parse an ASS timestamp (H:MM:SS.cc) into seconds, rejecting minutes >= 60 or seconds >= 60.
 * @param raw - Raw timestamp string.
 * @returns Timestamp in seconds, or null if malformed.
 */
export function parseAssTimestamp(raw: string | undefined): number | null {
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

    if (minutes >= 60 || seconds >= 60) {
        return null;
    }

    const fraction = Number(`0.${trimmed.slice(dot + 1)}`);

    return hours * 3600 + minutes * 60 + seconds + fraction;
}

/**
 * Parse a comma-separated list of finite numbers from inside tag parentheses.
 * @param inner - Substring inside parentheses.
 * @returns Array of finite numbers or null when any token is empty or non-numeric.
 */
export function parseNumberList(inner: string): number[] | null {
    const parts = inner.split(',');
    const values: number[] = [];

    for (const part of parts) {
        const trimmed = part.trim();

        if (trimmed.length === 0) {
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
