// @vitest-environment happy-dom

import { describe, expect, test, vi } from 'vitest';
import { LOADER_STYLE_IDS, TV_THEME_IDS } from '../../domain/preferences';
import { buildConsoleInstallSnippet } from '../../domain/settingsDiagnostics';
import { ts } from '../../domain/settingsI18n';
import type { FetchFn } from '../../jellyfin/client';
import {
    buildUpdatedServerConfig,
    LOCALE_STORAGE_KEY,
    mountSettingsApp,
    parseCastReceiverApplications,
    THEME_STORAGE_KEY,
    TINKERNORTH_CAST_APP_ID,
    TINKERNORTH_CAST_APP_NAME
} from '../settingsApp';
import {
    createDeferredResponse,
    flushAsync,
    getEl,
    getTypedEl,
    jsonResponse,
    mountSettingsDom,
    parseJsonRecord,
    registerSettingsTestHooks,
    SETTINGS_CSS,
    SETTINGS_HTML
} from './settingsTestHelpers';

describe('mountSettingsApp — diagnostics, server setup, themes & i18n', () => {
    registerSettingsTestHooks();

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

    test('localizes status banners, SettingsAppErrors, reachability, preference diagnostics, server setup, and live remote feedback in de, es, and fr', async () => {
        let authStatus = 401;
        let publicInfoStatus = 200;
        let publicInfoBody: unknown = {
            ServerName: 'Heimkino',
            Version: '10.10.7'
        };
        let failSessions = true;
        let failNetwork = false;
        let serverApps: { Id: string; Name: string }[] = [
            { Id: 'F007D354', Name: 'Default' },
            { Id: TINKERNORTH_CAST_APP_ID, Name: TINKERNORTH_CAST_APP_NAME }
        ];
        const fetchMock = vi.fn<FetchFn>((url, init) => {
            if (failNetwork) {
                return Promise.reject(new TypeError('offline'));
            }

            if (url.endsWith('/System/Info/Public')) {
                if (publicInfoStatus !== 200) {
                    return Promise.resolve(
                        new Response(null, { status: publicInfoStatus })
                    );
                }

                return Promise.resolve(jsonResponse(publicInfoBody));
            }

            if (url.endsWith('/Users/AuthenticateByName')) {
                if (authStatus !== 200) {
                    return Promise.resolve(
                        new Response(null, { status: authStatus })
                    );
                }

                return Promise.resolve(
                    jsonResponse({
                        AccessToken: 'tok-i18n',
                        User: {
                            Id: 'u-i18n',
                            Name: 'Ada',
                            Policy: { IsAdministrator: true }
                        }
                    })
                );
            }

            if (
                url.endsWith('/System/Configuration') &&
                init?.method === 'GET'
            ) {
                return Promise.resolve(
                    jsonResponse({ CastReceiverApplications: serverApps })
                );
            }

            if (
                url.endsWith('/System/Configuration') &&
                init?.method === 'POST'
            ) {
                serverApps = [
                    {
                        Id: TINKERNORTH_CAST_APP_ID,
                        Name: TINKERNORTH_CAST_APP_NAME
                    }
                ];

                return Promise.resolve(new Response(null, { status: 204 }));
            }

            if (url.includes('/DisplayPreferences/usersettings')) {
                return Promise.resolve(jsonResponse({ CustomPrefs: {} }));
            }

            if (url.includes('/Sessions?activeWithinSeconds=960')) {
                if (failSessions) {
                    return Promise.resolve(new Response(null, { status: 500 }));
                }

                return Promise.resolve(
                    jsonResponse([
                        {
                            ApplicationVersion: '4.7.0',
                            Client: 'Chromecast',
                            DeviceId: 'tv-i18n',
                            DeviceName: 'Salon TV',
                            Id: 'sess-i18n',
                            NowPlayingItem: { Name: 'Amelie' },
                            PlayState: { IsPaused: false },
                            SupportsRemoteControl: true
                        }
                    ])
                );
            }

            if (url.includes('/Sessions/') && url.includes('/Playing/')) {
                return Promise.resolve(new Response(null, { status: 204 }));
            }

            if (url.endsWith('/Sessions/Logout')) {
                return Promise.resolve(new Response(null, { status: 204 }));
            }

            return Promise.resolve(new Response(null, { status: 404 }));
        });
        let allowCopy = true;
        const app = mountSettingsApp({
            clientVersion: '4.7.0',
            copyText: (): Promise<void> =>
                allowCopy
                    ? Promise.resolve()
                    : Promise.reject(new Error('denied')),
            doc: document,
            fetchFn: fetchMock,
            pageProtocol: 'https:'
        });
        const localeSelect = getTypedEl(
            '#settings-locale-select',
            HTMLSelectElement
        );

        // German (de): validation, mixed-content, reachability, clipboard, HTTP 401 & 500, network error
        localeSelect.value = 'de';
        localeSelect.dispatchEvent(new Event('change'));

        getTypedEl('#server-url', HTMLInputElement).value = 'not-a-url';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        expect(getEl('#status-banner').textContent).toBe(
            ts('errInvalidServerUrl', 'de')
        );

        getTypedEl('#server-url', HTMLInputElement).value =
            'http://192.168.1.5:8096';
        getTypedEl('#check-reachability-button', HTMLButtonElement).click();
        expect(getEl('#status-banner').textContent).toBe(
            ts('errMixedContent', 'de')
        );
        expect(getEl('#reachability-results').textContent).toContain(
            ts('diagMixedContentBlocked', 'de')
        );

        getTypedEl('#copy-snippet-button', HTMLButtonElement).click();
        await flushAsync();
        expect(getEl('#status-banner').textContent).toBe(
            ts('statusSnippetCopied', 'de')
        );

        allowCopy = false;
        getTypedEl('#copy-snippet-button', HTMLButtonElement).click();
        await flushAsync();
        expect(getEl('#status-banner').textContent).toBe(
            ts('errSnippetCopyFailed', 'de')
        );

        // Reachability OK in German
        getTypedEl('#server-url', HTMLInputElement).value =
            'https://jf.example.org';
        getTypedEl('#check-reachability-button', HTMLButtonElement).click();
        await flushAsync();
        expect(getEl('#status-banner').textContent).toBe(
            ts('statusReachabilityOk', 'de')
        );
        expect(getEl('#reachability-results').textContent).toContain(
            ts('diagCorsReachable', 'de', { label: 'Heimkino 10.10.7' })
        );

        // HTTP 401 and HTTP 500 SettingsAppErrors in German
        getTypedEl('#username', HTMLInputElement).value = 'ada';
        getTypedEl('#password', HTMLInputElement).value = 'wrong';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();
        expect(getEl('#status-banner').textContent).toBe(
            ts('errAuthFailed', 'de')
        );

        authStatus = 500;
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();
        expect(getEl('#status-banner').textContent).toBe(
            ts('errHttpStatus', 'de', { status: 500 })
        );

        // Unreachable network error in Spanish (es)
        localeSelect.value = 'es';
        localeSelect.dispatchEvent(new Event('change'));
        failNetwork = true;
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();
        expect(getEl('#status-banner').textContent).toBe(
            ts('errServerUnreachable', 'es')
        );
        failNetwork = false;

        // Public info HTTP error + invalid payload in Spanish
        publicInfoStatus = 502;
        getTypedEl('#check-reachability-button', HTMLButtonElement).click();
        await flushAsync();
        expect(getEl('#status-banner').textContent).toBe(
            ts('errPublicInfoHttpStatus', 'es', { status: 502 })
        );

        publicInfoStatus = 200;
        publicInfoBody = {};
        getTypedEl('#check-reachability-button', HTMLButtonElement).click();
        await flushAsync();
        expect(getEl('#status-banner').textContent).toBe(
            ts('errInvalidPublicInfo', 'es')
        );

        // Successful connect with Live Remote in Spanish (initial session query fails -> localized error note)
        authStatus = 200;
        getTypedEl('#live-remote-toggle', HTMLInputElement).checked = true;
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();
        expect(getEl('#status-banner').textContent).toBe(
            ts('statusLoadedPrefsLiveRemote', 'es', { user: 'Ada' })
        );
        expect(getEl('#connection-summary').textContent).toBe(
            ts('statusConnectedSummary', 'es', {
                server: 'https://jf.example.org',
                user: 'Ada'
            })
        );
        expect(getEl('#remote-session-info').textContent).toBe(
            ts('remoteQueryFailedNote', 'es')
        );
        expect(getEl('#server-setup-status').textContent).toBe(
            ts('serverSetupNotFirst', 'es', { appId: TINKERNORTH_CAST_APP_ID })
        );
        expect(getEl('#install-receiver-button').textContent).toBe(
            ts('moveReceiverFirstButton', 'es')
        );

        // Trigger preference conflict diagnostic and switch live to French (fr)
        getTypedEl('#pref-enable-surround-sound', HTMLInputElement).checked =
            true;
        getTypedEl('#pref-force-stereo-downmix', HTMLInputElement).checked =
            true;
        getTypedEl('#preferences-form', HTMLFormElement).dispatchEvent(
            new Event('change', { bubbles: true })
        );
        expect(getEl('#preferences-diagnostics').textContent).toContain(
            ts('diagPrefStereoOverridesSurround', 'es')
        );

        localeSelect.value = 'fr';
        localeSelect.dispatchEvent(new Event('change'));
        expect(getEl('#connection-summary').textContent).toBe(
            ts('statusConnectedSummary', 'fr', {
                server: 'https://jf.example.org',
                user: 'Ada'
            })
        );
        expect(getEl('#preferences-diagnostics').textContent).toContain(
            ts('diagPrefStereoOverridesSurround', 'fr')
        );
        expect(getEl('#remote-session-info').textContent).toBe(
            ts('remoteQueryFailedNote', 'fr')
        );
        expect(getEl('#server-setup-status').textContent).toBe(
            ts('serverSetupNotFirst', 'fr', { appId: TINKERNORTH_CAST_APP_ID })
        );

        // Install receiver + Live Remote refresh + PlayPause + Disconnect in French
        getTypedEl('#install-receiver-button', HTMLButtonElement).click();
        await flushAsync();
        expect(getEl('#status-banner').textContent).toBe(
            ts('statusReceiverRegistered', 'fr', {
                appId: TINKERNORTH_CAST_APP_ID,
                name: TINKERNORTH_CAST_APP_NAME
            })
        );

        failSessions = false;
        getTypedEl('#remote-refresh-btn', HTMLButtonElement).click();
        await flushAsync();
        expect(getEl('#status-banner').textContent).toBe(
            ts('remoteFoundTvSingular', 'fr')
        );
        expect(getEl('#remote-session-info').textContent).toBe(
            'Salon TV · v4.7.0 · Lecture : Amelie'
        );

        getTypedEl('#remote-play-pause-btn', HTMLButtonElement).click();
        await flushAsync();
        expect(getEl('#status-banner').textContent).toBe(
            ts('remoteSuccessPlayPause', 'fr', { device: 'Salon TV' })
        );

        getTypedEl('#disconnect-button', HTMLButtonElement).click();
        await flushAsync();
        expect(getEl('#status-banner').textContent).toBe(
            ts('statusDisconnected', 'fr')
        );

        app.dispose();
    });
});
