// @vitest-environment happy-dom

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
    DEFAULT_RECEIVER_PREFERENCES,
    RECEIVER_PREFERENCES_CLIENT,
    RECEIVER_PREFERENCES_ID
} from '../../domain/preferences';
import type { FetchFn } from '../../jellyfin/client';
import {
    buildSettingsAuthHeader,
    buildUpdatedServerConfig,
    mergeDisplayPreferencesDto,
    mountSettingsApp,
    normalizeServerUrl,
    parseCastReceiverApplications,
    parseDisplayPreferencesDto,
    TINKERNORTH_CAST_APP_ID,
    TINKERNORTH_CAST_APP_NAME
} from '../settingsApp';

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
        mountSettingsDom();
    });

    afterEach(() => {
        vi.restoreAllMocks();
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
        // 1. Admin connects with password when server has no Cast receivers -> install -> remove -> POST error -> dispose mid-request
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

        // Clicking install/remove before connecting is a no-op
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

        // One-click install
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

        // Remove receiver
        getTypedEl('#remove-receiver-button', HTMLButtonElement).click();
        await flushAsync();

        expect(postedConfigs).toHaveLength(2);
        expect(getEl('#server-setup-status').textContent).toContain(
            'not registered on this server yet'
        );

        // Error on POST surfaces banner without breaking UI
        failPostConfig = true;
        getTypedEl('#install-receiver-button', HTMLButtonElement).click();
        await flushAsync();
        expect(getEl('#status-banner').classList.contains('statusError')).toBe(
            true
        );
        failPostConfig = false;

        // Dispose while POST is in flight ignores late 204 cleanly
        deferPost = createDeferredResponse();
        getTypedEl('#install-receiver-button', HTMLButtonElement).click();
        app.dispose();
        deferPost.resolve(new Response(null, { status: 204 }));
        await flushAsync();

        // 2. Admin token connect where TinkerNorth is installed second -> shows "Move TinkerNorth to First"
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

        // 3. Admin config GET non-ok, non-record JSON, or network throw keeps server-setup-section cleanly hidden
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
});
