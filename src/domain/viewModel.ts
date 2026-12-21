import { formatBreadcrumbTrail } from './breadcrumbs';
import {
    buildAudiobookViewModel,
    buildLiveTvViewModel,
    buildMediaBadges,
    buildMusicViewModel,
    buildPauseHudViewModel,
    buildPhotoViewModel,
    buildPlaybackStats,
    formatCastApplicationState,
    formatTimestampLabel,
    resolveCurrentChapterName
} from './formatting';
import { formatAmbientDate, t } from './i18n';
import type { JellyfinItem } from './jellyfinTypes';
import {
    isAudiobookItem,
    isLiveTvItem,
    isPhotoItem,
    secondsToTicks
} from './mediaSource';
import type {
    BootViewModel,
    BrowseShelfItem,
    OsdToastState,
    ReceiverState,
    ReceiverViewModel
} from './state';
import type { TrickplayTilePreview } from './trickplay';
import {
    BUFFERING_DEBOUNCE_MS,
    buildBootViewModel,
    buildDetailsViewModel,
    buildLoadingViewModel,
    buildRebufferCapsuleViewModel,
    buildSyncPlayLobbyViewModel,
    buildUpNextViewModel,
    formatSleepTimerLabel,
    resolveErrorCountdownSec,
    resolveSessionTranscodeReasonLabel
} from './viewModelHelpers';

const EMPTY_BROWSE_SHELF: readonly BrowseShelfItem[] = Object.freeze([]);
const MAX_VISIBLE_BREADCRUMBS = 6;
const WS_RECONNECT_BADGE_MIN_ATTEMPT = 2;

/**
 * Check whether the receiver should render the startup boot splash screen.
 * @param state - Current ReceiverState.
 * @returns True when boot stage is still running with no active playback or overlay takeover.
 */
function isBootModeActive(state: ReceiverState): boolean {
    return (
        state.bootStage !== 'ready' &&
        state.phase === 'idle' &&
        state.recoveryError === null &&
        state.overlayIntent !== 'details' &&
        state.detailsLoadingItemId === null &&
        state.syncPlay.groupId === null
    );
}

/**
 * Determine whether the active item is an audio-only music track (excluding audiobooks).
 * @param activeItem - Active session or pending JellyfinItem.
 * @returns True for music tracks.
 */
function isMusicTrackItem(activeItem: JellyfinItem | null): boolean {
    return (
        !isAudiobookItem(activeItem) &&
        activeItem?.MediaType?.toLowerCase() === 'audio'
    );
}

/**
 * Determine whether the receiver is in the Stage 4 initial loading screen before first video frame.
 * @param state - Current ReceiverState.
 * @returns True when resolving or pre-first-frame loading/buffering.
 */
function isPreFirstFrameLoading(state: ReceiverState): boolean {
    return (
        state.phase === 'resolving' ||
        ((state.phase === 'loading' || state.phase === 'buffering') &&
            !state.hasRenderedFirstFrame)
    );
}

/**
 * Determine the active media-specific screen mode when the receiver is resolving or playing media.
 * @param state - Current ReceiverState.
 * @param activeItem - Active session item or pending item.
 * @param isPlayerActive - True when phase is loading, buffering, playing, or paused.
 * @returns Media screen mode, or null when idle/overlay mode applies.
 */
function resolveActiveMediaMode(
    state: ReceiverState,
    activeItem: JellyfinItem | null,
    isPlayerActive: boolean
): ReceiverViewModel['mode'] | null {
    if (isPhotoItem(activeItem) && state.phase !== 'idle') {
        return state.phase === 'resolving' ? 'loading' : 'photo';
    }

    if (isAudiobookItem(activeItem) && isPlayerActive) {
        return 'audiobook';
    }

    if (isMusicTrackItem(activeItem) && isPlayerActive) {
        return 'music';
    }

    if (isPreFirstFrameLoading(state)) {
        return 'loading';
    }

    return isPlayerActive ? 'playback' : null;
}

