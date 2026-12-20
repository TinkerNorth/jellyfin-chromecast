import { buildImageUrl, buildServerUrl } from '../jellyfin/client';
import type { JellyfinItem, PlayMethod, RepeatMode } from '../jellyfin/types';
import {
    resolveDeliveredStream,
    type PlaybackTelemetryInput
} from './deliveredStream';
import {
    formatLocaleClock,
    t,
    type MessageKey,
    type SupportedLocale
} from './i18n';
import {
    resolveActiveLyricsWindow,
    type ActiveLyricsWindow,
    type SyncedLyricLine
} from './lyrics';
import {
    getStreamByIndex,
    isAudiobookItem,
    isLiveTvItem,
    isPhotoItem,
    TICKS_PER_SECOND,
    ticksToSeconds
} from './mediaSource';
import type { EffectiveOutputCapabilities } from './metadata';
import { getNextQueueItem, type PlaybackQueue } from './queue';
import { computePositionTicks, type PlaybackSession } from './reporting';

export type { PlaybackTelemetryInput } from './deliveredStream';

export type PlayedIndicatorState =
    | Readonly<{ count: number; kind: 'count' }>
    | Readonly<{ kind: 'hidden' }>
    | Readonly<{ kind: 'played' }>;

export interface ProgressBarState {
    readonly percentage: number;
    readonly visible: boolean;
}

export type CriticVerdict = 'fresh' | 'rotten' | null;

export interface PlaybackStatsSummary {
    readonly audioCodec: string;
    readonly bitrateMbps: string;
    readonly container: string;
    readonly droppedFrames: string;
    readonly hdrRange: string;
    readonly liveBitrateMbps: string;
    readonly playMethod: string;
    readonly playSessionId: string;
    readonly resolution: string;
    readonly stalls: string;
    readonly subtitle: string;
    readonly subtitleSync?: string;
    readonly tvOutput: string;
    readonly videoCodec: string;
}

export type PosterAspect = 'portrait' | 'square' | 'wide';

export interface QueuePreviewItem {
    readonly artist: string;
    readonly artworkUrl: string | null;
    readonly durationLabel: string;
    readonly title: string;
}

export interface AudiobookViewModel {
    readonly author: string;
    readonly chapterName: string | null;
    readonly chapterProgressPercent: number | null;
    readonly coverUrl: string | null;
    readonly durationLabel: string;
    readonly isBuffering: boolean;
    readonly isDimmed: boolean;
    readonly isPaused: boolean;
    readonly positionLabel: string;
    readonly progressPercent: number;
    readonly remainingLabel: string;
    readonly speedLabel: string;
    readonly title: string;
}

export interface AudiobookViewModelOptions {
    readonly isBuffering?: boolean;
    readonly isDimmed?: boolean;
    readonly isPaused?: boolean;
    readonly locale?: SupportedLocale;
    readonly playbackRate?: number;
}

export interface PhotoViewModel {
    readonly album: string;
    readonly captionVisible: boolean;
    readonly dateTaken: string;
    readonly imageUrl: string;
    readonly indexLabel: string;
    readonly isPaused: boolean;
    readonly kenBurns: boolean;
    readonly nextImageUrl: string | null;
    readonly title: string;
}

export interface PhotoViewModelOptions {
    readonly accessToken?: string;
    readonly captionVisible: boolean;
    readonly isPaused: boolean;
    readonly kenBurns: boolean;
    readonly queue: PlaybackQueue;
    readonly repeatMode: RepeatMode;
}

export interface LiveTvViewModel {
    readonly channelLogoUrl: string | null;
    readonly channelName: string;
    readonly channelNumber: string | null;
    readonly isLive: boolean;
    readonly programProgressPercent: number | null;
    readonly programTimeRange: string;
    readonly programTitle: string;
}

export type PauseChapterMarker = Readonly<{
    isActive: boolean;
    name: string;
    positionPct: number;
}>;

export interface PauseHudViewModel {
    readonly chapterName: string | null;
    readonly chapters: readonly PauseChapterMarker[];
    readonly cinemaIntroLabel: string | null;
    readonly durationLabel: string;
    readonly endsAtLabel: string;
    readonly isDimmed: boolean;
    readonly isLive: boolean;
    readonly isSyncPlay: boolean;
    readonly logoUrl: string | null;
    readonly playbackRateLabel: string | null;
    readonly positionLabel: string;
    readonly progressPercent: number;
    readonly remainingLabel: string;
    readonly sleepTimerLabel: string | null;
    readonly style: 'minimal' | 'rich';
    readonly subtitle: string;
    readonly subtitleOffsetLabel: string | null;
    readonly title: string;
    readonly transcodeReasonLabel: string | null;
}

export interface PauseHudOptions {
    readonly cinemaIntroFeatureTitle?: string | null;
    readonly clock24h?: boolean;
    readonly isDimmed: boolean;
    readonly isSyncPlay: boolean;
    readonly locale?: SupportedLocale;
    readonly nowMs?: number;
    readonly pauseHudStyle?: 'minimal' | 'rich';
    readonly playbackRate: number;
    readonly sleepTimerLabel?: string | null;
    readonly subtitleOffsetMs?: number;
    readonly transcodeReasonLabel?: string | null;
}

export interface MusicViewModelOptions {
    readonly isBuffering?: boolean;
    readonly isDimmed?: boolean;
    readonly isPaused?: boolean;
    readonly locale?: SupportedLocale;
    readonly queue?: PlaybackQueue;
    readonly repeatMode?: RepeatMode;
}

