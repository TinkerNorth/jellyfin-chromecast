import type {
    DeviceCapabilitiesSnapshot,
    MaxResolutionCap,
    ProbedVideoCodec,
    ProbedVideoProfile,
    Resolution,
    VideoCodec,
    VideoContainer
} from './capabilities';
import type { VideoRangeType } from './jellyfinTypes';
import type { CapabilityOverrides } from './recovery';

const SURROUND_AUDIO_CODECS: ReadonlySet<string> = new Set([
    'ac3',
    'dts',
    'eac3',
    'truehd'
]);

const RESOLUTION_CAPS: Readonly<Record<'1080p' | '4k', Resolution>> =
    Object.freeze({
        '4k': Object.freeze({ height: 2160, width: 3840 }),
        '1080p': Object.freeze({ height: 1080, width: 1920 })
    });

const SDR_ONLY_RANGES: readonly VideoRangeType[] = Object.freeze(['SDR']);
const DOVI_VIDEO_RANGES: ReadonlySet<VideoRangeType> = new Set<VideoRangeType>([
    'DOVI',
    'DOVIWithHDR10',
    'DOVIWithHLG',
    'DOVIWithSDR'
]);
const TEN_BIT_VIDEO_PROFILES: ReadonlySet<string> = new Set([
    'high 10',
    'main 10',
    'profile 2',
    'profile 3'
]);

/**
 * Filter surround codecs out of an audio codec list when surround output is disabled.
 * @param codecs - Source audio codec list.
 * @param disableSurround - Whether surround codecs are suppressed.
 * @returns Original or filtered frozen audio codec list.
 */
function filterAudioCodecs(
    codecs: readonly string[],
    disableSurround: boolean
): readonly string[] {
    if (!disableSurround) {
        return codecs;
    }

    return Object.freeze(
        codecs.filter(
            (codec) => !SURROUND_AUDIO_CODECS.has(codec.toLowerCase())
        )
    );
}

/**
 * Check whether a video codec remains permitted under active capability overrides.
 * @param codec - Video codec identifier.
 * @param overrides - Active capability overrides.
 * @returns True when the codec may be advertised.
 */
function isVideoCodecAllowed(
    codec: VideoCodec,
    overrides: CapabilityOverrides
): boolean {
    if (overrides.disableHevc && codec === 'hevc') {
        return false;
    }

    if (overrides.disableAv1 && codec === 'av1') {
        return false;
    }

    return true;
}

/**
 * Keep transport offers backed by a usable profile for the same container.
 * @param codecs - Codecs in protocol preference order.
 * @param container - Container carrying these codecs.
 * @param evidence - Effective codecs after profile, range and preference filtering.
 * @returns Supported video codecs in the original order.
 */
function filterVideoCodecs(
    codecs: readonly VideoCodec[],
    container: VideoContainer,
    evidence: readonly ProbedVideoCodec[]
): readonly VideoCodec[] {
    return Object.freeze(
        codecs.filter((codec) =>
            evidence.some(
                (entry) =>
                    entry.container === container && entry.codec === codec
            )
        )
    );
}

/**
 * Resolve an optional maxResolutionCap preference into a concrete pixel ceiling.
 * @param cap - Optional resolution cap ('1080p', '4k', or 'auto').
 * @returns Frozen pixel ceiling or null when uncapped ('auto' or omitted).
 */
function resolveResolutionCap(
    cap: MaxResolutionCap | undefined
): Resolution | null {
    if (cap === '1080p' || cap === '4k') {
        return RESOLUTION_CAPS[cap];
    }

    return null;
}

/**
 * Clamp a probed video resolution against an optional pixel ceiling.
 * @param resolution - Base probed maximum resolution.
 * @param cap - Optional resolution cap.
 * @returns Original or clamped frozen Resolution.
 */
function clampResolution(
    resolution: Resolution,
    cap: Resolution | null
): Resolution {
    if (cap === null) {
        return resolution;
    }

    return Object.freeze({
        height: Math.min(resolution.height, cap.height),
        width: Math.min(resolution.width, cap.width)
    });
}

/**
 * Select the fastest validated tier that covers the effective output size.
 * @param profile - Probed codec profile, including faster lower resolution tiers.
 * @param resolutionCap - User-selected pixel ceiling.
 * @param allowTenBit - True when HDR or Dolby Vision output is enabled.
 * @param disableDolbyVision - True when Dolby Vision ranges must be excluded.
 * @returns Frozen profile with matching dimensions, rate, bit depth and ranges.
 */
function constrainProfile(
    profile: ProbedVideoProfile,
    resolutionCap: Resolution | null,
    allowTenBit: boolean,
    disableDolbyVision: boolean
): ProbedVideoProfile {
    const maxResolution = clampResolution(profile.maxResolution, resolutionCap);
    const { fasterTier, ...base } = profile;
    const useFasterTier =
        fasterTier !== undefined &&
        maxResolution.width <= fasterTier.maxResolution.width &&
        maxResolution.height <= fasterTier.maxResolution.height;
    let ranges = allowTenBit ? profile.ranges : SDR_ONLY_RANGES;

    if (disableDolbyVision) {
        ranges = Object.freeze(
            ranges.filter((range) => !DOVI_VIDEO_RANGES.has(range))
        );
    }

    return Object.freeze({
        ...(useFasterTier ? base : profile),
        maxBitDepth: allowTenBit
            ? profile.maxBitDepth
            : Math.min(profile.maxBitDepth, 8),
        maxFramerate: useFasterTier
            ? fasterTier.maxFramerate
            : profile.maxFramerate,
        maxResolution,
        ranges: ranges.length > 0 ? ranges : SDR_ONLY_RANGES
    });
}

