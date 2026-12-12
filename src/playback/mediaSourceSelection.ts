import type {
    BaseItemDto,
    ChapterInfo,
    MediaSourceInfo,
    MediaStream,
    PlaybackProgressInfo,
    RepeatMode
} from '@jellyfin/sdk/lib/generated-client';
import type { SubtitleAppearance } from '../types/global';
import { computePositionTicks, type PlaybackSession } from './playbackSession';
import { formatSubtitleColor } from './subtitleSwitch';

export interface ReceiverVolumeSnapshot {
    readonly level?: number;
    readonly muted?: boolean;
}

export interface SenderNowPlayingItem {
    readonly Album?: string | null;
    readonly Artists?: string[] | null;
    readonly BackdropImageTag?: string;
    readonly BackdropItemId?: string | null;
    readonly Chapters?: ChapterInfo[];
    readonly Id?: string | null;
    readonly IndexNumber?: number | null;
    readonly IndexNumberEnd?: number | null;
    readonly LogoImageTag?: string;
    readonly LogoItemId?: string | null;
    readonly MediaStreams?: MediaStream[] | null;
    readonly MediaType?: string;
    readonly Name?: string | null;
    readonly ParentIndexNumber?: number | null;
    readonly PremiereDate?: string | null;
    readonly PrimaryImageItemId?: string | null;
    readonly PrimaryImageTag?: string;
    readonly ProductionYear?: number | null;
    readonly RunTimeTicks: number | null;
    readonly SeriesName?: string | null;
    readonly ServerId?: string | null;
    readonly ThumbImageTag?: string;
    readonly ThumbItemId?: string | null;
    readonly Type?: string;
}

export interface SenderReportingPayload {
    readonly ItemId: string | null | undefined;
    readonly NextMediaType?: string;
    readonly NowPlayingItem: SenderNowPlayingItem;
    readonly PlayState: PlaybackProgressInfo;
}

export interface TextTrackStyleConfig {
    readonly backgroundColor?: string;
    readonly edgeColor?: string;
    readonly edgeType?: framework.messages.TextTrackEdgeType;
    readonly fontFamily?: string;
    readonly fontScale: number;
    readonly foregroundColor?: string;
}

/**
 * Determine whether a media source may be direct-played over plain HTTP without custom headers.
 * @param mediaSource - Candidate Jellyfin media source.
 * @returns True when the source satisfies direct-play requirements.
 */
export function isDirectPlayEligible(mediaSource: MediaSourceInfo): boolean {
    return Boolean(
        mediaSource.SupportsDirectPlay &&
        mediaSource.Protocol === 'Http' &&
        !mediaSource.RequiredHttpHeaders?.length
    );
}

/**
 * Select the highest-priority playable media source without mutating the input array or elements.
 * @param versions - Candidate media sources returned by PlaybackInfo.
 * @returns Normalized copy of the chosen media source, or null if none can play.
 */
export function selectOptimalMediaSource(
    versions: readonly MediaSourceInfo[]
): MediaSourceInfo | null {
    const directPlay = versions.find(isDirectPlayEligible);

    if (directPlay) {
        return { ...directPlay };
    }

    const directStream = versions.find((source) => source.SupportsDirectStream);

    if (directStream) {
        return {
            ...directStream,
            SupportsDirectPlay: false
        };
    }

    const transcode = versions.find((source) => source.SupportsTranscoding);

    if (transcode) {
        return {
            ...transcode,
            SupportsDirectPlay: false
        };
    }

    return null;
}

/**
 * Map a Jellyfin subtitle size preference name to a CAF font scale factor.
 * @param textSize - Subtitle size token from sender settings.
 * @returns Numeric scale factor for CAF TextTrackStyle.
 */
export function resolveSubtitleFontScale(textSize?: string | null): number {
    switch (textSize) {
        case 'smaller':
            return 0.6;
        case 'small':
            return 0.8;
        case 'large':
            return 1.15;
        case 'larger':
            return 1.3;
        case 'extralarge':
            return 1.45;
        default:
            return 1.0;
    }
}

/**
 * Build a pure CAF TextTrackStyle configuration from sender subtitle appearance preferences.
 * @param appearance - Subtitle appearance preferences sent by the Jellyfin client.
 * @param defaultDropShadow - CAF DROP_SHADOW edge type constant.
 * @returns Frozen TextTrackStyleConfig ready to apply to CAF TextTrackStyle.
 */
export function resolveTextTrackStyleConfig(
    appearance: SubtitleAppearance,
    defaultDropShadow: framework.messages.TextTrackEdgeType
): TextTrackStyleConfig {
    const formattedColor = appearance.textColor
        ? formatSubtitleColor(appearance.textColor)
        : undefined;

    return Object.freeze({
        backgroundColor:
            appearance.textBackground === 'transparent'
                ? '#00000000'
                : undefined,
        edgeColor: appearance.dropShadow != null ? '#000000FF' : undefined,
        edgeType:
            appearance.dropShadow != null
                ? appearance.dropShadow || defaultDropShadow
                : undefined,
        fontFamily:
            appearance.font && appearance.font.length > 0
                ? appearance.font
                : undefined,
        fontScale: resolveSubtitleFontScale(appearance.textSize),
        foregroundColor: formattedColor
    });
}

