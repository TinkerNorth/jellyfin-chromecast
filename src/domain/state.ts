import type {
    JellyfinItem,
    MediaAttachment,
    MediaSourceInfo,
    PlaybackProgressPayload,
    RepeatMode
} from './jellyfinTypes';
import type { SyncedLyricLine } from './lyrics';
import type { MediaLoadSpec, SessionTransferState } from './metadata';
import {
    type AmbientFeedSource,
    type BufferProfile,
    DEFAULT_RECEIVER_PREFERENCES,
    type ReceiverPreferences
} from './preferences';
import { createEmptyQueue } from './queue';
import { createInitialRecoveryState } from './recovery';
import {
    createEmptySession,
    createProgressThrottleState,
    type SenderReportingPayload
} from './reporting';
import type { MediaSegment } from './segments';
import type { JellyfinAuthContext } from './serverUrl';
import type {
    BootStage,
    BrowseShelfItem,
    BusMessage,
    BusMessageType,
    DetailsArtworkState,
    OverlayTimerId,
    PlaybackTelemetry,
    PlayOptions,
    PrefetchedPlayback,
    ReceiverState,
    SleepTimerMode,
    SyncPlayGroupStatus,
    SyncPlayUiState,
    WaitingBackdropState,
    WebSocketConnectionStatus
} from './stateTypes';
import type { ClientSubtitleFormat, SubtitleAppearance } from './subtitles';

export type {
    AudiobookViewModel,
    BootStage,
    BootViewModel,
    BrowseShelfItem,
    BusMessage,
    BusMessageType,
    DetailsArtworkState,
    DetailsViewModel,
    LiveTvViewModel,
    LoadingViewModel,
    MusicViewModel,
    OsdToastAccent,
    OsdToastKind,
    OsdToastState,
    OverlayIntent,
    OverlayTimerId,
    PauseHudViewModel,
    PhotoViewModel,
    PlaybackTelemetry,
    PlayOptions,
    PosterAspect,
    PrefetchedPlayback,
    QueuePreviewItem,
    RebufferCapsuleViewModel,
    ReceiverPhase,
    ReceiverState,
    ReceiverViewModel,
    RecoveryErrorKind,
    RecoveryErrorState,
    SegmentToastState,
    SleepTimerMode,
    SleepTimerState,
    SyncPlayGroupStatus,
    SyncPlayLobbyViewModel,
    SyncPlayUiState,
    UpNextViewModel,
    WaitingBackdropState,
    WebSocketConnectionStatus
} from './stateTypes';

