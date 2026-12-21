import type { MediaSourceInfo, MediaStream } from './jellyfinTypes';
import { getStreamByIndex } from './mediaSource';
import type { PlaybackSession } from './reporting';
import {
    canonicalizeVideoCodec,
    EMPTY_STRINGS,
    EMPTY_TRANSCODING_QUERY,
    hasMatchingToken,
    lookupAllowedRanges,
    lookupAudioChannelCap,
    parseTranscodingQuery,
    type ParsedTranscodingQuery
} from './transcodingQuery';

export {
    formatTranscodeReasonSummary,
    parseTranscodeReasons,
    parseTranscodingQuery,
    type ParsedTranscodingQuery,
    type TranscodeReasonSummaryInput
} from './transcodingQuery';

export interface PlaybackTelemetryInput {
    readonly decodedFrames: number | null;
    readonly droppedFrames: number | null;
    readonly estimatedBandwidthBps: number | null;
    readonly height: number | null;
    readonly stallsDetected: number | null;
    readonly streamBandwidthBps: number | null;
    readonly width: number | null;
}

export interface DeliveredStreamInfo {
    readonly audioBitrateBps: number | null;
    readonly audioChannels: number | null;
    readonly audioCodec: string | null;
    readonly container: string | null;
    readonly hasTranscodingQuery: boolean;
    readonly hdrLabel: string;
    readonly height: number | null;
    readonly isAudioTranscoded: boolean;
    readonly isHdrDelivered: boolean;
    readonly isToneMapped: boolean;
    readonly isVideoTranscoded: boolean;
    readonly sourceAudioChannels: number | null;
    readonly sourceAudioCodec: string | null;
    readonly sourceBitrateBps: number | null;
    readonly sourceContainer: string | null;
    readonly sourceHdrLabel: string;
    readonly sourceHeight: number | null;
    readonly sourceVideoCodec: string | null;
    readonly sourceWidth: number | null;
    readonly totalBitrateBps: number | null;
    readonly transcodeReasons: readonly string[];
    readonly videoCodec: string | null;
    readonly width: number | null;
}

interface SourceStreamSnapshot {
    readonly audioStream: MediaStream | undefined;
    readonly sourceAudioChannels: number | null;
    readonly sourceAudioCodec: string | null;
    readonly sourceBitrateBps: number | null;
    readonly sourceContainer: string | null;
    readonly sourceHdrLabel: string;
    readonly sourceHeight: number | null;
    readonly sourceVideoCodec: string | null;
    readonly sourceWidth: number | null;
    readonly subtitleStream: MediaStream | undefined;
    readonly videoStream: MediaStream | undefined;
}

const VIDEO_TRANSCODE_REASONS: ReadonlySet<string> = new Set([
    'anamorphicvideonotsupported',
    'containerbitrateexceedslimit',
    'directplayerror',
    'interlacedvideonotsupported',
    'refframesnotsupported',
    'subtitlecodecnotsupported',
    'videobitdepthnotsupported',
    'videobitratenotsupported',
    'videocodecnotsupported',
    'videoframeratenotsupported',
    'videolevelnotsupported',
    'videoprofilenotsupported',
    'videorangenotsupported',
    'videorangetypenotsupported',
    'videoresolutionnotsupported'
]);

const AUDIO_TRANSCODE_REASONS: ReadonlySet<string> = new Set([
    'audiobitdepthnotsupported',
    'audiobitratenotsupported',
    'audiochannelsnotsupported',
    'audiocodecnotsupported',
    'audioprofilenotsupported',
    'audiosampleratenotsupported',
    'directplayerror',
    'secondaryaudionotsupported'
]);

/**
 * Classify a video MediaStream dynamic range into a concise TV display label.
 * @param videoStream - Active video MediaStream.
 * @returns Dynamic range label ('Dolby Vision', 'HDR10+', 'HDR10', 'HLG', or 'SDR').
 */
