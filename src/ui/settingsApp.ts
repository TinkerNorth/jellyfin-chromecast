import type { SupportedLocale } from '../domain/i18n';
import {
    DEFAULT_RECEIVER_PREFERENCES,
    DEVICE_PROFILES_PREF_KEY,
    LOADER_STYLE_IDS,
    MAX_DEVICE_PROFILES,
    normalizeCustomAccentHex,
    normalizeDeviceProfileKey,
    parseCustomPrefsBundle,
    parseDeviceProfiles,
    parseReceiverPreferences,
    RECEIVER_PREFERENCES_CLIENT,
    RECEIVER_PREFERENCES_ID,
    resolveDevicePreferences,
    serializeDeviceProfiles,
    serializeReceiverPreferences,
    TV_THEME_IDS,
    type DeviceProfileMap,
    type LoaderStyleId,
    type ReceiverPreferences,
    type TvThemeId
} from '../domain/preferences';
import {
    buildConsoleInstallSnippet,
    evaluateCastReachability,
    evaluatePreferenceDiagnostics,
    formatRemoteSessionSummary,
    isMixedContentBlocked,
    type ReachabilityCheckItem,
    type ReachabilityLevel,
    type RemoteSessionDisplay
} from '../domain/settingsDiagnostics';
import {
    normalizeSettingsLocalePreference,
    resolveSettingsLocale,
    ts,
    type SettingsLocalePreference,
    type SettingsMessageKey
} from '../domain/settingsI18n';
import {
    buildServerUrl,
    createJellyfinClient,
    createTimeoutSignal,
    DEFAULT_REQUEST_TIMEOUT_MS,
    JellyfinHttpError,
    JellyfinTimeoutError,
    type FetchFn,
    type JellyfinClient
} from '../jellyfin/client';
import type {
    DisplayPreferencesDto,
    JellyfinPlaystateCommand,
    JellyfinSessionSummary,
    JellyfinSessionTrackOption,
    PublicSystemInfo,
    QuickConnectAuthRequest
} from '../jellyfin/types';

export const TINKERNORTH_CAST_APP_ID = 'B6A716E6';
export const TINKERNORTH_CAST_APP_NAME = 'TinkerNorth';
export const LOCALE_STORAGE_KEY = 'tinkernorth-settings-locale';
export const THEME_STORAGE_KEY = 'tinkernorth-settings-theme';

export type AuthMode = 'password' | 'quickconnect' | 'token';

export type StatusTone = 'error' | 'info' | 'success';

export type ThemeMode = 'dark' | 'light' | 'system';

export type TinkerNorthSendStringPayload =
    | Readonly<{
          patch: Partial<ReceiverPreferences>;
          tinkernorth: 'PreviewPreferences';
      }>
    | Readonly<{
          tinkernorth: 'ReloadPreferences';
      }>
    | Readonly<{
          minutes: number;
          mode: 'minutes';
          tinkernorth: 'SetSleepTimer';
      }>
    | Readonly<{
          mode: 'end_of_item' | 'off';
          tinkernorth: 'SetSleepTimer';
      }>
    | Readonly<{
          deltaMs?: number;
          offsetMs?: number;
          tinkernorth: 'SetSubtitleOffset';
      }>;

export interface CastReceiverAppEntry {
    readonly Id: string;
    readonly Name: string;
}

export interface SettingsAppDependencies {
    readonly clientVersion: string;
    readonly copyText?: (text: string) => Promise<void>;
    readonly createClient?: typeof createJellyfinClient;
    readonly doc: Document;
    readonly fetchFn?: FetchFn;
    readonly nowMs?: () => number;
    readonly pageProtocol?: string;
    readonly pollIntervalMs?: number;
    readonly quickConnectTimeoutMs?: number;
    readonly requestTimeoutMs?: number;
}

export interface SettingsAppState {
    readonly authMode: AuthMode;
    readonly busy: boolean;
    readonly connected: boolean;
}

export interface SettingsAppHandle {
    readonly dispose: () => void;
    readonly getState: () => SettingsAppState;
}

interface ConnectedSession {
    readonly accessToken: string;
    readonly isAdmin: boolean;
    readonly ownsSession: boolean;
    readonly serverUrl: string;
    readonly userId: string;
    readonly userName: string;
}

interface LiveRemoteHandle {
    readonly client: JellyfinClient;
    readonly userId: string;
}

export interface ActiveRemoteSession {
    readonly audioStreamIndex: number | null;
    readonly audioStreams: readonly JellyfinSessionTrackOption[];
    readonly id: string;
    readonly positionTicks: number | null;
    readonly runtimeTicks: number | null;
    readonly subtitleStreamIndex: number | null;
    readonly subtitleStreams: readonly JellyfinSessionTrackOption[];
    readonly summary: RemoteSessionDisplay;
    readonly supportsRemoteControl: boolean;
}

type MutablePartialReceiverPreferences = {
    -readonly [K in keyof ReceiverPreferences]?: ReceiverPreferences[K];
};

const DEFAULT_ACCENT_PICKER_HEX = '#88c0d0';
const DEFAULT_POLL_INTERVAL_MS = 3_000;
const DEFAULT_QUICK_CONNECT_TIMEOUT_MS = 300_000;
const EMPTY_TRACK_OPTIONS: readonly JellyfinSessionTrackOption[] =
    Object.freeze([]);
const SETTINGS_CLIENT_DEVICE_ID = 'tinkernorth-cast-settings';
const SUBTITLE_OFFSET_STEP_MS = 500;
const BLOCKED_PROFILE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const MIXED_CONTENT_ERROR_MESSAGE =
    'This HTTPS page cannot connect to an http:// server due to browser mixed-content rules. Use the Jellyfin Web Console snippet below or switch your server to HTTPS.';
const TIMEOUT_ERROR_MESSAGE =
    'Timed out contacting the Jellyfin server. Check the URL and network access.';
const UNREACHABLE_ERROR_MESSAGE =
    'Unable to reach the Jellyfin server. Verify the URL, network access, and HTTPS/CORS configuration.';

const PRESET_BITRATE_VALUES = new Set([
    '',
    '3000000',
    '6000000',
    '10000000',
    '20000000',
    '40000000',
    '80000000',
    '120000000'
]);

const PRESET_SUBTITLE_COLORS = new Set([
    '#FFFFFF',
    '#FFE066',
    '#88C0D0',
    '#D8DEE9'
]);

