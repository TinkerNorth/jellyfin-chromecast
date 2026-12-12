import type { JellyfinAuthContext } from '../jellyfin/client';
import type {
    JellyfinItem,
    MediaSourceInfo,
    PlaybackProgressPayload,
    RepeatMode
} from '../jellyfin/types';
import type {
    CriticVerdict,
    PlaybackStatsSummary,
    PlayedIndicatorState,
    ProgressBarState,
    UpNextPreview
} from './formatting';
import type { MediaLoadSpec } from './metadata';
import type { PlaybackQueue } from './queue';
import { createEmptyQueue } from './queue';
import type {
    PlaybackSession,
    ProgressThrottleState,
    SenderReportingPayload,
    SystemVolumeState
} from './reporting';
import { createEmptySession, createProgressThrottleState } from './reporting';
import type { SubtitleAppearance } from './subtitles';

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
    | 'repeatmodechange'
    | 'volumechange';

export interface BusMessage {
    readonly data?: SenderReportingPayload;
    readonly message?: string;
    readonly type: BusMessageType;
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
    readonly title: string;
}

export interface DetailsArtworkState {
    readonly backdropUrl: string | null;
    readonly item: JellyfinItem;
    readonly logoUrl: string | null;
    readonly posterUrl: string | null;
}

export interface ReceiverState {
    readonly auth: JellyfinAuthContext | null;
    readonly capabilitiesReportedKey: string | null;
    readonly details: DetailsArtworkState | null;
    readonly loadGeneration: number;
    readonly maxBitrateOverride: number | null;
    readonly overlayIntent: OverlayIntent;
    readonly pendingItem: JellyfinItem | null;
    readonly phase: ReceiverPhase;
    readonly progressThrottle: ProgressThrottleState;
    readonly queue: PlaybackQueue;
    readonly repeatMode: RepeatMode;
    readonly session: PlaybackSession;
    readonly statsVisible: boolean;
    readonly subtitleAppearance: SubtitleAppearance | null;
    readonly volume: SystemVolumeState;
    readonly waitingBackdrop: WaitingBackdropState;
}

export type ReceiverEvent =
    | Readonly<{
          auth: JellyfinAuthContext;
          maxBitrate?: number | null;
          subtitleAppearance?: SubtitleAppearance | null;
          type: 'Authenticate';
      }>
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
          currentMediaTimeSec: number;
          endedReason: string;
          playSessionId?: string | null;
          type: 'MediaFinished';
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
          isConnectionError: boolean;
          type: 'PlaybackResolutionFailed';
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
          items: readonly JellyfinItem[];
          type: 'QueueItemsAppended';
      }>
    | Readonly<{ type: 'PreviousTrackRequested' }>
    | Readonly<{
          currentMediaTimeSec: number;
          positionTicks: number;
          type: 'SeekRequested';
      }>
    | Readonly<{
          currentMediaTimeSec: number;
          index: number;
          type: 'SetAudioStreamIndexRequested';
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
          currentMediaTimeSec: number;
          type: 'ShutdownRequested';
      }>
    | Readonly<{
          item: JellyfinItem;
          options: PlayOptions;
          type: 'ShuffleRequested';
      }>
    | Readonly<{
          fromNativeCaf: boolean;
          type: 'StopRequested';
      }>
    | Readonly<{
          currentMediaTimeSec: number;
          level: number;
          muted: boolean;
          type: 'SystemVolumeChanged';
      }>
    | Readonly<{ type: 'ToggleStatsRequested' }>
    | Readonly<{ type: 'UnpauseRequested' }>
    | Readonly<{ command: string; type: 'UnsupportedCommand' }>
    | Readonly<{
          backdrop: WaitingBackdropState;
          type: 'WaitingBackdropLoaded';
      }>;

export type ReceiverEffect =
    | Readonly<{
          appearance: SubtitleAppearance | null;
          trackIndex: number | null;
          type: 'ApplyTextTrack';
      }>
    | Readonly<{ message: BusMessage; type: 'BroadcastBus' }>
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
    | Readonly<{ type: 'StartBackdropRotation' }>
    | Readonly<{ playSessionId: string; type: 'StartTranscoderPing' }>
    | Readonly<{
          keepalive?: boolean;
          playSessionId: string;
          type: 'StopActiveEncodings';
      }>
    | Readonly<{ type: 'StopBackdropRotation' }>
    | Readonly<{ type: 'StopTranscoderPing' }>;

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

export interface ReceiverViewModel {
    readonly details: DetailsViewModel | null;
    readonly loading: LoadingViewModel | null;
    readonly mode: 'details' | 'loading' | 'playback' | 'waiting';
    readonly playerBackdropUrl: string | null;
    readonly showPlayer: boolean;
    readonly stats: PlaybackStatsSummary | null;
    readonly upNext: UpNextPreview | null;
    readonly waiting: WaitingBackdropState;
}

/**
 * Create the initial frozen ReceiverState at startup.
 * @returns Frozen initial ReceiverState.
 */
export function createInitialState(): ReceiverState {
    return Object.freeze({
        auth: null,
        capabilitiesReportedKey: null,
        details: null,
        loadGeneration: 0,
        maxBitrateOverride: null,
        overlayIntent: 'waiting',
        pendingItem: null,
        phase: 'idle',
        progressThrottle: createProgressThrottleState(),
        queue: createEmptyQueue(),
        repeatMode: 'RepeatNone',
        session: createEmptySession(),
        statsVisible: false,
        subtitleAppearance: null,
        volume: Object.freeze({ level: 1, muted: false }),
        waitingBackdrop: Object.freeze({ imageUrl: null, title: '' })
    });
}
