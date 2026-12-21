import { describe, expect, test } from 'vitest';
import {
    parsePlaybackRateValue,
    parseRepeatModeValue,
    parseSanitizedPreferencesPatch,
    parseSleepTimerPayload,
    parseSubtitleOffsetPayload
} from '../commandParsing';

describe('parseRepeatModeValue', () => {
    test('accepts exact valid Jellyfin RepeatMode values', () => {
        expect(parseRepeatModeValue('RepeatAll')).toBe('RepeatAll');
        expect(parseRepeatModeValue('RepeatNone')).toBe('RepeatNone');
        expect(parseRepeatModeValue('RepeatOne')).toBe('RepeatOne');
    });

    test('rejects non-strings, wrong-case strings, and prototype property names', () => {
        expect(parseRepeatModeValue(null)).toBeNull();
        expect(parseRepeatModeValue(undefined)).toBeNull();
        expect(parseRepeatModeValue(1)).toBeNull();
        expect(parseRepeatModeValue({})).toBeNull();
        expect(parseRepeatModeValue('')).toBeNull();
        expect(parseRepeatModeValue('repeatall')).toBeNull();
        expect(parseRepeatModeValue('Unknown')).toBeNull();
        expect(parseRepeatModeValue('__proto__')).toBeNull();
        expect(parseRepeatModeValue('constructor')).toBeNull();
    });
});

describe('parsePlaybackRateValue', () => {
    test('returns positive finite numbers from numeric or numeric-string inputs', () => {
        expect(parsePlaybackRateValue(1)).toBe(1);
        expect(parsePlaybackRateValue(1.25)).toBe(1.25);
        expect(parsePlaybackRateValue('0.75')).toBe(0.75);
        expect(parsePlaybackRateValue(' 2 ')).toBe(2);
    });

    test('rejects zero, negative, non-finite, and non-numeric inputs', () => {
        expect(parsePlaybackRateValue(0)).toBeNull();
        expect(parsePlaybackRateValue(-0)).toBeNull();
        expect(parsePlaybackRateValue(-1.5)).toBeNull();
        expect(parsePlaybackRateValue('0')).toBeNull();
        expect(parsePlaybackRateValue('-0.5')).toBeNull();
        expect(parsePlaybackRateValue(Number.NaN)).toBeNull();
        expect(parsePlaybackRateValue(Number.POSITIVE_INFINITY)).toBeNull();
        expect(parsePlaybackRateValue(Number.NEGATIVE_INFINITY)).toBeNull();
        expect(parsePlaybackRateValue('fast')).toBeNull();
        expect(parsePlaybackRateValue(null)).toBeNull();
        expect(parsePlaybackRateValue(undefined)).toBeNull();
        expect(parsePlaybackRateValue({})).toBeNull();
    });
});

describe('parseSleepTimerPayload', () => {
    test('parses off, end_of_item, and positive minutes across camelCase and PascalCase fields', () => {
        const off = parseSleepTimerPayload({ mode: 'off' });

        expect(off).toStrictEqual({ mode: 'off' });
        expect(Object.isFrozen(off)).toBe(true);

        const offPascal = parseSleepTimerPayload({ Mode: '  OFF  ' });

        expect(offPascal).toStrictEqual({ mode: 'off' });

        const endOfItem = parseSleepTimerPayload({ mode: 'end_of_item' });

        expect(endOfItem).toStrictEqual({ mode: 'end_of_item' });
        expect(Object.isFrozen(endOfItem)).toBe(true);

        const endOfItemPascal = parseSleepTimerPayload({ Mode: 'End_Of_Item' });

        expect(endOfItemPascal).toStrictEqual({ mode: 'end_of_item' });

        const minutesCamel = parseSleepTimerPayload({
            minutes: 30,
            mode: 'minutes'
        });

        expect(minutesCamel).toStrictEqual({ minutes: 30, mode: 'minutes' });
        expect(Object.isFrozen(minutesCamel)).toBe(true);

        const minutesPascal = parseSleepTimerPayload({
            Minutes: '45',
            Mode: 'Minutes'
        });

        expect(minutesPascal).toStrictEqual({ minutes: 45, mode: 'minutes' });
    });

    test('rejects non-records, unknown modes, invalid minutes, and inherited properties', () => {
        expect(parseSleepTimerPayload(null)).toBeNull();
        expect(parseSleepTimerPayload(undefined)).toBeNull();
        expect(parseSleepTimerPayload('off')).toBeNull();
        expect(parseSleepTimerPayload([])).toBeNull();
        expect(parseSleepTimerPayload({})).toBeNull();
        expect(parseSleepTimerPayload({ mode: '' })).toBeNull();
        expect(parseSleepTimerPayload({ mode: 'hours' })).toBeNull();
        expect(parseSleepTimerPayload({ mode: 'minutes' })).toBeNull();
        expect(
            parseSleepTimerPayload({ minutes: 0, mode: 'minutes' })
        ).toBeNull();
        expect(
            parseSleepTimerPayload({ minutes: -10, mode: 'minutes' })
        ).toBeNull();
        expect(
            parseSleepTimerPayload({ minutes: Number.NaN, mode: 'minutes' })
        ).toBeNull();
        expect(
            parseSleepTimerPayload({ minutes: 'soon', mode: 'minutes' })
        ).toBeNull();

        const inherited: unknown = Object.create({ mode: 'off' });

        expect(parseSleepTimerPayload(inherited)).toBeNull();
    });
});