export type ReceiverEvent =
    | Readonly<{
          auth: JellyfinAuthContext;
          locale?: string | null;
          maxBitrate?: number | null;
          subtitleAppearance?: SubtitleAppearance | null;
          type: 'Authenticate';
      }>
    | Readonly<{
          stage: BootStage;
          type: 'BootStageChanged';
      }>
    | Readonly<{
          items: readonly BrowseShelfItem[];
          type: 'BrowseItemsLoaded';
      }>
    | Readonly<{
          currentMediaTimeSec: number;
          type: 'ClientSubtitleLoadFailed';
      }>
    | Readonly<{ formattedTime: string; type: 'ClockTick' }>
    | Readonly<{
          details: DetailsArtworkState;
          type: 'DetailsLoaded';
      }>
    | Readonly<{
          itemId: string;
          type: 'DetailsLoadFailed';
      }>
    | Readonly<{ itemId: string; type: 'DisplayContentRequested' }>
    | Readonly<{ type: 'ErrorScreenExpired' }>
    | Readonly<{ currentMediaTimeSec: number; type: 'IdentifyRequested' }>
    | Readonly<{
          item: JellyfinItem;
          options: PlayOptions;
          type: 'InstantMixRequested';
      }>
    | Readonly<{
          index: number;
          type: 'JumpToQueueIndexRequested';
      }>
    | Readonly<{
          itemId: string;
          lines: readonly SyncedLyricLine[];
          type: 'LyricsLoaded';
      }>
    | Readonly<{
          currentMediaTimeSec: number;
          endedReason: string;
          playSessionId?: string | null;
          type: 'MediaFinished';
      }>
    | Readonly<{
          itemId: string;
          segments: readonly MediaSegment[];
          type: 'MediaSegmentsLoaded';
      }>
    | Readonly<{
          positionSec: number;
          type: 'NativeSeekPerformed';
      }>
    | Readonly<{ type: 'NetworkRetryTriggered' }>
    | Readonly<{
          currentMediaTimeSec: number;
          type: 'NextChapterRequested';
      }>
    | Readonly<{
          prefetched: PrefetchedPlayback;
          type: 'NextItemPrefetched';
      }>
    | Readonly<{ type: 'NextTrackRequested' }>
    | Readonly<{ type: 'OverlayTimerExpired' }>
    | Readonly<{ type: 'PauseRequested' }>
    | Readonly<{ type: 'PhotoAdvanceRequested' }>
    | Readonly<{
          itemId: string;
          type: 'PhotoLoaded';
      }>
    | Readonly<{
          currentMediaTimeSec: number;
          generation: number;
          item: JellyfinItem;
          loadSpec: MediaLoadSpec;
          mediaSource: MediaSourceInfo;
          type: 'PlaybackReady';
      }>
    | Readonly<{
          errorCode: string;
          generation: number;
          httpStatus?: number;
          isConnectionError: boolean;
          isTimeout?: boolean;
          type: 'PlaybackResolutionFailed';
      }>
    | Readonly<{
          currentMediaTimeSec: number;
          type: 'PlaybackStalled';
      }>
    | Readonly<{ type: 'PlayerBuffering' }>
    | Readonly<{
          currentMediaTimeSec: number;
          detailedErrorCode?: string;
          recoverable: boolean;
          type: 'PlayerError';
      }>
    | Readonly<{ type: 'PlayerLoadComplete' }>
    | Readonly<{
          currentMediaTimeSec: number;
          type: 'PlayerPaused';
      }>
    | Readonly<{
          currentMediaTimeSec: number;
          type: 'PlayerPlaying';
      }>
    | Readonly<{
          currentMediaTimeSec: number;
          playbackRate: number;
          type: 'PlayerRateChanged';
      }>
    | Readonly<{
          currentMediaTimeSec: number;
          type: 'PlayerTimeUpdate';
      }>
    | Readonly<{
          cinemaIntroCount?: number;
          generation: number;
          items: readonly JellyfinItem[];
          options: PlayOptions;
          type: 'PlayItemsResolved';
      }>
    | Readonly<{
          mode: 'PlayLast' | 'PlayNext' | 'PlayNow';
          options: PlayOptions;
          type: 'PlayRequested';
      }>
    | Readonly<{ type: 'PlayPauseRequested' }>
    | Readonly<{
          preferences: ReceiverPreferences;
          type: 'PreferencesLoaded';
      }>
    | Readonly<{
          patch: Partial<ReceiverPreferences>;
          type: 'PreviewPreferencesRequested';
      }>
    | Readonly<{
          currentMediaTimeSec: number;
          type: 'PreviousChapterRequested';
      }>
    | Readonly<{ type: 'PreviousTrackRequested' }>
    | Readonly<{
          items: readonly JellyfinItem[];
          type: 'QueueItemsAppended';
      }>
    | Readonly<{
          items: readonly JellyfinItem[];
          type: 'QueueItemsInsertedNext';
      }>
    | Readonly<{ type: 'ReloadPreferencesRequested' }>
    | Readonly<{
          index: number;
          type: 'RemoveQueueItemRequested';
      }>
    | Readonly<{
          fromIndex: number;
          toIndex: number;
          type: 'ReorderQueueItemRequested';
      }>
    | Readonly<{
          transferState: SessionTransferState;
          type: 'ResumeSessionRequested';
      }>
    | Readonly<{
          currentMediaTimeSec: number;
          positionTicks: number;
          type: 'SeekRequested';
      }>
    | Readonly<{
          senderCount: number;
          type: 'SenderConnected';
      }>
    | Readonly<{
          senderCount: number;
          type: 'SenderDisconnected';
      }>
    | Readonly<{
          currentMediaTimeSec: number;
          index: number;
          inPlaceTrackId?: number;
          type: 'SetAudioStreamIndexRequested';
      }>
    | Readonly<{
          currentMediaTimeSec: number;
          mediaSourceId: string;
          type: 'SetMediaSourceIdRequested';
      }>
    | Readonly<{
          fromNativeCaf?: boolean;
          playbackRate: number;
          type: 'SetPlaybackRateRequested';
      }>
    | Readonly<{
          currentMediaTimeSec: number;
          repeatMode: RepeatMode;
          type: 'SetRepeatModeRequested';
      }>
    | Readonly<{
          deltaMs?: number;
          offsetMs?: number;
          type: 'SetSubtitleOffsetRequested';
      }>
    | Readonly<{
          currentMediaTimeSec: number;
          index: number | null;
          type: 'SetSubtitleStreamIndexRequested';
      }>
    | Readonly<{
          type: 'ShuffleQueueRequested';
      }>
    | Readonly<{
          currentMediaTimeSec: number;
          type: 'ShutdownRequested';
      }>
    | Readonly<{
          item: JellyfinItem;
          options: PlayOptions;
          type: 'ShuffleRequested';
      }>
    | Readonly<{
          currentMediaTimeSec: number;
          type: 'SkipActiveSegmentRequested';
      }>
    | Readonly<{ type: 'SleepTimerExpired' }>
    | Readonly<{
          minutes?: number;
          mode: SleepTimerMode | 'off';
          type: 'SleepTimerRequested';
      }>
    | Readonly<{
          fromNativeCaf: boolean;
          type: 'StopRequested';
      }>
    | Readonly<{
          action: 'pause' | 'seek' | 'unpause';
          type: 'SyncPlayCommandPending';
          untilMs: number;
      }>
    | Readonly<{
          groupId: string | null;
          groupName?: string | null;
          groupState?: SyncPlayGroupStatus;
          participants?: readonly string[];
          type: 'SyncPlayStateChanged';
      }>
    | Readonly<{
          currentMediaTimeSec: number;
          level: number;
          muted: boolean;
          type: 'SystemVolumeChanged';
      }>
    | Readonly<{
          telemetry: PlaybackTelemetry | null;
          type: 'TelemetryUpdated';
      }>
    | Readonly<{ type: 'ToggleStatsRequested' }>
    | Readonly<{
          blobUrl: string;
          sourceUrl: string;
          type: 'TrickplayTileLoaded';
      }>
    | Readonly<{ type: 'UnpauseRequested' }>
    | Readonly<{ command: string; type: 'UnsupportedCommand' }>
    | Readonly<{
          patch: Readonly<Record<string, unknown>>;
          type: 'UpdatePreferencesRequested';
      }>
    | Readonly<{
          backdrop: WaitingBackdropState;
          type: 'WaitingBackdropLoaded';
      }>
    | Readonly<{
          attempt: number;
          status: WebSocketConnectionStatus;
          type: 'WebSocketStatusChanged';
      }>;

