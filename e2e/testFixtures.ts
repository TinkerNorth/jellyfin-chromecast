import { isRecord, readRecordArray } from './helpers';

export type TestSessionsMode =
    'default' | 'mixed-fallback' | 'readonly-fallback';

export interface MockUltraSessionState {
    audioStreamIndex: number;
    isPaused: boolean;
    subtitleStreamIndex: number;
    trackIndex: number;
}

export const ULTRA_MOCK_TRACKS: readonly string[] = Object.freeze([
    'Interstellar',
    'Arrival'
]);

export const MIME_TYPES: Readonly<Record<string, string>> = {
    '.css': 'text/css; charset=utf-8',
    '.html': 'text/html; charset=utf-8',
    '.ico': 'image/x-icon',
    '.js': 'application/javascript; charset=utf-8',
    '.png': 'image/png',
    '.svg': 'image/svg+xml'
};

export const TRANSPARENT_PIXEL_PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
    'base64'
);

export const SAMPLE_ASS_SUBTITLE = [
    '[Script Info]',
    'Title: Episode 1 Subtitles',
    'ScriptType: v4.00+',
    'PlayResX: 1920',
    'PlayResY: 1080',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    'Style: Default,Arial,72,&H00FFFFFF,&H000000FF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,4,2,2,40,40,60,1',
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    'Dialogue: 0,0:01:50.00,0:02:15.00,Default,,0,0,0,,Hello from client-rendered ASS!'
].join('\n');

export const SAMPLE_VTT_SUBTITLE = [
    'WEBVTT',
    '',
    '00:00:05.000 --> 00:00:35.000',
    'Lazy WebVTT subtitle rendered on canvas'
].join('\n');

const SAMPLE_REMOTE_MEDIA_STREAMS: readonly Readonly<
    Record<string, unknown>
>[] = Object.freeze([
    {
        Codec: 'eac3',
        DisplayTitle: 'English 5.1 E-AC-3',
        Index: 1,
        IsDefault: true,
        Language: 'eng',
        Type: 'Audio'
    },
    {
        Codec: 'aac',
        DisplayTitle: 'Japanese 2.0 AAC',
        Index: 4,
        IsDefault: false,
        Language: 'jpn',
        Type: 'Audio'
    },
    {
        Codec: 'vtt',
        DisplayTitle: 'English (VTT)',
        Index: 2,
        IsDefault: true,
        Language: 'eng',
        Type: 'Subtitle'
    },
    {
        Codec: 'vtt',
        DisplayTitle: 'Deutsch (VTT)',
        Index: 3,
        IsDefault: false,
        Language: 'deu',
        Type: 'Subtitle'
    }
]);

/**
 * Generate a lightweight Nord-styled SVG artwork image for mock Jellyfin /Images/ responses.
 * @param pathname - Requested image pathname.
 * @returns Crisp SVG markup with explicit dimensions.
 */
export function buildMockArtworkSvg(pathname: string): string {
    if (pathname.includes('/photo-1/')) {
        return [
            '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1200" viewBox="0 0 900 1200">',
            '<defs>',
            '<linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">',
            '<stop offset="0%" stop-color="#0d1522"/>',
            '<stop offset="48%" stop-color="#1d3549"/>',
            '<stop offset="100%" stop-color="#111926"/>',
            '</linearGradient>',
            '<linearGradient id="aurora" x1="0" y1="0" x2="1" y2="1">',
            '<stop offset="0%" stop-color="#a3be8c" stop-opacity="0.72"/>',
            '<stop offset="50%" stop-color="#88c0d0" stop-opacity="0.68"/>',
            '<stop offset="100%" stop-color="#b48ead" stop-opacity="0.55"/>',
            '</linearGradient>',
            '</defs>',
            '<rect width="900" height="1200" fill="url(#sky)"/>',
            '<path d="M0 440 Q260 220 460 360 T900 280 L900 540 Q640 620 420 490 T0 610 Z" fill="url(#aurora)"/>',
            '<polygon points="0,1200 240,680 480,960 690,620 900,1200" fill="#182231"/>',
            '<polygon points="120,1200 410,740 720,1200" fill="#233044"/>',
            '<circle cx="710" cy="210" r="46" fill="#eceff4" opacity="0.82"/>',
            '</svg>'
        ].join('');
    }

    if (pathname.includes('/photo-2/')) {
        return [
            '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900" viewBox="0 0 1600 900">',
            '<defs><linearGradient id="sunrise" x1="0" y1="0" x2="1" y2="1">',
            '<stop offset="0%" stop-color="#2e3440"/>',
            '<stop offset="52%" stop-color="#5e81ac"/>',
            '<stop offset="100%" stop-color="#ebcb8b"/>',
            '</linearGradient></defs>',
            '<rect width="1600" height="900" fill="url(#sunrise)"/>',
            '<polygon points="0,900 440,480 860,720 1240,420 1600,900" fill="#1b2230"/>',
            '</svg>'
        ].join('');
    }

    if (pathname.includes('/Images/Backdrop')) {
        const isAlt =
            pathname.includes('ambient-2') || pathname.includes('details');
        const c1 = isAlt ? '#1a2335' : '#141c2c';
        const c2 = isAlt ? '#3b4e6b' : '#2b4560';
        const glow = isAlt ? '#b48ead' : '#88c0d0';

        return [
            '<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">',
            '<defs>',
            '<linearGradient id="bd" x1="0" y1="0" x2="1" y2="1">',
            `<stop offset="0%" stop-color="${c1}"/>`,
            `<stop offset="55%" stop-color="${c2}"/>`,
            '<stop offset="100%" stop-color="#0d121b"/>',
            '</linearGradient>',
            '<radialGradient id="orb" cx="72%" cy="32%" r="48%">',
            `<stop offset="0%" stop-color="${glow}" stop-opacity="0.45"/>`,
            '<stop offset="100%" stop-color="#0d121b" stop-opacity="0"/>',
            '</radialGradient>',
            '</defs>',
            '<rect width="1280" height="720" fill="url(#bd)"/>',
            '<rect width="1280" height="720" fill="url(#orb)"/>',
            '<polygon points="0,720 360,410 720,560 1020,340 1280,720" fill="#101723" opacity="0.72"/>',
            '</svg>'
        ].join('');
    }

    if (
        pathname.includes('album') ||
        pathname.includes('track') ||
        pathname.includes('audiobook')
    ) {
        const isBook = pathname.includes('audiobook');
        const startColor = isBook ? '#2b3446' : '#1e2c3e';
        const accentColor = isBook ? '#ebcb8b' : '#88c0d0';

        return [
            '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600" viewBox="0 0 600 600">',
            '<defs><linearGradient id="sq" x1="0" y1="0" x2="1" y2="1">',
            `<stop offset="0%" stop-color="${startColor}"/>`,
            '<stop offset="100%" stop-color="#131924"/>',
            '</linearGradient></defs>',
            '<rect width="600" height="600" fill="url(#sq)"/>',
            `<circle cx="300" cy="270" r="145" fill="none" stroke="${accentColor}" stroke-width="14" opacity="0.78"/>`,
            `<circle cx="300" cy="270" r="64" fill="${accentColor}" opacity="0.24"/>`,
            `<rect x="110" y="470" width="380" height="16" rx="8" fill="${accentColor}" opacity="0.52"/>`,
            '</svg>'
        ].join('');
    }

    return [
        '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900" viewBox="0 0 600 900">',
        '<defs><linearGradient id="poster" x1="0" y1="0" x2="1" y2="1">',
        '<stop offset="0%" stop-color="#1d2b40"/>',
        '<stop offset="50%" stop-color="#2e4563"/>',
        '<stop offset="100%" stop-color="#121824"/>',
        '</linearGradient></defs>',
        '<rect width="600" height="900" fill="url(#poster)"/>',
        '<circle cx="300" cy="340" r="135" fill="#88c0d0" opacity="0.22"/>',
        '<circle cx="300" cy="340" r="88" fill="#8fbcbb" opacity="0.34"/>',
        '<polygon points="0,900 220,560 410,690 600,480 600,900" fill="#0f1520" opacity="0.82"/>',
        '</svg>'
    ].join('');
}

