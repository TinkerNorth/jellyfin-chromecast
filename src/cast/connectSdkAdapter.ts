import { secondsToTicks } from '../domain/mediaSource';
import { classifyServerAddress } from '../domain/networkDiagnostics';
import {
    parseDeviceProfiles,
    type ReceiverPreferences
} from '../domain/preferences';
import type { PlayOptions, ReceiverEvent } from '../domain/state';
import type { SubtitleAppearance } from '../domain/subtitles';
import {
    resolveDeviceIdentity,
    type JellyfinAuthContext
} from '../jellyfin/client';
import type { JellyfinItem, RepeatMode } from '../jellyfin/types';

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

const SENDER_MANAGED_COMMANDS = new Set([
    'Mute',
    'SetVolume',
    'ToggleMute',
    'Unmute',
    'VolumeDown',
    'VolumeUp'
]);

/**
 * Check whether an unknown value is a non-null plain object record.
 * @param value - Candidate value.
 * @returns Type guard for Record<string, unknown>.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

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
    const value = record[key];

    return typeof value === 'number' && Number.isFinite(value)
        ? value
        : undefined;
}

/**
 * Safely read a finite numeric field (number or trimmed numeric string) from an unknown record.
 * @param record - Object record.
 * @param key - Property name.
 * @returns Finite number or undefined.
 */
