import {
    createTimedCueIndex,
    queryTimedCueIndex,
    type TimedCueIndex
} from './cueIndex';

export type VttTextRun = Readonly<{
    bold: boolean;
    italic: boolean;
    text: string;
    underline: boolean;
}>;

export type VttCue = Readonly<{
    align: 'center' | 'left' | 'right';
    endSec: number;
    linePct: number | null;
    lines: readonly (readonly VttTextRun[])[];
    startSec: number;
}>;

export type ParsedVttDocument = Readonly<{
    cues: readonly VttCue[];
}>;

type VttAlign = VttCue['align'];

interface MutableInlineState {
    boldDepth: number;
    italicDepth: number;
    underlineDepth: number;
}

interface MutableTextRun {
    bold: boolean;
    italic: boolean;
    text: string;
    underline: boolean;
}

interface ParsedCueSettings {
    readonly align: VttAlign;
    readonly linePct: number | null;
}

interface ParsedTimingHeader {
    readonly endSec: number;
    readonly settings: ParsedCueSettings;
    readonly startSec: number;
    readonly timingIndex: number;
}

const TIMESTAMP_PATTERN = /^(?:(\d+):)?(\d{2}):(\d{2})[.,](\d{1,3})$/;
const SKIP_BLOCK_PATTERN = /^(?:WEBVTT|NOTE|STYLE|REGION)(?:$|[ \t])/i;
const LINE_PCT_PATTERN = /^(-?\d+(?:\.\d+)?)%(?:,.*)?$/;
const VTT_OPEN_TAG_PATTERN = /^(b|i|u|c|v|lang|ruby|rt)(?:$|[.\s][^<]*)$/i;
const VTT_CLOSE_TAG_PATTERN = /^\/(b|i|u|c|v|lang|ruby|rt)$/i;
const VTT_ENTITY_PATTERN = /&(?:#(\d+)|#[xX]([0-9a-fA-F]+)|([a-zA-Z]+));/g;

const EMPTY_VTT_CUES: readonly VttCue[] = Object.freeze([]);
const VTT_CUE_INDEX_CACHE = new WeakMap<
    ParsedVttDocument,
    TimedCueIndex<VttCue>
>();

const VTT_ENTITIES: ReadonlyMap<string, string> = new Map<string, string>([
    ['amp', '&'],
    ['apos', "'"],
    ['gt', '>'],
    ['lrm', '\u200E'],
    ['lt', '<'],
    ['nbsp', '\u00A0'],
    ['quot', '"'],
    ['rlm', '\u200F']
]);

const ALIGN_MAP: ReadonlyMap<string, VttAlign> = new Map<string, VttAlign>([
    ['center', 'center'],
    ['end', 'right'],
    ['left', 'left'],
    ['middle', 'center'],
    ['right', 'right'],
    ['start', 'left']
]);

/**
 * Decode a decimal or hexadecimal Unicode character reference safely without producing lone surrogates.
 * @param digits - Raw digit sequence inside the numeric HTML entity.
 * @param radix - Numeric base (10 for decimal, 16 for hexadecimal).
 * @param fallback - Original entity text returned when the code point is invalid.
 * @returns Decoded character or fallback string.
 */
function decodeNumericCodePoint(
    digits: string,
    radix: number,
    fallback: string
): string {
    const codePoint = parseInt(digits, radix);

    if (
        codePoint <= 0 ||
        codePoint > 0x10ffff ||
        (codePoint >= 0xd800 && codePoint <= 0xdfff)
    ) {
        return fallback;
    }

    return String.fromCodePoint(codePoint);
}

/**
 * Decode standard WebVTT named and numeric HTML entities in a single pass without DOM parsing.
 * @param text - Raw cue text fragment.
 * @returns Text with supported VTT/HTML entities decoded once.
 */
function decodeVttEntities(text: string): string {
    return text.replace(
        VTT_ENTITY_PATTERN,
        (
            fullMatch,
            decDigits: string | undefined,
            hexDigits: string | undefined,
            named: string | undefined
        ): string => {
            if (decDigits !== undefined) {
                return decodeNumericCodePoint(decDigits, 10, fullMatch);
            }

            if (hexDigits !== undefined) {
                return decodeNumericCodePoint(hexDigits, 16, fullMatch);
            }

            return VTT_ENTITIES.get(String(named).toLowerCase()) ?? fullMatch;
        }
    );
}

/**
 * Parse a WebVTT or SRT cue timestamp token into seconds.
 * Supports HH:MM:SS.mmm, MM:SS.mmm, and SRT comma decimal separators.
 * @param token - Raw timestamp token string.
 * @returns Timestamp in seconds, or null when malformed.
 */
export function parseVttTimestamp(token: string): number | null {
    const match = TIMESTAMP_PATTERN.exec(token.trim());

    if (match === null) {
        return null;
    }

    const hours = match[1] !== undefined ? Number(match[1]) : 0;
    const minutes = Number(match[2]);
    const seconds = Number(match[3]);

    if (minutes >= 60 || seconds >= 60) {
        return null;
    }

    const fraction = Number(`0.${String(match[4])}`);

    return hours * 3600 + minutes * 60 + seconds + fraction;
}

/**
 * Parse optional WebVTT cue settings tokens (align and percentage line position).
 * @param tokens - Whitespace-delimited setting tokens following the cue end timestamp.
 * @returns ParsedCueSettings with normalized align and clamped linePct.
 */
function parseCueSettings(tokens: readonly string[]): ParsedCueSettings {
    let align: VttAlign = 'center';
    let linePct: number | null = null;

    for (const token of tokens) {
        const colonIdx = token.indexOf(':');

        if (colonIdx === -1) {
            continue;
        }

        const key = token.slice(0, colonIdx).toLowerCase();
        const value = token.slice(colonIdx + 1);

        if (key === 'align') {
            const mapped = ALIGN_MAP.get(value.toLowerCase());

            if (mapped !== undefined) {
                align = mapped;
            }
        } else if (key === 'line') {
            const pctMatch = LINE_PCT_PATTERN.exec(value);

            if (pctMatch !== null) {
                const rawPct = Number(pctMatch[1]);

                linePct = Math.max(5, Math.min(95, rawPct));
            }
        }
    }

    return { align, linePct };
}

/**
 * Append a decoded text fragment to the active run list, merging adjacent runs with identical formatting.
 * @param runs - Mutable list of text runs for the current cue line.
 * @param rawText - Unescaped raw text segment.
 * @param state - Active inline bold/italic/underline nesting state.
 */
function appendTextRun(
    runs: MutableTextRun[],
    rawText: string,
    state: MutableInlineState
): void {
    const text = decodeVttEntities(rawText);
    const bold = state.boldDepth > 0;
    const italic = state.italicDepth > 0;
    const underline = state.underlineDepth > 0;
    const previous = runs[runs.length - 1];

    if (
        previous?.bold === bold &&
        previous.italic === italic &&
        previous.underline === underline
    ) {
        previous.text += text;

        return;
    }

    runs.push({ bold, italic, text, underline });
}

/**
 * Adjust inline bold, italic, or underline nesting depth for a recognized WebVTT formatting tag.
 * @param tagName - Lowercase tag name.
 * @param isClosing - Whether the tag is a closing tag.
 * @param state - Mutable inline formatting nesting state.
 */
function updateInlineStyleDepth(
    tagName: string,
    isClosing: boolean,
    state: MutableInlineState
): void {
    if (tagName === 'b') {
        state.boldDepth = isClosing
            ? Math.max(0, state.boldDepth - 1)
            : state.boldDepth + 1;
    } else if (tagName === 'i') {
        state.italicDepth = isClosing
            ? Math.max(0, state.italicDepth - 1)
            : state.italicDepth + 1;
    } else if (tagName === 'u') {
        state.underlineDepth = isClosing
            ? Math.max(0, state.underlineDepth - 1)
            : state.underlineDepth + 1;
    }
}

/**
 * Attempt to interpret inner angle-bracket content as a recognized WebVTT tag or cue timestamp.
 * Preserves non-tag angle brackets (such as math comparisons "a < b > c") by returning false.
 * @param tagContent - Substring strictly between "<" and ">".
 * @param state - Mutable inline formatting nesting state.
 * @returns True when tagContent matched a recognized WebVTT tag/timestamp and should be consumed.
 */
function tryApplyVttTag(
    tagContent: string,
    state: MutableInlineState
): boolean {
    const openMatch = VTT_OPEN_TAG_PATTERN.exec(tagContent);

    if (openMatch !== null) {
        updateInlineStyleDepth(
            String(openMatch[1]).toLowerCase(),
            false,
            state
        );

        return true;
    }

    const closeMatch = VTT_CLOSE_TAG_PATTERN.exec(tagContent);

    if (closeMatch !== null) {
        updateInlineStyleDepth(
            String(closeMatch[1]).toLowerCase(),
            true,
            state
        );

        return true;
    }

    return (
        TIMESTAMP_PATTERN.test(tagContent) &&
        parseVttTimestamp(tagContent) !== null
    );
}

/**
 * Parse a single cue payload line into frozen VttTextRun fragments using a zero-DOM scanner.
 * @param line - Raw cue text line.
 * @param state - Mutable inline formatting nesting state carried across lines of a cue.
 * @returns Frozen array of VttTextRun entries.
 */
function parseCueLine(
    line: string,
    state: MutableInlineState
): readonly VttTextRun[] {
    const runs: MutableTextRun[] = [];
    let cursor = 0;

    while (cursor < line.length) {
        const ltIdx = line.indexOf('<', cursor);

        if (ltIdx === -1) {
            appendTextRun(runs, line.slice(cursor), state);
            break;
        }

        if (ltIdx > cursor) {
            appendTextRun(runs, line.slice(cursor, ltIdx), state);
        }

        const gtIdx = line.indexOf('>', ltIdx + 1);

        if (gtIdx === -1) {
            appendTextRun(runs, line.slice(ltIdx), state);
            break;
        }

        if (tryApplyVttTag(line.slice(ltIdx + 1, gtIdx), state)) {
            cursor = gtIdx + 1;
        } else {
            appendTextRun(runs, '<', state);
            cursor = ltIdx + 1;
        }
    }

    return Object.freeze(runs.map((run) => Object.freeze(run)));
}

/**
 * Locate and parse the timing line and optional cue settings inside a trimmed cue block.
 * @param rawLines - Split lines of a cue block.
 * @param start - First non-blank line index.
 * @param end - Exclusive last non-blank line index.
 * @returns ParsedTimingHeader or null when the block lacks a valid cue timing header.
 */
function parseCueTimingHeader(
    rawLines: readonly string[],
    start: number,
    end: number
): ParsedTimingHeader | null {
    const firstLine = String(rawLines[start]);

    if (SKIP_BLOCK_PATTERN.test(firstLine.trim())) {
        return null;
    }

    let timingIndex = -1;

    if (firstLine.includes('-->')) {
        timingIndex = start;
    } else if (start + 1 < end && String(rawLines[start + 1]).includes('-->')) {
        timingIndex = start + 1;
    }

    if (timingIndex === -1) {
        return null;
    }

    const timingLine = String(rawLines[timingIndex]);
    const arrowIdx = timingLine.indexOf('-->');
    const startToken = timingLine.slice(0, arrowIdx).trim();
    const afterArrow = timingLine.slice(arrowIdx + 3).trim();
    const afterParts = afterArrow.length > 0 ? afterArrow.split(/\s+/) : [];
    const endToken = afterParts[0];

    if (endToken === undefined) {
        return null;
    }

    const startSec = parseVttTimestamp(startToken);
    const endSec = parseVttTimestamp(endToken);

    if (startSec === null || endSec === null || endSec <= startSec) {
        return null;
    }

    return {
        endSec,
        settings: parseCueSettings(afterParts.slice(1)),
        startSec,
        timingIndex
    };
}

/**
 * Parse a single non-header WebVTT/SRT cue block into a frozen VttCue.
 * @param block - Raw cue block separated by blank lines.
 * @returns Frozen VttCue or null when the block is not a valid cue.
 */
function parseCueBlock(block: string): VttCue | null {
    const rawLines = block.split('\n');
    let start = 0;
    let end = rawLines.length;

    while (start < end && String(rawLines[start]).trim() === '') {
        start += 1;
    }

    while (end > start && String(rawLines[end - 1]).trim() === '') {
        end -= 1;
    }

    if (start >= end) {
        return null;
    }

    const header = parseCueTimingHeader(rawLines, start, end);

    if (header === null) {
        return null;
    }

    const state: MutableInlineState = {
        boldDepth: 0,
        italicDepth: 0,
        underlineDepth: 0
    };
    const parsedLines: (readonly VttTextRun[])[] = [];

    for (let idx = header.timingIndex + 1; idx < end; idx += 1) {
        const runs = parseCueLine(String(rawLines[idx]), state);

        if (runs.length > 0) {
            parsedLines.push(runs);
        }
    }

    if (parsedLines.length === 0) {
        return null;
    }

    return Object.freeze({
        align: header.settings.align,
        endSec: header.endSec,
        linePct: header.settings.linePct,
        lines: Object.freeze(parsedLines),
        startSec: header.startSec
    });
}

/**
 * Retrieve or lazily construct the search index for a ParsedVttDocument.
 * @param doc - Parsed or constructed WebVTT document.
 * @returns TimedCueIndex for O(log N + k) active cue queries.
 */
function getVttCueIndex(doc: ParsedVttDocument): TimedCueIndex<VttCue> {
    let index = VTT_CUE_INDEX_CACHE.get(doc);

    if (index === undefined) {
        index = createTimedCueIndex(doc.cues, EMPTY_VTT_CUES);
        VTT_CUE_INDEX_CACHE.set(doc, index);
    }

    return index;
}

/**
 * Parse a WebVTT or SRT subtitle document into a frozen, sorted ParsedVttDocument.
 * Zero-DOM and XSS-safe: never invokes HTML parsing or DOM APIs.
 * @param content - Raw WebVTT or SRT subtitle file text.
 * @returns Frozen ParsedVttDocument with cues sorted by startSec.
 */
export function parseVtt(content: string): ParsedVttDocument {
    const withoutBom = content.startsWith('\uFEFF')
        ? content.slice(1)
        : content;
    const normalized = withoutBom
        .replaceAll('\r\n', '\n')
        .replaceAll('\r', '\n');
    const blocks = normalized.split(/\n(?:[ \t]*\n)+/);
    const cues: VttCue[] = [];

    for (const block of blocks) {
        const cue = parseCueBlock(block);

        if (cue !== null) {
            cues.push(cue);
        }
    }

    cues.sort((a, b) => a.startSec - b.startSec);

    return Object.freeze({
        cues: Object.freeze(cues)
    });
}

/**
 * Find all cues active at timeSec (startSec <= timeSec && timeSec < endSec).
 * Uses a WeakMap-cached binary-search index with prefix-max-end pruning and validity-window memoization.
 * @param doc - Parsed VTT document.
 * @param timeSec - Current playback time in seconds.
 * @returns Frozen array of active VttCue entries.
 */
export function findActiveVttCues(
    doc: ParsedVttDocument,
    timeSec: number
): readonly VttCue[] {
    if (!Number.isFinite(timeSec) || doc.cues.length === 0) {
        return EMPTY_VTT_CUES;
    }

    return queryTimedCueIndex(getVttCueIndex(doc), timeSec, EMPTY_VTT_CUES);
}