/**
 * Build the GET /api/Sessions response payload for the active session mode and live Ultra session state.
 * @param mode - Active TestSessionsMode ('default' | 'mixed-fallback' | 'readonly-fallback').
 * @param controllableByUserId - Optional controllableByUserId query parameter value.
 * @param ultraState - Mutable server-side playback/track state for sess-cast-ultra.
 * @returns Array of mock Jellyfin session summaries.
 */
export function buildMockSessionsPayload(
    mode: TestSessionsMode,
    controllableByUserId: string | null,
    ultraState: Readonly<MockUltraSessionState>
): readonly Readonly<Record<string, unknown>>[] {
    const ultraTrackName =
        ULTRA_MOCK_TRACKS[ultraState.trackIndex % ULTRA_MOCK_TRACKS.length] ??
        'Interstellar';
    const ultraPlayState = {
        AudioStreamIndex: ultraState.audioStreamIndex,
        IsPaused: ultraState.isPaused,
        PlayMethod: 'Transcode',
        PositionTicks: 600_000_000,
        SubtitleStreamIndex: ultraState.subtitleStreamIndex
    };
    const ultraNowPlaying = {
        MediaStreams: SAMPLE_REMOTE_MEDIA_STREAMS,
        Name: ultraTrackName,
        RunTimeTicks: 3_600_000_000,
        Type: 'Movie'
    };

    if (mode === 'readonly-fallback' || mode === 'mixed-fallback') {
        const controllableUltraEntry = {
            ApplicationVersion: '4.5.1',
            Client: 'Chromecast',
            DeviceId: 'TGl2aW5nIFJvb20gVWx0cmE=',
            DeviceName: 'Living Room Ultra',
            Id: 'sess-cast-ultra',
            NowPlayingItem: ultraNowPlaying,
            PlayState: ultraPlayState,
            SupportsRemoteControl: true,
            TranscodingInfo: {
                TranscodeReasons: ['VideoRangeTypeNotSupported']
            },
            UserId: 'u-1',
            UserName: 'alice'
        };

        if (controllableByUserId !== null && controllableByUserId.length > 0) {
            return mode === 'mixed-fallback' ? [controllableUltraEntry] : [];
        }

        const fallbackEntries: Readonly<Record<string, unknown>>[] = [
            {
                ApplicationVersion: '4.5.1',
                Client: 'Chromecast',
                DeviceId: 'other-user-cast-ro',
                DeviceName: 'Guest Room TV',
                Id: 'sess-other-user-ro',
                NowPlayingItem: {
                    Name: 'Private Film',
                    RunTimeTicks: 54_000_000_000,
                    Type: 'Movie'
                },
                PlayState: {
                    IsPaused: false,
                    PlayMethod: 'DirectPlay',
                    PositionTicks: 1_200_000_000
                },
                SupportsRemoteControl: false,
                UserId: 'u-other',
                UserName: 'bob'
            },
            {
                ApplicationVersion: '4.5.1',
                Client: 'Chromecast',
                DeviceId: 'other-user-cast-ctrl',
                DeviceName: 'Bedroom TV',
                Id: 'sess-other-user-ctrl',
                SupportsRemoteControl: true,
                UserId: 'u-other',
                UserName: 'bob'
            },
            {
                Client: 'Jellyfin Web',
                DeviceId: 'web-browser-u1',
                DeviceName: 'Desktop Browser',
                Id: 'sess-web-u1',
                SupportsRemoteControl: true,
                UserId: 'u-1',
                UserName: 'alice'
            },
            {
                ApplicationVersion: '4.5.1',
                Client: 'Chromecast',
                DeviceId: 'RGVuIENocm9tZWNhc3Q=',
                DeviceName: 'Den Chromecast',
                Id: 'sess-own-ro',
                NowPlayingItem: {
                    MediaStreams: SAMPLE_REMOTE_MEDIA_STREAMS,
                    Name: 'Blade Runner 2049',
                    RunTimeTicks: 98_400_000_000,
                    Type: 'Movie'
                },
                PlayState: {
                    AudioStreamIndex: 1,
                    IsPaused: false,
                    PlayMethod: 'Transcode',
                    PositionTicks: 11_955_430_000,
                    SubtitleStreamIndex: 2
                },
                SupportsRemoteControl: false,
                TranscodingInfo: {
                    TranscodeReasons: [
                        'VideoRangeTypeNotSupported',
                        'AudioCodecNotSupported'
                    ]
                },
                UserId: 'U1',
                UserName: 'alice'
            }
        ];

        if (mode === 'mixed-fallback') {
            fallbackEntries.push(controllableUltraEntry);
        }

        return fallbackEntries;
    }

    return [
        {
            Client: 'Chromecast',
            DeviceId: 'TGl2aW5nIFJvb20gVWx0cmE=',
            DeviceName: 'Living Room Ultra',
            Id: 'sess-cast-ultra',
            NowPlayingItem: ultraNowPlaying,
            PlayState: ultraPlayState,
            SupportsRemoteControl: true,
            TranscodingInfo: {
                TranscodeReasons: ['VideoRangeTypeNotSupported']
            },
            UserName: 'alice'
        },
        {
            Client: 'Jellyfin Web',
            DeviceId: 'web-browser-1',
            DeviceName: 'Chrome Desktop',
            Id: 'sess-web-ignored',
            SupportsRemoteControl: true,
            UserName: 'alice'
        }
    ];
}