function readFiniteNumeric(
    record: Readonly<Record<string, unknown>>,
    key: string
): number | undefined {
    const value = record[key];

    if (typeof value === 'number') {
        return Number.isFinite(value) ? value : undefined;
    }

    if (typeof value !== 'string' || value.trim() === '') {
        return undefined;
    }

    const parsed = Number(value);

    return Number.isFinite(parsed) ? parsed : undefined;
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

    return Object.freeze({
        dropShadow: readString(value, 'dropShadow'),
        fontSize: readString(value, 'fontSize'),
        textBackground: readString(value, 'textBackground'),
        textColor: readString(value, 'textColor'),
        verticalPosition: readNumber(value, 'verticalPosition')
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

    return Object.freeze({
        audioStreamIndex: readNumber(options, 'audioStreamIndex'),
        items: Object.freeze(items),
        liveStreamId: readString(options, 'liveStreamId'),
        mediaSourceId: readString(options, 'mediaSourceId'),
        startIndex: readNumber(options, 'startIndex'),
        startPositionTicks: readNumber(options, 'startPositionTicks'),
        subtitleStreamIndex: readNumber(options, 'subtitleStreamIndex')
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
 * Parse and validate an incoming legacy ConnectSDK payload (object or JSON string).
 * @param rawData - Incoming CAF custom message data.
 * @returns Frozen ParsedLegacyMessage or null if invalid.
 */
export function parseLegacyMessage(
    rawData: unknown
): ParsedLegacyMessage | null {
    const candidate = parseJsonObject(rawData);

    if (!candidate) {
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

    return Object.freeze({
        accessToken: readString(candidate, 'accessToken'),
        command: readString(candidate, 'command'),
        locale: readString(candidate, 'locale'),
        maxBitrate: readNumber(candidate, 'maxBitrate'),
        options,
        receiverName,
        serverAddress: readString(candidate, 'serverAddress'),
        subtitleAppearance: parseSubtitleAppearance(
            candidate['subtitleAppearance']
        )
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
    if (!parsed.command || !parsed.serverAddress || !parsed.accessToken) {
        return Object.freeze({
            error: 'Missing one or more required params - command,options,userId,accessToken,serverAddress',
            kind: 'error'
        });
    }

    if (!classifyServerAddress(parsed.serverAddress).isValid) {
        return Object.freeze({
            error: 'Invalid serverAddress protocol',
            kind: 'error'
        });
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
            locale: parsed.locale,
            maxBitrate: parsed.maxBitrate,
            subtitleAppearance: parsed.subtitleAppearance,
            type: 'Authenticate'
        })
    ];

    if (SENDER_MANAGED_COMMANDS.has(parsed.command)) {
        return Object.freeze({ events: Object.freeze(events), kind: 'events' });
    }

    switch (parsed.command) {
        case 'PlayNow':
        case 'PlayNext':
        case 'PlayLast':
            events.push(
                Object.freeze({
                    mode: parsed.command,
                    options: parsePlayOptions(parsed.options),
                    type: 'PlayRequested'
                })
            );
            break;
        case 'Shuffle': {
            const options = parsePlayOptions(parsed.options);

            if (options.items[0]) {
                events.push(
                    Object.freeze({
                        item: options.items[0],
                        options,
                        type: 'ShuffleRequested'
                    })
                );
            }

            break;
        }
        case 'InstantMix': {
            const options = parsePlayOptions(parsed.options);

            if (options.items[0]) {
                events.push(
                    Object.freeze({
                        item: options.items[0],
                        options,
                        type: 'InstantMixRequested'
                    })
                );
            }

            break;
        }
        case 'DisplayContent': {
            const itemId = readString(parsed.options, 'ItemId');

            if (itemId) {
                events.push(
                    Object.freeze({
                        itemId,
                        type: 'DisplayContentRequested'
                    })
                );
            }

            break;
        }
        case 'NextTrack':
            events.push(Object.freeze({ type: 'NextTrackRequested' }));
            break;
        case 'PreviousTrack':
            events.push(Object.freeze({ type: 'PreviousTrackRequested' }));
            break;
        case 'NextChapter':
            events.push(
                Object.freeze({
                    currentMediaTimeSec,
                    type: 'NextChapterRequested'
                })
            );
            break;
        case 'PreviousChapter':
            events.push(
                Object.freeze({
                    currentMediaTimeSec,
                    type: 'PreviousChapterRequested'
                })
            );
            break;
        case 'RemoveFromQueue': {
            const index = readNumber(parsed.options, 'index');

            if (index !== undefined) {
                events.push(
                    Object.freeze({
                        index,
                        type: 'RemoveQueueItemRequested'
                    })
                );
            }

            break;
        }
        case 'ReorderQueue': {
            const fromIndex = readNumber(parsed.options, 'fromIndex');
            const toIndex = readNumber(parsed.options, 'toIndex');

            if (fromIndex !== undefined && toIndex !== undefined) {
                events.push(
                    Object.freeze({
                        fromIndex,
                        toIndex,
                        type: 'ReorderQueueItemRequested'
                    })
                );
            }

            break;
        }
        case 'JumpToQueueIndex': {
            const index = readNumber(parsed.options, 'index');

            if (index !== undefined) {
                events.push(
                    Object.freeze({
                        index,
                        type: 'JumpToQueueIndexRequested'
                    })
                );
            }

            break;
        }
        case 'ShuffleQueue':
            events.push(Object.freeze({ type: 'ShuffleQueueRequested' }));
            break;
        case 'SetPlaybackRate': {
            const playbackRate =
                readNumber(parsed.options, 'rate') ??
                readNumber(parsed.options, 'playbackRate');

            if (playbackRate !== undefined && playbackRate > 0) {
                events.push(
                    Object.freeze({
                        playbackRate,
                        type: 'SetPlaybackRateRequested'
                    })
                );
            }

            break;
        }
        case 'SetMediaSourceId': {
            const mediaSourceId = readString(parsed.options, 'mediaSourceId');

            if (mediaSourceId) {
                events.push(
                    Object.freeze({
                        currentMediaTimeSec,
                        mediaSourceId,
                        type: 'SetMediaSourceIdRequested'
                    })
                );
            }

            break;
        }
        case 'SetAudioStreamIndex': {
            const index = readNumber(parsed.options, 'index');

            if (index !== undefined) {
                events.push(
                    Object.freeze({
                        currentMediaTimeSec,
                        index,
                        type: 'SetAudioStreamIndexRequested'
                    })
                );
            }

            break;
        }
        case 'SetSubtitleStreamIndex': {
            const rawIndex = parsed.options['index'];
            const index =
                typeof rawIndex === 'number' && Number.isFinite(rawIndex)
                    ? rawIndex
                    : null;

            events.push(
                Object.freeze({
                    currentMediaTimeSec,
                    index,
                    type: 'SetSubtitleStreamIndexRequested'
                })
            );
            break;
        }
        case 'Seek': {
            const position = readNumber(parsed.options, 'position') ?? 0;

            events.push(
                Object.freeze({
                    currentMediaTimeSec,
                    positionTicks: secondsToTicks(position),
                    type: 'SeekRequested'
                })
            );
            break;
        }
        case 'Stop':
            events.push(
                Object.freeze({
                    fromNativeCaf: false,
                    type: 'StopRequested'
                })
            );
            break;
        case 'PlayPause':
            events.push(Object.freeze({ type: 'PlayPauseRequested' }));
            break;
        case 'Pause':
            events.push(Object.freeze({ type: 'PauseRequested' }));
            break;
        case 'Unpause':
            events.push(Object.freeze({ type: 'UnpauseRequested' }));
            break;
        case 'SetRepeatMode':
            events.push(
                Object.freeze({
                    currentMediaTimeSec,
                    repeatMode: parseRepeatMode(parsed.options['RepeatMode']),
                    type: 'SetRepeatModeRequested'
                })
            );
            break;
        case 'Identify':
            events.push(
                Object.freeze({
                    currentMediaTimeSec,
                    type: 'IdentifyRequested'
                })
            );
            break;
        case 'SkipSegment':
            events.push(
                Object.freeze({
                    currentMediaTimeSec,
                    type: 'SkipActiveSegmentRequested'
                })
            );
            break;
        case 'ToggleStats':
            events.push(Object.freeze({ type: 'ToggleStatsRequested' }));
            break;
        default:
            events.push(
                Object.freeze({
                    command: parsed.command,
                    type: 'UnsupportedCommand'
                })
            );
            break;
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

    if (!record) {
        return Object.freeze({
            error: 'Invalid TinkerNorth message payload',
            kind: 'error'
        });
    }

    const command = readString(record, 'command');
    const rawOptions = record['options'];
    const params = isRecord(rawOptions) ? rawOptions : record;

    switch (command) {
        case 'UpdatePreferences': {
            const preferences = record['preferences'];

            if (!isRecord(preferences)) {
                return Object.freeze({
                    error: 'UpdatePreferences requires a preferences object',
                    kind: 'error'
                });
            }

            return Object.freeze({
                events: Object.freeze([
                    Object.freeze({
                        patch: Object.freeze({ ...preferences }),
                        type: 'UpdatePreferencesRequested'
                    })
                ]),
                kind: 'events'
            });
        }
        case 'SkipSegment':
            return Object.freeze({
                events: Object.freeze([
                    Object.freeze({
                        currentMediaTimeSec,
                        type: 'SkipActiveSegmentRequested'
                    })
                ]),
                kind: 'events'
            });
        case 'ToggleStats':
            return Object.freeze({
                events: Object.freeze([
                    Object.freeze({ type: 'ToggleStatsRequested' })
                ]),
                kind: 'events'
            });
        case 'SetPlaybackRate': {
            const playbackRate =
                readNumber(params, 'rate') ??
                readNumber(params, 'playbackRate');

            if (playbackRate === undefined || playbackRate <= 0) {
                return Object.freeze({
                    error: 'SetPlaybackRate requires a positive numeric rate',
                    kind: 'error'
                });
            }

            return Object.freeze({
                events: Object.freeze([
                    Object.freeze({
                        playbackRate,
                        type: 'SetPlaybackRateRequested'
                    })
                ]),
                kind: 'events'
            });
        }
        case 'NextChapter':
            return Object.freeze({
                events: Object.freeze([
                    Object.freeze({
                        currentMediaTimeSec,
                        type: 'NextChapterRequested'
                    })
                ]),
                kind: 'events'
            });
        case 'PreviousChapter':
            return Object.freeze({
                events: Object.freeze([
                    Object.freeze({
                        currentMediaTimeSec,
                        type: 'PreviousChapterRequested'
                    })
                ]),
                kind: 'events'
            });
        case 'SetMediaSourceId': {
            const mediaSourceId = readString(params, 'mediaSourceId');

            if (!mediaSourceId) {
                return Object.freeze({
                    error: 'SetMediaSourceId requires a mediaSourceId string',
                    kind: 'error'
                });
            }

            return Object.freeze({
                events: Object.freeze([
                    Object.freeze({
                        currentMediaTimeSec,
                        mediaSourceId,
                        type: 'SetMediaSourceIdRequested'
                    })
                ]),
                kind: 'events'
            });
        }
        case 'RemoveFromQueue': {
            const index = readNumber(params, 'index');

            if (index === undefined) {
                return Object.freeze({
                    error: 'RemoveFromQueue requires a numeric index',
                    kind: 'error'
                });
            }

            return Object.freeze({
                events: Object.freeze([
                    Object.freeze({
                        index,
                        type: 'RemoveQueueItemRequested'
                    })
                ]),
                kind: 'events'
            });
        }
        case 'ReorderQueue': {
            const fromIndex = readNumber(params, 'fromIndex');
            const toIndex = readNumber(params, 'toIndex');

            if (fromIndex === undefined || toIndex === undefined) {
                return Object.freeze({
                    error: 'ReorderQueue requires numeric fromIndex and toIndex',
                    kind: 'error'
                });
            }

            return Object.freeze({
                events: Object.freeze([
                    Object.freeze({
                        fromIndex,
                        toIndex,
                        type: 'ReorderQueueItemRequested'
                    })
                ]),
                kind: 'events'
            });
        }
        case 'JumpToQueueIndex': {
            const index = readNumber(params, 'index');

            if (index === undefined) {
                return Object.freeze({
                    error: 'JumpToQueueIndex requires a numeric index',
                    kind: 'error'
                });
            }

            return Object.freeze({
                events: Object.freeze([
                    Object.freeze({
                        index,
                        type: 'JumpToQueueIndexRequested'
                    })
                ]),
                kind: 'events'
            });
        }
        case 'ShuffleQueue':
            return Object.freeze({
                events: Object.freeze([
                    Object.freeze({ type: 'ShuffleQueueRequested' })
                ]),
                kind: 'events'
            });
        case 'SetSleepTimer': {
            const rawMode = readString(params, 'mode');

            if (
                rawMode !== 'end_of_item' &&
                rawMode !== 'minutes' &&
                rawMode !== 'off'
            ) {
                return Object.freeze({
                    error: 'SetSleepTimer requires a valid mode (off, minutes, or end_of_item)',
                    kind: 'error'
                });
            }

            const minutes = readNumber(params, 'minutes');

            return Object.freeze({
                events: Object.freeze([
                    Object.freeze({
                        ...(minutes !== undefined ? { minutes } : {}),
                        mode: rawMode,
                        type: 'SleepTimerRequested'
                    })
                ]),
                kind: 'events'
            });
        }
        case 'SetSubtitleOffset': {
            const deltaMs = readFiniteNumeric(params, 'deltaMs');
            const offsetMs = readFiniteNumeric(params, 'offsetMs');

            if (deltaMs === undefined && offsetMs === undefined) {
                return Object.freeze({
                    error: 'SetSubtitleOffset requires a finite numeric offsetMs or deltaMs',
                    kind: 'error'
                });
            }

            return Object.freeze({
                events: Object.freeze([
                    Object.freeze({
                        ...(deltaMs !== undefined ? { deltaMs } : {}),
                        ...(offsetMs !== undefined ? { offsetMs } : {}),
                        type: 'SetSubtitleOffsetRequested'
                    })
                ]),
                kind: 'events'
            });
        }
        case 'ReloadPreferences':
            return Object.freeze({
                events: Object.freeze([
                    Object.freeze({ type: 'ReloadPreferencesRequested' })
                ]),
                kind: 'events'
            });
        case 'PreviewPreferences': {
            if (!isRecord(rawOptions)) {
                return Object.freeze({
                    error: 'PreviewPreferences requires an options object',
                    kind: 'error'
                });
            }

            const patch: Partial<ReceiverPreferences> =
                parseDeviceProfiles({ preview: rawOptions })['preview'] ??
                Object.freeze({});

            return Object.freeze({
                events: Object.freeze([
                    Object.freeze({
                        patch,
                        type: 'PreviewPreferencesRequested'
                    })
                ]),
                kind: 'events'
            });
        }
        default:
            return Object.freeze({
                error: command
                    ? `Unsupported TinkerNorth command: ${command}`
                    : 'Missing TinkerNorth command',
                kind: 'error'
            });
    }
}
