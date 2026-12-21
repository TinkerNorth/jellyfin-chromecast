import {
    isRecord,
    parseFiniteNumber,
    readFiniteNumber
} from '../domain/guards';
import type { JellyfinItem, RepeatMode } from '../domain/jellyfinTypes';
import { secondsToTicks } from '../domain/mediaSource';
import { classifyServerAddress } from '../domain/networkDiagnostics';
import {
    parseDeviceProfiles,
    type ReceiverPreferences
} from '../domain/preferences';
import {
    resolveDeviceIdentity,
    type JellyfinAuthContext
} from '../domain/serverUrl';
import type { PlayOptions, ReceiverEvent } from '../domain/state';
import type { SubtitleAppearance } from '../domain/subtitles';

export const LEGACY_CONNECTSDK_NAMESPACE = 'urn:x-cast:com.connectsdk';
export const TINKERNORTH_CUSTOM_NAMESPACE =
    'urn:x-cast:com.tinkernorth.jellyfin';

export type LegacyTranslationResult =
    | Readonly<{ error: string; kind: 'error' }>
    | Readonly<{ events: readonly ReceiverEvent[]; kind: 'events' }>;

export interface ParsedLegacyMessage {
    readonly accessToken?: string;
    readonly command?: string;
    readonly locale?: string;
    readonly maxBitrate?: number;
    readonly options: Readonly<Record<string, unknown>>;
    readonly receiverName?: string | null;
    readonly serverAddress?: string;
    readonly subtitleAppearance?: SubtitleAppearance;
}

interface LegacyCommandContext {
    readonly currentMediaTimeSec: number;
    readonly options: Readonly<Record<string, unknown>>;
}

type LegacyCommandHandler = (ctx: LegacyCommandContext) => ReceiverEvent | null;

interface TinkerNorthCommandContext {
    readonly currentMediaTimeSec: number;
    readonly params: Readonly<Record<string, unknown>>;
    readonly rawOptions: unknown;
    readonly record: Readonly<Record<string, unknown>>;
}

type TinkerNorthCommandHandler = (
    ctx: TinkerNorthCommandContext
) => LegacyTranslationResult;

const SENDER_MANAGED_COMMANDS = new Set([
    'Mute',
    'SetVolume',
    'ToggleMute',
    'Unmute',
    'VolumeDown',
    'VolumeUp'
]);

/**
 * Safely read a string field from an unknown record.
 * @param record - Object record.
 * @param key - Property name.
 * @returns String value or undefined.
 */
function readString(
    record: Readonly<Record<string, unknown>>,
    key: string
): string | undefined {
    const value = record[key];

    return typeof value === 'string' ? value : undefined;
}

/**
 * Safely read a finite number field from an unknown record.
 * @param record - Object record.
 * @param key - Property name.
 * @returns Finite number or undefined.
 */
function readNumber(
    record: Readonly<Record<string, unknown>>,
    key: string
): number | undefined {
    return readFiniteNumber(record[key]);
}

/**
 * Parse a SubtitleAppearance object from an untrusted payload value.
 * @param value - Candidate subtitleAppearance field.
 * @returns Frozen SubtitleAppearance or undefined.
 */
function parseSubtitleAppearance(
    value: unknown
): SubtitleAppearance | undefined {
    if (!isRecord(value)) {
        return undefined;
    }

    const dropShadow = readString(value, 'dropShadow');
    const fontSize = readString(value, 'fontSize');
    const textBackground = readString(value, 'textBackground');
    const textColor = readString(value, 'textColor');
    const verticalPosition = readNumber(value, 'verticalPosition');

    return Object.freeze({
        ...(dropShadow !== undefined ? { dropShadow } : {}),
        ...(fontSize !== undefined ? { fontSize } : {}),
        ...(textBackground !== undefined ? { textBackground } : {}),
        ...(textColor !== undefined ? { textColor } : {}),
        ...(verticalPosition !== undefined ? { verticalPosition } : {})
    });
}

