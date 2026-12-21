import { isRecord, readFiniteNumber, readOwnProperty } from '../domain/guards';
import type {
    ChapterInfo,
    DisplayPreferencesDto,
    JellyfinItem,
    JellyfinItemsResult,
    JellyfinUser,
    LiveStreamResponse,
    LyricLineDto,
    LyricResponseDto,
    MediaAttachment,
    MediaSegmentDto,
    MediaSegmentType,
    MediaSegmentsResult,
    MediaSourceInfo,
    MediaStream,
    PlaybackInfoResponse,
    SubtitleDeliveryMethod,
    TrickplayInfo,
    UserItemData,
    VideoRangeType
} from '../domain/jellyfinTypes';

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

const SUBTITLE_DELIVERY_METHODS: ReadonlySet<SubtitleDeliveryMethod> = new Set([
    'Drop',
    'Embed',
    'Encode',
    'External',
    'Hls'
]);

const VIDEO_RANGE_TYPES: ReadonlySet<VideoRangeType> = new Set([
    'DOVI',
    'DOVIWithHDR10',
    'DOVIWithHLG',
    'DOVIWithSDR',
    'HDR10',
    'HDR10Plus',
    'HLG',
    'SDR'
]);

const MEDIA_SEGMENT_TYPES: ReadonlySet<MediaSegmentType> = new Set([
    'Commercial',
    'Intro',
    'Outro',
    'Preview',
    'Recap',
    'Unknown'
]);

const MEDIA_STREAM_STRING_KEYS = [
    'Codec',
    'DeliveryUrl',
    'DisplayTitle',
    'Language',
    'Title',
    'Type',
    'VideoRange'
] as const;

const MEDIA_STREAM_NUMBER_KEYS = [
    'BitDepth',
    'BitRate',
    'Channels',
    'Height',
    'Index',
    'SampleRate',
    'Width'
] as const;

const MEDIA_STREAM_BOOLEAN_KEYS = ['IsDefault', 'IsExternalUrl'] as const;

const MEDIA_ATTACHMENT_STRING_KEYS = [
    'Codec',
    'CodecTag',
    'Comment',
    'DeliveryUrl',
    'FileName',
    'MimeType'
] as const;

const MEDIA_SOURCE_STRING_KEYS = [
    'Container',
    'Id',
    'LiveStreamId',
    'OpenToken',
    'Protocol',
    'TranscodingContainer',
    'TranscodingSubProtocol',
    'TranscodingUrl',
    'VideoType'
] as const;

const MEDIA_SOURCE_NUMBER_KEYS = [
    'Bitrate',
    'DefaultAudioStreamIndex',
    'DefaultSubtitleStreamIndex',
    'RunTimeTicks'
] as const;

const MEDIA_SOURCE_BOOLEAN_KEYS = [
    'IsInfiniteStream',
    'RequiresOpening',
    'SupportsDirectPlay',
    'SupportsDirectStream',
    'SupportsTranscoding'
] as const;

const ITEM_STRING_KEYS = [
    'Album',
    'AlbumArtist',
    'AlbumId',
    'AlbumPrimaryImageTag',
    'ChannelName',
    'ChannelNumber',
    'EndDate',
    'MediaType',
    'Name',
    'OfficialRating',
    'Overview',
    'ParentBackdropItemId',
    'ParentLogoImageTag',
    'ParentLogoItemId',
    'PremiereDate',
    'SeriesId',
    'SeriesName',
    'SeriesPrimaryImageTag',
    'Status',
    'Type'
] as const;

const ITEM_NUMBER_KEYS = [
    'CommunityRating',
    'CriticRating',
    'IndexNumber',
    'IndexNumberEnd',
    'ParentIndexNumber',
    'ProductionYear',
    'RunTimeTicks'
] as const;

const ITEM_STRING_ARRAY_KEYS = [
    'Artists',
    'BackdropImageTags',
    'Genres',
    'ParentBackdropImageTags',
    'Taglines'
] as const;

const USER_DATA_NUMBER_KEYS = [
    'PlaybackPositionTicks',
    'PlayedPercentage',
    'UnplayedItemCount'
] as const;

/**
 * Copy validated optional string-or-null fields from an unknown record into a typed target.
 * @param source - Untrusted source record.
 * @param target - Typed mutable destination object.
 * @param keys - Allowed string-or-null field keys.
 */
