export type LoaderStyleId =
    | 'dual-relay'
    | 'dual-swap'
    | 'pulse-tn'
    | 'ring-nord'
    | 'shimmer-dual'
    | 'shimmer-nord';

export const LOADER_STYLE_IDS: readonly LoaderStyleId[] = Object.freeze([
    'shimmer-nord',
    'shimmer-dual',
    'ring-nord',
    'pulse-tn',
    'dual-relay',
    'dual-swap'
]);

export interface ReceiverPreferences {
    readonly ambientClock24h: boolean;
    readonly autoSkipIntro: boolean;
    readonly autoSkipRecap: boolean;
    readonly enableCinemaIntros: boolean;
    readonly enableClientSubtitles: boolean;
    readonly enableHdr: boolean;
    readonly enableSurroundSound: boolean;
    readonly loaderStyle: LoaderStyleId;
    readonly maxBitrateCap: number | null;
    readonly pauseDimDelaySec: number;
    readonly photoKenBurns: boolean;
    readonly photoSlideshowSec: number;
    readonly showAmbientFanart: boolean;
    readonly showCodecBadges: boolean;
    readonly showOsdToasts: boolean;
    readonly showStatsOverlay: boolean;
    readonly showUpNext: boolean;
}

export const RECEIVER_PREFERENCES_CLIENT = 'tinkernorth-cast';
export const RECEIVER_PREFERENCES_ID = 'usersettings';

export const DEFAULT_RECEIVER_PREFERENCES: ReceiverPreferences = Object.freeze({
    ambientClock24h: false,
    autoSkipIntro: true,
    autoSkipRecap: false,
    enableCinemaIntros: false,
    enableClientSubtitles: true,
    enableHdr: true,
    enableSurroundSound: true,
    loaderStyle: 'shimmer-nord',
    maxBitrateCap: null,
    pauseDimDelaySec: 120,
    photoKenBurns: true,
    photoSlideshowSec: 8,
    showAmbientFanart: true,
    showCodecBadges: true,
    showOsdToasts: true,
    showStatsOverlay: false,
    showUpNext: true
});

const VALID_PAUSE_DIM_DELAYS: readonly number[] = Object.freeze([
    0, 60, 120, 300
]);
const VALID_PHOTO_SLIDESHOW_SECS: readonly number[] = Object.freeze([
    0, 5, 8, 12, 20
]);

/**
 * Parse a stringified boolean preference with a deterministic fallback.
 * @param raw - Raw string or null value from Jellyfin CustomPrefs or message.
 * @param fallback - Default boolean when unset or malformed.
 * @returns Parsed boolean value.
 */
function parseBooleanPref(
    raw: boolean | string | null | undefined,
    fallback: boolean
): boolean {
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

    return fallback;
}

/**
 * Parse an optional positive integer bitrate ceiling from CustomPrefs or JSON.
 * @param raw - Raw bitrate value (number or numeric string).
 * @param fallback - Default bitrate cap.
 * @returns Positive finite integer bitrate or null.
 */
function parseBitrateCap(
    raw: number | string | null | undefined,
    fallback: number | null
): number | null {
    if (raw === null || raw === '') {
        return null;
    }

    if (typeof raw === 'number') {
        return Number.isFinite(raw) && raw > 0 ? Math.round(raw) : fallback;
    }

    if (typeof raw === 'string') {
        const parsed = Number(raw.trim());

        if (Number.isFinite(parsed) && parsed > 0) {
            return Math.round(parsed);
        }

        if (raw.trim() === '0') {
            return null;
        }
    }

    return fallback;
}

/**
 * Parse a loader style identifier against the allowlisted LoaderStyleId values.
 * @param raw - Raw unknown preference value.
 * @param fallback - Base LoaderStyleId when unset or unrecognized.
 * @returns Valid LoaderStyleId.
 */
function parseLoaderStyle(
    raw: unknown,
    fallback: LoaderStyleId
): LoaderStyleId {
    if (typeof raw !== 'string') {
        return fallback;
    }

    const normalized = raw.trim().toLowerCase();

    for (const candidate of LOADER_STYLE_IDS) {
        if (candidate === normalized) {
            return candidate;
        }
    }

    return fallback;
}

/**
 * Parse an allowlisted integer preference value from a number or numeric string.
 * @param raw - Raw unknown preference value.
 * @param allowed - Allowed discrete numeric values.
 * @param fallback - Base value when unset or invalid.
 * @returns Matching allowed numeric value or fallback.
 */
