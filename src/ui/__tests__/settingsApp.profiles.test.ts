// @vitest-environment happy-dom

import { describe, expect, test, vi } from 'vitest';
import {
    DEFAULT_RECEIVER_PREFERENCES,
    DEVICE_PROFILES_PREF_KEY,
    MAX_DEVICE_PROFILES,
    RECEIVER_PREFERENCES_CLIENT,
    RECEIVER_PREFERENCES_ID
} from '../../domain/preferences';
import { ts } from '../../domain/settingsI18n';
import type { FetchFn } from '../../jellyfin/client';
import {
    applySettingsLocaleToDocument,
    buildSettingsAuthHeader,
    buildSleepTimerCommandArgs,
    buildTinkerNorthSendStringArgs,
    diffReceiverPreferences,
    mergeDisplayPreferencesDto,
    mountSettingsApp,
    normalizeRemoteSessions,
    normalizeServerUrl,
    parseDisplayPreferencesDto
} from '../settingsApp';
import {
    createDeferredResponse,
    flushAsync,
    getEl,
    getTypedEl,
    jsonResponse,
    readCustomPrefsFromBody,
    registerSettingsTestHooks
} from './settingsTestHelpers';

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

        const localizedDe = normalizeRemoteSessions(
            [
                {
                    DeviceId: 'tv-de',
                    DeviceName: 'Wohnzimmer',
                    Id: 'sess-de',
                    NowPlayingItem: { Name: 'Dune' },
                    PlayState: { IsPaused: true },
                    SupportsRemoteControl: true
                }
            ],
            'de'
        );

        expect(localizedDe[0]?.summary.detail).toBe(
            'Wohnzimmer · Pausiert: Dune'
        );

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

describe('mountSettingsApp — per-device profiles', () => {
    registerSettingsTestHooks();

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

    test('localizes per-device profile validation and status banners across de, es, and fr', async () => {
        const fetchMock = vi.fn<FetchFn>((url) => {
            if (url.endsWith('/Users/Me')) {
                return Promise.resolve(
                    jsonResponse({ Id: 'u-loc-prof', Name: 'LocaleUser' })
                );
            }

            if (url.includes('/DisplayPreferences/usersettings')) {
                return Promise.resolve(jsonResponse({ CustomPrefs: {} }));
            }

            return Promise.resolve(new Response(null, { status: 404 }));
        });
        const app = mountSettingsApp({
            clientVersion: '4.7.0',
            doc: document,
            fetchFn: fetchMock
        });
        const localeSelect = getTypedEl(
            '#settings-locale-select',
            HTMLSelectElement
        );

        localeSelect.value = 'de';
        localeSelect.dispatchEvent(new Event('change'));
        getTypedEl('#auth-mode-token', HTMLButtonElement).click();
        getTypedEl('#server-url', HTMLInputElement).value = 'https://jf.local';
        getTypedEl('#api-token', HTMLInputElement).value = 'tok-prof-de';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();

        const profileInput = getTypedEl(
            '#profile-name-input',
            HTMLInputElement
        );
        const addBtn = getTypedEl('#profile-add-btn', HTMLButtonElement);
        const deleteBtn = getTypedEl('#profile-delete-btn', HTMLButtonElement);
        const resetBtn = getTypedEl(
            '#reset-defaults-button',
            HTMLButtonElement
        );

        profileInput.value = '   ';
        addBtn.click();
        expect(getEl('#status-banner').textContent).toBe(
            ts('errInvalidProfileName', 'de')
        );

        profileInput.value = 'Wohnzimmer TV';
        addBtn.click();
        expect(getEl('#status-banner').textContent).toBe(
            ts('statusProfileCreated', 'de', { name: 'wohnzimmer tv' })
        );

        profileInput.value = 'Wohnzimmer TV';
        addBtn.click();
        expect(getEl('#status-banner').textContent).toBe(
            ts('statusProfileAlreadyEditing', 'de', { name: 'wohnzimmer tv' })
        );

        localeSelect.value = 'es';
        localeSelect.dispatchEvent(new Event('change'));
        resetBtn.click();
        expect(getEl('#status-banner').textContent).toBe(
            ts('statusProfileReset', 'es', { name: 'wohnzimmer tv' })
        );

        profileInput.value = 'Dormitorio';
        addBtn.click();
        profileInput.value = 'Wohnzimmer TV';
        addBtn.click();
        expect(getEl('#status-banner').textContent).toBe(
            ts('statusProfileSwitched', 'es', { name: 'wohnzimmer tv' })
        );

        localeSelect.value = 'fr';
        localeSelect.dispatchEvent(new Event('change'));
        deleteBtn.click();
        expect(getEl('#status-banner').textContent).toBe(
            ts('statusProfileRemoved', 'fr', { name: 'wohnzimmer tv' })
        );

        for (let i = 1; i < MAX_DEVICE_PROFILES; i += 1) {
            profileInput.value = `Salon ${i}`;
            addBtn.click();
        }

        profileInput.value = 'Trop';
        addBtn.click();
        expect(getEl('#status-banner').textContent).toBe(
            ts('errProfileLimitReached', 'fr', { max: MAX_DEVICE_PROFILES })
        );

        app.dispose();
    });
});