export type ReceiverEffect =
    | Readonly<{
          language?: string;
          trackId: number;
          type: 'ApplyAudioTrack';
      }>
    | Readonly<{
          profile: BufferProfile;
          type: 'ApplyBufferProfile';
      }>
    | Readonly<{
          appearance: SubtitleAppearance | null;
          trackIndex: number | null;
          type: 'ApplyTextTrack';
      }>
    | Readonly<{ message: BusMessage; type: 'BroadcastBus' }>
    | Readonly<{
          timerId: OverlayTimerId;
          type: 'CancelOverlayTimer';
      }>
    | Readonly<{ type: 'CancelSleepTimer' }>
    | Readonly<{ type: 'ClearClientSubtitle' }>
    | Readonly<{ type: 'ClearFontAttachments' }>
    | Readonly<{ type: 'ClearTrickplayCache' }>
    | Readonly<{
          keepalive?: boolean;
          liveStreamId: string;
          type: 'CloseLiveStream';
      }>
    | Readonly<{
          auth: JellyfinAuthContext;
          type: 'ConnectWebSocket';
      }>
    | Readonly<{ type: 'DisconnectWebSocket' }>
    | Readonly<{
          feedSource: AmbientFeedSource;
          type: 'FetchBrowseItems';
      }>
    | Readonly<{ itemId: string; type: 'FetchLyrics' }>
    | Readonly<{ itemId: string; type: 'FetchMediaSegments' }>
    | Readonly<{ type: 'FetchPreferences' }>
    | Readonly<{
          type: 'FetchTrickplayTile';
          url: string;
      }>
    | Readonly<{
          format: ClientSubtitleFormat;
          type: 'LoadClientSubtitle';
          url: string;
      }>
    | Readonly<{
          attachments: readonly MediaAttachment[];
          itemId: string;
          mediaSourceId: string;
          type: 'LoadFontAttachments';
      }>
    | Readonly<{
          generation: number;
          item: JellyfinItem;
          loadSpec: MediaLoadSpec;
          type: 'LoadMediaOnPlayer';
      }>
    | Readonly<{ type: 'PlayerPause' }>
    | Readonly<{ type: 'PlayerPlay' }>
    | Readonly<{ positionSec: number; type: 'PlayerSeek' }>
    | Readonly<{ type: 'PlayerStop' }>
    | Readonly<{ item: JellyfinItem; type: 'PrefetchNextItem' }>
    | Readonly<{ type: 'PrefetchPhoto'; url: string }>
    | Readonly<{
          serverKey: string;
          type: 'ReportCapabilities';
      }>
    | Readonly<{
          broadcastType: BusMessageType;
          params: PlaybackProgressPayload;
          reportToServer: boolean;
          senderData: SenderReportingPayload;
          type: 'ReportProgress';
      }>
    | Readonly<{
          params: PlaybackProgressPayload;
          senderData: SenderReportingPayload;
          type: 'ReportStart';
      }>
    | Readonly<{
          keepalive?: boolean;
          params: PlaybackProgressPayload;
          senderData: SenderReportingPayload;
          type: 'ReportStopped';
      }>
    | Readonly<{
          itemId: string;
          type: 'ResolveDetails';
      }>
    | Readonly<{
          generation: number;
          item: JellyfinItem;
          options: PlayOptions;
          type: 'ResolveInstantMix';
      }>
    | Readonly<{
          generation: number;
          item: JellyfinItem;
          options: PlayOptions;
          skipItemLookup: boolean;
          type: 'ResolvePlayback';
      }>
    | Readonly<{
          generation: number;
          mode: 'PlayLast' | 'PlayNext' | 'PlayNow';
          options: PlayOptions;
          type: 'ResolvePlayItems';
      }>
    | Readonly<{
          generation: number;
          item: JellyfinItem;
          options: PlayOptions;
          type: 'ResolveShuffle';
      }>
    | Readonly<{
          delayMs: number;
          timerId: OverlayTimerId;
          type: 'ScheduleOverlayTimer';
      }>
    | Readonly<{
          delayMs: number;
          type: 'ScheduleSleepTimer';
      }>
    | Readonly<{
          statusText: string;
          type: 'SetApplicationState';
      }>
    | Readonly<{ seconds: number; type: 'SetAutoResumeDuration' }>
    | Readonly<{
          playbackRate: number;
          type: 'SetPlayerPlaybackRate';
      }>
    | Readonly<{ type: 'StartBackdropRotation' }>
    | Readonly<{ playSessionId: string; type: 'StartTranscoderPing' }>
    | Readonly<{
          keepalive?: boolean;
          playSessionId: string;
          type: 'StopActiveEncodings';
      }>
    | Readonly<{ type: 'StopBackdropRotation' }>
    | Readonly<{ type: 'StopTranscoderPing' }>
    | Readonly<{
          currentIndex: number;
          items: readonly JellyfinItem[];
          type: 'SyncCastQueue';
      }>;