function copyNullableStrings<K extends string>(
    source: Readonly<Record<string, unknown>>,
    target: Partial<Record<K, string | null>>,
    keys: readonly K[]
): void {
    for (const key of keys) {
        const value = readOwnProperty(source, key);

        if (typeof value === 'string' || value === null) {
            target[key] = value;
        }
    }
}

/**
 * Copy validated optional finite-number-or-null fields from an unknown record into a typed target.
 * @param source - Untrusted source record.
 * @param target - Typed mutable destination object.
 * @param keys - Allowed finite-number-or-null field keys.
 */
function copyNullableNumbers<K extends string>(
    source: Readonly<Record<string, unknown>>,
    target: Partial<Record<K, number | null>>,
    keys: readonly K[]
): void {
    for (const key of keys) {
        const value = readOwnProperty(source, key);

        if (value === null) {
            target[key] = null;
        } else {
            const num = readFiniteNumber(value);

            if (num !== undefined) {
                target[key] = num;
            }
        }
    }
}

/**
 * Copy validated optional boolean-or-null fields from an unknown record into a typed target.
 * @param source - Untrusted source record.
 * @param target - Typed mutable destination object.
 * @param keys - Allowed boolean-or-null field keys.
 */
function copyNullableBooleans<K extends string>(
    source: Readonly<Record<string, unknown>>,
    target: Partial<Record<K, boolean | null>>,
    keys: readonly K[]
): void {
    for (const key of keys) {
        const value = readOwnProperty(source, key);

        if (typeof value === 'boolean' || value === null) {
            target[key] = value;
        }
    }
}

/**
 * Copy validated optional string-array-or-null fields from an unknown record into a typed target.
 * @param source - Untrusted source record.
 * @param target - Typed mutable destination object.
 * @param keys - Allowed string-array-or-null field keys.
 */
function copyNullableStringArrays<K extends string>(
    source: Readonly<Record<string, unknown>>,
    target: Partial<Record<K, readonly string[] | null>>,
    keys: readonly K[]
): void {
    for (const key of keys) {
        const value = readOwnProperty(source, key);

        if (value === null) {
            target[key] = null;
        } else if (Array.isArray(value)) {
            target[key] = value.filter(
                (entry): entry is string => typeof entry === 'string'
            );
        }
    }
}

/**
 * Parse an optional string-valued record field (or null).
 * @param value - Unknown candidate record.
 * @returns Validated string record, null, or undefined when invalid.
 */
function parseStringRecord(
    value: unknown
): Readonly<Record<string, string>> | null | undefined {
    if (value === null) {
        return null;
    }

    if (!isRecord(value)) {
        return undefined;
    }

    const result: Record<string, string> = {};

    for (const [key, entry] of Object.entries(value)) {
        if (typeof entry === 'string') {
            result[key] = entry;
        }
    }

    return result;
}

/**
 * Parse an optional nullable-string record field (or null).
 * @param value - Unknown candidate record.
 * @returns Validated nullable-string record, null, or undefined when invalid.
 */
function parseNullableStringRecord(
    value: unknown
): Readonly<Record<string, string | null>> | null | undefined {
    if (value === null) {
        return null;
    }

    if (!isRecord(value)) {
        return undefined;
    }

    const result: Record<string, string | null> = {};

    for (const [key, entry] of Object.entries(value)) {
        if (typeof entry === 'string' || entry === null) {
            result[key] = entry;
        }
    }

    return result;
}

/**
 * Parse an optional array of entries using an element validator, preserving explicit null.
 * @param value - Unknown candidate array.
 * @param parseEntry - Element validator returning a typed value or null to skip.
 * @returns Validated array, null, or undefined when absent/invalid.
 */
function parseOptionalArray<T>(
    value: unknown,
    parseEntry: (entry: unknown) => T | null
): readonly T[] | null | undefined {
    if (value === null) {
        return null;
    }

    if (!Array.isArray(value)) {
        return undefined;
    }

    const items: T[] = [];

    for (const entry of value) {
        const parsed = parseEntry(entry);

        if (parsed !== null) {
            items.push(parsed);
        }
    }

    return items;
}

/**
 * Match a string value against a typed string union allowlist.
 * @param value - Candidate unknown value.
 * @param allowed - Allowed union members.
 * @returns Matching union member, or undefined.
 */
function matchAllowedString<T extends string>(
    value: unknown,
    allowed: ReadonlySet<T>
): T | undefined {
    if (typeof value !== 'string') {
        return undefined;
    }

    for (const candidate of allowed) {
        if (candidate === value) {
            return candidate;
        }
    }

    return undefined;
}

