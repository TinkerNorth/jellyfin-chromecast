import { describe, expect, test } from 'vitest';
import {
    ignorePromiseErrors,
    isAbortError,
    isRecord,
    matchesLanguageTag,
    normalizeLanguageTag,
    parseFiniteNumber,
    readBoolean,
    readFiniteNumber,
    readNonEmptyString,
    readOwnProperty,
    readTrimmedString
} from '../guards';
import {
    areAuthContextsEqual,
    buildImageUrl,
    buildServerUrl,
    encodeDeviceId,
    isSameServerOrigin,
    resolveDeviceIdentity,
    stripLeadingSlashes,
    stripTrailingSlashes,
    type JellyfinAuthContext
} from '../serverUrl';

describe('domain/guards', () => {
    test('validates plain records and reads own properties safely without prototype traversal', () => {
        expect(isRecord({})).toBe(true);
        expect(isRecord({ a: 1 })).toBe(true);
        expect(isRecord(null)).toBe(false);
        expect(isRecord(undefined)).toBe(false);
        expect(isRecord([])).toBe(false);
        expect(isRecord('text')).toBe(false);
        expect(isRecord(42)).toBe(false);

        const rec: Readonly<Record<string, unknown>> = { key: 'val' };

        expect(readOwnProperty(rec, 'key')).toBe('val');
        expect(readOwnProperty(rec, 'missing')).toBeUndefined();
        expect(readOwnProperty(rec, 'toString')).toBeUndefined();
        expect(readOwnProperty(rec, 'constructor')).toBeUndefined();
        expect(readOwnProperty(rec, '__proto__')).toBeUndefined();
    });

    test('validates primitive strings, numbers, and booleans strictly', () => {
        expect(readNonEmptyString('  hi  ')).toBe('  hi  ');
        expect(readNonEmptyString('   ')).toBeUndefined();
        expect(readNonEmptyString('')).toBeUndefined();
        expect(readNonEmptyString(123)).toBeUndefined();

        expect(readTrimmedString('  hi  ')).toBe('hi');
        expect(readTrimmedString('   ')).toBeUndefined();
        expect(readTrimmedString('')).toBeUndefined();
        expect(readTrimmedString(null)).toBeUndefined();

        expect(readFiniteNumber(0)).toBe(0);
        expect(readFiniteNumber(-42.5)).toBe(-42.5);
        expect(readFiniteNumber(Number.NaN)).toBeUndefined();
        expect(readFiniteNumber(Number.POSITIVE_INFINITY)).toBeUndefined();
        expect(readFiniteNumber('12')).toBeUndefined();

        expect(parseFiniteNumber(7)).toBe(7);
        expect(parseFiniteNumber(Number.NaN)).toBeUndefined();
        expect(parseFiniteNumber(Number.NEGATIVE_INFINITY)).toBeUndefined();
        expect(parseFiniteNumber('  3.14  ')).toBe(3.14);
        expect(parseFiniteNumber('0')).toBe(0);
        expect(parseFiniteNumber('   ')).toBeUndefined();
        expect(parseFiniteNumber('abc')).toBeUndefined();
        expect(parseFiniteNumber('Infinity')).toBeUndefined();
        expect(parseFiniteNumber(true)).toBeUndefined();
        expect(parseFiniteNumber(null)).toBeUndefined();

        expect(readBoolean(true)).toBe(true);
        expect(readBoolean(false)).toBe(false);
        expect(readBoolean('true')).toBeUndefined();
        expect(readBoolean(1)).toBeUndefined();
    });

    test('normalizes and matches BCP-47 / ISO-639 language tags safely', () => {
        expect(normalizeLanguageTag('  EN_us ')).toBe('en-us');
        expect(normalizeLanguageTag('fr-CA')).toBe('fr-ca');
        expect(normalizeLanguageTag(null)).toBe('');
        expect(normalizeLanguageTag(undefined)).toBe('');

        expect(matchesLanguageTag('en-US', 'en_us')).toBe(true);
        expect(matchesLanguageTag('en-US', 'en-GB')).toBe(true);
        expect(matchesLanguageTag('eng', 'eng-US')).toBe(true);
        expect(matchesLanguageTag('fr-CA', 'de-DE')).toBe(false);
        expect(matchesLanguageTag('123-us', '123-gb')).toBe(false);
        expect(matchesLanguageTag('english-us', 'english-gb')).toBe(false);
        expect(matchesLanguageTag('', 'en')).toBe(false);
        expect(matchesLanguageTag('en', '')).toBe(false);
        expect(matchesLanguageTag(null, 'en')).toBe(false);
        expect(matchesLanguageTag('en', undefined)).toBe(false);
    });

    test('detects AbortError instances and swallows promise rejections safely', async () => {
        const abortErr = new Error('cancelled');

        abortErr.name = 'AbortError';

        expect(isAbortError(abortErr)).toBe(true);
        expect(isAbortError(new Error('other'))).toBe(false);
        expect(isAbortError({ name: 'AbortError' })).toBe(false);
        expect(isAbortError(null)).toBe(false);

        await expect(
            ignorePromiseErrors(Promise.resolve('ok'))
        ).resolves.toBeUndefined();
        await expect(
            ignorePromiseErrors(Promise.reject(new Error('boom')))
        ).resolves.toBeUndefined();
    });
});

