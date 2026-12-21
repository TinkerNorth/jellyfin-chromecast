import { resolveDeliveredStream } from './deliveredStream';
import { t, type SupportedLocale } from './i18n';
import {
    resolveAudioArtworkUrl,
    resolveItemLogoUrl,
    resolveItemPosterUrl,
    resolvePhotoDisplayUrl
} from './imageUrls';
import type { JellyfinItem, RepeatMode } from './jellyfinTypes';
import {
    resolveActiveLyricsWindow,
    type ActiveLyricsWindow,
    type SyncedLyricLine
} from './lyrics';
import { getStreamByIndex, isPhotoItem, ticksToSeconds } from './mediaSource';
import {
    computeProgressPercent,
    resolveSessionDuration
} from './pauseHudViewModel';
import { formatAudioCodecLabel, formatTransition } from './playbackStats';
import { getNextQueueItem, type PlaybackQueue } from './queue';
import { computePositionTicks, type PlaybackSession } from './reporting';
import {
    formatClockTime,
    formatDurationMmSs,
    formatPlaybackRateText,
    formatRemainingDuration,
    formatTimestampLabel,
    resolveCurrentChapterName
} from './timeFormatting';

export {
    buildPauseChapterMarkers,
    buildPauseHudViewModel,
    type PauseChapterMarker,
    type PauseHudOptions,
    type PauseHudViewModel
} from './pauseHudViewModel';

export interface QueuePreviewItem {
    readonly artist: string;
    readonly artworkUrl: string | null;
    readonly durationLabel: string;
    readonly title: string;
}

export interface AudiobookViewModel {
    readonly author: string;
    readonly chapterName: string | null;
    readonly chapterProgressPercent: number | null;
    readonly coverUrl: string | null;
    readonly durationLabel: string;
    readonly isBuffering: boolean;
    readonly isDimmed: boolean;
    readonly isPaused: boolean;
    readonly positionLabel: string;
    readonly progressPercent: number;
    readonly remainingLabel: string;
    readonly speedLabel: string;
    readonly title: string;
}

export interface AudiobookViewModelOptions {
    readonly isBuffering?: boolean;
    readonly isDimmed?: boolean;
    readonly isPaused?: boolean;
    readonly locale?: SupportedLocale;
    readonly playbackRate?: number;
}

export interface PhotoViewModel {
    readonly album: string;
    readonly captionVisible: boolean;
    readonly dateTaken: string;
    readonly imageUrl: string;
    readonly indexLabel: string;
    readonly isPaused: boolean;
    readonly kenBurns: boolean;
    readonly nextImageUrl: string | null;
    readonly title: string;
}

export interface PhotoViewModelOptions {
    readonly accessToken?: string;
    readonly captionVisible: boolean;
    readonly isPaused: boolean;
    readonly kenBurns: boolean;
    readonly locale?: SupportedLocale;
    readonly queue: PlaybackQueue;
    readonly repeatMode: RepeatMode;
}

export interface LiveTvViewModel {
    readonly channelLogoUrl: string | null;
    readonly channelName: string;
    readonly channelNumber: string | null;
    readonly isLive: boolean;
    readonly programProgressPercent: number | null;
    readonly programTimeRange: string;
    readonly programTitle: string;
}

export interface MusicViewModelOptions {
    readonly isBuffering?: boolean;
    readonly isDimmed?: boolean;
    readonly isPaused?: boolean;
    readonly locale?: SupportedLocale;
    readonly queue?: PlaybackQueue;
    readonly repeatMode?: RepeatMode;
}

export interface MusicProjection {
    readonly album: string;
    readonly artist: string;
    readonly artworkUrl: string | null;
    readonly audioBadge: string;
    readonly durationLabel: string;
    readonly isBuffering: boolean;
    readonly isDimmed: boolean;
    readonly isPaused: boolean;
    readonly lyrics: ActiveLyricsWindow | null;
    readonly positionLabel: string;
    readonly progressPercent: number;
    readonly repeatMode: RepeatMode;
    readonly title: string;
    readonly trackCounter: string | null;
    readonly upcomingTracks: readonly QueuePreviewItem[];
    readonly year: string;
}

const PHOTO_DATE_FORMATTER_CACHE = new Map<
    SupportedLocale,
    Intl.DateTimeFormat
>();

