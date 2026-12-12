import type {
    BaseItemDto,
    MediaSourceInfo,
    PlayMethod
} from '@jellyfin/sdk/lib/generated-client';
import type { JellyfinMediaInformationCustomData } from '../types/global';

export const TICKS_PER_SECOND = 10000000;

export interface PlaybackSession {
    readonly audioStreamIndex: number | null;
    readonly canClientSeek: boolean;
    readonly canSeek: boolean;
    readonly hasFallenBackToTranscode: boolean;
    readonly hasReportedStart: boolean;
    readonly isChangingStream: boolean;
    readonly item: BaseItemDto | null;
    readonly itemId: string | undefined;
    readonly liveStreamId: string | null;
    readonly mediaSource: MediaSourceInfo | null;
    readonly mediaSourceId: string | null;
    readonly mediaType: string | null | undefined;
    readonly playMethod: PlayMethod | undefined;
    readonly playNextItemBool: boolean;
    readonly playSessionId: string;
    readonly runtimeTicks: number | null;
    readonly startPositionTicks: number;
    readonly subtitleStreamIndex: number | null;
}

export type PlaybackSessionPatch = Partial<PlaybackSession>;

/**
 * Construct an empty immutable playback session.
 * @returns Frozen empty PlaybackSession.
 */
export function createEmptyPlaybackSession(): PlaybackSession {
    return Object.freeze({
        audioStreamIndex: null,
        canClientSeek: false,
        canSeek: false,
        hasFallenBackToTranscode: false,
        hasReportedStart: false,
        isChangingStream: false,
        item: null,
        itemId: '',
        liveStreamId: '',
        mediaSource: null,
        mediaSourceId: '',
        mediaType: '',
        playMethod: undefined,
        playNextItemBool: true,
        playSessionId: '',
        runtimeTicks: 0,
        startPositionTicks: 0,
        subtitleStreamIndex: null
    });
}

/**
 * Construct an immutable playback session from resolved stream metadata.
 * @param customData - CAF media customData built for the stream.
 * @param item - Jellyfin item being played.
 * @param mediaSource - Selected Jellyfin MediaSourceInfo.
 * @param isChangingStream - Whether this session replaces a stream for the same item.
 * @param hasFallenBackToTranscode - True when playback already fell back to forced transcoding.
 * @returns Frozen PlaybackSession.
 */
export function createPlaybackSession(
    customData: JellyfinMediaInformationCustomData,
    item: BaseItemDto,
    mediaSource: MediaSourceInfo,
    isChangingStream = false,
    hasFallenBackToTranscode = false
): PlaybackSession {
    return Object.freeze({
        audioStreamIndex: customData.audioStreamIndex,
        canClientSeek: customData.canClientSeek,
        canSeek: customData.canSeek,
        hasFallenBackToTranscode,
        hasReportedStart: false,
        isChangingStream,
        item,
        itemId: customData.itemId,
        liveStreamId: customData.liveStreamId,
        mediaSource,
        mediaSourceId: customData.mediaSourceId,
        mediaType: item.MediaType,
        playMethod: customData.playMethod,
        playNextItemBool: true,
        playSessionId: customData.playSessionId,
        runtimeTicks: customData.runtimeTicks,
        startPositionTicks: customData.startPositionTicks,
        subtitleStreamIndex: customData.subtitleStreamIndex
    });
}

/**
 * Derive a new immutable playback session with updated fields.
 * @param session - Existing immutable session.
 * @param patch - Fields to replace in the derived session.
 * @returns Frozen updated PlaybackSession.
 */
export function withPlaybackSession(
    session: PlaybackSession,
    patch: PlaybackSessionPatch
): PlaybackSession {
    return Object.freeze({
        ...session,
        ...patch
    });
}

/**
 * Compute integer Jellyfin position ticks from player seconds and session seek offset.
 * @param session - Active immutable playback session.
 * @param currentTimeSec - Current player media time in seconds.
 * @returns Non-negative integer position in Jellyfin ticks.
 */
export function computePositionTicks(
    session: PlaybackSession,
    currentTimeSec: number
): number {
    const safeSeconds =
        Number.isFinite(currentTimeSec) && currentTimeSec > 0
            ? currentTimeSec
            : 0;
    let positionTicks = safeSeconds * TICKS_PER_SECOND;

    if (!session.canClientSeek) {
        positionTicks += session.startPositionTicks || 0;
    }

    return Math.round(positionTicks);
}
