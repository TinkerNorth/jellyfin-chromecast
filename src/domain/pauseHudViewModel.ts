import { t, type SupportedLocale } from './i18n';
import { resolveItemLogoUrl } from './imageUrls';
import type { JellyfinItem } from './jellyfinTypes';
import { isLiveTvItem, ticksToSeconds } from './mediaSource';
import { computePositionTicks, type PlaybackSession } from './reporting';
import {
    formatDisplayName,
    formatEndsAtTime,
    formatMiscInfo,
    formatPlaybackRateText,
    formatRemainingTime,
    formatSubtitleOffsetLabel,
    formatTimestampLabel,
    resolveCurrentChapterName
} from './timeFormatting';

export type PauseChapterMarker = Readonly<{
    isActive: boolean;
    name: string;
    positionPct: number;
}>;

export interface PauseHudViewModel {
    readonly chapterName: string | null;
    readonly chapters: readonly PauseChapterMarker[];
    readonly cinemaIntroLabel: string | null;
    readonly durationLabel: string;
    readonly endsAtLabel: string;
    readonly isDimmed: boolean;
    readonly isLive: boolean;
    readonly isSyncPlay: boolean;
    readonly logoUrl: string | null;
    readonly playbackRateLabel: string | null;
    readonly positionLabel: string;
    readonly progressPercent: number;
    readonly remainingLabel: string;
    readonly sleepTimerLabel: string | null;
    readonly style: 'minimal' | 'rich';
    readonly subtitle: string;
    readonly subtitleOffsetLabel: string | null;
    readonly title: string;
    readonly transcodeReasonLabel: string | null;
}

export interface PauseHudOptions {
    readonly cinemaIntroFeatureTitle?: string | null;
    readonly clock24h?: boolean;
    readonly isDimmed: boolean;
    readonly isSyncPlay: boolean;
    readonly locale?: SupportedLocale;
    readonly nowMs?: number;
    readonly pauseHudStyle?: 'minimal' | 'rich';
    readonly playbackRate: number;
    readonly sleepTimerLabel?: string | null;
    readonly subtitleOffsetMs?: number;
    readonly transcodeReasonLabel?: string | null;
}

/**
 * Compute clamped integer progress percentage (0-100) for a media playback position.
 * @param positionSec - Current playback position in seconds.
 * @param durationSec - Total media duration in seconds.
 * @returns Integer progress percentage in [0, 100].
 */
export function computeProgressPercent(
    positionSec: number,
    durationSec: number
): number {
    if (durationSec <= 0) {
        return 0;
    }

    return Math.max(
        0,
        Math.min(100, Math.round((positionSec / durationSec) * 100))
    );
}

/**
 * Resolve effective total runtime in ticks and seconds for an active PlaybackSession and item.
 * @param session - Active PlaybackSession.
 * @param item - Active JellyfinItem.
 * @returns Effective runtimeTicks and durationSec.
 */
export function resolveSessionDuration(
    session: PlaybackSession,
    item: JellyfinItem
): Readonly<{ durationSec: number; runtimeTicks: number }> {
    const runtimeTicks =
        session.runtimeTicks > 0
            ? session.runtimeTicks
            : (item.RunTimeTicks ?? 0);

    return {
        durationSec: runtimeTicks > 0 ? ticksToSeconds(runtimeTicks) : 0,
        runtimeTicks
    };
}

/**
 * Collect sorted interior chapter starts strictly inside (0, durationSec).
 * @param item - Jellyfin item with optional Chapters metadata.
 * @param durationSec - Positive finite duration in seconds.
 * @returns Chronologically sorted interior chapter entries.
 */
function extractInteriorChapters(
    item: JellyfinItem | null,
    durationSec: number
): readonly Readonly<{ name: string; startSec: number }>[] {
    const chapters = item?.Chapters;

    if (
        chapters === null ||
        chapters === undefined ||
        chapters.length === 0 ||
        !Number.isFinite(durationSec) ||
        durationSec <= 0
    ) {
        return [];
    }

    const interior: { readonly name: string; readonly startSec: number }[] = [];

    for (const chapter of chapters) {
        const startTicks = chapter.StartPositionTicks;

        if (typeof startTicks !== 'number' || !Number.isFinite(startTicks)) {
            continue;
        }

        const startSec = ticksToSeconds(startTicks);

        if (startSec > 0 && startSec < durationSec) {
            interior.push({
                name: chapter.Name?.trim() ?? '',
                startSec
            });
        }
    }

    interior.sort((a, b) => a.startSec - b.startSec);

    return interior;
}

/**
 * Derive normalized timeline chapter tick markers strictly inside (0, durationSec) for the pause HUD scrub bar.
 * @param item - Jellyfin item with optional Chapters metadata, or null.
 * @param currentSec - Current playback position in seconds.
 * @param durationSec - Total media duration in seconds.
 * @returns Frozen array of PauseChapterMarker entries ordered chronologically.
 */
export function buildPauseChapterMarkers(
    item: JellyfinItem | null,
    currentSec: number,
    durationSec: number
): readonly PauseChapterMarker[] {
    const interior = extractInteriorChapters(item, durationSec);

    if (interior.length === 0) {
        return Object.freeze([]);
    }

    let activeIndex = -1;

    if (Number.isFinite(currentSec)) {
        for (const [idx, entry] of interior.entries()) {
            if (entry.startSec <= currentSec) {
                activeIndex = idx;
            }
        }
    }

    return Object.freeze(
        interior.map((entry, idx) =>
            Object.freeze({
                isActive: idx === activeIndex,
                name: entry.name,
                positionPct: Number(
                    ((entry.startSec / durationSec) * 100).toFixed(2)
                )
            })
        )
    );
}

