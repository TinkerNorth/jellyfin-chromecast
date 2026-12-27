import type {
    DeviceCapabilitiesSnapshot,
    ProbedVideoCodec,
    ProbedVideoProfile,
    VideoResolutionTier
} from './capabilities';
import { applyCapabilityOverrides } from './capabilityOverrides';
import type {
    CodecProfile,
    DeviceProfile,
    DirectPlayProfile,
    ProfileCondition,
    ProfileConditionType,
    ProfileConditionValue,
    SubtitleProfile,
    TranscodingProfile
} from './jellyfinTypes';
import {
    EMPTY_CAPABILITY_OVERRIDES,
    type CapabilityOverrides
} from './recovery';

export type { MaxResolutionCap } from './capabilities';
export { applyCapabilityOverrides } from './capabilityOverrides';
export type { CapabilityOverrides } from './recovery';

const SURROUND_MAX_AUDIO_CHANNELS: ReadonlyMap<string, number> = new Map([
    ['aac', 6],
    ['ac3', 6],
    ['dts', 6],
    ['eac3', 8],
    ['flac', 8],
    ['opus', 8]
]);

const MUSIC_TRANSCODE_MAX_BITRATE = 320_000;

const AUDIO_CONTAINERS: ReadonlyMap<string, string> = new Map([
    ['aac', 'm4a'],
    ['alac', 'm4a,mp4'],
    ['mp3', 'mp3,mp4'],
    ['opus', 'ogg,webm'],
    ['vorbis', 'ogg,webm']
]);

const HLS_ONLY_SUBTITLE_PROFILES: readonly SubtitleProfile[] = Object.freeze([
    Object.freeze({ Format: 'vtt', Method: 'Hls' })
]);

const NATIVE_SUBTITLE_PROFILES: readonly SubtitleProfile[] = Object.freeze([
    Object.freeze({ Format: 'vtt', Method: 'External' }),
    Object.freeze({ Format: 'vtt', Method: 'Hls' })
]);

const PGS_SUBTITLE_PROFILE: SubtitleProfile = Object.freeze({
    Format: 'pgssub',
    Method: 'External'
});

const ASS_SUBTITLE_PROFILES: readonly SubtitleProfile[] = Object.freeze([
    Object.freeze({ Format: 'ass', Method: 'External' }),
    Object.freeze({ Format: 'ssa', Method: 'External' })
]);

const ALL_SUBTITLE_PROFILES: readonly SubtitleProfile[] = Object.freeze([
    ...NATIVE_SUBTITLE_PROFILES,
    PGS_SUBTITLE_PROFILE,
    ...ASS_SUBTITLE_PROFILES
]);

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

    return SURROUND_MAX_AUDIO_CHANNELS.get(audioCodec.toLowerCase()) ?? 2;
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
 * Compare the frame rate and dimensions of two resolution tiers.
 * @param first - Reference tier, when supported.
 * @param other - Candidate tier, when supported.
 * @returns True if both tiers are absent or have identical limits.
 */
function hasSameTier(
    first: VideoResolutionTier | undefined,
    other: VideoResolutionTier | undefined
): boolean {
    return (
        first?.maxFramerate === other?.maxFramerate &&
        first?.maxResolution.width === other?.maxResolution.width &&
        first?.maxResolution.height === other?.maxResolution.height
    );
}

/**
 * Check whether two probed video profiles have identical decoding constraints.
 * @param first - Reference profile constraints.
 * @param other - Candidate profile constraints.
 * @returns True when level, bit depth, resolution tiers, rates and ranges match.
 */
