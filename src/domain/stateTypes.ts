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
import type {
    JellyfinItem,
    MediaSourceInfo,
    RepeatMode
} from './jellyfinTypes';
import type { ActiveLyricsWindow, SyncedLyricLine } from './lyrics';
import type { MediaLoadSpec } from './metadata';
import type {
    LoaderStyleId,
    LyricsFontSize,
    ReceiverPreferences,
    TvThemeId,
    UiScaleId
} from './preferences';
import type { PlaybackQueue } from './queue';
import type { RecoveryState } from './recovery';
import type { RecoveryErrorKind, RecoveryErrorState } from './recoveryErrors';
import type {
    PlaybackSession,
    ProgressThrottleState,
    SenderReportingPayload,
    SystemVolumeState
} from './reporting';
import type { MediaSegment } from './segments';
import type { JellyfinAuthContext } from './serverUrl';
import type { SubtitleAppearance } from './subtitles';
import type { TrickplayTilePreview } from './trickplay';

export type {
    AudiobookViewModel,
    LiveTvViewModel,
    PauseHudViewModel,
    PhotoViewModel,
    PosterAspect,
    QueuePreviewItem,
    RecoveryErrorKind,
    RecoveryErrorState
};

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

export type QueueResolution =
    | Readonly<{
          generation: number;
          item: JellyfinItem;
          options: PlayOptions;
          type: 'ResolveInstantMix';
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
      }>;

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
    readonly revision: number;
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
    readonly cinemaIntroFeatureTitle: string | null;
    readonly connectedSenderCount: number;
    readonly currentMediaTimeSec: number;
    readonly details: DetailsArtworkState | null;
    readonly detailsLoadingItemId: string | null;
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
    readonly pendingQueueRequest: QueueResolution | null;
    readonly phase: ReceiverPhase;
    readonly photoCaptionVisibleUntilMs: number;
    readonly playbackRate: number;
    readonly prefetchedNext: PrefetchedPlayback | null;
    readonly prefetchRevision: number;
    readonly preferences: ReceiverPreferences;
    readonly progressThrottle: ProgressThrottleState;
    readonly queue: PlaybackQueue;
    readonly recovery: RecoveryState;
    readonly recoveryError: RecoveryErrorState | null;
    readonly recoveryReason: string | null;
    readonly repeatMode: RepeatMode;
    readonly segmentToast: SegmentToastState | null;
    readonly segments: readonly MediaSegment[];
    readonly senderId: string | null;
    readonly session: PlaybackSession;
    readonly skippedSegmentIds: readonly string[];
    readonly sleepTimer: SleepTimerState | null;
    readonly statsVisible: boolean;
    readonly subtitleAppearance: SubtitleAppearance | null;
    readonly subtitleOffsetMs: number;
    readonly syncPlay: SyncPlayUiState;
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