export interface MusicProjection {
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

const VIDEO_CODEC_LABELS: Readonly<Record<string, string>> = Object.freeze({
    av1: 'AV1',
    avc: 'H.264',
    h264: 'H.264',
    h265: 'HEVC',
    hevc: 'HEVC',
    vp9: 'VP9'
});

const AUDIO_CODEC_LABELS: Readonly<Record<string, string>> = Object.freeze({
    aac: 'AAC',
    ac3: 'AC-3',
    dts: 'DTS',
    eac3: 'E-AC-3',
    flac: 'FLAC',
    mp3: 'MP3',
    opus: 'Opus',
    truehd: 'TrueHD'
});

const CHANNEL_LAYOUT_LABELS: Readonly<Record<number, string>> = Object.freeze({
    1: '1.0',
    2: '2.0',
    6: '5.1',
    8: '7.1'
});

const PLAY_METHOD_LABELS: Readonly<Record<PlayMethod, string>> = Object.freeze({
    DirectPlay: 'Direct Play',
    DirectStream: 'Direct Stream',
    Transcode: 'Transcode'
});

const TRANSCODE_REASON_LABELS: Readonly<Record<string, string>> = Object.freeze(
    {
        audiobitratenotsupported: 'Audio bitrate',
        audiochannelsnotsupported: 'Audio channels',
        audiocodecnotsupported: 'Audio codec',
        containerbitrateexceedslimit: 'Bitrate limit',
        containernotsupported: 'Container',
        directplayerror: 'Fallback',
        subtitlecodecnotsupported: 'Subtitles',
        videobitdepthnotsupported: 'Bit depth',
        videobitratenotsupported: 'Video bitrate',
        videocodecnotsupported: 'Video codec',
        videolevelnotsupported: 'Video level',
        videoprofilenotsupported: 'Video profile',
        videorangenotsupported: 'HDR range',
        videorangetypenotsupported: 'HDR range',
        videoresolutionnotsupported: 'Resolution'
    }
);

const PRIMARY_IMAGE_OPTIONS = Object.freeze({ maxWidth: 600, quality: 85 });
const BACKDROP_IMAGE_OPTIONS = Object.freeze({ maxWidth: 1920, quality: 85 });
const LOGO_IMAGE_OPTIONS = Object.freeze({ maxWidth: 800, quality: 85 });
const THUMBNAIL_IMAGE_OPTIONS = Object.freeze({ maxWidth: 320, quality: 80 });

/**
 * Resolve the card poster aspect ratio for a Jellyfin item type.
 * @param item - Optional Jellyfin item.
 * @returns 'portrait', 'square', or 'wide'.
 */
export function resolvePosterAspect(
    item: JellyfinItem | null | undefined
): PosterAspect {
    if (!item) {
        return 'portrait';
    }

    if (
        item.Type === 'Episode' ||
        item.Type === 'TvChannel' ||
        item.Type === 'LiveTvChannel' ||
        item.Type === 'MusicVideo' ||
        item.Type === 'Video'
    ) {
        return 'wide';
    }

    if (
        isAudiobookItem(item) ||
        item.Type === 'Audio' ||
        item.Type === 'MusicAlbum' ||
        item.Type === 'MusicArtist' ||
        item.Type === 'Playlist' ||
        item.MediaType?.toLowerCase() === 'audio'
    ) {
        return 'square';
    }

    return 'portrait';
}

/**
 * Resolve the clear logo URL for a nullable Jellyfin item, supporting item and parent series logos.
 * @param item - Optional Jellyfin item.
 * @param serverAddress - Jellyfin server base URL.
 * @returns Logo image URL or null.
 */
export function resolveItemLogoUrl(
    item: JellyfinItem | null | undefined,
    serverAddress: string
): string | null {
    if (!item) {
        return null;
    }

    return resolveLogoImageUrl(item, serverAddress);
}

/**
 * Resolve a 600px poster/artwork URL for a nullable Jellyfin item (Primary, Thumb, AlbumPrimary, or SeriesPrimary).
 * @param item - Optional Jellyfin item.
 * @param serverAddress - Jellyfin server base URL.
 * @returns Poster image URL or null.
 */
export function resolveItemPosterUrl(
    item: JellyfinItem | null | undefined,
    serverAddress: string
): string | null {
    if (!item) {
        return null;
    }

    const primaryTag = item.ImageTags?.['Primary'];

    if (primaryTag && item.Id) {
        return buildImageUrl(
            serverAddress,
            item.Id,
            'Primary',
            primaryTag,
            0,
            PRIMARY_IMAGE_OPTIONS
        );
    }

    const thumbTag = item.ImageTags?.['Thumb'];

    if (thumbTag && item.Id) {
        return buildImageUrl(
            serverAddress,
            item.Id,
            'Thumb',
            thumbTag,
            0,
            PRIMARY_IMAGE_OPTIONS
        );
    }

    if (item.AlbumPrimaryImageTag && item.AlbumId) {
        return buildImageUrl(
            serverAddress,
            item.AlbumId,
            'Primary',
            item.AlbumPrimaryImageTag,
            0,
            PRIMARY_IMAGE_OPTIONS
        );
    }

    if (item.SeriesPrimaryImageTag && item.SeriesId) {
        return buildImageUrl(
            serverAddress,
            item.SeriesId,
            'Primary',
            item.SeriesPrimaryImageTag,
            0,
            PRIMARY_IMAGE_OPTIONS
        );
    }

    return null;
}

/**
 * Resolve the preferred square artwork URL for an audio track or album item.
 * @param item - Jellyfin audio item.
 * @param serverAddress - Jellyfin server base URL.
 * @returns Artwork URL or null.
 */
function resolveAudioArtworkUrl(
    item: JellyfinItem,
    serverAddress: string
): string | null {
    if (item.AlbumId && item.AlbumPrimaryImageTag) {
        return buildImageUrl(
            serverAddress,
            item.AlbumId,
            'Primary',
            item.AlbumPrimaryImageTag,
            0,
            PRIMARY_IMAGE_OPTIONS
        );
    }

    return resolvePrimaryImageUrl(item, serverAddress);
}

/**
 * Resolve the primary poster URL for a Jellyfin item.
 * @param item - Jellyfin item.
 * @param serverAddress - Jellyfin server base URL.
 * @returns Image URL or null.
 */
export function resolvePrimaryImageUrl(
    item: JellyfinItem,
    serverAddress: string
): string | null {
    const primaryTag = item.ImageTags?.['Primary'];

    if (primaryTag && item.Id) {
        return buildImageUrl(
            serverAddress,
            item.Id,
            'Primary',
            primaryTag,
            0,
            PRIMARY_IMAGE_OPTIONS
        );
    }

    if (item.AlbumPrimaryImageTag && item.AlbumId) {
        return buildImageUrl(
            serverAddress,
            item.AlbumId,
            'Primary',
            item.AlbumPrimaryImageTag,
            0,
            PRIMARY_IMAGE_OPTIONS
        );
    }

    if (item.SeriesPrimaryImageTag && item.SeriesId) {
        return buildImageUrl(
            serverAddress,
            item.SeriesId,
            'Primary',
            item.SeriesPrimaryImageTag,
            0,
            PRIMARY_IMAGE_OPTIONS
        );
    }

    return null;
}

/**
 * Resolve the backdrop artwork URL for a Jellyfin item.
 * @param item - Jellyfin item, or null.
 * @param serverAddress - Jellyfin server base URL.
 * @returns Backdrop URL or null.
 */
export function resolveBackdropImageUrl(
    item: JellyfinItem | null,
    serverAddress: string
): string | null {
    if (!item) {
        return null;
    }

    if (item.BackdropImageTags?.[0] && item.Id) {
        return buildImageUrl(
            serverAddress,
            item.Id,
            'Backdrop',
            item.BackdropImageTags[0],
            0,
            BACKDROP_IMAGE_OPTIONS
        );
    }

    if (item.ParentBackdropImageTags?.[0] && item.ParentBackdropItemId) {
        return buildImageUrl(
            serverAddress,
            item.ParentBackdropItemId,
            'Backdrop',
            item.ParentBackdropImageTags[0],
            0,
            BACKDROP_IMAGE_OPTIONS
        );
    }

    return null;
}

/**
 * Resolve the clear logo image URL for a Jellyfin item.
 * @param item - Jellyfin item.
 * @param serverAddress - Jellyfin server base URL.
 * @returns Logo URL or null.
 */
export function resolveLogoImageUrl(
    item: JellyfinItem,
    serverAddress: string
): string | null {
    const logoTag = item.ImageTags?.['Logo'];

    if (logoTag && item.Id) {
        return buildImageUrl(
            serverAddress,
            item.Id,
            'Logo',
            logoTag,
            0,
            LOGO_IMAGE_OPTIONS
        );
    }

    if (item.ParentLogoImageTag && item.ParentLogoItemId) {
        return buildImageUrl(
            serverAddress,
            item.ParentLogoItemId,
            'Logo',
            item.ParentLogoImageTag,
            0,
            LOGO_IMAGE_OPTIONS
        );
    }

    return null;
}

/**
 * Resolve a compact 320px thumbnail artwork URL for Up-Next cards (preferring backdrop over primary artwork).
 * @param item - Jellyfin item, or null.
 * @param serverAddress - Jellyfin server base URL.
 * @returns Resized thumbnail URL or null.
 */
export function resolveThumbnailImageUrl(
    item: JellyfinItem | null,
    serverAddress: string
): string | null {
    if (!item) {
        return null;
    }

    if (item.BackdropImageTags?.[0] && item.Id) {
        return buildImageUrl(
            serverAddress,
            item.Id,
            'Backdrop',
            item.BackdropImageTags[0],
            0,
            THUMBNAIL_IMAGE_OPTIONS
        );
    }

    if (item.ParentBackdropImageTags?.[0] && item.ParentBackdropItemId) {
        return buildImageUrl(
            serverAddress,
            item.ParentBackdropItemId,
            'Backdrop',
            item.ParentBackdropImageTags[0],
            0,
            THUMBNAIL_IMAGE_OPTIONS
        );
    }

    const primaryTag = item.ImageTags?.['Primary'];

    if (primaryTag && item.Id) {
        return buildImageUrl(
            serverAddress,
            item.Id,
            'Primary',
            primaryTag,
            0,
            THUMBNAIL_IMAGE_OPTIONS
        );
    }

    if (item.AlbumPrimaryImageTag && item.AlbumId) {
        return buildImageUrl(
            serverAddress,
            item.AlbumId,
            'Primary',
            item.AlbumPrimaryImageTag,
            0,
            THUMBNAIL_IMAGE_OPTIONS
        );
    }

    if (item.SeriesPrimaryImageTag && item.SeriesId) {
        return buildImageUrl(
            serverAddress,
            item.SeriesId,
            'Primary',
            item.SeriesPrimaryImageTag,
            0,
            THUMBNAIL_IMAGE_OPTIONS
        );
    }

    return null;
}

/**
 * Resolve the trimmed chapter title active at a given Jellyfin tick position.
 * @param item - Jellyfin item with optional Chapters metadata.
 * @param positionTicks - Playback or seek position in Jellyfin ticks.
 * @returns Trimmed chapter name or null when no matching named chapter exists.
 */
export function resolveCurrentChapterName(
    item: JellyfinItem | null | undefined,
    positionTicks: number
): string | null {
    const chapters = item?.Chapters;

    if (!chapters || chapters.length === 0 || !Number.isFinite(positionTicks)) {
        return null;
    }

    let bestStart = -1;
    let bestName: string | null = null;

    for (const chapter of chapters) {
        const start = chapter.StartPositionTicks;

        if (
            typeof start !== 'number' ||
            !Number.isFinite(start) ||
            start < 0 ||
            start > positionTicks
        ) {
            continue;
        }

        if (start >= bestStart) {
            const trimmed = chapter.Name?.trim() ?? '';

            bestStart = start;
            bestName = trimmed.length > 0 ? trimmed : null;
        }
    }

    return bestName;
}

/**
 * Format a human-readable display title including season/episode numbering for episodes.
 * @param item - Jellyfin item.
 * @returns Formatted title string.
 */
export function formatDisplayName(item: JellyfinItem): string {
    const baseName = item.Name ?? '';

    if (item.Type !== 'Episode') {
        return baseName;
    }

    const parts: string[] = [];

    if (item.ParentIndexNumber != null) {
        parts.push(`S${item.ParentIndexNumber}`);
    }

    if (item.IndexNumber != null) {
        const rangeEnd =
            item.IndexNumberEnd != null ? `-${item.IndexNumberEnd}` : '';

        parts.push(`E${item.IndexNumber}${rangeEnd}`);
    }

    const prefix = parts.length > 0 ? `${parts.join(':')}: ` : '';

    return `${prefix}${baseName}`;
}

/**
 * Format a runtime duration in Jellyfin ticks into hours/minutes or seconds.
 * @param ticks - Runtime duration in ticks.
 * @returns Human-readable duration string.
 */
export function formatRunningTime(ticks: number): string {
    const totalSeconds = Math.max(0, Math.round(ticks / TICKS_PER_SECOND));

    if (totalSeconds < 60) {
        return `${totalSeconds}s`;
    }

    const totalMinutes = Math.round(totalSeconds / 60);

    if (totalMinutes < 60) {
        return `${totalMinutes}m`;
    }

    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;

    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
}

/**
 * Build the secondary metadata badge line (year, rating, runtime).
 * @param item - Jellyfin item.
 * @returns Joined metadata string.
 */
export function formatMiscInfo(item: JellyfinItem): string {
    const tokens: string[] = [];

    if (item.Type === 'Series') {
        if (item.ProductionYear) {
            if (item.Status === 'Continuing') {
                tokens.push(`${item.ProductionYear} - Present`);
            } else if (item.EndDate) {
                const endYear = new Date(item.EndDate).getUTCFullYear();

                tokens.push(
                    endYear && endYear !== item.ProductionYear
                        ? `${item.ProductionYear} - ${endYear}`
                        : `${item.ProductionYear}`
                );
            } else {
                tokens.push(`${item.ProductionYear}`);
            }
        }
    } else if (item.ProductionYear) {
        tokens.push(`${item.ProductionYear}`);
    }

    if (item.OfficialRating) {
        tokens.push(item.OfficialRating);
    }

    if (item.RunTimeTicks && item.Type !== 'Series') {
        tokens.push(formatRunningTime(item.RunTimeTicks));
    }

    return tokens.join('  •  ');
}

/**
 * Determine which played/unplayed badge should appear on an item's artwork.
 * @param item - Jellyfin item.
 * @returns Frozen PlayedIndicatorState.
 */
export function resolvePlayedIndicator(
    item: JellyfinItem
): PlayedIndicatorState {
    const userData = item.UserData;

    if (!userData) {
        return Object.freeze({ kind: 'hidden' });
    }

    if (userData.Played) {
        return Object.freeze({ kind: 'played' });
    }

    if (userData.UnplayedItemCount && userData.UnplayedItemCount > 0) {
        return Object.freeze({
            count: userData.UnplayedItemCount,
            kind: 'count'
        });
    }

    return Object.freeze({ kind: 'hidden' });
}

/**
 * Derive progress bar visibility and clamped percentage for an item.
 * @param item - Jellyfin item.
 * @returns Frozen ProgressBarState.
 */
export function resolveProgressBarState(item: JellyfinItem): ProgressBarState {
    const pct = item.UserData?.PlayedPercentage;

    if (pct == null || !Number.isFinite(pct) || pct <= 0 || pct >= 100) {
        return Object.freeze({ percentage: 0, visible: false });
    }

    return Object.freeze({
        percentage: Math.max(0, Math.min(100, Math.round(pct))),
        visible: true
    });
}

/**
 * Map a Rotten Tomatoes critic score to 'fresh', 'rotten', or null.
 * @param criticRating - Numeric critic score (0-100).
 * @returns CriticVerdict.
 */
export function resolveCriticVerdict(
    criticRating: number | null | undefined
): CriticVerdict {
    if (criticRating == null) {
        return null;
    }

    return criticRating >= 60 ? 'fresh' : 'rotten';
}

/**
 * Format a codec string using a friendly lookup table with uppercase fallback.
 * @param codec - Raw Jellyfin codec identifier.
 * @param table - Friendly codec label lookup map.
 * @returns Formatted codec label or null when absent.
 */
function formatCodecLabel(
    codec: string | null | undefined,
    table: Readonly<Record<string, string>>
): string | null {
    const trimmed = codec?.trim();

    if (!trimmed) {
        return null;
    }

    return table[trimmed.toLowerCase()] ?? trimmed.toUpperCase();
}

/**
 * Format a source-to-delivered transition when values differ, or the single value when unchanged.
 * @param source - Original source label, if any.
 * @param delivered - Delivered stream label, if any.
 * @returns Transition label ('A → B'), single label, or null when both are absent.
 */
function formatTransition(
    source: string | null,
    delivered: string | null
): string | null {
    if (source && delivered && source !== delivered) {
        return `${source} → ${delivered}`;
    }

    return delivered ?? source;
}

/**
 * Format an audio channel + codec badge token (channels first, e.g. '7.1 TrueHD').
 * @param channels - Audio channel count.
 * @param codec - Audio codec identifier.
 * @returns Combined audio label or null when absent.
 */
function formatAudioBadgeToken(
    channels: number | null,
    codec: string | null
): string | null {
    const parts = [
        formatChannelLayout(channels),
        formatCodecLabel(codec, AUDIO_CODEC_LABELS)
    ].filter((part): part is string => part !== null);

    return parts.length > 0 ? parts.join(' ') : null;
}

/**
 * Format an audio codec + channel stats label (codec first, e.g. 'TrueHD 7.1' or 'AAC').
 * @param codec - Audio codec identifier.
 * @param channels - Audio channel count.
 * @returns Combined audio stats label or null when absent.
 */
function formatAudioStatsToken(
    codec: string | null,
    channels: number | null
): string | null {
    const parts = [
        formatCodecLabel(codec, AUDIO_CODEC_LABELS),
        formatChannelLayout(channels)
    ].filter((part): part is string => part !== null);

    return parts.length > 0 ? parts.join(' ') : null;
}

/**
 * Format pixel dimensions as 'W×H' when both width and height are positive.
 * @param width - Pixel width.
 * @param height - Pixel height.
 * @returns Dimensions string or null.
 */
function formatDimensions(
    width: number | null,
    height: number | null
): string | null {
    return width && height ? `${width}×${height}` : null;
}

/**
 * Map a Jellyfin TranscodeReason identifier into a concise human-readable TV label.
 * @param reason - Raw Jellyfin TranscodeReason token.
 * @returns Concise display label.
 */
function formatTranscodeReason(reason: string): string {
    return TRANSCODE_REASON_LABELS[reason.toLowerCase()] ?? reason;
}

/**
 * Format the Layer 3 Cast/TV output summary combining decoded telemetry and negotiated HDMI/audio modes.
 * @param outputCapabilities - Effective Cast/HDMI output capabilities negotiated for this session.
 * @param telemetry - Optional live CAF/Shaka playback telemetry sample.
 * @returns Concise TV output summary string, or 'N/A' when unavailable.
 */
function formatTvOutput(
    outputCapabilities?: EffectiveOutputCapabilities,
    telemetry?: PlaybackTelemetryInput | null
): string {
    const parts: string[] = [];
    const decodedDims = formatDimensions(
        telemetry?.width ?? null,
        telemetry?.height ?? null
    );

    if (decodedDims) {
        parts.push(decodedDims);
    }

    if (outputCapabilities) {
        if (!outputCapabilities.displaySupported) {
            parts.push('Audio Only');
        } else if (
            outputCapabilities.dvSupported &&
            outputCapabilities.hdrSupported
        ) {
            parts.push('Dolby Vision / HDR');
        } else if (outputCapabilities.dvSupported) {
            parts.push('Dolby Vision');
        } else if (outputCapabilities.hdrSupported) {
            parts.push('HDR');
        } else {
            parts.push('SDR');
        }

        parts.push(
            outputCapabilities.surroundSupported ? 'Surround' : 'Stereo 2.0'
        );
    }

    return parts.length > 0 ? parts.join(' • ') : 'N/A';
}

/**
 * Format an audio channel count as a standard surround or stereo layout label.
 * @param channels - Audio channel count.
 * @returns Layout string (e.g. '5.1', '2.0', '4ch') or null.
 */
function formatChannelLayout(channels?: number | null): string | null {
    if (!channels || channels <= 0) {
        return null;
    }

    return CHANNEL_LAYOUT_LABELS[channels] ?? `${channels}ch`;
}

/**
 * Classify video dimensions into a concise TV resolution tier badge.
 * @param width - Video pixel width.
 * @param height - Video pixel height.
 * @returns Resolution tier ('4K', '1440p', '1080p', '720p', 'SD') or null.
 */
function formatResolutionTier(
    width?: number | null,
    height?: number | null
): string | null {
    const w = width ?? 0;
    const h = height ?? 0;

    if (w >= 3800 || h >= 2100) {
        return '4K';
    }

    if (w >= 2500 || h >= 1400) {
        return '1440p';
    }

    if (w >= 1900 || h >= 1000) {
        return '1080p';
    }

    if (w >= 1200 || h >= 700) {
        return '720p';
    }

    if (w > 0 || h > 0) {
        return 'SD';
    }

    return null;
}

/**
 * Format an epoch millisecond timestamp as a concise ambient clock label.
 * @param dateMs - Epoch timestamp in milliseconds.
 * @param use24h - True for 24-hour formatting (HH:MM), false for 12-hour (H:MM AM/PM).
 * @param locale - Optional BCP-47 locale tag delegating to Intl locale formatting.
 * @returns Formatted clock string, or empty string when non-finite.
 */
export function formatClockTime(
    dateMs: number,
    use24h: boolean,
    locale?: string | null
): string {
    if (!Number.isFinite(dateMs)) {
        return '';
    }

    if (locale) {
        return formatLocaleClock(dateMs, use24h, locale);
    }

    const date = new Date(dateMs);
    const hours24 = date.getHours();
    const minutes = String(date.getMinutes()).padStart(2, '0');

    if (use24h) {
        return `${String(hours24).padStart(2, '0')}:${minutes}`;
    }

    const period = hours24 >= 12 ? 'PM' : 'AM';
    const hours12 = hours24 % 12 || 12;

    return `${hours12}:${minutes} ${period}`;
}

/**
 * Format a subtitle sync offset in milliseconds as a concise signed seconds label (e.g. '+0.5s', '-1.25s', or '0.0s').
 * @param offsetMs - Subtitle timing offset in milliseconds.
 * @returns Signed seconds string with 1 decimal digit, or 2 when non-zero hundredths exist.
 */
export function formatSubtitleOffsetLabel(offsetMs: number): string {
    if (!Number.isFinite(offsetMs)) {
        return '0.0s';
    }

    const hundredths = Math.round(Math.abs(offsetMs) / 10);

    if (hundredths === 0) {
        return '0.0s';
    }

    const sign = offsetMs > 0 ? '+' : '-';
    const decimals = hundredths % 10 === 0 ? 1 : 2;

    return `${sign}${(hundredths / 100).toFixed(decimals)}s`;
}

/**
 * Format a media timestamp in seconds as M:SS or H:MM:SS without leading zero on minutes under an hour.
 * @param seconds - Media time in seconds.
 * @returns Concise timestamp label (e.g. '4:12' or '1:04:12').
 */
export function formatTimestampLabel(seconds: number): string {
    const safeSec =
        Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
    const hours = Math.floor(safeSec / 3600);
    const minutes = Math.floor((safeSec % 3600) / 60);
    const secs = safeSec % 60;
    const paddedSec = String(secs).padStart(2, '0');

    if (hours > 0) {
        return `${hours}:${String(minutes).padStart(2, '0')}:${paddedSec}`;
    }

    return `${minutes}:${paddedSec}`;
}

/**
 * Format a remaining duration in seconds, adjusted by playback rate, as '7h 23m', '42m', or '< 1m'.
 * @param remainingSec - Remaining media seconds at 1x speed.
 * @param playbackRate - Optional playback speed multiplier (defaults to 1).
 * @returns Human-readable remaining duration string.
 */
export function formatRemainingDuration(
    remainingSec: number,
    playbackRate = 1
): string {
    const effectiveRate =
        Number.isFinite(playbackRate) && playbackRate > 0 ? playbackRate : 1;
    const adjustedSec =
        Number.isFinite(remainingSec) && remainingSec > 0
            ? remainingSec / effectiveRate
            : 0;

    if (adjustedSec < 60) {
        return '< 1m';
    }

    const totalMinutes = Math.round(adjustedSec / 60);

    if (totalMinutes < 60) {
        return `${totalMinutes}m`;
    }

    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;

    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
}

/**
 * Resolve the localized loading status MessageKey appropriate for a Jellyfin item or Cinema Intro.
 * @param item - Optional Jellyfin item being loaded.
 * @param isCinemaIntro - True when loading a Cinema Intro pre-roll.
 * @returns Matching loading MessageKey.
 */
export function resolveLoadingStatusKey(
    item: JellyfinItem | null | undefined,
    isCinemaIntro = false
): MessageKey {
    if (isCinemaIntro) {
        return 'loadingIntro';
    }

    if (!item) {
        return 'loadingVideo';
    }

    if (isPhotoItem(item)) {
        return 'loadingPhoto';
    }

    if (isAudiobookItem(item)) {
        return 'loadingAudiobook';
    }

    if (isLiveTvItem(item)) {
        return 'loadingChannel';
    }

    if (item.Type === 'Movie') {
        return 'loadingMovie';
    }

    if (item.Type === 'Episode') {
        return 'loadingEpisode';
    }

    if (item.Type === 'Audio' || item.MediaType?.toLowerCase() === 'audio') {
        return 'loadingAudio';
    }

    return 'loadingVideo';
}

/**
 * Format a playback speed multiplier as a concise ASCII rate label (e.g. '1x', '1.25x').
 * @param rate - Playback speed multiplier.
 * @returns Formatted speed string.
 */
function formatPlaybackRateText(rate: number): string {
    const safeRate = Number.isFinite(rate) && rate > 0 ? rate : 1;

    return `${Number(safeRate.toFixed(2))}x`;
}

/**
 * Build up to `limit` upcoming tracks after queue.currentIndex, respecting RepeatAll wrap-around without duplicating currentIndex.
 * @param queue - Active PlaybackQueue.
 * @param repeatMode - Active RepeatMode.
 * @param serverAddress - Jellyfin server base URL.
 * @param limit - Maximum number of upcoming items to return (defaults to 3).
 * @returns Frozen array of QueuePreviewItem entries.
 */
export function buildUpcomingTracks(
    queue: PlaybackQueue,
    repeatMode: RepeatMode,
    serverAddress: string,
    limit = 3
): readonly QueuePreviewItem[] {
    const total = queue.items.length;

    if (
        total <= 1 ||
        queue.currentIndex < 0 ||
        queue.currentIndex >= total ||
        limit <= 0
    ) {
        return Object.freeze([]);
    }

    const afterCurrent = queue.items.slice(queue.currentIndex + 1);
    const ordered =
        repeatMode === 'RepeatAll'
            ? [...afterCurrent, ...queue.items.slice(0, queue.currentIndex)]
            : afterCurrent;

    return Object.freeze(
        ordered.slice(0, limit).map((item) => {
            const artist =
                item.Artists && item.Artists.length > 0
                    ? item.Artists.join(', ')
                    : (item.AlbumArtist ?? '');
            const durationLabel =
                item.RunTimeTicks && item.RunTimeTicks > 0
                    ? formatDurationMmSs(ticksToSeconds(item.RunTimeTicks))
                    : '';

            return Object.freeze({
                artist,
                artworkUrl: resolveAudioArtworkUrl(item, serverAddress),
                durationLabel,
                title: item.Name ?? ''
            });
        })
    );
}

/**
 * Compute completion percentage within the currently active chapter of an item.
 * @param item - Jellyfin item with optional Chapters metadata.
 * @param positionTicks - Current playback position in ticks.
 * @param runtimeTicks - Total item runtime in ticks.
 * @returns Integer 0-100 percentage or null when chapter bounds cannot be determined.
 */
function resolveChapterProgressPercent(
    item: JellyfinItem,
    positionTicks: number,
    runtimeTicks: number
): number | null {
    const chapters = item.Chapters;

    if (!chapters || chapters.length === 0) {
        return null;
    }

    const validStarts = chapters
        .map((chapter) => chapter.StartPositionTicks)
        .filter(
            (start): start is number =>
                typeof start === 'number' &&
                Number.isFinite(start) &&
                start >= 0
        )
        .sort((a, b) => a - b);

    let activeStart = -1;
    let nextStart: number | null = null;

    for (const start of validStarts) {
        if (start <= positionTicks) {
            activeStart = start;
        } else {
            nextStart = start;
            break;
        }
    }

    if (activeStart < 0) {
        return null;
    }

    const endTicks = nextStart ?? runtimeTicks;
    const spanTicks = endTicks - activeStart;

    if (spanTicks <= 0) {
        return null;
    }

    return Math.max(
        0,
        Math.min(
            100,
            Math.round(((positionTicks - activeStart) / spanTicks) * 100)
        )
    );
}

/**
 * Project an active audiobook session into a frozen AudiobookViewModel.
 * @param session - Active PlaybackSession.
 * @param currentTimeSec - Current media time in seconds.
 * @param serverAddress - Active Jellyfin server base URL.
 * @param options - Optional buffering, dimming, pause, locale, and speed parameters.
 * @returns Frozen AudiobookViewModel or null when no item is loaded.
 */
export function buildAudiobookViewModel(
    session: PlaybackSession,
    currentTimeSec: number,
    serverAddress: string,
    options?: AudiobookViewModelOptions
): AudiobookViewModel | null {
    const item = session.item;

    if (!item) {
        return null;
    }

    const positionTicks = computePositionTicks(session, currentTimeSec);
    const effectivePosSec = ticksToSeconds(positionTicks);
    const runtimeTicks =
        session.runtimeTicks > 0
            ? session.runtimeTicks
            : (item.RunTimeTicks ?? 0);
    const durationSec = runtimeTicks > 0 ? ticksToSeconds(runtimeTicks) : 0;
    const progressPercent =
        durationSec > 0
            ? Math.max(
                  0,
                  Math.min(
                      100,
                      Math.round((effectivePosSec / durationSec) * 100)
                  )
              )
            : 0;
    const playbackRate = options?.playbackRate ?? session.playbackRate;
    const locale = options?.locale ?? 'en';
    const remainingSec = Math.max(0, durationSec - effectivePosSec);
    const remainingLabel =
        durationSec > 0
            ? t('remainingTime', locale, {
                  time: formatRemainingDuration(remainingSec, playbackRate)
              })
            : '';
    const author =
        item.Artists && item.Artists.length > 0
            ? item.Artists.join(', ')
            : (item.AlbumArtist ?? '');

    return Object.freeze({
        author,
        chapterName: resolveCurrentChapterName(item, positionTicks),
        chapterProgressPercent: resolveChapterProgressPercent(
            item,
            positionTicks,
            runtimeTicks
        ),
        coverUrl: resolveItemPosterUrl(item, serverAddress),
        durationLabel: formatTimestampLabel(durationSec),
        isBuffering: Boolean(options?.isBuffering),
        isDimmed: Boolean(options?.isDimmed),
        isPaused: Boolean(options?.isPaused),
        positionLabel: formatTimestampLabel(effectivePosSec),
        progressPercent,
        remainingLabel,
        speedLabel: formatPlaybackRateText(playbackRate),
        title: item.Name ?? item.Album ?? ''
    });
}

/**
 * Resolve a high-resolution display URL for a Jellyfin Photo item.
 * @param item - Jellyfin photo item.
 * @param serverAddress - Jellyfin server base URL.
 * @param accessToken - Optional API key for Download fallback when ImageTags.Primary is absent.
 * @returns Photo URL or empty string.
 */
function resolvePhotoDisplayUrl(
    item: JellyfinItem,
    serverAddress: string,
    accessToken?: string
): string {
    if (!item.Id) {
        return '';
    }

    const primaryTag = item.ImageTags?.['Primary'];

    if (primaryTag) {
        return buildImageUrl(
            serverAddress,
            item.Id,
            'Primary',
            primaryTag,
            0,
            BACKDROP_IMAGE_OPTIONS
        );
    }

    if (accessToken) {
        const params = new URLSearchParams({ ApiKey: accessToken });

        return buildServerUrl(
            serverAddress,
            `Items/${encodeURIComponent(item.Id)}/Download?${params.toString()}`
        );
    }

    return '';
}

/**
 * Format a deterministic UTC date label for a photo item's capture date or year.
 * @param item - Jellyfin photo item.
 * @returns Formatted date string or empty string.
 */
function formatPhotoDate(item: JellyfinItem): string {
    if (item.PremiereDate) {
        const ms = Date.parse(item.PremiereDate);

        if (Number.isFinite(ms)) {
            return new Intl.DateTimeFormat('en', {
                day: 'numeric',
                month: 'short',
                timeZone: 'UTC',
                year: 'numeric'
            }).format(new Date(ms));
        }
    }

    return item.ProductionYear ? String(item.ProductionYear) : '';
}

/**
 * Project an active Photo item and queue context into a frozen PhotoViewModel.
 * @param item - Active Jellyfin photo item, or null.
 * @param serverAddress - Active Jellyfin server base URL.
 * @param options - Slideshow caption, pause, Ken Burns, queue, repeatMode, and token context.
 * @returns Frozen PhotoViewModel or null when no item is provided.
 */
export function buildPhotoViewModel(
    item: JellyfinItem | null,
    serverAddress: string,
    options: PhotoViewModelOptions
): PhotoViewModel | null {
    if (!item) {
        return null;
    }

    const nextEntry = getNextQueueItem(options.queue, options.repeatMode);
    let nextImageUrl: string | null = null;

    if (
        nextEntry &&
        nextEntry.index !== options.queue.currentIndex &&
        isPhotoItem(nextEntry.item)
    ) {
        const candidateUrl = resolvePhotoDisplayUrl(
            nextEntry.item,
            serverAddress,
            options.accessToken
        );

        nextImageUrl = candidateUrl || null;
    }

    const indexLabel =
        options.queue.items.length > 0 && options.queue.currentIndex >= 0
            ? `${options.queue.currentIndex + 1} / ${options.queue.items.length}`
            : '';

    return Object.freeze({
        album: item.Album ?? '',
        captionVisible: options.captionVisible,
        dateTaken: formatPhotoDate(item),
        imageUrl: resolvePhotoDisplayUrl(
            item,
            serverAddress,
            options.accessToken
        ),
        indexLabel,
        isPaused: options.isPaused,
        kenBurns: options.kenBurns,
        nextImageUrl,
        title: item.Name ?? ''
    });
}

/**
 * Project an active Live TV channel item and its CurrentProgram into a frozen LiveTvViewModel.
 * @param item - Active Live TV Jellyfin item, or null.
 * @param serverAddress - Active Jellyfin server base URL.
 * @param nowMs - Current timestamp in milliseconds for program progress calculation.
 * @param use24h - True for 24-hour broadcast time range labels.
 * @param locale - Optional locale for clock formatting.
 * @returns Frozen LiveTvViewModel or null when no item is provided.
 */
export function buildLiveTvViewModel(
    item: JellyfinItem | null,
    serverAddress: string,
    nowMs: number,
    use24h = false,
    locale?: SupportedLocale
): LiveTvViewModel | null {
    if (!item) {
        return null;
    }

    const program = item.CurrentProgram ?? null;
    const channelName = item.ChannelName ?? item.Name ?? '';
    const trimmedNumber = item.ChannelNumber?.trim() ?? '';
    const channelNumber = trimmedNumber || null;
    const channelLogoUrl =
        resolveItemLogoUrl(item, serverAddress) ??
        resolveItemPosterUrl(item, serverAddress);
    const startMs = program?.PremiereDate
        ? Date.parse(program.PremiereDate)
        : Number.NaN;
    const endMs = program?.EndDate ? Date.parse(program.EndDate) : Number.NaN;
    let programProgressPercent: number | null = null;
    let programTimeRange = '';

    if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs) {
        const startLabel = formatClockTime(startMs, use24h, locale);
        const endLabel = formatClockTime(endMs, use24h, locale);

        programTimeRange = `${startLabel} – ${endLabel}`;
        programProgressPercent = Math.max(
            0,
            Math.min(
                100,
                Math.round(((nowMs - startMs) / (endMs - startMs)) * 100)
            )
        );
    }

