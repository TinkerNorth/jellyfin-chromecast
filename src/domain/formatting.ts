import { t, type MessageKey, type SupportedLocale } from './i18n';
import type { JellyfinItem } from './jellyfinTypes';
import { isAudiobookItem, isLiveTvItem, isPhotoItem } from './mediaSource';
import { formatDisplayName } from './timeFormatting';

export {
    resolveBackdropImageUrl,
    resolveItemLogoUrl,
    resolveItemPosterUrl,
    resolveLogoImageUrl,
    resolvePosterAspect,
    resolvePrimaryImageUrl,
    resolveThumbnailImageUrl,
    type PosterAspect
} from './imageUrls';
export {
    buildAudiobookViewModel,
    buildLiveTvViewModel,
    buildMusicViewModel,
    buildPauseChapterMarkers,
    buildPauseHudViewModel,
    buildPhotoViewModel,
    buildUpcomingTracks,
    type AudiobookViewModel,
    type AudiobookViewModelOptions,
    type LiveTvViewModel,
    type MusicProjection,
    type MusicViewModelOptions,
    type PauseChapterMarker,
    type PauseHudOptions,
    type PauseHudViewModel,
    type PhotoViewModel,
    type PhotoViewModelOptions,
    type QueuePreviewItem
} from './mediaViewModels';
export {
    buildMediaBadges,
    buildPlaybackStats,
    type PlaybackStatsSummary,
    type PlaybackTelemetryInput
} from './playbackStats';
export {
    formatClockTime,
    formatDisplayName,
    formatDurationMmSs,
    formatEndsAtTime,
    formatMiscInfo,
    formatRemainingDuration,
    formatRemainingTime,
    formatRunningTime,
    formatSubtitleOffsetLabel,
    formatTimestampLabel,
    resolveCurrentChapterName
} from './timeFormatting';

export type PlayedIndicatorState =
    | Readonly<{ count: number; kind: 'count' }>
    | Readonly<{ kind: 'hidden' }>
    | Readonly<{ kind: 'played' }>;

export interface ProgressBarState {
    readonly percentage: number;
    readonly visible: boolean;
}

export type CriticVerdict = 'fresh' | 'rotten' | null;

/**
 * Determine which played/unplayed badge should appear on an item's artwork.
 * @param item - Jellyfin item.
 * @returns Frozen PlayedIndicatorState.
 */
export function resolvePlayedIndicator(
    item: JellyfinItem
): PlayedIndicatorState {
    const userData = item.UserData;

    if (userData === null || userData === undefined) {
        return Object.freeze({ kind: 'hidden' });
    }

    if (userData.Played === true) {
        return Object.freeze({ kind: 'played' });
    }

    if (
        userData.UnplayedItemCount !== null &&
        userData.UnplayedItemCount !== undefined &&
        userData.UnplayedItemCount > 0
    ) {
        return Object.freeze({
            count: userData.UnplayedItemCount,
            kind: 'count'
        });
    }

    return Object.freeze({ kind: 'hidden' });
}

/**
 * Derive progress bar visibility and clamped percentage for an item.
 * @param item - Jellyfin item.
 * @returns Frozen ProgressBarState.
 */
export function resolveProgressBarState(item: JellyfinItem): ProgressBarState {
    const pct = item.UserData?.PlayedPercentage;

    if (
        pct === null ||
        pct === undefined ||
        !Number.isFinite(pct) ||
        pct <= 0 ||
        pct >= 100
    ) {
        return Object.freeze({ percentage: 0, visible: false });
    }

    return Object.freeze({
        percentage: Math.max(0, Math.min(100, Math.round(pct))),
        visible: true
    });
}

/**
 * Map a Rotten Tomatoes critic score to 'fresh', 'rotten', or null.
 * @param criticRating - Numeric critic score (0-100).
 * @returns CriticVerdict.
 */
export function resolveCriticVerdict(
    criticRating: number | null | undefined
): CriticVerdict {
    if (criticRating === null || criticRating === undefined) {
        return null;
    }

    return criticRating >= 60 ? 'fresh' : 'rotten';
}

/**
 * Resolve the localized loading status MessageKey appropriate for a Jellyfin item or Cinema Intro.
 * @param item - Optional Jellyfin item being loaded.
 * @param isCinemaIntro - True when loading a Cinema Intro pre-roll.
 * @returns Matching loading MessageKey.
 */
export function resolveLoadingStatusKey(
    item: JellyfinItem | null | undefined,
    isCinemaIntro = false
): MessageKey {
    if (isCinemaIntro) {
        return 'loadingIntro';
    }

    if (item === null || item === undefined) {
        return 'loadingVideo';
    }

    if (isPhotoItem(item)) {
        return 'loadingPhoto';
    }

    if (isAudiobookItem(item)) {
        return 'loadingAudiobook';
    }

    if (isLiveTvItem(item)) {
        return 'loadingChannel';
    }

    if (item.Type === 'Movie') {
        return 'loadingMovie';
    }

    if (item.Type === 'Episode') {
        return 'loadingEpisode';
    }

    if (item.Type === 'Audio' || item.MediaType?.toLowerCase() === 'audio') {
        return 'loadingAudio';
    }

    return 'loadingVideo';
}

/**
 * Format an active playback/listening/viewing Cast status string, falling back to Ready to Cast when title is blank.
 * @param title - Trimmed display title.
 * @param activeKey - MessageKey used when not paused.
 * @param isPaused - Whether playback is paused.
 * @param locale - Active SupportedLocale.
 * @returns Localized Cast application state string.
 */
function formatTitledPlayStatus(
    title: string,
    activeKey: 'statusListening' | 'statusPlaying' | 'statusViewing',
    isPaused: boolean,
    locale: SupportedLocale
): string {
    if (title.length === 0) {
        return t('statusReadyToCast', locale);
    }

    return t(isPaused ? 'statusPaused' : activeKey, locale, { title });
}

/**
 * Format concise localized Cast receiver application state text for Google Home and Cast media tiles.
 * @param params - Active UI mode, optional item, pause state, SyncPlay group name, and locale.
 * @returns Localized application status string.
 */
export function formatCastApplicationState(
    params: Readonly<{
        groupName?: string | null;
        isPaused?: boolean;
        item?: JellyfinItem | null;
        locale: SupportedLocale;
        mode: string;
    }>
): string {
    const title =
        params.item !== null && params.item !== undefined
            ? formatDisplayName(params.item).trim()
            : '';
    const isPaused = params.isPaused === true;

    switch (params.mode) {
        case 'syncplay_lobby': {
            const trimmedGroup = params.groupName?.trim() ?? '';
            const group =
                trimmedGroup.length > 0
                    ? trimmedGroup
                    : t('syncPlayLobbyTitle', params.locale);

            return t('statusSyncPlay', params.locale, { group });
        }
        case 'loading':
            return title.length > 0
                ? t('statusLoading', params.locale, { title })
                : t('statusReadyToCast', params.locale);
        case 'audiobook':
        case 'music':
            return formatTitledPlayStatus(
                title,
                'statusListening',
                isPaused,
                params.locale
            );
        case 'photo':
            return formatTitledPlayStatus(
                title,
                'statusViewing',
                isPaused,
                params.locale
            );
        case 'details':
            return title.length > 0
                ? t('statusViewing', params.locale, { title })
                : t('statusReadyToCast', params.locale);
        case 'playback':
            return formatTitledPlayStatus(
                title,
                'statusPlaying',
                isPaused,
                params.locale
            );
        default:
            return t('statusReadyToCast', params.locale);
    }
}
