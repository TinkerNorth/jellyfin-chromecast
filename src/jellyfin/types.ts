export type RepeatMode = 'RepeatAll' | 'RepeatNone' | 'RepeatOne';

export type PlayMethod = 'DirectPlay' | 'DirectStream' | 'Transcode';

export type VideoRangeType =
    | 'DOVI'
    | 'DOVIWithHDR10'
    | 'DOVIWithHLG'
    | 'DOVIWithSDR'
    | 'HDR10'
    | 'HDR10Plus'
    | 'HLG'
    | 'SDR';

export type SubtitleDeliveryMethod =
    'Drop' | 'Embed' | 'Encode' | 'External' | 'Hls';

export type ProfileConditionType =
    'Equals' | 'EqualsAny' | 'GreaterThanEqual' | 'LessThanEqual' | 'NotEquals';

export type ProfileConditionValue =
    | 'AudioBitDepth'
    | 'AudioChannels'
    | 'AudioSampleRate'
    | 'Height'
    | 'IsAnamorphic'
    | 'IsSecondaryAudio'
    | 'VideoBitDepth'
    | 'VideoFramerate'
    | 'VideoLevel'
    | 'VideoProfile'
    | 'VideoRangeType'
    | 'Width';

export interface ProfileCondition {
    readonly Condition: ProfileConditionType;
    readonly IsRequired: boolean;
    readonly Property: ProfileConditionValue;
    readonly Value: string;
}

export interface DirectPlayProfile {
    readonly AudioCodec?: string;
    readonly Container: string;
    readonly Type: 'Audio' | 'Video';
    readonly VideoCodec?: string;
}

export interface TranscodingProfile {
    readonly AudioCodec: string;
    readonly BreakOnNonKeyFrames?: boolean;
    readonly Container: string;
    readonly Context: 'Streaming';
    readonly CopyTimestamps?: boolean;
    readonly MaxAudioChannels?: string;
    readonly MinSegments?: number;
    readonly Protocol: 'hls' | 'http';
    readonly Type: 'Audio' | 'Video';
    readonly VideoCodec?: string;
}

export interface CodecProfile {
    readonly ApplyConditions?: readonly ProfileCondition[];
    readonly Codec?: string;
    readonly Conditions: readonly ProfileCondition[];
    readonly Type: 'Audio' | 'Video' | 'VideoAudio';
}

export interface SubtitleProfile {
    readonly Format: string;
    readonly Method: SubtitleDeliveryMethod;
}

export interface DeviceProfile {
    readonly CodecProfiles: readonly CodecProfile[];
    readonly ContainerProfiles: readonly never[];
    readonly DirectPlayProfiles: readonly DirectPlayProfile[];
    readonly MaxStaticBitrate: number;
    readonly MaxStreamingBitrate: number;
    readonly MusicStreamingTranscodingBitrate: number;
    readonly SubtitleProfiles: readonly SubtitleProfile[];
    readonly TranscodingProfiles: readonly TranscodingProfile[];
}

export interface ClientCapabilitiesPayload {
    readonly DeviceProfile: DeviceProfile;
    readonly PlayableMediaTypes: readonly ('Audio' | 'Photo' | 'Video')[];
    readonly SupportedCommands?: readonly string[];
    readonly SupportsMediaControl: boolean;
    readonly SupportsPersistentIdentifier: boolean;
}

export interface MediaStream {
    readonly BitDepth?: number | null;
    readonly BitRate?: number | null;
    readonly Channels?: number | null;
    readonly Codec?: string | null;
    readonly DeliveryMethod?: SubtitleDeliveryMethod | null;
    readonly DeliveryUrl?: string | null;
    readonly DisplayTitle?: string | null;
    readonly Height?: number | null;
    readonly Index?: number | null;
    readonly IsDefault?: boolean | null;
    readonly IsExternalUrl?: boolean | null;
    readonly Language?: string | null;
    readonly SampleRate?: number | null;
    readonly Title?: string | null;
    readonly Type?: string | null;
    readonly VideoRange?: string | null;
    readonly VideoRangeType?: VideoRangeType | null;
    readonly Width?: number | null;
}

