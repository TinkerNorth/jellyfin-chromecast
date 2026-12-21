import { isRecord, readTrimmedString } from '../../domain/guards';
import type { SupportedLocale } from '../../domain/i18n';
import {
    DEVICE_PROFILES_PREF_KEY,
    RECEIVER_PREFERENCES_CLIENT,
    RECEIVER_PREFERENCES_ID,
    serializeDeviceProfiles,
    serializeReceiverPreferences,
    type DeviceProfileMap,
    type ReceiverPreferences
} from '../../domain/preferences';
import {
    formatRemoteSessionSummary,
    type ReachabilityLevel
} from '../../domain/settingsDiagnostics';
import { ts, type SettingsMessageKey } from '../../domain/settingsI18n';
import type {
    DisplayPreferencesDto,
    JellyfinSessionSummary,
    JellyfinSessionTrackOption,
    PublicSystemInfo
} from '../../jellyfin/types';
import type {
    ActiveRemoteSession,
    CastReceiverAppEntry,
    ConnectedSession,
    TinkerNorthSendStringPayload
} from './types';

export const TINKERNORTH_CAST_APP_ID = 'B6A716E6';
export const TINKERNORTH_CAST_APP_NAME = 'TinkerNorth';
export const LOCALE_STORAGE_KEY = 'tinkernorth-settings-locale';
export const THEME_STORAGE_KEY = 'tinkernorth-settings-theme';

export const DEFAULT_ACCENT_PICKER_HEX = '#88c0d0';
export const DEFAULT_POLL_INTERVAL_MS = 3_000;
export const DEFAULT_QUICK_CONNECT_TIMEOUT_MS = 300_000;
export const SETTINGS_CLIENT_DEVICE_ID = 'tinkernorth-cast-settings';
export const SUBTITLE_OFFSET_STEP_MS = 500;
export const MIN_CUSTOM_BITRATE_MBPS = 0.5;
export const MAX_CUSTOM_BITRATE_MBPS = 500;

export const EMPTY_TRACK_OPTIONS: readonly JellyfinSessionTrackOption[] =
    Object.freeze([]);

export const BLOCKED_PROFILE_KEYS: ReadonlySet<string> = new Set([
    '__proto__',
    'constructor',
    'prototype'
]);

export const PRESET_BITRATE_VALUES: ReadonlySet<string> = new Set([
    '',
    '3000000',
    '6000000',
    '10000000',
    '20000000',
    '40000000',
    '80000000',
    '120000000'
]);

export const PRESET_SUBTITLE_COLORS: ReadonlySet<string> = new Set([
    '#FFFFFF',
    '#FFE066',
    '#88C0D0',
    '#D8DEE9'
]);

export const SETTINGS_MESSAGE_KEYS: ReadonlySet<string> =
    new Set<SettingsMessageKey>([
        'ambientDateDesc',
        'ambientDateTitle',
        'apiTokenLabel',
        'authModeLabel',
        'authModePassword',
        'authModeQuickConnect',
        'authModeToken',
        'checkReachabilityButton',
        'connectButton',
        'connectHeading',
        'customAccentDefault',
        'customAccentDesc',
        'customAccentHexLabel',
        'customAccentLabel',
        'disconnectButton',
        'heroSubtitle',
        'heroTitle',
        'installReceiverButton',
        'languageAuto',
        'languageLabel',
        'liveRemoteBadge',
        'liveRemoteHeading',
        'liveRemoteOptInDesc',
        'liveRemoteOptInTitle',
        'liveRemoteSubtitle',
        'passwordLabel',
        'preferencesHeading',
        'privacyNote',
        'profileAddButton',
        'profileAddLabel',
        'profileAddPlaceholder',
        'profileGlobalDefault',
        'profileLabel',
        'profileRemoveButton',
        'profileScopeDeviceNote',
        'profileScopeGlobalNote',
        'quickConnectCancel',
        'quickConnectCodeLabel',
        'quickConnectHint',
        'remoteActiveTvLabel',
        'remoteApplySavedButton',
        'remoteAudioTrackLabel',
        'remoteCreateProfileButton',
        'remoteDisconnectButton',
        'remoteNextButton',
        'remoteNoTvsOption',
        'remotePlayPauseButton',
        'remotePreviewButton',
        'remotePreviousButton',
        'remoteReadOnlyNotice',
        'remoteReadOnlyTag',
        'remoteRefreshButton',
        'remoteRevertPreviewButton',
        'remoteSleepApplyButton',
        'remoteSleepTimerLabel',
        'remoteStopButton',
        'remoteSubtitleOffOption',
        'remoteSubtitleSyncLabel',
        'remoteSubtitleSyncResetButton',
        'remoteSubtitleTrackLabel',
        'remoteToggleStatsButton',
        'removeReceiverButton',
        'resetDefaultsButton',
        'saveButton',
        'sectionAmbient',
        'sectionAppearance',
        'sectionBinge',
        'sectionPlayback',
        'sectionSubtitles',
        'serverSetupHeading',
        'serverUrlLabel',
        'themeDark',
        'themeGroupLabel',
        'themeLight',
        'themeSystem',
        'usernameLabel'
    ]);

