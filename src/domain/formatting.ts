import { buildImageUrl } from '../jellyfin/client';
import type { JellyfinItem, MediaStream, PlayMethod } from '../jellyfin/types';
import {
    resolveActiveLyricsWindow,
    type ActiveLyricsWindow,
    type SyncedLyricLine
} from './lyrics';
import {
    getStreamByIndex,
    TICKS_PER_SECOND,
    ticksToSeconds
} from './mediaSource';
import { computePositionTicks, type PlaybackSession } from './reporting';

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
    readonly videoCodec: string;
}

export interface PlaybackTelemetryInput {
    readonly decodedFrames: number | null;
    readonly droppedFrames: number | null;
    readonly estimatedBandwidthBps: number | null;
    readonly height: number | null;
    readonly stallsDetected: number | null;
    readonly streamBandwidthBps: number | null;
    readonly width: number | null;
}

export interface MusicProjection {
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
        return buildImageUrl(serverAddress, item.Id, 'Primary', primaryTag);
    }

    if (item.AlbumPrimaryImageTag && item.AlbumId) {
        return buildImageUrl(
            serverAddress,
            item.AlbumId,
            'Primary',
            item.AlbumPrimaryImageTag
        );
    }

    if (item.SeriesPrimaryImageTag && item.SeriesId) {
        return buildImageUrl(
            serverAddress,
            item.SeriesId,
            'Primary',
            item.SeriesPrimaryImageTag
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
            item.BackdropImageTags[0]
        );
    }

    if (item.ParentBackdropImageTags?.[0] && item.ParentBackdropItemId) {
        return buildImageUrl(
            serverAddress,
            item.ParentBackdropItemId,
            'Backdrop',
            item.ParentBackdropImageTags[0]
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
        return buildImageUrl(serverAddress, item.Id, 'Logo', logoTag);
    }

    if (item.ParentLogoImageTag && item.ParentLogoItemId) {
        return buildImageUrl(
            serverAddress,
            item.ParentLogoItemId,
            'Logo',
            item.ParentLogoImageTag
        );
    }

    return null;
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
 * Classify a video MediaStream dynamic range into a concise TV display label.
 * @param videoStream - Active video MediaStream.
 * @returns Dynamic range label ('Dolby Vision', 'HDR10+', 'HDR10', 'HLG', or 'SDR').
 */
function resolveHdrRangeLabel(videoStream: MediaStream): string {
    const rangeType = videoStream.VideoRangeType;

    if (rangeType) {
        if (rangeType.startsWith('DOVI')) {
            return 'Dolby Vision';
        }

        if (rangeType === 'HDR10Plus') {
            return 'HDR10+';
        }

        if (rangeType === 'HDR10') {
            return 'HDR10';
        }

        if (rangeType === 'HLG') {
            return 'HLG';
        }

        return 'SDR';
    }

    if (videoStream.VideoRange?.toUpperCase() === 'HDR') {
        return 'HDR10';
    }

    return 'SDR';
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
 * @returns Formatted clock string, or empty string when non-finite.
 */
export function formatClockTime(dateMs: number, use24h: boolean): string {
    if (!Number.isFinite(dateMs)) {
        return '';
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
 * Derive an on-screen diagnostic summary of the active playback stream and live telemetry.
 * @param session - Active PlaybackSession.
 * @param telemetry - Optional live CAF/Shaka playback telemetry sample.
 * @returns Frozen PlaybackStatsSummary or null when idle.
 */
export function buildPlaybackStats(
    session: PlaybackSession,
    telemetry?: PlaybackTelemetryInput | null
): PlaybackStatsSummary | null {
    if (!session.itemId || !session.mediaSource) {
        return null;
    }

    const streams = session.mediaSource.MediaStreams ?? [];
    const videoStream = streams.find((s) => s.Type === 'Video');
    const audioStream =
        session.audioStreamIndex != null
            ? getStreamByIndex(streams, 'Audio', session.audioStreamIndex)
            : streams.find((s) => s.Type === 'Audio');
    const subtitleStream =
        session.subtitleStreamIndex != null && session.subtitleStreamIndex >= 0
            ? getStreamByIndex(streams, 'Subtitle', session.subtitleStreamIndex)
            : undefined;
    const resolution =
        telemetry?.width && telemetry.height
            ? `${telemetry.width}×${telemetry.height}`
            : videoStream?.Width && videoStream.Height
              ? `${videoStream.Width}×${videoStream.Height}`
              : 'N/A';
    const bitrateMbps = session.mediaSource.Bitrate
        ? `${(session.mediaSource.Bitrate / 1_000_000).toFixed(1)} Mbps`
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

    return Object.freeze({
        audioCodec: (audioStream?.Codec ?? 'N/A').toUpperCase(),
        bitrateMbps,
        container: (
            session.mediaSource.TranscodingContainer ??
            session.mediaSource.Container ??
            'N/A'
        ).toUpperCase(),
        droppedFrames,
        hdrRange: videoStream ? resolveHdrRangeLabel(videoStream) : 'N/A',
        liveBitrateMbps,
        playMethod: session.playMethod ?? 'Unknown',
        playSessionId: session.playSessionId ?? 'N/A',
        resolution,
        stalls:
            telemetry?.stallsDetected != null
                ? String(telemetry.stallsDetected)
                : 'N/A',
        subtitle: subtitleStream
            ? (subtitleStream.DisplayTitle ?? subtitleStream.Language ?? 'On')
            : 'Off',
        videoCodec: (videoStream?.Codec ?? 'N/A').toUpperCase()
    });
}

/**
 * Build a concise frozen list of media codec, HDR, resolution, audio, and play-method badges.
 * @param session - Active PlaybackSession.
 * @returns Frozen array of badge strings.
 */
export function buildMediaBadges(session: PlaybackSession): readonly string[] {
    if (!session.itemId || !session.mediaSource) {
        return Object.freeze([]);
    }

    const streams = session.mediaSource.MediaStreams ?? [];
    const videoStream = streams.find((s) => s.Type === 'Video');
    const audioStream =
        session.audioStreamIndex != null
            ? getStreamByIndex(streams, 'Audio', session.audioStreamIndex)
            : streams.find((s) => s.Type === 'Audio');
    const badges: string[] = [];
    const resTier = formatResolutionTier(
        videoStream?.Width,
        videoStream?.Height
    );

    if (resTier) {
        badges.push(resTier);
    }

    if (videoStream) {
        const hdrLabel = resolveHdrRangeLabel(videoStream);

        if (hdrLabel !== 'SDR') {
            badges.push(hdrLabel);
        }

        const videoCodec = formatCodecLabel(
            videoStream.Codec,
            VIDEO_CODEC_LABELS
        );

        if (videoCodec) {
            badges.push(videoCodec);
        }
    }

    if (audioStream) {
        const channels = formatChannelLayout(audioStream.Channels);
        const audioCodec = formatCodecLabel(
            audioStream.Codec,
            AUDIO_CODEC_LABELS
        );
        const audioBadge = [channels, audioCodec].filter(Boolean).join(' ');

        if (audioBadge) {
            badges.push(audioBadge);
        }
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
 * @returns Frozen MusicProjection or null when no item is loaded.
 */
export function buildMusicViewModel(
    session: PlaybackSession,
    currentTimeSec: number,
    lyrics: readonly SyncedLyricLine[],
    serverAddress: string
): MusicProjection | null {
    const item = session.item;

    if (!item) {
        return null;
    }

    const streams = session.mediaSource?.MediaStreams ?? [];
    const audioStream =
        session.audioStreamIndex != null
            ? getStreamByIndex(streams, 'Audio', session.audioStreamIndex)
            : streams.find((s) => s.Type === 'Audio');
    const codecLabel =
        formatCodecLabel(audioStream?.Codec, AUDIO_CODEC_LABELS) ??
        formatCodecLabel(session.mediaSource?.Container, AUDIO_CODEC_LABELS);
    const techParts: string[] = [];

    if (audioStream?.BitDepth && audioStream.BitDepth > 0) {
        techParts.push(`${audioStream.BitDepth}-bit`);
    }

    if (audioStream?.SampleRate && audioStream.SampleRate > 0) {
        const khz = Number((audioStream.SampleRate / 1000).toFixed(1));

        techParts.push(`${khz} kHz`);
    }

    const audioBadge = [codecLabel, techParts.join(' / ')]
        .filter(Boolean)
        .join(' · ');
    const artworkUrl =
        item.AlbumId && item.AlbumPrimaryImageTag
            ? buildImageUrl(
                  serverAddress,
                  item.AlbumId,
                  'Primary',
                  item.AlbumPrimaryImageTag
              )
            : resolvePrimaryImageUrl(item, serverAddress);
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

    return Object.freeze({
        album: item.Album ?? '',
        artist,
        artworkUrl,
        audioBadge,
        durationLabel: formatDurationMmSs(durationSec),
        lyrics: resolveActiveLyricsWindow(lyrics, effectivePosSec),
        positionLabel: formatDurationMmSs(effectivePosSec),
        progressPercent,
        title: item.Name ?? ''
    });
}
