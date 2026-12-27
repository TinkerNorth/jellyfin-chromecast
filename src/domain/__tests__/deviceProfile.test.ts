import { describe, expect, test } from 'vitest';
import type {
    DeviceCapabilitiesSnapshot,
    ProbedVideoCodec,
    ProbedVideoProfile,
    VideoCodec
} from '../capabilities';
import type {
    CodecProfile,
    DeviceProfile,
    ProfileCondition,
    TranscodingProfile,
    VideoRangeType
} from '../jellyfinTypes';
import {
    applyCapabilityOverrides,
    buildDeviceProfile,
    type CapabilityOverrides
} from '../deviceProfile';
import { EMPTY_CAPABILITY_OVERRIDES } from '../recovery';

interface MockDeviceOptions {
    readonly ac3?: boolean;
    readonly alac?: boolean;
    readonly atmos?: boolean;
    readonly av1?: boolean;
    readonly castLiteOnly?: boolean;
    readonly display?: boolean;
    readonly dovi?: boolean;
    readonly dpadInputSupported?: boolean;
    readonly dts?: boolean;
    readonly dvSupported?: boolean;
    readonly eac3?: boolean;
    readonly flacInMp4?: boolean;
    readonly hdr?: boolean;
    readonly hevc?: boolean;
    readonly hiResAudio?: boolean;
    readonly isGroup?: boolean;
    readonly maxFramerate?: number;
    readonly maxHeight?: number;
    readonly maxWidth?: number;
    readonly opusInMp4?: boolean;
    readonly sleepTimerOverlaySupported?: boolean;
    readonly touchInputSupported?: boolean;
    readonly vp9?: boolean;
    readonly vp9InMp4?: boolean;
}

/**
 * Build a pure DeviceCapabilitiesSnapshot fixture for unit testing deviceProfile without importing cast/capabilityProbe.
 * @param options - Simulated device capabilities.
 * @returns Frozen DeviceCapabilitiesSnapshot.
 */
function probeMockCapabilities(
    options: MockDeviceOptions
): DeviceCapabilitiesSnapshot {
    const displaySupported = options.display ?? true;
    const maxWidth = options.maxWidth ?? 1920;
    const maxHeight = options.maxHeight ?? 1080;
    const maxFramerate = options.maxFramerate ?? 60;
    const ac3Supported = options.ac3 ?? false;
    const eac3Supported = options.eac3 ?? false;
    const dtsSupported = options.dts ?? false;
    const surroundSupported =
        ac3Supported ||
        eac3Supported ||
        dtsSupported ||
        (options.atmos ?? false);
    const hdrSupported = options.hdr ?? false;
    const dvSupported = options.dvSupported ?? options.dovi ?? false;
    const res = Object.freeze({ height: maxHeight, width: maxWidth });
    const sdrRanges: readonly VideoRangeType[] = Object.freeze(['SDR']);
    const hdrRanges: readonly VideoRangeType[] = Object.freeze([
        'SDR',
        ...(hdrSupported ? (['HDR10', 'HDR10Plus', 'HLG'] as const) : []),
        ...(dvSupported || options.dovi === true
            ? (['DOVI', 'DOVIWithSDR', 'DOVIWithHLG', 'DOVIWithHDR10'] as const)
            : [])
    ]);
    const hasTenBitOutput =
        hdrSupported || dvSupported || options.dovi === true;

    const videoCodecs: ProbedVideoCodec[] = [];

    if (displaySupported) {
        if (options.av1 === true) {
            videoCodecs.push(
                Object.freeze({
                    codec: 'av1',
                    container: 'mp4',
                    profiles: Object.freeze([
                        Object.freeze({
                            maxBitDepth: hasTenBitOutput ? 10 : 8,
                            maxFramerate,
                            maxLevel: 13,
                            maxResolution: res,
                            minBitDepth: 8,
                            profile: 'main',
                            ranges: hasTenBitOutput ? hdrRanges : sdrRanges
                        })
                    ])
                })
            );
        }

        if (options.hevc === true) {
            const hevcProfiles: ProbedVideoProfile[] = [];

            if (hasTenBitOutput) {
                hevcProfiles.push(
                    Object.freeze({
                        maxBitDepth: 10,
                        maxFramerate,
                        maxLevel: 150,
                        maxResolution: res,
                        minBitDepth: 8,
                        profile: 'main 10',
                        ranges: hdrRanges
                    })
                );
            }

            hevcProfiles.push(
                Object.freeze({
                    maxBitDepth: 8,
                    maxFramerate,
                    maxLevel: 150,
                    maxResolution: res,
                    minBitDepth: 8,
                    profile: 'main',
                    ranges: sdrRanges
                })
            );

            videoCodecs.push(
                Object.freeze({
                    codec: 'hevc',
                    container: 'mp4',
                    profiles: Object.freeze(hevcProfiles)
                })
            );
        }

        if (options.vp9 ?? true) {
            const vp9Profiles: ProbedVideoProfile[] = [
                ...(hasTenBitOutput
                    ? [
                          Object.freeze({
                              maxBitDepth: 10,
                              maxFramerate,
                              maxLevel: 62,
                              maxResolution: res,
                              minBitDepth: 10,
                              profile: 'Profile 2',
                              ranges: hdrRanges
                          })
                      ]
                    : []),
                Object.freeze({
                    maxBitDepth: 8,
                    maxFramerate,
                    maxLevel: 62,
                    maxResolution: res,
                    minBitDepth: 8,
                    profile: 'Profile 1',
                    ranges: sdrRanges
                }),
                Object.freeze({
                    maxBitDepth: 8,
                    maxFramerate,
                    maxLevel: 62,
                    maxResolution: res,
                    minBitDepth: 8,
                    profile: 'Profile 0',
                    ranges: sdrRanges
                })
            ];

            videoCodecs.push(
                Object.freeze({
                    codec: 'vp9',
                    container: 'webm',
                    profiles: Object.freeze(vp9Profiles)
                })
            );
        }

        videoCodecs.push(
            Object.freeze({
                codec: 'h264',
                container: 'mp4',
                profiles: Object.freeze(
                    ['high', 'main', 'baseline', 'constrained baseline'].map(
                        (profile) =>
                            Object.freeze({
                                maxBitDepth: 8,
                                maxFramerate,
                                maxLevel: 52,
                                maxResolution: res,
                                minBitDepth: 8,
                                profile,
                                ranges: sdrRanges
                            })
                    )
                )
            }),
            Object.freeze({
                codec: 'vp8',
                container: 'webm',
                profiles: Object.freeze([
                    Object.freeze({
                        maxBitDepth: 8,
                        maxFramerate,
                        maxLevel: 0,
                        maxResolution: res,
                        minBitDepth: 8,
                        profile: 'vp8',
                        ranges: sdrRanges
                    })
                ])
            })
        );
    }

    for (const entry of [...videoCodecs]) {
        if (entry.codec === 'av1') {
            videoCodecs.push(
                Object.freeze({ ...entry, container: 'webm' as const })
            );
        }

        if (entry.codec === 'vp9' && options.vp9InMp4 === true) {
            videoCodecs.push(
                Object.freeze({ ...entry, container: 'mp4' as const })
            );
        }
    }

    const mp4VideoCodecs: VideoCodec[] = displaySupported
        ? [
              ...(options.av1 === true ? (['av1'] as const) : []),
              ...(options.hevc === true ? (['hevc'] as const) : []),
              ...(options.vp9InMp4 === true ? (['vp9'] as const) : []),
              'h264'
          ]
        : [];
    const hlsFmp4VideoCodecs: VideoCodec[] = displaySupported
        ? [
              ...(options.av1 === true ? (['av1'] as const) : []),
              ...(options.hevc === true ? (['hevc'] as const) : []),
              'h264'
          ]
        : [];
    const webmVideoCodecs: VideoCodec[] = displaySupported
        ? [
              ...(options.av1 === true ? (['av1'] as const) : []),
              ...((options.vp9 ?? true) ? (['vp9'] as const) : []),
              'vp8'
          ]
        : [];

    return Object.freeze({
        ac3Supported,
        audioCodecs: Object.freeze([
            'opus',
            'vorbis',
            'mp3',
            'aac',
            'flac',
            'wav',
            ...(options.alac === true ? ['alac'] : []),
            ...(ac3Supported ? ['ac3'] : []),
            ...(eac3Supported ? ['eac3'] : []),
            ...(dtsSupported ? ['dts'] : [])
        ]),
        castLiteOnly: options.castLiteOnly ?? false,
        displaySupported,
        dpadInputSupported: options.dpadInputSupported ?? false,
        dtsSupported,
        dvSupported,
        eac3Supported,
        hdrSupported,
        hiResAudioSupported: options.hiResAudio ?? false,
        hlsFmp4AudioCodecs: Object.freeze([
            ...(eac3Supported ? ['eac3'] : []),
            ...(ac3Supported ? ['ac3'] : []),
            'aac',
            ...(options.opusInMp4 === true ? ['opus'] : []),
            ...(options.flacInMp4 === true ? ['flac'] : [])
        ]),
        hlsFmp4VideoCodecs: Object.freeze(hlsFmp4VideoCodecs),
        hlsTsAudioCodecs: Object.freeze([
            ...(eac3Supported ? ['eac3'] : []),
            ...(ac3Supported ? ['ac3'] : []),
            'aac',
            'mp3'
        ]),
        hlsTsVideoCodecs: Object.freeze(
            displaySupported ? (['h264'] as const) : ([] as const)
        ),
        isGroup: options.isGroup ?? false,
        maxDefaultBitrate: !displaySupported
            ? 1_000_000
            : maxWidth >= 3840
              ? 40_000_000
              : 20_000_000,
        mp4AudioCodecs: Object.freeze([
            ...(eac3Supported ? ['eac3'] : []),
            ...(ac3Supported ? ['ac3'] : []),
            'aac',
            'mp3',
            ...(options.opusInMp4 === true ? ['opus'] : []),
            ...(options.flacInMp4 === true ? ['flac'] : []),
            ...(options.alac === true ? ['alac'] : []),
            ...(dtsSupported ? ['dts'] : [])
        ]),
        mp4VideoCodecs: Object.freeze(mp4VideoCodecs),
        sleepTimerOverlaySupported: options.sleepTimerOverlaySupported ?? false,
        surroundSupported,
        touchInputSupported: options.touchInputSupported ?? false,
        videoCodecs: Object.freeze(videoCodecs),
        webmAudioCodecs: Object.freeze(['opus', 'vorbis']),
        webmVideoCodecs: Object.freeze(webmVideoCodecs)
    });
}