/**
 * Build the PlaybackInfo payload for ep-hevc-4k honoring DeviceProfile HEVC support.
 * @param parsedBody - Parsed request body from POST /api/Items/ep-hevc-4k/PlaybackInfo.
 * @returns DirectPlay HEVC or H.264 HLS transcode PlaybackInfo response.
 */
function buildEpHevc4kPlaybackInfo(parsedBody: unknown): unknown {
    const reqProfile =
        isRecord(parsedBody) && isRecord(parsedBody['DeviceProfile'])
            ? parsedBody['DeviceProfile']
            : null;
    const reqCodecProfiles =
        reqProfile !== null ? readRecordArray(reqProfile, 'CodecProfiles') : [];
    const allowsHevc = reqCodecProfiles.some(
        (cp) => cp['Type'] === 'Video' && cp['Codec'] === 'hevc'
    );

    if (allowsHevc) {
        return {
            MediaSources: [
                {
                    Bitrate: 22_000_000,
                    Container: 'mp4',
                    DefaultAudioStreamIndex: 1,
                    DefaultSubtitleStreamIndex: null,
                    Id: 'src-ep-hevc-4k',
                    MediaStreams: [
                        {
                            Codec: 'hevc',
                            Height: 2160,
                            Index: 0,
                            Type: 'Video',
                            VideoRange: 'SDR',
                            VideoRangeType: 'SDR',
                            Width: 3840
                        },
                        {
                            Channels: 2,
                            Codec: 'aac',
                            DisplayTitle: 'English 2.0 AAC',
                            Index: 1,
                            Language: 'eng',
                            Type: 'Audio'
                        }
                    ],
                    Protocol: 'Http',
                    RunTimeTicks: 3_600_000_000,
                    SupportsDirectPlay: true,
                    SupportsDirectStream: true,
                    SupportsTranscoding: true
                }
            ],
            PlaySessionId: 'ps-e2e-ep-hevc-4k-direct'
        };
    }

    return {
        MediaSources: [
            {
                Bitrate: 22_000_000,
                Container: 'mkv',
                DefaultAudioStreamIndex: 1,
                DefaultSubtitleStreamIndex: null,
                Id: 'src-ep-hevc-4k',
                MediaStreams: [
                    {
                        Codec: 'hevc',
                        Height: 2160,
                        Index: 0,
                        Type: 'Video',
                        VideoRange: 'SDR',
                        VideoRangeType: 'SDR',
                        Width: 3840
                    },
                    {
                        Channels: 2,
                        Codec: 'aac',
                        DisplayTitle: 'English 2.0 AAC',
                        Index: 1,
                        Language: 'eng',
                        Type: 'Audio'
                    }
                ],
                Protocol: 'Http',
                RunTimeTicks: 3_600_000_000,
                SupportsDirectPlay: false,
                SupportsDirectStream: false,
                SupportsTranscoding: true,
                TranscodingContainer: 'mp4',
                TranscodingSubProtocol: 'hls',
                TranscodingUrl:
                    '/api/videos/ep-hevc-4k/main.m3u8?VideoCodec=h264&AudioCodec=aac&MaxWidth=1920&MaxHeight=1080&SegmentContainer=mp4&TranscodeReasons=VideoCodecNotSupported'
            }
        ],
        PlaySessionId: 'ps-e2e-ep-hevc-4k-h264-tx'
    };
}

/**
 * Build the 12-track HDR multi-VTT PlaybackInfo payload for movie-vtt-hdr.
 * @returns PlaybackInfo fixture payload.
 */
