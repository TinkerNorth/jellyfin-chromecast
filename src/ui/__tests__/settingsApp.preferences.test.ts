// @vitest-environment happy-dom

import { describe, expect, test, vi } from 'vitest';
import {
    CURATED_ACCENT_PRESETS,
    LOADER_STYLE_IDS,
    RECEIVER_PREFERENCES_CLIENT,
    RECEIVER_PREFERENCES_ID,
    TV_THEME_IDS
} from '../../domain/preferences';
import type { FetchFn } from '../../jellyfin/client';
import { mountSettingsApp } from '../settingsApp';
import {
    flushAsync,
    getEl,
    getTypedEl,
    jsonResponse,
    parseJsonRecord,
    readCustomPrefsFromBody,
    readRecordField,
    registerSettingsTestHooks,
    SETTINGS_APP_SOURCES,
    SETTINGS_CSS,
    SETTINGS_HTML
} from './settingsTestHelpers';

describe('mountSettingsApp — preferences & form validation', () => {
    registerSettingsTestHooks();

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
