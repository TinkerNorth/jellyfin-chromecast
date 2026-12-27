import { describe, expect, test } from 'vitest';
import { buildDeviceProfile } from '../../domain/deviceProfile';
import type { DeviceProfile } from '../../domain/jellyfinTypes';
import { EMPTY_CAPABILITY_OVERRIDES } from '../../domain/recovery';
import {
    formatCodecString,
    getMaxLumaSamplesForCodecLevel,
    getMinimumBitDepth,
    probeDeviceCapabilities,
    type CanDisplayTypeFn,
    type ProbedVideoCodec
} from '../capabilityProbe';

/**
 * Look up a probed codec entry from a snapshot's videoCodecs list.
 * @param codecs - Probed video codecs array.
 * @param name - Target codec identifier.
 * @returns Matching ProbedVideoCodec or undefined.
 */
function findCodec(
    codecs: readonly ProbedVideoCodec[],
    name: ProbedVideoCodec['codec']
): ProbedVideoCodec | undefined {
    return codecs.find((entry) => entry.codec === name);
}

describe('formatCodecString and getMinimumBitDepth', () => {
    test('formats RFC 6381 strings across H.264, HEVC, VP8, VP9, and AV1 profiles, levels, bit depths, and defaults', () => {
        expect(formatCodecString('h264')).toBe('avc1.42000a');
        expect(formatCodecString('h264', 'baseline', 30)).toBe('avc1.42001e');
        expect(formatCodecString('h264', 'Constrained Baseline', 31)).toBe(
            'avc1.42401f'
        );
        expect(formatCodecString('h264', 'main', 40)).toBe('avc1.4d0028');
        expect(formatCodecString('h264', 'High', 41)).toBe('avc1.640029');
        expect(formatCodecString('h264', 'high 10', 51)).toBe('avc1.6e0033');
        expect(formatCodecString('h264', 'unknown-profile')).toBe(
            'avc1.42000a'
        );

        expect(formatCodecString('hevc')).toBe('hev1.1.6.L30.B0');
        expect(formatCodecString('hevc', 'main', 90)).toBe('hev1.1.6.L90.B0');
        expect(formatCodecString('hevc', 'Main 10', 120)).toBe(
            'hev1.2.4.L120.B0'
        );
        expect(formatCodecString('hevc', 'unknown')).toBe('hev1.1.6.L30.B0');

        expect(formatCodecString('vp8')).toBe('vp8');
        expect(formatCodecString('vp8', '', 0, 8)).toBe('vp8');

        expect(formatCodecString('vp9')).toBe('vp09.00.10.08');
        expect(formatCodecString('vp9', 'Profile 0')).toBe('vp09.00.10.08');
        expect(formatCodecString('vp9', 'Profile 0', 41, 8)).toBe(
            'vp09.00.41.08'
        );
        expect(formatCodecString('vp9', 'Profile 1', 50, 8)).toBe(
            'vp09.01.50.08'
        );
        expect(formatCodecString('vp9', 'Profile 2')).toBe('vp09.02.10.10');
        expect(formatCodecString('vp9', 'Profile 2', 51)).toBe('vp09.02.51.10');
        expect(formatCodecString('vp9', 'Profile 2', 51, 10)).toBe(
            'vp09.02.51.10'
        );
        expect(formatCodecString('vp9', 'Profile 3')).toBe('vp09.03.10.10');
        expect(formatCodecString('vp9', 'Profile 3', 60)).toBe('vp09.03.60.10');
        expect(formatCodecString('vp9', 'Profile 3', 60, 12)).toBe(
            'vp09.03.60.12'
        );
        expect(formatCodecString('vp9', 'unknown')).toBe('vp09.00.10.08');

        expect(formatCodecString('av1')).toBe('av01.0.00M.08');
        expect(formatCodecString('av1', 'main', 4, 8)).toBe('av01.0.04M.08');
        expect(formatCodecString('av1', 'high', 12, 8)).toBe('av01.1.12M.08');
        expect(formatCodecString('av1', 'Professional', 16, 10)).toBe(
            'av01.2.16M.10'
        );
        expect(formatCodecString('av1', 'unknown')).toBe('av01.0.00M.08');
    });

    test('resolves minimum bit depths for VP9 10-bit profiles and 8-bit codecs', () => {
        expect(getMinimumBitDepth('vp9', 'Profile 2')).toBe(10);
        expect(getMinimumBitDepth('vp9', 'profile 3')).toBe(10);
        expect(getMinimumBitDepth('vp9', 'Profile 0')).toBe(8);
        expect(getMinimumBitDepth('vp9', 'Profile 1')).toBe(8);
        expect(getMinimumBitDepth('hevc', 'main 10')).toBe(8);
        expect(getMinimumBitDepth('h264', 'high 10')).toBe(8);
        expect(getMinimumBitDepth('av1', 'professional')).toBe(8);
        expect(getMinimumBitDepth('vp8', '')).toBe(8);
    });

    test('resolves ITU-T Table A-1 / A.1 max luma samples for H.264 and HEVC levels and leaves other codecs uncapped', () => {
        expect(getMaxLumaSamplesForCodecLevel('h264', 0)).toBeNull();
        expect(getMaxLumaSamplesForCodecLevel('h264', -10)).toBeNull();
        expect(getMaxLumaSamplesForCodecLevel('h264', Number.NaN)).toBeNull();
        expect(
            getMaxLumaSamplesForCodecLevel('h264', Number.POSITIVE_INFINITY)
        ).toBeNull();
        expect(getMaxLumaSamplesForCodecLevel('hevc', 0)).toBeNull();
        expect(getMaxLumaSamplesForCodecLevel('hevc', -30)).toBeNull();

        expect(getMaxLumaSamplesForCodecLevel('av1', 19)).toBeNull();
        expect(getMaxLumaSamplesForCodecLevel('vp8', 10)).toBeNull();
        expect(getMaxLumaSamplesForCodecLevel('vp9', 62)).toBeNull();

        expect(getMaxLumaSamplesForCodecLevel('h264', 10)).toBe(25_344);
        expect(getMaxLumaSamplesForCodecLevel('h264', 11)).toBe(101_376);
        expect(getMaxLumaSamplesForCodecLevel('h264', 12)).toBe(101_376);
        expect(getMaxLumaSamplesForCodecLevel('h264', 13)).toBe(101_376);
        expect(getMaxLumaSamplesForCodecLevel('h264', 20)).toBe(101_376);
        expect(getMaxLumaSamplesForCodecLevel('h264', 21)).toBe(202_752);
        expect(getMaxLumaSamplesForCodecLevel('h264', 22)).toBe(414_720);
        expect(getMaxLumaSamplesForCodecLevel('h264', 30)).toBe(414_720);
        expect(getMaxLumaSamplesForCodecLevel('h264', 31)).toBe(921_600);
        expect(getMaxLumaSamplesForCodecLevel('h264', 32)).toBe(1_310_720);
        expect(getMaxLumaSamplesForCodecLevel('h264', 40)).toBe(2_097_152);
        expect(getMaxLumaSamplesForCodecLevel('h264', 41)).toBe(2_097_152);
        expect(getMaxLumaSamplesForCodecLevel('h264', 42)).toBe(2_228_224);
        expect(getMaxLumaSamplesForCodecLevel('h264', 50)).toBe(5_652_480);
        expect(getMaxLumaSamplesForCodecLevel('h264', 51)).toBe(9_437_184);
        expect(getMaxLumaSamplesForCodecLevel('h264', 52)).toBe(9_437_184);
        expect(getMaxLumaSamplesForCodecLevel('h264', 60)).toBe(35_651_584);
        expect(getMaxLumaSamplesForCodecLevel('h264', 61)).toBe(35_651_584);
        expect(getMaxLumaSamplesForCodecLevel('h264', 62)).toBe(35_651_584);

        expect(getMaxLumaSamplesForCodecLevel('hevc', 30)).toBe(36_864);
        expect(getMaxLumaSamplesForCodecLevel('hevc', 60)).toBe(122_880);
        expect(getMaxLumaSamplesForCodecLevel('hevc', 63)).toBe(245_760);
        expect(getMaxLumaSamplesForCodecLevel('hevc', 90)).toBe(552_960);
        expect(getMaxLumaSamplesForCodecLevel('hevc', 93)).toBe(983_040);
        expect(getMaxLumaSamplesForCodecLevel('hevc', 120)).toBe(2_228_224);
        expect(getMaxLumaSamplesForCodecLevel('hevc', 123)).toBe(2_228_224);
        expect(getMaxLumaSamplesForCodecLevel('hevc', 150)).toBe(8_912_896);
        expect(getMaxLumaSamplesForCodecLevel('hevc', 153)).toBe(8_912_896);
        expect(getMaxLumaSamplesForCodecLevel('hevc', 156)).toBe(8_912_896);
        expect(getMaxLumaSamplesForCodecLevel('hevc', 180)).toBe(35_651_584);
        expect(getMaxLumaSamplesForCodecLevel('hevc', 183)).toBe(35_651_584);
        expect(getMaxLumaSamplesForCodecLevel('hevc', 186)).toBe(35_651_584);
    });
});

