import type { JellyfinAuthContext } from '../jellyfin/client';
import type {
    JellyfinItem,
    MediaAttachment,
    MediaSourceInfo,
    PlaybackProgressPayload,
    RepeatMode
} from '../jellyfin/types';
import type { DiagnosticBreadcrumb } from './breadcrumbs';
import type {
    AudiobookViewModel,
    CriticVerdict,
    LiveTvViewModel,
    PauseHudViewModel,
    PhotoViewModel,
    PlaybackStatsSummary,
    PlayedIndicatorState,
    PosterAspect,
    ProgressBarState,
    QueuePreviewItem
} from './formatting';
import type { SupportedLocale } from './i18n';
import type { ActiveLyricsWindow, SyncedLyricLine } from './lyrics';
import type { MediaLoadSpec, SessionTransferState } from './metadata';
import {
    type AmbientFeedSource,
    type BufferProfile,
    DEFAULT_RECEIVER_PREFERENCES,
    type LoaderStyleId,
    type LyricsFontSize,
    type ReceiverPreferences,
    type TvThemeId,
    type UiScaleId
} from './preferences';
import type { PlaybackQueue } from './queue';
import { createEmptyQueue } from './queue';
import { createInitialRecoveryState, type RecoveryState } from './recovery';
import type { RecoveryErrorState } from './recoveryErrors';
import type {
    PlaybackSession,
    ProgressThrottleState,
    SenderReportingPayload,
    SystemVolumeState
} from './reporting';
import { createEmptySession, createProgressThrottleState } from './reporting';
import type { MediaSegment } from './segments';
import type { ClientSubtitleFormat, SubtitleAppearance } from './subtitles';
import type { TrickplayTilePreview } from './trickplay';

export type {
    AudiobookViewModel,
    LiveTvViewModel,
    PauseHudViewModel,
    PhotoViewModel,
    PosterAspect,
    QueuePreviewItem
} from './formatting';
export type { RecoveryErrorKind, RecoveryErrorState } from './recoveryErrors';

export type BootStage =
    'checking_tv' | 'contacting_jellyfin' | 'ready' | 'starting';

export type OsdToastAccent = 'amber' | 'frost' | 'green' | 'red' | 'violet';

export type OsdToastKind =
    | 'audio'
    | 'chapter'
    | 'disconnect'
    | 'recovery'
    | 'repeat'
    | 'shuffle'
    | 'sleep'
    | 'speed'
    | 'subtitle'
    | 'syncplay'
    | 'volume';

export interface OsdToastState {
    readonly accent: OsdToastAccent;
    readonly detail?: string;
    readonly expiresAtMs: number;
    readonly kind: OsdToastKind;
    readonly label: string;
}

export type SyncPlayGroupStatus = 'idle' | 'paused' | 'playing' | 'waiting';

export interface SyncPlayUiState {
    readonly groupId: string | null;
    readonly groupName: string | null;
    readonly groupState: SyncPlayGroupStatus;
    readonly participants: readonly string[];
    readonly pendingSyncUntilMs: number | null;
}

export type WebSocketConnectionStatus =
    'connected' | 'disconnected' | 'reconnecting';

export type OverlayTimerId =
    | 'buffering'
    | 'error_return'
    | 'network_retry'
    | 'osd'
    | 'pause_dim'
    | 'photo_caption'
    | 'photo_slide'
    | 'segment_toast'
    | 'skip_next'
    | 'syncplay_resync'
    | 'trickplay';

export type ReceiverPhase =
    'buffering' | 'idle' | 'loading' | 'paused' | 'playing' | 'resolving';

export type OverlayIntent = 'details' | 'waiting';

export type BusMessageType =
    | 'connectionerror'
    | 'error'
    | 'playbackerror'
    | 'playbackprogress'
    | 'playbackstart'
    | 'playbackstop'
    | 'playstatechange'
    | 'preferenceschange'
    | 'repeatmodechange'
    | 'volumechange';

export interface BusMessage {
    readonly data?: SenderReportingPayload;
    readonly message?: string;
    readonly preferences?: ReceiverPreferences;
    readonly type: BusMessageType;
}

export interface PlaybackTelemetry {
    readonly decodedFrames: number | null;
    readonly droppedFrames: number | null;
    readonly estimatedBandwidthBps: number | null;
    readonly height: number | null;
    readonly stallsDetected: number | null;
    readonly streamBandwidthBps: number | null;
    readonly width: number | null;
}