export interface MediaAttachment {
    readonly Codec?: string | null;
    readonly CodecTag?: string | null;
    readonly Comment?: string | null;
    readonly DeliveryUrl?: string | null;
    readonly FileName?: string | null;
    readonly Index?: number;
    readonly MimeType?: string | null;
}

export interface MediaSourceInfo {
    readonly Bitrate?: number | null;
    readonly Container?: string | null;
    readonly DefaultAudioStreamIndex?: number | null;
    readonly DefaultSubtitleStreamIndex?: number | null;
    readonly Id?: string | null;
    readonly IsInfiniteStream?: boolean | null;
    readonly LiveStreamId?: string | null;
    readonly MediaAttachments?: readonly MediaAttachment[] | null;
    readonly MediaStreams?: readonly MediaStream[] | null;
    readonly OpenToken?: string | null;
    readonly Protocol?: string | null;
    readonly RequiredHttpHeaders?: Readonly<Record<string, string>> | null;
    readonly RequiresOpening?: boolean | null;
    readonly RunTimeTicks?: number | null;
    readonly SupportsDirectPlay?: boolean | null;
    readonly SupportsDirectStream?: boolean | null;
    readonly SupportsTranscoding?: boolean | null;
    readonly TranscodingContainer?: string | null;
    readonly TranscodingSubProtocol?: string | null;
    readonly TranscodingUrl?: string | null;
    readonly VideoType?: string | null;
}

export interface ChapterInfo {
    readonly Name?: string | null;
    readonly StartPositionTicks?: number | null;
}

export interface UserItemData {
    readonly PlaybackPositionTicks?: number | null;
    readonly Played?: boolean | null;
    readonly PlayedPercentage?: number | null;
    readonly UnplayedItemCount?: number | null;
}

export interface TrickplayInfo {
    readonly Bandwidth?: number | null;
    readonly Height: number;
    readonly Interval: number;
    readonly ThumbnailCount: number;
    readonly TileHeight: number;
    readonly TileWidth: number;
    readonly Width: number;
}

export type MediaSegmentType =
    'Commercial' | 'Intro' | 'Outro' | 'Preview' | 'Recap' | 'Unknown';

export interface MediaSegmentDto {
    readonly EndTicks: number;
    readonly Id: string;
    readonly ItemId?: string;
    readonly StartTicks: number;
    readonly Type: MediaSegmentType;
}

export interface MediaSegmentsResult {
    readonly Items?: readonly MediaSegmentDto[] | null;
}

export interface LyricLineDto {
    readonly Start?: number | null;
    readonly Text: string;
}

export interface LyricResponseDto {
    readonly Lyrics?: readonly LyricLineDto[] | null;
}

export interface DisplayPreferencesDto {
    readonly Client?: string | null;
    readonly CustomPrefs?: Readonly<Record<string, string | null>> | null;
    readonly Id?: string | null;
}

