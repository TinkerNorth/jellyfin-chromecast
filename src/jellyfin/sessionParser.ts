import {
    isRecord,
    readBoolean,
    readFiniteNumber,
    readOwnProperty,
    readTrimmedString
} from '../domain/guards';
import type {
    JellyfinSessionSummary,
    JellyfinSessionTrackOption
} from '../domain/jellyfinTypes';
import { parseJellyfinItem } from './decoders';

/**
 * Normalize a Jellyfin GUID string by removing hyphens and lowercasing for format-agnostic comparison.
 * @param value - Raw Jellyfin GUID or user ID string.
 * @returns Lowercase hyphen-stripped identifier.
 */
function normalizeGuid(value: string): string {
    return value.replace(/-/g, '').toLowerCase();
}

/**
 * Parse Audio and Subtitle track options from a raw Jellyfin NowPlayingItem record.
 * @param nowPlaying - Raw NowPlayingItem object or null.
 * @returns Frozen pair of frozen audioStreams and subtitleStreams option lists.
 */
function parseSessionTracks(
    nowPlaying: Readonly<Record<string, unknown>> | null
): Readonly<{
    audioStreams: readonly JellyfinSessionTrackOption[];
    subtitleStreams: readonly JellyfinSessionTrackOption[];
}> {
    const rawStreams =
        nowPlaying !== null
            ? readOwnProperty(nowPlaying, 'MediaStreams')
            : undefined;

    if (!Array.isArray(rawStreams)) {
        return Object.freeze({
            audioStreams: Object.freeze([]),
            subtitleStreams: Object.freeze([])
        });
    }

    const audioStreams: JellyfinSessionTrackOption[] = [];
    const subtitleStreams: JellyfinSessionTrackOption[] = [];

    for (const rawStream of rawStreams) {
        if (!isRecord(rawStream)) {
            continue;
        }

        const type = readOwnProperty(rawStream, 'Type');

        if (type !== 'Audio' && type !== 'Subtitle') {
            continue;
        }

        const index = readFiniteNumber(readOwnProperty(rawStream, 'Index'));

        if (index === undefined) {
            continue;
        }

        const language =
            readTrimmedString(readOwnProperty(rawStream, 'Language')) ?? null;
        const displayTitle =
            readTrimmedString(readOwnProperty(rawStream, 'DisplayTitle')) ??
            readTrimmedString(readOwnProperty(rawStream, 'Title')) ??
            language ??
            readTrimmedString(readOwnProperty(rawStream, 'Codec')) ??
            `Track ${index}`;
        const option: JellyfinSessionTrackOption = Object.freeze({
            displayTitle,
            index,
            isDefault: Boolean(readOwnProperty(rawStream, 'IsDefault')),
            language
        });

        if (type === 'Audio') {
            audioStreams.push(option);
        } else {
            subtitleStreams.push(option);
        }
    }

    return Object.freeze({
        audioStreams: Object.freeze(audioStreams),
        subtitleStreams: Object.freeze(subtitleStreams)
    });
}

/**
 * Parse non-empty TranscodeReasons strings from a raw Jellyfin TranscodingInfo record.
 * @param transcodingInfo - Raw TranscodingInfo object or null.
 * @returns Frozen array of non-empty transcode reason strings.
 */
function parseTranscodeReasons(
    transcodingInfo: Readonly<Record<string, unknown>> | null
): readonly string[] {
    const rawReasons =
        transcodingInfo !== null
            ? readOwnProperty(transcodingInfo, 'TranscodeReasons')
            : undefined;

    if (!Array.isArray(rawReasons)) {
        return Object.freeze([]);
    }

    const reasons: string[] = [];

    for (const rawReason of rawReasons) {
        const reason = readTrimmedString(rawReason);

        if (reason !== undefined) {
            reasons.push(reason);
        }
    }

    return Object.freeze(reasons);
}

interface ParsedPlayStateFields {
    readonly audioStreamIndex: number | null;
    readonly isPaused: boolean | null;
    readonly playMethod: string | null;
    readonly playState: NonNullable<JellyfinSessionSummary['PlayState']> | null;
    readonly positionTicks: number | null;
    readonly subtitleStreamIndex: number | null;
}