export interface PlayOptions {
    readonly audioStreamIndex?: number;
    readonly forceTranscode?: boolean;
    readonly items: readonly JellyfinItem[];
    readonly liveStreamId?: string;
    readonly mediaSourceId?: string;
    readonly startIndex?: number;
    readonly startPositionTicks?: number;
    readonly subtitleStreamIndex?: number;
}

export interface WaitingBackdropState {
    readonly imageUrl: string | null;
    readonly label: string;
    readonly title: string;
}

export interface DetailsArtworkState {
    readonly backdropUrl: string | null;
    readonly item: JellyfinItem;
    readonly logoUrl: string | null;
    readonly posterUrl: string | null;
}

export interface PrefetchedPlayback {
    readonly item: JellyfinItem;
    readonly itemId: string;
    readonly loadSpec: MediaLoadSpec;
    readonly mediaSource: MediaSourceInfo;
}

export interface SegmentToastState {
    readonly expiresAtMs: number;
    readonly label: string;
}

export type SleepTimerMode = 'end_of_item' | 'minutes';

export type SleepTimerState = Readonly<{
    expiresAtMs: number | null;
    mode: SleepTimerMode;
    totalMinutes: number | null;
}>;

export type BrowseShelfItem = Readonly<{
    id: string;
    imageUrl: string | null;
    item: JellyfinItem;
    progressPct: number | null;
    subtitle: string;
    title: string;
}>;

export interface ReceiverState {
    readonly ambientClock: string;
    readonly auth: JellyfinAuthContext | null;
    readonly bootStage: BootStage;
    readonly breadcrumbs: readonly DiagnosticBreadcrumb[];
    readonly browseItems: readonly BrowseShelfItem[];
    readonly bufferingSinceMs: number | null;
    readonly capabilitiesReportedKey: string | null;
    readonly cinemaIntroFeatureTitle: string | null;
    readonly connectedSenderCount: number;
    readonly currentMediaTimeSec: number;
    readonly details: DetailsArtworkState | null;
    readonly detailsLoadingItemId: string | null;
    readonly errorBanner: string | null;
    readonly hasRenderedFirstFrame: boolean;
    readonly isShuttingDown: boolean;
    readonly loadGeneration: number;
    readonly locale: SupportedLocale;
    readonly lyrics: readonly SyncedLyricLine[];
    readonly maxBitrateOverride: number | null;
    readonly mediaBadgesVisibleUntilMs: number;
    readonly networkRetryAttempt: number;
    readonly osdToast: OsdToastState | null;
    readonly overlayIntent: OverlayIntent;
    readonly pausedSinceMs: number | null;
    readonly pendingItem: JellyfinItem | null;
    readonly pendingPlayOptions: PlayOptions | null;
    readonly phase: ReceiverPhase;
    readonly photoCaptionVisibleUntilMs: number;
    readonly playbackRate: number;
    readonly prefetchedNext: PrefetchedPlayback | null;
    readonly preferences: ReceiverPreferences;
    readonly progressThrottle: ProgressThrottleState;
    readonly queue: PlaybackQueue;
    readonly recovery: RecoveryState;
    readonly recoveryError: RecoveryErrorState | null;
    readonly recoveryReason: string | null;
    readonly repeatMode: RepeatMode;
    readonly segmentToast: SegmentToastState | null;
    readonly segments: readonly MediaSegment[];
    readonly session: PlaybackSession;
    readonly skippedSegmentIds: readonly string[];
    readonly sleepTimer: SleepTimerState | null;
    readonly statsVisible: boolean;
    readonly subtitleAppearance: SubtitleAppearance | null;
    readonly subtitleOffsetMs: number;
    readonly syncPlay: SyncPlayUiState;
    readonly syncPlayGroupId: string | null;
    readonly telemetry: PlaybackTelemetry | null;
    readonly trickplayBlobUrl: string | null;
    readonly trickplayPreview: TrickplayTilePreview | null;
    readonly trickplayVisibleUntilMs: number;
    readonly upNextCountdownSec: number | null;
    readonly volume: SystemVolumeState;
    readonly waitingBackdrop: WaitingBackdropState;
    readonly wsReconnectAttempt: number;
    readonly wsStatus: WebSocketConnectionStatus;
}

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

export interface BootViewModel {
    readonly stage: BootStage;
    readonly statusLabel: string;
}

export interface DetailsViewModel {
    readonly aspect: PosterAspect;
    readonly backdropUrl: string | null;
    readonly communityRating: string | null;
    readonly criticRating: string | null;
    readonly criticVerdict: CriticVerdict;
    readonly genres: string;
    readonly isLoading?: boolean;
    readonly logoUrl: string | null;
    readonly miscInfo: string;
    readonly overview: string;
    readonly playedIndicator: PlayedIndicatorState;
    readonly posterUrl: string | null;
    readonly progressBar: ProgressBarState;
    readonly tagline: string;
    readonly title: string;
}