export interface JellyfinItem {
    readonly Album?: string | null;
    readonly AlbumArtist?: string | null;
    readonly AlbumId?: string | null;
    readonly AlbumPrimaryImageTag?: string | null;
    readonly Artists?: readonly string[] | null;
    readonly BackdropImageTags?: readonly string[] | null;
    readonly ChannelName?: string | null;
    readonly ChannelNumber?: string | null;
    readonly Chapters?: readonly ChapterInfo[] | null;
    readonly CommunityRating?: number | null;
    readonly CriticRating?: number | null;
    readonly CurrentProgram?: JellyfinItem | null;
    readonly EndDate?: string | null;
    readonly Genres?: readonly string[] | null;
    readonly Id?: string;
    readonly ImageTags?: Readonly<Record<string, string>> | null;
    readonly IndexNumber?: number | null;
    readonly IndexNumberEnd?: number | null;
    readonly IsFolder?: boolean | null;
    readonly MediaSources?: readonly MediaSourceInfo[] | null;
    readonly MediaStreams?: readonly MediaStream[] | null;
    readonly MediaType?: string | null;
    readonly Name?: string | null;
    readonly OfficialRating?: string | null;
    readonly Overview?: string | null;
    readonly ParentBackdropImageTags?: readonly string[] | null;
    readonly ParentBackdropItemId?: string | null;
    readonly ParentIndexNumber?: number | null;
    readonly ParentLogoImageTag?: string | null;
    readonly ParentLogoItemId?: string | null;
    readonly PremiereDate?: string | null;
    readonly ProductionYear?: number | null;
    readonly RunTimeTicks?: number | null;
    readonly SeriesId?: string | null;
    readonly SeriesName?: string | null;
    readonly SeriesPrimaryImageTag?: string | null;
    readonly Status?: string | null;
    readonly Taglines?: readonly string[] | null;
    readonly Trickplay?: Readonly<
        Record<string, Readonly<Record<string, TrickplayInfo>>>
    > | null;
    readonly Type?: string | null;
    readonly UserData?: UserItemData | null;
}

export interface JellyfinItemsResult {
    readonly Items?: readonly JellyfinItem[] | null;
    readonly TotalRecordCount?: number;
}

export interface JellyfinUser {
    readonly Configuration?: {
        readonly EnableNextEpisodeAutoPlay?: boolean | null;
    } | null;
    readonly Id?: string;
}

export type JellyfinPlaystateCommand =
    | 'FastForward'
    | 'NextTrack'
    | 'Pause'
    | 'PlayPause'
    | 'PreviousTrack'
    | 'Rewind'
    | 'Seek'
    | 'Stop'
    | 'Unpause';

export interface JellyfinSessionTrackOption {
    readonly displayTitle: string;
    readonly index: number;
    readonly isDefault: boolean;
    readonly language: string | null;
}

export interface JellyfinSessionSummary {
    readonly ApplicationVersion?: string | null;
    readonly audioStreamIndex?: number | null;
    readonly audioStreams?: readonly JellyfinSessionTrackOption[];
    readonly Client?: string | null;
    readonly DeviceId?: string | null;
    readonly DeviceName?: string | null;
    readonly Id?: string | null;
    readonly NowPlayingItem?: JellyfinItem | null;
    readonly playMethod?: string | null;
    readonly PlayState?: {
        readonly AudioStreamIndex?: number | null;
        readonly IsPaused?: boolean | null;
        readonly PlayMethod?: string | null;
        readonly PositionTicks?: number | null;
        readonly SubtitleStreamIndex?: number | null;
    } | null;
    readonly positionTicks?: number | null;
    readonly runtimeTicks?: number | null;
    readonly subtitleStreamIndex?: number | null;
    readonly subtitleStreams?: readonly JellyfinSessionTrackOption[];
    readonly SupportsRemoteControl?: boolean | null;
    readonly transcodeReasons?: readonly string[];
    readonly TranscodingInfo?: {
        readonly Bitrate?: number | null;
        readonly TranscodeReasons?: readonly string[] | null;
        readonly VideoCodec?: string | null;
    } | null;
}

export interface PlaybackInfoRequest {
    readonly AudioStreamIndex?: number;
    readonly DeviceProfile: DeviceProfile;
    readonly EnableDirectPlay?: boolean;
    readonly EnableDirectStream?: boolean;
    readonly LiveStreamId?: string;
    readonly MaxStreamingBitrate: number;
    readonly MediaSourceId?: string;
    readonly StartTimeTicks: number;
    readonly SubtitleStreamIndex?: number;
}

export interface PlaybackInfoResponse {
    readonly ErrorCode?: string | null;
    readonly MediaSources?: readonly MediaSourceInfo[] | null;
    readonly PlaySessionId?: string | null;
}

export interface OpenLiveStreamRequest {
    readonly AudioStreamIndex: number | null;
    readonly DeviceProfile: DeviceProfile;
    readonly ItemId?: string;
    readonly MaxStreamingBitrate: number;
    readonly OpenToken?: string | null;
    readonly PlaySessionId: string;
    readonly StartTimeTicks: number;
    readonly SubtitleStreamIndex: number | null;
}

