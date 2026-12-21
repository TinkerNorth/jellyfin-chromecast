import type { JellyfinItem } from '../jellyfin/types';
import { formatBreadcrumbTrail } from './breadcrumbs';
import {
    formatTranscodeReasonSummary,
    resolveDeliveredStream
} from './deliveredStream';
import {
    buildAudiobookViewModel,
    buildLiveTvViewModel,
    buildMediaBadges,
    buildMusicViewModel,
    buildPauseHudViewModel,
    buildPhotoViewModel,
    buildPlaybackStats,
    formatCastApplicationState,
    formatDisplayName,
    formatMiscInfo,
    formatTimestampLabel,
    resolveBackdropImageUrl,
    resolveCriticVerdict,
    resolveCurrentChapterName,
    resolveItemLogoUrl,
    resolveItemPosterUrl,
    resolveLoadingStatusKey,
    resolvePlayedIndicator,
    resolvePosterAspect,
    resolveProgressBarState,
    resolveThumbnailImageUrl
} from './formatting';
import { formatAmbientDate, t, type SupportedLocale } from './i18n';
import {
    isAudiobookItem,
    isLiveTvItem,
    isPhotoItem,
    secondsToTicks
} from './mediaSource';
import { getNextQueueItem } from './queue';
import type {
    BootStage,
    BootViewModel,
    BrowseShelfItem,
    DetailsViewModel,
    LoadingViewModel,
    RebufferCapsuleViewModel,
    ReceiverState,
    ReceiverViewModel,
    RecoveryErrorState,
    SyncPlayLobbyViewModel,
    UpNextViewModel
} from './state';

const BUFFERING_DEBOUNCE_MS = 300;
const EMPTY_BROWSE_SHELF: readonly BrowseShelfItem[] = Object.freeze([]);
const MAX_VISIBLE_BREADCRUMBS = 6;
const MS_PER_MINUTE = 60_000;
const WS_RECONNECT_BADGE_MIN_ATTEMPT = 2;

/**
 * Format the active sleep timer into a localized badge label, or null when inactive.
 * @param sleepTimer - Active SleepTimerState, or null.
 * @param locale - Active SupportedLocale.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Localized sleep timer label or null.
 */
