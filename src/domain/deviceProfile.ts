import type {
    DeviceCapabilitiesSnapshot,
    ProbedVideoProfile
} from '../cast/capabilityProbe';
import type {
    CodecProfile,
    DeviceProfile,
    DirectPlayProfile,
    ProfileCondition,
    ProfileConditionType,
    ProfileConditionValue,
    SubtitleProfile,
    TranscodingProfile
} from '../jellyfin/types';

const DOLBY_OR_MULTICHANNEL_AUDIO = new Set(['ac3', 'eac3', 'opus']);

const AUDIO_CONTAINERS: Readonly<Record<string, string>> = {
    aac: 'm4a',
    mp3: 'mp3,mp4',
    opus: 'ogg,webm',
    vorbis: 'ogg,webm'
};

/**
 * Create a frozen Jellyfin ProfileCondition object.
 * @param Property - Condition property name.
 * @param Condition - Comparison operator.
 * @param Value - Target comparison value.
 * @param IsRequired - Whether unknown values should be rejected.
 * @returns Frozen ProfileCondition.
 */
function createCondition(
    Property: ProfileConditionValue,
    Condition: ProfileConditionType,
    Value: string,
    IsRequired = false
): ProfileCondition {
    return Object.freeze({
        Condition,
        IsRequired,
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
 * @returns Array of ProfileCondition entries.
 */
function buildConstraintConditions(
    profile: ProbedVideoProfile
): ProfileCondition[] {
    return [
        createCondition(
            'VideoLevel',
            'LessThanEqual',
            profile.maxLevel.toString()
        ),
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
    ];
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
    const profiles: CodecProfile[] = [
        Object.freeze({
            Codec: 'flac',
            Conditions: Object.freeze([
                createCondition('AudioSampleRate', 'LessThanEqual', '96000'),
                createCondition('AudioBitDepth', 'LessThanEqual', '24')
            ]),
            Type: 'Audio'
        })
    ];

    const stereoCondition = Object.freeze([
        createCondition('AudioChannels', 'LessThanEqual', '2')
    ]);

    for (const audioCodec of capabilities.audioCodecs) {
        if (DOLBY_OR_MULTICHANNEL_AUDIO.has(audioCodec)) {
            continue;
        }

        profiles.push(
            Object.freeze({
                Codec: audioCodec,
                Conditions: stereoCondition,
                Type: 'Audio'
            })
        );

        if (capabilities.displaySupported) {
            profiles.push(
                Object.freeze({
                    Codec: audioCodec,
                    Conditions: stereoCondition,
                    Type: 'VideoAudio'
                })
            );
        }
    }

    if (!capabilities.displaySupported) {
        return Object.freeze(profiles);
    }

    for (const entry of capabilities.videoCodecs) {
        if (entry.profiles.length === 0) {
            continue;
        }

        const profileNames = entry.profiles.map((p) => p.profile).join('|');
        const first = entry.profiles[0];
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
                        ...buildConstraintConditions(first)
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
                            buildConstraintConditions(videoProfile)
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
                BreakOnNonKeyFrames: false,
                Container: 'mp4',
                Context: 'Streaming',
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
 * @param capabilities - Frozen DeviceCapabilitiesSnapshot.
 * @returns Frozen SubtitleProfile list.
 */
function buildSubtitleProfiles(
    capabilities: DeviceCapabilitiesSnapshot
): readonly SubtitleProfile[] {
    if (!capabilities.displaySupported) {
        return Object.freeze([]);
    }

    return Object.freeze([
        Object.freeze({ Format: 'vtt', Method: 'External' }),
        Object.freeze({ Format: 'vtt', Method: 'Hls' })
    ]);
}

/**
 * Purely construct a Jellyfin DeviceProfile from probed Cast capabilities and bitrate ceiling.
 * @param capabilities - Frozen DeviceCapabilitiesSnapshot.
 * @param maxBitrate - Effective max streaming bitrate in bits per second.
 * @returns Frozen Jellyfin DeviceProfile.
 */
export function buildDeviceProfile(
    capabilities: DeviceCapabilitiesSnapshot,
    maxBitrate: number
): DeviceProfile {
    return Object.freeze({
        CodecProfiles: buildCodecProfiles(capabilities),
        ContainerProfiles: Object.freeze([]),
        DirectPlayProfiles: buildDirectPlayProfiles(capabilities),
        MaxStaticBitrate: maxBitrate,
        MaxStreamingBitrate: maxBitrate,
        MusicStreamingTranscodingBitrate: Math.min(maxBitrate, 192_000),
        SubtitleProfiles: buildSubtitleProfiles(capabilities),
        TranscodingProfiles: buildTranscodingProfiles(capabilities)
    });
}
