import type { VideoRangeType } from '../jellyfin/types';

export type VideoCodec = 'av1' | 'h264' | 'hevc' | 'vp8' | 'vp9';

export type CanDisplayTypeFn = (
    mimeType: string,
    codecs?: string,
    width?: number,
    height?: number
) => boolean;

export interface RawDeviceCapabilities {
    readonly displaySupported: boolean;
    readonly dolbyAtmosSupported?: boolean;
    readonly dvSupported?: boolean;
    readonly hdrSupported: boolean;
    readonly hiResAudioSupported?: boolean;
}

export interface Resolution {
    readonly height: number;
    readonly width: number;
}

export interface ProbedVideoProfile {
    readonly maxBitDepth: number;
    readonly maxLevel: number;
    readonly maxResolution: Resolution;
    readonly minBitDepth: number;
    readonly profile: string;
    readonly ranges: readonly VideoRangeType[];
}

export interface ProbedVideoCodec {
    readonly codec: VideoCodec;
    readonly profiles: readonly ProbedVideoProfile[];
}

export interface DeviceCapabilitiesSnapshot {
    readonly ac3Supported: boolean;
    readonly audioCodecs: readonly string[];
    readonly displaySupported: boolean;
    readonly dtsSupported: boolean;
    readonly dvSupported: boolean;
    readonly eac3Supported: boolean;
    readonly hdrSupported: boolean;
    readonly hiResAudioSupported: boolean;
    readonly hlsFmp4AudioCodecs: readonly string[];
    readonly hlsFmp4VideoCodecs: readonly VideoCodec[];
    readonly hlsTsAudioCodecs: readonly string[];
    readonly hlsTsVideoCodecs: readonly VideoCodec[];
    readonly maxDefaultBitrate: number;
    readonly mp4AudioCodecs: readonly string[];
    readonly mp4VideoCodecs: readonly VideoCodec[];
    readonly surroundSupported: boolean;
    readonly videoCodecs: readonly ProbedVideoCodec[];
    readonly webmAudioCodecs: readonly string[];
    readonly webmVideoCodecs: readonly VideoCodec[];
}

const ALL_VIDEO_CODECS: readonly VideoCodec[] = [
    'h264',
    'hevc',
    'vp8',
    'vp9',
    'av1'
];

const MP4_VIDEO_CODEC_ORDER: readonly VideoCodec[] = ['av1', 'hevc', 'h264'];
const WEBM_VIDEO_CODEC_ORDER: readonly VideoCodec[] = ['av1', 'vp9', 'vp8'];
const SUPPORTED_AUDIO_CODECS: readonly string[] = Object.freeze([
    'opus',
    'vorbis',
    'mp3',
    'aac',
    'flac',
    'wav'
]);
const WEBM_AUDIO_CODECS: readonly string[] = Object.freeze(['vorbis', 'opus']);

const CODEC_MIME_TYPE: Readonly<Record<VideoCodec, string>> = {
    av1: 'video/webm',
    h264: 'video/mp4',
    hevc: 'video/mp4',
    vp8: 'video/webm',
    vp9: 'video/webm'
};

const CODEC_PROFILE_ORDER: Readonly<Record<VideoCodec, readonly string[]>> = {
    av1: ['professional', 'high', 'main'],
    h264: ['high', 'main', 'baseline', 'constrained baseline'],
    hevc: ['main 10', 'main', 'high 10', 'high'],
    vp8: [''],
    vp9: ['Profile 3', 'Profile 2', 'Profile 1', 'Profile 0']
};

const CODEC_LEVELS: Readonly<Record<VideoCodec, readonly number[]>> = {
    av1: [0, 1, 4, 5, 8, 9, 12, 13, 14, 15, 16, 17, 18, 19],
    h264: [
        10, 11, 12, 13, 20, 21, 22, 30, 31, 32, 40, 41, 42, 50, 51, 52, 60, 61,
        62
    ],
    hevc: [10, 20, 21, 30, 31, 40, 41, 50, 51, 52, 60, 61, 62].map(
        (level) => level * 3
    ),
    vp8: [],
    vp9: [1.0, 1.1, 2.0, 2.1, 3.0, 3.1, 4.0, 4.1, 5.0, 5.1, 5.2, 6.0, 6.1, 6.2]
};

