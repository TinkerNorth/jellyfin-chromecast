import { isRecord, readOwnProperty } from './guards';
import {
    AMBIENT_FEED_SOURCES,
    AMBIENT_ROTATION_SECS,
    BUFFER_PROFILES,
    CODEC_BADGE_DURATION_SECS,
    DEFAULT_RECEIVER_PREFERENCES,
    DEVICE_PROFILES_PREF_KEY,
    LOADER_STYLE_IDS,
    LYRICS_FONT_SIZES,
    MAX_DEVICE_PROFILE_ENTRIES_SCANNED,
    MAX_DEVICE_PROFILES,
    MAX_DEVICE_PROFILES_JSON_LENGTH,
    MAX_RESOLUTION_CAPS,
    PAUSE_HUD_STYLES,
    SUBTITLE_BG_OPACITIES,
    SUBTITLE_EDGE_PREFS,
    SUBTITLE_FONT_SIZE_PREFS,
    SUBTITLE_OVERRIDE_MODES,
    TV_THEME_IDS,
    UI_SCALE_IDS,
    UP_NEXT_WINDOW_SECS,
    type DeviceProfileMap,
    type ReceiverPreferences
} from './preferencesSchema';

export {
    AMBIENT_FEED_SOURCES,
    AMBIENT_ROTATION_SECS,
    BUFFER_PROFILES,
    CODEC_BADGE_DURATION_SECS,
    CURATED_ACCENT_PRESETS,
    DEFAULT_RECEIVER_PREFERENCES,
    DEVICE_PROFILES_PREF_KEY,
    LOADER_STYLE_IDS,
    LYRICS_FONT_SIZES,
    MAX_DEVICE_PROFILE_ENTRIES_SCANNED,
    MAX_DEVICE_PROFILES,
    MAX_DEVICE_PROFILES_JSON_LENGTH,
    MAX_RESOLUTION_CAPS,
    PAUSE_HUD_STYLES,
    RECEIVER_PREFERENCES_CLIENT,
    RECEIVER_PREFERENCES_ID,
    SUBTITLE_BG_OPACITIES,
    SUBTITLE_EDGE_PREFS,
    SUBTITLE_FONT_SIZE_PREFS,
    SUBTITLE_OVERRIDE_MODES,
    TV_THEME_IDS,
    UI_SCALE_IDS,
    UP_NEXT_WINDOW_SECS,
    type AmbientFeedSource,
    type BufferProfile,
    type CuratedAccentPreset,
    type DeviceProfileMap,
    type LoaderStyleId,
    type LyricsFontSize,
    type MaxResolutionCap,
    type PauseHudStyle,
    type ReceiverPreferences,
    type SubtitleEdgePref,
    type SubtitleFontSizePref,
    type SubtitleOverrideMode,
    type TvThemeId,
    type UiScaleId
} from './preferencesSchema';

const VALID_PAUSE_DIM_DELAYS: readonly number[] = Object.freeze([
    0, 60, 120, 300
]);
const VALID_PHOTO_SLIDESHOW_SECS: readonly number[] = Object.freeze([
    0, 5, 8, 12, 20
]);
const HEX_COLOR_RE = /^#[0-9A-F]{6}$/;
const MAX_DEVICE_KEY_LENGTH = 64;
const MIN_SUBTITLE_VERTICAL_OFFSET = -10;
const MAX_SUBTITLE_VERTICAL_OFFSET = 10;
const INVALID_PREF = Symbol('invalid-pref');
const EMPTY_DEVICE_PROFILES: DeviceProfileMap = Object.freeze({});
const BLOCKED_PROFILE_KEYS: ReadonlySet<string> = new Set([
    '__proto__',
    'constructor',
    'prototype'
]);

type ParsedValue<T> = T | typeof INVALID_PREF;

type MutablePartialPreferences = {
    -readonly [K in keyof ReceiverPreferences]?: ReceiverPreferences[K];
};

