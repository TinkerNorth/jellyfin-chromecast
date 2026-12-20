export type AmbientFeedSource =
    'branded' | 'favorites' | 'latest' | 'random' | 'resume';

export type BufferProfile = 'balanced' | 'fast' | 'stable';

export type LoaderStyleId =
    | 'dual-relay'
    | 'dual-swap'
    | 'pulse-tn'
    | 'ring-nord'
    | 'shimmer-dual'
    | 'shimmer-nord';

export type LyricsFontSize = 'large' | 'normal';

export type MaxResolutionCap = '1080p' | '4k' | 'auto';

export type PauseHudStyle = 'minimal' | 'rich';

export type SubtitleEdgePref =
    'depressed' | 'dropshadow' | 'none' | 'raised' | 'uniform';

export type SubtitleFontSizePref =
    'extralarge' | 'large' | 'normal' | 'small' | 'smaller';

export type SubtitleOverrideMode = 'follow' | 'override';

export type TvThemeId = 'cinema' | 'jellyfin' | 'nord' | 'oled';

export type UiScaleId = 'compact' | 'large' | 'standard';

export interface CuratedAccentPreset {
    readonly hex: string;
    readonly id: string;
    readonly label: string;
}

export const CURATED_ACCENT_PRESETS: readonly CuratedAccentPreset[] =
    Object.freeze([
        Object.freeze({
            hex: '#88C0D0',
            id: 'nord-frost',
            label: 'Nord Frost'
        }),
        Object.freeze({
            hex: '#00A4DC',
            id: 'jellyfin-cyan',
            label: 'Jellyfin Cyan'
        }),
        Object.freeze({
            hex: '#D08770',
            id: 'aurora-amber',
            label: 'Aurora Amber'
        }),
        Object.freeze({
            hex: '#A3BE8C',
            id: 'aurora-green',
            label: 'Aurora Green'
        }),
        Object.freeze({
            hex: '#B48EAD',
            id: 'aurora-purple',
            label: 'Aurora Purple'
        }),
        Object.freeze({
            hex: '#BF616A',
            id: 'aurora-rose',
            label: 'Aurora Rose'
        })
    ]);

export const AMBIENT_FEED_SOURCES: readonly AmbientFeedSource[] = Object.freeze(
    ['branded', 'favorites', 'latest', 'random', 'resume']
);

export const AMBIENT_ROTATION_SECS: readonly number[] = Object.freeze([
    15, 30, 60
]);

export const BUFFER_PROFILES: readonly BufferProfile[] = Object.freeze([
    'balanced',
    'fast',
    'stable'
]);

export const CODEC_BADGE_DURATION_SECS: readonly number[] = Object.freeze([
    0, 3, 5, 8
]);

export const LOADER_STYLE_IDS: readonly LoaderStyleId[] = Object.freeze([
    'shimmer-nord',
    'shimmer-dual',
    'ring-nord',
    'pulse-tn',
    'dual-relay',
    'dual-swap'
]);

export const LYRICS_FONT_SIZES: readonly LyricsFontSize[] = Object.freeze([
    'large',
    'normal'
]);

export const MAX_RESOLUTION_CAPS: readonly MaxResolutionCap[] = Object.freeze([
    '1080p',
    '4k',
    'auto'
]);

export const PAUSE_HUD_STYLES: readonly PauseHudStyle[] = Object.freeze([
    'minimal',
    'rich'
]);

export const SUBTITLE_BG_OPACITIES: readonly number[] = Object.freeze([
    0, 40, 75
]);

export const SUBTITLE_EDGE_PREFS: readonly SubtitleEdgePref[] = Object.freeze([
    'depressed',
    'dropshadow',
    'none',
    'raised',
    'uniform'
]);

export const SUBTITLE_FONT_SIZE_PREFS: readonly SubtitleFontSizePref[] =
    Object.freeze(['extralarge', 'large', 'normal', 'small', 'smaller']);

export const SUBTITLE_OVERRIDE_MODES: readonly SubtitleOverrideMode[] =
    Object.freeze(['follow', 'override']);