const HEVC_DOVI_TIERS: readonly (readonly [number, string])[] = [
    [90, '01'],
    [93, '03'],
    [120, '04'],
    [123, '06'],
    [150, '07'],
    [153, '10'],
    [180, '11']
];

const AV1_DOVI_TIERS: readonly (readonly [number, string])[] = [
    [4, '01'],
    [5, '03'],
    [8, '04'],
    [9, '06'],
    [12, '07'],
    [13, '10'],
    [16, '11']
];

const H264_DOVI_TIERS: readonly (readonly [number, string])[] = [
    [30, '01'],
    [31, '02'],
    [41, '05'],
    [50, '06'],
    [51, '08'],
    [52, '10'],
    [60, '12']
];

const H264_PROFILE_FLAGS: Readonly<Record<string, string>> = {
    baseline: '4200',
    'constrained baseline': '4240',
    high: '6400',
    'high 10': '6e00',
    main: '4d00'
};

const VP9_PROFILE_FLAGS: Readonly<Record<string, string>> = {
    'profile 0': '00',
    'profile 1': '01',
    'profile 2': '02',
    'profile 3': '03'
};

const AV1_PROFILE_FLAGS: Readonly<Record<string, string>> = {
    high: '1',
    main: '0',
    professional: '2'
};

const BITRATE_4K_DEFAULT = 40_000_000;
const BITRATE_HD_DEFAULT = 20_000_000;
const BITRATE_AUDIO_DEFAULT = 1_000_000;

/**
 * Resolve a Dolby Vision level string from an ordered ceiling table.
 * @param level - Codec level value.
 * @param tiers - Ascending [maxLevel, doviLevel] thresholds.
 * @returns Two-digit Dolby Vision level string.
 */
function lookupDoviLevel(
    level: number,
    tiers: readonly (readonly [number, string])[]
): string {
    for (const [ceiling, doviLevel] of tiers) {
        if (level <= ceiling) {
            return doviLevel;
        }
    }

    return '13';
}

/**
 * Format the RFC 6381 codec string used to probe support via canDisplayType.
 * @param codec - Target video codec.
 * @param profile - Codec profile name.
 * @param level - Codec level value.
 * @param bitDepth - Video bit depth.
 * @returns Codec parameter string.
 */
export function formatCodecString(
    codec: VideoCodec,
    profile?: string,
    level?: number,
    bitDepth?: number
): string {
    const normalizedProfile = profile?.toLowerCase() ?? '';

    switch (codec) {
        case 'h264': {
            const profileFlag = H264_PROFILE_FLAGS[normalizedProfile] ?? '4200';
            const levelFlag = (level ?? 10).toString(16).padStart(2, '0');

            return `avc1.${profileFlag}${levelFlag}`;
        }
        case 'hevc': {
            const isHighTier =
                normalizedProfile === 'high' || normalizedProfile === 'high 10';
            const isTenBit =
                normalizedProfile === 'main 10' ||
                normalizedProfile === 'high 10';
            const profileIdc = isTenBit ? 2 : 1;
            const tierFlag = isHighTier ? 'H' : 'L';
            const constraintFlag = isHighTier || isTenBit ? 4 : 0;

            return `hev1.${profileIdc}.${constraintFlag}.${tierFlag}${level ?? 30}.B0`;
        }
        case 'vp8':
            return 'vp8';
        case 'vp9': {
            const profileFlag = VP9_PROFILE_FLAGS[normalizedProfile] ?? '00';
            const levelFlag = (level ?? 1.0) * 10;
            const depthFlag = (bitDepth ?? 8).toString().padStart(2, '0');

            return `vp09.${profileFlag}.${levelFlag}.${depthFlag}`;
        }
        case 'av1': {
            const profileFlag = AV1_PROFILE_FLAGS[normalizedProfile] ?? '0';
            const levelFlag = (level ?? 0).toString().padStart(2, '0');
            const depthFlag = (bitDepth ?? 8).toString().padStart(2, '0');

            return `av01.${profileFlag}.${levelFlag}M.${depthFlag}`;
        }
    }
}