/**
 * Read a finite numeric own property or null when absent/invalid.
 * @param record - Plain record to query.
 * @param key - Property key to read.
 * @returns Finite number or null.
 */
function readNullableNumber(
    record: Readonly<Record<string, unknown>>,
    key: string
): number | null {
    return readFiniteNumber(readOwnProperty(record, key)) ?? null;
}

/**
 * Read a trimmed non-empty string own property or null when absent/blank.
 * @param record - Plain record to query.
 * @param key - Property key to read.
 * @returns Trimmed non-empty string or null.
 */
function readNullableString(
    record: Readonly<Record<string, unknown>>,
    key: string
): string | null {
    return readTrimmedString(readOwnProperty(record, key)) ?? null;
}

/**
 * Extract normalized PlayState fields from a raw Jellyfin session record.
 * @param rawPlayState - Untrusted PlayState field.
 * @returns Parsed play state fields and frozen PlayState summary.
 */
function parsePlayStateFields(rawPlayState: unknown): ParsedPlayStateFields {
    if (!isRecord(rawPlayState)) {
        return {
            audioStreamIndex: null,
            isPaused: null,
            playMethod: null,
            playState: null,
            positionTicks: null,
            subtitleStreamIndex: null
        };
    }

    const audioStreamIndex = readNullableNumber(
        rawPlayState,
        'AudioStreamIndex'
    );
    const subtitleStreamIndex = readNullableNumber(
        rawPlayState,
        'SubtitleStreamIndex'
    );
    const playMethod = readNullableString(rawPlayState, 'PlayMethod');
    const positionTicks = readNullableNumber(rawPlayState, 'PositionTicks');
    const isPaused =
        readBoolean(readOwnProperty(rawPlayState, 'IsPaused')) ?? null;

    return {
        audioStreamIndex,
        isPaused,
        playMethod,
        playState: Object.freeze({
            AudioStreamIndex: audioStreamIndex,
            IsPaused: isPaused,
            PlayMethod: playMethod,
            PositionTicks: positionTicks,
            SubtitleStreamIndex: subtitleStreamIndex
        }),
        positionTicks,
        subtitleStreamIndex
    };
}

/**
 * Extract a frozen TranscodingInfo summary from a raw Jellyfin TranscodingInfo record.
 * @param transcodingInfo - Validated TranscodingInfo record or null.
 * @param transcodeReasons - Pre-parsed transcode reason strings.
 * @returns Frozen TranscodingInfo summary or null.
 */
function buildTranscodingSummary(
    transcodingInfo: Readonly<Record<string, unknown>> | null,
    transcodeReasons: readonly string[]
): NonNullable<JellyfinSessionSummary['TranscodingInfo']> | null {
    if (transcodingInfo === null) {
        return null;
    }

    return Object.freeze({
        Bitrate: readNullableNumber(transcodingInfo, 'Bitrate'),
        TranscodeReasons: transcodeReasons,
        VideoCodec: readNullableString(transcodingInfo, 'VideoCodec')
    });
}

/**
 * Parse and enrich a raw Jellyfin /Sessions entry into an immutable JellyfinSessionSummary.
 * @param entry - Raw session object from Jellyfin GET /Sessions.
 * @param clientName - Verified non-empty Client name for the session.
 * @returns Frozen enriched JellyfinSessionSummary.
 */