type BooleanPrefKey =
    | 'ambientClock24h'
    | 'ambientMinimalMode'
    | 'autoPlayNext'
    | 'autoSkipIntro'
    | 'autoSkipOutro'
    | 'autoSkipRecap'
    | 'disableDolbyVision'
    | 'disableHevc'
    | 'enableAssSubtitles'
    | 'enableCinemaIntros'
    | 'enableClientSubtitles'
    | 'enableHdr'
    | 'enablePgsSubtitles'
    | 'enableSurroundSound'
    | 'forceStereoDownmix'
    | 'photoKenBurns'
    | 'showAmbientDate'
    | 'showAmbientFanart'
    | 'showCodecBadges'
    | 'showMusicVisualizer'
    | 'showOsdToasts'
    | 'showStatsOverlay'
    | 'showUpNext'
    | 'subtitleHdrDimming';

type AllowedIntPrefKey =
    | 'ambientRotationSec'
    | 'codecBadgeDurationSec'
    | 'pauseDimDelaySec'
    | 'photoSlideshowSec'
    | 'subtitleBgOpacity'
    | 'upNextWindowSec';

type EnumPrefKey =
    | 'ambientFeedSource'
    | 'bufferProfile'
    | 'loaderStyle'
    | 'lyricsFontSize'
    | 'maxResolutionCap'
    | 'pauseHudStyle'
    | 'subtitleEdgeStyle'
    | 'subtitleFontSize'
    | 'subtitleOverrideMode'
    | 'tvTheme'
    | 'uiScale';

const BOOLEAN_PREF_KEYS: readonly BooleanPrefKey[] = Object.freeze([
    'ambientClock24h',
    'ambientMinimalMode',
    'autoPlayNext',
    'autoSkipIntro',
    'autoSkipOutro',
    'autoSkipRecap',
    'disableDolbyVision',
    'disableHevc',
    'enableAssSubtitles',
    'enableCinemaIntros',
    'enableClientSubtitles',
    'enableHdr',
    'enablePgsSubtitles',
    'enableSurroundSound',
    'forceStereoDownmix',
    'photoKenBurns',
    'showAmbientDate',
    'showAmbientFanart',
    'showCodecBadges',
    'showMusicVisualizer',
    'showOsdToasts',
    'showStatsOverlay',
    'showUpNext',
    'subtitleHdrDimming'
]);

const ALLOWED_INT_PREF_ENTRIES: readonly (readonly [
    AllowedIntPrefKey,
    readonly number[]
])[] = Object.freeze([
    Object.freeze(['ambientRotationSec', AMBIENT_ROTATION_SECS] as const),
    Object.freeze([
        'codecBadgeDurationSec',
        CODEC_BADGE_DURATION_SECS
    ] as const),
    Object.freeze(['pauseDimDelaySec', VALID_PAUSE_DIM_DELAYS] as const),
    Object.freeze(['photoSlideshowSec', VALID_PHOTO_SLIDESHOW_SECS] as const),
    Object.freeze(['subtitleBgOpacity', SUBTITLE_BG_OPACITIES] as const),
    Object.freeze(['upNextWindowSec', UP_NEXT_WINDOW_SECS] as const)
]);

/**
 * Parse a JSON string into an unknown value without type assertions.
 * @param raw - Raw JSON text.
 * @returns Parsed JSON value.
 */
function parseJsonUnknown(raw: string): unknown {
    return JSON.parse(raw);
}

/**
 * Attempt to parse a boolean or string-encoded boolean preference.
 * @param raw - Raw unknown value from Jellyfin CustomPrefs or Cast message.
 * @returns Parsed boolean or INVALID_PREF when unset/malformed.
 */
function tryParseBooleanPref(raw: unknown): ParsedValue<boolean> {
    if (typeof raw === 'boolean') {
        return raw;
    }

    if (typeof raw === 'string') {
        const normalized = raw.trim().toLowerCase();

        if (normalized === 'true' || normalized === '1') {
            return true;
        }

        if (normalized === 'false' || normalized === '0') {
            return false;
        }
    }

    return INVALID_PREF;
}

