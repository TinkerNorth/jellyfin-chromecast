import type { LyricLineDto } from '../jellyfin/types';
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
 * @param lines - Raw Jellyfin Lyrics array.
 * @returns Frozen list of non-empty lyric lines sorted when timestamps are present.
 */
export function normalizeLyrics(
    lines: readonly LyricLineDto[] | null | undefined
): readonly SyncedLyricLine[] {
    if (!lines || lines.length === 0) {
        return Object.freeze([]);
    }

    const timed: Readonly<{ startSec: number; text: string }>[] = [];
    const untimed: SyncedLyricLine[] = [];

    for (const line of lines) {
        const text = line.Text.trim();

        if (!text) {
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
 * Resolve the 3-line karaoke window (previous, active, next) at the given playback time.
 * Uses binary search for synced LRC lyrics and proportional scrolling for unsynced text when duration is known.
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

    if (!first) {
        return null;
    }

    const timedLines = lines.filter(
        (entry): entry is Readonly<{ startSec: number; text: string }> =>
            entry.startSec !== null
    );
    const [firstTimed] = timedLines;

    if (!firstTimed) {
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

        if (!activeEntry) {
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

    let low = 0;
    let high = timedLines.length - 1;
    let activeIdx = -1;
    let activeEntry: Readonly<{ startSec: number; text: string }> | null = null;

    while (low <= high) {
        const mid = Math.floor((low + high) / 2);
        const candidate = timedLines[mid];

        if (candidate && candidate.startSec <= timeSec) {
            activeIdx = mid;
            activeEntry = candidate;
            low = mid + 1;
        } else {
            high = mid - 1;
        }
    }

    if (!activeEntry) {
        return Object.freeze({
            active: '',
            next: firstTimed.text,
            previous: '',
            synced: true
        });
    }

    return Object.freeze({
        active: activeEntry.text,
        next: timedLines[activeIdx + 1]?.text ?? '',
        previous: timedLines[activeIdx - 1]?.text ?? '',
        synced: true
    });
}