/**
 * Extract PlayOptions safely from an untrusted ConnectSDK options record.
 * @param options - Options record from sender message.
 * @returns Frozen PlayOptions.
 */
function parsePlayOptions(
    options: Readonly<Record<string, unknown>>
): PlayOptions {
    const rawItems = Array.isArray(options['items']) ? options['items'] : [];
    const items: JellyfinItem[] = rawItems.filter(
        (entry): entry is JellyfinItem => isRecord(entry)
    );
    const audioStreamIndex = readNumber(options, 'audioStreamIndex');
    const liveStreamId = readString(options, 'liveStreamId');
    const mediaSourceId = readString(options, 'mediaSourceId');
    const startIndex = readNumber(options, 'startIndex');
    const startPositionTicks = readNumber(options, 'startPositionTicks');
    const subtitleStreamIndex = readNumber(options, 'subtitleStreamIndex');

    return Object.freeze({
        ...(audioStreamIndex !== undefined ? { audioStreamIndex } : {}),
        items: Object.freeze(items),
        ...(liveStreamId !== undefined ? { liveStreamId } : {}),
        ...(mediaSourceId !== undefined ? { mediaSourceId } : {}),
        ...(startIndex !== undefined ? { startIndex } : {}),
        ...(startPositionTicks !== undefined ? { startPositionTicks } : {}),
        ...(subtitleStreamIndex !== undefined ? { subtitleStreamIndex } : {})
    });
}

/**
 * Parse a RepeatMode string, defaulting to RepeatNone for unrecognized values.
 * @param value - Candidate RepeatMode value.
 * @returns Valid RepeatMode.
 */
function parseRepeatMode(value: unknown): RepeatMode {
    if (value === 'RepeatAll' || value === 'RepeatOne') {
        return value;
    }

    return 'RepeatNone';
}

/**
 * Decode an untrusted Cast custom message payload (object or JSON string) into a record.
 * @param rawData - Incoming CAF custom message data.
 * @returns Plain object record or null if malformed.
 */
function parseJsonObject(
    rawData: unknown
): Readonly<Record<string, unknown>> | null {
    let candidate: unknown = rawData;

    if (typeof candidate === 'string') {
        try {
            candidate = JSON.parse(candidate);
        } catch {
            return null;
        }
    }

    return isRecord(candidate) ? candidate : null;
}

/**
 * Build a frozen error LegacyTranslationResult.
 * @param error - Human-readable validation error message.
 * @returns Frozen error result.
 */
function errorResult(error: string): LegacyTranslationResult {
    return Object.freeze({ error, kind: 'error' });
}

/**
 * Build a frozen single-event LegacyTranslationResult.
 * @param event - Translated domain ReceiverEvent.
 * @returns Frozen events result.
 */
function singleEventResult(event: ReceiverEvent): LegacyTranslationResult {
    return Object.freeze({
        events: Object.freeze([event]),
        kind: 'events'
    });
}

/**
 * Sanitize an untrusted preference patch record through parseDeviceProfiles.
 * @param raw - Untrusted preference key-value record.
 * @returns Frozen validated partial preferences.
 */
function sanitizePreferencePatch(
    raw: Readonly<Record<string, unknown>>
): Partial<ReceiverPreferences> {
    return parseDeviceProfiles({ patch: raw })['patch'] ?? Object.freeze({});
}

/**
 * Convert a sanitized Partial<ReceiverPreferences> into a frozen plain record.
 * @param patch - Validated partial preferences.
 * @returns Frozen key-value record containing only valid preference keys.
 */
function toFrozenPreferenceRecord(
    patch: Partial<ReceiverPreferences>
): Readonly<Record<string, unknown>> {
    return Object.freeze(Object.fromEntries(Object.entries(patch)));
}

/**
 * Create a handler for PlayNow, PlayNext, or PlayLast commands.
 * @param mode - Queue insertion mode.
 * @returns LegacyCommandHandler emitting PlayRequested.
 */