/**
 * Determine the top-level screen mode and optional BootViewModel from ReceiverState.
 * @param state - Current ReceiverState.
 * @param activeItem - Active session item or pending item.
 * @returns Resolved mode and BootViewModel (or null).
 */
function resolveViewModelMode(
    state: ReceiverState,
    activeItem: JellyfinItem | null
): Readonly<{ boot: BootViewModel | null; mode: ReceiverViewModel['mode'] }> {
    if (isBootModeActive(state) && state.bootStage !== 'ready') {
        return {
            boot: buildBootViewModel(state.bootStage, state.locale),
            mode: 'boot'
        };
    }

    if (state.recoveryError !== null) {
        return { boot: null, mode: 'error' };
    }

    const isPlayerActive =
        state.phase === 'loading' ||
        state.phase === 'buffering' ||
        state.phase === 'playing' ||
        state.phase === 'paused';
    const mediaMode = resolveActiveMediaMode(state, activeItem, isPlayerActive);

    if (mediaMode !== null) {
        return { boot: null, mode: mediaMode };
    }

    if (state.syncPlay.groupId !== null) {
        return { boot: null, mode: 'syncplay_lobby' };
    }

    if (
        state.overlayIntent === 'details' &&
        (state.details !== null || state.detailsLoadingItemId !== null)
    ) {
        return { boot: null, mode: 'details' };
    }

    return { boot: null, mode: 'waiting' };
}

interface DerivedHudTiming {
    readonly ambientDate: string | null;
    readonly cinemaIntroBanner: string | null;
    readonly isBadgesWindowActive: boolean;
    readonly isDebouncedBuffering: boolean;
    readonly isPauseDimmed: boolean;
    readonly osdToast: OsdToastState | null;
    readonly segmentToast: string | null;
    readonly trickplay: TrickplayTilePreview | null;
    readonly trickplayChapterName: string | null;
}

/**
 * Resolve active Trickplay seek thumbnail and matching chapter title within the visibility window.
 * @param state - Current ReceiverState.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Active TrickplayTilePreview and chapter name (or nulls).
 */
function resolveActiveTrickplay(
    state: ReceiverState,
    nowMs: number
): Readonly<{
    trickplay: TrickplayTilePreview | null;
    trickplayChapterName: string | null;
}> {
    if (
        state.trickplayPreview === null ||
        state.trickplayBlobUrl === null ||
        state.trickplayBlobUrl.length === 0 ||
        nowMs > state.trickplayVisibleUntilMs
    ) {
        return { trickplay: null, trickplayChapterName: null };
    }

    const trickplay = Object.freeze({
        ...state.trickplayPreview,
        url: state.trickplayBlobUrl
    });

    return {
        trickplay,
        trickplayChapterName: resolveCurrentChapterName(
            state.session.item,
            secondsToTicks(trickplay.timestampSec)
        )
    };
}

/**
 * Resolve localized ambient short date string when enabled and clock is active.
 * @param state - Current ReceiverState.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Formatted ambient date or null.
 */
function resolveAmbientDateLabel(
    state: ReceiverState,
    nowMs: number
): string | null {
    if (
        !state.preferences.showAmbientDate ||
        state.ambientClock.length === 0 ||
        nowMs <= 0
    ) {
        return null;
    }

    const formatted = formatAmbientDate(nowMs, state.locale);

    return formatted.length > 0 ? formatted : null;
}

/**
 * Resolve active expiring segment and OSD toasts plus Cinema Intro banner for the current timestamp.
 * @param state - Current ReceiverState.
 * @param mode - Active top-level view model mode.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Active toast and banner values.
 */