describe('parseSubtitleOffsetPayload', () => {
    test('parses offsetMs, deltaMs, PascalCase aliases, and combined payloads', () => {
        const offsetOnly = parseSubtitleOffsetPayload({ offsetMs: 500 });

        expect(offsetOnly).toStrictEqual({ offsetMs: 500 });
        expect(Object.isFrozen(offsetOnly)).toBe(true);

        const zeroOffsetPascal = parseSubtitleOffsetPayload({ OffsetMs: '0' });

        expect(zeroOffsetPascal).toStrictEqual({ offsetMs: 0 });

        const deltaOnly = parseSubtitleOffsetPayload({ deltaMs: -250 });

        expect(deltaOnly).toStrictEqual({ deltaMs: -250 });
        expect(Object.isFrozen(deltaOnly)).toBe(true);

        const deltaPascal = parseSubtitleOffsetPayload({ DeltaMs: '750' });

        expect(deltaPascal).toStrictEqual({ deltaMs: 750 });

        const both = parseSubtitleOffsetPayload({
            deltaMs: 100,
            DeltaMs: 999,
            offsetMs: -500,
            OffsetMs: 999
        });

        expect(both).toStrictEqual({ deltaMs: 100, offsetMs: -500 });
        expect(Object.isFrozen(both)).toBe(true);
    });

    test('returns null for non-records, empty objects, non-finite values, and inherited keys', () => {
        expect(parseSubtitleOffsetPayload(null)).toBeNull();
        expect(parseSubtitleOffsetPayload(undefined)).toBeNull();
        expect(parseSubtitleOffsetPayload([])).toBeNull();
        expect(parseSubtitleOffsetPayload(500)).toBeNull();
        expect(parseSubtitleOffsetPayload({})).toBeNull();
        expect(parseSubtitleOffsetPayload({ offsetMs: 'bad' })).toBeNull();
        expect(
            parseSubtitleOffsetPayload({ deltaMs: Number.POSITIVE_INFINITY })
        ).toBeNull();

        const inherited: unknown = Object.create({ offsetMs: 500 });

        expect(parseSubtitleOffsetPayload(inherited)).toBeNull();
    });
});

describe('parseSanitizedPreferencesPatch', () => {
    test('returns null for non-record inputs and frozen sanitized scalar patches when deviceProfiles is omitted', () => {
        expect(parseSanitizedPreferencesPatch(null)).toBeNull();
        expect(parseSanitizedPreferencesPatch(undefined)).toBeNull();
        expect(parseSanitizedPreferencesPatch('tvTheme')).toBeNull();
        expect(parseSanitizedPreferencesPatch([])).toBeNull();

        const empty = parseSanitizedPreferencesPatch({});

        expect(empty).toStrictEqual({});
        expect(Object.isFrozen(empty)).toBe(true);

        const scalar = parseSanitizedPreferencesPatch({
            customAccentHex: '#88c0d0',
            tvTheme: 'oled',
            unknownField: 'ignored'
        });

        expect(scalar).toStrictEqual({
            customAccentHex: '#88C0D0',
            tvTheme: 'oled'
        });
        expect(Object.isFrozen(scalar)).toBe(true);
    });

    test('sanitizes nested deviceProfiles when present without polluting Object.prototype', () => {
        const withProfiles = parseSanitizedPreferencesPatch({
            deviceProfiles: {
                __proto__: { tvTheme: 'nord' },
                'Living Room TV': {
                    maxBitrateCap: 20_000_000,
                    tvTheme: 'cinema'
                }
            },
            showAmbientDate: false
        });

        expect(withProfiles).toStrictEqual({
            deviceProfiles: {
                'living room tv': {
                    maxBitrateCap: 20_000_000,
                    tvTheme: 'cinema'
                }
            },
            showAmbientDate: false
        });
        expect(Object.isFrozen(withProfiles)).toBe(true);
        expect(Object.isFrozen(withProfiles?.deviceProfiles)).toBe(true);

        const invalidProfiles = parseSanitizedPreferencesPatch({
            deviceProfiles: 'not-valid-json'
        });

        expect(invalidProfiles).toStrictEqual({ deviceProfiles: {} });
        expect(
            Object.prototype.hasOwnProperty.call(Object.prototype, 'tvTheme')
        ).toBe(false);
    });
});