function createPlayHandler(
    mode: 'PlayLast' | 'PlayNext' | 'PlayNow'
): LegacyCommandHandler {
    return (ctx): ReceiverEvent =>
        Object.freeze({
            mode,
            options: parsePlayOptions(ctx.options),
            type: 'PlayRequested'
        });
}

/**
 * Create a handler for commands that emit a zero-payload ReceiverEvent.
 * @param event - Frozen event to return.
 * @returns LegacyCommandHandler returning the fixed event.
 */
function createStaticLegacyHandler(event: ReceiverEvent): LegacyCommandHandler {
    return (): ReceiverEvent => event;
}

/**
 * Create a handler for legacy commands carrying only currentMediaTimeSec.
 * @param type - Event type discriminant.
 * @returns LegacyCommandHandler emitting the timed event.
 */
function createTimedLegacyHandler(
    type:
        | 'IdentifyRequested'
        | 'NextChapterRequested'
        | 'PreviousChapterRequested'
        | 'SkipActiveSegmentRequested'
): LegacyCommandHandler {
    return (ctx): ReceiverEvent =>
        Object.freeze({ currentMediaTimeSec: ctx.currentMediaTimeSec, type });
}

/**
 * Create a handler for legacy commands taking a numeric `index` option.
 * @param type - Event type discriminant.
 * @returns LegacyCommandHandler emitting the indexed event when valid.
 */
function createIndexedLegacyHandler(
    type: 'JumpToQueueIndexRequested' | 'RemoveQueueItemRequested'
): LegacyCommandHandler {
    return (ctx): ReceiverEvent | null => {
        const index = readNumber(ctx.options, 'index');

        return index !== undefined ? Object.freeze({ index, type }) : null;
    };
}

/**
 * Create a handler for Shuffle or InstantMix legacy commands requiring a first item.
 * @param type - Event type discriminant.
 * @returns LegacyCommandHandler emitting the item-seeded event when present.
 */
function createFirstItemLegacyHandler(
    type: 'InstantMixRequested' | 'ShuffleRequested'
): LegacyCommandHandler {
    return (ctx): ReceiverEvent | null => {
        const options = parsePlayOptions(ctx.options);
        const firstItem = options.items[0];

        return firstItem !== undefined
            ? Object.freeze({ item: firstItem, options, type })
            : null;
    };
}

/**
 * Create a TinkerNorth handler for commands carrying only currentMediaTimeSec.
 * @param type - Event type discriminant.
 * @returns TinkerNorthCommandHandler emitting the timed event.
 */
function createTimedTinkerNorthHandler(
    type:
        | 'NextChapterRequested'
        | 'PreviousChapterRequested'
        | 'SkipActiveSegmentRequested'
): TinkerNorthCommandHandler {
    return (ctx): LegacyTranslationResult =>
        singleEventResult(
            Object.freeze({
                currentMediaTimeSec: ctx.currentMediaTimeSec,
                type
            })
        );
}

/**
 * Create a TinkerNorth handler for commands taking a required numeric `index` parameter.
 * @param commandName - Command name for validation error text.
 * @param type - Event type discriminant.
 * @returns TinkerNorthCommandHandler emitting the indexed event or an error.
 */
function createIndexedTinkerNorthHandler(
    commandName: string,
    type: 'JumpToQueueIndexRequested' | 'RemoveQueueItemRequested'
): TinkerNorthCommandHandler {
    return (ctx): LegacyTranslationResult => {
        const index = readNumber(ctx.params, 'index');

        return index !== undefined
            ? singleEventResult(Object.freeze({ index, type }))
            : errorResult(`${commandName} requires a numeric index`);
    };
}