/**
 * Retrieve or construct a cached UTC date Intl.DateTimeFormat for photo capture dates.
 * @param locale - Target SupportedLocale.
 * @returns Memoized Intl.DateTimeFormat instance.
 */
function getPhotoDateFormatter(locale: SupportedLocale): Intl.DateTimeFormat {
    const cached = PHOTO_DATE_FORMATTER_CACHE.get(locale);

    if (cached !== undefined) {
        return cached;
    }

    const formatter = new Intl.DateTimeFormat(locale, {
        day: 'numeric',
        month: 'short',
        timeZone: 'UTC',
        year: 'numeric'
    });

    PHOTO_DATE_FORMATTER_CACHE.set(locale, formatter);

    return formatter;
}

/**
 * Format an item's joined Artists array or AlbumArtist fallback.
 * @param item - Jellyfin item.
 * @returns Artist/author string or empty string.
 */
function resolveItemArtistLabel(item: JellyfinItem): string {
    if (
        item.Artists !== null &&
        item.Artists !== undefined &&
        item.Artists.length > 0
    ) {
        return item.Artists.join(', ');
    }

    return item.AlbumArtist ?? '';
}

/**
 * Build up to `limit` upcoming tracks after queue.currentIndex, respecting RepeatAll wrap-around without duplicating currentIndex.
 * @param queue - Active PlaybackQueue.
 * @param repeatMode - Active RepeatMode.
 * @param serverAddress - Jellyfin server base URL.
 * @param limit - Maximum number of upcoming items to return (defaults to 3).
 * @returns Frozen array of QueuePreviewItem entries.
 */
export function buildUpcomingTracks(
    queue: PlaybackQueue,
    repeatMode: RepeatMode,
    serverAddress: string,
    limit = 3
): readonly QueuePreviewItem[] {
    const total = queue.items.length;

    if (
        total <= 1 ||
        queue.currentIndex < 0 ||
        queue.currentIndex >= total ||
        limit <= 0
    ) {
        return Object.freeze([]);
    }

    const afterCurrent = queue.items.slice(queue.currentIndex + 1);
    const ordered =
        repeatMode === 'RepeatAll'
            ? [...afterCurrent, ...queue.items.slice(0, queue.currentIndex)]
            : afterCurrent;

    return Object.freeze(
        ordered.slice(0, limit).map((item) => {
            const runTimeTicks = item.RunTimeTicks ?? 0;
            const durationLabel =
                runTimeTicks > 0
                    ? formatDurationMmSs(ticksToSeconds(runTimeTicks))
                    : '';

            return Object.freeze({
                artist: resolveItemArtistLabel(item),
                artworkUrl: resolveAudioArtworkUrl(item, serverAddress),
                durationLabel,
                title: item.Name ?? ''
            });
        })
    );
}

/**
 * Compute completion percentage within the currently active chapter of an item.
 * @param item - Jellyfin item with optional Chapters metadata.
 * @param positionTicks - Current playback position in ticks.
 * @param runtimeTicks - Total item runtime in ticks.
 * @returns Integer 0-100 percentage or null when chapter bounds cannot be determined.
 */
function resolveChapterProgressPercent(
    item: JellyfinItem,
    positionTicks: number,
    runtimeTicks: number
): number | null {
    const chapters = item.Chapters;

    if (chapters === null || chapters === undefined || chapters.length === 0) {
        return null;
    }

    const validStarts = chapters
        .map((chapter) => chapter.StartPositionTicks)
        .filter(
            (start): start is number =>
                typeof start === 'number' &&
                Number.isFinite(start) &&
                start >= 0
        )
        .sort((a, b) => a - b);

    let activeStart = -1;
    let nextStart: number | null = null;

    for (const start of validStarts) {
        if (start <= positionTicks) {
            activeStart = start;
        } else {
            nextStart = start;
            break;
        }
    }

    if (activeStart < 0) {
        return null;
    }

    const endTicks = nextStart ?? runtimeTicks;
    const spanTicks = endTicks - activeStart;

    if (spanTicks <= 0) {
        return null;
    }

    return Math.max(
        0,
        Math.min(
            100,
            Math.round(((positionTicks - activeStart) / spanTicks) * 100)
        )
    );
}

/**
 * Project an active audiobook session into a frozen AudiobookViewModel.
 * @param session - Active PlaybackSession.
 * @param currentTimeSec - Current media time in seconds.
 * @param serverAddress - Active Jellyfin server base URL.
 * @param options - Optional buffering, dimming, pause, locale, and speed parameters.
 * @returns Frozen AudiobookViewModel or null when no item is loaded.
 */