export const TV_THEME_IDS: readonly TvThemeId[] = Object.freeze([
    'cinema',
    'jellyfin',
    'nord',
    'oled'
]);

export const UI_SCALE_IDS: readonly UiScaleId[] = Object.freeze([
    'compact',
    'large',
    'standard'
]);

export const UP_NEXT_WINDOW_SECS: readonly number[] = Object.freeze([
    15, 30, 45
]);

export interface ReceiverPreferences {
    readonly ambientClock24h: boolean;
    readonly ambientFeedSource: AmbientFeedSource;
    readonly ambientMinimalMode: boolean;
    readonly ambientRotationSec: number;
    readonly autoPlayNext: boolean;
    readonly autoSkipIntro: boolean;
    readonly autoSkipOutro: boolean;
    readonly autoSkipRecap: boolean;
    readonly bufferProfile: BufferProfile;
    readonly codecBadgeDurationSec: number;
    readonly customAccentHex: string;
    readonly disableDolbyVision: boolean;
    readonly disableHevc: boolean;
    readonly enableAssSubtitles: boolean;
    readonly enableCinemaIntros: boolean;
    readonly enableClientSubtitles: boolean;
    readonly enableHdr: boolean;
    readonly enablePgsSubtitles: boolean;
    readonly enableSurroundSound: boolean;
    readonly forceStereoDownmix: boolean;
    readonly loaderStyle: LoaderStyleId;
    readonly lyricsFontSize: LyricsFontSize;
    readonly maxBitrateCap: number | null;
    readonly maxResolutionCap: MaxResolutionCap;
    readonly pauseDimDelaySec: number;
    readonly pauseHudStyle: PauseHudStyle;
    readonly photoKenBurns: boolean;
    readonly photoSlideshowSec: number;
    readonly showAmbientDate: boolean;
    readonly showAmbientFanart: boolean;
    readonly showCodecBadges: boolean;
    readonly showMusicVisualizer: boolean;
    readonly showOsdToasts: boolean;
    readonly showStatsOverlay: boolean;
    readonly showUpNext: boolean;
    readonly subtitleBgOpacity: number;
    readonly subtitleEdgeStyle: SubtitleEdgePref;
    readonly subtitleFontSize: SubtitleFontSizePref;
    readonly subtitleHdrDimming: boolean;
    readonly subtitleOverrideMode: SubtitleOverrideMode;
    readonly subtitleTextColor: string;
    readonly subtitleVerticalOffset: number;
    readonly tvTheme: TvThemeId;
    readonly uiScale: UiScaleId;
    readonly upNextWindowSec: number;
}

export type DeviceProfileMap = Readonly<
    Record<string, Partial<ReceiverPreferences>>
>;

export const RECEIVER_PREFERENCES_CLIENT = 'tinkernorth-cast';
export const RECEIVER_PREFERENCES_ID = 'usersettings';
export const DEVICE_PROFILES_PREF_KEY = 'deviceProfiles';
export const MAX_DEVICE_PROFILES = 12;
export const MAX_DEVICE_PROFILES_JSON_LENGTH = 32_768;
export const MAX_DEVICE_PROFILE_ENTRIES_SCANNED = 64;

