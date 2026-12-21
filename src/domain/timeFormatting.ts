import { formatLocaleClock, t, type SupportedLocale } from './i18n';
import type { JellyfinItem } from './jellyfinTypes';
import { TICKS_PER_SECOND } from './mediaSource';

/**
 * Resolve the trimmed chapter title active at a given Jellyfin tick position.
 * @param item - Jellyfin item with optional Chapters metadata.
 * @param positionTicks - Playback or seek position in Jellyfin ticks.
 * @returns Trimmed chapter name or null when no matching named chapter exists.
 */
export function resolveCurrentChapterName(
    item: JellyfinItem | null | undefined,
    positionTicks: number
): string | null {
    const chapters = item?.Chapters;

    if (
        chapters === null ||
        chapters === undefined ||
        chapters.length === 0 ||
        !Number.isFinite(positionTicks)
    ) {
        return null;
    }

    let bestStart = -1;
    let bestName: string | null = null;

    for (const chapter of chapters) {
        const start = chapter.StartPositionTicks;

        if (
            typeof start !== 'number' ||
            !Number.isFinite(start) ||
            start < 0 ||
            start > positionTicks
        ) {
            continue;
        }

        if (start >= bestStart) {
            const trimmed = chapter.Name?.trim() ?? '';

            bestStart = start;
            bestName = trimmed.length > 0 ? trimmed : null;
        }
    }

    return bestName;
}

/**
 * Format a human-readable display title including season/episode numbering for episodes.
 * @param item - Jellyfin item.
 * @returns Formatted title string.
 */
export function formatDisplayName(item: JellyfinItem): string {
    const baseName = item.Name ?? '';

    if (item.Type !== 'Episode') {
        return baseName;
    }

    const parts: string[] = [];

    if (
        item.ParentIndexNumber !== null &&
        item.ParentIndexNumber !== undefined
    ) {
        parts.push(`S${item.ParentIndexNumber}`);
    }

    if (item.IndexNumber !== null && item.IndexNumber !== undefined) {
        const rangeEnd =
            item.IndexNumberEnd !== null && item.IndexNumberEnd !== undefined
                ? `-${item.IndexNumberEnd}`
                : '';

        parts.push(`E${item.IndexNumber}${rangeEnd}`);
    }

    const prefix = parts.length > 0 ? `${parts.join(':')}: ` : '';

    return `${prefix}${baseName}`;
}

/**
 * Format a runtime duration in Jellyfin ticks into hours/minutes or seconds.
 * @param ticks - Runtime duration in ticks.
 * @returns Human-readable duration string.
 */
export function formatRunningTime(ticks: number): string {
    const totalSeconds = Math.max(0, Math.round(ticks / TICKS_PER_SECOND));

    if (totalSeconds < 60) {
        return `${totalSeconds}s`;
    }

    const totalMinutes = Math.round(totalSeconds / 60);

    if (totalMinutes < 60) {
        return `${totalMinutes}m`;
    }

    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;

    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
}

/**
 * Format the year or span label for a Jellyfin item (handling continuing/ended Series spans).
 * @param item - Jellyfin item.
 * @param locale - Target SupportedLocale for continuing series labels.
 * @returns Year or range token, or null when ProductionYear is absent.
 */
function formatItemYearToken(
    item: JellyfinItem,
    locale: SupportedLocale
): string | null {
    const year = item.ProductionYear;

    if (year === null || year === undefined || year === 0) {
        return null;
    }

    if (item.Type !== 'Series') {
        return `${year}`;
    }

    if (item.Status === 'Continuing') {
        return `${year} - ${t('yearPresent', locale)}`;
    }

    if (
        item.EndDate !== null &&
        item.EndDate !== undefined &&
        item.EndDate.length > 0
    ) {
        const endYear = new Date(item.EndDate).getUTCFullYear();

        return Number.isFinite(endYear) && endYear !== 0 && endYear !== year
            ? `${year} - ${endYear}`
            : `${year}`;
    }

    return `${year}`;
}

