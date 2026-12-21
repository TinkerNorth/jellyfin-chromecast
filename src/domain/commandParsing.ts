import {
    isRecord,
    parseFiniteNumber,
    readNonEmptyString,
    readOwnProperty
} from './guards';
import type { RepeatMode } from './jellyfinTypes';
import {
    parseDeviceProfiles,
    parsePartialPreferences,
    type DeviceProfileMap,
    type ReceiverPreferences
} from './preferences';
import type { SleepTimerMode } from './state';

export interface ParsedSleepTimerCommand {
    readonly minutes?: number;
    readonly mode: SleepTimerMode | 'off';
}

export interface ParsedSubtitleOffsetCommand {
    readonly deltaMs?: number;
    readonly offsetMs?: number;
}

export type SanitizedPreferencesPatch = Readonly<
    Partial<ReceiverPreferences> & {
        readonly deviceProfiles?: DeviceProfileMap;
    }
>;

const VALID_REPEAT_MODES: ReadonlyMap<string, RepeatMode> = new Map<
    string,
    RepeatMode
>([
    ['RepeatAll', 'RepeatAll'],
    ['RepeatNone', 'RepeatNone'],
    ['RepeatOne', 'RepeatOne']
]);

/**
 * Parse a RepeatMode string from legacy Cast, TinkerNorth, or WebSocket payloads.
 * @param value - Unknown repeat-mode payload value.
 * @returns Valid RepeatMode, or null when unrecognized.
 */
export function parseRepeatModeValue(value: unknown): RepeatMode | null {
    if (typeof value !== 'string') {
        return null;
    }

    return VALID_REPEAT_MODES.get(value) ?? null;
}

/**
 * Parse a positive finite playback-rate value from numeric or string payloads.
 * @param value - Unknown playback-rate payload value.
 * @returns Positive finite playback rate, or null when invalid.
 */
export function parsePlaybackRateValue(value: unknown): number | null {
    const rate = parseFiniteNumber(value);

    if (rate === undefined || rate <= 0) {
        return null;
    }

    return rate;
}

/**
 * Parse a SetSleepTimer payload shared across Cast messages and WebSocket commands.
 * @param payload - Unknown record containing mode/minutes fields.
 * @returns Frozen parsed sleep-timer command, or null when invalid.
 */
export function parseSleepTimerPayload(
    payload: unknown
): ParsedSleepTimerCommand | null {
    if (!isRecord(payload)) {
        return null;
    }

    const rawMode =
        readNonEmptyString(readOwnProperty(payload, 'mode')) ??
        readNonEmptyString(readOwnProperty(payload, 'Mode'));
    const mode = rawMode?.trim().toLowerCase();

    if (mode === 'off' || mode === 'end_of_item') {
        return Object.freeze({ mode });
    }

    if (mode === 'minutes') {
        const minutes = parseFiniteNumber(
            readOwnProperty(payload, 'minutes') ??
                readOwnProperty(payload, 'Minutes')
        );

        if (minutes !== undefined && minutes > 0) {
            return Object.freeze({ minutes, mode: 'minutes' });
        }

        return null;
    }

    return null;
}

/**
 * Parse a SetSubtitleOffset payload (offsetMs or deltaMs) shared across Cast and WebSocket commands.
 * @param payload - Unknown record containing offsetMs/deltaMs fields.
 * @returns Frozen parsed subtitle-offset command, or null when neither field is finite.
 */
export function parseSubtitleOffsetPayload(
    payload: unknown
): ParsedSubtitleOffsetCommand | null {
    if (!isRecord(payload)) {
        return null;
    }

    const offsetMs = parseFiniteNumber(
        readOwnProperty(payload, 'offsetMs') ??
            readOwnProperty(payload, 'OffsetMs')
    );
    const deltaMs = parseFiniteNumber(
        readOwnProperty(payload, 'deltaMs') ??
            readOwnProperty(payload, 'DeltaMs')
    );

    if (offsetMs === undefined && deltaMs === undefined) {
        return null;
    }

    return Object.freeze({
        ...(deltaMs !== undefined ? { deltaMs } : {}),
        ...(offsetMs !== undefined ? { offsetMs } : {})
    });
}

/**
 * Sanitize a partial receiver preferences patch (including optional deviceProfiles).
 * @param raw - Unknown preferences patch record.
 * @returns Frozen validated partial preferences patch, or null when invalid.
 */
export function parseSanitizedPreferencesPatch(
    raw: unknown
): SanitizedPreferencesPatch | null {
    if (!isRecord(raw)) {
        return null;
    }

    const scalarPatch = parsePartialPreferences(raw);
    const rawProfiles = readOwnProperty(raw, 'deviceProfiles');

    if (rawProfiles === undefined) {
        return Object.freeze({ ...scalarPatch });
    }

    return Object.freeze({
        ...scalarPatch,
        deviceProfiles: parseDeviceProfiles(rawProfiles)
    });
}