function buildMovieVttHdrPlaybackInfo(): unknown {
    const languages: readonly (readonly [string, string])[] = [
        ['spa', 'Spanish (VTT)'],
        ['fra', 'French (VTT)'],
        ['deu', 'German (VTT)'],
        ['eng', 'English (VTT)'],
        ['jpn', 'Japanese (VTT)'],
        ['kor', 'Korean (VTT)'],
        ['por', 'Portuguese (VTT)'],
        ['ita', 'Italian (VTT)'],
        ['rus', 'Russian (VTT)'],
        ['ara', 'Arabic (VTT)'],
        ['zho', 'Chinese (VTT)'],
        ['hin', 'Hindi (VTT)']
    ];
    const subtitleStreams = languages.map(
        ([language, displayTitle], offset) => {
            const index = offset + 2;

            return {
                Codec: 'vtt',
                DeliveryMethod: 'External',
                DeliveryUrl: `/subs/vtt-multi-${index}.vtt`,
                DisplayTitle: displayTitle,
                Index: index,
                Language: language,
                Type: 'Subtitle'
            };
        }
    );

    return {
        MediaSources: [
            {
                Bitrate: 32_000_000,
                Container: 'mp4',
                DefaultAudioStreamIndex: 1,
                DefaultSubtitleStreamIndex: 5,
                Id: 'src-vtt-hdr',
                MediaStreams: [
                    {
                        Codec: 'hevc',
                        Height: 2160,
                        Index: 0,
                        Type: 'Video',
                        VideoRange: 'HDR',
                        VideoRangeType: 'HDR10',
                        Width: 3840
                    },
                    {
                        Channels: 6,
                        Codec: 'eac3',
                        DisplayTitle: 'English 5.1 E-AC-3',
                        Index: 1,
                        Language: 'eng',
                        Type: 'Audio'
                    },
                    ...subtitleStreams
                ],
                Protocol: 'Http',
                RunTimeTicks: 72_000_000_000,
                SupportsDirectPlay: true,
                SupportsDirectStream: true,
                SupportsTranscoding: true
            }
        ],
        PlaySessionId: 'ps-e2e-vtt-hdr'
    };
}