/**
 * Validate a Jellyfin MediaStream payload.
 * @param raw - Unknown stream value.
 * @returns Validated MediaStream or null.
 */
function parseMediaStream(raw: unknown): MediaStream | null {
    if (!isRecord(raw)) {
        return null;
    }

    const stream: Mutable<MediaStream> = {};

    copyNullableStrings(raw, stream, MEDIA_STREAM_STRING_KEYS);
    copyNullableNumbers(raw, stream, MEDIA_STREAM_NUMBER_KEYS);
    copyNullableBooleans(raw, stream, MEDIA_STREAM_BOOLEAN_KEYS);

    const deliveryMethod = readOwnProperty(raw, 'DeliveryMethod');

    if (deliveryMethod === null) {
        stream.DeliveryMethod = null;
    } else {
        const matched = matchAllowedString(
            deliveryMethod,
            SUBTITLE_DELIVERY_METHODS
        );

        if (matched !== undefined) {
            stream.DeliveryMethod = matched;
        }
    }

    const rangeType = readOwnProperty(raw, 'VideoRangeType');

    if (rangeType === null) {
        stream.VideoRangeType = null;
    } else {
        const matched = matchAllowedString(rangeType, VIDEO_RANGE_TYPES);

        if (matched !== undefined) {
            stream.VideoRangeType = matched;
        }
    }

    return stream;
}

/**
 * Validate a Jellyfin MediaAttachment payload.
 * @param raw - Unknown attachment value.
 * @returns Validated MediaAttachment or null.
 */
function parseMediaAttachment(raw: unknown): MediaAttachment | null {
    if (!isRecord(raw)) {
        return null;
    }

    const attachment: Mutable<MediaAttachment> = {};

    copyNullableStrings(raw, attachment, MEDIA_ATTACHMENT_STRING_KEYS);

    const index = readFiniteNumber(readOwnProperty(raw, 'Index'));

    if (index !== undefined) {
        attachment.Index = index;
    }

    return attachment;
}

/**
 * Validate a Jellyfin MediaSourceInfo payload.
 * @param raw - Unknown media source value.
 * @returns Validated MediaSourceInfo or null.
 */
function parseMediaSourceInfo(raw: unknown): MediaSourceInfo | null {
    if (!isRecord(raw)) {
        return null;
    }

    const source: Mutable<MediaSourceInfo> = {};

    copyNullableStrings(raw, source, MEDIA_SOURCE_STRING_KEYS);
    copyNullableNumbers(raw, source, MEDIA_SOURCE_NUMBER_KEYS);
    copyNullableBooleans(raw, source, MEDIA_SOURCE_BOOLEAN_KEYS);

    const attachments = parseOptionalArray(
        readOwnProperty(raw, 'MediaAttachments'),
        parseMediaAttachment
    );

    if (attachments !== undefined) {
        source.MediaAttachments = attachments;
    }

    const streams = parseOptionalArray(
        readOwnProperty(raw, 'MediaStreams'),
        parseMediaStream
    );

    if (streams !== undefined) {
        source.MediaStreams = streams;
    }

    const headers = parseStringRecord(
        readOwnProperty(raw, 'RequiredHttpHeaders')
    );

    if (headers !== undefined) {
        source.RequiredHttpHeaders = headers;
    }

    return source;
}

/**
 * Validate a Jellyfin ChapterInfo payload.
 * @param raw - Unknown chapter value.
 * @returns Validated ChapterInfo or null.
 */
function parseChapterInfo(raw: unknown): ChapterInfo | null {
    if (!isRecord(raw)) {
        return null;
    }

    const chapter: Mutable<ChapterInfo> = {};

    copyNullableStrings(raw, chapter, ['Name']);
    copyNullableNumbers(raw, chapter, ['StartPositionTicks']);

    return chapter;
}

/**
 * Validate a Jellyfin UserItemData payload.
 * @param raw - Unknown UserData value.
 * @returns Validated UserItemData, null, or undefined.
 */
function parseUserItemData(raw: unknown): UserItemData | null | undefined {
    if (raw === null) {
        return null;
    }

    if (!isRecord(raw)) {
        return undefined;
    }

    const userData: Mutable<UserItemData> = {};

    copyNullableNumbers(raw, userData, USER_DATA_NUMBER_KEYS);
    copyNullableBooleans(raw, userData, ['Played']);

    return userData;
}

