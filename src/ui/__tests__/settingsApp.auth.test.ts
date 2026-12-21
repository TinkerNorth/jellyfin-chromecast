// @vitest-environment happy-dom

import { describe, expect, test, vi } from 'vitest';
import {
    createJellyfinClient,
    type FetchFn,
    type JellyfinClient
} from '../../jellyfin/client';
import type { JellyfinSessionSummary } from '../../jellyfin/types';
import {
    mountSettingsApp,
    SettingsAppError,
    TINKERNORTH_CAST_APP_ID,
    TINKERNORTH_CAST_APP_NAME
} from '../settingsApp';
import {
    createCustomJsonResponse,
    createDeferredResponse,
    flushAsync,
    getEl,
    getTypedEl,
    jsonResponse,
    mountSettingsDom,
    readAuthHeader,
    registerSettingsTestHooks
} from './settingsTestHelpers';

describe('mountSettingsApp — authentication & session lifecycle', () => {
    registerSettingsTestHooks();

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
});
