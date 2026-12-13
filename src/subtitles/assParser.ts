export type AssAlignment = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

export interface AssStyle {
    readonly alignment: AssAlignment;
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
    readonly shadow: number;
    readonly strikeOut: boolean;
    readonly underline: boolean;
}

export interface AssPosition {
    readonly x: number;
    readonly y: number;
}

export interface AssFade {
    readonly inMs: number;
    readonly outMs: number;
}

export interface AssSpan {
    readonly alpha: number;
    readonly bold: boolean;
    readonly fontSize: number;
    readonly italic: boolean;
    readonly outlineColor: string;
    readonly primaryColor: string;
    readonly strikeOut: boolean;
    readonly text: string;
    readonly underline: boolean;
}

export interface AssCue {
    readonly alignment: AssAlignment;
    readonly backColor: string;
    readonly borderStyle: number;
    readonly endSec: number;
    readonly fade: AssFade | null;
    readonly fontName: string;
    readonly layer: number;
    readonly marginL: number;
    readonly marginR: number;
    readonly marginV: number;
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
    readonly playResX: number;
    readonly playResY: number;
    readonly styles: Readonly<Record<string, AssStyle>>;
}

interface MutableTextParseState {
    alignment: AssAlignment;
    alpha: number;
    bold: boolean;
    drawingMode: boolean;
    fade: AssFade | null;
    fontSize: number;
    italic: boolean;
    outlineColor: string;
    position: AssPosition | null;
    primaryColor: string;
    strikeOut: boolean;
    underline: boolean;
}

interface ParsedAssText {
    readonly alignment: AssAlignment;
    readonly fade: AssFade | null;
    readonly position: AssPosition | null;
    readonly spans: readonly AssSpan[];
    readonly text: string;
}

type AssSection =
    'events' | 'none' | 'script-info' | 'v4-styles' | 'v4p-styles';

const DEFAULT_PLAY_RES_X = 384;
const DEFAULT_PLAY_RES_Y = 288;

