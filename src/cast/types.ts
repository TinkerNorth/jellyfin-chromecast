import type {
    CanDisplayTypeFn,
    CastDeviceUiCapabilities,
    DeviceCapabilitiesSnapshot,
    ProbedVideoCodec,
    ProbedVideoProfile,
    RawDeviceCapabilities,
    Resolution,
    VideoCodec
} from '../domain/capabilities';
import type {
    MediaLoadSpec,
    MediaMetadataSpec,
    SessionTransferState
} from '../domain/metadata';
import type { BusMessage, PlaybackTelemetry } from '../domain/state';
import type { TextTrackStyleSpec } from '../domain/subtitles';

export type {
    CanDisplayTypeFn,
    CastDeviceUiCapabilities,
    DeviceCapabilitiesSnapshot,
    PlaybackTelemetry,
    ProbedVideoCodec,
    ProbedVideoProfile,
    RawDeviceCapabilities,
    Resolution,
    VideoCodec
};

export type CastBufferProfile = 'balanced' | 'fast' | 'stable';

export interface CastQueueSyncItem {
    readonly contentId: string;
    readonly contentType: string;
    readonly itemId: number;
    readonly metadata: MediaMetadataSpec;
}

export interface CastPlayerEventCallbacks {
    readonly onBuffering: () => void;
    readonly onError: (payload: {
        readonly currentMediaTimeSec: number;
        readonly detailedErrorCode?: string;
        readonly recoverable: boolean;
    }) => void;
    readonly onLoadComplete: () => void;
    readonly onMediaFinished: (payload: {
        readonly currentMediaTimeSec: number;
        readonly endedReason: string;
        readonly playSessionId?: string | null;
    }) => void;
    readonly onPaused: (currentMediaTimeSec: number) => void;
    readonly onPlaying: (currentMediaTimeSec: number) => void;
    readonly onRateChange?: (
        playbackRate: number,
        currentMediaTimeSec: number
    ) => void;
    readonly onTimeUpdate: (currentMediaTimeSec: number) => void;
}

export interface CastInterceptorHandlers {
    readonly onEditAudioTracks?: (language?: string) => boolean;
    readonly onEditTracksInfo: (activeTrackIds: readonly number[]) => boolean;
    readonly onQueueJump: (jump: number) => boolean;
    readonly onResumeSession?: (transferState: SessionTransferState) => boolean;
    readonly onSeek: (currentTimeSec: number) => boolean;
    readonly onSetPlaybackRate?: (playbackRate: number) => boolean;
    readonly onStop: () => void;
    readonly onStoreSession?: () => SessionTransferState | null;
}

export interface CastSystemEventCallbacks {
    readonly onReady: () => void;
    readonly onSenderConnected?: (senderCount: number) => void;
    readonly onSenderDisconnected?: (senderCount: number) => void;
    readonly onShutdown: () => void;
    readonly onVolumeChanged: (level: number, muted: boolean) => void;
}

export interface CastCustomMessageEvent {
    readonly data: unknown;
    readonly senderId?: string;
}

export interface CastTextTrackInfo {
    readonly language?: string;
    readonly trackId: number;
}

export interface CastAuthHeaderProvider {
    readonly getAuthorizationHeader: (requestUrl: string) => string | null;
}

export interface CastRuntimePort {
    readonly addCustomMessageListener: (
        namespace: string,
        listener: (event: CastCustomMessageEvent) => void
    ) => () => void;
    readonly applyAudioTrack: (trackId: number, language?: string) => boolean;
    readonly applyTextTrack: (
        trackIndex: number | null,
        style: TextTrackStyleSpec,
        language?: string | null
    ) => void;
    readonly canDisplayType: CanDisplayTypeFn;
    readonly findInPlaceAudioTrackId: (
        audioStreamIndex: number,
        language?: string | null
    ) => number | undefined;
    readonly getConnectedSenderCount?: () => number;
    readonly getCurrentTimeSec: () => number;
    readonly getDeviceUiCapabilities?: () => CastDeviceUiCapabilities;
    readonly getPlaybackRate: () => number;
    readonly getPlaybackTelemetry: () => PlaybackTelemetry | null;
    readonly getPrimarySenderId: () => string | null;
    readonly getRawDeviceCapabilities: () => RawDeviceCapabilities;
    readonly getTextTracks?: () => readonly CastTextTrackInfo[];
    readonly installInterceptors: (
        handlers: CastInterceptorHandlers
    ) => () => void;
    readonly loadMedia: (spec: MediaLoadSpec) => Promise<void>;
    readonly pause: () => void;
    readonly play: () => void;
    readonly seek: (positionSec: number) => void;
    readonly sendCustomMessage: (
        namespace: string,
        message: BusMessage
    ) => void;
    readonly setApplicationState?: (statusText: string) => void;
    readonly setAuthHeaderProvider: (
        provider: CastAuthHeaderProvider | null
    ) => void;
    readonly setAutoResumeDuration: (seconds: number) => void;
    readonly setBufferProfile?: (profile: CastBufferProfile) => void;
    readonly setPlaybackRate: (rate: number) => void;
    readonly setStreamingBandwidthHint: (bitrateBps: number) => void;
    readonly start: () => void;
    readonly stop: () => void;
    readonly subscribePlayerEvents: (
        callbacks: CastPlayerEventCallbacks
    ) => () => void;
    readonly subscribeSystemEvents: (
        callbacks: CastSystemEventCallbacks
    ) => () => void;
    readonly syncQueue: (
        items: readonly CastQueueSyncItem[],
        currentIndex: number
    ) => void;
}
