import {
    DEFAULT_RECEIVER_PREFERENCES,
    parseReceiverPreferences,
    RECEIVER_PREFERENCES_CLIENT,
    RECEIVER_PREFERENCES_ID,
    serializeReceiverPreferences,
    type ReceiverPreferences
} from '../domain/preferences';
import { buildServerUrl, type FetchFn } from '../jellyfin/client';
import type { DisplayPreferencesDto } from '../jellyfin/types';

export const TINKERNORTH_CAST_APP_ID = 'B6A716E6';
export const TINKERNORTH_CAST_APP_NAME = 'TinkerNorth';

export type AuthMode = 'password' | 'token';

export type StatusTone = 'error' | 'info' | 'success';

export interface CastReceiverAppEntry {
    readonly Id: string;
    readonly Name: string;
}

export interface SettingsAppDependencies {
    readonly clientVersion: string;
    readonly doc: Document;
    readonly fetchFn?: FetchFn;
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
    readonly serverUrl: string;
    readonly usedPasswordAuth: boolean;
    readonly userId: string;
    readonly userName: string;
}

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

    return parsed.href.replace(/\/+$/, '');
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
 * Mount the dependency-injected Receiver Settings Companion UI onto a Document.
 * @param deps - Injected document, package version, and optional fetch implementation.
 * @returns Frozen SettingsAppHandle with dispose() and state inspection.
 */
