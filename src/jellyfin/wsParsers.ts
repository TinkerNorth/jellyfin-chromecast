import { isRecord, readFiniteNumber, readOwnProperty } from '../domain/guards';
import type {
    GeneralCommandData,
    JellyfinPlaystateCommand,
    PlayCommandType,
    PlayRequestData,
    PlaystateRequestData,
    SyncPlayCommandData,
    SyncPlayCommandType,
    SyncPlayGroupUpdateData
} from '../domain/jellyfinTypes';

const PLAYSTATE_COMMANDS: ReadonlySet<JellyfinPlaystateCommand> = new Set([
    'FastForward',
    'NextTrack',
    'Pause',
    'PlayPause',
    'PreviousTrack',
    'Rewind',
    'Seek',
    'Stop',
    'Unpause'
]);

const PLAY_COMMANDS: ReadonlySet<PlayCommandType> = new Set([
    'PlayInstantMix',
    'PlayLast',
    'PlayNext',
    'PlayNow',
    'PlayShuffle'
]);

const SYNC_PLAY_COMMANDS: ReadonlySet<SyncPlayCommandType> = new Set([
    'Pause',
    'Seek',
    'Stop',
    'Unpause'
]);

/**
 * Match a raw value against a typed string union allowlist.
 * @param value - Unknown candidate value.
 * @param allowed - Set of valid string union members.
 * @returns Matched union member, or undefined.
 */
