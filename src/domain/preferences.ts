export interface ReceiverPreferences {
    readonly ambientClock24h: boolean;
    readonly autoSkipIntro: boolean;
    readonly autoSkipRecap: boolean;
    readonly enableClientSubtitles: boolean;
    readonly enableHdr: boolean;
    readonly enableSurroundSound: boolean;
    readonly maxBitrateCap: number | null;
    readonly showCodecBadges: boolean;
    readonly showStatsOverlay: boolean;
    readonly showUpNext: boolean;
}

export const RECEIVER_PREFERENCES_CLIENT = 'tinkernorth-cast';
export const RECEIVER_PREFERENCES_ID = 'usersettings';

export const DEFAULT_RECEIVER_PREFERENCES: ReceiverPreferences = Object.freeze({
    ambientClock24h: false,
    autoSkipIntro: true,
    autoSkipRecap: false,
    enableClientSubtitles: true,
    enableHdr: true,
    enableSurroundSound: true,
    maxBitrateCap: null,
    showCodecBadges: true,
    showStatsOverlay: false,
    showUpNext: true
});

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
        enableClientSubtitles: parseBooleanPref(
            readBoolOrStr('enableClientSubtitles'),
            base.enableClientSubtitles
        ),
        enableHdr: parseBooleanPref(readBoolOrStr('enableHdr'), base.enableHdr),
        enableSurroundSound: parseBooleanPref(
            readBoolOrStr('enableSurroundSound'),
            base.enableSurroundSound
        ),
        maxBitrateCap: parseBitrateCap(typedBitrate, base.maxBitrateCap),
        showCodecBadges: parseBooleanPref(
            readBoolOrStr('showCodecBadges'),
            base.showCodecBadges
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
        enableClientSubtitles: String(prefs.enableClientSubtitles),
        enableHdr: String(prefs.enableHdr),
        enableSurroundSound: String(prefs.enableSurroundSound),
        maxBitrateCap: prefs.maxBitrateCap ? String(prefs.maxBitrateCap) : '',
        showCodecBadges: String(prefs.showCodecBadges),
        showStatsOverlay: String(prefs.showStatsOverlay),
        showUpNext: String(prefs.showUpNext)
    });
}
