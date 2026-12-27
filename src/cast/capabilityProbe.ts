import type {
    CanDisplayTypeFn,
    CastDeviceUiCapabilities,
    DeviceCapabilitiesSnapshot,
    ProbedVideoCodec,
    ProbedVideoProfile,
    RawDeviceCapabilities,
    Resolution,
    VideoCodec,
    VideoContainer
} from '../domain/capabilities';
import type { VideoRangeType } from '../domain/jellyfinTypes';
import {
    AV1_DOVI_TIERS,
    CODEC_LEVELS,
    CODEC_PROFILE_ORDER,
    fitsLumaSampleCap,
    formatCodecString,
    getCandidateBitDepths,
    getMaxLumaSamplesForCodecLevel,
    getMinimumBitDepth,
    H264_DOVI_TIERS,
    HEVC_DOVI_TIERS,
    lookupDoviLevel
} from './capabilityLevels';

export type {
    CanDisplayTypeFn,
    CastDeviceUiCapabilities,
    DeviceCapabilitiesSnapshot,
    ProbedVideoCodec,
    ProbedVideoProfile,
    RawDeviceCapabilities,
    Resolution,
    VideoCodec
};
export {
    formatCodecString,
    getMaxLumaSamplesForCodecLevel,
    getMinimumBitDepth
};

type ContainerProbe = (
    codec: string,
    width?: number,
    height?: number,
    framerate?: number
) => boolean;

const MP4_VIDEO_CODEC_ORDER: readonly VideoCodec[] = Object.freeze([
    'av1',
    'hevc',
    'vp9',
    'h264'
]);
const WEBM_VIDEO_CODEC_ORDER: readonly VideoCodec[] = Object.freeze([
    'av1',
    'vp9',
    'vp8'
]);
const SUPPORTED_AUDIO_CODECS: readonly string[] = Object.freeze([
    'opus',
    'vorbis',
    'mp3',
    'aac',
    'flac',
    'wav'
]);
const WEBM_AUDIO_CODECS: readonly string[] = Object.freeze(['vorbis', 'opus']);

const BITRATE_4K_DEFAULT = 40_000_000;
const BITRATE_HD_DEFAULT = 20_000_000;
const BITRATE_AUDIO_DEFAULT = 1_000_000;

interface ProbedAudioCapabilities {
    readonly ac3Supported: boolean;
    readonly audioCodecs: readonly string[];
    readonly dtsSupported: boolean;
    readonly eac3Supported: boolean;
    readonly hlsFmp4AudioCodecs: readonly string[];
    readonly hlsTsAudioCodecs: readonly string[];
    readonly mp4AudioCodecs: readonly string[];
    readonly surroundSupported: boolean;
}

/**
 * Probe the highest supported level for a codec and profile.
 * @param supports - Cast predicate bound to this container.
 * @param codec - Video codec.
 * @param profile - Codec profile name.
 * @returns Highest supported level, or 0 if none apply.
 */
function probeMaxLevel(
    supports: ContainerProbe,
    codec: VideoCodec,
    profile: string
): number {
    const levels = CODEC_LEVELS[codec];
    let lower = 0;
    let upper = levels.length;

    while (lower < upper) {
        const mid = Math.floor((lower + upper) / 2);

        if (supports(formatCodecString(codec, profile, levels[mid]))) {
            lower = mid + 1;
        } else {
            upper = mid;
        }
    }

    return levels[lower - 1] ?? 0;
}

/**
 * Probe the highest supported bit depth for a codec, profile, and level.
 * @param supports - Cast predicate bound to this container.
 * @param codec - Video codec.
 * @param profile - Codec profile name.
 * @param level - Codec level.
 * @returns Highest supported bit depth, or 0 if unsupported.
 */
function probeMaxBitDepth(
    supports: ContainerProbe,
    codec: VideoCodec,
    profile: string,
    level: number
): number {
    for (const bitDepth of getCandidateBitDepths(codec, profile)) {
        if (supports(formatCodecString(codec, profile, level, bitDepth))) {
            return bitDepth;
        }
    }

    return 0;
}

/**
 * Build candidate ultrawide/cinema/portrait resolutions derived from a base 16:9 maximum.
 * @param base - Highest supported 16:9 resolution.
 * @returns Ordered aspect ratio candidates to probe.
 */