export function buildAudiobookViewModel(
    session: PlaybackSession,
    currentTimeSec: number,
    serverAddress: string,
    options?: AudiobookViewModelOptions
): AudiobookViewModel | null {
    const item = session.item;

    if (item === null) {
        return null;
    }

    const positionTicks = computePositionTicks(session, currentTimeSec);
    const effectivePosSec = ticksToSeconds(positionTicks);
    const { durationSec, runtimeTicks } = resolveSessionDuration(session, item);
    const playbackRate = options?.playbackRate ?? session.playbackRate;
    const locale = options?.locale ?? 'en';
    const remainingSec = Math.max(0, durationSec - effectivePosSec);
    const remainingLabel =
        durationSec > 0
            ? t('remainingTime', locale, {
                  time: formatRemainingDuration(remainingSec, playbackRate)
              })
            : '';

    return Object.freeze({
        author: resolveItemArtistLabel(item),
        chapterName: resolveCurrentChapterName(item, positionTicks),
        chapterProgressPercent: resolveChapterProgressPercent(
            item,
            positionTicks,
            runtimeTicks
        ),
        coverUrl: resolveItemPosterUrl(item, serverAddress),
        durationLabel: formatTimestampLabel(durationSec),
        isBuffering: options?.isBuffering === true,
        isDimmed: options?.isDimmed === true,
        isPaused: options?.isPaused === true,
        positionLabel: formatTimestampLabel(effectivePosSec),
        progressPercent: computeProgressPercent(effectivePosSec, durationSec),
        remainingLabel,
        speedLabel: formatPlaybackRateText(playbackRate),
        title: item.Name ?? item.Album ?? ''
    });
}

/**
 * Format a deterministic UTC date label for a photo item's capture date or year using a memoized Intl.DateTimeFormat.
 * @param item - Jellyfin photo item.
 * @param locale - Target SupportedLocale.
 * @returns Formatted date string or empty string.
 */
function formatPhotoDate(item: JellyfinItem, locale: SupportedLocale): string {
    if (
        item.PremiereDate !== null &&
        item.PremiereDate !== undefined &&
        item.PremiereDate.length > 0
    ) {
        const ms = Date.parse(item.PremiereDate);

        if (Number.isFinite(ms)) {
            return getPhotoDateFormatter(locale).format(new Date(ms));
        }
    }

    return item.ProductionYear !== null &&
        item.ProductionYear !== undefined &&
        item.ProductionYear !== 0
        ? String(item.ProductionYear)
        : '';
}

/**
 * Project an active Photo item and queue context into a frozen PhotoViewModel.
 * @param item - Active Jellyfin photo item, or null.
 * @param serverAddress - Active Jellyfin server base URL.
 * @param options - Slideshow caption, pause, Ken Burns, queue, repeatMode, and token context.
 * @returns Frozen PhotoViewModel or null when no item is provided.
 */
export function buildPhotoViewModel(
    item: JellyfinItem | null,
    serverAddress: string,
    options: PhotoViewModelOptions
): PhotoViewModel | null {
    if (item === null) {
        return null;
    }

    const nextEntry = getNextQueueItem(options.queue, options.repeatMode);
    let nextImageUrl: string | null = null;

    if (
        nextEntry !== null &&
        nextEntry.index !== options.queue.currentIndex &&
        isPhotoItem(nextEntry.item)
    ) {
        const candidateUrl = resolvePhotoDisplayUrl(
            nextEntry.item,
            serverAddress,
            options.accessToken
        );

        nextImageUrl = candidateUrl.length > 0 ? candidateUrl : null;
    }

    const indexLabel =
        options.queue.items.length > 0 && options.queue.currentIndex >= 0
            ? `${options.queue.currentIndex + 1} / ${options.queue.items.length}`
            : '';

    return Object.freeze({
        album: item.Album ?? '',
        captionVisible: options.captionVisible,
        dateTaken: formatPhotoDate(item, options.locale ?? 'en'),
        imageUrl: resolvePhotoDisplayUrl(
            item,
            serverAddress,
            options.accessToken
        ),
        indexLabel,
        isPaused: options.isPaused,
        kenBurns: options.kenBurns,
        nextImageUrl,
        title: item.Name ?? ''
    });
}