const STATIC_ITEM_FIXTURES: Readonly<Record<string, unknown>> = Object.freeze({
    '/api/Items/audiobook-1': {
        AlbumArtist: 'Andy Weir',
        Artists: ['Andy Weir'],
        Chapters: [
            { Name: 'Chapter 1: Awakening', StartPositionTicks: 0 },
            {
                Name: 'Chapter 2: The Lab',
                StartPositionTicks: 36_000_000_000
            },
            {
                Name: 'Chapter 3: Rocky',
                StartPositionTicks: 72_000_000_000
            }
        ],
        Id: 'audiobook-1',
        ImageTags: { Primary: 'audiobook1-cover' },
        MediaType: 'Audio',
        Name: 'Project Hail Mary',
        RunTimeTicks: 579_600_000_000,
        Type: 'AudioBook'
    },
    '/api/Items/audiobook-1/PlaybackInfo': {
        MediaSources: [
            {
                Bitrate: 128_000,
                Container: 'm4b',
                DefaultAudioStreamIndex: 0,
                Id: 'src-audiobook-1',
                MediaStreams: [
                    {
                        Channels: 2,
                        Codec: 'aac',
                        Index: 0,
                        SampleRate: 44_100,
                        Type: 'Audio'
                    }
                ],
                Protocol: 'Http',
                RunTimeTicks: 579_600_000_000,
                SupportsDirectPlay: true,
                SupportsDirectStream: true,
                SupportsTranscoding: true
            }
        ],
        PlaySessionId: 'ps-e2e-audiobook-1'
    },
    '/api/Items/cinema-intro-1': {
        Id: 'cinema-intro-1',
        MediaType: 'Video',
        Name: 'TinkerNorth Theater Intro',
        RunTimeTicks: 180_000_000,
        Type: 'Video'
    },
    '/api/Items/cinema-intro-1/PlaybackInfo': {
        MediaSources: [
            {
                Container: 'mp4',
                Id: 'src-cinema-intro-1',
                MediaStreams: [
                    {
                        Codec: 'h264',
                        Height: 1080,
                        Index: 0,
                        Type: 'Video',
                        Width: 1920
                    }
                ],
                Protocol: 'Http',
                RunTimeTicks: 180_000_000,
                SupportsDirectPlay: true,
                SupportsDirectStream: true,
                SupportsTranscoding: true
            }
        ],
        PlaySessionId: 'ps-e2e-cinema-intro-1'
    },
    '/api/Items/details-movie': {
        BackdropImageTags: ['details-bd'],
        CommunityRating: 8.7,
        CriticRating: 94,
        Genres: ['Sci-Fi', 'Adventure', 'Drama'],
        Id: 'details-movie',
        ImageTags: { Primary: 'details-poster' },
        MediaType: 'Video',
        Name: 'Interstellar',
        OfficialRating: 'PG-13',
        Overview:
            'A team of explorers travel through a wormhole in space in an attempt to ensure humanity survives beyond a dying Earth.',
        ProductionYear: 2014,
        RunTimeTicks: 101_400_000_000,
        Taglines: [
            'Mankind was born on Earth. It was never meant to die here.'
        ],
        Type: 'Movie',
        UserData: { PlayedPercentage: 45 }
    },
    '/api/Items/ep-1': {
        BackdropImageTags: ['ep1-bd'],
        Chapters: [
            { Name: 'Cold Open', StartPositionTicks: 0 },
            {
                Name: 'Opening Titles',
                StartPositionTicks: 100_000_000
            },
            { Name: 'Act One', StartPositionTicks: 1_200_000_000 },
            {
                Name: 'Final Confrontation',
                StartPositionTicks: 2_400_000_000
            }
        ],
        Id: 'ep-1',
        ImageTags: { Primary: 'ep1-primary' },
        IndexNumber: 1,
        MediaType: 'Video',
        Name: 'Pilot Episode',
        ParentIndexNumber: 1,
        RunTimeTicks: 3_600_000_000,
        SeriesId: 'series-1',
        SeriesName: 'Cosmic Frontier',
        Trickplay: {
            'src-ep-1': {
                '320': {
                    Height: 180,
                    Interval: 10_000,
                    ThumbnailCount: 36,
                    TileHeight: 10,
                    TileWidth: 10,
                    Width: 320
                }
            }
        },
        Type: 'Episode'
    },
    '/api/Items/ep-1/PlaybackInfo': {
        MediaSources: [
            {
                Bitrate: 24_000_000,
                Container: 'mp4',
                DefaultAudioStreamIndex: 1,
                DefaultSubtitleStreamIndex: null,
                Id: 'src-ep-1',
                MediaStreams: [
                    {
                        Codec: 'hevc',
                        Height: 2160,
                        Index: 0,
                        Type: 'Video',
                        VideoRange: 'HDR',
                        VideoRangeType: 'HDR10',
                        Width: 3840
                    },
                    {
                        Channels: 6,
                        Codec: 'eac3',
                        DisplayTitle: 'English 5.1 E-AC-3',
                        Index: 1,
                        Language: 'eng',
                        Type: 'Audio'
                    },
                    {
                        Codec: 'ass',
                        DeliveryMethod: 'External',
                        DeliveryUrl: '/subs/ep-1.ass',
                        DisplayTitle: 'English (ASS)',
                        Index: 3,
                        Language: 'eng',
                        Type: 'Subtitle'
                    }
                ],
                Protocol: 'Http',
                RunTimeTicks: 3_600_000_000,
                SupportsDirectPlay: true,
                SupportsDirectStream: true,
                SupportsTranscoding: true
            }
        ],
        PlaySessionId: 'ps-e2e-ep-1'
    },
    '/api/Items/ep-2': {
        BackdropImageTags: ['ep2-bd'],
        Id: 'ep-2',
        ImageTags: { Primary: 'ep2-primary' },
        IndexNumber: 2,
        MediaType: 'Video',
        Name: 'Into the Nebula',
        ParentIndexNumber: 1,
        RunTimeTicks: 3_600_000_000,
        SeriesId: 'series-1',
        SeriesName: 'Cosmic Frontier',
        Type: 'Episode'
    },
    '/api/Items/ep-2/PlaybackInfo': {
        MediaSources: [
            {
                Bitrate: 18_000_000,
                Container: 'mp4',
                DefaultAudioStreamIndex: 1,
                DefaultSubtitleStreamIndex: null,
                Id: 'src-ep-2',
                MediaStreams: [
                    {
                        Codec: 'h264',
                        Height: 1080,
                        Index: 0,
                        Type: 'Video',
                        Width: 1920
                    },
                    {
                        Channels: 6,
                        Codec: 'eac3',
                        Index: 1,
                        Language: 'eng',
                        Type: 'Audio'
                    }
                ],
                Protocol: 'Http',
                RunTimeTicks: 3_600_000_000,
                SupportsDirectPlay: true,
                SupportsDirectStream: true,
                SupportsTranscoding: true
            }
        ],
        PlaySessionId: 'ps-e2e-ep-2'
    },
    '/api/Items/ep-hevc-4k': {
        BackdropImageTags: ['ep-hevc-4k-bd'],
        Id: 'ep-hevc-4k',
        ImageTags: { Primary: 'ep-hevc-4k-primary' },
        IndexNumber: 1,
        MediaType: 'Video',
        Name: 'Ultra 4K Episode',
        ParentIndexNumber: 1,
        RunTimeTicks: 3_600_000_000,
        SeriesId: 'series-ultra',
        SeriesName: 'Chromecast Ultra Odyssey',
        Type: 'Episode'
    },
    '/api/Items/live-tv-1': {
        Id: 'live-tv-1',
        MediaType: 'Video',
        Name: 'News 24 Live',
        Type: 'TvChannel'
    },
    '/api/Items/live-tv-1/PlaybackInfo': {
        MediaSources: [
            {
                Container: 'ts',
                Id: 'src-live-1',
                IsInfiniteStream: true,
                MediaStreams: [
                    {
                        Codec: 'h264',
                        Height: 1080,
                        Index: 0,
                        Type: 'Video',
                        Width: 1920
                    }
                ],
                OpenToken: 'token-open-e2e-1',
                Protocol: 'Http',
                RequiresOpening: true,
                SupportsDirectPlay: false,
                SupportsDirectStream: false,
                SupportsTranscoding: true
            }
        ],
        PlaySessionId: 'ps-e2e-live-1'
    },
    '/api/Items/live-tv-epg/PlaybackInfo': {
        MediaSources: [
            {
                Container: 'ts',
                Id: 'src-live-epg',
                IsInfiniteStream: true,
                MediaStreams: [
                    {
                        Codec: 'h264',
                        Height: 1080,
                        Index: 0,
                        Type: 'Video',
                        Width: 1920
                    },
                    {
                        Channels: 2,
                        Codec: 'aac',
                        Index: 1,
                        Language: 'eng',
                        Type: 'Audio'
                    }
                ],
                Protocol: 'Http',
                SupportsDirectPlay: true,
                SupportsDirectStream: true,
                SupportsTranscoding: true
            }
        ],
        PlaySessionId: 'ps-e2e-live-epg'
    },
    '/api/Items/movie-a': {
        Id: 'movie-a',
        MediaType: 'Video',
        Name: 'Movie A',
        RunTimeTicks: 36_000_000_000,
        Type: 'Movie'
    },
    '/api/Items/movie-a/PlaybackInfo': {
        MediaSources: [
            {
                Bitrate: 12_000_000,
                Container: 'mkv',
                DefaultSubtitleStreamIndex: null,
                Id: 'src-a',
                MediaStreams: [
                    {
                        Codec: 'h264',
                        Height: 1080,
                        Index: 0,
                        Type: 'Video',
                        Width: 1920
                    },
                    {
                        DeliveryMethod: 'External',
                        DeliveryUrl: '/api/subs/a.vtt',
                        DisplayTitle: 'English',
                        Index: 2,
                        Language: 'eng',
                        Type: 'Subtitle'
                    }
                ],
                RunTimeTicks: 36_000_000_000,
                SupportsDirectPlay: false,
                SupportsDirectStream: false,
                SupportsTranscoding: true,
                TranscodingContainer: 'mp4',
                TranscodingSubProtocol: 'hls',
                TranscodingUrl: '/api/videos/movie-a/main.m3u8'
            }
        ],
        PlaySessionId: 'ps-e2e-a'
    },
    '/api/Items/movie-b': {
        Id: 'movie-b',
        MediaType: 'Video',
        Name: 'Movie B',
        RunTimeTicks: 42_000_000_000,
        Type: 'Movie'
    },
    '/api/Items/movie-b/PlaybackInfo': {
        MediaSources: [
            {
                Container: 'mp4',
                DefaultSubtitleStreamIndex: null,
                Id: 'src-b',
                MediaStreams: [],
                Protocol: 'Http',
                RunTimeTicks: 42_000_000_000,
                SupportsDirectPlay: true,
                SupportsDirectStream: true,
                SupportsTranscoding: true
            }
        ],
        PlaySessionId: 'ps-e2e-b'
    },
    '/api/Items/movie-cinema': {
        Id: 'movie-cinema',
        MediaType: 'Video',
        Name: 'Dune: Part Two',
        RunTimeTicks: 99_600_000_000,
        Type: 'Movie'
    },
    '/api/Items/movie-cinema/Intros': {
        Items: [
            {
                Id: 'cinema-intro-1',
                MediaType: 'Video',
                Name: 'TinkerNorth Theater Intro',
                RunTimeTicks: 180_000_000,
                Type: 'Video'
            }
        ]
    },
    '/api/Items/movie-cinema/PlaybackInfo': {
        MediaSources: [
            {
                Container: 'mp4',
                Id: 'src-movie-cinema',
                MediaStreams: [],
                Protocol: 'Http',
                RunTimeTicks: 99_600_000_000,
                SupportsDirectPlay: true,
                SupportsDirectStream: true,
                SupportsTranscoding: true
            }
        ],
        PlaySessionId: 'ps-e2e-movie-cinema'
    },
    '/api/Items/movie-hdr-tx': {
        Id: 'movie-hdr-tx',
        MediaType: 'Video',
        Name: 'HDR Transcode Feature',
        RunTimeTicks: 51_491_200_000,
        Type: 'Movie'
    },
    '/api/Items/movie-hdr-tx/PlaybackInfo': {
        MediaSources: [
            {
                Bitrate: 65_426_973,
                Container: 'mkv',
                DefaultAudioStreamIndex: 1,
                DefaultSubtitleStreamIndex: null,
                Id: 'src-hdr-tx',
                MediaStreams: [
                    {
                        BitRate: 60_524_721,
                        Codec: 'hevc',
                        Height: 2160,
                        Index: 0,
                        Type: 'Video',
                        VideoRange: 'HDR',
                        VideoRangeType: 'HDR10',
                        Width: 3840
                    },
                    {
                        BitRate: 4_288_624,
                        Channels: 8,
                        Codec: 'truehd',
                        DisplayTitle: 'English TrueHD 7.1',
                        Index: 1,
                        Language: 'eng',
                        Type: 'Audio'
                    }
                ],
                RunTimeTicks: 51_491_200_000,
                SupportsDirectPlay: false,
                SupportsDirectStream: false,
                SupportsTranscoding: true,
                TranscodingContainer: 'mp4',
                TranscodingSubProtocol: 'hls',
                TranscodingUrl:
                    '/api/videos/movie-hdr-tx/main.m3u8?VideoCodec=hevc,h264&AudioCodec=aac,opus,flac&VideoBitrate=35711376&AudioBitrate=4288624&MaxWidth=3840&MaxHeight=2160&SegmentContainer=mp4&hevc-rangetype=SDR&aac-audiochannels=2&TranscodeReasons=AudioCodecNotSupported,ContainerBitrateExceedsLimit'
            }
        ],
        PlaySessionId: 'ps-e2e-hdr-tx'
    },
    '/api/Items/movie-stage4': {
        BackdropImageTags: ['stage4-bd'],
        Id: 'movie-stage4',
        ImageTags: { Primary: 'stage4-poster' },
        MediaType: 'Video',
        Name: 'Interstellar',
        OfficialRating: 'PG-13',
        ProductionYear: 2014,
        RunTimeTicks: 101_400_000_000,
        Taglines: [
            'Mankind was born on Earth. It was never meant to die here.'
        ],
        Type: 'Movie'
    },
    '/api/Items/movie-stage4/PlaybackInfo': {
        MediaSources: [
            {
                Bitrate: 42_000_000,
                Container: 'mp4',
                DefaultAudioStreamIndex: 1,
                DefaultSubtitleStreamIndex: null,
                Id: 'src-stage4',
                MediaStreams: [
                    {
                        Codec: 'hevc',
                        Height: 2160,
                        Index: 0,
                        Type: 'Video',
                        VideoRange: 'HDR',
                        VideoRangeType: 'HDR10',
                        Width: 3840
                    },
                    {
                        Channels: 6,
                        Codec: 'eac3',
                        DisplayTitle: 'English 5.1 E-AC-3',
                        Index: 1,
                        Language: 'eng',
                        Type: 'Audio'
                    }
                ],
                Protocol: 'Http',
                RunTimeTicks: 101_400_000_000,
                SupportsDirectPlay: true,
                SupportsDirectStream: true,
                SupportsTranscoding: true
            }
        ],
        PlaySessionId: 'ps-e2e-stage4'
    },
    '/api/Items/movie-tx-reasons': {
        BackdropImageTags: ['tx-reasons-bd'],
        Id: 'movie-tx-reasons',
        ImageTags: { Primary: 'tx-reasons-poster' },
        MediaType: 'Video',
        Name: 'Tone-Mapped Epic',
        OfficialRating: 'PG-13',
        ProductionYear: 2025,
        RunTimeTicks: 72_000_000_000,
        Type: 'Movie'
    },
    '/api/Items/movie-tx-reasons/PlaybackInfo': {
        MediaSources: [
            {
                Bitrate: 48_000_000,
                Container: 'mkv',
                DefaultAudioStreamIndex: 1,
                DefaultSubtitleStreamIndex: null,
                Id: 'src-tx-reasons',
                MediaStreams: [
                    {
                        BitRate: 44_000_000,
                        Codec: 'hevc',
                        Height: 2160,
                        Index: 0,
                        Type: 'Video',
                        VideoRange: 'HDR',
                        VideoRangeType: 'HDR10',
                        Width: 3840
                    },
                    {
                        BitRate: 3_800_000,
                        Channels: 8,
                        Codec: 'truehd',
                        DisplayTitle: 'English TrueHD 7.1',
                        Index: 1,
                        Language: 'eng',
                        Type: 'Audio'
                    }
                ],
                RunTimeTicks: 72_000_000_000,
                SupportsDirectPlay: false,
                SupportsDirectStream: false,
                SupportsTranscoding: true,
                TranscodingContainer: 'mp4',
                TranscodingSubProtocol: 'hls',
                TranscodingUrl:
                    '/api/videos/movie-tx-reasons/main.m3u8?VideoCodec=hevc,h264&AudioCodec=aac&VideoBitrate=25000000&AudioBitrate=384000&MaxWidth=3840&MaxHeight=2160&SegmentContainer=mp4&hevc-rangetype=SDR&aac-audiochannels=2&TranscodeReasons=VideoRangeTypeNotSupported,AudioCodecNotSupported'
            }
        ],
        PlaySessionId: 'ps-e2e-tx-reasons'
    },
    '/api/Items/movie-vtt-hdr': {
        BackdropImageTags: ['vtt-hdr-bd'],
        Id: 'movie-vtt-hdr',
        ImageTags: { Primary: 'vtt-hdr-poster' },
        MediaType: 'Video',
        Name: 'HDR Multi-Sub Feature',
        ProductionYear: 2025,
        RunTimeTicks: 72_000_000_000,
        Type: 'Movie'
    },
    '/api/Items/no-source-item': {
        Id: 'no-source-item',
        MediaType: 'Video',
        Name: 'Unplayable Test Film',
        Type: 'Movie'
    },
    '/api/Items/no-source-item/PlaybackInfo': {
        MediaSources: [],
        PlaySessionId: 'ps-e2e-empty'
    },
    '/api/Items/photo-1': {
        Album: 'Arctic Expedition',
        Id: 'photo-1',
        ImageTags: { Primary: 'photo-1-tag' },
        MediaType: 'Photo',
        Name: 'Northern Lights over Tromsø',
        PremiereDate: '2025-02-14T22:00:00Z',
        Type: 'Photo'
    },
    '/api/Items/photo-1/PlaybackInfo': {
        MediaSources: [
            {
                Container: 'jpg',
                Id: 'src-photo-1',
                MediaStreams: [],
                Protocol: 'Http',
                SupportsDirectPlay: true,
                SupportsDirectStream: true,
                SupportsTranscoding: false
            }
        ],
        PlaySessionId: 'ps-e2e-photo-1'
    },
    '/api/Items/photo-2': {
        Album: 'Arctic Expedition',
        Id: 'photo-2',
        ImageTags: { Primary: 'photo-2-tag' },
        MediaType: 'Photo',
        Name: 'Fjord Sunrise',
        PremiereDate: '2025-02-15T08:30:00Z',
        Type: 'Photo'
    },
    '/api/Items/photo-2/PlaybackInfo': {
        MediaSources: [
            {
                Container: 'jpg',
                Id: 'src-photo-2',
                MediaStreams: [],
                Protocol: 'Http',
                SupportsDirectPlay: true,
                SupportsDirectStream: true,
                SupportsTranscoding: false
            }
        ],
        PlaySessionId: 'ps-e2e-photo-2'
    },
    '/api/Items/resume-movie': {
        BackdropImageTags: ['resume-bd-tag'],
        Id: 'resume-movie',
        ImageTags: { Primary: 'resume-poster' },
        MediaType: 'Video',
        Name: 'Blade Runner 2049',
        ProductionYear: 2017,
        RunTimeTicks: 98_400_000_000,
        Type: 'Movie',
        UserData: { PlayedPercentage: 42 }
    },
    '/api/Items/resume-movie/PlaybackInfo': {
        MediaSources: [
            {
                Bitrate: 18_000_000,
                Container: 'mp4',
                DefaultAudioStreamIndex: 1,
                DefaultSubtitleStreamIndex: null,
                Id: 'src-resume-movie',
                MediaStreams: [
                    {
                        Codec: 'h264',
                        Height: 1080,
                        Index: 0,
                        Type: 'Video',
                        Width: 1920
                    },
                    {
                        Channels: 6,
                        Codec: 'eac3',
                        DisplayTitle: 'English 5.1 E-AC-3',
                        Index: 1,
                        Language: 'eng',
                        Type: 'Audio'
                    }
                ],
                Protocol: 'Http',
                RunTimeTicks: 98_400_000_000,
                SupportsDirectPlay: true,
                SupportsDirectStream: true,
                SupportsTranscoding: true
            }
        ],
        PlaySessionId: 'ps-e2e-resume-movie'
    },
    '/api/Items/track-1': {
        Album: 'Midnight Echoes',
        AlbumArtist: 'Nova Ensemble',
        AlbumId: 'album-1',
        AlbumPrimaryImageTag: 'album1-tag',
        Artists: ['Nova Ensemble'],
        Id: 'track-1',
        ImageTags: { Primary: 'track1-tag' },
        MediaType: 'Audio',
        Name: 'Starlight Overture',
        RunTimeTicks: 2_400_000_000,
        Type: 'Audio'
    },
    '/api/Items/track-1/PlaybackInfo': {
        MediaSources: [
            {
                Bitrate: 3_200_000,
                Container: 'flac',
                DefaultAudioStreamIndex: 0,
                Id: 'src-track-1',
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
                Protocol: 'Http',
                RunTimeTicks: 2_400_000_000,
                SupportsDirectPlay: true,
                SupportsDirectStream: true,
                SupportsTranscoding: true
            }
        ],
        PlaySessionId: 'ps-e2e-track-1'
    },
    '/api/Items/track-nolyrics-1': {
        Album: 'Polar Drift',
        AlbumArtist: 'Fjord Collective',
        AlbumId: 'album-polar',
        AlbumPrimaryImageTag: 'album-polar-tag',
        Artists: ['Fjord Collective'],
        Id: 'track-nolyrics-1',
        ImageTags: { Primary: 'track-nl1-tag' },
        MediaType: 'Audio',
        Name: 'Aurora Nocturne',
        ProductionYear: 2025,
        RunTimeTicks: 2_650_000_000,
        Type: 'Audio'
    },
    '/api/Items/track-nolyrics-1/PlaybackInfo': {
        MediaSources: [
            {
                Bitrate: 3_100_000,
                Container: 'flac',
                DefaultAudioStreamIndex: 0,
                Id: 'src-track-nl-1',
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
                Protocol: 'Http',
                RunTimeTicks: 2_650_000_000,
                SupportsDirectPlay: true,
                SupportsDirectStream: true,
                SupportsTranscoding: true
            }
        ],
        PlaySessionId: 'ps-e2e-track-nl-1'
    },
    '/api/Items/xss-item': {
        Id: 'xss-item',
        Name: '<img src=x onerror="window.__xss=true">Safe Title',
        Overview: '<script>window.__xss=true</script>Overview text',
        Type: 'Movie'
    },
    '/api/LiveStreams/Open': {
        MediaSource: {
            Container: 'ts',
            Id: 'src-live-1',
            IsInfiniteStream: true,
            LiveStreamId: 'ls-e2e-1',
            MediaStreams: [
                {
                    Codec: 'h264',
                    Height: 1080,
                    Index: 0,
                    Type: 'Video',
                    Width: 1920
                }
            ],
            Protocol: 'Http',
            RequiresClosing: true,
            SupportsDirectPlay: false,
            SupportsDirectStream: false,
            SupportsTranscoding: true,
            TranscodingContainer: 'mp4',
            TranscodingSubProtocol: 'hls',
            TranscodingUrl: '/api/videos/live-tv-1/live.m3u8'
        }
    }
});

