import { describe, expect, test } from 'vitest';
import type { JellyfinItem, MediaSourceInfo } from '../jellyfinTypes';
import {
    formatTranscodeReasonSummary,
    parseTranscodeReasons,
    parseTranscodingQuery,
    resolveDeliveredStream,
    resolveHdrRangeLabel
} from '../deliveredStream';
import {
    buildMediaBadges,
    buildMusicViewModel,
    buildPlaybackStats
} from '../formatting';
import { createEmptySession, patchPlaybackSession } from '../reporting';

const MOVIE: JellyfinItem = {
    Id: 'grinch-1',
    MediaType: 'Video',
    Name: 'The Grinch',
    RunTimeTicks: 51_491_200_000,
    Type: 'Movie'
};

const AUDIO_ITEM: JellyfinItem = {
    Album: 'Discovery',
    AlbumArtist: 'Daft Punk',
    Artists: ['Daft Punk'],
    Id: 'trk-flac',
    MediaType: 'Audio',
    Name: 'Aerodynamic',
    RunTimeTicks: 2_120_000_000,
    Type: 'Audio'
};

const GRINCH_SOURCE_STREAMS = [
    {
        BitDepth: 10,
        BitRate: 60_524_721,
        Codec: 'hevc',
        Height: 2160,
        Index: 0,
        Type: 'Video',
        VideoRange: 'HDR',
        VideoRangeType: 'HDR10' as const,
        Width: 3840
    },
    {
        BitDepth: 24,
        BitRate: 4_288_624,
        Channels: 8,
        Codec: 'truehd',
        Index: 1,
        SampleRate: 48_000,
        Type: 'Audio'
    },
    {
        Codec: 'pgssub',
        DeliveryMethod: 'Encode' as const,
        DisplayTitle: 'English (PGS)',
        Index: 3,
        Language: 'eng',
        Type: 'Subtitle'
    }
];

describe('parseTranscodingQuery and resolveHdrRangeLabel', () => {
    test('parses empty, malformed, relative, and full Jellyfin TranscodingUrl query strings cleanly', () => {
        const empty = parseTranscodingQuery(null);

        expect(empty.hasQuery).toBe(false);
        expect(empty.videoCodecs).toStrictEqual([]);
        expect(empty.audioCodecs).toStrictEqual([]);
        expect(empty.transcodeReasons).toStrictEqual([]);
        expect(parseTranscodingQuery('/videos/1/main.m3u8')).toBe(empty);

        const blankOnly = parseTranscodingQuery(
            '/videos/1/main.m3u8?=&EmptyVal=&MaxWidth=0&MaxHeight=abc&AudioCodec=,%20,'
        );

        expect(blankOnly.hasQuery).toBe(true);
        expect(blankOnly.maxWidth).toBeNull();
        expect(blankOnly.maxHeight).toBeNull();
        expect(blankOnly.audioCodecs).toStrictEqual([]);

        const parsed = parseTranscodingQuery(
            '/videos/id/main.m3u8?VideoCodec=hevc,h264&AudioCodec=aac|opus&VideoBitrate=35711376&AudioBitrate=4288624&Width=1920&Height=1080&SegmentContainer=mp4&hevc-rangetype=SDR&aac-audiochannels=2&TranscodeReasons=AudioCodecNotSupported,ContainerBitrateExceedsLimit'
        );

        expect(parsed.hasQuery).toBe(true);
        expect(parsed.videoCodecs).toStrictEqual(['hevc', 'h264']);
        expect(parsed.audioCodecs).toStrictEqual(['aac', 'opus']);
        expect(parsed.videoBitrate).toBe(35_711_376);
        expect(parsed.audioBitrate).toBe(4_288_624);
        expect(parsed.maxWidth).toBe(1920);
        expect(parsed.maxHeight).toBe(1080);
        expect(parsed.segmentContainer).toBe('mp4');
        expect(parsed.transcodeReasons).toStrictEqual([
            'AudioCodecNotSupported',
            'ContainerBitrateExceedsLimit'
        ]);
        expect(parsed.params.get('hevc-rangetype')).toBe('SDR');
        expect(parsed.params.get('aac-audiochannels')).toBe('2');

        expect(resolveHdrRangeLabel({ VideoRangeType: 'DOVI' })).toBe(
            'Dolby Vision'
        );
        expect(resolveHdrRangeLabel({ VideoRangeType: 'HDR10Plus' })).toBe(
            'HDR10+'
        );
        expect(resolveHdrRangeLabel({ VideoRangeType: 'HDR10' })).toBe('HDR10');
        expect(resolveHdrRangeLabel({ VideoRangeType: 'HLG' })).toBe('HLG');
        expect(resolveHdrRangeLabel({ VideoRangeType: 'SDR' })).toBe('SDR');
        expect(resolveHdrRangeLabel({ VideoRange: 'HDR' })).toBe('HDR10');
        expect(resolveHdrRangeLabel({})).toBe('SDR');
    });
});