    return Object.freeze({
        channelLogoUrl,
        channelName,
        channelNumber,
        isLive: true,
        programProgressPercent,
        programTimeRange,
        programTitle: program?.Name ?? ''
    });
}

/**
 * Format an adjusted remaining media duration as '-MM:SS' or '-H:MM:SS'.
 * @param remainingSec - Remaining media time in seconds at 1x speed.
 * @param playbackRate - Optional playback speed multiplier (defaults to 1).
 * @returns Negative countdown string, or empty string when non-positive or non-finite.
 */
export function formatRemainingTime(
    remainingSec: number,
    playbackRate = 1
): string {
    if (!Number.isFinite(remainingSec) || remainingSec <= 0) {
        return '';
    }

    const safeRate =
        Number.isFinite(playbackRate) && playbackRate > 0 ? playbackRate : 1;
    const adjustedSec = Math.ceil(remainingSec / safeRate);

    return `-${formatDurationMmSs(adjustedSec)}`;
}

/**
 * Format the localized projected finish clock time (e.g. 'Ends at 10:42 PM') for remaining playback.
 * @param nowMs - Current epoch timestamp in milliseconds.
 * @param remainingSec - Remaining media time in seconds at 1x speed.
 * @param playbackRate - Playback speed multiplier.
 * @param clock24h - True for 24-hour clock format, false for 12-hour format.
 * @param locale - Active SupportedLocale.
 * @returns Localized 'Ends at ...' string, or empty string when inputs are non-finite or non-positive.
 */
