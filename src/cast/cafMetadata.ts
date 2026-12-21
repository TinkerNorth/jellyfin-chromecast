import { parseRepeatModeValue } from '../domain/commandParsing';
import {
    isRecord,
    readFiniteNumber,
    readNonEmptyString
} from '../domain/guards';
import type { JellyfinItem } from '../domain/jellyfinTypes';
import type {
    MediaLoadSpec,
    MediaMetadataSpec,
    SessionTransferState
} from '../domain/metadata';
import { classifyServerAddress } from '../domain/networkDiagnostics';
import { parseReceiverPreferences } from '../domain/preferences';
import type { JellyfinAuthContext } from '../domain/serverUrl';
import type { SubtitleEdgeType, TextTrackStyleSpec } from '../domain/subtitles';
import type { CastBufferProfile, CastQueueSyncItem } from './types';

export interface SystemVolumeSnapshot {
    readonly level: number;
    readonly muted: boolean;
}

interface ShakaBufferBounds {
    readonly bufferBehind: number;
    readonly bufferingGoal: number;
    readonly rebufferingGoal: number;
}

interface ShakaBufferProfileSpec {
    readonly highBitrate: ShakaBufferBounds;
    readonly standard: ShakaBufferBounds;
}

type CastMetadataInstance =
    | framework.messages.AudiobookChapterMediaMetadata
    | framework.messages.GenericMediaMetadata
    | framework.messages.MovieMediaMetadata
    | framework.messages.MusicTrackMediaMetadata
    | framework.messages.PhotoMediaMetadata
    | framework.messages.TvShowMediaMetadata;

const SHAKA_BUFFER_PROFILES: Readonly<
    Record<CastBufferProfile, ShakaBufferProfileSpec>
> = Object.freeze({
    balanced: Object.freeze({
        highBitrate: Object.freeze({
            bufferBehind: 4,
            bufferingGoal: 8,
            rebufferingGoal: 2
        }),
        standard: Object.freeze({
            bufferBehind: 10,
            bufferingGoal: 20,
            rebufferingGoal: 2
        })
    }),
    fast: Object.freeze({
        highBitrate: Object.freeze({
            bufferBehind: 3,
            bufferingGoal: 6,
            rebufferingGoal: 1
        }),
        standard: Object.freeze({
            bufferBehind: 6,
            bufferingGoal: 12,
            rebufferingGoal: 1
        })
    }),
    stable: Object.freeze({
        highBitrate: Object.freeze({
            bufferBehind: 4,
            bufferingGoal: 10,
            rebufferingGoal: 3
        }),
        standard: Object.freeze({
            bufferBehind: 12,
            bufferingGoal: 24,
            rebufferingGoal: 3
        })
    })
});

/**
 * Build CAF AudiobookChapterMediaMetadata from a pure metadata specification.
 * @param spec - Pure metadata specification.
 * @param images - Resolved CAF Image array.
 * @returns CAF AudiobookChapterMediaMetadata instance.
 */
function buildAudiobookMetadata(
    spec: MediaMetadataSpec,
    images: framework.messages.Image[]
): framework.messages.AudiobookChapterMediaMetadata {
    const meta = new cast.framework.messages.AudiobookChapterMediaMetadata();

    meta.title = spec.title;
    meta.bookTitle = spec.bookTitle ?? '';
    meta.chapterTitle = spec.chapterTitle ?? '';
    meta.chapterNumber = spec.chapterNumber ?? 0;
    meta.images = images;

    return meta;
}

/**
 * Build CAF MovieMediaMetadata from a pure metadata specification.
 * @param spec - Pure metadata specification.
 * @param images - Resolved CAF Image array.
 * @returns CAF MovieMediaMetadata instance.
 */
function buildMovieMetadata(
    spec: MediaMetadataSpec,
    images: framework.messages.Image[]
): framework.messages.MovieMediaMetadata {
    const meta = new cast.framework.messages.MovieMediaMetadata();

    meta.title = spec.title;
    meta.subtitle = spec.subtitle ?? '';
    meta.releaseDate = spec.releaseDate ?? '';
    meta.images = images;

    return meta;
}