const INITIAL_SYNC_PLAY_STATE: SyncPlayUiState = Object.freeze({
    groupId: null,
    groupName: null,
    groupState: 'idle',
    participants: Object.freeze([]),
    pendingSyncUntilMs: null
});

/**
 * Create the initial frozen ReceiverState at startup.
 * @param initialBootStage - Initial boot stage (defaults to 'ready' for unit compatibility; runtime passes 'starting').
 * @returns Frozen initial ReceiverState.
 */
export function createInitialState(
    initialBootStage: BootStage = 'ready'
): ReceiverState {
    return Object.freeze({
        ambientClock: '',
        auth: null,
        bootStage: initialBootStage,
        breadcrumbs: Object.freeze([]),
        browseItems: Object.freeze([]),
        bufferingSinceMs: null,
        capabilitiesReportedKey: null,
        cinemaIntroFeatureTitle: null,
        connectedSenderCount: 0,
        currentMediaTimeSec: 0,
        details: null,
        detailsLoadingItemId: null,
        errorBanner: null,
        hasRenderedFirstFrame: false,
        isShuttingDown: false,
        loadGeneration: 0,
        locale: 'en',
        lyrics: Object.freeze([]),
        maxBitrateOverride: null,
        mediaBadgesVisibleUntilMs: 0,
        networkRetryAttempt: 0,
        osdToast: null,
        overlayIntent: 'waiting',
        pausedSinceMs: null,
        pendingItem: null,
        pendingPlayOptions: null,
        phase: 'idle',
        photoCaptionVisibleUntilMs: 0,
        playbackRate: 1,
        preferences: DEFAULT_RECEIVER_PREFERENCES,
        prefetchedNext: null,
        progressThrottle: createProgressThrottleState(),
        queue: createEmptyQueue(),
        recovery: createInitialRecoveryState(),
        recoveryError: null,
        recoveryReason: null,
        repeatMode: 'RepeatNone',
        segments: Object.freeze([]),
        segmentToast: null,
        session: createEmptySession(),
        skippedSegmentIds: Object.freeze([]),
        sleepTimer: null,
        statsVisible: false,
        subtitleAppearance: null,
        subtitleOffsetMs: 0,
        syncPlay: INITIAL_SYNC_PLAY_STATE,
        syncPlayGroupId: null,
        telemetry: null,
        trickplayBlobUrl: null,
        trickplayPreview: null,
        trickplayVisibleUntilMs: 0,
        upNextCountdownSec: null,
        volume: Object.freeze({ level: 1, muted: false }),
        waitingBackdrop: Object.freeze({
            imageUrl: null,
            label: '',
            title: ''
        }),
        wsReconnectAttempt: 0,
        wsStatus: 'disconnected'
    });
}
