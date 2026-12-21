// @vitest-environment happy-dom

import { describe, expect, test, vi } from 'vitest';
import {
    DEVICE_PROFILES_PREF_KEY,
    RECEIVER_PREFERENCES_CLIENT,
    RECEIVER_PREFERENCES_ID
} from '../../domain/preferences';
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
import { mountSettingsApp } from '../settingsApp';
import {
    createDeferredResponse,
    flushAsync,
    getEl,
    getTypedEl,
    jsonResponse,
    mountSettingsDom,
    parseJsonRecord,
    readCustomPrefsFromBody,
    readRecordField,
    registerSettingsTestHooks
} from './settingsTestHelpers';

describe('mountSettingsApp — Live TV Remote Deck', () => {
    registerSettingsTestHooks();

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

                const body = parseJsonRecord(init?.body);
                const commandName = body['Name'];
                const livingRoom = richSessions[0];

                if (
                    livingRoom?.PlayState !== undefined &&
                    (commandName === 'SetAudioStreamIndex' ||
                        commandName === 'SetSubtitleStreamIndex')
                ) {
                    const args = readRecordField(body, 'Arguments');
                    const parsedIndex = Number(args['Index']);

                    if (commandName === 'SetAudioStreamIndex') {
                        livingRoom.PlayState.AudioStreamIndex = parsedIndex;
                    } else {
                        livingRoom.PlayState.SubtitleStreamIndex = parsedIndex;
                    }
                }

                commandCalls.push({
                    body,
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

    test('triggers immediate non-blocking session refresh after transport, track, and subtitle sync commands without clobbering status', async () => {
        let sessionFetchCount = 0;
        let failNextSessionFetch = false;
        let deferredSessionFetch: ReturnType<
            typeof createDeferredResponse
        > | null = null;
        let deferredPlaystate: ReturnType<
            typeof createDeferredResponse
        > | null = null;

        let currentPaused = false;
        let currentTitle = 'Dune';
        let currentAudioIndex = 1;
        let currentSubtitleIndex = 3;

        const buildSessions = (): readonly JellyfinSessionSummary[] =>
            Object.freeze([
                Object.freeze({
                    ApplicationVersion: '4.7.0',
                    audioStreamIndex: currentAudioIndex,
                    audioStreams: Object.freeze([
                        Object.freeze({
                            displayTitle: 'English 5.1',
                            index: 1,
                            isDefault: true,
                            language: 'eng'
                        }),
                        Object.freeze({
                            displayTitle: 'German 5.1',
                            index: 2,
                            isDefault: false,
                            language: 'ger'
                        })
                    ]),
                    Client: 'Chromecast',
                    DeviceId: 'tv-refresh-1',
                    DeviceName: 'Living Room TV',
                    Id: 'sess-refresh-1',
                    NowPlayingItem: Object.freeze({ Name: currentTitle }),
                    playMethod: 'DirectPlay',
                    PlayState: Object.freeze({
                        AudioStreamIndex: currentAudioIndex,
                        IsPaused: currentPaused,
                        PlayMethod: 'DirectPlay',
                        SubtitleStreamIndex: currentSubtitleIndex
                    }),
                    subtitleStreamIndex: currentSubtitleIndex,
                    subtitleStreams: Object.freeze([
                        Object.freeze({
                            displayTitle: 'English',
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
                    SupportsRemoteControl: true
                })
            ]);

        const fetchMock = vi.fn<FetchFn>((url, init) => {
            if (url.endsWith('/Users/Me')) {
                return Promise.resolve(
                    jsonResponse({ Id: 'u-refresh', Name: 'RefreshUser' })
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
                getActiveCastSessions: async (): Promise<
                    readonly JellyfinSessionSummary[]
                > => {
                    sessionFetchCount += 1;

                    if (deferredSessionFetch !== null) {
                        const pending = deferredSessionFetch;

                        deferredSessionFetch = null;
                        await pending.promise;

                        return buildSessions();
                    }

                    if (failNextSessionFetch) {
                        failNextSessionFetch = false;

                        throw new Error('transient refresh failure');
                    }

                    return buildSessions();
                },
                sendPlaystateCommand: async (
                    _sessionId: string,
                    command: JellyfinPlaystateCommand
                ): Promise<void> => {
                    if (deferredPlaystate !== null) {
                        const pending = deferredPlaystate;

                        deferredPlaystate = null;
                        await pending.promise;
                    }

                    if (command === 'PlayPause') {
                        currentPaused = !currentPaused;
                    } else if (command === 'NextTrack') {
                        currentTitle = 'Dune: Part Two';
                        currentPaused = false;
                    }
                },
                sendSessionCommand: (
                    _sessionId: string,
                    name: string,
                    args?: Readonly<Record<string, string>>
                ): Promise<void> => {
                    if (name === 'SetAudioStreamIndex') {
                        currentAudioIndex = Number(args?.['Index'] ?? '1');
                    } else if (name === 'SetSubtitleStreamIndex') {
                        currentSubtitleIndex = Number(args?.['Index'] ?? '-1');
                    }

                    return Promise.resolve();
                }
            });
        };

        const app = mountSettingsApp({
            clientVersion: '4.7.0',
            createClient: createStubClient,
            doc: document,
            fetchFn: fetchMock
        });

        getTypedEl('#auth-mode-token', HTMLButtonElement).click();
        getTypedEl('#live-remote-toggle', HTMLInputElement).checked = true;
        getTypedEl('#server-url', HTMLInputElement).value = 'https://jf.local';
        getTypedEl('#api-token', HTMLInputElement).value = 'tok-refresh';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();

        expect(sessionFetchCount).toBe(1);
        expect(getEl('#remote-session-info').textContent).toBe(
            'Living Room TV · v4.7.0 · Playing: Dune [DirectPlay]'
        );

        // 1. PlayPause triggers immediate background refresh, updates session readout to Paused, and preserves success banner
        getTypedEl('#remote-play-pause-btn', HTMLButtonElement).click();
        await flushAsync();
        expect(sessionFetchCount).toBe(2);
        expect(getEl('#remote-session-info').textContent).toBe(
            'Living Room TV · v4.7.0 · Paused: Dune [DirectPlay]'
        );
        expect(getEl('#status-banner').textContent).toBe(
            'Toggled Play / Pause on Living Room TV.'
        );

        // 2. Failed background refresh never overwrites the transport command success status banner
        failNextSessionFetch = true;
        getTypedEl('#remote-next-btn', HTMLButtonElement).click();
        await flushAsync();
        expect(sessionFetchCount).toBe(3);
        expect(getEl('#status-banner').textContent).toBe(
            'Skipped to next track on Living Room TV.'
        );
        expect(
            getEl('#status-banner').classList.contains('statusSuccess')
        ).toBe(true);

        // 3. Track switch and subtitle sync offset also trigger immediate background refresh
        const audioSelect = getTypedEl(
            '#remote-audio-select',
            HTMLSelectElement
        );

        audioSelect.value = '2';
        audioSelect.dispatchEvent(new Event('change'));
        await flushAsync();
        expect(sessionFetchCount).toBe(4);
        expect(audioSelect.value).toBe('2');
        expect(getEl('#remote-session-info').textContent).toBe(
            'Living Room TV · v4.7.0 · Playing: Dune: Part Two [DirectPlay]'
        );

        getTypedEl('#remote-sub-offset-fwd-btn', HTMLButtonElement).click();
        await flushAsync();
        expect(sessionFetchCount).toBe(5);
        expect(getEl('#status-banner').textContent).toBe(
            'Shifted subtitle sync by +0.5s on Living Room TV.'
        );

        // 4. Deduplication: while a background refresh is still in flight, a second transport command does NOT issue a duplicate refresh
        const inFlightRefresh = createDeferredResponse();

        deferredSessionFetch = inFlightRefresh;
        getTypedEl('#remote-play-pause-btn', HTMLButtonElement).click();
        await flushAsync();
        expect(sessionFetchCount).toBe(6);
        expect(app.getState().busy).toBe(false);

        getTypedEl('#remote-play-pause-btn', HTMLButtonElement).click();
        await flushAsync();
        expect(sessionFetchCount).toBe(6);

        inFlightRefresh.resolve(new Response(null, { status: 200 }));
        await flushAsync();

        // 5. Manual Refresh TVs aborts any stale in-flight background refresh so it cannot overwrite newer results
        const staleRefresh = createDeferredResponse();

        deferredSessionFetch = staleRefresh;
        getTypedEl('#remote-play-pause-btn', HTMLButtonElement).click();
        await flushAsync();
        expect(sessionFetchCount).toBe(7);

        currentTitle = 'Arrival';
        getTypedEl('#remote-refresh-btn', HTMLButtonElement).click();
        await flushAsync();
        expect(sessionFetchCount).toBe(8);
        expect(getEl('#remote-session-info').textContent).toContain('Arrival');

        currentTitle = 'Stale Title';
        staleRefresh.resolve(new Response(null, { status: 200 }));
        await flushAsync();
        expect(getEl('#remote-session-info').textContent).toContain('Arrival');

        // 6. Reconnect while a background refresh is in flight causes stale refresh to be ignored when liveRemote changes
        const staleReconnectRefresh = createDeferredResponse();

        deferredSessionFetch = staleReconnectRefresh;
        getTypedEl('#remote-play-pause-btn', HTMLButtonElement).click();
        await flushAsync();
        expect(sessionFetchCount).toBe(9);

        currentTitle = 'Blade Runner 2049';
        getTypedEl('#api-token', HTMLInputElement).value = 'tok-refresh-2';
        getTypedEl('#connection-form', HTMLFormElement).dispatchEvent(
            new Event('submit', { cancelable: true })
        );
        await flushAsync();
        expect(sessionFetchCount).toBe(10);
        expect(getEl('#remote-session-info').textContent).toContain(
            'Blade Runner 2049'
        );

        currentTitle = 'Should Be Ignored';
        staleReconnectRefresh.resolve(new Response(null, { status: 200 }));
        await flushAsync();
        expect(getEl('#remote-session-info').textContent).toContain(
            'Blade Runner 2049'
        );

        // 7. Pagehide during an in-flight playstate command clears liveRemote so background refresh is skipped safely
        const pendingPlay = createDeferredResponse();

        deferredPlaystate = pendingPlay;
        getTypedEl('#remote-play-pause-btn', HTMLButtonElement).click();
        window.dispatchEvent(new Event('pagehide'));

        const countBeforeResolve = sessionFetchCount;

        pendingPlay.resolve(new Response(null, { status: 204 }));
        await flushAsync();
        expect(sessionFetchCount).toBe(countBeforeResolve);

        app.dispose();
    });
});