function hasSameConstraints(
    first: ProbedVideoProfile,
    other: ProbedVideoProfile
): boolean {
    return (
        hasSameTier(first, other) &&
        hasSameTier(first.fasterTier, other.fasterTier) &&
        first.maxLevel === other.maxLevel &&
        first.minBitDepth === other.minBitDepth &&
        first.maxBitDepth === other.maxBitDepth &&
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
        createCondition(
            'VideoRangeType',
            'EqualsAny',
            profile.ranges.join('|')
        ),
        createCondition(
            'VideoFramerate',
            'LessThanEqual',
            (
                profile.fasterTier?.maxFramerate ?? profile.maxFramerate
            ).toString()
        )
    );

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
            AUDIO_CONTAINERS.get(audioCodec.toLowerCase()) ?? audioCodec;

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
 * Build audio and VideoAudio channel/quality CodecProfiles from probed Cast capabilities.
 * Only emits FLAC sample-rate/bit-depth constraints when `'flac'` is supported in `capabilities.audioCodecs`.
 * @param capabilities - Frozen DeviceCapabilitiesSnapshot.
 * @returns Mutable list of audio CodecProfile entries.
 */
function buildAudioCodecProfiles(
    capabilities: DeviceCapabilitiesSnapshot
): CodecProfile[] {
    const profiles: CodecProfile[] = [];
    const hasFlac = capabilities.audioCodecs.some(
        (codec) => codec.toLowerCase() === 'flac'
    );

    if (hasFlac) {
        const flacMaxSampleRate = capabilities.hiResAudioSupported
            ? '96000'
            : '48000';
        const flacMaxBitDepth = capabilities.hiResAudioSupported ? '24' : '16';

        profiles.push(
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
        );
    }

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

    return profiles;
}

/**
 * Above either dimension of the faster tier, constrain playback to the peak
 * resolution's rate. Jellyfin ANDs ApplyConditions, so each axis needs a rule.
 * @param codec - Video codec identifier.
 * @param profile - Effective profile after user and recovery overrides.
 * @param selectors - Optional profile-name selector when limits differ.
 * @returns Conditional frame rate rules for the larger tier.
 */
function buildTierRules(
    codec: string,
    profile: ProbedVideoProfile,
    selectors: readonly ProfileCondition[] = []
): CodecProfile[] {
    const tier = profile.fasterTier;

    if (tier === undefined) {
        return [];
    }

    const conditions = Object.freeze([
        createCondition(
            'VideoFramerate',
            'LessThanEqual',
            profile.maxFramerate.toString()
        )
    ]);
    const axes = [
        ['Width', 'width'],
        ['Height', 'height']
    ] as const;

    return axes
        .filter(
            ([, axis]) => profile.maxResolution[axis] > tier.maxResolution[axis]
        )
        .map(([property, axis]) =>
            Object.freeze({
                ApplyConditions: Object.freeze([
                    ...selectors,
                    createCondition(
                        property,
                        'GreaterThanEqual',
                        (tier.maxResolution[axis] + 1).toString()
                    )
                ]),
                Codec: codec,
                Conditions: conditions,
                Type: 'Video' as const
            })
        );
}

/**
 * Build video decoding CodecProfiles for a single ProbedVideoCodec entry.
 * @param entry - Probed video codec and its supported profiles.
 * @returns Array of Video CodecProfile entries.
 */
function buildSingleVideoCodecProfiles(
    entry: ProbedVideoCodec
): CodecProfile[] {
    const [first] = entry.profiles;
    const profileNames = entry.profiles.map((p) => p.profile).join('|');
    const allUniform =
        first !== undefined &&
        entry.profiles.every((candidate) =>
            hasSameConstraints(first, candidate)
        );
    const profiles: CodecProfile[] = [
        Object.freeze({
            Codec: entry.codec,
            Conditions: Object.freeze([
                createCondition('IsAnamorphic', 'NotEquals', 'true'),
                createCondition('VideoProfile', 'EqualsAny', profileNames),
                ...(allUniform ? buildConstraintConditions(first) : [])
            ]),
            Type: 'Video'
        })
    ];

    if (allUniform) {
        profiles.push(...buildTierRules(entry.codec, first));

        return profiles;
    }

    for (const videoProfile of entry.profiles) {
        const selectors = Object.freeze([
            createCondition('VideoProfile', 'Equals', videoProfile.profile)
        ]);

        profiles.push(
            Object.freeze({
                ApplyConditions: selectors,
                Codec: entry.codec,
                Conditions: Object.freeze(
                    buildConstraintConditions(videoProfile)
                ),
                Type: 'Video'
            }),
            ...buildTierRules(entry.codec, videoProfile, selectors)
        );
    }

    return profiles;
}

/**
 * Build CodecProfiles from probed Cast capabilities.
 * @param capabilities - Frozen DeviceCapabilitiesSnapshot.
 * @returns Frozen CodecProfile list.
 */
function buildCodecProfiles(
    capabilities: DeviceCapabilitiesSnapshot
): readonly CodecProfile[] {
    const profiles = buildAudioCodecProfiles(capabilities);

    if (!capabilities.displaySupported) {
        return Object.freeze(profiles);
    }

    for (const entry of capabilities.videoCodecs) {
        const rules = buildSingleVideoCodecProfiles(entry);
        const multipleContainers = capabilities.videoCodecs.some(
            (other) =>
                other.codec === entry.codec &&
                other.container !== entry.container
        );

        if (multipleContainers) {
            const container = entry.container === 'mp4' ? 'mp4,m4v' : 'webm';

            profiles.push(
                ...rules.map((rule) =>
                    Object.freeze({ ...rule, Container: container })
                )
            );
        } else {
            profiles.push(...rules);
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
 * Prefer fMP4 HLS, then MPEG-TS HLS, then HTTP progressive fallbacks.
 * Jellyfin applies the tightest dimensions across all video codecs in one
 * transcoding profile. Keep each fMP4 codec separate so H.264 cannot cap 4K HEVC.
 * @param capabilities - Frozen DeviceCapabilitiesSnapshot.
 * @param channelLimit - Optional stereo MaxAudioChannels spread object.
 * @returns Video TranscodingProfile entries.
 */
function buildVideoTranscodingProfiles(
    capabilities: DeviceCapabilitiesSnapshot,
    channelLimit: Readonly<{ MaxAudioChannels?: string }>
): TranscodingProfile[] {
    const profiles: TranscodingProfile[] = [];
    // Keep VP9 DirectPlay-only even if a caller constructs a snapshot with vp9 in hlsFmp4VideoCodecs.
    const hlsFmp4VideoCodecs = capabilities.hlsFmp4VideoCodecs.filter(
        (codec) => codec !== 'vp9'
    );

    if (capabilities.hlsFmp4AudioCodecs.length > 0) {
        const audioCodec = capabilities.hlsFmp4AudioCodecs.join(',');

        for (const videoCodec of hlsFmp4VideoCodecs) {
            profiles.push(
                Object.freeze({
                    ...channelLimit,
                    AudioCodec: audioCodec,
                    BreakOnNonKeyFrames: true,
                    Container: 'mp4',
                    Context: 'Streaming',
                    CopyTimestamps: true,
                    MinSegments: 1,
                    Protocol: 'hls',
                    Type: 'Video',
                    VideoCodec: videoCodec
                })
            );
        }
    }

    if (
        capabilities.hlsTsVideoCodecs.length > 0 &&
        capabilities.hlsTsAudioCodecs.length > 0
    ) {
        profiles.push(
            Object.freeze({
                ...channelLimit,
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
    }

    if (profiles.length > 0) {
        return profiles;
    }

    if (
        capabilities.mp4AudioCodecs.length > 0 &&
        capabilities.mp4VideoCodecs.length > 0
    ) {
        profiles.push(
            Object.freeze({
                ...channelLimit,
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
                ...channelLimit,
                AudioCodec: capabilities.webmAudioCodecs.join(','),
                Container: 'webm',
                Context: 'Streaming',
                Protocol: 'http',
                Type: 'Video',
                VideoCodec: capabilities.webmVideoCodecs.join(',')
            })
        );
    }

    return profiles;
}

/**
 * Build TranscodingProfiles with fMP4 HLS prioritized ahead of MPEG-TS HLS.
 * @param capabilities - Frozen DeviceCapabilitiesSnapshot.
 * @returns Frozen TranscodingProfile list.
 */
function buildTranscodingProfiles(
    capabilities: DeviceCapabilitiesSnapshot
): readonly TranscodingProfile[] {
    const channelLimit = capabilities.surroundSupported
        ? {}
        : { MaxAudioChannels: '2' };
    const profiles: TranscodingProfile[] = [
        Object.freeze({
            ...channelLimit,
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
                ...channelLimit,
                AudioCodec: audioCodec,
                Container: audioCodec,
                Context: 'Streaming' as const,
                Protocol: 'http' as const,
                Type: 'Audio' as const
            })
        )
    ];

    if (capabilities.displaySupported) {
        profiles.push(
            ...buildVideoTranscodingProfiles(capabilities, channelLimit)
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

    if (overrides.disableClientSubtitles) {
        return HLS_ONLY_SUBTITLE_PROFILES;
    }

    const includePgs = overrides.disablePgsSubtitles !== true;
    const includeAss = overrides.disableAssSubtitles !== true;

    if (!includePgs && !includeAss) {
        return NATIVE_SUBTITLE_PROFILES;
    }

    if (includePgs && includeAss) {
        return ALL_SUBTITLE_PROFILES;
    }

    return Object.freeze([
        ...NATIVE_SUBTITLE_PROFILES,
        ...(includePgs ? [PGS_SUBTITLE_PROFILE] : []),
        ...(includeAss ? ASS_SUBTITLE_PROFILES : [])
    ]);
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
