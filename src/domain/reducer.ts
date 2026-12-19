import type { ReduceResult } from './reducer/helpers';
import {
    handleInstantMixRequested,
    handleNextTrackRequested,
    handlePauseRequested,
    handlePlayPauseRequested,
    handlePlayRequested,
    handlePreviousTrackRequested,
    handleQueueItemsAppended,
    handleSeekRequested,
    handleSetAudioStreamIndexRequested,
    handleSetRepeatModeRequested,
    handleSetSubtitleStreamIndexRequested,
    handleShuffleRequested,
    handleSkipActiveSegmentRequested,
    handleStopRequested,
    handleUnpauseRequested
} from './reducer/playbackCommands';
import {
    handleLyricsLoaded,
    handleMediaFinished,
    handleMediaSegmentsLoaded,
    handleNextItemPrefetched,
    handlePlaybackReady,
    handlePlaybackResolutionFailed,
    handlePlaybackStalled,
    handlePlayerBuffering,
    handlePlayerError,
    handlePlayerLoadComplete,
    handlePlayerPaused,
    handlePlayerPlaying,
    handlePlayerTimeUpdate,
    handlePlayItemsResolved,
    handleTrickplayTileLoaded
} from './reducer/playerEvents';
import {
    handleAuthenticate,
    handleClockTick,
    handleDetailsLoaded,
    handleDisplayContentRequested,
    handleIdentifyRequested,
    handlePreferencesLoaded,
    handleShutdownRequested,
    handleSystemVolumeChanged,
    handleTelemetryUpdated,
    handleToggleStatsRequested,
    handleUnsupportedCommand,
    handleUpdatePreferencesRequested,
    handleWaitingBackdropLoaded
} from './reducer/sessionCommands';
import type { ReceiverEvent, ReceiverState } from './state';

export type { ReduceResult } from './reducer/helpers';

/**
 * Pure finite-state-machine reducer for the entire Cast receiver lifecycle.
 * @param state - Current immutable ReceiverState.
 * @param event - Incoming ReceiverEvent.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult containing the next state and side effects.
 */
export function reduceReceiver(
    state: ReceiverState,
    event: ReceiverEvent,
    nowMs: number
): ReduceResult {
    switch (event.type) {
        case 'Authenticate':
            return handleAuthenticate(state, event);
        case 'ClockTick':
            return handleClockTick(state, event);
        case 'PreferencesLoaded':
            return handlePreferencesLoaded(state, event);
        case 'UpdatePreferencesRequested':
            return handleUpdatePreferencesRequested(state, event);
        case 'TelemetryUpdated':
            return handleTelemetryUpdated(state, event);
        case 'DisplayContentRequested':
            return handleDisplayContentRequested(state, event);
        case 'DetailsLoaded':
            return handleDetailsLoaded(state, event);
        case 'WaitingBackdropLoaded':
            return handleWaitingBackdropLoaded(state, event);
        case 'IdentifyRequested':
            return handleIdentifyRequested(state, event);
        case 'SystemVolumeChanged':
            return handleSystemVolumeChanged(state, event);
        case 'ToggleStatsRequested':
            return handleToggleStatsRequested(state);
        case 'ShutdownRequested':
            return handleShutdownRequested(state, event);
        case 'UnsupportedCommand':
            return handleUnsupportedCommand(state, event);
        case 'PlayRequested':
            return handlePlayRequested(state, event);
        case 'ShuffleRequested':
            return handleShuffleRequested(state, event);
        case 'InstantMixRequested':
            return handleInstantMixRequested(state, event);
        case 'StopRequested':
            return handleStopRequested(state, event);
        case 'NextTrackRequested':
            return handleNextTrackRequested(state, nowMs);
        case 'PreviousTrackRequested':
            return handlePreviousTrackRequested(state);
        case 'QueueItemsAppended':
            return handleQueueItemsAppended(state, event);
        case 'SeekRequested':
            return handleSeekRequested(state, event, nowMs);
        case 'SetAudioStreamIndexRequested':
            return handleSetAudioStreamIndexRequested(state, event);
        case 'SetSubtitleStreamIndexRequested':
            return handleSetSubtitleStreamIndexRequested(state, event);
        case 'SkipActiveSegmentRequested':
            return handleSkipActiveSegmentRequested(state, event, nowMs);
        case 'SetRepeatModeRequested':
            return handleSetRepeatModeRequested(state, event);
        case 'PlayPauseRequested':
            return handlePlayPauseRequested(state);
        case 'PauseRequested':
            return handlePauseRequested(state);
        case 'UnpauseRequested':
            return handleUnpauseRequested(state);
        case 'MediaSegmentsLoaded':
            return handleMediaSegmentsLoaded(state, event);
        case 'LyricsLoaded':
            return handleLyricsLoaded(state, event);
        case 'TrickplayTileLoaded':
            return handleTrickplayTileLoaded(state, event);
        case 'NextItemPrefetched':
            return handleNextItemPrefetched(state, event);
        case 'PlayItemsResolved':
            return handlePlayItemsResolved(state, event);
        case 'PlaybackReady':
            return handlePlaybackReady(state, event, nowMs);
        case 'PlaybackResolutionFailed':
            return handlePlaybackResolutionFailed(state, event);
        case 'PlaybackStalled':
            return handlePlaybackStalled(state, event);
        case 'PlayerLoadComplete':
            return handlePlayerLoadComplete(state);
        case 'PlayerBuffering':
            return handlePlayerBuffering(state);
        case 'PlayerPlaying':
            return handlePlayerPlaying(state, event, nowMs);
        case 'PlayerPaused':
            return handlePlayerPaused(state, event);
        case 'PlayerTimeUpdate':
            return handlePlayerTimeUpdate(state, event, nowMs);
        case 'PlayerError':
            return handlePlayerError(state, event);
        case 'MediaFinished':
            return handleMediaFinished(state, event, nowMs);
    }
}