/**
 * Build the secondary metadata badge line (year, rating, runtime).
 * @param item - Jellyfin item.
 * @param locale - Target SupportedLocale for localized year-span labels (defaults to 'en').
 * @returns Joined metadata string.
 */
export function formatMiscInfo(
    item: JellyfinItem,
    locale: SupportedLocale = 'en'
): string {
    const tokens: string[] = [];
    const yearToken = formatItemYearToken(item, locale);

    if (yearToken !== null) {
        tokens.push(yearToken);
    }

    if (
        item.OfficialRating !== null &&
        item.OfficialRating !== undefined &&
        item.OfficialRating.length > 0
    ) {
        tokens.push(item.OfficialRating);
    }

    if (
        item.RunTimeTicks !== null &&
        item.RunTimeTicks !== undefined &&
        item.RunTimeTicks > 0 &&
        item.Type !== 'Series'
    ) {
        tokens.push(formatRunningTime(item.RunTimeTicks));
    }

    return tokens.join('  •  ');
}

/**
 * Format an epoch millisecond timestamp as a concise ambient clock label.
 * @param dateMs - Epoch timestamp in milliseconds.
 * @param use24h - True for 24-hour formatting (HH:MM), false for 12-hour (H:MM AM/PM).
 * @param locale - Optional BCP-47 locale tag delegating to Intl locale formatting.
 * @returns Formatted clock string, or empty string when non-finite.
 */
export function formatClockTime(
    dateMs: number,
    use24h: boolean,
    locale?: string | null
): string {
    if (!Number.isFinite(dateMs)) {
        return '';
    }

    if (locale !== null && locale !== undefined && locale.length > 0) {
        return formatLocaleClock(dateMs, use24h, locale);
    }

    const date = new Date(dateMs);
    const hours24 = date.getHours();
    const minutes = String(date.getMinutes()).padStart(2, '0');

    if (use24h) {
        return `${String(hours24).padStart(2, '0')}:${minutes}`;
    }

    const period = hours24 >= 12 ? 'PM' : 'AM';
    const rem12 = hours24 % 12;
    const hours12 = rem12 === 0 ? 12 : rem12;

    return `${hours12}:${minutes} ${period}`;
}

/**
 * Format a subtitle sync offset in milliseconds as a concise signed seconds label (e.g. '+0.5s', '-1.25s', or '0.0s').
 * @param offsetMs - Subtitle timing offset in milliseconds.
 * @returns Signed seconds string with 1 decimal digit, or 2 when non-zero hundredths exist.
 */
export function formatSubtitleOffsetLabel(offsetMs: number): string {
    if (!Number.isFinite(offsetMs)) {
        return '0.0s';
    }

    const hundredths = Math.round(Math.abs(offsetMs) / 10);

    if (hundredths === 0) {
        return '0.0s';
    }

    const sign = offsetMs > 0 ? '+' : '-';
    const decimals = hundredths % 10 === 0 ? 1 : 2;

    return `${sign}${(hundredths / 100).toFixed(decimals)}s`;
}

/**
 * Format a media timestamp in seconds as M:SS or H:MM:SS without leading zero on minutes under an hour.
 * @param seconds - Media time in seconds.
 * @returns Concise timestamp label (e.g. '4:12' or '1:04:12').
 */
export function formatTimestampLabel(seconds: number): string {
    const safeSec =
        Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
    const hours = Math.floor(safeSec / 3600);
    const minutes = Math.floor((safeSec % 3600) / 60);
    const secs = safeSec % 60;
    const paddedSec = String(secs).padStart(2, '0');

    if (hours > 0) {
        return `${hours}:${String(minutes).padStart(2, '0')}:${paddedSec}`;
    }

    return `${minutes}:${paddedSec}`;
}