export function formatEndsAtTime(
    nowMs: number,
    remainingSec: number,
    playbackRate: number,
    clock24h: boolean,
    locale: SupportedLocale
): string {
    if (
        !Number.isFinite(nowMs) ||
        !Number.isFinite(remainingSec) ||
        remainingSec <= 0
    ) {
        return '';
    }

    const safeRate =
        Number.isFinite(playbackRate) && playbackRate > 0 ? playbackRate : 1;
    const endMs = nowMs + (remainingSec / safeRate) * 1_000;
    const time = formatClockTime(endMs, clock24h, locale);

    if (!time) {
        return '';
    }

    return t('endsAt', locale, { time });
}

/**
 * Derive normalized timeline chapter tick markers strictly inside (0, durationSec) for the pause HUD scrub bar.
 * @param item - Jellyfin item with optional Chapters metadata, or null.
 * @param currentSec - Current playback position in seconds.
 * @param durationSec - Total media duration in seconds.
 * @returns Frozen array of PauseChapterMarker entries ordered chronologically.
 */
export function buildPauseChapterMarkers(
    item: JellyfinItem | null,
    currentSec: number,
    durationSec: number
): readonly PauseChapterMarker[] {
    const chapters = item?.Chapters;

    if (
        !chapters ||
        chapters.length === 0 ||
        !Number.isFinite(durationSec) ||
        durationSec <= 0
    ) {
        return Object.freeze([]);
    }

    const interior: { readonly name: string; readonly startSec: number }[] = [];

    for (const chapter of chapters) {
        const startTicks = chapter.StartPositionTicks;

        if (typeof startTicks !== 'number' || !Number.isFinite(startTicks)) {
            continue;
        }

        const startSec = ticksToSeconds(startTicks);

        if (startSec <= 0 || startSec >= durationSec) {
            continue;
        }

        interior.push({
            name: chapter.Name?.trim() ?? '',
            startSec
        });
    }

    if (interior.length === 0) {
        return Object.freeze([]);
    }

    interior.sort((a, b) => a.startSec - b.startSec);

    let activeIndex = -1;

    if (Number.isFinite(currentSec)) {
        for (const [idx, entry] of interior.entries()) {
            if (entry.startSec <= currentSec) {
                activeIndex = idx;
            }
        }
    }

    return Object.freeze(
        interior.map((entry, idx) =>
            Object.freeze({
                isActive: idx === activeIndex,
                name: entry.name,
                positionPct: Number(
                    ((entry.startSec / durationSec) * 100).toFixed(2)
                )
            })
        )
    );
}