/**
 * Build CAF TvShowMediaMetadata from a pure metadata specification.
 * @param spec - Pure metadata specification.
 * @param images - Resolved CAF Image array.
 * @returns CAF TvShowMediaMetadata instance.
 */
function buildTvShowMetadata(
    spec: MediaMetadataSpec,
    images: framework.messages.Image[]
): framework.messages.TvShowMediaMetadata {
    const meta = new cast.framework.messages.TvShowMediaMetadata();

    meta.title = spec.title;
    meta.seriesTitle = spec.seriesTitle ?? '';
    meta.season = spec.season ?? 0;
    meta.episode = spec.episode ?? 0;
    meta.originalAirdate = spec.releaseDate ?? '';
    meta.images = images;

    return meta;
}

/**
 * Build CAF MusicTrackMediaMetadata from a pure metadata specification.
 * @param spec - Pure metadata specification.
 * @param images - Resolved CAF Image array.
 * @returns CAF MusicTrackMediaMetadata instance.
 */
function buildMusicMetadata(
    spec: MediaMetadataSpec,
    images: framework.messages.Image[]
): framework.messages.MusicTrackMediaMetadata {
    const meta = new cast.framework.messages.MusicTrackMediaMetadata();

    meta.title = spec.title;
    meta.artist = spec.artist ?? '';
    meta.albumArtist = spec.albumArtist ?? '';
    meta.albumName = spec.albumName ?? '';
    meta.releaseDate = spec.releaseDate ?? '';
    meta.images = images;

    return meta;
}

/**
 * Convert a pure MediaMetadataSpec into a CAF MediaMetadata class instance.
 * @param spec - Pure metadata specification.
 * @returns CAF MediaMetadata instance.
 */
export function buildCafMetadata(
    spec: MediaMetadataSpec
): CastMetadataInstance {
    const { messages } = cast.framework;
    const images =
        spec.posterUrl !== null && spec.posterUrl.length > 0
            ? [new messages.Image(spec.posterUrl)]
            : [];

    switch (spec.kind) {
        case 'audiobook':
            return buildAudiobookMetadata(spec, images);
        case 'movie':
            return buildMovieMetadata(spec, images);
        case 'tvShow':
            return buildTvShowMetadata(spec, images);
        case 'music':
            return buildMusicMetadata(spec, images);
        case 'photo': {
            const meta = new messages.PhotoMediaMetadata();

            meta.title = spec.title;
            meta.images = images;

            return meta;
        }
        case 'generic': {
            const meta = new messages.GenericMediaMetadata();

            meta.title = spec.title;
            meta.releaseDate = spec.releaseDate ?? '';
            meta.images = images;

            return meta;
        }
    }
}

/**
 * Build a CAF QueueItem from a pure CastQueueSyncItem descriptor.
 * Marks synthetic placeholder entries with customData and disables CAF autoplay.
 * @param item - Queue item specification.
 * @returns CAF QueueItem instance.
 */
export function buildCafQueueItem(
    item: CastQueueSyncItem
): framework.messages.QueueItem {
    const { messages } = cast.framework;
    const mediaInfo = new messages.MediaInformation();

    mediaInfo.contentId = item.contentId;
    mediaInfo.contentType = item.contentType;
    mediaInfo.customData = { jellyfinQueuePlaceholder: true };
    mediaInfo.metadata = buildCafMetadata(item.metadata);

    const queueItem = new messages.QueueItem();

    queueItem.autoplay = false;
    queueItem.media = mediaInfo;

    return queueItem;
}

/**
 * Check whether a CAF MediaInformation object is a synthetic Jellyfin queue placeholder item.
 * @param media - Candidate CAF MediaInformation payload.
 * @returns True when customData marks the item as a Jellyfin queue placeholder.
 */
export function isQueuePlaceholderMedia(media: unknown): boolean {
    return (
        isRecord(media) &&
        isRecord(media['customData']) &&
        media['customData']['jellyfinQueuePlaceholder'] === true
    );
}