/**
 * Parse an optional ISO timestamp string into epoch milliseconds, or NaN when absent/invalid.
 * @param value - Optional ISO timestamp string.
 * @returns Parsed epoch ms or NaN.
 */
function parseIsoTimestampMs(value: string | null | undefined): number {
    return typeof value === 'string' && value.length > 0
        ? Date.parse(value)
        : Number.NaN;
}

/**
 * Compute Live TV program schedule progress and formatted broadcast time range.
 * @param program - Active CurrentProgram item or null.
 * @param nowMs - Current epoch timestamp in milliseconds.
 * @param use24h - True for 24-hour clock labels.
 * @param locale - Optional locale for clock formatting.
 * @returns Program progress percentage and time range string.
 */
function resolveLiveTvProgramSchedule(
    program: JellyfinItem | null,
    nowMs: number,
    use24h: boolean,
    locale?: SupportedLocale
): Readonly<{
    programProgressPercent: number | null;
    programTimeRange: string;
}> {
    const startMs = parseIsoTimestampMs(program?.PremiereDate);
    const endMs = parseIsoTimestampMs(program?.EndDate);

    if (
        !Number.isFinite(startMs) ||
        !Number.isFinite(endMs) ||
        endMs <= startMs
    ) {
        return { programProgressPercent: null, programTimeRange: '' };
    }

    const startLabel = formatClockTime(startMs, use24h, locale);
    const endLabel = formatClockTime(endMs, use24h, locale);
    const pct = Math.round(((nowMs - startMs) / (endMs - startMs)) * 100);

    return {
        programProgressPercent: Math.max(0, Math.min(100, pct)),
        programTimeRange: `${startLabel} – ${endLabel}`
    };
}

/**
 * Project an active Live TV channel item and its CurrentProgram into a frozen LiveTvViewModel.
 * @param item - Active Live TV Jellyfin item, or null.
 * @param serverAddress - Active Jellyfin server base URL.
 * @param nowMs - Current timestamp in milliseconds for program progress calculation.
 * @param use24h - True for 24-hour broadcast time range labels.
 * @param locale - Optional locale for clock formatting.
 * @returns Frozen LiveTvViewModel or null when no item is provided.
 */
export function buildLiveTvViewModel(
    item: JellyfinItem | null,
    serverAddress: string,
    nowMs: number,
    use24h = false,
    locale?: SupportedLocale
): LiveTvViewModel | null {
    if (item === null) {
        return null;
    }

    const program = item.CurrentProgram ?? null;
    const trimmedNumber = item.ChannelNumber?.trim() ?? '';
    const schedule = resolveLiveTvProgramSchedule(
        program,
        nowMs,
        use24h,
        locale
    );

    return Object.freeze({
        channelLogoUrl:
            resolveItemLogoUrl(item, serverAddress) ??
            resolveItemPosterUrl(item, serverAddress),
        channelName: item.ChannelName ?? item.Name ?? '',
        channelNumber: trimmedNumber.length > 0 ? trimmedNumber : null,
        isLive: true,
        programProgressPercent: schedule.programProgressPercent,
        programTimeRange: schedule.programTimeRange,
        programTitle: program?.Name ?? ''
    });
}

/**
 * Format the source audio codec + bit-depth/sample-rate quality badge for a PlaybackSession.
 * @param session - Active PlaybackSession.
 * @returns Formatted source audio quality badge string.
 */
function buildSourceAudioBadge(session: PlaybackSession): string {
    const streams = session.mediaSource?.MediaStreams ?? [];
    const audioStream =
        session.audioStreamIndex !== null
            ? getStreamByIndex(streams, 'Audio', session.audioStreamIndex)
            : streams.find((s) => s.Type === 'Audio');
    const sourceCodecLabel =
        formatAudioCodecLabel(audioStream?.Codec) ??
        formatAudioCodecLabel(session.mediaSource?.Container);
    const sourceTechParts: string[] = [];
    const bitDepth = audioStream?.BitDepth ?? 0;

    if (bitDepth > 0) {
        sourceTechParts.push(`${bitDepth}-bit`);
    }

    const sampleRate = audioStream?.SampleRate ?? 0;

    if (sampleRate > 0) {
        const khz = Number((sampleRate / 1000).toFixed(1));

        sourceTechParts.push(`${khz} kHz`);
    }

    return [sourceCodecLabel, sourceTechParts.join(' / ')]
        .filter((part): part is string => part !== null && part.length > 0)
        .join(' · ');
}