const RECEIVER_PREF_KEYS: readonly (keyof ReceiverPreferences)[] =
    Object.freeze([
        'ambientClock24h',
        'ambientFeedSource',
        'ambientMinimalMode',
        'ambientRotationSec',
        'autoPlayNext',
        'autoSkipIntro',
        'autoSkipOutro',
        'autoSkipRecap',
        'bufferProfile',
        'codecBadgeDurationSec',
        'customAccentHex',
        'disableDolbyVision',
        'disableHevc',
        'enableAssSubtitles',
        'enableCinemaIntros',
        'enableClientSubtitles',
        'enableHdr',
        'enablePgsSubtitles',
        'enableSurroundSound',
        'forceStereoDownmix',
        'loaderStyle',
        'lyricsFontSize',
        'maxBitrateCap',
        'maxResolutionCap',
        'pauseDimDelaySec',
        'pauseHudStyle',
        'photoKenBurns',
        'photoSlideshowSec',
        'showAmbientDate',
        'showAmbientFanart',
        'showCodecBadges',
        'showMusicVisualizer',
        'showOsdToasts',
        'showStatsOverlay',
        'showUpNext',
        'subtitleBgOpacity',
        'subtitleEdgeStyle',
        'subtitleFontSize',
        'subtitleHdrDimming',
        'subtitleOverrideMode',
        'subtitleTextColor',
        'subtitleVerticalOffset',
        'tvTheme',
        'uiScale',
        'upNextWindowSec'
    ]);

export const REACHABILITY_CLASS_BY_LEVEL: Readonly<
    Record<ReachabilityLevel, string>
> = Object.freeze({
    error: 'reachabilityError',
    info: 'reachabilityInfo',
    ok: 'reachabilityOk',
    warn: 'reachabilityWarn'
});

type MutablePartialReceiverPreferences = {
    -readonly [K in keyof ReceiverPreferences]?: ReceiverPreferences[K];
};

/**
 * Domain error surfaced directly to the companion settings status banner.
 */
export class SettingsAppError extends Error {
    /**
     * Create a SettingsAppError with a user-facing message.
     * @param message - Human-readable error explanation.
     */
    public constructor(message: string) {
        super(message);
        this.name = 'SettingsAppError';
    }
}

/**
 * Tracks DOM event listeners so dispose() tears down every subscription automatically.
 */
export class ListenerRegistry {
    private readonly cleanups: (() => void)[] = [];

    /**
     * Attach an event listener to target and register its symmetrical cleanup callback.
     * @param target - DOM EventTarget receiving the listener.
     * @param event - Event type name.
     * @param handler - Event listener callback.
     * @param options - Optional addEventListener options.
     */
    public add(
        target: EventTarget,
        event: string,
        handler: EventListenerOrEventListenerObject,
        options?: AddEventListenerOptions | boolean
    ): void {
        target.addEventListener(event, handler, options);
        this.cleanups.push(() => {
            target.removeEventListener(event, handler, options);
        });
    }