/**
 * Parse and clamp a CAF SystemVolumeData payload to a finite level in [0, 1] and boolean muted flag.
 * @param value - Untrusted CAF volume payload.
 * @returns Normalized SystemVolumeSnapshot or null when invalid.
 */
export function parseSystemVolume(value: unknown): SystemVolumeSnapshot | null {
    if (!isRecord(value)) {
        return null;
    }

    const level = readFiniteNumber(value['level']);
    const muted = value['muted'];

    if (level === undefined || typeof muted !== 'boolean') {
        return null;
    }

    return {
        level: Math.min(1, Math.max(0, level)),
        muted
    };
}

/**
 * Map a SubtitleEdgeType string to CAF TextTrackEdgeType.
 * @param edgeType - Domain subtitle edge type.
 * @returns CAF TextTrackEdgeType enum value.
 */
export function toCafEdgeType(
    edgeType: SubtitleEdgeType
): framework.messages.TextTrackEdgeType {
    const { TextTrackEdgeType } = cast.framework.messages;

    switch (edgeType) {
        case 'DEPRESSED':
            return TextTrackEdgeType.DEPRESSED;
        case 'DROP_SHADOW':
            return TextTrackEdgeType.DROP_SHADOW;
        case 'NONE':
            return TextTrackEdgeType.NONE;
        case 'OUTLINE':
            return TextTrackEdgeType.OUTLINE;
        case 'RAISED':
            return TextTrackEdgeType.RAISED;
    }
}

/**
 * Build a CAF TextTrackStyle instance from a pure subtitle styling specification.
 * @param styleSpec - Pure subtitle styling specification.
 * @returns Populated CAF TextTrackStyle instance.
 */
export function buildCafTextTrackStyle(
    styleSpec: TextTrackStyleSpec
): framework.messages.TextTrackStyle {
    const style = new cast.framework.messages.TextTrackStyle();

    style.backgroundColor = styleSpec.backgroundColor;
    style.edgeColor = styleSpec.edgeColor;
    style.edgeType = toCafEdgeType(styleSpec.edgeType);
    style.fontFamily = styleSpec.fontFamily;
    style.fontScale = styleSpec.fontScale;
    style.foregroundColor = styleSpec.foregroundColor;
    style.windowColor = styleSpec.windowColor;
    style.windowType = cast.framework.messages.TextTrackWindowType.NONE;

    return style;
}

/**
 * Read a playSessionId string safely from CAF MediaInformation.customData.
 * @param mediaInfo - Active CAF MediaInformation, if any.
 * @returns playSessionId string or null.
 */
export function readPlaySessionId(
    mediaInfo: framework.messages.MediaInformation | null | undefined
): string | null {
    const customData: unknown = mediaInfo?.customData;

    if (isRecord(customData)) {
        const value = customData['playSessionId'];

        if (typeof value === 'string' && value.length > 0) {
            return value;
        }
    }

    return null;
}

/**
 * Validate the auth section of a Stream Transfer payload.
 * @param rawAuth - Untrusted auth field from jellyfinTransfer.
 * @returns Frozen JellyfinAuthContext or null when invalid.
 */
function parseTransferAuth(rawAuth: unknown): JellyfinAuthContext | null {
    if (!isRecord(rawAuth)) {
        return null;
    }

    const accessToken = readNonEmptyString(rawAuth['accessToken']);
    const clientVersion = readNonEmptyString(rawAuth['clientVersion']);
    const deviceId = readNonEmptyString(rawAuth['deviceId']);
    const deviceName = readNonEmptyString(rawAuth['deviceName']);
    const serverAddress = readNonEmptyString(rawAuth['serverAddress']);

    if (
        accessToken === undefined ||
        clientVersion === undefined ||
        deviceId === undefined ||
        deviceName === undefined ||
        serverAddress === undefined ||
        !classifyServerAddress(serverAddress).isValid
    ) {
        return null;
    }

    return Object.freeze({
        accessToken,
        clientVersion,
        deviceId,
        deviceName,
        serverAddress
    });
}

