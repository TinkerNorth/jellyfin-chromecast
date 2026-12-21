// @vitest-environment happy-dom

import { readdirSync, readFileSync } from 'node:fs';
import { resolve as resolvePath } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { isRecord } from '../../domain/guards';
import {
    CURATED_ACCENT_PRESETS,
    DEFAULT_RECEIVER_PREFERENCES,
    DEVICE_PROFILES_PREF_KEY,
    LOADER_STYLE_IDS,
    MAX_DEVICE_PROFILES,
    RECEIVER_PREFERENCES_CLIENT,
    RECEIVER_PREFERENCES_ID,
    TV_THEME_IDS
} from '../../domain/preferences';
import { buildConsoleInstallSnippet } from '../../domain/settingsDiagnostics';
import { ts } from '../../domain/settingsI18n';
import {
    createJellyfinClient,
    type FetchFn,
    type JellyfinClient
} from '../../jellyfin/client';
import type {
    JellyfinPlaystateCommand,
    JellyfinSessionSummary
} from '../../jellyfin/types';
import {
    applySettingsLocaleToDocument,
    buildSettingsAuthHeader,
    buildSleepTimerCommandArgs,
    buildTinkerNorthSendStringArgs,
    buildUpdatedServerConfig,
    diffReceiverPreferences,
    LOCALE_STORAGE_KEY,
    mergeDisplayPreferencesDto,
    mountSettingsApp,
    normalizeRemoteSessions,
    normalizeServerUrl,
    parseCastReceiverApplications,
    parseDisplayPreferencesDto,
    SettingsAppError,
    THEME_STORAGE_KEY,
    TINKERNORTH_CAST_APP_ID,
    TINKERNORTH_CAST_APP_NAME
} from '../settingsApp';

const SETTINGS_SOURCE_PATHS = [
    resolvePath(import.meta.dirname, '../settingsApp.ts'),
    ...readdirSync(resolvePath(import.meta.dirname, '../settings'))
        .filter((name) => name.endsWith('.ts'))
        .map((name) => resolvePath(import.meta.dirname, '../settings', name))
];
const SETTINGS_APP_SOURCES = SETTINGS_SOURCE_PATHS.map((filePath) =>
    readFileSync(filePath, 'utf8')
);
const SETTINGS_CSS = readFileSync(
    resolvePath(import.meta.dirname, '../../css/settings.css'),
    'utf8'
);
const SETTINGS_HTML = readFileSync(
    resolvePath(import.meta.dirname, '../../settings.html'),
    'utf8'
);

/**
 * Mount the real src/settings.html body markup into the Happy DOM document without innerHTML.
 */
function mountSettingsDom(): void {
    const parsed = new DOMParser().parseFromString(SETTINGS_HTML, 'text/html');
    const nodes = Array.from(parsed.body.childNodes, (node) =>
        document.importNode(node, true)
    );

    document.body.replaceChildren(...nodes);
}

/**
 * Extract the Authorization header string from a RequestInit safely without type assertions.
 * @param headers - Optional HeadersInit value.
 * @returns Authorization header string or empty string when absent.
 */
function readAuthHeader(headers: HeadersInit | undefined): string {
    return new Headers(headers).get('Authorization') ?? '';
}

/**
 * Parse a JSON string into a validated plain record without type assertions.
 * @param raw - JSON string payload.
 * @returns Plain key-value record.
 */
function parseJsonRecord(raw: unknown): Readonly<Record<string, unknown>> {
    const parsed: unknown = JSON.parse(typeof raw === 'string' ? raw : '{}');

    if (!isRecord(parsed)) {
        throw new Error('Expected JSON payload to be a plain record');
    }

    return parsed;
}

/**
 * Read a nested plain record property from a parent record safely.
 * @param record - Parent record.
 * @param key - Nested property name.
 * @returns Nested plain record.
 */
function readRecordField(
    record: Readonly<Record<string, unknown>>,
    key: string
): Readonly<Record<string, unknown>> {
    const nested = record[key];

    if (!isRecord(nested)) {
        throw new Error(`Expected record property "${key}"`);
    }

    return nested;
}

/**
 * Extract string-valued CustomPrefs from a serialized DisplayPreferences POST body.
 * @param body - Fetch RequestInit body.
 * @returns Plain Record<string, string> of CustomPrefs entries.
 */
function readCustomPrefsFromBody(
    body: BodyInit | null | undefined
): Record<string, string> {
    const parsed = parseJsonRecord(body);
    const rawCustom = readRecordField(parsed, 'CustomPrefs');
    const result: Record<string, string> = {};

    for (const [key, value] of Object.entries(rawCustom)) {
        if (typeof value === 'string') {
            result[key] = value;
        }
    }

    return result;
}

/**
 * Construct a real Response whose .json() method runs a custom implementation without type casts.
 * @param onJson - Custom Promise factory for response.json().
 * @returns Real Response instance with spied .json().
 */
function createCustomJsonResponse(onJson: () => Promise<unknown>): Response {
    const response = new Response(null, { status: 200 });

    vi.spyOn(response, 'json').mockImplementation(onJson);

    return response;
}

/**
 * Resolve an HTMLElement from the active test document or fail fast.
 * @param selector - CSS selector.
 * @returns Matched HTMLElement.
 */
function getEl(selector: string): HTMLElement {
    const element = document.querySelector<HTMLElement>(selector);

    if (element === null) {
        throw new Error(`Expected element matching ${selector}`);
    }

    return element;
}

/**
 * Resolve a typed HTMLElement matching a constructor from the active test document.
 * @param selector - CSS selector.
 * @param ctor - Expected element constructor.
 * @returns Matched typed element.
 */
function getTypedEl<T extends HTMLElement>(
    selector: string,
    ctor: abstract new (...args: never[]) => T
): T {
    const element = document.querySelector(selector);

    if (!(element instanceof ctor)) {
        throw new Error(`Expected typed element matching ${selector}`);
    }

    return element;
}

/**
 * Create a JSON Response object with the requested status code.
 * @param body - Serializable payload.
 * @param status - HTTP status code.
 * @returns Fetch Response instance.
 */
function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        headers: { 'Content-Type': 'application/json' },
        status
    });
}

/**
 * Flush queued microtasks so async event handlers settle deterministically.
 */
async function flushAsync(): Promise<void> {
    await new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
    });
}

/**
 * Create an externally controllable Promise for testing async cancellation and disposal.
 * @returns Deferred promise with typed resolve and reject callbacks.
 */
function createDeferredResponse(): Readonly<{
    promise: Promise<Response>;
    reject: (error: unknown) => void;
    resolve: (response: Response) => void;
}> {
    let settleResolve: (response: Response) => void = () => undefined;
    let settleReject: (error: unknown) => void = () => undefined;
    const promise = new Promise<Response>((resolve, reject) => {
        settleResolve = resolve;
        settleReject = reject;
    });

    return Object.freeze({
        promise,
        reject: settleReject,
        resolve: settleResolve
    });
}

describe('settingsApp pure helpers', () => {
    test('normalizeServerUrl accepts http/https, trims slashes, and rejects invalid or unsafe URLs', () => {
        expect(normalizeServerUrl('https://jf.local:8096///')).toBe(
            'https://jf.local:8096'
        );
        expect(normalizeServerUrl('  http://192.168.1.9/jellyfin/  ')).toBe(
            'http://192.168.1.9/jellyfin'
        );
        expect(normalizeServerUrl('https://jf.local:8096/jellyfin')).toBe(
            'https://jf.local:8096/jellyfin'
        );
        expect(normalizeServerUrl('https://jf.local:8096/jellyfin/////')).toBe(
            'https://jf.local:8096/jellyfin'
        );
        expect(normalizeServerUrl('')).toBeNull();
        expect(normalizeServerUrl('   ')).toBeNull();
        expect(normalizeServerUrl('not a url')).toBeNull();
        expect(normalizeServerUrl('javascript:alert(1)')).toBeNull();
        expect(normalizeServerUrl('ftp://jf.local')).toBeNull();
    });

    test('buildSettingsAuthHeader formats MediaBrowser header with and without Token', () => {
        const withoutToken = buildSettingsAuthHeader('2.1.0');

        expect(withoutToken).toContain('MediaBrowser ');
        expect(withoutToken).toContain(
            'Client="TinkerNorth%20Cast%20Settings"'
        );
        expect(withoutToken).toContain('Version="2.1.0"');
        expect(withoutToken).not.toContain('Token=');

        const withToken = buildSettingsAuthHeader('2.1.0', 'tok/123');

        expect(withToken).toContain('Token="tok%2F123"');
    });

    test('parseDisplayPreferencesDto handles non-records, missing fields, and filters invalid CustomPrefs entries', () => {
        const fromNull = parseDisplayPreferencesDto(null);

        expect(fromNull).toStrictEqual({
            Client: RECEIVER_PREFERENCES_CLIENT,
            CustomPrefs: {},
            Id: RECEIVER_PREFERENCES_ID
        });
        expect(Object.isFrozen(fromNull)).toBe(true);

        expect(parseDisplayPreferencesDto(['not', 'object'])).toStrictEqual({
            Client: RECEIVER_PREFERENCES_CLIENT,
            CustomPrefs: {},
            Id: RECEIVER_PREFERENCES_ID
        });

        const parsed = parseDisplayPreferencesDto({
            CustomPrefs: {
                autoSkipIntro: 'false',
                ignoredNumber: 42,
                nullableKey: null
            },
            ScrollDirection: 'Horizontal'
        });

        expect(parsed).toStrictEqual({
            Client: RECEIVER_PREFERENCES_CLIENT,
            CustomPrefs: {
                autoSkipIntro: 'false',
                nullableKey: null
            },
            Id: RECEIVER_PREFERENCES_ID,
            ScrollDirection: 'Horizontal'
        });

        const explicit = parseDisplayPreferencesDto({
            Client: 'custom-client',
            CustomPrefs: 'invalid-non-record',
            Id: 'custom-id'
        });

        expect(explicit).toStrictEqual({
            Client: 'custom-client',
            CustomPrefs: {},
            Id: 'custom-id'
        });
    });

    test('mergeDisplayPreferencesDto preserves unrelated DTO fields and CustomPrefs', () => {
        const mergedFromNull = mergeDisplayPreferencesDto(
            null,
            DEFAULT_RECEIVER_PREFERENCES
        );

        expect(mergedFromNull.Client).toBe(RECEIVER_PREFERENCES_CLIENT);
        expect(mergedFromNull.Id).toBe(RECEIVER_PREFERENCES_ID);
        expect(mergedFromNull.CustomPrefs?.['autoSkipIntro']).toBe('true');

        const existing = parseDisplayPreferencesDto({
            CustomPrefs: {
                autoSkipIntro: 'true',
                unrelatedKey: 'keep-me'
            },
            RememberSorting: true
        });
        const merged = mergeDisplayPreferencesDto(existing, {
            ...DEFAULT_RECEIVER_PREFERENCES,
            autoSkipIntro: false,
            maxBitrateCap: 25_000_000
        });

        expect(merged.CustomPrefs?.['unrelatedKey']).toBe('keep-me');
        expect(merged.CustomPrefs?.['autoSkipIntro']).toBe('false');
        expect(merged.CustomPrefs?.['maxBitrateCap']).toBe('25000000');
        expect(Reflect.get(merged, 'RememberSorting')).toBe(true);

        const withProfiles = mergeDisplayPreferencesDto(
            existing,
            DEFAULT_RECEIVER_PREFERENCES,
            {
                'living room tv': { enableHdr: false, tvTheme: 'oled' }
            }
        );

        expect(withProfiles.CustomPrefs?.[DEVICE_PROFILES_PREF_KEY]).toBe(
            '{"living room tv":{"enableHdr":false,"tvTheme":"oled"}}'
        );

        const clearedProfiles = mergeDisplayPreferencesDto(
            withProfiles,
            DEFAULT_RECEIVER_PREFERENCES,
            {}
        );

        expect(clearedProfiles.CustomPrefs?.[DEVICE_PROFILES_PREF_KEY]).toBe(
            ''
        );
    });

    test('diffReceiverPreferences, buildTinkerNorthSendStringArgs, and buildSleepTimerCommandArgs compute exact diffs and SendString envelopes', () => {
        expect(
            diffReceiverPreferences(
                DEFAULT_RECEIVER_PREFERENCES,
                DEFAULT_RECEIVER_PREFERENCES
            )
        ).toStrictEqual({});

        const diff = diffReceiverPreferences(DEFAULT_RECEIVER_PREFERENCES, {
            ...DEFAULT_RECEIVER_PREFERENCES,
            enableHdr: false,
            maxBitrateCap: 20_000_000,
            tvTheme: 'oled'
        });

        expect(diff).toStrictEqual({
            enableHdr: false,
            maxBitrateCap: 20_000_000,
            tvTheme: 'oled'
        });
        expect(Object.isFrozen(diff)).toBe(true);

        const reloadArgs = buildTinkerNorthSendStringArgs({
            tinkernorth: 'ReloadPreferences'
        });

        expect(reloadArgs).toStrictEqual({
            String: '{"tinkernorth":"ReloadPreferences"}'
        });
        expect(Object.isFrozen(reloadArgs)).toBe(true);

        const previewArgs = buildTinkerNorthSendStringArgs({
            patch: { tvTheme: 'oled' },
            tinkernorth: 'PreviewPreferences'
        });

        expect(previewArgs).toStrictEqual({
            String: '{"patch":{"tvTheme":"oled"},"tinkernorth":"PreviewPreferences"}'
        });
        expect(Object.isFrozen(previewArgs)).toBe(true);

        expect(buildSleepTimerCommandArgs('off')).toStrictEqual({
            String: '{"mode":"off","tinkernorth":"SetSleepTimer"}'
        });
        expect(buildSleepTimerCommandArgs('end_of_item')).toStrictEqual({
            String: '{"mode":"end_of_item","tinkernorth":"SetSleepTimer"}'
        });
        expect(buildSleepTimerCommandArgs('30')).toStrictEqual({
            String: '{"minutes":30,"mode":"minutes","tinkernorth":"SetSleepTimer"}'
        });

        expect(
            buildTinkerNorthSendStringArgs({
                deltaMs: -500,
                tinkernorth: 'SetSubtitleOffset'
            })
        ).toStrictEqual({
            String: '{"deltaMs":-500,"tinkernorth":"SetSubtitleOffset"}'
        });
        expect(
            buildTinkerNorthSendStringArgs({
                offsetMs: 0,
                tinkernorth: 'SetSubtitleOffset'
            })
        ).toStrictEqual({
            String: '{"offsetMs":0,"tinkernorth":"SetSubtitleOffset"}'
        });
        expect(
            buildTinkerNorthSendStringArgs({
                deltaMs: 500,
                tinkernorth: 'SetSubtitleOffset'
            })
        ).toStrictEqual({
            String: '{"deltaMs":500,"tinkernorth":"SetSubtitleOffset"}'
        });

        expect(
            diffReceiverPreferences(DEFAULT_RECEIVER_PREFERENCES, {
                ...DEFAULT_RECEIVER_PREFERENCES,
                customAccentHex: '#A3BE8C',
                showAmbientDate: true
            })
        ).toStrictEqual({
            customAccentHex: '#A3BE8C',
            showAmbientDate: true
        });
    });

    test('normalizeRemoteSessions and applySettingsLocaleToDocument handle all edge cases cleanly', () => {
        const normalized = normalizeRemoteSessions([
            {
                audioStreamIndex: 2,
                audioStreams: [
                    {
                        displayTitle: 'English 5.1',
                        index: 2,
                        isDefault: true,
                        language: 'eng'
                    }
                ],
                DeviceId: 'tv-1',
                DeviceName: 'Enriched TV',
                Id: 'sess-enriched',
                positionTicks: 400_000_000,
                runtimeTicks: 1_200_000_000,
                subtitleStreamIndex: 4,
                subtitleStreams: [
                    {
                        displayTitle: 'English SDH',
                        index: 4,
                        isDefault: false,
                        language: 'eng'
                    }
                ],
                SupportsRemoteControl: true
            },
            {
                DeviceId: 'tv-2',
                DeviceName: 'Legacy TV',
                Id: 'sess-legacy',
                NowPlayingItem: { Name: 'Movie', RunTimeTicks: 900_000_000 },
                PlayState: {
                    AudioStreamIndex: 1,
                    PositionTicks: 250_000_000,
                    SubtitleStreamIndex: 3
                },
                SupportsRemoteControl: null
            },
            {
                DeviceId: 'tv-3',
                Id: 'sess-minimal'
            },
            {
                DeviceId: 'tv-ro-4',
                DeviceName: 'Read-Only TV',
                Id: 'sess-readonly',
                SupportsRemoteControl: false
            },
            {
                DeviceId: 'tinkernorth-cast-settings',
                Id: 'sess-self'
            },
            {
                DeviceId: 'tv-blank',
                Id: '   '
            }
        ]);

        expect(normalized).toHaveLength(4);
        expect(normalized[0]?.audioStreamIndex).toBe(2);
        expect(normalized[0]?.audioStreams).toHaveLength(1);
        expect(normalized[0]?.subtitleStreamIndex).toBe(4);
        expect(normalized[0]?.subtitleStreams).toHaveLength(1);
        expect(normalized[0]?.positionTicks).toBe(400_000_000);
        expect(normalized[0]?.runtimeTicks).toBe(1_200_000_000);
        expect(normalized[0]?.supportsRemoteControl).toBe(true);
        expect(normalized[1]?.audioStreamIndex).toBe(1);
        expect(normalized[1]?.positionTicks).toBe(250_000_000);
        expect(normalized[1]?.runtimeTicks).toBe(900_000_000);
        expect(normalized[1]?.subtitleStreamIndex).toBe(3);
        expect(normalized[1]?.audioStreams).toStrictEqual([]);
        expect(normalized[1]?.supportsRemoteControl).toBe(true);
        expect(normalized[2]?.audioStreamIndex).toBeNull();
        expect(normalized[2]?.positionTicks).toBeNull();
        expect(normalized[2]?.runtimeTicks).toBeNull();
        expect(normalized[2]?.subtitleStreamIndex).toBeNull();
        expect(normalized[2]?.supportsRemoteControl).toBe(true);
        expect(normalized[3]?.supportsRemoteControl).toBe(false);

        const testDoc = new DOMParser().parseFromString(
            '<html lang="en"><body><h1 data-i18n="heroTitle">Title</h1><span data-i18n="unknownKey">Keep</span><span data-i18n="">Blank</span><input data-i18n-placeholder="profileAddPlaceholder" /><div data-i18n-aria-label="themeGroupLabel"></div></body></html>',
            'text/html'
        );

        applySettingsLocaleToDocument(testDoc, 'de');
        expect(testDoc.documentElement.lang).toBe('de');
        expect(testDoc.querySelector('h1')?.textContent).toBe(
            'Cast-Receiver-Einstellungen'
        );
        expect(
            testDoc.querySelector('[data-i18n="unknownKey"]')?.textContent
        ).toBe('Keep');
        expect(testDoc.querySelector('[data-i18n=""]')?.textContent).toBe(
            'Blank'
        );
        expect(
            testDoc.querySelector('input')?.getAttribute('placeholder')
        ).toBe('z. B. Wohnzimmer-TV');
        expect(testDoc.querySelector('div')?.getAttribute('aria-label')).toBe(
            'Farbschema'
        );
    });
});

