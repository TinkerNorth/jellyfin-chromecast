import {
    buildMediaBadges,
    buildMusicViewModel,
    buildPlaybackStats,
    formatDisplayName,
    formatMiscInfo,
    resolveBackdropImageUrl,
    resolveCriticVerdict,
    resolveCurrentChapterName,
    resolvePlayedIndicator,
    resolveProgressBarState,
    resolveThumbnailImageUrl
} from './formatting';
import { secondsToTicks } from './mediaSource';
import { getNextQueueItem } from './queue';
import type {
    DetailsViewModel,
    LoadingViewModel,
    ReceiverState,
    ReceiverViewModel,
    UpNextViewModel
} from './state';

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
        backdropUrl,
        communityRating:
            item.CommunityRating != null
                ? item.CommunityRating.toFixed(1)
                : null,
        criticRating:
            item.CriticRating != null ? item.CriticRating.toString() : null,
        criticVerdict: resolveCriticVerdict(item.CriticRating),
        genres: item.Genres?.join(' / ') ?? '',
        logoUrl,
        miscInfo: formatMiscInfo(item),
        overview: item.Overview ?? '',
        playedIndicator: resolvePlayedIndicator(item),
        posterUrl,
        progressBar: resolveProgressBarState(item),
        title: formatDisplayName(item)
    });
}

/**
 * Build the branded loading HUD model while resolving or spinning up a stream.
 * @param state - Current ReceiverState.
 * @param serverAddress - Active Jellyfin server URL.
 * @returns Frozen LoadingViewModel or null.
 */
function buildLoadingViewModel(
    state: ReceiverState,
    serverAddress: string
): LoadingViewModel | null {
    if (state.phase !== 'resolving') {
        return null;
    }

    const activeItem = state.pendingItem ?? state.session.item;

    return Object.freeze({
        backdropUrl: resolveBackdropImageUrl(activeItem, serverAddress),
        subtitle: activeItem ? formatMiscInfo(activeItem) : '',
        title: activeItem ? formatDisplayName(activeItem) : 'Loading…'
    });
}

/**
 * Build the TV Up-Next preview card view model during active video credits or final countdown.
 * @param state - Current ReceiverState.
 * @param isPlayerActive - True when the player is loading, buffering, playing, or paused.
 * @param serverAddress - Active Jellyfin server URL.
 * @returns Frozen UpNextViewModel or null.
 */
function buildUpNextViewModel(
    state: ReceiverState,
    isPlayerActive: boolean,
    serverAddress: string
): UpNextViewModel | null {
    if (
        !state.preferences.showUpNext ||
        !isPlayerActive ||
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
    const isPlayerActive =
        state.phase === 'loading' ||
        state.phase === 'buffering' ||
        state.phase === 'playing' ||
        state.phase === 'paused';
    const isAudioItem =
        state.session.item?.MediaType?.toLowerCase() === 'audio';

    let mode: ReceiverViewModel['mode'];

    if (isPlayerActive && isAudioItem) {
        mode = 'music';
    } else if (isPlayerActive) {
        mode = 'playback';
    } else if (state.phase === 'resolving') {
        mode = 'loading';
    } else if (state.overlayIntent === 'details' && state.details) {
        mode = 'details';
    } else {
        mode = 'waiting';
    }

    const activeItem = state.session.item ?? state.pendingItem;
    const showMediaBadges =
        state.preferences.showCodecBadges &&
        isPlayerActive &&
        (state.phase === 'paused' ||
            (state.mediaBadgesVisibleUntilMs > 0 &&
                nowMs <= state.mediaBadgesVisibleUntilMs));
    const segmentToast =
        state.segmentToast && nowMs <= state.segmentToast.expiresAtMs
            ? state.segmentToast.label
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

    return Object.freeze({
        ambientClock: state.ambientClock,
        details: buildDetailsViewModel(state),
        errorBanner: state.errorBanner,
        loading: buildLoadingViewModel(state, serverAddress),
        locale: state.locale,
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
                      serverAddress
                  )
                : null,
        playerBackdropUrl: resolveBackdropImageUrl(activeItem, serverAddress),
        segmentToast,
        stats: state.statsVisible
            ? buildPlaybackStats(state.session, state.telemetry)
            : null,
        trickplay,
        trickplayChapterName,
        upNext: buildUpNextViewModel(state, isPlayerActive, serverAddress),
        waiting: state.waitingBackdrop
    });
}