/**
 * Attempt to parse an optional positive integer bitrate ceiling from CustomPrefs or JSON.
 * @param raw - Raw bitrate value (number, numeric string, or null).
 * @returns Positive finite integer bitrate, null (unlimited), or INVALID_PREF when malformed.
 */
function tryParseBitrateCap(raw: unknown): ParsedValue<number | null> {
    if (raw === null || raw === '') {
        return null;
    }

    if (typeof raw === 'number') {
        return Number.isFinite(raw) && raw > 0 ? Math.round(raw) : INVALID_PREF;
    }

    if (typeof raw === 'string') {
        const trimmed = raw.trim();
        const parsed = Number(trimmed);

        if (Number.isFinite(parsed) && parsed > 0) {
            return Math.round(parsed);
        }

        if (trimmed === '0') {
            return null;
        }
    }

    return INVALID_PREF;
}

/**
 * Attempt to parse a string enum preference against an allowlist.
 * @param raw - Raw unknown preference value.
 * @param allowed - Allowed lowercase string enum values.
 * @returns Matching enum value or INVALID_PREF when unrecognized.
 */
function tryParseEnumPref<T extends string>(
    raw: unknown,
    allowed: readonly T[]
): ParsedValue<T> {
    if (typeof raw !== 'string') {
        return INVALID_PREF;
    }

    const normalized = raw.trim().toLowerCase();

    for (const candidate of allowed) {
        if (candidate === normalized) {
            return candidate;
        }
    }

    return INVALID_PREF;
}

/**
 * Attempt to parse an allowlisted integer preference value from a number or numeric string.
 * @param raw - Raw unknown preference value.
 * @param allowed - Allowed discrete numeric values.
 * @returns Matching allowed numeric value or INVALID_PREF.
 */
function tryParseAllowedIntPref(
    raw: unknown,
    allowed: readonly number[]
): ParsedValue<number> {
    let parsed: number;

    if (typeof raw === 'number') {
        parsed = raw;
    } else if (typeof raw === 'string') {
        const trimmed = raw.trim();

        if (trimmed.length === 0) {
            return INVALID_PREF;
        }

        parsed = Number(trimmed);
    } else {
        return INVALID_PREF;
    }

    return allowed.includes(parsed) ? parsed : INVALID_PREF;
}

/**
 * Validate and normalize an optional custom TV accent hex color to uppercase `#RRGGBB`, or `''` when blank/invalid.
 * @param value - Candidate accent color value.
 * @returns Uppercase `#RRGGBB` string, or `''` when unset or invalid.
 */
export function normalizeCustomAccentHex(value: unknown): string {
    if (typeof value !== 'string') {
        return '';
    }

    const normalized = value.trim().toUpperCase();

    return HEX_COLOR_RE.test(normalized) ? normalized : '';
}

/**
 * Attempt to parse a `#RRGGBB` hex color string normalized to uppercase.
 * @param raw - Raw unknown color value.
 * @returns Normalized `#RRGGBB` string or INVALID_PREF.
 */
function tryParseHexColorPref(raw: unknown): ParsedValue<string> {
    if (typeof raw !== 'string') {
        return INVALID_PREF;
    }

    const normalized = raw.trim().toUpperCase();

    return HEX_COLOR_RE.test(normalized) ? normalized : INVALID_PREF;
}

/**
 * Attempt to parse an optional custom accent hex override (`#RRGGBB` or explicit blank/null clear).
 * @param raw - Raw unknown accent color value.
 * @returns Normalized `#RRGGBB`, `''` (theme default), or INVALID_PREF when malformed.
 */
function tryParseCustomAccentHex(raw: unknown): ParsedValue<string> {
    if (raw === null) {
        return '';
    }

    if (typeof raw !== 'string') {
        return INVALID_PREF;
    }

    const trimmed = raw.trim();

    if (trimmed.length === 0) {
        return '';
    }

    const normalized = normalizeCustomAccentHex(trimmed);

    return normalized.length > 0 ? normalized : INVALID_PREF;
}

