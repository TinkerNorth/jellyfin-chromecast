import type { JellyfinItem, MediaSourceInfo } from '../jellyfinTypes';
import { buildStreamInfo } from '../mediaSource';
import { buildMediaLoadSpec } from '../metadata';
import { reduceReceiver } from '../reducer';
import type { JellyfinAuthContext } from '../serverUrl';
import { createInitialState, type ReceiverState } from '../state';

export const CANCEL_ERROR_TIMERS = [
    { timerId: 'error_return', type: 'CancelOverlayTimer' },
    { timerId: 'network_retry', type: 'CancelOverlayTimer' },
    { timerId: 'skip_next', type: 'CancelOverlayTimer' }
] as const;

export const CANCEL_PLAYBACK_TIMERS = [
    { timerId: 'buffering', type: 'CancelOverlayTimer' },
    { timerId: 'pause_dim', type: 'CancelOverlayTimer' },
    { timerId: 'osd', type: 'CancelOverlayTimer' },
    { timerId: 'photo_slide', type: 'CancelOverlayTimer' },
    { timerId: 'photo_caption', type: 'CancelOverlayTimer' },
    { timerId: 'segment_toast', type: 'CancelOverlayTimer' },
    { timerId: 'syncplay_resync', type: 'CancelOverlayTimer' },
    { timerId: 'trickplay', type: 'CancelOverlayTimer' }
] as const;

export const AUTH: JellyfinAuthContext = Object.freeze({
    accessToken: 'token-1',
    clientVersion: '3.0.0',
    deviceId: 'dev-1',
    deviceName: 'Living Room',
    serverAddress: 'https://jellyfin.example'
});

export const MOVIE_A: JellyfinItem = {
    Id: 'movie-a',
    MediaType: 'Video',
    Name: 'Movie A',
    RunTimeTicks: 36_000_000_000,
    Type: 'Movie'
};

export const MOVIE_B: JellyfinItem = {
    Id: 'movie-b',
    MediaType: 'Video',
    Name: 'Movie B',
    RunTimeTicks: 42_000_000_000,
    Type: 'Movie'
};

export const DIRECT_SOURCE: MediaSourceInfo = {
    Container: 'mp4',
    Id: 'src-direct',
    MediaStreams: [
        {
            DeliveryMethod: 'External',
            DeliveryUrl: '/subs/en.vtt',
            DisplayTitle: 'English',
            Index: 2,
            Type: 'Subtitle'
        },
        {
            DeliveryMethod: 'Encode',
            Index: 3,
            Type: 'Subtitle'
        }
    ],
    Protocol: 'Http',
    RunTimeTicks: 36_000_000_000,
    SupportsDirectPlay: true,
    SupportsDirectStream: true,
    SupportsTranscoding: true
};

export const TRANSCODE_SOURCE: MediaSourceInfo = {
    Container: 'mkv',
    Id: 'src-tx',
    MediaStreams: [],
    RunTimeTicks: 36_000_000_000,
    SupportsDirectPlay: false,
    SupportsDirectStream: false,
    SupportsTranscoding: true,
    TranscodingContainer: 'mp4',
    TranscodingSubProtocol: 'hls',
    TranscodingUrl: '/videos/movie-a/main.m3u8'
};

/**
 * Helper to create a ReceiverState actively playing a given item and media source.
 * @param item - Active item.
 * @param source - Selected MediaSourceInfo.
 * @param playSessionId - Active playSessionId.
 * @param queueItems - Queue items.
 * @returns Active playing ReceiverState.
 */
export function playingState(
    item: JellyfinItem,
    source: MediaSourceInfo,
    playSessionId: string,
    queueItems: readonly JellyfinItem[] = [item]
): ReceiverState {
    let state = reduceReceiver(
        createInitialState(),
        { auth: AUTH, type: 'Authenticate' },
        1_000
    ).state;

    state = reduceReceiver(
        state,
        {
            mode: 'PlayNow',
            options: { items: queueItems },
            type: 'PlayRequested'
        },
        1_100
    ).state;
    state = reduceReceiver(
        state,
        {
            generation: state.loadGeneration,
            items: queueItems,
            options: { items: queueItems },
            type: 'PlayItemsResolved'
        },
        1_200
    ).state;

    const streamInfo = buildStreamInfo(
        item,
        source,
        0,
        AUTH.serverAddress,
        AUTH.accessToken
    );
    const loadSpec = buildMediaLoadSpec(
        playSessionId,
        item,
        streamInfo,
        AUTH.serverAddress
    );

    state = reduceReceiver(
        state,
        {
            currentMediaTimeSec: 0,
            generation: state.loadGeneration,
            item,
            loadSpec,
            mediaSource: source,
            type: 'PlaybackReady'
        },
        1_300
    ).state;

    return reduceReceiver(
        state,
        { currentMediaTimeSec: 0, type: 'PlayerPlaying' },
        1_400
    ).state;
}

/**
 * Complete a same-item request so later player callbacks refer to the new load.
 * @param state - Resolving state after a reload request.
 * @param source - Selected media source.
 * @returns State after receiving PlaybackReady.
 */
export function completeReload(
    state: ReceiverState,
    source: MediaSourceInfo
): ReceiverState {
    const item = state.pendingItem;

    if (item === null) {
        throw new Error('Expected a pending reload');
    }

    const info = buildStreamInfo(
        item,
        source,
        state.pendingPlayOptions?.startPositionTicks ?? 0,
        AUTH.serverAddress,
        AUTH.accessToken
    );

    return reduceReceiver(
        state,
        {
            currentMediaTimeSec: state.currentMediaTimeSec,
            generation: state.loadGeneration,
            item,
            loadSpec: buildMediaLoadSpec(
                `ps-reload-${state.loadGeneration}`,
                item,
                info,
                AUTH.serverAddress
            ),
            mediaSource: source,
            type: 'PlaybackReady'
        },
        2_000
    ).state;
}