describe('probeDeviceCapabilities', () => {
    test('probes a 4K HDR Dolby Vision flagship device across all video, surround, and lossless audio formats', () => {
        const supportedMp4Audio = new Set([
            'ac-3',
            'alac',
            'dtsc',
            'ec-3',
            'flac',
            'opus'
        ]);
        const canDisplayType: CanDisplayTypeFn = (
            mimeType,
            codec = '',
            width = 0,
            height = 0
        ): boolean => {
            if (width > 3840 || height > 2160) {
                return false;
            }

            if (mimeType === 'audio/mp4') {
                return supportedMp4Audio.has(codec);
            }

            if (mimeType === 'video/mp4') {
                return (
                    codec.startsWith('avc1') ||
                    codec.startsWith('hev1') ||
                    codec.startsWith('vp09') ||
                    codec.startsWith('av01') ||
                    codec === 'dvhe.05.13' ||
                    codec === 'dvhe.08.13' ||
                    codec === 'dvav.09.13'
                );
            }

            if (mimeType === 'video/webm') {
                return (
                    codec === 'vp8' ||
                    codec.startsWith('vp09') ||
                    codec.startsWith('av01') ||
                    codec === 'dav1.10.13'
                );
            }

            return false;
        };

        const snapshot = probeDeviceCapabilities(canDisplayType, {
            castLiteOnly: false,
            displaySupported: true,
            dolbyAtmosSupported: true,
            dpadInputSupported: true,
            dvSupported: true,
            hdrSupported: true,
            hiResAudioSupported: true,
            isGroup: false,
            sleepTimerOverlaySupported: true,
            touchInputSupported: false
        });

        expect(Object.isFrozen(snapshot)).toBe(true);
        expect(snapshot.castLiteOnly).toBe(false);
        expect(snapshot.displaySupported).toBe(true);
        expect(snapshot.dpadInputSupported).toBe(true);
        expect(snapshot.hdrSupported).toBe(true);
        expect(snapshot.dvSupported).toBe(true);
        expect(snapshot.ac3Supported).toBe(true);
        expect(snapshot.eac3Supported).toBe(true);
        expect(snapshot.dtsSupported).toBe(true);
        expect(snapshot.isGroup).toBe(false);
        expect(
            snapshot.videoCodecs.every((entry) =>
                entry.profiles.every((profile) => profile.maxFramerate === 60)
            )
        ).toBe(true);
        expect(snapshot.sleepTimerOverlaySupported).toBe(true);
        expect(snapshot.surroundSupported).toBe(true);
        expect(snapshot.touchInputSupported).toBe(false);
        expect(snapshot.hiResAudioSupported).toBe(true);
        expect(snapshot.maxDefaultBitrate).toBe(40_000_000);
        expect(snapshot.audioCodecs).toStrictEqual([
            'opus',
            'vorbis',
            'mp3',
            'aac',
            'flac',
            'wav',
            'alac',
            'eac3',
            'ac3',
            'dts'
        ]);
        expect(snapshot.mp4AudioCodecs).toStrictEqual([
            'eac3',
            'ac3',
            'aac',
            'mp3',
            'opus',
            'flac',
            'alac',
            'dts'
        ]);
        expect(snapshot.webmAudioCodecs).toStrictEqual(['vorbis', 'opus']);
        expect(snapshot.hlsFmp4AudioCodecs).toStrictEqual([
            'eac3',
            'ac3',
            'aac',
            'opus',
            'flac'
        ]);
        expect(snapshot.hlsTsAudioCodecs).toStrictEqual([
            'eac3',
            'ac3',
            'aac',
            'mp3'
        ]);
        expect(snapshot.mp4VideoCodecs).toStrictEqual([
            'av1',
            'hevc',
            'vp9',
            'h264'
        ]);
        expect(snapshot.hlsFmp4VideoCodecs).toStrictEqual([
            'av1',
            'hevc',
            'h264'
        ]);
        expect(snapshot.hlsTsVideoCodecs).toStrictEqual(['h264']);
        expect(snapshot.webmVideoCodecs).toStrictEqual(['av1', 'vp9', 'vp8']);

        const hevc = findCodec(snapshot.videoCodecs, 'hevc');
        const hevcMain10 = hevc?.profiles.find((p) => p.profile === 'main 10');
        const hevcMain = hevc?.profiles.find((p) => p.profile === 'main');

        expect(hevcMain10).toStrictEqual({
            maxBitDepth: 10,
            maxFramerate: 60,
            maxLevel: 186,
            maxResolution: { height: 2160, width: 3840 },
            minBitDepth: 8,
            profile: 'main 10',
            ranges: [
                'SDR',
                'HDR10',
                'HDR10Plus',
                'HLG',
                'DOVI',
                'DOVIWithSDR',
                'DOVIWithHLG',
                'DOVIWithHDR10'
            ]
        });
        expect(hevcMain?.ranges).toStrictEqual(['SDR']);

        const av1 = snapshot.videoCodecs.find(
            (entry) => entry.codec === 'av1' && entry.container === 'webm'
        );
        const av1Main = av1?.profiles.find((p) => p.profile === 'main');
        const av1High = av1?.profiles.find((p) => p.profile === 'high');
        const av1Prof = av1?.profiles.find((p) => p.profile === 'professional');

        expect(av1Main?.maxBitDepth).toBe(10);
        expect(av1High?.maxBitDepth).toBe(10);
        expect(av1Prof?.maxLevel).toBe(19);
        expect(av1Prof?.maxBitDepth).toBe(10);
        expect(av1Prof?.ranges).toStrictEqual([
            'SDR',
            'HDR10',
            'HDR10Plus',
            'HLG',
            'DOVI',
            'DOVIWithSDR',
            'DOVIWithHLG',
            'DOVIWithHDR10'
        ]);

        const vp9 = findCodec(snapshot.videoCodecs, 'vp9');
        const vp9Profile2 = vp9?.profiles.find(
            (p) => p.profile === 'Profile 2'
        );

        expect(vp9Profile2?.minBitDepth).toBe(10);
        expect(vp9Profile2?.maxBitDepth).toBe(12);
        expect(vp9Profile2?.maxLevel).toBe(62);
        expect(vp9Profile2?.ranges).toStrictEqual(['SDR', 'HDR10']);

        const h264 = findCodec(snapshot.videoCodecs, 'h264');
        const h264High = h264?.profiles.find((p) => p.profile === 'high');
        const h264Main = h264?.profiles.find((p) => p.profile === 'main');

        expect(h264?.profiles.map((p) => p.profile)).toStrictEqual([
            'high',
            'main',
            'baseline',
            'constrained baseline'
        ]);
        expect(h264High?.maxLevel).toBe(62);
        expect(h264High?.ranges).toStrictEqual(['SDR', 'DOVIWithSDR']);
        expect(h264Main?.ranges).toStrictEqual(['SDR']);

        const hevc8BitOnly = probeDeviceCapabilities(
            (mimeType, codec = '', width = 0, height = 0) =>
                width <= 3840 &&
                height <= 2160 &&
                mimeType === 'video/mp4' &&
                codec.startsWith('hev1.1.'),
            { displaySupported: true, hdrSupported: true }
        );

        expect(
            findCodec(hevc8BitOnly.videoCodecs, 'hevc')?.profiles.map(
                (p) => p.profile
            )
        ).toStrictEqual(['main']);

        const vp8 = findCodec(snapshot.videoCodecs, 'vp8');

        expect(vp8?.profiles).toStrictEqual([
            {
                maxBitDepth: 8,
                maxFramerate: 60,
                maxLevel: 0,
                maxResolution: { height: 2160, width: 3840 },
                minBitDepth: 8,
                profile: '',
                ranges: ['SDR']
            }
        ]);
    });

    test('gates Dolby Vision probing on explicit dvSupported while preserving hdrSupported fallback for legacy callers', () => {
        const doviCapablePredicate: CanDisplayTypeFn = (
            mimeType,
            codec = '',
            width = 0,
            height = 0
        ): boolean => {
            if (width > 1920 || height > 1080) {
                return false;
            }

            if (mimeType === 'video/mp4') {
                return (
                    codec.startsWith('avc1') ||
                    codec.startsWith('hev1') ||
                    codec.startsWith('dvhe.') ||
                    codec.startsWith('dvav.')
                );
            }

            if (mimeType === 'video/webm') {
                return codec.startsWith('av01') || codec.startsWith('dav1.');
            }

            return false;
        };

        const explicitDvFalse = probeDeviceCapabilities(doviCapablePredicate, {
            displaySupported: true,
            dvSupported: false,
            hdrSupported: true
        });

        expect(explicitDvFalse.dvSupported).toBe(false);
        expect(explicitDvFalse.hdrSupported).toBe(true);
        expect(
            findCodec(explicitDvFalse.videoCodecs, 'hevc')?.profiles.find(
                (p) => p.profile === 'main 10'
            )?.ranges
        ).toStrictEqual(['SDR', 'HDR10', 'HDR10Plus', 'HLG']);
        expect(
            findCodec(explicitDvFalse.videoCodecs, 'av1')?.profiles.find(
                (p) => p.profile === 'main'
            )?.ranges
        ).toStrictEqual(['SDR', 'HDR10', 'HDR10Plus', 'HLG']);
        expect(
            findCodec(explicitDvFalse.videoCodecs, 'h264')?.profiles.find(
                (p) => p.profile === 'high'
            )?.ranges
        ).toStrictEqual(['SDR']);

        const legacyHdrCaller = probeDeviceCapabilities(doviCapablePredicate, {
            displaySupported: true,
            hdrSupported: true
        });

        expect(legacyHdrCaller.dvSupported).toBe(true);
        expect(
            findCodec(legacyHdrCaller.videoCodecs, 'hevc')?.profiles.find(
                (p) => p.profile === 'main 10'
            )?.ranges
        ).toStrictEqual([
            'SDR',
            'HDR10',
            'HDR10Plus',
            'HLG',
            'DOVI',
            'DOVIWithSDR',
            'DOVIWithHLG',
            'DOVIWithHDR10'
        ]);
        expect(
            findCodec(legacyHdrCaller.videoCodecs, 'av1')?.profiles.find(
                (p) => p.profile === 'main'
            )?.ranges
        ).toStrictEqual([
            'SDR',
            'HDR10',
            'HDR10Plus',
            'HLG',
            'DOVI',
            'DOVIWithSDR',
            'DOVIWithHLG',
            'DOVIWithHDR10'
        ]);
        expect(
            findCodec(legacyHdrCaller.videoCodecs, 'h264')?.profiles.find(
                (p) => p.profile === 'high'
            )?.ranges
        ).toStrictEqual(['SDR', 'DOVIWithSDR']);

        const legacyHdrNoDoviDecoders = probeDeviceCapabilities(
            (mimeType, codec = '', width = 0, height = 0) =>
                width <= 1920 &&
                height <= 1080 &&
                mimeType === 'video/mp4' &&
                codec.startsWith('hev1.'),
            {
                displaySupported: true,
                hdrSupported: true
            }
        );

        expect(legacyHdrNoDoviDecoders.dvSupported).toBe(false);
        expect(
            findCodec(
                legacyHdrNoDoviDecoders.videoCodecs,
                'hevc'
            )?.profiles.find((p) => p.profile === 'main 10')?.ranges
        ).toStrictEqual(['SDR', 'HDR10', 'HDR10Plus', 'HLG']);

        const explicitDvOnly = probeDeviceCapabilities(doviCapablePredicate, {
            displaySupported: true,
            dvSupported: true,
            hdrSupported: false
        });

        expect(explicitDvOnly.dvSupported).toBe(true);
        expect(explicitDvOnly.hdrSupported).toBe(false);
        expect(
            findCodec(explicitDvOnly.videoCodecs, 'hevc')?.profiles.find(
                (p) => p.profile === 'main 10'
            )?.ranges
        ).toStrictEqual([
            'SDR',
            'DOVI',
            'DOVIWithSDR',
            'DOVIWithHLG',
            'DOVIWithHDR10'
        ]);
        expect(
            findCodec(explicitDvOnly.videoCodecs, 'av1')?.profiles.find(
                (p) => p.profile === 'main'
            )?.ranges
        ).toStrictEqual([
            'SDR',
            'DOVI',
            'DOVIWithSDR',
            'DOVIWithHLG',
            'DOVIWithHDR10'
        ]);

        const sdrDisplayWithHdrDecoders = probeDeviceCapabilities(
            (mimeType, codec = '', width = 0, height = 0) =>
                width <= 3840 &&
                height <= 2160 &&
                ((mimeType === 'video/webm' &&
                    (codec.startsWith('av01') || codec.startsWith('vp09'))) ||
                    (mimeType === 'video/mp4' && codec.startsWith('hev1'))),
            {
                displaySupported: true,
                dvSupported: false,
                hdrSupported: false
            }
        );

        expect(
            findCodec(
                sdrDisplayWithHdrDecoders.videoCodecs,
                'av1'
            )?.profiles.find((p) => p.profile === 'main')?.ranges
        ).toStrictEqual(['SDR']);
        expect(
            findCodec(
                sdrDisplayWithHdrDecoders.videoCodecs,
                'vp9'
            )?.profiles.find((p) => p.profile === 'Profile 2')?.ranges
        ).toStrictEqual(['SDR']);
    });

    test('probes surround and lossless audio codecs individually across DTS variants, Atmos, Opus, FLAC, and ALAC', () => {
        const dtsPlusOnly = probeDeviceCapabilities(
            (mimeType, codec) => mimeType === 'audio/mp4' && codec === 'dts+',
            { displaySupported: false, hdrSupported: false }
        );

        expect(dtsPlusOnly.dtsSupported).toBe(true);
        expect(dtsPlusOnly.ac3Supported).toBe(false);
        expect(dtsPlusOnly.eac3Supported).toBe(false);
        expect(dtsPlusOnly.surroundSupported).toBe(true);
        expect(dtsPlusOnly.audioCodecs).toStrictEqual([
            'opus',
            'vorbis',
            'mp3',
            'aac',
            'flac',
            'wav',
            'dts'
        ]);
        expect(dtsPlusOnly.mp4AudioCodecs).toStrictEqual(['aac', 'mp3', 'dts']);
        expect(dtsPlusOnly.hlsFmp4AudioCodecs).toStrictEqual(['aac']);
        expect(dtsPlusOnly.hlsTsAudioCodecs).toStrictEqual(['aac', 'mp3']);

        const atmosOnly = probeDeviceCapabilities(() => false, {
            displaySupported: false,
            dolbyAtmosSupported: true,
            hdrSupported: false,
            hiResAudioSupported: true
        });

        expect(atmosOnly.surroundSupported).toBe(true);
        expect(atmosOnly.hiResAudioSupported).toBe(true);
        expect(atmosOnly.ac3Supported).toBe(false);
        expect(atmosOnly.eac3Supported).toBe(false);
        expect(atmosOnly.dtsSupported).toBe(false);

        const modernMp4AudioNoSurround = probeDeviceCapabilities(
            (mimeType, codec) =>
                mimeType === 'audio/mp4' &&
                (codec === 'opus' || codec === 'flac' || codec === 'alac'),
            { displaySupported: false, hdrSupported: false }
        );

        expect(modernMp4AudioNoSurround.surroundSupported).toBe(false);
        expect(modernMp4AudioNoSurround.hiResAudioSupported).toBe(false);
        expect(modernMp4AudioNoSurround.audioCodecs).toStrictEqual([
            'opus',
            'vorbis',
            'mp3',
            'aac',
            'flac',
            'wav',
            'alac'
        ]);
        expect(modernMp4AudioNoSurround.mp4AudioCodecs).toStrictEqual([
            'aac',
            'mp3',
            'opus',
            'flac',
            'alac'
        ]);
        expect(modernMp4AudioNoSurround.hlsFmp4AudioCodecs).toStrictEqual([
            'aac',
            'opus',
            'flac'
        ]);
        expect(modernMp4AudioNoSurround.hlsTsAudioCodecs).toStrictEqual([
            'aac',
            'mp3'
        ]);
    });

    test('probes realistic level ceilings, Dolby Vision tier table lookups, and bit depth fallbacks', () => {
        const allowedH264Levels = new Set([
            10, 11, 12, 13, 20, 21, 22, 30, 31, 32, 40, 41
        ]);
        const allowedHevcLevels = new Set([30, 60, 63, 90, 93, 120, 123, 150]);
        const allowedAv1Levels = new Set([0, 1, 4, 5, 8, 9, 12]);
        const allowedVp9Levels = new Set([10, 11, 20, 21, 30, 31, 40, 41, 50]);

        const canDisplayType: CanDisplayTypeFn = (
            mimeType,
            codec = '',
            width = 0,
            height = 0
        ): boolean => {
            if (width > 2052 || height > 1080) {
                return false;
            }

            if (mimeType === 'audio/mp4') {
                return codec === 'ac-3';
            }

            if (mimeType === 'video/mp4') {
                if (codec.startsWith('avc1.')) {
                    const levelHex = codec.slice(-2);
                    const level = Number.parseInt(levelHex, 16);

                    return allowedH264Levels.has(level);
                }

                if (codec.startsWith('hev1.')) {
                    const match = /\.[HL](\d+)\.B0$/.exec(codec);

                    return (
                        match !== null &&
                        allowedHevcLevels.has(Number(match[1]))
                    );
                }

                if (codec === 'dvhe.05.07' || codec === 'dvav.09.05') {
                    return true;
                }

                return false;
            }

            if (mimeType === 'video/webm') {
                if (codec.startsWith('av01.')) {
                    if (
                        codec.endsWith('.110.09.16.09.0') ||
                        codec.endsWith('.110.09.18.09.0')
                    ) {
                        return false;
                    }

                    const match = /^av01\.(\d)\.(\d{2})M\.(\d{2})$/.exec(codec);

                    if (match === null) {
                        return false;
                    }

                    const profileCode = match[1];
                    const level = Number(match[2]);
                    const depth = Number(match[3]);

                    if (profileCode === '2' && depth === 10) {
                        return false;
                    }

                    return allowedAv1Levels.has(level);
                }

                if (codec === 'dav1.10.07') {
                    return true;
                }

                if (codec.startsWith('vp09.')) {
                    if (codec.endsWith('.01.09.16.09.01')) {
                        return false;
                    }

                    const match = /^vp09\.(\d{2})\.(\d{2})\.(\d{2})$/.exec(
                        codec
                    );

                    if (match === null) {
                        return false;
                    }

                    const profileCode = match[1];
                    const levelTen = Number(match[2]);
                    const depth = Number(match[3]);

                    if (profileCode === '02' && depth === 12) {
                        return false;
                    }

                    if (
                        profileCode === '03' &&
                        (depth === 12 || depth === 10)
                    ) {
                        return false;
                    }

                    return allowedVp9Levels.has(levelTen);
                }

                return false;
            }

            return false;
        };

        const snapshot = probeDeviceCapabilities(canDisplayType, {
            displaySupported: true,
            dvSupported: true,
            hdrSupported: false
        });

        expect(snapshot.maxDefaultBitrate).toBe(20_000_000);
        expect(snapshot.ac3Supported).toBe(true);
        expect(snapshot.eac3Supported).toBe(false);
        expect(snapshot.dtsSupported).toBe(false);
        expect(snapshot.surroundSupported).toBe(true);
        expect(snapshot.mp4AudioCodecs).toStrictEqual(['ac3', 'aac', 'mp3']);
        expect(snapshot.hlsFmp4AudioCodecs).toStrictEqual(['ac3', 'aac']);
        expect(snapshot.hlsTsAudioCodecs).toStrictEqual(['ac3', 'aac', 'mp3']);

        const h264 = findCodec(snapshot.videoCodecs, 'h264');
        const h264High = h264?.profiles.find((p) => p.profile === 'high');

        expect(h264High?.maxLevel).toBe(41);
        expect(h264High?.maxResolution).toStrictEqual({
            height: 1080,
            width: 1920
        });
        expect(h264High?.ranges).toStrictEqual(['SDR', 'DOVIWithSDR']);

        const hevc = findCodec(snapshot.videoCodecs, 'hevc');
        const hevcMain10 = hevc?.profiles.find((p) => p.profile === 'main 10');

        expect(hevcMain10?.maxLevel).toBe(150);
        expect(hevcMain10?.ranges).toStrictEqual(['SDR', 'DOVI']);

        const av1 = findCodec(snapshot.videoCodecs, 'av1');
        const av1Main = av1?.profiles.find((p) => p.profile === 'main');
        const av1Prof = av1?.profiles.find((p) => p.profile === 'professional');

        expect(av1Main?.maxBitDepth).toBe(10);
        expect(av1Prof?.maxLevel).toBe(12);
        expect(av1Prof?.maxBitDepth).toBe(8);
        expect(av1Prof?.ranges).toStrictEqual([
            'SDR',
            'DOVI',
            'DOVIWithSDR',
            'DOVIWithHLG',
            'DOVIWithHDR10'
        ]);

        const vp9 = findCodec(snapshot.videoCodecs, 'vp9');
        const vp9Profile2 = vp9?.profiles.find(
            (p) => p.profile === 'Profile 2'
        );
        const vp9Profile3 = vp9?.profiles.find(
            (p) => p.profile === 'Profile 3'
        );

        expect(vp9Profile2?.maxLevel).toBe(50);
        expect(vp9Profile2?.maxBitDepth).toBe(10);
        expect(vp9Profile2?.ranges).toStrictEqual(['SDR']);
        expect(vp9Profile3).toBeUndefined();
    });

    test('probes VP9 Profile 2 and Profile 3 with 10-bit codec strings and detects VP9 HDR10 on strict RFC 6381 decoders', () => {
        const probedVp9Codecs: string[] = [];
        const strictVp9Decoder: CanDisplayTypeFn = (
            mimeType,
            codec = '',
            width = 0,
            height = 0
        ): boolean => {
            if (width > 3840 || height > 2160) {
                return false;
            }

            if (mimeType !== 'video/webm' || !codec.startsWith('vp09.')) {
                return false;
            }

            probedVp9Codecs.push(codec);

            if (
                codec === 'vp09.02.51.10.01.09.16.09.01' ||
                codec === 'vp09.03.50.10.01.09.16.09.01'
            ) {
                return true;
            }

            const match = /^vp09\.(\d{2})\.(\d{2})\.(\d{2})$/.exec(codec);

            if (match === null) {
                return false;
            }

            const profileCode = match[1];
            const level = Number(match[2]);
            const depth = Number(match[3]);

            if (profileCode === '00') {
                return depth === 8 && level <= 51;
            }

            if (profileCode === '02') {
                return depth === 10 && level <= 51;
            }

            if (profileCode === '03') {
                return depth === 10 && level <= 50;
            }

            return false;
        };

        const snapshot = probeDeviceCapabilities(strictVp9Decoder, {
            displaySupported: true,
            dvSupported: false,
            hdrSupported: true
        });
        const vp9 = findCodec(snapshot.videoCodecs, 'vp9');
        const profile2 = vp9?.profiles.find((p) => p.profile === 'Profile 2');
        const profile3 = vp9?.profiles.find((p) => p.profile === 'Profile 3');

        expect(
            probedVp9Codecs.some((c) => /^vp09\.0[23]\.\d{2}\.08$/.test(c))
        ).toBe(false);
        expect(probedVp9Codecs).toContain('vp09.02.10.10');
        expect(probedVp9Codecs).toContain('vp09.03.10.10');
        expect(profile2).toMatchObject({
            maxBitDepth: 10,
            maxLevel: 51,
            minBitDepth: 10,
            profile: 'Profile 2',
            ranges: ['SDR', 'HDR10']
        });
        expect(profile3).toMatchObject({
            maxBitDepth: 10,
            maxLevel: 50,
            minBitDepth: 10,
            profile: 'Profile 3',
            ranges: ['SDR', 'HDR10']
        });
    });

    test('derives 4K bitrate for tall portrait displays (height >= 2160) and audio-only 1 Mbps tier', () => {
        const tallPortraitCanDisplay: CanDisplayTypeFn = (
            mimeType,
            codec = '',
            width = 0,
            height = 0
        ): boolean => {
            if (mimeType === 'audio/mp4') {
                return codec === 'ec-3';
            }

            if (mimeType !== 'video/mp4' || !codec.startsWith('avc1')) {
                return false;
            }

            return width <= 1920 && height <= 3600;
        };

        const portrait = probeDeviceCapabilities(tallPortraitCanDisplay, {
            displaySupported: true,
            hdrSupported: false
        });

        expect(portrait.ac3Supported).toBe(false);
        expect(portrait.eac3Supported).toBe(true);
        expect(portrait.surroundSupported).toBe(true);
        expect(portrait.mp4AudioCodecs).toStrictEqual(['eac3', 'aac', 'mp3']);
        expect(portrait.hlsFmp4AudioCodecs).toStrictEqual(['eac3', 'aac']);
        expect(portrait.hlsTsAudioCodecs).toStrictEqual(['eac3', 'aac', 'mp3']);
        expect(portrait.maxDefaultBitrate).toBe(40_000_000);
        expect(
            findCodec(portrait.videoCodecs, 'h264')?.profiles[0]?.maxResolution
        ).toStrictEqual({
            height: 3408,
            width: 1920
        });

        const audioOnly = probeDeviceCapabilities(tallPortraitCanDisplay, {
            castLiteOnly: true,
            displaySupported: false,
            hdrSupported: false,
            isGroup: true,
            touchInputSupported: true
        });

        expect(audioOnly.castLiteOnly).toBe(true);
        expect(audioOnly.displaySupported).toBe(false);
        expect(audioOnly.isGroup).toBe(true);
        expect(audioOnly.mp4VideoCodecs).toStrictEqual([]);
        expect(audioOnly.touchInputSupported).toBe(true);
        expect(audioOnly.videoCodecs).toStrictEqual([]);
        expect(audioOnly.maxDefaultBitrate).toBe(1_000_000);
    });

    test('probes a 1080p SDR-only multi-codec device and HDR-without-DoVi decoder gracefully', () => {
        const sdrOnlyCanDisplay: CanDisplayTypeFn = (
            mimeType,
            codec = '',
            width = 0,
            height = 0
        ): boolean => {
            if (width > 1920 || height > 1080) {
                return false;
            }

            if (mimeType === 'video/mp4') {
                return codec.startsWith('avc1') || codec.startsWith('hev1');
            }

            if (mimeType === 'video/webm') {
                if (
                    codec.endsWith('.110.09.16.09.0') ||
                    codec.endsWith('.110.09.18.09.0') ||
                    codec.endsWith('.01.09.16.09.01')
                ) {
                    return false;
                }

                return (
                    codec === 'vp8' ||
                    codec.startsWith('vp09') ||
                    codec.startsWith('av01')
                );
            }

            return false;
        };

        const sdr = probeDeviceCapabilities(sdrOnlyCanDisplay, {
            displaySupported: true,
            hdrSupported: false
        });

        expect(sdr.maxDefaultBitrate).toBe(20_000_000);
        expect(sdr.ac3Supported).toBe(false);
        expect(sdr.eac3Supported).toBe(false);
        expect(sdr.dtsSupported).toBe(false);
        expect(sdr.surroundSupported).toBe(false);
        expect(sdr.dvSupported).toBe(false);

        const hevcMain10 = findCodec(sdr.videoCodecs, 'hevc')?.profiles.find(
            (p) => p.profile === 'main 10'
        );
        const av1Main = findCodec(sdr.videoCodecs, 'av1')?.profiles.find(
            (p) => p.profile === 'main'
        );
        const vp9Profile2 = findCodec(sdr.videoCodecs, 'vp9')?.profiles.find(
            (p) => p.profile === 'Profile 2'
        );
        const h264High = findCodec(sdr.videoCodecs, 'h264')?.profiles.find(
            (p) => p.profile === 'high'
        );

        expect(hevcMain10?.ranges).toStrictEqual(['SDR']);
        expect(av1Main?.ranges).toStrictEqual(['SDR']);
        expect(vp9Profile2?.ranges).toStrictEqual(['SDR']);
        expect(h264High?.ranges).toStrictEqual(['SDR']);

        const hdrNoDoviDecoders = probeDeviceCapabilities(sdrOnlyCanDisplay, {
            displaySupported: true,
            dvSupported: true,
            hdrSupported: true
        });

        expect(
            findCodec(hdrNoDoviDecoders.videoCodecs, 'hevc')?.profiles.find(
                (p) => p.profile === 'main 10'
            )?.ranges
        ).toStrictEqual(['SDR', 'HDR10', 'HDR10Plus', 'HLG']);
        expect(
            findCodec(hdrNoDoviDecoders.videoCodecs, 'av1')?.profiles.find(
                (p) => p.profile === 'main'
            )?.ranges
        ).toStrictEqual(['SDR']);
        expect(
            findCodec(hdrNoDoviDecoders.videoCodecs, 'h264')?.profiles.find(
                (p) => p.profile === 'high'
            )?.ranges
        ).toStrictEqual(['SDR']);
    });

    test('handles all-false predicates, flaky base-only codec responses, and thrown errors', () => {
        const allFalse = probeDeviceCapabilities(() => false, {
            displaySupported: true,
            hdrSupported: false
        });

        expect(allFalse.ac3Supported).toBe(false);
        expect(allFalse.eac3Supported).toBe(false);
        expect(allFalse.dtsSupported).toBe(false);
        expect(allFalse.surroundSupported).toBe(false);
        expect(allFalse.dvSupported).toBe(false);
        expect(allFalse.hiResAudioSupported).toBe(false);
        expect(allFalse.mp4AudioCodecs).toStrictEqual(['aac', 'mp3']);
        expect(allFalse.hlsFmp4AudioCodecs).toStrictEqual(['aac']);
        expect(allFalse.hlsTsAudioCodecs).toStrictEqual(['aac', 'mp3']);
        expect(allFalse.mp4VideoCodecs).toStrictEqual([]);
        expect(allFalse.webmVideoCodecs).toStrictEqual([]);
        expect(allFalse.hlsFmp4VideoCodecs).toStrictEqual([]);
        expect(allFalse.hlsTsVideoCodecs).toStrictEqual([]);
        expect(allFalse.videoCodecs).toStrictEqual([]);
        expect(allFalse.maxDefaultBitrate).toBe(20_000_000);

        let h264Calls = 0;
        const transientBaseOnly: CanDisplayTypeFn = (mimeType, codec = '') => {
            if (mimeType === 'video/mp4' && codec === 'avc1.42000a') {
                h264Calls += 1;

                return h264Calls <= 2;
            }

            return false;
        };

        const transientResult = probeDeviceCapabilities(transientBaseOnly, {
            displaySupported: true,
            hdrSupported: false
        });

        expect(transientResult.mp4VideoCodecs).toStrictEqual([]);
        expect(transientResult.videoCodecs).toStrictEqual([]);

        let vp9Profile3Calls = 0;
        const flakyBitDepth: CanDisplayTypeFn = (mimeType, codec = '') => {
            if (mimeType === 'video/webm' && codec === 'vp09.00.10.08') {
                return true;
            }

            if (mimeType === 'video/webm' && codec === 'vp09.03.10.10') {
                vp9Profile3Calls += 1;

                return vp9Profile3Calls === 1;
            }

            return false;
        };
        const flakyBitDepthSnap = probeDeviceCapabilities(flakyBitDepth, {
            displaySupported: true,
            hdrSupported: false
        });

        expect(
            findCodec(flakyBitDepthSnap.videoCodecs, 'vp9')?.profiles.find(
                (p) => p.profile === 'Profile 3'
            )
        ).toBeUndefined();
        expect(
            findCodec(flakyBitDepthSnap.videoCodecs, 'vp9')?.profiles.map(
                (p) => p.profile
            )
        ).toStrictEqual(['Profile 0']);

        let vp8Calls = 0;
        const flakySingleProfileCodec: CanDisplayTypeFn = (
            mimeType,
            codec = ''
        ) => {
            if (mimeType === 'video/webm' && codec === 'vp8') {
                vp8Calls += 1;

                // Only the base and profile probes succeed.
                return vp8Calls <= 2;
            }

            return false;
        };
        const filteredCodecSnap = probeDeviceCapabilities(
            flakySingleProfileCodec,
            {
                displaySupported: true,
                hdrSupported: false
            }
        );

        expect(findCodec(filteredCodecSnap.videoCodecs, 'vp8')).toBeUndefined();

        const throwingProbe: CanDisplayTypeFn = () => {
            throw new Error('CAF media probe unavailable');
        };

        expect(() =>
            probeDeviceCapabilities(throwingProbe, {
                displaySupported: true,
                hdrSupported: false
            })
        ).toThrow('CAF media probe unavailable');
    });

    test('probes ec+3 Atmos, caps framerate on 30fps TVs, avoids IPC storm, and strictly passes integer resolutions', () => {
        const ecPlus3Only = probeDeviceCapabilities(
            (mimeType, codec) => mimeType === 'audio/mp4' && codec === 'ec+3',
            { displaySupported: false, hdrSupported: false }
        );

        expect(ecPlus3Only.eac3Supported).toBe(true);
        expect(ecPlus3Only.surroundSupported).toBe(true);
        expect(ecPlus3Only.videoCodecs).toStrictEqual([]);

        const probedWidths: number[] = [];
        const probedHeights: number[] = [];
        const capped30Fps: CanDisplayTypeFn = (
            mimeType,
            codec = '',
            width,
            height,
            framerate
        ): boolean => {
            if (width !== undefined) {
                probedWidths.push(width);
            }

            if (height !== undefined) {
                probedHeights.push(height);
            }

            if (framerate !== undefined && framerate > 30) {
                return false;
            }

            if ((width ?? 0) > 1920 || (height ?? 0) > 1080) {
                return false;
            }

            return mimeType === 'video/mp4' && codec.startsWith('avc1.6400');
        };

        const thirtyFpsSnap = probeDeviceCapabilities(
            (mimeType, codec = '', width, height, framerate) => {
                if (mimeType === 'video/mp4' && codec === 'avc1.42000a') {
                    return width === undefined;
                }

                return capped30Fps(mimeType, codec, width, height, framerate);
            },
            { displaySupported: true, hdrSupported: false }
        );

        expect(thirtyFpsSnap.videoCodecs[0]?.profiles[0]?.maxFramerate).toBe(
            30
        );
        expect(probedWidths.every((w) => Number.isInteger(w))).toBe(true);
        expect(probedHeights.every((h) => Number.isInteger(h))).toBe(true);
        expect(Math.max(...probedWidths)).toBeLessThanOrEqual(3839);

        const tallNineteenPointFive = probeDeviceCapabilities(
            (mimeType, codec = '', width = 0, height = 0) =>
                mimeType === 'video/mp4' &&
                codec.startsWith('avc1') &&
                width <= 1920 &&
                height <= 4200,
            { displaySupported: true, hdrSupported: false }
        );

        expect(
            findCodec(tallNineteenPointFive.videoCodecs, 'h264')?.profiles[0]
                ?.maxResolution
        ).toStrictEqual({
            height: 4160,
            width: 1920
        });

        const zeroResFallback = probeDeviceCapabilities(
            (mimeType, codec = '', width, height) =>
                mimeType === 'video/webm' &&
                codec === 'vp8' &&
                width === undefined &&
                height === undefined,
            { displaySupported: true, hdrSupported: false }
        );

        expect(zeroResFallback.videoCodecs).toStrictEqual([]);
        expect(zeroResFallback.webmVideoCodecs).toStrictEqual([]);

        const noFpsSupported = probeDeviceCapabilities(
            (mimeType, codec = '', width = 0, height = 0, framerate) => {
                if (framerate !== undefined) {
                    return false;
                }

                return (
                    mimeType === 'video/webm' &&
                    codec === 'vp8' &&
                    width <= 1920 &&
                    height <= 1080
                );
            },
            { displaySupported: true, hdrSupported: false }
        );

        expect(noFpsSupported.videoCodecs[0]?.profiles[0]?.maxFramerate).toBe(
            30
        );

        const mixedFps4k = probeDeviceCapabilities(
            (mimeType, codec = '', width = 0, height = 0, framerate) => {
                if (width > 3840 || height > 2160) {
                    return false;
                }

                if (mimeType === 'video/mp4' && codec.startsWith('avc1')) {
                    return framerate === undefined || framerate <= 30;
                }

                if (mimeType === 'video/mp4' && codec.startsWith('hev1')) {
                    return framerate === undefined || framerate <= 60;
                }

                return false;
            },
            { displaySupported: true, hdrSupported: false }
        );

        expect(
            findCodec(mixedFps4k.videoCodecs, 'hevc')?.profiles[0]?.maxFramerate
        ).toBe(60);
        expect(
            findCodec(mixedFps4k.videoCodecs, 'h264')?.profiles[0]?.maxFramerate
        ).toBe(30);

        const unboundedResolution = probeDeviceCapabilities(
            (mimeType, codec = '') =>
                mimeType === 'video/webm' && codec === 'vp8',
            { displaySupported: true, hdrSupported: false }
        );

        expect(
            findCodec(unboundedResolution.videoCodecs, 'vp8')?.profiles[0]
                ?.maxResolution.width
        ).toBeGreaterThanOrEqual(30720);
    });

    test('keeps vp9 in mp4VideoCodecs and webmVideoCodecs for DirectPlay while excluding vp9 from hlsFmp4VideoCodecs on Chromecast Ultra', () => {
        const chromecastUltraCanDisplay: CanDisplayTypeFn = (
            mimeType,
            codec = '',
            width = 0,
            height = 0
        ): boolean => {
            if (width > 3840 || height > 2160) {
                return false;
            }

            if (mimeType === 'video/mp4') {
                return (
                    codec.startsWith('avc1') ||
                    codec.startsWith('hev1') ||
                    codec.startsWith('vp09')
                );
            }

            if (mimeType === 'video/webm') {
                return codec === 'vp8' || codec.startsWith('vp09');
            }

            return false;
        };

        const ultra = probeDeviceCapabilities(chromecastUltraCanDisplay, {
            displaySupported: true,
            dvSupported: true,
            hdrSupported: true
        });

        expect(ultra.mp4VideoCodecs).toStrictEqual(['hevc', 'vp9', 'h264']);
        expect(ultra.webmVideoCodecs).toStrictEqual(['vp9', 'vp8']);
        expect(ultra.hlsFmp4VideoCodecs).toStrictEqual(['hevc', 'h264']);
        expect(ultra.hlsFmp4VideoCodecs).not.toContain('vp9');
    });

    test('caps H.264 and HEVC resolutions to ITU level luma ceilings even when Chrome 90 CastOS reports 4K true on lower levels', () => {
        const probedH264Dimensions: {
            readonly height: number;
            readonly width: number;
        }[] = [];
        const chrome90UltraCanDisplay: CanDisplayTypeFn = (
            mimeType,
            codec = '',
            width = 0,
            height = 0
        ): boolean => {
            if (mimeType !== 'video/mp4') {
                return false;
            }

            if (codec.startsWith('avc1.')) {
                const level = Number.parseInt(codec.slice(-2), 16);

                if (level > 42) {
                    return false;
                }

                if (width > 0 && height > 0) {
                    probedH264Dimensions.push({ height, width });
                }

                // Chrome 90 CastOS quirk: answers true for 3840x2160 on avc1.64002a (Level 4.2)
                return width <= 3840 && height <= 2160;
            }

            if (codec.startsWith('hev1.')) {
                const match = /\.L(\d+)\.B0$/.exec(codec);

                return (
                    match !== null &&
                    Number(match[1]) <= 153 &&
                    width <= 3840 &&
                    height <= 2160
                );
            }

            return false;
        };

        const ultra = probeDeviceCapabilities(chrome90UltraCanDisplay, {
            displaySupported: true,
            dvSupported: true,
            hdrSupported: true
        });
        const h264High = findCodec(ultra.videoCodecs, 'h264')?.profiles.find(
            (p) => p.profile === 'high'
        );
        const hevcMain10 = findCodec(ultra.videoCodecs, 'hevc')?.profiles.find(
            (p) => p.profile === 'main 10'
        );

        expect(h264High?.maxLevel).toBe(42);
        expect(h264High?.maxResolution).toStrictEqual({
            height: 1080,
            width: 1998
        });
        expect(
            probedH264Dimensions.every(
                (dim) =>
                    Math.ceil(dim.width / 16) *
                        Math.ceil(dim.height / 16) *
                        256 <=
                    2_228_224
            )
        ).toBe(true);
        expect(
            probedH264Dimensions.some(
                (dim) => dim.width === 2052 && dim.height === 1080
            )
        ).toBe(false);
        expect(probedH264Dimensions.some((dim) => dim.height > 1080)).toBe(
            false
        );
        expect(hevcMain10?.maxLevel).toBe(153);
        expect(hevcMain10?.maxResolution).toStrictEqual({
            height: 2160,
            width: 3840
        });
        expect(ultra.maxDefaultBitrate).toBe(40_000_000);

        // H.264 Level 4.1 (8,192 MBs = 2,097,152) selects exact 1920x1080 (8,160 MBs) and rejects 1998x1080 (8,500 MBs) and 2052x1080 (8,772 MBs)
        const h264L41 = probeDeviceCapabilities(
            (mimeType, codec = '', width = 0, height = 0) => {
                if (mimeType !== 'video/mp4' || !codec.startsWith('avc1.')) {
                    return false;
                }

                const level = Number.parseInt(codec.slice(-2), 16);

                return level <= 41 && width <= 3840 && height <= 2160;
            },
            { displaySupported: true, hdrSupported: false }
        );
        const h264L41High = findCodec(
            h264L41.videoCodecs,
            'h264'
        )?.profiles.find((p) => p.profile === 'high');

        expect(h264L41High?.maxLevel).toBe(41);
        expect(h264L41High?.maxResolution).toStrictEqual({
            height: 1080,
            width: 1920
        });
        expect(h264L41.maxDefaultBitrate).toBe(20_000_000);

        // H.264 Level 4.2-only device with Chrome 90 4K quirk stays at 1080p HD default bitrate tier
        const h264L42Only = probeDeviceCapabilities(
            (mimeType, codec = '', width = 0, height = 0) => {
                if (mimeType !== 'video/mp4' || !codec.startsWith('avc1.')) {
                    return false;
                }

                const level = Number.parseInt(codec.slice(-2), 16);

                if (level > 42) {
                    return false;
                }

                // Reject 1.9/1.85 cinema widths but lie true for 16:9 4K and tall/4:3/16:10 aspects
                if (width > 1920 && height === 1080) {
                    return false;
                }

                return width <= 3840 && height <= 2160;
            },
            { displaySupported: true, hdrSupported: false }
        );

        expect(
            findCodec(h264L42Only.videoCodecs, 'h264')?.profiles[0]
                ?.maxResolution
        ).toStrictEqual({ height: 1080, width: 1920 });
        expect(h264L42Only.maxDefaultBitrate).toBe(20_000_000);

        // H.264 Level 5.0 strictly rejects 3840x2160 (cap 5,652,480 luma samples)
        const h264L50 = probeDeviceCapabilities(
            (mimeType, codec = '', width = 0, height = 0) => {
                if (mimeType !== 'video/mp4' || !codec.startsWith('avc1.')) {
                    return false;
                }

                const level = Number.parseInt(codec.slice(-2), 16);

                return level <= 50 && width <= 3840 && height <= 2160;
            },
            { displaySupported: true, hdrSupported: false }
        );
        const h264L50High = findCodec(
            h264L50.videoCodecs,
            'h264'
        )?.profiles.find((p) => p.profile === 'high');

        expect(h264L50High?.maxLevel).toBe(50);
        expect(h264L50High?.maxResolution).toStrictEqual({
            height: 1440,
            width: 3456
        });
        expect(
            (h264L50High?.maxResolution.width ?? 0) *
                (h264L50High?.maxResolution.height ?? 0)
        ).toBeLessThanOrEqual(5_652_480);

        // HEVC Level 4.1 (123) strictly rejects 1440p and 2160p even when canDisplayType returns true
        const hevcL41 = probeDeviceCapabilities(
            (mimeType, codec = '', width = 0, height = 0) => {
                if (mimeType !== 'video/mp4' || !codec.startsWith('hev1.')) {
                    return false;
                }

                const match = /\.L(\d+)\.B0$/.exec(codec);

                return (
                    match !== null &&
                    Number(match[1]) <= 123 &&
                    width <= 3840 &&
                    height <= 2160
                );
            },
            { displaySupported: true, hdrSupported: false }
        );
        const hevcL41Main = findCodec(
            hevcL41.videoCodecs,
            'hevc'
        )?.profiles.find((p) => p.profile === 'main');

        expect(hevcL41Main?.maxLevel).toBe(123);
        expect(hevcL41Main?.maxResolution).toStrictEqual({
            height: 1080,
            width: 2052
        });
    });
});

