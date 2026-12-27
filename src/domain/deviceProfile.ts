import type {
    DeviceCapabilitiesSnapshot,
    ProbedVideoCodec,
    ProbedVideoProfile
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
 * Build video decoding CodecProfiles for a single ProbedVideoCodec entry.
 * @param entry - Probed video codec and its supported profiles.
 * @param maxFramerate - Device maximum framerate ceiling.
 * @returns Array of Video CodecProfile entries.
 */
function buildSingleVideoCodecProfiles(
    entry: ProbedVideoCodec,
    maxFramerate: number
): CodecProfile[] {
    const [first] = entry.profiles;

    if (first === undefined) {
        return [];
    }

    const profileNames = entry.profiles.map((p) => p.profile).join('|');
    const allUniform = entry.profiles.every((candidate) =>
        hasSameConstraints(first, candidate)
    );

    if (allUniform) {
        return [
            Object.freeze({
                Codec: entry.codec,
                Conditions: Object.freeze([
                    createCondition('IsAnamorphic', 'NotEquals', 'true'),
                    createCondition('VideoProfile', 'EqualsAny', profileNames),
                    ...buildConstraintConditions(first, maxFramerate)
                ]),
                Type: 'Video'
            })
        ];
    }

    const profiles: CodecProfile[] = [
        Object.freeze({
            Codec: entry.codec,
            Conditions: Object.freeze([
                createCondition('IsAnamorphic', 'NotEquals', 'true'),
                createCondition('VideoProfile', 'EqualsAny', profileNames)
            ]),
            Type: 'Video'
        })
    ];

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
                    buildConstraintConditions(videoProfile, maxFramerate)
                ),
                Type: 'Video'
            })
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
        profiles.push(
            ...buildSingleVideoCodecProfiles(entry, capabilities.maxFramerate)
        );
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
