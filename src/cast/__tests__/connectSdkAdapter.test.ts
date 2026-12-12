import { describe, expect, test } from 'vitest';
import {
    parseLegacyMessage,
    translateLegacyMessage
} from '../connectSdkAdapter';

describe('connectSdkAdapter', () => {
    test('parses object and JSON string payloads and rejects invalid inputs', () => {
        expect(parseLegacyMessage(null)).toBeNull();
        expect(parseLegacyMessage(42)).toBeNull();
        expect(parseLegacyMessage([1, 2])).toBeNull();
        expect(parseLegacyMessage('{broken-json')).toBeNull();

        const fromString = parseLegacyMessage(
            JSON.stringify({
                accessToken: 'tok-1',
                command: 'PlayNow',
                maxBitrate: 15_000_000,
                options: { items: [{ Id: 'm-1' }] },
                receiverName: null,
                serverAddress: 'https://jf.local',
                subtitleAppearance: { fontSize: 'large' }
            })
        );

        expect(fromString).toMatchObject({
            accessToken: 'tok-1',
            command: 'PlayNow',
            maxBitrate: 15_000_000,
            receiverName: null,
            serverAddress: 'https://jf.local',
            subtitleAppearance: { fontSize: 'large' }
        });
    });

    test('validates required auth parameters and translates all supported commands', () => {
        const missing = translateLegacyMessage(
            { command: 'PlayNow', options: {} },
            'sender-1',
            '3.0.0',
            0
        );

        expect(missing.kind).toBe('error');

        const base = {
            accessToken: 'tok-1',
            receiverName: 'Living Room',
            serverAddress: 'https://jf.local'
        };

        const cases: [string, Record<string, unknown>, string][] = [
            ['PlayNow', { items: [{ Id: 'm-1' }] }, 'PlayRequested'],
            ['PlayNext', { items: [{ Id: 'm-1' }] }, 'PlayRequested'],
            ['PlayLast', { items: [{ Id: 'm-1' }] }, 'PlayRequested'],
            ['Shuffle', { items: [{ Id: 'm-1' }] }, 'ShuffleRequested'],
            ['InstantMix', { items: [{ Id: 'm-1' }] }, 'InstantMixRequested'],
            ['DisplayContent', { ItemId: 'm-1' }, 'DisplayContentRequested'],
            ['NextTrack', {}, 'NextTrackRequested'],
            ['PreviousTrack', {}, 'PreviousTrackRequested'],
            [
                'SetAudioStreamIndex',
                { index: 2 },
                'SetAudioStreamIndexRequested'
            ],
            [
                'SetSubtitleStreamIndex',
                { index: 3 },
                'SetSubtitleStreamIndexRequested'
            ],
            ['Seek', { position: 45 }, 'SeekRequested'],
            ['Stop', {}, 'StopRequested'],
            ['PlayPause', {}, 'PlayPauseRequested'],
            ['Pause', {}, 'PauseRequested'],
            ['Unpause', {}, 'UnpauseRequested'],
            [
                'SetRepeatMode',
                { RepeatMode: 'RepeatAll' },
                'SetRepeatModeRequested'
            ],
            ['Identify', {}, 'IdentifyRequested'],
            ['ToggleStats', {}, 'ToggleStatsRequested'],
            ['UnknownCmd', {}, 'UnsupportedCommand']
        ];

        for (const [command, options, expectedType] of cases) {
            const res = translateLegacyMessage(
                { ...base, command, options },
                'sender-1',
                '3.0.0',
                12
            );

            expect(res.kind).toBe('events');

            if (res.kind === 'events') {
                expect(res.events[0].type).toBe('Authenticate');
                expect(res.events[1].type).toBe(expectedType);
            }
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
                expect(res.events[0].type).toBe('Authenticate');
            }
        }
    });
});