/**
 * Determine the minimum required bit depth for a codec and profile.
 * @param codec - Video codec.
 * @param profile - Codec profile name.
 * @returns Minimum bit depth (8 or 10).
 */
export function getMinimumBitDepth(codec: VideoCodec, profile: string): number {
    const normalized = profile.toLowerCase();

    if (
        codec === 'vp9' &&
        (normalized === 'profile 2' || normalized === 'profile 3')
    ) {
        return 10;
    }

    return 8;
}

/**
 * Return candidate bit depths (highest first) valid for a codec and profile.
 * @param codec - Video codec.
 * @param profile - Codec profile name.
 * @returns Ordered candidate bit depths.
 */
function getCandidateBitDepths(
    codec: VideoCodec,
    profile: string
): readonly number[] {
    const normalized = profile.toLowerCase();

    switch (codec) {
        case 'h264':
            return [8];
        case 'hevc':
            return normalized === 'main 10' || normalized === 'high 10'
                ? [10, 8]
                : [8];
        case 'av1':
            return normalized === 'professional' ? [10, 8] : [8];
        case 'vp8':
            return [8];
        case 'vp9':
            return normalized === 'profile 2' || normalized === 'profile 3'
                ? [12, 10]
                : [8];
    }
}

/**
 * Probe the highest supported level for a codec and profile.
 * @param canDisplayType - Cast media support predicate.
 * @param codec - Video codec.
 * @param profile - Codec profile name.
 * @returns Highest supported level, or 0 if none apply.
 */
function probeMaxLevel(
    canDisplayType: CanDisplayTypeFn,
    codec: VideoCodec,
    profile: string
): number {
    const mimeType = CODEC_MIME_TYPE[codec];
    let highest = 0;

    for (const level of CODEC_LEVELS[codec]) {
        const codecString = formatCodecString(codec, profile, level);

        if (!canDisplayType(mimeType, codecString)) {
            break;
        }

        highest = level;
    }

    return highest;
}

/**
 * Probe the highest supported bit depth for a codec, profile, and level.
 * @param canDisplayType - Cast media support predicate.
 * @param codec - Video codec.
 * @param profile - Codec profile name.
 * @param level - Codec level.
 * @returns Highest supported bit depth, or 0 if unsupported.
 */
function probeMaxBitDepth(
    canDisplayType: CanDisplayTypeFn,
    codec: VideoCodec,
    profile: string,
    level: number
): number {
    const mimeType = CODEC_MIME_TYPE[codec];

    for (const bitDepth of getCandidateBitDepths(codec, profile)) {
        if (
            canDisplayType(
                mimeType,
                formatCodecString(codec, profile, level, bitDepth)
            )
        ) {
            return bitDepth;
        }
    }

    return 0;
}

/**
 * Probe the maximum supported 16:9 or cinema/portrait aspect resolution.
 * @param canDisplayType - Cast media support predicate.
 * @param codec - Video codec.
 * @param profile - Codec profile name.
 * @param level - Codec level.
 * @param bitDepth - Video bit depth.
 * @returns Frozen maximum Resolution supported by the device.
 */