/**
 * Validate and freeze a Jellyfin SessionTransferState record from CAF Stream Transfer customData.
 * @param value - Untrusted jellyfinTransfer payload.
 * @returns Frozen SessionTransferState or null when invalid.
 */
export function parseSessionTransferState(
    value: unknown
): SessionTransferState | null {
    if (!isRecord(value)) {
        return null;
    }

    const auth = parseTransferAuth(value['auth']);
    const rawQueueItems = value['queueItems'];
    const rawPreferences = value['preferences'];
    const currentIndex = readFiniteNumber(value['currentIndex']);
    const playbackRate = readFiniteNumber(value['playbackRate']);
    const repeatMode = parseRepeatModeValue(value['repeatMode']);
    const startPositionTicks = readFiniteNumber(value['startPositionTicks']);

    if (
        auth === null ||
        !Array.isArray(rawQueueItems) ||
        !isRecord(rawPreferences) ||
        currentIndex === undefined ||
        playbackRate === undefined ||
        playbackRate <= 0 ||
        repeatMode === null ||
        startPositionTicks === undefined ||
        startPositionTicks < 0
    ) {
        return null;
    }

    const queueItems: JellyfinItem[] = rawQueueItems.filter(
        (entry): entry is JellyfinItem => isRecord(entry)
    );

    return Object.freeze({
        auth,
        currentIndex: Math.trunc(currentIndex),
        playbackRate,
        preferences: parseReceiverPreferences(rawPreferences),
        queueItems: Object.freeze(queueItems),
        repeatMode,
        startPositionTicks: Math.round(startPositionTicks)
    });
}

/**
 * Estimate incoming stream bitrate in bps from LoadRequestData metadata, HLS URL query, or measured bandwidth hint.
 * @param loadRequestData - Incoming CAF LoadRequestData.
 * @param bandwidthHintBps - Measured BitrateTest hint in bps, if available.
 * @returns Estimated stream bitrate in bits per second.
 */
export function resolveEstimatedBitrateBps(
    loadRequestData: Readonly<{
        media?: Readonly<{
            contentId?: string;
            customData?: unknown;
        }> | null;
    }>,
    bandwidthHintBps: number | null
): number {
    const customData: unknown = loadRequestData.media?.customData;

    if (isRecord(customData)) {
        const explicitBitrate = readFiniteNumber(customData['bitrate']);

        if (explicitBitrate !== undefined && explicitBitrate > 0) {
            return explicitBitrate;
        }
    }

    const match = /[?&]VideoBitrate=(\d+)/i.exec(
        loadRequestData.media?.contentId ?? ''
    );
    const matchedRate = match?.[1];

    if (matchedRate !== undefined && matchedRate.length > 0) {
        const parsed = Number(matchedRate);

        if (parsed > 0) {
            return parsed;
        }
    }

    return bandwidthHintBps ?? 0;
}

/**
 * Build resilient adaptive Shaka streaming buffer, retry, and ABR configuration for CAF playback.
 * @param highBitrate - True for high-bitrate 4K/HD streams (>= 15 Mbps) requiring tighter MSE memory bounds.
 * @param autoResumeDurationSec - Active auto-resume threshold in seconds.
 * @param bandwidthHintBps - Positive measured bandwidth estimate in bps, or null.
 * @param bufferProfile - Active Shaka buffer profile ('fast', 'balanced', or 'stable').
 * @returns Read-only Shaka configuration record.
 */