/**
 * Validate a single Jellyfin TrickplayInfo entry.
 * @param raw - Unknown TrickplayInfo value.
 * @returns Validated TrickplayInfo or null.
 */
function parseTrickplayInfo(raw: unknown): TrickplayInfo | null {
    if (!isRecord(raw)) {
        return null;
    }

    const height = readFiniteNumber(readOwnProperty(raw, 'Height'));
    const interval = readFiniteNumber(readOwnProperty(raw, 'Interval'));
    const thumbnailCount = readFiniteNumber(
        readOwnProperty(raw, 'ThumbnailCount')
    );
    const tileHeight = readFiniteNumber(readOwnProperty(raw, 'TileHeight'));
    const tileWidth = readFiniteNumber(readOwnProperty(raw, 'TileWidth'));
    const width = readFiniteNumber(readOwnProperty(raw, 'Width'));

    if (
        height === undefined ||
        interval === undefined ||
        thumbnailCount === undefined ||
        tileHeight === undefined ||
        tileWidth === undefined ||
        width === undefined
    ) {
        return null;
    }

    const rawBandwidth = readOwnProperty(raw, 'Bandwidth');
    const bandwidth =
        rawBandwidth === null ? null : readFiniteNumber(rawBandwidth);

    return {
        ...(bandwidth !== undefined ? { Bandwidth: bandwidth } : {}),
        Height: height,
        Interval: interval,
        ThumbnailCount: thumbnailCount,
        TileHeight: tileHeight,
        TileWidth: tileWidth,
        Width: width
    };
}

/**
 * Validate a nested Jellyfin Trickplay map (`mediaSourceId -> widthKey -> TrickplayInfo`).
 * @param raw - Unknown Trickplay field value.
 * @returns Validated Trickplay map, null, or undefined.
 */
function parseTrickplayMap(
    raw: unknown
):
    | Readonly<Record<string, Readonly<Record<string, TrickplayInfo>>>>
    | null
    | undefined {
    if (raw === null) {
        return null;
    }

    if (!isRecord(raw)) {
        return undefined;
    }

    const outer: Record<string, Readonly<Record<string, TrickplayInfo>>> = {};

    for (const [sourceKey, rawWidths] of Object.entries(raw)) {
        if (!isRecord(rawWidths)) {
            continue;
        }

        const inner: Record<string, TrickplayInfo> = {};

        for (const [widthKey, rawInfo] of Object.entries(rawWidths)) {
            const info = parseTrickplayInfo(rawInfo);

            if (info !== null) {
                inner[widthKey] = info;
            }
        }

        outer[sourceKey] = inner;
    }

    return outer;
}

/**
 * Assign optional validated nested fields onto a mutable JellyfinItem.
 * @param raw - Untrusted source record.
 * @param item - Mutable destination JellyfinItem.
 */
function assignItemNestedFields(
    raw: Readonly<Record<string, unknown>>,
    item: Mutable<JellyfinItem>
): void {
    const chapters = parseOptionalArray(
        readOwnProperty(raw, 'Chapters'),
        parseChapterInfo
    );

    if (chapters !== undefined) {
        item.Chapters = chapters;
    }

    const rawProgram = readOwnProperty(raw, 'CurrentProgram');

    if (rawProgram === null) {
        item.CurrentProgram = null;
    } else {
        const program = parseJellyfinItem(rawProgram);

        if (program !== null) {
            item.CurrentProgram = program;
        }
    }

    const imageTags = parseStringRecord(readOwnProperty(raw, 'ImageTags'));

    if (imageTags !== undefined) {
        item.ImageTags = imageTags;
    }

    const mediaSources = parseOptionalArray(
        readOwnProperty(raw, 'MediaSources'),
        parseMediaSourceInfo
    );

    if (mediaSources !== undefined) {
        item.MediaSources = mediaSources;
    }

    const mediaStreams = parseOptionalArray(
        readOwnProperty(raw, 'MediaStreams'),
        parseMediaStream
    );

    if (mediaStreams !== undefined) {
        item.MediaStreams = mediaStreams;
    }

    const trickplay = parseTrickplayMap(readOwnProperty(raw, 'Trickplay'));

    if (trickplay !== undefined) {
        item.Trickplay = trickplay;
    }

    const userData = parseUserItemData(readOwnProperty(raw, 'UserData'));

    if (userData !== undefined) {
        item.UserData = userData;
    }
}

/**
 * Validate and parse an unknown JSON value into a typed JellyfinItem, or null when not an object.
 * @param raw - Unknown JSON value.
 * @returns Validated JellyfinItem, or null when raw is not an object record.
 */
