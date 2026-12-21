import type { Resolution, VideoCodec } from '../domain/capabilities';

export const CODEC_MIME_TYPE: Readonly<Record<VideoCodec, string>> =
    Object.freeze({
        av1: 'video/webm',
        h264: 'video/mp4',
        hevc: 'video/mp4',
        vp8: 'video/webm',
        vp9: 'video/webm'
    });

export const CODEC_PROFILE_ORDER: Readonly<
    Record<VideoCodec, readonly string[]>
> = Object.freeze({
    av1: Object.freeze(['professional', 'high', 'main']),
    h264: Object.freeze(['high', 'main', 'baseline', 'constrained baseline']),
    hevc: Object.freeze(['main 10', 'main']),
    vp8: Object.freeze(['']),
    vp9: Object.freeze(['Profile 3', 'Profile 2', 'Profile 1', 'Profile 0'])
});

export const CODEC_LEVELS: Readonly<Record<VideoCodec, readonly number[]>> =
    Object.freeze({
        av1: Object.freeze([0, 1, 4, 5, 8, 9, 12, 13, 14, 15, 16, 17, 18, 19]),
        h264: Object.freeze([
            10, 11, 12, 13, 20, 21, 22, 30, 31, 32, 40, 41, 42, 50, 51, 52, 60,
            61, 62
        ]),
        hevc: Object.freeze(
            [10, 20, 21, 30, 31, 40, 41, 50, 51, 52, 60, 61, 62].map(
                (level) => level * 3
            )
        ),
        vp8: Object.freeze([]),
        vp9: Object.freeze([
            10, 11, 20, 21, 30, 31, 40, 41, 50, 51, 52, 60, 61, 62
        ])
    });

export const HEVC_DOVI_TIERS: readonly (readonly [number, string])[] =
    Object.freeze([
        [90, '01'],
        [93, '03'],
        [120, '04'],
        [123, '06'],
        [150, '07'],
        [153, '10'],
        [180, '11']
    ]);

export const AV1_DOVI_TIERS: readonly (readonly [number, string])[] =
    Object.freeze([
        [4, '01'],
        [5, '03'],
        [8, '04'],
        [9, '06'],
        [12, '07'],
        [13, '10'],
        [16, '11']
    ]);

export const H264_DOVI_TIERS: readonly (readonly [number, string])[] =
    Object.freeze([
        [30, '01'],
        [31, '02'],
        [41, '05'],
        [50, '06'],
        [51, '08'],
        [52, '10'],
        [60, '12']
    ]);

const H264_MAX_LUMA_SAMPLES_TIERS: readonly (readonly [number, number])[] =
    Object.freeze([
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
    ]);

const HEVC_MAX_LUMA_SAMPLES_TIERS: readonly (readonly [number, number])[] =
    Object.freeze([
        [30, 36_864],
        [60, 122_880],
        [63, 245_760],
        [90, 552_960],
        [93, 983_040],
        [123, 2_228_224],
        [156, 8_912_896]
    ]);

const MAX_LUMA_SAMPLES_8K = 35_651_584;

const H264_PROFILE_FLAGS: Readonly<Record<string, string>> = Object.freeze({
    baseline: '4200',
    'constrained baseline': '4240',
    high: '6400',
    'high 10': '6e00',
    main: '4d00'
});

const VP9_PROFILE_FLAGS: Readonly<Record<string, string>> = Object.freeze({
    'profile 0': '00',
    'profile 1': '01',
    'profile 2': '02',
    'profile 3': '03'
});

const AV1_PROFILE_FLAGS: Readonly<Record<string, string>> = Object.freeze({
    high: '1',
    main: '0',
    professional: '2'
});

/**
 * Resolve a Dolby Vision level string from an ordered ceiling table.
 * @param level - Codec level value.
 * @param tiers - Ascending [maxLevel, doviLevel] thresholds.
 * @returns Two-digit Dolby Vision level string.
 */
export function lookupDoviLevel(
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
export function fitsLumaSampleCap(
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
export function getCandidateBitDepths(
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
 * Format an H.264 RFC 6381 codec string.
 * @param normalizedProfile - Lowercase profile name.
 * @param level - Optional H.264 level * 10.
 * @returns H.264 codec string.
 */
function formatH264Codec(normalizedProfile: string, level?: number): string {
    const profileFlag = H264_PROFILE_FLAGS[normalizedProfile] ?? '4200';
    const levelFlag = (level ?? 10).toString(16).padStart(2, '0');

    return `avc1.${profileFlag}${levelFlag}`;
}

/**
 * Format an HEVC RFC 6381 codec string.
 * @param normalizedProfile - Lowercase profile name.
 * @param level - Optional HEVC general_level_idc.
 * @returns HEVC codec string.
 */
function formatHevcCodec(normalizedProfile: string, level?: number): string {
    const isTenBit = normalizedProfile === 'main 10';
    const profileIdc = isTenBit ? 2 : 1;
    const constraintFlag = isTenBit ? 4 : 6;

    return `hev1.${profileIdc}.${constraintFlag}.L${level ?? 30}.B0`;
}

/**
 * Format a VP9 RFC 6381 codec string.
 * @param normalizedProfile - Lowercase profile name.
 * @param level - Optional VP9 level.
 * @param bitDepth - Resolved bit depth.
 * @returns VP9 codec string.
 */
function formatVp9Codec(
    normalizedProfile: string,
    level: number | undefined,
    bitDepth: number
): string {
    const profileFlag = VP9_PROFILE_FLAGS[normalizedProfile] ?? '00';
    const levelFlag = (level ?? 10).toString(10).padStart(2, '0');
    const depthFlag = bitDepth.toString(10).padStart(2, '0');

    return `vp09.${profileFlag}.${levelFlag}.${depthFlag}`;
}

/**
 * Format an AV1 RFC 6381 codec string.
 * @param normalizedProfile - Lowercase profile name.
 * @param level - Optional AV1 level index.
 * @param bitDepth - Resolved bit depth.
 * @returns AV1 codec string.
 */
function formatAv1Codec(
    normalizedProfile: string,
    level: number | undefined,
    bitDepth: number
): string {
    const profileFlag = AV1_PROFILE_FLAGS[normalizedProfile] ?? '0';
    const levelFlag = (level ?? 0).toString(10).padStart(2, '0');
    const depthFlag = bitDepth.toString(10).padStart(2, '0');

    return `av01.${profileFlag}.${levelFlag}M.${depthFlag}`;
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
        case 'h264':
            return formatH264Codec(normalizedProfile, level);
        case 'hevc':
            return formatHevcCodec(normalizedProfile, level);
        case 'vp8':
            return 'vp8';
        case 'vp9':
            return formatVp9Codec(normalizedProfile, level, resolvedBitDepth);
        case 'av1':
            return formatAv1Codec(normalizedProfile, level, resolvedBitDepth);
    }
}
