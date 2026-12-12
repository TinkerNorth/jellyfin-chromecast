import { describe, expect, test } from 'vitest';
import {
    formatCodecString,
    getMinimumBitDepth,
    probeDeviceCapabilities,
    type CanDisplayTypeFn,
    type DeviceCapabilitiesSnapshot
} from '../../cast/capabilityProbe';
import type {
    CodecProfile,
    DeviceProfile,
    ProfileCondition,
    TranscodingProfile
} from '../../jellyfin/types';
import { buildDeviceProfile } from '../deviceProfile';

const NOT_PLAYABLE_IN_FMP4 = ['mp3', 'opus', 'ac3', 'eac3'];
const NOT_PLAYABLE_IN_TS = ['opus', 'flac', 'alac', 'vorbis', 'ac3', 'eac3'];

interface MockDeviceOptions {
    readonly ac3?: boolean;
    readonly av1?: boolean;
    readonly display?: boolean;
    readonly dovi?: boolean;
    readonly eac3?: boolean;
    readonly hdr?: boolean;
    readonly hevc?: boolean;
    readonly maxHeight?: number;
    readonly maxWidth?: number;
    readonly vp9?: boolean;
}

/**
 * Create a deterministic canDisplayType mock for capability probing tests.
 * @param options - Simulated device capabilities.
 * @returns CanDisplayTypeFn mock.
 */
function createCanDisplayType(options: MockDeviceOptions): CanDisplayTypeFn {
    const maxWidth = options.maxWidth ?? 1920;
    const maxHeight = options.maxHeight ?? 1080;

    return (mimeType, codec = '', width = 0, height = 0): boolean => {
        if (width > maxWidth || height > maxHeight) {
            return false;
        }

        if (mimeType === 'audio/mp4') {
            if (codec === 'ac-3') {
                return options.ac3 ?? false;
            }

            if (codec === 'ec-3') {
                return options.eac3 ?? false;
            }

            return false;
        }

        if (mimeType === 'video/mp4') {
            if (codec.startsWith('avc1')) {
                return true;
            }

            if (codec.startsWith('hev1')) {
                return options.hevc ?? false;
            }

            if (codec.startsWith('av01')) {
                return options.av1 ?? false;
            }

            if (
                codec.startsWith('dvhe') ||
                codec.startsWith('dvav') ||
                codec.startsWith('dav1')
            ) {
                return options.dovi ?? false;
            }

            return false;
        }

        if (mimeType === 'video/webm') {
            if (codec === 'vp8') {
                return true;
            }

            if (codec.startsWith('vp09')) {
                return options.vp9 ?? true;
            }

            if (codec.startsWith('av01')) {
                return options.av1 ?? false;
            }

            if (codec.startsWith('dav1')) {
                return options.dovi ?? false;
            }

            return false;
        }

        return false;
    };
}

/**
 * Probe and build a DeviceProfile for a simulated Cast device.
 * @param options - Simulated device capabilities.
 * @param maxBitrate - Optional bitrate override.
 * @returns Frozen Jellyfin DeviceProfile.
 */
function buildMockProfile(
    options: MockDeviceOptions,
    maxBitrate?: number
): DeviceProfile {
    const caps = probeDeviceCapabilities(createCanDisplayType(options), {
        displaySupported: options.display ?? true,
        hdrSupported: options.hdr ?? false
    });

    return buildDeviceProfile(caps, maxBitrate ?? caps.maxDefaultBitrate);
}

/**
 * Extract video HLS transcoding profiles from a DeviceProfile.
 * @param profile - Jellyfin DeviceProfile.
 * @returns Matching video HLS TranscodingProfiles.
 */
function videoHlsProfiles(profile: DeviceProfile): TranscodingProfile[] {
    return profile.TranscodingProfiles.filter(
        (entry) => entry.Protocol === 'hls' && entry.Type === 'Video'
    );
}

