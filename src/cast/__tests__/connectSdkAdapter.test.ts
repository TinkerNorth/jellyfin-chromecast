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

        // Non-object and malformed JSON inputs
        expect(parseLegacyMessage(null)).toBeNull();
        expect(parseLegacyMessage(undefined)).toBeNull();
        expect(parseLegacyMessage(42)).toBeNull();
        expect(parseLegacyMessage([1, 2])).toBeNull();
        expect(parseLegacyMessage('{broken-json')).toBeNull();
        expect(parseLegacyMessage('null')).toBeNull();
        expect(parseLegacyMessage('42')).toBeNull();
        expect(parseLegacyMessage('[1,2]')).toBeNull();
        expect(parseLegacyMessage('"plain-string"')).toBeNull();

        // JSON string payload with full subtitleAppearance and null receiverName
        const fromString = parseLegacyMessage(
            JSON.stringify({
                accessToken: 'tok-1',
                command: 'PlayNow',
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

        // Plain object payload with invalid/missing optional fields
        const fromObject = parseLegacyMessage({
            accessToken: 123,
            command: 'Identify',
            maxBitrate: Number.POSITIVE_INFINITY,
            options: ['not-a-record'],
            receiverName: 999,
            serverAddress: 'https://jf.local',
            subtitleAppearance: 'not-an-object'
        });

        expect(fromObject).toStrictEqual({
            accessToken: undefined,
            command: 'Identify',
            maxBitrate: undefined,
            options: {},
            receiverName: undefined,
            serverAddress: 'https://jf.local',
            subtitleAppearance: undefined
        });

        // NaN maxBitrate and invalid nested subtitleAppearance property types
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
            maxBitrate: undefined,
            options: {},
            receiverName: 'Bedroom TV',
            serverAddress: 'https://jf.local',
            subtitleAppearance: {
                dropShadow: undefined,
                fontSize: undefined,
                textBackground: undefined,
                textColor: undefined,
                verticalPosition: undefined
            }
        });
    });

    test('validates required auth fields and resolves receiverName fallback to sender ID', () => {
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

        const withFallback = translateLegacyMessage(
            {
                accessToken: 'tok-1',
                command: 'Identify',
                options: {},
                receiverName: null,
                serverAddress: 'https://jf.local'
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
                maxBitrate: undefined,
                subtitleAppearance: undefined,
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

        // Queue modes: PlayNow, PlayNext, PlayLast with full PlayOptions + non-record item filtering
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

        // Non-array items defaults to empty items list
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

        // Shuffle & InstantMix with valid item vs empty items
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

        // DisplayContent with ItemId vs missing/empty ItemId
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

    test('translates transport, track selection, repeat mode, sender-managed, and unknown commands', () => {
        const base = {
            accessToken: 'tok-1',
            receiverName: 'Living Room',
            serverAddress: 'https://jf.local'
        };

        // Audio stream index: valid (including 0) vs missing/invalid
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

        // Subtitle stream index: finite number vs null/invalid/non-finite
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

        // Seek: numeric position vs missing position defaulting to 0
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

        // Repeat modes: RepeatAll, RepeatOne, RepeatNone, unrecognized, omitted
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

        // Remaining direct commands & unknown command
        const directCases: readonly [string, Record<string, unknown>][] = [
            ['NextTrack', { type: 'NextTrackRequested' }],
            ['PreviousTrack', { type: 'PreviousTrackRequested' }],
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

        // Sender-managed volume commands emit only Authenticate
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

        // Malformed payloads (primitives, arrays, broken JSON, non-object JSON)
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

        // Missing or non-string command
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

        // Unknown command
        expect(
            translateTinkerNorthMessage({ command: 'UnknownAction' }, 10)
        ).toStrictEqual({
            error: 'Unsupported TinkerNorth command: UnknownAction',
            kind: 'error'
        });

        // UpdatePreferences: plain object, JSON string, immutability, and invalid preferences field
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
                preferences: { enableHdr: false }
            }),
            5
        );

        expect(updateFromJson).toStrictEqual({
            events: [
                {
                    patch: { enableHdr: false },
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

        // SkipSegment from object and JSON string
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

        // ToggleStats from object and JSON string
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
    });
});