/**
 * Format concise localized Cast receiver application state text for Google Home and Cast media tiles.
 * @param params - Active UI mode, optional item, pause state, SyncPlay group name, and locale.
 * @returns Localized application status string.
 */
export function formatCastApplicationState(
    params: Readonly<{
        groupName?: string | null;
        isPaused?: boolean;
        item?: JellyfinItem | null;
        locale: SupportedLocale;
        mode: string;
    }>
): string {
    const title = params.item ? formatDisplayName(params.item).trim() : '';

    switch (params.mode) {
        case 'syncplay_lobby': {
            const trimmedGroup = params.groupName?.trim() ?? '';
            const group =
                trimmedGroup.length > 0
                    ? trimmedGroup
                    : t('syncPlayLobbyTitle', params.locale);

            return t('statusSyncPlay', params.locale, { group });
        }
        case 'loading':
            return title
                ? t('statusLoading', params.locale, { title })
                : t('statusReadyToCast', params.locale);
        case 'audiobook':
        case 'music':
            if (!title) {
                return t('statusReadyToCast', params.locale);
            }

            return params.isPaused
                ? t('statusPaused', params.locale, { title })
                : t('statusListening', params.locale, { title });
        case 'photo':
            if (!title) {
                return t('statusReadyToCast', params.locale);
            }

            return params.isPaused
                ? t('statusPaused', params.locale, { title })
                : t('statusViewing', params.locale, { title });
        case 'details':
            return title
                ? t('statusViewing', params.locale, { title })
                : t('statusReadyToCast', params.locale);
        case 'playback':
            if (!title) {
                return t('statusReadyToCast', params.locale);
            }

            return params.isPaused
                ? t('statusPaused', params.locale, { title })
                : t('statusPlaying', params.locale, { title });
        default:
            return t('statusReadyToCast', params.locale);
    }
}

