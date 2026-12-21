import {
    formatTranscodeReasonSummary,
    resolveDeliveredStream
} from './deliveredStream';
import {
    buildMediaBadges,
    formatDisplayName,
    formatMiscInfo,
    resolveBackdropImageUrl,
    resolveCriticVerdict,
    resolveItemLogoUrl,
    resolveItemPosterUrl,
    resolveLoadingStatusKey,
    resolvePlayedIndicator,
    resolvePosterAspect,
    resolveProgressBarState,
    resolveThumbnailImageUrl
} from './formatting';
import { t, type SupportedLocale } from './i18n';
import type { JellyfinItem } from './jellyfinTypes';
import { isAudiobookItem, isLiveTvItem, isPhotoItem } from './mediaSource';
import { getNextQueueItem } from './queue';
import type {
    BootStage,
    BootViewModel,
    DetailsViewModel,
    LoadingViewModel,
    RebufferCapsuleViewModel,
    ReceiverState,
    RecoveryErrorState,
    SyncPlayLobbyViewModel,
    UpNextViewModel
} from './state';

export const BUFFERING_DEBOUNCE_MS = 300;
const MS_PER_MINUTE = 60_000;

/**
 * Format the active sleep timer into a localized badge label, or null when inactive.
 * @param sleepTimer - Active SleepTimerState, or null.
 * @param locale - Active SupportedLocale.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Localized sleep timer label or null.
 */
export function formatSleepTimerLabel(
    sleepTimer: ReceiverState['sleepTimer'],
    locale: SupportedLocale,
    nowMs: number
): string | null {
    if (sleepTimer === null) {
        return null;
    }

    if (sleepTimer.mode === 'end_of_item') {
        return t('sleepTimerEndOfItem', locale);
    }

    const remainingMs = (sleepTimer.expiresAtMs ?? nowMs) - nowMs;
    const minutes = Math.max(1, Math.ceil(remainingMs / MS_PER_MINUTE));

    return t('sleepTimerMinutes', locale, { minutes });
}

/**
 * Resolve the localized status label for an active non-ready BootStage.
 * @param stage - Active non-ready BootStage.
 * @param locale - Active SupportedLocale.
 * @returns Frozen BootViewModel.
 */
export function buildBootViewModel(
    stage: Exclude<BootStage, 'ready'>,
    locale: SupportedLocale
): BootViewModel {
    const statusKey =
        stage === 'checking_tv'
            ? 'bootCheckingTv'
            : stage === 'contacting_jellyfin'
              ? 'bootContactingJellyfin'
              : 'bootStartingUp';

    return Object.freeze({
        stage,
        statusLabel: t(statusKey, locale)
    });
}

/**
 * Resolve the concise localized uppercase media noun displayed on skeleton loading cards.
 * @param item - Optional Jellyfin item being loaded.
 * @param isCinemaIntro - True when loading a Cinema Intro pre-roll.
 * @param isLiveTv - True when loading a Live TV channel or infinite stream.
 * @param locale - Active SupportedLocale.
 * @returns Localized uppercase noun label.
 */
function resolveMediaNoun(
    item: JellyfinItem | null,
    isCinemaIntro: boolean,
    isLiveTv: boolean,
    locale: SupportedLocale
): string {
    if (isCinemaIntro) {
        return t('mediaNounCinemaIntro', locale);
    }

    if (isLiveTv) {
        return t('mediaNounLiveTv', locale);
    }

    if (item === null) {
        return t('mediaNounVideo', locale);
    }

    if (isPhotoItem(item)) {
        return t('mediaNounPhoto', locale);
    }

    if (isAudiobookItem(item)) {
        return t('mediaNounAudiobook', locale);
    }

    if (item.Type === 'Movie') {
        return t('mediaNounMovie', locale);
    }

    if (item.Type === 'Episode') {
        return t('mediaNounEpisode', locale);
    }

    if (item.Type === 'Audio' || item.MediaType?.toLowerCase() === 'audio') {
        return t('mediaNounTrack', locale);
    }

    return t('mediaNounVideo', locale);
}

/**
 * Build a pure DetailsViewModel from loaded item details and preloaded artwork.
 * @param state - Current ReceiverState.
 * @returns Frozen DetailsViewModel or null.
 */