/**
 * Return the frame rate limits and their applicability in the Jellyfin request.
 * @param profile - Device profile sent to Jellyfin.
 * @param codec - Video codec of interest.
 * @returns Ceiling and selectors from each frame rate rule.
 */
function frameRateRules(
    profile: DeviceProfile,
    codec: string
): readonly {
    readonly ceiling: string;
    readonly selectors: readonly (readonly string[])[];
}[] {
    return profile.CodecProfiles.filter(
        (entry) => entry.Type === 'Video' && entry.Codec === codec
    ).flatMap((entry) =>
        entry.Conditions.filter(
            (condition) => condition.Property === 'VideoFramerate'
        ).map((condition) => ({
            ceiling: condition.Value,
            selectors:
                entry.ApplyConditions?.map(({ Condition, Property, Value }) => [
                    Property,
                    Condition,
                    Value
                ]) ?? []
        }))
    );
}

describe('CAF decoder probes through Jellyfin profile generation', () => {
    const display = { displaySupported: true, hdrSupported: false };

    test('MP4-only AV1 retains SDR, bit depth and resolution limits even without WebM support', () => {
        const caps = probeDeviceCapabilities(
            (mime, codec = '', width = 0, height = 0) =>
                mime === 'video/mp4' &&
                codec.startsWith('av01.0.') &&
                width <= 3840 &&
                height <= 2160,
            display
        );
        const profile = buildDeviceProfile(caps, 40_000_000, {
            ...EMPTY_CAPABILITY_OVERRIDES,
            maxResolutionCap: '1080p'
        });

        expect(caps.webmVideoCodecs).toStrictEqual([]);
        expect(
            profile.TranscodingProfiles.filter(
                (entry) => entry.Type === 'Video'
            )
        ).toMatchObject([
            { Container: 'mp4', Protocol: 'hls', VideoCodec: 'av1' }
        ]);
        expect(
            profile.CodecProfiles.find((entry) => entry.Codec === 'av1')
                ?.Conditions
        ).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ Property: 'Width', Value: '1920' }),
                expect.objectContaining({ Property: 'Height', Value: '1080' }),
                expect.objectContaining({
                    Condition: 'LessThanEqual',
                    Property: 'VideoBitDepth',
                    Value: '8'
                }),
                expect.objectContaining({
                    Property: 'VideoRangeType',
                    Value: 'SDR'
                })
            ])
        );
    });

    test.each(['av1', 'vp9'] as const)(
        'keeps %s MP4 and WebM dimensions, rates and offers isolated',
        (name) => {
            const prefix = name === 'av1' ? 'av01.0.' : 'vp09.00.';
            const caps = probeDeviceCapabilities(
                (mime, codec = '', width = 0, height = 0, fps = 0) => {
                    if (!codec.startsWith(prefix)) {
                        return false;
                    }

                    return mime === 'video/mp4'
                        ? width <= 1920 && height <= 1080 && fps <= 30
                        : width <= 3840 && height <= 2160;
                },
                display
            );
            const profile = buildDeviceProfile(caps, 40_000_000);
            const rules = profile.CodecProfiles.filter(
                (entry) => entry.Codec === name
            );
            const bounds = rules.map(({ Conditions, Container }) => [
                Container,
                ...Conditions.filter((condition) =>
                    ['Width', 'Height', 'VideoFramerate'].includes(
                        condition.Property
                    )
                ).map((condition) => condition.Value)
            ]);

            expect(bounds).toStrictEqual([
                ['mp4,m4v', '1920', '1080', '30'],
                ['webm', '3840', '2160', '60']
            ]);
            expect(caps.mp4VideoCodecs).toStrictEqual([name]);
            expect(caps.webmVideoCodecs).toStrictEqual([name]);
            expect(caps.hlsFmp4VideoCodecs).toStrictEqual(
                name === 'vp9' ? [] : ['av1']
            );
        }
    );

    test.each([
        [30, 60],
        [60, 30]
    ])(
        'isolates 4K HEVC %i fps and 1080p H.264 %i fps before and after recovery',
        (hevcFps, h264Fps) => {
            const caps = probeDeviceCapabilities(
                (mime, codec = '', width = 0, height = 0, fps = 0) =>
                    mime === 'video/mp4' &&
                    ((codec.startsWith('hev1') &&
                        width <= 3840 &&
                        height <= 2160 &&
                        fps <= hevcFps) ||
                        (codec.startsWith('avc1') &&
                            width <= 1920 &&
                            height <= 1080 &&
                            fps <= h264Fps)),
                display
            );
            const normal = buildDeviceProfile(caps, 40_000_000);
            const recovery = buildDeviceProfile(caps, 40_000_000, {
                ...EMPTY_CAPABILITY_OVERRIDES,
                disableAv1: true,
                disableHevc: true
            });

            expect(frameRateRules(normal, 'hevc')).toStrictEqual([
                { ceiling: String(hevcFps), selectors: [] }
            ]);
            expect(frameRateRules(normal, 'h264')).toStrictEqual([
                { ceiling: String(h264Fps), selectors: [] }
            ]);
            expect(frameRateRules(recovery, 'h264')).toStrictEqual(
                frameRateRules(normal, 'h264')
            );
            expect(
                recovery.CodecProfiles.some((entry) => entry.Codec === 'hevc')
            ).toBe(false);
        }
    );

    test('allows 1080p60 without allowing 4K60, and removes the 30 fps condition under an HD cap', () => {
        let rateChecks = 0;
        const caps = probeDeviceCapabilities(
            (mime, codec = '', width = 0, height = 0, fps) => {
                if (fps !== undefined) {
                    rateChecks += 1;
                }

                return (
                    mime === 'video/mp4' &&
                    codec.startsWith('hev1.1.') &&
                    width <= 3840 &&
                    height <= 2160 &&
                    (fps === undefined ||
                        fps <= 30 ||
                        (width <= 1920 && height <= 1080))
                );
            },
            display
        );
        const normal = buildDeviceProfile(caps, 40_000_000);
        const limited = buildDeviceProfile(caps, 40_000_000, {
            ...EMPTY_CAPABILITY_OVERRIDES,
            maxResolutionCap: '1080p'
        });

        expect(rateChecks).toBe(2);
        expect(frameRateRules(normal, 'hevc')).toStrictEqual([
            { ceiling: '60', selectors: [] },
            {
                ceiling: '30',
                selectors: [['Width', 'GreaterThanEqual', '1921']]
            },
            {
                ceiling: '30',
                selectors: [['Height', 'GreaterThanEqual', '1081']]
            }
        ]);
        expect(frameRateRules(limited, 'hevc')).toStrictEqual([
            { ceiling: '60', selectors: [] }
        ]);
        expect(caps.videoCodecs[0]?.profiles[0]?.maxFramerate).toBe(30);
        expect(
            Object.isFrozen(caps.videoCodecs[0]?.profiles[0]?.fasterTier)
        ).toBe(true);
    });

    test('keeps the Main 10 rate condition scoped to Main 10 and clears it after SDR recovery', () => {
        const caps = probeDeviceCapabilities(
            (mime, codec = '', width = 0, height = 0, fps = 0) =>
                mime === 'video/mp4' &&
                codec.startsWith('hev1') &&
                width <= 3840 &&
                height <= 2160 &&
                (codec.startsWith('hev1.1.') || fps <= 30 || width <= 1920),
            { ...display, hdrSupported: true }
        );
        const normal = buildDeviceProfile(caps, 40_000_000);
        const sdr = buildDeviceProfile(caps, 40_000_000, {
            ...EMPTY_CAPABILITY_OVERRIDES,
            disableHdr: true
        });

        expect(frameRateRules(normal, 'hevc')).toStrictEqual([
            {
                ceiling: '60',
                selectors: [['VideoProfile', 'Equals', 'main 10']]
            },
            {
                ceiling: '30',
                selectors: [
                    ['VideoProfile', 'Equals', 'main 10'],
                    ['Width', 'GreaterThanEqual', '1921']
                ]
            },
            {
                ceiling: '30',
                selectors: [
                    ['VideoProfile', 'Equals', 'main 10'],
                    ['Height', 'GreaterThanEqual', '1081']
                ]
            },
            { ceiling: '60', selectors: [['VideoProfile', 'Equals', 'main']] }
        ]);
        expect(frameRateRules(sdr, 'hevc')).toStrictEqual([
            { ceiling: '60', selectors: [] }
        ]);
    });

    test('keeps equal-level AVC profiles separate when only High supports a faster HD tier', () => {
        const caps = probeDeviceCapabilities(
            (mime, codec = '', width = 0, height = 0, fps = 0) =>
                mime === 'video/mp4' &&
                (codec.startsWith('avc1.6400') ||
                    codec.startsWith('avc1.4200')) &&
                width <= 3840 &&
                height <= 2160 &&
                (fps <= 30 || (codec.startsWith('avc1.6400') && width <= 1920)),
            display
        );
        const limited = buildDeviceProfile(caps, 40_000_000, {
            ...EMPTY_CAPABILITY_OVERRIDES,
            maxResolutionCap: '1080p'
        });

        expect(
            frameRateRules(buildDeviceProfile(caps, 40_000_000), 'h264')
        ).toHaveLength(4);
        expect(frameRateRules(limited, 'h264')).toStrictEqual([
            { ceiling: '60', selectors: [['VideoProfile', 'Equals', 'high']] },
            {
                ceiling: '30',
                selectors: [['VideoProfile', 'Equals', 'baseline']]
            }
        ]);
    });

    test('checks the intermediate 4K tier on an 8K decoder and avoids redundant lower probes', () => {
        const checked: number[] = [];
        const caps = probeDeviceCapabilities(
            (mime, codec = '', width = 0, height = 0, fps) => {
                if (fps !== undefined) {
                    checked.push(width);
                }

                return (
                    mime === 'video/mp4' &&
                    codec.startsWith('av01.0.') &&
                    width <= 7680 &&
                    height <= 4320 &&
                    (fps === undefined || fps <= 30 || width <= 3840)
                );
            },
            display
        );
        const normal = buildDeviceProfile(caps, 40_000_000);
        const limited = buildDeviceProfile(caps, 40_000_000, {
            ...EMPTY_CAPABILITY_OVERRIDES,
            maxResolutionCap: '4k'
        });

        expect(checked).toStrictEqual([7680, 3840]);
        expect(frameRateRules(normal, 'av1')).toStrictEqual([
            { ceiling: '60', selectors: [] },
            {
                ceiling: '30',
                selectors: [['Width', 'GreaterThanEqual', '3841']]
            },
            {
                ceiling: '30',
                selectors: [['Height', 'GreaterThanEqual', '2161']]
            }
        ]);
        expect(frameRateRules(limited, 'av1')).toStrictEqual([
            { ceiling: '60', selectors: [] }
        ]);
    });
});
