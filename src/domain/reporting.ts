import type {
    JellyfinItem,
    MediaSourceInfo,
    PlaybackProgressPayload,
    PlayMethod,
    RepeatMode
} from './jellyfinTypes';
import { secondsToTicks } from './mediaSource';
import type { EffectiveOutputCapabilities, MediaCustomData } from './metadata';

export interface SystemVolumeState {
    readonly level: number;
    readonly muted: boolean;
}

export interface PlaybackSession {
    readonly audioStreamIndex: number | null;
    readonly canClientSeek: boolean;
    readonly hasActiveClientSubtitle: boolean;
    readonly hasFallenBackToTranscode: boolean;
    readonly hasReportedStart: boolean;
    readonly isChangingStream: boolean;
    readonly item: JellyfinItem | null;
    readonly itemId: string | null;
    readonly liveStreamId: string | null;
    readonly mediaSource: MediaSourceInfo | null;
    readonly mediaSourceId: string | null;
    readonly outputCapabilities?: EffectiveOutputCapabilities;
    readonly playbackRate: number;
    readonly playMethod: PlayMethod | null;
    readonly playNextItemBool: boolean;
    readonly playSessionId: string | null;
    readonly runtimeTicks: number;
    readonly startPositionTicks: number;
    readonly subtitleStreamIndex: number | null;
}

export type PlaybackSessionPatch = Partial<PlaybackSession>;

export interface SenderReportingPayload {
    readonly ItemId: string | null;
    readonly MediaSourceId: string | null;
    readonly NextMediaType?: string;
    readonly NowPlayingItem: JellyfinItem | null;
    readonly PlayState: {
        readonly AudioStreamIndex: number | null;
        readonly CanSeek: boolean;
        readonly IsMuted: boolean;
        readonly IsPaused: boolean;
        readonly LiveStreamId: string | null;
        readonly MediaSourceId: string | null;
        readonly PlaybackRate?: number;
        readonly PlayMethod: PlayMethod | null;
        readonly PlaySessionId: string | null;
        readonly PositionTicks: number;
        readonly RepeatMode: RepeatMode;
        readonly SubtitleStreamIndex: number | null;
        readonly VolumeLevel: number;
    };
}

export interface ProgressThrottleState {
    readonly lastSenderReportMs: number;
    readonly lastServerReportMs: number;
}

export interface ProgressThrottleDecision {
    readonly nextState: ProgressThrottleState;
    readonly reportToSender: boolean;
    readonly reportToServer: boolean;
}

const SENDER_PROGRESS_INTERVAL_MS = 1_000;
const SERVER_PROGRESS_INTERVAL_MS = 5_000;

const EMPTY_SESSION: PlaybackSession = Object.freeze({
    audioStreamIndex: null,
    canClientSeek: false,
    hasActiveClientSubtitle: false,
    hasFallenBackToTranscode: false,
    hasReportedStart: false,
    isChangingStream: false,
    item: null,
    itemId: null,
    liveStreamId: null,
    mediaSource: null,
    mediaSourceId: null,
    playbackRate: 1,
    playMethod: null,
    playNextItemBool: false,
    playSessionId: null,
    runtimeTicks: 0,
    startPositionTicks: 0,
    subtitleStreamIndex: null
});

const INITIAL_THROTTLE: ProgressThrottleState = Object.freeze({
    lastSenderReportMs: 0,
    lastServerReportMs: 0
});

/**
 * Return the singleton empty immutable PlaybackSession.
 * @returns Frozen empty PlaybackSession.
 */
export function createEmptySession(): PlaybackSession {
    return EMPTY_SESSION;
}

/**
 * Create an immutable PlaybackSession for an incoming media load.
 * @param customData - Load custom data metadata.
 * @param item - Jellyfin item being played.
 * @param mediaSource - Selected normalized MediaSourceInfo.
 * @param isChangingStream - True when reloading the stream for the same item.
 * @param hasFallenBackToTranscode - True when forced-transcode fallback already ran.
 * @param playbackRate - Active playback speed multiplier (defaults to 1).
 * @returns Frozen PlaybackSession.
 */
export function createPlaybackSession(
    customData: MediaCustomData,
    item: JellyfinItem,
    mediaSource: MediaSourceInfo,
    isChangingStream = false,
    hasFallenBackToTranscode = false,
    playbackRate = 1
): PlaybackSession {
    return Object.freeze({
        audioStreamIndex: customData.audioStreamIndex,
        canClientSeek: customData.canClientSeek,
        hasActiveClientSubtitle: false,
        hasFallenBackToTranscode,
        hasReportedStart: false,
        isChangingStream,
        item,
        itemId: customData.itemId.length > 0 ? customData.itemId : null,
        liveStreamId: customData.liveStreamId,
        mediaSource,
        mediaSourceId:
            customData.mediaSourceId.length > 0
                ? customData.mediaSourceId
                : null,
        ...(customData.outputCapabilities !== undefined
            ? { outputCapabilities: customData.outputCapabilities }
            : {}),
        playbackRate,
        playMethod: customData.playMethod,
        playNextItemBool: false,
        playSessionId:
            customData.playSessionId.length > 0
                ? customData.playSessionId
                : null,
        runtimeTicks: customData.runtimeTicks,
        startPositionTicks: customData.startPositionTicks,
        subtitleStreamIndex: customData.subtitleStreamIndex
    });
}

