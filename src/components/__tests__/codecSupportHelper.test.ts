import { VideoRangeType } from '@jellyfin/sdk/lib/generated-client';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import {
    getMaxBitrateSupport,
    getMaxResolutionSupported,
    getSupportedAudioCodecs,
    getSupportedHLSInFmp4AudioCodecs,
    getSupportedHLSInFmp4VideoCodecs,
    getSupportedHLSInTsAudioCodecs,
    getSupportedHLSInTsVideoCodecs,
    getSupportedMP4AudioCodecs,
    getSupportedMP4VideoCodecs,
    getSupportedVideoCodecs,
    getSupportedWebMAudioCodecs,
    getSupportedWebMVideoCodecs,
    getVideoCodecHighestBitDepthSupport,
    getVideoCodecHighestLevelSupport,
    getVideoCodecMinimumBitDepth,
    getVideoProfileSupport,
    getVideoRangeSupport,
    hasAC3Support,
    hasEAC3Support,
    hasHdrSupport,
    hasTextTrackSupport,
    hasVideoCodecSupport,
    hasVideoSupport,
    Resolution,
    VideoCodec
} from '../codecSupportHelper';

type CanDisplayTypeFn = (
    mimeType: string,
    codecs?: string,
    width?: number,
    height?: number
) => boolean;

const installCastCodecMock = (
    canDisplayType: CanDisplayTypeFn,
    capabilities?: Record<string, boolean>
): void => {
    // @ts-expect-error cast global is mocked for unit tests
    global.cast = {
        framework: {
            CastReceiverContext: {
                getInstance: (): unknown => ({
                    canDisplayType,
                    getDeviceCapabilities: ():
                        Record<string, boolean> | undefined => capabilities
                })
            },
            system: {
                DeviceCapabilities: {
                    DISPLAY_SUPPORTED: 'display_supported',
                    IS_HDR_SUPPORTED: 'is_hdr_supported'
                }
            }
        }
    };
};