/**
 * Project a paused video session into a frozen PauseHudViewModel.
 * @param session - Active PlaybackSession.
 * @param currentTimeSec - Current media time in seconds.
 * @param serverAddress - Active Jellyfin server base URL.
 * @param options - Dimming, SyncPlay, Cinema Intro, locale, clock, style, sleep timer, and playbackRate context.
 * @returns Frozen PauseHudViewModel or null when no item is loaded.
 */
export function buildPauseHudViewModel(
    session: PlaybackSession,
    currentTimeSec: number,
    serverAddress: string,
    options: PauseHudOptions
): PauseHudViewModel | null {
    const item = session.item;

    if (!item) {
        return null;
    }

    const positionTicks = computePositionTicks(session, currentTimeSec);
    const effectivePosSec = ticksToSeconds(positionTicks);
    const runtimeTicks =
        session.runtimeTicks > 0
            ? session.runtimeTicks
            : (item.RunTimeTicks ?? 0);
    const durationSec = runtimeTicks > 0 ? ticksToSeconds(runtimeTicks) : 0;
    const isLive = isLiveTvItem(item, session.mediaSource);
    const progressPercent =
        !isLive && durationSec > 0
            ? Math.max(
                  0,
                  Math.min(
                      100,
                      Math.round((effectivePosSec / durationSec) * 100)
                  )
              )
            : 0;
    const locale = options.locale ?? 'en';
    const subtitle =
        item.Type === 'Episode' && item.SeriesName
            ? item.SeriesName
            : formatMiscInfo(item);
    const playbackRateLabel =
        options.playbackRate !== 1
            ? formatPlaybackRateText(options.playbackRate)
            : null;
    const cinemaIntroLabel = options.cinemaIntroFeatureTitle
        ? t('cinemaIntroUpNext', locale, {
              title: options.cinemaIntroFeatureTitle
          })
        : null;
    const remainingSec =
        !isLive && durationSec > 0
            ? Math.max(0, durationSec - effectivePosSec)
            : 0;
    const remainingLabel = formatRemainingTime(
        remainingSec,
        options.playbackRate
    );
    const endsAtLabel =
        options.nowMs != null && options.nowMs > 0
            ? formatEndsAtTime(
                  options.nowMs,
                  remainingSec,
                  options.playbackRate,
                  Boolean(options.clock24h),
                  locale
              )
            : '';
    const chapters = isLive
        ? Object.freeze([])
        : buildPauseChapterMarkers(item, effectivePosSec, durationSec);
    const trimmedSleepLabel = options.sleepTimerLabel?.trim() ?? '';
    const offsetLabel =
        typeof options.subtitleOffsetMs === 'number'
            ? formatSubtitleOffsetLabel(options.subtitleOffsetMs)
            : '0.0s';
    const subtitleOffsetLabel =
        offsetLabel !== '0.0s'
            ? t('subtitleSyncLabel', locale, { offset: offsetLabel })
            : null;
    const trimmedTranscodeReason = options.transcodeReasonLabel?.trim() ?? '';

    return Object.freeze({
        chapterName: resolveCurrentChapterName(item, positionTicks),
        chapters,
        cinemaIntroLabel,
        durationLabel: isLive ? '' : formatTimestampLabel(durationSec),
        endsAtLabel,
        isDimmed: options.isDimmed,
        isLive,
        isSyncPlay: options.isSyncPlay,
        logoUrl: resolveItemLogoUrl(item, serverAddress),
        playbackRateLabel,
        positionLabel: isLive ? '' : formatTimestampLabel(effectivePosSec),
        progressPercent,
        remainingLabel,
        sleepTimerLabel: trimmedSleepLabel || null,
        style: options.pauseHudStyle ?? 'rich',
        subtitle,
        subtitleOffsetLabel,
        title: formatDisplayName(item),
        transcodeReasonLabel: trimmedTranscodeReason || null
    });
}