const LEGACY_COMMAND_HANDLERS: ReadonlyMap<string, LegacyCommandHandler> =
    new Map<string, LegacyCommandHandler>([
        [
            'DisplayContent',
            (ctx): ReceiverEvent | null => {
                const itemId = readString(ctx.options, 'ItemId');

                return itemId !== undefined && itemId.length > 0
                    ? Object.freeze({ itemId, type: 'DisplayContentRequested' })
                    : null;
            }
        ],
        ['Identify', createTimedLegacyHandler('IdentifyRequested')],
        ['InstantMix', createFirstItemLegacyHandler('InstantMixRequested')],
        [
            'JumpToQueueIndex',
            createIndexedLegacyHandler('JumpToQueueIndexRequested')
        ],
        ['NextChapter', createTimedLegacyHandler('NextChapterRequested')],
        [
            'NextTrack',
            createStaticLegacyHandler(
                Object.freeze({ type: 'NextTrackRequested' })
            )
        ],
        [
            'Pause',
            createStaticLegacyHandler(Object.freeze({ type: 'PauseRequested' }))
        ],
        ['PlayLast', createPlayHandler('PlayLast')],
        ['PlayNext', createPlayHandler('PlayNext')],
        ['PlayNow', createPlayHandler('PlayNow')],
        [
            'PlayPause',
            createStaticLegacyHandler(
                Object.freeze({ type: 'PlayPauseRequested' })
            )
        ],
        [
            'PreviousChapter',
            createTimedLegacyHandler('PreviousChapterRequested')
        ],
        [
            'PreviousTrack',
            createStaticLegacyHandler(
                Object.freeze({ type: 'PreviousTrackRequested' })
            )
        ],
        [
            'RemoveFromQueue',
            createIndexedLegacyHandler('RemoveQueueItemRequested')
        ],
        [
            'ReorderQueue',
            (ctx): ReceiverEvent | null => {
                const fromIndex = readNumber(ctx.options, 'fromIndex');
                const toIndex = readNumber(ctx.options, 'toIndex');

                return fromIndex !== undefined && toIndex !== undefined
                    ? Object.freeze({
                          fromIndex,
                          toIndex,
                          type: 'ReorderQueueItemRequested'
                      })
                    : null;
            }
        ],
        [
            'Seek',
            (ctx): ReceiverEvent => {
                const position = readNumber(ctx.options, 'position') ?? 0;

                return Object.freeze({
                    currentMediaTimeSec: ctx.currentMediaTimeSec,
                    positionTicks: secondsToTicks(position),
                    type: 'SeekRequested'
                });
            }
        ],
        [
            'SetAudioStreamIndex',
            (ctx): ReceiverEvent | null => {
                const index = readNumber(ctx.options, 'index');

                return index !== undefined
                    ? Object.freeze({
                          currentMediaTimeSec: ctx.currentMediaTimeSec,
                          index,
                          type: 'SetAudioStreamIndexRequested'
                      })
                    : null;
            }
        ],
        [
            'SetMediaSourceId',
            (ctx): ReceiverEvent | null => {
                const mediaSourceId = readString(ctx.options, 'mediaSourceId');

                return mediaSourceId !== undefined && mediaSourceId.length > 0
                    ? Object.freeze({
                          currentMediaTimeSec: ctx.currentMediaTimeSec,
                          mediaSourceId,
                          type: 'SetMediaSourceIdRequested'
                      })
                    : null;
            }
        ],
        [
            'SetPlaybackRate',
            (ctx): ReceiverEvent | null => {
                const playbackRate =
                    readNumber(ctx.options, 'rate') ??
                    readNumber(ctx.options, 'playbackRate');

                return playbackRate !== undefined && playbackRate > 0
                    ? Object.freeze({
                          playbackRate,
                          type: 'SetPlaybackRateRequested'
                      })
                    : null;
            }
        ],
        [
            'SetRepeatMode',
            (ctx): ReceiverEvent =>
                Object.freeze({
                    currentMediaTimeSec: ctx.currentMediaTimeSec,
                    repeatMode: parseRepeatMode(ctx.options['RepeatMode']),
                    type: 'SetRepeatModeRequested'
                })
        ],
        [
            'SetSubtitleStreamIndex',
            (ctx): ReceiverEvent =>
                Object.freeze({
                    currentMediaTimeSec: ctx.currentMediaTimeSec,
                    index: readNumber(ctx.options, 'index') ?? null,
                    type: 'SetSubtitleStreamIndexRequested'
                })
        ],
        ['Shuffle', createFirstItemLegacyHandler('ShuffleRequested')],
        [
            'ShuffleQueue',
            createStaticLegacyHandler(
                Object.freeze({ type: 'ShuffleQueueRequested' })
            )
        ],
        ['SkipSegment', createTimedLegacyHandler('SkipActiveSegmentRequested')],
        [
            'Stop',
            createStaticLegacyHandler(
                Object.freeze({ fromNativeCaf: false, type: 'StopRequested' })
            )
        ],
        [
            'ToggleStats',
            createStaticLegacyHandler(
                Object.freeze({ type: 'ToggleStatsRequested' })
            )
        ],
        [
            'Unpause',
            createStaticLegacyHandler(
                Object.freeze({ type: 'UnpauseRequested' })
            )
        ]
    ]);