export function resolveHdrRangeLabel(videoStream: MediaStream): string {
    const rangeType = videoStream.VideoRangeType;

    if (rangeType !== null && rangeType !== undefined) {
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
 * Check whether an explicit allowed VideoRangeType set permits the source stream's HDR range.
 * @param videoStream - Source video MediaStream.
 * @param allowedRanges - Lowercased allowed range tokens from Jellyfin TranscodingUrl.
 * @returns True when the source HDR range can pass through without tone-mapping.
 */
function doesRangeAllowSource(
    videoStream: MediaStream,
    allowedRanges: ReadonlySet<string>
): boolean {
    const sourceType = videoStream.VideoRangeType?.toLowerCase() ?? '';

    if (sourceType.length > 0) {
        return allowedRanges.has(sourceType);
    }

    for (const token of allowedRanges) {
        if (token !== 'sdr') {
            return true;
        }
    }

    return false;
}

/**
 * Evaluate delivered HDR outcome when Jellyfin specifies an explicit per-codec range allowlist.
 * @param videoStream - Source video MediaStream.
 * @param sourceLabel - Source dynamic range label.
 * @param allowedRanges - Lowercased allowed range tokens.
 * @returns Effective HDR label and tone-mapping flag.
 */
function resolveAllowedRangeHdr(
    videoStream: MediaStream,
    sourceLabel: string,
    allowedRanges: ReadonlySet<string>
): Readonly<{ hdrLabel: string; isToneMapped: boolean }> {
    if (doesRangeAllowSource(videoStream, allowedRanges)) {
        return { hdrLabel: sourceLabel, isToneMapped: false };
    }

    const sourceType = videoStream.VideoRangeType?.toLowerCase();

    if (sourceType === 'doviwithhdr10' && allowedRanges.has('hdr10')) {
        return { hdrLabel: 'HDR10', isToneMapped: false };
    }

    if (sourceType === 'doviwithhlg' && allowedRanges.has('hlg')) {
        return { hdrLabel: 'HLG', isToneMapped: false };
    }

    return { hdrLabel: 'SDR', isToneMapped: true };
}

/**
 * Resolve delivered dynamic range label and tone-mapping status for a transcoded video stream.
 * @param videoStream - Source video MediaStream.
 * @param deliveredVideoCodec - Delivered video codec name.
 * @param isVideoTranscoded - True when FFmpeg is re-encoding the video track.
 * @param query - Parsed TranscodingUrl query parameters.
 * @param hdrOutputAllowed - Optional session-level HDR capability flag.
 * @returns Effective HDR label and whether HDR-to-SDR tone-mapping is active.
 */
function resolveTranscodedHdr(
    videoStream: MediaStream,
    deliveredVideoCodec: string | null,
    isVideoTranscoded: boolean,
    query: ParsedTranscodingQuery,
    hdrOutputAllowed?: boolean
): Readonly<{ hdrLabel: string; isToneMapped: boolean }> {
    const sourceLabel = resolveHdrRangeLabel(videoStream);

    if (sourceLabel === 'SDR') {
        return { hdrLabel: 'SDR', isToneMapped: false };
    }

    const allowedRanges = lookupAllowedRanges(query, deliveredVideoCodec);

    if (allowedRanges !== null) {
        return resolveAllowedRangeHdr(videoStream, sourceLabel, allowedRanges);
    }

    if (
        query.transcodeReasonSet.has('videorangetypenotsupported') ||
        query.transcodeReasonSet.has('videorangenotsupported')
    ) {
        return { hdrLabel: 'SDR', isToneMapped: true };
    }

    if (isVideoTranscoded) {
        const canonical =
            deliveredVideoCodec !== null && deliveredVideoCodec.length > 0
                ? canonicalizeVideoCodec(deliveredVideoCodec)
                : '';

        if (
            canonical === 'h264' ||
            canonical === 'vp8' ||
            hdrOutputAllowed === false
        ) {
            return { hdrLabel: 'SDR', isToneMapped: true };
        }
    }

    return { hdrLabel: sourceLabel, isToneMapped: false };
}

/**
 * Scale source dimensions down proportionally when a transcode enforces maxWidth or maxHeight ceilings.
 * @param srcWidth - Source video width in pixels.
 * @param srcHeight - Source video height in pixels.
 * @param query - Parsed TranscodingUrl query parameters.
 * @returns Scaled or original dimensions.
 */
function scaleSourceDimensions(
    srcWidth: number,
    srcHeight: number,
    query: ParsedTranscodingQuery
): Readonly<{ height: number; width: number }> {
    const widthRatio =
        query.maxWidth !== null && srcWidth > query.maxWidth
            ? query.maxWidth / srcWidth
            : 1;
    const heightRatio =
        query.maxHeight !== null && srcHeight > query.maxHeight
            ? query.maxHeight / srcHeight
            : 1;
    const scale = Math.min(widthRatio, heightRatio);

    if (scale < 1) {
        return {
            height: Math.round(srcHeight * scale),
            width: Math.round(srcWidth * scale)
        };
    }

    return { height: srcHeight, width: srcWidth };
}

/**
 * Check whether live CAF/Shaka telemetry reports valid positive decoded dimensions.
 * @param telemetry - Optional telemetry sample.
 * @returns Decoded dimensions or null.
 */
function readTelemetryDimensions(
    telemetry: PlaybackTelemetryInput | null | undefined
): Readonly<{ height: number; width: number }> | null {
    const width = telemetry?.width ?? null;
    const height = telemetry?.height ?? null;

    if (width === null || height === null || width <= 0 || height <= 0) {
        return null;
    }

    return { height, width };
}

/**
 * Resolve effective delivered video pixel dimensions honoring live telemetry and transcode caps.
 * @param videoStream - Source video MediaStream, if any.
 * @param isVideoTranscoded - True when video is being re-encoded.
 * @param query - Parsed TranscodingUrl query parameters.
 * @param telemetry - Optional live CAF/Shaka telemetry sample.
 * @returns Effective delivered pixel width and height.
 */
function resolveDeliveredDimensions(
    videoStream: MediaStream | undefined,
    isVideoTranscoded: boolean,
    query: ParsedTranscodingQuery,
    telemetry?: PlaybackTelemetryInput | null
): Readonly<{ height: number | null; width: number | null }> {
    if (videoStream === undefined) {
        return { height: null, width: null };
    }

    const liveDims = readTelemetryDimensions(telemetry);

    if (liveDims !== null) {
        return liveDims;
    }

    const srcWidth = videoStream.Width ?? null;
    const srcHeight = videoStream.Height ?? null;

    if (
        srcWidth !== null &&
        srcWidth > 0 &&
        srcHeight !== null &&
        srcHeight > 0
    ) {
        return isVideoTranscoded
            ? scaleSourceDimensions(srcWidth, srcHeight, query)
            : { height: srcHeight, width: srcWidth };
    }

    if (
        isVideoTranscoded &&
        query.maxWidth !== null &&
        query.maxHeight !== null
    ) {
        return { height: query.maxHeight, width: query.maxWidth };
    }

    return { height: null, width: null };
}

/**
 * Check whether source video width, height, or bitrate exceeds TranscodingUrl ceilings.
 * @param videoStream - Source video MediaStream.
 * @param query - Parsed TranscodingUrl query parameters.
 * @returns True when any video limit is exceeded.
 */
function exceedsVideoTranscodeLimits(
    videoStream: MediaStream,
    query: ParsedTranscodingQuery
): boolean {
    const sourceWidth = videoStream.Width ?? null;
    const sourceHeight = videoStream.Height ?? null;
    const sourceBitRate = videoStream.BitRate ?? null;

    return (
        (query.maxWidth !== null &&
            sourceWidth !== null &&
            sourceWidth > query.maxWidth) ||
        (query.maxHeight !== null &&
            sourceHeight !== null &&
            sourceHeight > query.maxHeight) ||
        (query.videoBitrate !== null &&
            sourceBitRate !== null &&
            sourceBitRate > query.videoBitrate)
    );
}

/**
 * Determine whether FFmpeg is re-encoding the video stream for a transcode session.
 * @param videoStream - Source video MediaStream, if present.
 * @param subtitleStream - Active subtitle MediaStream, if present.
 * @param query - Parsed TranscodingUrl query parameters.
 * @param sourceHdrLabel - Source dynamic range label.
 * @returns True when the video track is being transcoded.
 */
function isVideoTrackTranscoded(
    videoStream: MediaStream | undefined,
    subtitleStream: MediaStream | undefined,
    query: ParsedTranscodingQuery,
    sourceHdrLabel: string
): boolean {
    if (videoStream === undefined) {
        return false;
    }

    if (
        hasMatchingToken(query.transcodeReasonSet, VIDEO_TRANSCODE_REASONS) ||
        subtitleStream?.DeliveryMethod === 'Encode' ||
        exceedsVideoTranscodeLimits(videoStream, query)
    ) {
        return true;
    }

    const sourceVideoCodec = videoStream.Codec ?? null;
    const srcVideoCanonical =
        sourceVideoCodec !== null && sourceVideoCodec.length > 0
            ? canonicalizeVideoCodec(sourceVideoCodec)
            : null;
    const allowedVideoCodecs = query.videoCodecs.map(canonicalizeVideoCodec);

    if (
        allowedVideoCodecs.length > 0 &&
        (srcVideoCanonical === null ||
            !allowedVideoCodecs.includes(srcVideoCanonical))
    ) {
        return true;
    }

    const sourceRangeAllowlist = lookupAllowedRanges(query, srcVideoCanonical);

    return (
        sourceHdrLabel !== 'SDR' &&
        sourceRangeAllowlist !== null &&
        !doesRangeAllowSource(videoStream, sourceRangeAllowlist)
    );
}

/**
 * Determine whether an audio-only session is changing container or audio codec.
 * @param hasVideo - True when a video track is present.
 * @param mediaSource - Selected MediaSourceInfo.
 * @param query - Parsed TranscodingUrl query parameters.
 * @returns True for audio-only container/codec transcodes.
 */
function isAudioOnlyContainerChange(
    hasVideo: boolean,
    mediaSource: MediaSourceInfo,
    query: ParsedTranscodingQuery
): boolean {
    if (hasVideo) {
        return false;
    }

    if (query.audioCodecs.length > 0) {
        return true;
    }

    const sourceContainer = mediaSource.Container ?? '';
    const txContainer = mediaSource.TranscodingContainer ?? '';

    return (
        txContainer.length > 0 &&
        txContainer.toLowerCase() !== sourceContainer.toLowerCase()
    );
}

/**
 * Determine whether FFmpeg is re-encoding the audio stream for a transcode session.
 * @param audioStream - Active source audio MediaStream, if present.
 * @param hasVideo - True when the item has a video stream.
 * @param mediaSource - Selected MediaSourceInfo.
 * @param query - Parsed TranscodingUrl query parameters.
 * @returns True when the audio track is being transcoded.
 */
function isAudioTrackTranscoded(
    audioStream: MediaStream | undefined,
    hasVideo: boolean,
    mediaSource: MediaSourceInfo,
    query: ParsedTranscodingQuery
): boolean {
    if (audioStream === undefined && query.audioCodecs.length === 0) {
        return false;
    }

    if (
        hasMatchingToken(query.transcodeReasonSet, AUDIO_TRANSCODE_REASONS) ||
        isAudioOnlyContainerChange(hasVideo, mediaSource, query)
    ) {
        return true;
    }

    const srcAudioLower = audioStream?.Codec?.trim().toLowerCase() ?? null;

    if (
        query.audioCodecs.length > 0 &&
        (srcAudioLower === null || !query.audioCodecs.includes(srcAudioLower))
    ) {
        return true;
    }

    const srcAudioChannelCap = lookupAudioChannelCap(query, srcAudioLower);
    const sourceAudioChannels = audioStream?.Channels ?? null;

    return (
        srcAudioChannelCap !== null &&
        sourceAudioChannels !== null &&
        sourceAudioChannels > srcAudioChannelCap
    );
}

/**
 * Compute effective delivered total bitrate in bits per second for a transcode session.
 * @param videoStream - Source video MediaStream, if present.
 * @param isVideoTranscoded - True when video is re-encoded.
 * @param query - Parsed TranscodingUrl query parameters.
 * @param deliveredAudioBitrateBps - Delivered audio bitrate in bps, or null.
 * @param sourceBitrateBps - Original container bitrate in bps, or null.
 * @returns Effective total delivered bitrate in bps, or null when unavailable.
 */
function resolveDeliveredBitrateBps(
    videoStream: MediaStream | undefined,
    isVideoTranscoded: boolean,
    query: ParsedTranscodingQuery,
    deliveredAudioBitrateBps: number | null,
    sourceBitrateBps: number | null
): number | null {
    if (videoStream === undefined) {
        return deliveredAudioBitrateBps ?? sourceBitrateBps;
    }

    const srcVideoBps = videoStream.BitRate ?? null;

    if (isVideoTranscoded && query.videoBitrate !== null) {
        const targetVideoBps =
            srcVideoBps !== null && srcVideoBps > 0
                ? Math.min(srcVideoBps, query.videoBitrate)
                : query.videoBitrate;

        return targetVideoBps + (deliveredAudioBitrateBps ?? 0);
    }

    if (!isVideoTranscoded && srcVideoBps !== null && srcVideoBps > 0) {
        return srcVideoBps + (deliveredAudioBitrateBps ?? 0);
    }

    return sourceBitrateBps;
}

/**
 * Locate active video, audio, and subtitle MediaStream objects for a PlaybackSession.
 * @param session - Active PlaybackSession.
 * @param mediaSource - Non-null active MediaSourceInfo.
 * @returns Selected MediaStream references.
 */
function selectActiveStreams(
    session: PlaybackSession,
    mediaSource: MediaSourceInfo
): Readonly<{
    audioStream: MediaStream | undefined;
    subtitleStream: MediaStream | undefined;
    videoStream: MediaStream | undefined;
}> {
    const streams = mediaSource.MediaStreams ?? [];
    const videoStream = streams.find((stream) => stream.Type === 'Video');
    const audioStream =
        session.audioStreamIndex !== null
            ? getStreamByIndex(streams, 'Audio', session.audioStreamIndex)
            : streams.find((stream) => stream.Type === 'Audio');
    const subtitleStream =
        session.subtitleStreamIndex !== null && session.subtitleStreamIndex >= 0
            ? getStreamByIndex(streams, 'Subtitle', session.subtitleStreamIndex)
            : undefined;

    return { audioStream, subtitleStream, videoStream };
}

/**
 * Extract active video, audio, subtitle streams and source metadata fields from a PlaybackSession.
 * @param session - Active PlaybackSession.
 * @param mediaSource - Non-null active MediaSourceInfo.
 * @returns Extracted SourceStreamSnapshot.
 */
function extractSourceSnapshot(
    session: PlaybackSession,
    mediaSource: MediaSourceInfo
): SourceStreamSnapshot {
    const { audioStream, subtitleStream, videoStream } = selectActiveStreams(
        session,
        mediaSource
    );

    return {
        audioStream,
        sourceAudioChannels: audioStream?.Channels ?? null,
        sourceAudioCodec: audioStream?.Codec ?? null,
        sourceBitrateBps: mediaSource.Bitrate ?? null,
        sourceContainer: mediaSource.Container ?? null,
        sourceHdrLabel:
            videoStream !== undefined
                ? resolveHdrRangeLabel(videoStream)
                : 'N/A',
        sourceHeight: videoStream?.Height ?? null,
        sourceVideoCodec: videoStream?.Codec ?? null,
        sourceWidth: videoStream?.Width ?? null,
        subtitleStream,
        videoStream
    };
}

/**
 * Resolve effective delivered audio channels when audio is transcoded under channel caps.
 * @param sourceAudioChannels - Source audio channel count or null.
 * @param isAudioTranscoded - True when FFmpeg is re-encoding audio.
 * @param query - Parsed TranscodingUrl query parameters.
 * @param deliveredAudioCodec - Delivered audio codec name.
 * @param surroundOutputAllowed - Optional device surround support flag.
 * @returns Effective delivered audio channel count or null.
 */
function resolveDeliveredAudioChannels(
    sourceAudioChannels: number | null,
    isAudioTranscoded: boolean,
    query: ParsedTranscodingQuery,
    deliveredAudioCodec: string | null,
    surroundOutputAllowed: boolean | undefined
): number | null {
    if (!isAudioTranscoded) {
        return sourceAudioChannels;
    }

    const deliveredChannelCap =
        lookupAudioChannelCap(query, deliveredAudioCodec) ??
        (surroundOutputAllowed === false ? 2 : null);

    if (deliveredChannelCap === null) {
        return sourceAudioChannels;
    }

    return sourceAudioChannels !== null && sourceAudioChannels > 0
        ? Math.min(sourceAudioChannels, deliveredChannelCap)
        : deliveredChannelCap;
}

/**
 * Build DeliveredStreamInfo for a DirectPlay or DirectStream session.
 * @param source - Extracted source stream snapshot.
 * @param telemetry - Optional live telemetry sample.
 * @returns Frozen DeliveredStreamInfo.
 */
function buildDirectDeliveredInfo(
    source: SourceStreamSnapshot,
    telemetry?: PlaybackTelemetryInput | null
): DeliveredStreamInfo {
    const dimensions = resolveDeliveredDimensions(
        source.videoStream,
        false,
        EMPTY_TRANSCODING_QUERY,
        telemetry
    );

    return Object.freeze({
        audioBitrateBps: source.audioStream?.BitRate ?? null,
        audioChannels: source.sourceAudioChannels,
        audioCodec: source.sourceAudioCodec,
        container: source.sourceContainer,
        hasTranscodingQuery: false,
        hdrLabel: source.sourceHdrLabel,
        height: dimensions.height,
        isAudioTranscoded: false,
        isHdrDelivered:
            source.sourceHdrLabel !== 'SDR' && source.sourceHdrLabel !== 'N/A',
        isToneMapped: false,
        isVideoTranscoded: false,
        sourceAudioChannels: source.sourceAudioChannels,
        sourceAudioCodec: source.sourceAudioCodec,
        sourceBitrateBps: source.sourceBitrateBps,
        sourceContainer: source.sourceContainer,
        sourceHdrLabel: source.sourceHdrLabel,
        sourceHeight: source.sourceHeight,
        sourceVideoCodec: source.sourceVideoCodec,
        sourceWidth: source.sourceWidth,
        totalBitrateBps: source.sourceBitrateBps,
        transcodeReasons: EMPTY_STRINGS,
        videoCodec: source.sourceVideoCodec,
        width: dimensions.width
    });
}

/**
 * Resolve delivered video codec and HDR outcome for a transcoded session.
 * @param session - Active PlaybackSession.
 * @param source - Extracted source stream snapshot.
 * @param query - Parsed TranscodingUrl query parameters.
 * @param isVideoTranscoded - True when video is re-encoded.
 * @returns Delivered video codec and HDR label / tone-mapping status.
 */
function resolveTranscodedVideoTraits(
    session: PlaybackSession,
    source: SourceStreamSnapshot,
    query: ParsedTranscodingQuery,
    isVideoTranscoded: boolean
): Readonly<{
    deliveredVideoCodec: string | null;
    hdrLabel: string;
    isToneMapped: boolean;
}> {
    if (source.videoStream === undefined) {
        return {
            deliveredVideoCodec: null,
            hdrLabel: 'N/A',
            isToneMapped: false
        };
    }

    const deliveredVideoCodec =
        isVideoTranscoded && query.videoCodecs[0] !== undefined
            ? query.videoCodecs[0]
            : source.sourceVideoCodec;
    const hdrOutputAllowed =
        session.outputCapabilities !== undefined
            ? session.outputCapabilities.hdrSupported ||
              session.outputCapabilities.dvSupported
            : undefined;
    const hdrResult = resolveTranscodedHdr(
        source.videoStream,
        deliveredVideoCodec,
        isVideoTranscoded,
        query,
        hdrOutputAllowed
    );

    return {
        deliveredVideoCodec,
        hdrLabel: hdrResult.hdrLabel,
        isToneMapped: hdrResult.isToneMapped
    };
}

/**
 * Build DeliveredStreamInfo for an active Transcode session by inspecting TranscodingUrl and telemetry.
 * @param session - Active PlaybackSession.
 * @param mediaSource - Active MediaSourceInfo.
 * @param source - Extracted source stream snapshot.
 * @param telemetry - Optional live telemetry sample.
 * @returns Frozen DeliveredStreamInfo.
 */
function buildTranscodedDeliveredInfo(
    session: PlaybackSession,
    mediaSource: MediaSourceInfo,
    source: SourceStreamSnapshot,
    telemetry?: PlaybackTelemetryInput | null
): DeliveredStreamInfo {
    const query = parseTranscodingQuery(mediaSource.TranscodingUrl);
    const isVideoTranscoded = isVideoTrackTranscoded(
        source.videoStream,
        source.subtitleStream,
        query,
        source.sourceHdrLabel
    );
    const videoTraits = resolveTranscodedVideoTraits(
        session,
        source,
        query,
        isVideoTranscoded
    );
    const dimensions = resolveDeliveredDimensions(
        source.videoStream,
        isVideoTranscoded,
        query,
        telemetry
    );
    const isAudioTranscoded = isAudioTrackTranscoded(
        source.audioStream,
        source.videoStream !== undefined,
        mediaSource,
        query
    );
    const deliveredAudioCodec = isAudioTranscoded
        ? (query.audioCodecs[0] ??
          mediaSource.TranscodingContainer ??
          source.sourceAudioCodec)
        : source.sourceAudioCodec;
    const deliveredAudioChannels = resolveDeliveredAudioChannels(
        source.sourceAudioChannels,
        isAudioTranscoded,
        query,
        deliveredAudioCodec,
        session.outputCapabilities?.surroundSupported
    );
    const deliveredAudioBitrateBps =
        isAudioTranscoded && query.audioBitrate !== null
            ? query.audioBitrate
            : (source.audioStream?.BitRate ?? null);

    return Object.freeze({
        audioBitrateBps: deliveredAudioBitrateBps,
        audioChannels: deliveredAudioChannels,
        audioCodec: deliveredAudioCodec,
        container:
            mediaSource.TranscodingContainer ??
            query.segmentContainer ??
            source.sourceContainer,
        hasTranscodingQuery: query.hasQuery,
        hdrLabel: videoTraits.hdrLabel,
        height: dimensions.height,
        isAudioTranscoded,
        isHdrDelivered:
            videoTraits.hdrLabel !== 'SDR' && videoTraits.hdrLabel !== 'N/A',
        isToneMapped: videoTraits.isToneMapped,
        isVideoTranscoded,
        sourceAudioChannels: source.sourceAudioChannels,
        sourceAudioCodec: source.sourceAudioCodec,
        sourceBitrateBps: source.sourceBitrateBps,
        sourceContainer: source.sourceContainer,
        sourceHdrLabel: source.sourceHdrLabel,
        sourceHeight: source.sourceHeight,
        sourceVideoCodec: source.sourceVideoCodec,
        sourceWidth: source.sourceWidth,
        totalBitrateBps: resolveDeliveredBitrateBps(
            source.videoStream,
            isVideoTranscoded,
            query,
            deliveredAudioBitrateBps,
            source.sourceBitrateBps
        ),
        transcodeReasons: query.transcodeReasons,
        videoCodec: videoTraits.deliveredVideoCodec,
        width: dimensions.width
    });
}

/**
 * Derive accurate source and delivered stream traits for a PlaybackSession.
 * Accounts for DirectPlay, DirectStream, HLS remuxing, video/audio transcoding, HDR tone-mapping, and live telemetry.
 * @param session - Active PlaybackSession.
 * @param telemetry - Optional live CAF/Shaka playback telemetry sample.
 * @returns Frozen DeliveredStreamInfo, or null when no media source is active.
 */
export function resolveDeliveredStream(
    session: PlaybackSession,
    telemetry?: PlaybackTelemetryInput | null
): DeliveredStreamInfo | null {
    const mediaSource = session.mediaSource;

    if (
        session.itemId === null ||
        session.itemId.length === 0 ||
        mediaSource === null
    ) {
        return null;
    }

    const source = extractSourceSnapshot(session, mediaSource);

    if (session.playMethod !== 'Transcode') {
        return buildDirectDeliveredInfo(source, telemetry);
    }

    return buildTranscodedDeliveredInfo(
        session,
        mediaSource,
        source,
        telemetry
    );
}