/**
 * Build Jellyfin PlaybackProgressInfo from explicit session, player, and volume inputs.
 * @param state - Active playback session.
 * @param currentTimeSec - Current player position in seconds.
 * @param isPaused - Whether CAF player is currently paused.
 * @param volume - Current system volume snapshot.
 * @param repeatMode - Active repeat mode.
 * @returns Jellyfin PlaybackProgressInfo payload.
 */
export function buildReportingParams(
    state: PlaybackSession,
    currentTimeSec: number,
    isPaused: boolean,
    volume: ReceiverVolumeSnapshot | null | undefined,
    repeatMode: RepeatMode
): PlaybackProgressInfo {
    return {
        AudioStreamIndex: state.audioStreamIndex,
        CanSeek: state.canSeek,
        IsMuted: volume?.muted ?? false,
        IsPaused: isPaused,
        ItemId: state.itemId,
        LiveStreamId: state.liveStreamId,
        MediaSourceId: state.mediaSourceId,
        PlayMethod: state.playMethod,
        PlaySessionId: state.playSessionId,
        PositionTicks: computePositionTicks(state, currentTimeSec),
        RepeatMode: repeatMode,
        SubtitleStreamIndex: state.subtitleStreamIndex,
        VolumeLevel: Math.round((volume?.level ?? 0) * 100)
    };
}

/**
 * Resolve primary, backdrop, thumb, and logo image references for sender playback reports.
 * @param item - Active Jellyfin item.
 * @returns Partial NowPlayingItem image properties.
 */
function resolveSenderImageMetadata(
    item: BaseItemDto
): Partial<SenderNowPlayingItem> {
    const imageTags = item.ImageTags ?? {};
    const primary = item.SeriesPrimaryImageTag
        ? {
              PrimaryImageItemId: item.SeriesId,
              PrimaryImageTag: item.SeriesPrimaryImageTag
          }
        : imageTags.Primary
          ? {
                PrimaryImageItemId: item.Id,
                PrimaryImageTag: imageTags.Primary
            }
          : item.AlbumPrimaryImageTag
            ? {
                  PrimaryImageItemId: item.AlbumId,
                  PrimaryImageTag: item.AlbumPrimaryImageTag
              }
            : {};

    const backdrop = item.BackdropImageTags?.length
        ? {
              BackdropImageTag: item.BackdropImageTags[0],
              BackdropItemId: item.Id
          }
        : item.ParentBackdropImageTags?.length
          ? {
                BackdropImageTag: item.ParentBackdropImageTags[0],
                BackdropItemId: item.ParentBackdropItemId
            }
          : {};

    const thumb = imageTags.Thumb
        ? {
              ThumbImageTag: imageTags.Thumb,
              ThumbItemId: item.Id
          }
        : {};

    const logo = imageTags.Logo
        ? {
              LogoImageTag: imageTags.Logo,
              LogoItemId: item.Id
          }
        : item.ParentLogoImageTag
          ? {
                LogoImageTag: item.ParentLogoImageTag,
                LogoItemId: item.ParentLogoItemId
            }
          : {};

    return {
        ...backdrop,
        ...logo,
        ...primary,
        ...thumb
    };
}

/**
 * Build the playback status object broadcast to Cast senders over the message bus.
 * @param playbackState - Active playback session.
 * @param reportingData - PlaybackProgressInfo for the active session.
 * @param nextMediaType - Optional media type of the next queued item.
 * @returns Immutable SenderReportingPayload.
 */
export function buildSenderReportingData(
    playbackState: PlaybackSession,
    reportingData: PlaybackProgressInfo,
    nextMediaType?: string | null
): SenderReportingPayload {
    const item = playbackState.item;

    if (!item) {
        return Object.freeze({
            ItemId: reportingData.ItemId,
            NowPlayingItem: Object.freeze({
                Id: reportingData.ItemId,
                RunTimeTicks: playbackState.runtimeTicks
            }),
            PlayState: reportingData
        });
    }

    const mediaSource = item.MediaSources?.find(
        (candidate) => candidate.Id === reportingData.MediaSourceId
    );
    const nowPlayingItem: SenderNowPlayingItem = Object.freeze({
        Album: item.Album,
        Artists: item.Artists,
        Chapters: item.Chapters ?? [],
        Id: reportingData.ItemId,
        IndexNumber: item.IndexNumber,
        IndexNumberEnd: item.IndexNumberEnd,
        MediaStreams: mediaSource ? mediaSource.MediaStreams : [],
        MediaType: item.MediaType,
        Name: item.Name,
        ParentIndexNumber: item.ParentIndexNumber,
        PremiereDate: item.PremiereDate,
        ProductionYear: item.ProductionYear,
        RunTimeTicks: playbackState.runtimeTicks,
        SeriesName: item.SeriesName,
        ServerId: item.ServerId,
        Type: item.Type,
        ...resolveSenderImageMetadata(item)
    });

    if (playbackState.playNextItemBool && nextMediaType) {
        return Object.freeze({
            ItemId: reportingData.ItemId,
            NextMediaType: nextMediaType,
            NowPlayingItem: nowPlayingItem,
            PlayState: reportingData
        });
    }

    return Object.freeze({
        ItemId: reportingData.ItemId,
        NowPlayingItem: nowPlayingItem,
        PlayState: reportingData
    });
}