function buildAspectCandidates(base: Resolution): readonly Resolution[] {
    return [
        { height: base.height, width: Math.floor(base.height * 3.555) },
        { height: base.height, width: Math.floor(base.height * 2.4) },
        { height: base.height, width: Math.floor(base.height * 2.37037) },
        { height: base.height, width: Math.floor(base.height * 1.9) },
        { height: base.height, width: Math.floor(base.height * 1.85) },
        { height: Math.floor((base.width * 19.5) / 9), width: base.width },
        { height: Math.floor(base.width / 9) * 16, width: base.width },
        { height: base.width, width: base.width },
        { height: Math.floor((base.width / 4) * 3), width: base.width },
        { height: Math.floor((base.width / 16) * 10), width: base.width }
    ];
}

/**
 * Probe the maximum supported 16:9 or cinema/portrait aspect resolution.
 * @param supports - Cast predicate bound to this container.
 * @param codec - Video codec.
 * @param profile - Codec profile name.
 * @param level - Codec level.
 * @param bitDepth - Video bit depth.
 * @returns Frozen maximum Resolution supported by the device.
 */
function probeMaxResolution(
    supports: ContainerProbe,
    codec: VideoCodec,
    profile: string,
    level: number,
    bitDepth: number
): Resolution {
    const codecString = formatCodecString(codec, profile, level, bitDepth);
    const maxLumaSamples = getMaxLumaSamplesForCodecLevel(codec, level);
    const supportsWidth = (width: number): boolean => {
        const height = (width * 9) / 16;

        return (
            fitsLumaSampleCap({ height, width }, codec, maxLumaSamples) &&
            supports(codecString, width, height)
        );
    };

    // Search each band at the original 320/640/1280 pixel granularity.
    // Only enter the next band after confirming its lower boundary.
    let maxWidth = 0;

    for (const [step, limit] of [
        [320, 1920],
        [640, 3840],
        [1280, 5120],
        [1280, 30720]
    ] as const) {
        let low = maxWidth / step;
        let high = limit / step;

        while (low < high) {
            const mid = Math.ceil((low + high) / 2);

            if (supportsWidth(mid * step)) {
                low = mid;
            } else {
                high = mid - 1;
            }
        }

        maxWidth = low * step;

        if (maxWidth < limit) {
            break;
        }
    }

    const maxRes: Resolution = { height: (maxWidth * 9) / 16, width: maxWidth };

    if (maxRes.width === 0) {
        return Object.freeze(maxRes);
    }

    for (const aspect of buildAspectCandidates(maxRes)) {
        if (
            fitsLumaSampleCap(aspect, codec, maxLumaSamples) &&
            supports(codecString, aspect.width, aspect.height)
        ) {
            return Object.freeze(aspect);
        }
    }

    return Object.freeze(maxRes);
}

/**
 * Probe HDR and Dolby Vision ranges for HEVC profiles.
 * @param ranges - Target set to populate.
 * @param supports - Cast predicate bound to this container.
 * @param hdrSupported - Whether display reports HDR support.
 * @param allowDolbyVision - Whether Dolby Vision should be probed.
 * @param normalizedProfile - Lowercase HEVC profile name.
 * @param level - Probed HEVC level.
 */
function probeHevcRanges(
    ranges: Set<VideoRangeType>,
    supports: ContainerProbe,
    hdrSupported: boolean,
    allowDolbyVision: boolean,
    normalizedProfile: string,
    level: number
): void {
    if (normalizedProfile !== 'main 10') {
        return;
    }

    if (hdrSupported) {
        ranges.add('HDR10');
        ranges.add('HDR10Plus');
        ranges.add('HLG');
    }

    if (!allowDolbyVision) {
        return;
    }

    const doviLevel = lookupDoviLevel(level, HEVC_DOVI_TIERS);

    if (supports(`dvhe.05.${doviLevel}`)) {
        ranges.add('DOVI');
    }

    if (supports(`dvhe.08.${doviLevel}`)) {
        ranges.add('DOVIWithSDR');
        ranges.add('DOVIWithHLG');
        ranges.add('DOVIWithHDR10');
    }
}