export function parseJellyfinItem(raw: unknown): JellyfinItem | null {
    if (!isRecord(raw)) {
        return null;
    }

    const item: Mutable<JellyfinItem> = {};
    const id = readOwnProperty(raw, 'Id');

    if (typeof id === 'string') {
        item.Id = id;
    }

    copyNullableStrings(raw, item, ITEM_STRING_KEYS);
    copyNullableNumbers(raw, item, ITEM_NUMBER_KEYS);
    copyNullableBooleans(raw, item, ['IsFolder']);
    copyNullableStringArrays(raw, item, ITEM_STRING_ARRAY_KEYS);
    assignItemNestedFields(raw, item);

    return item;
}

/**
 * Decode a required JellyfinItem response payload, throwing when the server returned a non-object body.
 * @param raw - Unknown decoded JSON response.
 * @returns Validated JellyfinItem.
 */
export function decodeJellyfinItem(raw: unknown): JellyfinItem {
    const item = parseJellyfinItem(raw);

    if (item === null) {
        throw new Error('Invalid JellyfinItem response');
    }

    return item;
}

/**
 * Decode a JellyfinItemsResult envelope (`{ Items, TotalRecordCount }`).
 * @param raw - Unknown decoded JSON response.
 * @returns Validated JellyfinItemsResult.
 */
export function decodeJellyfinItemsResult(raw: unknown): JellyfinItemsResult {
    if (!isRecord(raw)) {
        return Object.freeze({});
    }

    const result: Mutable<JellyfinItemsResult> = {};
    const items = parseOptionalArray(
        readOwnProperty(raw, 'Items'),
        parseJellyfinItem
    );

    if (items !== undefined) {
        result.Items = items;
    }

    const total = readFiniteNumber(readOwnProperty(raw, 'TotalRecordCount'));

    if (total !== undefined) {
        result.TotalRecordCount = total;
    }

    return result;
}

/**
 * Decode an ambient feed response that may be either a bare JellyfinItem[] array or a JellyfinItemsResult envelope.
 * @param raw - Unknown decoded JSON response.
 * @returns Frozen array of validated JellyfinItem entries.
 */
export function decodeAmbientItems(raw: unknown): readonly JellyfinItem[] {
    if (Array.isArray(raw)) {
        const items: JellyfinItem[] = [];

        for (const entry of raw) {
            const parsed = parseJellyfinItem(entry);

            if (parsed !== null) {
                items.push(parsed);
            }
        }

        return Object.freeze(items);
    }

    const result = decodeJellyfinItemsResult(raw);

    return Object.freeze([...(result.Items ?? [])]);
}

/**
 * Decode a JellyfinUser payload from GET /Users/Me.
 * @param raw - Unknown decoded JSON response.
 * @returns Validated JellyfinUser.
 */
export function decodeJellyfinUser(raw: unknown): JellyfinUser {
    if (!isRecord(raw)) {
        return Object.freeze({});
    }

    const user: Mutable<JellyfinUser> = {};
    const id = readOwnProperty(raw, 'Id');

    if (typeof id === 'string') {
        user.Id = id;
    }

    const rawConfig = readOwnProperty(raw, 'Configuration');

    if (rawConfig === null) {
        user.Configuration = null;
    } else if (isRecord(rawConfig)) {
        const config: { EnableNextEpisodeAutoPlay?: boolean | null } = {};

        copyNullableBooleans(rawConfig, config, ['EnableNextEpisodeAutoPlay']);
        user.Configuration = config;
    }

    return user;
}

/**
 * Decode a PlaybackInfoResponse payload from POST /Items/{id}/PlaybackInfo.
 * @param raw - Unknown decoded JSON response.
 * @returns Validated PlaybackInfoResponse.
 */
export function decodePlaybackInfoResponse(raw: unknown): PlaybackInfoResponse {
    if (!isRecord(raw)) {
        return Object.freeze({});
    }

    const response: Mutable<PlaybackInfoResponse> = {};

    copyNullableStrings(raw, response, ['ErrorCode', 'PlaySessionId']);

    const sources = parseOptionalArray(
        readOwnProperty(raw, 'MediaSources'),
        parseMediaSourceInfo
    );

    if (sources !== undefined) {
        response.MediaSources = sources;
    }

    return response;
}

