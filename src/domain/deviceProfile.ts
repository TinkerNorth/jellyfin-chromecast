import type {
    DeviceCapabilitiesSnapshot,
    ProbedVideoCodec,
    ProbedVideoProfile,
    VideoCodec
} from '../cast/capabilityProbe';
import type {
    CodecProfile,
    DeviceProfile,
    DirectPlayProfile,
    ProfileCondition,
    ProfileConditionType,
    ProfileConditionValue,
    SubtitleProfile,
    TranscodingProfile,
    VideoRangeType
} from '../jellyfin/types';
import {
    EMPTY_CAPABILITY_OVERRIDES,
    type CapabilityOverrides
} from './recovery';

const SURROUND_AUDIO_CODECS = new Set(['ac3', 'dts', 'eac3']);

const SURROUND_MAX_AUDIO_CHANNELS: Readonly<Record<string, number>> =
    Object.freeze({
        aac: 6,
        ac3: 6,
        dts: 6,
        eac3: 8,
        flac: 8,
        opus: 8
    });

const SDR_ONLY_RANGES: readonly VideoRangeType[] = Object.freeze(['SDR']);
const DOVI_VIDEO_RANGES: ReadonlySet<VideoRangeType> = new Set<VideoRangeType>([
    'DOVI',
    'DOVIWithHDR10',
    'DOVIWithHLG',
    'DOVIWithSDR'
]);
const TEN_BIT_VIDEO_PROFILES = new Set([
    'high 10',
    'main 10',
    'profile 2',
    'profile 3'
]);
const MUSIC_TRANSCODE_MAX_BITRATE = 320_000;

const AUDIO_CONTAINERS: Readonly<Record<string, string>> = Object.freeze({
    aac: 'm4a',
    alac: 'm4a,mp4',
    mp3: 'mp3,mp4',
    opus: 'ogg,webm',
    vorbis: 'ogg,webm'
});

const NATIVE_SUBTITLE_PROFILES: readonly SubtitleProfile[] = Object.freeze([
    Object.freeze({ Format: 'vtt', Method: 'External' }),
    Object.freeze({ Format: 'vtt', Method: 'Hls' }),
    Object.freeze({ Format: 'ttml', Method: 'External' })
]);