export function buildShakaConfig(
    highBitrate: boolean,
    autoResumeDurationSec: number,
    bandwidthHintBps: number | null,
    bufferProfile: CastBufferProfile
): Readonly<Record<string, unknown>> {
    const profileSpec = SHAKA_BUFFER_PROFILES[bufferProfile];
    const bounds = highBitrate ? profileSpec.highBitrate : profileSpec.standard;
    const streaming = {
        bufferBehind: bounds.bufferBehind,
        bufferingGoal: Math.max(bounds.bufferingGoal, autoResumeDurationSec),
        rebufferingGoal: bounds.rebufferingGoal,
        retryParameters: {
            backoffFactor: 2,
            baseDelay: 500,
            fuzzFactor: 0.3,
            maxAttempts: 4,
            timeout: 15_000
        },
        stallEnabled: true,
        stallThreshold: 1
    };

    if (bandwidthHintBps !== null) {
        return {
            abr: {
                defaultBandwidthEstimate: bandwidthHintBps
            },
            streaming
        };
    }

    return { streaming };
}

/**
 * Build CAF Track instances for subtitle and audio tracks defined in a MediaLoadSpec.
 * @param spec - Pure MediaLoadSpec.
 * @returns Combined array of CAF TEXT and AUDIO tracks.
 */
function buildCafTracks(spec: MediaLoadSpec): framework.messages.Track[] {
    const { messages } = cast.framework;
    const subtitleTracks: framework.messages.Track[] = [];

    for (const trackSpec of spec.tracks) {
        if (trackSpec.isHlsInband === true) {
            continue;
        }

        const track = new messages.Track(
            trackSpec.trackId,
            messages.TrackType.TEXT
        );

        track.subtype = messages.TextTrackType.SUBTITLES;
        track.name = trackSpec.name;
        track.language = trackSpec.language;

        if (trackSpec.isClientRendered !== true) {
            track.trackContentId = trackSpec.contentId;
            track.trackContentType = trackSpec.contentType;
        }

        subtitleTracks.push(track);
    }

    const audioTracks =
        spec.customData.playMethod !== 'Transcode'
            ? (spec.audioTracks ?? []).map((audioSpec) => {
                  const track = new messages.Track(
                      audioSpec.trackId,
                      messages.TrackType.AUDIO
                  );

                  track.name = audioSpec.name;
                  track.language = audioSpec.language;

                  return track;
              })
            : [];

    return [...subtitleTracks, ...audioTracks];
}

/**
 * Build a complete CAF LoadRequestData from a pure MediaLoadSpec.
 * @param spec - Pure MediaLoadSpec describing the media item and stream.
 * @returns Populated CAF LoadRequestData ready for playerManager.load().
 */
export function buildCafLoadRequest(
    spec: MediaLoadSpec
): framework.messages.LoadRequestData {
    const { messages } = cast.framework;
    const mediaInfo = new messages.MediaInformation();

    mediaInfo.contentId = spec.contentId;
    mediaInfo.contentType = spec.contentType;
    mediaInfo.streamType =
        spec.streamType === 'LIVE'
            ? messages.StreamType.LIVE
            : messages.StreamType.BUFFERED;
    mediaInfo.metadata = buildCafMetadata(spec.metadata);
    mediaInfo.customData = { ...spec.customData };

    if (spec.duration !== undefined) {
        mediaInfo.duration = spec.duration;
    }

    if (spec.hlsSegmentFormat === 'FMP4') {
        mediaInfo.hlsSegmentFormat = messages.HlsSegmentFormat.FMP4;
        mediaInfo.hlsVideoSegmentFormat = messages.HlsVideoSegmentFormat.FMP4;
    } else if (spec.hlsSegmentFormat === 'TS') {
        mediaInfo.hlsSegmentFormat = messages.HlsSegmentFormat.TS;
        mediaInfo.hlsVideoSegmentFormat =
            messages.HlsVideoSegmentFormat.MPEG2_TS;
    }

    mediaInfo.tracks = buildCafTracks(spec);

    const loadRequest = new messages.LoadRequestData();

    loadRequest.media = mediaInfo;
    loadRequest.autoplay = spec.autoplay;
    loadRequest.activeTrackIds = [...spec.activeTrackIds];

    if (spec.currentTime !== undefined) {
        loadRequest.currentTime = spec.currentTime;
    }

    if (spec.playbackRate !== undefined && spec.playbackRate !== 1) {
        loadRequest.playbackRate = spec.playbackRate;
    }

    return loadRequest;
}
