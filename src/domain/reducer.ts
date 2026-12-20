import type { ReduceResult } from './reducer/helpers';
import {
    handleInstantMixRequested,
    handleJumpToQueueIndexRequested,
    handleNativeSeekPerformed,
    handleNextChapterRequested,
    handleNextTrackRequested,
    handlePauseRequested,
    handlePhotoAdvanceRequested,
    handlePlayPauseRequested,
    handlePlayRequested,
    handlePreviousChapterRequested,
    handlePreviousTrackRequested,
    handleQueueItemsAppended,
    handleQueueItemsInsertedNext,
    handleRemoveQueueItemRequested,
    handleReorderQueueItemRequested,
    handleSeekRequested,
    handleSetAudioStreamIndexRequested,
    handleSetMediaSourceIdRequested,
    handleSetPlaybackRateRequested,
    handleSetRepeatModeRequested,
    handleSetSubtitleOffsetRequested,
    handleSetSubtitleStreamIndexRequested,
    handleShuffleQueueRequested,
    handleShuffleRequested,
    handleSkipActiveSegmentRequested,
    handleStopRequested,
    handleUnpauseRequested
} from './reducer/playbackCommands';
import {
    handleClientSubtitleLoadFailed,
    handleErrorScreenExpired,
    handleLyricsLoaded,
    handleMediaFinished,
    handleMediaSegmentsLoaded,
    handleNetworkRetryTriggered,
    handleNextItemPrefetched,
    handleOverlayTimerExpired,
    handlePhotoLoaded,
    handlePlaybackReady,
    handlePlaybackResolutionFailed,
    handlePlaybackStalled,
    handlePlayerBuffering,
    handlePlayerError,
    handlePlayerLoadComplete,
    handlePlayerPaused,
    handlePlayerPlaying,
    handlePlayerRateChanged,
    handlePlayerTimeUpdate,
    handlePlayItemsResolved,
    handleTrickplayTileLoaded
} from './reducer/playerEvents';
import {
    handleAuthenticate,
    handleBootStageChanged,
    handleBrowseItemsLoaded,
    handleClockTick,
    handleDetailsLoaded,
    handleDetailsLoadFailed,
    handleDisplayContentRequested,
    handleIdentifyRequested,
    handlePreferencesLoaded,
    handlePreviewPreferencesRequested,
    handleReloadPreferencesRequested,
    handleResumeSessionRequested,
    handleSenderConnected,
    handleSenderDisconnected,
    handleShutdownRequested,
    handleSleepTimerExpired,
    handleSleepTimerRequested,
    handleSyncPlayCommandPending,
    handleSyncPlayStateChanged,
    handleSystemVolumeChanged,
    handleTelemetryUpdated,
    handleToggleStatsRequested,
    handleUnsupportedCommand,
    handleUpdatePreferencesRequested,
    handleWaitingBackdropLoaded,
    handleWebSocketStatusChanged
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
        case 'BootStageChanged':
            return handleBootStageChanged(state, event);
        case 'BrowseItemsLoaded':
            return handleBrowseItemsLoaded(state, event);
        case 'ClockTick':
            return handleClockTick(state, event);
        case 'PreferencesLoaded':
            return handlePreferencesLoaded(state, event);
        case 'PreviewPreferencesRequested':
            return handlePreviewPreferencesRequested(state, event, nowMs);
        case 'ReloadPreferencesRequested':
            return handleReloadPreferencesRequested(state);
        case 'UpdatePreferencesRequested':
            return handleUpdatePreferencesRequested(state, event, nowMs);
        case 'SleepTimerRequested':
            return handleSleepTimerRequested(state, event, nowMs);
        case 'SleepTimerExpired':
            return handleSleepTimerExpired(state, nowMs);
        case 'TelemetryUpdated':
            return handleTelemetryUpdated(state, event);
        case 'DisplayContentRequested':
            return handleDisplayContentRequested(state, event);
        case 'DetailsLoaded':
            return handleDetailsLoaded(state, event);
        case 'DetailsLoadFailed':
            return handleDetailsLoadFailed(state, event);
        case 'WaitingBackdropLoaded':
            return handleWaitingBackdropLoaded(state, event);
        case 'IdentifyRequested':
            return handleIdentifyRequested(state, event);
        case 'SystemVolumeChanged':
            return handleSystemVolumeChanged(state, event, nowMs);
        case 'ToggleStatsRequested':
            return handleToggleStatsRequested(state);
        case 'SenderConnected':
            return handleSenderConnected(state, event);
        case 'SenderDisconnected':
            return handleSenderDisconnected(state, event, nowMs);
        case 'SyncPlayStateChanged':
            return handleSyncPlayStateChanged(state, event, nowMs);
        case 'SyncPlayCommandPending':
            return handleSyncPlayCommandPending(state, event, nowMs);
        case 'WebSocketStatusChanged':
            return handleWebSocketStatusChanged(state, event, nowMs);
        case 'ResumeSessionRequested':
            return handleResumeSessionRequested(state, event);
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
            return handleStopRequested(state, event, nowMs);
        case 'NextTrackRequested':
            return handleNextTrackRequested(state, nowMs);
        case 'PreviousTrackRequested':
            return handlePreviousTrackRequested(state);
        case 'PhotoAdvanceRequested':
            return handlePhotoAdvanceRequested(state, nowMs);
        case 'QueueItemsAppended':
            return handleQueueItemsAppended(state, event);
        case 'QueueItemsInsertedNext':
            return handleQueueItemsInsertedNext(state, event);
        case 'RemoveQueueItemRequested':
            return handleRemoveQueueItemRequested(state, event, nowMs);
        case 'ReorderQueueItemRequested':
            return handleReorderQueueItemRequested(state, event);
        case 'JumpToQueueIndexRequested':
            return handleJumpToQueueIndexRequested(state, event);
        case 'ShuffleQueueRequested':
            return handleShuffleQueueRequested(state, nowMs);
        case 'SetPlaybackRateRequested':
            return handleSetPlaybackRateRequested(state, event, nowMs);
        case 'SetMediaSourceIdRequested':
            return handleSetMediaSourceIdRequested(state, event);
        case 'NextChapterRequested':
            return handleNextChapterRequested(state, event, nowMs);
        case 'PreviousChapterRequested':
            return handlePreviousChapterRequested(state, event, nowMs);
        case 'NativeSeekPerformed':
            return handleNativeSeekPerformed(state, event, nowMs);
        case 'SeekRequested':
            return handleSeekRequested(state, event, nowMs);
        case 'SetAudioStreamIndexRequested':
            return handleSetAudioStreamIndexRequested(state, event, nowMs);
        case 'SetSubtitleOffsetRequested':
            return handleSetSubtitleOffsetRequested(state, event, nowMs);
        case 'SetSubtitleStreamIndexRequested':
            return handleSetSubtitleStreamIndexRequested(state, event, nowMs);
        case 'SkipActiveSegmentRequested':
            return handleSkipActiveSegmentRequested(state, event, nowMs);
        case 'SetRepeatModeRequested':
            return handleSetRepeatModeRequested(state, event, nowMs);
        case 'PlayPauseRequested':
            return handlePlayPauseRequested(state, nowMs);
        case 'PauseRequested':
            return handlePauseRequested(state, nowMs);
        case 'UnpauseRequested':
            return handleUnpauseRequested(state, nowMs);
        case 'ErrorScreenExpired':
            return handleErrorScreenExpired(state);
        case 'NetworkRetryTriggered':
            return handleNetworkRetryTriggered(state);
        case 'OverlayTimerExpired':
            return handleOverlayTimerExpired(state, nowMs);
        case 'PhotoLoaded':
            return handlePhotoLoaded(state, event, nowMs);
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
            return handlePlaybackResolutionFailed(state, event, nowMs);
        case 'PlaybackStalled':
            return handlePlaybackStalled(state, event, nowMs);
        case 'ClientSubtitleLoadFailed':
            return handleClientSubtitleLoadFailed(state, event);
        case 'PlayerLoadComplete':
            return handlePlayerLoadComplete(state);
        case 'PlayerBuffering':
            return handlePlayerBuffering(state, nowMs);
        case 'PlayerPlaying':
            return handlePlayerPlaying(state, event, nowMs);
        case 'PlayerPaused':
            return handlePlayerPaused(state, event, nowMs);
        case 'PlayerRateChanged':
            return handlePlayerRateChanged(state, event, nowMs);
        case 'PlayerTimeUpdate':
            return handlePlayerTimeUpdate(state, event, nowMs);
        case 'PlayerError':
            return handlePlayerError(state, event, nowMs);
        case 'MediaFinished':
            return handleMediaFinished(state, event, nowMs);
    }
}