/**
 * Format a media timestamp or duration in seconds as MM:SS or H:MM:SS.
 * @param seconds - Media time in seconds.
 * @returns Clock-formatted progress label (e.g. '03:42' or '1:05:12').
 */
export function formatDurationMmSs(seconds: number): string {
    const safeSec =
        Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
    const hours = Math.floor(safeSec / 3600);
    const minutes = Math.floor((safeSec % 3600) / 60);
    const secs = safeSec % 60;
    const paddedMin = String(minutes).padStart(2, '0');
    const paddedSec = String(secs).padStart(2, '0');

    if (hours > 0) {
        return `${hours}:${paddedMin}:${paddedSec}`;
    }

    return `${paddedMin}:${paddedSec}`;
}

/**
 * Derive an on-screen diagnostic summary comparing source, delivered stream, and TV output telemetry.
 * @param session - Active PlaybackSession.
 * @param telemetry - Optional live CAF/Shaka playback telemetry sample.
 * @param subtitleOffsetMs - Optional subtitle timing offset in milliseconds.
 * @returns Frozen PlaybackStatsSummary or null when idle.
 */
export function buildPlaybackStats(
    session: PlaybackSession,
    telemetry?: PlaybackTelemetryInput | null,
    subtitleOffsetMs?: number
): PlaybackStatsSummary | null {
    const delivered = resolveDeliveredStream(session, telemetry);

    if (!delivered || !session.mediaSource) {
        return null;
    }

    const streams = session.mediaSource.MediaStreams ?? [];
    const subtitleStream =
        session.subtitleStreamIndex != null && session.subtitleStreamIndex >= 0
            ? getStreamByIndex(streams, 'Subtitle', session.subtitleStreamIndex)
            : undefined;
    const sourceDims = formatDimensions(
        delivered.sourceWidth,
        delivered.sourceHeight
    );
    const deliveredDims = formatDimensions(delivered.width, delivered.height);
    const resolution = formatTransition(sourceDims, deliveredDims) ?? 'N/A';

    const sourceMbps = delivered.sourceBitrateBps
        ? (delivered.sourceBitrateBps / 1_000_000).toFixed(1)
        : null;
    const deliveredMbps = delivered.totalBitrateBps
        ? (delivered.totalBitrateBps / 1_000_000).toFixed(1)
        : null;
    const bitrateMbps =
        sourceMbps && deliveredMbps && sourceMbps !== deliveredMbps
            ? `${sourceMbps} → ${deliveredMbps} Mbps`
            : deliveredMbps
              ? `${deliveredMbps} Mbps`
              : 'N/A';

    const liveBps =
        telemetry?.estimatedBandwidthBps && telemetry.estimatedBandwidthBps > 0
            ? telemetry.estimatedBandwidthBps
            : telemetry?.streamBandwidthBps && telemetry.streamBandwidthBps > 0
              ? telemetry.streamBandwidthBps
              : null;
    const liveBitrateMbps = liveBps
        ? `${(liveBps / 1_000_000).toFixed(1)} Mbps`
        : 'N/A';
    const droppedFrames =
        telemetry?.droppedFrames != null
            ? telemetry.decodedFrames != null && telemetry.decodedFrames > 0
                ? `${telemetry.droppedFrames} / ${telemetry.decodedFrames}`
                : String(telemetry.droppedFrames)
            : 'N/A';

    const sourceVideoLabel = formatCodecLabel(
        delivered.sourceVideoCodec,
        VIDEO_CODEC_LABELS
    );
    const deliveredVideoLabel = formatCodecLabel(
        delivered.videoCodec,
        VIDEO_CODEC_LABELS
    );
    const isVideoCopy =
        session.playMethod === 'Transcode' &&
        !delivered.isVideoTranscoded &&
        delivered.hasTranscodingQuery &&
        deliveredVideoLabel !== null;
    const videoCodec = isVideoCopy
        ? `${deliveredVideoLabel} (Copy)`
        : (formatTransition(sourceVideoLabel, deliveredVideoLabel) ?? 'N/A');

    const hdrRange = delivered.isToneMapped
        ? `${delivered.sourceHdrLabel} → SDR (Tone-mapped)`
        : delivered.sourceHdrLabel !== delivered.hdrLabel
          ? `${delivered.sourceHdrLabel} → ${delivered.hdrLabel}`
          : delivered.hdrLabel;

    const audioCodec =
        formatTransition(
            formatAudioStatsToken(
                delivered.sourceAudioCodec,
                delivered.sourceAudioChannels
            ),
            formatAudioStatsToken(delivered.audioCodec, delivered.audioChannels)
        ) ?? 'N/A';

    const container =
        formatTransition(
            delivered.sourceContainer?.toUpperCase() ?? null,
            delivered.container?.toUpperCase() ?? null
        ) ?? 'N/A';

    const uniqueReasons = [
        ...new Set(delivered.transcodeReasons.map(formatTranscodeReason))
    ];
    const basePlayMethod = session.playMethod ?? 'Unknown';
    const playMethod =
        session.playMethod === 'Transcode' && uniqueReasons.length > 0
            ? `${basePlayMethod} (${uniqueReasons.join(', ')})`
            : basePlayMethod;

    const subtitleLabel = subtitleStream
        ? (subtitleStream.DisplayTitle ?? subtitleStream.Language ?? 'On')
        : 'Off';
    const subtitle =
        subtitleStream?.DeliveryMethod === 'Encode'
            ? `${subtitleLabel} (Burn-in)`
            : subtitleLabel;
    const rawSubtitleSync =
        typeof subtitleOffsetMs === 'number'
            ? formatSubtitleOffsetLabel(subtitleOffsetMs)
            : '0.0s';
    const subtitleSync =
        rawSubtitleSync !== '0.0s' ? rawSubtitleSync : undefined;

    return Object.freeze({
        audioCodec,
        bitrateMbps,
        container,
        droppedFrames,
        hdrRange,
        liveBitrateMbps,
        playMethod,
        playSessionId: session.playSessionId ?? 'N/A',
        resolution,
        stalls:
            telemetry?.stallsDetected != null
                ? String(telemetry.stallsDetected)
                : 'N/A',
        subtitle,
        ...(subtitleSync ? { subtitleSync } : {}),
        tvOutput: formatTvOutput(session.outputCapabilities, telemetry),
        videoCodec
    });
}

