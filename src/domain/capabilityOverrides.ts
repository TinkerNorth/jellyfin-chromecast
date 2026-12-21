import type {
    DeviceCapabilitiesSnapshot,
    MaxResolutionCap,
    ProbedVideoCodec,
    Resolution,
    VideoCodec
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
 * Filter a list of video codecs according to HEVC and AV1 override flags.
 * @param codecs - Source video codec list.
 * @param overrides - Active capability overrides.
 * @returns Filtered frozen video codec list.
 */
function filterVideoCodecs(
    codecs: readonly VideoCodec[],
    overrides: CapabilityOverrides
): readonly VideoCodec[] {
    return Object.freeze(
        codecs.filter((codec) => isVideoCodecAllowed(codec, overrides))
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
 * Apply HEVC, AV1, Dolby Vision, resolution cap, and HDR/SDR 8-bit constraints to probed video codec entries.
 * On SDR-only outputs (no HDR or Dolby Vision), excludes 10-bit profiles (such as HEVC Main 10
 * and VP9 Profile 2/3) and caps advertised video bit depth to 8-bit so Jellyfin transcodes
 * 10-bit SDR encodes instead of stream-copying them into an 8-bit Cast display pipeline.
 * When Dolby Vision is disabled while HDR remains enabled, strips DOVI ranges while preserving HDR10/HLG.
 * @param videoCodecs - Probed video codecs and profiles.
 * @param overrides - Active capability overrides.
 * @param allowTenBit - True when HDR or Dolby Vision output is enabled on the display.
 * @param disableDolbyVision - True when Dolby Vision ranges must be excluded.
 * @param resolutionCap - Optional maximum width/height ceiling.
 * @returns Frozen effective ProbedVideoCodec list.
 */
function filterProbedVideoCodecs(
    videoCodecs: readonly ProbedVideoCodec[],
    overrides: CapabilityOverrides,
    allowTenBit: boolean,
    disableDolbyVision: boolean,
    resolutionCap: Resolution | null
): readonly ProbedVideoCodec[] {
    const allowedCodecs = videoCodecs.filter((entry) =>
        isVideoCodecAllowed(entry.codec, overrides)
    );

    if (allowTenBit && !disableDolbyVision && resolutionCap === null) {
        return Object.freeze(allowedCodecs);
    }

    if (allowTenBit) {
        return Object.freeze(
            allowedCodecs.map((entry) =>
                Object.freeze({
                    codec: entry.codec,
                    profiles: Object.freeze(
                        entry.profiles.map((profile) => {
                            let ranges = profile.ranges;

                            if (disableDolbyVision) {
                                const filteredRanges = profile.ranges.filter(
                                    (range) => !DOVI_VIDEO_RANGES.has(range)
                                );

                                ranges =
                                    filteredRanges.length > 0
                                        ? Object.freeze(filteredRanges)
                                        : SDR_ONLY_RANGES;
                            }

                            return Object.freeze({
                                ...profile,
                                maxResolution: clampResolution(
                                    profile.maxResolution,
                                    resolutionCap
                                ),
                                ranges
                            });
                        })
                    )
                })
            )
        );
    }

    const sdrCodecs: ProbedVideoCodec[] = [];

    for (const entry of allowedCodecs) {
        const eightBitProfiles = entry.profiles
            .filter(
                (profile) =>
                    profile.minBitDepth <= 8 &&
                    !TEN_BIT_VIDEO_PROFILES.has(profile.profile.toLowerCase())
            )
            .map((profile) =>
                Object.freeze({
                    ...profile,
                    maxBitDepth: Math.min(profile.maxBitDepth, 8),
                    maxResolution: clampResolution(
                        profile.maxResolution,
                        resolutionCap
                    ),
                    ranges: SDR_ONLY_RANGES
                })
            );

        if (eightBitProfiles.length > 0) {
            sdrCodecs.push(
                Object.freeze({
                    codec: entry.codec,
                    profiles: Object.freeze(eightBitProfiles)
                })
            );
        }
    }

    return Object.freeze(sdrCodecs);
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
    const resolutionCap = resolveResolutionCap(overrides.maxResolutionCap);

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
            overrides
        ),
        hlsTsAudioCodecs: filterAudioCodecs(
            capabilities.hlsTsAudioCodecs,
            disableSurround
        ),
        hlsTsVideoCodecs: filterVideoCodecs(
            capabilities.hlsTsVideoCodecs,
            overrides
        ),
        isGroup: capabilities.isGroup,
        maxDefaultBitrate: capabilities.maxDefaultBitrate,
        maxFramerate: capabilities.maxFramerate,
        mp4AudioCodecs: filterAudioCodecs(
            capabilities.mp4AudioCodecs,
            disableSurround
        ),
        mp4VideoCodecs: filterVideoCodecs(
            capabilities.mp4VideoCodecs,
            overrides
        ),
        sleepTimerOverlaySupported: capabilities.sleepTimerOverlaySupported,
        surroundSupported: !disableSurround && capabilities.surroundSupported,
        touchInputSupported: capabilities.touchInputSupported,
        videoCodecs: filterProbedVideoCodecs(
            capabilities.videoCodecs,
            overrides,
            allowTenBit,
            disableDolbyVision,
            resolutionCap
        ),
        webmAudioCodecs: capabilities.webmAudioCodecs,
        webmVideoCodecs: filterVideoCodecs(
            capabilities.webmVideoCodecs,
            overrides
        )
    });
}