/**
 * Decode a LiveStreamResponse payload from POST /LiveStreams/Open.
 * @param raw - Unknown decoded JSON response.
 * @returns Validated LiveStreamResponse.
 */
export function decodeLiveStreamResponse(raw: unknown): LiveStreamResponse {
    if (!isRecord(raw)) {
        return Object.freeze({});
    }

    const response: Mutable<LiveStreamResponse> = {};
    const rawMediaSource = readOwnProperty(raw, 'MediaSource');

    if (rawMediaSource === null) {
        response.MediaSource = null;
    } else {
        const source = parseMediaSourceInfo(rawMediaSource);

        if (source !== null) {
            response.MediaSource = source;
        }
    }

    return response;
}

/**
 * Validate a single Jellyfin MediaSegmentDto entry.
 * @param raw - Unknown segment value.
 * @returns Validated MediaSegmentDto or null.
 */
function parseMediaSegmentDto(raw: unknown): MediaSegmentDto | null {
    if (!isRecord(raw)) {
        return null;
    }

    const endTicks = readFiniteNumber(readOwnProperty(raw, 'EndTicks'));
    const id = readOwnProperty(raw, 'Id');
    const startTicks = readFiniteNumber(readOwnProperty(raw, 'StartTicks'));
    const type = matchAllowedString(
        readOwnProperty(raw, 'Type'),
        MEDIA_SEGMENT_TYPES
    );

    if (
        endTicks === undefined ||
        typeof id !== 'string' ||
        startTicks === undefined ||
        type === undefined
    ) {
        return null;
    }

    const itemId = readOwnProperty(raw, 'ItemId');

    return {
        EndTicks: endTicks,
        Id: id,
        ...(typeof itemId === 'string' ? { ItemId: itemId } : {}),
        StartTicks: startTicks,
        Type: type
    };
}

/**
 * Decode a MediaSegmentsResult payload from GET /MediaSegments/{id}.
 * @param raw - Unknown decoded JSON response.
 * @returns Validated MediaSegmentsResult.
 */
export function decodeMediaSegmentsResult(raw: unknown): MediaSegmentsResult {
    if (!isRecord(raw)) {
        return Object.freeze({ Items: Object.freeze([]) });
    }

    const result: Mutable<MediaSegmentsResult> = {};
    const items = parseOptionalArray(
        readOwnProperty(raw, 'Items'),
        parseMediaSegmentDto
    );

    if (items !== undefined) {
        result.Items = items;
    }

    return result;
}

/**
 * Validate a single Jellyfin LyricLineDto entry.
 * @param raw - Unknown lyric line value.
 * @returns Validated LyricLineDto or null.
 */
function parseLyricLineDto(raw: unknown): LyricLineDto | null {
    if (!isRecord(raw)) {
        return null;
    }

    const text = readOwnProperty(raw, 'Text');

    if (typeof text !== 'string') {
        return null;
    }

    const rawStart = readOwnProperty(raw, 'Start');
    const start = rawStart === null ? null : readFiniteNumber(rawStart);

    return {
        ...(start !== undefined ? { Start: start } : {}),
        Text: text
    };
}

/**
 * Decode a LyricResponseDto payload from GET /Audio/{id}/Lyrics, or null on empty/204 responses.
 * @param raw - Unknown decoded JSON response.
 * @returns Validated LyricResponseDto or null.
 */
export function decodeLyricResponseDto(raw: unknown): LyricResponseDto | null {
    if (!isRecord(raw)) {
        return null;
    }

    const result: Mutable<LyricResponseDto> = {};
    const lyrics = parseOptionalArray(
        readOwnProperty(raw, 'Lyrics'),
        parseLyricLineDto
    );

    if (lyrics !== undefined) {
        result.Lyrics = lyrics;
    }

    return result;
}

/**
 * Decode a DisplayPreferencesDto payload from GET /DisplayPreferences/{id}, or null on empty/204 responses.
 * @param raw - Unknown decoded JSON response.
 * @returns Validated DisplayPreferencesDto or null.
 */
export function decodeDisplayPreferencesDto(
    raw: unknown
): DisplayPreferencesDto | null {
    if (!isRecord(raw)) {
        return null;
    }

    const dto: Mutable<DisplayPreferencesDto> = {};

    copyNullableStrings(raw, dto, ['Client', 'Id']);

    const customPrefs = parseNullableStringRecord(
        readOwnProperty(raw, 'CustomPrefs')
    );

    if (customPrefs !== undefined) {
        dto.CustomPrefs = customPrefs;
    }

    return dto;
}