const TINKERNORTH_COMMAND_HANDLERS: ReadonlyMap<
    string,
    TinkerNorthCommandHandler
> = new Map<string, TinkerNorthCommandHandler>([
    [
        'JumpToQueueIndex',
        createIndexedTinkerNorthHandler(
            'JumpToQueueIndex',
            'JumpToQueueIndexRequested'
        )
    ],
    ['NextChapter', createTimedTinkerNorthHandler('NextChapterRequested')],
    [
        'PreviewPreferences',
        (ctx): LegacyTranslationResult => {
            if (!isRecord(ctx.rawOptions)) {
                return errorResult(
                    'PreviewPreferences requires an options object'
                );
            }

            return singleEventResult(
                Object.freeze({
                    patch: sanitizePreferencePatch(ctx.rawOptions),
                    type: 'PreviewPreferencesRequested'
                })
            );
        }
    ],
    [
        'PreviousChapter',
        createTimedTinkerNorthHandler('PreviousChapterRequested')
    ],
    [
        'ReloadPreferences',
        (): LegacyTranslationResult =>
            singleEventResult(
                Object.freeze({ type: 'ReloadPreferencesRequested' })
            )
    ],
    [
        'RemoveFromQueue',
        createIndexedTinkerNorthHandler(
            'RemoveFromQueue',
            'RemoveQueueItemRequested'
        )
    ],
    [
        'ReorderQueue',
        (ctx): LegacyTranslationResult => {
            const fromIndex = readNumber(ctx.params, 'fromIndex');
            const toIndex = readNumber(ctx.params, 'toIndex');

            if (fromIndex === undefined || toIndex === undefined) {
                return errorResult(
                    'ReorderQueue requires numeric fromIndex and toIndex'
                );
            }

            return singleEventResult(
                Object.freeze({
                    fromIndex,
                    toIndex,
                    type: 'ReorderQueueItemRequested'
                })
            );
        }
    ],
    [
        'SetMediaSourceId',
        (ctx): LegacyTranslationResult => {
            const mediaSourceId = readString(ctx.params, 'mediaSourceId');

            if (mediaSourceId === undefined || mediaSourceId.length === 0) {
                return errorResult(
                    'SetMediaSourceId requires a mediaSourceId string'
                );
            }

            return singleEventResult(
                Object.freeze({
                    currentMediaTimeSec: ctx.currentMediaTimeSec,
                    mediaSourceId,
                    type: 'SetMediaSourceIdRequested'
                })
            );
        }
    ],
    [
        'SetPlaybackRate',
        (ctx): LegacyTranslationResult => {
            const playbackRate =
                readNumber(ctx.params, 'rate') ??
                readNumber(ctx.params, 'playbackRate');

            if (playbackRate === undefined || playbackRate <= 0) {
                return errorResult(
                    'SetPlaybackRate requires a positive numeric rate'
                );
            }

            return singleEventResult(
                Object.freeze({
                    playbackRate,
                    type: 'SetPlaybackRateRequested'
                })
            );
        }
    ],
    [
        'SetSleepTimer',
        (ctx): LegacyTranslationResult => {
            const rawMode = readString(ctx.params, 'mode');

            if (
                rawMode !== 'end_of_item' &&
                rawMode !== 'minutes' &&
                rawMode !== 'off'
            ) {
                return errorResult(
                    'SetSleepTimer requires a valid mode (off, minutes, or end_of_item)'
                );
            }

            const minutes = readNumber(ctx.params, 'minutes');

            return singleEventResult(
                Object.freeze({
                    ...(minutes !== undefined ? { minutes } : {}),
                    mode: rawMode,
                    type: 'SleepTimerRequested'
                })
            );
        }
    ],
    [
        'SetSubtitleOffset',
        (ctx): LegacyTranslationResult => {
            const deltaMs = parseFiniteNumber(ctx.params['deltaMs']);
            const offsetMs = parseFiniteNumber(ctx.params['offsetMs']);

            if (deltaMs === undefined && offsetMs === undefined) {
                return errorResult(
                    'SetSubtitleOffset requires a finite numeric offsetMs or deltaMs'
                );
            }

            return singleEventResult(
                Object.freeze({
                    ...(deltaMs !== undefined ? { deltaMs } : {}),
                    ...(offsetMs !== undefined ? { offsetMs } : {}),
                    type: 'SetSubtitleOffsetRequested'
                })
            );
        }
    ],
    [
        'ShuffleQueue',
        (): LegacyTranslationResult =>
            singleEventResult(Object.freeze({ type: 'ShuffleQueueRequested' }))
    ],
    [
        'SkipSegment',
        createTimedTinkerNorthHandler('SkipActiveSegmentRequested')
    ],
    [
        'ToggleStats',
        (): LegacyTranslationResult =>
            singleEventResult(Object.freeze({ type: 'ToggleStatsRequested' }))
    ],
    [
        'UpdatePreferences',
        (ctx): LegacyTranslationResult => {
            const preferences = ctx.record['preferences'];

            if (!isRecord(preferences)) {
                return errorResult(
                    'UpdatePreferences requires a preferences object'
                );
            }

            return singleEventResult(
                Object.freeze({
                    patch: toFrozenPreferenceRecord(
                        sanitizePreferencePatch(preferences)
                    ),
                    type: 'UpdatePreferencesRequested'
                })
            );
        }
    ]
]);