describe('capabilityProbe and deviceProfile', () => {
    test('formats RFC 6381 codec strings and minimum bit depths accurately', () => {
        expect(formatCodecString('h264', 'high', 41)).toBe('avc1.640029');
        expect(formatCodecString('h264', 'constrained baseline', 30)).toBe(
            'avc1.42401e'
        );
        expect(formatCodecString('hevc', 'main 10', 120)).toBe(
            'hev1.1.4.L120.B0'
        );
        expect(formatCodecString('hevc', 'high', 150)).toBe('hev1.1.4.H150.B0');
        expect(formatCodecString('vp8')).toBe('vp8');
        expect(formatCodecString('vp9', 'Profile 2', 5.0, 10)).toBe(
            'vp09.02.50.10'
        );
        expect(formatCodecString('av1', 'professional', 12, 10)).toBe(
            'av01.2.12M.10'
        );
        expect(getMinimumBitDepth('vp9', 'Profile 2')).toBe(10);
        expect(getMinimumBitDepth('vp9', 'Profile 0')).toBe(8);
        expect(getMinimumBitDepth('hevc', 'main 10')).toBe(8);
    });

    test('derives realistic device-tier default bitrates for 4K, 1080p, and audio-only devices', () => {
        const fourK = probeDeviceCapabilities(
            createCanDisplayType({
                hevc: true,
                maxHeight: 2160,
                maxWidth: 3840
            }),
            { displaySupported: true, hdrSupported: true }
        );
        const hd = probeDeviceCapabilities(createCanDisplayType({}), {
            displaySupported: true,
            hdrSupported: false
        });
        const audioOnly = probeDeviceCapabilities(createCanDisplayType({}), {
            displaySupported: false,
            hdrSupported: false
        });

        expect(fourK.maxDefaultBitrate).toBe(40_000_000);
        expect(hd.maxDefaultBitrate).toBe(20_000_000);
        expect(audioOnly.maxDefaultBitrate).toBe(1_000_000);
        expect(audioOnly.videoCodecs).toStrictEqual([]);
    });

    test('announces fMP4 HLS before TS HLS, most-capable video codecs first, and MSE-safe audio', () => {
        const profile = buildMockProfile({
            ac3: true,
            av1: true,
            eac3: true,
            hevc: true
        });
        const hls = videoHlsProfiles(profile);

        const [fmp4Hls, tsHls] = hls;

        expect(hls.map((entry) => entry.Container)).toStrictEqual([
            'mp4',
            'ts'
        ]);
        expect(fmp4Hls?.VideoCodec).toBe('av1,hevc,h264');
        expect(fmp4Hls?.AudioCodec).toBe('aac');
        expect(tsHls?.VideoCodec).toBe('h264');
        expect(tsHls?.AudioCodec).toBe('aac,mp3');

        for (const hlsProfile of hls) {
            expect(hlsProfile.BreakOnNonKeyFrames).toBe(false);

            const forbidden =
                hlsProfile.Container === 'mp4'
                    ? NOT_PLAYABLE_IN_FMP4
                    : NOT_PLAYABLE_IN_TS;

            for (const codec of hlsProfile.AudioCodec.split(',')) {
                expect(forbidden).not.toContain(codec);
            }
        }

        const mp4DirectPlay = profile.DirectPlayProfiles.find(
            (entry) => entry.Type === 'Video' && entry.Container.includes('mp4')
        );

        expect(mp4DirectPlay?.VideoCodec).toBe('av1,hevc,h264');
        expect(mp4DirectPlay?.AudioCodec?.split(',')).toStrictEqual([
            'aac',
            'mp3',
            'eac3',
            'ac3'
        ]);

        const webmVideoCodecs = profile.DirectPlayProfiles.filter(
            (entry) => entry.Type === 'Video' && entry.Container === 'webm'
        ).map((entry) => entry.VideoCodec);

        expect(webmVideoCodecs).toStrictEqual(['av1', 'vp9', 'vp8']);
    });

    test('orders H.264 profiles most capable first and leads HEVC with a server-rankable profile', () => {
        const profile = buildMockProfile({ hevc: true });
        const h264Profiles = profile.CodecProfiles.filter(
            (entry) => entry.Type === 'Video' && entry.Codec === 'h264'
        ).flatMap(
            (entry) =>
                entry.Conditions.find(
                    (c) => c.Property === 'VideoProfile'
                )?.Value.split('|') ?? []
        );

        expect(h264Profiles).toStrictEqual([
            'high 10',
            'high',
            'main',
            'baseline',
            'constrained baseline'
        ]);

        const hevcProfiles = profile.CodecProfiles.filter(
            (entry) => entry.Type === 'Video' && entry.Codec === 'hevc'
        ).flatMap(
            (entry) =>
                entry.Conditions.find(
                    (c) => c.Property === 'VideoProfile'
                )?.Value.split('|') ?? []
        );

        expect(hevcProfiles[0]).toBe('main 10');
    });

    test('announces HDR10/HDR10+/HLG and Dolby Vision independently across HEVC, AV1, VP9, and H.264', () => {
        const fullHdrDovi = buildMockProfile({
            av1: true,
            dovi: true,
            hdr: true,
            hevc: true
        });
        const hevcRanges = fullHdrDovi.CodecProfiles.filter(
            (entry) => entry.Type === 'Video' && entry.Codec === 'hevc'
        )
            .map((entry) =>
                entry.Conditions.find((c) => c.Property === 'VideoRangeType')
            )
            .filter((c): c is ProfileCondition => c !== undefined)
            .map((c) => c.Value.split('|'));

        const tenBitEntries = hevcRanges.filter((r) => r.includes('HDR10'));

        expect(tenBitEntries).toHaveLength(2);
        expect(tenBitEntries[0]).toStrictEqual(
            expect.arrayContaining([
                'SDR',
                'HDR10',
                'HDR10Plus',
                'HLG',
                'DOVI',
                'DOVIWithSDR',
                'DOVIWithHLG',
                'DOVIWithHDR10'
            ])
        );

        const sdrOnly = buildMockProfile({ hevc: true });
        const sdrHevcRanges = sdrOnly.CodecProfiles.filter(
            (entry) => entry.Type === 'Video' && entry.Codec === 'hevc'
        )
            .map((entry) =>
                entry.Conditions.find((c) => c.Property === 'VideoRangeType')
            )
            .filter((c): c is ProfileCondition => c !== undefined)
            .map((c) => c.Value.split('|'));

        for (const rangeList of sdrHevcRanges) {
            expect(rangeList).toStrictEqual(['SDR']);
        }
    });

    test('evaluates multi-profile ApplyConditions without contradictions on Jellyfin server rules', () => {
        const profile = buildMockProfile({ hdr: true, hevc: true });
        const hevcEntries = profile.CodecProfiles.filter(
            (entry) => entry.Type === 'Video' && entry.Codec === 'hevc'
        );

        interface StreamFixture {
            readonly bitDepth: number;
            readonly height: number;
            readonly level: number;
            readonly profile: string;
            readonly rangeType: string;
            readonly width: number;
        }

        const evalCondition = (
            condition: ProfileCondition,
            stream: StreamFixture
        ): boolean => {
            const values: Record<string, string> = {
                Height: String(stream.height),
                IsAnamorphic: 'false',
                VideoBitDepth: String(stream.bitDepth),
                VideoLevel: String(stream.level),
                VideoProfile: stream.profile,
                VideoRangeType: stream.rangeType,
                Width: String(stream.width)
            };
            const actual = values[condition.Property];

            if (actual === undefined) {
                return false;
            }

            switch (condition.Condition) {
                case 'Equals':
                    return actual === condition.Value;
                case 'EqualsAny':
                    return condition.Value.split('|').includes(actual);
                case 'GreaterThanEqual':
                    return Number(actual) >= Number(condition.Value);
                case 'LessThanEqual':
                    return Number(actual) <= Number(condition.Value);
                case 'NotEquals':
                    return actual !== condition.Value;
            }
        };

        const applies = (entry: CodecProfile, stream: StreamFixture): boolean =>
            (entry.ApplyConditions ?? []).every((c) =>
                evalCondition(c, stream)
            );

        const accepts = (stream: StreamFixture): boolean =>
            hevcEntries
                .filter((entry) => applies(entry, stream))
                .every((entry) =>
                    entry.Conditions.every((c) => evalCondition(c, stream))
                );

        expect(
            accepts({
                bitDepth: 10,
                height: 1080,
                level: 150,
                profile: 'main 10',
                rangeType: 'HDR10',
                width: 1920
            })
        ).toBe(true);

        expect(
            accepts({
                bitDepth: 8,
                height: 1080,
                level: 150,
                profile: 'main',
                rangeType: 'SDR',
                width: 1920
            })
        ).toBe(true);

        expect(
            accepts({
                bitDepth: 8,
                height: 1080,
                level: 150,
                profile: 'rext',
                rangeType: 'SDR',
                width: 1920
            })
        ).toBe(false);
    });

    test('omits video profiles and subtitle profiles on audio-only Cast devices and falls back to HTTP when HLS is empty', () => {
        const audioOnly = buildMockProfile({ display: false });

        expect(audioOnly.SubtitleProfiles).toStrictEqual([]);
        expect(
            audioOnly.DirectPlayProfiles.every(
                (entry) => entry.Type === 'Audio'
            )
        ).toBe(true);
        expect(
            audioOnly.TranscodingProfiles.every(
                (entry) => entry.Type === 'Audio'
            )
        ).toBe(true);

        const webmOnly = probeDeviceCapabilities(
            (mime, codec) => mime === 'video/webm' && codec === 'vp8',
            { displaySupported: true, hdrSupported: false }
        );
        const webmProfile = buildDeviceProfile(webmOnly, 10_000_000);

        expect(
            webmProfile.TranscodingProfiles.some(
                (entry) =>
                    entry.Type === 'Video' &&
                    entry.Protocol === 'http' &&
                    entry.Container === 'webm'
            )
        ).toBe(true);
    });

    test('handles edge-case capability snapshots: empty video profiles, HTTP MP4 fallback, custom audio containers, and low bitrate caps', () => {
        const snapshot: DeviceCapabilitiesSnapshot = Object.freeze({
            ac3Supported: true,
            audioCodecs: Object.freeze(['aac', 'flac', 'ac3', 'alac']),
            displaySupported: true,
            eac3Supported: false,
            hdrSupported: false,
            hlsFmp4AudioCodecs: Object.freeze([]),
            hlsFmp4VideoCodecs: Object.freeze([]),
            hlsTsAudioCodecs: Object.freeze(['aac']),
            hlsTsVideoCodecs: Object.freeze([]),
            maxDefaultBitrate: 10_000_000,
            mp4AudioCodecs: Object.freeze(['aac']),
            mp4VideoCodecs: Object.freeze(['h264'] as const),
            videoCodecs: Object.freeze([
                Object.freeze({
                    codec: 'av1' as const,
                    profiles: Object.freeze([])
                }),
                Object.freeze({
                    codec: 'h264' as const,
                    profiles: Object.freeze([
                        Object.freeze({
                            maxBitDepth: 8,
                            maxLevel: 41,
                            maxResolution: Object.freeze({
                                height: 1080,
                                width: 1920
                            }),
                            minBitDepth: 8,
                            profile: 'high',
                            ranges: Object.freeze(['SDR'] as const)
                        }),
                        Object.freeze({
                            maxBitDepth: 8,
                            maxLevel: 40,
                            maxResolution: Object.freeze({
                                height: 1080,
                                width: 1920
                            }),
                            minBitDepth: 8,
                            profile: 'main',
                            ranges: Object.freeze(['SDR'] as const)
                        })
                    ])
                }),
                Object.freeze({
                    codec: 'hevc' as const,
                    profiles: Object.freeze([
                        Object.freeze({
                            maxBitDepth: 10,
                            maxLevel: 120,
                            maxResolution: Object.freeze({
                                height: 2160,
                                width: 3840
                            }),
                            minBitDepth: 8,
                            profile: 'main 10',
                            ranges: Object.freeze(['SDR', 'HDR10'] as const)
                        }),
                        Object.freeze({
                            maxBitDepth: 10,
                            maxLevel: 120,
                            maxResolution: Object.freeze({
                                height: 2160,
                                width: 3840
                            }),
                            minBitDepth: 8,
                            profile: 'main',
                            ranges: Object.freeze(['SDR', 'HLG'] as const)
                        })
                    ])
                })
            ]),
            webmAudioCodecs: Object.freeze([]),
            webmVideoCodecs: Object.freeze([])
        });

        const lowBitrateProfile = buildDeviceProfile(snapshot, 128_000);

        expect(Object.isFrozen(lowBitrateProfile)).toBe(true);
        expect(lowBitrateProfile.MusicStreamingTranscodingBitrate).toBe(
            128_000
        );
        expect(lowBitrateProfile.MaxStreamingBitrate).toBe(128_000);

        const audioDirectPlay = lowBitrateProfile.DirectPlayProfiles.filter(
            (entry) => entry.Type === 'Audio'
        );

        expect(audioDirectPlay).toStrictEqual([
            { AudioCodec: 'aac', Container: 'm4a', Type: 'Audio' },
            { AudioCodec: 'flac', Container: 'flac', Type: 'Audio' },
            { AudioCodec: 'ac3', Container: 'ac3', Type: 'Audio' },
            { AudioCodec: 'alac', Container: 'alac', Type: 'Audio' }
        ]);

        expect(
            lowBitrateProfile.CodecProfiles.some(
                (entry) => entry.Type === 'Video' && entry.Codec === 'av1'
            )
        ).toBe(false);
        expect(
            lowBitrateProfile.CodecProfiles.filter(
                (entry) => entry.Type === 'Video' && entry.Codec === 'h264'
            )
        ).toHaveLength(3);
        expect(
            lowBitrateProfile.CodecProfiles.filter(
                (entry) => entry.Type === 'Video' && entry.Codec === 'hevc'
            )
        ).toHaveLength(3);

        const httpMp4Fallback = lowBitrateProfile.TranscodingProfiles.find(
            (entry) =>
                entry.Type === 'Video' &&
                entry.Protocol === 'http' &&
                entry.Container === 'mp4'
        );

        expect(httpMp4Fallback).toStrictEqual({
            AudioCodec: 'aac',
            Container: 'mp4',
            Context: 'Streaming',
            MinSegments: 1,
            Protocol: 'http',
            Type: 'Video',
            VideoCodec: 'h264'
        });

        const noVideoCodecs = buildDeviceProfile(
            Object.freeze({
                ...snapshot,
                mp4VideoCodecs: Object.freeze([]),
                videoCodecs: Object.freeze([])
            }),
            5_000_000
        );

        expect(noVideoCodecs.MusicStreamingTranscodingBitrate).toBe(192_000);
        expect(
            noVideoCodecs.DirectPlayProfiles.some(
                (entry) => entry.Type === 'Video'
            )
        ).toBe(false);
        expect(
            noVideoCodecs.TranscodingProfiles.some(
                (entry) => entry.Type === 'Video'
            )
        ).toBe(false);
    });

    test('emits TS-only or fMP4-only HLS transcoding profiles when only one HLS container has codecs', () => {
        const base = probeDeviceCapabilities(createCanDisplayType({}), {
            displaySupported: true,
            hdrSupported: false
        });
        const fmp4Only = buildDeviceProfile(
            Object.freeze({
                ...base,
                hlsTsVideoCodecs: Object.freeze([])
            }),
            20_000_000
        );
        const tsOnly = buildDeviceProfile(
            Object.freeze({
                ...base,
                hlsFmp4AudioCodecs: Object.freeze([])
            }),
            20_000_000
        );

        expect(
            videoHlsProfiles(fmp4Only).map((entry) => entry.Container)
        ).toStrictEqual(['mp4']);
        expect(
            videoHlsProfiles(tsOnly).map((entry) => entry.Container)
        ).toStrictEqual(['ts']);
    });
});