export const DEFAULT_RECEIVER_PREFERENCES: ReceiverPreferences = Object.freeze({
    ambientClock24h: false,
    ambientFeedSource: 'resume',
    ambientMinimalMode: false,
    ambientRotationSec: 30,
    autoPlayNext: true,
    autoSkipIntro: true,
    autoSkipOutro: false,
    autoSkipRecap: false,
    bufferProfile: 'balanced',
    codecBadgeDurationSec: 5,
    customAccentHex: '',
    disableDolbyVision: false,
    disableHevc: false,
    enableAssSubtitles: true,
    enableCinemaIntros: false,
    enableClientSubtitles: true,
    enableHdr: true,
    enablePgsSubtitles: true,
    enableSurroundSound: true,
    forceStereoDownmix: false,
    loaderStyle: 'shimmer-nord',
    lyricsFontSize: 'normal',
    maxBitrateCap: null,
    maxResolutionCap: 'auto',
    pauseDimDelaySec: 120,
    pauseHudStyle: 'rich',
    photoKenBurns: true,
    photoSlideshowSec: 8,
    showAmbientDate: false,
    showAmbientFanart: true,
    showCodecBadges: true,
    showMusicVisualizer: true,
    showOsdToasts: true,
    showStatsOverlay: false,
    showUpNext: true,
    subtitleBgOpacity: 0,
    subtitleEdgeStyle: 'dropshadow',
    subtitleFontSize: 'normal',
    subtitleHdrDimming: true,
    subtitleOverrideMode: 'follow',
    subtitleTextColor: '#FFFFFF',
    subtitleVerticalOffset: 0,
    tvTheme: 'nord',
    uiScale: 'standard',
    upNextWindowSec: 30
});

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
const BLOCKED_PROFILE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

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
 * Check whether an unknown value is a non-null, non-array plain object record.
 * @param value - Candidate value to inspect.
 * @returns True when value is a plain object record.
 */
function isPlainRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Resolve a parsed preference value or fall back to the provided default.
 * @param parsed - Candidate parsed value or INVALID_PREF sentinel.
 * @param fallback - Default value when parsing failed.
 * @returns Validated value or fallback.
 */