function probeMaxResolution(
    canDisplayType: CanDisplayTypeFn,
    codec: VideoCodec,
    profile: string,
    level: number,
    bitDepth: number
): Resolution {
    const mimeType = CODEC_MIME_TYPE[codec];
    const codecString = formatCodecString(codec, profile, level, bitDepth);
    let maxRes: Resolution = { height: 0, width: 0 };
    let candidate: Resolution = { height: 0, width: 0 };

    while (candidate.width < 30720) {
        const stepWidth =
            candidate.height >= 2160
                ? 1280
                : candidate.height >= 1080
                  ? 640
                  : 320;
        const stepHeight =
            candidate.height >= 2160
                ? 720
                : candidate.height >= 1080
                  ? 360
                  : 180;

        candidate = {
            height: candidate.height + stepHeight,
            width: candidate.width + stepWidth
        };

        if (
            canDisplayType(
                mimeType,
                codecString,
                candidate.width,
                candidate.height
            )
        ) {
            maxRes = candidate;
        }
    }

    const aspectCandidates: readonly Resolution[] = [
        { height: maxRes.height, width: Math.floor(maxRes.height * 3.555) },
        { height: maxRes.height, width: Math.floor(maxRes.height * 2.4) },
        { height: maxRes.height, width: Math.floor(maxRes.height * 2.37037) },
        { height: maxRes.height, width: Math.floor(maxRes.height * 1.9) },
        { height: maxRes.height, width: Math.floor(maxRes.height * 1.85) },
        { height: Math.floor(maxRes.width / 9) * 19.5, width: maxRes.width },
        { height: Math.floor(maxRes.width / 9) * 16, width: maxRes.width },
        { height: maxRes.width, width: maxRes.width },
        { height: Math.floor((maxRes.width / 4) * 3), width: maxRes.width },
        { height: Math.floor((maxRes.width / 16) * 10), width: maxRes.width }
    ];

    for (const aspect of aspectCandidates) {
        if (
            canDisplayType(mimeType, codecString, aspect.width, aspect.height)
        ) {
            return Object.freeze(aspect);
        }
    }

    return Object.freeze(maxRes);
}

/**
 * Probe supported SDR, HDR, HLG, and Dolby Vision video ranges for a codec profile.
 * @param canDisplayType - Cast media support predicate.
 * @param hdrSupported - Whether device + display report HDR support.
 * @param allowDolbyVision - Whether Dolby Vision ranges should be probed.
 * @param codec - Video codec.
 * @param profile - Codec profile name.
 * @param level - Codec level.
 * @returns Frozen ordered list of supported VideoRangeType values.
 */
function probeVideoRanges(
    canDisplayType: CanDisplayTypeFn,
    hdrSupported: boolean,
    allowDolbyVision: boolean,
    codec: VideoCodec,
    profile: string,
    level: number
): readonly VideoRangeType[] {
    const ranges = new Set<VideoRangeType>(['SDR']);
    const normalized = profile.toLowerCase();
    const mimeType = CODEC_MIME_TYPE[codec];
    const tenBitCodec = formatCodecString(codec, normalized, level, 10);

    switch (codec) {
        case 'hevc': {
            if (normalized !== 'main 10' && normalized !== 'high 10') {
                break;
            }

            if (hdrSupported) {
                ranges.add('HDR10');
                ranges.add('HDR10Plus');
                ranges.add('HLG');
            }

            if (allowDolbyVision) {
                const doviLevel = lookupDoviLevel(level, HEVC_DOVI_TIERS);

                if (canDisplayType(mimeType, `dvhe.05.${doviLevel}`)) {
                    ranges.add('DOVI');
                }

                if (canDisplayType(mimeType, `dvhe.08.${doviLevel}`)) {
                    ranges.add('DOVIWithSDR');
                    ranges.add('DOVIWithHLG');
                    ranges.add('DOVIWithHDR10');
                }
            }

            break;
        }
        case 'av1': {
            if (hdrSupported) {
                if (canDisplayType(mimeType, `${tenBitCodec}.110.09.16.09.0`)) {
                    ranges.add('HDR10');
                    ranges.add('HDR10Plus');
                }

                if (canDisplayType(mimeType, `${tenBitCodec}.110.09.18.09.0`)) {
                    ranges.add('HLG');
                }
            }

            if (allowDolbyVision) {
                const doviLevel = lookupDoviLevel(level, AV1_DOVI_TIERS);

                if (canDisplayType(mimeType, `dav1.10.${doviLevel}`)) {
                    ranges.add('DOVI');
                    ranges.add('DOVIWithSDR');
                    ranges.add('DOVIWithHLG');
                    ranges.add('DOVIWithHDR10');
                }
            }

            break;
        }
        case 'vp9': {
            if (
                hdrSupported &&
                canDisplayType(mimeType, `${tenBitCodec}.01.09.16.09.01`)
            ) {
                ranges.add('HDR10');
            }

            break;
        }
        case 'h264': {
            if (normalized !== 'high' || !allowDolbyVision) {
                break;
            }

            const doviLevel = lookupDoviLevel(level, H264_DOVI_TIERS);

            if (canDisplayType(mimeType, `dvav.09.${doviLevel}`)) {
                ranges.add('DOVIWithSDR');
            }

            break;
        }
        case 'vp8':
            break;
    }

    return Object.freeze([...ranges]);
}