/**
 * Probe and build a DeviceProfile for a simulated Cast device.
 * @param options - Simulated device capabilities.
 * @param maxBitrate - Optional bitrate override.
 * @param overrides - Optional CapabilityOverrides.
 * @returns Frozen Jellyfin DeviceProfile.
 */
function buildMockProfile(
    options: MockDeviceOptions,
    maxBitrate?: number,
    overrides?: CapabilityOverrides
): DeviceProfile {
    const caps = probeMockCapabilities(options);

    return buildDeviceProfile(
        caps,
        maxBitrate ?? caps.maxDefaultBitrate,
        overrides
    );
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

/**
 * Read the ordered fMP4 video choices exactly as Jellyfin receives them.
 * @param profile - Built DeviceProfile.
 * @returns One video codec per fMP4 HLS profile.
 */
function fmp4VideoCodecs(profile: DeviceProfile): (string | undefined)[] {
    return videoHlsProfiles(profile)
        .filter((entry) => entry.Container === 'mp4')
        .map((entry) => entry.VideoCodec);
}

/**
 * Look up the advertised AudioChannels ceiling for a given CodecProfile type and codec.
 * @param profile - Built DeviceProfile.
 * @param type - Target CodecProfile Type ('Audio' or 'VideoAudio').
 * @param codec - Target audio codec name.
 * @returns Channel ceiling string, or undefined if absent.
 */
function findChannelLimit(
    profile: DeviceProfile,
    type: 'Audio' | 'VideoAudio',
    codec: string
): string | undefined {
    const entry = profile.CodecProfiles.find(
        (candidate) =>
            candidate.Type === type &&
            candidate.Codec === codec &&
            candidate.Conditions.some((c) => c.Property === 'AudioChannels')
    );

    return entry?.Conditions.find((c) => c.Property === 'AudioChannels')?.Value;
}

describe('deviceProfile', () => {
    test('omits FLAC quality CodecProfile when flac is absent from capabilities.audioCodecs', () => {
        const base = probeMockCapabilities({ hiResAudio: true });
        const withoutFlac: DeviceCapabilitiesSnapshot = Object.freeze({
            ...base,
            audioCodecs: base.audioCodecs.filter((codec) => codec !== 'flac')
        });
        const profile = buildDeviceProfile(withoutFlac, 20_000_000);

        expect(
            profile.CodecProfiles.some((entry) => entry.Codec === 'flac')
        ).toBe(false);
    });

    test('announces fMP4 HLS with BreakOnNonKeyFrames/CopyTimestamps, expanded surround/modern audio, and 320 kbps music ceiling', () => {
        const profile = buildMockProfile({
            ac3: true,
            alac: true,
            av1: true,
            dts: true,
            eac3: true,
            flacInMp4: true,
            hevc: true,
            hiResAudio: true,
            opusInMp4: true
        });
        const hls = videoHlsProfiles(profile);

        expect(profile.MusicStreamingTranscodingBitrate).toBe(320_000);
        expect(hls).toStrictEqual([
            ...['av1', 'hevc', 'h264'].map((codec) => ({
                AudioCodec: 'eac3,ac3,aac,opus,flac',
                BreakOnNonKeyFrames: true,
                Container: 'mp4',
                Context: 'Streaming',
                CopyTimestamps: true,
                MinSegments: 1,
                Protocol: 'hls',
                Type: 'Video',
                VideoCodec: codec
            })),
            {
                AudioCodec: 'eac3,ac3,aac,mp3',
                BreakOnNonKeyFrames: false,
                Container: 'ts',
                Context: 'Streaming',
                MinSegments: 1,
                Protocol: 'hls',
                Type: 'Video',
                VideoCodec: 'h264'
            }
        ]);
        expect(hls.every((entry) => Object.isFrozen(entry))).toBe(true);

        const audioHls = profile.TranscodingProfiles.find(
            (entry) => entry.Protocol === 'hls' && entry.Type === 'Audio'
        );

        expect(audioHls?.AudioCodec).toBe('eac3,ac3,aac,mp3');
        expect(audioHls?.BreakOnNonKeyFrames).toBe(false);

        const mp4DirectPlay = profile.DirectPlayProfiles.find(
            (entry) => entry.Type === 'Video' && entry.Container.includes('mp4')
        );

        expect(mp4DirectPlay?.VideoCodec).toBe('av1,hevc,h264');
        expect(mp4DirectPlay?.AudioCodec?.split(',')).toStrictEqual([
            'eac3',
            'ac3',
            'aac',
            'mp3',
            'opus',
            'flac',
            'alac',
            'dts'
        ]);

        const webmVideoCodecs = profile.DirectPlayProfiles.filter(
            (entry) => entry.Type === 'Video' && entry.Container === 'webm'
        ).map((entry) => entry.VideoCodec);

        expect(webmVideoCodecs).toStrictEqual(['av1', 'vp9', 'vp8']);

        const flacQualityProfile = profile.CodecProfiles.find(
            (entry) =>
                entry.Type === 'Audio' &&
                entry.Codec === 'flac' &&
                entry.Conditions.some((c) => c.Property === 'AudioSampleRate')
        );

        expect(flacQualityProfile?.Conditions).toStrictEqual([
            {
                Condition: 'LessThanEqual',
                IsRequired: false,
                Property: 'AudioSampleRate',
                Value: '96000'
            },
            {
                Condition: 'LessThanEqual',
                IsRequired: false,
                Property: 'AudioBitDepth',
                Value: '24'
            }
        ]);
    });

    test('lifts audio channel ceilings to 6ch/8ch on surround devices and clamps to 2ch on stereo-only devices', () => {
        const surroundProfile = buildMockProfile({
            ac3: true,
            alac: true,
            dts: true,
            eac3: true,
            flacInMp4: true,
            opusInMp4: true
        });

        for (const type of ['Audio', 'VideoAudio'] as const) {
            expect(findChannelLimit(surroundProfile, type, 'aac')).toBe('6');
            expect(findChannelLimit(surroundProfile, type, 'ac3')).toBe('6');
            expect(findChannelLimit(surroundProfile, type, 'dts')).toBe('6');
            expect(findChannelLimit(surroundProfile, type, 'eac3')).toBe('8');
            expect(findChannelLimit(surroundProfile, type, 'opus')).toBe('8');
            expect(findChannelLimit(surroundProfile, type, 'flac')).toBe('8');
            expect(findChannelLimit(surroundProfile, type, 'mp3')).toBe('2');
            expect(findChannelLimit(surroundProfile, type, 'vorbis')).toBe('2');
            expect(findChannelLimit(surroundProfile, type, 'wav')).toBe('2');
            expect(findChannelLimit(surroundProfile, type, 'alac')).toBe('2');
        }

        const stereoProfile = buildMockProfile({
            alac: true,
            flacInMp4: true,
            opusInMp4: true
        });

        for (const type of ['Audio', 'VideoAudio'] as const) {
            for (const codec of [
                'aac',
                'opus',
                'flac',
                'mp3',
                'vorbis',
                'wav',
                'alac'
            ]) {
                expect(findChannelLimit(stereoProfile, type, codec)).toBe('2');
            }
        }

        const audioOnlySurround = buildMockProfile({
            ac3: true,
            display: false,
            dts: true,
            eac3: true
        });

        expect(findChannelLimit(audioOnlySurround, 'Audio', 'aac')).toBe('6');
        expect(findChannelLimit(audioOnlySurround, 'Audio', 'eac3')).toBe('8');
        expect(findChannelLimit(audioOnlySurround, 'Audio', 'opus')).toBe('8');
        expect(findChannelLimit(audioOnlySurround, 'Audio', 'mp3')).toBe('2');
        expect(
            audioOnlySurround.CodecProfiles.some(
                (entry) => entry.Type === 'VideoAudio'
            )
        ).toBe(false);
    });

    test('advertises native VTT plus client-rendered subtitle formats by default and restricts to HLS-only VTT when disableClientSubtitles is set', () => {
        const defaultProfile = buildMockProfile({});

        expect(defaultProfile.SubtitleProfiles).toStrictEqual([
            { Format: 'vtt', Method: 'External' },
            { Format: 'vtt', Method: 'Hls' },
            { Format: 'pgssub', Method: 'External' },
            { Format: 'ass', Method: 'External' },
            { Format: 'ssa', Method: 'External' }
        ]);

        const hlsOnlyProfile = buildMockProfile({}, undefined, {
            ...EMPTY_CAPABILITY_OVERRIDES,
            disableClientSubtitles: true
        });

        expect(hlsOnlyProfile.SubtitleProfiles).toStrictEqual([
            { Format: 'vtt', Method: 'Hls' }
        ]);

        const audioOnly = buildMockProfile({ display: false }, undefined, {
            ...EMPTY_CAPABILITY_OVERRIDES,
            disableClientSubtitles: false
        });

        expect(audioOnly.SubtitleProfiles).toStrictEqual([]);
    });

    test('applies each CapabilityOverrides flag individually and combined without mutating the base capabilities', () => {
        const flagshipCaps = probeMockCapabilities({
            ac3: true,
            alac: true,
            atmos: true,
            av1: true,
            dovi: true,
            dts: true,
            dvSupported: true,
            eac3: true,
            flacInMp4: true,
            hdr: true,
            hevc: true,
            hiResAudio: true,
            maxHeight: 2160,
            maxWidth: 3840,
            opusInMp4: true
        });

        const noSurround = buildDeviceProfile(flagshipCaps, 40_000_000, {
            ...EMPTY_CAPABILITY_OVERRIDES,
            disableSurround: true
        });
        const noSurroundMp4 = noSurround.DirectPlayProfiles.find(
            (entry) => entry.Type === 'Video' && entry.Container.includes('mp4')
        );
        const noSurroundAudioDirect = noSurround.DirectPlayProfiles.filter(
            (entry) => entry.Type === 'Audio'
        ).map((entry) => entry.AudioCodec);

        expect(
            videoHlsProfiles(noSurround).map((entry) => entry.AudioCodec)
        ).toStrictEqual([
            'aac,opus,flac',
            'aac,opus,flac',
            'aac,opus,flac',
            'aac,mp3'
        ]);
        expect(noSurroundMp4?.AudioCodec).toBe('aac,mp3,opus,flac,alac');
        expect(noSurroundAudioDirect).toStrictEqual([
            'opus',
            'vorbis',
            'mp3',
            'aac',
            'flac',
            'wav',
            'alac'
        ]);
        expect(findChannelLimit(noSurround, 'Audio', 'aac')).toBe('2');
        expect(findChannelLimit(noSurround, 'Audio', 'opus')).toBe('2');
        expect(findChannelLimit(noSurround, 'Audio', 'flac')).toBe('2');
        expect(findChannelLimit(noSurround, 'VideoAudio', 'aac')).toBe('2');
        expect(findChannelLimit(noSurround, 'Audio', 'ac3')).toBeUndefined();
        expect(findChannelLimit(noSurround, 'Audio', 'eac3')).toBeUndefined();
        expect(findChannelLimit(noSurround, 'Audio', 'dts')).toBeUndefined();

        const noHdr = buildDeviceProfile(flagshipCaps, 40_000_000, {
            ...EMPTY_CAPABILITY_OVERRIDES,
            disableHdr: true
        });
        const noHdrRangeValues = noHdr.CodecProfiles.filter(
            (entry) => entry.Type === 'Video'
        )
            .map((entry) =>
                entry.Conditions.find((c) => c.Property === 'VideoRangeType')
            )
            .filter((c): c is ProfileCondition => c !== undefined)
            .map((c) => c.Value);

        expect(noHdrRangeValues.length).toBeGreaterThan(0);

        for (const value of noHdrRangeValues) {
            expect(value).toBe('SDR');
        }

        const noHdrBitDepthCeilings = noHdr.CodecProfiles.filter(
            (entry) => entry.Type === 'Video'
        )
            .map((entry) =>
                entry.Conditions.find(
                    (c) =>
                        c.Property === 'VideoBitDepth' &&
                        c.Condition === 'LessThanEqual'
                )
            )
            .filter((c): c is ProfileCondition => c !== undefined)
            .map((c) => Number(c.Value));

        expect(noHdrBitDepthCeilings.length).toBeGreaterThan(0);
        expect(noHdrBitDepthCeilings.every((depth) => depth <= 8)).toBe(true);
        expect(
            noHdr.CodecProfiles.filter(
                (entry) => entry.Type === 'Video' && entry.Codec === 'hevc'
            ).flatMap(
                (entry) =>
                    entry.Conditions.find(
                        (c) => c.Property === 'VideoProfile'
                    )?.Value.split('|') ?? []
            )
        ).toStrictEqual(['main']);

        expect(fmp4VideoCodecs(noHdr)).toStrictEqual(['av1', 'hevc', 'h264']);

        const noHevc = buildDeviceProfile(flagshipCaps, 40_000_000, {
            ...EMPTY_CAPABILITY_OVERRIDES,
            disableHevc: true
        });

        expect(fmp4VideoCodecs(noHevc)).toStrictEqual(['av1', 'h264']);
        expect(
            noHevc.DirectPlayProfiles.find(
                (entry) =>
                    entry.Type === 'Video' && entry.Container.includes('mp4')
            )?.VideoCodec
        ).toBe('av1,h264');
        expect(
            noHevc.CodecProfiles.some(
                (entry) => entry.Type === 'Video' && entry.Codec === 'hevc'
            )
        ).toBe(false);
        expect(
            noHevc.CodecProfiles.some(
                (entry) => entry.Type === 'Video' && entry.Codec === 'av1'
            )
        ).toBe(true);

        const noAv1 = buildDeviceProfile(flagshipCaps, 40_000_000, {
            ...EMPTY_CAPABILITY_OVERRIDES,
            disableAv1: true
        });

        expect(fmp4VideoCodecs(noAv1)).toStrictEqual(['hevc', 'h264']);
        expect(
            noAv1.DirectPlayProfiles.find(
                (entry) =>
                    entry.Type === 'Video' && entry.Container.includes('mp4')
            )?.VideoCodec
        ).toBe('hevc,h264');
        expect(
            noAv1.DirectPlayProfiles.filter(
                (entry) => entry.Type === 'Video' && entry.Container === 'webm'
            ).map((entry) => entry.VideoCodec)
        ).toStrictEqual(['vp9', 'vp8']);
        expect(
            noAv1.CodecProfiles.some(
                (entry) => entry.Type === 'Video' && entry.Codec === 'av1'
            )
        ).toBe(false);
        expect(
            noAv1.CodecProfiles.some(
                (entry) => entry.Type === 'Video' && entry.Codec === 'hevc'
            )
        ).toBe(true);

        const allDisabled = buildDeviceProfile(flagshipCaps, 40_000_000, {
            disableAv1: true,
            disableClientSubtitles: true,
            disableDolbyVision: true,
            disableHdr: true,
            disableHevc: true,
            disableSurround: true
        });

        expect(fmp4VideoCodecs(allDisabled)).toStrictEqual(['h264']);
        expect(videoHlsProfiles(allDisabled)[0]?.AudioCodec).toBe(
            'aac,opus,flac'
        );
        expect(videoHlsProfiles(allDisabled)[1]?.AudioCodec).toBe('aac,mp3');
        expect(
            allDisabled.DirectPlayProfiles.filter(
                (entry) => entry.Type === 'Video' && entry.Container === 'webm'
            ).map((entry) => entry.VideoCodec)
        ).toStrictEqual(['vp9', 'vp8']);
        expect(allDisabled.SubtitleProfiles).toStrictEqual([
            { Format: 'vtt', Method: 'Hls' }
        ]);
        expect(findChannelLimit(allDisabled, 'VideoAudio', 'aac')).toBe('2');
        expect(
            allDisabled.CodecProfiles.filter(
                (entry) => entry.Type === 'Video'
            ).every((entry) =>
                entry.Conditions.filter(
                    (c) => c.Property === 'VideoRangeType'
                ).every((c) => c.Value === 'SDR')
            )
        ).toBe(true);

        expect(flagshipCaps.surroundSupported).toBe(true);
        expect(flagshipCaps.mp4VideoCodecs).toStrictEqual([
            'av1',
            'hevc',
            'h264'
        ]);
        expect(flagshipCaps.hlsFmp4AudioCodecs).toStrictEqual([
            'eac3',
            'ac3',
            'aac',
            'opus',
            'flac'
        ]);
    });

    test('orders 8-bit H.264 profiles most capable first and leads HEVC with main 10 on HDR displays and main on SDR-only displays', () => {
        const hdrProfile = buildMockProfile({ hdr: true, hevc: true });
        const h264Profiles = hdrProfile.CodecProfiles.filter(
            (entry) => entry.Type === 'Video' && entry.Codec === 'h264'
        ).flatMap(
            (entry) =>
                entry.Conditions.find(
                    (c) => c.Property === 'VideoProfile'
                )?.Value.split('|') ?? []
        );

        expect(h264Profiles).toStrictEqual([
            'high',
            'main',
            'baseline',
            'constrained baseline'
        ]);

        const hdrHevcProfiles = hdrProfile.CodecProfiles.filter(
            (entry) => entry.Type === 'Video' && entry.Codec === 'hevc'
        ).flatMap(
            (entry) =>
                entry.Conditions.find(
                    (c) => c.Property === 'VideoProfile'
                )?.Value.split('|') ?? []
        );

        expect(hdrHevcProfiles[0]).toBe('main 10');

        const sdrProfile = buildMockProfile({
            av1: true,
            hdr: false,
            hevc: true,
            vp9: true
        });
        const sdrHevcProfiles = sdrProfile.CodecProfiles.filter(
            (entry) => entry.Type === 'Video' && entry.Codec === 'hevc'
        ).flatMap(
            (entry) =>
                entry.Conditions.find(
                    (c) => c.Property === 'VideoProfile'
                )?.Value.split('|') ?? []
        );
        const sdrVp9Profiles = sdrProfile.CodecProfiles.filter(
            (entry) => entry.Type === 'Video' && entry.Codec === 'vp9'
        ).flatMap(
            (entry) =>
                entry.Conditions.find(
                    (c) => c.Property === 'VideoProfile'
                )?.Value.split('|') ?? []
        );
        const sdrVideoBitDepths = sdrProfile.CodecProfiles.filter(
            (entry) => entry.Type === 'Video'
        )
            .map((entry) =>
                entry.Conditions.find(
                    (c) =>
                        c.Property === 'VideoBitDepth' &&
                        c.Condition === 'LessThanEqual'
                )
            )
            .filter((c): c is ProfileCondition => c !== undefined)
            .map((c) => Number(c.Value));

        expect(sdrHevcProfiles).toStrictEqual(['main']);
        expect(sdrVp9Profiles).toStrictEqual(['Profile 1', 'Profile 0']);
        expect(sdrVideoBitDepths.every((depth) => depth <= 8)).toBe(true);

        const dvOnlyProfile = buildMockProfile({
            dovi: true,
            dvSupported: true,
            hdr: false,
            hevc: true
        });
        const dvHevcProfiles = dvOnlyProfile.CodecProfiles.filter(
            (entry) => entry.Type === 'Video' && entry.Codec === 'hevc'
        ).flatMap(
            (entry) =>
                entry.Conditions.find(
                    (c) => c.Property === 'VideoProfile'
                )?.Value.split('|') ?? []
        );

        expect(dvHevcProfiles[0]).toBe('main 10');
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

        expect(tenBitEntries).toHaveLength(1);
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
            readonly framerate?: number;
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
                VideoFramerate: String(stream.framerate ?? 24),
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

        const main10 = {
            bitDepth: 10,
            height: 1080,
            level: 150,
            profile: 'main 10',
            rangeType: 'HDR10',
            width: 1920
        };

        for (const framerate of [23.976, 24, 29.97, 30, 50, 59.94, 60]) {
            expect(accepts({ ...main10, framerate })).toBe(true);
        }

        expect(accepts({ ...main10, framerate: 60.01 })).toBe(false);
        expect(accepts({ ...main10, framerate: 120 })).toBe(false);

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

        const webmOnly: DeviceCapabilitiesSnapshot = Object.freeze({
            ...probeMockCapabilities({ display: true }),
            hlsFmp4AudioCodecs: Object.freeze([]),
            hlsFmp4VideoCodecs: Object.freeze([]),
            hlsTsAudioCodecs: Object.freeze(['aac']),
            hlsTsVideoCodecs: Object.freeze([]),
            mp4VideoCodecs: Object.freeze([]),
            webmAudioCodecs: Object.freeze(['opus', 'vorbis']),
            webmVideoCodecs: Object.freeze(['vp8'] as const)
        });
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
            castLiteOnly: false,
            displaySupported: true,
            dpadInputSupported: false,
            dtsSupported: false,
            dvSupported: false,
            eac3Supported: false,
            hdrSupported: true,
            hiResAudioSupported: false,
            hlsFmp4AudioCodecs: Object.freeze([]),
            hlsFmp4VideoCodecs: Object.freeze([]),
            hlsTsAudioCodecs: Object.freeze(['aac']),
            hlsTsVideoCodecs: Object.freeze([]),
            isGroup: false,
            maxDefaultBitrate: 10_000_000,
            mp4AudioCodecs: Object.freeze(['aac']),
            mp4VideoCodecs: Object.freeze(['h264'] as const),
            sleepTimerOverlaySupported: false,
            surroundSupported: true,
            touchInputSupported: false,
            videoCodecs: Object.freeze([
                Object.freeze({
                    codec: 'av1' as const,
                    container: 'mp4' as const,
                    profiles: Object.freeze([])
                }),
                Object.freeze({
                    codec: 'h264' as const,
                    container: 'mp4' as const,
                    profiles: Object.freeze([
                        Object.freeze({
                            maxBitDepth: 8,
                            maxFramerate: 60,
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
                            maxFramerate: 60,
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
                    container: 'mp4' as const,
                    profiles: Object.freeze([
                        Object.freeze({
                            maxBitDepth: 10,
                            maxFramerate: 60,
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
                            maxFramerate: 60,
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
            { AudioCodec: 'alac', Container: 'm4a,mp4', Type: 'Audio' }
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

        const sdrTenBitOnlySnapshot = Object.freeze({
            ...snapshot,
            hdrSupported: false,
            videoCodecs: Object.freeze([
                Object.freeze({
                    codec: 'vp9' as const,
                    container: 'webm' as const,
                    profiles: Object.freeze([
                        Object.freeze({
                            maxBitDepth: 10,
                            maxFramerate: 60,
                            maxLevel: 50,
                            maxResolution: Object.freeze({
                                height: 2160,
                                width: 3840
                            }),
                            minBitDepth: 10,
                            profile: 'Profile 2',
                            ranges: Object.freeze(['SDR'] as const)
                        })
                    ])
                })
            ])
        });
        const sdrTenBitOnlyProfile = buildDeviceProfile(
            sdrTenBitOnlySnapshot,
            20_000_000
        );

        expect(
            sdrTenBitOnlyProfile.CodecProfiles.some(
                (entry) => entry.Type === 'Video' && entry.Codec === 'vp9'
            )
        ).toBe(false);

        const noVideoCodecs = buildDeviceProfile(
            Object.freeze({
                ...snapshot,
                mp4VideoCodecs: Object.freeze([]),
                videoCodecs: Object.freeze([])
            }),
            5_000_000
        );

        expect(noVideoCodecs.MusicStreamingTranscodingBitrate).toBe(320_000);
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

    test('drops orphaned offers if dimensions fail, SDR removes the only profile or only another container was validated', () => {
        const base = probeMockCapabilities({
            av1: true,
            hdr: true,
            hevc: true
        });
        const stale: DeviceCapabilitiesSnapshot = Object.freeze({
            ...base,
            videoCodecs: Object.freeze(
                base.videoCodecs
                    .filter(
                        (entry) =>
                            entry.codec !== 'av1' || entry.container === 'webm'
                    )
                    .map((entry) => {
                        if (entry.codec === 'hevc') {
                            return Object.freeze({
                                ...entry,
                                profiles: Object.freeze(
                                    entry.profiles.filter(
                                        (p) => p.profile === 'main 10'
                                    )
                                )
                            });
                        }

                        if (entry.codec === 'h264') {
                            return Object.freeze({
                                ...entry,
                                profiles: Object.freeze(
                                    entry.profiles.map((profile) =>
                                        Object.freeze({
                                            ...profile,
                                            maxResolution: Object.freeze({
                                                height: 0,
                                                width: 0
                                            })
                                        })
                                    )
                                )
                            });
                        }

                        return entry;
                    })
            )
        });
        const profile = buildDeviceProfile(stale, 20_000_000, {
            ...EMPTY_CAPABILITY_OVERRIDES,
            disableHdr: true
        });

        expect(videoHlsProfiles(profile)).toStrictEqual([]);
        expect(
            profile.DirectPlayProfiles.filter(
                (entry) => entry.Type === 'Video'
            ).map((entry) => [entry.Container, entry.VideoCodec])
        ).toStrictEqual([
            ['webm', 'av1'],
            ['webm', 'vp9'],
            ['webm', 'vp8']
        ]);
        expect(
            profile.CodecProfiles.some(
                (entry) =>
                    entry.Type === 'Video' &&
                    (entry.Codec === 'h264' || entry.Codec === 'hevc')
            )
        ).toBe(false);
        expect(
            profile.TranscodingProfiles.filter(
                (entry) => entry.Type === 'Video'
            )
        ).toMatchObject([{ Container: 'webm', Protocol: 'http' }]);
        expect(stale.mp4VideoCodecs).toStrictEqual(['av1', 'hevc', 'h264']);
    });

    test('emits TS-only or fMP4-only HLS transcoding profiles when only one HLS container has codecs', () => {
        const base = probeMockCapabilities({});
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

    test('honors hiResAudioSupported on FLAC, omits VP8 VideoLevel, respects maxFramerate, supports VP9-in-MP4, and steps Dolby Vision down to HDR10', () => {
        const standardAudio = buildMockProfile({
            hiResAudio: false,
            vp9InMp4: true
        });
        const flacStandard = standardAudio.CodecProfiles.find(
            (entry) =>
                entry.Type === 'Audio' &&
                entry.Codec === 'flac' &&
                entry.Conditions.some((c) => c.Property === 'AudioSampleRate')
        );

        expect(flacStandard?.Conditions).toStrictEqual([
            {
                Condition: 'LessThanEqual',
                IsRequired: false,
                Property: 'AudioSampleRate',
                Value: '48000'
            },
            {
                Condition: 'LessThanEqual',
                IsRequired: false,
                Property: 'AudioBitDepth',
                Value: '16'
            }
        ]);

        const vp8CodecProfile = standardAudio.CodecProfiles.find(
            (entry) => entry.Type === 'Video' && entry.Codec === 'vp8'
        );

        expect(vp8CodecProfile).toBeDefined();
        expect(
            vp8CodecProfile?.Conditions.some((c) => c.Property === 'VideoLevel')
        ).toBe(false);

        const vp9CodecProfile = standardAudio.CodecProfiles.find(
            (entry) =>
                entry.Type === 'Video' &&
                entry.Codec === 'vp9' &&
                entry.Conditions.some((c) => c.Property === 'VideoLevel')
        );

        expect(
            vp9CodecProfile?.Conditions.find((c) => c.Property === 'VideoLevel')
                ?.Value
        ).toBe('62');

        expect(
            standardAudio.DirectPlayProfiles.find(
                (entry) =>
                    entry.Type === 'Video' && entry.Container.includes('mp4')
            )?.VideoCodec
        ).toBe('vp9,h264');
        expect(videoHlsProfiles(standardAudio)[0]?.VideoCodec).toBe('h264');

        for (const maxFramerate of [30, 60]) {
            const tv = buildMockProfile({
                hdr: true,
                hevc: true,
                maxFramerate,
                maxHeight: 2160,
                maxWidth: 3840
            });
            const limits = tv.CodecProfiles.filter(
                (entry) =>
                    entry.Type === 'Video' &&
                    entry.Conditions.some(
                        (condition) => condition.Property === 'Width'
                    )
            );

            expect(limits.length).toBeGreaterThan(0);

            for (const entry of limits) {
                expect(entry.Conditions).toContainEqual({
                    Condition: 'LessThanEqual',
                    IsRequired: false,
                    Property: 'VideoFramerate',
                    Value: String(maxFramerate)
                });
            }
        }

        const flagshipCaps = probeMockCapabilities({
            av1: true,
            castLiteOnly: false,
            dovi: true,
            dpadInputSupported: true,
            dvSupported: true,
            hdr: true,
            hevc: true,
            isGroup: false,
            maxHeight: 2160,
            maxWidth: 3840,
            sleepTimerOverlaySupported: true,
            touchInputSupported: false
        });
        const noDvEffective = applyCapabilityOverrides(flagshipCaps, {
            ...EMPTY_CAPABILITY_OVERRIDES,
            disableDolbyVision: true
        });

        expect(noDvEffective.dvSupported).toBe(false);
        expect(noDvEffective.hdrSupported).toBe(true);
        expect(noDvEffective.dpadInputSupported).toBe(true);
        expect(noDvEffective.sleepTimerOverlaySupported).toBe(true);
        expect(noDvEffective.videoCodecs[0]?.profiles[0]?.maxFramerate).toBe(
            60
        );

        const noDvHevcMain10 = noDvEffective.videoCodecs
            .find((c) => c.codec === 'hevc')
            ?.profiles.find((p) => p.profile === 'main 10');

        expect(noDvHevcMain10?.ranges).toStrictEqual([
            'SDR',
            'HDR10',
            'HDR10Plus',
            'HLG'
        ]);

        const noDvH264High = noDvEffective.videoCodecs
            .find((c) => c.codec === 'h264')
            ?.profiles.find((p) => p.profile === 'high');

        expect(noDvH264High?.ranges).toStrictEqual(['SDR']);

        const doviOnlyRangeSnapshot: DeviceCapabilitiesSnapshot = Object.freeze(
            {
                ...flagshipCaps,
                videoCodecs: Object.freeze([
                    Object.freeze({
                        codec: 'hevc' as const,
                        container: 'mp4' as const,
                        profiles: Object.freeze([
                            Object.freeze({
                                maxBitDepth: 10,
                                maxFramerate: 60,
                                maxLevel: 150,
                                maxResolution: Object.freeze({
                                    height: 2160,
                                    width: 3840
                                }),
                                minBitDepth: 8,
                                profile: 'main 10',
                                ranges: Object.freeze(['DOVI'] as const)
                            })
                        ])
                    })
                ])
            }
        );
        const strippedToSdr = applyCapabilityOverrides(doviOnlyRangeSnapshot, {
            ...EMPTY_CAPABILITY_OVERRIDES,
            disableDolbyVision: true
        });

        expect(strippedToSdr.videoCodecs[0]?.profiles[0]?.ranges).toStrictEqual(
            ['SDR']
        );

        const dvOnlyDevice = probeMockCapabilities({
            dovi: true,
            dvSupported: true,
            hdr: false,
            hevc: true
        });
        const dvOnlyDisabled = applyCapabilityOverrides(dvOnlyDevice, {
            ...EMPTY_CAPABILITY_OVERRIDES,
            disableDolbyVision: true
        });

        expect(dvOnlyDisabled.dvSupported).toBe(false);
        expect(dvOnlyDisabled.hdrSupported).toBe(false);
        expect(
            dvOnlyDisabled.videoCodecs
                .find((c) => c.codec === 'hevc')
                ?.profiles.map((p) => p.profile)
        ).toStrictEqual(['main']);
    });

    test('applies v4.4.0 overrides: forceStereoDownmix, maxResolutionCap, disableAssSubtitles, and disablePgsSubtitles', () => {
        const flagshipCaps = probeMockCapabilities({
            ac3: true,
            alac: true,
            atmos: true,
            av1: true,
            dovi: true,
            dts: true,
            dvSupported: true,
            eac3: true,
            flacInMp4: true,
            hdr: true,
            hevc: true,
            hiResAudio: true,
            maxHeight: 2160,
            maxWidth: 3840,
            opusInMp4: true
        });
        const truehdCaps: DeviceCapabilitiesSnapshot = Object.freeze({
            ...flagshipCaps,
            audioCodecs: Object.freeze([...flagshipCaps.audioCodecs, 'truehd']),
            hlsFmp4AudioCodecs: Object.freeze([
                ...flagshipCaps.hlsFmp4AudioCodecs,
                'truehd'
            ]),
            mp4AudioCodecs: Object.freeze([
                ...flagshipCaps.mp4AudioCodecs,
                'truehd'
            ])
        });

        // 1. forceStereoDownmix clamps channels to 2, strips ac3/eac3/dts/truehd, and emits MaxAudioChannels: '2' on transcoding profiles
        const stereoDownmix = buildDeviceProfile(truehdCaps, 40_000_000, {
            ...EMPTY_CAPABILITY_OVERRIDES,
            forceStereoDownmix: true
        });
        const stereoMp4Direct = stereoDownmix.DirectPlayProfiles.find(
            (entry) => entry.Type === 'Video' && entry.Container.includes('mp4')
        );

        expect(
            videoHlsProfiles(stereoDownmix).map((entry) => entry.AudioCodec)
        ).toStrictEqual([
            'aac,opus,flac',
            'aac,opus,flac',
            'aac,opus,flac',
            'aac,mp3'
        ]);
        expect(stereoMp4Direct?.AudioCodec).toBe('aac,mp3,opus,flac,alac');
        expect(
            stereoDownmix.TranscodingProfiles.every(
                (entry) => entry.MaxAudioChannels === '2'
            )
        ).toBe(true);
        expect(findChannelLimit(stereoDownmix, 'Audio', 'aac')).toBe('2');
        expect(findChannelLimit(stereoDownmix, 'VideoAudio', 'aac')).toBe('2');
        expect(findChannelLimit(stereoDownmix, 'Audio', 'ac3')).toBeUndefined();
        expect(
            findChannelLimit(stereoDownmix, 'Audio', 'eac3')
        ).toBeUndefined();
        expect(findChannelLimit(stereoDownmix, 'Audio', 'dts')).toBeUndefined();
        expect(
            findChannelLimit(stereoDownmix, 'Audio', 'truehd')
        ).toBeUndefined();

        // 2. maxResolutionCap: '1080p' clamps 4K capabilities on both HDR (ten-bit) and SDR outputs
        const capped1080Hdr = buildDeviceProfile(flagshipCaps, 40_000_000, {
            ...EMPTY_CAPABILITY_OVERRIDES,
            maxResolutionCap: '1080p'
        });
        const widthLimits1080 = capped1080Hdr.CodecProfiles.filter(
            (entry) => entry.Type === 'Video'
        ).flatMap((entry) =>
            entry.Conditions.filter((c) => c.Property === 'Width').map((c) =>
                Number(c.Value)
            )
        );
        const heightLimits1080 = capped1080Hdr.CodecProfiles.filter(
            (entry) => entry.Type === 'Video'
        ).flatMap((entry) =>
            entry.Conditions.filter((c) => c.Property === 'Height').map((c) =>
                Number(c.Value)
            )
        );

        expect(widthLimits1080.length).toBeGreaterThan(0);
        expect(widthLimits1080.every((w) => w <= 1920)).toBe(true);
        expect(heightLimits1080.every((h) => h <= 1080)).toBe(true);
        // HDR/DV ranges preserved when only maxResolutionCap is set
        expect(
            capped1080Hdr.CodecProfiles.some(
                (entry) =>
                    entry.Type === 'Video' &&
                    entry.Codec === 'hevc' &&
                    entry.Conditions.some(
                        (c) =>
                            c.Property === 'VideoRangeType' &&
                            c.Value.includes('DOVI')
                    )
            )
        ).toBe(true);

        const capped1080Sdr = applyCapabilityOverrides(flagshipCaps, {
            ...EMPTY_CAPABILITY_OVERRIDES,
            disableHdr: true,
            maxResolutionCap: '1080p'
        });

        expect(
            capped1080Sdr.videoCodecs.every((vc) =>
                vc.profiles.every(
                    (p) =>
                        p.maxResolution.width <= 1920 &&
                        p.maxResolution.height <= 1080 &&
                        p.maxBitDepth <= 8
                )
            )
        ).toBe(true);

        // 3. maxResolutionCap: '4k' clamps 8K snapshots to 3840x2160 and leaves 1080p devices untouched; 'auto' leaves 8K untouched
        const eightKSnapshot: DeviceCapabilitiesSnapshot = Object.freeze({
            ...flagshipCaps,
            videoCodecs: Object.freeze([
                Object.freeze({
                    codec: 'hevc' as const,
                    container: 'mp4' as const,
                    profiles: Object.freeze([
                        Object.freeze({
                            maxBitDepth: 10,
                            maxFramerate: 60,
                            maxLevel: 180,
                            maxResolution: Object.freeze({
                                height: 4320,
                                width: 7680
                            }),
                            minBitDepth: 8,
                            profile: 'main 10',
                            ranges: Object.freeze(['SDR', 'HDR10'] as const)
                        })
                    ])
                })
            ])
        });
        const capped4kFrom8k = applyCapabilityOverrides(eightKSnapshot, {
            ...EMPTY_CAPABILITY_OVERRIDES,
            maxResolutionCap: '4k'
        });
        const autoFrom8k = applyCapabilityOverrides(eightKSnapshot, {
            ...EMPTY_CAPABILITY_OVERRIDES,
            maxResolutionCap: 'auto'
        });
        const hdDevice = probeMockCapabilities({
            maxHeight: 1080,
            maxWidth: 1920
        });
        const capped4kFromHd = applyCapabilityOverrides(hdDevice, {
            ...EMPTY_CAPABILITY_OVERRIDES,
            maxResolutionCap: '4k'
        });

        expect(
            capped4kFrom8k.videoCodecs[0]?.profiles[0]?.maxResolution
        ).toStrictEqual({ height: 2160, width: 3840 });
        expect(
            autoFrom8k.videoCodecs[0]?.profiles[0]?.maxResolution
        ).toStrictEqual({ height: 4320, width: 7680 });
        expect(
            capped4kFromHd.videoCodecs.every((vc) =>
                vc.profiles.every(
                    (p) =>
                        p.maxResolution.width <= 1920 &&
                        p.maxResolution.height <= 1080
                )
            )
        ).toBe(true);

        // 4. Granular subtitle overrides: disableAssSubtitles and disablePgsSubtitles independently and combined
        const noAssProfile = buildDeviceProfile(flagshipCaps, 40_000_000, {
            ...EMPTY_CAPABILITY_OVERRIDES,
            disableAssSubtitles: true
        });
        const noPgsProfile = buildDeviceProfile(flagshipCaps, 40_000_000, {
            ...EMPTY_CAPABILITY_OVERRIDES,
            disablePgsSubtitles: true
        });
        const noAssOrPgsProfile = buildDeviceProfile(flagshipCaps, 40_000_000, {
            ...EMPTY_CAPABILITY_OVERRIDES,
            disableAssSubtitles: true,
            disablePgsSubtitles: true
        });

        expect(noAssProfile.SubtitleProfiles).toStrictEqual([
            { Format: 'vtt', Method: 'External' },
            { Format: 'vtt', Method: 'Hls' },
            { Format: 'pgssub', Method: 'External' }
        ]);
        expect(noPgsProfile.SubtitleProfiles).toStrictEqual([
            { Format: 'vtt', Method: 'External' },
            { Format: 'vtt', Method: 'Hls' },
            { Format: 'ass', Method: 'External' },
            { Format: 'ssa', Method: 'External' }
        ]);
        expect(noAssOrPgsProfile.SubtitleProfiles).toStrictEqual([
            { Format: 'vtt', Method: 'External' },
            { Format: 'vtt', Method: 'Hls' }
        ]);

        // Base snapshot remains unmutated
        expect(
            eightKSnapshot.videoCodecs[0]?.profiles[0]?.maxResolution
        ).toStrictEqual({ height: 4320, width: 7680 });
    });

    test('keeps vp9 in MP4/WebM DirectPlayProfiles, excludes vp9 from HLS fMP4 TranscodingProfiles, and falls back to h264 when disableHevc is set on Chromecast Ultra', () => {
        const ultraCaps = probeMockCapabilities({
            ac3: true,
            dovi: true,
            dvSupported: true,
            eac3: true,
            hdr: true,
            hevc: true,
            maxHeight: 2160,
            maxWidth: 3840,
            vp9: true,
            vp9InMp4: true
        });

        expect(ultraCaps.mp4VideoCodecs).toStrictEqual(['hevc', 'vp9', 'h264']);
        expect(ultraCaps.webmVideoCodecs).toStrictEqual(['vp9', 'vp8']);
        expect(ultraCaps.hlsFmp4VideoCodecs).toStrictEqual(['hevc', 'h264']);

        const normalUltraProfile = buildDeviceProfile(ultraCaps, 40_000_000);
        const normalMp4Direct = normalUltraProfile.DirectPlayProfiles.find(
            (entry) => entry.Type === 'Video' && entry.Container.includes('mp4')
        );
        const normalWebmDirect = normalUltraProfile.DirectPlayProfiles.filter(
            (entry) => entry.Type === 'Video' && entry.Container === 'webm'
        ).map((entry) => entry.VideoCodec);

        expect(normalMp4Direct?.VideoCodec).toBe('hevc,vp9,h264');
        expect(normalWebmDirect).toStrictEqual(['vp9', 'vp8']);
        expect(fmp4VideoCodecs(normalUltraProfile)).toStrictEqual([
            'hevc',
            'h264'
        ]);

        // Recovery disables HEVC -> HLS fMP4 must fall back straight to h264 (never vp9,h264)
        const noHevcUltraProfile = buildDeviceProfile(ultraCaps, 40_000_000, {
            ...EMPTY_CAPABILITY_OVERRIDES,
            disableHevc: true
        });
        const noHevcMp4Direct = noHevcUltraProfile.DirectPlayProfiles.find(
            (entry) => entry.Type === 'Video' && entry.Container.includes('mp4')
        );
        const noHevcWebmDirect = noHevcUltraProfile.DirectPlayProfiles.filter(
            (entry) => entry.Type === 'Video' && entry.Container === 'webm'
        ).map((entry) => entry.VideoCodec);

        expect(noHevcMp4Direct?.VideoCodec).toBe('vp9,h264');
        expect(noHevcWebmDirect).toStrictEqual(['vp9', 'vp8']);
        expect(fmp4VideoCodecs(noHevcUltraProfile)).toStrictEqual(['h264']);

        // Defense-in-depth: custom snapshots containing vp9 in hlsFmp4VideoCodecs never emit vp9 in HLS TranscodingProfiles
        const customSnapshotWithVp9: DeviceCapabilitiesSnapshot = Object.freeze(
            {
                ...ultraCaps,
                hlsFmp4VideoCodecs: Object.freeze(['vp9', 'h264'] as const)
            }
        );
        const customProfile = buildDeviceProfile(
            customSnapshotWithVp9,
            40_000_000
        );

        expect(fmp4VideoCodecs(customProfile)).toStrictEqual(['h264']);

        const vp9OnlyHlsSnapshot: DeviceCapabilitiesSnapshot = Object.freeze({
            ...ultraCaps,
            hlsFmp4VideoCodecs: Object.freeze(['vp9'] as const)
        });
        const vp9OnlyHlsProfile = buildDeviceProfile(
            vp9OnlyHlsSnapshot,
            40_000_000
        );

        expect(
            videoHlsProfiles(vp9OnlyHlsProfile).map((entry) => entry.Container)
        ).toStrictEqual(['ts']);
    });
});