const DEFAULT_STYLE: AssStyle = Object.freeze({
    alignment: 2,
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
    shadow: 2,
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

/**
 * Convert an ASS color literal (&HAABBGGRR, &HBBGGRR&, or SSA decimal) to CSS rgba().
 * @param raw - Raw color token from style or inline override tag.
 * @param fallback - Fallback CSS color string when raw is malformed.
 * @returns CSS rgba(r, g, b, a) string.
 */
function parseAssColor(raw: string, fallback: string): string {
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

    return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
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
    const outlineRaw = getColumn(fields, format, 'outlinecolour') ?? '';
    const backRaw = getColumn(fields, format, 'backcolour') ?? '';

    return Object.freeze({
        alignment: parseAlignment(
            getColumn(fields, format, 'alignment'),
            legacySsa
        ),
        backColor: parseAssColor(backRaw, DEFAULT_STYLE.backColor),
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
        outlineColor: parseAssColor(outlineRaw, DEFAULT_STYLE.outlineColor),
        primaryColor: parseAssColor(primaryRaw, DEFAULT_STYLE.primaryColor),
        shadow: Math.max(
            0,
            parseNumberField(
                getColumn(fields, format, 'shadow'),
                DEFAULT_STYLE.shadow
            )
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
 * Parse a comma-separated pair of finite numbers inside tag parentheses such as pos(x,y) or fad(in,out).
 * @param inner - Substring inside parentheses.
 * @returns Numeric pair tuple or null when malformed.
 */
function parseNumberPair(inner: string): readonly [number, number] | null {
    const commaIdx = inner.indexOf(',');

    if (commaIdx === -1) {
        return null;
    }

    const firstText = inner.slice(0, commaIdx).trim();
    const secondText = inner.slice(commaIdx + 1).trim();

    if (!firstText || !secondText) {
        return null;
    }

    const first = Number(firstText);
    const second = Number(secondText);

    if (!Number.isFinite(first) || !Number.isFinite(second)) {
        return null;
    }

    return [first, second];
}

/**
 * Apply a single ASS override tag (without its leading backslash) to the mutable text parse state.
 * @param tag - Override tag token such as "b1", "pos(100,200)", or "c&H00FF00&".
 * @param state - Mutable formatting and cue override state.
 * @param style - Base AssStyle for fallback values.
 */
function applyOverrideTag(
    tag: string,
    state: MutableTextParseState,
    style: AssStyle
): void {
    if (tag.startsWith('pos(') && tag.endsWith(')')) {
        const pair = parseNumberPair(tag.slice(4, -1));

        if (pair) {
            state.position = Object.freeze({ x: pair[0], y: pair[1] });
        }

        return;
    }

    if (tag.startsWith('fad(') && tag.endsWith(')')) {
        const pair = parseNumberPair(tag.slice(4, -1));

        if (pair && pair[0] >= 0 && pair[1] >= 0) {
            state.fade = Object.freeze({ inMs: pair[0], outMs: pair[1] });
        }

        return;
    }

    if (tag.length === 3 && tag.startsWith('an')) {
        const mapped = NUMPAD_ALIGNMENT[tag.slice(2)];

        if (mapped !== undefined) {
            state.alignment = mapped;
        }

        return;
    }

    if (/^alpha&[Hh][0-9a-fA-F]{1,2}&?$/.test(tag)) {
        const hex = tag.slice(7).replace(/&$/, '');
        const alphaByte = parseInt(hex, 16);

        state.alpha = Number(((255 - alphaByte) / 255).toFixed(4));

        return;
    }

    if (/^1?c&[Hh][0-9a-fA-F]{1,8}&?$/.test(tag)) {
        const colorRaw = tag.startsWith('1c') ? tag.slice(2) : tag.slice(1);

        state.primaryColor = parseAssColor(colorRaw, style.primaryColor);

        return;
    }

    if (/^3c&[Hh][0-9a-fA-F]{1,8}&?$/.test(tag)) {
        state.outlineColor = parseAssColor(tag.slice(2), style.outlineColor);

        return;
    }

    if (/^fs\d+(?:\.\d+)?$/.test(tag)) {
        const size = Number(tag.slice(2));

        if (size > 0) {
            state.fontSize = size;
        }

        return;
    }

    if (/^b\d+$/.test(tag)) {
        state.bold = Number(tag.slice(1)) !== 0;

        return;
    }

    if (tag === 'i0' || tag === 'i1') {
        state.italic = tag === 'i1';

        return;
    }

    if (tag === 'u0' || tag === 'u1') {
        state.underline = tag === 'u1';

        return;
    }

    if (tag === 's0' || tag === 's1') {
        state.strikeOut = tag === 's1';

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
 * Parse a dialogue Text field containing inline {...} override tags and \N/\n/\h escapes.
 * @param rawText - Raw ASS dialogue text field.
 * @param style - Base AssStyle for initial formatting state.
 * @returns Parsed overrides, styled spans, and concatenated plain text.
 */
function parseAssDialogueText(rawText: string, style: AssStyle): ParsedAssText {
    const state: MutableTextParseState = {
        alignment: style.alignment,
        alpha: 1,
        bold: style.bold,
        drawingMode: false,
        fade: null,
        fontSize: style.fontSize,
        italic: style.italic,
        outlineColor: style.outlineColor,
        position: null,
        primaryColor: style.primaryColor,
        strikeOut: style.strikeOut,
        underline: style.underline
    };
    const spans: AssSpan[] = [];
    const plainChunks: string[] = [];
    let cursor = 0;

    while (cursor < rawText.length) {
        const openBrace = rawText.indexOf('{', cursor);
        const textEnd = openBrace === -1 ? rawText.length : openBrace;

        if (textEnd > cursor && !state.drawingMode) {
            const expanded = expandAssEscapes(rawText.slice(cursor, textEnd));

            spans.push(
                Object.freeze({
                    alpha: state.alpha,
                    bold: state.bold,
                    fontSize: state.fontSize,
                    italic: state.italic,
                    outlineColor: state.outlineColor,
                    primaryColor: state.primaryColor,
                    strikeOut: state.strikeOut,
                    text: expanded,
                    underline: state.underline
                })
            );
            plainChunks.push(expanded);
        }

        if (openBrace === -1) {
            break;
        }

        const closeBrace = rawText.indexOf('}', openBrace + 1);

        if (closeBrace === -1) {
            break;
        }

        const tagBlock = rawText.slice(openBrace + 1, closeBrace);
        const matches = tagBlock.match(/\\[^\\()]+(?:\([^)]*\))?/g);

        if (matches) {
            for (const rawTag of matches) {
                applyOverrideTag(rawTag.slice(1).trim(), state, style);
            }
        }

        cursor = closeBrace + 1;
    }

    return {
        alignment: state.alignment,
        fade: state.fade,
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
 * Parse an ASS/SSA subtitle document string into an immutable AssDocument.
 * @param text - Full ASS/SSA subtitle text content.
 * @returns Frozen AssDocument with resolution, styles, and parsed cues.
 */
export function parseAssSubtitles(text: string): AssDocument {
    const normalized = text.startsWith('\uFEFF') ? text.slice(1) : text;
    const lines = normalized.split(/\r\n|\n|\r/);
    let section: AssSection = 'none';
    let playResX = DEFAULT_PLAY_RES_X;
    let playResY = DEFAULT_PLAY_RES_Y;
    let styleFormat = new Map<string, number>();
    let eventsFormat = new Map<string, number>();
    const styles: Record<string, AssStyle> = {};
    const cues: AssCue[] = [];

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
                const parsedText = parseAssDialogueText(rawText, style);

                if (parsedText.spans.length === 0) {
                    continue;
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
                        endSec,
                        fade: parsedText.fade,
                        fontName: style.fontName,
                        layer,
                        marginL: rawMarginL > 0 ? rawMarginL : style.marginL,
                        marginR: rawMarginR > 0 ? rawMarginR : style.marginR,
                        marginV: rawMarginV > 0 ? rawMarginV : style.marginV,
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
        playResX,
        playResY,
        styles: Object.freeze(styles)
    });
}

/**
 * Find all active ASS cues at the given playback timestamp, sorted by layer ascending.
 * @param doc - Parsed AssDocument.
 * @param timeSec - Current playback position in seconds.
 * @returns Frozen array of active AssCue records sorted by layer ascending.
 */
export function findActiveAssCues(
    doc: AssDocument,
    timeSec: number
): readonly AssCue[] {
    if (!Number.isFinite(timeSec) || doc.cues.length === 0) {
        return Object.freeze([]);
    }

    const active = doc.cues.filter(
        (cue) => cue.startSec <= timeSec && timeSec < cue.endSec
    );

    active.sort((left, right) => left.layer - right.layer);

    return Object.freeze(active);
}