/**
 * Build a concise frozen list of media codec, HDR, resolution, audio, and play-method badges.
 * Displays source-to-delivered transitions (e.g. 'HDR10 → SDR', '7.1 TrueHD → 2.0 AAC') when transcoding changes a trait.
 * @param session - Active PlaybackSession.
 * @param telemetry - Optional live CAF/Shaka playback telemetry sample.
 * @returns Frozen array of badge strings.
 */
export function buildMediaBadges(
    session: PlaybackSession,
    telemetry?: PlaybackTelemetryInput | null
): readonly string[] {
    const delivered = resolveDeliveredStream(session, telemetry);

    if (!delivered) {
        return Object.freeze([]);
    }

    const badges: string[] = [];
    const resBadge = formatTransition(
        formatResolutionTier(delivered.sourceWidth, delivered.sourceHeight),
        formatResolutionTier(delivered.width, delivered.height)
    );

    if (resBadge) {
        badges.push(resBadge);
    }

    if (delivered.isToneMapped) {
        badges.push(`${delivered.sourceHdrLabel} → SDR`);
    } else if (delivered.isHdrDelivered) {
        badges.push(
            delivered.sourceHdrLabel !== delivered.hdrLabel
                ? `${delivered.sourceHdrLabel} → ${delivered.hdrLabel}`
                : delivered.hdrLabel
        );
    }

    const videoBadge = formatTransition(
        formatCodecLabel(delivered.sourceVideoCodec, VIDEO_CODEC_LABELS),
        formatCodecLabel(delivered.videoCodec, VIDEO_CODEC_LABELS)
    );

    if (videoBadge) {
        badges.push(videoBadge);
    }

    const audioBadge = formatTransition(
        formatAudioBadgeToken(
            delivered.sourceAudioChannels,
            delivered.sourceAudioCodec
        ),
        formatAudioBadgeToken(delivered.audioChannels, delivered.audioCodec)
    );

    if (audioBadge) {
        badges.push(audioBadge);
    }

    if (session.playMethod) {
        badges.push(PLAY_METHOD_LABELS[session.playMethod]);
    }

    return Object.freeze(badges);
}

/**
 * Project an active audio playback session, position, and lyrics into a frozen MusicViewModel.
 * @param session - Active PlaybackSession.
 * @param currentTimeSec - Current media time in seconds.
 * @param lyrics - Normalized SyncedLyricLine list for the active track.
 * @param serverAddress - Active Jellyfin server base URL.
 * @param options - Optional buffering, dimming, pause, locale, queue, and repeatMode parameters.
 * @returns Frozen MusicProjection or null when no item is loaded.
 */
export function buildMusicViewModel(
    session: PlaybackSession,
    currentTimeSec: number,
    lyrics: readonly SyncedLyricLine[],
    serverAddress: string,
    options?: MusicViewModelOptions
): MusicProjection | null {
    const item = session.item;

    if (!item) {
        return null;
    }

    const delivered = resolveDeliveredStream(session);
    const streams = session.mediaSource?.MediaStreams ?? [];
    const audioStream =
        session.audioStreamIndex != null
            ? getStreamByIndex(streams, 'Audio', session.audioStreamIndex)
            : streams.find((s) => s.Type === 'Audio');
    const sourceCodecLabel =
        formatCodecLabel(audioStream?.Codec, AUDIO_CODEC_LABELS) ??
        formatCodecLabel(session.mediaSource?.Container, AUDIO_CODEC_LABELS);
    const sourceTechParts: string[] = [];

    if (audioStream?.BitDepth && audioStream.BitDepth > 0) {
        sourceTechParts.push(`${audioStream.BitDepth}-bit`);
    }

    if (audioStream?.SampleRate && audioStream.SampleRate > 0) {
        const khz = Number((audioStream.SampleRate / 1000).toFixed(1));

        sourceTechParts.push(`${khz} kHz`);
    }

    const sourceBadge = [sourceCodecLabel, sourceTechParts.join(' / ')]
        .filter(Boolean)
        .join(' · ');
    let audioBadge = sourceBadge;

    if (delivered?.isAudioTranscoded) {
        const targetCodecLabel = formatCodecLabel(
            delivered.audioCodec,
            AUDIO_CODEC_LABELS
        );
        const kbpsLabel =
            delivered.audioBitrateBps && delivered.audioBitrateBps > 0
                ? `${Math.round(delivered.audioBitrateBps / 1000)} kbps`
                : '';
        const targetBadge = [targetCodecLabel, kbpsLabel]
            .filter(Boolean)
            .join(' · ');

        audioBadge =
            formatTransition(sourceBadge || null, targetBadge || null) ?? '';
    }

    const artworkUrl = resolveAudioArtworkUrl(item, serverAddress);
    const effectivePosSec = ticksToSeconds(
        computePositionTicks(session, currentTimeSec)
    );
    const runtimeTicks =
        session.runtimeTicks > 0
            ? session.runtimeTicks
            : (item.RunTimeTicks ?? 0);
    const durationSec = runtimeTicks > 0 ? ticksToSeconds(runtimeTicks) : 0;
    const progressPercent =
        durationSec > 0
            ? Math.max(
                  0,
                  Math.min(
                      100,
                      Math.round((effectivePosSec / durationSec) * 100)
                  )
              )
            : 0;
    const artist =
        item.Artists && item.Artists.length > 0
            ? item.Artists.join(', ')
            : (item.AlbumArtist ?? '');
    const repeatMode = options?.repeatMode ?? 'RepeatNone';
    const locale = options?.locale ?? 'en';
    const queue = options?.queue;
    const trackCounter =
        queue && queue.items.length > 1 && queue.currentIndex >= 0
            ? t('trackOf', locale, {
                  current: queue.currentIndex + 1,
                  total: queue.items.length
              })
            : null;
    const upcomingTracks = queue
        ? buildUpcomingTracks(queue, repeatMode, serverAddress)
        : Object.freeze([]);

    return Object.freeze({
        album: item.Album ?? '',
        artist,
        artworkUrl,
        audioBadge,
        durationLabel: formatDurationMmSs(durationSec),
        isBuffering: Boolean(options?.isBuffering),
        isDimmed: Boolean(options?.isDimmed),
        isPaused: Boolean(options?.isPaused),
        lyrics: resolveActiveLyricsWindow(lyrics, effectivePosSec, durationSec),
        positionLabel: formatDurationMmSs(effectivePosSec),
        progressPercent,
        repeatMode,
        title: item.Name ?? '',
        trackCounter,
        upcomingTracks,
        year: item.ProductionYear ? String(item.ProductionYear) : ''
    });
}