/**
 * Apply an immutable patch to an existing PlaybackSession.
 * @param session - Current PlaybackSession.
 * @param patch - Fields to override.
 * @returns Frozen updated PlaybackSession.
 */
export function patchPlaybackSession(
    session: PlaybackSession,
    patch: PlaybackSessionPatch
): PlaybackSession {
    return Object.freeze({
        ...session,
        ...patch
    });
}

/**
 * Compute playback position in ticks, adding server-seek offset when client cannot seek.
 * @param session - Active PlaybackSession.
 * @param mediaTimeSec - Current CAF player media time in seconds.
 * @returns Non-negative integer position in ticks.
 */
export function computePositionTicks(
    session: PlaybackSession,
    mediaTimeSec: number
): number {
    const safeSec =
        Number.isFinite(mediaTimeSec) && mediaTimeSec >= 0 ? mediaTimeSec : 0;
    const baseTicks = secondsToTicks(safeSec);

    if (!session.canClientSeek && session.startPositionTicks > 0) {
        return baseTicks + session.startPositionTicks;
    }

    return baseTicks;
}

/**
 * Build a Jellyfin playback reporting payload for server progress APIs.
 * @param session - Active PlaybackSession.
 * @param mediaTimeSec - Current media time in seconds.
 * @param isPaused - Whether player is paused.
 * @param volume - System volume state.
 * @param repeatMode - Active RepeatMode.
 * @returns Frozen PlaybackProgressPayload.
 */
export function buildReportingParams(
    session: PlaybackSession,
    mediaTimeSec: number,
    isPaused: boolean,
    volume: SystemVolumeState,
    repeatMode: RepeatMode
): PlaybackProgressPayload {
    return Object.freeze({
        AudioStreamIndex: session.audioStreamIndex,
        CanSeek: session.canClientSeek || session.runtimeTicks > 0,
        IsMuted: volume.muted,
        IsPaused: isPaused,
        ItemId: session.itemId,
        LiveStreamId: session.liveStreamId,
        MediaSourceId: session.mediaSourceId,
        ...(session.playbackRate !== 1
            ? { PlaybackRate: session.playbackRate }
            : {}),
        PlayMethod: session.playMethod,
        PlaySessionId: session.playSessionId,
        PositionTicks: computePositionTicks(session, mediaTimeSec),
        RepeatMode: repeatMode,
        SubtitleStreamIndex: session.subtitleStreamIndex,
        VolumeLevel: Math.round(volume.level * 100)
    });
}

/**
 * Build the playback status payload broadcast to connected Cast senders.
 * @param session - Active PlaybackSession.
 * @param reportingParams - Built PlaybackProgressPayload.
 * @param nextMediaType - Optional MediaType of the next queued item.
 * @returns Frozen SenderReportingPayload.
 */
export function buildSenderReportingData(
    session: PlaybackSession,
    reportingParams: PlaybackProgressPayload,
    nextMediaType?: string
): SenderReportingPayload {
    return Object.freeze({
        ItemId: session.itemId,
        MediaSourceId: session.mediaSourceId,
        ...(nextMediaType !== undefined && nextMediaType.length > 0
            ? { NextMediaType: nextMediaType }
            : {}),
        NowPlayingItem: session.item,
        PlayState: Object.freeze({ ...reportingParams })
    });
}

/**
 * Return initial zeroed ProgressThrottleState.
 * @returns Frozen ProgressThrottleState.
 */
export function createProgressThrottleState(): ProgressThrottleState {
    return INITIAL_THROTTLE;
}

/**
 * Evaluate whether sender (1s) and server (5s) progress reports are due.
 * @param state - Previous throttle timestamps.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ProgressThrottleDecision with updated state.
 */
export function evaluateProgressThrottle(
    state: ProgressThrottleState,
    nowMs: number
): ProgressThrottleDecision {
    const reportToSender =
        nowMs - state.lastSenderReportMs >= SENDER_PROGRESS_INTERVAL_MS;
    const reportToServer =
        reportToSender &&
        nowMs - state.lastServerReportMs >= SERVER_PROGRESS_INTERVAL_MS;

    const nextState: ProgressThrottleState = Object.freeze({
        lastSenderReportMs: reportToSender ? nowMs : state.lastSenderReportMs,
        lastServerReportMs: reportToServer ? nowMs : state.lastServerReportMs
    });

    return Object.freeze({
        nextState,
        reportToSender,
        reportToServer
    });
}