export interface LoadingViewModel {
    readonly aspect: PosterAspect;
    readonly backdropUrl: string | null;
    readonly badges: readonly string[];
    readonly isCinemaIntro: boolean;
    readonly isLiveTv: boolean;
    readonly logoUrl: string | null;
    readonly mediaNoun: string;
    readonly posterUrl: string | null;
    readonly recoveryReason: string | null;
    readonly statusLabel: string;
    readonly subtitle: string;
    readonly tagline: string;
    readonly title: string;
    readonly transcodeReasonLabel: string | null;
}

export interface UpNextViewModel {
    readonly artworkUrl: string | null;
    readonly countdownSec: number;
    readonly subtitle: string;
    readonly title: string;
}

export interface MusicViewModel {
    readonly album: string;
    readonly artist: string;
    readonly artworkUrl: string | null;
    readonly audioBadge: string;
    readonly durationLabel: string;
    readonly isBuffering: boolean;
    readonly isDimmed: boolean;
    readonly isPaused: boolean;
    readonly lyrics: ActiveLyricsWindow | null;
    readonly positionLabel: string;
    readonly progressPercent: number;
    readonly repeatMode: RepeatMode;
    readonly title: string;
    readonly trackCounter: string | null;
    readonly upcomingTracks: readonly QueuePreviewItem[];
    readonly year: string;
}

export interface RebufferCapsuleViewModel {
    readonly accent: 'amber' | 'frost' | 'violet';
    readonly badge: string | null;
    readonly label: string;
    readonly sublabel: string | null;
}

export interface SyncPlayLobbyViewModel {
    readonly backdropUrl: string | null;
    readonly groupName: string;
    readonly itemSubtitle: string;
    readonly itemTitle: string | null;
    readonly participants: readonly string[];
    readonly statusLabel: string;
}

export interface ReceiverViewModel {
    readonly ambientClock: string;
    readonly ambientDate: string | null;
    readonly ambientMinimalMode: boolean;
    readonly audiobook: AudiobookViewModel | null;
    readonly boot: BootViewModel | null;
    readonly breadcrumbs: readonly string[];
    readonly browseShelf: readonly BrowseShelfItem[];
    readonly castAppStatusText: string;
    readonly cinemaIntroBanner: string | null;
    readonly connectedSenderCount: number;
    readonly customAccentHex: string;
    readonly details: DetailsViewModel | null;
    readonly detailsLoading: boolean;
    readonly errorBanner: string | null;
    readonly errorCountdownSec: number | null;
    readonly hasClientSubtitle: boolean;
    readonly isMuted: boolean;
    readonly isShuttingDown: boolean;
    readonly liveTv: LiveTvViewModel | null;
    readonly loaderStyle: LoaderStyleId;
    readonly loading: LoadingViewModel | null;
    readonly locale: SupportedLocale;
    readonly lyricsFontSize: LyricsFontSize;
    readonly mediaBadges: readonly string[];
    readonly mode:
        | 'audiobook'
        | 'boot'
        | 'details'
        | 'error'
        | 'loading'
        | 'music'
        | 'photo'
        | 'playback'
        | 'syncplay_lobby'
        | 'waiting';
    readonly music: MusicViewModel | null;
    readonly osdToast: OsdToastState | null;
    readonly pauseHud: PauseHudViewModel | null;
    readonly photo: PhotoViewModel | null;
    readonly playerBackdropUrl: string | null;
    readonly rebufferCapsule: RebufferCapsuleViewModel | null;
    readonly recoveryError: RecoveryErrorState | null;
    readonly segmentToast: string | null;
    readonly showAmbientFanart: boolean;
    readonly showMusicVisualizer: boolean;
    readonly sleepTimerLabel: string | null;
    readonly stats: PlaybackStatsSummary | null;
    readonly subtitleOffsetMs: number;
    readonly syncPlayLobby: SyncPlayLobbyViewModel | null;
    readonly trickplay: TrickplayTilePreview | null;
    readonly trickplayChapterName: string | null;
    readonly trickplayTimeLabel: string | null;
    readonly tvTheme: TvThemeId;
    readonly uiScale: UiScaleId;
    readonly upNext: UpNextViewModel | null;
    readonly waiting: WaitingBackdropState;
    readonly wsReconnecting: boolean;
}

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