    /**
     * Remove every registered event listener and clear the internal registry.
     */
    public disposeAll(): void {
        for (const cleanup of this.cleanups) {
            cleanup();
        }

        this.cleanups.length = 0;
    }
}

/**
 * Copy a single preference key from target into diff when its value differs from base.
 * @param diff - Mutable partial preferences destination.
 * @param base - Global baseline ReceiverPreferences.
 * @param target - Profile-edited ReceiverPreferences.
 * @param key - Preference key to compare.
 */
function copyIfDifferent<K extends keyof ReceiverPreferences>(
    diff: Partial<Record<K, ReceiverPreferences[K]>>,
    base: Readonly<Record<K, ReceiverPreferences[K]>>,
    target: Readonly<Record<K, ReceiverPreferences[K]>>,
    key: K
): void {
    if (target[key] !== base[key]) {
        diff[key] = target[key];
    }
}

/**
 * Compute the minimal partial override record of keys where target differs from base.
 * @param base - Global baseline ReceiverPreferences.
 * @param target - Edited per-device ReceiverPreferences.
 * @returns Frozen partial override object containing only changed fields.
 */
export function diffReceiverPreferences(
    base: ReceiverPreferences,
    target: ReceiverPreferences
): Partial<ReceiverPreferences> {
    const diff: MutablePartialReceiverPreferences = {};

    for (const key of RECEIVER_PREF_KEYS) {
        copyIfDifferent(diff, base, target, key);
    }

    return Object.freeze(diff);
}

/**
 * Wrap a custom TinkerNorth Live Remote command payload inside a standard Jellyfin SendString GeneralCommand Arguments object.
 * @param payload - Custom TinkerNorth command payload to serialize under Arguments.String.
 * @returns Frozen GeneralCommand Arguments record compatible with Jellyfin's GeneralCommandType.SendString enum.
 */
export function buildTinkerNorthSendStringArgs(
    payload: TinkerNorthSendStringPayload
): Readonly<Record<string, string>> {
    return Object.freeze({
        String: JSON.stringify(payload)
    });
}

/**
 * Build the Jellyfin SendString GeneralCommand Arguments payload for SetSleepTimer handled by src/app/receiver.ts.
 * @param selection - Selected option value ('off' | 'end_of_item' | minute count string).
 * @returns Frozen SendString GeneralCommand Arguments record.
 */
export function buildSleepTimerCommandArgs(
    selection: string
): Readonly<Record<string, string>> {
    if (selection === 'off') {
        return buildTinkerNorthSendStringArgs({
            mode: 'off',
            tinkernorth: 'SetSleepTimer'
        });
    }

    if (selection === 'end_of_item') {
        return buildTinkerNorthSendStringArgs({
            mode: 'end_of_item',
            tinkernorth: 'SetSleepTimer'
        });
    }

    return buildTinkerNorthSendStringArgs({
        minutes: Number(selection),
        mode: 'minutes',
        tinkernorth: 'SetSleepTimer'
    });
}

/**
 * Resolve a nullable numeric metadata field with an ordered fallback.
 * @param primary - First candidate number.
 * @param fallback - Secondary candidate number.
 * @returns First non-nullish number, or null.
 */
function pickNullableNumber(
    primary: number | null | undefined,
    fallback: number | null | undefined
): number | null {
    return primary ?? fallback ?? null;
}

/**
 * Convert a validated JellyfinSessionSummary entry into a frozen ActiveRemoteSession.
 * @param entry - Raw JellyfinSessionSummary from JellyfinClient.
 * @param id - Validated trimmed session ID.
 * @param locale - Target SupportedLocale for session summary formatting.
 * @returns Frozen ActiveRemoteSession record.
 */