function matchCommandEnum<T extends string>(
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
 * Read a nullable string property (string or explicit null) from a record.
 * @param record - Plain object record.
 * @param key - Property key to read.
 * @returns String, null, or undefined when absent/invalid.
 */
function readNullableString(
    record: Readonly<Record<string, unknown>>,
    key: string
): string | null | undefined {
    const value = readOwnProperty(record, key);

    return typeof value === 'string' || value === null ? value : undefined;
}

/**
 * Read a nullable finite number property (finite number or explicit null) from a record.
 * @param record - Plain object record.
 * @param key - Property key to read.
 * @returns Finite number, null, or undefined when absent/invalid.
 */
function readNullableNumber(
    record: Readonly<Record<string, unknown>>,
    key: string
): number | null | undefined {
    const value = readOwnProperty(record, key);

    if (value === null) {
        return null;
    }

    return readFiniteNumber(value);
}

/**
 * Read a string-only property from a record.
 * @param record - Plain object record.
 * @param key - Property key to read.
 * @returns String value or undefined.
 */
function readStrictString(
    record: Readonly<Record<string, unknown>>,
    key: string
): string | undefined {
    const value = readOwnProperty(record, key);

    return typeof value === 'string' ? value : undefined;
}

/**
 * Validate and normalize an incoming Jellyfin Playstate WebSocket payload.
 * @param raw - Validated plain object from message.Data.
 * @returns Frozen PlaystateRequestData.
 */
export function parsePlaystateRequestData(
    raw: Readonly<Record<string, unknown>>
): PlaystateRequestData {
    const command = matchCommandEnum(
        readOwnProperty(raw, 'Command'),
        PLAYSTATE_COMMANDS
    );
    const controllingUserId = readNullableString(raw, 'ControllingUserId');
    const seekPositionTicks = readNullableNumber(raw, 'SeekPositionTicks');

    return Object.freeze({
        ...(command !== undefined ? { Command: command } : {}),
        ...(controllingUserId !== undefined
            ? { ControllingUserId: controllingUserId }
            : {}),
        ...(seekPositionTicks !== undefined
            ? { SeekPositionTicks: seekPositionTicks }
            : {})
    });
}

/**
 * Validate and normalize an incoming Jellyfin Play WebSocket payload.
 * @param raw - Validated plain object from message.Data.
 * @returns Frozen PlayRequestData.
 */
export function parsePlayRequestData(
    raw: Readonly<Record<string, unknown>>
): PlayRequestData {
    const audioStreamIndex = readNullableNumber(raw, 'AudioStreamIndex');
    const rawItemIds = readOwnProperty(raw, 'ItemIds');
    const itemIds: readonly string[] | null | undefined =
        rawItemIds === null
            ? null
            : Array.isArray(rawItemIds)
              ? Object.freeze(
                    rawItemIds.filter(
                        (entry): entry is string => typeof entry === 'string'
                    )
                )
              : undefined;
    const mediaSourceId = readNullableString(raw, 'MediaSourceId');
    const playCommand = matchCommandEnum(
        readOwnProperty(raw, 'PlayCommand'),
        PLAY_COMMANDS
    );
    const startIndex = readNullableNumber(raw, 'StartIndex');
    const startPositionTicks = readNullableNumber(raw, 'StartPositionTicks');
    const subtitleStreamIndex = readNullableNumber(raw, 'SubtitleStreamIndex');

    return Object.freeze({
        ...(audioStreamIndex !== undefined
            ? { AudioStreamIndex: audioStreamIndex }
            : {}),
        ...(itemIds !== undefined ? { ItemIds: itemIds } : {}),
        ...(mediaSourceId !== undefined
            ? { MediaSourceId: mediaSourceId }
            : {}),
        ...(playCommand !== undefined ? { PlayCommand: playCommand } : {}),
        ...(startIndex !== undefined ? { StartIndex: startIndex } : {}),
        ...(startPositionTicks !== undefined
            ? { StartPositionTicks: startPositionTicks }
            : {}),
        ...(subtitleStreamIndex !== undefined
            ? { SubtitleStreamIndex: subtitleStreamIndex }
            : {})
    });
}

/**
 * Validate and normalize an incoming Jellyfin GeneralCommand WebSocket payload.
 * @param raw - Validated plain object from message.Data.
 * @returns Frozen GeneralCommandData.
 */
export function parseGeneralCommandData(
    raw: Readonly<Record<string, unknown>>
): GeneralCommandData {
    const rawArgs = readOwnProperty(raw, 'Arguments');
    let parsedArgs: Readonly<Record<string, string>> | undefined;

    if (isRecord(rawArgs)) {
        const filtered: Record<string, string> = {};

        for (const [key, value] of Object.entries(rawArgs)) {
            if (typeof value === 'string') {
                filtered[key] = value;
            } else if (typeof value === 'number' && Number.isFinite(value)) {
                filtered[key] = String(value);
            }
        }

        parsedArgs = Object.freeze(filtered);
    }

    const controllingUserId = readNullableString(raw, 'ControllingUserId');
    const name = readStrictString(raw, 'Name');

    return Object.freeze({
        ...(parsedArgs !== undefined ? { Arguments: parsedArgs } : {}),
        ...(controllingUserId !== undefined
            ? { ControllingUserId: controllingUserId }
            : {}),
        ...(name !== undefined ? { Name: name } : {})
    });
}

/**
 * Validate and normalize an incoming Jellyfin SyncPlayCommand WebSocket payload.
 * @param raw - Validated plain object from message.Data.
 * @returns Frozen SyncPlayCommandData.
 */
export function parseSyncPlayCommandData(
    raw: Readonly<Record<string, unknown>>
): SyncPlayCommandData {
    const command = matchCommandEnum(
        readOwnProperty(raw, 'Command'),
        SYNC_PLAY_COMMANDS
    );
    const emittedAt = readStrictString(raw, 'EmittedAt');
    const groupId = readStrictString(raw, 'GroupId');
    const playlistItemId = readStrictString(raw, 'PlaylistItemId');
    const positionTicks = readNullableNumber(raw, 'PositionTicks');
    const when = readStrictString(raw, 'When');

    return Object.freeze({
        ...(command !== undefined ? { Command: command } : {}),
        ...(emittedAt !== undefined ? { EmittedAt: emittedAt } : {}),
        ...(groupId !== undefined ? { GroupId: groupId } : {}),
        ...(playlistItemId !== undefined
            ? { PlaylistItemId: playlistItemId }
            : {}),
        ...(positionTicks !== undefined
            ? { PositionTicks: positionTicks }
            : {}),
        ...(when !== undefined ? { When: when } : {})
    });
}

/**
 * Validate and normalize an incoming Jellyfin SyncPlayGroupUpdate WebSocket payload.
 * @param raw - Validated plain object from message.Data.
 * @returns Frozen SyncPlayGroupUpdateData.
 */
export function parseSyncPlayGroupUpdateData(
    raw: Readonly<Record<string, unknown>>
): SyncPlayGroupUpdateData {
    const hasData = Object.prototype.hasOwnProperty.call(raw, 'Data');
    const dataValue = hasData ? raw['Data'] : undefined;
    const groupId = readStrictString(raw, 'GroupId');
    const type = readStrictString(raw, 'Type');

    return Object.freeze({
        ...(dataValue !== undefined ? { Data: dataValue } : {}),
        ...(groupId !== undefined ? { GroupId: groupId } : {}),
        ...(type !== undefined ? { Type: type } : {})
    });
}
