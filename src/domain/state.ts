import type { JellyfinAuthContext } from '../jellyfin/client';
import type {
    JellyfinItem,
    MediaAttachment,
    MediaSourceInfo,
    PlaybackProgressPayload,
    RepeatMode
} from '../jellyfin/types';
import type {
    CriticVerdict,
    PlaybackStatsSummary,
    PlayedIndicatorState,
    ProgressBarState
} from './formatting';
import type { SupportedLocale } from './i18n';
import type { ActiveLyricsWindow, SyncedLyricLine } from './lyrics';
import type { MediaLoadSpec, SessionTransferState } from './metadata';
import {
    DEFAULT_RECEIVER_PREFERENCES,
    type ReceiverPreferences
} from './preferences';
import type { PlaybackQueue } from './queue';
import { createEmptyQueue } from './queue';
import { createInitialRecoveryState, type RecoveryState } from './recovery';
import type {
    PlaybackSession,
    ProgressThrottleState,
    SenderReportingPayload,
    SystemVolumeState
} from './reporting';
import { createEmptySession, createProgressThrottleState } from './reporting';
import type { MediaSegment } from './segments';
import type { SubtitleAppearance } from './subtitles';
import type { TrickplayTilePreview } from './trickplay';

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

export interface ReceiverState {
    readonly ambientClock: string;
    readonly auth: JellyfinAuthContext | null;
    readonly capabilitiesReportedKey: string | null;
    readonly currentMediaTimeSec: number;
    readonly details: DetailsArtworkState | null;
    readonly errorBanner: string | null;
    readonly loadGeneration: number;
    readonly locale: SupportedLocale;
    readonly lyrics: readonly SyncedLyricLine[];
    readonly maxBitrateOverride: number | null;
    readonly mediaBadgesVisibleUntilMs: number;
    readonly overlayIntent: OverlayIntent;
    readonly pendingItem: JellyfinItem | null;
    readonly phase: ReceiverPhase;
    readonly playbackRate: number;
    readonly prefetchedNext: PrefetchedPlayback | null;
    readonly preferences: ReceiverPreferences;
    readonly progressThrottle: ProgressThrottleState;
    readonly queue: PlaybackQueue;
    readonly recovery: RecoveryState;
    readonly repeatMode: RepeatMode;
    readonly segmentToast: SegmentToastState | null;
    readonly segments: readonly MediaSegment[];
    readonly session: PlaybackSession;
    readonly skippedSegmentIds: readonly string[];
    readonly statsVisible: boolean;
    readonly subtitleAppearance: SubtitleAppearance | null;
    readonly syncPlayGroupId: string | null;
    readonly telemetry: PlaybackTelemetry | null;
    readonly trickplayBlobUrl: string | null;
    readonly trickplayPreview: TrickplayTilePreview | null;
    readonly trickplayVisibleUntilMs: number;
    readonly upNextCountdownSec: number | null;
    readonly volume: SystemVolumeState;
    readonly waitingBackdrop: WaitingBackdropState;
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
          currentMediaTimeSec: number;
          type: 'ClientSubtitleLoadFailed';
      }>
    | Readonly<{ formattedTime: string; type: 'ClockTick' }>
    | Readonly<{
          details: DetailsArtworkState;
          type: 'DetailsLoaded';
      }>
    | Readonly<{ itemId: string; type: 'DisplayContentRequested' }>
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
    | Readonly<{
          currentMediaTimeSec: number;
          type: 'NextChapterRequested';
      }>
    | Readonly<{
          prefetched: PrefetchedPlayback;
          type: 'NextItemPrefetched';
      }>
    | Readonly<{ type: 'NextTrackRequested' }>
    | Readonly<{ type: 'PauseRequested' }>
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
    | Readonly<{
          fromNativeCaf: boolean;
          type: 'StopRequested';
      }>
    | Readonly<{
          groupId: string | null;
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
      }>;

export type ReceiverEffect =
    | Readonly<{
          language?: string;
          trackId: number;
          type: 'ApplyAudioTrack';
      }>
    | Readonly<{
          appearance: SubtitleAppearance | null;
          trackIndex: number | null;
          type: 'ApplyTextTrack';
      }>
    | Readonly<{ message: BusMessage; type: 'BroadcastBus' }>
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
    | Readonly<{ itemId: string; type: 'FetchLyrics' }>
    | Readonly<{ itemId: string; type: 'FetchMediaSegments' }>
    | Readonly<{ type: 'FetchPreferences' }>
    | Readonly<{
          type: 'FetchTrickplayTile';
          url: string;
      }>
    | Readonly<{
          format: 'ass' | 'pgs';
          url: string;
          type: 'LoadClientSubtitle';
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

export interface DetailsViewModel {
    readonly backdropUrl: string | null;
    readonly communityRating: string | null;
    readonly criticRating: string | null;
    readonly criticVerdict: CriticVerdict;
    readonly genres: string;
    readonly logoUrl: string | null;
    readonly miscInfo: string;
    readonly overview: string;
    readonly playedIndicator: PlayedIndicatorState;
    readonly posterUrl: string | null;
    readonly progressBar: ProgressBarState;
    readonly title: string;
}

export interface LoadingViewModel {
    readonly backdropUrl: string | null;
    readonly subtitle: string;
    readonly title: string;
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
    readonly lyrics: ActiveLyricsWindow | null;
    readonly positionLabel: string;
    readonly progressPercent: number;
    readonly title: string;
}

export interface ReceiverViewModel {
    readonly ambientClock: string;
    readonly details: DetailsViewModel | null;
    readonly errorBanner: string | null;
    readonly loading: LoadingViewModel | null;
    readonly locale: SupportedLocale;
    readonly mediaBadges: readonly string[];
    readonly mode: 'details' | 'loading' | 'music' | 'playback' | 'waiting';
    readonly music: MusicViewModel | null;
    readonly playerBackdropUrl: string | null;
    readonly segmentToast: string | null;
    readonly stats: PlaybackStatsSummary | null;
    readonly trickplay: TrickplayTilePreview | null;
    readonly trickplayChapterName: string | null;
    readonly upNext: UpNextViewModel | null;
    readonly waiting: WaitingBackdropState;
}

/**
 * Create the initial frozen ReceiverState at startup.
 * @returns Frozen initial ReceiverState.
 */
export function createInitialState(): ReceiverState {
    return Object.freeze({
        ambientClock: '',
        auth: null,
        capabilitiesReportedKey: null,
        currentMediaTimeSec: 0,
        details: null,
        errorBanner: null,
        loadGeneration: 0,
        locale: 'en',
        lyrics: Object.freeze([]),
        maxBitrateOverride: null,
        mediaBadgesVisibleUntilMs: 0,
        overlayIntent: 'waiting',
        pendingItem: null,
        phase: 'idle',
        playbackRate: 1,
        preferences: DEFAULT_RECEIVER_PREFERENCES,
        prefetchedNext: null,
        progressThrottle: createProgressThrottleState(),
        queue: createEmptyQueue(),
        recovery: createInitialRecoveryState(),
        repeatMode: 'RepeatNone',
        segments: Object.freeze([]),
        segmentToast: null,
        session: createEmptySession(),
        skippedSegmentIds: Object.freeze([]),
        statsVisible: false,
        subtitleAppearance: null,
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
        })
    });
}