export function buildDetailsViewModel(
    state: ReceiverState
): DetailsViewModel | null {
    if (state.details === null) {
        return null;
    }

    const { backdropUrl, item, logoUrl, posterUrl } = state.details;

    return Object.freeze({
        aspect: resolvePosterAspect(item),
        backdropUrl,
        communityRating:
            item.CommunityRating !== null && item.CommunityRating !== undefined
                ? item.CommunityRating.toFixed(1)
                : null,
        criticRating:
            item.CriticRating !== null && item.CriticRating !== undefined
                ? item.CriticRating.toString()
                : null,
        criticVerdict: resolveCriticVerdict(item.CriticRating),
        genres: item.Genres?.join(' / ') ?? '',
        isLoading: state.detailsLoadingItemId !== null,
        logoUrl,
        miscInfo: formatMiscInfo(item, state.locale),
        overview: item.Overview ?? '',
        playedIndicator: resolvePlayedIndicator(item),
        posterUrl,
        progressBar: resolveProgressBarState(item),
        tagline: item.Taglines?.[0]?.trim() ?? '',
        title: formatDisplayName(item)
    });
}

/**
 * Resolve a localized plain-English summary explaining why the active session is transcoding or remuxing.
 * @param state - Current ReceiverState.
 * @returns Localized transcode reason summary string, or null for DirectPlay or when no mediaSource is active.
 */
export function resolveSessionTranscodeReasonLabel(
    state: ReceiverState
): string | null {
    const delivered = resolveDeliveredStream(state.session, state.telemetry);

    if (delivered === null || state.session.mediaSource === null) {
        return null;
    }

    return formatTranscodeReasonSummary(
        {
            deliveredAudioCodec: delivered.audioCodec,
            playMethod: state.session.playMethod,
            sourceAudioCodec: delivered.sourceAudioCodec,
            transcodingUrl: state.session.mediaSource.TranscodingUrl ?? null
        },
        state.locale
    );
}

/**
 * Build the Stage 4 branded loading HUD model while resolving or buffering initial video frames.
 * @param state - Current ReceiverState.
 * @param serverAddress - Active Jellyfin server URL.
 * @param transcodeReasonLabel - Optional localized transcode reason summary for the active session.
 * @returns Frozen LoadingViewModel.
 */
export function buildLoadingViewModel(
    state: ReceiverState,
    serverAddress: string,
    transcodeReasonLabel: string | null
): LoadingViewModel {
    const activeItem = state.pendingItem ?? state.session.item;
    const isCinemaIntro = state.cinemaIntroFeatureTitle !== null;
    const isLiveTv = isLiveTvItem(activeItem, state.session.mediaSource);
    const statusKey = resolveLoadingStatusKey(activeItem, isCinemaIntro);
    const hasRecoveryReason =
        state.recoveryReason !== null && state.recoveryReason.length > 0;
    const statusLabel = hasRecoveryReason
        ? t('optimizingStream', state.locale)
        : t(statusKey, state.locale);
    const badges =
        state.session.mediaSource !== null
            ? buildMediaBadges(state.session, state.telemetry)
            : Object.freeze([]);

    return Object.freeze({
        aspect: resolvePosterAspect(activeItem),
        backdropUrl: resolveBackdropImageUrl(activeItem, serverAddress),
        badges,
        isCinemaIntro,
        isLiveTv,
        logoUrl: resolveItemLogoUrl(activeItem, serverAddress),
        mediaNoun: resolveMediaNoun(
            activeItem,
            isCinemaIntro,
            isLiveTv,
            state.locale
        ),
        posterUrl: resolveItemPosterUrl(activeItem, serverAddress),
        recoveryReason: state.recoveryReason,
        statusLabel,
        subtitle:
            activeItem !== null ? formatMiscInfo(activeItem, state.locale) : '',
        tagline: activeItem?.Taglines?.[0]?.trim() ?? '',
        title:
            activeItem !== null
                ? formatDisplayName(activeItem)
                : t('loadingVideo', state.locale),
        transcodeReasonLabel
    });
}

/**
 * Build the mid-playback translucent rebuffer, stream-optimization, or SyncPlay resync capsule.
 * @param state - Current ReceiverState.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen RebufferCapsuleViewModel or null.
 */