function toActiveRemoteSession(
    entry: JellyfinSessionSummary,
    id: string,
    locale: SupportedLocale
): ActiveRemoteSession {
    return Object.freeze({
        audioStreamIndex: pickNullableNumber(
            entry.audioStreamIndex,
            entry.PlayState?.AudioStreamIndex
        ),
        audioStreams: entry.audioStreams ?? EMPTY_TRACK_OPTIONS,
        id,
        positionTicks: pickNullableNumber(
            entry.positionTicks,
            entry.PlayState?.PositionTicks
        ),
        runtimeTicks: pickNullableNumber(
            entry.runtimeTicks,
            entry.NowPlayingItem?.RunTimeTicks
        ),
        subtitleStreamIndex: pickNullableNumber(
            entry.subtitleStreamIndex,
            entry.PlayState?.SubtitleStreamIndex
        ),
        subtitleStreams: entry.subtitleStreams ?? EMPTY_TRACK_OPTIONS,
        summary: formatRemoteSessionSummary(entry, locale),
        supportsRemoteControl: entry.SupportsRemoteControl !== false
    });
}

/**
 * Normalize and filter active Jellyfin Cast session summaries (both controllable and read-only live status).
 * @param sessions - Raw JellyfinSessionSummary list returned by JellyfinClient.getActiveCastSessions.
 * @param locale - Target SupportedLocale (defaults to 'en').
 * @returns Frozen array of ActiveRemoteSession items with valid non-empty IDs, track metadata, and remote-control capability.
 */
export function normalizeRemoteSessions(
    sessions: readonly JellyfinSessionSummary[],
    locale: SupportedLocale = 'en'
): readonly ActiveRemoteSession[] {
    const items: ActiveRemoteSession[] = [];

    for (const entry of sessions) {
        const id = entry.Id?.trim() ?? '';

        if (id.length === 0 || entry.DeviceId === SETTINGS_CLIENT_DEVICE_ID) {
            continue;
        }

        items.push(toActiveRemoteSession(entry, id, locale));
    }

    return Object.freeze(items);
}

/**
 * Validate and normalize a Jellyfin server URL restricted to http/https.
 * @param raw - User-entered server URL string.
 * @returns Normalized base URL without trailing slashes, or null if invalid.
 */
export function normalizeServerUrl(raw: string): string | null {
    const trimmed = raw.trim();

    if (trimmed.length === 0) {
        return null;
    }

    let parsed: URL;

    try {
        parsed = new URL(trimmed);
    } catch {
        return null;
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return null;
    }

    let end = parsed.href.length;

    while (parsed.href[end - 1] === '/') {
        end -= 1;
    }

    return parsed.href.slice(0, end);
}

/**
 * Build a Jellyfin MediaBrowser Authorization header for the companion settings app.
 * @param clientVersion - Package version string.
 * @param accessToken - Optional Jellyfin access token.
 * @returns Formatted Authorization header string.
 */
export function buildSettingsAuthHeader(
    clientVersion: string,
    accessToken?: string
): string {
    const entries: (readonly [string, string])[] = [
        ['Client', 'TinkerNorth Cast Settings'],
        ['Device', 'Web Companion'],
        ['DeviceId', SETTINGS_CLIENT_DEVICE_ID],
        ['Version', clientVersion]
    ];

    if (accessToken !== undefined && accessToken.length > 0) {
        entries.push(['Token', accessToken]);
    }

    const fields = entries
        .map(([key, value]) => `${key}="${encodeURIComponent(value)}"`)
        .join(', ');

    return `MediaBrowser ${fields}`;
}

/**
 * Parse an unknown JSON response into a safe frozen DisplayPreferencesDto.
 * @param payload - Decoded JSON payload from Jellyfin DisplayPreferences endpoint.
 * @returns Frozen DisplayPreferencesDto with validated CustomPrefs entries.
 */
export function parseDisplayPreferencesDto(
    payload: unknown
): DisplayPreferencesDto {
    if (!isRecord(payload)) {
        return Object.freeze({
            Client: RECEIVER_PREFERENCES_CLIENT,
            CustomPrefs: Object.freeze({}),
            Id: RECEIVER_PREFERENCES_ID
        });
    }

    const rawCustom = payload['CustomPrefs'];
    const customPrefs: Record<string, string | null> = {};

    if (isRecord(rawCustom)) {
        for (const [key, value] of Object.entries(rawCustom)) {
            if (typeof value === 'string' || value === null) {
                customPrefs[key] = value;
            }
        }
    }

    return Object.freeze({
        ...payload,
        Client:
            typeof payload['Client'] === 'string'
                ? payload['Client']
                : RECEIVER_PREFERENCES_CLIENT,
        CustomPrefs: Object.freeze(customPrefs),
        Id:
            typeof payload['Id'] === 'string'
                ? payload['Id']
                : RECEIVER_PREFERENCES_ID
    });
}

