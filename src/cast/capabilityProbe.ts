import type { VideoRangeType } from '../jellyfin/types';

export type VideoCodec = 'av1' | 'h264' | 'hevc' | 'vp8' | 'vp9';

export type CanDisplayTypeFn = (
    mimeType: string,
    codecs?: string,
    width?: number,
    height?: number,
    framerate?: number
) => boolean;

export interface RawDeviceCapabilities {
    readonly castLiteOnly?: boolean;
    readonly displaySupported: boolean;
    readonly dolbyAtmosSupported?: boolean;
    readonly dpadInputSupported?: boolean;
    readonly dvSupported?: boolean;
    readonly hdrSupported: boolean;
    readonly hiResAudioSupported?: boolean;
    readonly isGroup?: boolean;
    readonly sleepTimerOverlaySupported?: boolean;
    readonly touchInputSupported?: boolean;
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
    readonly castLiteOnly: boolean;
    readonly displaySupported: boolean;
    readonly dpadInputSupported: boolean;
    readonly dtsSupported: boolean;
    readonly dvSupported: boolean;
    readonly eac3Supported: boolean;
    readonly hdrSupported: boolean;
    readonly hiResAudioSupported: boolean;
    readonly hlsFmp4AudioCodecs: readonly string[];
    readonly hlsFmp4VideoCodecs: readonly VideoCodec[];
    readonly hlsTsAudioCodecs: readonly string[];
    readonly hlsTsVideoCodecs: readonly VideoCodec[];
    readonly isGroup: boolean;
    readonly maxDefaultBitrate: number;
    readonly maxFramerate: number;
    readonly mp4AudioCodecs: readonly string[];
    readonly mp4VideoCodecs: readonly VideoCodec[];
    readonly sleepTimerOverlaySupported: boolean;
    readonly surroundSupported: boolean;
    readonly touchInputSupported: boolean;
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

const MP4_VIDEO_CODEC_ORDER: readonly VideoCodec[] = [
    'av1',
    'hevc',
    'vp9',
    'h264'
];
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
    hevc: ['main 10', 'main'],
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
    vp9: [10, 11, 20, 21, 30, 31, 40, 41, 50, 51, 52, 60, 61, 62]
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

const H264_MAX_LUMA_SAMPLES_TIERS: readonly (readonly [number, number])[] = [
    [10, 25_344],
    [20, 101_376],
    [21, 202_752],
    [30, 414_720],
    [31, 921_600],
    [32, 1_310_720],
    [41, 2_097_152],
    [42, 2_228_224],
    [50, 5_652_480],
    [52, 9_437_184]
];

const HEVC_MAX_LUMA_SAMPLES_TIERS: readonly (readonly [number, number])[] = [
    [30, 36_864],
    [60, 122_880],
    [63, 245_760],
    [90, 552_960],
    [93, 983_040],
    [123, 2_228_224],
    [156, 8_912_896]
];

const MAX_LUMA_SAMPLES_8K = 35_651_584;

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
 * Resolve the maximum luma samples ceiling from an ascending [maxLevel, maxSamples] table.
 * @param level - Codec level value.
 * @param tiers - Ascending [maxLevel, maxLumaSamples] thresholds.
 * @returns Maximum luma samples for the level.
 */
function lookupMaxLumaSamples(
    level: number,
    tiers: readonly (readonly [number, number])[]
): number {
    for (const [ceiling, maxSamples] of tiers) {
        if (level <= ceiling) {
            return maxSamples;
        }
    }

    return MAX_LUMA_SAMPLES_8K;
}

/**
 * Return the ITU-T Table A-1 / A.1 maximum luma samples (MaxFS * 256 / MaxLumaPs) for a codec level.
 * @param codec - Video codec identifier.
 * @param level - Probed codec level (H.264 level * 10, HEVC general_level_idc = level * 3).
 * @returns Maximum legal luma sample count, or null when no level cap applies.
 */
export function getMaxLumaSamplesForCodecLevel(
    codec: VideoCodec,
    level: number
): number | null {
    if (!Number.isFinite(level) || level <= 0) {
        return null;
    }

    switch (codec) {
        case 'h264':
            return lookupMaxLumaSamples(level, H264_MAX_LUMA_SAMPLES_TIERS);
        case 'hevc':
            return lookupMaxLumaSamples(level, HEVC_MAX_LUMA_SAMPLES_TIERS);
        case 'av1':
        case 'vp8':
        case 'vp9':
            return null;
    }
}

/**
 * Check whether a candidate resolution fits within an optional luma-sample cap.
 * Uses macroblock-aligned frame size (16x16 MBs) for H.264 per ITU-T Table A-1 MaxFS.
 * @param resolution - Candidate video resolution.
 * @param codec - Target video codec.
 * @param maxLumaSamples - Maximum permitted luma samples, or null when uncapped.
 * @returns True when uncapped or within the luma-sample ceiling.
 */
function fitsLumaSampleCap(
    resolution: Resolution,
    codec: VideoCodec,
    maxLumaSamples: number | null
): boolean {
    if (maxLumaSamples === null) {
        return true;
    }

    if (codec === 'h264') {
        return (
            Math.ceil(resolution.width / 16) *
                Math.ceil(resolution.height / 16) *
                256 <=
            maxLumaSamples
        );
    }

    return resolution.width * resolution.height <= maxLumaSamples;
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
    const resolvedBitDepth =
        bitDepth ?? getMinimumBitDepth(codec, normalizedProfile);

    switch (codec) {
        case 'h264': {
            const profileFlag = H264_PROFILE_FLAGS[normalizedProfile] ?? '4200';
            const levelFlag = (level ?? 10).toString(16).padStart(2, '0');

            return `avc1.${profileFlag}${levelFlag}`;
        }
        case 'hevc': {
            const isTenBit = normalizedProfile === 'main 10';
            const profileIdc = isTenBit ? 2 : 1;
            const constraintFlag = isTenBit ? 4 : 6;

            return `hev1.${profileIdc}.${constraintFlag}.L${level ?? 30}.B0`;
        }
        case 'vp8':
            return 'vp8';
        case 'vp9': {
            const profileFlag = VP9_PROFILE_FLAGS[normalizedProfile] ?? '00';
            const levelFlag = (level ?? 10).toString().padStart(2, '0');
            const depthFlag = resolvedBitDepth.toString().padStart(2, '0');

            return `vp09.${profileFlag}.${levelFlag}.${depthFlag}`;
        }
        case 'av1': {
            const profileFlag = AV1_PROFILE_FLAGS[normalizedProfile] ?? '0';
            const levelFlag = (level ?? 0).toString().padStart(2, '0');
            const depthFlag = resolvedBitDepth.toString().padStart(2, '0');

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
            return normalized === 'main 10' ? [10, 8] : [8];
        case 'av1':
            return [10, 8];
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
    const maxLumaSamples = getMaxLumaSamplesForCodecLevel(codec, level);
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
            !fitsLumaSampleCap(candidate, codec, maxLumaSamples) ||
            !canDisplayType(
                mimeType,
                codecString,
                candidate.width,
                candidate.height
            )
        ) {
            break;
        }

        maxRes = candidate;
    }

    if (maxRes.width === 0) {
        return Object.freeze(maxRes);
    }

    const aspectCandidates: readonly Resolution[] = [
        { height: maxRes.height, width: Math.floor(maxRes.height * 3.555) },
        { height: maxRes.height, width: Math.floor(maxRes.height * 2.4) },
        { height: maxRes.height, width: Math.floor(maxRes.height * 2.37037) },
        { height: maxRes.height, width: Math.floor(maxRes.height * 1.9) },
        { height: maxRes.height, width: Math.floor(maxRes.height * 1.85) },
        { height: Math.floor((maxRes.width * 19.5) / 9), width: maxRes.width },
        { height: Math.floor(maxRes.width / 9) * 16, width: maxRes.width },
        { height: maxRes.width, width: maxRes.width },
        { height: Math.floor((maxRes.width / 4) * 3), width: maxRes.width },
        { height: Math.floor((maxRes.width / 16) * 10), width: maxRes.width }
    ];

    for (const aspect of aspectCandidates) {
        if (
            fitsLumaSampleCap(aspect, codec, maxLumaSamples) &&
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
            if (normalized !== 'main 10') {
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
 * Probe the maximum supported framerate (60 vs 30 fps) at the device's peak probed resolution.
 * @param canDisplayType - Cast media support predicate.
 * @param displaySupported - Whether video output is supported.
 * @param videoCodecs - Probed supported video codecs and profiles.
 * @returns 0 for audio-only devices, or 60 / 30 for video-capable devices.
 */
function probeMaxFramerate(
    canDisplayType: CanDisplayTypeFn,
    displaySupported: boolean,
    videoCodecs: readonly ProbedVideoCodec[]
): number {
    if (!displaySupported) {
        return 0;
    }

    let maxPixels = 0;

    for (const entry of videoCodecs) {
        for (const profile of entry.profiles) {
            const pixels =
                profile.maxResolution.width * profile.maxResolution.height;

            if (pixels > maxPixels) {
                maxPixels = pixels;
            }
        }
    }

    if (maxPixels === 0) {
        return 30;
    }

    const peakTargets: readonly Readonly<{
        codecString: string;
        height: number;
        mimeType: string;
        width: number;
    }>[] = videoCodecs.flatMap((entry) =>
        entry.profiles
            .filter(
                (profile) =>
                    profile.maxResolution.width *
                        profile.maxResolution.height ===
                    maxPixels
            )
            .map((profile) => ({
                codecString: formatCodecString(
                    entry.codec,
                    profile.profile,
                    profile.maxLevel,
                    profile.maxBitDepth
                ),
                height: profile.maxResolution.height,
                mimeType: CODEC_MIME_TYPE[entry.codec],
                width: profile.maxResolution.width
            }))
    );

    for (const fps of [60, 30]) {
        if (
            peakTargets.some((target) =>
                canDisplayType(
                    target.mimeType,
                    target.codecString,
                    target.width,
                    target.height,
                    fps
                )
            )
        ) {
            return fps;
        }
    }

    return 30;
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
    const eac3Supported =
        canDisplayType('audio/mp4', 'ec-3') ||
        canDisplayType('audio/mp4', 'ec+3');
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
    const castLiteOnly = Boolean(rawCaps.castLiteOnly);
    const dpadInputSupported = Boolean(rawCaps.dpadInputSupported);
    const hiResAudioSupported = Boolean(rawCaps.hiResAudioSupported);
    const isGroup = Boolean(rawCaps.isGroup);
    const sleepTimerOverlaySupported = Boolean(
        rawCaps.sleepTimerOverlaySupported
    );
    const touchInputSupported = Boolean(rawCaps.touchInputSupported);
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
    // Keep VP9 DirectPlay-only (MP4/WebM): Jellyfin transcodes to the first advertised HLS codec,
    // and targeting VP9 in fMP4 HLS crashes FFmpeg (exit code 222) when HEVC is disabled.
    const hlsFmp4VideoCodecs = Object.freeze(
        mp4VideoCodecs.filter((codec) => codec !== 'vp9')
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
        castLiteOnly,
        displaySupported: rawCaps.displaySupported,
        dpadInputSupported,
        dtsSupported,
        dvSupported,
        eac3Supported,
        hdrSupported: rawCaps.hdrSupported,
        hiResAudioSupported,
        hlsFmp4AudioCodecs,
        hlsFmp4VideoCodecs,
        hlsTsAudioCodecs,
        hlsTsVideoCodecs,
        isGroup,
        maxDefaultBitrate: resolveDefaultMaxBitrate(
            rawCaps.displaySupported,
            frozenVideoCodecs
        ),
        maxFramerate: probeMaxFramerate(
            canDisplayType,
            rawCaps.displaySupported,
            frozenVideoCodecs
        ),
        mp4AudioCodecs,
        mp4VideoCodecs,
        sleepTimerOverlaySupported,
        surroundSupported,
        touchInputSupported,
        videoCodecs: frozenVideoCodecs,
        webmAudioCodecs: WEBM_AUDIO_CODECS,
        webmVideoCodecs
    });
}
