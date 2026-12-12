import {
    buildPlaybackStats,
    buildUpNextPreview,
    formatDisplayName,
    formatMiscInfo,
    resolveBackdropImageUrl,
    resolveCriticVerdict,
    resolvePlayedIndicator,
    resolveProgressBarState
} from './formatting';
import { getNextQueueItem } from './queue';
import type {
    DetailsViewModel,
    LoadingViewModel,
    ReceiverState,
    ReceiverViewModel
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
 * Purely project ReceiverState into a complete frozen UI view model.
 * @param state - Current immutable ReceiverState.
 * @returns Frozen ReceiverViewModel.
 */
export function deriveViewModel(state: ReceiverState): ReceiverViewModel {
    const serverAddress = state.auth?.serverAddress ?? '';
    const isPlayerActive =
        state.phase === 'loading' ||
        state.phase === 'buffering' ||
        state.phase === 'playing' ||
        state.phase === 'paused';

    let mode: ReceiverViewModel['mode'];

    if (isPlayerActive) {
        mode = 'playback';
    } else if (state.phase === 'resolving') {
        mode = 'loading';
    } else if (state.overlayIntent === 'details' && state.details) {
        mode = 'details';
    } else {
        mode = 'waiting';
    }

    const nextQueueEntry = getNextQueueItem(state.queue, state.repeatMode);
    const activeItem = state.session.item ?? state.pendingItem;

    return Object.freeze({
        details: buildDetailsViewModel(state),
        loading: buildLoadingViewModel(state, serverAddress),
        mode,
        playerBackdropUrl: resolveBackdropImageUrl(activeItem, serverAddress),
        showPlayer: isPlayerActive || state.phase === 'resolving',
        stats: state.statsVisible ? buildPlaybackStats(state.session) : null,
        upNext:
            isPlayerActive && nextQueueEntry
                ? buildUpNextPreview(nextQueueEntry.item, serverAddress)
                : null,
        waiting: state.waitingBackdrop
    });
}