/**
 * Attempt to parse an integer preference clamped to an inclusive range.
 * @param raw - Raw unknown numeric value.
 * @param min - Minimum inclusive integer bound.
 * @param max - Maximum inclusive integer bound.
 * @returns Clamped integer or INVALID_PREF when unset or non-finite.
 */
function tryParseClampedIntPref(
    raw: unknown,
    min: number,
    max: number
): ParsedValue<number> {
    let parsed: number;

    if (typeof raw === 'number') {
        parsed = raw;
    } else if (typeof raw === 'string') {
        const trimmed = raw.trim();

        if (trimmed.length === 0) {
            return INVALID_PREF;
        }

        parsed = Number(trimmed);
    } else {
        return INVALID_PREF;
    }

    if (!Number.isFinite(parsed)) {
        return INVALID_PREF;
    }

    return Math.min(max, Math.max(min, Math.round(parsed))) + 0;
}

/**
 * Validate and copy an explicitly present enum preference override into a partial record.
 * @param target - Destination mutable partial preferences record.
 * @param raw - Source unknown record.
 * @param key - Preference key to inspect via own-property lookup.
 * @param allowed - Allowed enum values for the key.
 */
function assignEnumOverride<K extends EnumPrefKey>(
    target: MutablePartialPreferences,
    raw: Readonly<Record<string, unknown>>,
    key: K,
    allowed: readonly ReceiverPreferences[K][]
): void {
    const rawValue = readOwnProperty(raw, key);

    if (rawValue === undefined) {
        return;
    }

    const parsed = tryParseEnumPref(rawValue, allowed);

    if (parsed !== INVALID_PREF) {
        target[key] = parsed;
    }
}

/**
 * Parse all enum preference overrides present on a raw preferences record.
 * @param target - Destination mutable partial preferences record.
 * @param raw - Source unknown record.
 */
function assignAllEnumOverrides(
    target: MutablePartialPreferences,
    raw: Readonly<Record<string, unknown>>
): void {
    assignEnumOverride(target, raw, 'ambientFeedSource', AMBIENT_FEED_SOURCES);
    assignEnumOverride(target, raw, 'bufferProfile', BUFFER_PROFILES);
    assignEnumOverride(target, raw, 'loaderStyle', LOADER_STYLE_IDS);
    assignEnumOverride(target, raw, 'lyricsFontSize', LYRICS_FONT_SIZES);
    assignEnumOverride(target, raw, 'maxResolutionCap', MAX_RESOLUTION_CAPS);
    assignEnumOverride(target, raw, 'pauseHudStyle', PAUSE_HUD_STYLES);
    assignEnumOverride(target, raw, 'subtitleEdgeStyle', SUBTITLE_EDGE_PREFS);
    assignEnumOverride(
        target,
        raw,
        'subtitleFontSize',
        SUBTITLE_FONT_SIZE_PREFS
    );
    assignEnumOverride(
        target,
        raw,
        'subtitleOverrideMode',
        SUBTITLE_OVERRIDE_MODES
    );
    assignEnumOverride(target, raw, 'tvTheme', TV_THEME_IDS);
    assignEnumOverride(target, raw, 'uiScale', UI_SCALE_IDS);
}

/**
 * Parse custom accent, bitrate cap, subtitle text color, and subtitle vertical offset fields.
 * @param target - Destination mutable partial preferences record.
 * @param raw - Source unknown record.
 */