describe('resolveDeliveredStream, 3-layer stats, badges, and transcoded music', () => {
    test('accurately resolves a live 4K HDR10 TrueHD MKV transcoded to 4K SDR HEVC + 2.0 AAC on an SDR stereo Cast device', () => {
        expect(resolveDeliveredStream(createEmptySession())).toBeNull();

        const mediaSource: MediaSourceInfo = {
            Bitrate: 65_426_973,
            Container: 'mkv',
            MediaStreams: GRINCH_SOURCE_STREAMS,
            TranscodingContainer: 'mp4',
            TranscodingSubProtocol: 'hls',
            TranscodingUrl:
                '/videos/grinch-1/main.m3u8?VideoCodec=hevc,h264&AudioCodec=aac,opus,flac&VideoBitrate=35711376&AudioBitrate=4288624&MaxWidth=3840&MaxHeight=2160&SegmentContainer=mp4&hevc-rangetype=SDR&aac-audiochannels=2&TranscodeReasons=AudioCodecNotSupported,ContainerBitrateExceedsLimit'
        };
        const session = patchPlaybackSession(createEmptySession(), {
            audioStreamIndex: 1,
            item: MOVIE,
            itemId: 'grinch-1',
            mediaSource,
            outputCapabilities: Object.freeze({
                displaySupported: true,
                dvSupported: false,
                hdrSupported: false,
                surroundSupported: false
            }),
            playMethod: 'Transcode',
            playSessionId: 'ps-grinch'
        });

        const delivered = resolveDeliveredStream(session);

        expect(delivered).toMatchObject({
            audioBitrateBps: 4_288_624,
            audioChannels: 2,
            audioCodec: 'aac',
            container: 'mp4',
            hasTranscodingQuery: true,
            hdrLabel: 'SDR',
            height: 2160,
            isAudioTranscoded: true,
            isHdrDelivered: false,
            isToneMapped: true,
            isVideoTranscoded: true,
            sourceAudioChannels: 8,
            sourceAudioCodec: 'truehd',
            sourceBitrateBps: 65_426_973,
            sourceContainer: 'mkv',
            sourceHdrLabel: 'HDR10',
            sourceHeight: 2160,
            sourceVideoCodec: 'hevc',
            sourceWidth: 3840,
            totalBitrateBps: 40_000_000,
            videoCodec: 'hevc',
            width: 3840
        });

        expect(buildMediaBadges(session)).toStrictEqual([
            '4K',
            'HDR10 → SDR',
            'HEVC',
            '7.1 TrueHD → 2.0 AAC',
            'Transcode'
        ]);

        const stats = buildPlaybackStats(session, {
            decodedFrames: 2400,
            droppedFrames: 0,
            estimatedBandwidthBps: 35_900_000,
            height: 2160,
            stallsDetected: 0,
            streamBandwidthBps: 35_967_376,
            width: 3840
        });

        expect(stats).toStrictEqual({
            audioCodec: 'TrueHD 7.1 → AAC 2.0',
            bitrateMbps: '65.4 → 40.0 Mbps',
            container: 'MKV → MP4',
            droppedFrames: '0 / 2400',
            hdrRange: 'HDR10 → SDR (Tone-mapped)',
            liveBitrateMbps: '35.9 Mbps',
            playMethod: 'Transcode (Audio codec, Bitrate limit)',
            playSessionId: 'ps-grinch',
            resolution: '3840×2160',
            stalls: '0',
            subtitle: 'Off',
            tvOutput: '3840×2160 • SDR • Stereo 2.0',
            videoCodec: 'HEVC'
        });
    });

    test('distinguishes HLS video copy + audio transcode from full re-encode and formats Dolby Vision base-layer fallback', () => {
        const videoCopySource: MediaSourceInfo = {
            Bitrate: 65_426_973,
            Container: 'mkv',
            MediaStreams: GRINCH_SOURCE_STREAMS,
            TranscodingUrl:
                '/videos/grinch-1/main.m3u8?VideoCodec=hevc,h264&AudioCodec=aac,opus,flac&VideoBitrate=95711376&AudioBitrate=4288624&MaxWidth=3840&MaxHeight=2160&SegmentContainer=mp4&hevc-rangetype=SDR,HDR10,HDR10Plus,HLG&aac-audiochannels=2&TranscodeReasons=ContainerNotSupported,AudioCodecNotSupported'
        };
        const videoCopySession = patchPlaybackSession(createEmptySession(), {
            audioStreamIndex: 1,
            item: MOVIE,
            itemId: 'grinch-1',
            mediaSource: videoCopySource,
            outputCapabilities: Object.freeze({
                displaySupported: true,
                dvSupported: false,
                hdrSupported: true,
                surroundSupported: false
            }),
            playMethod: 'Transcode',
            playSessionId: 'ps-copy'
        });

        expect(resolveDeliveredStream(videoCopySession)).toMatchObject({
            audioChannels: 2,
            audioCodec: 'aac',
            container: 'mp4',
            hdrLabel: 'HDR10',
            isAudioTranscoded: true,
            isHdrDelivered: true,
            isToneMapped: false,
            isVideoTranscoded: false,
            totalBitrateBps: 64_813_345,
            videoCodec: 'hevc'
        });
        expect(buildMediaBadges(videoCopySession)).toStrictEqual([
            '4K',
            'HDR10',
            'HEVC',
            '7.1 TrueHD → 2.0 AAC',
            'Transcode'
        ]);
        expect(buildPlaybackStats(videoCopySession)).toMatchObject({
            audioCodec: 'TrueHD 7.1 → AAC 2.0',
            bitrateMbps: '65.4 → 64.8 Mbps',
            container: 'MKV → MP4',
            hdrRange: 'HDR10',
            playMethod: 'Transcode (Container, Audio codec)',
            tvOutput: 'HDR • Stereo 2.0',
            videoCodec: 'HEVC (Copy)'
        });

        const doviToHdr10Session = patchPlaybackSession(createEmptySession(), {
            item: MOVIE,
            itemId: 'dv-1',
            mediaSource: {
                Container: 'mkv',
                MediaStreams: [
                    {
                        Codec: 'h265',
                        Height: 2160,
                        Index: 0,
                        Type: 'Video',
                        VideoRangeType: 'DOVIWithHDR10',
                        Width: 3840
                    },
                    {
                        Channels: 8,
                        Codec: 'truehd',
                        Index: 1,
                        Type: 'Audio'
                    }
                ],
                TranscodingContainer: 'mp4',
                TranscodingUrl:
                    '/videos/dv-1/main.m3u8?VideoCodec=hevc&AudioCodec=eac3&hevc-rangetype=SDR,HDR10&eac3-audiochannels=6'
            },
            outputCapabilities: Object.freeze({
                displaySupported: true,
                dvSupported: true,
                hdrSupported: true,
                surroundSupported: true
            }),
            playMethod: 'Transcode'
        });

        expect(buildMediaBadges(doviToHdr10Session)).toStrictEqual([
            '4K',
            'Dolby Vision → HDR10',
            'HEVC',
            '7.1 TrueHD → 5.1 E-AC-3',
            'Transcode'
        ]);
        expect(buildPlaybackStats(doviToHdr10Session)).toMatchObject({
            hdrRange: 'Dolby Vision → HDR10',
            tvOutput: 'Dolby Vision / HDR • Surround',
            videoCodec: 'HEVC'
        });

        const doviToHlgSession = patchPlaybackSession(createEmptySession(), {
            item: MOVIE,
            itemId: 'dv-hlg',
            mediaSource: {
                MediaStreams: [
                    {
                        Codec: 'hevc',
                        Height: 2160,
                        Index: 0,
                        Type: 'Video',
                        VideoRangeType: 'DOVIWithHLG',
                        Width: 3840
                    }
                ],
                TranscodingUrl:
                    '/videos/dv-hlg/main.m3u8?VideoCodec=hevc&hevc-rangetype=SDR,HLG'
            },
            outputCapabilities: Object.freeze({
                displaySupported: true,
                dvSupported: true,
                hdrSupported: false,
                surroundSupported: true
            }),
            playMethod: 'Transcode'
        });

        expect(buildPlaybackStats(doviToHlgSession)).toMatchObject({
            hdrRange: 'Dolby Vision → HLG',
            tvOutput: 'Dolby Vision • Surround'
        });
    });

    test('handles downscaling, codec switches, burned-in subtitles, fallback HDR rules, mono/channel caps, and music transcodes', () => {
        const downscaledSession = patchPlaybackSession(createEmptySession(), {
            audioStreamIndex: 1,
            item: MOVIE,
            itemId: 'downscale-1',
            mediaSource: {
                Bitrate: 60_000_000,
                Container: 'mkv',
                MediaStreams: [
                    {
                        Codec: 'hevc',
                        Height: 1600,
                        Index: 0,
                        Type: 'Video',
                        VideoRange: 'HDR',
                        Width: 3840
                    },
                    {
                        Channels: 1,
                        Codec: 'dts',
                        Index: 1,
                        Type: 'Audio'
                    },
                    {
                        DeliveryMethod: 'Encode',
                        DisplayTitle: 'English',
                        Index: 3,
                        Type: 'Subtitle'
                    }
                ],
                TranscodingContainer: 'mp4',
                TranscodingUrl:
                    '/videos/ds/main.m3u8?VideoCodec=avc&AudioCodec=aac&VideoBitrate=10000000&AudioBitrate=192000&MaxWidth=1920&MaxHeight=1080&TranscodingMaxAudioChannels=2&TranscodeReasons=CustomReason,VideoRangeTypeNotSupported'
            },
            playMethod: 'Transcode',
            subtitleStreamIndex: 3
        });

        expect(resolveDeliveredStream(downscaledSession)).toMatchObject({
            audioBitrateBps: 192_000,
            audioChannels: 1,
            audioCodec: 'aac',
            hdrLabel: 'SDR',
            height: 800,
            isToneMapped: true,
            isVideoTranscoded: true,
            totalBitrateBps: 10_192_000,
            videoCodec: 'avc',
            width: 1920
        });
        expect(buildMediaBadges(downscaledSession)).toStrictEqual([
            '4K → 1080p',
            'HDR10 → SDR',
            'HEVC → H.264',
            '1.0 DTS → 1.0 AAC',
            'Transcode'
        ]);
        expect(buildPlaybackStats(downscaledSession)).toMatchObject({
            bitrateMbps: '60.0 → 10.2 Mbps',
            hdrRange: 'HDR10 → SDR (Tone-mapped)',
            playMethod: 'Transcode (CustomReason, HDR range)',
            resolution: '3840×1600 → 1920×800',
            subtitle: 'English (Burn-in)',
            videoCodec: 'HEVC → H.264'
        });

        const heightCappedSession = patchPlaybackSession(createEmptySession(), {
            item: MOVIE,
            itemId: 'hcap',
            mediaSource: {
                MediaStreams: [
                    {
                        Codec: 'hevc',
                        Height: 2160,
                        Type: 'Video',
                        VideoRange: 'HDR',
                        Width: 3840
                    }
                ],
                TranscodingUrl:
                    '/videos/hcap/main.m3u8?VideoCodec=h264&MaxHeight=720'
            },
            playMethod: 'Transcode'
        });

        expect(resolveDeliveredStream(heightCappedSession)).toMatchObject({
            hdrLabel: 'SDR',
            height: 720,
            isToneMapped: true,
            width: 1280
        });

        const genericHdrAllowlist = patchPlaybackSession(createEmptySession(), {
            item: MOVIE,
            itemId: 'hdr-gen',
            mediaSource: {
                MediaStreams: [
                    {
                        Codec: 'hevc',
                        Type: 'Video',
                        VideoRange: 'HDR'
                    }
                ],
                TranscodingUrl:
                    '/videos/hdr-gen/main.m3u8?VideoCodec=hevc&hevc-rangetype=SDR,HDR10&MaxWidth=1920&MaxHeight=1080&TranscodeReasons=VideoBitrateNotSupported'
            },
            playMethod: 'Transcode'
        });

        expect(resolveDeliveredStream(genericHdrAllowlist)).toMatchObject({
            hdrLabel: 'HDR10',
            height: 1080,
            isToneMapped: false,
            width: 1920
        });

        const genericHdrSdrOnly = patchPlaybackSession(createEmptySession(), {
            item: MOVIE,
            itemId: 'hdr-sdr',
            mediaSource: {
                MediaStreams: [
                    {
                        Codec: 'hevc',
                        Type: 'Video',
                        VideoRange: 'HDR'
                    }
                ],
                TranscodingUrl:
                    '/videos/hdr-sdr/main.m3u8?VideoCodec=hevc&hevc-rangetype=SDR'
            },
            playMethod: 'Transcode'
        });

        expect(resolveDeliveredStream(genericHdrSdrOnly)?.isToneMapped).toBe(
            true
        );

        const capDisabledHdrNoRangeParam = patchPlaybackSession(
            createEmptySession(),
            {
                item: MOVIE,
                itemId: 'cap-sdr',
                mediaSource: {
                    MediaStreams: [
                        {
                            Codec: 'hevc',
                            Type: 'Video',
                            VideoRangeType: 'HDR10'
                        },
                        {
                            Channels: 6,
                            Codec: 'aac',
                            Type: 'Audio'
                        }
                    ],
                    TranscodingUrl:
                        '/videos/cap-sdr/main.m3u8?VideoCodec=hevc&TranscodeReasons=ContainerBitrateExceedsLimit,AudioChannelsNotSupported'
                },
                outputCapabilities: Object.freeze({
                    displaySupported: true,
                    dvSupported: false,
                    hdrSupported: false,
                    surroundSupported: false
                }),
                playMethod: 'Transcode'
            }
        );

        expect(
            resolveDeliveredStream(capDisabledHdrNoRangeParam)
        ).toMatchObject({
            audioChannels: 2,
            audioCodec: 'aac',
            hdrLabel: 'SDR',
            isToneMapped: true
        });

        const videoCodecMissingSession = patchPlaybackSession(
            createEmptySession(),
            {
                item: MOVIE,
                itemId: 'v-nocodec',
                mediaSource: {
                    MediaStreams: [
                        {
                            BitRate: 50_000_000,
                            Type: 'Video',
                            VideoRangeType: 'HDR10'
                        }
                    ],
                    TranscodingUrl:
                        '/videos/vn/main.m3u8?VideoBitrate=20000000&AudioCodec=aac&AudioChannels=2&AudioBitrate=256000'
                },
                playMethod: 'Transcode'
            }
        );

        expect(resolveDeliveredStream(videoCodecMissingSession)).toMatchObject({
            audioBitrateBps: 256_000,
            audioChannels: 2,
            audioCodec: 'aac',
            hdrLabel: 'HDR10',
            isAudioTranscoded: true,
            isVideoTranscoded: true,
            totalBitrateBps: 20_256_000,
            videoCodec: null
        });

        const burnInOnlySession = patchPlaybackSession(createEmptySession(), {
            item: MOVIE,
            itemId: 'burn-in',
            mediaSource: {
                MediaStreams: [
                    { Codec: 'hevc', Type: 'Video', VideoRangeType: 'HDR10' },
                    { DeliveryMethod: 'Encode', Index: 2, Type: 'Subtitle' }
                ]
            },
            outputCapabilities: Object.freeze({
                displaySupported: true,
                dvSupported: false,
                hdrSupported: true,
                surroundSupported: true
            }),
            playMethod: 'Transcode',
            subtitleStreamIndex: 2
        });

        expect(resolveDeliveredStream(burnInOnlySession)).toMatchObject({
            hdrLabel: 'HDR10',
            isToneMapped: false,
            isVideoTranscoded: true
        });

        const audioChannelExceedsCapSession = patchPlaybackSession(
            createEmptySession(),
            {
                item: MOVIE,
                itemId: 'ch-cap',
                mediaSource: {
                    MediaStreams: [
                        { Codec: 'h264', Type: 'Video' },
                        { Channels: 6, Codec: 'aac', Type: 'Audio' }
                    ],
                    TranscodingUrl:
                        '/videos/ch/main.m3u8?VideoCodec=h264&AudioCodec=aac&aac-audiochannels=2&AudioBitrate=512000'
                },
                playMethod: 'Transcode'
            }
        );

        expect(
            resolveDeliveredStream(audioChannelExceedsCapSession)
        ).toMatchObject({
            audioBitrateBps: 512_000,
            audioChannels: 2,
            audioCodec: 'aac',
            isAudioTranscoded: true,
            isVideoTranscoded: false
        });

        const losslessAudioTranscodeWithVideo = patchPlaybackSession(
            createEmptySession(),
            {
                item: MOVIE,
                itemId: 'flac-vid',
                mediaSource: {
                    MediaStreams: [
                        { Codec: 'h264', Type: 'Video' },
                        { Channels: 6, Codec: 'truehd', Type: 'Audio' }
                    ],
                    TranscodingUrl:
                        '/videos/fv/main.m3u8?VideoCodec=h264&AudioCodec=flac&AudioBitrate=1500000'
                },
                playMethod: 'Transcode'
            }
        );

        expect(
            resolveDeliveredStream(losslessAudioTranscodeWithVideo)
                ?.audioBitrateBps
        ).toBe(1_500_000);

        const flacTranscodedToAacMusic = patchPlaybackSession(
            createEmptySession(),
            {
                audioStreamIndex: 0,
                item: AUDIO_ITEM,
                itemId: 'trk-flac',
                mediaSource: {
                    Bitrate: 3_100_000,
                    Container: 'flac',
                    MediaStreams: [
                        {
                            BitDepth: 24,
                            Channels: 2,
                            Codec: 'flac',
                            Index: 0,
                            SampleRate: 96_000,
                            Type: 'Audio'
                        }
                    ],
                    TranscodingContainer: 'ts',
                    TranscodingUrl:
                        '/audio/trk-flac/main.m3u8?AudioCodec=aac&AudioBitrate=320000'
                },
                outputCapabilities: Object.freeze({
                    displaySupported: false,
                    dvSupported: false,
                    hdrSupported: false,
                    surroundSupported: false
                }),
                playMethod: 'Transcode',
                runtimeTicks: 2_120_000_000
            }
        );

        expect(
            buildMusicViewModel(
                flacTranscodedToAacMusic,
                20,
                [],
                'https://jellyfin.example'
            )?.audioBadge
        ).toBe('FLAC · 24-bit / 96 kHz → AAC · 320 kbps');
        expect(buildPlaybackStats(flacTranscodedToAacMusic)).toMatchObject({
            audioCodec: 'FLAC 2.0 → AAC 2.0',
            bitrateMbps: '3.1 → 0.3 Mbps',
            container: 'FLAC → TS',
            tvOutput: 'Audio Only • Stereo 2.0'
        });

        const containerOnlyMusicTranscode = patchPlaybackSession(
            createEmptySession(),
            {
                item: AUDIO_ITEM,
                itemId: 'trk-cont',
                mediaSource: {
                    Container: 'wav',
                    MediaStreams: [{ Index: 0, Type: 'Audio' }],
                    TranscodingContainer: 'mp3'
                },
                playMethod: 'Transcode'
            }
        );

        expect(
            buildMusicViewModel(
                containerOnlyMusicTranscode,
                0,
                [],
                'https://jellyfin.example'
            )?.audioBadge
        ).toBe('WAV → MP3');

        const emptyTargetMusicTranscode = patchPlaybackSession(
            createEmptySession(),
            {
                item: AUDIO_ITEM,
                itemId: 'trk-empty-target',
                mediaSource: {
                    MediaStreams: [{ Index: 0, Type: 'Audio' }],
                    TranscodingUrl:
                        '/audio/t/main.m3u8?TranscodeReasons=AudioCodecNotSupported'
                },
                playMethod: 'Transcode'
            }
        );

        expect(
            buildMusicViewModel(
                emptyTargetMusicTranscode,
                0,
                [],
                'https://jellyfin.example'
            )?.audioBadge
        ).toBe('');

        const audioOnlyUndefinedContainer = patchPlaybackSession(
            createEmptySession(),
            {
                item: AUDIO_ITEM,
                itemId: 'trk-no-src-cont',
                mediaSource: {
                    MediaStreams: [{ Codec: 'flac', Index: 0, Type: 'Audio' }],
                    TranscodingContainer: 'mp3'
                },
                playMethod: 'Transcode'
            }
        );

        expect(
            resolveDeliveredStream(audioOnlyUndefinedContainer)
        ).toMatchObject({
            audioCodec: 'mp3',
            isAudioTranscoded: true
        });

        const lossyNoChannelsVideoTx = patchPlaybackSession(
            createEmptySession(),
            {
                item: MOVIE,
                itemId: 'lossy-noch',
                mediaSource: {
                    MediaStreams: [
                        { Codec: 'hevc', Type: 'Video' },
                        { Codec: 'truehd', Type: 'Audio' }
                    ],
                    TranscodingUrl:
                        '/videos/ln/main.m3u8?VideoCodec=h264&AudioCodec=aac&VideoBitrate=8000000&AudioBitrate=512000'
                },
                playMethod: 'Transcode'
            }
        );

        expect(resolveDeliveredStream(lossyNoChannelsVideoTx)).toMatchObject({
            audioBitrateBps: 512_000,
            audioChannels: null,
            totalBitrateBps: 8_512_000
        });

        const videoOnlyBitrateNoAudio = patchPlaybackSession(
            createEmptySession(),
            {
                item: MOVIE,
                itemId: 'vid-no-aud-br',
                mediaSource: {
                    MediaStreams: [
                        { BitRate: 12_000_000, Codec: 'hevc', Type: 'Video' }
                    ],
                    TranscodingUrl:
                        '/videos/vnb/main.m3u8?VideoCodec=h264&VideoBitrate=6000000'
                },
                playMethod: 'Transcode'
            }
        );

        expect(
            resolveDeliveredStream(videoOnlyBitrateNoAudio)?.totalBitrateBps
        ).toBe(6_000_000);

        const videoCopyNoAudioBitrate = patchPlaybackSession(
            createEmptySession(),
            {
                item: MOVIE,
                itemId: 'copy-no-aud-br',
                mediaSource: {
                    MediaStreams: [
                        { BitRate: 12_000_000, Codec: 'h264', Type: 'Video' }
                    ],
                    TranscodingUrl:
                        '/videos/cnb/main.m3u8?VideoCodec=h264&TranscodeReasons=ContainerNotSupported'
                },
                playMethod: 'Transcode'
            }
        );

        expect(
            resolveDeliveredStream(videoCopyNoAudioBitrate)?.totalBitrateBps
        ).toBe(12_000_000);

        const directPlayFlacWithStaleVideoTelemetry = patchPlaybackSession(
            createEmptySession(),
            {
                audioStreamIndex: 0,
                item: AUDIO_ITEM,
                itemId: 'trk-flac-direct',
                mediaSource: {
                    Bitrate: 3_120_000,
                    Container: 'flac',
                    MediaStreams: [
                        {
                            BitDepth: 24,
                            BitRate: 3_120_000,
                            Channels: 2,
                            Codec: 'flac',
                            Index: 0,
                            SampleRate: 96_000,
                            Type: 'Audio'
                        }
                    ]
                },
                playMethod: 'DirectPlay'
            }
        );
        const staleVideoTelemetry = {
            decodedFrames: 1200,
            droppedFrames: 0,
            estimatedBandwidthBps: 40_000_000,
            height: 2160,
            stallsDetected: 0,
            streamBandwidthBps: 3_120_000,
            width: 3840
        };

        expect(
            resolveDeliveredStream(
                directPlayFlacWithStaleVideoTelemetry,
                staleVideoTelemetry
            )
        ).toMatchObject({
            audioChannels: 2,
            audioCodec: 'flac',
            height: null,
            width: null
        });
        expect(
            buildMediaBadges(
                directPlayFlacWithStaleVideoTelemetry,
                staleVideoTelemetry
            )
        ).toStrictEqual(['2.0 FLAC', 'Direct Play']);

        const tenBitSdrTranscodedToEightBit = patchPlaybackSession(
            createEmptySession(),
            {
                audioStreamIndex: 1,
                item: MOVIE,
                itemId: 'friends-sdr10',
                mediaSource: {
                    Bitrate: 22_151_324,
                    Container: 'mkv',
                    MediaStreams: [
                        {
                            BitDepth: 10,
                            BitRate: 21_512_649,
                            Codec: 'hevc',
                            Height: 2160,
                            Index: 0,
                            Type: 'Video',
                            VideoRangeType: 'SDR',
                            Width: 3840
                        },
                        {
                            BitRate: 640_000,
                            Channels: 6,
                            Codec: 'eac3',
                            Index: 1,
                            Type: 'Audio'
                        }
                    ],
                    TranscodingContainer: 'mp4',
                    TranscodingUrl:
                        '/videos/friends/master.m3u8?VideoCodec=hevc,h264&AudioCodec=aac&VideoBitrate=39360000&AudioBitrate=640000&MaxWidth=3840&MaxHeight=2160&SegmentContainer=mp4&hevc-profile=main&hevc-videobitdepth=8&hevc-rangetype=SDR&aac-audiochannels=2&TranscodeReasons=ContainerNotSupported,AudioCodecNotSupported,VideoProfileNotSupported,VideoBitDepthNotSupported'
                },
                outputCapabilities: Object.freeze({
                    displaySupported: true,
                    dvSupported: false,
                    hdrSupported: false,
                    surroundSupported: false
                }),
                playMethod: 'Transcode',
                playSessionId: 'ps-friends'
            }
        );

        expect(
            resolveDeliveredStream(tenBitSdrTranscodedToEightBit)
        ).toMatchObject({
            audioChannels: 2,
            audioCodec: 'aac',
            hdrLabel: 'SDR',
            isAudioTranscoded: true,
            isToneMapped: false,
            isVideoTranscoded: true,
            videoCodec: 'hevc'
        });
        expect(buildPlaybackStats(tenBitSdrTranscodedToEightBit)).toMatchObject(
            {
                playMethod:
                    'Transcode (Container, Audio codec, Video profile, Bit depth)',
                videoCodec: 'HEVC'
            }
        );
    });

    test('preserves sourceContainer on DirectPlay/DirectStream and trusts explicit Jellyfin AudioBitrate without artificial capping', () => {
        const directPlayWebmWithTranscodingContainer = patchPlaybackSession(
            createEmptySession(),
            {
                item: MOVIE,
                itemId: 'dp-webm',
                mediaSource: {
                    Bitrate: 12_000_000,
                    Container: 'webm',
                    MediaStreams: [
                        {
                            Codec: 'vp9',
                            Height: 2160,
                            Index: 0,
                            Type: 'Video',
                            Width: 3840
                        },
                        {
                            BitRate: 256_000,
                            Channels: 2,
                            Codec: 'opus',
                            Index: 1,
                            Type: 'Audio'
                        }
                    ],
                    TranscodingContainer: 'mp4'
                },
                playMethod: 'DirectPlay'
            }
        );

        expect(
            resolveDeliveredStream(directPlayWebmWithTranscodingContainer)
        ).toMatchObject({
            container: 'webm',
            sourceContainer: 'webm'
        });

        const directStreamMkv = patchPlaybackSession(createEmptySession(), {
            item: MOVIE,
            itemId: 'ds-mkv',
            mediaSource: {
                Container: 'mkv',
                MediaStreams: [{ Codec: 'h264', Index: 0, Type: 'Video' }],
                TranscodingContainer: 'ts'
            },
            playMethod: 'DirectStream'
        });

        expect(resolveDeliveredStream(directStreamMkv)).toMatchObject({
            container: 'mkv',
            sourceContainer: 'mkv'
        });

        const highBitrateLossyAudio = patchPlaybackSession(
            createEmptySession(),
            {
                item: MOVIE,
                itemId: 'eac3-640',
                mediaSource: {
                    Container: 'mkv',
                    MediaStreams: [
                        {
                            BitRate: 15_000_000,
                            Codec: 'hevc',
                            Index: 0,
                            Type: 'Video'
                        },
                        {
                            Channels: 6,
                            Codec: 'dts',
                            Index: 1,
                            Type: 'Audio'
                        }
                    ],
                    TranscodingContainer: 'mp4',
                    TranscodingUrl:
                        '/videos/eac3-640/main.m3u8?VideoCodec=hevc&AudioCodec=eac3&AudioBitrate=640000&eac3-audiochannels=6&TranscodeReasons=AudioCodecNotSupported'
                },
                playMethod: 'Transcode'
            }
        );

        expect(resolveDeliveredStream(highBitrateLossyAudio)).toMatchObject({
            audioBitrateBps: 640_000,
            audioChannels: 6,
            audioCodec: 'eac3',
            totalBitrateBps: 15_640_000
        });

        const hdrVideoCopyWithoutRangeParam = patchPlaybackSession(
            createEmptySession(),
            {
                item: MOVIE,
                itemId: 'hdr-copy-no-range',
                mediaSource: {
                    Container: 'mkv',
                    MediaStreams: [
                        {
                            Codec: 'hevc',
                            Index: 0,
                            Type: 'Video',
                            VideoRangeType: 'HDR10'
                        }
                    ],
                    TranscodingUrl:
                        '/videos/hdr-copy/main.m3u8?VideoCodec=hevc&TranscodeReasons=ContainerNotSupported'
                },
                playMethod: 'Transcode'
            }
        );

        expect(
            resolveDeliveredStream(hdrVideoCopyWithoutRangeParam)
        ).toMatchObject({
            hdrLabel: 'HDR10',
            isToneMapped: false,
            isVideoTranscoded: false
        });

        const missingStreamsSession = patchPlaybackSession(
            createEmptySession(),
            {
                item: MOVIE,
                itemId: 'no-streams',
                mediaSource: {
                    Container: 'mp4'
                },
                playMethod: 'DirectPlay'
            }
        );

        expect(resolveDeliveredStream(missingStreamsSession)).toMatchObject({
            audioCodec: null,
            container: 'mp4',
            hdrLabel: 'N/A',
            videoCodec: null
        });
    });

    test('parses deduplicated TranscodeReasons and formats localized plain-English transcode reason summaries', () => {
        expect(parseTranscodeReasons(null)).toStrictEqual([]);
        expect(parseTranscodeReasons(undefined)).toStrictEqual([]);
        expect(parseTranscodeReasons('/videos/1/main.m3u8')).toStrictEqual([]);
        expect(
            parseTranscodeReasons('/videos/1/main.m3u8?VideoCodec=hevc')
        ).toStrictEqual([]);
        expect(
            parseTranscodeReasons(
                '/videos/1/main.m3u8?TranscodeReasons=VideoCodecNotSupported'
            )
        ).toStrictEqual(['VideoCodecNotSupported']);

        const deduped = parseTranscodeReasons(
            '/videos/1/main.m3u8?TranscodeReasons= ContainerNotSupported , AudioCodecNotSupported , , audiocodecnotsupported , VideoBitrateNotSupported '
        );

        expect(Object.isFrozen(deduped)).toBe(true);
        expect(deduped).toStrictEqual([
            'ContainerNotSupported',
            'AudioCodecNotSupported',
            'VideoBitrateNotSupported'
        ]);

        // DirectPlay or missing PlayMethod returns null
        expect(
            formatTranscodeReasonSummary({
                playMethod: 'DirectPlay',
                transcodeReasons: ['AudioCodecNotSupported']
            })
        ).toBeNull();
        expect(
            formatTranscodeReasonSummary({
                playMethod: null,
                transcodeReasons: ['AudioCodecNotSupported']
            })
        ).toBeNull();
        expect(
            formatTranscodeReasonSummary({
                playMethod: undefined,
                transcodeReasons: ['AudioCodecNotSupported']
            })
        ).toBeNull();

        // Empty or unrecognized reasons return null
        expect(
            formatTranscodeReasonSummary(
                {
                    playMethod: 'Transcode',
                    transcodeReasons: [],
                    transcodingUrl: null
                },
                'en'
            )
        ).toBeNull();
        expect(
            formatTranscodeReasonSummary(
                {
                    playMethod: 'Transcode',
                    transcodeReasons: ['   ', 'CustomUnknownReason']
                },
                'en'
            )
        ).toBeNull();

        // Pure ContainerNotSupported maps to Remuxing container on DirectStream or Transcode
        expect(
            formatTranscodeReasonSummary(
                {
                    playMethod: 'DirectStream',
                    transcodeReasons: ['ContainerNotSupported']
                },
                'en'
            )
        ).toBe('Remuxing container');

        // ContainerNotSupported is suppressed when any primary reason is present
        expect(
            formatTranscodeReasonSummary(
                {
                    deliveredAudioCodec: 'aac',
                    playMethod: 'Transcode',
                    sourceAudioCodec: 'truehd',
                    transcodeReasons: [
                        'ContainerNotSupported',
                        'AudioCodecNotSupported',
                        'AudioChannelsNotSupported'
                    ]
                },
                'en'
            )
        ).toBe('Converting TrueHD → AAC');

        // Unknown custom audio codec falls back to uppercase
        expect(
            formatTranscodeReasonSummary(
                {
                    deliveredAudioCodec: 'aac',
                    playMethod: 'Transcode',
                    sourceAudioCodec: 'mlp',
                    transcodeReasons: ['AudioProfileNotSupported']
                },
                'en'
            )
        ).toBe('Converting MLP → AAC');

        // Missing or identical audio codecs fall back to generic Converting audio
        expect(
            formatTranscodeReasonSummary(
                {
                    deliveredAudioCodec: 'aac',
                    playMethod: 'Transcode',
                    sourceAudioCodec: 'AAC',
                    transcodeReasons: ['AudioBitrateNotSupported']
                },
                'en'
            )
        ).toBe('Converting audio');
        expect(
            formatTranscodeReasonSummary(
                {
                    deliveredAudioCodec: '   ',
                    playMethod: 'Transcode',
                    sourceAudioCodec: null,
                    transcodeReasons: ['AudioSampleRateNotSupported']
                },
                'en'
            )
        ).toBe('Converting audio');

        // Parses TranscodeReasons from transcodingUrl when transcodeReasons omitted, caps at 2 phrases
        expect(
            formatTranscodeReasonSummary(
                {
                    deliveredAudioCodec: 'aac',
                    playMethod: 'Transcode',
                    sourceAudioCodec: 'truehd',
                    transcodingUrl:
                        '/videos/1/main.m3u8?TranscodeReasons=VideoRangeTypeNotSupported,SubtitleCodecNotSupported,AudioCodecNotSupported'
                },
                'en'
            )
        ).toBe('Tone-mapping HDR → SDR · Burning in subtitles');

        // Video, BitDepth, VideoBitrate, and deduplicated video reasons
        expect(
            formatTranscodeReasonSummary(
                {
                    playMethod: 'Transcode',
                    transcodeReasons: [
                        'AnamorphicVideoNotSupported',
                        'InterlacedVideoNotSupported',
                        'RefFramesNotSupported',
                        'VideoCodecNotSupported',
                        'VideoProfileNotSupported',
                        'VideoLevelNotSupported',
                        'VideoResolutionNotSupported',
                        'VideoFramerateNotSupported',
                        'VideoBitrateNotSupported'
                    ]
                },
                'en'
            )
        ).toBe('Converting video · Lowering bitrate');

        expect(
            formatTranscodeReasonSummary(
                {
                    playMethod: 'Transcode',
                    transcodeReasons: ['AnamorphicVideoNotSupported']
                },
                'en'
            )
        ).toBe('Converting video');
        expect(
            formatTranscodeReasonSummary(
                {
                    playMethod: 'Transcode',
                    transcodeReasons: ['InterlacedVideoNotSupported']
                },
                'en'
            )
        ).toBe('Converting video');
        expect(
            formatTranscodeReasonSummary(
                {
                    playMethod: 'Transcode',
                    transcodeReasons: ['RefFramesNotSupported']
                },
                'en'
            )
        ).toBe('Converting video');
        expect(
            formatTranscodeReasonSummary(
                {
                    deliveredAudioCodec: 'aac',
                    playMethod: 'Transcode',
                    sourceAudioCodec: 'truehd',
                    transcodeReasons: ['SecondaryAudioNotSupported']
                },
                'en'
            )
        ).toBe('Converting TrueHD → AAC');
        expect(
            formatTranscodeReasonSummary(
                {
                    playMethod: 'Transcode',
                    transcodeReasons: ['SecondaryAudioNotSupported']
                },
                'en'
            )
        ).toBe('Converting audio');

        expect(
            formatTranscodeReasonSummary(
                {
                    playMethod: 'Transcode',
                    transcodeReasons: ['VideoBitDepthNotSupported']
                },
                'en'
            )
        ).toBe('Tone-mapping HDR → SDR');

        // Localized output across de, es, fr
        expect(
            formatTranscodeReasonSummary(
                {
                    deliveredAudioCodec: 'aac',
                    playMethod: 'Transcode',
                    sourceAudioCodec: 'truehd',
                    transcodeReasons: [
                        'VideoRangeTypeNotSupported',
                        'AudioCodecNotSupported'
                    ]
                },
                'de'
            )
        ).toBe('HDR → SDR Tone-Mapping · Konvertiert TrueHD → AAC');
        expect(
            formatTranscodeReasonSummary(
                {
                    playMethod: 'Transcode',
                    transcodeReasons: [
                        'SubtitleCodecNotSupported',
                        'VideoBitrateNotSupported'
                    ]
                },
                'es'
            )
        ).toBe('Incrustando subtítulos · Reduciendo tasa de bits');
        expect(
            formatTranscodeReasonSummary(
                {
                    playMethod: 'DirectStream',
                    transcodeReasons: ['ContainerNotSupported']
                },
                'fr'
            )
        ).toBe('Remuxage du conteneur');

        // Edge cases: missing source video codec and audio-only container transcode without AudioCodec query param
        const missingVideoCodecInfo = resolveDeliveredStream(
            patchPlaybackSession(createEmptySession(), {
                item: MOVIE,
                itemId: MOVIE.Id ?? 'grinch-1',
                mediaSource: {
                    Container: 'mkv',
                    MediaStreams: [{ Codec: null, Index: 0, Type: 'Video' }],
                    TranscodingContainer: 'ts',
                    TranscodingUrl:
                        '/videos/grinch-1/master.m3u8?VideoCodec=h264'
                },
                playMethod: 'Transcode'
            })
        );

        expect(missingVideoCodecInfo?.isVideoTranscoded).toBe(true);
        expect(missingVideoCodecInfo?.videoCodec).toBe('h264');

        const audioContainerOnly = resolveDeliveredStream(
            patchPlaybackSession(createEmptySession(), {
                item: AUDIO_ITEM,
                itemId: AUDIO_ITEM.Id ?? 'trk-flac',
                mediaSource: {
                    Container: 'flac',
                    MediaStreams: [{ Codec: 'flac', Index: 0, Type: 'Audio' }],
                    TranscodingContainer: 'mp3',
                    TranscodingUrl: '/Audio/trk-flac/universal'
                },
                playMethod: 'Transcode'
            })
        );

        expect(audioContainerOnly?.isAudioTranscoded).toBe(true);
        expect(audioContainerOnly?.audioCodec).toBe('mp3');

        const audioSameContainer = resolveDeliveredStream(
            patchPlaybackSession(createEmptySession(), {
                item: AUDIO_ITEM,
                itemId: AUDIO_ITEM.Id ?? 'trk-flac',
                mediaSource: {
                    Container: 'flac',
                    MediaStreams: [{ Codec: 'flac', Index: 0, Type: 'Audio' }],
                    TranscodingContainer: 'flac',
                    TranscodingUrl: '/Audio/trk-flac/universal'
                },
                playMethod: 'Transcode'
            })
        );

        expect(audioSameContainer?.isAudioTranscoded).toBe(false);

        const audioMissingContainers = resolveDeliveredStream(
            patchPlaybackSession(createEmptySession(), {
                item: AUDIO_ITEM,
                itemId: AUDIO_ITEM.Id ?? 'trk-flac',
                mediaSource: {
                    MediaStreams: [{ Codec: 'flac', Index: 0, Type: 'Audio' }],
                    TranscodingUrl: '/Audio/trk-flac/universal'
                },
                playMethod: 'Transcode'
            })
        );

        expect(audioMissingContainers?.isAudioTranscoded).toBe(false);
    });
});