function resolveActiveToasts(
    state: ReceiverState,
    mode: ReceiverViewModel['mode'],
    nowMs: number
): Readonly<{
    cinemaIntroBanner: string | null;
    osdToast: OsdToastState | null;
    segmentToast: string | null;
}> {
    const segmentToast =
        state.segmentToast !== null && nowMs <= state.segmentToast.expiresAtMs
            ? state.segmentToast.label
            : null;
    const osdToast =
        state.preferences.showOsdToasts &&
        state.osdToast !== null &&
        nowMs <= state.osdToast.expiresAtMs
            ? state.osdToast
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

    return { cinemaIntroBanner, osdToast, segmentToast };
}

/**
 * Evaluate time-windowed HUD overlays (pause dimming, buffering debounce, toasts, trickplay, ambient date).
 * @param state - Current ReceiverState.
 * @param mode - Active top-level view model mode.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Resolved time-windowed HUD overlay values.
 */
function resolveHudTiming(
    state: ReceiverState,
    mode: ReceiverViewModel['mode'],
    nowMs: number
): DerivedHudTiming {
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
    const toasts = resolveActiveToasts(state, mode, nowMs);
    const trickplayState = resolveActiveTrickplay(state, nowMs);

    return {
        ambientDate: resolveAmbientDateLabel(state, nowMs),
        cinemaIntroBanner: toasts.cinemaIntroBanner,
        isBadgesWindowActive,
        isDebouncedBuffering,
        isPauseDimmed,
        osdToast: toasts.osdToast,
        segmentToast: toasts.segmentToast,
        trickplay: trickplayState.trickplay,
        trickplayChapterName: trickplayState.trickplayChapterName
    };
}

interface ActiveMediaContext {
    readonly activeItem: JellyfinItem | null;
    readonly effectiveSubtitleOffsetMs: number;
    readonly hud: DerivedHudTiming;
    readonly mode: ReceiverViewModel['mode'];
    readonly nowMs: number;
    readonly serverAddress: string;
    readonly sessionTranscodeReasonLabel: string | null;
    readonly sleepTimerLabel: string | null;
    readonly state: ReceiverState;
}

/**
 * Project mode-specific media view models (audiobook, music, photo, liveTv, pauseHud) on demand.
 * @param ctx - Precomputed ActiveMediaContext.
 * @returns Mode-specific sub-view-models (null when inactive).
 */
function buildActiveMediaViewModels(ctx: ActiveMediaContext): Readonly<{
    audiobook: ReceiverViewModel['audiobook'];
    liveTv: ReceiverViewModel['liveTv'];
    music: ReceiverViewModel['music'];
    pauseHud: ReceiverViewModel['pauseHud'];
    photo: ReceiverViewModel['photo'];
}> {
    const { hud, mode, nowMs, serverAddress, state } = ctx;
    const isPaused = state.phase === 'paused';
    const pauseHud =
        mode === 'playback' && isPaused
            ? buildPauseHudViewModel(
                  state.session,
                  state.currentMediaTimeSec,
                  serverAddress,
                  {
                      cinemaIntroFeatureTitle: state.cinemaIntroFeatureTitle,
                      clock24h: state.preferences.ambientClock24h,
                      isDimmed: hud.isPauseDimmed,
                      isSyncPlay: state.syncPlay.groupId !== null,
                      locale: state.locale,
                      nowMs,
                      pauseHudStyle: state.preferences.pauseHudStyle,
                      playbackRate: state.playbackRate,
                      sleepTimerLabel: ctx.sleepTimerLabel,
                      subtitleOffsetMs: ctx.effectiveSubtitleOffsetMs,
                      transcodeReasonLabel: ctx.sessionTranscodeReasonLabel
                  }
              )
            : null;
    const liveTv =
        mode === 'playback' &&
        !isPaused &&
        isLiveTvItem(ctx.activeItem, state.session.mediaSource) &&
        hud.isBadgesWindowActive
            ? buildLiveTvViewModel(
                  ctx.activeItem,
                  serverAddress,
                  nowMs,
                  state.preferences.ambientClock24h,
                  state.locale
              )
            : null;
    const audiobook =
        mode === 'audiobook'
            ? buildAudiobookViewModel(
                  state.session,
                  state.currentMediaTimeSec,
                  serverAddress,
                  {
                      isBuffering: hud.isDebouncedBuffering,
                      isDimmed: hud.isPauseDimmed,
                      isPaused,
                      locale: state.locale,
                      playbackRate: state.playbackRate
                  }
              )
            : null;
    const music =
        mode === 'music'
            ? buildMusicViewModel(
                  state.session,
                  state.currentMediaTimeSec,
                  state.lyrics,
                  serverAddress,
                  {
                      isBuffering: hud.isDebouncedBuffering,
                      isDimmed: hud.isPauseDimmed,
                      isPaused,
                      locale: state.locale,
                      queue: state.queue,
                      repeatMode: state.repeatMode
                  }
              )
            : null;
    const photo =
        mode === 'photo'
            ? buildPhotoViewModel(ctx.activeItem, serverAddress, {
                  ...(state.auth !== null
                      ? { accessToken: state.auth.accessToken }
                      : {}),
                  captionVisible:
                      isPaused ||
                      (state.photoCaptionVisibleUntilMs > 0 &&
                          nowMs <= state.photoCaptionVisibleUntilMs),
                  isPaused,
                  kenBurns: state.preferences.photoKenBurns,
                  locale: state.locale,
                  queue: state.queue,
                  repeatMode: state.repeatMode
              })
            : null;

    return { audiobook, liveTv, music, pauseHud, photo };
}

