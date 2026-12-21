import {
    resolveDeliveredStream,
    type DeliveredStreamInfo,
    type PlaybackTelemetryInput
} from './deliveredStream';
import type { PlayMethod } from './jellyfinTypes';
import { getStreamByIndex } from './mediaSource';
import type { EffectiveOutputCapabilities } from './metadata';
import type { PlaybackSession } from './reporting';
import { formatSubtitleOffsetLabel } from './timeFormatting';

export type { PlaybackTelemetryInput } from './deliveredStream';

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

const VIDEO_CODEC_LABELS: ReadonlyMap<string, string> = new Map([
    ['av1', 'AV1'],
    ['avc', 'H.264'],
    ['h264', 'H.264'],
    ['h265', 'HEVC'],
    ['hevc', 'HEVC'],
    ['vp9', 'VP9']
]);

const AUDIO_CODEC_LABELS: ReadonlyMap<string, string> = new Map([
    ['aac', 'AAC'],
    ['ac3', 'AC-3'],
    ['dts', 'DTS'],
    ['eac3', 'E-AC-3'],
    ['flac', 'FLAC'],
    ['mp3', 'MP3'],
    ['opus', 'Opus'],
    ['truehd', 'TrueHD']
]);

const CHANNEL_LAYOUT_LABELS: ReadonlyMap<number, string> = new Map([
    [1, '1.0'],
    [2, '2.0'],
    [6, '5.1'],
    [8, '7.1']
]);

const PLAY_METHOD_LABELS: Readonly<Record<PlayMethod, string>> = Object.freeze({
    DirectPlay: 'Direct Play',
    DirectStream: 'Direct Stream',
    Transcode: 'Transcode'
});

const TRANSCODE_REASON_LABELS: ReadonlyMap<string, string> = new Map([
    ['audiobitratenotsupported', 'Audio bitrate'],
    ['audiochannelsnotsupported', 'Audio channels'],
    ['audiocodecnotsupported', 'Audio codec'],
    ['containerbitrateexceedslimit', 'Bitrate limit'],
    ['containernotsupported', 'Container'],
    ['directplayerror', 'Fallback'],
    ['subtitlecodecnotsupported', 'Subtitles'],
    ['videobitdepthnotsupported', 'Bit depth'],
    ['videobitratenotsupported', 'Video bitrate'],
    ['videocodecnotsupported', 'Video codec'],
    ['videolevelnotsupported', 'Video level'],
    ['videoprofilenotsupported', 'Video profile'],
    ['videorangenotsupported', 'HDR range'],
    ['videorangetypenotsupported', 'HDR range'],
    ['videoresolutionnotsupported', 'Resolution']
]);

/**
 * Format a codec string using a safe ReadonlyMap lookup table with uppercase fallback.
 * @param codec - Raw Jellyfin codec identifier.
 * @param table - Friendly codec label ReadonlyMap.
 * @returns Formatted codec label or null when absent.
 */
function formatCodecLabel(
    codec: string | null | undefined,
    table: ReadonlyMap<string, string>
): string | null {
    const trimmed = codec?.trim() ?? '';

    if (trimmed.length === 0) {
        return null;
    }

    return table.get(trimmed.toLowerCase()) ?? trimmed.toUpperCase();
}

/**
 * Format an audio codec string into a crisp display label using the safe ReadonlyMap lookup.
 * @param codec - Raw Jellyfin audio codec identifier.
 * @returns Friendly audio codec label or null when blank.
 */
export function formatAudioCodecLabel(
    codec: string | null | undefined
): string | null {
    return formatCodecLabel(codec, AUDIO_CODEC_LABELS);
}

/**
 * Format a source-to-delivered transition when values differ, or the single value when unchanged.
 * @param source - Original source label, if any.
 * @param delivered - Delivered stream label, if any.
 * @returns Transition label ('A → B'), single label, or null when both are absent.
 */
export function formatTransition(
    source: string | null,
    delivered: string | null
): string | null {
    if (
        source !== null &&
        source.length > 0 &&
        delivered !== null &&
        delivered.length > 0 &&
        source !== delivered
    ) {
        return `${source} → ${delivered}`;
    }

    return delivered ?? source;
}