/**
 * Format a remaining duration in seconds, adjusted by playback rate, as '7h 23m', '42m', or '< 1m'.
 * @param remainingSec - Remaining media seconds at 1x speed.
 * @param playbackRate - Optional playback speed multiplier (defaults to 1).
 * @returns Human-readable remaining duration string.
 */
export function formatRemainingDuration(
    remainingSec: number,
    playbackRate = 1
): string {
    const effectiveRate =
        Number.isFinite(playbackRate) && playbackRate > 0 ? playbackRate : 1;
    const adjustedSec =
        Number.isFinite(remainingSec) && remainingSec > 0
            ? remainingSec / effectiveRate
            : 0;

    if (adjustedSec < 60) {
        return '< 1m';
    }

    const totalMinutes = Math.round(adjustedSec / 60);

    if (totalMinutes < 60) {
        return `${totalMinutes}m`;
    }

    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;

    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
}

/**
 * Format a media timestamp or duration in seconds as MM:SS or H:MM:SS.
 * @param seconds - Media time in seconds.
 * @returns Clock-formatted progress label (e.g. '03:42' or '1:05:12').
 */
export function formatDurationMmSs(seconds: number): string {
    const safeSec =
        Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
    const hours = Math.floor(safeSec / 3600);
    const minutes = Math.floor((safeSec % 3600) / 60);
    const secs = safeSec % 60;
    const paddedMin = String(minutes).padStart(2, '0');
    const paddedSec = String(secs).padStart(2, '0');

    if (hours > 0) {
        return `${hours}:${paddedMin}:${paddedSec}`;
    }

    return `${paddedMin}:${paddedSec}`;
}

/**
 * Format an adjusted remaining media duration as '-MM:SS' or '-H:MM:SS'.
 * @param remainingSec - Remaining media time in seconds at 1x speed.
 * @param playbackRate - Optional playback speed multiplier (defaults to 1).
 * @returns Negative countdown string, or empty string when non-positive or non-finite.
 */
export function formatRemainingTime(
    remainingSec: number,
    playbackRate = 1
): string {
    if (!Number.isFinite(remainingSec) || remainingSec <= 0) {
        return '';
    }

    const safeRate =
        Number.isFinite(playbackRate) && playbackRate > 0 ? playbackRate : 1;
    const adjustedSec = Math.ceil(remainingSec / safeRate);

    return `-${formatDurationMmSs(adjustedSec)}`;
}

/**
 * Format the localized projected finish clock time (e.g. 'Ends at 10:42 PM') for remaining playback.
 * @param nowMs - Current epoch timestamp in milliseconds.
 * @param remainingSec - Remaining media time in seconds at 1x speed.
 * @param playbackRate - Playback speed multiplier.
 * @param clock24h - True for 24-hour clock format, false for 12-hour format.
 * @param locale - Active SupportedLocale.
 * @returns Localized 'Ends at ...' string, or empty string when inputs are non-finite or non-positive.
 */
export function formatEndsAtTime(
    nowMs: number,
    remainingSec: number,
    playbackRate: number,
    clock24h: boolean,
    locale: SupportedLocale
): string {
    if (
        !Number.isFinite(nowMs) ||
        !Number.isFinite(remainingSec) ||
        remainingSec <= 0
    ) {
        return '';
    }

    const safeRate =
        Number.isFinite(playbackRate) && playbackRate > 0 ? playbackRate : 1;
    const endMs = nowMs + (remainingSec / safeRate) * 1_000;
    const time = formatClockTime(endMs, clock24h, locale);

    if (time.length === 0) {
        return '';
    }

    return t('endsAt', locale, { time });
}

/**
 * Format a playback speed multiplier as a concise ASCII rate label (e.g. '1x', '1.25x').
 * @param rate - Playback speed multiplier.
 * @returns Formatted speed string.
 */
export function formatPlaybackRateText(rate: number): string {
    const safeRate = Number.isFinite(rate) && rate > 0 ? rate : 1;

    return `${Number(safeRate.toFixed(2))}x`;
}