/**
 * Format the audio quality badge for the Music screen (e.g. 'FLAC · 24-bit / 96 kHz' or 'FLAC → AAC · 320 kbps').
 * @param session - Active PlaybackSession.
 * @returns Concise audio quality badge string.
 */
function buildMusicAudioBadge(session: PlaybackSession): string {
    const sourceBadge = buildSourceAudioBadge(session);
    const delivered = resolveDeliveredStream(session);

    if (delivered?.isAudioTranscoded !== true) {
        return sourceBadge;
    }

    const targetCodecLabel = formatAudioCodecLabel(delivered.audioCodec);
    const kbpsLabel =
        delivered.audioBitrateBps !== null && delivered.audioBitrateBps > 0
            ? `${Math.round(delivered.audioBitrateBps / 1000)} kbps`
            : '';
    const targetBadge = [targetCodecLabel, kbpsLabel]
        .filter((part): part is string => part !== null && part.length > 0)
        .join(' · ');

    return (
        formatTransition(
            sourceBadge.length > 0 ? sourceBadge : null,
            targetBadge.length > 0 ? targetBadge : null
        ) ?? ''
    );
}

/**
 * Format a localized 'Track X of Y' counter when playing from a multi-track queue.
 * @param queue - Optional active PlaybackQueue.
 * @param locale - Active SupportedLocale.
 * @returns Localized track counter string or null.
 */
function resolveTrackCounter(
    queue: PlaybackQueue | undefined,
    locale: SupportedLocale
): string | null {
    if (
        queue === undefined ||
        queue.items.length <= 1 ||
        queue.currentIndex < 0
    ) {
        return null;
    }

    return t('trackOf', locale, {
        current: queue.currentIndex + 1,
        total: queue.items.length
    });
}

/**
 * Format an optional ProductionYear integer as a string, or empty string when absent/zero.
 * @param year - Optional Jellyfin ProductionYear.
 * @returns Stringified year or empty string.
 */
function formatYearString(year: number | null | undefined): string {
    return year !== null && year !== undefined && year !== 0
        ? String(year)
        : '';
}

/**
 * Project an active audio playback session, position, and lyrics into a frozen MusicViewModel.
 * @param session - Active PlaybackSession.
 * @param currentTimeSec - Current media time in seconds.
 * @param lyrics - Normalized SyncedLyricLine list for the active track.
 * @param serverAddress - Active Jellyfin server base URL.
 * @param options - Optional buffering, dimming, pause, locale, queue, and repeatMode parameters.
 * @returns Frozen MusicProjection or null when no item is loaded.
 */
export function buildMusicViewModel(
    session: PlaybackSession,
    currentTimeSec: number,
    lyrics: readonly SyncedLyricLine[],
    serverAddress: string,
    options?: MusicViewModelOptions
): MusicProjection | null {
    const item = session.item;

    if (item === null) {
        return null;
    }

    const effectivePosSec = ticksToSeconds(
        computePositionTicks(session, currentTimeSec)
    );
    const { durationSec } = resolveSessionDuration(session, item);
    const repeatMode = options?.repeatMode ?? 'RepeatNone';
    const locale = options?.locale ?? 'en';
    const queue = options?.queue;

    return Object.freeze({
        album: item.Album ?? '',
        artist: resolveItemArtistLabel(item),
        artworkUrl: resolveAudioArtworkUrl(item, serverAddress),
        audioBadge: buildMusicAudioBadge(session),
        durationLabel: formatDurationMmSs(durationSec),
        isBuffering: options?.isBuffering === true,
        isDimmed: options?.isDimmed === true,
        isPaused: options?.isPaused === true,
        lyrics: resolveActiveLyricsWindow(lyrics, effectivePosSec, durationSec),
        positionLabel: formatDurationMmSs(effectivePosSec),
        progressPercent: computeProgressPercent(effectivePosSec, durationSec),
        repeatMode,
        title: item.Name ?? '',
        trackCounter: resolveTrackCounter(queue, locale),
        upcomingTracks:
            queue !== undefined
                ? buildUpcomingTracks(queue, repeatMode, serverAddress)
                : Object.freeze([]),
        year: formatYearString(item.ProductionYear)
    });
}