describe('domain/serverUrl', () => {
    test('compares JellyfinAuthContext values field-by-field', () => {
        const base: JellyfinAuthContext = {
            accessToken: 'tok-1',
            clientVersion: '4.5.0',
            deviceId: 'dev-1',
            deviceName: 'Living Room TV',
            serverAddress: 'https://jf.example'
        };

        expect(areAuthContextsEqual(null, null)).toBe(true);
        expect(areAuthContextsEqual(base, base)).toBe(true);
        expect(areAuthContextsEqual(base, { ...base })).toBe(true);
        expect(areAuthContextsEqual(base, null)).toBe(false);
        expect(areAuthContextsEqual(null, base)).toBe(false);
        expect(
            areAuthContextsEqual(base, { ...base, accessToken: 'tok-2' })
        ).toBe(false);
        expect(
            areAuthContextsEqual(base, { ...base, clientVersion: '4.6.0' })
        ).toBe(false);
        expect(areAuthContextsEqual(base, { ...base, deviceId: 'dev-2' })).toBe(
            false
        );
        expect(
            areAuthContextsEqual(base, { ...base, deviceName: 'Bedroom TV' })
        ).toBe(false);
        expect(
            areAuthContextsEqual(base, {
                ...base,
                serverAddress: 'https://other.example'
            })
        ).toBe(false);
    });

    test('encodes UTF-8 strings (ASCII, multi-byte, emoji surrogate pairs, lone surrogates) to Base64 device IDs and resolves identity', () => {
        expect(encodeDeviceId('')).toBe('');
        expect(encodeDeviceId('a')).toBe('YQ==');
        expect(encodeDeviceId('ab')).toBe('YWI=');
        expect(encodeDeviceId('abc')).toBe('YWJj');
        expect(encodeDeviceId('Living Room TV')).toBe('TGl2aW5nIFJvb20gVFY=');
        expect(encodeDeviceId('Café')).toBe('Q2Fmw6k=');
        expect(encodeDeviceId('€中')).toBe('4oKs5Lit');
        expect(encodeDeviceId('TV 📺')).toBe('VFYg8J+Tug==');

        const loneHighSurrogate = String.fromCharCode(0xd800, 0x0041);

        expect(encodeDeviceId(loneHighSurrogate)).toBe(
            Buffer.from([0xed, 0xa0, 0x80, 0x41]).toString('base64')
        );

        const named = resolveDeviceIdentity('  Salon TV  ', 'fallback-1');

        expect(Object.isFrozen(named)).toBe(true);
        expect(named).toStrictEqual({
            deviceId: encodeDeviceId('Salon TV'),
            deviceName: 'Salon TV'
        });

        expect(resolveDeviceIdentity('   ', 'fallback-2')).toStrictEqual({
            deviceId: 'fallback-2',
            deviceName: 'Google Cast'
        });
        expect(resolveDeviceIdentity(null, 'fallback-3')).toStrictEqual({
            deviceId: 'fallback-3',
            deviceName: 'Google Cast'
        });
        expect(resolveDeviceIdentity(undefined, 'fallback-4')).toStrictEqual({
            deviceId: 'fallback-4',
            deviceName: 'Google Cast'
        });
    });

    test('strips leading/trailing slashes, builds server URLs, validates same-server origins, and builds sized image URLs', () => {
        expect(stripTrailingSlashes('https://jf.example///')).toBe(
            'https://jf.example'
        );
        expect(stripTrailingSlashes('///')).toBe('');
        expect(stripTrailingSlashes('abc')).toBe('abc');

        expect(stripLeadingSlashes('///Items/1')).toBe('Items/1');
        expect(stripLeadingSlashes('///')).toBe('');
        expect(stripLeadingSlashes('Items/1')).toBe('Items/1');

        expect(buildServerUrl('   ', 'Items/1')).toBe('');
        expect(buildServerUrl('https://jf.example///', '///Items/1')).toBe(
            'https://jf.example/Items/1'
        );

        expect(isSameServerOrigin('', 'https://jf.example/a')).toBe(false);
        expect(isSameServerOrigin('https://jf.example', '   ')).toBe(false);
        expect(isSameServerOrigin('not-a-url', 'https://jf.example/a')).toBe(
            false
        );
        expect(isSameServerOrigin('https://jf.example', 'not-a-url')).toBe(
            false
        );
        expect(
            isSameServerOrigin('ftp://jf.example', 'ftp://jf.example/file')
        ).toBe(false);
        expect(
            isSameServerOrigin('https://jf.example', 'ws://jf.example/socket')
        ).toBe(false);
        expect(
            isSameServerOrigin(
                'https://jf.example:8920',
                'https://other.example:8920/Items'
            )
        ).toBe(false);
        expect(
            isSameServerOrigin(
                'http://192.168.1.5:8096',
                'http://192.168.1.5:8096/Videos/1/stream.mp4'
            )
        ).toBe(true);
        expect(
            isSameServerOrigin(
                'https://jf.example/jellyfin/',
                'https://jf.example/jellyfin'
            )
        ).toBe(true);
        expect(
            isSameServerOrigin(
                'https://jf.example/jellyfin/',
                'https://jf.example/jellyfin/Items/1'
            )
        ).toBe(true);
        expect(
            isSameServerOrigin(
                'https://jf.example/jellyfin',
                'https://jf.example/jellyfin2/Items/1'
            )
        ).toBe(false);

        expect(
            buildImageUrl('https://jf.example/', 'item/1', 'Primary', 't&1')
        ).toBe('https://jf.example/Items/item%2F1/Images/Primary/0?tag=t%261');

        expect(
            buildImageUrl('https://jf.example', 'id-1', 'Backdrop', 'bd-1', 2, {
                maxHeight: 0,
                maxWidth: -10,
                quality: Number.NaN
            })
        ).toBe('https://jf.example/Items/id-1/Images/Backdrop/2?tag=bd-1');

        expect(
            buildImageUrl('https://jf.example', 'id-1', 'Primary', 'p-1', 0, {
                maxHeight: 1080.4,
                maxWidth: 1920.6,
                quality: 150
            })
        ).toBe(
            'https://jf.example/Items/id-1/Images/Primary/0?tag=p-1&maxWidth=1921&maxHeight=1080&quality=100'
        );
    });
});