function formatSleepTimerLabel(
    sleepTimer: ReceiverState['sleepTimer'],
    locale: SupportedLocale,
    nowMs: number
): string | null {
    if (!sleepTimer) {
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
function buildBootViewModel(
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
 * Resolve the concise uppercase media noun displayed on skeleton loading cards.
 * @param item - Optional Jellyfin item being loaded.
 * @param isCinemaIntro - True when loading a Cinema Intro pre-roll.
 * @param isLiveTv - True when loading a Live TV channel or infinite stream.
 * @returns Uppercase noun label.
 */
function resolveMediaNoun(
    item: JellyfinItem | null,
    isCinemaIntro: boolean,
    isLiveTv: boolean
): string {
    if (isCinemaIntro) {
        return 'CINEMA INTRO';
    }

    if (isLiveTv) {
        return 'LIVE TV';
    }

    if (!item) {
        return 'VIDEO';
    }

    if (isPhotoItem(item)) {
        return 'PHOTO';
    }

    if (isAudiobookItem(item)) {
        return 'AUDIOBOOK';
    }

    if (item.Type === 'Movie') {
        return 'MOVIE';
    }

    if (item.Type === 'Episode') {
        return 'EPISODE';
    }

    if (item.Type === 'Audio' || item.MediaType?.toLowerCase() === 'audio') {
        return 'TRACK';
    }

    return 'VIDEO';
}

/**
 * Build a pure DetailsViewModel from loaded item details and preloaded artwork.
 * @param state - Current ReceiverState.
 * @returns Frozen DetailsViewModel or null.
 */
function buildDetailsViewModel(state: ReceiverState): DetailsViewModel | null {
    if (!state.details) {
        return null;
    }

    const { backdropUrl, item, logoUrl, posterUrl } = state.details;

    return Object.freeze({
        aspect: resolvePosterAspect(item),
        backdropUrl,
        communityRating:
            item.CommunityRating != null
                ? item.CommunityRating.toFixed(1)
                : null,
        criticRating:
            item.CriticRating != null ? item.CriticRating.toString() : null,
        criticVerdict: resolveCriticVerdict(item.CriticRating),
        genres: item.Genres?.join(' / ') ?? '',
        isLoading: state.detailsLoadingItemId !== null,
        logoUrl,
        miscInfo: formatMiscInfo(item),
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
function resolveSessionTranscodeReasonLabel(
    state: ReceiverState
): string | null {
    const delivered = resolveDeliveredStream(state.session, state.telemetry);

    if (!delivered || !state.session.mediaSource) {
        return null;
    }

    return formatTranscodeReasonSummary(
        {
            deliveredAudioCodec: delivered.audioCodec,
            playMethod: state.session.playMethod,
            sourceAudioCodec: delivered.sourceAudioCodec,
            transcodingUrl: state.session.mediaSource.TranscodingUrl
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
function buildLoadingViewModel(
    state: ReceiverState,
    serverAddress: string,
    transcodeReasonLabel: string | null
): LoadingViewModel {
    const activeItem = state.pendingItem ?? state.session.item;
    const isCinemaIntro = state.cinemaIntroFeatureTitle !== null;
    const isLiveTv = isLiveTvItem(activeItem, state.session.mediaSource);
    const statusKey = resolveLoadingStatusKey(activeItem, isCinemaIntro);
    const statusLabel = state.recoveryReason
        ? t('optimizingStream', state.locale)
        : t(statusKey, state.locale);
    const badges = state.session.mediaSource
        ? buildMediaBadges(state.session, state.telemetry)
        : Object.freeze([]);

    return Object.freeze({
        aspect: resolvePosterAspect(activeItem),
        backdropUrl: resolveBackdropImageUrl(activeItem, serverAddress),
        badges,
        isCinemaIntro,
        isLiveTv,
        logoUrl: resolveItemLogoUrl(activeItem, serverAddress),
        mediaNoun: resolveMediaNoun(activeItem, isCinemaIntro, isLiveTv),
        posterUrl: resolveItemPosterUrl(activeItem, serverAddress),
        recoveryReason: state.recoveryReason,
        statusLabel,
        subtitle: activeItem ? formatMiscInfo(activeItem) : '',
        tagline: activeItem?.Taglines?.[0]?.trim() ?? '',
        title: activeItem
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
function buildRebufferCapsuleViewModel(
    state: ReceiverState,
    nowMs: number
): RebufferCapsuleViewModel | null {
    if (!state.hasRenderedFirstFrame) {
        return null;
    }

    if (state.recoveryReason) {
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
function buildSyncPlayLobbyViewModel(
    state: ReceiverState,
    activeItem: JellyfinItem | null,
    serverAddress: string
): SyncPlayLobbyViewModel {
    const trimmedGroupName = state.syncPlay.groupName?.trim() ?? '';

    return Object.freeze({
        backdropUrl: resolveBackdropImageUrl(activeItem, serverAddress),
        groupName: trimmedGroupName || t('syncPlayLobbyTitle', state.locale),
        itemSubtitle: activeItem ? formatMiscInfo(activeItem) : '',
        itemTitle: activeItem ? formatDisplayName(activeItem) : null,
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
function buildUpNextViewModel(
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

    if (!nextEntry) {
        return null;
    }

    const nextItem = nextEntry.item;

    return Object.freeze({
        artworkUrl: resolveThumbnailImageUrl(nextItem, serverAddress),
        countdownSec: state.upNextCountdownSec,
        subtitle: nextItem.SeriesName ?? formatMiscInfo(nextItem),
        title: formatDisplayName(nextItem)
    });
}

/**
 * Compute the remaining whole-second countdown for an active RecoveryErrorState deadline.
 * @param recoveryError - Active RecoveryErrorState, or null when no error screen is shown.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Whole seconds remaining (minimum 1 while future, 0 once elapsed) or null when no deadline exists.
 */
function resolveErrorCountdownSec(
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

/**
 * Purely project ReceiverState into a complete frozen UI view model.
 * @param state - Current immutable ReceiverState.
 * @param nowMs - Current timestamp in milliseconds for expiring HUD overlays (defaults to 0).
 * @returns Frozen ReceiverViewModel.
 */
export function deriveViewModel(
    state: ReceiverState,
    nowMs = 0
): ReceiverViewModel {
    const serverAddress = state.auth?.serverAddress ?? '';
    const activeItem = state.session.item ?? state.pendingItem;
    const isPlayerActive =
        state.phase === 'loading' ||
        state.phase === 'buffering' ||
        state.phase === 'playing' ||
        state.phase === 'paused';
    const isPhoto = isPhotoItem(activeItem);
    const isAudiobook = isAudiobookItem(activeItem);
    const isAudioItem =
        !isAudiobook && activeItem?.MediaType?.toLowerCase() === 'audio';

    let boot: BootViewModel | null = null;
    let mode: ReceiverViewModel['mode'];

    if (
        state.bootStage !== 'ready' &&
        state.phase === 'idle' &&
        state.recoveryError === null &&
        state.overlayIntent !== 'details' &&
        state.detailsLoadingItemId === null &&
        state.syncPlay.groupId === null
    ) {
        mode = 'boot';
        boot = buildBootViewModel(state.bootStage, state.locale);
    } else if (state.recoveryError !== null) {
        mode = 'error';
    } else if (isPhoto && state.phase !== 'idle') {
        mode = state.phase === 'resolving' ? 'loading' : 'photo';
    } else if (isAudiobook && isPlayerActive) {
        mode = 'audiobook';
    } else if (isAudioItem && isPlayerActive) {
        mode = 'music';
    } else if (
        state.phase === 'resolving' ||
        ((state.phase === 'loading' || state.phase === 'buffering') &&
            !state.hasRenderedFirstFrame)
    ) {
        mode = 'loading';
    } else if (isPlayerActive) {
        mode = 'playback';
    } else if (state.syncPlay.groupId !== null) {
        mode = 'syncplay_lobby';
    } else if (
        state.overlayIntent === 'details' &&
        (state.details !== null || state.detailsLoadingItemId !== null)
    ) {
        mode = 'details';
    } else {
        mode = 'waiting';
    }

    const isPauseDimmed =
        state.phase === 'paused' &&
        state.preferences.pauseDimDelaySec > 0 &&
        state.pausedSinceMs !== null &&
        nowMs - state.pausedSinceMs >=
            state.preferences.pauseDimDelaySec * 1_000;
    const isDebouncedBuffering =
        state.phase === 'buffering' &&
        state.bufferingSinceMs !== null &&
        nowMs - state.bufferingSinceMs >= BUFFERING_DEBOUNCE_MS;
    const isBadgesWindowActive =
        (state.phase === 'paused' && !isPauseDimmed) ||
        (state.mediaBadgesVisibleUntilMs > 0 &&
            nowMs <= state.mediaBadgesVisibleUntilMs);
    const showMediaBadges =
        mode === 'playback' &&
        state.preferences.showCodecBadges &&
        isBadgesWindowActive;
    const segmentToast =
        state.segmentToast && nowMs <= state.segmentToast.expiresAtMs
            ? state.segmentToast.label
            : null;
    const osdToast =
        state.preferences.showOsdToasts &&
        state.osdToast !== null &&
        nowMs <= state.osdToast.expiresAtMs
            ? state.osdToast
            : null;
    const trickplay =
        state.trickplayPreview &&
        state.trickplayBlobUrl &&
        nowMs <= state.trickplayVisibleUntilMs
            ? Object.freeze({
                  ...state.trickplayPreview,
                  url: state.trickplayBlobUrl
              })
            : null;
    const trickplayChapterName = trickplay
        ? resolveCurrentChapterName(
              state.session.item,
              secondsToTicks(trickplay.timestampSec)
          )
        : null;
    const cinemaIntroBanner =
        mode === 'playback' &&
        state.cinemaIntroFeatureTitle !== null &&
        state.mediaBadgesVisibleUntilMs > 0 &&
        nowMs <= state.mediaBadgesVisibleUntilMs
            ? t('cinemaIntroUpNext', state.locale, {
                  title: state.cinemaIntroFeatureTitle
              })
            : null;
    const sleepTimerLabel = formatSleepTimerLabel(
        state.sleepTimer,
        state.locale,
        nowMs
    );
    const sessionTranscodeReasonLabel =
        resolveSessionTranscodeReasonLabel(state);
    const ambientDate =
        state.preferences.showAmbientDate &&
        state.ambientClock.length > 0 &&
        nowMs > 0
            ? formatAmbientDate(nowMs, state.locale) || null
            : null;
    const clientSubtitleActive = state.session.hasActiveClientSubtitle;
    const hasClientSubtitle = mode === 'playback' && clientSubtitleActive;
    const effectiveSubtitleOffsetMs = clientSubtitleActive
        ? state.subtitleOffsetMs
        : 0;
    const pauseHud =
        mode === 'playback' && state.phase === 'paused'
            ? buildPauseHudViewModel(
                  state.session,
                  state.currentMediaTimeSec,
                  serverAddress,
                  {
                      cinemaIntroFeatureTitle: state.cinemaIntroFeatureTitle,
                      clock24h: state.preferences.ambientClock24h,
                      isDimmed: isPauseDimmed,
                      isSyncPlay: state.syncPlay.groupId !== null,
                      locale: state.locale,
                      nowMs,
                      pauseHudStyle: state.preferences.pauseHudStyle,
                      playbackRate: state.playbackRate,
                      sleepTimerLabel,
                      subtitleOffsetMs: effectiveSubtitleOffsetMs,
                      transcodeReasonLabel: sessionTranscodeReasonLabel
                  }
              )
            : null;
    const castAppStatusText = formatCastApplicationState({
        groupName: state.syncPlay.groupName,
        isPaused: state.phase === 'paused',
        item: mode === 'details' ? (state.details?.item ?? null) : activeItem,
        locale: state.locale,
        mode
    });
    const liveTv =
        mode === 'playback' &&
        state.phase !== 'paused' &&
        isLiveTvItem(activeItem, state.session.mediaSource) &&
        isBadgesWindowActive
            ? buildLiveTvViewModel(
                  activeItem,
                  serverAddress,
                  nowMs,
                  state.preferences.ambientClock24h,
                  state.locale
              )
            : null;

    return Object.freeze({
        ambientClock: state.ambientClock,
        ambientDate,
        ambientMinimalMode: state.preferences.ambientMinimalMode,
        audiobook:
            mode === 'audiobook'
                ? buildAudiobookViewModel(
                      state.session,
                      state.currentMediaTimeSec,
                      serverAddress,
                      {
                          isBuffering: isDebouncedBuffering,
                          isDimmed: isPauseDimmed,
                          isPaused: state.phase === 'paused',
                          locale: state.locale,
                          playbackRate: state.playbackRate
                      }
                  )
                : null,
        boot,
        breadcrumbs: formatBreadcrumbTrail(
            state.breadcrumbs,
            MAX_VISIBLE_BREADCRUMBS
        ),
        browseShelf:
            mode === 'waiting' && !state.preferences.ambientMinimalMode
                ? state.browseItems
                : EMPTY_BROWSE_SHELF,
        castAppStatusText,
        cinemaIntroBanner,
        connectedSenderCount: state.connectedSenderCount,
        customAccentHex: state.preferences.customAccentHex,
        details: buildDetailsViewModel(state),
        detailsLoading:
            state.detailsLoadingItemId !== null && state.details === null,
        errorBanner: state.errorBanner,
        errorCountdownSec: resolveErrorCountdownSec(state.recoveryError, nowMs),
        hasClientSubtitle,
        isMuted: state.volume.muted,
        isShuttingDown: state.isShuttingDown,
        liveTv,
        loaderStyle: state.preferences.loaderStyle,
        loading:
            mode === 'loading'
                ? buildLoadingViewModel(
                      state,
                      serverAddress,
                      sessionTranscodeReasonLabel
                  )
                : null,
        locale: state.locale,
        lyricsFontSize: state.preferences.lyricsFontSize,
        mediaBadges: showMediaBadges
            ? buildMediaBadges(state.session, state.telemetry)
            : Object.freeze([]),
        mode,
        music:
            mode === 'music'
                ? buildMusicViewModel(
                      state.session,
                      state.currentMediaTimeSec,
                      state.lyrics,
                      serverAddress,
                      {
                          isBuffering: isDebouncedBuffering,
                          isDimmed: isPauseDimmed,
                          isPaused: state.phase === 'paused',
                          locale: state.locale,
                          queue: state.queue,
                          repeatMode: state.repeatMode
                      }
                  )
                : null,
        osdToast,
        pauseHud,
        photo:
            mode === 'photo'
                ? buildPhotoViewModel(activeItem, serverAddress, {
                      accessToken: state.auth?.accessToken,
                      captionVisible:
                          state.phase === 'paused' ||
                          (state.photoCaptionVisibleUntilMs > 0 &&
                              nowMs <= state.photoCaptionVisibleUntilMs),
                      isPaused: state.phase === 'paused',
                      kenBurns: state.preferences.photoKenBurns,
                      queue: state.queue,
                      repeatMode: state.repeatMode
                  })
                : null,
        playerBackdropUrl: resolveBackdropImageUrl(activeItem, serverAddress),
        rebufferCapsule:
            mode === 'playback'
                ? buildRebufferCapsuleViewModel(state, nowMs)
                : null,
        recoveryError: state.recoveryError,
        segmentToast,
        showAmbientFanart: state.preferences.showAmbientFanart,
        showMusicVisualizer: state.preferences.showMusicVisualizer,
        sleepTimerLabel,
        stats: state.statsVisible
            ? buildPlaybackStats(
                  state.session,
                  state.telemetry,
                  effectiveSubtitleOffsetMs
              )
            : null,
        subtitleOffsetMs: effectiveSubtitleOffsetMs,
        syncPlayLobby:
            mode === 'syncplay_lobby'
                ? buildSyncPlayLobbyViewModel(state, activeItem, serverAddress)
                : null,
        trickplay,
        trickplayChapterName,
        trickplayTimeLabel: trickplay
            ? formatTimestampLabel(trickplay.timestampSec)
            : null,
        tvTheme: state.preferences.tvTheme,
        uiScale: state.preferences.uiScale,
        upNext: buildUpNextViewModel(state, mode === 'playback', serverAddress),
        waiting: state.waitingBackdrop,
        wsReconnecting:
            state.wsStatus === 'reconnecting' &&
            state.wsReconnectAttempt >= WS_RECONNECT_BADGE_MIN_ATTEMPT
    });
}