/**
 * Probe HDR and Dolby Vision ranges for AV1 profiles.
 * @param ranges - Target set to populate.
 * @param supports - Cast predicate bound to this container.
 * @param hdrSupported - Whether display reports HDR support.
 * @param allowDolbyVision - Whether Dolby Vision should be probed.
 * @param tenBitCodec - 10-bit AV1 RFC 6381 codec prefix.
 * @param level - Probed AV1 level.
 */
function probeAv1Ranges(
    ranges: Set<VideoRangeType>,
    supports: ContainerProbe,
    hdrSupported: boolean,
    allowDolbyVision: boolean,
    tenBitCodec: string,
    level: number
): void {
    if (hdrSupported) {
        if (supports(`${tenBitCodec}.110.09.16.09.0`)) {
            ranges.add('HDR10');
            ranges.add('HDR10Plus');
        }

        if (supports(`${tenBitCodec}.110.09.18.09.0`)) {
            ranges.add('HLG');
        }
    }

    if (!allowDolbyVision) {
        return;
    }

    const doviLevel = lookupDoviLevel(level, AV1_DOVI_TIERS);

    if (supports(`dav1.10.${doviLevel}`)) {
        ranges.add('DOVI');
        ranges.add('DOVIWithSDR');
        ranges.add('DOVIWithHLG');
        ranges.add('DOVIWithHDR10');
    }
}

/**
 * Probe supported SDR, HDR, HLG, and Dolby Vision video ranges for a codec profile.
 * @param supports - Cast predicate bound to this container.
 * @param hdrSupported - Whether device + display report HDR support.
 * @param allowDolbyVision - Whether Dolby Vision ranges should be probed.
 * @param codec - Video codec.
 * @param profile - Codec profile name.
 * @param level - Codec level.
 * @returns Frozen ordered list of supported VideoRangeType values.
 */