function assignSpecialOverrides(
    target: MutablePartialPreferences,
    raw: Readonly<Record<string, unknown>>
): void {
    const rawAccent = readOwnProperty(raw, 'customAccentHex');

    if (rawAccent !== undefined) {
        const parsed = tryParseCustomAccentHex(rawAccent);

        if (parsed !== INVALID_PREF) {
            target.customAccentHex = parsed;
        }
    }

    const rawBitrate = readOwnProperty(raw, 'maxBitrateCap');

    if (rawBitrate !== undefined) {
        const parsed = tryParseBitrateCap(rawBitrate);

        if (parsed !== INVALID_PREF) {
            target.maxBitrateCap = parsed;
        }
    }

    const rawTextColor = readOwnProperty(raw, 'subtitleTextColor');

    if (rawTextColor !== undefined) {
        const parsed = tryParseHexColorPref(rawTextColor);

        if (parsed !== INVALID_PREF) {
            target.subtitleTextColor = parsed;
        }
    }

    const rawOffset = readOwnProperty(raw, 'subtitleVerticalOffset');

    if (rawOffset !== undefined) {
        const parsed = tryParseClampedIntPref(
            rawOffset,
            MIN_SUBTITLE_VERTICAL_OFFSET,
            MAX_SUBTITLE_VERTICAL_OFFSET
        );

        if (parsed !== INVALID_PREF) {
            target.subtitleVerticalOffset = parsed;
        }
    }
}

/**
 * Parse only explicitly present, valid preference overrides from a raw preferences record.
 * @param raw - Raw preferences or device profile entry record.
 * @returns Validated partial preferences object.
 */
export function parsePartialPreferences(
    raw: Readonly<Record<string, unknown>>
): Partial<ReceiverPreferences> {
    const result: MutablePartialPreferences = {};

    for (const key of BOOLEAN_PREF_KEYS) {
        const rawValue = readOwnProperty(raw, key);

        if (rawValue !== undefined) {
            const parsed = tryParseBooleanPref(rawValue);

            if (parsed !== INVALID_PREF) {
                result[key] = parsed;
            }
        }
    }

    for (const [key, allowed] of ALLOWED_INT_PREF_ENTRIES) {
        const rawValue = readOwnProperty(raw, key);

        if (rawValue !== undefined) {
            const parsed = tryParseAllowedIntPref(rawValue, allowed);

            if (parsed !== INVALID_PREF) {
                result[key] = parsed;
            }
        }
    }

    assignAllEnumOverrides(result, raw);
    assignSpecialOverrides(result, raw);

    return result;
}

/**
 * Parse a partial CustomPrefs map or JSON object into frozen ReceiverPreferences.
 * @param raw - Unknown record from Jellyfin DisplayPreferences or custom Cast message.
 * @param base - Base ReceiverPreferences to merge on top of.
 * @returns Frozen ReceiverPreferences.
 */
export function parseReceiverPreferences(
    raw: Readonly<Record<string, unknown>> | null | undefined,
    base: ReceiverPreferences = DEFAULT_RECEIVER_PREFERENCES
): ReceiverPreferences {
    if (raw === null || raw === undefined) {
        return base;
    }

    return Object.freeze({
        ...base,
        ...parsePartialPreferences(raw)
    });
}

/**
 * Serialize ReceiverPreferences into string CustomPrefs for Jellyfin DisplayPreferences.
 * @param prefs - ReceiverPreferences to serialize.
 * @returns Frozen string-valued CustomPrefs record.
 */