export function buildRebufferCapsuleViewModel(
    state: ReceiverState,
    nowMs: number
): RebufferCapsuleViewModel | null {
    if (!state.hasRenderedFirstFrame) {
        return null;
    }

    if (state.recoveryReason !== null && state.recoveryReason.length > 0) {
        return Object.freeze({
            accent: 'amber',
            badge: null,
            label: t('optimizingStream', state.locale),
            sublabel: state.recoveryReason
        });
    }

    if (
        state.syncPlay.pendingSyncUntilMs !== null &&
        nowMs < state.syncPlay.pendingSyncUntilMs
    ) {
        return Object.freeze({
            accent: 'violet',
            badge: 'SYNCPLAY',
            label: t('syncPlayResyncing', state.locale),
            sublabel: null
        });
    }

    if (
        state.syncPlay.groupId !== null &&
        state.syncPlay.groupState === 'waiting'
    ) {
        return Object.freeze({
            accent: 'violet',
            badge: 'SYNCPLAY',
            label: t('syncPlayWaiting', state.locale),
            sublabel: null
        });
    }

    if (
        state.phase === 'buffering' &&
        state.bufferingSinceMs !== null &&
        nowMs - state.bufferingSinceMs >= BUFFERING_DEBOUNCE_MS
    ) {
        return Object.freeze({
            accent: 'frost',
            badge: null,
            label: t('bufferingVideo', state.locale),
            sublabel: null
        });
    }

    return null;
}

/**
 * Build the SyncPlay Watch Party lobby card view model when idle in a SyncPlay group.
 * @param state - Current ReceiverState.
 * @param activeItem - Active or queued Jellyfin item, if any.
 * @param serverAddress - Active Jellyfin server URL.
 * @returns Frozen SyncPlayLobbyViewModel.
 */
export function buildSyncPlayLobbyViewModel(
    state: ReceiverState,
    activeItem: JellyfinItem | null,
    serverAddress: string
): SyncPlayLobbyViewModel {
    const trimmedGroupName = state.syncPlay.groupName?.trim() ?? '';

    return Object.freeze({
        backdropUrl: resolveBackdropImageUrl(activeItem, serverAddress),
        groupName:
            trimmedGroupName.length > 0
                ? trimmedGroupName
                : t('syncPlayLobbyTitle', state.locale),
        itemSubtitle:
            activeItem !== null ? formatMiscInfo(activeItem, state.locale) : '',
        itemTitle: activeItem !== null ? formatDisplayName(activeItem) : null,
        participants: state.syncPlay.participants,
        statusLabel: t('syncPlayWaiting', state.locale)
    });
}

/**
 * Build the TV Up-Next preview card view model during active video credits or final countdown.
 * @param state - Current ReceiverState.
 * @param isVideoPlayback - True when active video playback is on screen.
 * @param serverAddress - Active Jellyfin server URL.
 * @returns Frozen UpNextViewModel or null.
 */
export function buildUpNextViewModel(
    state: ReceiverState,
    isVideoPlayback: boolean,
    serverAddress: string
): UpNextViewModel | null {
    if (
        !state.preferences.showUpNext ||
        !isVideoPlayback ||
        state.upNextCountdownSec === null
    ) {
        return null;
    }

    const nextEntry = getNextQueueItem(state.queue, state.repeatMode);

    if (nextEntry === null) {
        return null;
    }

    const nextItem = nextEntry.item;

    return Object.freeze({
        artworkUrl: resolveThumbnailImageUrl(nextItem, serverAddress),
        countdownSec: state.upNextCountdownSec,
        subtitle: nextItem.SeriesName ?? formatMiscInfo(nextItem, state.locale),
        title: formatDisplayName(nextItem)
    });
}

/**
 * Compute the remaining whole-second countdown for an active RecoveryErrorState deadline.
 * @param recoveryError - Active RecoveryErrorState, or null when no error screen is shown.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Whole seconds remaining (minimum 1 while future, 0 once elapsed) or null when no deadline exists.
 */
export function resolveErrorCountdownSec(
    recoveryError: RecoveryErrorState | null,
    nowMs: number
): number | null {
    if (recoveryError === null) {
        return null;
    }

    const deadline =
        recoveryError.nextRetryAtMs ??
        recoveryError.skipNextAtMs ??
        recoveryError.autoReturnAtMs;

    if (deadline === undefined) {
        return null;
    }

    if (deadline <= nowMs) {
        return 0;
    }

    return Math.max(1, Math.ceil((deadline - nowMs) / 1_000));
}