export interface LiveStreamResponse {
    readonly MediaSource?: MediaSourceInfo | null;
}

export interface PlaybackProgressPayload {
    readonly AudioStreamIndex: number | null;
    readonly CanSeek: boolean;
    readonly IsMuted: boolean;
    readonly IsPaused: boolean;
    readonly ItemId: string | null;
    readonly LiveStreamId: string | null;
    readonly MediaSourceId: string | null;
    readonly PlaybackRate?: number;
    readonly PlayMethod: PlayMethod | null;
    readonly PlaySessionId: string | null;
    readonly PositionTicks: number;
    readonly RepeatMode: RepeatMode;
    readonly SubtitleStreamIndex: number | null;
    readonly VolumeLevel: number;
}

export interface ItemsQuery {
    readonly artistIds?: readonly string[];
    readonly excludeLocationTypes?: readonly string[];
    readonly fields?: readonly string[];
    readonly filters?: readonly string[];
    readonly genres?: readonly string[];
    readonly ids?: readonly string[];
    readonly imageTypes?: readonly string[];
    readonly includeItemTypes?: readonly string[];
    readonly limit?: number;
    readonly maxOfficialRating?: string;
    readonly mediaTypes?: readonly string[];
    readonly parentId?: string;
    readonly recursive?: boolean;
    readonly sortBy?: readonly string[];
}

export interface PublicSystemInfo {
    readonly Id?: string;
    readonly LocalAddress?: string;
    readonly ProductName?: string;
    readonly ServerName?: string;
    readonly StartupWizardCompleted?: boolean | null;
    readonly Version?: string;
}

export interface QuickConnectResult {
    readonly AppName?: string;
    readonly AppVersion?: string;
    readonly Authenticated?: boolean;
    readonly Code?: string;
    readonly DateAdded?: string;
    readonly DeviceId?: string;
    readonly DeviceName?: string;
    readonly Secret?: string;
}

export interface QuickConnectAuthRequest {
    readonly Secret: string;
}

export type PlaystateCommand =
    | 'FastForward'
    | 'NextTrack'
    | 'Pause'
    | 'PlayPause'
    | 'PreviousTrack'
    | 'Rewind'
    | 'Seek'
    | 'Stop'
    | 'Unpause';

export interface PlaystateRequestData {
    readonly Command?: PlaystateCommand;
    readonly ControllingUserId?: string | null;
    readonly SeekPositionTicks?: number | null;
}

export type PlayCommandType =
    'PlayInstantMix' | 'PlayLast' | 'PlayNext' | 'PlayNow' | 'PlayShuffle';

export interface PlayRequestData {
    readonly AudioStreamIndex?: number | null;
    readonly ItemIds?: readonly string[] | null;
    readonly MediaSourceId?: string | null;
    readonly PlayCommand?: PlayCommandType;
    readonly StartIndex?: number | null;
    readonly StartPositionTicks?: number | null;
    readonly SubtitleStreamIndex?: number | null;
}

export interface GeneralCommandData {
    readonly Arguments?: Readonly<Record<string, string>>;
    readonly ControllingUserId?: string | null;
    readonly Name?: string;
}

export type SyncPlayCommandType = 'Pause' | 'Seek' | 'Stop' | 'Unpause';

export interface SyncPlayCommandData {
    readonly Command?: SyncPlayCommandType;
    readonly EmittedAt?: string;
    readonly GroupId?: string;
    readonly PlaylistItemId?: string;
    readonly PositionTicks?: number | null;
    readonly When?: string;
}

export interface SyncPlayGroupUpdateData {
    readonly Data?: unknown;
    readonly GroupId?: string;
    readonly Type?: string;
}

export interface JellyfinWebSocketMessage {
    readonly Data?: unknown;
    readonly MessageId?: string | null;
    readonly MessageType?: string;
    readonly ServerId?: string | null;
}