function probeVideoRanges(
    supports: ContainerProbe,
    hdrSupported: boolean,
    allowDolbyVision: boolean,
    codec: VideoCodec,
    profile: string,
    level: number
): readonly VideoRangeType[] {
    const ranges = new Set<VideoRangeType>(['SDR']);
    const normalized = profile.toLowerCase();
    const tenBitCodec = formatCodecString(codec, normalized, level, 10);

    switch (codec) {
        case 'hevc':
            probeHevcRanges(
                ranges,
                supports,
                hdrSupported,
                allowDolbyVision,
                normalized,
                level
            );
            break;
        case 'av1':
            probeAv1Ranges(
                ranges,
                supports,
                hdrSupported,
                allowDolbyVision,
                tenBitCodec,
                level
            );
            break;
        case 'vp9':
            if (hdrSupported && supports(`${tenBitCodec}.01.09.16.09.01`)) {
                ranges.add('HDR10');
            }

            break;
        case 'h264':
            if (normalized === 'high' && allowDolbyVision) {
                const doviLevel = lookupDoviLevel(level, H264_DOVI_TIERS);

                if (supports(`dvav.09.${doviLevel}`)) {
                    ranges.add('DOVIWithSDR');
                }
            }

            break;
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
 * Probe the frame rate at this profile's peak and at smaller preference caps.
 * A 60 fps peak already covers lower resolutions. Some CAF versions reject
 * every explicit frame rate, so preserve the existing 30 fps baseline.
 * @param supports - Cast predicate bound to this container.
 * @param codecString - Probed codec, profile, level and depth.
 * @param maxResolution - Maximum resolution validated without a frame rate.
 * @returns Peak frame rate and lower tiers with a higher measured ceiling.
 */
function probeFrameRates(
    supports: ContainerProbe,
    codecString: string,
    maxResolution: Resolution
): Pick<ProbedVideoProfile, 'maxFramerate' | 'fasterTier'> {
    const { width, height } = maxResolution;

    if (supports(codecString, width, height, 60)) {
        return { maxFramerate: 60 };
    }

    for (const targetWidth of [3840, 1920]) {
        const targetHeight = (targetWidth * 9) / 16;

        if (width <= targetWidth && height <= targetHeight) {
            continue;
        }

        const tier = Object.freeze({
            height: Math.min(height, targetHeight),
            width: Math.min(width, targetWidth)
        });

        if (supports(codecString, tier.width, tier.height, 60)) {
            return {
                fasterTier: Object.freeze({
                    maxFramerate: 60,
                    maxResolution: tier
                }),
                maxFramerate: 30
            };
        }
    }

    return { maxFramerate: 30 };
}

/**
 * Probe Cast audio codec and surround capabilities across MP4, HLS fMP4, and HLS TS containers.
 * @param canDisplayType - Cast media support predicate.
 * @param dolbyAtmosSupported - Optional Dolby Atmos flag from Cast DeviceCapabilities.
 * @returns ProbedAudioCapabilities bundle.
 */
function probeAudioCapabilities(
    canDisplayType: CanDisplayTypeFn,
    dolbyAtmosSupported: boolean
): ProbedAudioCapabilities {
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
        dolbyAtmosSupported || eac3Supported || ac3Supported || dtsSupported;
    const surroundCodecs = [
        ...(eac3Supported ? ['eac3'] : []),
        ...(ac3Supported ? ['ac3'] : [])
    ];
    const losslessMp4Codecs = [
        ...(opusInMp4Supported ? ['opus'] : []),
        ...(flacInMp4Supported ? ['flac'] : [])
    ];

    return {
        ac3Supported,
        audioCodecs: Object.freeze([
            ...SUPPORTED_AUDIO_CODECS,
            ...(alacSupported ? ['alac'] : []),
            ...surroundCodecs,
            ...(dtsSupported ? ['dts'] : [])
        ]),
        dtsSupported,
        eac3Supported,
        hlsFmp4AudioCodecs: Object.freeze([
            ...surroundCodecs,
            'aac',
            ...losslessMp4Codecs
        ]),
        hlsTsAudioCodecs: Object.freeze([...surroundCodecs, 'aac', 'mp3']),
        mp4AudioCodecs: Object.freeze([
            ...surroundCodecs,
            'aac',
            'mp3',
            ...losslessMp4Codecs,
            ...(alacSupported ? ['alac'] : []),
            ...(dtsSupported ? ['dts'] : [])
        ]),
        surroundSupported
    };
}

/**
 * Probe all valid profiles for a single video codec, filtering out any profile with bit depth 0.
 * @param supports - Cast media support predicate.
 * @param container - Video container being probed.
 * @param codec - Target video codec.
 * @param hdrSupported - Whether display reports HDR support.
 * @param allowDolbyVision - Whether Dolby Vision ranges should be probed.
 * @returns Frozen ProbedVideoCodec or null when no valid profiles are supported.
 */
function probeSingleVideoCodec(
    supports: ContainerProbe,
    container: VideoContainer,
    codec: VideoCodec,
    hdrSupported: boolean,
    allowDolbyVision: boolean
): ProbedVideoCodec | null {
    if (!supports(formatCodecString(codec))) {
        return null;
    }

    const supportedProfileNames = CODEC_PROFILE_ORDER[codec].filter((profile) =>
        supports(formatCodecString(codec, profile))
    );
    const profiles: ProbedVideoProfile[] = [];

    for (const profile of supportedProfileNames) {
        const maxLevel = probeMaxLevel(supports, codec, profile);
        const maxBitDepth = probeMaxBitDepth(
            supports,
            codec,
            profile,
            maxLevel
        );

        if (maxBitDepth === 0) {
            continue;
        }

        const minBitDepth = getMinimumBitDepth(codec, profile);
        const maxResolution = probeMaxResolution(
            supports,
            codec,
            profile,
            maxLevel,
            maxBitDepth
        );

        if (maxResolution.width === 0) {
            continue;
        }

        const frameRates = probeFrameRates(
            supports,
            formatCodecString(codec, profile, maxLevel, maxBitDepth),
            maxResolution
        );
        const ranges = probeVideoRanges(
            supports,
            hdrSupported,
            allowDolbyVision,
            codec,
            profile,
            maxLevel
        );

        profiles.push(
            Object.freeze({
                ...frameRates,
                maxBitDepth,
                maxLevel,
                maxResolution,
                minBitDepth,
                profile,
                ranges
            })
        );
    }

    if (profiles.length === 0) {
        return null;
    }

    return Object.freeze({
        codec,
        container,
        profiles: Object.freeze(profiles)
    });
}

/**
 * Probe each container using its own MIME type for all levels and profiles.
 * @param canDisplayType - CastReceiverContext.canDisplayType predicate.
 * @param rawCaps - Device display and HDR capability flags.
 * @param container - Container being probed.
 * @param codecs - Codecs in negotiation order for this container.
 * @returns Validated codecs in negotiation order.
 */
function probeContainer(
    canDisplayType: CanDisplayTypeFn,
    rawCaps: RawDeviceCapabilities,
    container: VideoContainer,
    codecs: readonly VideoCodec[]
): ProbedVideoCodec[] {
    const mimeType = `video/${container}`;
    const supports: ContainerProbe = (codec, width, height, fps) =>
        canDisplayType(mimeType, codec, width, height, fps);
    const result: ProbedVideoCodec[] = [];

    if (rawCaps.displaySupported) {
        for (const codec of codecs) {
            const entry = probeSingleVideoCodec(
                supports,
                container,
                codec,
                rawCaps.hdrSupported,
                rawCaps.dvSupported ?? rawCaps.hdrSupported
            );

            if (entry !== null) {
                result.push(entry);
            }
        }
    }

    return result;
}

/**
 * Check whether any probed video profile includes a Dolby Vision range.
 * @param videoCodecs - Probed video codecs.
 * @returns True when at least one profile advertises a DOVI range.
 */
function hasProbedDolbyVisionRange(
    videoCodecs: readonly ProbedVideoCodec[]
): boolean {
    return videoCodecs.some((entry) =>
        entry.profiles.some((profile) =>
            profile.ranges.some((range) => range.startsWith('DOVI'))
        )
    );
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
    const audio = probeAudioCapabilities(
        canDisplayType,
        Boolean(rawCaps.dolbyAtmosSupported)
    );
    const mp4 = probeContainer(
        canDisplayType,
        rawCaps,
        'mp4',
        MP4_VIDEO_CODEC_ORDER
    );
    const webm = probeContainer(
        canDisplayType,
        rawCaps,
        'webm',
        WEBM_VIDEO_CODEC_ORDER
    );
    const mp4VideoCodecs = Object.freeze(mp4.map((entry) => entry.codec));
    const webmVideoCodecs = Object.freeze(webm.map((entry) => entry.codec));
    // Keep VP9 DirectPlay-only (MP4/WebM): Jellyfin transcodes to the first advertised HLS codec,
    // and targeting VP9 in fMP4 HLS crashes FFmpeg (exit code 222) when HEVC is disabled.
    const hlsFmp4VideoCodecs = Object.freeze(
        mp4VideoCodecs.filter((codec) => codec !== 'vp9')
    );
    const hlsTsVideoCodecs = Object.freeze(
        mp4VideoCodecs.filter((codec) => codec === 'h264')
    );

    const frozenVideoCodecs = Object.freeze([...mp4, ...webm]);
    const dvSupported =
        rawCaps.dvSupported ?? hasProbedDolbyVisionRange(frozenVideoCodecs);

    return Object.freeze({
        ac3Supported: audio.ac3Supported,
        audioCodecs: audio.audioCodecs,
        castLiteOnly: Boolean(rawCaps.castLiteOnly),
        displaySupported: rawCaps.displaySupported,
        dpadInputSupported: Boolean(rawCaps.dpadInputSupported),
        dtsSupported: audio.dtsSupported,
        dvSupported,
        eac3Supported: audio.eac3Supported,
        hdrSupported: rawCaps.hdrSupported,
        hiResAudioSupported: Boolean(rawCaps.hiResAudioSupported),
        hlsFmp4AudioCodecs: audio.hlsFmp4AudioCodecs,
        hlsFmp4VideoCodecs,
        hlsTsAudioCodecs: audio.hlsTsAudioCodecs,
        hlsTsVideoCodecs,
        isGroup: Boolean(rawCaps.isGroup),
        maxDefaultBitrate: resolveDefaultMaxBitrate(
            rawCaps.displaySupported,
            frozenVideoCodecs
        ),
        mp4AudioCodecs: audio.mp4AudioCodecs,
        mp4VideoCodecs,
        sleepTimerOverlaySupported: Boolean(rawCaps.sleepTimerOverlaySupported),
        surroundSupported: audio.surroundSupported,
        touchInputSupported: Boolean(rawCaps.touchInputSupported),
        videoCodecs: frozenVideoCodecs,
        webmAudioCodecs: WEBM_AUDIO_CODECS,
        webmVideoCodecs
    });
}
