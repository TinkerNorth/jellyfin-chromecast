import { t, type SupportedLocale } from './i18n';
import type { PlayMethod } from './jellyfinTypes';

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

export interface TranscodeReasonSummaryInput {
    readonly deliveredAudioCodec?: string | null;
    readonly playMethod:
        PlayMethod | (string & Record<never, never>) | null | undefined;
    readonly sourceAudioCodec?: string | null;
    readonly transcodeReasons?: readonly string[];
    readonly transcodingUrl?: string | null;
}

export const EMPTY_STRINGS: readonly string[] = Object.freeze([]);
const EMPTY_PARAMS: ReadonlyMap<string, string> = new Map<string, string>();
const EMPTY_REASONS: ReadonlySet<string> = new Set<string>();

export const EMPTY_TRANSCODING_QUERY: ParsedTranscodingQuery = Object.freeze({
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

const SUMMARY_HDR_REASONS: ReadonlySet<string> = new Set([
    'videobitdepthnotsupported',
    'videorangenotsupported',
    'videorangetypenotsupported'
]);

const SUMMARY_SUBTITLE_REASONS: ReadonlySet<string> = new Set([
    'subtitlecodecnotsupported'
]);

const SUMMARY_VIDEO_REASONS: ReadonlySet<string> = new Set([
    'anamorphicvideonotsupported',
    'interlacedvideonotsupported',
    'refframesnotsupported',
    'videocodecnotsupported',
    'videoframeratenotsupported',
    'videolevelnotsupported',
    'videoprofilenotsupported',
    'videoresolutionnotsupported'
]);

const SUMMARY_BITRATE_REASONS: ReadonlySet<string> = new Set([
    'containerbitrateexceedslimit',
    'videobitratenotsupported'
]);

const SUMMARY_AUDIO_REASONS: ReadonlySet<string> = new Set([
    'audiobitdepthnotsupported',
    'audiobitratenotsupported',
    'audiochannelsnotsupported',
    'audiocodecnotsupported',
    'audioprofilenotsupported',
    'audiosampleratenotsupported',
    'secondaryaudionotsupported'
]);

const SUMMARY_CONTAINER_REASON = 'containernotsupported';
const MAX_TRANSCODE_SUMMARY_PHRASES = 2;

const AUDIO_CODEC_DISPLAY_LABELS: ReadonlyMap<string, string> = new Map([
    ['aac', 'AAC'],
    ['ac3', 'AC-3'],
    ['dca', 'DTS'],
    ['dts', 'DTS'],
    ['eac3', 'E-AC-3'],
    ['flac', 'FLAC'],
    ['mp3', 'MP3'],
    ['opus', 'Opus'],
    ['truehd', 'TrueHD'],
    ['vorbis', 'Vorbis']
]);

/**
 * Normalize common video codec aliases to canonical lowercase Jellyfin identifiers.
 * @param codec - Raw video codec identifier.
 * @returns Canonical lowercase video codec name.
 */
export function canonicalizeVideoCodec(codec: string): string {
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
    if (value === undefined || value.length === 0) {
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
    if (value === undefined || value.length === 0) {
        return EMPTY_STRINGS;
    }

    const tokens = value
        .split(/[,|]/)
        .map((token) => (lowercase ? token.trim().toLowerCase() : token.trim()))
        .filter((token) => token.length > 0);

    return tokens.length > 0 ? Object.freeze(tokens) : EMPTY_STRINGS;
}

/**
 * Deduplicate string tokens case-insensitively while preserving first-seen order and casing.
 * @param tokens - Token list to deduplicate.
 * @returns Frozen deduplicated token array.
 */
function deduplicateTokens(tokens: readonly string[]): readonly string[] {
    if (tokens.length <= 1) {
        return tokens;
    }

    const seen = new Set<string>();
    const unique: string[] = [];

    for (const token of tokens) {
        const key = token.toLowerCase();

        if (!seen.has(key)) {
            seen.add(key);
            unique.push(token);
        }
    }

    return Object.freeze(unique);
}

/**
 * Format an audio codec identifier into a crisp living-room display label.
 * @param codec - Raw Jellyfin audio codec name.
 * @returns Friendly display label (e.g. 'TrueHD', 'AAC'), or null when blank.
 */
function formatFriendlyAudioCodec(
    codec: string | null | undefined
): string | null {
    const trimmed = codec?.trim() ?? '';

    if (trimmed.length === 0) {
        return null;
    }

    return (
        AUDIO_CODEC_DISPLAY_LABELS.get(trimmed.toLowerCase()) ??
        trimmed.toUpperCase()
    );
}

/**
 * Check whether two sets share at least one matching token.
 * @param actual - Set of active tokens.
 * @param candidates - Set of target tokens to test against.
 * @returns True when any candidate token is present.
 */
export function hasMatchingToken(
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
    if (transcodingUrl === null || transcodingUrl === undefined) {
        return EMPTY_TRANSCODING_QUERY;
    }

    const queryIndex = transcodingUrl.indexOf('?');

    if (queryIndex === -1) {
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

    const rawReasons = deduplicateTokens(
        parseDelimitedTokens(params.get('transcodereasons'), false)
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
 * Extract, trim, and deduplicate non-empty comma-separated entries from `TranscodeReasons=` in a TranscodingUrl.
 * @param transcodingUrl - Relative or absolute Jellyfin TranscodingUrl.
 * @returns Frozen ordered array of unique TranscodeReason tokens.
 */
export function parseTranscodeReasons(
    transcodingUrl: string | null | undefined
): readonly string[] {
    return parseTranscodingQuery(transcodingUrl).transcodeReasons;
}

/**
 * Look up the Jellyfin per-codec allowed VideoRangeType set from TranscodingUrl parameters.
 * @param query - Parsed TranscodingUrl query parameters.
 * @param videoCodec - Target or source video codec name.
 * @returns Lowercased allowed VideoRangeType set, or null when absent.
 */
export function lookupAllowedRanges(
    query: ParsedTranscodingQuery,
    videoCodec: string | null
): ReadonlySet<string> | null {
    if (videoCodec === null || videoCodec.length === 0) {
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
export function lookupAudioChannelCap(
    query: ParsedTranscodingQuery,
    audioCodec: string | null
): number | null {
    const perCodecCap =
        audioCodec !== null && audioCodec.length > 0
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
 * Map a single normalized TranscodeReason token into a localized living-room summary phrase.
 * @param normalized - Lowercased trimmed reason token.
 * @param input - Source/delivered audio codec metadata.
 * @param locale - Target SupportedLocale.
 * @returns Localized phrase, or null when unrecognized or container-only.
 */
function resolveTranscodeSummaryPhrase(
    normalized: string,
    input: TranscodeReasonSummaryInput,
    locale: SupportedLocale
): string | null {
    if (SUMMARY_HDR_REASONS.has(normalized)) {
        return t('transcodeReasonHdr', locale);
    }

    if (SUMMARY_SUBTITLE_REASONS.has(normalized)) {
        return t('transcodeReasonSubtitles', locale);
    }

    if (SUMMARY_VIDEO_REASONS.has(normalized)) {
        return t('transcodeReasonVideo', locale);
    }

    if (SUMMARY_BITRATE_REASONS.has(normalized)) {
        return t('transcodeReasonBitrate', locale);
    }

    if (SUMMARY_AUDIO_REASONS.has(normalized)) {
        const from = formatFriendlyAudioCodec(input.sourceAudioCodec);
        const to = formatFriendlyAudioCodec(input.deliveredAudioCodec);

        return from !== null && to !== null && from !== to
            ? t('transcodeReasonAudioCodec', locale, { from, to })
            : t('transcodeReasonAudio', locale);
    }

    return null;
}

/**
 * Format a plain-English, localized summary of why Jellyfin is transcoding or remuxing a stream.
 * @param input - PlayMethod, transcode reasons or TranscodingUrl, and optional source/delivered audio codecs.
 * @param locale - Target SupportedLocale (defaults to 'en').
 * @returns Up to two localized phrases joined by `' · '`, or null for DirectPlay / unrecognized reasons.
 */
export function formatTranscodeReasonSummary(
    input: TranscodeReasonSummaryInput,
    locale: SupportedLocale = 'en'
): string | null {
    if (
        input.playMethod !== 'Transcode' &&
        input.playMethod !== 'DirectStream'
    ) {
        return null;
    }

    const reasons =
        input.transcodeReasons !== undefined &&
        input.transcodeReasons.length > 0
            ? input.transcodeReasons
            : parseTranscodeReasons(input.transcodingUrl);

    if (reasons.length === 0) {
        return null;
    }

    const phrases: string[] = [];
    let hasContainerNotSupported = false;

    for (const rawReason of reasons) {
        const normalized = rawReason.trim().toLowerCase();

        if (normalized.length === 0) {
            continue;
        }

        if (normalized === SUMMARY_CONTAINER_REASON) {
            hasContainerNotSupported = true;
            continue;
        }

        const phrase = resolveTranscodeSummaryPhrase(normalized, input, locale);

        if (phrase !== null && !phrases.includes(phrase)) {
            phrases.push(phrase);
        }
    }

    if (phrases.length === 0 && hasContainerNotSupported) {
        phrases.push(t('transcodeReasonRemux', locale));
    }

    return phrases.length > 0
        ? phrases.slice(0, MAX_TRANSCODE_SUMMARY_PHRASES).join(' · ')
        : null;
}