/**
 * Project non-player auxiliary screens and overlay models (details, loading, rebuffer, stats, badges, SyncPlay lobby, browse shelf).
 * @param ctx - Precomputed ActiveMediaContext.
 * @returns Frozen auxiliary ReceiverViewModel fields.
 */
function buildAuxiliaryViewModels(ctx: ActiveMediaContext): Readonly<{
    browseShelf: ReceiverViewModel['browseShelf'];
    castAppStatusText: string;
    details: ReceiverViewModel['details'];
    loading: ReceiverViewModel['loading'];
    mediaBadges: ReceiverViewModel['mediaBadges'];
    rebufferCapsule: ReceiverViewModel['rebufferCapsule'];
    stats: ReceiverViewModel['stats'];
    syncPlayLobby: ReceiverViewModel['syncPlayLobby'];
    trickplayTimeLabel: string | null;
}> {
    const { hud, mode, nowMs, serverAddress, state } = ctx;
    const showMediaBadges =
        mode === 'playback' &&
        state.preferences.showCodecBadges &&
        hud.isBadgesWindowActive;

    return {
        browseShelf:
            mode === 'waiting' && !state.preferences.ambientMinimalMode
                ? state.browseItems
                : EMPTY_BROWSE_SHELF,
        castAppStatusText: formatCastApplicationState({
            groupName: state.syncPlay.groupName,
            isPaused: state.phase === 'paused',
            item:
                mode === 'details'
                    ? (state.details?.item ?? null)
                    : ctx.activeItem,
            locale: state.locale,
            mode
        }),
        details: mode === 'details' ? buildDetailsViewModel(state) : null,
        loading:
            mode === 'loading'
                ? buildLoadingViewModel(
                      state,
                      serverAddress,
                      ctx.sessionTranscodeReasonLabel
                  )
                : null,
        mediaBadges: showMediaBadges
            ? buildMediaBadges(state.session, state.telemetry)
            : Object.freeze([]),
        rebufferCapsule:
            mode === 'playback'
                ? buildRebufferCapsuleViewModel(state, nowMs)
                : null,
        stats: state.statsVisible
            ? buildPlaybackStats(
                  state.session,
                  state.telemetry,
                  ctx.effectiveSubtitleOffsetMs
              )
            : null,
        syncPlayLobby:
            mode === 'syncplay_lobby'
                ? buildSyncPlayLobbyViewModel(
                      state,
                      ctx.activeItem,
                      serverAddress
                  )
                : null,
        trickplayTimeLabel:
            hud.trickplay !== null
                ? formatTimestampLabel(hud.trickplay.timestampSec)
                : null
    };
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
    const { boot, mode } = resolveViewModelMode(state, activeItem);
    const hud = resolveHudTiming(state, mode, nowMs);
    const sleepTimerLabel = formatSleepTimerLabel(
        state.sleepTimer,
        state.locale,
        nowMs
    );
    const sessionTranscodeReasonLabel =
        mode === 'loading' || state.phase === 'paused'
            ? resolveSessionTranscodeReasonLabel(state)
            : null;
    const clientSubtitleActive = state.session.hasActiveClientSubtitle;
    const effectiveSubtitleOffsetMs = clientSubtitleActive
        ? state.subtitleOffsetMs
        : 0;
    const ctx: ActiveMediaContext = {
        activeItem,
        effectiveSubtitleOffsetMs,
        hud,
        mode,
        nowMs,
        serverAddress,
        sessionTranscodeReasonLabel,
        sleepTimerLabel,
        state
    };
    const mediaModels = buildActiveMediaViewModels(ctx);
    const aux = buildAuxiliaryViewModels(ctx);

    return Object.freeze({
        ambientClock: state.ambientClock,
        ambientDate: hud.ambientDate,
        ambientMinimalMode: state.preferences.ambientMinimalMode,
        audiobook: mediaModels.audiobook,
        boot,
        breadcrumbs: formatBreadcrumbTrail(
            state.breadcrumbs,
            MAX_VISIBLE_BREADCRUMBS
        ),
        browseShelf: aux.browseShelf,
        castAppStatusText: aux.castAppStatusText,
        cinemaIntroBanner: hud.cinemaIntroBanner,
        connectedSenderCount: state.connectedSenderCount,
        customAccentHex: state.preferences.customAccentHex,
        details: aux.details,
        detailsLoading:
            state.detailsLoadingItemId !== null && state.details === null,
        errorCountdownSec: resolveErrorCountdownSec(state.recoveryError, nowMs),
        hasClientSubtitle: mode === 'playback' && clientSubtitleActive,
        isMuted: state.volume.muted,
        isShuttingDown: state.isShuttingDown,
        liveTv: mediaModels.liveTv,
        loaderStyle: state.preferences.loaderStyle,
        loading: aux.loading,
        locale: state.locale,
        lyricsFontSize: state.preferences.lyricsFontSize,
        mediaBadges: aux.mediaBadges,
        mode,
        music: mediaModels.music,
        osdToast: hud.osdToast,
        pauseHud: mediaModels.pauseHud,
        photo: mediaModels.photo,
        rebufferCapsule: aux.rebufferCapsule,
        recoveryError: state.recoveryError,
        segmentToast: hud.segmentToast,
        showAmbientFanart: state.preferences.showAmbientFanart,
        showMusicVisualizer: state.preferences.showMusicVisualizer,
        sleepTimerLabel,
        stats: aux.stats,
        subtitleOffsetMs: effectiveSubtitleOffsetMs,
        syncPlayLobby: aux.syncPlayLobby,
        trickplay: hud.trickplay,
        trickplayChapterName: hud.trickplayChapterName,
        trickplayTimeLabel: aux.trickplayTimeLabel,
        tvTheme: state.preferences.tvTheme,
        uiScale: state.preferences.uiScale,
        upNext: buildUpNextViewModel(state, mode === 'playback', serverAddress),
        waiting: state.waitingBackdrop,
        wsReconnecting:
            state.wsStatus === 'reconnecting' &&
            state.wsReconnectAttempt >= WS_RECONNECT_BADGE_MIN_ATTEMPT
    });
}