/**
 * Resolve a mock JSON payload for a Jellyfin media item, PlaybackInfo, LiveStream, lyrics, or segments route.
 * @param method - HTTP method string.
 * @param pathname - Request pathname without query parameters.
 * @param parsedBody - Parsed request body if present.
 * @returns Matching mock payload, or undefined when unhandled.
 */
export function resolveMockMediaFixture(
    method: string,
    pathname: string,
    parsedBody: unknown
): unknown {
    if (method === 'GET' && pathname === '/api/MediaSegments/ep-1') {
        return {
            Items: [
                {
                    EndTicks: 600_000_000,
                    Id: 'seg-intro',
                    StartTicks: 100_000_000,
                    Type: 'Intro'
                },
                {
                    EndTicks: 3_600_000_000,
                    Id: 'seg-outro',
                    StartTicks: 3_300_000_000,
                    Type: 'Outro'
                }
            ]
        };
    }

    if (method === 'GET' && pathname === '/api/Audio/track-1/Lyrics') {
        return {
            Lyrics: [
                { Start: 0, Text: 'First verse begins' },
                { Start: 100_000_000, Text: 'Chorus shines bright' },
                { Start: 200_000_000, Text: 'Bridge fades away' }
            ]
        };
    }

    if (method === 'GET' && pathname === '/api/Audio/track-nolyrics-1/Lyrics') {
        return { Lyrics: [] };
    }

    if (pathname === '/api/Items/movie-vtt-hdr/PlaybackInfo') {
        return buildMovieVttHdrPlaybackInfo();
    }

    if (pathname === '/api/Items/ep-hevc-4k/PlaybackInfo') {
        return buildEpHevc4kPlaybackInfo(parsedBody);
    }

    if (pathname === '/api/Items/live-tv-epg') {
        const now = Date.now();

        return {
            ChannelName: 'Nordic News HD',
            ChannelNumber: '4.1',
            CurrentProgram: {
                EndDate: new Date(now + 30 * 60_000).toISOString(),
                Name: 'Evening World Report',
                PremiereDate: new Date(now - 30 * 60_000).toISOString()
            },
            Id: 'live-tv-epg',
            ImageTags: { Primary: 'livetv-logo' },
            MediaType: 'Video',
            Name: 'Nordic News HD',
            Type: 'TvChannel'
        };
    }

    if (method === 'POST' && pathname === '/api/LiveStreams/Open') {
        return STATIC_ITEM_FIXTURES['/api/LiveStreams/Open'];
    }

    if (Object.prototype.hasOwnProperty.call(STATIC_ITEM_FIXTURES, pathname)) {
        return STATIC_ITEM_FIXTURES[pathname];
    }

    return undefined;
}