const ALL_SUBTITLE_PROFILES: readonly SubtitleProfile[] = Object.freeze([
    ...NATIVE_SUBTITLE_PROFILES,
    Object.freeze({ Format: 'pgssub', Method: 'External' }),
    Object.freeze({ Format: 'ass', Method: 'External' }),
    Object.freeze({ Format: 'ssa', Method: 'External' })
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
 * Apply HEVC, AV1, Dolby Vision, and HDR/SDR 8-bit capability constraints to probed video codec entries.
 * On SDR-only outputs (no HDR or Dolby Vision), excludes 10-bit profiles (such as HEVC Main 10
 * and VP9 Profile 2/3) and caps advertised video bit depth to 8-bit so Jellyfin transcodes
 * 10-bit SDR encodes instead of stream-copying them into an 8-bit Cast display pipeline.
 * When Dolby Vision is disabled while HDR remains enabled, strips DOVI ranges while preserving HDR10/HLG.
 * @param videoCodecs - Probed video codecs and profiles.
 * @param overrides - Active capability overrides.
 * @param allowTenBit - True when HDR or Dolby Vision output is enabled on the display.
 * @param disableDolbyVision - True when Dolby Vision ranges must be excluded.
 * @returns Frozen effective ProbedVideoCodec list.
 */
function filterProbedVideoCodecs(
    videoCodecs: readonly ProbedVideoCodec[],
    overrides: CapabilityOverrides,
    allowTenBit: boolean,
    disableDolbyVision: boolean
): readonly ProbedVideoCodec[] {
    const allowedCodecs = videoCodecs.filter((entry) =>
        isVideoCodecAllowed(entry.codec, overrides)
    );

    if (allowTenBit && !disableDolbyVision) {
        return Object.freeze(allowedCodecs);
    }

    if (allowTenBit) {
        return Object.freeze(
            allowedCodecs.map((entry) =>
                Object.freeze({
                    codec: entry.codec,
                    profiles: Object.freeze(
                        entry.profiles.map((profile) => {
                            const filteredRanges = profile.ranges.filter(
                                (range) => !DOVI_VIDEO_RANGES.has(range)
                            );

                            return Object.freeze({
                                ...profile,
                                ranges:
                                    filteredRanges.length > 0
                                        ? Object.freeze(filteredRanges)
                                        : SDR_ONLY_RANGES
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
    const disableDolbyVision = Boolean(overrides.disableDolbyVision);
    const { disableHdr, disableSurround } = overrides;
    const effectiveDvSupported =
        !disableHdr && !disableDolbyVision && capabilities.dvSupported;
    const effectiveHdrSupported = !disableHdr && capabilities.hdrSupported;
    const allowTenBit = effectiveHdrSupported || effectiveDvSupported;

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
            disableDolbyVision
        ),
        webmAudioCodecs: capabilities.webmAudioCodecs,
        webmVideoCodecs: filterVideoCodecs(
            capabilities.webmVideoCodecs,
            overrides
        )
    });
}

/**
 * Resolve the maximum advertised channel count for an audio codec.
 * @param audioCodec - Audio codec name.
 * @param surroundEnabled - Whether multichannel surround output is enabled.
 * @returns Channel ceiling (2 for stereo, 6 or 8 for surround-capable codecs).
 */
function resolveMaxAudioChannels(
    audioCodec: string,
    surroundEnabled: boolean
): number {
    if (!surroundEnabled) {
        return 2;
    }

    return SURROUND_MAX_AUDIO_CHANNELS[audioCodec.toLowerCase()] ?? 2;
}

/**
 * Create a frozen Jellyfin ProfileCondition object.
 * @param Property - Condition property name.
 * @param Condition - Comparison operator.
 * @param Value - Target comparison value.
 * @returns Frozen ProfileCondition.
 */
function createCondition(
    Property: ProfileConditionValue,
    Condition: ProfileConditionType,
    Value: string
): ProfileCondition {
    return Object.freeze({
        Condition,
        IsRequired: false,
        Property,
        Value
    });
}

/**
 * Check whether two probed video profiles have identical decoding constraints.
 * @param first - Reference profile constraints.
 * @param other - Candidate profile constraints.
 * @returns True when level, bit depth, resolution, and video ranges all match.
 */
function hasSameConstraints(
    first: ProbedVideoProfile,
    other: ProbedVideoProfile
): boolean {
    return (
        first.maxLevel === other.maxLevel &&
        first.minBitDepth === other.minBitDepth &&
        first.maxBitDepth === other.maxBitDepth &&
        first.maxResolution.width === other.maxResolution.width &&
        first.maxResolution.height === other.maxResolution.height &&
        first.ranges.length === other.ranges.length &&
        first.ranges.every((range, idx) => range === other.ranges[idx])
    );
}

/**
 * Build the constraint conditions shared by merged and per-profile video entries.
 * @param profile - Probed video profile constraints.
 * @param maxFramerate - Device max framerate ceiling from capability probing.
 * @returns Array of ProfileCondition entries.
 */
function buildConstraintConditions(
    profile: ProbedVideoProfile,
    maxFramerate: number
): ProfileCondition[] {
    const conditions: ProfileCondition[] = [];

    if (profile.maxLevel > 0) {
        conditions.push(
            createCondition(
                'VideoLevel',
                'LessThanEqual',
                profile.maxLevel.toString()
            )
        );
    }

    conditions.push(
        createCondition(
            'VideoBitDepth',
            'GreaterThanEqual',
            profile.minBitDepth.toString()
        ),
        createCondition(
            'VideoBitDepth',
            'LessThanEqual',
            profile.maxBitDepth.toString()
        ),
        createCondition(
            'Width',
            'LessThanEqual',
            profile.maxResolution.width.toString()
        ),
        createCondition(
            'Height',
            'LessThanEqual',
            profile.maxResolution.height.toString()
        ),
        createCondition('VideoRangeType', 'EqualsAny', profile.ranges.join('|'))
    );

    if (maxFramerate > 0 && maxFramerate < 60) {
        conditions.push(
            createCondition(
                'VideoFramerate',
                'LessThanEqual',
                maxFramerate.toString()
            )
        );
    }

    return conditions;
}

/**
 * Build DirectPlayProfiles from probed Cast capabilities.
 * @param capabilities - Frozen DeviceCapabilitiesSnapshot.
 * @returns Frozen DirectPlayProfile list.
 */
function buildDirectPlayProfiles(
    capabilities: DeviceCapabilitiesSnapshot
): readonly DirectPlayProfile[] {
    const profiles: DirectPlayProfile[] = [];

    if (capabilities.displaySupported) {
        const webmAudio = capabilities.webmAudioCodecs.join(',');

        for (const codec of capabilities.webmVideoCodecs) {
            profiles.push(
                Object.freeze({
                    AudioCodec: webmAudio,
                    Container: 'webm',
                    Type: 'Video',
                    VideoCodec: codec
                })
            );
        }

        if (capabilities.mp4VideoCodecs.length > 0) {
            profiles.push(
                Object.freeze({
                    AudioCodec: capabilities.mp4AudioCodecs.join(','),
                    Container: 'mp4,m4v',
                    Type: 'Video',
                    VideoCodec: capabilities.mp4VideoCodecs.join(',')
                })
            );
        }
    }

    for (const audioCodec of capabilities.audioCodecs) {
        const container =
            AUDIO_CONTAINERS[audioCodec.toLowerCase()] ?? audioCodec;

        profiles.push(
            Object.freeze({
                AudioCodec: audioCodec,
                Container: container,
                Type: 'Audio'
            })
        );
    }

    return Object.freeze(profiles);
}

/**
 * Build CodecProfiles from probed Cast capabilities.
 * @param capabilities - Frozen DeviceCapabilitiesSnapshot.
 * @returns Frozen CodecProfile list.
 */
function buildCodecProfiles(
    capabilities: DeviceCapabilitiesSnapshot
): readonly CodecProfile[] {
    const flacMaxSampleRate = capabilities.hiResAudioSupported
        ? '96000'
        : '48000';
    const flacMaxBitDepth = capabilities.hiResAudioSupported ? '24' : '16';
    const profiles: CodecProfile[] = [
        Object.freeze({
            Codec: 'flac',
            Conditions: Object.freeze([
                createCondition(
                    'AudioSampleRate',
                    'LessThanEqual',
                    flacMaxSampleRate
                ),
                createCondition(
                    'AudioBitDepth',
                    'LessThanEqual',
                    flacMaxBitDepth
                )
            ]),
            Type: 'Audio'
        })
    ];

    for (const audioCodec of capabilities.audioCodecs) {
        const maxChannels = resolveMaxAudioChannels(
            audioCodec,
            capabilities.surroundSupported
        );
        const channelCondition = Object.freeze([
            createCondition(
                'AudioChannels',
                'LessThanEqual',
                maxChannels.toString()
            )
        ]);

        profiles.push(
            Object.freeze({
                Codec: audioCodec,
                Conditions: channelCondition,
                Type: 'Audio'
            })
        );

        if (capabilities.displaySupported) {
            profiles.push(
                Object.freeze({
                    Codec: audioCodec,
                    Conditions: channelCondition,
                    Type: 'VideoAudio'
                })
            );
        }
    }

    if (!capabilities.displaySupported) {
        return Object.freeze(profiles);
    }

    for (const entry of capabilities.videoCodecs) {
        const [first] = entry.profiles;

        if (!first) {
            continue;
        }

        const profileNames = entry.profiles.map((p) => p.profile).join('|');
        const allUniform = entry.profiles.every((candidate) =>
            hasSameConstraints(first, candidate)
        );

        if (allUniform) {
            profiles.push(
                Object.freeze({
                    Codec: entry.codec,
                    Conditions: Object.freeze([
                        createCondition('IsAnamorphic', 'NotEquals', 'true'),
                        createCondition(
                            'VideoProfile',
                            'EqualsAny',
                            profileNames
                        ),
                        ...buildConstraintConditions(
                            first,
                            capabilities.maxFramerate
                        )
                    ]),
                    Type: 'Video'
                })
            );
        } else {
            profiles.push(
                Object.freeze({
                    Codec: entry.codec,
                    Conditions: Object.freeze([
                        createCondition('IsAnamorphic', 'NotEquals', 'true'),
                        createCondition(
                            'VideoProfile',
                            'EqualsAny',
                            profileNames
                        )
                    ]),
                    Type: 'Video'
                })
            );

            for (const videoProfile of entry.profiles) {
                profiles.push(
                    Object.freeze({
                        ApplyConditions: Object.freeze([
                            createCondition(
                                'VideoProfile',
                                'Equals',
                                videoProfile.profile
                            )
                        ]),
                        Codec: entry.codec,
                        Conditions: Object.freeze(
                            buildConstraintConditions(
                                videoProfile,
                                capabilities.maxFramerate
                            )
                        ),
                        Type: 'Video'
                    })
                );
            }
        }
    }

    profiles.push(
        Object.freeze({
            Conditions: Object.freeze([
                createCondition('IsSecondaryAudio', 'Equals', 'false')
            ]),
            Type: 'VideoAudio'
        })
    );

    return Object.freeze(profiles);
}

/**
 * Build TranscodingProfiles with fMP4 HLS prioritized ahead of MPEG-TS HLS.
 * @param capabilities - Frozen DeviceCapabilitiesSnapshot.
 * @returns Frozen TranscodingProfile list.
 */
function buildTranscodingProfiles(
    capabilities: DeviceCapabilitiesSnapshot
): readonly TranscodingProfile[] {
    const profiles: TranscodingProfile[] = [
        Object.freeze({
            AudioCodec: capabilities.hlsTsAudioCodecs.join(','),
            BreakOnNonKeyFrames: false,
            Container: 'ts',
            Context: 'Streaming',
            MinSegments: 1,
            Protocol: 'hls',
            Type: 'Audio'
        }),
        ...capabilities.audioCodecs.map((audioCodec) =>
            Object.freeze({
                AudioCodec: audioCodec,
                Container: audioCodec,
                Context: 'Streaming' as const,
                Protocol: 'http' as const,
                Type: 'Audio' as const
            })
        )
    ];

    if (!capabilities.displaySupported) {
        return Object.freeze(profiles);
    }

    let hasHlsVideo = false;

    if (
        capabilities.hlsFmp4VideoCodecs.length > 0 &&
        capabilities.hlsFmp4AudioCodecs.length > 0
    ) {
        profiles.push(
            Object.freeze({
                AudioCodec: capabilities.hlsFmp4AudioCodecs.join(','),
                BreakOnNonKeyFrames: true,
                Container: 'mp4',
                Context: 'Streaming',
                CopyTimestamps: true,
                MinSegments: 1,
                Protocol: 'hls',
                Type: 'Video',
                VideoCodec: capabilities.hlsFmp4VideoCodecs.join(',')
            })
        );
        hasHlsVideo = true;
    }

    if (
        capabilities.hlsTsVideoCodecs.length > 0 &&
        capabilities.hlsTsAudioCodecs.length > 0
    ) {
        profiles.push(
            Object.freeze({
                AudioCodec: capabilities.hlsTsAudioCodecs.join(','),
                BreakOnNonKeyFrames: false,
                Container: 'ts',
                Context: 'Streaming',
                MinSegments: 1,
                Protocol: 'hls',
                Type: 'Video',
                VideoCodec: capabilities.hlsTsVideoCodecs.join(',')
            })
        );
        hasHlsVideo = true;
    }

    if (hasHlsVideo) {
        return Object.freeze(profiles);
    }

    if (
        capabilities.mp4AudioCodecs.length > 0 &&
        capabilities.mp4VideoCodecs.length > 0
    ) {
        profiles.push(
            Object.freeze({
                AudioCodec: capabilities.mp4AudioCodecs.join(','),
                Container: 'mp4',
                Context: 'Streaming',
                MinSegments: 1,
                Protocol: 'http',
                Type: 'Video',
                VideoCodec: capabilities.mp4VideoCodecs.join(',')
            })
        );
    }

    if (
        capabilities.webmAudioCodecs.length > 0 &&
        capabilities.webmVideoCodecs.length > 0
    ) {
        profiles.push(
            Object.freeze({
                AudioCodec: capabilities.webmAudioCodecs.join(','),
                Container: 'webm',
                Context: 'Streaming',
                Protocol: 'http',
                Type: 'Video',
                VideoCodec: capabilities.webmVideoCodecs.join(',')
            })
        );
    }

    return Object.freeze(profiles);
}

/**
 * Build SubtitleProfiles when the Cast device supports video display output.
 * @param capabilities - Frozen effective DeviceCapabilitiesSnapshot.
 * @param overrides - Active capability overrides controlling client subtitle formats.
 * @returns Frozen SubtitleProfile list.
 */
function buildSubtitleProfiles(
    capabilities: DeviceCapabilitiesSnapshot,
    overrides: CapabilityOverrides
): readonly SubtitleProfile[] {
    if (!capabilities.displaySupported) {
        return Object.freeze([]);
    }

    return overrides.disableClientSubtitles
        ? NATIVE_SUBTITLE_PROFILES
        : ALL_SUBTITLE_PROFILES;
}

/**
 * Purely construct a Jellyfin DeviceProfile from probed Cast capabilities, bitrate ceiling, and overrides.
 * @param capabilities - Frozen DeviceCapabilitiesSnapshot.
 * @param maxBitrate - Effective max streaming bitrate in bits per second.
 * @param overrides - Optional capability overrides for user preferences or error recovery.
 * @returns Frozen Jellyfin DeviceProfile.
 */
export function buildDeviceProfile(
    capabilities: DeviceCapabilitiesSnapshot,
    maxBitrate: number,
    overrides: CapabilityOverrides = EMPTY_CAPABILITY_OVERRIDES
): DeviceProfile {
    const effective = applyCapabilityOverrides(capabilities, overrides);

    return Object.freeze({
        CodecProfiles: buildCodecProfiles(effective),
        ContainerProfiles: Object.freeze([]),
        DirectPlayProfiles: buildDirectPlayProfiles(effective),
        MaxStaticBitrate: maxBitrate,
        MaxStreamingBitrate: maxBitrate,
        MusicStreamingTranscodingBitrate: Math.min(
            maxBitrate,
            MUSIC_TRANSCODE_MAX_BITRATE
        ),
        SubtitleProfiles: buildSubtitleProfiles(effective, overrides),
        TranscodingProfiles: buildTranscodingProfiles(effective)
    });
}