function parseCastSession(
    entry: Readonly<Record<string, unknown>>,
    clientName: string
): JellyfinSessionSummary {
    const parsedPlay = parsePlayStateFields(
        readOwnProperty(entry, 'PlayState')
    );
    const rawNowPlaying = readOwnProperty(entry, 'NowPlayingItem');
    const nowPlaying = isRecord(rawNowPlaying) ? rawNowPlaying : null;
    const rawTranscoding = readOwnProperty(entry, 'TranscodingInfo');
    const transcodingInfo = isRecord(rawTranscoding) ? rawTranscoding : null;
    const runtimeTicks =
        nowPlaying !== null
            ? (readFiniteNumber(readOwnProperty(nowPlaying, 'RunTimeTicks')) ??
              null)
            : null;
    const { audioStreams, subtitleStreams } = parseSessionTracks(nowPlaying);
    const transcodeReasons = parseTranscodeReasons(transcodingInfo);
    const supportsRemoteControl =
        readBoolean(readOwnProperty(entry, 'SupportsRemoteControl')) ?? null;

    return Object.freeze({
        ApplicationVersion:
            readTrimmedString(readOwnProperty(entry, 'ApplicationVersion')) ??
            null,
        audioStreamIndex: parsedPlay.audioStreamIndex,
        audioStreams,
        Client: clientName,
        DeviceId: readTrimmedString(readOwnProperty(entry, 'DeviceId')) ?? null,
        DeviceName:
            readTrimmedString(readOwnProperty(entry, 'DeviceName')) ?? null,
        Id: readTrimmedString(readOwnProperty(entry, 'Id')) ?? null,
        NowPlayingItem: parseJellyfinItem(nowPlaying),
        playMethod: parsedPlay.playMethod,
        PlayState: parsedPlay.playState,
        positionTicks: parsedPlay.positionTicks,
        runtimeTicks,
        subtitleStreamIndex: parsedPlay.subtitleStreamIndex,
        subtitleStreams,
        SupportsRemoteControl: supportsRemoteControl,
        transcodeReasons,
        TranscodingInfo: buildTranscodingSummary(
            transcodingInfo,
            transcodeReasons
        )
    });
}

/**
 * Filter and parse raw Jellyfin /Sessions entries into immutable Chromecast session summaries.
 * @param sessions - Unknown decoded JSON payload from Jellyfin GET /Sessions.
 * @param allowReadOnly - When true, retains Chromecast sessions whose SupportsRemoteControl is false.
 * @param requiredUserId - Optional Jellyfin UserId that must match entry.UserId (normalized GUID) for multi-user privacy.
 * @returns Frozen list of matching JellyfinSessionSummary entries.
 */
export function filterCastSessions(
    sessions: unknown,
    allowReadOnly: boolean,
    requiredUserId?: string
): readonly JellyfinSessionSummary[] {
    if (!Array.isArray(sessions)) {
        return Object.freeze([]);
    }

    const normalizedRequiredUserId =
        requiredUserId !== undefined ? normalizeGuid(requiredUserId) : null;
    const parsed: JellyfinSessionSummary[] = [];

    for (const entry of sessions) {
        if (!isRecord(entry)) {
            continue;
        }

        const clientName = readTrimmedString(readOwnProperty(entry, 'Client'));

        if (clientName === undefined) {
            continue;
        }

        if (!clientName.toLowerCase().includes('chromecast')) {
            continue;
        }

        if (
            !allowReadOnly &&
            readOwnProperty(entry, 'SupportsRemoteControl') === false
        ) {
            continue;
        }

        if (normalizedRequiredUserId !== null) {
            const entryUserId = readTrimmedString(
                readOwnProperty(entry, 'UserId')
            );

            if (
                entryUserId === undefined ||
                normalizeGuid(entryUserId) !== normalizedRequiredUserId
            ) {
                continue;
            }
        }

        parsed.push(parseCastSession(entry, clientName));
    }

    return Object.freeze(parsed);
}

/**
 * Merge primary controllable Chromecast sessions with user-scoped fallback sessions, deduplicating by session Id.
 * @param primary - Controllable Chromecast sessions returned by the primary query.
 * @param fallback - User-scoped Chromecast sessions (including read-only) returned by the fallback query.
 * @returns Frozen deduplicated list preserving primary sessions first.
 */
export function mergeCastSessions(
    primary: readonly JellyfinSessionSummary[],
    fallback: readonly JellyfinSessionSummary[]
): readonly JellyfinSessionSummary[] {
    if (fallback.length === 0) {
        return primary;
    }

    const seenIds = new Set<string>();
    const merged: JellyfinSessionSummary[] = [];

    for (const session of [...primary, ...fallback]) {
        const sessionId = session.Id;

        if (typeof sessionId === 'string' && sessionId.length > 0) {
            if (seenIds.has(sessionId)) {
                continue;
            }

            seenIds.add(sessionId);
        }

        merged.push(session);
    }

    return Object.freeze(merged);
}