const SETTINGS_MESSAGE_KEYS: ReadonlySet<string> = new Set<SettingsMessageKey>([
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

const REACHABILITY_CLASS_BY_LEVEL: Readonly<Record<ReachabilityLevel, string>> =
    Object.freeze({
        error: 'reachabilityError',
        info: 'reachabilityInfo',
        ok: 'reachabilityOk',
        warn: 'reachabilityWarn'
    });

/**
 * Domain error surfaced directly to the companion settings status banner.
 */
class SettingsAppError extends Error {
    /**
     * Create a SettingsAppError with a user-facing message.
     * @param message - Human-readable error explanation.
     */
    constructor(message: string) {
        super(message);
        this.name = 'SettingsAppError';
    }
}

/**
 * Narrow an unknown value to a plain key-value record.
 * @param value - Unknown JSON value.
 * @returns True when value is a non-null non-array object.
 */
function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Check whether a thrown error represents an aborted fetch request.
 * @param error - Unknown thrown value.
 * @returns True when error is an AbortError.
 */
function isAbortError(error: unknown): boolean {
    return error instanceof Error && error.name === 'AbortError';
}

/**
 * Construct an AbortError instance for cooperative cancellation.
 * @returns Error instance named AbortError.
 */
function createAbortError(): Error {
    const error = new Error('The operation was aborted.');

    error.name = 'AbortError';

    return error;
}

/**
 * Wait for ms milliseconds unless aborted by signal, clearing the timer immediately on abort.
 * @param ms - Delay duration in milliseconds.
 * @param signal - AbortSignal that cancels the wait immediately.
 * @returns Promise resolving after ms or rejecting with AbortError.
 */
function sleep(ms: number, signal: AbortSignal): Promise<void> {
    if (signal.aborted) {
        return Promise.reject(createAbortError());
    }

    return new Promise<void>((resolve, reject) => {
        const onAbort = (): void => {
            clearTimeout(timer);
            reject(createAbortError());
        };
        const timer = setTimeout(() => {
            signal.removeEventListener('abort', onAbort);
            resolve();
        }, ms);

        signal.addEventListener('abort', onAbort, { once: true });
    });
}

/**
 * Convert an HTTP failure status into a clear user-facing error.
 * @param status - HTTP response status code.
 * @returns SettingsAppError instance.
 */
function createHttpError(status: number): SettingsAppError {
    if (status === 401 || status === 403) {
        return new SettingsAppError(
            'Authentication failed. Check your server credentials and try again.'
        );
    }

    return new SettingsAppError(`Jellyfin server returned HTTP ${status}.`);
}

/**
 * Convert known domain, HTTP, or timeout errors into a user-facing SettingsAppError.
 * @param error - Unknown thrown error.
 * @returns SettingsAppError when recognized, or null for generic network failures.
 */
function toSettingsError(error: unknown): SettingsAppError | null {
    if (error instanceof SettingsAppError) {
        return error;
    }

    if (error instanceof JellyfinHttpError) {
        return createHttpError(error.status);
    }

    if (error instanceof JellyfinTimeoutError) {
        return new SettingsAppError(TIMEOUT_ERROR_MESSAGE);
    }

    return null;
}

/**
 * Copy text using the hosting Document's Clipboard API when available.
 * @param doc - Target Document instance.
 * @param text - Text content to write to the clipboard.
 * @returns Promise resolving on copy success or rejecting when unavailable.
 */
async function copyWithDocumentClipboard(
    doc: Document,
    text: string
): Promise<void> {
    const clipboard: Partial<Clipboard> | undefined =
        doc.defaultView?.navigator.clipboard;

    if (typeof clipboard?.writeText !== 'function') {
        throw new Error('Clipboard API is unavailable.');
    }

    await clipboard.writeText(text);
}

/**
 * Read the persisted color theme preference from localStorage safely.
 * @param doc - Hosting Document instance.
 * @returns Valid ThemeMode, defaulting to 'system'.
 */
function readStoredTheme(doc: Document): ThemeMode {
    try {
        const raw = doc.defaultView?.localStorage.getItem(THEME_STORAGE_KEY);

        if (raw === 'dark' || raw === 'light' || raw === 'system') {
            return raw;
        }
    } catch {
        return 'system';
    }

    return 'system';
}

/**
 * Persist the selected color theme preference to localStorage safely.
 * @param doc - Hosting Document instance.
 * @param theme - ThemeMode value to store.
 */
function writeStoredTheme(doc: Document, theme: ThemeMode): void {
    try {
        doc.defaultView?.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
        return;
    }
}

/**
 * Read the persisted settings UI language preference from localStorage safely.
 * @param doc - Hosting Document instance.
 * @returns Valid SettingsLocalePreference, defaulting to 'auto'.
 */
function readStoredLocale(doc: Document): SettingsLocalePreference {
    try {
        return normalizeSettingsLocalePreference(
            doc.defaultView?.localStorage.getItem(LOCALE_STORAGE_KEY)
        );
    } catch {
        return 'auto';
    }
}

/**
 * Persist the selected settings UI language preference to localStorage safely.
 * @param doc - Hosting Document instance.
 * @param locale - SettingsLocalePreference value to store.
 */
function writeStoredLocale(
    doc: Document,
    locale: SettingsLocalePreference
): void {
    try {
        doc.defaultView?.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
    } catch {
        return;
    }
}

/**
 * Narrow an arbitrary attribute value to a valid SettingsMessageKey.
 * @param key - Candidate i18n message key string.
 * @returns True when key exists in the settings localization catalog.
 */
function isSettingsMessageKey(key: string): key is SettingsMessageKey {
    return SETTINGS_MESSAGE_KEYS.has(key);
}

/**
 * Apply translated strings for a specific data-i18n* attribute across a Document.
 * @param doc - Target Document instance.
 * @param attribute - Data attribute name (e.g. 'data-i18n').
 * @param applyValue - Callback applying the translated string to each matched element.
 * @param locale - Effective SupportedLocale.
 */
function applyI18nAttribute(
    doc: Document,
    attribute: string,
    applyValue: (element: Element, text: string) => void,
    locale: SupportedLocale
): void {
    for (const element of doc.querySelectorAll(`[${attribute}]`)) {
        const key = element.getAttribute(attribute);

        if (key && isSettingsMessageKey(key)) {
            applyValue(element, ts(key, locale));
        }
    }
}

/**
 * Apply companion settings translations and document language attribute for the active locale.
 * @param doc - Target Document instance.
 * @param locale - Effective SupportedLocale ('de' | 'en' | 'es' | 'fr').
 */
export function applySettingsLocaleToDocument(
    doc: Document,
    locale: SupportedLocale
): void {
    doc.documentElement.lang = locale;
    applyI18nAttribute(
        doc,
        'data-i18n',
        (element, text) => {
            element.textContent = text;
        },
        locale
    );
    applyI18nAttribute(
        doc,
        'data-i18n-aria-label',
        (element, text) => {
            element.setAttribute('aria-label', text);
        },
        locale
    );
    applyI18nAttribute(
        doc,
        'data-i18n-placeholder',
        (element, text) => {
            element.setAttribute('placeholder', text);
        },
        locale
    );
}

/**
 * Resolve a required HTMLElement by selector or throw a descriptive ReferenceError.
 * @param doc - Target Document.
 * @param selector - CSS selector string.
 * @returns Matched HTMLElement.
 */
function requireElement(doc: Document, selector: string): HTMLElement {
    const element = doc.querySelector<HTMLElement>(selector);

    if (!element) {
        throw new ReferenceError(`Missing required DOM element: ${selector}`);
    }

    return element;
}

/**
 * Resolve a required HTMLElement matching a concrete DOM constructor or throw.
 * @param doc - Target Document.
 * @param selector - CSS selector string.
 * @param ctor - Expected HTMLElement subclass constructor.
 * @returns Matched element instance.
 */
function requireTypedElement<T extends HTMLElement>(
    doc: Document,
    selector: string,
    ctor: abstract new (...args: never[]) => T
): T {
    const element = doc.querySelector(selector);

    if (!(element instanceof ctor)) {
        throw new ReferenceError(`Missing required DOM element: ${selector}`);
    }

    return element;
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
 * Normalize and filter active Jellyfin Cast session summaries (both controllable and read-only live status).
 * @param sessions - Raw JellyfinSessionSummary list returned by JellyfinClient.getActiveCastSessions.
 * @returns Frozen array of ActiveRemoteSession items with valid non-empty IDs, track metadata, and remote-control capability.
 */
export function normalizeRemoteSessions(
    sessions: readonly JellyfinSessionSummary[]
): readonly ActiveRemoteSession[] {
    const items: ActiveRemoteSession[] = [];

    for (const entry of sessions) {
        const id = entry.Id?.trim() ?? '';

        if (!id || entry.DeviceId === SETTINGS_CLIENT_DEVICE_ID) {
            continue;
        }

        items.push(
            Object.freeze({
                audioStreamIndex:
                    entry.audioStreamIndex ??
                    entry.PlayState?.AudioStreamIndex ??
                    null,
                audioStreams: entry.audioStreams ?? EMPTY_TRACK_OPTIONS,
                id,
                positionTicks:
                    entry.positionTicks ??
                    entry.PlayState?.PositionTicks ??
                    null,
                runtimeTicks:
                    entry.runtimeTicks ??
                    entry.NowPlayingItem?.RunTimeTicks ??
                    null,
                subtitleStreamIndex:
                    entry.subtitleStreamIndex ??
                    entry.PlayState?.SubtitleStreamIndex ??
                    null,
                subtitleStreams: entry.subtitleStreams ?? EMPTY_TRACK_OPTIONS,
                summary: formatRemoteSessionSummary(entry),
                supportsRemoteControl: entry.SupportsRemoteControl !== false
            })
        );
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

    if (!trimmed) {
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

    if (accessToken) {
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

        const id = typeof item['Id'] === 'string' ? item['Id'].trim() : '';
        const name =
            typeof item['Name'] === 'string' ? item['Name'].trim() : '';

        if (id && name) {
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
function buildDisplayPreferencesPath(userId: string): string {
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
 * @returns Frozen ConnectedSession marked as owned by this companion page.
 */
function parseAuthResult(
    payload: unknown,
    fallbackUserName: string,
    serverUrl: string
): ConnectedSession {
    if (!isRecord(payload)) {
        throw new SettingsAppError(
            'Unexpected authentication response from Jellyfin server.'
        );
    }

    const userRecord = isRecord(payload['User']) ? payload['User'] : null;
    const policyRecord =
        userRecord && isRecord(userRecord['Policy'])
            ? userRecord['Policy']
            : null;
    const isAdmin = policyRecord?.['IsAdministrator'] === true;
    const accessToken =
        typeof payload['AccessToken'] === 'string'
            ? payload['AccessToken']
            : '';
    const userId =
        userRecord && typeof userRecord['Id'] === 'string'
            ? userRecord['Id']
            : '';
    const userName =
        userRecord && typeof userRecord['Name'] === 'string'
            ? userRecord['Name']
            : fallbackUserName;

    if (!accessToken || !userId) {
        throw new SettingsAppError(
            'Unexpected authentication response from Jellyfin server.'
        );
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
 * Decode a Response JSON body while racing against an AbortSignal without leaking unhandled rejections.
 * @param response - Fetch Response whose JSON body should be parsed.
 * @param signal - AbortSignal bounding body read duration and cancellation.
 * @returns Parsed JSON payload.
 */
async function readJsonWithSignal(
    response: Response,
    signal: AbortSignal
): Promise<unknown> {
    if (signal.aborted) {
        throw createAbortError();
    }

    const cleanupListeners: (() => void)[] = [];
    const abortPromise = new Promise<never>((_resolve, reject) => {
        const onAbort = (): void => {
            reject(createAbortError());
        };

        cleanupListeners.push(() => {
            signal.removeEventListener('abort', onAbort);
        });
        signal.addEventListener('abort', onAbort, { once: true });
    });
    const jsonPromise: Promise<unknown> = response.json();

    void (async (): Promise<void> => {
        try {
            await jsonPromise;
        } catch {
            return;
        }
    })();

    try {
        return await Promise.race([jsonPromise, abortPromise]);
    } finally {
        for (const removeListener of cleanupListeners) {
            removeListener();
        }
    }
}

/**
 * Extract a trimmed non-empty string property from a plain JSON record.
 * @param record - Plain key-value record.
 * @param key - Property name to read.
 * @returns Trimmed non-empty string, or undefined when missing or blank.
 */
function readNonEmptyString(
    record: Readonly<Record<string, unknown>>,
    key: string
): string | undefined {
    const value = record[key];

    if (typeof value !== 'string') {
        return undefined;
    }

    const trimmed = value.trim();

    return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Narrow an unknown System/Info/Public JSON payload into a safe frozen PublicSystemInfo.
 * @param payload - Decoded JSON response from System/Info/Public.
 * @returns Frozen PublicSystemInfo record, or null when payload lacks identifying Jellyfin fields.
 */
function parsePublicSystemInfo(payload: unknown): PublicSystemInfo | null {
    if (!isRecord(payload)) {
        return null;
    }

    const id = readNonEmptyString(payload, 'Id');
    const productName = readNonEmptyString(payload, 'ProductName');
    const serverName = readNonEmptyString(payload, 'ServerName');
    const version = readNonEmptyString(payload, 'Version');

    if (!id && !productName && !serverName && !version) {
        return null;
    }

    return Object.freeze({
        ...(id ? { Id: id } : {}),
        ...(productName ? { ProductName: productName } : {}),
        ...(serverName ? { ServerName: serverName } : {}),
        ...(version ? { Version: version } : {})
    });
}

/**
 * Mount the dependency-injected Receiver Settings Companion UI onto a Document.
 * @param deps - Injected document, package version, and optional runtime dependencies.
 * @returns Frozen SettingsAppHandle with dispose() and state inspection.
 */
export function mountSettingsApp(
    deps: SettingsAppDependencies
): SettingsAppHandle {
    const { clientVersion, doc } = deps;
    const fetchFn: FetchFn =
        deps.fetchFn ??
        ((input, init): Promise<Response> => fetch(input, init));
    const copyText: (text: string) => Promise<void> =
        deps.copyText ??
        ((text: string): Promise<void> => copyWithDocumentClipboard(doc, text));
    const createClient: typeof createJellyfinClient =
        deps.createClient ?? createJellyfinClient;
    const nowMs: () => number = deps.nowMs ?? ((): number => Date.now());
    const pageProtocol =
        deps.pageProtocol ?? doc.defaultView?.location.protocol ?? '';
    const pollIntervalMs = deps.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    const quickConnectTimeoutMs =
        deps.quickConnectTimeoutMs ?? DEFAULT_QUICK_CONNECT_TIMEOUT_MS;
    const requestTimeoutMs =
        deps.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    const consoleSnippet = buildConsoleInstallSnippet(
        TINKERNORTH_CAST_APP_ID,
        TINKERNORTH_CAST_APP_NAME
    );

    const elements = {
        accentSwatchButtons: Object.freeze(
            Array.from(
                doc.querySelectorAll<HTMLButtonElement>('.accentSwatchBtn')
            )
        ),
        ambientClock24h: requireTypedElement(
            doc,
            '#pref-ambient-clock-24h',
            HTMLInputElement
        ),
        ambientFeedSourceSelect: requireTypedElement(
            doc,
            '#pref-ambient-feed-source',
            HTMLSelectElement
        ),
        ambientMinimalMode: requireTypedElement(
            doc,
            '#pref-ambient-minimal-mode',
            HTMLInputElement
        ),
        ambientRotationSecSelect: requireTypedElement(
            doc,
            '#pref-ambient-rotation-sec',
            HTMLSelectElement
        ),
        apiToken: requireTypedElement(doc, '#api-token', HTMLInputElement),
        authModePassword: requireTypedElement(
            doc,
            '#auth-mode-password',
            HTMLButtonElement
        ),
        authModeQuickConnect: requireTypedElement(
            doc,
            '#auth-mode-quickconnect',
            HTMLButtonElement
        ),
        authModeToken: requireTypedElement(
            doc,
            '#auth-mode-token',
            HTMLButtonElement
        ),
        autoPlayNext: requireTypedElement(
            doc,
            '#pref-auto-play-next',
            HTMLInputElement
        ),
        autoSkipIntro: requireTypedElement(
            doc,
            '#pref-auto-skip-intro',
            HTMLInputElement
        ),
        autoSkipOutro: requireTypedElement(
            doc,
            '#pref-auto-skip-outro',
            HTMLInputElement
        ),
        autoSkipRecap: requireTypedElement(
            doc,
            '#pref-auto-skip-recap',
            HTMLInputElement
        ),
        bufferProfileSelect: requireTypedElement(
            doc,
            '#pref-buffer-profile',
            HTMLSelectElement
        ),
        checkReachabilityButton: requireTypedElement(
            doc,
            '#check-reachability-button',
            HTMLButtonElement
        ),
        codecBadgeDurationSelect: requireTypedElement(
            doc,
            '#pref-codec-badge-duration',
            HTMLSelectElement
        ),
        connectButton: requireTypedElement(
            doc,
            '#connect-button',
            HTMLButtonElement
        ),
        connectionForm: requireTypedElement(
            doc,
            '#connection-form',
            HTMLFormElement
        ),
        connectionSummary: requireElement(doc, '#connection-summary'),
        consoleSnippetCode: requireElement(doc, '#console-snippet-code'),
        copySnippetButton: requireTypedElement(
            doc,
            '#copy-snippet-button',
            HTMLButtonElement
        ),
        customAccentClearButton: requireTypedElement(
            doc,
            '#pref-custom-accent-clear',
            HTMLButtonElement
        ),
        customAccentHexInput: requireTypedElement(
            doc,
            '#pref-custom-accent-hex',
            HTMLInputElement
        ),
        customAccentPicker: requireTypedElement(
            doc,
            '#pref-custom-accent-picker',
            HTMLInputElement
        ),
        customBitrateInput: requireTypedElement(
            doc,
            '#pref-max-bitrate-custom',
            HTMLInputElement
        ),
        customBitrateRow: requireElement(doc, '#custom-bitrate-row'),
        disableDolbyVision: requireTypedElement(
            doc,
            '#pref-disable-dolby-vision',
            HTMLInputElement
        ),
        disableHevc: requireTypedElement(
            doc,
            '#pref-disable-hevc',
            HTMLInputElement
        ),
        disconnectButton: requireTypedElement(
            doc,
            '#disconnect-button',
            HTMLButtonElement
        ),
        enableAssSubtitles: requireTypedElement(
            doc,
            '#pref-enable-ass-subtitles',
            HTMLInputElement
        ),
        enableCinemaIntros: requireTypedElement(
            doc,
            '#pref-enable-cinema-intros',
            HTMLInputElement
        ),
        enableClientSubtitles: requireTypedElement(
            doc,
            '#pref-enable-client-subtitles',
            HTMLInputElement
        ),
        enableHdr: requireTypedElement(
            doc,
            '#pref-enable-hdr',
            HTMLInputElement
        ),
        enablePgsSubtitles: requireTypedElement(
            doc,
            '#pref-enable-pgs-subtitles',
            HTMLInputElement
        ),
        enableSurroundSound: requireTypedElement(
            doc,
            '#pref-enable-surround-sound',
            HTMLInputElement
        ),
        forceStereoDownmix: requireTypedElement(
            doc,
            '#pref-force-stereo-downmix',
            HTMLInputElement
        ),
        installReceiverButton: requireTypedElement(
            doc,
            '#install-receiver-button',
            HTMLButtonElement
        ),
        liveRemoteCard: requireElement(doc, '#live-remote-card'),
        liveRemoteToggle: requireTypedElement(
            doc,
            '#live-remote-toggle',
            HTMLInputElement
        ),
        loaderRadios: Object.freeze<Record<LoaderStyleId, HTMLInputElement>>({
            'dual-relay': requireTypedElement(
                doc,
                '#pref-loader-dual-relay',
                HTMLInputElement
            ),
            'dual-swap': requireTypedElement(
                doc,
                '#pref-loader-dual-swap',
                HTMLInputElement
            ),
            'pulse-tn': requireTypedElement(
                doc,
                '#pref-loader-pulse-tn',
                HTMLInputElement
            ),
            'ring-nord': requireTypedElement(
                doc,
                '#pref-loader-ring-nord',
                HTMLInputElement
            ),
            'shimmer-dual': requireTypedElement(
                doc,
                '#pref-loader-shimmer-dual',
                HTMLInputElement
            ),
            'shimmer-nord': requireTypedElement(
                doc,
                '#pref-loader-shimmer-nord',
                HTMLInputElement
            )
        }),
        lyricsFontSizeSelect: requireTypedElement(
            doc,
            '#pref-lyrics-font-size',
            HTMLSelectElement
        ),
        maxBitrateSelect: requireTypedElement(
            doc,
            '#pref-max-bitrate',
            HTMLSelectElement
        ),
        maxResolutionCapSelect: requireTypedElement(
            doc,
            '#pref-max-resolution-cap',
            HTMLSelectElement
        ),
        mixedContentHelper: requireElement(doc, '#mixed-content-helper'),
        password: requireTypedElement(doc, '#password', HTMLInputElement),
        passwordFields: requireElement(doc, '#password-fields'),
        pauseDimDelaySelect: requireTypedElement(
            doc,
            '#pref-pause-dim-delay',
            HTMLSelectElement
        ),
        pauseHudStyleSelect: requireTypedElement(
            doc,
            '#pref-pause-hud-style',
            HTMLSelectElement
        ),
        photoKenBurns: requireTypedElement(
            doc,
            '#pref-photo-ken-burns',
            HTMLInputElement
        ),
        photoSlideshowSecSelect: requireTypedElement(
            doc,
            '#pref-photo-slideshow-sec',
            HTMLSelectElement
        ),
        preferencesDiagnostics: requireTypedElement(
            doc,
            '#preferences-diagnostics',
            HTMLUListElement
        ),
        preferencesForm: requireTypedElement(
            doc,
            '#preferences-form',
            HTMLFormElement
        ),
        preferencesHeading: requireElement(doc, '#preferences-heading'),
        preferencesSection: requireElement(doc, '#preferences-section'),
        profileAddButton: requireTypedElement(
            doc,
            '#profile-add-btn',
            HTMLButtonElement
        ),
        profileDeleteButton: requireTypedElement(
            doc,
            '#profile-delete-btn',
            HTMLButtonElement
        ),
        profileNameInput: requireTypedElement(
            doc,
            '#profile-name-input',
            HTMLInputElement
        ),
        profileScopeNote: requireElement(doc, '#profile-scope-note'),
        profileSelect: requireTypedElement(
            doc,
            '#profile-select',
            HTMLSelectElement
        ),
        quickConnectCancelButton: requireTypedElement(
            doc,
            '#quickconnect-cancel-button',
            HTMLButtonElement
        ),
        quickConnectCode: requireElement(doc, '#quickconnect-code'),
        quickConnectCodeBox: requireElement(doc, '#quickconnect-code-box'),
        quickConnectFields: requireElement(doc, '#quickconnect-fields'),
        quickConnectStatus: requireElement(doc, '#quickconnect-status'),
        reachabilityResults: requireTypedElement(
            doc,
            '#reachability-results',
            HTMLUListElement
        ),
        remoteAudioSelect: requireTypedElement(
            doc,
            '#remote-audio-select',
            HTMLSelectElement
        ),
        remoteBackButton: requireTypedElement(
            doc,
            '#remote-back-btn',
            HTMLButtonElement
        ),
        remoteCreateProfileButton: requireTypedElement(
            doc,
            '#remote-create-profile-btn',
            HTMLButtonElement
        ),
        remoteDisconnectButton: requireTypedElement(
            doc,
            '#remote-disconnect-btn',
            HTMLButtonElement
        ),
        remoteFwdButton: requireTypedElement(
            doc,
            '#remote-fwd-btn',
            HTMLButtonElement
        ),
        remoteInfoBar: requireElement(doc, '.remoteInfoBar'),
        remoteNextButton: requireTypedElement(
            doc,
            '#remote-next-btn',
            HTMLButtonElement
        ),
        remotePlayPauseButton: requireTypedElement(
            doc,
            '#remote-play-pause-btn',
            HTMLButtonElement
        ),
        remotePrevButton: requireTypedElement(
            doc,
            '#remote-prev-btn',
            HTMLButtonElement
        ),
        remotePreviewButton: requireTypedElement(
            doc,
            '#remote-preview-btn',
            HTMLButtonElement
        ),
        remoteRefreshButton: requireTypedElement(
            doc,
            '#remote-refresh-btn',
            HTMLButtonElement
        ),
        remoteReloadButton: requireTypedElement(
            doc,
            '#remote-reload-btn',
            HTMLButtonElement
        ),
        remoteRevertPreviewButton: requireTypedElement(
            doc,
            '#remote-revert-preview-btn',
            HTMLButtonElement
        ),
        remoteSessionInfo: requireElement(doc, '#remote-session-info'),
        remoteSessionSelect: requireTypedElement(
            doc,
            '#remote-session-select',
            HTMLSelectElement
        ),
        remoteSleepApplyButton: requireTypedElement(
            doc,
            '#remote-sleep-apply-btn',
            HTMLButtonElement
        ),
        remoteSleepSelect: requireTypedElement(
            doc,
            '#remote-sleep-select',
            HTMLSelectElement
        ),
        remoteStatsButton: requireTypedElement(
            doc,
            '#remote-stats-btn',
            HTMLButtonElement
        ),
        remoteStopButton: requireTypedElement(
            doc,
            '#remote-stop-btn',
            HTMLButtonElement
        ),
        remoteSubOffsetBackButton: requireTypedElement(
            doc,
            '#remote-sub-offset-back-btn',
            HTMLButtonElement
        ),
        remoteSubOffsetFwdButton: requireTypedElement(
            doc,
            '#remote-sub-offset-fwd-btn',
            HTMLButtonElement
        ),
        remoteSubOffsetResetButton: requireTypedElement(
            doc,
            '#remote-sub-offset-reset-btn',
            HTMLButtonElement
        ),
        remoteSubtitleSelect: requireTypedElement(
            doc,
            '#remote-subtitle-select',
            HTMLSelectElement
        ),
        removeReceiverButton: requireTypedElement(
            doc,
            '#remove-receiver-button',
            HTMLButtonElement
        ),
        resetDefaultsButton: requireTypedElement(
            doc,
            '#reset-defaults-button',
            HTMLButtonElement
        ),
        saveButton: requireTypedElement(doc, '#save-button', HTMLButtonElement),
        serverSetupList: requireElement(doc, '#server-setup-list'),
        serverSetupSection: requireElement(doc, '#server-setup-section'),
        serverSetupStatus: requireElement(doc, '#server-setup-status'),
        serverUrl: requireTypedElement(doc, '#server-url', HTMLInputElement),
        settingsLocaleSelect: requireTypedElement(
            doc,
            '#settings-locale-select',
            HTMLSelectElement
        ),
        showAmbientDate: requireTypedElement(
            doc,
            '#pref-show-ambient-date',
            HTMLInputElement
        ),
        showAmbientFanart: requireTypedElement(
            doc,
            '#pref-show-ambient-fanart',
            HTMLInputElement
        ),
        showCodecBadges: requireTypedElement(
            doc,
            '#pref-show-codec-badges',
            HTMLInputElement
        ),
        showMusicVisualizer: requireTypedElement(
            doc,
            '#pref-show-music-visualizer',
            HTMLInputElement
        ),
        showOsdToasts: requireTypedElement(
            doc,
            '#pref-show-osd-toasts',
            HTMLInputElement
        ),
        showStatsOverlay: requireTypedElement(
            doc,
            '#pref-show-stats-overlay',
            HTMLInputElement
        ),
        showUpNext: requireTypedElement(
            doc,
            '#pref-show-up-next',
            HTMLInputElement
        ),
        statusBanner: requireElement(doc, '#status-banner'),
        subtitleBgOpacitySelect: requireTypedElement(
            doc,
            '#pref-subtitle-bg-opacity',
            HTMLSelectElement
        ),
        subtitleEdgeStyleSelect: requireTypedElement(
            doc,
            '#pref-subtitle-edge-style',
            HTMLSelectElement
        ),
        subtitleFontSizeSelect: requireTypedElement(
            doc,
            '#pref-subtitle-font-size',
            HTMLSelectElement
        ),
        subtitleHdrDimming: requireTypedElement(
            doc,
            '#pref-subtitle-hdr-dimming',
            HTMLInputElement
        ),
        subtitleOverrideControls: requireElement(
            doc,
            '#subtitle-override-controls'
        ),
        subtitleOverrideModeSelect: requireTypedElement(
            doc,
            '#pref-subtitle-override-mode',
            HTMLSelectElement
        ),
        subtitleTextColorSelect: requireTypedElement(
            doc,
            '#pref-subtitle-text-color',
            HTMLSelectElement
        ),
        subtitleVerticalOffsetSelect: requireTypedElement(
            doc,
            '#pref-subtitle-vertical-offset',
            HTMLSelectElement
        ),
        themeModeDark: requireTypedElement(
            doc,
            '#theme-mode-dark',
            HTMLButtonElement
        ),
        themeModeLight: requireTypedElement(
            doc,
            '#theme-mode-light',
            HTMLButtonElement
        ),
        themeModeSystem: requireTypedElement(
            doc,
            '#theme-mode-system',
            HTMLButtonElement
        ),
        tokenFields: requireElement(doc, '#token-fields'),
        tvThemeRadios: Object.freeze<Record<TvThemeId, HTMLInputElement>>({
            cinema: requireTypedElement(
                doc,
                '#pref-tv-theme-cinema',
                HTMLInputElement
            ),
            jellyfin: requireTypedElement(
                doc,
                '#pref-tv-theme-jellyfin',
                HTMLInputElement
            ),
            nord: requireTypedElement(
                doc,
                '#pref-tv-theme-nord',
                HTMLInputElement
            ),
            oled: requireTypedElement(
                doc,
                '#pref-tv-theme-oled',
                HTMLInputElement
            )
        }),
        uiScaleSelect: requireTypedElement(
            doc,
            '#pref-ui-scale',
            HTMLSelectElement
        ),
        upNextWindowSecSelect: requireTypedElement(
            doc,
            '#pref-up-next-window-sec',
            HTMLSelectElement
        ),
        username: requireTypedElement(doc, '#username', HTMLInputElement)
    };
    const remoteReadOnlyNotice = doc.createElement('div');

    remoteReadOnlyNotice.id = 'remote-readonly-notice';
    remoteReadOnlyNotice.className = 'reachabilityItem reachabilityWarn d-none';
    remoteReadOnlyNotice.setAttribute('role', 'status');
    remoteReadOnlyNotice.setAttribute('aria-live', 'polite');
    elements.remoteInfoBar.insertAdjacentElement(
        'afterend',
        remoteReadOnlyNotice
    );

    let activeAbort: AbortController | null = null;
    let activeLocale: SupportedLocale = 'en';
    let authMode: AuthMode = 'password';
    let busy = false;
    let deviceProfiles: Record<string, Partial<ReceiverPreferences>> = {};
    let disposed = false;
    let globalPrefs: ReceiverPreferences = DEFAULT_RECEIVER_PREFERENCES;
    let liveRemote: LiveRemoteHandle | null = null;
    let liveRemoteActive = false;
    let loadedDto: DisplayPreferencesDto | null = null;
    let loadedServerConfig: Readonly<Record<string, unknown>> | null = null;
    let pageHideAttached = false;
    let remoteSessionErrorNote: string | undefined;
    let remoteSessions: readonly ActiveRemoteSession[] = Object.freeze([]);
    let savedDeviceProfiles: DeviceProfileMap = Object.freeze({});
    let savedGlobalPrefs: ReceiverPreferences = DEFAULT_RECEIVER_PREFERENCES;
    let selectedProfile = '';
    let session: ConnectedSession | null = null;

    const isDisposed = (): boolean => disposed;
    const isCancelled = (signal: AbortSignal): boolean =>
        disposed || signal.aborted;

    const assertOkResponse = (response: Response): Promise<void> => {
        if (!response.ok) {
            throw createHttpError(response.status);
        }

        return Promise.resolve();
    };

    const runFetchWithTimeout = async <T>(
        url: string,
        init: Omit<RequestInit, 'signal'>,
        externalSignal: AbortSignal | undefined,
        onResponse: (response: Response, signal: AbortSignal) => Promise<T>
    ): Promise<T> => {
        const timeout = createTimeoutSignal(requestTimeoutMs, externalSignal);

        try {
            const response = await fetchFn(url, {
                ...init,
                signal: timeout.signal
            });

            return await onResponse(response, timeout.signal);
        } catch (error: unknown) {
            if (timeout.didTimeout()) {
                throw new JellyfinTimeoutError(url, requestTimeoutMs);
            }

            throw error;
        } finally {
            timeout.cleanup();
        }
    };

    const fetchJsonWithTimeout = (
        url: string,
        init: Omit<RequestInit, 'signal'>,
        externalSignal?: AbortSignal
    ): Promise<unknown> =>
        runFetchWithTimeout(
            url,
            init,
            externalSignal,
            async (response, timeoutSignal) => {
                if (!response.ok) {
                    throw createHttpError(response.status);
                }

                return readJsonWithSignal(response, timeoutSignal);
            }
        );

    const logoutOwnedSession = async (
        activeSession: ConnectedSession,
        keepalive = false
    ): Promise<void> => {
        if (!activeSession.ownsSession) {
            return;
        }

        const logoutUrl = buildServerUrl(
            activeSession.serverUrl,
            'Sessions/Logout'
        );
        const logoutInit: Omit<RequestInit, 'signal'> = {
            headers: {
                Authorization: buildSettingsAuthHeader(
                    clientVersion,
                    activeSession.accessToken
                )
            },
            ...(keepalive ? { keepalive: true } : {}),
            method: 'POST'
        };

        try {
            if (keepalive) {
                await fetchFn(logoutUrl, logoutInit);

                return;
            }

            await runFetchWithTimeout(logoutUrl, logoutInit, undefined, () =>
                Promise.resolve()
            );
        } catch {
            return;
        }
    };

    const handlePageHide = (): void => {
        const activeSession = session;

        if (activeSession?.ownsSession) {
            void logoutOwnedSession(activeSession, true);
        }

        clearConnectedSessionState();
        elements.statusBanner.classList.add('d-none');
        elements.statusBanner.textContent = '';
    };

    const detachPageHideListener = (): void => {
        if (!pageHideAttached) {
            return;
        }

        doc.defaultView?.removeEventListener('pagehide', handlePageHide);
        pageHideAttached = false;
    };

    const attachPageHideListener = (): void => {
        if (pageHideAttached || !doc.defaultView) {
            return;
        }

        doc.defaultView.addEventListener('pagehide', handlePageHide);
        pageHideAttached = true;
    };

    const showStatus = (tone: StatusTone, message: string): void => {
        elements.statusBanner.textContent = message;
        elements.statusBanner.setAttribute(
            'role',
            tone === 'error' ? 'alert' : 'status'
        );
        elements.statusBanner.setAttribute(
            'aria-live',
            tone === 'error' ? 'assertive' : 'polite'
        );
        elements.statusBanner.classList.remove(
            'd-none',
            'statusError',
            'statusInfo',
            'statusSuccess'
        );

        if (tone === 'error') {
            elements.statusBanner.classList.add('statusError');
        } else if (tone === 'success') {
            elements.statusBanner.classList.add('statusSuccess');
        } else {
            elements.statusBanner.classList.add('statusInfo');
        }
    };

    const getSelectedRemoteSession = (): ActiveRemoteSession | null => {
        const selectedId = elements.remoteSessionSelect.value;

        return remoteSessions.find((entry) => entry.id === selectedId) ?? null;
    };

    const syncInteractiveControls = (): void => {
        const selectedRemote = getSelectedRemoteSession();
        const canRemoteControl = selectedRemote?.supportsRemoteControl === true;
        const hasAudioStreams = (selectedRemote?.audioStreams.length ?? 0) > 0;
        const hasSubtitleStreams =
            (selectedRemote?.subtitleStreams.length ?? 0) > 0;

        elements.authModePassword.disabled = busy;
        elements.authModeQuickConnect.disabled = busy;
        elements.authModeToken.disabled = busy;
        elements.liveRemoteToggle.disabled = busy || session !== null;
        elements.checkReachabilityButton.disabled = busy;
        elements.connectButton.disabled = busy;
        elements.saveButton.disabled = busy;
        elements.disconnectButton.disabled = busy;
        elements.resetDefaultsButton.disabled = busy;
        elements.customAccentClearButton.disabled = busy;
        elements.installReceiverButton.disabled = busy;
        elements.removeReceiverButton.disabled = busy;
        elements.profileSelect.disabled = busy;
        elements.profileNameInput.disabled = busy;
        elements.profileAddButton.disabled = busy;
        elements.profileDeleteButton.disabled = busy || selectedProfile === '';
        elements.remoteSessionSelect.disabled =
            busy || remoteSessions.length === 0;
        elements.remoteRefreshButton.disabled = busy;
        elements.remoteDisconnectButton.disabled = busy;
        elements.remoteCreateProfileButton.disabled =
            busy || !(selectedRemote?.summary.hasDeviceName ?? false);
        elements.remotePrevButton.disabled = busy || !canRemoteControl;
        elements.remoteBackButton.disabled = busy || !canRemoteControl;
        elements.remotePlayPauseButton.disabled = busy || !canRemoteControl;
        elements.remoteStopButton.disabled = busy || !canRemoteControl;
        elements.remoteFwdButton.disabled = busy || !canRemoteControl;
        elements.remoteNextButton.disabled = busy || !canRemoteControl;
        elements.remoteAudioSelect.disabled =
            busy || !canRemoteControl || !hasAudioStreams;
        elements.remoteSubtitleSelect.disabled =
            busy || !canRemoteControl || !hasSubtitleStreams;
        elements.remoteSubOffsetBackButton.disabled = busy || !canRemoteControl;
        elements.remoteSubOffsetResetButton.disabled =
            busy || !canRemoteControl;
        elements.remoteSubOffsetFwdButton.disabled = busy || !canRemoteControl;
        elements.remotePreviewButton.disabled = busy || !canRemoteControl;
        elements.remoteRevertPreviewButton.disabled = busy || !canRemoteControl;
        elements.remoteReloadButton.disabled = busy || !canRemoteControl;
        elements.remoteStatsButton.disabled = busy || !canRemoteControl;
        elements.remoteSleepSelect.disabled = busy || !canRemoteControl;
        elements.remoteSleepApplyButton.disabled = busy || !canRemoteControl;
    };

    const setBusy = (nextBusy: boolean): void => {
        busy = nextBusy;
        syncInteractiveControls();
    };

    const releaseAbortController = (controller: AbortController): void => {
        if (!isDisposed() && activeAbort === controller) {
            activeAbort = null;
            setBusy(false);
        }
    };

    const hideQuickConnectCodeBox = (): void => {
        elements.quickConnectCodeBox.classList.add('d-none');
        elements.quickConnectCode.textContent = '';
        elements.quickConnectStatus.textContent = '';
    };

    const renderDiagnosticList = (
        listElement: HTMLUListElement,
        items: readonly ReachabilityCheckItem[]
    ): void => {
        if (items.length === 0) {
            listElement.replaceChildren();
            listElement.classList.add('d-none');

            return;
        }

        const nodes = items.map((item) => {
            const li = doc.createElement('li');

            li.className = `reachabilityItem ${REACHABILITY_CLASS_BY_LEVEL[item.level]}`;
            li.textContent = item.text;

            return li;
        });

        listElement.replaceChildren(...nodes);
        listElement.classList.remove('d-none');
    };

    const renderServerSetup = (
        config: Readonly<Record<string, unknown>> | null
    ): void => {
        if (!config) {
            elements.serverSetupSection.classList.add('d-none');
            elements.serverSetupStatus.textContent = '';
            elements.serverSetupList.textContent = '';

            return;
        }

        const apps = parseCastReceiverApplications(config);
        const matchIndex = apps.findIndex(
            (entry) =>
                entry.Id.toUpperCase() === TINKERNORTH_CAST_APP_ID.toUpperCase()
        );
        const isInstalled = matchIndex >= 0;
        const isDefault = matchIndex === 0;

        if (!isInstalled) {
            elements.serverSetupStatus.textContent = `TinkerNorth (${TINKERNORTH_CAST_APP_ID}) is not registered on this server yet.`;
            elements.installReceiverButton.textContent = ts(
                'installReceiverButton',
                activeLocale
            );
            elements.installReceiverButton.classList.remove('d-none');
            elements.removeReceiverButton.classList.add('d-none');
        } else if (!isDefault) {
            elements.serverSetupStatus.textContent = `TinkerNorth (${TINKERNORTH_CAST_APP_ID}) is registered, but another receiver is listed first.`;
            elements.installReceiverButton.textContent =
                'Move TinkerNorth to First (Default)';
            elements.installReceiverButton.classList.remove('d-none');
            elements.removeReceiverButton.classList.remove('d-none');
        } else {
            elements.serverSetupStatus.textContent = `TinkerNorth (${TINKERNORTH_CAST_APP_ID}) is installed and set as the default receiver.`;
            elements.installReceiverButton.classList.add('d-none');
            elements.removeReceiverButton.classList.remove('d-none');
        }

        elements.serverSetupList.textContent =
            apps.length > 0
                ? `Registered Cast receivers: ${apps.map((entry) => `${entry.Name} (${entry.Id})`).join(', ')}`
                : 'No Cast receivers are currently registered on this server.';
        elements.serverSetupSection.classList.remove('d-none');
    };

    const renderRemoteTrackPickers = (): void => {
        const selectedRemote = getSelectedRemoteSession();
        const audioStreams =
            selectedRemote?.audioStreams ?? EMPTY_TRACK_OPTIONS;
        const subtitleStreams =
            selectedRemote?.subtitleStreams ?? EMPTY_TRACK_OPTIONS;
        const [firstAudio] = audioStreams;

        if (!selectedRemote || !firstAudio) {
            const emptyAudio = doc.createElement('option');

            emptyAudio.value = '';
            emptyAudio.textContent = '—';
            elements.remoteAudioSelect.replaceChildren(emptyAudio);
            elements.remoteAudioSelect.value = '';
        } else {
            const audioOptions = audioStreams.map((track) => {
                const option = doc.createElement('option');

                option.value = String(track.index);
                option.textContent = track.displayTitle;

                return option;
            });

            elements.remoteAudioSelect.replaceChildren(...audioOptions);

            const activeAudio =
                audioStreams.find(
                    (track) => track.index === selectedRemote.audioStreamIndex
                ) ??
                audioStreams.find((track) => track.isDefault) ??
                firstAudio;

            elements.remoteAudioSelect.value = String(activeAudio.index);
        }

        const offOption = doc.createElement('option');

        offOption.value = '-1';
        offOption.setAttribute('data-i18n', 'remoteSubtitleOffOption');
        offOption.textContent = ts('remoteSubtitleOffOption', activeLocale);

        const subtitleOptions = subtitleStreams.map((track) => {
            const option = doc.createElement('option');

            option.value = String(track.index);
            option.textContent = track.displayTitle;

            return option;
        });

        elements.remoteSubtitleSelect.replaceChildren(
            offOption,
            ...subtitleOptions
        );

        const activeSubtitle = selectedRemote
            ? subtitleStreams.find(
                  (track) => track.index === selectedRemote.subtitleStreamIndex
              )
            : undefined;

        elements.remoteSubtitleSelect.value = activeSubtitle
            ? String(activeSubtitle.index)
            : '-1';
    };

    const formatRemoteSessionOptionLabel = (
        entry: ActiveRemoteSession
    ): string =>
        entry.supportsRemoteControl
            ? entry.summary.label
            : `${entry.summary.label} — ${ts('remoteReadOnlyTag', activeLocale)}`;

    const renderRemoteSessionInfo = (errorNote?: string): void => {
        const selectedRemote = getSelectedRemoteSession();

        if (selectedRemote) {
            elements.remoteSessionInfo.textContent =
                selectedRemote.summary.detail;

            if (selectedRemote.supportsRemoteControl) {
                remoteReadOnlyNotice.textContent = '';
                remoteReadOnlyNotice.classList.add('d-none');
            } else {
                remoteReadOnlyNotice.textContent = ts(
                    'remoteReadOnlyNotice',
                    activeLocale
                );
                remoteReadOnlyNotice.classList.remove('d-none');
            }
        } else {
            elements.remoteSessionInfo.textContent =
                errorNote ??
                'Start casting with the TinkerNorth receiver on a Chromecast, then click Refresh TVs.';
            remoteReadOnlyNotice.textContent = '';
            remoteReadOnlyNotice.classList.add('d-none');
        }

        renderRemoteTrackPickers();
        syncInteractiveControls();
    };

    const renderRemoteSessionOptions = (): void => {
        const previousId = elements.remoteSessionSelect.value;
        const [firstSession] = remoteSessions;

        if (!firstSession) {
            const emptyOption = doc.createElement('option');

            emptyOption.value = '';
            emptyOption.setAttribute('data-i18n', 'remoteNoTvsOption');
            emptyOption.textContent = ts('remoteNoTvsOption', activeLocale);
            elements.remoteSessionSelect.replaceChildren(emptyOption);
            elements.remoteSessionSelect.value = '';

            return;
        }

        const options = remoteSessions.map((entry) => {
            const option = doc.createElement('option');

            option.value = entry.id;
            option.textContent = formatRemoteSessionOptionLabel(entry);

            return option;
        });

        elements.remoteSessionSelect.replaceChildren(...options);

        const stillPresent = remoteSessions.some(
            (entry) => entry.id === previousId
        );

        elements.remoteSessionSelect.value = stillPresent
            ? previousId
            : firstSession.id;
    };

    const renderRemoteSessions = (
        sessions: readonly JellyfinSessionSummary[],
        errorNote?: string
    ): void => {
        remoteSessionErrorNote = errorNote;
        remoteSessions = normalizeRemoteSessions(sessions);
        renderRemoteSessionOptions();
        renderRemoteSessionInfo(errorNote);
    };

    const renderProfileSelector = (): void => {
        const globalOption = doc.createElement('option');

        globalOption.value = '';
        globalOption.setAttribute('data-i18n', 'profileGlobalDefault');
        globalOption.textContent = ts('profileGlobalDefault', activeLocale);

        const sortedNames = Object.keys(deviceProfiles).sort((a, b) =>
            a < b ? -1 : 1
        );
        const profileOptions = sortedNames.map((name) => {
            const option = doc.createElement('option');

            option.value = name;
            option.textContent = name;

            return option;
        });

        elements.profileSelect.replaceChildren(globalOption, ...profileOptions);
        elements.profileSelect.value = selectedProfile;
        elements.profileScopeNote.textContent = selectedProfile
            ? ts('profileScopeDeviceNote', activeLocale, {
                  device: selectedProfile
              })
            : ts('profileScopeGlobalNote', activeLocale);
        syncInteractiveControls();
    };

    const clearConnectedSessionState = (): void => {
        detachPageHideListener();
        session = null;
        liveRemote = null;
        liveRemoteActive = false;
        loadedDto = null;
        loadedServerConfig = null;
        globalPrefs = DEFAULT_RECEIVER_PREFERENCES;
        savedGlobalPrefs = DEFAULT_RECEIVER_PREFERENCES;
        deviceProfiles = {};
        savedDeviceProfiles = Object.freeze({});
        selectedProfile = '';
        remoteSessions = Object.freeze([]);
        renderServerSetup(null);
        elements.liveRemoteCard.classList.add('d-none');
        renderRemoteSessions([]);
        renderProfileSelector();
        elements.connectionSummary.textContent = '';
        elements.preferencesSection.classList.add('d-none');
        elements.profileNameInput.value = '';
        syncInteractiveControls();
    };

    const setAuthMode = (nextMode: AuthMode): void => {
        if (busy) {
            return;
        }

        authMode = nextMode;

        const isPassword = nextMode === 'password';
        const isQuickConnect = nextMode === 'quickconnect';
        const isToken = nextMode === 'token';

        elements.authModePassword.classList.toggle('isActive', isPassword);
        elements.authModePassword.setAttribute(
            'aria-pressed',
            String(isPassword)
        );
        elements.authModeQuickConnect.classList.toggle(
            'isActive',
            isQuickConnect
        );
        elements.authModeQuickConnect.setAttribute(
            'aria-pressed',
            String(isQuickConnect)
        );
        elements.authModeToken.classList.toggle('isActive', isToken);
        elements.authModeToken.setAttribute('aria-pressed', String(isToken));
        elements.passwordFields.classList.toggle('d-none', !isPassword);
        elements.quickConnectFields.classList.toggle('d-none', !isQuickConnect);
        elements.tokenFields.classList.toggle('d-none', !isToken);
    };

    const applyTheme = (nextTheme: ThemeMode, persist: boolean): void => {
        if (nextTheme === 'system') {
            doc.documentElement.removeAttribute('data-theme');
        } else {
            doc.documentElement.setAttribute('data-theme', nextTheme);
        }

        const isSystem = nextTheme === 'system';
        const isDark = nextTheme === 'dark';
        const isLight = nextTheme === 'light';

        elements.themeModeSystem.classList.toggle('isActive', isSystem);
        elements.themeModeSystem.setAttribute('aria-pressed', String(isSystem));
        elements.themeModeDark.classList.toggle('isActive', isDark);
        elements.themeModeDark.setAttribute('aria-pressed', String(isDark));
        elements.themeModeLight.classList.toggle('isActive', isLight);
        elements.themeModeLight.setAttribute('aria-pressed', String(isLight));

        if (persist) {
            writeStoredTheme(doc, nextTheme);
        }
    };

    const applyLocale = (
        nextPref: SettingsLocalePreference,
        persist: boolean
    ): void => {
        const normalizedPref = normalizeSettingsLocalePreference(nextPref);

        activeLocale = resolveSettingsLocale(
            normalizedPref,
            doc.defaultView?.navigator.language
        );
        elements.settingsLocaleSelect.value = normalizedPref;
        applySettingsLocaleToDocument(doc, activeLocale);
        renderProfileSelector();
        renderServerSetup(loadedServerConfig);
        renderRemoteSessionOptions();
        renderRemoteSessionInfo(remoteSessionErrorNote);

        if (persist) {
            writeStoredLocale(doc, normalizedPref);
        }
    };

    const syncAccentSwatches = (activeHex: string): void => {
        for (const button of elements.accentSwatchButtons) {
            const swatchHex = normalizeCustomAccentHex(
                button.getAttribute('data-accent-hex')
            );
            const isActive = swatchHex === activeHex;

            button.classList.toggle('isActive', isActive);
            button.setAttribute('aria-pressed', String(isActive));
        }
    };

    const syncAccentControls = (rawHex: string): void => {
        const normalized = normalizeCustomAccentHex(rawHex);

        elements.customAccentHexInput.value = normalized;
        elements.customAccentPicker.value = (
            normalized || DEFAULT_ACCENT_PICKER_HEX
        ).toLowerCase();
        syncAccentSwatches(normalized);
    };

    const syncCustomBitrateVisibility = (): void => {
        const isCustom = elements.maxBitrateSelect.value === 'custom';

        elements.customBitrateRow.classList.toggle('d-none', !isCustom);
    };

    const syncSubtitleOverrideControls = (): void => {
        const disableOverrides =
            elements.subtitleOverrideModeSelect.value !== 'override';

        elements.subtitleOverrideControls.classList.toggle(
            'isDimmed',
            disableOverrides
        );
        elements.subtitleFontSizeSelect.disabled = disableOverrides;
        elements.subtitleTextColorSelect.disabled = disableOverrides;
        elements.subtitleEdgeStyleSelect.disabled = disableOverrides;
        elements.subtitleBgOpacitySelect.disabled = disableOverrides;
        elements.subtitleVerticalOffsetSelect.disabled = disableOverrides;
    };

    const readPreferencesFromForm = (
        reportBitrateError: boolean
    ): ReceiverPreferences | null => {
        const parsedSelectPrefs = parseReceiverPreferences({
            ambientFeedSource: elements.ambientFeedSourceSelect.value,
            ambientRotationSec: elements.ambientRotationSecSelect.value,
            bufferProfile: elements.bufferProfileSelect.value,
            codecBadgeDurationSec: elements.codecBadgeDurationSelect.value,
            lyricsFontSize: elements.lyricsFontSizeSelect.value,
            maxBitrateCap: elements.maxBitrateSelect.value,
            maxResolutionCap: elements.maxResolutionCapSelect.value,
            pauseDimDelaySec: elements.pauseDimDelaySelect.value,
            pauseHudStyle: elements.pauseHudStyleSelect.value,
            photoSlideshowSec: elements.photoSlideshowSecSelect.value,
            subtitleBgOpacity: elements.subtitleBgOpacitySelect.value,
            subtitleEdgeStyle: elements.subtitleEdgeStyleSelect.value,
            subtitleFontSize: elements.subtitleFontSizeSelect.value,
            subtitleOverrideMode: elements.subtitleOverrideModeSelect.value,
            subtitleTextColor: elements.subtitleTextColorSelect.value,
            subtitleVerticalOffset: elements.subtitleVerticalOffsetSelect.value,
            uiScale: elements.uiScaleSelect.value,
            upNextWindowSec: elements.upNextWindowSecSelect.value
        });
        let maxBitrateCap: number | null;

        if (elements.maxBitrateSelect.value === 'custom') {
            const rawCustom = elements.customBitrateInput.value.trim();
            const parsedMbps = Number(rawCustom);

            if (!rawCustom || !Number.isFinite(parsedMbps) || parsedMbps <= 0) {
                if (reportBitrateError) {
                    showStatus(
                        'error',
                        'Enter a positive custom bitrate cap in Mbps (for example, 25).'
                    );
                }

                return null;
            }

            maxBitrateCap = Math.round(parsedMbps * 1_000_000);
        } else {
            maxBitrateCap = parsedSelectPrefs.maxBitrateCap;
        }

        let loaderStyle: LoaderStyleId =
            DEFAULT_RECEIVER_PREFERENCES.loaderStyle;

        for (const styleId of LOADER_STYLE_IDS) {
            if (elements.loaderRadios[styleId].checked) {
                loaderStyle = styleId;
                break;
            }
        }

        let tvTheme: TvThemeId = DEFAULT_RECEIVER_PREFERENCES.tvTheme;

        for (const themeId of TV_THEME_IDS) {
            if (elements.tvThemeRadios[themeId].checked) {
                tvTheme = themeId;
                break;
            }
        }

        return Object.freeze({
            ambientClock24h: elements.ambientClock24h.checked,
            ambientFeedSource: parsedSelectPrefs.ambientFeedSource,
            ambientMinimalMode: elements.ambientMinimalMode.checked,
            ambientRotationSec: parsedSelectPrefs.ambientRotationSec,
            autoPlayNext: elements.autoPlayNext.checked,
            autoSkipIntro: elements.autoSkipIntro.checked,
            autoSkipOutro: elements.autoSkipOutro.checked,
            autoSkipRecap: elements.autoSkipRecap.checked,
            bufferProfile: parsedSelectPrefs.bufferProfile,
            codecBadgeDurationSec: parsedSelectPrefs.codecBadgeDurationSec,
            customAccentHex: normalizeCustomAccentHex(
                elements.customAccentHexInput.value
            ),
            disableDolbyVision: elements.disableDolbyVision.checked,
            disableHevc: elements.disableHevc.checked,
            enableAssSubtitles: elements.enableAssSubtitles.checked,
            enableCinemaIntros: elements.enableCinemaIntros.checked,
            enableClientSubtitles: elements.enableClientSubtitles.checked,
            enableHdr: elements.enableHdr.checked,
            enablePgsSubtitles: elements.enablePgsSubtitles.checked,
            enableSurroundSound: elements.enableSurroundSound.checked,
            forceStereoDownmix: elements.forceStereoDownmix.checked,
            loaderStyle,
            lyricsFontSize: parsedSelectPrefs.lyricsFontSize,
            maxBitrateCap,
            maxResolutionCap: parsedSelectPrefs.maxResolutionCap,
            pauseDimDelaySec: parsedSelectPrefs.pauseDimDelaySec,
            pauseHudStyle: parsedSelectPrefs.pauseHudStyle,
            photoKenBurns: elements.photoKenBurns.checked,
            photoSlideshowSec: parsedSelectPrefs.photoSlideshowSec,
            showAmbientDate: elements.showAmbientDate.checked,
            showAmbientFanart: elements.showAmbientFanart.checked,
            showCodecBadges: elements.showCodecBadges.checked,
            showMusicVisualizer: elements.showMusicVisualizer.checked,
            showOsdToasts: elements.showOsdToasts.checked,
            showStatsOverlay: elements.showStatsOverlay.checked,
            showUpNext: elements.showUpNext.checked,
            subtitleBgOpacity: parsedSelectPrefs.subtitleBgOpacity,
            subtitleEdgeStyle: parsedSelectPrefs.subtitleEdgeStyle,
            subtitleFontSize: parsedSelectPrefs.subtitleFontSize,
            subtitleHdrDimming: elements.subtitleHdrDimming.checked,
            subtitleOverrideMode: parsedSelectPrefs.subtitleOverrideMode,
            subtitleTextColor: parsedSelectPrefs.subtitleTextColor,
            subtitleVerticalOffset: parsedSelectPrefs.subtitleVerticalOffset,
            tvTheme,
            uiScale: parsedSelectPrefs.uiScale,
            upNextWindowSec: parsedSelectPrefs.upNextWindowSec
        });
    };

    const refreshPreferenceDiagnostics = (): void => {
        const draft = readPreferencesFromForm(false);

        renderDiagnosticList(
            elements.preferencesDiagnostics,
            draft ? evaluatePreferenceDiagnostics(draft) : Object.freeze([])
        );
    };

    const applyPreferencesToForm = (prefs: ReceiverPreferences): void => {
        elements.ambientClock24h.checked = prefs.ambientClock24h;
        elements.ambientFeedSourceSelect.value = prefs.ambientFeedSource;
        elements.ambientMinimalMode.checked = prefs.ambientMinimalMode;
        elements.ambientRotationSecSelect.value = String(
            prefs.ambientRotationSec
        );
        elements.autoPlayNext.checked = prefs.autoPlayNext;
        elements.autoSkipIntro.checked = prefs.autoSkipIntro;
        elements.autoSkipOutro.checked = prefs.autoSkipOutro;
        elements.autoSkipRecap.checked = prefs.autoSkipRecap;
        elements.bufferProfileSelect.value = prefs.bufferProfile;
        elements.codecBadgeDurationSelect.value = String(
            prefs.codecBadgeDurationSec
        );
        syncAccentControls(prefs.customAccentHex);
        elements.disableDolbyVision.checked = prefs.disableDolbyVision;
        elements.disableHevc.checked = prefs.disableHevc;
        elements.enableAssSubtitles.checked = prefs.enableAssSubtitles;
        elements.enableCinemaIntros.checked = prefs.enableCinemaIntros;
        elements.enableClientSubtitles.checked = prefs.enableClientSubtitles;
        elements.enableHdr.checked = prefs.enableHdr;
        elements.enablePgsSubtitles.checked = prefs.enablePgsSubtitles;
        elements.enableSurroundSound.checked = prefs.enableSurroundSound;
        elements.forceStereoDownmix.checked = prefs.forceStereoDownmix;
        elements.lyricsFontSizeSelect.value = prefs.lyricsFontSize;
        elements.maxResolutionCapSelect.value = prefs.maxResolutionCap;
        elements.pauseDimDelaySelect.value = String(prefs.pauseDimDelaySec);
        elements.pauseHudStyleSelect.value = prefs.pauseHudStyle;
        elements.photoKenBurns.checked = prefs.photoKenBurns;
        elements.photoSlideshowSecSelect.value = String(
            prefs.photoSlideshowSec
        );
        elements.showAmbientDate.checked = prefs.showAmbientDate;
        elements.showAmbientFanart.checked = prefs.showAmbientFanart;
        elements.showCodecBadges.checked = prefs.showCodecBadges;
        elements.showMusicVisualizer.checked = prefs.showMusicVisualizer;
        elements.showOsdToasts.checked = prefs.showOsdToasts;
        elements.showStatsOverlay.checked = prefs.showStatsOverlay;
        elements.showUpNext.checked = prefs.showUpNext;
        elements.subtitleBgOpacitySelect.value = String(
            prefs.subtitleBgOpacity
        );
        elements.subtitleEdgeStyleSelect.value = prefs.subtitleEdgeStyle;
        elements.subtitleFontSizeSelect.value = prefs.subtitleFontSize;
        elements.subtitleHdrDimming.checked = prefs.subtitleHdrDimming;
        elements.subtitleOverrideModeSelect.value = prefs.subtitleOverrideMode;
        elements.subtitleTextColorSelect.value = PRESET_SUBTITLE_COLORS.has(
            prefs.subtitleTextColor
        )
            ? prefs.subtitleTextColor
            : DEFAULT_RECEIVER_PREFERENCES.subtitleTextColor;

        const snappedOffset = Math.max(
            -10,
            Math.min(10, Math.round(prefs.subtitleVerticalOffset / 2) * 2)
        );

        elements.subtitleVerticalOffsetSelect.value = String(snappedOffset);
        elements.uiScaleSelect.value = prefs.uiScale;
        elements.upNextWindowSecSelect.value = String(prefs.upNextWindowSec);

        for (const styleId of LOADER_STYLE_IDS) {
            elements.loaderRadios[styleId].checked =
                styleId === prefs.loaderStyle;
        }

        for (const themeId of TV_THEME_IDS) {
            elements.tvThemeRadios[themeId].checked = themeId === prefs.tvTheme;
        }

        if (prefs.maxBitrateCap === null) {
            elements.maxBitrateSelect.value = '';
            elements.customBitrateInput.value = '';
        } else if (PRESET_BITRATE_VALUES.has(String(prefs.maxBitrateCap))) {
            elements.maxBitrateSelect.value = String(prefs.maxBitrateCap);
            elements.customBitrateInput.value = '';
        } else {
            elements.maxBitrateSelect.value = 'custom';
            elements.customBitrateInput.value = String(
                Number((prefs.maxBitrateCap / 1_000_000).toFixed(2))
            );
        }

        syncCustomBitrateVisibility();
        syncSubtitleOverrideControls();
        refreshPreferenceDiagnostics();
    };

    const getDisplayedPreferences = (): ReceiverPreferences =>
        selectedProfile
            ? resolveDevicePreferences(
                  globalPrefs,
                  deviceProfiles,
                  selectedProfile
              )
            : globalPrefs;

    const commitCurrentFormDraft = (): boolean => {
        const draft = readPreferencesFromForm(true);

        if (!draft) {
            return false;
        }

        if (selectedProfile) {
            deviceProfiles[selectedProfile] = diffReceiverPreferences(
                globalPrefs,
                draft
            );
        } else {
            globalPrefs = draft;
        }

        return true;
    };

    const addOrSelectDeviceProfile = (rawName: string): void => {
        if (busy) {
            return;
        }

        const normalizedKey = normalizeDeviceProfileKey(rawName);

        if (!normalizedKey || BLOCKED_PROFILE_KEYS.has(normalizedKey)) {
            showStatus(
                'error',
                'Enter a valid TV or Cast device name (for example, Living Room TV).'
            );

            return;
        }

        const exists = Object.prototype.hasOwnProperty.call(
            deviceProfiles,
            normalizedKey
        );

        if (exists) {
            elements.profileNameInput.value = '';

            if (normalizedKey === selectedProfile) {
                showStatus(
                    'info',
                    `Already editing TV profile "${normalizedKey}".`
                );

                return;
            }

            if (!commitCurrentFormDraft()) {
                return;
            }

            selectedProfile = normalizedKey;
            renderProfileSelector();
            applyPreferencesToForm(getDisplayedPreferences());
            showStatus(
                'info',
                `Switched to existing TV profile "${normalizedKey}".`
            );

            return;
        }

        if (Object.keys(deviceProfiles).length >= MAX_DEVICE_PROFILES) {
            showStatus(
                'error',
                `You can save up to ${MAX_DEVICE_PROFILES} TV profiles. Remove an existing profile first.`
            );

            return;
        }

        if (!commitCurrentFormDraft()) {
            return;
        }

        deviceProfiles[normalizedKey] = Object.freeze({});
        selectedProfile = normalizedKey;
        elements.profileNameInput.value = '';
        renderProfileSelector();
        applyPreferencesToForm(getDisplayedPreferences());
        showStatus(
            'info',
            `Created TV profile "${normalizedKey}". Customize overrides below and click Save to Jellyfin.`
        );
    };

    const authenticateWithPassword = async (
        serverUrl: string,
        signal: AbortSignal
    ): Promise<ConnectedSession> => {
        const username = elements.username.value.trim();
        const password = elements.password.value;

        if (!username) {
            throw new SettingsAppError('Enter your Jellyfin username.');
        }

        const payload = await fetchJsonWithTimeout(
            buildServerUrl(serverUrl, 'Users/AuthenticateByName'),
            {
                body: JSON.stringify({ Pw: password, Username: username }),
                headers: {
                    Authorization: buildSettingsAuthHeader(clientVersion),
                    'Content-Type': 'application/json'
                },
                method: 'POST'
            },
            signal
        );

        return parseAuthResult(payload, username, serverUrl);
    };

    const authenticateWithQuickConnect = async (
        serverUrl: string,
        signal: AbortSignal
    ): Promise<ConnectedSession> => {
        const enabledPayload = await runFetchWithTimeout(
            buildServerUrl(serverUrl, 'QuickConnect/Enabled'),
            { method: 'GET' },
            signal,
            async (enabledRes, timeoutSignal) => {
                if (!enabledRes.ok) {
                    throw new SettingsAppError(
                        'Quick Connect is disabled or unsupported on this Jellyfin server.'
                    );
                }

                return readJsonWithSignal(enabledRes, timeoutSignal);
            }
        );

        if (enabledPayload !== true) {
            throw new SettingsAppError(
                'Quick Connect is disabled or unsupported on this Jellyfin server.'
            );
        }

        const authHeader = buildSettingsAuthHeader(clientVersion);
        const tryInitiate = (
            method: 'GET' | 'POST'
        ): Promise<{ readonly payload: unknown; readonly status: number }> =>
            runFetchWithTimeout(
                buildServerUrl(serverUrl, 'QuickConnect/Initiate'),
                {
                    headers: { Authorization: authHeader },
                    method
                },
                signal,
                async (initRes, timeoutSignal) => {
                    if (initRes.status === 405 && method === 'POST') {
                        return { payload: null, status: 405 };
                    }

                    if (initRes.status === 401) {
                        throw new SettingsAppError(
                            'Quick Connect is disabled on this Jellyfin server.'
                        );
                    }

                    if (!initRes.ok) {
                        throw createHttpError(initRes.status);
                    }

                    return {
                        payload: await readJsonWithSignal(
                            initRes,
                            timeoutSignal
                        ),
                        status: initRes.status
                    };
                }
            );

        let initOutcome = await tryInitiate('POST');

        if (initOutcome.status === 405) {
            initOutcome = await tryInitiate('GET');
        }

        const initPayload = initOutcome.payload;
        const initRecord = isRecord(initPayload) ? initPayload : null;
        const secret =
            initRecord && typeof initRecord['Secret'] === 'string'
                ? initRecord['Secret'].trim()
                : '';
        const code =
            initRecord && typeof initRecord['Code'] === 'string'
                ? initRecord['Code'].trim()
                : '';

        if (!secret || !code) {
            throw new SettingsAppError(
                'Unexpected Quick Connect response from Jellyfin server.'
            );
        }

        elements.quickConnectCode.textContent = code;
        elements.quickConnectStatus.textContent =
            'Approve this code in your Jellyfin app (User Settings -> Quick Connect)…';
        elements.quickConnectCodeBox.classList.remove('d-none');
        elements.quickConnectCode.focus();

        try {
            const startedAt = nowMs();

            for (;;) {
                await sleep(pollIntervalMs, signal);

                const pollPayload = await runFetchWithTimeout(
                    buildServerUrl(
                        serverUrl,
                        `QuickConnect/Connect?secret=${encodeURIComponent(secret)}`
                    ),
                    { method: 'GET' },
                    signal,
                    async (pollRes, timeoutSignal) => {
                        if (pollRes.status === 401 || pollRes.status === 404) {
                            throw new SettingsAppError(
                                'Quick Connect code expired or was rejected. Try again.'
                            );
                        }

                        if (!pollRes.ok) {
                            throw createHttpError(pollRes.status);
                        }

                        return readJsonWithSignal(pollRes, timeoutSignal);
                    }
                );

                if (
                    isRecord(pollPayload) &&
                    pollPayload['Authenticated'] === true
                ) {
                    break;
                }

                if (nowMs() - startedAt >= quickConnectTimeoutMs) {
                    throw new SettingsAppError(
                        'Quick Connect timed out waiting for approval. Try again.'
                    );
                }
            }

            const authBody: QuickConnectAuthRequest = { Secret: secret };
            const authPayload = await fetchJsonWithTimeout(
                buildServerUrl(serverUrl, 'Users/AuthenticateWithQuickConnect'),
                {
                    body: JSON.stringify(authBody),
                    headers: {
                        Authorization: authHeader,
                        'Content-Type': 'application/json'
                    },
                    method: 'POST'
                },
                signal
            );

            return parseAuthResult(authPayload, 'Jellyfin User', serverUrl);
        } finally {
            hideQuickConnectCodeBox();
        }
    };

    const authenticateWithToken = async (
        serverUrl: string,
        signal: AbortSignal
    ): Promise<ConnectedSession> => {
        const accessToken = elements.apiToken.value.trim();

        if (!accessToken) {
            throw new SettingsAppError(
                'Enter your Jellyfin user access token.'
            );
        }

        const payload = await fetchJsonWithTimeout(
            buildServerUrl(serverUrl, 'Users/Me'),
            {
                headers: {
                    Authorization: buildSettingsAuthHeader(
                        clientVersion,
                        accessToken
                    )
                },
                method: 'GET'
            },
            signal
        );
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

        if (!userId) {
            throw new SettingsAppError(
                'Unable to identify Jellyfin user for the provided token.'
            );
        }

        return Object.freeze({
            accessToken,
            isAdmin,
            ownsSession: false,
            serverUrl,
            userId,
            userName
        });
    };

    const fetchServerConfigIfAdmin = async (
        activeSession: ConnectedSession,
        signal: AbortSignal
    ): Promise<Readonly<Record<string, unknown>> | null> => {
        if (!activeSession.isAdmin) {
            return null;
        }

        try {
            return await runFetchWithTimeout(
                buildServerUrl(activeSession.serverUrl, 'System/Configuration'),
                {
                    headers: {
                        Authorization: buildSettingsAuthHeader(
                            clientVersion,
                            activeSession.accessToken
                        )
                    },
                    method: 'GET'
                },
                signal,
                async (response, timeoutSignal) => {
                    if (!response.ok) {
                        return null;
                    }

                    const payload = await readJsonWithSignal(
                        response,
                        timeoutSignal
                    );

                    return isRecord(payload) ? payload : null;
                }
            );
        } catch {
            return null;
        }
    };

    const fetchDisplayPreferences = async (
        activeSession: ConnectedSession,
        signal: AbortSignal
    ): Promise<DisplayPreferencesDto> => {
        const payload = await fetchJsonWithTimeout(
            buildServerUrl(
                activeSession.serverUrl,
                buildDisplayPreferencesPath(activeSession.userId)
            ),
            {
                headers: {
                    Authorization: buildSettingsAuthHeader(
                        clientVersion,
                        activeSession.accessToken
                    )
                },
                method: 'GET'
            },
            signal
        );

        return parseDisplayPreferencesDto(payload);
    };

    const createSessionLiveRemote = (
        activeSession: ConnectedSession
    ): LiveRemoteHandle =>
        Object.freeze({
            client: createClient(
                {
                    accessToken: activeSession.accessToken,
                    clientVersion,
                    deviceId: SETTINGS_CLIENT_DEVICE_ID,
                    deviceName: 'Web Companion',
                    serverAddress: activeSession.serverUrl
                },
                fetchFn,
                nowMs,
                { requestTimeoutMs }
            ),
            userId: activeSession.userId
        });

    const fetchInitialRemoteSessions = async (
        remote: LiveRemoteHandle | null,
        signal: AbortSignal
    ): Promise<
        Readonly<{
            errorNote?: string;
            sessions: readonly JellyfinSessionSummary[];
        }>
    > => {
        if (!remote) {
            return Object.freeze({ sessions: Object.freeze([]) });
        }

        try {
            const sessions = await remote.client.getActiveCastSessions(
                signal,
                remote.userId
            );

            return Object.freeze({ sessions });
        } catch {
            return Object.freeze({
                errorNote:
                    'Unable to query active Chromecast sessions right now. Click Refresh TVs to retry.',
                sessions: Object.freeze([])
            });
        }
    };

    const reportAsyncError = (error: unknown): void => {
        if (isAbortError(error) || isDisposed()) {
            return;
        }

        const settingsError = toSettingsError(error);

        if (settingsError) {
            showStatus('error', settingsError.message);

            return;
        }

        showStatus('error', UNREACHABLE_ERROR_MESSAGE);
    };

    const handleConnectSubmit = (event: Event): void => {
        event.preventDefault();

        if (busy) {
            return;
        }

        const normalizedUrl = normalizeServerUrl(elements.serverUrl.value);

        if (!normalizedUrl) {
            elements.mixedContentHelper.classList.add('d-none');
            showStatus(
                'error',
                'Enter a valid Jellyfin server URL starting with http:// or https://.'
            );

            return;
        }

        if (isMixedContentBlocked(pageProtocol, normalizedUrl)) {
            elements.mixedContentHelper.classList.remove('d-none');
            showStatus('error', MIXED_CONTENT_ERROR_MESSAGE);

            return;
        }

        elements.mixedContentHelper.classList.add('d-none');

        const previousSession = session;
        const selectedAuthMode = authMode;
        const wantsLiveRemote = elements.liveRemoteToggle.checked;
        const controller = new AbortController();

        activeAbort = controller;

        const { signal } = controller;

        setBusy(true);
        showStatus('info', 'Connecting to Jellyfin and loading preferences…');

        void (async (): Promise<void> => {
            let createdSession: ConnectedSession | null = null;

            try {
                let nextSession: ConnectedSession;

                if (selectedAuthMode === 'password') {
                    nextSession = await authenticateWithPassword(
                        normalizedUrl,
                        signal
                    );
                } else if (selectedAuthMode === 'quickconnect') {
                    nextSession = await authenticateWithQuickConnect(
                        normalizedUrl,
                        signal
                    );
                } else {
                    nextSession = await authenticateWithToken(
                        normalizedUrl,
                        signal
                    );
                }

                createdSession = nextSession;

                if (isCancelled(signal)) {
                    throw createAbortError();
                }

                elements.password.value = '';

                const nextLiveRemote = wantsLiveRemote
                    ? createSessionLiveRemote(nextSession)
                    : null;
                const [dto, serverConfig, remoteProbe] = await Promise.all([
                    fetchDisplayPreferences(nextSession, signal),
                    fetchServerConfigIfAdmin(nextSession, signal),
                    fetchInitialRemoteSessions(nextLiveRemote, signal)
                ]);

                if (isCancelled(signal)) {
                    throw createAbortError();
                }

                const bundle = parseCustomPrefsBundle(dto.CustomPrefs);

                session = nextSession;
                createdSession = null;
                liveRemote = nextLiveRemote;
                liveRemoteActive = wantsLiveRemote;
                loadedDto = dto;
                loadedServerConfig = serverConfig;
                globalPrefs = bundle.preferences;
                savedGlobalPrefs = bundle.preferences;
                deviceProfiles = { ...bundle.deviceProfiles };
                savedDeviceProfiles = bundle.deviceProfiles;
                selectedProfile = '';
                attachPageHideListener();

                if (wantsLiveRemote) {
                    elements.liveRemoteCard.classList.remove('d-none');
                    renderRemoteSessions(
                        remoteProbe.sessions,
                        remoteProbe.errorNote
                    );
                } else {
                    elements.liveRemoteCard.classList.add('d-none');
                    renderRemoteSessions([]);
                }

                renderServerSetup(serverConfig);
                renderProfileSelector();
                applyPreferencesToForm(globalPrefs);
                elements.connectionSummary.textContent = `Connected as ${nextSession.userName} on ${nextSession.serverUrl}`;
                elements.preferencesSection.classList.remove('d-none');
                elements.preferencesHeading.focus();
                showStatus(
                    'success',
                    wantsLiveRemote
                        ? `Loaded Cast receiver preferences for ${nextSession.userName} with Live TV Remote enabled.`
                        : `Loaded Cast receiver preferences for ${nextSession.userName}.`
                );

                if (previousSession) {
                    await logoutOwnedSession(previousSession);
                }
            } catch (error) {
                if (createdSession) {
                    await logoutOwnedSession(createdSession);
                }

                reportAsyncError(error);
            } finally {
                releaseAbortController(controller);
            }
        })();
    };

    const handleCheckReachabilityClick = (): void => {
        if (busy) {
            return;
        }

        const normalizedUrl = normalizeServerUrl(elements.serverUrl.value);

        if (!normalizedUrl) {
            elements.mixedContentHelper.classList.add('d-none');
            renderDiagnosticList(
                elements.reachabilityResults,
                evaluateCastReachability({
                    pageProtocol,
                    serverAddress: elements.serverUrl.value
                })
            );
            showStatus(
                'error',
                'Enter a valid Jellyfin server URL starting with http:// or https://.'
            );

            return;
        }

        if (isMixedContentBlocked(pageProtocol, normalizedUrl)) {
            elements.mixedContentHelper.classList.remove('d-none');
            renderDiagnosticList(
                elements.reachabilityResults,
                evaluateCastReachability({
                    pageProtocol,
                    serverAddress: normalizedUrl
                })
            );
            showStatus('error', MIXED_CONTENT_ERROR_MESSAGE);

            return;
        }

        elements.mixedContentHelper.classList.add('d-none');

        const controller = new AbortController();

        activeAbort = controller;

        const { signal } = controller;

        setBusy(true);
        showStatus('info', 'Checking Cast reachability…');

        void (async (): Promise<void> => {
            try {
                const payload = await runFetchWithTimeout(
                    buildServerUrl(normalizedUrl, 'System/Info/Public'),
                    { method: 'GET' },
                    signal,
                    async (response, timeoutSignal) => {
                        if (!response.ok) {
                            throw new SettingsAppError(
                                `Jellyfin server returned HTTP ${response.status} for System/Info/Public.`
                            );
                        }

                        return readJsonWithSignal(response, timeoutSignal);
                    }
                );
                const publicInfo = parsePublicSystemInfo(payload);

                if (!publicInfo) {
                    throw new SettingsAppError(
                        'Server responded, but did not return valid Jellyfin public system info.'
                    );
                }

                const items = evaluateCastReachability({
                    pageProtocol,
                    publicInfo,
                    serverAddress: normalizedUrl
                });

                renderDiagnosticList(elements.reachabilityResults, items);

                const hasIssue = items.some(
                    (item) => item.level === 'error' || item.level === 'warn'
                );

                showStatus(
                    hasIssue ? 'info' : 'success',
                    hasIssue
                        ? 'Cast reachability check completed with warnings or issues.'
                        : 'Server is reachable and looks ready for Chromecast.'
                );
            } catch (error) {
                if (isAbortError(error) || isDisposed()) {
                    return;
                }

                const settingsError = toSettingsError(error);
                const fetchError =
                    settingsError?.message ?? UNREACHABLE_ERROR_MESSAGE;

                renderDiagnosticList(
                    elements.reachabilityResults,
                    evaluateCastReachability({
                        fetchError,
                        pageProtocol,
                        serverAddress: normalizedUrl
                    })
                );
                showStatus('error', fetchError);
            } finally {
                releaseAbortController(controller);
            }
        })();
    };

    const handleCopySnippetClick = (): void => {
        void (async (): Promise<void> => {
            let copied: boolean;

            try {
                await copyText(consoleSnippet);
                copied = true;
            } catch {
                copied = false;
            }

            if (isDisposed()) {
                return;
            }

            if (copied) {
                showStatus(
                    'success',
                    'Copied Jellyfin Web Console snippet to clipboard.'
                );
            } else {
                showStatus(
                    'error',
                    'Unable to copy automatically. Select and copy the snippet manually.'
                );
            }
        })();
    };

    const handleQuickConnectCancelClick = (): void => {
        if (!activeAbort) {
            return;
        }

        activeAbort.abort();
        activeAbort = null;
        hideQuickConnectCodeBox();
        setBusy(false);
        showStatus('info', 'Quick Connect cancelled.');
    };

    const handleSaveSubmit = (event: Event): void => {
        event.preventDefault();

        if (busy || !session) {
            return;
        }

        const formPrefs = readPreferencesFromForm(true);

        if (!formPrefs) {
            return;
        }

        const activeSession = session;
        const activeLiveRemote = liveRemote;
        const keepLiveOpen = liveRemoteActive;
        const selectedRemote = keepLiveOpen ? getSelectedRemoteSession() : null;
        const nextGlobalPrefs = selectedProfile ? globalPrefs : formPrefs;
        const nextProfiles: Record<string, Partial<ReceiverPreferences>> = {
            ...deviceProfiles
        };

        if (selectedProfile) {
            nextProfiles[selectedProfile] = diffReceiverPreferences(
                globalPrefs,
                formPrefs
            );
        }

        const payload = mergeDisplayPreferencesDto(
            loadedDto,
            nextGlobalPrefs,
            nextProfiles
        );
        const controller = new AbortController();

        activeAbort = controller;

        const { signal } = controller;

        setBusy(true);
        showStatus('info', 'Saving preferences to Jellyfin…');

        void (async (): Promise<void> => {
            try {
                await runFetchWithTimeout(
                    buildServerUrl(
                        activeSession.serverUrl,
                        buildDisplayPreferencesPath(activeSession.userId)
                    ),
                    {
                        body: JSON.stringify(payload),
                        headers: {
                            Authorization: buildSettingsAuthHeader(
                                clientVersion,
                                activeSession.accessToken
                            ),
                            'Content-Type': 'application/json'
                        },
                        method: 'POST'
                    },
                    signal,
                    assertOkResponse
                );

                if (activeSession.ownsSession && !keepLiveOpen) {
                    await logoutOwnedSession(activeSession);

                    if (isDisposed()) {
                        return;
                    }

                    clearConnectedSessionState();
                    elements.password.value = '';
                    showStatus(
                        'success',
                        'Preferences saved to Jellyfin and temporary session signed out.'
                    );

                    return;
                }

                if (isDisposed()) {
                    return;
                }

                loadedDto = payload;
                globalPrefs = nextGlobalPrefs;
                savedGlobalPrefs = nextGlobalPrefs;

                const persistedProfiles = parseDeviceProfiles(nextProfiles);

                deviceProfiles = { ...persistedProfiles };
                savedDeviceProfiles = persistedProfiles;

                if (
                    selectedProfile &&
                    !Object.prototype.hasOwnProperty.call(
                        deviceProfiles,
                        selectedProfile
                    )
                ) {
                    selectedProfile = '';
                }

                renderProfileSelector();

                if (activeLiveRemote && selectedRemote?.supportsRemoteControl) {
                    let reloadPushed = false;

                    try {
                        await activeLiveRemote.client.sendSessionCommand(
                            selectedRemote.id,
                            'SendString',
                            buildTinkerNorthSendStringArgs({
                                tinkernorth: 'ReloadPreferences'
                            }),
                            signal
                        );
                        reloadPushed = true;
                    } catch {
                        reloadPushed = false;
                    }

                    if (isDisposed()) {
                        return;
                    }

                    showStatus(
                        'success',
                        reloadPushed
                            ? `Preferences saved to Jellyfin and pushed live to ${selectedRemote.summary.deviceName}.`
                            : 'Preferences saved to Jellyfin (could not push live reload to TV).'
                    );

                    return;
                }

                showStatus('success', 'Preferences saved to Jellyfin.');
            } catch (error) {
                reportAsyncError(error);
            } finally {
                releaseAbortController(controller);
            }
        })();
    };

    const handleServerReceiverAction = (action: 'install' | 'remove'): void => {
        if (busy || !session || !loadedServerConfig) {
            return;
        }

        const activeSession = session;
        const updatedConfig = buildUpdatedServerConfig(
            loadedServerConfig,
            action
        );
        const controller = new AbortController();

        activeAbort = controller;

        const { signal } = controller;

        setBusy(true);
        showStatus(
            'info',
            action === 'install'
                ? 'Registering TinkerNorth Cast receiver on Jellyfin…'
                : 'Removing TinkerNorth Cast receiver from Jellyfin…'
        );

        void (async (): Promise<void> => {
            try {
                await runFetchWithTimeout(
                    buildServerUrl(
                        activeSession.serverUrl,
                        'System/Configuration'
                    ),
                    {
                        body: JSON.stringify(updatedConfig),
                        headers: {
                            Authorization: buildSettingsAuthHeader(
                                clientVersion,
                                activeSession.accessToken
                            ),
                            'Content-Type': 'application/json'
                        },
                        method: 'POST'
                    },
                    signal,
                    assertOkResponse
                );

                if (isDisposed()) {
                    return;
                }

                loadedServerConfig = updatedConfig;
                renderServerSetup(updatedConfig);
                showStatus(
                    'success',
                    action === 'install'
                        ? `Registered ${TINKERNORTH_CAST_APP_NAME} (${TINKERNORTH_CAST_APP_ID}) on Jellyfin. Refresh your Jellyfin app and select ${TINKERNORTH_CAST_APP_NAME} under Playback -> Google Cast version.`
                        : `Removed ${TINKERNORTH_CAST_APP_NAME} (${TINKERNORTH_CAST_APP_ID}) from Jellyfin.`
                );
            } catch (error) {
                reportAsyncError(error);
            } finally {
                releaseAbortController(controller);
            }
        })();
    };

    const updateRemoteSession = (
        sessionId: string,
        updater: (entry: ActiveRemoteSession) => ActiveRemoteSession
    ): void => {
        remoteSessions = Object.freeze(
            remoteSessions.map((entry) =>
                entry.id === sessionId ? updater(entry) : entry
            )
        );
    };

    const runRemoteCommand = (
        name: string,
        args: Readonly<Record<string, string>>,
        pendingMessage: string,
        successMessage: (deviceName: string) => string,
        callbacks?: Readonly<{
            onError?: () => void;
            onSuccess?: (selectedRemote: ActiveRemoteSession) => void;
        }>
    ): void => {
        const selectedRemote = getSelectedRemoteSession();

        if (busy || !liveRemote || !selectedRemote?.supportsRemoteControl) {
            callbacks?.onError?.();

            return;
        }

        const activeRemote = liveRemote;
        const controller = new AbortController();

        activeAbort = controller;

        const { signal } = controller;

        setBusy(true);
        showStatus('info', pendingMessage);

        void (async (): Promise<void> => {
            try {
                await activeRemote.client.sendSessionCommand(
                    selectedRemote.id,
                    name,
                    args,
                    signal
                );

                if (isCancelled(signal)) {
                    return;
                }

                callbacks?.onSuccess?.(selectedRemote);
                showStatus(
                    'success',
                    successMessage(selectedRemote.summary.deviceName)
                );
            } catch (error) {
                if (!isDisposed()) {
                    callbacks?.onError?.();
                }

                reportAsyncError(error);
            } finally {
                releaseAbortController(controller);
            }
        })();
    };

    const runRemotePlaystateCommand = (
        command: JellyfinPlaystateCommand,
        pendingMessage: string,
        successMessage: (deviceName: string) => string
    ): void => {
        const selectedRemote = getSelectedRemoteSession();

        if (busy || !liveRemote || !selectedRemote?.supportsRemoteControl) {
            return;
        }

        const activeRemote = liveRemote;
        const controller = new AbortController();

        activeAbort = controller;

        const { signal } = controller;

        setBusy(true);
        showStatus('info', pendingMessage);

        void (async (): Promise<void> => {
            try {
                await activeRemote.client.sendPlaystateCommand(
                    selectedRemote.id,
                    command,
                    undefined,
                    signal
                );

                if (isCancelled(signal)) {
                    return;
                }

                showStatus(
                    'success',
                    successMessage(selectedRemote.summary.deviceName)
                );
            } catch (error) {
                reportAsyncError(error);
            } finally {
                releaseAbortController(controller);
            }
        })();
    };

    const handleRemoteRefreshClick = (): void => {
        if (busy || !liveRemote) {
            return;
        }

        const activeRemote = liveRemote;
        const controller = new AbortController();

        activeAbort = controller;

        const { signal } = controller;

        setBusy(true);
        showStatus('info', 'Scanning for active Chromecast TVs…');

        void (async (): Promise<void> => {
            try {
                const sessions =
                    await activeRemote.client.getActiveCastSessions(
                        signal,
                        activeRemote.userId
                    );

                if (isCancelled(signal)) {
                    return;
                }

                renderRemoteSessions(sessions);

                const count = remoteSessions.length;

                showStatus(
                    count > 0 ? 'success' : 'info',
                    count > 0
                        ? `Found ${count} active Chromecast TV${count === 1 ? '' : 's'}.`
                        : 'No active Chromecast TVs found right now.'
                );
            } catch (error) {
                reportAsyncError(error);
            } finally {
                releaseAbortController(controller);
            }
        })();
    };

    const handleRemotePrevClick = (): void => {
        runRemotePlaystateCommand(
            'PreviousTrack',
            'Skipping to previous track on Chromecast…',
            (deviceName) => `Skipped to previous track on ${deviceName}.`
        );
    };

    const handleRemoteBackClick = (): void => {
        runRemotePlaystateCommand(
            'Rewind',
            'Rewinding 30s on Chromecast…',
            (deviceName) => `Rewound 30s on ${deviceName}.`
        );
    };

    const handleRemoteFwdClick = (): void => {
        runRemotePlaystateCommand(
            'FastForward',
            'Fast-forwarding 30s on Chromecast…',
            (deviceName) => `Fast-forwarded 30s on ${deviceName}.`
        );
    };

    const handleRemotePlayPauseClick = (): void => {
        runRemotePlaystateCommand(
            'PlayPause',
            'Toggling playback on Chromecast…',
            (deviceName) => `Toggled Play / Pause on ${deviceName}.`
        );
    };

    const handleRemoteStopClick = (): void => {
        runRemotePlaystateCommand(
            'Stop',
            'Stopping playback on Chromecast…',
            (deviceName) => `Stopped playback on ${deviceName}.`
        );
    };

    const handleRemoteNextClick = (): void => {
        runRemotePlaystateCommand(
            'NextTrack',
            'Skipping to next track on Chromecast…',
            (deviceName) => `Skipped to next track on ${deviceName}.`
        );
    };

    const runRemoteTrackSwitch = (
        kind: 'audio' | 'subtitle',
        rawValue: string
    ): void => {
        const index = Number(rawValue);
        const minIndex = kind === 'subtitle' ? -1 : 0;

        if (!rawValue || !Number.isInteger(index) || index < minIndex) {
            renderRemoteTrackPickers();

            return;
        }

        const commandName =
            kind === 'audio' ? 'SetAudioStreamIndex' : 'SetSubtitleStreamIndex';

        runRemoteCommand(
            commandName,
            Object.freeze({ Index: String(index) }),
            kind === 'audio'
                ? 'Switching audio track on Chromecast…'
                : 'Switching subtitle track on Chromecast…',
            (deviceName) => {
                if (kind === 'audio') {
                    return `Switched audio track on ${deviceName}.`;
                }

                return index === -1
                    ? `Disabled subtitles on ${deviceName}.`
                    : `Switched subtitle track on ${deviceName}.`;
            },
            {
                onError: (): void => {
                    renderRemoteTrackPickers();
                },
                onSuccess: (selectedRemote): void => {
                    updateRemoteSession(selectedRemote.id, (entry) =>
                        Object.freeze(
                            kind === 'audio'
                                ? { ...entry, audioStreamIndex: index }
                                : { ...entry, subtitleStreamIndex: index }
                        )
                    );
                    renderRemoteTrackPickers();
                }
            }
        );
    };

    const handleRemoteAudioChange = (): void => {
        runRemoteTrackSwitch('audio', elements.remoteAudioSelect.value);
    };

    const handleRemoteSubtitleChange = (): void => {
        runRemoteTrackSwitch('subtitle', elements.remoteSubtitleSelect.value);
    };

    const handleRemoteSubOffsetBackClick = (): void => {
        runRemoteCommand(
            'SendString',
            buildTinkerNorthSendStringArgs({
                deltaMs: -SUBTITLE_OFFSET_STEP_MS,
                tinkernorth: 'SetSubtitleOffset'
            }),
            'Adjusting subtitle sync (-0.5s) on Chromecast…',
            (deviceName) => `Shifted subtitle sync by -0.5s on ${deviceName}.`
        );
    };

    const handleRemoteSubOffsetResetClick = (): void => {
        runRemoteCommand(
            'SendString',
            buildTinkerNorthSendStringArgs({
                offsetMs: 0,
                tinkernorth: 'SetSubtitleOffset'
            }),
            'Resetting subtitle sync (0.0s) on Chromecast…',
            (deviceName) => `Reset subtitle sync to 0.0s on ${deviceName}.`
        );
    };

    const handleRemoteSubOffsetFwdClick = (): void => {
        runRemoteCommand(
            'SendString',
            buildTinkerNorthSendStringArgs({
                deltaMs: SUBTITLE_OFFSET_STEP_MS,
                tinkernorth: 'SetSubtitleOffset'
            }),
            'Adjusting subtitle sync (+0.5s) on Chromecast…',
            (deviceName) => `Shifted subtitle sync by +0.5s on ${deviceName}.`
        );
    };

    const getSavedPreferencesForActiveProfile = (): ReceiverPreferences =>
        selectedProfile
            ? resolveDevicePreferences(
                  savedGlobalPrefs,
                  savedDeviceProfiles,
                  selectedProfile
              )
            : savedGlobalPrefs;

    const handleRemotePreviewClick = (): void => {
        if (
            busy ||
            !liveRemote ||
            !getSelectedRemoteSession()?.supportsRemoteControl
        ) {
            return;
        }

        const draft = readPreferencesFromForm(true);

        if (!draft) {
            return;
        }

        runRemoteCommand(
            'SendString',
            buildTinkerNorthSendStringArgs({
                patch: draft,
                tinkernorth: 'PreviewPreferences'
            }),
            'Pushing live preview to Chromecast…',
            (deviceName) => `Pushed live preview to ${deviceName}.`
        );
    };

    const handleRemoteRevertPreviewClick = (): void => {
        runRemoteCommand(
            'SendString',
            buildTinkerNorthSendStringArgs({
                tinkernorth: 'ReloadPreferences'
            }),
            'Reverting preview and reloading saved preferences on Chromecast…',
            (deviceName) =>
                `Reverted preview and reloaded saved preferences on ${deviceName}.`,
            {
                onSuccess: (): void => {
                    globalPrefs = savedGlobalPrefs;
                    deviceProfiles = { ...savedDeviceProfiles };

                    if (
                        selectedProfile &&
                        !Object.prototype.hasOwnProperty.call(
                            deviceProfiles,
                            selectedProfile
                        )
                    ) {
                        selectedProfile = '';
                    }

                    renderProfileSelector();
                    applyPreferencesToForm(
                        getSavedPreferencesForActiveProfile()
                    );
                }
            }
        );
    };

    const handleRemoteReloadClick = (): void => {
        runRemoteCommand(
            'SendString',
            buildTinkerNorthSendStringArgs({
                tinkernorth: 'ReloadPreferences'
            }),
            'Applying saved preferences on Chromecast…',
            (deviceName) =>
                `Triggered saved preference reload on ${deviceName}.`
        );
    };

    const handleRemoteStatsClick = (): void => {
        runRemoteCommand(
            'ToggleStats',
            Object.freeze({}),
            'Toggling Nerd Stats overlay on Chromecast…',
            (deviceName) => `Toggled Nerd Stats overlay on ${deviceName}.`
        );
    };

    const handleRemoteSleepApplyClick = (): void => {
        const selection = elements.remoteSleepSelect.value;
        const args = buildSleepTimerCommandArgs(selection);

        runRemoteCommand(
            'SendString',
            args,
            'Updating sleep timer on Chromecast…',
            (deviceName) => {
                if (selection === 'off') {
                    return `Cancelled sleep timer on ${deviceName}.`;
                }

                if (selection === 'end_of_item') {
                    return `Set sleep timer to End of Item on ${deviceName}.`;
                }

                return `Set ${selection}-minute sleep timer on ${deviceName}.`;
            }
        );
    };

    const handleRemoteCreateProfileClick = (): void => {
        const selectedRemote = getSelectedRemoteSession();

        if (!selectedRemote?.summary.hasDeviceName) {
            return;
        }

        elements.profileNameInput.value = selectedRemote.summary.deviceName;
        addOrSelectDeviceProfile(selectedRemote.summary.deviceName);
    };

    const handleRemoteSessionChange = (): void => {
        renderRemoteSessionInfo();
    };

    const handleProfileSelectChange = (): void => {
        if (busy) {
            elements.profileSelect.value = selectedProfile;

            return;
        }

        const targetProfile = elements.profileSelect.value;

        if (!commitCurrentFormDraft()) {
            elements.profileSelect.value = selectedProfile;

            return;
        }

        selectedProfile = targetProfile;
        renderProfileSelector();
        applyPreferencesToForm(getDisplayedPreferences());
    };

    const handleProfileAddClick = (): void => {
        addOrSelectDeviceProfile(elements.profileNameInput.value);
    };

    const handleProfileDeleteClick = (): void => {
        if (busy || !selectedProfile) {
            return;
        }

        const removedName = selectedProfile;

        Reflect.deleteProperty(deviceProfiles, removedName);
        selectedProfile = '';
        renderProfileSelector();
        applyPreferencesToForm(globalPrefs);
        showStatus(
            'info',
            `Removed TV profile "${removedName}". Click Save to Jellyfin to apply.`
        );
    };

    const onInstallReceiverClick = (): void => {
        handleServerReceiverAction('install');
    };

    const onRemoveReceiverClick = (): void => {
        handleServerReceiverAction('remove');
    };

    const handleDisconnectClick = (): void => {
        if (busy || !session) {
            return;
        }

        const activeSession = session;

        setBusy(true);

        void (async (): Promise<void> => {
            try {
                await logoutOwnedSession(activeSession);

                if (isDisposed()) {
                    return;
                }

                clearConnectedSessionState();
                elements.password.value = '';
                elements.apiToken.value = '';
                showStatus('info', 'Disconnected from Jellyfin.');
            } finally {
                if (!isDisposed()) {
                    setBusy(false);
                }
            }
        })();
    };

    const handleResetDefaultsClick = (): void => {
        if (busy) {
            return;
        }

        if (selectedProfile) {
            deviceProfiles[selectedProfile] = Object.freeze({});
            applyPreferencesToForm(globalPrefs);
            showStatus(
                'info',
                `Reset "${selectedProfile}" to Global Defaults. Click Save to Jellyfin to apply.`
            );

            return;
        }

        applyPreferencesToForm(DEFAULT_RECEIVER_PREFERENCES);
        showStatus(
            'info',
            'Form reset to recommended defaults. Click Save to Jellyfin to apply.'
        );
    };

    const handlePreferencesFormChange = (): void => {
        syncCustomBitrateVisibility();
        syncSubtitleOverrideControls();
        refreshPreferenceDiagnostics();
    };

    const onPasswordModeClick = (): void => {
        setAuthMode('password');
    };

    const onQuickConnectModeClick = (): void => {
        setAuthMode('quickconnect');
    };

    const onTokenModeClick = (): void => {
        setAuthMode('token');
    };

    const onThemeSystemClick = (): void => {
        applyTheme('system', true);
    };

    const onThemeDarkClick = (): void => {
        applyTheme('dark', true);
    };

    const onThemeLightClick = (): void => {
        applyTheme('light', true);
    };

    const handleLocaleSelectChange = (): void => {
        applyLocale(
            normalizeSettingsLocalePreference(
                elements.settingsLocaleSelect.value
            ),
            true
        );
    };

    const handleCustomAccentPickerInput = (): void => {
        syncAccentControls(elements.customAccentPicker.value);
    };

    const handleCustomAccentHexInput = (): void => {
        const raw = elements.customAccentHexInput.value.trim();
        const normalized = normalizeCustomAccentHex(raw);

        if (normalized) {
            elements.customAccentPicker.value = normalized.toLowerCase();
            syncAccentSwatches(normalized);

            return;
        }

        if (!raw) {
            elements.customAccentPicker.value = DEFAULT_ACCENT_PICKER_HEX;
            syncAccentSwatches('');

            return;
        }

        syncAccentSwatches('__none__');
    };

    const handleCustomAccentHexChange = (): void => {
        syncAccentControls(elements.customAccentHexInput.value);
    };

    const handleCustomAccentClearClick = (): void => {
        syncAccentControls('');
    };

    const accentSwatchListeners = elements.accentSwatchButtons.map((button) => {
        const swatchHex = normalizeCustomAccentHex(
            button.getAttribute('data-accent-hex')
        );
        const listener = (): void => {
            syncAccentControls(swatchHex);
        };

        return Object.freeze([button, listener] as const);
    });

    elements.consoleSnippetCode.textContent = consoleSnippet;
    applyTheme(readStoredTheme(doc), false);
    renderProfileSelector();
    renderRemoteSessions([]);
    applyLocale(readStoredLocale(doc), false);
    applyPreferencesToForm(DEFAULT_RECEIVER_PREFERENCES);
    setAuthMode('password');

    elements.authModePassword.addEventListener('click', onPasswordModeClick);
    elements.authModeQuickConnect.addEventListener(
        'click',
        onQuickConnectModeClick
    );
    elements.authModeToken.addEventListener('click', onTokenModeClick);
    elements.themeModeSystem.addEventListener('click', onThemeSystemClick);
    elements.themeModeDark.addEventListener('click', onThemeDarkClick);
    elements.themeModeLight.addEventListener('click', onThemeLightClick);
    elements.settingsLocaleSelect.addEventListener(
        'change',
        handleLocaleSelectChange
    );

    for (const [button, listener] of accentSwatchListeners) {
        button.addEventListener('click', listener);
    }

    elements.customAccentPicker.addEventListener(
        'input',
        handleCustomAccentPickerInput
    );
    elements.customAccentPicker.addEventListener(
        'change',
        handleCustomAccentPickerInput
    );
    elements.customAccentHexInput.addEventListener(
        'input',
        handleCustomAccentHexInput
    );
    elements.customAccentHexInput.addEventListener(
        'change',
        handleCustomAccentHexChange
    );
    elements.customAccentClearButton.addEventListener(
        'click',
        handleCustomAccentClearClick
    );
    elements.checkReachabilityButton.addEventListener(
        'click',
        handleCheckReachabilityClick
    );
    elements.copySnippetButton.addEventListener(
        'click',
        handleCopySnippetClick
    );
    elements.quickConnectCancelButton.addEventListener(
        'click',
        handleQuickConnectCancelClick
    );
    elements.connectionForm.addEventListener('submit', handleConnectSubmit);
    elements.preferencesForm.addEventListener('submit', handleSaveSubmit);
    elements.preferencesForm.addEventListener(
        'change',
        handlePreferencesFormChange
    );
    elements.maxBitrateSelect.addEventListener(
        'change',
        handlePreferencesFormChange
    );
    elements.subtitleOverrideModeSelect.addEventListener(
        'change',
        handlePreferencesFormChange
    );
    elements.disconnectButton.addEventListener('click', handleDisconnectClick);
    elements.installReceiverButton.addEventListener(
        'click',
        onInstallReceiverClick
    );
    elements.removeReceiverButton.addEventListener(
        'click',
        onRemoveReceiverClick
    );
    elements.resetDefaultsButton.addEventListener(
        'click',
        handleResetDefaultsClick
    );
    elements.profileSelect.addEventListener(
        'change',
        handleProfileSelectChange
    );
    elements.profileAddButton.addEventListener('click', handleProfileAddClick);
    elements.profileDeleteButton.addEventListener(
        'click',
        handleProfileDeleteClick
    );
    elements.remoteSessionSelect.addEventListener(
        'change',
        handleRemoteSessionChange
    );
    elements.remoteRefreshButton.addEventListener(
        'click',
        handleRemoteRefreshClick
    );
    elements.remoteDisconnectButton.addEventListener(
        'click',
        handleDisconnectClick
    );
    elements.remoteCreateProfileButton.addEventListener(
        'click',
        handleRemoteCreateProfileClick
    );
    elements.remotePrevButton.addEventListener('click', handleRemotePrevClick);
    elements.remoteBackButton.addEventListener('click', handleRemoteBackClick);
    elements.remotePlayPauseButton.addEventListener(
        'click',
        handleRemotePlayPauseClick
    );
    elements.remoteStopButton.addEventListener('click', handleRemoteStopClick);
    elements.remoteFwdButton.addEventListener('click', handleRemoteFwdClick);
    elements.remoteNextButton.addEventListener('click', handleRemoteNextClick);
    elements.remoteAudioSelect.addEventListener(
        'change',
        handleRemoteAudioChange
    );
    elements.remoteSubtitleSelect.addEventListener(
        'change',
        handleRemoteSubtitleChange
    );
    elements.remoteSubOffsetBackButton.addEventListener(
        'click',
        handleRemoteSubOffsetBackClick
    );
    elements.remoteSubOffsetResetButton.addEventListener(
        'click',
        handleRemoteSubOffsetResetClick
    );
    elements.remoteSubOffsetFwdButton.addEventListener(
        'click',
        handleRemoteSubOffsetFwdClick
    );
    elements.remotePreviewButton.addEventListener(
        'click',
        handleRemotePreviewClick
    );
    elements.remoteRevertPreviewButton.addEventListener(
        'click',
        handleRemoteRevertPreviewClick
    );
    elements.remoteReloadButton.addEventListener(
        'click',
        handleRemoteReloadClick
    );
    elements.remoteStatsButton.addEventListener(
        'click',
        handleRemoteStatsClick
    );
    elements.remoteSleepApplyButton.addEventListener(
        'click',
        handleRemoteSleepApplyClick
    );

    return Object.freeze({
        dispose: (): void => {
            disposed = true;
            detachPageHideListener();
            activeAbort?.abort();
            activeAbort = null;
            session = null;
            liveRemote = null;
            liveRemoteActive = false;
            loadedDto = null;
            loadedServerConfig = null;
            savedGlobalPrefs = DEFAULT_RECEIVER_PREFERENCES;
            savedDeviceProfiles = Object.freeze({});
            remoteSessionErrorNote = undefined;
            remoteSessions = Object.freeze([]);
            remoteReadOnlyNotice.remove();
            hideQuickConnectCodeBox();
            renderDiagnosticList(elements.reachabilityResults, []);
            renderDiagnosticList(elements.preferencesDiagnostics, []);
            elements.mixedContentHelper.classList.add('d-none');
            elements.liveRemoteCard.classList.add('d-none');
            elements.authModePassword.removeEventListener(
                'click',
                onPasswordModeClick
            );
            elements.authModeQuickConnect.removeEventListener(
                'click',
                onQuickConnectModeClick
            );
            elements.authModeToken.removeEventListener(
                'click',
                onTokenModeClick
            );
            elements.themeModeSystem.removeEventListener(
                'click',
                onThemeSystemClick
            );
            elements.themeModeDark.removeEventListener(
                'click',
                onThemeDarkClick
            );
            elements.themeModeLight.removeEventListener(
                'click',
                onThemeLightClick
            );
            elements.settingsLocaleSelect.removeEventListener(
                'change',
                handleLocaleSelectChange
            );

            for (const [button, listener] of accentSwatchListeners) {
                button.removeEventListener('click', listener);
            }

            elements.customAccentPicker.removeEventListener(
                'input',
                handleCustomAccentPickerInput
            );
            elements.customAccentPicker.removeEventListener(
                'change',
                handleCustomAccentPickerInput
            );
            elements.customAccentHexInput.removeEventListener(
                'input',
                handleCustomAccentHexInput
            );
            elements.customAccentHexInput.removeEventListener(
                'change',
                handleCustomAccentHexChange
            );
            elements.customAccentClearButton.removeEventListener(
                'click',
                handleCustomAccentClearClick
            );
            elements.checkReachabilityButton.removeEventListener(
                'click',
                handleCheckReachabilityClick
            );
            elements.copySnippetButton.removeEventListener(
                'click',
                handleCopySnippetClick
            );
            elements.quickConnectCancelButton.removeEventListener(
                'click',
                handleQuickConnectCancelClick
            );
            elements.connectionForm.removeEventListener(
                'submit',
                handleConnectSubmit
            );
            elements.preferencesForm.removeEventListener(
                'submit',
                handleSaveSubmit
            );
            elements.preferencesForm.removeEventListener(
                'change',
                handlePreferencesFormChange
            );
            elements.maxBitrateSelect.removeEventListener(
                'change',
                handlePreferencesFormChange
            );
            elements.subtitleOverrideModeSelect.removeEventListener(
                'change',
                handlePreferencesFormChange
            );
            elements.disconnectButton.removeEventListener(
                'click',
                handleDisconnectClick
            );
            elements.installReceiverButton.removeEventListener(
                'click',
                onInstallReceiverClick
            );
            elements.removeReceiverButton.removeEventListener(
                'click',
                onRemoveReceiverClick
            );
            elements.resetDefaultsButton.removeEventListener(
                'click',
                handleResetDefaultsClick
            );
            elements.profileSelect.removeEventListener(
                'change',
                handleProfileSelectChange
            );
            elements.profileAddButton.removeEventListener(
                'click',
                handleProfileAddClick
            );
            elements.profileDeleteButton.removeEventListener(
                'click',
                handleProfileDeleteClick
            );
            elements.remoteSessionSelect.removeEventListener(
                'change',
                handleRemoteSessionChange
            );
            elements.remoteRefreshButton.removeEventListener(
                'click',
                handleRemoteRefreshClick
            );
            elements.remoteDisconnectButton.removeEventListener(
                'click',
                handleDisconnectClick
            );
            elements.remoteCreateProfileButton.removeEventListener(
                'click',
                handleRemoteCreateProfileClick
            );
            elements.remotePrevButton.removeEventListener(
                'click',
                handleRemotePrevClick
            );
            elements.remoteBackButton.removeEventListener(
                'click',
                handleRemoteBackClick
            );
            elements.remotePlayPauseButton.removeEventListener(
                'click',
                handleRemotePlayPauseClick
            );
            elements.remoteStopButton.removeEventListener(
                'click',
                handleRemoteStopClick
            );
            elements.remoteFwdButton.removeEventListener(
                'click',
                handleRemoteFwdClick
            );
            elements.remoteNextButton.removeEventListener(
                'click',
                handleRemoteNextClick
            );
            elements.remoteAudioSelect.removeEventListener(
                'change',
                handleRemoteAudioChange
            );
            elements.remoteSubtitleSelect.removeEventListener(
                'change',
                handleRemoteSubtitleChange
            );
            elements.remoteSubOffsetBackButton.removeEventListener(
                'click',
                handleRemoteSubOffsetBackClick
            );
            elements.remoteSubOffsetResetButton.removeEventListener(
                'click',
                handleRemoteSubOffsetResetClick
            );
            elements.remoteSubOffsetFwdButton.removeEventListener(
                'click',
                handleRemoteSubOffsetFwdClick
            );
            elements.remotePreviewButton.removeEventListener(
                'click',
                handleRemotePreviewClick
            );
            elements.remoteRevertPreviewButton.removeEventListener(
                'click',
                handleRemoteRevertPreviewClick
            );
            elements.remoteReloadButton.removeEventListener(
                'click',
                handleRemoteReloadClick
            );
            elements.remoteStatsButton.removeEventListener(
                'click',
                handleRemoteStatsClick
            );
            elements.remoteSleepApplyButton.removeEventListener(
                'click',
                handleRemoteSleepApplyClick
            );
        },
        getState: (): SettingsAppState =>
            Object.freeze({
                authMode,
                busy,
                connected: session !== null
            })
    });
}