describe('mountSettingsApp', () => {
    beforeEach(() => {
        document.documentElement.removeAttribute('data-theme');
        document.documentElement.lang = 'en';
        window.localStorage.removeItem(THEME_STORAGE_KEY);
        window.localStorage.removeItem(LOCALE_STORAGE_KEY);
        mountSettingsDom();
    });

    afterEach(() => {
        vi.restoreAllMocks();
        document.documentElement.removeAttribute('data-theme');
        document.documentElement.lang = 'en';
        window.localStorage.removeItem(THEME_STORAGE_KEY);
        window.localStorage.removeItem(LOCALE_STORAGE_KEY);
    });

    test('throws ReferenceError when a required settings DOM element or typed element is missing', () => {
        getEl('#status-banner').remove();
        expect(() =>
            mountSettingsApp({ clientVersion: '1.0.0', doc: document })
        ).toThrow(
            new ReferenceError('Missing required DOM element: #status-banner')
        );

        mountSettingsDom();
        getEl('#save-button').remove();
        expect(() =>
            mountSettingsApp({ clientVersion: '1.0.0', doc: document })
        ).toThrow(
            new ReferenceError('Missing required DOM element: #save-button')
        );
    });

    test('switches auth modes and validates server URL, username, and token before issuing network calls', async () => {
        const fetchMock = vi.fn<FetchFn>();
        const app = mountSettingsApp({
            clientVersion: '1.2.3',
            doc: document,
            fetchFn: fetchMock
        });

        expect(app.getState()).toStrictEqual({
            authMode: 'password',
            busy: false,
            connected: false
        });

        getTypedEl('#server-url', HTMLInputElement).value = 'ftp://bad.local';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        expect(getEl('#status-banner').textContent).toContain(
            'valid Jellyfin server URL'
        );
        expect(getEl('#status-banner').classList.contains('statusError')).toBe(
            true
        );

        getTypedEl('#server-url', HTMLInputElement).value = 'https://jf.local';
        getTypedEl('#username', HTMLInputElement).value = '   ';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();
        expect(getEl('#status-banner').textContent).toBe(
            'Enter your Jellyfin username.'
        );

        getTypedEl('#auth-mode-token', HTMLButtonElement).click();
        expect(app.getState().authMode).toBe('token');
        expect(getEl('#password-fields').classList.contains('d-none')).toBe(
            true
        );
        expect(getEl('#token-fields').classList.contains('d-none')).toBe(false);

        getTypedEl('#api-token', HTMLInputElement).value = '   ';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();
        expect(getEl('#status-banner').textContent).toBe(
            'Enter your Jellyfin user access token.'
        );

        getTypedEl('#auth-mode-password', HTMLButtonElement).click();
        expect(app.getState().authMode).toBe('password');
        expect(getEl('#password-fields').classList.contains('d-none')).toBe(
            false
        );
        expect(fetchMock).not.toHaveBeenCalled();

        getTypedEl('#preferences-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        getTypedEl('#disconnect-button', HTMLButtonElement).click();
        expect(fetchMock).not.toHaveBeenCalled();

        app.dispose();
    });

    test('completes full password auth load, edit all 10 preferences, save, and automatic sign-out flow', async () => {
        const requests: {
            body: string | undefined;
            headers: HeadersInit | undefined;
            method: string | undefined;
            url: string;
        }[] = [];

        const fetchMock = vi.fn<FetchFn>((url, init) => {
            requests.push({
                body: typeof init?.body === 'string' ? init.body : undefined,
                headers: init?.headers,
                method: init?.method,
                url
            });

            if (url.endsWith('/Users/AuthenticateByName')) {
                return Promise.resolve(
                    jsonResponse({
                        AccessToken: 'temp-session-token',
                        User: { Id: 'user-42', Name: 'Alice' }
                    })
                );
            }

            if (
                url.includes('/DisplayPreferences/usersettings') &&
                init?.method === 'GET'
            ) {
                return Promise.resolve(
                    jsonResponse({
                        Client: RECEIVER_PREFERENCES_CLIENT,
                        CustomPrefs: {
                            ambientClock24h: 'true',
                            autoSkipIntro: 'false',
                            autoSkipRecap: 'true',
                            enableClientSubtitles: 'false',
                            enableHdr: 'false',
                            enableSurroundSound: 'false',
                            existingKey: 'preserve-me',
                            maxBitrateCap: '20000000',
                            showCodecBadges: 'false',
                            showStatsOverlay: 'true',
                            showUpNext: 'false'
                        },
                        Id: RECEIVER_PREFERENCES_ID,
                        ShowSidebar: true
                    })
                );
            }

            if (
                url.includes('/DisplayPreferences/usersettings') &&
                init?.method === 'POST'
            ) {
                return Promise.resolve(new Response(null, { status: 204 }));
            }

            if (url.endsWith('/Sessions/Logout')) {
                return Promise.resolve(new Response(null, { status: 204 }));
            }

            return Promise.resolve(new Response(null, { status: 404 }));
        });

        const app = mountSettingsApp({
            clientVersion: '2.0.0',
            doc: document,
            fetchFn: fetchMock
        });

        getTypedEl('#server-url', HTMLInputElement).value = 'https://jf.local/';
        getTypedEl('#username', HTMLInputElement).value = 'alice';
        getTypedEl('#password', HTMLInputElement).value = 's3cr3t';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();

        expect(app.getState().connected).toBe(true);
        expect(getTypedEl('#password', HTMLInputElement).value).toBe('');
        expect(
            getTypedEl('#live-remote-toggle', HTMLInputElement).disabled
        ).toBe(true);
        expect(getEl('#preferences-section').classList.contains('d-none')).toBe(
            false
        );
        expect(getEl('#connection-summary').textContent).toBe(
            'Connected as Alice on https://jf.local'
        );
        expect(
            getTypedEl('#pref-auto-skip-intro', HTMLInputElement).checked
        ).toBe(false);
        expect(
            getTypedEl('#pref-auto-skip-recap', HTMLInputElement).checked
        ).toBe(true);
        expect(getTypedEl('#pref-enable-hdr', HTMLInputElement).checked).toBe(
            false
        );
        expect(
            getTypedEl('#pref-enable-surround-sound', HTMLInputElement).checked
        ).toBe(false);
        expect(
            getTypedEl('#pref-enable-client-subtitles', HTMLInputElement)
                .checked
        ).toBe(false);
        expect(
            getTypedEl('#pref-show-codec-badges', HTMLInputElement).checked
        ).toBe(false);
        expect(getTypedEl('#pref-show-up-next', HTMLInputElement).checked).toBe(
            false
        );
        expect(
            getTypedEl('#pref-show-stats-overlay', HTMLInputElement).checked
        ).toBe(true);
        expect(
            getTypedEl('#pref-ambient-clock-24h', HTMLInputElement).checked
        ).toBe(true);
        expect(getTypedEl('#pref-max-bitrate', HTMLSelectElement).value).toBe(
            '20000000'
        );

        getTypedEl('#pref-auto-skip-intro', HTMLInputElement).checked = true;
        getTypedEl('#pref-enable-hdr', HTMLInputElement).checked = true;
        getTypedEl('#pref-max-bitrate', HTMLSelectElement).value = '40000000';
        getTypedEl('#preferences-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();

        expect(app.getState().connected).toBe(false);
        expect(getTypedEl('#password', HTMLInputElement).value).toBe('');
        expect(
            getTypedEl('#live-remote-toggle', HTMLInputElement).disabled
        ).toBe(false);
        expect(getEl('#preferences-section').classList.contains('d-none')).toBe(
            true
        );
        expect(getEl('#status-banner').textContent).toBe(
            'Preferences saved to Jellyfin and temporary session signed out.'
        );
        expect(
            getEl('#status-banner').classList.contains('statusSuccess')
        ).toBe(true);

        const saveReq = requests.find(
            (r) =>
                r.url.includes('/DisplayPreferences/usersettings') &&
                r.method === 'POST'
        );

        expect(saveReq).toBeDefined();
        expect(saveReq?.url).toBe(
            'https://jf.local/DisplayPreferences/usersettings?client=tinkernorth-cast&userId=user-42'
        );

        const savedBody = parseJsonRecord(saveReq?.body);
        const savedCustom = readRecordField(savedBody, 'CustomPrefs');

        expect(savedBody['ShowSidebar']).toBe(true);
        expect(savedCustom['existingKey']).toBe('preserve-me');
        expect(savedCustom['autoSkipIntro']).toBe('true');
        expect(savedCustom['enableHdr']).toBe('true');
        expect(savedCustom['maxBitrateCap']).toBe('40000000');

        const logoutReq = requests.find((r) =>
            r.url.endsWith('/Sessions/Logout')
        );

        expect(logoutReq?.method).toBe('POST');
        app.dispose();
    });

    test('supports token auth with custom bitrate validation, reset to defaults, persistent save, and disconnect without logout', async () => {
        const urls: string[] = [];
        let lastSavedBody: string | undefined;

        const fetchMock = vi.fn<FetchFn>((url, init) => {
            urls.push(`${init?.method ?? 'GET'} ${url}`);

            if (url.endsWith('/Users/Me')) {
                return Promise.resolve(jsonResponse({ Id: 'tok-user' }));
            }

            if (
                url.includes('/DisplayPreferences/usersettings') &&
                init?.method === 'GET'
            ) {
                return Promise.resolve(
                    jsonResponse({
                        Client: RECEIVER_PREFERENCES_CLIENT,
                        CustomPrefs: {
                            maxBitrateCap: '25000000'
                        },
                        Id: RECEIVER_PREFERENCES_ID
                    })
                );
            }

            if (
                url.includes('/DisplayPreferences/usersettings') &&
                init?.method === 'POST'
            ) {
                lastSavedBody =
                    typeof init.body === 'string' ? init.body : undefined;

                return Promise.resolve(new Response(null, { status: 204 }));
            }

            return Promise.resolve(new Response(null, { status: 404 }));
        });

        const app = mountSettingsApp({
            clientVersion: '2.0.0',
            doc: document,
            fetchFn: fetchMock
        });

        getTypedEl('#auth-mode-token', HTMLButtonElement).click();
        getTypedEl('#server-url', HTMLInputElement).value = 'https://jf.local';
        getTypedEl('#api-token', HTMLInputElement).value = 'user-token-xyz';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();

        expect(getEl('#connection-summary').textContent).toBe(
            'Connected as Jellyfin User on https://jf.local'
        );
        expect(getTypedEl('#pref-max-bitrate', HTMLSelectElement).value).toBe(
            'custom'
        );
        expect(getEl('#custom-bitrate-row').classList.contains('d-none')).toBe(
            false
        );
        expect(
            getTypedEl('#pref-max-bitrate-custom', HTMLInputElement).value
        ).toBe('25');

        getTypedEl('#pref-max-bitrate-custom', HTMLInputElement).value = '0';
        getTypedEl('#preferences-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        expect(getEl('#status-banner').textContent).toContain(
            'positive custom bitrate cap'
        );

        getTypedEl('#pref-max-bitrate-custom', HTMLInputElement).value = '18.5';
        getTypedEl('#preferences-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();

        expect(app.getState().connected).toBe(true);
        expect(getEl('#status-banner').textContent).toBe(
            'Preferences saved to Jellyfin.'
        );
        expect(urls.some((u) => u.includes('/Sessions/Logout'))).toBe(false);

        const parsedCustom = readCustomPrefsFromBody(lastSavedBody);

        expect(parsedCustom['maxBitrateCap']).toBe('18500000');

        getTypedEl('#reset-defaults-button', HTMLButtonElement).click();
        expect(getTypedEl('#pref-max-bitrate', HTMLSelectElement).value).toBe(
            ''
        );
        expect(getEl('#custom-bitrate-row').classList.contains('d-none')).toBe(
            true
        );
        expect(getEl('#status-banner').classList.contains('statusInfo')).toBe(
            true
        );

        getTypedEl('#pref-max-bitrate', HTMLSelectElement).value = 'custom';
        getTypedEl('#pref-max-bitrate', HTMLSelectElement).dispatchEvent(
            new Event('change', { bubbles: true })
        );
        expect(getEl('#custom-bitrate-row').classList.contains('d-none')).toBe(
            false
        );

        getTypedEl('#disconnect-button', HTMLButtonElement).click();
        await flushAsync();

        expect(app.getState().connected).toBe(false);
        expect(getTypedEl('#api-token', HTMLInputElement).value).toBe('');
        expect(getEl('#preferences-section').classList.contains('d-none')).toBe(
            true
        );
        expect(getEl('#status-banner').textContent).toBe(
            'Disconnected from Jellyfin.'
        );
        expect(urls.some((u) => u.includes('/Sessions/Logout'))).toBe(false);
        app.dispose();
    });

    test('revokes prior password session on reconnect, disconnect, and tolerates logout network failure', async () => {
        const logoutTokens: string[] = [];
        let failLogout = true;

        const fetchMock = vi.fn<FetchFn>((url, init) => {
            if (url.endsWith('/Users/AuthenticateByName')) {
                return Promise.resolve(
                    jsonResponse({
                        AccessToken: `tok-${logoutTokens.length + 1}`,
                        User: { Id: 'u-1' }
                    })
                );
            }

            if (
                url.includes('/DisplayPreferences/usersettings') &&
                init?.method === 'GET'
            ) {
                return Promise.resolve(jsonResponse({ CustomPrefs: {} }));
            }

            if (url.endsWith('/Sessions/Logout')) {
                logoutTokens.push(readAuthHeader(init?.headers));

                if (failLogout) {
                    return Promise.reject(new TypeError('Network unreachable'));
                }

                return Promise.resolve(new Response(null, { status: 204 }));
            }

            return Promise.resolve(new Response(null, { status: 204 }));
        });

        const app = mountSettingsApp({
            clientVersion: '2.0.0',
            doc: document,
            fetchFn: fetchMock
        });

        getTypedEl('#server-url', HTMLInputElement).value = 'https://jf.local';
        getTypedEl('#username', HTMLInputElement).value = 'bob';
        getTypedEl('#password', HTMLInputElement).value = 'pw';

        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();
        expect(getEl('#connection-summary').textContent).toBe(
            'Connected as bob on https://jf.local'
        );

        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();
        expect(logoutTokens).toHaveLength(1);

        failLogout = false;
        getTypedEl('#disconnect-button', HTMLButtonElement).click();
        await flushAsync();
        expect(logoutTokens).toHaveLength(2);
        expect(app.getState().connected).toBe(false);
        app.dispose();
    });

    test('surfaces HTTP 401/403, HTTP 500, malformed payloads, and network errors cleanly', async () => {
        let scenario = 'auth-401';
        const fetchMock = vi.fn<FetchFn>((url, init) => {
            if (scenario === 'auth-401') {
                return Promise.resolve(new Response(null, { status: 401 }));
            }

            if (scenario === 'auth-403') {
                return Promise.resolve(new Response(null, { status: 403 }));
            }

            if (scenario === 'auth-500') {
                return Promise.resolve(new Response(null, { status: 500 }));
            }

            if (scenario === 'auth-malformed-null') {
                return Promise.resolve(jsonResponse(null));
            }

            if (scenario === 'auth-malformed-fields') {
                return Promise.resolve(
                    jsonResponse({ AccessToken: 42, User: null })
                );
            }

            if (scenario === 'auth-missing-id') {
                return Promise.resolve(
                    jsonResponse({ AccessToken: 'valid-tok', User: {} })
                );
            }

            if (scenario === 'token-401') {
                return Promise.resolve(new Response(null, { status: 401 }));
            }

            if (scenario === 'token-non-record') {
                return Promise.resolve(jsonResponse(null));
            }

            if (scenario === 'token-no-id') {
                return Promise.resolve(jsonResponse({ Name: 'NoIdUser' }));
            }

            if (scenario === 'prefs-get-500') {
                if (url.endsWith('/Users/Me')) {
                    return Promise.resolve(
                        jsonResponse({ Id: 'u-1', Name: 'Dana' })
                    );
                }

                return Promise.resolve(new Response(null, { status: 502 }));
            }

            if (scenario === 'prefs-post-500') {
                if (url.endsWith('/Users/Me')) {
                    return Promise.resolve(
                        jsonResponse({ Id: 'u-1', Name: 'Dana' })
                    );
                }

                if (init?.method === 'GET') {
                    return Promise.resolve(jsonResponse({ CustomPrefs: {} }));
                }

                return Promise.resolve(new Response(null, { status: 500 }));
            }

            return Promise.reject(new TypeError('Failed to fetch'));
        });

        const app = mountSettingsApp({
            clientVersion: '2.0.0',
            doc: document,
            fetchFn: fetchMock
        });

        getTypedEl('#server-url', HTMLInputElement).value = 'https://jf.local';
        getTypedEl('#username', HTMLInputElement).value = 'dana';
        getTypedEl('#password', HTMLInputElement).value = 'wrong';

        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();
        expect(getEl('#status-banner').textContent).toBe(
            'Authentication failed. Check your server credentials and try again.'
        );

        scenario = 'auth-403';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();
        expect(getEl('#status-banner').textContent).toBe(
            'Authentication failed. Check your server credentials and try again.'
        );

        scenario = 'auth-500';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();
        expect(getEl('#status-banner').textContent).toBe(
            'Jellyfin server returned HTTP 500.'
        );

        scenario = 'auth-malformed-null';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();
        expect(getEl('#status-banner').textContent).toBe(
            'Unexpected authentication response from Jellyfin server.'
        );

        scenario = 'auth-malformed-fields';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();
        expect(getEl('#status-banner').textContent).toBe(
            'Unexpected authentication response from Jellyfin server.'
        );

        scenario = 'auth-missing-id';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();
        expect(getEl('#status-banner').textContent).toBe(
            'Unexpected authentication response from Jellyfin server.'
        );

        getTypedEl('#auth-mode-token', HTMLButtonElement).click();
        getTypedEl('#api-token', HTMLInputElement).value = 'tok';

        scenario = 'token-401';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();
        expect(getEl('#status-banner').textContent).toBe(
            'Authentication failed. Check your server credentials and try again.'
        );

        scenario = 'token-non-record';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();
        expect(getEl('#status-banner').textContent).toBe(
            'Unable to identify Jellyfin user for the provided token.'
        );

        scenario = 'token-no-id';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();
        expect(getEl('#status-banner').textContent).toBe(
            'Unable to identify Jellyfin user for the provided token.'
        );

        scenario = 'prefs-get-500';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();
        expect(getEl('#status-banner').textContent).toBe(
            'Jellyfin server returned HTTP 502.'
        );
        expect(getTypedEl('#api-token', HTMLInputElement).value).toBe('');

        getTypedEl('#api-token', HTMLInputElement).value = 'tok';
        scenario = 'network-error';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();
        expect(getEl('#status-banner').textContent).toContain(
            'Unable to reach the Jellyfin server'
        );

        scenario = 'prefs-post-500';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();
        expect(app.getState().connected).toBe(true);

        getTypedEl('#preferences-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();
        expect(getEl('#status-banner').textContent).toBe(
            'Jellyfin server returned HTTP 500.'
        );
        app.dispose();
    });

    test('uses globalThis.fetch by default when fetchFn is omitted', async () => {
        const globalFetchSpy = vi
            .spyOn(globalThis, 'fetch')
            .mockImplementation((input) => {
                const url = typeof input === 'string' ? input : '';

                if (url.endsWith('/Users/Me')) {
                    return Promise.resolve(
                        jsonResponse({ Id: 'u-global', Name: 'GlobalUser' })
                    );
                }

                return Promise.resolve(jsonResponse({ CustomPrefs: {} }));
            });

        const app = mountSettingsApp({
            clientVersion: '1.0.0',
            doc: document
        });

        getTypedEl('#auth-mode-token', HTMLButtonElement).click();
        getTypedEl('#server-url', HTMLInputElement).value = 'https://jf.local';
        getTypedEl('#api-token', HTMLInputElement).value = 'global-token';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();

        expect(globalFetchSpy).toHaveBeenCalledTimes(2);
        expect(app.getState().connected).toBe(true);
        app.dispose();
    });

    test('guards concurrent actions while busy and aborts cleanly on dispose during connect, save, and disconnect', async () => {
        const pendingConnect = createDeferredResponse();
        const connectFetch = vi.fn<FetchFn>(() => pendingConnect.promise);
        const app1 = mountSettingsApp({
            clientVersion: '1.0.0',
            doc: document,
            fetchFn: connectFetch
        });

        getTypedEl('#server-url', HTMLInputElement).value = 'https://jf.local';
        getTypedEl('#username', HTMLInputElement).value = 'eve';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        expect(app1.getState().busy).toBe(true);

        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        getTypedEl('#reset-defaults-button', HTMLButtonElement).dispatchEvent(
            new Event('click')
        );
        expect(connectFetch).toHaveBeenCalledTimes(1);

        app1.dispose();

        const abortErr = new Error('Aborted');

        abortErr.name = 'AbortError';
        pendingConnect.reject(abortErr);
        await flushAsync();

        mountSettingsDom();

        const lateConnect = createDeferredResponse();
        const app2 = mountSettingsApp({
            clientVersion: '1.0.0',
            doc: document,
            fetchFn: vi.fn<FetchFn>((url) => {
                if (url.endsWith('/Users/Me')) {
                    return Promise.resolve(
                        jsonResponse({ Id: 'u-2', Name: 'Late' })
                    );
                }

                return lateConnect.promise;
            })
        });

        getTypedEl('#auth-mode-token', HTMLButtonElement).click();
        getTypedEl('#server-url', HTMLInputElement).value = 'https://jf.local';
        getTypedEl('#api-token', HTMLInputElement).value = 'tok-2';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();
        app2.dispose();
        lateConnect.resolve(jsonResponse({ CustomPrefs: {} }));
        await flushAsync();
        expect(getEl('#preferences-section').classList.contains('d-none')).toBe(
            true
        );

        mountSettingsDom();

        const lateSaveToken = createDeferredResponse();
        const app3 = mountSettingsApp({
            clientVersion: '1.0.0',
            doc: document,
            fetchFn: vi.fn<FetchFn>((url, init) => {
                if (url.endsWith('/Users/Me')) {
                    return Promise.resolve(
                        jsonResponse({ Id: 'u-3', Name: 'TokenDispose' })
                    );
                }

                if (init?.method === 'GET') {
                    return Promise.resolve(jsonResponse({ CustomPrefs: {} }));
                }

                return lateSaveToken.promise;
            })
        });

        getTypedEl('#auth-mode-token', HTMLButtonElement).click();
        getTypedEl('#server-url', HTMLInputElement).value = 'https://jf.local';
        getTypedEl('#api-token', HTMLInputElement).value = 'tok-3';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();
        getTypedEl('#preferences-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        getTypedEl('#preferences-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        getTypedEl('#disconnect-button', HTMLButtonElement).dispatchEvent(
            new Event('click')
        );
        app3.dispose();
        lateSaveToken.resolve(new Response(null, { status: 204 }));
        await flushAsync();

        mountSettingsDom();

        const lateSavePasswordLogout = createDeferredResponse();
        const app4 = mountSettingsApp({
            clientVersion: '1.0.0',
            doc: document,
            fetchFn: vi.fn<FetchFn>((url, init) => {
                if (url.endsWith('/Users/AuthenticateByName')) {
                    return Promise.resolve(
                        jsonResponse({
                            AccessToken: 'tok-4',
                            User: { Id: 'u-4', Name: 'PwDispose' }
                        })
                    );
                }

                if (init?.method === 'GET') {
                    return Promise.resolve(jsonResponse({ CustomPrefs: {} }));
                }

                if (url.includes('/DisplayPreferences/usersettings')) {
                    return Promise.resolve(new Response(null, { status: 204 }));
                }

                return lateSavePasswordLogout.promise;
            })
        });

        getTypedEl('#server-url', HTMLInputElement).value = 'https://jf.local';
        getTypedEl('#username', HTMLInputElement).value = 'pwdispose';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();
        getTypedEl('#preferences-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();
        app4.dispose();
        lateSavePasswordLogout.resolve(new Response(null, { status: 204 }));
        await flushAsync();

        mountSettingsDom();

        const lateDisconnectLogout = createDeferredResponse();
        const app5 = mountSettingsApp({
            clientVersion: '1.0.0',
            doc: document,
            fetchFn: vi.fn<FetchFn>((url, init) => {
                if (url.endsWith('/Users/AuthenticateByName')) {
                    return Promise.resolve(
                        jsonResponse({
                            AccessToken: 'tok-5',
                            User: { Id: 'u-5', Name: 'DiscDispose' }
                        })
                    );
                }

                if (init?.method === 'GET') {
                    return Promise.resolve(jsonResponse({ CustomPrefs: {} }));
                }

                return lateDisconnectLogout.promise;
            })
        });

        getTypedEl('#server-url', HTMLInputElement).value = 'https://jf.local';
        getTypedEl('#username', HTMLInputElement).value = 'discdispose';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();
        getTypedEl('#disconnect-button', HTMLButtonElement).click();
        app5.dispose();
        lateDisconnectLogout.resolve(new Response(null, { status: 204 }));
        await flushAsync();
    });

    test('parseCastReceiverApplications and buildUpdatedServerConfig normalize, install first, deduplicate, and remove cleanly', () => {
        expect(parseCastReceiverApplications({})).toStrictEqual([]);
        expect(
            parseCastReceiverApplications({
                CastReceiverApplications: [
                    null,
                    42,
                    { Id: '', Name: 'MissingId' },
                    { Id: 'F007D354', Name: '  ' },
                    { Id: 123, Name: 456 },
                    { Id: ' F007D354 ', Name: ' Stable ' }
                ]
            })
        ).toStrictEqual([{ Id: 'F007D354', Name: 'Stable' }]);

        const baseConfig = {
            CastReceiverApplications: [
                { Id: 'F007D354', Name: 'Stable' },
                { Id: 'b6a716e6', Name: 'Old TN' },
                { Id: '6F511C87', Name: 'Unstable' }
            ],
            ServerName: 'Homelab'
        };

        const installed = buildUpdatedServerConfig(baseConfig, 'install');

        expect(installed).toStrictEqual({
            CastReceiverApplications: [
                {
                    Id: TINKERNORTH_CAST_APP_ID,
                    Name: TINKERNORTH_CAST_APP_NAME
                },
                { Id: 'F007D354', Name: 'Stable' },
                { Id: '6F511C87', Name: 'Unstable' }
            ],
            ServerName: 'Homelab'
        });

        const removed = buildUpdatedServerConfig(installed, 'remove');

        expect(removed).toStrictEqual({
            CastReceiverApplications: [
                { Id: 'F007D354', Name: 'Stable' },
                { Id: '6F511C87', Name: 'Unstable' }
            ],
            ServerName: 'Homelab'
        });
    });

    test('admin server setup installs, promotes to default, removes, handles errors/disposal, and hides gracefully on failure', async () => {
        let serverConfigBody: Record<string, unknown> = {
            CastReceiverApplications: [],
            ServerName: 'Homelab'
        };
        let failPostConfig = false;
        let deferPost: ReturnType<typeof createDeferredResponse> | null = null;
        const postedConfigs: Record<string, unknown>[] = [];

        const fetchFn = vi.fn<FetchFn>((url, init) => {
            if (url.endsWith('/Users/AuthenticateByName')) {
                return Promise.resolve(
                    jsonResponse({
                        AccessToken: 'adm-tok',
                        User: {
                            Id: 'admin-1',
                            Name: 'Admin',
                            Policy: { IsAdministrator: true }
                        }
                    })
                );
            }

            if (url.includes('/DisplayPreferences/usersettings')) {
                return Promise.resolve(jsonResponse({ CustomPrefs: {} }));
            }

            if (
                url.endsWith('/System/Configuration') &&
                init?.method === 'GET'
            ) {
                return Promise.resolve(jsonResponse(serverConfigBody));
            }

            if (
                url.endsWith('/System/Configuration') &&
                init?.method === 'POST'
            ) {
                if (deferPost !== null) {
                    return deferPost.promise;
                }

                if (failPostConfig) {
                    return Promise.resolve(
                        new Response('denied', { status: 403 })
                    );
                }

                const parsed = parseJsonRecord(init.body);

                postedConfigs.push(parsed);
                serverConfigBody = parsed;

                return Promise.resolve(new Response(null, { status: 204 }));
            }

            return Promise.resolve(new Response(null, { status: 204 }));
        });

        const app = mountSettingsApp({
            clientVersion: '4.0.2',
            doc: document,
            fetchFn
        });

        getTypedEl('#install-receiver-button', HTMLButtonElement).click();
        getTypedEl('#remove-receiver-button', HTMLButtonElement).click();
        expect(postedConfigs).toHaveLength(0);

        getTypedEl('#server-url', HTMLInputElement).value = 'https://jf.local';
        getTypedEl('#username', HTMLInputElement).value = 'admin';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();

        expect(
            getEl('#server-setup-section').classList.contains('d-none')
        ).toBe(false);
        expect(getEl('#server-setup-status').textContent).toContain(
            'is not registered on this server yet'
        );
        expect(getEl('#server-setup-list').textContent).toContain(
            'No Cast receivers are currently registered'
        );
        expect(
            getEl('#remove-receiver-button').classList.contains('d-none')
        ).toBe(true);

        getTypedEl('#install-receiver-button', HTMLButtonElement).click();
        await flushAsync();

        expect(postedConfigs).toHaveLength(1);
        expect(getEl('#server-setup-status').textContent).toContain(
            'installed and set as the default receiver'
        );
        expect(getEl('#server-setup-list').textContent).toContain(
            'TinkerNorth (B6A716E6)'
        );
        expect(
            getEl('#install-receiver-button').classList.contains('d-none')
        ).toBe(true);
        expect(
            getEl('#remove-receiver-button').classList.contains('d-none')
        ).toBe(false);

        getTypedEl('#remove-receiver-button', HTMLButtonElement).click();
        await flushAsync();

        expect(postedConfigs).toHaveLength(2);
        expect(getEl('#server-setup-status').textContent).toContain(
            'not registered on this server yet'
        );

        failPostConfig = true;
        getTypedEl('#install-receiver-button', HTMLButtonElement).click();
        await flushAsync();
        expect(getEl('#status-banner').classList.contains('statusError')).toBe(
            true
        );
        failPostConfig = false;

        deferPost = createDeferredResponse();
        getTypedEl('#install-receiver-button', HTMLButtonElement).click();
        app.dispose();
        deferPost.resolve(new Response(null, { status: 204 }));
        await flushAsync();

        mountSettingsDom();

        const app2 = mountSettingsApp({
            clientVersion: '4.0.2',
            doc: document,
            fetchFn: vi.fn<FetchFn>((url) => {
                if (url.endsWith('/Users/Me')) {
                    return Promise.resolve(
                        jsonResponse({
                            Id: 'admin-2',
                            Name: 'AdminToken',
                            Policy: { IsAdministrator: true }
                        })
                    );
                }

                if (url.includes('/DisplayPreferences/usersettings')) {
                    return Promise.resolve(jsonResponse({ CustomPrefs: {} }));
                }

                return Promise.resolve(
                    jsonResponse({
                        CastReceiverApplications: [
                            { Id: 'F007D354', Name: 'Stable' },
                            { Id: 'B6A716E6', Name: 'TinkerNorth' }
                        ]
                    })
                );
            })
        });

        getTypedEl('#auth-mode-token', HTMLButtonElement).click();
        getTypedEl('#server-url', HTMLInputElement).value = 'https://jf.local';
        getTypedEl('#api-token', HTMLInputElement).value = 'tok-adm';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();

        expect(getEl('#server-setup-status').textContent).toContain(
            'another receiver is listed first'
        );
        expect(getEl('#install-receiver-button').textContent).toBe(
            'Move TinkerNorth to First (Default)'
        );
        expect(
            getEl('#remove-receiver-button').classList.contains('d-none')
        ).toBe(false);
        app2.dispose();

        for (const mode of ['http-500', 'non-record', 'throw'] as const) {
            mountSettingsDom();

            const appFail = mountSettingsApp({
                clientVersion: '4.0.2',
                doc: document,
                fetchFn: vi.fn<FetchFn>((url) => {
                    if (url.endsWith('/Users/Me')) {
                        return Promise.resolve(
                            jsonResponse({
                                Id: 'admin-3',
                                Name: 'AdminFail',
                                Policy: { IsAdministrator: true }
                            })
                        );
                    }

                    if (url.includes('/DisplayPreferences/usersettings')) {
                        return Promise.resolve(
                            jsonResponse({ CustomPrefs: {} })
                        );
                    }

                    if (mode === 'http-500') {
                        return Promise.resolve(
                            new Response('err', { status: 500 })
                        );
                    }

                    if (mode === 'non-record') {
                        return Promise.resolve(jsonResponse('not-an-object'));
                    }

                    return Promise.reject(new Error('offline'));
                })
            });

            getTypedEl('#auth-mode-token', HTMLButtonElement).click();
            getTypedEl('#server-url', HTMLInputElement).value =
                'https://jf.local';
            getTypedEl('#api-token', HTMLInputElement).value = 'tok-fail';
            getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
                new Event('submit', { cancelable: true })
            );
            await flushAsync();

            expect(
                getEl('#server-setup-section').classList.contains('d-none')
            ).toBe(true);
            appFail.dispose();
        }
    });

    test('settings.html declares strict referrer and CSP meta tags with zero inline scripts or styles', () => {
        const parsedDoc = new DOMParser().parseFromString(
            SETTINGS_HTML,
            'text/html'
        );
        const headChildren = Array.from(parsedDoc.head.children);
        const referrerMeta = parsedDoc.head.querySelector(
            'meta[name="referrer"]'
        );
        const cspMeta = parsedDoc.head.querySelector(
            'meta[http-equiv="Content-Security-Policy"]'
        );
        const scriptEls = Array.from(parsedDoc.querySelectorAll('script'));
        const cspIndex = cspMeta !== null ? headChildren.indexOf(cspMeta) : -1;
        const firstScriptIndex =
            scriptEls[0] !== undefined
                ? headChildren.indexOf(scriptEls[0])
                : -1;
        const cspContent = cspMeta?.getAttribute('content') ?? '';

        expect(referrerMeta?.getAttribute('content')).toBe('no-referrer');
        expect(cspContent).toContain("default-src 'none'");
        expect(cspContent).toContain("script-src 'self'");
        expect(cspContent).toContain("style-src 'self'");
        expect(cspContent).toContain("form-action 'none'");
        expect(cspIndex).toBeGreaterThanOrEqual(0);
        expect(firstScriptIndex).toBeGreaterThan(cspIndex);
        expect(parsedDoc.querySelectorAll('[style]')).toHaveLength(0);
        expect(scriptEls).toHaveLength(1);
        expect(scriptEls[0]?.getAttribute('src')).toBe('./settings.ts');
        expect(scriptEls[0]?.textContent.trim()).toBe('');
    });

    test('blocks mixed-content HTTP requests on HTTPS page and handles console snippet copy flows', async () => {
        const expectedSnippet = buildConsoleInstallSnippet(
            TINKERNORTH_CAST_APP_ID,
            TINKERNORTH_CAST_APP_NAME
        );
        const fetchMock = vi.fn<FetchFn>();
        const copyMock = vi.fn<(text: string) => Promise<void>>(() =>
            Promise.resolve()
        );
        const app = mountSettingsApp({
            clientVersion: '4.1.0',
            copyText: copyMock,
            doc: document,
            fetchFn: fetchMock,
            pageProtocol: 'https:'
        });

        expect(getEl('#console-snippet-code').textContent).toBe(
            expectedSnippet
        );
        expect(
            getEl('#mixed-content-helper').classList.contains('d-none')
        ).toBe(true);

        getTypedEl('#server-url', HTMLInputElement).value =
            'http://192.168.1.50:8096';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();

        expect(fetchMock).not.toHaveBeenCalled();
        expect(
            getEl('#mixed-content-helper').classList.contains('d-none')
        ).toBe(false);
        expect(getEl('#status-banner').classList.contains('statusError')).toBe(
            true
        );
        expect(getEl('#status-banner').textContent).toContain('http://');

        getTypedEl('#copy-snippet-button', HTMLButtonElement).click();
        await flushAsync();
        expect(copyMock).toHaveBeenCalledWith(expectedSnippet);
        expect(getEl('#status-banner').textContent).toBe(
            'Copied Jellyfin Web Console snippet to clipboard.'
        );
        expect(
            getEl('#status-banner').classList.contains('statusSuccess')
        ).toBe(true);

        copyMock.mockRejectedValueOnce(new Error('denied'));
        getTypedEl('#copy-snippet-button', HTMLButtonElement).click();
        await flushAsync();
        expect(getEl('#status-banner').textContent).toBe(
            'Unable to copy automatically. Select and copy the snippet manually.'
        );
        expect(getEl('#status-banner').classList.contains('statusError')).toBe(
            true
        );

        getTypedEl('#server-url', HTMLInputElement).value = 'not-a-url';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        expect(
            getEl('#mixed-content-helper').classList.contains('d-none')
        ).toBe(true);

        getTypedEl('#server-url', HTMLInputElement).value =
            'http://192.168.1.50:8096';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        expect(
            getEl('#mixed-content-helper').classList.contains('d-none')
        ).toBe(false);

        let resolvePendingCopy: () => void = () => undefined;

        copyMock.mockImplementationOnce(
            () =>
                new Promise<void>((resolve) => {
                    resolvePendingCopy = resolve;
                })
        );
        getTypedEl('#copy-snippet-button', HTMLButtonElement).click();
        app.dispose();
        resolvePendingCopy();
        await flushAsync();
        expect(
            getEl('#mixed-content-helper').classList.contains('d-none')
        ).toBe(true);

        mountSettingsDom();

        const writeTextSpy = vi.fn<(text: string) => Promise<void>>(() =>
            Promise.resolve()
        );
        const originalClipboard = Object.getOwnPropertyDescriptor(
            window.navigator,
            'clipboard'
        );

        Object.defineProperty(window.navigator, 'clipboard', {
            configurable: true,
            value: { writeText: writeTextSpy }
        });

        try {
            const appDefaultCopy = mountSettingsApp({
                clientVersion: '4.1.0',
                doc: document,
                fetchFn: fetchMock
            });

            getTypedEl('#copy-snippet-button', HTMLButtonElement).click();
            await flushAsync();
            expect(writeTextSpy).toHaveBeenCalledWith(expectedSnippet);
            expect(getEl('#status-banner').textContent).toBe(
                'Copied Jellyfin Web Console snippet to clipboard.'
            );
            appDefaultCopy.dispose();

            mountSettingsDom();
            Object.defineProperty(window.navigator, 'clipboard', {
                configurable: true,
                value: undefined
            });

            const appNoClipboard = mountSettingsApp({
                clientVersion: '4.1.0',
                doc: document,
                fetchFn: fetchMock
            });

            getTypedEl('#copy-snippet-button', HTMLButtonElement).click();
            await flushAsync();
            expect(getEl('#status-banner').textContent).toBe(
                'Unable to copy automatically. Select and copy the snippet manually.'
            );
            appNoClipboard.dispose();
        } finally {
            if (originalClipboard !== undefined) {
                Object.defineProperty(
                    window.navigator,
                    'clipboard',
                    originalClipboard
                );
            } else {
                Reflect.deleteProperty(window.navigator, 'clipboard');
            }
        }

        mountSettingsDom();

        const defaultViewSpy = vi
            .spyOn(document, 'defaultView', 'get')
            .mockReturnValue(null);
        const appDetached = mountSettingsApp({
            clientVersion: '4.1.0',
            doc: document,
            fetchFn: fetchMock
        });

        getTypedEl('#copy-snippet-button', HTMLButtonElement).click();
        await flushAsync();
        expect(getEl('#status-banner').textContent).toBe(
            'Unable to copy automatically. Select and copy the snippet manually.'
        );
        appDetached.dispose();
        defaultViewSpy.mockRestore();
    });

    test('completes Quick Connect happy path for admin and non-admin with logout on save and disconnect', async () => {
        const requests: {
            body: string | undefined;
            headers: HeadersInit | undefined;
            method: string | undefined;
            url: string;
        }[] = [];
        let pollAttempts = 0;
        let authAsAdmin = true;

        const fetchMock = vi.fn<FetchFn>((url, init) => {
            requests.push({
                body: typeof init?.body === 'string' ? init.body : undefined,
                headers: init?.headers,
                method: init?.method,
                url
            });

            if (url.endsWith('/QuickConnect/Enabled')) {
                return Promise.resolve(jsonResponse(true));
            }

            if (url.endsWith('/QuickConnect/Initiate')) {
                return Promise.resolve(
                    jsonResponse({ Code: '654321', Secret: 'qc-secret-1' })
                );
            }

            if (url.includes('/QuickConnect/Connect?secret=qc-secret-1')) {
                pollAttempts += 1;

                if (pollAttempts === 1) {
                    return Promise.resolve(
                        jsonResponse({ Authenticated: false })
                    );
                }

                if (pollAttempts === 2) {
                    return Promise.resolve(jsonResponse(null));
                }

                return Promise.resolve(jsonResponse({ Authenticated: true }));
            }

            if (url.endsWith('/Users/AuthenticateWithQuickConnect')) {
                return Promise.resolve(
                    jsonResponse(
                        authAsAdmin
                            ? {
                                  AccessToken: 'token-qc-admin',
                                  User: {
                                      Id: 'qc-admin-1',
                                      Name: 'QC Admin',
                                      Policy: { IsAdministrator: true }
                                  }
                              }
                            : {
                                  AccessToken: 'token-qc-user',
                                  User: { Id: 'qc-user-2' }
                              }
                    )
                );
            }

            if (
                url.includes('/DisplayPreferences/usersettings') &&
                init?.method === 'GET'
            ) {
                return Promise.resolve(jsonResponse({ CustomPrefs: {} }));
            }

            if (
                url.includes('/DisplayPreferences/usersettings') &&
                init?.method === 'POST'
            ) {
                return Promise.resolve(new Response(null, { status: 204 }));
            }

            if (url.endsWith('/System/Configuration')) {
                return Promise.resolve(
                    jsonResponse({
                        CastReceiverApplications: [
                            {
                                Id: TINKERNORTH_CAST_APP_ID,
                                Name: TINKERNORTH_CAST_APP_NAME
                            }
                        ]
                    })
                );
            }

            if (url.endsWith('/Sessions/Logout')) {
                return Promise.resolve(new Response(null, { status: 204 }));
            }

            return Promise.resolve(new Response(null, { status: 404 }));
        });

        const app = mountSettingsApp({
            clientVersion: '4.1.0',
            doc: document,
            fetchFn: fetchMock,
            pollIntervalMs: 1,
            quickConnectTimeoutMs: 5_000
        });

        getTypedEl('#auth-mode-quickconnect', HTMLButtonElement).click();
        expect(app.getState().authMode).toBe('quickconnect');
        expect(getEl('#quickconnect-fields').classList.contains('d-none')).toBe(
            false
        );
        expect(getEl('#password-fields').classList.contains('d-none')).toBe(
            true
        );
        expect(getEl('#token-fields').classList.contains('d-none')).toBe(true);
        expect(
            getEl('#auth-mode-quickconnect').getAttribute('aria-pressed')
        ).toBe('true');

        getTypedEl('#server-url', HTMLInputElement).value = 'https://jf.local';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );

        await vi.waitFor(() => {
            expect(app.getState().connected).toBe(true);
        });

        expect(
            getEl('#quickconnect-code-box').classList.contains('d-none')
        ).toBe(true);
        expect(getEl('#quickconnect-code').textContent).toBe('');
        expect(getEl('#connection-summary').textContent).toBe(
            'Connected as QC Admin on https://jf.local'
        );
        expect(
            getEl('#server-setup-section').classList.contains('d-none')
        ).toBe(false);

        const enabledReq = requests.find((r) =>
            r.url.endsWith('/QuickConnect/Enabled')
        );
        const initReq = requests.find((r) =>
            r.url.endsWith('/QuickConnect/Initiate')
        );
        const pollReq = requests.find((r) =>
            r.url.includes('/QuickConnect/Connect?secret=qc-secret-1')
        );
        const exchangeReq = requests.find((r) =>
            r.url.endsWith('/Users/AuthenticateWithQuickConnect')
        );

        expect(enabledReq?.headers).toBeUndefined();
        expect(initReq?.method).toBe('POST');
        expect(readAuthHeader(initReq?.headers)).toContain('MediaBrowser ');
        expect(pollReq?.headers).toBeUndefined();
        expect(exchangeReq?.body).toBe(
            JSON.stringify({ Secret: 'qc-secret-1' })
        );

        getTypedEl('#preferences-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();

        expect(app.getState().connected).toBe(false);
        expect(getEl('#status-banner').textContent).toBe(
            'Preferences saved to Jellyfin and temporary session signed out.'
        );
        expect(
            requests.filter((r) => r.url.endsWith('/Sessions/Logout'))
        ).toHaveLength(1);

        authAsAdmin = false;
        pollAttempts = 2;
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );

        await vi.waitFor(() => {
            expect(app.getState().connected).toBe(true);
        });

        expect(getEl('#connection-summary').textContent).toBe(
            'Connected as Jellyfin User on https://jf.local'
        );
        expect(
            getEl('#server-setup-section').classList.contains('d-none')
        ).toBe(true);

        getTypedEl('#disconnect-button', HTMLButtonElement).click();
        await flushAsync();

        expect(app.getState().connected).toBe(false);
        expect(
            requests.filter((r) => r.url.endsWith('/Sessions/Logout'))
        ).toHaveLength(2);
        app.dispose();
    });

    test('handles Quick Connect edge cases including 405 GET fallback, errors, timeouts, and cancellation', async () => {
        let scenario = 'enabled-false';
        let sawInitiateGet = false;

        const fetchMock = vi.fn<FetchFn>((url, init) => {
            if (url.endsWith('/QuickConnect/Enabled')) {
                if (scenario === 'enabled-false') {
                    return Promise.resolve(jsonResponse(false));
                }

                if (scenario === 'enabled-404') {
                    return Promise.resolve(new Response(null, { status: 404 }));
                }

                if (scenario === 'enabled-401') {
                    return Promise.resolve(new Response(null, { status: 401 }));
                }

                return Promise.resolve(jsonResponse(true));
            }

            if (url.endsWith('/QuickConnect/Initiate')) {
                if (scenario === 'init-405-fallback') {
                    if (init?.method === 'POST') {
                        return Promise.resolve(
                            new Response(null, { status: 405 })
                        );
                    }

                    sawInitiateGet = true;

                    return Promise.resolve(
                        jsonResponse({ Code: '112233', Secret: 'qc-sec-405' })
                    );
                }

                if (scenario === 'init-401') {
                    return Promise.resolve(new Response(null, { status: 401 }));
                }

                if (scenario === 'init-500') {
                    return Promise.resolve(new Response(null, { status: 500 }));
                }

                if (scenario === 'init-null') {
                    return Promise.resolve(jsonResponse(null));
                }

                if (scenario === 'init-missing-code') {
                    return Promise.resolve(
                        jsonResponse({ Secret: 'qc-sec-only' })
                    );
                }

                return Promise.resolve(
                    jsonResponse({ Code: '445566', Secret: 'qc-sec-2' })
                );
            }

            if (url.includes('/QuickConnect/Connect')) {
                if (scenario === 'poll-404') {
                    return Promise.resolve(new Response(null, { status: 404 }));
                }

                if (scenario === 'poll-401') {
                    return Promise.resolve(new Response(null, { status: 401 }));
                }

                if (scenario === 'poll-500') {
                    return Promise.resolve(new Response(null, { status: 500 }));
                }

                if (scenario === 'poll-timeout') {
                    return Promise.resolve(
                        jsonResponse({ Authenticated: false })
                    );
                }

                return Promise.resolve(jsonResponse({ Authenticated: true }));
            }

            if (url.endsWith('/Users/AuthenticateWithQuickConnect')) {
                if (scenario === 'exchange-500') {
                    return Promise.resolve(new Response(null, { status: 500 }));
                }

                if (scenario === 'exchange-invalid') {
                    return Promise.resolve(jsonResponse({ AccessToken: '' }));
                }

                return Promise.resolve(
                    jsonResponse({
                        AccessToken: 'token-qc-405',
                        User: { Id: 'u-405', Name: 'Legacy108' }
                    })
                );
            }

            if (url.includes('/DisplayPreferences/usersettings')) {
                return Promise.resolve(jsonResponse({ CustomPrefs: {} }));
            }

            return Promise.resolve(new Response(null, { status: 204 }));
        });

        const app = mountSettingsApp({
            clientVersion: '4.1.0',
            doc: document,
            fetchFn: fetchMock,
            pollIntervalMs: 1,
            quickConnectTimeoutMs: 5
        });

        getTypedEl('#auth-mode-quickconnect', HTMLButtonElement).click();
        getTypedEl('#server-url', HTMLInputElement).value = 'https://jf.local';

        getTypedEl('#quickconnect-cancel-button', HTMLButtonElement).click();
        expect(app.getState().busy).toBe(false);

        const errorExpectations: readonly (readonly [string, string])[] = [
            [
                'enabled-false',
                'Quick Connect is disabled or unsupported on this Jellyfin server.'
            ],
            [
                'enabled-404',
                'Quick Connect is disabled or unsupported on this Jellyfin server.'
            ],
            [
                'enabled-401',
                'Quick Connect is disabled or unsupported on this Jellyfin server.'
            ],
            ['init-401', 'Quick Connect is disabled on this Jellyfin server.'],
            ['init-500', 'Jellyfin server returned HTTP 500.'],
            [
                'init-null',
                'Unexpected Quick Connect response from Jellyfin server.'
            ],
            [
                'init-missing-code',
                'Unexpected Quick Connect response from Jellyfin server.'
            ],
            [
                'poll-404',
                'Quick Connect code expired or was rejected. Try again.'
            ],
            [
                'poll-401',
                'Quick Connect code expired or was rejected. Try again.'
            ],
            ['poll-500', 'Jellyfin server returned HTTP 500.'],
            [
                'poll-timeout',
                'Quick Connect timed out waiting for approval. Try again.'
            ],
            ['exchange-500', 'Jellyfin server returned HTTP 500.'],
            [
                'exchange-invalid',
                'Unexpected authentication response from Jellyfin server.'
            ]
        ];

        for (const [nextScenario, expectedMessage] of errorExpectations) {
            scenario = nextScenario;
            getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
                new Event('submit', { cancelable: true })
            );

            await vi.waitFor(() => {
                expect(app.getState().busy).toBe(false);
            });

            expect(getEl('#status-banner').textContent).toBe(expectedMessage);
            expect(
                getEl('#quickconnect-code-box').classList.contains('d-none')
            ).toBe(true);
        }

        scenario = 'init-405-fallback';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );

        await vi.waitFor(() => {
            expect(app.getState().connected).toBe(true);
        });

        expect(sawInitiateGet).toBe(true);
        expect(getEl('#connection-summary').textContent).toBe(
            'Connected as Legacy108 on https://jf.local'
        );
        app.dispose();

        mountSettingsDom();

        const cancelApp = mountSettingsApp({
            clientVersion: '4.1.0',
            doc: document,
            fetchFn: vi.fn<FetchFn>((url) => {
                if (url.endsWith('/QuickConnect/Enabled')) {
                    return Promise.resolve(jsonResponse(true));
                }

                return Promise.resolve(
                    jsonResponse({ Code: '998877', Secret: 'qc-sec-cancel' })
                );
            }),
            pollIntervalMs: 60_000,
            quickConnectTimeoutMs: 300_000
        });

        getTypedEl('#auth-mode-quickconnect', HTMLButtonElement).click();
        getTypedEl('#server-url', HTMLInputElement).value = 'https://jf.local';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );

        await vi.waitFor(() => {
            expect(
                getEl('#quickconnect-code-box').classList.contains('d-none')
            ).toBe(false);
        });

        expect(getEl('#quickconnect-code').textContent).toBe('998877');
        expect(getEl('#quickconnect-status').textContent).toBe(
            'Approve this code in your Jellyfin app (User Settings -> Quick Connect)…'
        );
        expect(
            getTypedEl('#quickconnect-cancel-button', HTMLButtonElement)
                .disabled
        ).toBe(false);
        expect(cancelApp.getState().busy).toBe(true);

        getTypedEl('#quickconnect-cancel-button', HTMLButtonElement).click();
        await flushAsync();

        expect(cancelApp.getState().busy).toBe(false);
        expect(
            getEl('#quickconnect-code-box').classList.contains('d-none')
        ).toBe(true);
        expect(getEl('#quickconnect-code').textContent).toBe('');
        expect(getEl('#status-banner').textContent).toBe(
            'Quick Connect cancelled.'
        );
        expect(getEl('#status-banner').classList.contains('statusInfo')).toBe(
            true
        );
        cancelApp.dispose();

        mountSettingsDom();

        const deferredInit = createDeferredResponse();
        const preAbortedApp = mountSettingsApp({
            clientVersion: '4.1.0',
            doc: document,
            fetchFn: vi.fn<FetchFn>((url) => {
                if (url.endsWith('/QuickConnect/Enabled')) {
                    return Promise.resolve(jsonResponse(true));
                }

                return deferredInit.promise;
            }),
            pollIntervalMs: 10
        });

        getTypedEl('#auth-mode-quickconnect', HTMLButtonElement).click();
        getTypedEl('#server-url', HTMLInputElement).value = 'https://jf.local';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();
        preAbortedApp.dispose();
        deferredInit.resolve(
            jsonResponse({ Code: '000111', Secret: 'qc-sec-aborted' })
        );
        await flushAsync();
        expect(
            getEl('#quickconnect-code-box').classList.contains('d-none')
        ).toBe(true);

        mountSettingsDom();

        const preAbortedSleepApp = mountSettingsApp({
            clientVersion: '4.1.0',
            doc: document,
            fetchFn: vi.fn<FetchFn>((url) => {
                if (url.endsWith('/QuickConnect/Enabled')) {
                    return Promise.resolve(jsonResponse(true));
                }

                const initResponse = createCustomJsonResponse(() => {
                    queueMicrotask(() => {
                        preAbortedSleepApp.dispose();
                    });

                    return Promise.resolve({
                        Code: '000222',
                        Secret: 'qc-sec-sleep-aborted'
                    });
                });

                return Promise.resolve(initResponse);
            }),
            pollIntervalMs: 60_000
        });

        getTypedEl('#auth-mode-quickconnect', HTMLButtonElement).click();
        getTypedEl('#server-url', HTMLInputElement).value = 'https://jf.local';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();
        expect(
            getEl('#quickconnect-code-box').classList.contains('d-none')
        ).toBe(true);
    });

    test('runs Cast reachability pre-check on demand across valid, warning, mixed-content, HTTP, network, timeout, and dispose cases', async () => {
        let mode = 'https-ok';
        let lastInit: RequestInit | undefined;

        const fetchMock = vi.fn<FetchFn>((_url, init) => {
            lastInit = init;

            if (mode === 'https-ok') {
                return Promise.resolve(
                    jsonResponse({ ServerName: 'HomeJF', Version: '10.10.6' })
                );
            }

            if (mode === 'minimal-info') {
                return Promise.resolve(jsonResponse({ Id: 'jf-server-1' }));
            }

            if (mode === 'http-503') {
                return Promise.resolve(new Response(null, { status: 503 }));
            }

            if (mode === 'non-record') {
                return Promise.resolve(jsonResponse(null));
            }

            if (mode === 'network-error') {
                return Promise.reject(new TypeError('Failed to fetch'));
            }

            return new Promise<Response>((_resolve, reject) => {
                init?.signal?.addEventListener(
                    'abort',
                    () => {
                        const err = new Error('Timed out');

                        err.name = 'AbortError';
                        reject(err);
                    },
                    { once: true }
                );
            });
        });

        const appHttps = mountSettingsApp({
            clientVersion: '4.1.0',
            doc: document,
            fetchFn: fetchMock,
            pageProtocol: 'https:',
            requestTimeoutMs: 10
        });

        expect(fetchMock).not.toHaveBeenCalled();

        getTypedEl('#server-url', HTMLInputElement).value = 'ftp://invalid';
        getTypedEl('#check-reachability-button', HTMLButtonElement).click();
        expect(fetchMock).not.toHaveBeenCalled();
        expect(
            getEl('#reachability-results').classList.contains('d-none')
        ).toBe(false);
        expect(
            document.querySelectorAll(
                '#reachability-results .reachabilityError'
            )
        ).toHaveLength(1);
        expect(getEl('#status-banner').classList.contains('statusError')).toBe(
            true
        );

        getTypedEl('#server-url', HTMLInputElement).value =
            'http://192.168.1.50:8096';
        getTypedEl('#check-reachability-button', HTMLButtonElement).click();
        expect(fetchMock).not.toHaveBeenCalled();
        expect(
            getEl('#mixed-content-helper').classList.contains('d-none')
        ).toBe(false);
        expect(
            document.querySelectorAll('#reachability-results .reachabilityInfo')
        ).toHaveLength(1);
        expect(
            document.querySelectorAll(
                '#reachability-results .reachabilityError'
            )
        ).toHaveLength(1);

        mode = 'https-ok';
        getTypedEl('#server-url', HTMLInputElement).value =
            'https://media.example.com';
        getTypedEl('#check-reachability-button', HTMLButtonElement).click();
        await flushAsync();

        expect(lastInit?.headers).toBeUndefined();
        expect(
            getEl('#mixed-content-helper').classList.contains('d-none')
        ).toBe(true);
        expect(
            getEl('#status-banner').classList.contains('statusSuccess')
        ).toBe(true);
        expect(
            document.querySelectorAll('#reachability-results .reachabilityOk')
        ).toHaveLength(2);
        expect(getEl('#reachability-results').textContent).toContain(
            'HomeJF 10.10.6'
        );

        mode = 'minimal-info';
        getTypedEl('#server-url', HTMLInputElement).value =
            'https://jellyfin.local:8920';
        getTypedEl('#check-reachability-button', HTMLButtonElement).click();
        await flushAsync();

        expect(getEl('#status-banner').classList.contains('statusInfo')).toBe(
            true
        );
        expect(
            document.querySelectorAll('#reachability-results .reachabilityWarn')
        ).toHaveLength(1);
        expect(getEl('#reachability-results').textContent).toContain(
            'Jellyfin'
        );

        getTypedEl('#server-url', HTMLInputElement).value =
            'https://localhost:8920';
        getTypedEl('#check-reachability-button', HTMLButtonElement).click();
        await flushAsync();
        expect(getEl('#status-banner').classList.contains('statusInfo')).toBe(
            true
        );
        expect(
            document.querySelectorAll(
                '#reachability-results .reachabilityError'
            )
        ).toHaveLength(1);

        mode = 'http-503';
        getTypedEl('#server-url', HTMLInputElement).value =
            'https://media.example.com';
        getTypedEl('#check-reachability-button', HTMLButtonElement).click();
        await flushAsync();
        expect(getEl('#status-banner').textContent).toContain('HTTP 503');
        expect(getEl('#reachability-results').textContent).toContain(
            'HTTP 503'
        );

        mode = 'non-record';
        getTypedEl('#check-reachability-button', HTMLButtonElement).click();
        await flushAsync();
        expect(getEl('#status-banner').textContent).toBe(
            'Server responded, but did not return valid Jellyfin public system info.'
        );

        mode = 'network-error';
        getTypedEl('#check-reachability-button', HTMLButtonElement).click();
        await flushAsync();
        expect(getEl('#status-banner').textContent).toContain(
            'Unable to reach the Jellyfin server'
        );

        mode = 'timeout';
        getTypedEl('#check-reachability-button', HTMLButtonElement).click();
        await vi.waitFor(() => {
            expect(appHttps.getState().busy).toBe(false);
        });
        expect(getEl('#status-banner').textContent).toBe(
            'Timed out contacting the Jellyfin server. Check the URL and network access.'
        );
        expect(getEl('#reachability-results').textContent).toContain(
            'Timed out contacting the Jellyfin server.'
        );

        appHttps.dispose();
        expect(
            getEl('#reachability-results').classList.contains('d-none')
        ).toBe(true);
        expect(getEl('#reachability-results').children).toHaveLength(0);

        mountSettingsDom();

        const httpApp = mountSettingsApp({
            clientVersion: '4.1.0',
            doc: document,
            fetchFn: vi.fn<FetchFn>(() =>
                Promise.resolve(
                    jsonResponse({ ServerName: 'LanJF', Version: '10.10.0' })
                )
            ),
            pageProtocol: 'http:'
        });

        getTypedEl('#server-url', HTMLInputElement).value =
            'http://192.168.1.50:8096';
        getTypedEl('#check-reachability-button', HTMLButtonElement).click();
        await flushAsync();
        expect(getEl('#status-banner').classList.contains('statusInfo')).toBe(
            true
        );
        expect(
            document.querySelectorAll('#reachability-results .reachabilityWarn')
        ).toHaveLength(1);
        expect(
            document.querySelectorAll('#reachability-results .reachabilityInfo')
        ).toHaveLength(1);
        expect(
            document.querySelectorAll('#reachability-results .reachabilityOk')
        ).toHaveLength(1);
        httpApp.dispose();

        mountSettingsDom();

        const deferredProbe = createDeferredResponse();
        const busyProbeFetch = vi.fn<FetchFn>(() => deferredProbe.promise);
        const appDisposeProbe = mountSettingsApp({
            clientVersion: '4.1.0',
            doc: document,
            fetchFn: busyProbeFetch,
            pageProtocol: 'https:'
        });

        getTypedEl('#server-url', HTMLInputElement).value =
            'https://media.example.com';
        getTypedEl('#check-reachability-button', HTMLButtonElement).click();
        getTypedEl(
            '#check-reachability-button',
            HTMLButtonElement
        ).dispatchEvent(new Event('click'));
        expect(busyProbeFetch).toHaveBeenCalledTimes(1);

        appDisposeProbe.dispose();
        deferredProbe.resolve(
            jsonResponse({ ServerName: 'Late', Version: '10.10.0' })
        );
        await flushAsync();
        expect(
            getEl('#reachability-results').classList.contains('d-none')
        ).toBe(true);

        mountSettingsDom();

        const deferredAbortProbe = createDeferredResponse();
        const appAbortProbe = mountSettingsApp({
            clientVersion: '4.1.0',
            doc: document,
            fetchFn: vi.fn<FetchFn>(() => deferredAbortProbe.promise),
            pageProtocol: 'https:'
        });

        getTypedEl('#server-url', HTMLInputElement).value =
            'https://media.example.com';
        getTypedEl('#check-reachability-button', HTMLButtonElement).click();
        appAbortProbe.dispose();

        const abortErr = new Error('Aborted');

        abortErr.name = 'AbortError';
        deferredAbortProbe.reject(abortErr);
        await flushAsync();
        expect(
            getEl('#reachability-results').classList.contains('d-none')
        ).toBe(true);
    });

    test('maps requestTimeoutMs timeout during connect to a clear timeout banner', async () => {
        const hangingFetch = vi.fn<FetchFn>((_url, init) => {
            return new Promise<Response>((_resolve, reject) => {
                init?.signal?.addEventListener(
                    'abort',
                    () => {
                        const err = new Error('Timed out');

                        err.name = 'AbortError';
                        reject(err);
                    },
                    { once: true }
                );
            });
        });

        const app = mountSettingsApp({
            clientVersion: '4.1.0',
            doc: document,
            fetchFn: hangingFetch,
            requestTimeoutMs: 10
        });

        getTypedEl('#auth-mode-token', HTMLButtonElement).click();
        getTypedEl('#server-url', HTMLInputElement).value = 'https://jf.local';
        getTypedEl('#api-token', HTMLInputElement).value = 'token-timeout-1';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );

        await vi.waitFor(() => {
            expect(app.getState().busy).toBe(false);
        });

        expect(getEl('#status-banner').classList.contains('statusError')).toBe(
            true
        );
        expect(getEl('#status-banner').textContent).toBe(
            'Timed out contacting the Jellyfin server. Check the URL and network access.'
        );
        app.dispose();
    });

    test('disables auth mode buttons while busy and blocks synthetic auth mode switching mid-flight', async () => {
        const deferredPoll = createDeferredResponse();
        const fetchMock = vi.fn<FetchFn>((url, init) => {
            if (url.endsWith('/QuickConnect/Enabled')) {
                return Promise.resolve(jsonResponse(true));
            }

            if (url.endsWith('/QuickConnect/Initiate')) {
                return Promise.resolve(
                    jsonResponse({ Code: '314159', Secret: 'qc-busy-secret' })
                );
            }

            if (url.includes('/QuickConnect/Connect?secret=qc-busy-secret')) {
                init?.signal?.addEventListener(
                    'abort',
                    () => {
                        const err = new Error('Aborted');

                        err.name = 'AbortError';
                        deferredPoll.reject(err);
                    },
                    { once: true }
                );

                return deferredPoll.promise;
            }

            return Promise.resolve(new Response(null, { status: 404 }));
        });

        const app = mountSettingsApp({
            clientVersion: '4.1.0',
            doc: document,
            fetchFn: fetchMock,
            pollIntervalMs: 1,
            quickConnectTimeoutMs: 60_000
        });
        const passwordBtn = getTypedEl(
            '#auth-mode-password',
            HTMLButtonElement
        );
        const quickConnectBtn = getTypedEl(
            '#auth-mode-quickconnect',
            HTMLButtonElement
        );
        const tokenBtn = getTypedEl('#auth-mode-token', HTMLButtonElement);

        quickConnectBtn.click();
        getTypedEl('#server-url', HTMLInputElement).value = 'https://jf.local';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );

        await vi.waitFor(() => {
            expect(
                getEl('#quickconnect-code-box').classList.contains('d-none')
            ).toBe(false);
        });

        expect(app.getState().busy).toBe(true);
        expect(passwordBtn.disabled).toBe(true);
        expect(quickConnectBtn.disabled).toBe(true);
        expect(tokenBtn.disabled).toBe(true);

        passwordBtn.dispatchEvent(new Event('click'));
        tokenBtn.dispatchEvent(new Event('click'));
        quickConnectBtn.dispatchEvent(new Event('click'));

        expect(app.getState().authMode).toBe('quickconnect');
        expect(getEl('#quickconnect-fields').classList.contains('d-none')).toBe(
            false
        );
        expect(
            getEl('#quickconnect-code-box').classList.contains('d-none')
        ).toBe(false);
        expect(getEl('#password-fields').classList.contains('d-none')).toBe(
            true
        );
        expect(getEl('#token-fields').classList.contains('d-none')).toBe(true);

        getTypedEl('#quickconnect-cancel-button', HTMLButtonElement).click();
        await flushAsync();

        expect(app.getState().busy).toBe(false);
        expect(passwordBtn.disabled).toBe(false);
        expect(quickConnectBtn.disabled).toBe(false);
        expect(tokenBtn.disabled).toBe(false);

        tokenBtn.click();
        expect(app.getState().authMode).toBe('token');
        app.dispose();
    });

    test('logs out newly created temporary session when DisplayPreferences fails after password or Quick Connect auth', async () => {
        const logoutHeaders: string[] = [];
        const fetchMock = vi.fn<FetchFn>((url, init) => {
            if (url.endsWith('/Users/AuthenticateByName')) {
                return Promise.resolve(
                    jsonResponse({
                        AccessToken: 'orphan-pw-token',
                        User: { Id: 'u-pw-orphan', Name: 'PwOrphan' }
                    })
                );
            }

            if (url.endsWith('/QuickConnect/Enabled')) {
                return Promise.resolve(jsonResponse(true));
            }

            if (url.endsWith('/QuickConnect/Initiate')) {
                return Promise.resolve(
                    jsonResponse({ Code: '271828', Secret: 'qc-orphan-sec' })
                );
            }

            if (url.includes('/QuickConnect/Connect?secret=qc-orphan-sec')) {
                return Promise.resolve(jsonResponse({ Authenticated: true }));
            }

            if (url.endsWith('/Users/AuthenticateWithQuickConnect')) {
                return Promise.resolve(
                    jsonResponse({
                        AccessToken: 'orphan-qc-token',
                        User: { Id: 'u-qc-orphan', Name: 'QcOrphan' }
                    })
                );
            }

            if (url.includes('/DisplayPreferences/usersettings')) {
                return Promise.resolve(new Response(null, { status: 500 }));
            }

            if (url.endsWith('/Sessions/Logout')) {
                logoutHeaders.push(readAuthHeader(init?.headers));

                return Promise.resolve(new Response(null, { status: 204 }));
            }

            return Promise.resolve(new Response(null, { status: 404 }));
        });

        const app = mountSettingsApp({
            clientVersion: '4.1.0',
            doc: document,
            fetchFn: fetchMock,
            pollIntervalMs: 1
        });

        getTypedEl('#server-url', HTMLInputElement).value = 'https://jf.local';
        getTypedEl('#username', HTMLInputElement).value = 'pworphan';
        getTypedEl('#password', HTMLInputElement).value = 'secret';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();

        expect(app.getState().connected).toBe(false);
        expect(getEl('#status-banner').textContent).toBe(
            'Jellyfin server returned HTTP 500.'
        );
        expect(logoutHeaders).toHaveLength(1);
        expect(logoutHeaders[0]).toContain('Token="orphan-pw-token"');

        getTypedEl('#auth-mode-quickconnect', HTMLButtonElement).click();
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );

        await vi.waitFor(() => {
            expect(app.getState().busy).toBe(false);
        });

        expect(app.getState().connected).toBe(false);
        expect(getEl('#status-banner').textContent).toBe(
            'Jellyfin server returned HTTP 500.'
        );
        expect(logoutHeaders).toHaveLength(2);
        expect(logoutHeaders[1]).toContain('Token="orphan-qc-token"');
        app.dispose();
    });

    test('logs out orphaned temporary session on cancel or dispose right after auth or while prefs/config load', async () => {
        const cancelPrefsLogout: string[] = [];
        const deferredPrefsCancel = createDeferredResponse();
        let prefsCancelStarted = false;

        const appCancelPrefs = mountSettingsApp({
            clientVersion: '4.1.0',
            doc: document,
            fetchFn: vi.fn<FetchFn>((url, init) => {
                if (url.endsWith('/QuickConnect/Enabled')) {
                    return Promise.resolve(jsonResponse(true));
                }

                if (url.endsWith('/QuickConnect/Initiate')) {
                    return Promise.resolve(
                        jsonResponse({ Code: '123456', Secret: 'qc-cancel-1' })
                    );
                }

                if (url.includes('/QuickConnect/Connect?secret=qc-cancel-1')) {
                    return Promise.resolve(
                        jsonResponse({ Authenticated: true })
                    );
                }

                if (url.endsWith('/Users/AuthenticateWithQuickConnect')) {
                    return Promise.resolve(
                        jsonResponse({
                            AccessToken: 'qc-cancel-prefs-tok',
                            User: { Id: 'u-c-prefs', Name: 'QcCancelPrefs' }
                        })
                    );
                }

                if (url.includes('/DisplayPreferences/usersettings')) {
                    prefsCancelStarted = true;

                    return deferredPrefsCancel.promise;
                }

                if (url.endsWith('/Sessions/Logout')) {
                    cancelPrefsLogout.push(readAuthHeader(init?.headers));

                    return Promise.resolve(new Response(null, { status: 204 }));
                }

                return Promise.resolve(new Response(null, { status: 404 }));
            }),
            pollIntervalMs: 1
        });

        getTypedEl('#auth-mode-quickconnect', HTMLButtonElement).click();
        getTypedEl('#server-url', HTMLInputElement).value = 'https://jf.local';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );

        await vi.waitFor(() => {
            expect(prefsCancelStarted).toBe(true);
        });

        getTypedEl('#quickconnect-cancel-button', HTMLButtonElement).click();
        deferredPrefsCancel.resolve(jsonResponse({ CustomPrefs: {} }));
        await flushAsync();

        expect(appCancelPrefs.getState().connected).toBe(false);
        expect(appCancelPrefs.getState().busy).toBe(false);
        expect(cancelPrefsLogout).toHaveLength(1);
        expect(cancelPrefsLogout[0]).toContain('Token="qc-cancel-prefs-tok"');
        appCancelPrefs.dispose();

        mountSettingsDom();

        const disposePrefsLogout: string[] = [];
        const deferredPrefsDispose = createDeferredResponse();
        let prefsDisposeStarted = false;

        const appDisposePrefs = mountSettingsApp({
            clientVersion: '4.1.0',
            doc: document,
            fetchFn: vi.fn<FetchFn>((url, init) => {
                if (url.endsWith('/Users/AuthenticateByName')) {
                    return Promise.resolve(
                        jsonResponse({
                            AccessToken: 'pw-dispose-prefs-tok',
                            User: { Id: 'u-d-prefs', Name: 'PwDisposePrefs' }
                        })
                    );
                }

                if (url.includes('/DisplayPreferences/usersettings')) {
                    prefsDisposeStarted = true;

                    return deferredPrefsDispose.promise;
                }

                if (url.endsWith('/Sessions/Logout')) {
                    disposePrefsLogout.push(readAuthHeader(init?.headers));

                    return Promise.resolve(new Response(null, { status: 204 }));
                }

                return Promise.resolve(new Response(null, { status: 404 }));
            })
        });

        getTypedEl('#server-url', HTMLInputElement).value = 'https://jf.local';
        getTypedEl('#username', HTMLInputElement).value = 'pwdispose';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );

        await vi.waitFor(() => {
            expect(prefsDisposeStarted).toBe(true);
        });

        appDisposePrefs.dispose();
        deferredPrefsDispose.resolve(jsonResponse({ CustomPrefs: {} }));
        await flushAsync();

        expect(disposePrefsLogout).toHaveLength(1);
        expect(disposePrefsLogout[0]).toContain('Token="pw-dispose-prefs-tok"');

        mountSettingsDom();

        const postAuthCancelLogout: string[] = [];
        let prefsCalledAfterPostAuthCancel = false;
        const appPostAuthCancel = mountSettingsApp({
            clientVersion: '4.1.0',
            doc: document,
            fetchFn: vi.fn<FetchFn>((url, init) => {
                if (url.endsWith('/Users/AuthenticateByName')) {
                    const responseLike = createCustomJsonResponse(() => {
                        queueMicrotask(() => {
                            getTypedEl(
                                '#quickconnect-cancel-button',
                                HTMLButtonElement
                            ).click();
                        });

                        return Promise.resolve({
                            AccessToken: 'pw-post-auth-cancel-tok',
                            User: { Id: 'u-pac', Name: 'PostAuthCancel' }
                        });
                    });

                    return Promise.resolve(responseLike);
                }

                if (url.includes('/DisplayPreferences/usersettings')) {
                    prefsCalledAfterPostAuthCancel = true;

                    return Promise.resolve(jsonResponse({ CustomPrefs: {} }));
                }

                if (url.endsWith('/Sessions/Logout')) {
                    postAuthCancelLogout.push(readAuthHeader(init?.headers));

                    return Promise.resolve(new Response(null, { status: 204 }));
                }

                return Promise.resolve(new Response(null, { status: 404 }));
            })
        });

        getTypedEl('#server-url', HTMLInputElement).value = 'https://jf.local';
        getTypedEl('#username', HTMLInputElement).value = 'postauthcancel';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();

        expect(prefsCalledAfterPostAuthCancel).toBe(false);
        expect(postAuthCancelLogout).toHaveLength(1);
        expect(postAuthCancelLogout[0]).toContain(
            'Token="pw-post-auth-cancel-tok"'
        );
        appPostAuthCancel.dispose();

        mountSettingsDom();

        const postPromiseAllLogout: string[] = [];
        const deferredAdminConfig = createDeferredResponse();
        let adminConfigStarted = false;
        const appPostPromiseAll = mountSettingsApp({
            clientVersion: '4.1.0',
            doc: document,
            fetchFn: vi.fn<FetchFn>((url, init) => {
                if (url.endsWith('/Users/AuthenticateByName')) {
                    return Promise.resolve(
                        jsonResponse({
                            AccessToken: 'adm-post-all-orphan-tok',
                            User: {
                                Id: 'adm-orphan',
                                Name: 'AdminOrphan',
                                Policy: { IsAdministrator: true }
                            }
                        })
                    );
                }

                if (url.includes('/DisplayPreferences/usersettings')) {
                    return Promise.resolve(jsonResponse({ CustomPrefs: {} }));
                }

                if (url.endsWith('/System/Configuration')) {
                    adminConfigStarted = true;

                    return deferredAdminConfig.promise;
                }

                if (url.endsWith('/Sessions/Logout')) {
                    postPromiseAllLogout.push(readAuthHeader(init?.headers));

                    return Promise.resolve(new Response(null, { status: 204 }));
                }

                return Promise.resolve(new Response(null, { status: 404 }));
            })
        });

        getTypedEl('#server-url', HTMLInputElement).value = 'https://jf.local';
        getTypedEl('#username', HTMLInputElement).value = 'adminorphan';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );

        await vi.waitFor(() => {
            expect(adminConfigStarted).toBe(true);
        });

        appPostPromiseAll.dispose();

        const abortError = new Error('Aborted');

        abortError.name = 'AbortError';
        deferredAdminConfig.reject(abortError);
        await flushAsync();

        expect(postPromiseAllLogout).toHaveLength(1);
        expect(postPromiseAllLogout[0]).toContain(
            'Token="adm-post-all-orphan-tok"'
        );
        expect(getEl('#preferences-section').classList.contains('d-none')).toBe(
            true
        );
    });

    test('preserves previousSession on failed re-connect and logs out previousSession only after new connect succeeds', async () => {
        const logoutHeaders: string[] = [];
        let reconnectMode: 'fail-401' | 'fail-prefs' | 'first' | 'succeed' =
            'first';

        const fetchMock = vi.fn<FetchFn>((url, init) => {
            if (url.endsWith('/Users/AuthenticateByName')) {
                if (reconnectMode === 'first') {
                    return Promise.resolve(
                        jsonResponse({
                            AccessToken: 'session-1-token',
                            User: { Id: 'u-1', Name: 'FirstUser' }
                        })
                    );
                }

                if (reconnectMode === 'fail-401') {
                    return Promise.resolve(new Response(null, { status: 401 }));
                }

                if (reconnectMode === 'fail-prefs') {
                    return Promise.resolve(
                        jsonResponse({
                            AccessToken: 'session-2-failed-token',
                            User: { Id: 'u-2', Name: 'FailedPrefsUser' }
                        })
                    );
                }

                return Promise.resolve(
                    jsonResponse({
                        AccessToken: 'session-3-good-token',
                        User: { Id: 'u-3', Name: 'SecondUser' }
                    })
                );
            }

            if (url.includes('/DisplayPreferences/usersettings')) {
                if (reconnectMode === 'fail-prefs') {
                    return Promise.resolve(new Response(null, { status: 500 }));
                }

                return Promise.resolve(jsonResponse({ CustomPrefs: {} }));
            }

            if (url.endsWith('/Sessions/Logout')) {
                logoutHeaders.push(readAuthHeader(init?.headers));

                return Promise.resolve(new Response(null, { status: 204 }));
            }

            return Promise.resolve(new Response(null, { status: 404 }));
        });

        const app = mountSettingsApp({
            clientVersion: '4.1.0',
            doc: document,
            fetchFn: fetchMock
        });

        getTypedEl('#server-url', HTMLInputElement).value = 'https://jf.local';
        getTypedEl('#username', HTMLInputElement).value = 'firstuser';
        getTypedEl('#password', HTMLInputElement).value = 'pw-1';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();

        expect(app.getState().connected).toBe(true);
        expect(getEl('#connection-summary').textContent).toBe(
            'Connected as FirstUser on https://jf.local'
        );
        expect(logoutHeaders).toHaveLength(0);

        reconnectMode = 'fail-401';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();

        expect(app.getState().connected).toBe(true);
        expect(getEl('#connection-summary').textContent).toBe(
            'Connected as FirstUser on https://jf.local'
        );
        expect(logoutHeaders).toHaveLength(0);

        reconnectMode = 'fail-prefs';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();

        expect(app.getState().connected).toBe(true);
        expect(getEl('#connection-summary').textContent).toBe(
            'Connected as FirstUser on https://jf.local'
        );
        expect(logoutHeaders).toHaveLength(1);
        expect(logoutHeaders[0]).toContain('Token="session-2-failed-token"');

        reconnectMode = 'succeed';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();

        expect(app.getState().connected).toBe(true);
        expect(getEl('#connection-summary').textContent).toBe(
            'Connected as SecondUser on https://jf.local'
        );
        expect(logoutHeaders).toHaveLength(2);
        expect(logoutHeaders[1]).toContain('Token="session-1-token"');
        app.dispose();
    });

    test('times out hanging response.json() bodies at requestTimeoutMs and handles invalid JSON cleanly', async () => {
        let mode: 'hang-json' | 'invalid-json' = 'hang-json';
        const fetchMock = vi.fn<FetchFn>(() => {
            if (mode === 'hang-json') {
                const hangingResponse = createCustomJsonResponse(
                    () => new Promise<unknown>(() => undefined)
                );

                return Promise.resolve(hangingResponse);
            }

            return Promise.resolve(new Response('not-json', { status: 200 }));
        });

        const app = mountSettingsApp({
            clientVersion: '4.1.0',
            doc: document,
            fetchFn: fetchMock,
            pageProtocol: 'https:',
            requestTimeoutMs: 15
        });

        getTypedEl('#server-url', HTMLInputElement).value =
            'https://media.example.com';
        getTypedEl('#check-reachability-button', HTMLButtonElement).click();

        await vi.waitFor(() => {
            expect(app.getState().busy).toBe(false);
        });

        expect(getEl('#status-banner').classList.contains('statusError')).toBe(
            true
        );
        expect(getEl('#status-banner').textContent).toBe(
            'Timed out contacting the Jellyfin server. Check the URL and network access.'
        );

        getTypedEl('#auth-mode-token', HTMLButtonElement).click();
        getTypedEl('#api-token', HTMLInputElement).value = 'tok-hang-body';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );

        await vi.waitFor(() => {
            expect(app.getState().busy).toBe(false);
        });

        expect(getEl('#status-banner').textContent).toBe(
            'Timed out contacting the Jellyfin server. Check the URL and network access.'
        );

        mode = 'invalid-json';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();

        expect(getEl('#status-banner').classList.contains('statusError')).toBe(
            true
        );
        expect(getEl('#status-banner').textContent).toContain(
            'Unable to reach the Jellyfin server'
        );
        app.dispose();
    });

    test('clears activeAbort cleanly after save and server setup actions so cancel cannot clobber completed state', async () => {
        const app = mountSettingsApp({
            clientVersion: '4.1.0',
            doc: document,
            fetchFn: vi.fn<FetchFn>((url, init) => {
                if (url.endsWith('/Users/Me')) {
                    return Promise.resolve(
                        jsonResponse({
                            Id: 'adm-clean',
                            Name: 'AdminClean',
                            Policy: { IsAdministrator: true }
                        })
                    );
                }

                if (
                    url.includes('/DisplayPreferences/usersettings') &&
                    init?.method === 'GET'
                ) {
                    return Promise.resolve(jsonResponse({ CustomPrefs: {} }));
                }

                if (
                    url.endsWith('/System/Configuration') &&
                    init?.method === 'GET'
                ) {
                    return Promise.resolve(
                        jsonResponse({ CastReceiverApplications: [] })
                    );
                }

                return Promise.resolve(new Response(null, { status: 204 }));
            })
        });

        getTypedEl('#auth-mode-token', HTMLButtonElement).click();
        getTypedEl('#server-url', HTMLInputElement).value = 'https://jf.local';
        getTypedEl('#api-token', HTMLInputElement).value = 'adm-clean-tok';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();

        getTypedEl('#preferences-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();
        expect(getEl('#status-banner').textContent).toBe(
            'Preferences saved to Jellyfin.'
        );

        getTypedEl('#quickconnect-cancel-button', HTMLButtonElement).click();
        expect(getEl('#status-banner').textContent).toBe(
            'Preferences saved to Jellyfin.'
        );

        getTypedEl('#install-receiver-button', HTMLButtonElement).click();
        await flushAsync();
        expect(getEl('#status-banner').textContent).toContain(
            `Registered ${TINKERNORTH_CAST_APP_NAME}`
        );

        getTypedEl('#quickconnect-cancel-button', HTMLButtonElement).click();
        expect(getEl('#status-banner').textContent).toContain(
            `Registered ${TINKERNORTH_CAST_APP_NAME}`
        );
        app.dispose();

        mountSettingsDom();

        const deferredPrefs1 = createDeferredResponse();
        const deferredLogout1 = createDeferredResponse();
        const deferredTokenMe2 = createDeferredResponse();
        let prefs1Started = false;
        let logout1Started = false;

        const supersededApp = mountSettingsApp({
            clientVersion: '4.1.0',
            doc: document,
            fetchFn: vi.fn<FetchFn>((url) => {
                if (url.endsWith('/QuickConnect/Enabled')) {
                    return Promise.resolve(jsonResponse(true));
                }

                if (url.endsWith('/QuickConnect/Initiate')) {
                    return Promise.resolve(
                        jsonResponse({ Code: '909090', Secret: 'qc-sup-sec' })
                    );
                }

                if (url.includes('/QuickConnect/Connect?secret=qc-sup-sec')) {
                    return Promise.resolve(
                        jsonResponse({ Authenticated: true })
                    );
                }

                if (url.endsWith('/Users/AuthenticateWithQuickConnect')) {
                    return Promise.resolve(
                        jsonResponse({
                            AccessToken: 'qc-superseded-tok',
                            User: { Id: 'u-sup-1', Name: 'Sup1' }
                        })
                    );
                }

                if (
                    url.includes('/DisplayPreferences/usersettings') &&
                    !prefs1Started
                ) {
                    prefs1Started = true;

                    return deferredPrefs1.promise;
                }

                if (url.endsWith('/Sessions/Logout')) {
                    logout1Started = true;

                    return deferredLogout1.promise;
                }

                if (url.endsWith('/Users/Me')) {
                    return deferredTokenMe2.promise;
                }

                return Promise.resolve(jsonResponse({ CustomPrefs: {} }));
            }),
            pollIntervalMs: 1
        });

        getTypedEl('#auth-mode-quickconnect', HTMLButtonElement).click();
        getTypedEl('#server-url', HTMLInputElement).value = 'https://jf.local';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );

        await vi.waitFor(() => {
            expect(prefs1Started).toBe(true);
        });

        getTypedEl('#quickconnect-cancel-button', HTMLButtonElement).click();
        deferredPrefs1.resolve(jsonResponse({ CustomPrefs: {} }));

        await vi.waitFor(() => {
            expect(logout1Started).toBe(true);
        });

        getTypedEl('#auth-mode-token', HTMLButtonElement).click();
        getTypedEl('#api-token', HTMLInputElement).value = 'superseded-tok-2';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        expect(supersededApp.getState().busy).toBe(true);

        deferredLogout1.resolve(new Response(null, { status: 204 }));
        await flushAsync();
        expect(supersededApp.getState().busy).toBe(true);

        deferredTokenMe2.resolve(jsonResponse({ Id: 'u-sup-2', Name: 'Sup2' }));
        await flushAsync();
        expect(supersededApp.getState().busy).toBe(false);
        expect(supersededApp.getState().connected).toBe(true);
        expect(getEl('#connection-summary').textContent).toBe(
            'Connected as Sup2 on https://jf.local'
        );
        supersededApp.dispose();
    });

    test('uses injected nowMs for Quick Connect timeout and rejects empty or non-Jellyfin System/Info/Public payloads', async () => {
        let fakeNow = 10_000;
        let pollCalls = 0;

        const qcApp = mountSettingsApp({
            clientVersion: '4.1.0',
            doc: document,
            fetchFn: vi.fn<FetchFn>((url) => {
                if (url.endsWith('/QuickConnect/Enabled')) {
                    return Promise.resolve(jsonResponse(true));
                }

                if (url.endsWith('/QuickConnect/Initiate')) {
                    return Promise.resolve(
                        jsonResponse({ Code: '777888', Secret: 'qc-clock-sec' })
                    );
                }

                pollCalls += 1;
                fakeNow += 30_000;

                return Promise.resolve(jsonResponse({ Authenticated: false }));
            }),
            nowMs: (): number => fakeNow,
            pollIntervalMs: 1,
            quickConnectTimeoutMs: 60_000
        });

        getTypedEl('#auth-mode-quickconnect', HTMLButtonElement).click();
        getTypedEl('#server-url', HTMLInputElement).value = 'https://jf.local';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );

        await vi.waitFor(() => {
            expect(qcApp.getState().busy).toBe(false);
        });

        expect(pollCalls).toBe(2);
        expect(getEl('#status-banner').textContent).toBe(
            'Quick Connect timed out waiting for approval. Try again.'
        );
        qcApp.dispose();

        mountSettingsDom();

        let publicPayload: unknown = {};
        const reachabilityApp = mountSettingsApp({
            clientVersion: '4.1.0',
            doc: document,
            fetchFn: vi.fn<FetchFn>(() =>
                Promise.resolve(jsonResponse(publicPayload))
            ),
            pageProtocol: 'https:'
        });

        getTypedEl('#server-url', HTMLInputElement).value =
            'https://media.example.com';

        for (const invalidPayload of [
            {},
            { message: 'nginx welcome', ok: true },
            { Id: '   ', ProductName: '', ServerName: '   ', Version: 123 }
        ]) {
            publicPayload = invalidPayload;
            getTypedEl('#check-reachability-button', HTMLButtonElement).click();
            await flushAsync();

            expect(
                getEl('#status-banner').classList.contains('statusError')
            ).toBe(true);
            expect(getEl('#status-banner').textContent).toBe(
                'Server responded, but did not return valid Jellyfin public system info.'
            );
            expect(getEl('#reachability-results').textContent).toContain(
                'Server responded, but did not return valid Jellyfin public system info.'
            );
        }

        for (const validPayload of [
            { ProductName: 'Jellyfin Server' },
            { Version: '10.10.6' }
        ]) {
            publicPayload = validPayload;
            getTypedEl('#check-reachability-button', HTMLButtonElement).click();
            await flushAsync();

            expect(
                getEl('#status-banner').classList.contains('statusSuccess')
            ).toBe(true);
            expect(
                document.querySelectorAll(
                    '#reachability-results .reachabilityOk'
                )
            ).toHaveLength(2);
        }

        reachabilityApp.dispose();
    });

    test('settings.html declares ARIA live regions, programmatic focus targets, and dir="auto" on dynamic text containers', () => {
        const parsedDoc = new DOMParser().parseFromString(
            SETTINGS_HTML,
            'text/html'
        );

        expect(
            parsedDoc
                .querySelector('#quickconnect-code-box')
                ?.getAttribute('aria-live')
        ).toBe('polite');
        expect(
            parsedDoc
                .querySelector('#quickconnect-status')
                ?.getAttribute('aria-live')
        ).toBe('polite');
        expect(
            parsedDoc
                .querySelector('#reachability-results')
                ?.getAttribute('aria-live')
        ).toBe('polite');
        expect(
            parsedDoc
                .querySelector('#preferences-heading')
                ?.getAttribute('tabindex')
        ).toBe('-1');
        expect(
            parsedDoc
                .querySelector('#quickconnect-code')
                ?.getAttribute('tabindex')
        ).toBe('-1');
        expect(
            parsedDoc
                .querySelector('#server-setup-status')
                ?.classList.contains('sectionSub')
        ).toBe(true);

        for (const selector of [
            '#connection-summary',
            '#server-setup-status',
            '#server-setup-list',
            '#reachability-results'
        ]) {
            expect(parsedDoc.querySelector(selector)?.getAttribute('dir')).toBe(
                'auto'
            );
        }
    });

    test('settings.css defines .sectionSub, keyboard focus outlines, light color scheme, and reduced motion rules', () => {
        expect(SETTINGS_CSS).toMatch(/\.sectionSub\s*\{/);
        expect(SETTINGS_CSS).toMatch(/:root\s*\{[\s\S]*?color-scheme:\s*dark;/);
        expect(SETTINGS_CSS).toMatch(
            /\.settingsFooter\s+a:focus-visible\s*\{[\s\S]*?outline:\s*2px\s+solid\s+var\(--accent\);[\s\S]*?outline-offset:\s*2px;/
        );
        expect(SETTINGS_CSS).not.toMatch(
            /\.settingsFooter\s+a:focus-visible\s*\{[^}]*outline:\s*none/
        );

        for (const control of [
            '.modeButton',
            '.primaryButton',
            '.secondaryButton',
            '.ghostButton',
            '.toggleInput'
        ]) {
            const escaped = control.replace('.', '\\.');

            expect(SETTINGS_CSS).toMatch(
                new RegExp(`${escaped}:focus-visible`)
            );
            expect(SETTINGS_CSS).toMatch(new RegExp(`${escaped}:hover`));
            expect(SETTINGS_CSS).toMatch(new RegExp(`${escaped}:active`));
        }

        expect(SETTINGS_CSS).toMatch(
            /@media\s*\(\s*prefers-color-scheme:\s*light\s*\)\s*\{[\s\S]*?color-scheme:\s*light;/
        );
        expect(SETTINGS_CSS).toMatch(
            /@media\s*\(\s*prefers-reduced-motion:\s*reduce\s*\)\s*\{[\s\S]*?animation:\s*none\s*!important;[\s\S]*?transition:\s*none\s*!important;/
        );
    });

    test('sets assertive alert vs polite status ARIA attributes and manages focus on Quick Connect and Preferences reveal', async () => {
        const deferredPoll = createDeferredResponse();
        let pollStarted = false;

        const app = mountSettingsApp({
            clientVersion: '4.2.0',
            doc: document,
            fetchFn: vi.fn<FetchFn>((url, init) => {
                if (url.endsWith('/QuickConnect/Enabled')) {
                    return Promise.resolve(jsonResponse(true));
                }

                if (url.endsWith('/QuickConnect/Initiate')) {
                    return Promise.resolve(
                        jsonResponse({ Code: '246810', Secret: 'qc-focus-sec' })
                    );
                }

                if (url.includes('/QuickConnect/Connect?secret=qc-focus-sec')) {
                    pollStarted = true;

                    return deferredPoll.promise;
                }

                if (url.endsWith('/Users/AuthenticateWithQuickConnect')) {
                    return Promise.resolve(
                        jsonResponse({
                            AccessToken: 'qc-focus-tok',
                            User: { Id: 'u-focus', Name: 'FocusUser' }
                        })
                    );
                }

                if (
                    url.includes('/DisplayPreferences/usersettings') &&
                    init?.method === 'GET'
                ) {
                    return Promise.resolve(jsonResponse({ CustomPrefs: {} }));
                }

                return Promise.resolve(new Response(null, { status: 404 }));
            }),
            pollIntervalMs: 1,
            quickConnectTimeoutMs: 60_000
        });
        const statusBanner = getEl('#status-banner');
        const quickConnectCode = getEl('#quickconnect-code');
        const preferencesHeading = getEl('#preferences-heading');

        getTypedEl('#server-url', HTMLInputElement).value = 'ftp://invalid';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );

        expect(statusBanner.getAttribute('role')).toBe('alert');
        expect(statusBanner.getAttribute('aria-live')).toBe('assertive');
        expect(statusBanner.classList.contains('statusError')).toBe(true);

        getTypedEl('#auth-mode-quickconnect', HTMLButtonElement).click();
        getTypedEl('#server-url', HTMLInputElement).value = 'https://jf.local';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );

        expect(statusBanner.getAttribute('role')).toBe('status');
        expect(statusBanner.getAttribute('aria-live')).toBe('polite');
        expect(statusBanner.classList.contains('statusInfo')).toBe(true);

        await vi.waitFor(() => {
            expect(pollStarted).toBe(true);
        });

        expect(
            getEl('#quickconnect-code-box').classList.contains('d-none')
        ).toBe(false);
        expect(document.activeElement).toBe(quickConnectCode);

        deferredPoll.resolve(jsonResponse({ Authenticated: true }));

        await vi.waitFor(() => {
            expect(app.getState().connected).toBe(true);
        });

        expect(getEl('#preferences-section').classList.contains('d-none')).toBe(
            false
        );
        expect(document.activeElement).toBe(preferencesHeading);
        expect(statusBanner.getAttribute('role')).toBe('status');
        expect(statusBanner.getAttribute('aria-live')).toBe('polite');
        expect(statusBanner.classList.contains('statusSuccess')).toBe(true);

        getTypedEl('#pref-max-bitrate', HTMLSelectElement).value = 'custom';
        getTypedEl('#pref-max-bitrate-custom', HTMLInputElement).value = '-5';
        getTypedEl('#preferences-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        expect(statusBanner.getAttribute('role')).toBe('alert');
        expect(statusBanner.getAttribute('aria-live')).toBe('assertive');

        getTypedEl('#reset-defaults-button', HTMLButtonElement).click();
        expect(statusBanner.getAttribute('role')).toBe('status');
        expect(statusBanner.getAttribute('aria-live')).toBe('polite');
        expect(statusBanner.classList.contains('statusInfo')).toBe(true);

        app.dispose();
    });

    test('wires loader picker and all 7 new ReceiverPreferences end-to-end including Reset to Defaults and fallback', async () => {
        const savedPayloads: Record<string, string>[] = [];
        const fetchMock = vi.fn<FetchFn>((url, init) => {
            if (url.endsWith('/Users/Me')) {
                return Promise.resolve(
                    jsonResponse({ Id: 'u-prefs-v43', Name: 'NordUser' })
                );
            }

            if (
                url.includes('/DisplayPreferences/usersettings') &&
                init?.method === 'GET'
            ) {
                return Promise.resolve(
                    jsonResponse({
                        Client: RECEIVER_PREFERENCES_CLIENT,
                        CustomPrefs: {
                            enableCinemaIntros: 'true',
                            loaderStyle: 'dual-relay',
                            pauseDimDelaySec: '300',
                            photoKenBurns: 'false',
                            photoSlideshowSec: '20',
                            showAmbientFanart: 'false',
                            showOsdToasts: 'false'
                        },
                        Id: RECEIVER_PREFERENCES_ID
                    })
                );
            }

            if (
                url.includes('/DisplayPreferences/usersettings') &&
                init?.method === 'POST'
            ) {
                savedPayloads.push(readCustomPrefsFromBody(init.body));

                return Promise.resolve(new Response(null, { status: 204 }));
            }

            return Promise.resolve(new Response(null, { status: 404 }));
        });

        const app = mountSettingsApp({
            clientVersion: '4.3.0',
            doc: document,
            fetchFn: fetchMock
        });

        expect(
            getTypedEl('#pref-loader-shimmer-nord', HTMLInputElement).checked
        ).toBe(true);
        expect(
            getTypedEl('#pref-enable-cinema-intros', HTMLInputElement).checked
        ).toBe(false);
        expect(
            getTypedEl('#pref-show-ambient-fanart', HTMLInputElement).checked
        ).toBe(true);
        expect(
            getTypedEl('#pref-show-osd-toasts', HTMLInputElement).checked
        ).toBe(true);
        expect(
            getTypedEl('#pref-pause-dim-delay', HTMLSelectElement).value
        ).toBe('120');
        expect(
            getTypedEl('#pref-photo-slideshow-sec', HTMLSelectElement).value
        ).toBe('8');
        expect(
            getTypedEl('#pref-photo-ken-burns', HTMLInputElement).checked
        ).toBe(true);

        getTypedEl('#auth-mode-token', HTMLButtonElement).click();
        getTypedEl('#server-url', HTMLInputElement).value = 'https://jf.local';
        getTypedEl('#api-token', HTMLInputElement).value = 'tok-v43';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();

        expect(
            getTypedEl('#pref-loader-dual-relay', HTMLInputElement).checked
        ).toBe(true);
        expect(
            getTypedEl('#pref-loader-shimmer-nord', HTMLInputElement).checked
        ).toBe(false);
        expect(
            getTypedEl('#pref-enable-cinema-intros', HTMLInputElement).checked
        ).toBe(true);
        expect(
            getTypedEl('#pref-show-ambient-fanart', HTMLInputElement).checked
        ).toBe(false);
        expect(
            getTypedEl('#pref-show-osd-toasts', HTMLInputElement).checked
        ).toBe(false);
        expect(
            getTypedEl('#pref-pause-dim-delay', HTMLSelectElement).value
        ).toBe('300');
        expect(
            getTypedEl('#pref-photo-slideshow-sec', HTMLSelectElement).value
        ).toBe('20');
        expect(
            getTypedEl('#pref-photo-ken-burns', HTMLInputElement).checked
        ).toBe(false);

        getTypedEl('#pref-loader-dual-swap', HTMLInputElement).checked = true;
        getTypedEl('#pref-loader-dual-relay', HTMLInputElement).checked = false;
        getTypedEl('#pref-enable-cinema-intros', HTMLInputElement).checked =
            true;
        getTypedEl('#pref-show-ambient-fanart', HTMLInputElement).checked =
            true;
        getTypedEl('#pref-show-osd-toasts', HTMLInputElement).checked = true;
        getTypedEl('#pref-pause-dim-delay', HTMLSelectElement).value = '60';
        getTypedEl('#pref-photo-slideshow-sec', HTMLSelectElement).value = '0';
        getTypedEl('#pref-photo-ken-burns', HTMLInputElement).checked = true;

        getTypedEl('#preferences-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();

        expect(savedPayloads).toHaveLength(1);
        expect(savedPayloads[0]).toMatchObject({
            enableCinemaIntros: 'true',
            loaderStyle: 'dual-swap',
            pauseDimDelaySec: '60',
            photoKenBurns: 'true',
            photoSlideshowSec: '0',
            showAmbientFanart: 'true',
            showOsdToasts: 'true'
        });

        for (const styleId of LOADER_STYLE_IDS) {
            getTypedEl(`#pref-loader-${styleId}`, HTMLInputElement).checked =
                false;
        }

        getTypedEl('#preferences-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();

        expect(savedPayloads).toHaveLength(2);
        expect(savedPayloads[1]?.['loaderStyle']).toBe('shimmer-nord');

        getTypedEl('#pref-loader-ring-nord', HTMLInputElement).checked = true;
        getTypedEl('#pref-enable-cinema-intros', HTMLInputElement).checked =
            true;
        getTypedEl('#pref-show-ambient-fanart', HTMLInputElement).checked =
            false;
        getTypedEl('#pref-show-osd-toasts', HTMLInputElement).checked = false;
        getTypedEl('#pref-pause-dim-delay', HTMLSelectElement).value = '0';
        getTypedEl('#pref-photo-slideshow-sec', HTMLSelectElement).value = '5';
        getTypedEl('#pref-photo-ken-burns', HTMLInputElement).checked = false;

        getTypedEl('#reset-defaults-button', HTMLButtonElement).click();

        expect(
            getTypedEl('#pref-loader-shimmer-nord', HTMLInputElement).checked
        ).toBe(true);
        expect(
            getTypedEl('#pref-loader-ring-nord', HTMLInputElement).checked
        ).toBe(false);
        expect(
            getTypedEl('#pref-enable-cinema-intros', HTMLInputElement).checked
        ).toBe(false);
        expect(
            getTypedEl('#pref-show-ambient-fanart', HTMLInputElement).checked
        ).toBe(true);
        expect(
            getTypedEl('#pref-show-osd-toasts', HTMLInputElement).checked
        ).toBe(true);
        expect(
            getTypedEl('#pref-pause-dim-delay', HTMLSelectElement).value
        ).toBe('120');
        expect(
            getTypedEl('#pref-photo-slideshow-sec', HTMLSelectElement).value
        ).toBe('8');
        expect(
            getTypedEl('#pref-photo-ken-burns', HTMLInputElement).checked
        ).toBe(true);

        app.dispose();
    });

    test('toggles Nord theme modes, persists to localStorage, restores stored values, and degrades cleanly when storage is unavailable', () => {
        const app = mountSettingsApp({
            clientVersion: '4.3.0',
            doc: document
        });

        expect(document.documentElement.getAttribute('data-theme')).toBeNull();
        expect(getEl('#theme-mode-system').getAttribute('aria-pressed')).toBe(
            'true'
        );
        expect(getEl('#theme-mode-dark').getAttribute('aria-pressed')).toBe(
            'false'
        );
        expect(getEl('#theme-mode-light').getAttribute('aria-pressed')).toBe(
            'false'
        );

        getTypedEl('#theme-mode-dark', HTMLButtonElement).click();
        expect(document.documentElement.getAttribute('data-theme')).toBe(
            'dark'
        );
        expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
        expect(getEl('#theme-mode-dark').classList.contains('isActive')).toBe(
            true
        );
        expect(getEl('#theme-mode-dark').getAttribute('aria-pressed')).toBe(
            'true'
        );

        getTypedEl('#theme-mode-light', HTMLButtonElement).click();
        expect(document.documentElement.getAttribute('data-theme')).toBe(
            'light'
        );
        expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
        expect(getEl('#theme-mode-light').classList.contains('isActive')).toBe(
            true
        );
        expect(getEl('#theme-mode-light').getAttribute('aria-pressed')).toBe(
            'true'
        );

        getTypedEl('#theme-mode-system', HTMLButtonElement).click();
        expect(document.documentElement.getAttribute('data-theme')).toBeNull();
        expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('system');
        expect(getEl('#theme-mode-system').classList.contains('isActive')).toBe(
            true
        );

        app.dispose();

        getTypedEl('#theme-mode-dark', HTMLButtonElement).click();
        expect(document.documentElement.getAttribute('data-theme')).toBeNull();

        for (const [stored, expectedAttr, activeId] of [
            ['dark', 'dark', '#theme-mode-dark'],
            ['light', 'light', '#theme-mode-light'],
            ['system', null, '#theme-mode-system'],
            ['invalid-theme', null, '#theme-mode-system']
        ] as const) {
            mountSettingsDom();
            window.localStorage.setItem(THEME_STORAGE_KEY, stored);

            const restoredApp = mountSettingsApp({
                clientVersion: '4.3.0',
                doc: document
            });

            expect(document.documentElement.getAttribute('data-theme')).toBe(
                expectedAttr
            );
            expect(getEl(activeId).getAttribute('aria-pressed')).toBe('true');
            restoredApp.dispose();
        }

        mountSettingsDom();

        const getItemSpy = vi
            .spyOn(window.localStorage, 'getItem')
            .mockImplementation(() => {
                throw new DOMException('Blocked', 'SecurityError');
            });
        const setItemSpy = vi
            .spyOn(window.localStorage, 'setItem')
            .mockImplementation(() => {
                throw new DOMException('Blocked', 'SecurityError');
            });

        const noStorageApp = mountSettingsApp({
            clientVersion: '4.3.0',
            doc: document
        });

        expect(document.documentElement.getAttribute('data-theme')).toBeNull();
        getTypedEl('#theme-mode-light', HTMLButtonElement).click();
        expect(document.documentElement.getAttribute('data-theme')).toBe(
            'light'
        );
        getTypedEl('#theme-mode-dark', HTMLButtonElement).click();
        expect(document.documentElement.getAttribute('data-theme')).toBe(
            'dark'
        );
        noStorageApp.dispose();
        getItemSpy.mockRestore();
        setItemSpy.mockRestore();

        mountSettingsDom();

        const defaultViewSpy = vi
            .spyOn(document, 'defaultView', 'get')
            .mockReturnValue(null);
        const detachedApp = mountSettingsApp({
            clientVersion: '4.3.0',
            doc: document
        });

        expect(document.documentElement.getAttribute('data-theme')).toBeNull();
        getTypedEl('#theme-mode-light', HTMLButtonElement).click();
        expect(document.documentElement.getAttribute('data-theme')).toBe(
            'light'
        );
        detachedApp.dispose();
        defaultViewSpy.mockRestore();
    });

    test('settings.html and settings.css uphold Nord branding, 6 unique loader cards, zero cross separator, and Chrome 90+ CSS rules', () => {
        const parsedDoc = new DOMParser().parseFromString(
            SETTINGS_HTML,
            'text/html'
        );
        const headerText =
            parsedDoc.querySelector('.brandLockup')?.textContent ?? '';
        const loaderRadios = Array.from(
            parsedDoc.querySelectorAll('input[name="loaderStyle"]')
        );
        const allIds = Array.from(parsedDoc.querySelectorAll('[id]')).map(
            (el) => el.getAttribute('id')
        );

        expect(headerText).toContain('Jellyfin');
        expect(headerText).toContain('TinkerNorth');
        expect(headerText).not.toContain('×');
        expect(parsedDoc.querySelector('#theme-toggle-group')).not.toBeNull();
        expect(
            loaderRadios.map((el) => el.getAttribute('value'))
        ).toStrictEqual([...LOADER_STYLE_IDS]);
        expect(loaderRadios[0]?.hasAttribute('checked')).toBe(true);
        expect(new Set(allIds).size).toBe(allIds.length);
        expect(parsedDoc.querySelectorAll('style')).toHaveLength(0);

        expect(SETTINGS_CSS).toContain('#151a24');
        expect(SETTINGS_CSS).toContain('#1b2230');
        expect(SETTINGS_CSS).toContain('#0f131b');
        expect(SETTINGS_CSS).toContain('#88c0d0');
        expect(SETTINGS_CSS).toContain('#eceff4');
        expect(SETTINGS_CSS).toContain('#5e81ac');
        expect(SETTINGS_CSS).toMatch(/html\[data-theme='light'\]/);
        expect(SETTINGS_CSS).toMatch(/\.themeButton:focus-visible/);
        expect(SETTINGS_CSS).toMatch(
            /\.loaderRadio:checked\s*\+\s*\.loaderCardSurface/
        );
        expect(SETTINGS_CSS).toMatch(
            /\.loaderRadio:focus-visible\s*\+\s*\.loaderCardSurface/
        );
        expect(SETTINGS_CSS).toMatch(
            /\.themePickerGrid\s+\.loaderCardTitle\s*\{[\s\S]*?white-space:\s*nowrap;/
        );
        expect(SETTINGS_CSS).not.toContain('color-mix(');
        expect(SETTINGS_CSS).not.toContain(':has(');
        expect(SETTINGS_CSS).not.toMatch(/\bcq[wh]\b/);

        const themeRadios = Array.from(
            parsedDoc.querySelectorAll('input[name="tvTheme"]')
        );

        expect(
            themeRadios.map((el) => el.getAttribute('value')).sort()
        ).toStrictEqual([...TV_THEME_IDS]);
        expect(
            parsedDoc
                .querySelector('#live-remote-toggle')
                ?.hasAttribute('checked')
        ).toBe(false);
        expect(
            parsedDoc.querySelector('#remote-session-info')?.getAttribute('dir')
        ).toBe('auto');
        expect(
            parsedDoc.querySelector('#profile-scope-note')?.getAttribute('dir')
        ).toBe('auto');
    });

    test('wires all v4.4 preferences, subtitle override dimming, live conflict diagnostics, and tvTheme fallback', async () => {
        const savedPayloads: Record<string, string>[] = [];
        const fetchMock = vi.fn<FetchFn>((url, init) => {
            if (url.endsWith('/Users/Me')) {
                return Promise.resolve(
                    jsonResponse({ Id: 'u-v44', Name: 'V44User' })
                );
            }

            if (
                url.includes('/DisplayPreferences/usersettings') &&
                init?.method === 'GET'
            ) {
                return Promise.resolve(
                    jsonResponse({
                        Client: RECEIVER_PREFERENCES_CLIENT,
                        CustomPrefs: {
                            ambientFeedSource: 'favorites',
                            ambientMinimalMode: 'true',
                            ambientRotationSec: '60',
                            autoPlayNext: 'false',
                            autoSkipOutro: 'true',
                            bufferProfile: 'stable',
                            codecBadgeDurationSec: '8',
                            disableDolbyVision: 'true',
                            disableHevc: 'true',
                            enableAssSubtitles: 'false',
                            enablePgsSubtitles: 'false',
                            forceStereoDownmix: 'true',
                            lyricsFontSize: 'large',
                            maxResolutionCap: '1080p',
                            pauseHudStyle: 'minimal',
                            showMusicVisualizer: 'false',
                            subtitleBgOpacity: '75',
                            subtitleEdgeStyle: 'uniform',
                            subtitleFontSize: 'extralarge',
                            subtitleHdrDimming: 'false',
                            subtitleOverrideMode: 'override',
                            subtitleTextColor: '#123456',
                            subtitleVerticalOffset: '5',
                            tvTheme: 'cinema',
                            uiScale: 'large',
                            upNextWindowSec: '45'
                        },
                        Id: RECEIVER_PREFERENCES_ID
                    })
                );
            }

            if (
                url.includes('/DisplayPreferences/usersettings') &&
                init?.method === 'POST'
            ) {
                savedPayloads.push(readCustomPrefsFromBody(init.body));

                return Promise.resolve(new Response(null, { status: 204 }));
            }

            return Promise.resolve(new Response(null, { status: 404 }));
        });

        const app = mountSettingsApp({
            clientVersion: '4.4.0',
            doc: document,
            fetchFn: fetchMock
        });

        expect(
            getEl('#subtitle-override-controls').classList.contains('isDimmed')
        ).toBe(true);
        expect(
            getTypedEl('#pref-subtitle-font-size', HTMLSelectElement).disabled
        ).toBe(true);
        expect(
            getTypedEl('#pref-subtitle-text-color', HTMLSelectElement).disabled
        ).toBe(true);
        expect(
            getTypedEl('#pref-subtitle-edge-style', HTMLSelectElement).disabled
        ).toBe(true);
        expect(
            getTypedEl('#pref-subtitle-bg-opacity', HTMLSelectElement).disabled
        ).toBe(true);
        expect(
            getTypedEl('#pref-subtitle-vertical-offset', HTMLSelectElement)
                .disabled
        ).toBe(true);
        expect(
            getEl('#preferences-diagnostics').classList.contains('d-none')
        ).toBe(true);

        getTypedEl('#auth-mode-token', HTMLButtonElement).click();
        getTypedEl('#server-url', HTMLInputElement).value = 'https://jf.local';
        getTypedEl('#api-token', HTMLInputElement).value = 'tok-v44';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();

        expect(
            getTypedEl('#pref-tv-theme-cinema', HTMLInputElement).checked
        ).toBe(true);
        expect(getTypedEl('#pref-ui-scale', HTMLSelectElement).value).toBe(
            'large'
        );
        expect(
            getTypedEl('#pref-pause-hud-style', HTMLSelectElement).value
        ).toBe('minimal');
        expect(
            getTypedEl('#pref-codec-badge-duration', HTMLSelectElement).value
        ).toBe('8');
        expect(
            getTypedEl('#pref-max-resolution-cap', HTMLSelectElement).value
        ).toBe('1080p');
        expect(
            getTypedEl('#pref-buffer-profile', HTMLSelectElement).value
        ).toBe('stable');
        expect(
            getTypedEl('#pref-disable-dolby-vision', HTMLInputElement).checked
        ).toBe(true);
        expect(getTypedEl('#pref-disable-hevc', HTMLInputElement).checked).toBe(
            true
        );
        expect(
            getTypedEl('#pref-force-stereo-downmix', HTMLInputElement).checked
        ).toBe(true);
        expect(
            getTypedEl('#pref-subtitle-override-mode', HTMLSelectElement).value
        ).toBe('override');
        expect(
            getEl('#subtitle-override-controls').classList.contains('isDimmed')
        ).toBe(false);
        expect(
            getTypedEl('#pref-subtitle-font-size', HTMLSelectElement).disabled
        ).toBe(false);
        expect(
            getTypedEl('#pref-subtitle-text-color', HTMLSelectElement).value
        ).toBe('#FFFFFF');
        expect(
            getTypedEl('#pref-subtitle-vertical-offset', HTMLSelectElement)
                .value
        ).toBe('6');
        expect(
            getTypedEl('#pref-subtitle-hdr-dimming', HTMLInputElement).checked
        ).toBe(false);
        expect(
            getTypedEl('#pref-enable-ass-subtitles', HTMLInputElement).checked
        ).toBe(false);
        expect(
            getTypedEl('#pref-enable-pgs-subtitles', HTMLInputElement).checked
        ).toBe(false);
        expect(
            getTypedEl('#pref-auto-play-next', HTMLInputElement).checked
        ).toBe(false);
        expect(
            getTypedEl('#pref-auto-skip-outro', HTMLInputElement).checked
        ).toBe(true);
        expect(
            getTypedEl('#pref-up-next-window-sec', HTMLSelectElement).value
        ).toBe('45');
        expect(
            getTypedEl('#pref-show-music-visualizer', HTMLInputElement).checked
        ).toBe(false);
        expect(
            getTypedEl('#pref-lyrics-font-size', HTMLSelectElement).value
        ).toBe('large');
        expect(
            getTypedEl('#pref-ambient-feed-source', HTMLSelectElement).value
        ).toBe('favorites');
        expect(
            getTypedEl('#pref-ambient-rotation-sec', HTMLSelectElement).value
        ).toBe('60');
        expect(
            getTypedEl('#pref-ambient-minimal-mode', HTMLInputElement).checked
        ).toBe(true);
        expect(
            getEl('#preferences-diagnostics').classList.contains('d-none')
        ).toBe(false);
        expect(getEl('#preferences-diagnostics').textContent).toContain(
            'Force Stereo Downmix'
        );

        getTypedEl('#pref-max-bitrate', HTMLSelectElement).value = 'custom';
        getTypedEl('#pref-max-bitrate-custom', HTMLInputElement).value = '';
        getTypedEl('#pref-max-bitrate', HTMLSelectElement).dispatchEvent(
            new Event('change', { bubbles: true })
        );
        expect(
            getEl('#preferences-diagnostics').classList.contains('d-none')
        ).toBe(true);

        getTypedEl('#pref-max-bitrate', HTMLSelectElement).value = '';
        getTypedEl('#pref-subtitle-override-mode', HTMLSelectElement).value =
            'follow';
        getTypedEl(
            '#pref-subtitle-override-mode',
            HTMLSelectElement
        ).dispatchEvent(new Event('change', { bubbles: true }));
        expect(
            getEl('#subtitle-override-controls').classList.contains('isDimmed')
        ).toBe(true);
        expect(
            getTypedEl('#pref-subtitle-font-size', HTMLSelectElement).disabled
        ).toBe(true);

        getTypedEl('#pref-tv-theme-oled', HTMLInputElement).checked = true;
        getTypedEl('#pref-tv-theme-cinema', HTMLInputElement).checked = false;
        getTypedEl('#pref-subtitle-text-color', HTMLSelectElement).value =
            '#88C0D0';
        getTypedEl('#preferences-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();

        expect(savedPayloads).toHaveLength(1);
        expect(savedPayloads[0]).toMatchObject({
            ambientFeedSource: 'favorites',
            ambientMinimalMode: 'true',
            ambientRotationSec: '60',
            autoPlayNext: 'false',
            autoSkipOutro: 'true',
            bufferProfile: 'stable',
            codecBadgeDurationSec: '8',
            disableDolbyVision: 'true',
            disableHevc: 'true',
            enableAssSubtitles: 'false',
            enablePgsSubtitles: 'false',
            forceStereoDownmix: 'true',
            lyricsFontSize: 'large',
            maxResolutionCap: '1080p',
            pauseHudStyle: 'minimal',
            showMusicVisualizer: 'false',
            subtitleBgOpacity: '75',
            subtitleEdgeStyle: 'uniform',
            subtitleFontSize: 'extralarge',
            subtitleHdrDimming: 'false',
            subtitleOverrideMode: 'follow',
            subtitleTextColor: '#88C0D0',
            subtitleVerticalOffset: '6',
            tvTheme: 'oled',
            uiScale: 'large',
            upNextWindowSec: '45'
        });

        for (const themeId of TV_THEME_IDS) {
            getTypedEl(`#pref-tv-theme-${themeId}`, HTMLInputElement).checked =
                false;
        }

        getTypedEl('#preferences-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();

        expect(savedPayloads[1]?.['tvTheme']).toBe('nord');
        app.dispose();
    });

    test('manages per-device profiles with create, switch, cap limit, reset, delete, and DisplayPreferences serialization', async () => {
        const savedPayloads: Record<string, string>[] = [];
        let deferSave: ReturnType<typeof createDeferredResponse> | null = null;
        const fetchMock = vi.fn<FetchFn>((url, init) => {
            if (url.endsWith('/Users/Me')) {
                return Promise.resolve(
                    jsonResponse({ Id: 'u-prof', Name: 'ProfileUser' })
                );
            }

            if (
                url.includes('/DisplayPreferences/usersettings') &&
                init?.method === 'GET'
            ) {
                return Promise.resolve(
                    jsonResponse({
                        Client: RECEIVER_PREFERENCES_CLIENT,
                        CustomPrefs: {
                            [DEVICE_PROFILES_PREF_KEY]:
                                '{"living room tv":{"enableHdr":false,"tvTheme":"oled"},"bedroom tv":{"uiScale":"compact"}}',
                            tvTheme: 'nord'
                        },
                        Id: RECEIVER_PREFERENCES_ID
                    })
                );
            }

            if (
                url.includes('/DisplayPreferences/usersettings') &&
                init?.method === 'POST'
            ) {
                if (deferSave !== null) {
                    return deferSave.promise;
                }

                savedPayloads.push(readCustomPrefsFromBody(init.body));

                return Promise.resolve(new Response(null, { status: 204 }));
            }

            return Promise.resolve(new Response(null, { status: 404 }));
        });

        const app = mountSettingsApp({
            clientVersion: '4.4.0',
            doc: document,
            fetchFn: fetchMock
        });

        getTypedEl('#auth-mode-token', HTMLButtonElement).click();
        getTypedEl('#server-url', HTMLInputElement).value = 'https://jf.local';
        getTypedEl('#api-token', HTMLInputElement).value = 'tok-prof';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();

        const profileSelect = getTypedEl('#profile-select', HTMLSelectElement);
        const profileInput = getTypedEl(
            '#profile-name-input',
            HTMLInputElement
        );
        const addBtn = getTypedEl('#profile-add-btn', HTMLButtonElement);
        const deleteBtn = getTypedEl('#profile-delete-btn', HTMLButtonElement);

        expect(
            Array.from(profileSelect.options).map((opt) => opt.value)
        ).toStrictEqual(['', 'bedroom tv', 'living room tv']);
        expect(deleteBtn.disabled).toBe(true);

        deleteBtn.dispatchEvent(new Event('click'));
        expect(profileSelect.options).toHaveLength(3);

        profileInput.value = '   ';
        addBtn.click();
        expect(getEl('#status-banner').classList.contains('statusError')).toBe(
            true
        );

        profileInput.value = '__proto__';
        addBtn.click();
        expect(getEl('#status-banner').classList.contains('statusError')).toBe(
            true
        );

        profileSelect.value = 'living room tv';
        profileSelect.dispatchEvent(new Event('change'));
        expect(deleteBtn.disabled).toBe(false);
        expect(
            getTypedEl('#pref-tv-theme-oled', HTMLInputElement).checked
        ).toBe(true);
        expect(getTypedEl('#pref-enable-hdr', HTMLInputElement).checked).toBe(
            false
        );
        expect(getEl('#profile-scope-note').textContent).toContain(
            'living room tv'
        );

        profileInput.value = 'Living Room TV';
        addBtn.click();
        expect(getEl('#status-banner').textContent).toContain(
            'Already editing TV profile "living room tv"'
        );

        getTypedEl('#pref-max-bitrate', HTMLSelectElement).value = 'custom';
        getTypedEl('#pref-max-bitrate-custom', HTMLInputElement).value = '0';

        profileSelect.value = '';
        profileSelect.dispatchEvent(new Event('change'));
        expect(profileSelect.value).toBe('living room tv');

        profileInput.value = 'Bedroom TV';
        addBtn.click();
        expect(profileSelect.value).toBe('living room tv');

        profileInput.value = 'Kitchen Cast';
        addBtn.click();
        expect(profileSelect.value).toBe('living room tv');

        getTypedEl('#pref-max-bitrate', HTMLSelectElement).value = '';
        profileSelect.value = '';
        profileSelect.dispatchEvent(new Event('change'));
        expect(profileSelect.value).toBe('');
        expect(
            getTypedEl('#pref-tv-theme-nord', HTMLInputElement).checked
        ).toBe(true);

        profileInput.value = 'Bedroom TV';
        addBtn.click();
        expect(profileSelect.value).toBe('bedroom tv');
        expect(getTypedEl('#pref-ui-scale', HTMLSelectElement).value).toBe(
            'compact'
        );
        expect(getEl('#status-banner').textContent).toContain(
            'Switched to existing TV profile "bedroom tv"'
        );

        getTypedEl('#reset-defaults-button', HTMLButtonElement).click();
        expect(getTypedEl('#pref-ui-scale', HTMLSelectElement).value).toBe(
            'standard'
        );
        expect(getEl('#status-banner').textContent).toContain(
            'Reset "bedroom tv" to Global Defaults'
        );

        getTypedEl('#preferences-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();

        expect(profileSelect.value).toBe('');
        expect(savedPayloads[0]?.[DEVICE_PROFILES_PREF_KEY]).toBe(
            '{"living room tv":{"enableHdr":false,"tvTheme":"oled"}}'
        );

        profileInput.value = 'Office TV';
        addBtn.click();
        expect(profileSelect.value).toBe('office tv');
        getTypedEl('#pref-ui-scale', HTMLSelectElement).value = 'large';
        getTypedEl('#preferences-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();

        expect(savedPayloads[1]?.[DEVICE_PROFILES_PREF_KEY]).toBe(
            '{"living room tv":{"enableHdr":false,"tvTheme":"oled"},"office tv":{"uiScale":"large"}}'
        );

        deleteBtn.click();
        expect(profileSelect.value).toBe('');
        expect(getEl('#status-banner').textContent).toContain(
            'Removed TV profile "office tv"'
        );

        for (let i = 1; i < MAX_DEVICE_PROFILES; i += 1) {
            profileInput.value = `Extra TV ${i}`;
            addBtn.click();
        }

        profileInput.value = 'Overflow TV';
        addBtn.click();
        expect(getEl('#status-banner').textContent).toContain(
            `up to ${MAX_DEVICE_PROFILES} TV profiles`
        );

        deferSave = createDeferredResponse();
        getTypedEl('#preferences-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );

        profileInput.value = 'Blocked While Busy';
        addBtn.dispatchEvent(new Event('click'));
        deleteBtn.dispatchEvent(new Event('click'));

        const activeProfileBeforeBusy = profileSelect.value;

        profileSelect.value = '';
        profileSelect.dispatchEvent(new Event('change'));
        expect(profileSelect.value).toBe(activeProfileBeforeBusy);

        app.dispose();
        deferSave.resolve(new Response(null, { status: 204 }));
        await flushAsync();
    });

    test('runs opt-in Live TV Remote deck with exact receiver GeneralCommands, auto-reload on save, and pagehide logout', async () => {
        const commands: {
            body: Record<string, unknown>;
            url: string;
        }[] = [];
        const logoutCalls: { keepalive: boolean | undefined; url: string }[] =
            [];
        let sessionsList: unknown[] = [
            {
                ApplicationVersion: '4.4.0',
                Client: 'Chromecast',
                DeviceId: 'tv-living-1',
                DeviceName: 'Living Room TV',
                Id: 'sess-tv-1',
                NowPlayingItem: { Name: 'Pilot', SeriesName: 'Severance' },
                PlayState: { IsPaused: false },
                SupportsRemoteControl: true
            },
            {
                Client: 'Chromecast',
                DeviceId: 'tv-anon-2',
                Id: 'sess-tv-2',
                SupportsRemoteControl: true
            },
            {
                Client: 'Chromecast',
                DeviceId: 'tinkernorth-cast-settings',
                Id: 'sess-self-ignore',
                SupportsRemoteControl: true
            },
            {
                Client: 'Chromecast',
                DeviceId: 'tv-no-id',
                Id: '   ',
                SupportsRemoteControl: true
            },
            {
                Client: 'Chromecast',
                DeviceId: 'tv-undef-id',
                SupportsRemoteControl: true
            }
        ];
        let failSessions = false;
        let failCommandStatus: number | null = null;
        let deferCommand: ReturnType<typeof createDeferredResponse> | null =
            null;
        let deferRefresh: ReturnType<typeof createDeferredResponse> | null =
            null;

        const fetchMock = vi.fn<FetchFn>((url, init) => {
            if (url.endsWith('/Users/AuthenticateByName')) {
                return Promise.resolve(
                    jsonResponse({
                        AccessToken: 'live-pw-token',
                        User: { Id: 'u-live', Name: 'LiveUser' }
                    })
                );
            }

            if (url.endsWith('/Users/Me')) {
                return Promise.resolve(
                    jsonResponse({ Id: 'u-live-tok', Name: 'LiveTokenUser' })
                );
            }

            if (
                url.includes('/DisplayPreferences/usersettings') &&
                init?.method === 'GET'
            ) {
                return Promise.resolve(jsonResponse({ CustomPrefs: {} }));
            }

            if (
                url.includes('/DisplayPreferences/usersettings') &&
                init?.method === 'POST'
            ) {
                return Promise.resolve(new Response(null, { status: 204 }));
            }

            if (url.includes('/Sessions?activeWithinSeconds=960')) {
                if (deferRefresh !== null) {
                    return deferRefresh.promise;
                }

                if (failSessions) {
                    return Promise.resolve(new Response(null, { status: 500 }));
                }

                return Promise.resolve(jsonResponse(sessionsList));
            }

            if (url.includes('/Sessions/') && url.endsWith('/Command')) {
                if (deferCommand !== null) {
                    return deferCommand.promise;
                }

                if (failCommandStatus !== null) {
                    return Promise.resolve(
                        new Response(null, { status: failCommandStatus })
                    );
                }

                commands.push({
                    body: parseJsonRecord(init?.body),
                    url
                });

                return Promise.resolve(new Response(null, { status: 204 }));
            }

            if (url.endsWith('/Sessions/Logout')) {
                logoutCalls.push({
                    keepalive: init?.keepalive,
                    url
                });

                return Promise.resolve(new Response(null, { status: 204 }));
            }

            return Promise.resolve(new Response(null, { status: 404 }));
        });

        const app = mountSettingsApp({
            clientVersion: '4.4.0',
            doc: document,
            fetchFn: fetchMock
        });

        expect(
            getTypedEl('#live-remote-toggle', HTMLInputElement).checked
        ).toBe(false);
        expect(getEl('#live-remote-card').classList.contains('d-none')).toBe(
            true
        );

        getTypedEl('#remote-refresh-btn', HTMLButtonElement).dispatchEvent(
            new Event('click')
        );
        getTypedEl('#remote-preview-btn', HTMLButtonElement).dispatchEvent(
            new Event('click')
        );
        getTypedEl('#remote-stats-btn', HTMLButtonElement).dispatchEvent(
            new Event('click')
        );
        getTypedEl(
            '#remote-create-profile-btn',
            HTMLButtonElement
        ).dispatchEvent(new Event('click'));
        expect(commands).toHaveLength(0);

        getTypedEl('#live-remote-toggle', HTMLInputElement).checked = true;
        getTypedEl('#server-url', HTMLInputElement).value = 'https://jf.local';
        getTypedEl('#username', HTMLInputElement).value = 'liveuser';
        getTypedEl('#password', HTMLInputElement).value = 'secret';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();

        expect(window.localStorage.getItem('live-pw-token')).toBeNull();
        expect(window.sessionStorage.length).toBe(0);
        expect(getTypedEl('#password', HTMLInputElement).value).toBe('');
        expect(
            getTypedEl('#live-remote-toggle', HTMLInputElement).disabled
        ).toBe(true);
        expect(getEl('#live-remote-card').classList.contains('d-none')).toBe(
            false
        );

        const sessionSelect = getTypedEl(
            '#remote-session-select',
            HTMLSelectElement
        );

        expect(
            Array.from(sessionSelect.options).map((opt) => opt.value)
        ).toStrictEqual(['sess-tv-1', 'sess-tv-2']);
        expect(getEl('#remote-session-info').textContent).toBe(
            'Living Room TV · v4.4.0 · Playing: Severance — Pilot'
        );

        getTypedEl('#remote-create-profile-btn', HTMLButtonElement).click();
        expect(getTypedEl('#profile-select', HTMLSelectElement).value).toBe(
            'living room tv'
        );

        getTypedEl('#pref-tv-theme-oled', HTMLInputElement).checked = true;
        getTypedEl('#pref-tv-theme-nord', HTMLInputElement).checked = false;
        getTypedEl('#remote-preview-btn', HTMLButtonElement).click();
        await flushAsync();

        expect(commands[0]?.url).toBe(
            'https://jf.local/Sessions/sess-tv-1/Command'
        );
        expect(commands[0]?.body['Name']).toBe('SendString');

        const firstCommandBody = commands[0]?.body;

        expect(firstCommandBody).toBeDefined();

        const previewArgs =
            firstCommandBody !== undefined
                ? readRecordField(firstCommandBody, 'Arguments')
                : {};
        const previewEnvelope = parseJsonRecord(previewArgs['String']);

        expect(previewEnvelope['tinkernorth']).toBe('PreviewPreferences');
        expect(readRecordField(previewEnvelope, 'patch')['tvTheme']).toBe(
            'oled'
        );

        getTypedEl('#pref-max-bitrate', HTMLSelectElement).value = 'custom';
        getTypedEl('#pref-max-bitrate-custom', HTMLInputElement).value = '-1';
        getTypedEl('#remote-preview-btn', HTMLButtonElement).click();
        expect(getEl('#status-banner').textContent).toContain(
            'positive custom bitrate cap'
        );
        getTypedEl('#pref-max-bitrate', HTMLSelectElement).value = '';

        getTypedEl('#remote-stats-btn', HTMLButtonElement).click();
        await flushAsync();
        expect(commands[1]?.body).toStrictEqual({
            Arguments: {},
            Name: 'ToggleStats'
        });

        getTypedEl('#remote-reload-btn', HTMLButtonElement).click();
        await flushAsync();
        expect(commands[2]?.body).toStrictEqual({
            Arguments: { String: '{"tinkernorth":"ReloadPreferences"}' },
            Name: 'SendString'
        });

        const sleepSelect = getTypedEl(
            '#remote-sleep-select',
            HTMLSelectElement
        );

        sleepSelect.value = '15';
        getTypedEl('#remote-sleep-apply-btn', HTMLButtonElement).click();
        await flushAsync();
        expect(commands[3]?.body).toStrictEqual({
            Arguments: {
                String: '{"minutes":15,"mode":"minutes","tinkernorth":"SetSleepTimer"}'
            },
            Name: 'SendString'
        });
        expect(getEl('#status-banner').textContent).toContain('15-minute');

        sleepSelect.value = 'end_of_item';
        getTypedEl('#remote-sleep-apply-btn', HTMLButtonElement).click();
        await flushAsync();
        expect(commands[4]?.body).toStrictEqual({
            Arguments: {
                String: '{"mode":"end_of_item","tinkernorth":"SetSleepTimer"}'
            },
            Name: 'SendString'
        });
        expect(getEl('#status-banner').textContent).toContain('End of Item');

        sleepSelect.value = 'off';
        getTypedEl('#remote-sleep-apply-btn', HTMLButtonElement).click();
        await flushAsync();
        expect(commands[5]?.body).toStrictEqual({
            Arguments: {
                String: '{"mode":"off","tinkernorth":"SetSleepTimer"}'
            },
            Name: 'SendString'
        });
        expect(getEl('#status-banner').textContent).toContain(
            'Cancelled sleep timer'
        );

        getTypedEl('#preferences-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();
        expect(app.getState().connected).toBe(true);
        expect(logoutCalls).toHaveLength(0);
        expect(commands[6]?.body).toStrictEqual({
            Arguments: { String: '{"tinkernorth":"ReloadPreferences"}' },
            Name: 'SendString'
        });
        expect(getEl('#status-banner').textContent).toContain(
            'pushed live to Living Room TV'
        );

        failCommandStatus = 500;
        getTypedEl('#preferences-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();
        expect(getEl('#status-banner').textContent).toContain(
            'could not push live reload to TV'
        );

        getTypedEl('#remote-stats-btn', HTMLButtonElement).click();
        await flushAsync();
        expect(getEl('#status-banner').textContent).toBe(
            'Jellyfin server returned HTTP 500.'
        );
        failCommandStatus = null;

        sessionSelect.value = 'sess-tv-2';
        sessionSelect.dispatchEvent(new Event('change'));
        expect(getEl('#remote-session-info').textContent).toBe(
            'Chromecast · Idle / Ready'
        );
        expect(
            getTypedEl('#remote-create-profile-btn', HTMLButtonElement).disabled
        ).toBe(true);

        getTypedEl('#remote-refresh-btn', HTMLButtonElement).click();
        await flushAsync();
        expect(sessionSelect.value).toBe('sess-tv-2');
        expect(getEl('#status-banner').textContent).toBe(
            'Found 2 active Chromecast TVs.'
        );

        sessionsList = [sessionsList[0]];
        getTypedEl('#remote-refresh-btn', HTMLButtonElement).click();
        await flushAsync();
        expect(sessionSelect.value).toBe('sess-tv-1');
        expect(getEl('#status-banner').textContent).toBe(
            'Found 1 active Chromecast TV.'
        );

        sessionsList = [];
        getTypedEl('#remote-refresh-btn', HTMLButtonElement).click();
        await flushAsync();
        expect(sessionSelect.disabled).toBe(true);
        expect(getEl('#status-banner').textContent).toBe(
            'No active Chromecast TVs found right now.'
        );

        getTypedEl('#preferences-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();
        expect(getEl('#status-banner').textContent).toBe(
            'Preferences saved to Jellyfin.'
        );

        failSessions = true;
        getTypedEl('#remote-refresh-btn', HTMLButtonElement).click();
        await flushAsync();
        expect(getEl('#status-banner').textContent).toBe(
            'Jellyfin server returned HTTP 500.'
        );

        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();
        expect(getEl('#remote-session-info').textContent).toContain(
            'Unable to query active Chromecast sessions'
        );
        expect(logoutCalls).toHaveLength(1);
        failSessions = false;

        getTypedEl('#remote-disconnect-btn', HTMLButtonElement).click();
        await flushAsync();
        expect(app.getState().connected).toBe(false);
        expect(
            getTypedEl('#live-remote-toggle', HTMLInputElement).disabled
        ).toBe(false);
        expect(getEl('#live-remote-card').classList.contains('d-none')).toBe(
            true
        );
        expect(logoutCalls).toHaveLength(2);

        window.dispatchEvent(new Event('pagehide'));
        await flushAsync();
        expect(logoutCalls).toHaveLength(2);

        sessionsList = [
            {
                ApplicationVersion: '4.4.0',
                Client: 'Chromecast',
                DeviceId: 'tv-living-1',
                DeviceName: 'Living Room TV',
                Id: 'sess-tv-1',
                SupportsRemoteControl: true
            }
        ];
        getTypedEl('#password', HTMLInputElement).value = 'secret';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();
        expect(getTypedEl('#password', HTMLInputElement).value).toBe('');
        expect(
            getTypedEl('#live-remote-toggle', HTMLInputElement).disabled
        ).toBe(true);
        window.dispatchEvent(new Event('pagehide'));
        await flushAsync();
        expect(logoutCalls).toHaveLength(3);
        expect(logoutCalls[2]?.keepalive).toBe(true);
        expect(app.getState().connected).toBe(false);
        expect(getEl('#preferences-section').classList.contains('d-none')).toBe(
            true
        );
        expect(getEl('#live-remote-card').classList.contains('d-none')).toBe(
            true
        );
        expect(getEl('#connection-summary').textContent).toBe('');
        expect(getEl('#status-banner').classList.contains('d-none')).toBe(true);
        expect(
            getTypedEl('#live-remote-toggle', HTMLInputElement).disabled
        ).toBe(false);

        getTypedEl('#auth-mode-token', HTMLButtonElement).click();
        getTypedEl('#api-token', HTMLInputElement).value = 'tok-live-keep';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();
        expect(
            getTypedEl('#live-remote-toggle', HTMLInputElement).disabled
        ).toBe(true);
        window.dispatchEvent(new Event('pagehide'));
        await flushAsync();
        expect(logoutCalls).toHaveLength(3);
        expect(app.getState().connected).toBe(false);
        expect(getEl('#preferences-section').classList.contains('d-none')).toBe(
            true
        );
        expect(
            getTypedEl('#live-remote-toggle', HTMLInputElement).disabled
        ).toBe(false);

        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();

        deferRefresh = createDeferredResponse();
        getTypedEl('#remote-refresh-btn', HTMLButtonElement).click();
        app.dispose();
        deferRefresh.resolve(jsonResponse(sessionsList));
        await flushAsync();
        deferRefresh = null;

        mountSettingsDom();

        const appCmdDispose = mountSettingsApp({
            clientVersion: '4.4.0',
            doc: document,
            fetchFn: fetchMock
        });

        getTypedEl('#auth-mode-token', HTMLButtonElement).click();
        getTypedEl('#live-remote-toggle', HTMLInputElement).checked = true;
        getTypedEl('#server-url', HTMLInputElement).value = 'https://jf.local';
        getTypedEl('#api-token', HTMLInputElement).value = 'tok-dispose-cmd';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();

        deferCommand = createDeferredResponse();
        getTypedEl('#remote-stats-btn', HTMLButtonElement).click();
        appCmdDispose.dispose();
        deferCommand.resolve(new Response(null, { status: 204 }));
        await flushAsync();
        deferCommand = null;

        mountSettingsDom();

        const appSavePushDispose = mountSettingsApp({
            clientVersion: '4.4.0',
            doc: document,
            fetchFn: fetchMock
        });

        getTypedEl('#auth-mode-token', HTMLButtonElement).click();
        getTypedEl('#live-remote-toggle', HTMLInputElement).checked = true;
        getTypedEl('#server-url', HTMLInputElement).value = 'https://jf.local';
        getTypedEl('#api-token', HTMLInputElement).value = 'tok-dispose-push';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();

        deferCommand = createDeferredResponse();
        getTypedEl('#preferences-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();
        appSavePushDispose.dispose();
        deferCommand.resolve(new Response(null, { status: 204 }));
        await flushAsync();
        deferCommand = null;

        mountSettingsDom();

        const defaultViewSpy = vi
            .spyOn(document, 'defaultView', 'get')
            .mockReturnValue(null);
        const appDetachedLive = mountSettingsApp({
            clientVersion: '4.4.0',
            doc: document,
            fetchFn: fetchMock
        });

        getTypedEl('#auth-mode-token', HTMLButtonElement).click();
        getTypedEl('#live-remote-toggle', HTMLInputElement).checked = true;
        getTypedEl('#server-url', HTMLInputElement).value = 'https://jf.local';
        getTypedEl('#api-token', HTMLInputElement).value = 'tok-detached-live';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();
        expect(appDetachedLive.getState().connected).toBe(true);
        appDetachedLive.dispose();
        defaultViewSpy.mockRestore();
    });

    test('logs out owned sessions on pagehide even with Live Remote OFF, resets UI for bfcache restore, clears password on auth, and locks Live Remote toggle while connected', async () => {
        const logoutCalls: {
            auth: string;
            keepalive: boolean | undefined;
        }[] = [];
        let failAuth = false;

        const fetchMock = vi.fn<FetchFn>((url, init) => {
            if (url.endsWith('/Users/AuthenticateByName')) {
                if (failAuth) {
                    return Promise.resolve(new Response(null, { status: 401 }));
                }

                return Promise.resolve(
                    jsonResponse({
                        AccessToken: 'pw-default-session-tok',
                        User: {
                            Id: 'u-pw-def',
                            Name: 'DefaultPwUser',
                            Policy: { IsAdministrator: true }
                        }
                    })
                );
            }

            if (url.endsWith('/QuickConnect/Enabled')) {
                return Promise.resolve(jsonResponse(true));
            }

            if (url.endsWith('/QuickConnect/Initiate')) {
                return Promise.resolve(
                    jsonResponse({ Code: '654321', Secret: 'qc-pagehide-sec' })
                );
            }

            if (url.includes('/QuickConnect/Connect?secret=qc-pagehide-sec')) {
                return Promise.resolve(jsonResponse({ Authenticated: true }));
            }

            if (url.endsWith('/Users/AuthenticateWithQuickConnect')) {
                return Promise.resolve(
                    jsonResponse({
                        AccessToken: 'qc-default-session-tok',
                        User: { Id: 'u-qc-def', Name: 'DefaultQcUser' }
                    })
                );
            }

            if (url.endsWith('/System/Configuration')) {
                return Promise.resolve(
                    jsonResponse({ CastReceiverApplications: [] })
                );
            }

            if (url.includes('/DisplayPreferences/usersettings')) {
                return Promise.resolve(jsonResponse({ CustomPrefs: {} }));
            }

            if (url.endsWith('/Sessions/Logout')) {
                logoutCalls.push({
                    auth: readAuthHeader(init?.headers),
                    keepalive: init?.keepalive
                });

                return Promise.resolve(new Response(null, { status: 204 }));
            }

            return Promise.resolve(new Response(null, { status: 404 }));
        });

        const app = mountSettingsApp({
            clientVersion: '4.4.0',
            doc: document,
            fetchFn: fetchMock,
            pollIntervalMs: 1
        });
        const liveRemoteToggle = getTypedEl(
            '#live-remote-toggle',
            HTMLInputElement
        );
        const passwordInput = getTypedEl('#password', HTMLInputElement);

        expect(liveRemoteToggle.checked).toBe(false);
        expect(liveRemoteToggle.disabled).toBe(false);

        failAuth = true;
        getTypedEl('#server-url', HTMLInputElement).value = 'https://jf.local';
        getTypedEl('#username', HTMLInputElement).value = 'defaultpw';
        passwordInput.value = 'typo-password';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();
        expect(app.getState().connected).toBe(false);
        expect(passwordInput.value).toBe('typo-password');
        expect(liveRemoteToggle.disabled).toBe(false);

        failAuth = false;
        passwordInput.value = 'real-secret';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();

        expect(app.getState().connected).toBe(true);
        expect(passwordInput.value).toBe('');
        expect(liveRemoteToggle.disabled).toBe(true);
        expect(getEl('#preferences-section').classList.contains('d-none')).toBe(
            false
        );
        expect(
            getEl('#server-setup-section').classList.contains('d-none')
        ).toBe(false);
        expect(getEl('#live-remote-card').classList.contains('d-none')).toBe(
            true
        );

        window.dispatchEvent(new Event('pagehide'));
        await flushAsync();

        expect(logoutCalls).toHaveLength(1);
        expect(logoutCalls[0]?.keepalive).toBe(true);
        expect(logoutCalls[0]?.auth).toContain(
            'Token="pw-default-session-tok"'
        );
        expect(app.getState().connected).toBe(false);
        expect(liveRemoteToggle.disabled).toBe(false);
        expect(getEl('#preferences-section').classList.contains('d-none')).toBe(
            true
        );
        expect(
            getEl('#server-setup-section').classList.contains('d-none')
        ).toBe(true);
        expect(getEl('#connection-summary').textContent).toBe('');
        expect(getEl('#status-banner').classList.contains('d-none')).toBe(true);

        window.dispatchEvent(new Event('pagehide'));
        await flushAsync();
        expect(logoutCalls).toHaveLength(1);

        passwordInput.value = 'leftover-pw';
        getTypedEl('#auth-mode-quickconnect', HTMLButtonElement).click();
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );

        await vi.waitFor(() => {
            expect(app.getState().connected).toBe(true);
        });

        expect(passwordInput.value).toBe('');
        expect(liveRemoteToggle.disabled).toBe(true);
        expect(getEl('#preferences-section').classList.contains('d-none')).toBe(
            false
        );

        window.dispatchEvent(new Event('pagehide'));
        await flushAsync();

        expect(logoutCalls).toHaveLength(2);
        expect(logoutCalls[1]?.keepalive).toBe(true);
        expect(logoutCalls[1]?.auth).toContain(
            'Token="qc-default-session-tok"'
        );
        expect(app.getState().connected).toBe(false);
        expect(liveRemoteToggle.disabled).toBe(false);
        expect(getEl('#preferences-section').classList.contains('d-none')).toBe(
            true
        );
        app.dispose();
    });

    test('scopes Live TV Remote sessions to active userId and runs transport, track pickers, subtitle sync offset, and revert preview', async () => {
        const sessionUrls: string[] = [];
        const playstateUrls: string[] = [];
        const commandCalls: {
            body: Record<string, unknown>;
            url: string;
        }[] = [];
        const savedPrefPayloads: Record<string, string>[] = [];
        let failPlaystate = false;
        let failCommand = false;
        let deferPlaystate: ReturnType<typeof createDeferredResponse> | null =
            null;
        let deferCommand: ReturnType<typeof createDeferredResponse> | null =
            null;

        const richSessions = [
            {
                ApplicationVersion: '4.5.0',
                Client: 'Chromecast',
                DeviceId: 'tv-living-1',
                DeviceName: 'Living Room TV',
                Id: 'sess-tv-1',
                NowPlayingItem: {
                    MediaStreams: [
                        {
                            DisplayTitle: 'English 5.1',
                            Index: 1,
                            IsDefault: true,
                            Language: 'eng',
                            Type: 'Audio'
                        },
                        {
                            DisplayTitle: 'German Stereo',
                            Index: 2,
                            IsDefault: false,
                            Language: 'ger',
                            Type: 'Audio'
                        },
                        {
                            DisplayTitle: 'English SDH',
                            Index: 3,
                            IsDefault: false,
                            Language: 'eng',
                            Type: 'Subtitle'
                        },
                        {
                            DisplayTitle: 'Deutsch',
                            Index: 4,
                            IsDefault: false,
                            Language: 'ger',
                            Type: 'Subtitle'
                        }
                    ],
                    Name: 'Pilot',
                    RunTimeTicks: 700_000_000,
                    SeriesName: 'Severance'
                },
                PlayState: {
                    AudioStreamIndex: 1,
                    IsPaused: false,
                    PlayMethod: 'DirectPlay',
                    PositionTicks: 500_000_000,
                    SubtitleStreamIndex: 3
                },
                SupportsRemoteControl: true
            },
            {
                ApplicationVersion: '4.5.0',
                Client: 'Chromecast',
                DeviceId: 'tv-bed-2',
                DeviceName: 'Bedroom TV',
                Id: 'sess-tv-2',
                NowPlayingItem: {
                    MediaStreams: [
                        {
                            DisplayTitle: 'Japanese 2.0',
                            Index: 5,
                            IsDefault: false,
                            Language: 'jpn',
                            Type: 'Audio'
                        },
                        {
                            DisplayTitle: 'French 5.1',
                            Index: 6,
                            IsDefault: true,
                            Language: 'fre',
                            Type: 'Audio'
                        }
                    ],
                    Name: 'Episode 2'
                },
                PlayState: {
                    AudioStreamIndex: null,
                    IsPaused: true,
                    PositionTicks: 100_000_000,
                    SubtitleStreamIndex: -1
                },
                SupportsRemoteControl: true
            },
            {
                ApplicationVersion: '4.5.0',
                Client: 'Chromecast',
                DeviceId: 'tv-office-3',
                DeviceName: 'Office TV',
                Id: 'sess-tv-3',
                NowPlayingItem: {
                    MediaStreams: [
                        {
                            DisplayTitle: 'Spanish Stereo',
                            Index: 8,
                            IsDefault: false,
                            Language: 'spa',
                            Type: 'Audio'
                        }
                    ],
                    Name: 'Episode 3'
                },
                PlayState: {
                    AudioStreamIndex: 99,
                    IsPaused: false
                },
                SupportsRemoteControl: true
            },
            {
                Client: 'Chromecast',
                DeviceId: 'tv-idle-4',
                DeviceName: 'Idle TV',
                Id: 'sess-tv-4',
                SupportsRemoteControl: true
            }
        ];

        const fetchMock = vi.fn<FetchFn>((url, init) => {
            if (url.endsWith('/Users/Me')) {
                return Promise.resolve(
                    jsonResponse({ Id: 'user/multi-1', Name: 'MultiUser' })
                );
            }

            if (
                url.includes('/DisplayPreferences/usersettings') &&
                init?.method === 'GET'
            ) {
                return Promise.resolve(
                    jsonResponse({
                        Client: RECEIVER_PREFERENCES_CLIENT,
                        CustomPrefs: {
                            customAccentHex: '#00A4DC',
                            [DEVICE_PROFILES_PREF_KEY]:
                                '{"living room tv":{"customAccentHex":"#A3BE8C","showAmbientDate":true,"tvTheme":"oled"}}',
                            showAmbientDate: 'false',
                            tvTheme: 'nord'
                        },
                        Id: RECEIVER_PREFERENCES_ID
                    })
                );
            }

            if (
                url.includes('/DisplayPreferences/usersettings') &&
                init?.method === 'POST'
            ) {
                savedPrefPayloads.push(readCustomPrefsFromBody(init.body));

                return Promise.resolve(new Response(null, { status: 204 }));
            }

            if (url.includes('/Sessions?activeWithinSeconds=960')) {
                sessionUrls.push(url);

                return Promise.resolve(jsonResponse(richSessions));
            }

            if (url.includes('/Sessions/') && url.includes('/Playing/')) {
                if (deferPlaystate !== null) {
                    return deferPlaystate.promise;
                }

                if (failPlaystate) {
                    return Promise.resolve(new Response(null, { status: 500 }));
                }

                playstateUrls.push(url);

                return Promise.resolve(new Response(null, { status: 204 }));
            }

            if (url.includes('/Sessions/') && url.endsWith('/Command')) {
                if (deferCommand !== null) {
                    return deferCommand.promise;
                }

                if (failCommand) {
                    return Promise.resolve(new Response(null, { status: 500 }));
                }

                commandCalls.push({
                    body: parseJsonRecord(init?.body),
                    url
                });

                return Promise.resolve(new Response(null, { status: 204 }));
            }

            return Promise.resolve(new Response(null, { status: 404 }));
        });

        const app = mountSettingsApp({
            clientVersion: '4.5.0',
            doc: document,
            fetchFn: fetchMock
        });

        // Disconnected guards: synthetic events do not fire network requests
        getTypedEl('#remote-prev-btn', HTMLButtonElement).dispatchEvent(
            new Event('click')
        );
        getTypedEl('#remote-back-btn', HTMLButtonElement).dispatchEvent(
            new Event('click')
        );
        getTypedEl('#remote-fwd-btn', HTMLButtonElement).dispatchEvent(
            new Event('click')
        );
        getTypedEl(
            '#remote-revert-preview-btn',
            HTMLButtonElement
        ).dispatchEvent(new Event('click'));
        getTypedEl('#remote-audio-select', HTMLSelectElement).dispatchEvent(
            new Event('change')
        );
        getTypedEl('#remote-subtitle-select', HTMLSelectElement).dispatchEvent(
            new Event('change')
        );
        expect(playstateUrls).toHaveLength(0);
        expect(commandCalls).toHaveLength(0);

        getTypedEl('#auth-mode-token', HTMLButtonElement).click();
        getTypedEl('#live-remote-toggle', HTMLInputElement).checked = true;
        getTypedEl('#server-url', HTMLInputElement).value = 'https://jf.local';
        getTypedEl('#api-token', HTMLInputElement).value = 'tok-multi';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();

        // Multi-user scoping on initial connect (primary controllableByUserId + user-scoped read-only fallback)
        expect(sessionUrls).toStrictEqual([
            'https://jf.local/Sessions?activeWithinSeconds=960&controllableByUserId=user%2Fmulti-1',
            'https://jf.local/Sessions?activeWithinSeconds=960'
        ]);

        // Manual refresh also passes activeSession.userId + user-scoped fallback
        getTypedEl('#remote-refresh-btn', HTMLButtonElement).click();
        await flushAsync();
        expect(sessionUrls).toStrictEqual([
            'https://jf.local/Sessions?activeWithinSeconds=960&controllableByUserId=user%2Fmulti-1',
            'https://jf.local/Sessions?activeWithinSeconds=960',
            'https://jf.local/Sessions?activeWithinSeconds=960&controllableByUserId=user%2Fmulti-1',
            'https://jf.local/Sessions?activeWithinSeconds=960'
        ]);

        const sessionSelect = getTypedEl(
            '#remote-session-select',
            HTMLSelectElement
        );
        const audioSelect = getTypedEl(
            '#remote-audio-select',
            HTMLSelectElement
        );
        const subtitleSelect = getTypedEl(
            '#remote-subtitle-select',
            HTMLSelectElement
        );

        expect(audioSelect.disabled).toBe(false);
        expect(subtitleSelect.disabled).toBe(false);
        expect(audioSelect.value).toBe('1');
        expect(subtitleSelect.value).toBe('3');
        expect(
            Array.from(subtitleSelect.options).map((opt) => opt.value)
        ).toStrictEqual(['-1', '3', '4']);

        // Transport commands: PreviousTrack, relative Rewind (-30s), PlayPause, Stop, relative FastForward (+30s), NextTrack
        getTypedEl('#remote-prev-btn', HTMLButtonElement).click();
        await flushAsync();
        expect(playstateUrls[0]).toBe(
            'https://jf.local/Sessions/sess-tv-1/Playing/PreviousTrack'
        );

        getTypedEl('#remote-back-btn', HTMLButtonElement).click();
        await flushAsync();
        expect(playstateUrls[1]).toBe(
            'https://jf.local/Sessions/sess-tv-1/Playing/Rewind'
        );
        expect(getEl('#status-banner').textContent).toBe(
            'Rewound 30s on Living Room TV.'
        );

        getTypedEl('#remote-fwd-btn', HTMLButtonElement).click();
        await flushAsync();
        expect(playstateUrls[2]).toBe(
            'https://jf.local/Sessions/sess-tv-1/Playing/FastForward'
        );
        expect(getEl('#status-banner').textContent).toBe(
            'Fast-forwarded 30s on Living Room TV.'
        );

        getTypedEl('#remote-play-pause-btn', HTMLButtonElement).click();
        await flushAsync();
        expect(playstateUrls[3]).toBe(
            'https://jf.local/Sessions/sess-tv-1/Playing/PlayPause'
        );

        getTypedEl('#remote-stop-btn', HTMLButtonElement).click();
        await flushAsync();
        expect(playstateUrls[4]).toBe(
            'https://jf.local/Sessions/sess-tv-1/Playing/Stop'
        );

        getTypedEl('#remote-next-btn', HTMLButtonElement).click();
        await flushAsync();
        expect(playstateUrls[5]).toBe(
            'https://jf.local/Sessions/sess-tv-1/Playing/NextTrack'
        );

        // Playstate failure surfaces HTTP error
        failPlaystate = true;
        getTypedEl('#remote-play-pause-btn', HTMLButtonElement).click();
        await flushAsync();
        expect(getEl('#status-banner').textContent).toBe(
            'Jellyfin server returned HTTP 500.'
        );
        failPlaystate = false;

        // Audio & Subtitle track pickers
        audioSelect.value = '2';
        audioSelect.dispatchEvent(new Event('change'));
        await flushAsync();
        expect(commandCalls[0]?.body).toStrictEqual({
            Arguments: { Index: '2' },
            Name: 'SetAudioStreamIndex'
        });
        expect(audioSelect.value).toBe('2');

        subtitleSelect.value = '4';
        subtitleSelect.dispatchEvent(new Event('change'));
        await flushAsync();
        expect(commandCalls[1]?.body).toStrictEqual({
            Arguments: { Index: '4' },
            Name: 'SetSubtitleStreamIndex'
        });
        expect(subtitleSelect.value).toBe('4');

        subtitleSelect.value = '-1';
        subtitleSelect.dispatchEvent(new Event('change'));
        await flushAsync();
        expect(commandCalls[2]?.body).toStrictEqual({
            Arguments: { Index: '-1' },
            Name: 'SetSubtitleStreamIndex'
        });
        expect(getEl('#status-banner').textContent).toContain(
            'Disabled subtitles on Living Room TV'
        );

        // Invalid synthetic value resets picker without network call
        const commandCountBeforeInvalid = commandCalls.length;
        const badOption = document.createElement('option');

        badOption.value = '-2';
        badOption.textContent = 'Invalid';
        subtitleSelect.appendChild(badOption);
        subtitleSelect.value = '-2';
        subtitleSelect.dispatchEvent(new Event('change'));
        expect(commandCalls).toHaveLength(commandCountBeforeInvalid);
        expect(subtitleSelect.value).toBe('-1');

        // Track switch failure reverts picker back to last confirmed index
        failCommand = true;
        audioSelect.value = '1';
        audioSelect.dispatchEvent(new Event('change'));
        await flushAsync();
        expect(audioSelect.value).toBe('2');
        expect(getEl('#status-banner').textContent).toBe(
            'Jellyfin server returned HTTP 500.'
        );
        failCommand = false;

        // Live Subtitle Sync Offset buttons
        getTypedEl('#remote-sub-offset-back-btn', HTMLButtonElement).click();
        await flushAsync();
        expect(commandCalls[3]?.body).toStrictEqual({
            Arguments: {
                String: '{"deltaMs":-500,"tinkernorth":"SetSubtitleOffset"}'
            },
            Name: 'SendString'
        });

        getTypedEl('#remote-sub-offset-reset-btn', HTMLButtonElement).click();
        await flushAsync();
        expect(commandCalls[4]?.body).toStrictEqual({
            Arguments: {
                String: '{"offsetMs":0,"tinkernorth":"SetSubtitleOffset"}'
            },
            Name: 'SendString'
        });

        getTypedEl('#remote-sub-offset-fwd-btn', HTMLButtonElement).click();
        await flushAsync();
        expect(commandCalls[5]?.body).toStrictEqual({
            Arguments: {
                String: '{"deltaMs":500,"tinkernorth":"SetSubtitleOffset"}'
            },
            Name: 'SendString'
        });

        // Failed Revert Preview must preserve unsaved local edits
        getTypedEl('#pref-tv-theme-cinema', HTMLInputElement).checked = true;
        getTypedEl('#pref-tv-theme-nord', HTMLInputElement).checked = false;
        getTypedEl('#pref-custom-accent-hex', HTMLInputElement).value =
            '#BF616A';
        getTypedEl('#pref-show-ambient-date', HTMLInputElement).checked = true;

        failCommand = true;
        getTypedEl('#remote-revert-preview-btn', HTMLButtonElement).click();
        await flushAsync();
        expect(getEl('#status-banner').textContent).toBe(
            'Jellyfin server returned HTTP 500.'
        );
        expect(
            getTypedEl('#pref-tv-theme-cinema', HTMLInputElement).checked
        ).toBe(true);
        expect(
            getTypedEl('#pref-custom-accent-hex', HTMLInputElement).value
        ).toBe('#BF616A');
        expect(
            getTypedEl('#pref-show-ambient-date', HTMLInputElement).checked
        ).toBe(true);
        failCommand = false;

        // Successful Revert Preview on global profile re-hydrates form from last saved prefs AND sends ReloadPreferences
        getTypedEl('#remote-revert-preview-btn', HTMLButtonElement).click();
        await flushAsync();
        expect(
            getTypedEl('#pref-tv-theme-nord', HTMLInputElement).checked
        ).toBe(true);
        expect(
            getTypedEl('#pref-custom-accent-hex', HTMLInputElement).value
        ).toBe('#00A4DC');
        expect(
            getTypedEl('#pref-show-ambient-date', HTMLInputElement).checked
        ).toBe(false);
        expect(commandCalls[6]?.body).toStrictEqual({
            Arguments: { String: '{"tinkernorth":"ReloadPreferences"}' },
            Name: 'SendString'
        });

        // Dirty global draft -> switch to per-TV profile -> edit per-TV -> Revert Preview cleanly restores BOTH globalPrefs and deviceProfiles in memory
        getTypedEl('#pref-tv-theme-cinema', HTMLInputElement).checked = true;
        getTypedEl('#pref-tv-theme-nord', HTMLInputElement).checked = false;
        getTypedEl('#pref-show-ambient-date', HTMLInputElement).checked = true;

        const profileSelect = getTypedEl('#profile-select', HTMLSelectElement);

        profileSelect.value = 'living room tv';
        profileSelect.dispatchEvent(new Event('change'));
        expect(
            getTypedEl('#pref-tv-theme-oled', HTMLInputElement).checked
        ).toBe(true);
        expect(
            getTypedEl('#pref-custom-accent-hex', HTMLInputElement).value
        ).toBe('#A3BE8C');
        expect(
            getTypedEl('#pref-show-ambient-date', HTMLInputElement).checked
        ).toBe(true);

        getTypedEl('#pref-tv-theme-jellyfin', HTMLInputElement).checked = true;
        getTypedEl('#pref-tv-theme-oled', HTMLInputElement).checked = false;
        getTypedEl('#pref-custom-accent-clear', HTMLButtonElement).click();
        getTypedEl('#pref-show-ambient-date', HTMLInputElement).checked = false;

        getTypedEl('#remote-revert-preview-btn', HTMLButtonElement).click();
        await flushAsync();
        expect(
            getTypedEl('#pref-tv-theme-oled', HTMLInputElement).checked
        ).toBe(true);
        expect(
            getTypedEl('#pref-custom-accent-hex', HTMLInputElement).value
        ).toBe('#A3BE8C');
        expect(
            getTypedEl('#pref-show-ambient-date', HTMLInputElement).checked
        ).toBe(true);
        expect(commandCalls[7]?.body).toStrictEqual({
            Arguments: { String: '{"tinkernorth":"ReloadPreferences"}' },
            Name: 'SendString'
        });

        // Verify dirty global draft was discarded in memory and cannot leak into a subsequent Save
        profileSelect.value = '';
        profileSelect.dispatchEvent(new Event('change'));
        expect(
            getTypedEl('#pref-tv-theme-nord', HTMLInputElement).checked
        ).toBe(true);
        expect(
            getTypedEl('#pref-custom-accent-hex', HTMLInputElement).value
        ).toBe('#00A4DC');
        expect(
            getTypedEl('#pref-show-ambient-date', HTMLInputElement).checked
        ).toBe(false);

        getTypedEl('#preferences-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();
        expect(savedPrefPayloads).toHaveLength(1);
        expect(savedPrefPayloads[0]).toMatchObject({
            customAccentHex: '#00A4DC',
            [DEVICE_PROFILES_PREF_KEY]:
                '{"living room tv":{"customAccentHex":"#A3BE8C","showAmbientDate":true,"tvTheme":"oled"}}',
            showAmbientDate: 'false',
            tvTheme: 'nord'
        });

        // Revert Preview while editing an unsaved new TV profile discards the unsaved profile and falls back to Global Default
        getTypedEl('#profile-name-input', HTMLInputElement).value =
            'Bedroom TV';
        getTypedEl('#profile-add-btn', HTMLButtonElement).click();
        expect(profileSelect.value).toBe('bedroom tv');
        getTypedEl('#pref-tv-theme-cinema', HTMLInputElement).checked = true;
        getTypedEl('#pref-tv-theme-nord', HTMLInputElement).checked = false;

        getTypedEl('#remote-revert-preview-btn', HTMLButtonElement).click();
        await flushAsync();
        expect(profileSelect.value).toBe('');
        expect(
            Array.from(profileSelect.options).map((option) => option.value)
        ).toStrictEqual(['', 'living room tv']);
        expect(
            getTypedEl('#pref-tv-theme-nord', HTMLInputElement).checked
        ).toBe(true);

        // Switching sessions updates track pickers (IsDefault fallback, firstAudio fallback, empty tracks disabled)
        sessionSelect.value = 'sess-tv-2';
        sessionSelect.dispatchEvent(new Event('change'));
        expect(audioSelect.disabled).toBe(false);
        expect(audioSelect.value).toBe('6');
        expect(subtitleSelect.disabled).toBe(true);
        expect(subtitleSelect.value).toBe('-1');

        sessionSelect.value = 'sess-tv-3';
        sessionSelect.dispatchEvent(new Event('change'));
        expect(audioSelect.value).toBe('8');

        sessionSelect.value = 'sess-tv-4';
        sessionSelect.dispatchEvent(new Event('change'));
        expect(audioSelect.disabled).toBe(true);
        expect(audioSelect.value).toBe('');
        expect(subtitleSelect.disabled).toBe(true);

        // Busy guard while playstate command is in flight, plus disposal mid-flight
        sessionSelect.value = 'sess-tv-1';
        sessionSelect.dispatchEvent(new Event('change'));
        deferPlaystate = createDeferredResponse();
        getTypedEl('#remote-play-pause-btn', HTMLButtonElement).click();
        audioSelect.value = '1';
        audioSelect.dispatchEvent(new Event('change'));
        expect(audioSelect.value).toBe('2');
        app.dispose();
        deferPlaystate.resolve(new Response(null, { status: 204 }));
        await flushAsync();
        deferPlaystate = null;

        // Disposal mid-flight during track switch error does not touch DOM
        mountSettingsDom();

        const appTrackErrorDispose = mountSettingsApp({
            clientVersion: '4.5.0',
            doc: document,
            fetchFn: fetchMock
        });

        getTypedEl('#auth-mode-token', HTMLButtonElement).click();
        getTypedEl('#live-remote-toggle', HTMLInputElement).checked = true;
        getTypedEl('#server-url', HTMLInputElement).value = 'https://jf.local';
        getTypedEl('#api-token', HTMLInputElement).value = 'tok-multi-2';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();

        deferCommand = createDeferredResponse();

        const audioSelect2 = getTypedEl(
            '#remote-audio-select',
            HTMLSelectElement
        );

        audioSelect2.value = '2';
        audioSelect2.dispatchEvent(new Event('change'));
        appTrackErrorDispose.dispose();
        deferCommand.reject(new TypeError('network down'));
        await flushAsync();
        deferCommand = null;
    });

    test('wires custom accent swatches/picker/hex/clear and ambient date end-to-end with strict CSP compliance', async () => {
        const savedPayloads: Record<string, string>[] = [];
        const fetchMock = vi.fn<FetchFn>((url, init) => {
            if (url.endsWith('/Users/Me')) {
                return Promise.resolve(
                    jsonResponse({ Id: 'u-accent', Name: 'AccentUser' })
                );
            }

            if (
                url.includes('/DisplayPreferences/usersettings') &&
                init?.method === 'GET'
            ) {
                return Promise.resolve(
                    jsonResponse({
                        Client: RECEIVER_PREFERENCES_CLIENT,
                        CustomPrefs: {
                            customAccentHex: '#D08770',
                            showAmbientDate: 'true'
                        },
                        Id: RECEIVER_PREFERENCES_ID
                    })
                );
            }

            if (
                url.includes('/DisplayPreferences/usersettings') &&
                init?.method === 'POST'
            ) {
                savedPayloads.push(readCustomPrefsFromBody(init.body));

                return Promise.resolve(new Response(null, { status: 204 }));
            }

            return Promise.resolve(new Response(null, { status: 404 }));
        });

        const app = mountSettingsApp({
            clientVersion: '4.5.0',
            doc: document,
            fetchFn: fetchMock
        });

        // Verify all 6 curated accent presets + Theme Default swatch exist with zero inline styles
        const parsedDoc = new DOMParser().parseFromString(
            SETTINGS_HTML,
            'text/html'
        );
        const swatchButtons = Array.from(
            parsedDoc.querySelectorAll('.accentSwatchBtn')
        );

        expect(swatchButtons).toHaveLength(CURATED_ACCENT_PRESETS.length + 1);
        expect(swatchButtons[0]?.getAttribute('data-accent-hex')).toBe('');

        for (const preset of CURATED_ACCENT_PRESETS) {
            const btn = parsedDoc.querySelector(
                `.accentSwatchBtn[data-accent-swatch="${preset.id}"]`
            );

            expect(btn?.getAttribute('data-accent-hex')).toBe(preset.hex);
            expect(SETTINGS_CSS).toContain(
                `[data-accent-swatch='${preset.id}']`
            );
        }

        // Strict CSP, Safari CSS compatibility, & code hygiene checks across settings.html, settings.css, and all settings modules
        expect(parsedDoc.querySelectorAll('[style]')).toHaveLength(0);
        expect(SETTINGS_CSS).not.toContain('@media (width <=');
        expect(SETTINGS_CSS).toContain('@media (max-width: 720px)');
        expect(SETTINGS_CSS).toContain('@media (max-width: 640px)');
        expect(SETTINGS_CSS).toContain('@media (max-width: 540px)');
        expect(SETTINGS_CSS).toContain('@media (max-width: 380px)');

        for (const sourceText of SETTINGS_APP_SOURCES) {
            expect(sourceText).not.toMatch(/\.style\./);
            expect(sourceText).not.toContain('innerHTML');
            expect(sourceText).not.toContain('Object.hasOwn');
            expect(sourceText).not.toContain('.at(');
        }

        const picker = getTypedEl(
            '#pref-custom-accent-picker',
            HTMLInputElement
        );
        const hexInput = getTypedEl(
            '#pref-custom-accent-hex',
            HTMLInputElement
        );
        const clearBtn = getTypedEl(
            '#pref-custom-accent-clear',
            HTMLButtonElement
        );
        const dateToggle = getTypedEl(
            '#pref-show-ambient-date',
            HTMLInputElement
        );

        expect(hexInput.value).toBe('');
        expect(picker.value).toBe('#88c0d0');
        expect(dateToggle.checked).toBe(false);
        expect(
            getEl('#pref-accent-swatch-default').getAttribute('aria-pressed')
        ).toBe('true');

        getTypedEl('#auth-mode-token', HTMLButtonElement).click();
        getTypedEl('#server-url', HTMLInputElement).value = 'https://jf.local';
        getTypedEl('#api-token', HTMLInputElement).value = 'tok-accent';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();

        expect(hexInput.value).toBe('#D08770');
        expect(picker.value).toBe('#d08770');
        expect(dateToggle.checked).toBe(true);
        expect(
            getEl('#pref-accent-swatch-aurora-amber').getAttribute(
                'aria-pressed'
            )
        ).toBe('true');

        // Swatch click updates hex & picker
        getTypedEl(
            '#pref-accent-swatch-aurora-green',
            HTMLButtonElement
        ).click();
        expect(hexInput.value).toBe('#A3BE8C');
        expect(picker.value).toBe('#a3be8c');
        expect(
            getEl('#pref-accent-swatch-aurora-green').getAttribute(
                'aria-pressed'
            )
        ).toBe('true');

        // Color picker input syncs hex input and deactivates preset swatches for custom colors
        picker.value = '#ff5500';
        picker.dispatchEvent(new Event('input'));
        expect(hexInput.value).toBe('#FF5500');
        expect(
            getEl('#pref-accent-swatch-aurora-green').getAttribute(
                'aria-pressed'
            )
        ).toBe('false');

        // Hex input handles partial input, valid hex, blank input, and change normalization
        hexInput.value = '#12';
        hexInput.dispatchEvent(new Event('input'));
        expect(hexInput.value).toBe('#12');

        hexInput.value = '#b48ead';
        hexInput.dispatchEvent(new Event('input'));
        expect(picker.value).toBe('#b48ead');
        expect(
            getEl('#pref-accent-swatch-aurora-purple').getAttribute(
                'aria-pressed'
            )
        ).toBe('true');

        hexInput.value = '';
        hexInput.dispatchEvent(new Event('input'));
        expect(picker.value).toBe('#88c0d0');
        expect(
            getEl('#pref-accent-swatch-default').getAttribute('aria-pressed')
        ).toBe('true');

        hexInput.value = '#bf616a';
        hexInput.dispatchEvent(new Event('change'));
        expect(hexInput.value).toBe('#BF616A');
        expect(
            getEl('#pref-accent-swatch-aurora-rose').getAttribute(
                'aria-pressed'
            )
        ).toBe('true');

        // Save persists customAccentHex and showAmbientDate
        getTypedEl('#preferences-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();
        expect(savedPayloads[0]).toMatchObject({
            customAccentHex: '#BF616A',
            showAmbientDate: 'true'
        });

        // Clear button sets customAccentHex back to ''
        clearBtn.click();
        expect(hexInput.value).toBe('');
        expect(picker.value).toBe('#88c0d0');
        expect(
            getEl('#pref-accent-swatch-default').getAttribute('aria-pressed')
        ).toBe('true');

        // Reset to Defaults restores customAccentHex='' and showAmbientDate=false
        getTypedEl('#pref-accent-swatch-nord-frost', HTMLButtonElement).click();
        dateToggle.checked = true;
        getTypedEl('#reset-defaults-button', HTMLButtonElement).click();
        expect(hexInput.value).toBe('');
        expect(dateToggle.checked).toBe(false);

        app.dispose();
    });

    test('localizes settings.html across en/de/es/fr, persists locale to localStorage, resolves auto, and degrades cleanly without storage', () => {
        const app = mountSettingsApp({
            clientVersion: '4.5.0',
            doc: document
        });
        const localeSelect = getTypedEl(
            '#settings-locale-select',
            HTMLSelectElement
        );

        expect(localeSelect.value).toBe('auto');
        expect(document.documentElement.lang).toBe('en');
        expect(getEl('h1').textContent).toBe('Cast Receiver Settings');

        localeSelect.value = 'de';
        localeSelect.dispatchEvent(new Event('change'));
        expect(document.documentElement.lang).toBe('de');
        expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('de');
        expect(getEl('h1').textContent).toBe('Cast-Receiver-Einstellungen');
        expect(getEl('#connect-button').textContent).toBe(
            'Verbinden & Einstellungen laden'
        );
        expect(getEl('#save-button').textContent).toBe('In Jellyfin speichern');
        expect(getEl('#profile-scope-note').textContent).toContain(
            'globale Standardwerte'
        );
        expect(
            getTypedEl('#remote-subtitle-select', HTMLSelectElement).options[0]
                ?.textContent
        ).toBe('Aus');

        localeSelect.value = 'es';
        localeSelect.dispatchEvent(new Event('change'));
        expect(document.documentElement.lang).toBe('es');
        expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('es');
        expect(getEl('h1').textContent).toBe('Ajustes del receptor Cast');

        localeSelect.value = 'fr';
        localeSelect.dispatchEvent(new Event('change'));
        expect(document.documentElement.lang).toBe('fr');
        expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('fr');
        expect(getEl('h1').textContent).toBe('Réglages du récepteur Cast');

        app.dispose();

        // After dispose, changing localeSelect does nothing
        localeSelect.value = 'en';
        localeSelect.dispatchEvent(new Event('change'));
        expect(document.documentElement.lang).toBe('fr');

        // Restores stored locale on mount & resolves 'auto' via navigator.language
        mountSettingsDom();
        window.localStorage.setItem(LOCALE_STORAGE_KEY, 'de');

        const restoredDe = mountSettingsApp({
            clientVersion: '4.5.0',
            doc: document
        });

        expect(document.documentElement.lang).toBe('de');
        expect(
            getTypedEl('#settings-locale-select', HTMLSelectElement).value
        ).toBe('de');
        restoredDe.dispose();

        mountSettingsDom();
        window.localStorage.removeItem(LOCALE_STORAGE_KEY);

        const navLanguagesSpy = vi
            .spyOn(window.navigator, 'languages', 'get')
            .mockReturnValue(['ja-JP', 'fr-CA']);
        const autoFrApp = mountSettingsApp({
            clientVersion: '4.5.0',
            doc: document
        });

        expect(document.documentElement.lang).toBe('fr');
        expect(
            getTypedEl('#settings-locale-select', HTMLSelectElement).value
        ).toBe('auto');
        autoFrApp.dispose();

        // Falls back to navigator.language when navigator.languages is empty
        mountSettingsDom();
        navLanguagesSpy.mockReturnValue([]);

        const navLangSpy = vi
            .spyOn(window.navigator, 'language', 'get')
            .mockReturnValue('de-AT');
        const autoDeFallbackApp = mountSettingsApp({
            clientVersion: '4.5.0',
            doc: document
        });

        expect(document.documentElement.lang).toBe('de');
        autoDeFallbackApp.dispose();
        navLangSpy.mockRestore();
        navLanguagesSpy.mockRestore();

        // Degrades cleanly when localStorage throws SecurityError
        mountSettingsDom();

        const getItemSpy = vi
            .spyOn(window.localStorage, 'getItem')
            .mockImplementation(() => {
                throw new DOMException('Blocked', 'SecurityError');
            });
        const setItemSpy = vi
            .spyOn(window.localStorage, 'setItem')
            .mockImplementation(() => {
                throw new DOMException('Blocked', 'SecurityError');
            });
        const noStorageApp = mountSettingsApp({
            clientVersion: '4.5.0',
            doc: document
        });
        const noStorageSelect = getTypedEl(
            '#settings-locale-select',
            HTMLSelectElement
        );

        expect(document.documentElement.lang).toBe('en');
        noStorageSelect.value = 'es';
        noStorageSelect.dispatchEvent(new Event('change'));
        expect(document.documentElement.lang).toBe('es');
        noStorageApp.dispose();
        getItemSpy.mockRestore();
        setItemSpy.mockRestore();

        // Degrades cleanly when document.defaultView is null
        mountSettingsDom();

        const defaultViewSpy = vi
            .spyOn(document, 'defaultView', 'get')
            .mockReturnValue(null);
        const detachedApp = mountSettingsApp({
            clientVersion: '4.5.0',
            doc: document
        });
        const detachedSelect = getTypedEl(
            '#settings-locale-select',
            HTMLSelectElement
        );

        detachedSelect.value = 'de';
        detachedSelect.dispatchEvent(new Event('change'));
        expect(document.documentElement.lang).toBe('de');
        detachedApp.dispose();
        defaultViewSpy.mockRestore();
    });

    test('renders read-only Chromecast sessions with live status, disables WebSocket remote controls while keeping Save to Jellyfin active, localizes guidance, and re-enables on controllable TVs', async () => {
        const savedPayloads: Record<string, string>[] = [];
        const sessionCommands: {
            args: Readonly<Record<string, string>> | undefined;
            name: string;
            sessionId: string;
        }[] = [];
        const playstateCommands: {
            command: string;
            sessionId: string;
        }[] = [];

        const mixedSessions: readonly JellyfinSessionSummary[] = Object.freeze([
            Object.freeze({
                ApplicationVersion: '4.5.1',
                audioStreamIndex: 1,
                audioStreams: Object.freeze([
                    Object.freeze({
                        displayTitle: 'English 5.1',
                        index: 1,
                        isDefault: true,
                        language: 'eng'
                    }),
                    Object.freeze({
                        displayTitle: 'German Stereo',
                        index: 2,
                        isDefault: false,
                        language: 'ger'
                    })
                ]),
                Client: 'Chromecast',
                DeviceId: 'tv-ro-1',
                DeviceName: 'Living Room TV',
                Id: 'sess-ro-1',
                NowPlayingItem: Object.freeze({
                    Name: 'Pilot',
                    SeriesName: 'Severance'
                }),
                playMethod: 'Transcode',
                PlayState: Object.freeze({
                    AudioStreamIndex: 1,
                    IsPaused: false,
                    PlayMethod: 'Transcode',
                    SubtitleStreamIndex: 3
                }),
                subtitleStreamIndex: 3,
                subtitleStreams: Object.freeze([
                    Object.freeze({
                        displayTitle: 'English SDH',
                        index: 3,
                        isDefault: false,
                        language: 'eng'
                    }),
                    Object.freeze({
                        displayTitle: 'Deutsch',
                        index: 4,
                        isDefault: false,
                        language: 'ger'
                    })
                ]),
                SupportsRemoteControl: false,
                transcodeReasons: Object.freeze([
                    'ContainerNotSupported',
                    'AudioCodecNotSupported'
                ])
            }),
            Object.freeze({
                ApplicationVersion: '4.5.1',
                audioStreamIndex: 1,
                audioStreams: Object.freeze([
                    Object.freeze({
                        displayTitle: 'English Atmos',
                        index: 1,
                        isDefault: true,
                        language: 'eng'
                    })
                ]),
                Client: 'Chromecast',
                DeviceId: 'tv-ctrl-2',
                DeviceName: 'Bedroom TV',
                Id: 'sess-ctrl-2',
                NowPlayingItem: Object.freeze({
                    Name: 'Dune'
                }),
                playMethod: 'DirectPlay',
                PlayState: Object.freeze({
                    AudioStreamIndex: 1,
                    IsPaused: false,
                    PlayMethod: 'DirectPlay',
                    SubtitleStreamIndex: 2
                }),
                subtitleStreamIndex: 2,
                subtitleStreams: Object.freeze([
                    Object.freeze({
                        displayTitle: 'English',
                        index: 2,
                        isDefault: false,
                        language: 'eng'
                    })
                ]),
                SupportsRemoteControl: true,
                transcodeReasons: Object.freeze([])
            }),
            Object.freeze({
                Client: 'Chromecast',
                DeviceId: 'tv-null-3',
                DeviceName: 'Office TV',
                Id: 'sess-null-3',
                SupportsRemoteControl: null
            })
        ]);

        const fetchMock = vi.fn<FetchFn>((url, init) => {
            if (url.endsWith('/Users/Me')) {
                return Promise.resolve(
                    jsonResponse({ Id: 'u-ro-user', Name: 'ReadOnlyUser' })
                );
            }

            if (
                url.includes('/DisplayPreferences/usersettings') &&
                init?.method === 'GET'
            ) {
                return Promise.resolve(
                    jsonResponse({
                        Client: RECEIVER_PREFERENCES_CLIENT,
                        CustomPrefs: { showAmbientDate: 'false' },
                        Id: RECEIVER_PREFERENCES_ID
                    })
                );
            }

            if (
                url.includes('/DisplayPreferences/usersettings') &&
                init?.method === 'POST'
            ) {
                savedPayloads.push(readCustomPrefsFromBody(init.body));

                return Promise.resolve(new Response(null, { status: 204 }));
            }

            return Promise.resolve(new Response(null, { status: 404 }));
        });

        const createStubClient: typeof createJellyfinClient = (
            auth,
            fetchFnArg,
            nowMsArg,
            opts
        ): JellyfinClient => {
            const baseClient = createJellyfinClient(
                auth,
                fetchFnArg,
                nowMsArg,
                opts
            );

            return Object.freeze({
                ...baseClient,
                getActiveCastSessions: (): Promise<
                    readonly JellyfinSessionSummary[]
                > => Promise.resolve(mixedSessions),
                sendPlaystateCommand: (
                    sessionId: string,
                    command: JellyfinPlaystateCommand
                ): Promise<void> => {
                    playstateCommands.push({ command, sessionId });

                    return Promise.resolve();
                },
                sendSessionCommand: (
                    sessionId: string,
                    name: string,
                    args?: Readonly<Record<string, string>>
                ): Promise<void> => {
                    sessionCommands.push({ args, name, sessionId });

                    return Promise.resolve();
                }
            });
        };

        const app = mountSettingsApp({
            clientVersion: '4.5.1',
            createClient: createStubClient,
            doc: document,
            fetchFn: fetchMock
        });

        getTypedEl('#auth-mode-token', HTMLButtonElement).click();
        getTypedEl('#live-remote-toggle', HTMLInputElement).checked = true;
        getTypedEl('#server-url', HTMLInputElement).value = 'https://jf.local';
        getTypedEl('#api-token', HTMLInputElement).value = 'tok-readonly';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();

        const sessionSelect = getTypedEl(
            '#remote-session-select',
            HTMLSelectElement
        );
        const readOnlyNotice = getEl('#remote-readonly-notice');
        const audioSelect = getTypedEl(
            '#remote-audio-select',
            HTMLSelectElement
        );
        const subtitleSelect = getTypedEl(
            '#remote-subtitle-select',
            HTMLSelectElement
        );
        const remoteControlIds = [
            '#remote-prev-btn',
            '#remote-back-btn',
            '#remote-play-pause-btn',
            '#remote-stop-btn',
            '#remote-fwd-btn',
            '#remote-next-btn',
            '#remote-sub-offset-back-btn',
            '#remote-sub-offset-reset-btn',
            '#remote-sub-offset-fwd-btn',
            '#remote-preview-btn',
            '#remote-revert-preview-btn',
            '#remote-reload-btn',
            '#remote-stats-btn',
            '#remote-sleep-apply-btn'
        ];

        // Read-only TV appears in TV picker with localized tag and full live Now Playing / PlayMethod / TranscodeReasons readout
        expect(sessionSelect.disabled).toBe(false);
        expect(sessionSelect.value).toBe('sess-ro-1');
        expect(
            Array.from(sessionSelect.options).map((opt) => opt.textContent)
        ).toStrictEqual([
            'Living Room TV (v4.5.1) — Read-only',
            'Bedroom TV (v4.5.1)',
            'Office TV'
        ]);
        expect(getEl('#remote-session-info').textContent).toBe(
            'Living Room TV · v4.5.1 · Playing: Severance — Pilot [Transcode: ContainerNotSupported, AudioCodecNotSupported]'
        );
        expect(readOnlyNotice.classList.contains('d-none')).toBe(false);
        expect(readOnlyNotice.textContent).toBe(
            ts('remoteReadOnlyNotice', 'en')
        );

        // Live track selections remain visible, while all WebSocket-dependent remote/preview controls are disabled
        expect(audioSelect.value).toBe('1');
        expect(audioSelect.disabled).toBe(true);
        expect(subtitleSelect.value).toBe('3');
        expect(subtitleSelect.disabled).toBe(true);
        expect(
            getTypedEl('#remote-sleep-select', HTMLSelectElement).disabled
        ).toBe(true);

        for (const id of remoteControlIds) {
            expect(getTypedEl(id, HTMLButtonElement).disabled).toBe(true);
        }

        // Refresh, Disconnect, Create Profile, and Save to Jellyfin remain enabled
        expect(
            getTypedEl('#remote-refresh-btn', HTMLButtonElement).disabled
        ).toBe(false);
        expect(
            getTypedEl('#remote-disconnect-btn', HTMLButtonElement).disabled
        ).toBe(false);
        expect(
            getTypedEl('#remote-create-profile-btn', HTMLButtonElement).disabled
        ).toBe(false);
        expect(getTypedEl('#save-button', HTMLButtonElement).disabled).toBe(
            false
        );

        // Synthetic events on disabled controls never issue WebSocket commands and revert track pickers
        getTypedEl('#remote-preview-btn', HTMLButtonElement).dispatchEvent(
            new Event('click')
        );
        getTypedEl('#remote-play-pause-btn', HTMLButtonElement).dispatchEvent(
            new Event('click')
        );
        getTypedEl('#remote-stats-btn', HTMLButtonElement).dispatchEvent(
            new Event('click')
        );
        getTypedEl(
            '#remote-revert-preview-btn',
            HTMLButtonElement
        ).dispatchEvent(new Event('click'));
        audioSelect.value = '2';
        audioSelect.dispatchEvent(new Event('change'));
        subtitleSelect.value = '4';
        subtitleSelect.dispatchEvent(new Event('change'));
        await flushAsync();
        expect(sessionCommands).toHaveLength(0);
        expect(playstateCommands).toHaveLength(0);
        expect(audioSelect.value).toBe('1');
        expect(subtitleSelect.value).toBe('3');

        // Save to Jellyfin works cleanly without attempting a live reload command on the read-only TV
        getTypedEl('#pref-show-ambient-date', HTMLInputElement).checked = true;
        getTypedEl('#preferences-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();
        expect(savedPayloads).toHaveLength(1);
        expect(savedPayloads[0]).toMatchObject({ showAmbientDate: 'true' });
        expect(sessionCommands).toHaveLength(0);
        expect(getEl('#status-banner').textContent).toBe(
            'Preferences saved to Jellyfin.'
        );
        expect(readOnlyNotice.classList.contains('d-none')).toBe(false);

        // Switching locales live updates the Read-only picker tag and read-only guidance notice
        const localeSelect = getTypedEl(
            '#settings-locale-select',
            HTMLSelectElement
        );

        for (const [locale, tag] of [
            ['de', 'Nur Lesen'],
            ['es', 'Solo lectura'],
            ['fr', 'Lecture seule'],
            ['en', 'Read-only']
        ] as const) {
            localeSelect.value = locale;
            localeSelect.dispatchEvent(new Event('change'));
            expect(sessionSelect.value).toBe('sess-ro-1');
            expect(sessionSelect.options[0]?.textContent).toBe(
                `Living Room TV (v4.5.1) — ${tag}`
            );
            expect(sessionSelect.options[1]?.textContent).toBe(
                'Bedroom TV (v4.5.1)'
            );
            expect(readOnlyNotice.textContent).toBe(
                ts('remoteReadOnlyNotice', locale)
            );
        }

        // Switching to a controllable TV (SupportsRemoteControl: true) clears notice and re-enables all controls
        sessionSelect.value = 'sess-ctrl-2';
        sessionSelect.dispatchEvent(new Event('change'));
        expect(readOnlyNotice.classList.contains('d-none')).toBe(true);
        expect(readOnlyNotice.textContent).toBe('');
        expect(getEl('#remote-session-info').textContent).toBe(
            'Bedroom TV · v4.5.1 · Playing: Dune [DirectPlay]'
        );
        expect(audioSelect.disabled).toBe(false);
        expect(subtitleSelect.disabled).toBe(false);
        expect(
            getTypedEl('#remote-sleep-select', HTMLSelectElement).disabled
        ).toBe(false);

        for (const id of remoteControlIds) {
            expect(getTypedEl(id, HTMLButtonElement).disabled).toBe(false);
        }

        getTypedEl('#remote-preview-btn', HTMLButtonElement).click();
        await flushAsync();
        getTypedEl('#remote-play-pause-btn', HTMLButtonElement).click();
        await flushAsync();
        expect(sessionCommands).toHaveLength(1);
        expect(sessionCommands[0]?.sessionId).toBe('sess-ctrl-2');
        expect(playstateCommands).toStrictEqual([
            { command: 'PlayPause', sessionId: 'sess-ctrl-2' }
        ]);

        // Switching to a legacy/null TV (SupportsRemoteControl: null) keeps remote controls enabled and notice hidden
        sessionSelect.value = 'sess-null-3';
        sessionSelect.dispatchEvent(new Event('change'));
        expect(readOnlyNotice.classList.contains('d-none')).toBe(true);
        expect(
            getTypedEl('#remote-preview-btn', HTMLButtonElement).disabled
        ).toBe(false);
        expect(
            getTypedEl('#remote-play-pause-btn', HTMLButtonElement).disabled
        ).toBe(false);
        expect(audioSelect.disabled).toBe(true);
        expect(subtitleSelect.disabled).toBe(true);

        // Switching back to the read-only TV re-disables controls and re-shows guidance
        sessionSelect.value = 'sess-ro-1';
        sessionSelect.dispatchEvent(new Event('change'));
        expect(readOnlyNotice.classList.contains('d-none')).toBe(false);
        expect(
            getTypedEl('#remote-preview-btn', HTMLButtonElement).disabled
        ).toBe(true);

        // Disconnecting hides and clears the read-only notice; dispose removes it from the DOM
        getTypedEl('#remote-disconnect-btn', HTMLButtonElement).click();
        await flushAsync();
        expect(readOnlyNotice.classList.contains('d-none')).toBe(true);
        expect(readOnlyNotice.textContent).toBe('');

        app.dispose();
        expect(document.querySelector('#remote-readonly-notice')).toBeNull();
    });

    test('integrates with real JellyfinClient fallback to display strictly user-scoped read-only Chromecast sessions on Jellyfin 10.10-12.4', async () => {
        const requestedSessionUrls: string[] = [];
        const fetchMock = vi.fn<FetchFn>((url, init) => {
            if (url.endsWith('/Users/Me')) {
                return Promise.resolve(
                    jsonResponse({ Id: 'u-fallback', Name: 'FallbackUser' })
                );
            }

            if (
                url.includes('/DisplayPreferences/usersettings') &&
                init?.method === 'GET'
            ) {
                return Promise.resolve(jsonResponse({ CustomPrefs: {} }));
            }

            if (url.includes('controllableByUserId=u-fallback')) {
                requestedSessionUrls.push(url);

                return Promise.resolve(jsonResponse([]));
            }

            if (url.endsWith('/Sessions?activeWithinSeconds=960')) {
                requestedSessionUrls.push(url);

                return Promise.resolve(
                    jsonResponse([
                        {
                            ApplicationVersion: '4.5.1',
                            Client: 'Chromecast',
                            DeviceId: 'tv-own-ro',
                            DeviceName: 'Den Chromecast',
                            Id: 'sess-own-ro',
                            NowPlayingItem: { Name: 'Blade Runner' },
                            PlayState: {
                                IsPaused: false,
                                PlayMethod: 'Transcode'
                            },
                            SupportsRemoteControl: false,
                            TranscodingInfo: {
                                TranscodeReasons: ['VideoCodecNotSupported']
                            },
                            UserId: 'u-fallback'
                        },
                        {
                            ApplicationVersion: '4.5.1',
                            Client: 'Chromecast',
                            DeviceId: 'tv-other-ro',
                            DeviceName: 'Other User TV',
                            Id: 'sess-other-ro',
                            SupportsRemoteControl: false,
                            UserId: 'u-someone-else'
                        }
                    ])
                );
            }

            return Promise.resolve(new Response(null, { status: 404 }));
        });

        const app = mountSettingsApp({
            clientVersion: '4.5.1',
            doc: document,
            fetchFn: fetchMock
        });

        getTypedEl('#auth-mode-token', HTMLButtonElement).click();
        getTypedEl('#live-remote-toggle', HTMLInputElement).checked = true;
        getTypedEl('#server-url', HTMLInputElement).value = 'https://jf.local';
        getTypedEl('#api-token', HTMLInputElement).value = 'tok-fallback';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();

        expect(requestedSessionUrls).toStrictEqual([
            'https://jf.local/Sessions?activeWithinSeconds=960&controllableByUserId=u-fallback',
            'https://jf.local/Sessions?activeWithinSeconds=960'
        ]);

        const sessionSelect = getTypedEl(
            '#remote-session-select',
            HTMLSelectElement
        );

        expect(
            Array.from(sessionSelect.options).map((opt) => ({
                text: opt.textContent,
                value: opt.value
            }))
        ).toStrictEqual([
            {
                text: 'Den Chromecast (v4.5.1) — Read-only',
                value: 'sess-own-ro'
            }
        ]);
        expect(getEl('#remote-session-info').textContent).toBe(
            'Den Chromecast · v4.5.1 · Playing: Blade Runner [Transcode: VideoCodecNotSupported]'
        );
        expect(
            getEl('#remote-readonly-notice').classList.contains('d-none')
        ).toBe(false);
        expect(
            getTypedEl('#remote-preview-btn', HTMLButtonElement).disabled
        ).toBe(true);
        expect(getTypedEl('#save-button', HTMLButtonElement).disabled).toBe(
            false
        );

        app.dispose();
    });

    test('enforces API token hygiene across auth success, sign-out, pagehide, and dispose', async () => {
        let shouldFailAuth = true;
        const fetchMock = vi.fn<FetchFn>((url, init) => {
            if (url.endsWith('/Users/Me')) {
                if (shouldFailAuth) {
                    return Promise.resolve(new Response(null, { status: 401 }));
                }

                return Promise.resolve(
                    jsonResponse({ Id: 'u-hygiene', Name: 'HygieneUser' })
                );
            }

            if (
                url.includes('/DisplayPreferences/usersettings') &&
                init?.method === 'GET'
            ) {
                return Promise.resolve(jsonResponse({ CustomPrefs: {} }));
            }

            return Promise.resolve(new Response(null, { status: 404 }));
        });

        const app = mountSettingsApp({
            clientVersion: '4.6.0',
            doc: document,
            fetchFn: fetchMock
        });
        const tokenInput = getTypedEl('#api-token', HTMLInputElement);
        const passwordInput = getTypedEl('#password', HTMLInputElement);

        // Failed auth preserves the typed token so the user can retry
        getTypedEl('#auth-mode-token', HTMLButtonElement).click();
        getTypedEl('#server-url', HTMLInputElement).value = 'https://jf.local';
        tokenInput.value = 'secret-api-token-1';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();
        expect(app.getState().connected).toBe(false);
        expect(tokenInput.value).toBe('secret-api-token-1');

        // Successful token auth immediately clears the token input
        shouldFailAuth = false;
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();
        expect(app.getState().connected).toBe(true);
        expect(tokenInput.value).toBe('');

        // Re-typed token is cleared on pagehide
        tokenInput.value = 'retyped-before-pagehide';
        window.dispatchEvent(new Event('pagehide'));
        expect(app.getState().connected).toBe(false);
        expect(tokenInput.value).toBe('');

        // Reconnect and verify disconnect clears any re-typed token
        tokenInput.value = 'secret-api-token-2';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();
        expect(tokenInput.value).toBe('');

        tokenInput.value = 'retyped-before-disconnect';
        getTypedEl('#disconnect-button', HTMLButtonElement).click();
        await flushAsync();
        expect(tokenInput.value).toBe('');

        // Dispose clears both password and apiToken inputs even while disconnected
        passwordInput.value = 'leftover-pw';
        tokenInput.value = 'leftover-tok';
        app.dispose();
        expect(passwordInput.value).toBe('');
        expect(tokenInput.value).toBe('');

        // Second dispose call is idempotent
        app.dispose();
        expect(new SettingsAppError('boom').name).toBe('SettingsAppError');

        // Post-dispose resolution of a stubbed Live TV refresh is safely ignored
        mountSettingsDom();

        let resolveDelayedSessions: (
            sessions: readonly JellyfinSessionSummary[]
        ) => void = () => undefined;
        let refreshCount = 0;
        const stubCreateClient: typeof createJellyfinClient = (
            auth,
            fetchArg,
            nowArg,
            opts
        ): JellyfinClient => {
            const base = createJellyfinClient(auth, fetchArg, nowArg, opts);

            return Object.freeze({
                ...base,
                getActiveCastSessions: (): Promise<
                    readonly JellyfinSessionSummary[]
                > => {
                    refreshCount += 1;

                    if (refreshCount === 1) {
                        return Promise.resolve([]);
                    }

                    return new Promise<readonly JellyfinSessionSummary[]>(
                        (resolve) => {
                            resolveDelayedSessions = resolve;
                        }
                    );
                }
            });
        };
        const appRefreshDispose = mountSettingsApp({
            clientVersion: '4.6.0',
            createClient: stubCreateClient,
            doc: document,
            fetchFn: fetchMock
        });

        getTypedEl('#auth-mode-token', HTMLButtonElement).click();
        getTypedEl('#live-remote-toggle', HTMLInputElement).checked = true;
        getTypedEl('#server-url', HTMLInputElement).value = 'https://jf.local';
        getTypedEl('#api-token', HTMLInputElement).value =
            'tok-refresh-dispose';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();

        getTypedEl('#remote-refresh-btn', HTMLButtonElement).click();
        appRefreshDispose.dispose();
        resolveDelayedSessions([
            {
                Client: 'Chromecast',
                DeviceId: 'tv-late',
                DeviceName: 'Late TV',
                Id: 'sess-late',
                SupportsRemoteControl: true
            }
        ]);
        await flushAsync();
        expect(
            getTypedEl('#remote-session-select', HTMLSelectElement).value
        ).toBe('');
    });

    test('registers preferences form change handler once without duplicate listeners on bitrate or subtitle override selects', () => {
        const bitrateSelect = getTypedEl(
            '#pref-max-bitrate',
            HTMLSelectElement
        );
        const subtitleModeSelect = getTypedEl(
            '#pref-subtitle-override-mode',
            HTMLSelectElement
        );
        const bitrateAddSpy = vi.spyOn(bitrateSelect, 'addEventListener');
        const subtitleAddSpy = vi.spyOn(subtitleModeSelect, 'addEventListener');

        const app = mountSettingsApp({
            clientVersion: '4.6.0',
            doc: document
        });

        expect(
            bitrateAddSpy.mock.calls.filter(([event]) => event === 'change')
        ).toHaveLength(0);
        expect(
            subtitleAddSpy.mock.calls.filter(([event]) => event === 'change')
        ).toHaveLength(0);

        bitrateSelect.value = 'custom';
        bitrateSelect.dispatchEvent(new Event('change', { bubbles: true }));
        expect(getEl('#custom-bitrate-row').classList.contains('d-none')).toBe(
            false
        );

        subtitleModeSelect.value = 'override';
        subtitleModeSelect.dispatchEvent(
            new Event('change', { bubbles: true })
        );
        expect(
            getEl('#subtitle-override-controls').classList.contains('isDimmed')
        ).toBe(false);

        app.dispose();

        // After dispose, ListenerRegistry has removed the form change listener
        bitrateSelect.value = '';
        bitrateSelect.dispatchEvent(new Event('change', { bubbles: true }));
        expect(getEl('#custom-bitrate-row').classList.contains('d-none')).toBe(
            false
        );

        bitrateAddSpy.mockRestore();
        subtitleAddSpy.mockRestore();
    });

    test('enforces custom bitrate bounds [0.5, 500] Mbps and reports invalid custom accent hex instead of silently wiping it', async () => {
        const savedPayloads: Record<string, string>[] = [];
        const fetchMock = vi.fn<FetchFn>((url, init) => {
            if (url.endsWith('/Users/Me')) {
                return Promise.resolve(
                    jsonResponse({ Id: 'u-bounds', Name: 'BoundsUser' })
                );
            }

            if (
                url.includes('/DisplayPreferences/usersettings') &&
                init?.method === 'GET'
            ) {
                return Promise.resolve(jsonResponse({ CustomPrefs: {} }));
            }

            if (
                url.includes('/DisplayPreferences/usersettings') &&
                init?.method === 'POST'
            ) {
                savedPayloads.push(readCustomPrefsFromBody(init.body));

                return Promise.resolve(new Response(null, { status: 204 }));
            }

            return Promise.resolve(new Response(null, { status: 404 }));
        });

        const app = mountSettingsApp({
            clientVersion: '4.6.0',
            doc: document,
            fetchFn: fetchMock
        });

        getTypedEl('#auth-mode-token', HTMLButtonElement).click();
        getTypedEl('#server-url', HTMLInputElement).value = 'https://jf.local';
        getTypedEl('#api-token', HTMLInputElement).value = 'tok-bounds';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();

        const bitrateSelect = getTypedEl(
            '#pref-max-bitrate',
            HTMLSelectElement
        );
        const bitrateInput = getTypedEl(
            '#pref-max-bitrate-custom',
            HTMLInputElement
        );
        const hexInput = getTypedEl(
            '#pref-custom-accent-hex',
            HTMLInputElement
        );
        const form = getTypedEl('#preferences-form', HTMLFormElement);

        // Below minimum (0.5 Mbps) is rejected under novalidate
        bitrateSelect.value = 'custom';
        bitrateSelect.dispatchEvent(new Event('change', { bubbles: true }));
        bitrateInput.value = '0.2';
        form.dispatchEvent(new Event('submit', { cancelable: true }));
        expect(savedPayloads).toHaveLength(0);
        expect(bitrateInput.getAttribute('aria-invalid')).toBe('true');
        expect(getEl('#status-banner').textContent).toContain('0.5 and 500');

        // Above maximum (500 Mbps) is rejected under novalidate
        bitrateInput.value = '501';
        form.dispatchEvent(new Event('submit', { cancelable: true }));
        expect(savedPayloads).toHaveLength(0);
        expect(bitrateInput.getAttribute('aria-invalid')).toBe('true');

        // Boundary 0.5 Mbps succeeds and clears aria-invalid
        bitrateInput.value = '0.5';
        form.dispatchEvent(new Event('submit', { cancelable: true }));
        await flushAsync();
        expect(savedPayloads).toHaveLength(1);
        expect(savedPayloads[0]?.['maxBitrateCap']).toBe('500000');
        expect(bitrateInput.getAttribute('aria-invalid')).toBeNull();

        // Boundary 500 Mbps succeeds
        bitrateInput.value = '500';
        form.dispatchEvent(new Event('submit', { cancelable: true }));
        await flushAsync();
        expect(savedPayloads).toHaveLength(2);
        expect(savedPayloads[1]?.['maxBitrateCap']).toBe('500000000');

        // Invalid custom accent hex on change preserves input, marks aria-invalid, and shows user feedback
        hexInput.value = '#ZZZZZZ';
        hexInput.dispatchEvent(new Event('change', { bubbles: true }));
        expect(hexInput.value).toBe('#ZZZZZZ');
        expect(hexInput.getAttribute('aria-invalid')).toBe('true');
        expect(getEl('#status-banner').classList.contains('statusError')).toBe(
            true
        );
        expect(getEl('#status-banner').textContent).toContain(
            '6-digit hex accent color'
        );

        // Submitting Save while accent hex is invalid is blocked (never silently saves '')
        form.dispatchEvent(new Event('submit', { cancelable: true }));
        await flushAsync();
        expect(savedPayloads).toHaveLength(2);

        // Clearing hex input on change restores Theme Default and removes aria-invalid
        hexInput.value = '   ';
        hexInput.dispatchEvent(new Event('change', { bubbles: true }));
        expect(hexInput.value).toBe('');
        expect(hexInput.getAttribute('aria-invalid')).toBeNull();

        form.dispatchEvent(new Event('submit', { cancelable: true }));
        await flushAsync();
        expect(savedPayloads).toHaveLength(3);
        expect(savedPayloads[2]?.['customAccentHex']).toBe('');

        app.dispose();
    });
});
