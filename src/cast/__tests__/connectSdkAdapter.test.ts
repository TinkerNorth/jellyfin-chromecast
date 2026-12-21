import { describe, expect, test } from 'vitest';
import {
    LEGACY_CONNECTSDK_NAMESPACE,
    parseLegacyMessage,
    TINKERNORTH_CUSTOM_NAMESPACE,
    translateLegacyMessage,
    translateTinkerNorthMessage
} from '../connectSdkAdapter';

describe('connectSdkAdapter', () => {
    test('exposes legacy ConnectSDK namespace and parses object/JSON payloads while rejecting malformed inputs', () => {
        expect(LEGACY_CONNECTSDK_NAMESPACE).toBe('urn:x-cast:com.connectsdk');

        expect(parseLegacyMessage(null)).toBeNull();
        expect(parseLegacyMessage(undefined)).toBeNull();
        expect(parseLegacyMessage(42)).toBeNull();
        expect(parseLegacyMessage([1, 2])).toBeNull();
        expect(parseLegacyMessage('{broken-json')).toBeNull();
        expect(parseLegacyMessage('null')).toBeNull();
        expect(parseLegacyMessage('42')).toBeNull();
        expect(parseLegacyMessage('[1,2]')).toBeNull();
        expect(parseLegacyMessage('"plain-string"')).toBeNull();

        const fromString = parseLegacyMessage(
            JSON.stringify({
                accessToken: 'tok-1',
                command: 'PlayNow',
                locale: 'de-DE',
                maxBitrate: 15_000_000,
                options: { items: [{ Id: 'm-1' }] },
                receiverName: null,
                serverAddress: 'https://jf.local',
                subtitleAppearance: {
                    dropShadow: 'uniform',
                    fontSize: 'large',
                    textBackground: '#000000',
                    textColor: '#FFFFFF',
                    verticalPosition: -2
                }
            })
        );

        expect(fromString).toStrictEqual({
            accessToken: 'tok-1',
            command: 'PlayNow',
            locale: 'de-DE',
            maxBitrate: 15_000_000,
            options: { items: [{ Id: 'm-1' }] },
            receiverName: null,
            serverAddress: 'https://jf.local',
            subtitleAppearance: {
                dropShadow: 'uniform',
                fontSize: 'large',
                textBackground: '#000000',
                textColor: '#FFFFFF',
                verticalPosition: -2
            }
        });
        expect(Object.isFrozen(fromString)).toBe(true);
        expect(Object.isFrozen(fromString?.options)).toBe(true);
        expect(Object.isFrozen(fromString?.subtitleAppearance)).toBe(true);

        const fromObject = parseLegacyMessage({
            accessToken: 123,
            command: 'Identify',
            locale: 456,
            maxBitrate: Number.POSITIVE_INFINITY,
            options: ['not-a-record'],
            receiverName: 999,
            serverAddress: 'https://jf.local',
            subtitleAppearance: 'not-an-object'
        });

        expect(fromObject).toStrictEqual({
            command: 'Identify',
            options: {},
            serverAddress: 'https://jf.local'
        });

        const withInvalidNested = parseLegacyMessage({
            accessToken: 'tok-2',
            command: 'Stop',
            maxBitrate: Number.NaN,
            receiverName: 'Bedroom TV',
            serverAddress: 'https://jf.local',
            subtitleAppearance: {
                dropShadow: 12,
                fontSize: null,
                textBackground: false,
                textColor: [],
                verticalPosition: Number.NaN
            }
        });

        expect(withInvalidNested).toStrictEqual({
            accessToken: 'tok-2',
            command: 'Stop',
            options: {},
            receiverName: 'Bedroom TV',
            serverAddress: 'https://jf.local',
            subtitleAppearance: {}
        });
    });

    test('validates required auth fields, forwards locale, and resolves receiverName fallback to sender ID', () => {
        const missingAuthCases = [
            {
                accessToken: 'tok-1',
                options: {},
                serverAddress: 'https://jf.local'
            },
            {
                command: 'PlayNow',
                options: {},
                serverAddress: 'https://jf.local'
            },
            {
                accessToken: 'tok-1',
                command: 'PlayNow',
                options: {}
            }
        ];

        for (const payload of missingAuthCases) {
            const res = translateLegacyMessage(payload, 'sender-1', '3.0.0', 0);

            expect(res).toStrictEqual({
                error: 'Missing one or more required params - command,options,userId,accessToken,serverAddress',
                kind: 'error'
            });
        }

        for (const badServerAddress of [
            'javascript:alert(1)',
            'data:text/plain,x',
            'file:///etc/passwd',
            'ftp://jf.local',
            'not-a-valid-url'
        ]) {
            const res = translateLegacyMessage(
                {
                    accessToken: 'tok-1',
                    command: 'PlayNow',
                    options: {},
                    serverAddress: badServerAddress
                },
                'sender-1',
                '3.0.0',
                0
            );

            expect(res).toStrictEqual({
                error: 'Invalid serverAddress protocol',
                kind: 'error'
            });
            expect(Object.isFrozen(res)).toBe(true);
        }

        const fromEmptyObj = parseLegacyMessage({});

        expect(fromEmptyObj).toStrictEqual({ options: {} });

        const withFallback = translateLegacyMessage(
            {
                accessToken: 'tok-1',
                command: 'Identify',
                locale: 'fr-FR',
                options: {},
                receiverName: null,
                serverAddress: 'https://jf.local',
                subtitleAppearance: {
                    fontSize: 'large',
                    textColor: '#FFFFFF'
                }
            },
            'sender-fallback',
            '3.0.0',
            18
        );

        expect(withFallback.kind).toBe('events');

        if (withFallback.kind === 'events') {
            expect(withFallback.events[0]).toStrictEqual({
                auth: {
                    accessToken: 'tok-1',
                    clientVersion: '3.0.0',
                    deviceId: 'sender-fallback',
                    deviceName: 'Google Cast',
                    serverAddress: 'https://jf.local'
                },
                locale: 'fr-FR',
                subtitleAppearance: {
                    fontSize: 'large',
                    textColor: '#FFFFFF'
                },
                type: 'Authenticate'
            });
            expect(withFallback.events[1]).toStrictEqual({
                currentMediaTimeSec: 18,
                type: 'IdentifyRequested'
            });
        }
    });

    test('translates queue playback, shuffle, instant mix, and content display commands including missing option guards', () => {
        const base = {
            accessToken: 'tok-1',
            maxBitrate: 12_000_000,
            receiverName: 'Living Room',
            serverAddress: 'https://jf.local'
        };

        for (const mode of ['PlayNow', 'PlayNext', 'PlayLast'] as const) {
            const res = translateLegacyMessage(
                {
                    ...base,
                    command: mode,
                    options: {
                        audioStreamIndex: 1,
                        items: [{ Id: 'm-1' }, null, 'bad', [1], { Id: 'm-2' }],
                        liveStreamId: 'live-7',
                        mediaSourceId: 'src-9',
                        startIndex: 1,
                        startPositionTicks: 50_000_000,
                        subtitleStreamIndex: 3
                    }
                },
                'sender-1',
                '3.0.0',
                0
            );

            expect(res.kind).toBe('events');

            if (res.kind === 'events') {
                expect(res.events[1]).toStrictEqual({
                    mode,
                    options: {
                        audioStreamIndex: 1,
                        items: [{ Id: 'm-1' }, { Id: 'm-2' }],
                        liveStreamId: 'live-7',
                        mediaSourceId: 'src-9',
                        startIndex: 1,
                        startPositionTicks: 50_000_000,
                        subtitleStreamIndex: 3
                    },
                    type: 'PlayRequested'
                });
            }
        }

        const nonArrayItems = translateLegacyMessage(
            {
                ...base,
                command: 'PlayNow',
                options: { items: 'invalid' }
            },
            'sender-1',
            '3.0.0',
            0
        );

        expect(nonArrayItems.kind).toBe('events');

        if (nonArrayItems.kind === 'events') {
            expect(nonArrayItems.events[1]).toMatchObject({
                mode: 'PlayNow',
                options: { items: [] },
                type: 'PlayRequested'
            });
        }

        const shuffleValid = translateLegacyMessage(
            {
                ...base,
                command: 'Shuffle',
                options: { items: [{ Id: 'a-1' }] }
            },
            'sender-1',
            '3.0.0',
            0
        );
        const shuffleEmpty = translateLegacyMessage(
            { ...base, command: 'Shuffle', options: { items: [] } },
            'sender-1',
            '3.0.0',
            0
        );
        const mixValid = translateLegacyMessage(
            {
                ...base,
                command: 'InstantMix',
                options: { items: [{ Id: 'alb-1' }] }
            },
            'sender-1',
            '3.0.0',
            0
        );
        const mixEmpty = translateLegacyMessage(
            { ...base, command: 'InstantMix', options: {} },
            'sender-1',
            '3.0.0',
            0
        );

        expect(
            shuffleValid.kind === 'events' ? shuffleValid.events[1]?.type : null
        ).toBe('ShuffleRequested');
        expect(
            shuffleEmpty.kind === 'events' ? shuffleEmpty.events : []
        ).toHaveLength(1);
        expect(
            mixValid.kind === 'events' ? mixValid.events[1]?.type : null
        ).toBe('InstantMixRequested');
        expect(mixEmpty.kind === 'events' ? mixEmpty.events : []).toHaveLength(
            1
        );

        const displayValid = translateLegacyMessage(
            {
                ...base,
                command: 'DisplayContent',
                options: { ItemId: 'item-42' }
            },
            'sender-1',
            '3.0.0',
            0
        );
        const displayMissing = translateLegacyMessage(
            { ...base, command: 'DisplayContent', options: { ItemId: '' } },
            'sender-1',
            '3.0.0',
            0
        );

        expect(
            displayValid.kind === 'events' ? displayValid.events[1] : null
        ).toStrictEqual({
            itemId: 'item-42',
            type: 'DisplayContentRequested'
        });
        expect(
            displayMissing.kind === 'events' ? displayMissing.events : []
        ).toHaveLength(1);
    });

    test('translates transport, track selection, playback rate, media source, chapter, queue management, repeat mode, sender-managed, and unknown commands', () => {
        const base = {
            accessToken: 'tok-1',
            receiverName: 'Living Room',
            serverAddress: 'https://jf.local'
        };

        const audioZero = translateLegacyMessage(
            { ...base, command: 'SetAudioStreamIndex', options: { index: 0 } },
            'sender-1',
            '3.0.0',
            25
        );
        const audioMissing = translateLegacyMessage(
            {
                ...base,
                command: 'SetAudioStreamIndex',
                options: { index: '2' }
            },
            'sender-1',
            '3.0.0',
            25
        );

        expect(
            audioZero.kind === 'events' ? audioZero.events[1] : null
        ).toStrictEqual({
            currentMediaTimeSec: 25,
            index: 0,
            type: 'SetAudioStreamIndexRequested'
        });
        expect(
            audioMissing.kind === 'events' ? audioMissing.events : []
        ).toHaveLength(1);

        const subValid = translateLegacyMessage(
            {
                ...base,
                command: 'SetSubtitleStreamIndex',
                options: { index: 3 }
            },
            'sender-1',
            '3.0.0',
            30
        );
        const subNull = translateLegacyMessage(
            {
                ...base,
                command: 'SetSubtitleStreamIndex',
                options: { index: null }
            },
            'sender-1',
            '3.0.0',
            30
        );
        const subNaN = translateLegacyMessage(
            {
                ...base,
                command: 'SetSubtitleStreamIndex',
                options: { index: Number.NaN }
            },
            'sender-1',
            '3.0.0',
            30
        );

        expect(
            subValid.kind === 'events' ? subValid.events[1] : null
        ).toStrictEqual({
            currentMediaTimeSec: 30,
            index: 3,
            type: 'SetSubtitleStreamIndexRequested'
        });
        expect(
            subNull.kind === 'events' ? subNull.events[1] : null
        ).toStrictEqual({
            currentMediaTimeSec: 30,
            index: null,
            type: 'SetSubtitleStreamIndexRequested'
        });
        expect(
            subNaN.kind === 'events' ? subNaN.events[1] : null
        ).toStrictEqual({
            currentMediaTimeSec: 30,
            index: null,
            type: 'SetSubtitleStreamIndexRequested'
        });

        const rateFromRate = translateLegacyMessage(
            { ...base, command: 'SetPlaybackRate', options: { rate: 1.5 } },
            'sender-1',
            '3.0.0',
            10
        );
        const rateFromPlaybackRate = translateLegacyMessage(
            {
                ...base,
                command: 'SetPlaybackRate',
                options: { playbackRate: 0.75 }
            },
            'sender-1',
            '3.0.0',
            10
        );
        const rateInvalid = translateLegacyMessage(
            { ...base, command: 'SetPlaybackRate', options: { rate: 0 } },
            'sender-1',
            '3.0.0',
            10
        );
        const rateMissing = translateLegacyMessage(
            { ...base, command: 'SetPlaybackRate', options: {} },
            'sender-1',
            '3.0.0',
            10
        );

        expect(
            rateFromRate.kind === 'events' ? rateFromRate.events[1] : null
        ).toStrictEqual({
            playbackRate: 1.5,
            type: 'SetPlaybackRateRequested'
        });
        expect(
            rateFromPlaybackRate.kind === 'events'
                ? rateFromPlaybackRate.events[1]
                : null
        ).toStrictEqual({
            playbackRate: 0.75,
            type: 'SetPlaybackRateRequested'
        });
        expect(
            rateInvalid.kind === 'events' ? rateInvalid.events : []
        ).toHaveLength(1);
        expect(
            rateMissing.kind === 'events' ? rateMissing.events : []
        ).toHaveLength(1);

        const mediaSourceValid = translateLegacyMessage(
            {
                ...base,
                command: 'SetMediaSourceId',
                options: { mediaSourceId: 'src-4k' }
            },
            'sender-1',
            '3.0.0',
            44
        );
        const mediaSourceEmpty = translateLegacyMessage(
            {
                ...base,
                command: 'SetMediaSourceId',
                options: { mediaSourceId: '' }
            },
            'sender-1',
            '3.0.0',
            44
        );

        expect(
            mediaSourceValid.kind === 'events'
                ? mediaSourceValid.events[1]
                : null
        ).toStrictEqual({
            currentMediaTimeSec: 44,
            mediaSourceId: 'src-4k',
            type: 'SetMediaSourceIdRequested'
        });
        expect(
            mediaSourceEmpty.kind === 'events' ? mediaSourceEmpty.events : []
        ).toHaveLength(1);

        const removeValid = translateLegacyMessage(
            { ...base, command: 'RemoveFromQueue', options: { index: 2 } },
            'sender-1',
            '3.0.0',
            0
        );
        const removeInvalid = translateLegacyMessage(
            { ...base, command: 'RemoveFromQueue', options: { index: 'bad' } },
            'sender-1',
            '3.0.0',
            0
        );

        expect(
            removeValid.kind === 'events' ? removeValid.events[1] : null
        ).toStrictEqual({
            index: 2,
            type: 'RemoveQueueItemRequested'
        });
        expect(
            removeInvalid.kind === 'events' ? removeInvalid.events : []
        ).toHaveLength(1);

        const reorderValid = translateLegacyMessage(
            {
                ...base,
                command: 'ReorderQueue',
                options: { fromIndex: 0, toIndex: 3 }
            },
            'sender-1',
            '3.0.0',
            0
        );
        const reorderMissingFrom = translateLegacyMessage(
            { ...base, command: 'ReorderQueue', options: { toIndex: 3 } },
            'sender-1',
            '3.0.0',
            0
        );
        const reorderMissingTo = translateLegacyMessage(
            { ...base, command: 'ReorderQueue', options: { fromIndex: 0 } },
            'sender-1',
            '3.0.0',
            0
        );

        expect(
            reorderValid.kind === 'events' ? reorderValid.events[1] : null
        ).toStrictEqual({
            fromIndex: 0,
            toIndex: 3,
            type: 'ReorderQueueItemRequested'
        });
        expect(
            reorderMissingFrom.kind === 'events'
                ? reorderMissingFrom.events
                : []
        ).toHaveLength(1);
        expect(
            reorderMissingTo.kind === 'events' ? reorderMissingTo.events : []
        ).toHaveLength(1);

        const jumpValid = translateLegacyMessage(
            { ...base, command: 'JumpToQueueIndex', options: { index: 1 } },
            'sender-1',
            '3.0.0',
            0
        );
        const jumpInvalid = translateLegacyMessage(
            { ...base, command: 'JumpToQueueIndex', options: {} },
            'sender-1',
            '3.0.0',
            0
        );

        expect(
            jumpValid.kind === 'events' ? jumpValid.events[1] : null
        ).toStrictEqual({
            index: 1,
            type: 'JumpToQueueIndexRequested'
        });
        expect(
            jumpInvalid.kind === 'events' ? jumpInvalid.events : []
        ).toHaveLength(1);

        const seekAt45 = translateLegacyMessage(
            { ...base, command: 'Seek', options: { position: 45 } },
            'sender-1',
            '3.0.0',
            12
        );
        const seekDefault = translateLegacyMessage(
            { ...base, command: 'Seek', options: {} },
            'sender-1',
            '3.0.0',
            12
        );

        expect(
            seekAt45.kind === 'events' ? seekAt45.events[1] : null
        ).toStrictEqual({
            currentMediaTimeSec: 12,
            positionTicks: 450_000_000,
            type: 'SeekRequested'
        });
        expect(
            seekDefault.kind === 'events' ? seekDefault.events[1] : null
        ).toStrictEqual({
            currentMediaTimeSec: 12,
            positionTicks: 0,
            type: 'SeekRequested'
        });

        const repeatCases: readonly [unknown, string][] = [
            ['RepeatAll', 'RepeatAll'],
            ['RepeatOne', 'RepeatOne'],
            ['RepeatNone', 'RepeatNone'],
            ['RepeatUnknown', 'RepeatNone'],
            [undefined, 'RepeatNone']
        ];

        for (const [rawMode, expectedMode] of repeatCases) {
            const res = translateLegacyMessage(
                {
                    ...base,
                    command: 'SetRepeatMode',
                    options: { RepeatMode: rawMode }
                },
                'sender-1',
                '3.0.0',
                19
            );

            expect(res.kind === 'events' ? res.events[1] : null).toStrictEqual({
                currentMediaTimeSec: 19,
                repeatMode: expectedMode,
                type: 'SetRepeatModeRequested'
            });
        }

        const directCases: readonly [string, Record<string, unknown>][] = [
            ['NextTrack', { type: 'NextTrackRequested' }],
            ['PreviousTrack', { type: 'PreviousTrackRequested' }],
            [
                'NextChapter',
                { currentMediaTimeSec: 12, type: 'NextChapterRequested' }
            ],
            [
                'PreviousChapter',
                { currentMediaTimeSec: 12, type: 'PreviousChapterRequested' }
            ],
            ['ShuffleQueue', { type: 'ShuffleQueueRequested' }],
            ['Stop', { fromNativeCaf: false, type: 'StopRequested' }],
            ['PlayPause', { type: 'PlayPauseRequested' }],
            ['Pause', { type: 'PauseRequested' }],
            ['Unpause', { type: 'UnpauseRequested' }],
            [
                'SkipSegment',
                {
                    currentMediaTimeSec: 12,
                    type: 'SkipActiveSegmentRequested'
                }
            ],
            ['ToggleStats', { type: 'ToggleStatsRequested' }],
            [
                'UnknownCmd',
                { command: 'UnknownCmd', type: 'UnsupportedCommand' }
            ]
        ];

        for (const [command, expectedEvent] of directCases) {
            const res = translateLegacyMessage(
                { ...base, command, options: {} },
                'sender-1',
                '3.0.0',
                12
            );

            expect(res.kind === 'events' ? res.events[1] : null).toStrictEqual(
                expectedEvent
            );
        }

        for (const senderCmd of [
            'Mute',
            'Unmute',
            'ToggleMute',
            'SetVolume',
            'VolumeUp',
            'VolumeDown'
        ]) {
            const res = translateLegacyMessage(
                { ...base, command: senderCmd, options: {} },
                'sender-1',
                '3.0.0',
                0
            );

            expect(res.kind).toBe('events');

            if (res.kind === 'events') {
                expect(res.events).toHaveLength(1);
                expect(res.events[0]?.type).toBe('Authenticate');
            }
        }
    });

    test('exposes TinkerNorth custom namespace and translates valid and invalid TinkerNorth messages', () => {
        expect(TINKERNORTH_CUSTOM_NAMESPACE).toBe(
            'urn:x-cast:com.tinkernorth.jellyfin'
        );

        for (const badPayload of [
            null,
            undefined,
            42,
            [1, 2],
            '{broken',
            'null',
            '[1,2]',
            '"hello"'
        ]) {
            const result = translateTinkerNorthMessage(badPayload, 10);

            expect(result).toStrictEqual({
                error: 'Invalid TinkerNorth message payload',
                kind: 'error'
            });
            expect(Object.isFrozen(result)).toBe(true);
        }

        expect(translateTinkerNorthMessage({}, 10)).toStrictEqual({
            error: 'Missing TinkerNorth command',
            kind: 'error'
        });
        expect(translateTinkerNorthMessage({ command: 123 }, 10)).toStrictEqual(
            {
                error: 'Missing TinkerNorth command',
                kind: 'error'
            }
        );

        expect(
            translateTinkerNorthMessage({ command: 'UnknownAction' }, 10)
        ).toStrictEqual({
            error: 'Unsupported TinkerNorth command: UnknownAction',
            kind: 'error'
        });

        const mutablePrefs = {
            autoSkipIntro: false,
            maxBitrateCap: 20_000_000
        };
        const updateFromObj = translateTinkerNorthMessage(
            { command: 'UpdatePreferences', preferences: mutablePrefs },
            5
        );

        mutablePrefs.autoSkipIntro = true;

        expect(updateFromObj).toStrictEqual({
            events: [
                {
                    patch: {
                        autoSkipIntro: false,
                        maxBitrateCap: 20_000_000
                    },
                    type: 'UpdatePreferencesRequested'
                }
            ],
            kind: 'events'
        });
        expect(Object.isFrozen(updateFromObj)).toBe(true);

        if (updateFromObj.kind === 'events') {
            expect(Object.isFrozen(updateFromObj.events)).toBe(true);
            expect(Object.isFrozen(updateFromObj.events[0])).toBe(true);

            const firstEvent = updateFromObj.events[0];

            if (firstEvent?.type === 'UpdatePreferencesRequested') {
                expect(Object.isFrozen(firstEvent.patch)).toBe(true);
            }
        }

        const updateFromJson = translateTinkerNorthMessage(
            JSON.stringify({
                command: 'UpdatePreferences',
                preferences: {
                    enableHdr: false,
                    invalidTheme: 'bad',
                    tvTheme: 'OLED',
                    unknownKey: 'stripped'
                }
            }),
            5
        );

        expect(updateFromJson).toStrictEqual({
            events: [
                {
                    patch: { enableHdr: false, tvTheme: 'oled' },
                    type: 'UpdatePreferencesRequested'
                }
            ],
            kind: 'events'
        });

        expect(
            translateTinkerNorthMessage(
                {
                    command: 'UpdatePreferences',
                    preferences: {
                        constructor: 'polluted',
                        unknownOnly: true
                    }
                },
                5
            )
        ).toStrictEqual({
            events: [
                {
                    patch: {},
                    type: 'UpdatePreferencesRequested'
                }
            ],
            kind: 'events'
        });

        for (const badPrefs of [undefined, null, 'bad', 99, ['a']]) {
            expect(
                translateTinkerNorthMessage(
                    { command: 'UpdatePreferences', preferences: badPrefs },
                    5
                )
            ).toStrictEqual({
                error: 'UpdatePreferences requires a preferences object',
                kind: 'error'
            });
        }

        expect(
            translateTinkerNorthMessage({ command: 'SkipSegment' }, 77.5)
        ).toStrictEqual({
            events: [
                {
                    currentMediaTimeSec: 77.5,
                    type: 'SkipActiveSegmentRequested'
                }
            ],
            kind: 'events'
        });
        expect(
            translateTinkerNorthMessage(
                JSON.stringify({ command: 'SkipSegment' }),
                0
            )
        ).toStrictEqual({
            events: [
                {
                    currentMediaTimeSec: 0,
                    type: 'SkipActiveSegmentRequested'
                }
            ],
            kind: 'events'
        });

        expect(
            translateTinkerNorthMessage({ command: 'ToggleStats' }, 15)
        ).toStrictEqual({
            events: [{ type: 'ToggleStatsRequested' }],
            kind: 'events'
        });
        expect(
            translateTinkerNorthMessage(
                JSON.stringify({ command: 'ToggleStats' }),
                15
            )
        ).toStrictEqual({
            events: [{ type: 'ToggleStatsRequested' }],
            kind: 'events'
        });

        expect(
            translateTinkerNorthMessage(
                { command: 'SetPlaybackRate', rate: 1.5 },
                15
            )
        ).toStrictEqual({
            events: [{ playbackRate: 1.5, type: 'SetPlaybackRateRequested' }],
            kind: 'events'
        });
        expect(
            translateTinkerNorthMessage(
                { command: 'SetPlaybackRate', options: { playbackRate: 2 } },
                15
            )
        ).toStrictEqual({
            events: [{ playbackRate: 2, type: 'SetPlaybackRateRequested' }],
            kind: 'events'
        });
        expect(
            translateTinkerNorthMessage(
                { command: 'SetPlaybackRate', rate: 0 },
                15
            )
        ).toStrictEqual({
            error: 'SetPlaybackRate requires a positive numeric rate',
            kind: 'error'
        });
        expect(
            translateTinkerNorthMessage({ command: 'SetPlaybackRate' }, 15)
        ).toStrictEqual({
            error: 'SetPlaybackRate requires a positive numeric rate',
            kind: 'error'
        });

        expect(
            translateTinkerNorthMessage({ command: 'NextChapter' }, 33)
        ).toStrictEqual({
            events: [{ currentMediaTimeSec: 33, type: 'NextChapterRequested' }],
            kind: 'events'
        });
        expect(
            translateTinkerNorthMessage({ command: 'PreviousChapter' }, 33)
        ).toStrictEqual({
            events: [
                { currentMediaTimeSec: 33, type: 'PreviousChapterRequested' }
            ],
            kind: 'events'
        });

        expect(
            translateTinkerNorthMessage(
                { command: 'SetMediaSourceId', mediaSourceId: 'ver-hdr' },
                55
            )
        ).toStrictEqual({
            events: [
                {
                    currentMediaTimeSec: 55,
                    mediaSourceId: 'ver-hdr',
                    type: 'SetMediaSourceIdRequested'
                }
            ],
            kind: 'events'
        });
        expect(
            translateTinkerNorthMessage(
                { command: 'SetMediaSourceId', mediaSourceId: '' },
                55
            )
        ).toStrictEqual({
            error: 'SetMediaSourceId requires a mediaSourceId string',
            kind: 'error'
        });

        expect(
            translateTinkerNorthMessage(
                { command: 'RemoveFromQueue', index: 4 },
                0
            )
        ).toStrictEqual({
            events: [{ index: 4, type: 'RemoveQueueItemRequested' }],
            kind: 'events'
        });
        expect(
            translateTinkerNorthMessage({ command: 'RemoveFromQueue' }, 0)
        ).toStrictEqual({
            error: 'RemoveFromQueue requires a numeric index',
            kind: 'error'
        });

        expect(
            translateTinkerNorthMessage(
                { command: 'ReorderQueue', fromIndex: 1, toIndex: 4 },
                0
            )
        ).toStrictEqual({
            events: [
                { fromIndex: 1, toIndex: 4, type: 'ReorderQueueItemRequested' }
            ],
            kind: 'events'
        });
        expect(
            translateTinkerNorthMessage(
                { command: 'ReorderQueue', fromIndex: 1 },
                0
            )
        ).toStrictEqual({
            error: 'ReorderQueue requires numeric fromIndex and toIndex',
            kind: 'error'
        });
        expect(
            translateTinkerNorthMessage(
                { command: 'ReorderQueue', toIndex: 4 },
                0
            )
        ).toStrictEqual({
            error: 'ReorderQueue requires numeric fromIndex and toIndex',
            kind: 'error'
        });

        expect(
            translateTinkerNorthMessage(
                { command: 'JumpToQueueIndex', index: 2 },
                0
            )
        ).toStrictEqual({
            events: [{ index: 2, type: 'JumpToQueueIndexRequested' }],
            kind: 'events'
        });
        expect(
            translateTinkerNorthMessage({ command: 'JumpToQueueIndex' }, 0)
        ).toStrictEqual({
            error: 'JumpToQueueIndex requires a numeric index',
            kind: 'error'
        });

        expect(
            translateTinkerNorthMessage({ command: 'ShuffleQueue' }, 0)
        ).toStrictEqual({
            events: [{ type: 'ShuffleQueueRequested' }],
            kind: 'events'
        });

        expect(
            translateTinkerNorthMessage(
                {
                    command: 'SetSleepTimer',
                    options: { minutes: 30, mode: 'minutes' }
                },
                0
            )
        ).toStrictEqual({
            events: [
                {
                    minutes: 30,
                    mode: 'minutes',
                    type: 'SleepTimerRequested'
                }
            ],
            kind: 'events'
        });
        expect(
            translateTinkerNorthMessage(
                { command: 'SetSleepTimer', mode: 'end_of_item' },
                0
            )
        ).toStrictEqual({
            events: [{ mode: 'end_of_item', type: 'SleepTimerRequested' }],
            kind: 'events'
        });
        expect(
            translateTinkerNorthMessage(
                {
                    command: 'SetSleepTimer',
                    options: { minutes: Number.NaN, mode: 'off' }
                },
                0
            )
        ).toStrictEqual({
            events: [{ mode: 'off', type: 'SleepTimerRequested' }],
            kind: 'events'
        });

        for (const badMode of [undefined, null, 'hourly', 15]) {
            expect(
                translateTinkerNorthMessage(
                    { command: 'SetSleepTimer', options: { mode: badMode } },
                    0
                )
            ).toStrictEqual({
                error: 'SetSleepTimer requires a valid mode (off, minutes, or end_of_item)',
                kind: 'error'
            });
        }

        expect(
            translateTinkerNorthMessage({ command: 'ReloadPreferences' }, 0)
        ).toStrictEqual({
            events: [{ type: 'ReloadPreferencesRequested' }],
            kind: 'events'
        });

        const previewValid = translateTinkerNorthMessage(
            {
                command: 'PreviewPreferences',
                options: {
                    ambientClock24h: true,
                    tvTheme: 'oled',
                    unknownKey: 'ignored'
                }
            },
            0
        );

        expect(previewValid).toStrictEqual({
            events: [
                {
                    patch: {
                        ambientClock24h: true,
                        tvTheme: 'oled'
                    },
                    type: 'PreviewPreferencesRequested'
                }
            ],
            kind: 'events'
        });
        expect(Object.isFrozen(previewValid)).toBe(true);

        if (
            previewValid.kind === 'events' &&
            previewValid.events[0]?.type === 'PreviewPreferencesRequested'
        ) {
            expect(Object.isFrozen(previewValid.events[0].patch)).toBe(true);
        }

        expect(
            translateTinkerNorthMessage(
                { command: 'PreviewPreferences', options: {} },
                0
            )
        ).toStrictEqual({
            events: [{ patch: {}, type: 'PreviewPreferencesRequested' }],
            kind: 'events'
        });

        for (const badOptions of [undefined, null, 'bad', 42, ['a']]) {
            expect(
                translateTinkerNorthMessage(
                    { command: 'PreviewPreferences', options: badOptions },
                    0
                )
            ).toStrictEqual({
                error: 'PreviewPreferences requires an options object',
                kind: 'error'
            });
        }

        const subOffsetAbsolute = translateTinkerNorthMessage(
            { command: 'SetSubtitleOffset', offsetMs: 1_500 },
            0
        );

        expect(subOffsetAbsolute).toStrictEqual({
            events: [
                {
                    offsetMs: 1_500,
                    type: 'SetSubtitleOffsetRequested'
                }
            ],
            kind: 'events'
        });
        expect(Object.isFrozen(subOffsetAbsolute)).toBe(true);

        if (subOffsetAbsolute.kind === 'events') {
            expect(Object.isFrozen(subOffsetAbsolute.events)).toBe(true);
            expect(Object.isFrozen(subOffsetAbsolute.events[0])).toBe(true);
        }

        expect(
            translateTinkerNorthMessage(
                { command: 'SetSubtitleOffset', options: { offsetMs: 0 } },
                0
            )
        ).toStrictEqual({
            events: [{ offsetMs: 0, type: 'SetSubtitleOffsetRequested' }],
            kind: 'events'
        });

        expect(
            translateTinkerNorthMessage(
                { command: 'SetSubtitleOffset', deltaMs: -500 },
                0
            )
        ).toStrictEqual({
            events: [{ deltaMs: -500, type: 'SetSubtitleOffsetRequested' }],
            kind: 'events'
        });

        expect(
            translateTinkerNorthMessage(
                {
                    command: 'SetSubtitleOffset',
                    options: { deltaMs: ' 250 ', offsetMs: '-1000' }
                },
                0
            )
        ).toStrictEqual({
            events: [
                {
                    deltaMs: 250,
                    offsetMs: -1_000,
                    type: 'SetSubtitleOffsetRequested'
                }
            ],
            kind: 'events'
        });

        for (const invalidOffsetPayload of [
            { command: 'SetSubtitleOffset' },
            { command: 'SetSubtitleOffset', offsetMs: Number.NaN },
            { command: 'SetSubtitleOffset', deltaMs: Number.POSITIVE_INFINITY },
            { command: 'SetSubtitleOffset', offsetMs: '' },
            { command: 'SetSubtitleOffset', deltaMs: '   ' },
            { command: 'SetSubtitleOffset', offsetMs: 'not-a-number' },
            { command: 'SetSubtitleOffset', deltaMs: 'Infinity' },
            { command: 'SetSubtitleOffset', deltaMs: null, offsetMs: true }
        ]) {
            expect(
                translateTinkerNorthMessage(invalidOffsetPayload, 0)
            ).toStrictEqual({
                error: 'SetSubtitleOffset requires a finite numeric offsetMs or deltaMs',
                kind: 'error'
            });
        }
    });
});