export function mountSettingsApp(
    deps: SettingsAppDependencies
): SettingsAppHandle {
    const { clientVersion, doc } = deps;
    const fetchFn: FetchFn =
        deps.fetchFn ??
        ((input, init): Promise<Response> => fetch(input, init));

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
        maxBitrateSelect: requireTypedElement(
            doc,
            '#pref-max-bitrate',
            HTMLSelectElement
        ),
        password: requireTypedElement(doc, '#password', HTMLInputElement),
        passwordFields: requireElement(doc, '#password-fields'),
        preferencesForm: requireTypedElement(
            doc,
            '#preferences-form',
            HTMLFormElement
        ),
        preferencesSection: requireElement(doc, '#preferences-section'),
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
        showCodecBadges: requireTypedElement(
            doc,
            '#pref-show-codec-badges',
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

    const showStatus = (tone: StatusTone, message: string): void => {
        elements.statusBanner.textContent = message;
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
        elements.connectButton.disabled = nextBusy;
        elements.saveButton.disabled = nextBusy;
        elements.disconnectButton.disabled = nextBusy;
        elements.resetDefaultsButton.disabled = nextBusy;
        elements.installReceiverButton.disabled = nextBusy;
        elements.removeReceiverButton.disabled = nextBusy;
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
        authMode = nextMode;

        const isPassword = nextMode === 'password';

        elements.authModePassword.classList.toggle('isActive', isPassword);
        elements.authModePassword.setAttribute(
            'aria-pressed',
            String(isPassword)
        );
        elements.authModeToken.classList.toggle('isActive', !isPassword);
        elements.authModeToken.setAttribute(
            'aria-pressed',
            String(!isPassword)
        );
        elements.passwordFields.classList.toggle('d-none', !isPassword);
        elements.tokenFields.classList.toggle('d-none', isPassword);
    };

    const syncCustomBitrateVisibility = (): void => {
        const isCustom = elements.maxBitrateSelect.value === 'custom';

        elements.customBitrateRow.classList.toggle('d-none', !isCustom);
    };

    const applyPreferencesToForm = (prefs: ReceiverPreferences): void => {
        elements.ambientClock24h.checked = prefs.ambientClock24h;
        elements.autoSkipIntro.checked = prefs.autoSkipIntro;
        elements.autoSkipRecap.checked = prefs.autoSkipRecap;
        elements.enableClientSubtitles.checked = prefs.enableClientSubtitles;
        elements.enableHdr.checked = prefs.enableHdr;
        elements.enableSurroundSound.checked = prefs.enableSurroundSound;
        elements.showCodecBadges.checked = prefs.showCodecBadges;
        elements.showStatsOverlay.checked = prefs.showStatsOverlay;
        elements.showUpNext.checked = prefs.showUpNext;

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
            maxBitrateCap = parseReceiverPreferences({
                maxBitrateCap: elements.maxBitrateSelect.value
            }).maxBitrateCap;
        }

        return Object.freeze({
            ambientClock24h: elements.ambientClock24h.checked,
            autoSkipIntro: elements.autoSkipIntro.checked,
            autoSkipRecap: elements.autoSkipRecap.checked,
            enableClientSubtitles: elements.enableClientSubtitles.checked,
            enableHdr: elements.enableHdr.checked,
            enableSurroundSound: elements.enableSurroundSound.checked,
            maxBitrateCap,
            showCodecBadges: elements.showCodecBadges.checked,
            showStatsOverlay: elements.showStatsOverlay.checked,
            showUpNext: elements.showUpNext.checked
        });
    };

    const logoutPasswordSession = async (
        activeSession: ConnectedSession
    ): Promise<void> => {
        if (!activeSession.usedPasswordAuth) {
            return;
        }

        try {
            await fetchFn(
                buildServerUrl(activeSession.serverUrl, 'Sessions/Logout'),
                {
                    headers: {
                        Authorization: buildSettingsAuthHeader(
                            clientVersion,
                            activeSession.accessToken
                        )
                    },
                    method: 'POST'
                }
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

        const response = await fetchFn(
            buildServerUrl(serverUrl, 'Users/AuthenticateByName'),
            {
                body: JSON.stringify({ Pw: password, Username: username }),
                headers: {
                    Authorization: buildSettingsAuthHeader(clientVersion),
                    'Content-Type': 'application/json'
                },
                method: 'POST',
                signal
            }
        );

        if (!response.ok) {
            throw createHttpError(response.status);
        }

        const payload: unknown = await response.json();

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
                : username;

        if (!accessToken || !userId) {
            throw new SettingsAppError(
                'Unexpected authentication response from Jellyfin server.'
            );
        }

        return Object.freeze({
            accessToken,
            isAdmin,
            serverUrl,
            usedPasswordAuth: true,
            userId,
            userName
        });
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

        const response = await fetchFn(buildServerUrl(serverUrl, 'Users/Me'), {
            headers: {
                Authorization: buildSettingsAuthHeader(
                    clientVersion,
                    accessToken
                )
            },
            method: 'GET',
            signal
        });

        if (!response.ok) {
            throw createHttpError(response.status);
        }

        const payload: unknown = await response.json();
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
            serverUrl,
            usedPasswordAuth: false,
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
            const response = await fetchFn(
                buildServerUrl(activeSession.serverUrl, 'System/Configuration'),
                {
                    headers: {
                        Authorization: buildSettingsAuthHeader(
                            clientVersion,
                            activeSession.accessToken
                        )
                    },
                    method: 'GET',
                    signal
                }
            );

            if (!response.ok) {
                return null;
            }

            const payload: unknown = await response.json();

            return isRecord(payload) ? payload : null;
        } catch {
            return null;
        }
    };

    const fetchDisplayPreferences = async (
        activeSession: ConnectedSession,
        signal: AbortSignal
    ): Promise<DisplayPreferencesDto> => {
        const response = await fetchFn(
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
                method: 'GET',
                signal
            }
        );

        if (!response.ok) {
            throw createHttpError(response.status);
        }

        return parseDisplayPreferencesDto(await response.json());
    };

    const reportAsyncError = (error: unknown): void => {
        if (isAbortError(error) || isDisposed()) {
            return;
        }

        if (error instanceof SettingsAppError) {
            showStatus('error', error.message);

            return;
        }

        showStatus(
            'error',
            'Unable to reach the Jellyfin server. Verify the URL, network access, and HTTPS/CORS configuration.'
        );
    };

    const handleConnectSubmit = (event: Event): void => {
        event.preventDefault();

        if (busy) {
            return;
        }

        const normalizedUrl = normalizeServerUrl(elements.serverUrl.value);

        if (!normalizedUrl) {
            showStatus(
                'error',
                'Enter a valid Jellyfin server URL starting with http:// or https://.'
            );

            return;
        }

        const previousSession = session;

        activeAbort?.abort();
        activeAbort = new AbortController();

        const { signal } = activeAbort;

        setBusy(true);
        showStatus('info', 'Connecting to Jellyfin and loading preferences…');

        void (async (): Promise<void> => {
            try {
                if (previousSession) {
                    await logoutPasswordSession(previousSession);
                }

                const nextSession =
                    authMode === 'password'
                        ? await authenticateWithPassword(normalizedUrl, signal)
                        : await authenticateWithToken(normalizedUrl, signal);
                const [dto, serverConfig] = await Promise.all([
                    fetchDisplayPreferences(nextSession, signal),
                    fetchServerConfigIfAdmin(nextSession, signal)
                ]);

                if (isDisposed() || signal.aborted) {
                    return;
                }

                session = nextSession;
                loadedDto = dto;
                loadedServerConfig = serverConfig;
                renderServerSetup(serverConfig);
                applyPreferencesToForm(
                    parseReceiverPreferences(dto.CustomPrefs)
                );
                elements.connectionSummary.textContent = `Connected as ${nextSession.userName} on ${nextSession.serverUrl}`;
                elements.preferencesSection.classList.remove('d-none');
                showStatus(
                    'success',
                    `Loaded Cast receiver preferences for ${nextSession.userName}.`
                );
            } catch (error) {
                reportAsyncError(error);
            } finally {
                if (!isDisposed()) {
                    setBusy(false);
                }
            }
        })();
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

        activeAbort?.abort();
        activeAbort = new AbortController();

        const { signal } = activeAbort;

        setBusy(true);
        showStatus('info', 'Saving preferences to Jellyfin…');

        void (async (): Promise<void> => {
            try {
                const response = await fetchFn(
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
                        method: 'POST',
                        signal
                    }
                );

                if (!response.ok) {
                    throw createHttpError(response.status);
                }

                if (activeSession.usedPasswordAuth) {
                    await logoutPasswordSession(activeSession);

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
                if (!isDisposed()) {
                    setBusy(false);
                }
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

        activeAbort?.abort();
        activeAbort = new AbortController();

        const { signal } = activeAbort;

        setBusy(true);
        showStatus(
            'info',
            action === 'install'
                ? 'Registering TinkerNorth Cast receiver on Jellyfin…'
                : 'Removing TinkerNorth Cast receiver from Jellyfin…'
        );

        void (async (): Promise<void> => {
            try {
                const response = await fetchFn(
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
                        method: 'POST',
                        signal
                    }
                );

                if (!response.ok) {
                    throw createHttpError(response.status);
                }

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
                if (!isDisposed()) {
                    setBusy(false);
                }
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
                await logoutPasswordSession(activeSession);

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

    const onTokenModeClick = (): void => {
        setAuthMode('token');
    };

    applyPreferencesToForm(DEFAULT_RECEIVER_PREFERENCES);
    setAuthMode('password');

    elements.authModePassword.addEventListener('click', onPasswordModeClick);
    elements.authModeToken.addEventListener('click', onTokenModeClick);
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
            elements.authModePassword.removeEventListener(
                'click',
                onPasswordModeClick
            );
            elements.authModeToken.removeEventListener(
                'click',
                onTokenModeClick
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