/**
 * Parse and validate an incoming legacy ConnectSDK payload (object or JSON string).
 * @param rawData - Incoming CAF custom message data.
 * @returns Frozen ParsedLegacyMessage or null if invalid.
 */
export function parseLegacyMessage(
    rawData: unknown
): ParsedLegacyMessage | null {
    const candidate = parseJsonObject(rawData);

    if (candidate === null) {
        return null;
    }

    const rawOptions = candidate['options'];
    const options: Readonly<Record<string, unknown>> = isRecord(rawOptions)
        ? Object.freeze({ ...rawOptions })
        : Object.freeze({});
    const rawReceiverName = candidate['receiverName'];
    const receiverName =
        typeof rawReceiverName === 'string' || rawReceiverName === null
            ? rawReceiverName
            : undefined;
    const accessToken = readString(candidate, 'accessToken');
    const command = readString(candidate, 'command');
    const locale = readString(candidate, 'locale');
    const maxBitrate = readNumber(candidate, 'maxBitrate');
    const serverAddress = readString(candidate, 'serverAddress');
    const subtitleAppearance = parseSubtitleAppearance(
        candidate['subtitleAppearance']
    );

    return Object.freeze({
        ...(accessToken !== undefined ? { accessToken } : {}),
        ...(command !== undefined ? { command } : {}),
        ...(locale !== undefined ? { locale } : {}),
        ...(maxBitrate !== undefined ? { maxBitrate } : {}),
        options,
        ...(receiverName !== undefined ? { receiverName } : {}),
        ...(serverAddress !== undefined ? { serverAddress } : {}),
        ...(subtitleAppearance !== undefined ? { subtitleAppearance } : {})
    });
}

