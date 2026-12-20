// @vitest-environment happy-dom

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
    DEFAULT_RECEIVER_PREFERENCES,
    LOADER_STYLE_IDS,
    RECEIVER_PREFERENCES_CLIENT,
    RECEIVER_PREFERENCES_ID
} from '../../domain/preferences';
import { buildConsoleInstallSnippet } from '../../domain/settingsDiagnostics';
import type { FetchFn } from '../../jellyfin/client';
import {
    buildSettingsAuthHeader,
    buildUpdatedServerConfig,
    mergeDisplayPreferencesDto,
    mountSettingsApp,
    normalizeServerUrl,
    parseCastReceiverApplications,
    parseDisplayPreferencesDto,
    THEME_STORAGE_KEY,
    TINKERNORTH_CAST_APP_ID,
    TINKERNORTH_CAST_APP_NAME
} from '../settingsApp';

const SETTINGS_CSS = readFileSync(
    resolve(import.meta.dirname, '../../css/settings.css'),
    'utf8'
);
const SETTINGS_HTML = readFileSync(
    resolve(import.meta.dirname, '../../settings.html'),
    'utf8'
);

/**
 * Mount the real src/settings.html body markup into the Happy DOM document.
 */
function mountSettingsDom(): void {
    const match = /<body[^>]*>([\s\S]*)<\/body>/i.exec(SETTINGS_HTML);

    if (!match?.[1]) {
        throw new Error('Failed to extract <body> from src/settings.html');
    }

    document.body.innerHTML = match[1];
}

/**
 * Resolve an HTMLElement from the active test document or fail fast.
 * @param selector - CSS selector.
 * @returns Matched HTMLElement.
 */
function getEl(selector: string): HTMLElement {
    const element = document.querySelector<HTMLElement>(selector);

    if (!element) {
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
        expect((merged as Record<string, unknown>)['RememberSorting']).toBe(
            true
        );
    });
});

describe('mountSettingsApp', () => {
    beforeEach(() => {
        document.documentElement.removeAttribute('data-theme');
        window.localStorage.removeItem(THEME_STORAGE_KEY);
        mountSettingsDom();
    });

    afterEach(() => {
        vi.restoreAllMocks();
        document.documentElement.removeAttribute('data-theme');
        window.localStorage.removeItem(THEME_STORAGE_KEY);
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

        const savedBody = JSON.parse(saveReq?.body ?? '{}') as Record<
            string,
            unknown
        >;
        const savedCustom = savedBody['CustomPrefs'] as Record<string, string>;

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

        const parsedSaved = JSON.parse(lastSavedBody ?? '{}') as {
            CustomPrefs: Record<string, string>;
        };

        expect(parsedSaved.CustomPrefs['maxBitrateCap']).toBe('18500000');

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
            new Event('change')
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
                const headers = init?.headers as Record<string, string>;

                logoutTokens.push(headers['Authorization'] ?? '');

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
                if (deferPost) {
                    return deferPost.promise;
                }

                if (failPostConfig) {
                    return Promise.resolve(
                        new Response('denied', { status: 403 })
                    );
                }

                const parsed = JSON.parse(
                    typeof init.body === 'string' ? init.body : '{}'
                ) as Record<string, unknown>;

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
        const cspIndex = cspMeta ? headChildren.indexOf(cspMeta) : -1;
        const firstScriptIndex = scriptEls[0]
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
            if (originalClipboard) {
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
        expect(
            (initReq?.headers as Record<string, string>)['Authorization']
        ).toContain('MediaBrowser ');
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

                const initResponse = {
                    json: (): Promise<unknown> => {
                        queueMicrotask(() => {
                            preAbortedSleepApp.dispose();
                        });

                        return Promise.resolve({
                            Code: '000222',
                            Secret: 'qc-sec-sleep-aborted'
                        });
                    },
                    ok: true,
                    status: 200
                } as unknown as Response;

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
                const headers = init?.headers as Record<string, string>;

                logoutHeaders.push(headers['Authorization'] ?? '');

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
                    const headers = init?.headers as Record<string, string>;

                    cancelPrefsLogout.push(headers['Authorization'] ?? '');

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
                    const headers = init?.headers as Record<string, string>;

                    disposePrefsLogout.push(headers['Authorization'] ?? '');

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
                    const responseLike = {
                        json: (): Promise<unknown> => {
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
                        },
                        ok: true,
                        status: 200
                    } as unknown as Response;

                    return Promise.resolve(responseLike);
                }

                if (url.includes('/DisplayPreferences/usersettings')) {
                    prefsCalledAfterPostAuthCancel = true;

                    return Promise.resolve(jsonResponse({ CustomPrefs: {} }));
                }

                if (url.endsWith('/Sessions/Logout')) {
                    const headers = init?.headers as Record<string, string>;

                    postAuthCancelLogout.push(headers['Authorization'] ?? '');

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
                    const headers = init?.headers as Record<string, string>;

                    postPromiseAllLogout.push(headers['Authorization'] ?? '');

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
                const headers = init?.headers as Record<string, string>;

                logoutHeaders.push(headers['Authorization'] ?? '');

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
                const hangingResponse = {
                    json: (): Promise<unknown> =>
                        new Promise<unknown>(() => undefined),
                    ok: true,
                    status: 200
                } as unknown as Response;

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
                const parsed = JSON.parse(
                    typeof init.body === 'string' ? init.body : '{}'
                ) as { CustomPrefs: Record<string, string> };

                savedPayloads.push(parsed.CustomPrefs);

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
        expect(SETTINGS_CSS).not.toContain('color-mix(');
        expect(SETTINGS_CSS).not.toContain(':has(');
        expect(SETTINGS_CSS).not.toMatch(/\bcq[wh]\b/);
    });
});