describe('codecSupportHelper', () => {
    beforeEach(() => {
        vi.restoreAllMocks();
        installCastCodecMock(() => false, {
            display_supported: true,
            is_hdr_supported: false
        });
    });

    test('Resolution.equals compares width and height accurately', () => {
        const hd = new Resolution(1920, 1080);

        expect(hd.equals(new Resolution(1920, 1080))).toBe(true);
        expect(hd.equals(new Resolution(1280, 1080))).toBe(false);
        expect(hd.equals(new Resolution(1920, 720))).toBe(false);
    });

    test('probes AC-3, E-AC-3, HDR, video, and text track capabilities', () => {
        installCastCodecMock(
            (mime, codec) =>
                mime === 'audio/mp4' && (codec === 'ac-3' || codec === 'ec-3'),
            {
                display_supported: true,
                is_hdr_supported: true
            }
        );

        expect(hasAC3Support()).toBe(true);
        expect(hasEAC3Support()).toBe(true);
        expect(hasHdrSupport()).toBe(true);
        expect(hasVideoSupport()).toBe(true);
        expect(hasTextTrackSupport()).toBe(true);
        expect(getSupportedMP4AudioCodecs()).toStrictEqual([
            'aac',
            'mp3',
            'eac3',
            'ac3'
        ]);

        installCastCodecMock(() => false, undefined);

        expect(hasAC3Support()).toBe(false);
        expect(hasEAC3Support()).toBe(false);
        expect(hasHdrSupport()).toBe(false);
        expect(hasVideoSupport()).toBeUndefined();
        expect(getSupportedMP4AudioCodecs()).toStrictEqual(['aac', 'mp3']);
    });

    test('enumerates supported video codecs and container-specific codec lists', () => {
        installCastCodecMock((mime, codec) => {
            const name = codec ?? '';

            if (mime === 'video/mp4') {
                return (
                    name.startsWith('avc1') ||
                    name.startsWith('hev1') ||
                    name.startsWith('av01')
                );
            }

            if (mime === 'video/webm') {
                return (
                    name === 'vp8' ||
                    name.startsWith('vp09') ||
                    name.startsWith('av01')
                );
            }

            return false;
        });

        expect(hasVideoCodecSupport(VideoCodec.H264)).toBe(true);
        expect(hasVideoCodecSupport(VideoCodec.H265)).toBe(true);
        expect(hasVideoCodecSupport(VideoCodec.VP8)).toBe(true);
        expect(hasVideoCodecSupport(VideoCodec.VP9)).toBe(true);
        expect(hasVideoCodecSupport(VideoCodec.AV1)).toBe(true);
        expect(getSupportedVideoCodecs()).toStrictEqual([
            VideoCodec.H264,
            VideoCodec.H265,
            VideoCodec.VP8,
            VideoCodec.VP9,
            VideoCodec.AV1
        ]);
        expect(getSupportedMP4VideoCodecs()).toStrictEqual([
            VideoCodec.AV1,
            VideoCodec.H265,
            VideoCodec.H264
        ]);
        expect(getSupportedHLSInFmp4VideoCodecs()).toStrictEqual([
            VideoCodec.AV1,
            VideoCodec.H265,
            VideoCodec.H264
        ]);
        expect(getSupportedHLSInTsVideoCodecs()).toStrictEqual([
            VideoCodec.H264
        ]);
        expect(getSupportedWebMVideoCodecs()).toStrictEqual([
            VideoCodec.AV1,
            VideoCodec.VP9,
            VideoCodec.VP8
        ]);
        expect(getSupportedHLSInFmp4AudioCodecs()).toStrictEqual(['aac']);
        expect(getSupportedHLSInTsAudioCodecs()).toStrictEqual(['aac', 'mp3']);
        expect(getSupportedWebMAudioCodecs()).toStrictEqual(['vorbis', 'opus']);
        expect(getSupportedAudioCodecs()).toStrictEqual([
            'opus',
            'vorbis',
            'mp3',
            'aac',
            'flac',
            'wav'
        ]);
        expect(getMaxBitrateSupport()).toBe(120000000);
    });

    test('computes HEVC video ranges across all Dolby Vision level tiers', () => {
        const probed: string[] = [];

        installCastCodecMock(
            (_mime, codec) => {
                if (codec) {
                    probed.push(codec);
                }

                return true;
            },
            {
                display_supported: true,
                is_hdr_supported: true
            }
        );

        const nonTenBit = getVideoRangeSupport(VideoCodec.H265, 'main', 120);

        expect([...nonTenBit]).toStrictEqual([VideoRangeType.Sdr]);

        const hevcLevels: [number, string][] = [
            [90, '01'],
            [93, '03'],
            [120, '04'],
            [123, '06'],
            [150, '07'],
            [153, '10'],
            [180, '11'],
            [183, '13']
        ];

        for (const [level, expectedDoviLevel] of hevcLevels) {
            probed.length = 0;

            const ranges = getVideoRangeSupport(
                VideoCodec.H265,
                'Main 10',
                level
            );

            expect(probed).toContain(`dvhe.05.${expectedDoviLevel}`);
            expect(probed).toContain(`dvhe.08.${expectedDoviLevel}`);
            expect(ranges.has(VideoRangeType.Hdr10)).toBe(true);
            expect(ranges.has(VideoRangeType.Hdr10Plus)).toBe(true);
            expect(ranges.has(VideoRangeType.Hlg)).toBe(true);
            expect(ranges.has(VideoRangeType.Dovi)).toBe(true);
            expect(ranges.has(VideoRangeType.DoviWithSdr)).toBe(true);
            expect(ranges.has(VideoRangeType.DoviWithHlg)).toBe(true);
            expect(ranges.has(VideoRangeType.DoviWithHdr10)).toBe(true);
        }
    });

    test('computes AV1 video ranges across all Dolby Vision level tiers, HDR10, and HLG', () => {
        const probed: string[] = [];

        installCastCodecMock((_mime, codec) => {
            if (codec) {
                probed.push(codec);
            }

            return true;
        });

        const av1Levels: [number, string][] = [
            [4, '01'],
            [5, '03'],
            [8, '04'],
            [9, '06'],
            [12, '07'],
            [13, '10'],
            [16, '11'],
            [17, '13']
        ];

        for (const [level, expectedDoviLevel] of av1Levels) {
            probed.length = 0;

            const ranges = getVideoRangeSupport(VideoCodec.AV1, 'main', level);

            expect(probed).toContain(`dav1.10.${expectedDoviLevel}`);
            expect(ranges.has(VideoRangeType.Hdr10)).toBe(true);
            expect(ranges.has(VideoRangeType.Hdr10Plus)).toBe(true);
            expect(ranges.has(VideoRangeType.Hlg)).toBe(true);
            expect(ranges.has(VideoRangeType.Dovi)).toBe(true);
            expect(ranges.has(VideoRangeType.DoviWithSdr)).toBe(true);
            expect(ranges.has(VideoRangeType.DoviWithHlg)).toBe(true);
            expect(ranges.has(VideoRangeType.DoviWithHdr10)).toBe(true);
        }
    });

    test('computes VP9, VP8, and H.264 video ranges across all H.264 Dolby Vision level tiers', () => {
        const probed: string[] = [];

        installCastCodecMock((_mime, codec) => {
            if (codec) {
                probed.push(codec);
            }

            return true;
        });

        const vp9Ranges = getVideoRangeSupport(
            VideoCodec.VP9,
            'Profile 2',
            5.0
        );

        expect(vp9Ranges.has(VideoRangeType.Hdr10)).toBe(true);
        expect([...getVideoRangeSupport(VideoCodec.VP8, '', 1)]).toStrictEqual([
            VideoRangeType.Sdr
        ]);
        expect([
            ...getVideoRangeSupport(VideoCodec.H264, 'main', 41)
        ]).toStrictEqual([VideoRangeType.Sdr]);

        const h264Levels: [number, string][] = [
            [30, '01'],
            [31, '02'],
            [41, '05'],
            [50, '06'],
            [51, '08'],
            [52, '10'],
            [60, '12'],
            [62, '13']
        ];

        for (const [level, expectedDoviLevel] of h264Levels) {
            probed.length = 0;

            const ranges = getVideoRangeSupport(VideoCodec.H264, 'high', level);

            expect(probed).toContain(`dvav.09.${expectedDoviLevel}`);
            expect(ranges.has(VideoRangeType.DoviWithSdr)).toBe(true);
        }
    });

    test('detects max resolution with standard 16:9 steps and wider aspect expansion', () => {
        installCastCodecMock((_mime, _codec, width = 0, height = 0) => {
            return width <= 3840 && height <= 2160;
        });

        const standard4k = getMaxResolutionSupported(
            VideoCodec.H265,
            'main 10',
            153,
            10
        );

        expect(standard4k.equals(new Resolution(3840, 2160))).toBe(true);

        installCastCodecMock((_mime, _codec, width = 0, height = 0) => {
            return (
                (width <= 1920 && height <= 1080) ||
                (width === Math.floor(1080 * 2.4) && height === 1080)
            );
        });

        const cinemaWide = getMaxResolutionSupported(
            VideoCodec.H264,
            'high',
            41,
            8
        );

        expect(
            cinemaWide.equals(new Resolution(Math.floor(1080 * 2.4), 1080))
        ).toBe(true);

        installCastCodecMock(() => false);

        const unsupported = getMaxResolutionSupported(
            VideoCodec.AV1,
            'main',
            8,
            8
        );

        expect(unsupported.equals(new Resolution(0, 0))).toBe(true);
    });

    test('probes supported video profiles, highest levels, and bit depths for every codec', () => {
        installCastCodecMock(() => true);

        expect(getVideoProfileSupport(VideoCodec.H264)).toStrictEqual([
            'high 10',
            'high',
            'main',
            'baseline',
            'constrained baseline'
        ]);
        expect(getVideoProfileSupport(VideoCodec.H265)).toStrictEqual([
            'main 10',
            'main',
            'high 10',
            'high'
        ]);
        expect(getVideoProfileSupport(VideoCodec.AV1)).toStrictEqual([
            'professional',
            'high',
            'main'
        ]);
        expect(getVideoProfileSupport(VideoCodec.VP8)).toStrictEqual(['']);
        expect(getVideoProfileSupport(VideoCodec.VP9)).toStrictEqual([
            'Profile 3',
            'Profile 2',
            'Profile 1',
            'Profile 0'
        ]);

        expect(getVideoCodecHighestLevelSupport(VideoCodec.H264, 'high')).toBe(
            62
        );
        expect(
            getVideoCodecHighestLevelSupport(VideoCodec.H265, 'main 10')
        ).toBe(186);
        expect(getVideoCodecHighestLevelSupport(VideoCodec.AV1, 'main')).toBe(
            19
        );
        expect(
            getVideoCodecHighestLevelSupport(VideoCodec.VP8)
        ).toBeUndefined();
        expect(
            getVideoCodecHighestLevelSupport(VideoCodec.VP9, 'Profile 2', 10)
        ).toBe(6.2);

        installCastCodecMock((_mime, codec) => codec === 'avc1.64000a');
        expect(getVideoCodecHighestLevelSupport(VideoCodec.H264, 'high')).toBe(
            10
        );

        installCastCodecMock(() => false);
        expect(
            getVideoCodecHighestLevelSupport(VideoCodec.H264, 'high')
        ).toBeUndefined();

        installCastCodecMock(() => true);
        expect(
            getVideoCodecHighestBitDepthSupport(VideoCodec.H264, 'high 10', 41)
        ).toBe(10);
        expect(
            getVideoCodecHighestBitDepthSupport(VideoCodec.H264, 'high', 41)
        ).toBe(8);
        expect(
            getVideoCodecHighestBitDepthSupport(VideoCodec.H265, 'main 10', 120)
        ).toBe(10);
        expect(
            getVideoCodecHighestBitDepthSupport(VideoCodec.H265, 'main', 120)
        ).toBe(8);
        expect(
            getVideoCodecHighestBitDepthSupport(
                VideoCodec.AV1,
                'professional',
                8
            )
        ).toBe(10);
        expect(
            getVideoCodecHighestBitDepthSupport(VideoCodec.AV1, 'main', 8)
        ).toBe(8);
        expect(getVideoCodecHighestBitDepthSupport(VideoCodec.VP8)).toBe(8);
        expect(
            getVideoCodecHighestBitDepthSupport(
                VideoCodec.VP9,
                'Profile 2',
                5.0
            )
        ).toBe(12);
        expect(
            getVideoCodecHighestBitDepthSupport(
                VideoCodec.VP9,
                'Profile 0',
                5.0
            )
        ).toBe(8);

        expect(getVideoCodecMinimumBitDepth(VideoCodec.VP9, 'Profile 2')).toBe(
            10
        );
        expect(getVideoCodecMinimumBitDepth(VideoCodec.VP9, 'Profile 3')).toBe(
            10
        );
        expect(getVideoCodecMinimumBitDepth(VideoCodec.VP9, 'Profile 0')).toBe(
            8
        );
        expect(getVideoCodecMinimumBitDepth(VideoCodec.H265, 'main 10')).toBe(
            8
        );
    });
});