/**
 * Translate a validated legacy ConnectSDK message into typed domain ReceiverEvents.
 * @param parsed - Parsed legacy message.
 * @param fallbackDeviceId - Fallback device identifier when receiverName is absent.
 * @param clientVersion - Receiver semantic version string.
 * @param currentMediaTimeSec - Current player time in seconds.
 * @returns Validation error message or ordered ReceiverEvent list.
 */
export function translateLegacyMessage(
    parsed: ParsedLegacyMessage,
    fallbackDeviceId: string,
    clientVersion: string,
    currentMediaTimeSec: number
): LegacyTranslationResult {
    if (
        parsed.command === undefined ||
        parsed.command.length === 0 ||
        parsed.serverAddress === undefined ||
        parsed.serverAddress.length === 0 ||
        parsed.accessToken === undefined ||
        parsed.accessToken.length === 0
    ) {
        return errorResult(
            'Missing one or more required params - command,options,userId,accessToken,serverAddress'
        );
    }

    if (!classifyServerAddress(parsed.serverAddress).isValid) {
        return errorResult('Invalid serverAddress protocol');
    }

    const identity = resolveDeviceIdentity(
        parsed.receiverName,
        fallbackDeviceId
    );
    const auth: JellyfinAuthContext = Object.freeze({
        accessToken: parsed.accessToken,
        clientVersion,
        deviceId: identity.deviceId,
        deviceName: identity.deviceName,
        serverAddress: parsed.serverAddress
    });
    const events: ReceiverEvent[] = [
        Object.freeze({
            auth,
            ...(parsed.locale !== undefined ? { locale: parsed.locale } : {}),
            ...(parsed.maxBitrate !== undefined
                ? { maxBitrate: parsed.maxBitrate }
                : {}),
            ...(parsed.subtitleAppearance !== undefined
                ? { subtitleAppearance: parsed.subtitleAppearance }
                : {}),
            type: 'Authenticate'
        })
    ];

    if (SENDER_MANAGED_COMMANDS.has(parsed.command)) {
        return Object.freeze({ events: Object.freeze(events), kind: 'events' });
    }

    const handler = LEGACY_COMMAND_HANDLERS.get(parsed.command);

    if (handler !== undefined) {
        const nextEvent = handler({
            currentMediaTimeSec,
            options: parsed.options
        });

        if (nextEvent !== null) {
            events.push(nextEvent);
        }
    } else {
        events.push(
            Object.freeze({
                command: parsed.command,
                type: 'UnsupportedCommand'
            })
        );
    }

    return Object.freeze({ events: Object.freeze(events), kind: 'events' });
}

/**
 * Translate a TinkerNorth custom namespace message into typed domain ReceiverEvents.
 * @param raw - Incoming CAF custom message payload (object or JSON string).
 * @param currentMediaTimeSec - Current player time in seconds.
 * @returns Validation error or ordered ReceiverEvent list.
 */
export function translateTinkerNorthMessage(
    raw: unknown,
    currentMediaTimeSec: number
): LegacyTranslationResult {
    const record = parseJsonObject(raw);

    if (record === null) {
        return errorResult('Invalid TinkerNorth message payload');
    }

    const command = readString(record, 'command');

    if (command === undefined || command.length === 0) {
        return errorResult('Missing TinkerNorth command');
    }

    const handler = TINKERNORTH_COMMAND_HANDLERS.get(command);

    if (handler === undefined) {
        return errorResult(`Unsupported TinkerNorth command: ${command}`);
    }

    const rawOptions = record['options'];
    const params = isRecord(rawOptions) ? rawOptions : record;

    return handler({
        currentMediaTimeSec,
        params,
        rawOptions,
        record
    });
}