export function serializeReceiverPreferences(
    prefs: ReceiverPreferences
): Readonly<Record<string, string>> {
    return Object.freeze({
        ambientClock24h: String(prefs.ambientClock24h),
        ambientFeedSource: prefs.ambientFeedSource,
        ambientMinimalMode: String(prefs.ambientMinimalMode),
        ambientRotationSec: String(prefs.ambientRotationSec),
        autoPlayNext: String(prefs.autoPlayNext),
        autoSkipIntro: String(prefs.autoSkipIntro),
        autoSkipOutro: String(prefs.autoSkipOutro),
        autoSkipRecap: String(prefs.autoSkipRecap),
        bufferProfile: prefs.bufferProfile,
        codecBadgeDurationSec: String(prefs.codecBadgeDurationSec),
        customAccentHex: prefs.customAccentHex,
        disableDolbyVision: String(prefs.disableDolbyVision),
        disableHevc: String(prefs.disableHevc),
        enableAssSubtitles: String(prefs.enableAssSubtitles),
        enableCinemaIntros: String(prefs.enableCinemaIntros),
        enableClientSubtitles: String(prefs.enableClientSubtitles),
        enableHdr: String(prefs.enableHdr),
        enablePgsSubtitles: String(prefs.enablePgsSubtitles),
        enableSurroundSound: String(prefs.enableSurroundSound),
        forceStereoDownmix: String(prefs.forceStereoDownmix),
        loaderStyle: prefs.loaderStyle,
        lyricsFontSize: prefs.lyricsFontSize,
        maxBitrateCap:
            prefs.maxBitrateCap !== null ? String(prefs.maxBitrateCap) : '',
        maxResolutionCap: prefs.maxResolutionCap,
        pauseDimDelaySec: String(prefs.pauseDimDelaySec),
        pauseHudStyle: prefs.pauseHudStyle,
        photoKenBurns: String(prefs.photoKenBurns),
        photoSlideshowSec: String(prefs.photoSlideshowSec),
        showAmbientDate: String(prefs.showAmbientDate),
        showAmbientFanart: String(prefs.showAmbientFanart),
        showCodecBadges: String(prefs.showCodecBadges),
        showMusicVisualizer: String(prefs.showMusicVisualizer),
        showOsdToasts: String(prefs.showOsdToasts),
        showStatsOverlay: String(prefs.showStatsOverlay),
        showUpNext: String(prefs.showUpNext),
        subtitleBgOpacity: String(prefs.subtitleBgOpacity),
        subtitleEdgeStyle: prefs.subtitleEdgeStyle,
        subtitleFontSize: prefs.subtitleFontSize,
        subtitleHdrDimming: String(prefs.subtitleHdrDimming),
        subtitleOverrideMode: prefs.subtitleOverrideMode,
        subtitleTextColor: prefs.subtitleTextColor,
        subtitleVerticalOffset: String(prefs.subtitleVerticalOffset),
        tvTheme: prefs.tvTheme,
        uiScale: prefs.uiScale,
        upNextWindowSec: String(prefs.upNextWindowSec)
    });
}

/**
 * Normalize a Cast device name into a deterministic profile lookup key.
 * @param deviceName - Raw device name reported by Cast or settings UI.
 * @returns Trimmed, whitespace-collapsed, lowercase key capped at 64 characters.
 */
export function normalizeDeviceProfileKey(deviceName: string): string {
    return deviceName
        .trim()
        .replace(/\s+/g, ' ')
        .toLowerCase()
        .slice(0, MAX_DEVICE_KEY_LENGTH)
        .trim();
}

/**
 * Parse a raw JSON string or object candidate into a plain record for device profile extraction.
 * @param raw - Raw JSON string or object map.
 * @returns Validated plain record, or null when malformed or over size limit.
 */
function parseDeviceProfilesRecord(
    raw: unknown
): Readonly<Record<string, unknown>> | null {
    let parsed: unknown = raw;

    if (typeof raw === 'string') {
        if (raw.length > MAX_DEVICE_PROFILES_JSON_LENGTH) {
            return null;
        }

        const trimmed = raw.trim();

        if (trimmed.length === 0) {
            return null;
        }

        try {
            parsed = parseJsonUnknown(trimmed);
        } catch {
            return null;
        }
    }

    return isRecord(parsed) ? parsed : null;
}

/**
 * Parse a JSON string or plain record of per-device partial preference overrides.
 * @param raw - JSON string or object map from Jellyfin CustomPrefs['deviceProfiles'].
 * @returns Frozen DeviceProfileMap capped to MAX_DEVICE_PROFILES validated entries.
 */
