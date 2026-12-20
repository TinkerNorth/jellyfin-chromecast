import {
    DEFAULT_RECEIVER_PREFERENCES,
    LOADER_STYLE_IDS,
    parseReceiverPreferences,
    RECEIVER_PREFERENCES_CLIENT,
    RECEIVER_PREFERENCES_ID,
    serializeReceiverPreferences,
    type LoaderStyleId,
    type ReceiverPreferences
} from '../domain/preferences';
import {
    buildConsoleInstallSnippet,
    evaluateCastReachability,
    isMixedContentBlocked,
    type ReachabilityCheckItem,
    type ReachabilityLevel
} from '../domain/settingsDiagnostics';
import {
    buildServerUrl,
    createTimeoutSignal,
    DEFAULT_REQUEST_TIMEOUT_MS,
    JellyfinTimeoutError,
    type FetchFn
} from '../jellyfin/client';
import type {
    DisplayPreferencesDto,
    PublicSystemInfo,
    QuickConnectAuthRequest
} from '../jellyfin/types';

export const TINKERNORTH_CAST_APP_ID = 'B6A716E6';
export const TINKERNORTH_CAST_APP_NAME = 'TinkerNorth';
export const THEME_STORAGE_KEY = 'tinkernorth-settings-theme';

export type AuthMode = 'password' | 'quickconnect' | 'token';

export type StatusTone = 'error' | 'info' | 'success';

export type ThemeMode = 'dark' | 'light' | 'system';

export interface CastReceiverAppEntry {
    readonly Id: string;
    readonly Name: string;
}