function parseOrFallback<T>(parsed: ParsedValue<T>, fallback: T): T {
    return parsed === INVALID_PREF ? fallback : parsed;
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

        if (!trimmed) {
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

    if (!trimmed) {
        return '';
    }

    const normalized = normalizeCustomAccentHex(trimmed);

    return normalized || INVALID_PREF;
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

        if (!trimmed) {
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
 * @param raw - Source unknown record from a device profile entry.
 * @param key - Preference key to inspect via own-property lookup.
 * @param allowed - Allowed enum values for the key.
 */
function assignEnumOverride<K extends EnumPrefKey>(
    target: MutablePartialPreferences,
    raw: Readonly<Record<string, unknown>>,
    key: K,
    allowed: readonly ReceiverPreferences[K][]
): void {
    if (!Object.prototype.hasOwnProperty.call(raw, key)) {
        return;
    }

    const parsed = tryParseEnumPref(raw[key], allowed);

    if (parsed !== INVALID_PREF) {
        target[key] = parsed;
    }
}

/**
 * Parse only explicitly present, valid preference overrides from a device profile entry.
 * @param raw - Raw profile entry record.
 * @returns Validated partial preferences object.
 */
function parsePartialPreferences(
    raw: Readonly<Record<string, unknown>>
): Partial<ReceiverPreferences> {
    const result: MutablePartialPreferences = {};

    for (const key of BOOLEAN_PREF_KEYS) {
        if (Object.prototype.hasOwnProperty.call(raw, key)) {
            const parsed = tryParseBooleanPref(raw[key]);

            if (parsed !== INVALID_PREF) {
                result[key] = parsed;
            }
        }
    }

    for (const [key, allowed] of ALLOWED_INT_PREF_ENTRIES) {
        if (Object.prototype.hasOwnProperty.call(raw, key)) {
            const parsed = tryParseAllowedIntPref(raw[key], allowed);

            if (parsed !== INVALID_PREF) {
                result[key] = parsed;
            }
        }
    }

    assignEnumOverride(result, raw, 'ambientFeedSource', AMBIENT_FEED_SOURCES);
    assignEnumOverride(result, raw, 'bufferProfile', BUFFER_PROFILES);
    assignEnumOverride(result, raw, 'loaderStyle', LOADER_STYLE_IDS);
    assignEnumOverride(result, raw, 'lyricsFontSize', LYRICS_FONT_SIZES);
    assignEnumOverride(result, raw, 'maxResolutionCap', MAX_RESOLUTION_CAPS);
    assignEnumOverride(result, raw, 'pauseHudStyle', PAUSE_HUD_STYLES);
    assignEnumOverride(result, raw, 'subtitleEdgeStyle', SUBTITLE_EDGE_PREFS);
    assignEnumOverride(
        result,
        raw,
        'subtitleFontSize',
        SUBTITLE_FONT_SIZE_PREFS
    );
    assignEnumOverride(
        result,
        raw,
        'subtitleOverrideMode',
        SUBTITLE_OVERRIDE_MODES
    );
    assignEnumOverride(result, raw, 'tvTheme', TV_THEME_IDS);
    assignEnumOverride(result, raw, 'uiScale', UI_SCALE_IDS);

    if (Object.prototype.hasOwnProperty.call(raw, 'customAccentHex')) {
        const parsed = tryParseCustomAccentHex(raw['customAccentHex']);

        if (parsed !== INVALID_PREF) {
            result.customAccentHex = parsed;
        }
    }

    if (Object.prototype.hasOwnProperty.call(raw, 'maxBitrateCap')) {
        const parsed = tryParseBitrateCap(raw['maxBitrateCap']);

        if (parsed !== INVALID_PREF) {
            result.maxBitrateCap = parsed;
        }
    }

    if (Object.prototype.hasOwnProperty.call(raw, 'subtitleTextColor')) {
        const parsed = tryParseHexColorPref(raw['subtitleTextColor']);

        if (parsed !== INVALID_PREF) {
            result.subtitleTextColor = parsed;
        }
    }

    if (Object.prototype.hasOwnProperty.call(raw, 'subtitleVerticalOffset')) {
        const parsed = tryParseClampedIntPref(
            raw['subtitleVerticalOffset'],
            MIN_SUBTITLE_VERTICAL_OFFSET,
            MAX_SUBTITLE_VERTICAL_OFFSET
        );

        if (parsed !== INVALID_PREF) {
            result.subtitleVerticalOffset = parsed;
        }
    }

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
    if (!raw) {
        return base;
    }

    return Object.freeze({
        ambientClock24h: parseOrFallback(
            tryParseBooleanPref(raw['ambientClock24h']),
            base.ambientClock24h
        ),
        ambientFeedSource: parseOrFallback(
            tryParseEnumPref(raw['ambientFeedSource'], AMBIENT_FEED_SOURCES),
            base.ambientFeedSource
        ),
        ambientMinimalMode: parseOrFallback(
            tryParseBooleanPref(raw['ambientMinimalMode']),
            base.ambientMinimalMode
        ),
        ambientRotationSec: parseOrFallback(
            tryParseAllowedIntPref(
                raw['ambientRotationSec'],
                AMBIENT_ROTATION_SECS
            ),
            base.ambientRotationSec
        ),
        autoPlayNext: parseOrFallback(
            tryParseBooleanPref(raw['autoPlayNext']),
            base.autoPlayNext
        ),
        autoSkipIntro: parseOrFallback(
            tryParseBooleanPref(raw['autoSkipIntro']),
            base.autoSkipIntro
        ),
        autoSkipOutro: parseOrFallback(
            tryParseBooleanPref(raw['autoSkipOutro']),
            base.autoSkipOutro
        ),
        autoSkipRecap: parseOrFallback(
            tryParseBooleanPref(raw['autoSkipRecap']),
            base.autoSkipRecap
        ),
        bufferProfile: parseOrFallback(
            tryParseEnumPref(raw['bufferProfile'], BUFFER_PROFILES),
            base.bufferProfile
        ),
        codecBadgeDurationSec: parseOrFallback(
            tryParseAllowedIntPref(
                raw['codecBadgeDurationSec'],
                CODEC_BADGE_DURATION_SECS
            ),
            base.codecBadgeDurationSec
        ),
        customAccentHex: parseOrFallback(
            tryParseCustomAccentHex(raw['customAccentHex']),
            base.customAccentHex
        ),
        disableDolbyVision: parseOrFallback(
            tryParseBooleanPref(raw['disableDolbyVision']),
            base.disableDolbyVision
        ),
        disableHevc: parseOrFallback(
            tryParseBooleanPref(raw['disableHevc']),
            base.disableHevc
        ),
        enableAssSubtitles: parseOrFallback(
            tryParseBooleanPref(raw['enableAssSubtitles']),
            base.enableAssSubtitles
        ),
        enableCinemaIntros: parseOrFallback(
            tryParseBooleanPref(raw['enableCinemaIntros']),
            base.enableCinemaIntros
        ),
        enableClientSubtitles: parseOrFallback(
            tryParseBooleanPref(raw['enableClientSubtitles']),
            base.enableClientSubtitles
        ),
        enableHdr: parseOrFallback(
            tryParseBooleanPref(raw['enableHdr']),
            base.enableHdr
        ),
        enablePgsSubtitles: parseOrFallback(
            tryParseBooleanPref(raw['enablePgsSubtitles']),
            base.enablePgsSubtitles
        ),
        enableSurroundSound: parseOrFallback(
            tryParseBooleanPref(raw['enableSurroundSound']),
            base.enableSurroundSound
        ),
        forceStereoDownmix: parseOrFallback(
            tryParseBooleanPref(raw['forceStereoDownmix']),
            base.forceStereoDownmix
        ),
        loaderStyle: parseOrFallback(
            tryParseEnumPref(raw['loaderStyle'], LOADER_STYLE_IDS),
            base.loaderStyle
        ),
        lyricsFontSize: parseOrFallback(
            tryParseEnumPref(raw['lyricsFontSize'], LYRICS_FONT_SIZES),
            base.lyricsFontSize
        ),
        maxBitrateCap: parseOrFallback(
            tryParseBitrateCap(raw['maxBitrateCap']),
            base.maxBitrateCap
        ),
        maxResolutionCap: parseOrFallback(
            tryParseEnumPref(raw['maxResolutionCap'], MAX_RESOLUTION_CAPS),
            base.maxResolutionCap
        ),
        pauseDimDelaySec: parseOrFallback(
            tryParseAllowedIntPref(
                raw['pauseDimDelaySec'],
                VALID_PAUSE_DIM_DELAYS
            ),
            base.pauseDimDelaySec
        ),
        pauseHudStyle: parseOrFallback(
            tryParseEnumPref(raw['pauseHudStyle'], PAUSE_HUD_STYLES),
            base.pauseHudStyle
        ),
        photoKenBurns: parseOrFallback(
            tryParseBooleanPref(raw['photoKenBurns']),
            base.photoKenBurns
        ),
        photoSlideshowSec: parseOrFallback(
            tryParseAllowedIntPref(
                raw['photoSlideshowSec'],
                VALID_PHOTO_SLIDESHOW_SECS
            ),
            base.photoSlideshowSec
        ),
        showAmbientDate: parseOrFallback(
            tryParseBooleanPref(raw['showAmbientDate']),
            base.showAmbientDate
        ),
        showAmbientFanart: parseOrFallback(
            tryParseBooleanPref(raw['showAmbientFanart']),
            base.showAmbientFanart
        ),
        showCodecBadges: parseOrFallback(
            tryParseBooleanPref(raw['showCodecBadges']),
            base.showCodecBadges
        ),
        showMusicVisualizer: parseOrFallback(
            tryParseBooleanPref(raw['showMusicVisualizer']),
            base.showMusicVisualizer
        ),
        showOsdToasts: parseOrFallback(
            tryParseBooleanPref(raw['showOsdToasts']),
            base.showOsdToasts
        ),
        showStatsOverlay: parseOrFallback(
            tryParseBooleanPref(raw['showStatsOverlay']),
            base.showStatsOverlay
        ),
        showUpNext: parseOrFallback(
            tryParseBooleanPref(raw['showUpNext']),
            base.showUpNext
        ),
        subtitleBgOpacity: parseOrFallback(
            tryParseAllowedIntPref(
                raw['subtitleBgOpacity'],
                SUBTITLE_BG_OPACITIES
            ),
            base.subtitleBgOpacity
        ),
        subtitleEdgeStyle: parseOrFallback(
            tryParseEnumPref(raw['subtitleEdgeStyle'], SUBTITLE_EDGE_PREFS),
            base.subtitleEdgeStyle
        ),
        subtitleFontSize: parseOrFallback(
            tryParseEnumPref(raw['subtitleFontSize'], SUBTITLE_FONT_SIZE_PREFS),
            base.subtitleFontSize
        ),
        subtitleHdrDimming: parseOrFallback(
            tryParseBooleanPref(raw['subtitleHdrDimming']),
            base.subtitleHdrDimming
        ),
        subtitleOverrideMode: parseOrFallback(
            tryParseEnumPref(
                raw['subtitleOverrideMode'],
                SUBTITLE_OVERRIDE_MODES
            ),
            base.subtitleOverrideMode
        ),
        subtitleTextColor: parseOrFallback(
            tryParseHexColorPref(raw['subtitleTextColor']),
            base.subtitleTextColor
        ),
        subtitleVerticalOffset: parseOrFallback(
            tryParseClampedIntPref(
                raw['subtitleVerticalOffset'],
                MIN_SUBTITLE_VERTICAL_OFFSET,
                MAX_SUBTITLE_VERTICAL_OFFSET
            ),
            base.subtitleVerticalOffset
        ),
        tvTheme: parseOrFallback(
            tryParseEnumPref(raw['tvTheme'], TV_THEME_IDS),
            base.tvTheme
        ),
        uiScale: parseOrFallback(
            tryParseEnumPref(raw['uiScale'], UI_SCALE_IDS),
            base.uiScale
        ),
        upNextWindowSec: parseOrFallback(
            tryParseAllowedIntPref(raw['upNextWindowSec'], UP_NEXT_WINDOW_SECS),
            base.upNextWindowSec
        )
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
        maxBitrateCap: prefs.maxBitrateCap ? String(prefs.maxBitrateCap) : '',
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
 * Parse a JSON string or plain record of per-device partial preference overrides.
 * @param raw - JSON string or object map from Jellyfin CustomPrefs['deviceProfiles'].
 * @returns Frozen DeviceProfileMap capped to MAX_DEVICE_PROFILES validated entries.
 */
export function parseDeviceProfiles(raw: unknown): DeviceProfileMap {
    let parsed: unknown = raw;

    if (typeof raw === 'string') {
        if (raw.length > MAX_DEVICE_PROFILES_JSON_LENGTH) {
            return EMPTY_DEVICE_PROFILES;
        }

        const trimmed = raw.trim();

        if (!trimmed) {
            return EMPTY_DEVICE_PROFILES;
        }

        try {
            parsed = JSON.parse(trimmed) as unknown;
        } catch {
            return EMPTY_DEVICE_PROFILES;
        }
    }

    if (!isPlainRecord(parsed)) {
        return EMPTY_DEVICE_PROFILES;
    }

    const result: Record<string, Partial<ReceiverPreferences>> = {};
    let count = 0;
    let scanned = 0;

    for (const [rawKey, rawEntry] of Object.entries(parsed)) {
        if (scanned >= MAX_DEVICE_PROFILE_ENTRIES_SCANNED) {
            break;
        }

        scanned += 1;

        const normalizedKey = normalizeDeviceProfileKey(rawKey);

        if (!normalizedKey || BLOCKED_PROFILE_KEYS.has(normalizedKey)) {
            continue;
        }

        if (!isPlainRecord(rawEntry)) {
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
 * @returns -1 when a's key precedes b's key, otherwise 1.
 */
function compareEntryKey(
    a: readonly [string, unknown],
    b: readonly [string, unknown]
): number {
    return a[0] < b[0] ? -1 : 1;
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
    if (!deviceName) {
        return globalPrefs;
    }

    const normalizedTarget = normalizeDeviceProfileKey(deviceName);

    if (!normalizedTarget) {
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
        raw &&
        Object.prototype.hasOwnProperty.call(raw, DEVICE_PROFILES_PREF_KEY)
            ? raw[DEVICE_PROFILES_PREF_KEY]
            : undefined;
    const deviceProfiles = parseDeviceProfiles(rawProfiles);

    return Object.freeze({
        deviceProfiles,
        preferences
    });
}