/**
 * Format an audio channel count as a standard surround or stereo layout label.
 * @param channels - Audio channel count.
 * @returns Layout string (e.g. '5.1', '2.0', '4ch') or null.
 */
function formatChannelLayout(channels?: number | null): string | null {
    if (channels === null || channels === undefined || channels <= 0) {
        return null;
    }

    return CHANNEL_LAYOUT_LABELS.get(channels) ?? `${channels}ch`;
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
        formatAudioCodecLabel(codec)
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
        formatAudioCodecLabel(codec),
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
    return width !== null && width > 0 && height !== null && height > 0
        ? `${width}×${height}`
        : null;
}

/**
 * Map a Jellyfin TranscodeReason identifier into a concise human-readable TV label.
 * @param reason - Raw Jellyfin TranscodeReason token.
 * @returns Concise display label.
 */
function formatTranscodeReason(reason: string): string {
    return TRANSCODE_REASON_LABELS.get(reason.toLowerCase()) ?? reason;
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

    if (decodedDims !== null) {
        parts.push(decodedDims);
    }

    if (outputCapabilities !== undefined) {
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
 * Format source vs delivered bitrate in Mbps for diagnostic stats.
 * @param delivered - Resolved DeliveredStreamInfo.
 * @returns Bitrate label or 'N/A'.
 */
function formatBitrateStats(delivered: DeliveredStreamInfo): string {
    const sourceMbps =
        delivered.sourceBitrateBps !== null && delivered.sourceBitrateBps > 0
            ? (delivered.sourceBitrateBps / 1_000_000).toFixed(1)
            : null;
    const deliveredMbps =
        delivered.totalBitrateBps !== null && delivered.totalBitrateBps > 0
            ? (delivered.totalBitrateBps / 1_000_000).toFixed(1)
            : null;

    if (
        sourceMbps !== null &&
        deliveredMbps !== null &&
        sourceMbps !== deliveredMbps
    ) {
        return `${sourceMbps} → ${deliveredMbps} Mbps`;
    }

    return deliveredMbps !== null ? `${deliveredMbps} Mbps` : 'N/A';
}

/**
 * Format live telemetry bandwidth as 'X.Y Mbps' or 'N/A'.
 * @param telemetry - Optional live telemetry sample.
 * @returns Live bitrate string.
 */
function formatLiveBitrateLabel(
    telemetry?: PlaybackTelemetryInput | null
): string {
    const estBps = telemetry?.estimatedBandwidthBps ?? null;
    const streamBps = telemetry?.streamBandwidthBps ?? null;
    const liveBps =
        estBps !== null && estBps > 0
            ? estBps
            : streamBps !== null && streamBps > 0
              ? streamBps
              : null;

    return liveBps !== null
        ? `${(liveBps / 1_000_000).toFixed(1)} Mbps`
        : 'N/A';
}

/**
 * Format dropped vs decoded video frame counts for diagnostic display.
 * @param telemetry - Optional live telemetry sample.
 * @returns Dropped frames label or 'N/A'.
 */
function formatDroppedFramesLabel(
    telemetry?: PlaybackTelemetryInput | null
): string {
    if (telemetry === null || telemetry === undefined) {
        return 'N/A';
    }

    const dropped = telemetry.droppedFrames;

    if (dropped === null) {
        return 'N/A';
    }

    const decoded = telemetry.decodedFrames;

    return decoded !== null && decoded > 0
        ? `${dropped} / ${decoded}`
        : String(dropped);
}

/**
 * Format live telemetry bandwidth, dropped frames, and stall counts.
 * @param telemetry - Optional live telemetry sample.
 * @returns Formatted droppedFrames, liveBitrateMbps, and stalls labels.
 */
function formatTelemetryStats(
    telemetry?: PlaybackTelemetryInput | null
): Readonly<{
    droppedFrames: string;
    liveBitrateMbps: string;
    stalls: string;
}> {
    const stallsCount = telemetry?.stallsDetected ?? null;

    return {
        droppedFrames: formatDroppedFramesLabel(telemetry),
        liveBitrateMbps: formatLiveBitrateLabel(telemetry),
        stalls: stallsCount !== null ? String(stallsCount) : 'N/A'
    };
}

/**
 * Format the video codec and HDR range diagnostic rows.
 * @param session - Active PlaybackSession.
 * @param delivered - Resolved DeliveredStreamInfo.
 * @returns Formatted videoCodec and hdrRange labels.
 */
function formatVideoStats(
    session: PlaybackSession,
    delivered: DeliveredStreamInfo
): Readonly<{ hdrRange: string; videoCodec: string }> {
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

    return { hdrRange, videoCodec };
}

/**
 * Format the active subtitle track label including burn-in indicator when server-encoded.
 * @param session - Active PlaybackSession.
 * @returns Subtitle status string.
 */
function formatSubtitleStatsLabel(session: PlaybackSession): string {
    const streams = session.mediaSource?.MediaStreams ?? [];
    const subtitleStream =
        session.subtitleStreamIndex !== null && session.subtitleStreamIndex >= 0
            ? getStreamByIndex(streams, 'Subtitle', session.subtitleStreamIndex)
            : undefined;

    if (subtitleStream === undefined) {
        return 'Off';
    }

    const subtitleLabel =
        subtitleStream.DisplayTitle ?? subtitleStream.Language ?? 'On';

    return subtitleStream.DeliveryMethod === 'Encode'
        ? `${subtitleLabel} (Burn-in)`
        : subtitleLabel;
}

/**
 * Format the play method row including concise transcode reasons when transcoding.
 * @param playMethod - Active PlayMethod or null.
 * @param transcodeReasons - Raw transcode reason list.
 * @returns Play method stats string.
 */
function formatPlayMethodStats(
    playMethod: PlayMethod | null,
    transcodeReasons: readonly string[]
): string {
    const basePlayMethod = playMethod ?? 'Unknown';

    if (playMethod !== 'Transcode') {
        return basePlayMethod;
    }

    const uniqueReasons = [
        ...new Set(transcodeReasons.map(formatTranscodeReason))
    ];

    return uniqueReasons.length > 0
        ? `${basePlayMethod} (${uniqueReasons.join(', ')})`
        : basePlayMethod;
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

    if (delivered === null || session.mediaSource === null) {
        return null;
    }

    const sourceDims = formatDimensions(
        delivered.sourceWidth,
        delivered.sourceHeight
    );
    const deliveredDims = formatDimensions(delivered.width, delivered.height);
    const resolution = formatTransition(sourceDims, deliveredDims) ?? 'N/A';
    const telemetryStats = formatTelemetryStats(telemetry);
    const videoStats = formatVideoStats(session, delivered);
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
    const rawSubtitleSync =
        typeof subtitleOffsetMs === 'number'
            ? formatSubtitleOffsetLabel(subtitleOffsetMs)
            : '0.0s';

    return Object.freeze({
        audioCodec,
        bitrateMbps: formatBitrateStats(delivered),
        container,
        droppedFrames: telemetryStats.droppedFrames,
        hdrRange: videoStats.hdrRange,
        liveBitrateMbps: telemetryStats.liveBitrateMbps,
        playMethod: formatPlayMethodStats(
            session.playMethod,
            delivered.transcodeReasons
        ),
        playSessionId: session.playSessionId ?? 'N/A',
        resolution,
        stalls: telemetryStats.stalls,
        subtitle: formatSubtitleStatsLabel(session),
        ...(rawSubtitleSync !== '0.0s'
            ? { subtitleSync: rawSubtitleSync }
            : {}),
        tvOutput: formatTvOutput(session.outputCapabilities, telemetry),
        videoCodec: videoStats.videoCodec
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

    if (delivered === null) {
        return Object.freeze([]);
    }

    const badges: string[] = [];
    const resBadge = formatTransition(
        formatResolutionTier(delivered.sourceWidth, delivered.sourceHeight),
        formatResolutionTier(delivered.width, delivered.height)
    );

    if (resBadge !== null) {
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

    if (videoBadge !== null) {
        badges.push(videoBadge);
    }

    const audioBadge = formatTransition(
        formatAudioBadgeToken(
            delivered.sourceAudioChannels,
            delivered.sourceAudioCodec
        ),
        formatAudioBadgeToken(delivered.audioChannels, delivered.audioCodec)
    );

    if (audioBadge !== null) {
        badges.push(audioBadge);
    }

    if (session.playMethod !== null) {
        badges.push(PLAY_METHOD_LABELS[session.playMethod]);
    }

    return Object.freeze(badges);
}