/**
 * Filter decoding evidence before deriving the direct play and transcode lists.
 * @param videoCodecs - Probed container and codec profiles.
 * @param overrides - Active capability overrides.
 * @param allowTenBit - Whether the output can accept HDR or Dolby Vision.
 * @param disableDolbyVision - Whether Dolby Vision ranges must be excluded.
 * @param resolutionCap - Optional maximum width/height ceiling.
 * @returns Frozen effective profiles with positive dimensions and rates.
 */
function filterProbedVideoCodecs(
    videoCodecs: readonly ProbedVideoCodec[],
    overrides: CapabilityOverrides,
    allowTenBit: boolean,
    disableDolbyVision: boolean,
    resolutionCap: Resolution | null
): readonly ProbedVideoCodec[] {
    const result: ProbedVideoCodec[] = [];

    for (const entry of videoCodecs) {
        if (!isVideoCodecAllowed(entry.codec, overrides)) {
            continue;
        }

        const profiles = entry.profiles
            .filter(
                (profile) =>
                    profile.maxResolution.width > 0 &&
                    profile.maxResolution.height > 0 &&
                    profile.maxFramerate > 0 &&
                    (allowTenBit ||
                        (profile.minBitDepth <= 8 &&
                            !TEN_BIT_VIDEO_PROFILES.has(
                                profile.profile.toLowerCase()
                            )))
            )
            .map((profile) =>
                constrainProfile(
                    profile,
                    resolutionCap,
                    allowTenBit,
                    disableDolbyVision
                )
            );

        if (profiles.length > 0) {
            result.push(
                Object.freeze({
                    ...entry,
                    profiles: Object.freeze(profiles)
                })
            );
        }
    }

    return Object.freeze(result);
}

/**
 * Purely derive an effective DeviceCapabilitiesSnapshot by applying capability overrides.
 * @param capabilities - Base probed Cast capabilities.
 * @param overrides - Active user/recovery capability overrides.
 * @returns Frozen effective DeviceCapabilitiesSnapshot.
 */
export function applyCapabilityOverrides(
    capabilities: DeviceCapabilitiesSnapshot,
    overrides: CapabilityOverrides
): DeviceCapabilitiesSnapshot {
    const disableDolbyVision = overrides.disableDolbyVision === true;
    const { disableHdr } = overrides;
    const disableSurround =
        overrides.disableSurround || overrides.forceStereoDownmix === true;
    const effectiveDvSupported =
        !disableHdr && !disableDolbyVision && capabilities.dvSupported;
    const effectiveHdrSupported = !disableHdr && capabilities.hdrSupported;
    const allowTenBit = effectiveHdrSupported || effectiveDvSupported;
    const videoCodecs = filterProbedVideoCodecs(
        capabilities.videoCodecs,
        overrides,
        allowTenBit,
        disableDolbyVision,
        resolveResolutionCap(overrides.maxResolutionCap)
    );

    return Object.freeze({
        ac3Supported: !disableSurround && capabilities.ac3Supported,
        audioCodecs: filterAudioCodecs(
            capabilities.audioCodecs,
            disableSurround
        ),
        castLiteOnly: capabilities.castLiteOnly,
        displaySupported: capabilities.displaySupported,
        dpadInputSupported: capabilities.dpadInputSupported,
        dtsSupported: !disableSurround && capabilities.dtsSupported,
        dvSupported: effectiveDvSupported,
        eac3Supported: !disableSurround && capabilities.eac3Supported,
        hdrSupported: effectiveHdrSupported,
        hiResAudioSupported: capabilities.hiResAudioSupported,
        hlsFmp4AudioCodecs: filterAudioCodecs(
            capabilities.hlsFmp4AudioCodecs,
            disableSurround
        ),
        hlsFmp4VideoCodecs: filterVideoCodecs(
            capabilities.hlsFmp4VideoCodecs,
            'mp4',
            videoCodecs
        ),
        hlsTsAudioCodecs: filterAudioCodecs(
            capabilities.hlsTsAudioCodecs,
            disableSurround
        ),
        hlsTsVideoCodecs: filterVideoCodecs(
            capabilities.hlsTsVideoCodecs,
            'mp4',
            videoCodecs
        ),
        isGroup: capabilities.isGroup,
        maxDefaultBitrate: capabilities.maxDefaultBitrate,
        mp4AudioCodecs: filterAudioCodecs(
            capabilities.mp4AudioCodecs,
            disableSurround
        ),
        mp4VideoCodecs: filterVideoCodecs(
            capabilities.mp4VideoCodecs,
            'mp4',
            videoCodecs
        ),
        sleepTimerOverlaySupported: capabilities.sleepTimerOverlaySupported,
        surroundSupported: !disableSurround && capabilities.surroundSupported,
        touchInputSupported: capabilities.touchInputSupported,
        videoCodecs,
        webmAudioCodecs: capabilities.webmAudioCodecs,
        webmVideoCodecs: filterVideoCodecs(
            capabilities.webmVideoCodecs,
            'webm',
            videoCodecs
        )
    });
}
