import type { MediaStream } from '../jellyfin/types';
import { getStreamByIndex } from './mediaSource';
import type { PlaybackSession } from './reporting';

export interface PlaybackTelemetryInput {
    readonly decodedFrames: number | null;
    readonly droppedFrames: number | null;
    readonly estimatedBandwidthBps: number | null;
    readonly height: number | null;
    readonly stallsDetected: number | null;
    readonly streamBandwidthBps: number | null;
    readonly width: number | null;
}

export interface ParsedTranscodingQuery {
    readonly audioBitrate: number | null;
    readonly audioCodecs: readonly string[];
    readonly hasQuery: boolean;
    readonly maxHeight: number | null;
    readonly maxWidth: number | null;
    readonly params: ReadonlyMap<string, string>;
    readonly segmentContainer: string | null;
    readonly transcodeReasons: readonly string[];
    readonly transcodeReasonSet: ReadonlySet<string>;
    readonly videoBitrate: number | null;
    readonly videoCodecs: readonly string[];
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

const EMPTY_STRINGS: readonly string[] = Object.freeze([]);
const EMPTY_PARAMS: ReadonlyMap<string, string> = new Map<string, string>();
const EMPTY_REASONS: ReadonlySet<string> = new Set<string>();

const EMPTY_TRANSCODING_QUERY: ParsedTranscodingQuery = Object.freeze({
    audioBitrate: null,
    audioCodecs: EMPTY_STRINGS,
    hasQuery: false,
    maxHeight: null,
    maxWidth: null,
    params: EMPTY_PARAMS,
    segmentContainer: null,
    transcodeReasons: EMPTY_STRINGS,
    transcodeReasonSet: EMPTY_REASONS,
    videoBitrate: null,
    videoCodecs: EMPTY_STRINGS
});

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

const LOSSY_AUDIO_CODECS: ReadonlySet<string> = new Set([
    'aac',
    'ac3',
    'eac3',
    'mp3',
    'opus',
    'vorbis'
]);

const LOSSY_AUDIO_BPS_PER_CHANNEL = 128_000;

/**
 * Normalize common video codec aliases to canonical lowercase Jellyfin identifiers.
 * @param codec - Raw video codec identifier.
 * @returns Canonical lowercase video codec name.
 */
function canonicalizeVideoCodec(codec: string): string {
    const normalized = codec.trim().toLowerCase();

    if (normalized === 'h265') {
        return 'hevc';
    }

    if (normalized === 'avc') {
        return 'h264';
    }

    return normalized;
}

/**
 * Parse a strictly positive integer query parameter value.
 * @param value - Raw query parameter string.
 * @returns Positive integer or null when absent or invalid.
 */
function parsePositiveInt(value: string | undefined): number | null {
    if (!value) {
        return null;
    }

    const parsed = Number.parseInt(value, 10);

    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

/**
 * Split a comma- or pipe-delimited Jellyfin query parameter preserving original casing when requested.
 * @param value - Raw delimited parameter string.
 * @param lowercase - True to normalize tokens to lowercase.
 * @returns Frozen list of non-empty tokens.
 */
function parseDelimitedTokens(
    value: string | undefined,
    lowercase = true
): readonly string[] {
    if (!value) {
        return EMPTY_STRINGS;
    }

    const tokens = value
        .split(/[,|]/)
        .map((token) => (lowercase ? token.trim().toLowerCase() : token.trim()))
        .filter((token) => token.length > 0);

    return tokens.length > 0 ? Object.freeze(tokens) : EMPTY_STRINGS;
}

/**
 * Check whether two sets share at least one matching token.
 * @param actual - Set of active tokens.
 * @param candidates - Set of target tokens to test against.
 * @returns True when any candidate token is present.
 */
function hasMatchingToken(
    actual: ReadonlySet<string>,
    candidates: ReadonlySet<string>
): boolean {
    for (const token of actual) {
        if (candidates.has(token)) {
            return true;
        }
    }

    return false;
}

/**
 * Parse Jellyfin TranscodingUrl query parameters into a normalized immutable descriptor.
 * @param transcodingUrl - Relative or absolute Jellyfin TranscodingUrl.
 * @returns Frozen ParsedTranscodingQuery.
 */
export function parseTranscodingQuery(
    transcodingUrl?: string | null
): ParsedTranscodingQuery {
    const queryIndex = transcodingUrl ? transcodingUrl.indexOf('?') : -1;

    if (queryIndex === -1 || !transcodingUrl) {
        return EMPTY_TRANSCODING_QUERY;
    }

    const search = new URLSearchParams(transcodingUrl.slice(queryIndex + 1));
    const params = new Map<string, string>();

    for (const [key, value] of search.entries()) {
        const normalizedKey = key.trim().toLowerCase();
        const trimmedValue = value.trim();

        if (normalizedKey.length > 0 && trimmedValue.length > 0) {
            params.set(normalizedKey, trimmedValue);
        }
    }

    const rawReasons = parseDelimitedTokens(
        params.get('transcodereasons'),
        false
    );

    return Object.freeze({
        audioBitrate: parsePositiveInt(params.get('audiobitrate')),
        audioCodecs: parseDelimitedTokens(params.get('audiocodec')),
        hasQuery: params.size > 0,
        maxHeight: parsePositiveInt(
            params.get('maxheight') ?? params.get('height')
        ),
        maxWidth: parsePositiveInt(
            params.get('maxwidth') ?? params.get('width')
        ),
        params,
        segmentContainer: params.get('segmentcontainer') ?? null,
        transcodeReasons: rawReasons,
        transcodeReasonSet: new Set(
            rawReasons.map((reason) => reason.toLowerCase())
        ),
        videoBitrate: parsePositiveInt(params.get('videobitrate')),
        videoCodecs: parseDelimitedTokens(params.get('videocodec'))
    });
}

/**
 * Classify a video MediaStream dynamic range into a concise TV display label.
 * @param videoStream - Active video MediaStream.
 * @returns Dynamic range label ('Dolby Vision', 'HDR10+', 'HDR10', 'HLG', or 'SDR').
 */
export function resolveHdrRangeLabel(videoStream: MediaStream): string {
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
 * Look up the Jellyfin per-codec allowed VideoRangeType set from TranscodingUrl parameters.
 * @param query - Parsed TranscodingUrl query parameters.
 * @param videoCodec - Target or source video codec name.
 * @returns Lowercased allowed VideoRangeType set, or null when absent.
 */
function lookupAllowedRanges(
    query: ParsedTranscodingQuery,
    videoCodec: string | null
): ReadonlySet<string> | null {
    if (!videoCodec) {
        return null;
    }

    const canonical = canonicalizeVideoCodec(videoCodec);
    const tokens = parseDelimitedTokens(
        query.params.get(`${canonical}-rangetype`)
    );

    return tokens.length > 0 ? new Set(tokens) : null;
}

/**
 * Look up the audio channel cap for a codec from TranscodingUrl query parameters.
 * @param query - Parsed TranscodingUrl query parameters.
 * @param audioCodec - Target or source audio codec name.
 * @returns Maximum allowed channel count, or null when unrestricted.
 */
function lookupAudioChannelCap(
    query: ParsedTranscodingQuery,
    audioCodec: string | null
): number | null {
    const perCodecCap = audioCodec
        ? parsePositiveInt(
              query.params.get(
                  `${audioCodec.trim().toLowerCase()}-audiochannels`
              )
          )
        : null;

    return (
        perCodecCap ??
        parsePositiveInt(
            query.params.get('audiochannels') ??
                query.params.get('transcodingmaxaudiochannels')
        )
    );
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
    const sourceType = videoStream.VideoRangeType?.toLowerCase();

    if (sourceType) {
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

    if (allowedRanges) {
        const sourceType = videoStream.VideoRangeType?.toLowerCase();

        if (doesRangeAllowSource(videoStream, allowedRanges)) {
            return { hdrLabel: sourceLabel, isToneMapped: false };
        }

        if (sourceType === 'doviwithhdr10' && allowedRanges.has('hdr10')) {
            return { hdrLabel: 'HDR10', isToneMapped: false };
        }

        if (sourceType === 'doviwithhlg' && allowedRanges.has('hlg')) {
            return { hdrLabel: 'HLG', isToneMapped: false };
        }

        return { hdrLabel: 'SDR', isToneMapped: true };
    }

    if (
        query.transcodeReasonSet.has('videorangetypenotsupported') ||
        query.transcodeReasonSet.has('videorangenotsupported')
    ) {
        return { hdrLabel: 'SDR', isToneMapped: true };
    }

    if (isVideoTranscoded) {
        const canonical = deliveredVideoCodec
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
    if (!videoStream) {
        return { height: null, width: null };
    }

    if (telemetry?.width && telemetry.height) {
        return { height: telemetry.height, width: telemetry.width };
    }

    const srcWidth = videoStream.Width ?? null;
    const srcHeight = videoStream.Height ?? null;

    if (srcWidth && srcHeight) {
        if (isVideoTranscoded) {
            const widthRatio =
                query.maxWidth && srcWidth > query.maxWidth
                    ? query.maxWidth / srcWidth
                    : 1;
            const heightRatio =
                query.maxHeight && srcHeight > query.maxHeight
                    ? query.maxHeight / srcHeight
                    : 1;
            const scale = Math.min(widthRatio, heightRatio);

            if (scale < 1) {
                return {
                    height: Math.round(srcHeight * scale),
                    width: Math.round(srcWidth * scale)
                };
            }
        }

        return { height: srcHeight, width: srcWidth };
    }

    if (isVideoTranscoded && query.maxWidth && query.maxHeight) {
        return { height: query.maxHeight, width: query.maxWidth };
    }

    return { height: null, width: null };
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

    if (!session.itemId || !mediaSource) {
        return null;
    }

    const streams = mediaSource.MediaStreams ?? [];
    const videoStream = streams.find((stream) => stream.Type === 'Video');
    const audioStream =
        session.audioStreamIndex != null
            ? getStreamByIndex(streams, 'Audio', session.audioStreamIndex)
            : streams.find((stream) => stream.Type === 'Audio');
    const subtitleStream =
        session.subtitleStreamIndex != null && session.subtitleStreamIndex >= 0
            ? getStreamByIndex(streams, 'Subtitle', session.subtitleStreamIndex)
            : undefined;
    const sourceHdrLabel = videoStream
        ? resolveHdrRangeLabel(videoStream)
        : 'N/A';
    const sourceWidth = videoStream?.Width ?? null;
    const sourceHeight = videoStream?.Height ?? null;
    const sourceVideoCodec = videoStream?.Codec ?? null;
    const sourceAudioCodec = audioStream?.Codec ?? null;
    const sourceAudioChannels = audioStream?.Channels ?? null;
    const sourceBitrateBps = mediaSource.Bitrate ?? null;
    const sourceContainer = mediaSource.Container ?? null;

    if (session.playMethod !== 'Transcode') {
        const dimensions = resolveDeliveredDimensions(
            videoStream,
            false,
            EMPTY_TRANSCODING_QUERY,
            telemetry
        );

        return Object.freeze({
            audioBitrateBps: audioStream?.BitRate ?? null,
            audioChannels: sourceAudioChannels,
            audioCodec: sourceAudioCodec,
            container: mediaSource.TranscodingContainer ?? sourceContainer,
            hasTranscodingQuery: false,
            hdrLabel: sourceHdrLabel,
            height: dimensions.height,
            isAudioTranscoded: false,
            isHdrDelivered:
                sourceHdrLabel !== 'SDR' && sourceHdrLabel !== 'N/A',
            isToneMapped: false,
            isVideoTranscoded: false,
            sourceAudioChannels,
            sourceAudioCodec,
            sourceBitrateBps,
            sourceContainer,
            sourceHdrLabel,
            sourceHeight,
            sourceVideoCodec,
            sourceWidth,
            totalBitrateBps: sourceBitrateBps,
            transcodeReasons: EMPTY_STRINGS,
            videoCodec: sourceVideoCodec,
            width: dimensions.width
        });
    }

    const query = parseTranscodingQuery(mediaSource.TranscodingUrl);
    const srcVideoCanonical = sourceVideoCodec
        ? canonicalizeVideoCodec(sourceVideoCodec)
        : null;
    const allowedVideoCodecs = query.videoCodecs.map(canonicalizeVideoCodec);
    const sourceRangeAllowlist = lookupAllowedRanges(query, srcVideoCanonical);
    const sourceHdrUnsupported =
        videoStream !== undefined &&
        sourceHdrLabel !== 'SDR' &&
        sourceRangeAllowlist !== null &&
        !doesRangeAllowSource(videoStream, sourceRangeAllowlist);
    const isVideoTranscoded =
        videoStream !== undefined &&
        (hasMatchingToken(query.transcodeReasonSet, VIDEO_TRANSCODE_REASONS) ||
            (allowedVideoCodecs.length > 0 &&
                (!srcVideoCanonical ||
                    !allowedVideoCodecs.includes(srcVideoCanonical))) ||
            subtitleStream?.DeliveryMethod === 'Encode' ||
            Boolean(
                query.maxWidth && sourceWidth && sourceWidth > query.maxWidth
            ) ||
            Boolean(
                query.maxHeight &&
                sourceHeight &&
                sourceHeight > query.maxHeight
            ) ||
            sourceHdrUnsupported ||
            Boolean(
                query.videoBitrate &&
                videoStream.BitRate &&
                videoStream.BitRate > query.videoBitrate
            ));

    const deliveredVideoCodec = videoStream
        ? isVideoTranscoded && query.videoCodecs[0]
            ? query.videoCodecs[0]
            : sourceVideoCodec
        : null;
    const hdrOutputAllowed = session.outputCapabilities
        ? session.outputCapabilities.hdrSupported ||
          session.outputCapabilities.dvSupported
        : undefined;
    const hdrResult = videoStream
        ? resolveTranscodedHdr(
              videoStream,
              deliveredVideoCodec,
              isVideoTranscoded,
              query,
              hdrOutputAllowed
          )
        : { hdrLabel: 'N/A', isToneMapped: false };
    const dimensions = resolveDeliveredDimensions(
        videoStream,
        isVideoTranscoded,
        query,
        telemetry
    );

    const srcAudioLower = sourceAudioCodec?.trim().toLowerCase() ?? null;
    const srcAudioChannelCap = lookupAudioChannelCap(query, srcAudioLower);
    const isAudioOnlyContainerTranscode =
        !videoStream &&
        (query.audioCodecs.length > 0 ||
            Boolean(
                mediaSource.TranscodingContainer &&
                mediaSource.TranscodingContainer.toLowerCase() !==
                    (sourceContainer ?? '').toLowerCase()
            ));
    const isAudioTranscoded =
        (audioStream !== undefined || query.audioCodecs.length > 0) &&
        (hasMatchingToken(query.transcodeReasonSet, AUDIO_TRANSCODE_REASONS) ||
            (query.audioCodecs.length > 0 &&
                (!srcAudioLower ||
                    !query.audioCodecs.includes(srcAudioLower))) ||
            Boolean(
                srcAudioChannelCap != null &&
                sourceAudioChannels &&
                sourceAudioChannels > srcAudioChannelCap
            ) ||
            isAudioOnlyContainerTranscode);

    const deliveredAudioCodec = isAudioTranscoded
        ? (query.audioCodecs[0] ??
          mediaSource.TranscodingContainer ??
          sourceAudioCodec)
        : sourceAudioCodec;
    const surroundOutputAllowed = session.outputCapabilities?.surroundSupported;
    const deliveredChannelCap = isAudioTranscoded
        ? (lookupAudioChannelCap(query, deliveredAudioCodec) ??
          (surroundOutputAllowed === false ? 2 : null))
        : null;
    const deliveredAudioChannels =
        deliveredChannelCap != null
            ? sourceAudioChannels && sourceAudioChannels > 0
                ? Math.min(sourceAudioChannels, deliveredChannelCap)
                : deliveredChannelCap
            : sourceAudioChannels;

    const deliveredAudioBitrateBps =
        isAudioTranscoded && query.audioBitrate != null
            ? videoStream &&
              deliveredAudioCodec &&
              LOSSY_AUDIO_CODECS.has(deliveredAudioCodec.toLowerCase())
                ? Math.min(
                      query.audioBitrate,
                      (deliveredAudioChannels ?? 2) *
                          LOSSY_AUDIO_BPS_PER_CHANNEL
                  )
                : query.audioBitrate
            : (audioStream?.BitRate ?? null);

    let totalBitrateBps: number | null;

    if (videoStream) {
        if (isVideoTranscoded && query.videoBitrate != null) {
            const targetVideoBps =
                videoStream.BitRate && videoStream.BitRate > 0
                    ? Math.min(videoStream.BitRate, query.videoBitrate)
                    : query.videoBitrate;

            totalBitrateBps = targetVideoBps + (deliveredAudioBitrateBps ?? 0);
        } else if (
            !isVideoTranscoded &&
            videoStream.BitRate &&
            videoStream.BitRate > 0
        ) {
            totalBitrateBps =
                videoStream.BitRate + (deliveredAudioBitrateBps ?? 0);
        } else {
            totalBitrateBps = sourceBitrateBps;
        }
    } else {
        totalBitrateBps = deliveredAudioBitrateBps ?? sourceBitrateBps;
    }

    return Object.freeze({
        audioBitrateBps: deliveredAudioBitrateBps,
        audioChannels: deliveredAudioChannels,
        audioCodec: deliveredAudioCodec,
        container:
            mediaSource.TranscodingContainer ??
            query.segmentContainer ??
            sourceContainer,
        hasTranscodingQuery: query.hasQuery,
        hdrLabel: hdrResult.hdrLabel,
        height: dimensions.height,
        isAudioTranscoded,
        isHdrDelivered:
            hdrResult.hdrLabel !== 'SDR' && hdrResult.hdrLabel !== 'N/A',
        isToneMapped: hdrResult.isToneMapped,
        isVideoTranscoded,
        sourceAudioChannels,
        sourceAudioCodec,
        sourceBitrateBps,
        sourceContainer,
        sourceHdrLabel,
        sourceHeight,
        sourceVideoCodec,
        sourceWidth,
        totalBitrateBps,
        transcodeReasons: query.transcodeReasons,
        videoCodec: deliveredVideoCodec,
        width: dimensions.width
    });
}