/**
 * Extract valid CastReceiverApplications entries from a Jellyfin ServerConfiguration record.
 * @param config - Raw Jellyfin ServerConfiguration JSON record.
 * @returns Frozen array of CastReceiverAppEntry entries.
 */
export function parseCastReceiverApplications(
    config: Readonly<Record<string, unknown>>
): readonly CastReceiverAppEntry[] {
    const rawList = config['CastReceiverApplications'];

    if (!Array.isArray(rawList)) {
        return Object.freeze([]);
    }

    const entries: CastReceiverAppEntry[] = [];

    for (const item of rawList) {
        if (!isRecord(item)) {
            continue;
        }

        const id = readTrimmedString(item['Id']);
        const name = readTrimmedString(item['Name']);

        if (id !== undefined && name !== undefined) {
            entries.push(Object.freeze({ Id: id, Name: name }));
        }
    }

    return Object.freeze(entries);
}

/**
 * Produce an updated ServerConfiguration record with TinkerNorth installed first or removed.
 * @param config - Existing Jellyfin ServerConfiguration JSON record.
 * @param action - 'install' to place TinkerNorth first, or 'remove' to strip it.
 * @returns Frozen updated ServerConfiguration record preserving all other server fields.
 */
export function buildUpdatedServerConfig(
    config: Readonly<Record<string, unknown>>,
    action: 'install' | 'remove'
): Readonly<Record<string, unknown>> {
    const existing = parseCastReceiverApplications(config);
    const withoutTinkerNorth = existing.filter(
        (entry) =>
            entry.Id.toUpperCase() !== TINKERNORTH_CAST_APP_ID.toUpperCase()
    );
    const nextApps: readonly CastReceiverAppEntry[] =
        action === 'install'
            ? Object.freeze([
                  Object.freeze({
                      Id: TINKERNORTH_CAST_APP_ID,
                      Name: TINKERNORTH_CAST_APP_NAME
                  }),
                  ...withoutTinkerNorth
              ])
            : Object.freeze(withoutTinkerNorth);

    return Object.freeze({
        ...config,
        CastReceiverApplications: nextApps
    });
}

/**
 * Merge serialized ReceiverPreferences and optional per-device profiles onto an existing DisplayPreferencesDto without dropping unrelated keys.
 * @param existing - Previously loaded DisplayPreferencesDto, if any.
 * @param prefs - Global ReceiverPreferences to serialize and persist.
 * @param deviceProfiles - Optional per-device profile override map to serialize under CustomPrefs['deviceProfiles'].
 * @returns Frozen DisplayPreferencesDto ready to POST back to Jellyfin.
 */
export function mergeDisplayPreferencesDto(
    existing: DisplayPreferencesDto | null,
    prefs: ReceiverPreferences,
    deviceProfiles?: DeviceProfileMap
): DisplayPreferencesDto {
    const serialized = serializeReceiverPreferences(prefs);
    const mergedCustomPrefs = Object.freeze({
        ...(existing?.CustomPrefs ?? {}),
        ...serialized,
        ...(deviceProfiles !== undefined
            ? {
                  [DEVICE_PROFILES_PREF_KEY]:
                      serializeDeviceProfiles(deviceProfiles)
              }
            : {})
    });

    return Object.freeze({
        ...existing,
        Client: RECEIVER_PREFERENCES_CLIENT,
        CustomPrefs: mergedCustomPrefs,
        Id: RECEIVER_PREFERENCES_ID
    });
}

/**
 * Build the DisplayPreferences API path for the TinkerNorth Cast receiver client.
 * @param userId - Authenticated Jellyfin user ID.
 * @returns Relative Jellyfin API path with query string.
 */
export function buildDisplayPreferencesPath(userId: string): string {
    const params = new URLSearchParams({
        client: RECEIVER_PREFERENCES_CLIENT,
        userId
    });

    return `DisplayPreferences/${RECEIVER_PREFERENCES_ID}?${params.toString()}`;
}

