import type { LyricLineDto } from './jellyfinTypes';
import { ticksToSeconds } from './mediaSource';

export interface SyncedLyricLine {
    readonly startSec: number | null;
    readonly text: string;
}

export interface ActiveLyricsWindow {
    readonly active: string;
    readonly next: string;
    readonly previous: string;
    readonly synced: boolean;
}

/**
 * Normalize Jellyfin LyricLineDto entries into frozen SyncedLyricLine records.
 * Places untimed lines first, followed by timed lines sorted ascending by startSec.
 * @param lines - Raw Jellyfin Lyrics array.
 * @returns Frozen list of non-empty lyric lines sorted when timestamps are present.
 */
export function normalizeLyrics(
    lines: readonly LyricLineDto[] | null | undefined
): readonly SyncedLyricLine[] {
    if (lines === null || lines === undefined || lines.length === 0) {
        return Object.freeze([]);
    }

    const timed: Readonly<{ startSec: number; text: string }>[] = [];
    const untimed: SyncedLyricLine[] = [];

    for (const line of lines) {
        const text = line.Text.trim();

        if (text.length === 0) {
            continue;
        }

        if (typeof line.Start === 'number' && Number.isFinite(line.Start)) {
            timed.push(
                Object.freeze({
                    startSec: Math.max(0, ticksToSeconds(line.Start)),
                    text
                })
            );
        } else {
            untimed.push(Object.freeze({ startSec: null, text }));
        }
    }

    timed.sort((a, b) => a.startSec - b.startSec);

    return Object.freeze([...untimed, ...timed]);
}

/**
 * Resolve a 3-line karaoke window for unsynced lyrics using proportional scroll when duration is known.
 * @param lines - Non-empty unsynced SyncedLyricLine list.
 * @param first - First line fallback entry.
 * @param timeSec - Current playback position in seconds.
 * @param durationSec - Optional total track duration in seconds.
 * @returns Frozen ActiveLyricsWindow.
 */
function resolveUnsyncedLyricsWindow(
    lines: readonly SyncedLyricLine[],
    first: SyncedLyricLine,
    timeSec: number,
    durationSec?: number
): ActiveLyricsWindow {
    const progress =
        durationSec !== undefined &&
        Number.isFinite(durationSec) &&
        durationSec > 0
            ? Math.max(0, Math.min(1, timeSec / durationSec))
            : 0;
    const activeIdx = Math.min(
        lines.length - 1,
        Math.floor(progress * lines.length)
    );
    const activeEntry = lines[activeIdx];

    if (activeEntry === undefined) {
        return Object.freeze({
            active: first.text,
            next: lines[1]?.text ?? '',
            previous: '',
            synced: false
        });
    }

    return Object.freeze({
        active: activeEntry.text,
        next: lines[activeIdx + 1]?.text ?? '',
        previous: lines[activeIdx - 1]?.text ?? '',
        synced: false
    });
}

/**
 * Resolve a 3-line karaoke window for synced lyrics via zero-allocation binary search over the timed tail slice.
 * @param lines - Normalized SyncedLyricLine list with timed lines starting at `firstTimedIdx`.
 * @param firstTimedIdx - Index of the first timed lyric line.
 * @param firstTimed - First timed lyric entry.
 * @param timeSec - Current playback position in seconds.
 * @returns Frozen ActiveLyricsWindow.
 */
function resolveSyncedLyricsWindow(
    lines: readonly SyncedLyricLine[],
    firstTimedIdx: number,
    firstTimed: SyncedLyricLine,
    timeSec: number
): ActiveLyricsWindow {
    let low = firstTimedIdx;
    let high = lines.length - 1;
    let activeIdx = -1;
    let activeEntry: SyncedLyricLine | null = null;

    while (low <= high) {
        const mid = (low + high) >>> 1;
        const candidate = lines[mid];

        if (
            candidate !== undefined &&
            candidate.startSec !== null &&
            candidate.startSec <= timeSec
        ) {
            activeIdx = mid;
            activeEntry = candidate;
            low = mid + 1;
        } else {
            high = mid - 1;
        }
    }

    if (activeEntry === null) {
        return Object.freeze({
            active: '',
            next: firstTimed.text,
            previous: '',
            synced: true
        });
    }

    const previousEntry =
        activeIdx > firstTimedIdx ? lines[activeIdx - 1] : undefined;
    const nextEntry = lines[activeIdx + 1];

    return Object.freeze({
        active: activeEntry.text,
        next: nextEntry !== undefined ? nextEntry.text : '',
        previous: previousEntry !== undefined ? previousEntry.text : '',
        synced: true
    });
}

/**
 * Resolve the 3-line karaoke window (previous, active, next) at the given playback time.
 * Uses zero-allocation binary search for synced LRC lyrics and proportional scrolling for unsynced text when duration is known.
 * @param lines - Normalized SyncedLyricLine list.
 * @param timeSec - Current playback position in seconds.
 * @param durationSec - Optional total track duration in seconds for unsynced progression.
 * @returns Frozen ActiveLyricsWindow or null when no lyrics exist.
 */
export function resolveActiveLyricsWindow(
    lines: readonly SyncedLyricLine[],
    timeSec: number,
    durationSec?: number
): ActiveLyricsWindow | null {
    const [first] = lines;

    if (first === undefined) {
        return null;
    }

    const firstTimedIdx = lines.findIndex((entry) => entry.startSec !== null);
    const firstTimed = firstTimedIdx >= 0 ? lines[firstTimedIdx] : undefined;

    if (firstTimed === undefined) {
        return resolveUnsyncedLyricsWindow(lines, first, timeSec, durationSec);
    }

    return resolveSyncedLyricsWindow(lines, firstTimedIdx, firstTimed, timeSec);
}