/**
 * Format optional auxiliary badges (Cinema Intro, subtitle offset, sleep timer, transcode reason) for the pause HUD.
 * @param options - PauseHudOptions passed to buildPauseHudViewModel.
 * @param locale - Effective SupportedLocale.
 * @returns Frozen optional badge labels.
 */
function resolvePauseHudBadges(
    options: PauseHudOptions,
    locale: SupportedLocale
): Readonly<{
    cinemaIntroLabel: string | null;
    playbackRateLabel: string | null;
    sleepTimerLabel: string | null;
    subtitleOffsetLabel: string | null;
    transcodeReasonLabel: string | null;
}> {
    const playbackRateLabel =
        options.playbackRate !== 1
            ? formatPlaybackRateText(options.playbackRate)
            : null;
    const cinemaIntroTitle = options.cinemaIntroFeatureTitle ?? '';
    const cinemaIntroLabel =
        cinemaIntroTitle.length > 0
            ? t('cinemaIntroUpNext', locale, { title: cinemaIntroTitle })
            : null;
    const trimmedSleepLabel = options.sleepTimerLabel?.trim() ?? '';
    const offsetLabel =
        typeof options.subtitleOffsetMs === 'number'
            ? formatSubtitleOffsetLabel(options.subtitleOffsetMs)
            : '0.0s';
    const subtitleOffsetLabel =
        offsetLabel !== '0.0s'
            ? t('subtitleSyncLabel', locale, { offset: offsetLabel })
            : null;
    const trimmedTranscodeReason = options.transcodeReasonLabel?.trim() ?? '';

    return {
        cinemaIntroLabel,
        playbackRateLabel,
        sleepTimerLabel:
            trimmedSleepLabel.length > 0 ? trimmedSleepLabel : null,
        subtitleOffsetLabel,
        transcodeReasonLabel:
            trimmedTranscodeReason.length > 0 ? trimmedTranscodeReason : null
    };
}

/**
 * Resolve the secondary subtitle line displayed under the title in the pause HUD.
 * @param item - Active Jellyfin item.
 * @param locale - Active SupportedLocale.
 * @returns Series name for episodes when present, else formatted misc info.
 */
function resolvePauseSubtitle(
    item: JellyfinItem,
    locale: SupportedLocale
): string {
    const seriesName = item.SeriesName ?? '';

    return item.Type === 'Episode' && seriesName.length > 0
        ? seriesName
        : formatMiscInfo(item, locale);
}

/**
 * Project a paused video session into a frozen PauseHudViewModel.
 * @param session - Active PlaybackSession.
 * @param currentTimeSec - Current media time in seconds.
 * @param serverAddress - Active Jellyfin server base URL.
 * @param options - Dimming, SyncPlay, Cinema Intro, locale, clock, style, sleep timer, and playbackRate context.
 * @returns Frozen PauseHudViewModel or null when no item is loaded.
 */
export function buildPauseHudViewModel(
    session: PlaybackSession,
    currentTimeSec: number,
    serverAddress: string,
    options: PauseHudOptions
): PauseHudViewModel | null {
    const item = session.item;

    if (item === null) {
        return null;
    }

    const positionTicks = computePositionTicks(session, currentTimeSec);
    const effectivePosSec = ticksToSeconds(positionTicks);
    const { durationSec } = resolveSessionDuration(session, item);
    const isLive = isLiveTvItem(item, session.mediaSource);
    const locale = options.locale ?? 'en';
    const remainingSec =
        !isLive && durationSec > 0
            ? Math.max(0, durationSec - effectivePosSec)
            : 0;
    const endsAtLabel =
        options.nowMs !== undefined && options.nowMs > 0
            ? formatEndsAtTime(
                  options.nowMs,
                  remainingSec,
                  options.playbackRate,
                  options.clock24h === true,
                  locale
              )
            : '';
    const badges = resolvePauseHudBadges(options, locale);

    return Object.freeze({
        chapterName: resolveCurrentChapterName(item, positionTicks),
        chapters: isLive
            ? Object.freeze([])
            : buildPauseChapterMarkers(item, effectivePosSec, durationSec),
        cinemaIntroLabel: badges.cinemaIntroLabel,
        durationLabel: isLive ? '' : formatTimestampLabel(durationSec),
        endsAtLabel,
        isDimmed: options.isDimmed,
        isLive,
        isSyncPlay: options.isSyncPlay,
        logoUrl: resolveItemLogoUrl(item, serverAddress),
        playbackRateLabel: badges.playbackRateLabel,
        positionLabel: isLive ? '' : formatTimestampLabel(effectivePosSec),
        progressPercent: isLive
            ? 0
            : computeProgressPercent(effectivePosSec, durationSec),
        remainingLabel: formatRemainingTime(remainingSec, options.playbackRate),
        sleepTimerLabel: badges.sleepTimerLabel,
        style: options.pauseHudStyle ?? 'rich',
        subtitle: resolvePauseSubtitle(item, locale),
        subtitleOffsetLabel: badges.subtitleOffsetLabel,
        title: formatDisplayName(item),
        transcodeReasonLabel: badges.transcodeReasonLabel
    });
}