/**
 * Parse a Jellyfin AuthenticationResult payload into a validated owned session.
 * @param payload - Decoded JSON payload from password or Quick Connect auth.
 * @param fallbackUserName - Fallback display name when User.Name is absent.
 * @param serverUrl - Normalized Jellyfin server URL.
 * @param locale - Active SupportedLocale for localized error messages.
 * @returns Frozen ConnectedSession marked as owned by this companion page.
 */
export function parseAuthResult(
    payload: unknown,
    fallbackUserName: string,
    serverUrl: string,
    locale: SupportedLocale
): ConnectedSession {
    if (!isRecord(payload)) {
        throw new SettingsAppError(ts('errUnexpectedAuthResponse', locale));
    }

    const userRecord = isRecord(payload['User']) ? payload['User'] : null;
    const policyRecord =
        userRecord !== null && isRecord(userRecord['Policy'])
            ? userRecord['Policy']
            : null;
    const isAdmin = policyRecord?.['IsAdministrator'] === true;
    const accessToken =
        typeof payload['AccessToken'] === 'string'
            ? payload['AccessToken']
            : '';
    const userId =
        userRecord !== null && typeof userRecord['Id'] === 'string'
            ? userRecord['Id']
            : '';
    const userName =
        userRecord !== null && typeof userRecord['Name'] === 'string'
            ? userRecord['Name']
            : fallbackUserName;

    if (accessToken.length === 0 || userId.length === 0) {
        throw new SettingsAppError(ts('errUnexpectedAuthResponse', locale));
    }

    return Object.freeze({
        accessToken,
        isAdmin,
        ownsSession: true,
        serverUrl,
        userId,
        userName
    });
}

/**
 * Parse a Jellyfin Users/Me payload into a validated non-owned ConnectedSession.
 * @param payload - Decoded JSON payload from Users/Me.
 * @param accessToken - Caller-provided Jellyfin user access token.
 * @param serverUrl - Normalized Jellyfin server URL.
 * @param locale - Active SupportedLocale for localized error messages.
 * @returns Frozen ConnectedSession marked as non-owned.
 */
export function parseTokenUserResult(
    payload: unknown,
    accessToken: string,
    serverUrl: string,
    locale: SupportedLocale
): ConnectedSession {
    const policyRecord =
        isRecord(payload) && isRecord(payload['Policy'])
            ? payload['Policy']
            : null;
    const isAdmin = policyRecord?.['IsAdministrator'] === true;
    const userId =
        isRecord(payload) && typeof payload['Id'] === 'string'
            ? payload['Id']
            : '';
    const userName =
        isRecord(payload) && typeof payload['Name'] === 'string'
            ? payload['Name']
            : 'Jellyfin User';

    if (userId.length === 0) {
        throw new SettingsAppError(ts('errTokenUserUnknown', locale));
    }

    return Object.freeze({
        accessToken,
        isAdmin,
        ownsSession: false,
        serverUrl,
        userId,
        userName
    });
}

/**
 * Narrow an unknown System/Info/Public JSON payload into a safe frozen PublicSystemInfo.
 * @param payload - Decoded JSON response from System/Info/Public.
 * @returns Frozen PublicSystemInfo record, or null when payload lacks identifying Jellyfin fields.
 */
export function parsePublicSystemInfo(
    payload: unknown
): PublicSystemInfo | null {
    if (!isRecord(payload)) {
        return null;
    }

    const id = readTrimmedString(payload['Id']);
    const productName = readTrimmedString(payload['ProductName']);
    const serverName = readTrimmedString(payload['ServerName']);
    const version = readTrimmedString(payload['Version']);

    if (
        id === undefined &&
        productName === undefined &&
        serverName === undefined &&
        version === undefined
    ) {
        return null;
    }

    return Object.freeze({
        ...(id !== undefined ? { Id: id } : {}),
        ...(productName !== undefined ? { ProductName: productName } : {}),
        ...(serverName !== undefined ? { ServerName: serverName } : {}),
        ...(version !== undefined ? { Version: version } : {})
    });
}