function parseAllowedIntPref(
    raw: unknown,
    allowed: readonly number[],
    fallback: number
): number {
    let parsed: number;

    if (typeof raw === 'number') {
        parsed = raw;
    } else if (typeof raw === 'string') {
        const trimmed = raw.trim();

        if (!trimmed) {
            return fallback;
        }

        parsed = Number(trimmed);
    } else {
        return fallback;
    }

    return allowed.includes(parsed) ? parsed : fallback;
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

    const readBoolOrStr = (
        key: string
    ): boolean | string | null | undefined => {
        const value = raw[key];

        if (
            typeof value === 'boolean' ||
            typeof value === 'string' ||
            value === null
        ) {
            return value;
        }

        return undefined;
    };

    const rawBitrate = raw['maxBitrateCap'];
    const typedBitrate =
        typeof rawBitrate === 'number' ||
        typeof rawBitrate === 'string' ||
        rawBitrate === null
            ? rawBitrate
            : undefined;

    return Object.freeze({
        ambientClock24h: parseBooleanPref(
            readBoolOrStr('ambientClock24h'),
            base.ambientClock24h
        ),
        autoSkipIntro: parseBooleanPref(
            readBoolOrStr('autoSkipIntro'),
            base.autoSkipIntro
        ),
        autoSkipRecap: parseBooleanPref(
            readBoolOrStr('autoSkipRecap'),
            base.autoSkipRecap
        ),
        enableCinemaIntros: parseBooleanPref(
            readBoolOrStr('enableCinemaIntros'),
            base.enableCinemaIntros
        ),
        enableClientSubtitles: parseBooleanPref(
            readBoolOrStr('enableClientSubtitles'),
            base.enableClientSubtitles
        ),
        enableHdr: parseBooleanPref(readBoolOrStr('enableHdr'), base.enableHdr),
        enableSurroundSound: parseBooleanPref(
            readBoolOrStr('enableSurroundSound'),
            base.enableSurroundSound
        ),
        loaderStyle: parseLoaderStyle(raw['loaderStyle'], base.loaderStyle),
        maxBitrateCap: parseBitrateCap(typedBitrate, base.maxBitrateCap),
        pauseDimDelaySec: parseAllowedIntPref(
            raw['pauseDimDelaySec'],
            VALID_PAUSE_DIM_DELAYS,
            base.pauseDimDelaySec
        ),
        photoKenBurns: parseBooleanPref(
            readBoolOrStr('photoKenBurns'),
            base.photoKenBurns
        ),
        photoSlideshowSec: parseAllowedIntPref(
            raw['photoSlideshowSec'],
            VALID_PHOTO_SLIDESHOW_SECS,
            base.photoSlideshowSec
        ),
        showAmbientFanart: parseBooleanPref(
            readBoolOrStr('showAmbientFanart'),
            base.showAmbientFanart
        ),
        showCodecBadges: parseBooleanPref(
            readBoolOrStr('showCodecBadges'),
            base.showCodecBadges
        ),
        showOsdToasts: parseBooleanPref(
            readBoolOrStr('showOsdToasts'),
            base.showOsdToasts
        ),
        showStatsOverlay: parseBooleanPref(
            readBoolOrStr('showStatsOverlay'),
            base.showStatsOverlay
        ),
        showUpNext: parseBooleanPref(
            readBoolOrStr('showUpNext'),
            base.showUpNext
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
        autoSkipIntro: String(prefs.autoSkipIntro),
        autoSkipRecap: String(prefs.autoSkipRecap),
        enableCinemaIntros: String(prefs.enableCinemaIntros),
        enableClientSubtitles: String(prefs.enableClientSubtitles),
        enableHdr: String(prefs.enableHdr),
        enableSurroundSound: String(prefs.enableSurroundSound),
        loaderStyle: prefs.loaderStyle,
        maxBitrateCap: prefs.maxBitrateCap ? String(prefs.maxBitrateCap) : '',
        pauseDimDelaySec: String(prefs.pauseDimDelaySec),
        photoKenBurns: String(prefs.photoKenBurns),
        photoSlideshowSec: String(prefs.photoSlideshowSec),
        showAmbientFanart: String(prefs.showAmbientFanart),
        showCodecBadges: String(prefs.showCodecBadges),
        showOsdToasts: String(prefs.showOsdToasts),
        showStatsOverlay: String(prefs.showStatsOverlay),
        showUpNext: String(prefs.showUpNext)
    });
}
