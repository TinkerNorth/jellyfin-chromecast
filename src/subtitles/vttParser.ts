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

const TIMESTAMP_PATTERN = /^(?:(\d+):)?(\d{2}):(\d{2})[.,](\d{1,3})$/;
const SKIP_BLOCK_PATTERN = /^(?:WEBVTT|NOTE|STYLE|REGION)(?:$|[ \t])/i;
const LINE_PCT_PATTERN = /^(-?\d+(?:\.\d+)?)%(?:,.*)?$/;
const INLINE_TAG_PATTERN = /^(\/?)\s*([a-zA-Z]+)/;
const VTT_ENTITY_PATTERN = /&([a-zA-Z]+);/g;

const EMPTY_VTT_CUES: readonly VttCue[] = Object.freeze([]);

const VTT_ENTITIES: ReadonlyMap<string, string> = new Map<string, string>([
    ['amp', '&'],
    ['gt', '>'],
    ['lrm', '\u200E'],
    ['lt', '<'],
    ['nbsp', '\u00A0'],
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
 * Decode standard WebVTT HTML entities in a single pass without DOM parsing.
 * @param text - Raw cue text fragment.
 * @returns Text with standard VTT entities decoded.
 */
function decodeVttEntities(text: string): string {
    return text.replace(
        VTT_ENTITY_PATTERN,
        (fullMatch, entity: string): string =>
            VTT_ENTITIES.get(entity.toLowerCase()) ?? fullMatch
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

    if (!match) {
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

            if (pctMatch) {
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
 * Update inline formatting depth counters for an opening or closing WebVTT tag.
 * Strips all non-formatting tags (classes, voices, timestamps, or arbitrary markup) without DOM parsing.
 * @param tagContent - Inner tag string between angle brackets.
 * @param state - Mutable inline formatting nesting state.
 */
function applyInlineTag(tagContent: string, state: MutableInlineState): void {
    const match = INLINE_TAG_PATTERN.exec(tagContent.trim());

    if (!match) {
        return;
    }

    const isClosing = match[1] === '/';
    const tagName = String(match[2]).toLowerCase();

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

        applyInlineTag(line.slice(ltIdx + 1, gtIdx), state);
        cursor = gtIdx + 1;
    }

    return Object.freeze(runs.map((run) => Object.freeze(run)));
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

    const settings = parseCueSettings(afterParts.slice(1));
    const state: MutableInlineState = {
        boldDepth: 0,
        italicDepth: 0,
        underlineDepth: 0
    };
    const parsedLines: (readonly VttTextRun[])[] = [];

    for (let idx = timingIndex + 1; idx < end; idx += 1) {
        const payloadLine = String(rawLines[idx]);
        const runs = parseCueLine(payloadLine, state);

        if (runs.length > 0) {
            parsedLines.push(runs);
        }
    }

    if (parsedLines.length === 0) {
        return null;
    }

    return Object.freeze({
        align: settings.align,
        endSec,
        linePct: settings.linePct,
        lines: Object.freeze(parsedLines),
        startSec
    });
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

        if (cue) {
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
 * @param doc - Parsed VTT document whose cues are sorted by startSec.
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

    const active: VttCue[] = [];

    for (const cue of doc.cues) {
        if (cue.startSec > timeSec) {
            break;
        }

        if (timeSec < cue.endSec) {
            active.push(cue);
        }
    }

    return active.length === 0 ? EMPTY_VTT_CUES : Object.freeze(active);
}