export function parseDeviceProfiles(raw: unknown): DeviceProfileMap {
    const record = parseDeviceProfilesRecord(raw);

    if (record === null) {
        return EMPTY_DEVICE_PROFILES;
    }

    const result: Record<string, Partial<ReceiverPreferences>> = {};
    let count = 0;
    let scanned = 0;

    for (const [rawKey, rawEntry] of Object.entries(record)) {
        if (scanned >= MAX_DEVICE_PROFILE_ENTRIES_SCANNED) {
            break;
        }

        scanned += 1;

        const normalizedKey = normalizeDeviceProfileKey(rawKey);

        if (
            normalizedKey.length === 0 ||
            BLOCKED_PROFILE_KEYS.has(normalizedKey) ||
            !isRecord(rawEntry)
        ) {
            continue;
        }

        const partial = parsePartialPreferences(rawEntry);

        if (Object.keys(partial).length === 0) {
            continue;
        }

        const isExisting = Object.prototype.hasOwnProperty.call(
            result,
            normalizedKey
        );

        if (!isExisting) {
            if (count >= MAX_DEVICE_PROFILES) {
                break;
            }

            count += 1;
        }

        result[normalizedKey] = Object.freeze(partial);
    }

    return Object.freeze(result);
}

/**
 * Compare two `[key, value]` entries in deterministic ascending UTF-16 code-unit order.
 * @param a - First key-value entry.
 * @param b - Second key-value entry.
 * @returns -1 when a precedes b, 1 when a follows b, or 0 when equal.
 */
export function compareEntryKey(
    a: readonly [string, unknown],
    b: readonly [string, unknown]
): number {
    if (a[0] < b[0]) {
        return -1;
    }

    if (a[0] > b[0]) {
        return 1;
    }

    return 0;
}

/**
 * Serialize a DeviceProfileMap into a deterministic sorted JSON string, or empty string when empty.
 * @param profiles - DeviceProfileMap to serialize.
 * @returns Sorted deterministic JSON string, or '' when no valid profiles exist.
 */
export function serializeDeviceProfiles(profiles: DeviceProfileMap): string {
    const normalized = parseDeviceProfiles(profiles);
    const entries = Object.entries(normalized).sort(compareEntryKey);

    if (entries.length === 0) {
        return '';
    }

    const ordered: Record<string, Record<string, unknown>> = {};

    for (const [deviceKey, entry] of entries) {
        const sortedEntry: Record<string, unknown> = {};

        for (const [prefKey, value] of Object.entries(entry).sort(
            compareEntryKey
        )) {
            sortedEntry[prefKey] = value;
        }

        ordered[deviceKey] = sortedEntry;
    }

    return JSON.stringify(ordered);
}

/**
 * Merge global receiver preferences with an optional matching per-device override profile.
 * @param globalPrefs - Base global ReceiverPreferences.
 * @param profiles - Parsed DeviceProfileMap containing per-device overrides.
 * @param deviceName - Optional Cast device display name to match.
 * @returns Frozen merged ReceiverPreferences.
 */
export function resolveDevicePreferences(
    globalPrefs: ReceiverPreferences,
    profiles: DeviceProfileMap,
    deviceName?: string | null
): ReceiverPreferences {
    if (
        deviceName === null ||
        deviceName === undefined ||
        deviceName.length === 0
    ) {
        return globalPrefs;
    }

    const normalizedTarget = normalizeDeviceProfileKey(deviceName);

    if (normalizedTarget.length === 0) {
        return globalPrefs;
    }

    for (const [rawKey, entry] of Object.entries(profiles)) {
        if (normalizeDeviceProfileKey(rawKey) === normalizedTarget) {
            return parseReceiverPreferences(entry, globalPrefs);
        }
    }

    return globalPrefs;
}

/**
 * Parse both global preferences and per-device override profiles from a CustomPrefs record.
 * @param raw - Unknown CustomPrefs record from Jellyfin DisplayPreferences.
 * @returns Frozen bundle containing parsed preferences and deviceProfiles.
 */
export function parseCustomPrefsBundle(
    raw: Readonly<Record<string, unknown>> | null | undefined
): Readonly<{
    deviceProfiles: DeviceProfileMap;
    preferences: ReceiverPreferences;
}> {
    const preferences = parseReceiverPreferences(raw);
    const rawProfiles =
        raw !== null && raw !== undefined
            ? readOwnProperty(raw, DEVICE_PROFILES_PREF_KEY)
            : undefined;
    const deviceProfiles = parseDeviceProfiles(rawProfiles);

    return Object.freeze({
        deviceProfiles,
        preferences
    });
}