/**
 * Derive a realistic default streaming bitrate ceiling based on probed display capabilities.
 * @param displaySupported - Whether video output is supported.
 * @param videoCodecs - Probed supported video codecs and profiles.
 * @returns Default max bitrate in bits per second.
 */
function resolveDefaultMaxBitrate(
    displaySupported: boolean,
    videoCodecs: readonly ProbedVideoCodec[]
): number {
    if (!displaySupported) {
        return BITRATE_AUDIO_DEFAULT;
    }

    const supports4k = videoCodecs.some((entry) =>
        entry.profiles.some(
            (profile) =>
                profile.maxResolution.width >= 3840 ||
                profile.maxResolution.height >= 2160
        )
    );

    return supports4k ? BITRATE_4K_DEFAULT : BITRATE_HD_DEFAULT;
}

/**
 * Probe all Cast device audio, video, container, HDR, and resolution capabilities once.
 * @param canDisplayType - CastReceiverContext.canDisplayType predicate.
 * @param rawCaps - Device display and HDR capability flags.
 * @returns Frozen DeviceCapabilitiesSnapshot.
 */
export function probeDeviceCapabilities(
    canDisplayType: CanDisplayTypeFn,
    rawCaps: RawDeviceCapabilities
): DeviceCapabilitiesSnapshot {
    const ac3Supported = canDisplayType('audio/mp4', 'ac-3');
    const eac3Supported = canDisplayType('audio/mp4', 'ec-3');
    const dtsSupported =
        canDisplayType('audio/mp4', 'dtsc') ||
        canDisplayType('audio/mp4', 'dts+');
    const opusInMp4Supported = canDisplayType('audio/mp4', 'opus');
    const flacInMp4Supported = canDisplayType('audio/mp4', 'flac');
    const alacSupported = canDisplayType('audio/mp4', 'alac');
    const surroundSupported =
        Boolean(rawCaps.dolbyAtmosSupported) ||
        eac3Supported ||
        ac3Supported ||
        dtsSupported;
    const hiResAudioSupported = Boolean(rawCaps.hiResAudioSupported);
    const dvSupported = Boolean(rawCaps.dvSupported);
    const allowDolbyVision = rawCaps.dvSupported ?? rawCaps.hdrSupported;

    const audioCodecs = Object.freeze([
        ...SUPPORTED_AUDIO_CODECS,
        ...(alacSupported ? ['alac'] : []),
        ...(eac3Supported ? ['eac3'] : []),
        ...(ac3Supported ? ['ac3'] : []),
        ...(dtsSupported ? ['dts'] : [])
    ]);
    const hlsFmp4AudioCodecs = Object.freeze([
        ...(eac3Supported ? ['eac3'] : []),
        ...(ac3Supported ? ['ac3'] : []),
        'aac',
        ...(opusInMp4Supported ? ['opus'] : []),
        ...(flacInMp4Supported ? ['flac'] : [])
    ]);
    const hlsTsAudioCodecs = Object.freeze([
        ...(eac3Supported ? ['eac3'] : []),
        ...(ac3Supported ? ['ac3'] : []),
        'aac',
        'mp3'
    ]);
    const mp4AudioCodecs = Object.freeze([
        ...(eac3Supported ? ['eac3'] : []),
        ...(ac3Supported ? ['ac3'] : []),
        'aac',
        'mp3',
        ...(opusInMp4Supported ? ['opus'] : []),
        ...(flacInMp4Supported ? ['flac'] : []),
        ...(alacSupported ? ['alac'] : []),
        ...(dtsSupported ? ['dts'] : [])
    ]);

    const mp4VideoCodecs = Object.freeze(
        MP4_VIDEO_CODEC_ORDER.filter((codec) =>
            canDisplayType('video/mp4', formatCodecString(codec))
        )
    );
    const webmVideoCodecs = Object.freeze(
        WEBM_VIDEO_CODEC_ORDER.filter((codec) =>
            canDisplayType('video/webm', formatCodecString(codec))
        )
    );
    const hlsTsVideoCodecs = Object.freeze(
        mp4VideoCodecs.filter((codec) => codec === 'h264')
    );

    const videoCodecs: ProbedVideoCodec[] = [];

    if (rawCaps.displaySupported) {
        for (const codec of ALL_VIDEO_CODECS) {
            const mimeType = CODEC_MIME_TYPE[codec];

            if (!canDisplayType(mimeType, formatCodecString(codec))) {
                continue;
            }

            const supportedProfileNames = CODEC_PROFILE_ORDER[codec].filter(
                (profile) =>
                    canDisplayType(mimeType, formatCodecString(codec, profile))
            );

            if (supportedProfileNames.length === 0) {
                continue;
            }

            const profiles = supportedProfileNames.map((profile) => {
                const maxLevel = probeMaxLevel(canDisplayType, codec, profile);
                const minBitDepth = getMinimumBitDepth(codec, profile);
                const maxBitDepth = probeMaxBitDepth(
                    canDisplayType,
                    codec,
                    profile,
                    maxLevel
                );
                const maxResolution = probeMaxResolution(
                    canDisplayType,
                    codec,
                    profile,
                    maxLevel,
                    maxBitDepth
                );
                const ranges = probeVideoRanges(
                    canDisplayType,
                    rawCaps.hdrSupported,
                    allowDolbyVision,
                    codec,
                    profile,
                    maxLevel
                );

                return Object.freeze({
                    maxBitDepth,
                    maxLevel,
                    maxResolution,
                    minBitDepth,
                    profile,
                    ranges
                });
            });

            videoCodecs.push(
                Object.freeze({
                    codec,
                    profiles: Object.freeze(profiles)
                })
            );
        }
    }

    const frozenVideoCodecs = Object.freeze(videoCodecs);

    return Object.freeze({
        ac3Supported,
        audioCodecs,
        displaySupported: rawCaps.displaySupported,
        dtsSupported,
        dvSupported,
        eac3Supported,
        hdrSupported: rawCaps.hdrSupported,
        hiResAudioSupported,
        hlsFmp4AudioCodecs,
        hlsFmp4VideoCodecs: mp4VideoCodecs,
        hlsTsAudioCodecs,
        hlsTsVideoCodecs,
        maxDefaultBitrate: resolveDefaultMaxBitrate(
            rawCaps.displaySupported,
            frozenVideoCodecs
        ),
        mp4AudioCodecs,
        mp4VideoCodecs,
        surroundSupported,
        videoCodecs: frozenVideoCodecs,
        webmAudioCodecs: WEBM_AUDIO_CODECS,
        webmVideoCodecs
    });
}
