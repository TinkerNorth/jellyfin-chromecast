import type { MediaStream } from '@jellyfin/sdk/lib/generated-client';
import { describe, expect, test } from 'vitest';
import {
    formatSubtitleColor,
    resolveSubtitleSwitchAction
} from '../subtitleSwitch';

const EXTERNAL_SUB: MediaStream = {
    DeliveryMethod: 'External',
    DeliveryUrl: '/subs/en.vtt',
    Index: 2,
    Type: 'Subtitle'
};

const ENCODE_SUB_A: MediaStream = {
    DeliveryMethod: 'Encode',
    Index: 3,
    Type: 'Subtitle'
};

const ENCODE_SUB_B: MediaStream = {
    DeliveryMethod: 'Encode',
    Index: 4,
    Type: 'Subtitle'
};

describe('resolveSubtitleSwitchAction', () => {
    test('activates external text track directly when not currently burning in subtitles', () => {
        expect(
            resolveSubtitleSwitchAction(undefined, 2, EXTERNAL_SUB)
        ).toStrictEqual({
            kind: 'activate-text-track',
            trackIndex: 2
        });
    });

    test('disables text track directly when turning off external subtitles', () => {
        expect(
            resolveSubtitleSwitchAction(EXTERNAL_SUB, -1, undefined)
        ).toStrictEqual({
            kind: 'disable-text-track'
        });
    });

    test('reloads stream when switching from burned-in Encode subtitles to External subtitles', () => {
        expect(
            resolveSubtitleSwitchAction(ENCODE_SUB_A, 2, EXTERNAL_SUB)
        ).toStrictEqual({
            kind: 'reload-stream',
            subtitleStreamIndex: 2
        });
    });

    test('reloads stream when switching between burned-in Encode subtitles or turning them off', () => {
        expect(
            resolveSubtitleSwitchAction(ENCODE_SUB_A, 4, ENCODE_SUB_B)
        ).toStrictEqual({
            kind: 'reload-stream',
            subtitleStreamIndex: 4
        });

        expect(
            resolveSubtitleSwitchAction(ENCODE_SUB_A, -1, undefined)
        ).toStrictEqual({
            kind: 'reload-stream',
            subtitleStreamIndex: -1
        });
    });

    test('returns noop when requested subtitle stream does not exist', () => {
        expect(
            resolveSubtitleSwitchAction(undefined, 99, undefined)
        ).toStrictEqual({
            kind: 'noop'
        });
    });
});

describe('formatSubtitleColor', () => {
    test('appends opaque alpha only to 6-digit hex colors and preserves 8-digit RGBA hex', () => {
        expect(formatSubtitleColor('#ffffff')).toBe('#FFFFFFFF');
        expect(formatSubtitleColor('#00a4dc80')).toBe('#00A4DC80');
        expect(formatSubtitleColor('white')).toBeUndefined();
    });
});