export interface SettingsAppDependencies {
    readonly clientVersion: string;
    readonly copyText?: (text: string) => Promise<void>;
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

const DEFAULT_POLL_INTERVAL_MS = 3_000;
const DEFAULT_QUICK_CONNECT_TIMEOUT_MS = 300_000;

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
 * Convert known domain or timeout errors into a user-facing SettingsAppError.
 * @param error - Unknown thrown error.
 * @returns SettingsAppError when recognized, or null for generic network failures.
 */
function toSettingsError(error: unknown): SettingsAppError | null {
    if (error instanceof SettingsAppError) {
        return error;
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
        ['DeviceId', 'tinkernorth-cast-settings'],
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
 * Merge serialized ReceiverPreferences onto an existing DisplayPreferencesDto without dropping unrelated keys.
 * @param existing - Previously loaded DisplayPreferencesDto, if any.
 * @param prefs - ReceiverPreferences to serialize and persist.
 * @returns Frozen DisplayPreferencesDto ready to POST back to Jellyfin.
 */
export function mergeDisplayPreferencesDto(
    existing: DisplayPreferencesDto | null,
    prefs: ReceiverPreferences
): DisplayPreferencesDto {
    const serialized = serializeReceiverPreferences(prefs);
    const mergedCustomPrefs = Object.freeze({
        ...(existing?.CustomPrefs ?? {}),
        ...serialized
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
        ambientClock24h: requireTypedElement(
            doc,
            '#pref-ambient-clock-24h',
            HTMLInputElement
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
        autoSkipIntro: requireTypedElement(
            doc,
            '#pref-auto-skip-intro',
            HTMLInputElement
        ),
        autoSkipRecap: requireTypedElement(
            doc,
            '#pref-auto-skip-recap',
            HTMLInputElement
        ),
        checkReachabilityButton: requireTypedElement(
            doc,
            '#check-reachability-button',
            HTMLButtonElement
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
        customBitrateInput: requireTypedElement(
            doc,
            '#pref-max-bitrate-custom',
            HTMLInputElement
        ),
        customBitrateRow: requireElement(doc, '#custom-bitrate-row'),
        disconnectButton: requireTypedElement(
            doc,
            '#disconnect-button',
            HTMLButtonElement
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
        enableSurroundSound: requireTypedElement(
            doc,
            '#pref-enable-surround-sound',
            HTMLInputElement
        ),
        installReceiverButton: requireTypedElement(
            doc,
            '#install-receiver-button',
            HTMLButtonElement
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
        maxBitrateSelect: requireTypedElement(
            doc,
            '#pref-max-bitrate',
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
        preferencesForm: requireTypedElement(
            doc,
            '#preferences-form',
            HTMLFormElement
        ),
        preferencesHeading: requireElement(doc, '#preferences-heading'),
        preferencesSection: requireElement(doc, '#preferences-section'),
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
        username: requireTypedElement(doc, '#username', HTMLInputElement)
    };

    let authMode: AuthMode = 'password';
    let busy = false;
    let disposed = false;
    let session: ConnectedSession | null = null;
    let loadedDto: DisplayPreferencesDto | null = null;
    let loadedServerConfig: Readonly<Record<string, unknown>> | null = null;
    let activeAbort: AbortController | null = null;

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

    const setBusy = (nextBusy: boolean): void => {
        busy = nextBusy;
        elements.authModePassword.disabled = nextBusy;
        elements.authModeQuickConnect.disabled = nextBusy;
        elements.authModeToken.disabled = nextBusy;
        elements.checkReachabilityButton.disabled = nextBusy;
        elements.connectButton.disabled = nextBusy;
        elements.saveButton.disabled = nextBusy;
        elements.disconnectButton.disabled = nextBusy;
        elements.resetDefaultsButton.disabled = nextBusy;
        elements.installReceiverButton.disabled = nextBusy;
        elements.removeReceiverButton.disabled = nextBusy;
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

    const clearReachabilityResults = (): void => {
        elements.reachabilityResults.replaceChildren();
        elements.reachabilityResults.classList.add('d-none');
    };

    const renderReachabilityResults = (
        items: readonly ReachabilityCheckItem[]
    ): void => {
        const nodes = items.map((item) => {
            const li = doc.createElement('li');

            li.className = `reachabilityItem ${REACHABILITY_CLASS_BY_LEVEL[item.level]}`;
            li.textContent = item.text;

            return li;
        });

        elements.reachabilityResults.replaceChildren(...nodes);
        elements.reachabilityResults.classList.remove('d-none');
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
            elements.installReceiverButton.textContent = `Install Receiver (${TINKERNORTH_CAST_APP_ID})`;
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

    const syncCustomBitrateVisibility = (): void => {
        const isCustom = elements.maxBitrateSelect.value === 'custom';

        elements.customBitrateRow.classList.toggle('d-none', !isCustom);
    };

    const applyPreferencesToForm = (prefs: ReceiverPreferences): void => {
        elements.ambientClock24h.checked = prefs.ambientClock24h;
        elements.autoSkipIntro.checked = prefs.autoSkipIntro;
        elements.autoSkipRecap.checked = prefs.autoSkipRecap;
        elements.enableCinemaIntros.checked = prefs.enableCinemaIntros;
        elements.enableClientSubtitles.checked = prefs.enableClientSubtitles;
        elements.enableHdr.checked = prefs.enableHdr;
        elements.enableSurroundSound.checked = prefs.enableSurroundSound;
        elements.pauseDimDelaySelect.value = String(prefs.pauseDimDelaySec);
        elements.photoKenBurns.checked = prefs.photoKenBurns;
        elements.photoSlideshowSecSelect.value = String(
            prefs.photoSlideshowSec
        );
        elements.showAmbientFanart.checked = prefs.showAmbientFanart;
        elements.showCodecBadges.checked = prefs.showCodecBadges;
        elements.showOsdToasts.checked = prefs.showOsdToasts;
        elements.showStatsOverlay.checked = prefs.showStatsOverlay;
        elements.showUpNext.checked = prefs.showUpNext;

        for (const styleId of LOADER_STYLE_IDS) {
            elements.loaderRadios[styleId].checked =
                styleId === prefs.loaderStyle;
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
    };

    const readPreferencesFromForm = (): ReceiverPreferences | null => {
        const parsedSelectPrefs = parseReceiverPreferences({
            maxBitrateCap: elements.maxBitrateSelect.value,
            pauseDimDelaySec: elements.pauseDimDelaySelect.value,
            photoSlideshowSec: elements.photoSlideshowSecSelect.value
        });
        let maxBitrateCap: number | null;

        if (elements.maxBitrateSelect.value === 'custom') {
            const rawCustom = elements.customBitrateInput.value.trim();
            const parsedMbps = Number(rawCustom);

            if (!rawCustom || !Number.isFinite(parsedMbps) || parsedMbps <= 0) {
                showStatus(
                    'error',
                    'Enter a positive custom bitrate cap in Mbps (for example, 25).'
                );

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

        return Object.freeze({
            ambientClock24h: elements.ambientClock24h.checked,
            autoSkipIntro: elements.autoSkipIntro.checked,
            autoSkipRecap: elements.autoSkipRecap.checked,
            enableCinemaIntros: elements.enableCinemaIntros.checked,
            enableClientSubtitles: elements.enableClientSubtitles.checked,
            enableHdr: elements.enableHdr.checked,
            enableSurroundSound: elements.enableSurroundSound.checked,
            loaderStyle,
            maxBitrateCap,
            pauseDimDelaySec: parsedSelectPrefs.pauseDimDelaySec,
            photoKenBurns: elements.photoKenBurns.checked,
            photoSlideshowSec: parsedSelectPrefs.photoSlideshowSec,
            showAmbientFanart: elements.showAmbientFanart.checked,
            showCodecBadges: elements.showCodecBadges.checked,
            showOsdToasts: elements.showOsdToasts.checked,
            showStatsOverlay: elements.showStatsOverlay.checked,
            showUpNext: elements.showUpNext.checked
        });
    };

    const logoutOwnedSession = async (
        activeSession: ConnectedSession
    ): Promise<void> => {
        if (!activeSession.ownsSession) {
            return;
        }

        try {
            await runFetchWithTimeout(
                buildServerUrl(activeSession.serverUrl, 'Sessions/Logout'),
                {
                    headers: {
                        Authorization: buildSettingsAuthHeader(
                            clientVersion,
                            activeSession.accessToken
                        )
                    },
                    method: 'POST'
                },
                undefined,
                () => Promise.resolve()
            );
        } catch {
            return;
        }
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

                const [dto, serverConfig] = await Promise.all([
                    fetchDisplayPreferences(nextSession, signal),
                    fetchServerConfigIfAdmin(nextSession, signal)
                ]);

                if (isCancelled(signal)) {
                    throw createAbortError();
                }

                session = nextSession;
                createdSession = null;
                loadedDto = dto;
                loadedServerConfig = serverConfig;
                renderServerSetup(serverConfig);
                applyPreferencesToForm(
                    parseReceiverPreferences(dto.CustomPrefs)
                );
                elements.connectionSummary.textContent = `Connected as ${nextSession.userName} on ${nextSession.serverUrl}`;
                elements.preferencesSection.classList.remove('d-none');
                elements.preferencesHeading.focus();
                showStatus(
                    'success',
                    `Loaded Cast receiver preferences for ${nextSession.userName}.`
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
            renderReachabilityResults(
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
            renderReachabilityResults(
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

                renderReachabilityResults(items);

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

                renderReachabilityResults(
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

        const nextPrefs = readPreferencesFromForm();

        if (!nextPrefs) {
            return;
        }

        const activeSession = session;
        const payload = mergeDisplayPreferencesDto(loadedDto, nextPrefs);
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

                if (activeSession.ownsSession) {
                    await logoutOwnedSession(activeSession);

                    if (isDisposed()) {
                        return;
                    }

                    session = null;
                    loadedDto = null;
                    loadedServerConfig = null;
                    renderServerSetup(null);
                    elements.password.value = '';
                    elements.connectionSummary.textContent = '';
                    elements.preferencesSection.classList.add('d-none');
                    showStatus(
                        'success',
                        'Preferences saved to Jellyfin and temporary session signed out.'
                    );
                } else {
                    if (isDisposed()) {
                        return;
                    }

                    loadedDto = payload;
                    showStatus('success', 'Preferences saved to Jellyfin.');
                }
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

                session = null;
                loadedDto = null;
                loadedServerConfig = null;
                renderServerSetup(null);
                elements.password.value = '';
                elements.apiToken.value = '';
                elements.connectionSummary.textContent = '';
                elements.preferencesSection.classList.add('d-none');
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

        applyPreferencesToForm(DEFAULT_RECEIVER_PREFERENCES);
        showStatus(
            'info',
            'Form reset to recommended defaults. Click Save to Jellyfin to apply.'
        );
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

    elements.consoleSnippetCode.textContent = consoleSnippet;
    applyTheme(readStoredTheme(doc), false);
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
    elements.maxBitrateSelect.addEventListener(
        'change',
        syncCustomBitrateVisibility
    );

    return Object.freeze({
        dispose: (): void => {
            disposed = true;
            activeAbort?.abort();
            activeAbort = null;
            session = null;
            loadedDto = null;
            loadedServerConfig = null;
            hideQuickConnectCodeBox();
            clearReachabilityResults();
            elements.mixedContentHelper.classList.add('d-none');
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
            elements.maxBitrateSelect.removeEventListener(
                'change',
                syncCustomBitrateVisibility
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
