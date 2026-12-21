import { describe, expect, test } from 'vitest';
import {
    buildAudiobookViewModel,
    buildLiveTvViewModel,
    buildMediaBadges,
    buildMusicViewModel,
    buildPauseHudViewModel,
    buildPhotoViewModel,
    buildPlaybackStats,
    buildUpcomingTracks,
    formatClockTime,
    formatDisplayName,
    formatDurationMmSs,
    formatMiscInfo,
    formatRemainingDuration,
    formatRunningTime,
    formatTimestampLabel,
    resolveBackdropImageUrl,
    resolveCriticVerdict,
    resolveCurrentChapterName,
    resolveItemLogoUrl,
    resolveItemPosterUrl,
    resolveLoadingStatusKey,
    resolveLogoImageUrl,
    resolvePlayedIndicator,
    resolvePosterAspect,
    resolvePrimaryImageUrl,
    resolveProgressBarState,
    resolveThumbnailImageUrl
} from '../formatting';
import { formatLocaleClock } from '../i18n';
import type { JellyfinItem } from '../jellyfinTypes';
import { normalizeLyrics } from '../lyrics';
import { createEmptyQueue, createQueue } from '../queue';
import {
    buildReportingParams,
    buildSenderReportingData,
    computePositionTicks,
    createEmptySession,
    createPlaybackSession,
    createProgressThrottleState,
    evaluateProgressThrottle,
    patchPlaybackSession
} from '../reporting';
import { createInitialState, type PlaybackTelemetry } from '../state';
import { deriveViewModel } from '../viewModel';

const SERVER = 'https://jellyfin.example';

const MOVIE: JellyfinItem = {
    BackdropImageTags: ['bd-1'],
    CommunityRating: 8.4,
    CriticRating: 92,
    Genres: ['Sci-Fi', 'Drama'],
    Id: 'm-1',
    ImageTags: { Logo: 'logo-1', Primary: 'pri-1' },
    MediaType: 'Video',
    Name: 'Arrival',
    OfficialRating: 'PG-13',
    Overview: 'A linguist works with the military.',
    PremiereDate: '2016-11-11T00:00:00Z',
    ProductionYear: 2016,
    RunTimeTicks: 69_600_000_000,
    Type: 'Movie',
    UserData: { Played: false, PlayedPercentage: 42.6 }
};

describe('reporting, formatting, and viewModel modules', () => {
    test('computes server-seek ticks, reporting payloads, empty-string normalization, and throttle boundaries', () => {
        const empty = createEmptySession();

        expect(computePositionTicks(empty, -5)).toBe(0);
        expect(computePositionTicks(empty, Number.NaN)).toBe(0);
        expect(computePositionTicks(empty, Number.POSITIVE_INFINITY)).toBe(0);

        const emptyIdsSession = createPlaybackSession(
            {
                audioStreamIndex: null,
                canClientSeek: false,
                itemId: '',
                liveStreamId: null,
                mediaSourceId: '',
                playMethod: 'DirectPlay',
                playSessionId: '',
                runtimeTicks: 0,
                startPositionTicks: 0,
                subtitleStreamIndex: null
            },
            MOVIE,
            {},
            true,
            true
        );

        expect(emptyIdsSession.itemId).toBeNull();
        expect(emptyIdsSession.mediaSourceId).toBeNull();
        expect(emptyIdsSession.playSessionId).toBeNull();
        expect(emptyIdsSession.isChangingStream).toBe(true);
        expect(emptyIdsSession.hasFallenBackToTranscode).toBe(true);

        const nonSeekableParams = buildReportingParams(
            emptyIdsSession,
            10,
            false,
            { level: 0, muted: true },
            'RepeatNone'
        );

        expect(nonSeekableParams.CanSeek).toBe(false);
        expect(nonSeekableParams.PositionTicks).toBe(100_000_000);
        expect(nonSeekableParams.VolumeLevel).toBe(0);

        const senderWithoutNext = buildSenderReportingData(
            emptyIdsSession,
            nonSeekableParams
        );

        expect('NextMediaType' in senderWithoutNext).toBe(false);

        const clientSeekSession = createPlaybackSession(
            {
                audioStreamIndex: 1,
                canClientSeek: true,
                itemId: 'm-1',
                liveStreamId: null,
                mediaSourceId: 'ms-1',
                playMethod: 'DirectPlay',
                playSessionId: 'ps-dp',
                runtimeTicks: 0,
                startPositionTicks: 600_000_000,
                subtitleStreamIndex: null
            },
            MOVIE,
            {}
        );

        expect(computePositionTicks(clientSeekSession, 65)).toBe(650_000_000);
        expect(
            buildReportingParams(
                clientSeekSession,
                65,
                false,
                { level: 1, muted: false },
                'RepeatNone'
            ).CanSeek
        ).toBe(true);

        const session = createPlaybackSession(
            {
                audioStreamIndex: 1,
                canClientSeek: false,
                itemId: 'm-1',
                liveStreamId: null,
                mediaSourceId: 'ms-1',
                playMethod: 'Transcode',
                playSessionId: 'ps-1',
                runtimeTicks: 36_000_000_000,
                startPositionTicks: 600_000_000,
                subtitleStreamIndex: 2
            },
            MOVIE,
            {
                Bitrate: 15_000_000,
                Container: 'mkv',
                MediaStreams: [
                    { Codec: 'hevc', Height: 2160, Type: 'Video', Width: 3840 },
                    { Codec: 'aac', Index: 1, Type: 'Audio' },
                    { DisplayTitle: 'English', Index: 2, Type: 'Subtitle' }
                ],
                TranscodingContainer: 'mp4'
            }
        );

        expect(computePositionTicks(session, 10)).toBe(700_000_000);

        const params = buildReportingParams(
            session,
            10,
            true,
            { level: 0.75, muted: false },
            'RepeatAll'
        );

        expect(params.PositionTicks).toBe(700_000_000);
        expect(params.VolumeLevel).toBe(75);
        expect(params.IsPaused).toBe(true);
        expect(params.CanSeek).toBe(true);
        expect('PlaybackRate' in params).toBe(false);

        const fastSession = patchPlaybackSession(session, {
            playbackRate: 1.5
        });
        const fastParams = buildReportingParams(
            fastSession,
            10,
            false,
            { level: 1, muted: false },
            'RepeatNone'
        );

        expect(fastParams.PlaybackRate).toBe(1.5);

        const sender = buildSenderReportingData(session, params, 'Video');

        expect(sender.NextMediaType).toBe('Video');
        expect(sender.PlayState.RepeatMode).toBe('RepeatAll');

        const t0 = createProgressThrottleState();
        const d0 = evaluateProgressThrottle(t0, 999);

        expect(d0.reportToSender).toBe(false);
        expect(d0.reportToServer).toBe(false);

        const d1 = evaluateProgressThrottle(t0, 5_000);

        expect(d1.reportToSender).toBe(true);
        expect(d1.reportToServer).toBe(true);

        const d2 = evaluateProgressThrottle(d1.nextState, 5_500);

        expect(d2.reportToSender).toBe(false);
        expect(d2.reportToServer).toBe(false);

        const d3 = evaluateProgressThrottle(d2.nextState, 6_000);

        expect(d3.reportToSender).toBe(true);
        expect(d3.reportToServer).toBe(false);

        const d4 = evaluateProgressThrottle(d3.nextState, 10_000);

        expect(d4.reportToSender).toBe(true);
        expect(d4.reportToServer).toBe(true);

        const stats = buildPlaybackStats(session);

        expect(stats).toStrictEqual({
            audioCodec: 'AAC',
            bitrateMbps: '15.0 Mbps',
            container: 'MKV → MP4',
            droppedFrames: 'N/A',
            hdrRange: 'SDR',
            liveBitrateMbps: 'N/A',
            playMethod: 'Transcode',
            playSessionId: 'ps-1',
            resolution: '3840×2160',
            stalls: 'N/A',
            subtitle: 'English',
            tvOutput: 'N/A',
            videoCodec: 'HEVC'
        });

        const telemetry: PlaybackTelemetry = {
            decodedFrames: 2400,
            droppedFrames: 3,
            estimatedBandwidthBps: 42_500_000,
            height: 1080,
            stallsDetected: 1,
            streamBandwidthBps: 18_000_000,
            width: 1920
        };

        expect(buildPlaybackStats(session, telemetry)).toStrictEqual({
            audioCodec: 'AAC',
            bitrateMbps: '15.0 Mbps',
            container: 'MKV → MP4',
            droppedFrames: '3 / 2400',
            hdrRange: 'SDR',
            liveBitrateMbps: '42.5 Mbps',
            playMethod: 'Transcode',
            playSessionId: 'ps-1',
            resolution: '3840×2160 → 1920×1080',
            stalls: '1',
            subtitle: 'English',
            tvOutput: '1920×1080',
            videoCodec: 'HEVC'
        });

        const streamBandwidthFallbackTelemetry: PlaybackTelemetry = {
            decodedFrames: 0,
            droppedFrames: 0,
            estimatedBandwidthBps: null,
            height: null,
            stallsDetected: 0,
            streamBandwidthBps: 12_300_000,
            width: null
        };

        expect(
            buildPlaybackStats(session, streamBandwidthFallbackTelemetry)
        ).toMatchObject({
            droppedFrames: '0',
            liveBitrateMbps: '12.3 Mbps',
            resolution: '3840×2160',
            stalls: '0'
        });
        expect(buildPlaybackStats(empty)).toBeNull();
    });

    test('covers all artwork fallbacks, display formatting, playback stats fallbacks, and viewModel modes', () => {
        expect(resolvePrimaryImageUrl(MOVIE, SERVER)).toBe(
            'https://jellyfin.example/Items/m-1/Images/Primary/0?tag=pri-1&maxWidth=600&quality=85'
        );
        expect(
            resolvePrimaryImageUrl(
                { AlbumId: 'al-1', AlbumPrimaryImageTag: 'ap-1' },
                SERVER
            )
        ).toBe(
            'https://jellyfin.example/Items/al-1/Images/Primary/0?tag=ap-1&maxWidth=600&quality=85'
        );
        expect(
            resolvePrimaryImageUrl(
                { SeriesId: 's-1', SeriesPrimaryImageTag: 'sp-1' },
                SERVER
            )
        ).toBe(
            'https://jellyfin.example/Items/s-1/Images/Primary/0?tag=sp-1&maxWidth=600&quality=85'
        );
        expect(resolvePrimaryImageUrl({}, SERVER)).toBeNull();

        expect(resolveBackdropImageUrl(MOVIE, SERVER)).toBe(
            'https://jellyfin.example/Items/m-1/Images/Backdrop/0?tag=bd-1&maxWidth=1920&quality=85'
        );
        expect(
            resolveBackdropImageUrl(
                {
                    ParentBackdropImageTags: ['pbd-1'],
                    ParentBackdropItemId: 'parent-1'
                },
                SERVER
            )
        ).toBe(
            'https://jellyfin.example/Items/parent-1/Images/Backdrop/0?tag=pbd-1&maxWidth=1920&quality=85'
        );
        expect(resolveBackdropImageUrl({}, SERVER)).toBeNull();
        expect(resolveBackdropImageUrl(null, SERVER)).toBeNull();

        expect(resolveLogoImageUrl(MOVIE, SERVER)).toBe(
            'https://jellyfin.example/Items/m-1/Images/Logo/0?tag=logo-1&maxWidth=800&quality=85'
        );
        expect(
            resolveLogoImageUrl(
                { ParentLogoImageTag: 'pl-1', ParentLogoItemId: 'parent-1' },
                SERVER
            )
        ).toBe(
            'https://jellyfin.example/Items/parent-1/Images/Logo/0?tag=pl-1&maxWidth=800&quality=85'
        );
        expect(resolveLogoImageUrl({}, SERVER)).toBeNull();

        expect(resolveThumbnailImageUrl(null, SERVER)).toBeNull();
        expect(resolveThumbnailImageUrl({}, SERVER)).toBeNull();
        expect(resolveThumbnailImageUrl(MOVIE, SERVER)).toBe(
            'https://jellyfin.example/Items/m-1/Images/Backdrop/0?tag=bd-1&maxWidth=320&quality=80'
        );
        expect(
            resolveThumbnailImageUrl(
                {
                    ParentBackdropImageTags: ['pbd-1'],
                    ParentBackdropItemId: 'parent-1'
                },
                SERVER
            )
        ).toBe(
            'https://jellyfin.example/Items/parent-1/Images/Backdrop/0?tag=pbd-1&maxWidth=320&quality=80'
        );
        expect(
            resolveThumbnailImageUrl(
                { Id: 'ep-1', ImageTags: { Primary: 'ep-pri' } },
                SERVER
            )
        ).toBe(
            'https://jellyfin.example/Items/ep-1/Images/Primary/0?tag=ep-pri&maxWidth=320&quality=80'
        );
        expect(
            resolveThumbnailImageUrl(
                { AlbumId: 'al-1', AlbumPrimaryImageTag: 'ap-1' },
                SERVER
            )
        ).toBe(
            'https://jellyfin.example/Items/al-1/Images/Primary/0?tag=ap-1&maxWidth=320&quality=80'
        );
        expect(
            resolveThumbnailImageUrl(
                { SeriesId: 's-1', SeriesPrimaryImageTag: 'sp-1' },
                SERVER
            )
        ).toBe(
            'https://jellyfin.example/Items/s-1/Images/Primary/0?tag=sp-1&maxWidth=320&quality=80'
        );

        expect(resolveCurrentChapterName(null, 0)).toBeNull();
        expect(resolveCurrentChapterName({ Chapters: [] }, 0)).toBeNull();

        const chapterItem: JellyfinItem = {
            Chapters: [
                { Name: 'Act Two', StartPositionTicks: 600_000_000 },
                { Name: '  Opening  ', StartPositionTicks: 100_000_000 },
                { Name: '   ', StartPositionTicks: 1_200_000_000 },
                { StartPositionTicks: 1_500_000_000 },
                { Name: 'Negative', StartPositionTicks: -10 },
                { Name: 'MissingStart' }
            ]
        };

        expect(resolveCurrentChapterName(chapterItem, Number.NaN)).toBeNull();
        expect(resolveCurrentChapterName(chapterItem, 50_000_000)).toBeNull();
        expect(resolveCurrentChapterName(chapterItem, 100_000_000)).toBe(
            'Opening'
        );
        expect(resolveCurrentChapterName(chapterItem, 599_000_000)).toBe(
            'Opening'
        );
        expect(resolveCurrentChapterName(chapterItem, 800_000_000)).toBe(
            'Act Two'
        );
        expect(
            resolveCurrentChapterName(chapterItem, 1_300_000_000)
        ).toBeNull();
        expect(
            resolveCurrentChapterName(chapterItem, 1_600_000_000)
        ).toBeNull();

        expect(formatDisplayName(MOVIE)).toBe('Arrival');
        expect(formatDisplayName({})).toBe('');
        expect(
            formatDisplayName({
                IndexNumber: 2,
                IndexNumberEnd: 3,
                Name: 'Two-Parter',
                ParentIndexNumber: 1,
                Type: 'Episode'
            })
        ).toBe('S1:E2-3: Two-Parter');
        expect(
            formatDisplayName({
                IndexNumber: 1,
                Name: 'Special',
                ParentIndexNumber: 0,
                Type: 'Episode'
            })
        ).toBe('S0:E1: Special');
        expect(
            formatDisplayName({
                Name: 'Unnumbered Ep',
                Type: 'Episode'
            })
        ).toBe('Unnumbered Ep');

        expect(formatRunningTime(-100)).toBe('0s');
        expect(formatRunningTime(450_000_000)).toBe('45s');
        expect(formatRunningTime(18_000_000_000)).toBe('30m');
        expect(formatRunningTime(36_000_000_000)).toBe('1h');
        expect(formatRunningTime(69_600_000_000)).toBe('1h 56m');

        expect(formatMiscInfo(MOVIE)).toBe('2016  •  PG-13  •  1h 56m');
        expect(
            formatMiscInfo({
                ProductionYear: 2020,
                Status: 'Continuing',
                Type: 'Series'
            })
        ).toBe('2020 - Present');
        expect(
            formatMiscInfo({
                EndDate: '2023-05-01T00:00:00Z',
                ProductionYear: 2020,
                Type: 'Series'
            })
        ).toBe('2020 - 2023');
        expect(
            formatMiscInfo({
                EndDate: '2020-12-01T00:00:00Z',
                ProductionYear: 2020,
                Type: 'Series'
            })
        ).toBe('2020');
        expect(
            formatMiscInfo({
                EndDate: 'not-a-date',
                ProductionYear: 2020,
                Type: 'Series'
            })
        ).toBe('2020');
        expect(
            formatMiscInfo({
                ProductionYear: 2019,
                Type: 'Series'
            })
        ).toBe('2019');
        expect(
            formatMiscInfo({
                OfficialRating: 'TV-MA',
                RunTimeTicks: 36_000_000_000,
                Type: 'Series'
            })
        ).toBe('TV-MA');
        expect(formatMiscInfo({})).toBe('');

        expect(resolvePlayedIndicator({ UserData: { Played: true } })).toEqual({
            kind: 'played'
        });
        expect(
            resolvePlayedIndicator({ UserData: { UnplayedItemCount: 7 } })
        ).toEqual({ count: 7, kind: 'count' });
        expect(
            resolvePlayedIndicator({
                UserData: { Played: false, UnplayedItemCount: 0 }
            })
        ).toEqual({ kind: 'hidden' });
        expect(resolvePlayedIndicator({})).toEqual({ kind: 'hidden' });

        expect(resolveProgressBarState(MOVIE)).toEqual({
            percentage: 43,
            visible: true
        });
        expect(
            resolveProgressBarState({ UserData: { PlayedPercentage: 0 } })
        ).toEqual({ percentage: 0, visible: false });
        expect(
            resolveProgressBarState({ UserData: { PlayedPercentage: 100 } })
        ).toEqual({ percentage: 0, visible: false });
        expect(
            resolveProgressBarState({
                UserData: { PlayedPercentage: Number.NaN }
            })
        ).toEqual({ percentage: 0, visible: false });
        expect(resolveProgressBarState({})).toEqual({
            percentage: 0,
            visible: false
        });

        expect(resolveCriticVerdict(85)).toBe('fresh');
        expect(resolveCriticVerdict(60)).toBe('fresh');
        expect(resolveCriticVerdict(59)).toBe('rotten');
        expect(resolveCriticVerdict(null)).toBeNull();
        expect(resolveCriticVerdict(undefined)).toBeNull();

        const fallbackStatsSession = patchPlaybackSession(
            createEmptySession(),
            {
                audioStreamIndex: null,
                itemId: 'm-fallback',
                mediaSource: {
                    Container: 'webm',
                    MediaStreams: [
                        { Type: 'Video', Width: 1920 },
                        { Codec: 'opus', Index: 1, Type: 'Audio' },
                        { Index: 2, Language: 'eng', Type: 'Subtitle' },
                        { Index: 3, Type: 'Subtitle' }
                    ]
                },
                playMethod: null,
                playSessionId: null,
                subtitleStreamIndex: 2
            }
        );

        expect(buildPlaybackStats(fallbackStatsSession)).toStrictEqual({
            audioCodec: 'Opus',
            bitrateMbps: 'N/A',
            container: 'WEBM',
            droppedFrames: 'N/A',
            hdrRange: 'SDR',
            liveBitrateMbps: 'N/A',
            playMethod: 'Unknown',
            playSessionId: 'N/A',
            resolution: 'N/A',
            stalls: 'N/A',
            subtitle: 'eng',
            tvOutput: 'N/A',
            videoCodec: 'N/A'
        });

        expect(
            buildPlaybackStats(
                patchPlaybackSession(fallbackStatsSession, {
                    subtitleStreamIndex: 3
                })
            )?.subtitle
        ).toBe('On');

        expect(
            buildPlaybackStats(
                patchPlaybackSession(fallbackStatsSession, {
                    mediaSource: {},
                    subtitleStreamIndex: -1
                })
            )
        ).toStrictEqual({
            audioCodec: 'N/A',
            bitrateMbps: 'N/A',
            container: 'N/A',
            droppedFrames: 'N/A',
            hdrRange: 'N/A',
            liveBitrateMbps: 'N/A',
            playMethod: 'Unknown',
            playSessionId: 'N/A',
            resolution: 'N/A',
            stalls: 'N/A',
            subtitle: 'Off',
            tvOutput: 'N/A',
            videoCodec: 'N/A'
        });

        const initial = createInitialState();

        expect(deriveViewModel(initial).mode).toBe('waiting');
        expect(deriveViewModel(initial).locale).toBe('en');
        expect(deriveViewModel({ ...initial, locale: 'de' }).locale).toBe('de');
        expect(deriveViewModel({ ...initial, locale: 'fr' }).locale).toBe('fr');
        expect(
            deriveViewModel({ ...initial, overlayIntent: 'details' }).mode
        ).toBe('waiting');

        const loadingFromPending = deriveViewModel({
            ...initial,
            pendingItem: MOVIE,
            phase: 'resolving'
        });

        expect(loadingFromPending.mode).toBe('loading');
        expect(loadingFromPending.loading?.title).toBe('Arrival');

        const loadingFromSession = deriveViewModel({
            ...initial,
            phase: 'resolving',
            session: patchPlaybackSession(createEmptySession(), {
                item: MOVIE,
                itemId: 'm-1'
            })
        });

        expect(loadingFromSession.loading?.title).toBe('Arrival');

        const loadingEmpty = deriveViewModel({
            ...initial,
            phase: 'resolving'
        });

        expect(loadingEmpty.loading).toStrictEqual({
            aspect: 'portrait',
            backdropUrl: null,
            badges: [],
            isCinemaIntro: false,
            isLiveTv: false,
            logoUrl: null,
            mediaNoun: 'VIDEO',
            posterUrl: null,
            recoveryReason: null,
            statusLabel: 'Loading video…',
            subtitle: '',
            tagline: '',
            title: 'Loading video…',
            transcodeReasonLabel: null
        });

        const detailsFull = deriveViewModel({
            ...initial,
            details: {
                backdropUrl: 'https://jf/bd.jpg',
                item: MOVIE,
                logoUrl: 'https://jf/logo.png',
                posterUrl: 'https://jf/poster.jpg'
            },
            overlayIntent: 'details',
            phase: 'idle'
        });

        expect(detailsFull.mode).toBe('details');
        expect(detailsFull.details).toMatchObject({
            communityRating: '8.4',
            criticRating: '92',
            criticVerdict: 'fresh',
            genres: 'Sci-Fi / Drama',
            overview: 'A linguist works with the military.'
        });

        const detailsMinimal = deriveViewModel({
            ...initial,
            details: {
                backdropUrl: null,
                item: {},
                logoUrl: null,
                posterUrl: null
            },
            overlayIntent: 'details',
            phase: 'idle'
        });

        expect(detailsMinimal.details).toMatchObject({
            communityRating: null,
            criticRating: null,
            criticVerdict: null,
            genres: '',
            overview: ''
        });

        const nextEpisode: JellyfinItem = {
            Id: 'ep-next',
            Name: 'Up Next',
            SeriesName: 'Dark',
            Type: 'Episode'
        };
        const playingVm = deriveViewModel({
            ...initial,
            auth: {
                accessToken: 'tok',
                clientVersion: '3.0.0',
                deviceId: 'dev',
                deviceName: 'TV',
                serverAddress: SERVER
            },
            overlayIntent: 'details',
            phase: 'playing',
            queue: createQueue([MOVIE, nextEpisode], 0),
            session: patchPlaybackSession(createEmptySession(), {
                item: MOVIE,
                itemId: 'm-1',
                mediaSource: { Container: 'mp4' },
                playMethod: 'DirectPlay',
                playSessionId: 'ps-vm'
            }),
            statsVisible: true
        });

        expect(playingVm.mode).toBe('playback');
        expect(playingVm.stats?.playMethod).toBe('DirectPlay');
        expect(playingVm.details).toBeNull();

        // Prototype-chain lookup safety for codec and transcode reason labels
        const protoStats = buildPlaybackStats(
            patchPlaybackSession(createEmptySession(), {
                item: MOVIE,
                itemId: 'm-proto',
                mediaSource: {
                    Container: 'mkv',
                    MediaStreams: [
                        { Codec: 'toString', Type: 'Video' },
                        { Channels: 2, Codec: 'constructor', Type: 'Audio' }
                    ],
                    TranscodingUrl:
                        '/videos/m-proto/master.m3u8?TranscodeReasons=toString,valueOf'
                },
                playMethod: 'Transcode'
            })
        );

        expect(protoStats?.videoCodec).toBe('TOSTRING (Copy)');
        expect(protoStats?.audioCodec).toBe('CONSTRUCTOR 2.0');
        expect(protoStats?.playMethod).toBe('Transcode (toString, valueOf)');

        // Non-null telemetry with null droppedFrames returns 'N/A'
        const nullDroppedStats = buildPlaybackStats(
            patchPlaybackSession(createEmptySession(), {
                item: MOVIE,
                itemId: 'm-1',
                mediaSource: { Container: 'mp4' },
                playMethod: 'DirectPlay'
            }),
            {
                decodedFrames: null,
                droppedFrames: null,
                estimatedBandwidthBps: null,
                height: null,
                stallsDetected: null,
                streamBandwidthBps: null,
                width: null
            }
        );

        expect(nullDroppedStats?.droppedFrames).toBe('N/A');

        for (const phase of ['loading', 'buffering'] as const) {
            expect(deriveViewModel({ ...initial, phase }).mode).toBe('loading');
            expect(
                deriveViewModel({
                    ...initial,
                    hasRenderedFirstFrame: true,
                    phase
                }).mode
            ).toBe('playback');
        }

        expect(deriveViewModel({ ...initial, phase: 'paused' }).mode).toBe(
            'playback'
        );

        // Photo mode works cleanly when auth is null (omits accessToken without throwing)
        const unauthPhotoVm = deriveViewModel({
            ...initial,
            auth: null,
            phase: 'playing',
            session: patchPlaybackSession(createEmptySession(), {
                item: { Id: 'p-noauth', Name: 'Sunset', Type: 'Photo' },
                itemId: 'p-noauth'
            })
        });

        expect(unauthPhotoVm.mode).toBe('photo');
        expect(unauthPhotoVm.photo?.imageUrl).toBe('');
    });

    test('formats media badges, HDR labels, clock times, durations, music view model, and all v4 viewModel overlays', () => {
        expect(formatClockTime(Number.NaN, true)).toBe('');
        expect(
            formatClockTime(new Date(2026, 0, 1, 0, 5).getTime(), true)
        ).toBe('00:05');
        expect(
            formatClockTime(new Date(2026, 0, 1, 0, 5).getTime(), false)
        ).toBe('12:05 AM');
        expect(
            formatClockTime(new Date(2026, 0, 1, 9, 30).getTime(), false)
        ).toBe('9:30 AM');
        expect(
            formatClockTime(new Date(2026, 0, 1, 12, 0).getTime(), false)
        ).toBe('12:00 PM');
        expect(
            formatClockTime(new Date(2026, 0, 1, 13, 7).getTime(), false)
        ).toBe('1:07 PM');

        const sampleClockMs = new Date(2026, 0, 1, 23, 59).getTime();

        expect(formatClockTime(sampleClockMs, true)).toBe('23:59');
        expect(formatClockTime(sampleClockMs, true, 'de-DE')).toBe(
            formatLocaleClock(sampleClockMs, true, 'de-DE')
        );
        expect(formatClockTime(sampleClockMs, false, 'en-US')).toBe(
            formatLocaleClock(sampleClockMs, false, 'en-US')
        );

        expect(formatDurationMmSs(-5)).toBe('00:00');
        expect(formatDurationMmSs(Number.NaN)).toBe('00:00');
        expect(formatDurationMmSs(222)).toBe('03:42');
        expect(formatDurationMmSs(3912)).toBe('1:05:12');

        expect(buildMediaBadges(createEmptySession())).toStrictEqual([]);

        const dovi4kSession = patchPlaybackSession(createEmptySession(), {
            audioStreamIndex: 1,
            item: MOVIE,
            itemId: 'm-4k',
            mediaSource: {
                MediaStreams: [
                    {
                        Codec: 'hevc',
                        Height: 2160,
                        Type: 'Video',
                        VideoRangeType: 'DOVIWithHDR10',
                        Width: 3840
                    },
                    {
                        Channels: 6,
                        Codec: 'eac3',
                        Index: 1,
                        Type: 'Audio'
                    }
                ]
            },
            playMethod: 'DirectStream'
        });

        expect(buildMediaBadges(dovi4kSession)).toStrictEqual([
            '4K',
            'Dolby Vision',
            'HEVC',
            '5.1 E-AC-3',
            'Direct Stream'
        ]);
        expect(buildPlaybackStats(dovi4kSession)?.hdrRange).toBe(
            'Dolby Vision'
        );

        const hdr10Plus1440Session = patchPlaybackSession(
            createEmptySession(),
            {
                item: MOVIE,
                itemId: 'm-1440',
                mediaSource: {
                    MediaStreams: [
                        {
                            Codec: 'av1',
                            Height: 1440,
                            Type: 'Video',
                            VideoRangeType: 'HDR10Plus',
                            Width: 2560
                        },
                        {
                            Channels: 8,
                            Codec: 'truehd',
                            Index: 1,
                            Type: 'Audio'
                        }
                    ]
                },
                playMethod: 'DirectPlay'
            }
        );

        expect(buildMediaBadges(hdr10Plus1440Session)).toStrictEqual([
            '1440p',
            'HDR10+',
            'AV1',
            '7.1 TrueHD',
            'Direct Play'
        ]);

        const sdr1080Session = patchPlaybackSession(createEmptySession(), {
            item: MOVIE,
            itemId: 'm-1080',
            mediaSource: {
                MediaStreams: [
                    {
                        Codec: 'h264',
                        Height: 1080,
                        Type: 'Video',
                        VideoRangeType: 'SDR',
                        Width: 1920
                    },
                    {
                        Channels: 2,
                        Codec: 'aac',
                        Index: 1,
                        Type: 'Audio'
                    }
                ]
            },
            playMethod: 'DirectPlay'
        });

        expect(buildMediaBadges(sdr1080Session)).toStrictEqual([
            '1080p',
            'H.264',
            '2.0 AAC',
            'Direct Play'
        ]);

        const hlg720Session = patchPlaybackSession(createEmptySession(), {
            item: MOVIE,
            itemId: 'm-720',
            mediaSource: {
                MediaStreams: [
                    {
                        Codec: 'vp9',
                        Height: 720,
                        Type: 'Video',
                        VideoRangeType: 'HLG',
                        Width: 1280
                    },
                    {
                        Channels: 1,
                        Codec: 'opus',
                        Index: 1,
                        Type: 'Audio'
                    }
                ]
            },
            playMethod: 'Transcode'
        });

        expect(buildMediaBadges(hlg720Session)).toStrictEqual([
            '720p',
            'HLG',
            'VP9',
            '1.0 Opus',
            'Transcode'
        ]);

        const hdr10SdCustomSession = patchPlaybackSession(
            createEmptySession(),
            {
                item: MOVIE,
                itemId: 'm-sd',
                mediaSource: {
                    MediaStreams: [
                        {
                            Codec: 'mpeg4',
                            Height: 480,
                            Type: 'Video',
                            VideoRangeType: 'HDR10',
                            Width: 720
                        },
                        {
                            Channels: 4,
                            Codec: 'vorbis',
                            Index: 1,
                            Type: 'Audio'
                        }
                    ]
                },
                playMethod: null
            }
        );

        expect(buildMediaBadges(hdr10SdCustomSession)).toStrictEqual([
            'SD',
            'HDR10',
            'MPEG4',
            '4ch VORBIS'
        ]);

        const videoRangeFallbackSession = patchPlaybackSession(
            createEmptySession(),
            {
                item: MOVIE,
                itemId: 'm-range',
                mediaSource: {
                    MediaStreams: [
                        {
                            Codec: '',
                            Type: 'Video',
                            VideoRange: 'HDR'
                        },
                        {
                            Channels: 0,
                            Codec: '',
                            Index: 1,
                            Type: 'Audio'
                        }
                    ]
                }
            }
        );

        expect(buildMediaBadges(videoRangeFallbackSession)).toStrictEqual([
            'HDR10'
        ]);
        expect(
            buildMediaBadges(
                patchPlaybackSession(createEmptySession(), {
                    itemId: 'm-empty-streams',
                    mediaSource: {}
                })
            )
        ).toStrictEqual([]);

        expect(
            buildMusicViewModel(createEmptySession(), 0, [], SERVER)
        ).toBeNull();

        const flacTrack: JellyfinItem = {
            Album: 'Random Access Memories',
            AlbumArtist: 'Daft Punk',
            AlbumId: 'alb-ram',
            AlbumPrimaryImageTag: 'tag-ram',
            Artists: ['Daft Punk', 'Pharrell Williams'],
            Id: 'trk-1',
            MediaType: 'Audio',
            Name: 'Get Lucky',
            RunTimeTicks: 3_690_000_000,
            Type: 'Audio'
        };
        const musicSession = patchPlaybackSession(createEmptySession(), {
            audioStreamIndex: 0,
            canClientSeek: true,
            item: flacTrack,
            itemId: 'trk-1',
            mediaSource: {
                Container: 'flac',
                MediaStreams: [
                    {
                        BitDepth: 24,
                        Codec: 'flac',
                        Index: 0,
                        SampleRate: 96_000,
                        Type: 'Audio'
                    }
                ]
            },
            runtimeTicks: 3_690_000_000
        });
        const trackLyrics = normalizeLyrics([
            { Start: 100_000_000, Text: 'Like the legend of the phoenix' },
            { Start: 200_000_000, Text: 'All ends with beginnings' }
        ]);
        const musicVm = buildMusicViewModel(
            musicSession,
            15,
            trackLyrics,
            SERVER
        );

        expect(musicVm).toStrictEqual({
            album: 'Random Access Memories',
            artist: 'Daft Punk, Pharrell Williams',
            artworkUrl:
                'https://jellyfin.example/Items/alb-ram/Images/Primary/0?tag=tag-ram&maxWidth=600&quality=85',
            audioBadge: 'FLAC · 24-bit / 96 kHz',
            durationLabel: '06:09',
            isBuffering: false,
            isDimmed: false,
            isPaused: false,
            lyrics: {
                active: 'Like the legend of the phoenix',
                next: 'All ends with beginnings',
                previous: '',
                synced: true
            },
            positionLabel: '00:15',
            progressPercent: 4,
            repeatMode: 'RepeatNone',
            title: 'Get Lucky',
            trackCounter: null,
            upcomingTracks: [],
            year: ''
        });

        const unsyncedLyrics = normalizeLyrics([
            { Text: 'Verse 1' },
            { Text: 'Verse 2' },
            { Text: 'Chorus' },
            { Text: 'Outro' }
        ]);
        const scrolledMusicVm = buildMusicViewModel(
            musicSession,
            200,
            unsyncedLyrics,
            SERVER
        );

        expect(scrolledMusicVm?.lyrics).toStrictEqual({
            active: 'Chorus',
            next: 'Outro',
            previous: 'Verse 2',
            synced: false
        });

        const defaultAudioStreamMusicSession = patchPlaybackSession(
            createEmptySession(),
            {
                audioStreamIndex: null,
                item: flacTrack,
                itemId: 'trk-default-audio',
                mediaSource: {
                    MediaStreams: [
                        {
                            BitDepth: 16,
                            Codec: 'flac',
                            Index: 0,
                            SampleRate: 44_100,
                            Type: 'Audio'
                        }
                    ]
                },
                runtimeTicks: 3_690_000_000
            }
        );

        expect(
            buildMusicViewModel(defaultAudioStreamMusicSession, 30, [], SERVER)
                ?.audioBadge
        ).toBe('FLAC · 16-bit / 44.1 kHz');

        const minimalMusicSession = patchPlaybackSession(createEmptySession(), {
            item: {
                AlbumArtist: 'Solo Artist',
                Id: 'trk-min',
                ImageTags: { Primary: 'p-min' },
                MediaType: 'Audio',
                Type: 'Audio'
            },
            itemId: 'trk-min',
            mediaSource: { Container: 'mp3' },
            runtimeTicks: 0
        });

        expect(
            buildMusicViewModel(minimalMusicSession, 10, [], SERVER)
        ).toStrictEqual({
            album: '',
            artist: 'Solo Artist',
            artworkUrl:
                'https://jellyfin.example/Items/trk-min/Images/Primary/0?tag=p-min&maxWidth=600&quality=85',
            audioBadge: 'MP3',
            durationLabel: '00:00',
            isBuffering: false,
            isDimmed: false,
            isPaused: false,
            lyrics: null,
            positionLabel: '00:10',
            progressPercent: 0,
            repeatMode: 'RepeatNone',
            title: '',
            trackCounter: null,
            upcomingTracks: [],
            year: ''
        });

        const noMetaMusicSession = patchPlaybackSession(createEmptySession(), {
            item: { MediaType: 'Audio', RunTimeTicks: 1_000_000_000 },
            itemId: 'trk-nometa',
            runtimeTicks: 0
        });

        expect(
            buildMusicViewModel(noMetaMusicSession, 50, [], SERVER)
        ).toMatchObject({
            album: '',
            artist: '',
            artworkUrl: null,
            audioBadge: '',
            durationLabel: '01:40',
            positionLabel: '00:50',
            progressPercent: 50,
            title: ''
        });

        const initial = createInitialState();
        const auth = {
            accessToken: 'tok',
            clientVersion: '4.0.0',
            deviceId: 'dev',
            deviceName: 'TV',
            serverAddress: SERVER
        };

        const musicStateVm = deriveViewModel(
            {
                ...initial,
                ambientClock: '8:15 PM',
                auth,
                currentMediaTimeSec: 15,
                lyrics: trackLyrics,
                mediaBadgesVisibleUntilMs: 5_000,
                phase: 'playing',
                session: musicSession
            },
            2_000
        );

        expect(musicStateVm.mode).toBe('music');
        expect(musicStateVm.ambientClock).toBe('8:15 PM');
        expect('errorBanner' in musicStateVm).toBe(false);
        expect(musicStateVm.music?.title).toBe('Get Lucky');
        expect(musicStateVm.mediaBadges).toStrictEqual([]);

        const nextEpisodeWithPoster: JellyfinItem = {
            Id: 'ep-2',
            ImageTags: { Primary: 'ep2-poster' },
            IndexNumber: 2,
            MediaType: 'Video',
            Name: 'Lies',
            ParentIndexNumber: 1,
            SeriesName: 'Dark',
            Type: 'Episode'
        };
        const trickplaySample = {
            height: 180,
            offsetX: 320,
            offsetY: 0,
            tileIndex: 0,
            timestampSec: 45,
            url: 'https://jellyfin.example/Videos/m-4k/Trickplay/320/0.jpg',
            width: 320
        };
        const trickplayBlobUrl = 'blob:https://jellyfin.example/tile-0';
        const richVideoState = {
            ...initial,
            auth,
            mediaBadgesVisibleUntilMs: 10_000,
            phase: 'playing' as const,
            queue: createQueue([MOVIE, nextEpisodeWithPoster], 0),
            segmentToast: { expiresAtMs: 8_000, label: 'Skipped Intro' },
            session: patchPlaybackSession(dovi4kSession, {
                item: {
                    ...MOVIE,
                    Chapters: [
                        { Name: 'Prologue', StartPositionTicks: 0 },
                        { Name: 'The Arrival', StartPositionTicks: 300_000_000 }
                    ]
                }
            }),
            trickplayBlobUrl,
            trickplayPreview: trickplaySample,
            trickplayVisibleUntilMs: 9_000,
            upNextCountdownSec: 12
        };

        expect(
            deriveViewModel(
                { ...richVideoState, trickplayBlobUrl: null },
                7_500
            ).trickplay
        ).toBeNull();
        expect(
            deriveViewModel(
                { ...richVideoState, trickplayBlobUrl: null },
                7_500
            ).trickplayChapterName
        ).toBeNull();

        const activeOverlaysVm = deriveViewModel(richVideoState, 7_500);

        expect(activeOverlaysVm.mediaBadges).toStrictEqual([
            '4K',
            'Dolby Vision',
            'HEVC',
            '5.1 E-AC-3',
            'Direct Stream'
        ]);
        expect(activeOverlaysVm.segmentToast).toBe('Skipped Intro');
        expect(activeOverlaysVm.trickplay).toStrictEqual({
            ...trickplaySample,
            url: trickplayBlobUrl
        });
        expect(activeOverlaysVm.trickplayChapterName).toBe('The Arrival');
        expect(Object.isFrozen(activeOverlaysVm.trickplay)).toBe(true);
        expect(activeOverlaysVm.upNext).toStrictEqual({
            artworkUrl:
                'https://jellyfin.example/Items/ep-2/Images/Primary/0?tag=ep2-poster&maxWidth=320&quality=80',
            countdownSec: 12,
            subtitle: 'Dark',
            title: 'S1:E2: Lies'
        });

        const expiredOverlaysVm = deriveViewModel(richVideoState, 12_000);

        expect(expiredOverlaysVm.mediaBadges).toStrictEqual([]);
        expect(expiredOverlaysVm.segmentToast).toBeNull();
        expect(expiredOverlaysVm.trickplay).toBeNull();
        expect(expiredOverlaysVm.trickplayChapterName).toBeNull();

        const pausedAfterExpiryVm = deriveViewModel(
            { ...richVideoState, phase: 'paused' },
            12_000
        );

        expect(pausedAfterExpiryVm.mediaBadges).toHaveLength(5);

        const badgesDisabledVm = deriveViewModel(
            {
                ...richVideoState,
                preferences: {
                    ...initial.preferences,
                    showCodecBadges: false,
                    showUpNext: false
                }
            },
            7_500
        );

        expect(badgesDisabledVm.mediaBadges).toStrictEqual([]);
        expect(badgesDisabledVm.upNext).toBeNull();

        const upNextEndOfQueueVm = deriveViewModel({
            ...richVideoState,
            queue: createQueue([MOVIE], 0)
        });

        expect(upNextEndOfQueueVm.upNext).toBeNull();

        const upNextMovieBackdropVm = deriveViewModel({
            ...richVideoState,
            queue: createQueue([nextEpisodeWithPoster, MOVIE], 0)
        });

        expect(upNextMovieBackdropVm.upNext).toStrictEqual({
            artworkUrl:
                'https://jellyfin.example/Items/m-1/Images/Backdrop/0?tag=bd-1&maxWidth=320&quality=80',
            countdownSec: 12,
            subtitle: '2016  •  PG-13  •  1h 56m',
            title: 'Arrival'
        });
    });

    test('covers v4.3 formatting helpers (poster aspect, logo/poster URLs, timestamps, remaining, loading keys, upcoming tracks, audiobook, photo, live TV, pause HUD)', () => {
        expect(resolvePosterAspect(null)).toBe('portrait');
        expect(resolvePosterAspect(MOVIE)).toBe('portrait');
        expect(resolvePosterAspect({ Type: 'Episode' })).toBe('wide');
        expect(resolvePosterAspect({ Type: 'TvChannel' })).toBe('wide');
        expect(resolvePosterAspect({ Type: 'LiveTvChannel' })).toBe('wide');
        expect(resolvePosterAspect({ Type: 'MusicVideo' })).toBe('wide');
        expect(resolvePosterAspect({ Type: 'Video' })).toBe('wide');
        expect(resolvePosterAspect({ Type: 'AudioBook' })).toBe('square');
        expect(resolvePosterAspect({ MediaType: 'Book' })).toBe('square');
        expect(resolvePosterAspect({ Type: 'Audio' })).toBe('square');
        expect(resolvePosterAspect({ Type: 'MusicAlbum' })).toBe('square');
        expect(resolvePosterAspect({ Type: 'MusicArtist' })).toBe('square');
        expect(resolvePosterAspect({ Type: 'Playlist' })).toBe('square');
        expect(resolvePosterAspect({ MediaType: 'Audio' })).toBe('square');

        expect(resolveItemLogoUrl(null, SERVER)).toBeNull();
        expect(resolveItemLogoUrl(MOVIE, SERVER)).toContain(
            '/Logo/0?tag=logo-1'
        );
        expect(
            resolveItemLogoUrl(
                { ParentLogoImageTag: 'pl-2', ParentLogoItemId: 'series-2' },
                SERVER
            )
        ).toContain('/Items/series-2/Images/Logo/0?tag=pl-2');

        expect(resolveItemPosterUrl(null, SERVER)).toBeNull();
        expect(resolveItemPosterUrl({}, SERVER)).toBeNull();
        expect(resolveItemPosterUrl(MOVIE, SERVER)).toContain(
            '/Items/m-1/Images/Primary/0?tag=pri-1&maxWidth=600&quality=85'
        );
        expect(
            resolveItemPosterUrl(
                { Id: 'ep-th', ImageTags: { Thumb: 'th-1' } },
                SERVER
            )
        ).toBe(
            'https://jellyfin.example/Items/ep-th/Images/Thumb/0?tag=th-1&maxWidth=600&quality=85'
        );
        expect(
            resolveItemPosterUrl(
                { AlbumId: 'al-2', AlbumPrimaryImageTag: 'ap-2' },
                SERVER
            )
        ).toContain('/Items/al-2/Images/Primary/0?tag=ap-2&maxWidth=600');
        expect(
            resolveItemPosterUrl(
                { SeriesId: 'sr-2', SeriesPrimaryImageTag: 'sp-2' },
                SERVER
            )
        ).toContain('/Items/sr-2/Images/Primary/0?tag=sp-2&maxWidth=600');

        expect(formatTimestampLabel(-10)).toBe('0:00');
        expect(formatTimestampLabel(Number.NaN)).toBe('0:00');
        expect(formatTimestampLabel(252)).toBe('4:12');
        expect(formatTimestampLabel(3852)).toBe('1:04:12');

        expect(formatRemainingDuration(Number.NaN)).toBe('< 1m');
        expect(formatRemainingDuration(0)).toBe('< 1m');
        expect(formatRemainingDuration(45)).toBe('< 1m');
        expect(formatRemainingDuration(2520)).toBe('42m');
        expect(formatRemainingDuration(3600)).toBe('1h');
        expect(formatRemainingDuration(26_580)).toBe('7h 23m');
        expect(formatRemainingDuration(7200, 2)).toBe('1h');
        expect(formatRemainingDuration(7200, 0)).toBe('2h');

        expect(resolveLoadingStatusKey(MOVIE, true)).toBe('loadingIntro');
        expect(resolveLoadingStatusKey(null)).toBe('loadingVideo');
        expect(resolveLoadingStatusKey({ Type: 'Photo' })).toBe('loadingPhoto');
        expect(resolveLoadingStatusKey({ Type: 'AudioBook' })).toBe(
            'loadingAudiobook'
        );
        expect(resolveLoadingStatusKey({ Type: 'TvChannel' })).toBe(
            'loadingChannel'
        );
        expect(resolveLoadingStatusKey(MOVIE)).toBe('loadingMovie');
        expect(resolveLoadingStatusKey({ Type: 'Episode' })).toBe(
            'loadingEpisode'
        );
        expect(resolveLoadingStatusKey({ Type: 'Audio' })).toBe('loadingAudio');
        expect(resolveLoadingStatusKey({ MediaType: 'Audio' })).toBe(
            'loadingAudio'
        );
        expect(resolveLoadingStatusKey({ Type: 'Video' })).toBe('loadingVideo');

        const trkA: JellyfinItem = {
            AlbumId: 'al-a',
            AlbumPrimaryImageTag: 'ap-a',
            Artists: ['Artist A'],
            Id: 't-a',
            Name: 'Track A',
            RunTimeTicks: 1_800_000_000
        };
        const trkB: JellyfinItem = {
            AlbumArtist: 'Artist B',
            Id: 't-b',
            Name: 'Track B',
            RunTimeTicks: 2_400_000_000
        };
        const trkC: JellyfinItem = {
            Id: 't-c'
        };

        expect(
            buildUpcomingTracks(createEmptyQueue(), 'RepeatNone', SERVER)
        ).toStrictEqual([]);
        expect(
            buildUpcomingTracks(createQueue([trkA], 0), 'RepeatAll', SERVER)
        ).toStrictEqual([]);
        expect(
            buildUpcomingTracks(
                { currentIndex: -1, items: [trkA, trkB] },
                'RepeatNone',
                SERVER
            )
        ).toStrictEqual([]);
        expect(
            buildUpcomingTracks(
                { currentIndex: 5, items: [trkA, trkB] },
                'RepeatAll',
                SERVER
            )
        ).toStrictEqual([]);
        expect(
            buildUpcomingTracks(
                createQueue([trkA, trkB], 0),
                'RepeatNone',
                SERVER,
                0
            )
        ).toStrictEqual([]);

        const trackQueueAtTail = createQueue([trkA, trkB, trkC], 2);

        expect(
            buildUpcomingTracks(trackQueueAtTail, 'RepeatNone', SERVER)
        ).toStrictEqual([]);
        expect(
            buildUpcomingTracks(trackQueueAtTail, 'RepeatAll', SERVER)
        ).toStrictEqual([
            {
                artist: 'Artist A',
                artworkUrl:
                    'https://jellyfin.example/Items/al-a/Images/Primary/0?tag=ap-a&maxWidth=600&quality=85',
                durationLabel: '03:00',
                title: 'Track A'
            },
            {
                artist: 'Artist B',
                artworkUrl: null,
                durationLabel: '04:00',
                title: 'Track B'
            }
        ]);

        const trackQueueAtHead = createQueue([trkA, trkB, trkC], 0);

        expect(
            buildUpcomingTracks(trackQueueAtHead, 'RepeatNone', SERVER, 2)
        ).toStrictEqual([
            {
                artist: 'Artist B',
                artworkUrl: null,
                durationLabel: '04:00',
                title: 'Track B'
            },
            {
                artist: '',
                artworkUrl: null,
                durationLabel: '',
                title: ''
            }
        ]);

        expect(
            buildAudiobookViewModel(createEmptySession(), 0, SERVER)
        ).toBeNull();

        const bookItem: JellyfinItem = {
            Album: 'Dune',
            Artists: ['Frank Herbert'],
            Chapters: [
                { Name: 'Chapter 2', StartPositionTicks: 3_600_000_000 },
                { Name: 'Chapter 1', StartPositionTicks: 600_000_000 }
            ],
            Id: 'book-1',
            ImageTags: { Primary: 'bk-1' },
            MediaType: 'Audio',
            Name: 'Dune Unabridged',
            RunTimeTicks: 36_000_000_000,
            Type: 'AudioBook'
        };
        const bookSession = patchPlaybackSession(createEmptySession(), {
            canClientSeek: true,
            item: bookItem,
            itemId: 'book-1',
            playbackRate: 1.5,
            runtimeTicks: 36_000_000_000
        });

        expect(
            buildAudiobookViewModel(bookSession, 210, SERVER, {
                isBuffering: true,
                isDimmed: true,
                isPaused: true,
                locale: 'en',
                playbackRate: 1.5
            })
        ).toStrictEqual({
            author: 'Frank Herbert',
            chapterName: 'Chapter 1',
            chapterProgressPercent: 50,
            coverUrl:
                'https://jellyfin.example/Items/book-1/Images/Primary/0?tag=bk-1&maxWidth=600&quality=85',
            durationLabel: '1:00:00',
            isBuffering: true,
            isDimmed: true,
            isPaused: true,
            positionLabel: '3:30',
            progressPercent: 6,
            remainingLabel: '38m remaining',
            speedLabel: '1.5x',
            title: 'Dune Unabridged'
        });

        expect(
            buildAudiobookViewModel(bookSession, 10, SERVER)
                ?.chapterProgressPercent
        ).toBeNull();

        const minimalBookSession = patchPlaybackSession(createEmptySession(), {
            item: {
                Album: 'Fallback Book',
                AlbumArtist: 'Narrator',
                Chapters: [{ Name: 'Only', StartPositionTicks: 0 }],
                Type: 'AudioBook'
            },
            runtimeTicks: 0
        });
        const minimalBookVm = buildAudiobookViewModel(
            minimalBookSession,
            0,
            SERVER
        );

        expect(minimalBookVm).toMatchObject({
            author: 'Narrator',
            chapterProgressPercent: null,
            remainingLabel: '',
            speedLabel: '1x',
            title: 'Fallback Book'
        });

        const emptyBookSession = patchPlaybackSession(createEmptySession(), {
            item: {
                RunTimeTicks: 600_000_000,
                Type: 'AudioBook'
            },
            runtimeTicks: 0
        });

        expect(
            buildAudiobookViewModel(emptyBookSession, 0, SERVER, {
                playbackRate: 0
            })
        ).toMatchObject({
            author: '',
            chapterProgressPercent: null,
            speedLabel: '1x',
            title: ''
        });

        expect(
            buildPhotoViewModel(null, SERVER, {
                captionVisible: false,
                isPaused: false,
                kenBurns: true,
                queue: createEmptyQueue(),
                repeatMode: 'RepeatNone'
            })
        ).toBeNull();

        const photo1: JellyfinItem = {
            Album: 'Alps Trip',
            Id: 'ph-1',
            ImageTags: { Primary: 'phtag-1' },
            MediaType: 'Photo',
            Name: 'Summit View',
            PremiereDate: '2025-08-14T10:00:00Z',
            Type: 'Photo'
        };
        const photo2: JellyfinItem = {
            Id: 'ph-2',
            MediaType: 'Photo',
            ProductionYear: 2024,
            Type: 'Photo'
        };
        const photo3: JellyfinItem = {
            Id: 'ph-3',
            PremiereDate: 'not-a-date',
            Type: 'Photo'
        };
        const photoQueue = createQueue([photo1, photo2, photo3], 0);

        expect(
            buildPhotoViewModel(photo1, SERVER, {
                accessToken: 'tok',
                captionVisible: true,
                isPaused: false,
                kenBurns: true,
                queue: photoQueue,
                repeatMode: 'RepeatNone'
            })
        ).toStrictEqual({
            album: 'Alps Trip',
            captionVisible: true,
            dateTaken: 'Aug 14, 2025',
            imageUrl:
                'https://jellyfin.example/Items/ph-1/Images/Primary/0?tag=phtag-1&maxWidth=1920&quality=85',
            indexLabel: '1 / 3',
            isPaused: false,
            kenBurns: true,
            nextImageUrl:
                'https://jellyfin.example/Items/ph-2/Download?ApiKey=tok',
            title: 'Summit View'
        });

        const photoNoToken = buildPhotoViewModel(photo2, SERVER, {
            captionVisible: false,
            isPaused: true,
            kenBurns: false,
            queue: createQueue([photo2, photo3], 0),
            repeatMode: 'RepeatNone'
        });

        expect(photoNoToken).toStrictEqual({
            album: '',
            captionVisible: false,
            dateTaken: '2024',
            imageUrl: '',
            indexLabel: '1 / 2',
            isPaused: true,
            kenBurns: false,
            nextImageUrl: null,
            title: ''
        });

        const photoNoIdEmptyQueue = buildPhotoViewModel(
            { PremiereDate: 'invalid', Type: 'Photo' },
            SERVER,
            {
                captionVisible: false,
                isPaused: false,
                kenBurns: false,
                queue: createEmptyQueue(),
                repeatMode: 'RepeatOne'
            }
        );

        expect(photoNoIdEmptyQueue).toMatchObject({
            dateTaken: '',
            imageUrl: '',
            indexLabel: '',
            nextImageUrl: null
        });

        expect(buildLiveTvViewModel(null, SERVER, 0)).toBeNull();

        const progStartMs = Date.UTC(2026, 0, 1, 18, 0, 0);
        const progMidMs = Date.UTC(2026, 0, 1, 18, 30, 0);
        const progEndMs = Date.UTC(2026, 0, 1, 19, 0, 0);
        const liveChannel: JellyfinItem = {
            ChannelName: 'ABC 7 HD',
            ChannelNumber: ' 7.1 ',
            CurrentProgram: {
                EndDate: new Date(progEndMs).toISOString(),
                Name: 'Evening News',
                PremiereDate: new Date(progStartMs).toISOString()
            },
            Id: 'ch-7',
            ImageTags: { Logo: 'ch-logo' },
            Name: 'Fallback Channel',
            Type: 'TvChannel'
        };
        const liveTvVm = buildLiveTvViewModel(
            liveChannel,
            SERVER,
            progMidMs,
            true,
            'en'
        );

        expect(liveTvVm).toMatchObject({
            channelLogoUrl:
                'https://jellyfin.example/Items/ch-7/Images/Logo/0?tag=ch-logo&maxWidth=800&quality=85',
            channelName: 'ABC 7 HD',
            channelNumber: '7.1',
            isLive: true,
            programProgressPercent: 50,
            programTitle: 'Evening News'
        });
        expect(liveTvVm?.programTimeRange).toContain('–');

        const liveMinimal = buildLiveTvViewModel(
            {
                ChannelNumber: '   ',
                Id: 'ch-min',
                ImageTags: { Primary: 'ch-pri' },
                Type: 'TvChannel'
            },
            SERVER,
            progMidMs
        );

        expect(liveMinimal).toStrictEqual({
            channelLogoUrl:
                'https://jellyfin.example/Items/ch-min/Images/Primary/0?tag=ch-pri&maxWidth=600&quality=85',
            channelName: '',
            channelNumber: null,
            isLive: true,
            programProgressPercent: null,
            programTimeRange: '',
            programTitle: ''
        });

        expect(
            buildPauseHudViewModel(createEmptySession(), 0, SERVER, {
                isDimmed: false,
                isSyncPlay: false,
                playbackRate: 1
            })
        ).toBeNull();

        const pauseMovieSession = patchPlaybackSession(createEmptySession(), {
            canClientSeek: true,
            item: {
                ...MOVIE,
                Chapters: [{ Name: 'Opening', StartPositionTicks: 0 }]
            },
            runtimeTicks: 69_600_000_000
        });

        expect(
            buildPauseHudViewModel(pauseMovieSession, 1740, SERVER, {
                cinemaIntroFeatureTitle: 'Arrival',
                isDimmed: true,
                isSyncPlay: true,
                locale: 'en',
                playbackRate: 1.25
            })
        ).toStrictEqual({
            chapterName: 'Opening',
            chapters: [],
            cinemaIntroLabel: 'Cinema Intro · Up next: Arrival',
            durationLabel: '1:56:00',
            endsAtLabel: '',
            isDimmed: true,
            isLive: false,
            isSyncPlay: true,
            logoUrl:
                'https://jellyfin.example/Items/m-1/Images/Logo/0?tag=logo-1&maxWidth=800&quality=85',
            playbackRateLabel: '1.25x',
            positionLabel: '29:00',
            progressPercent: 25,
            remainingLabel: '-1:09:36',
            sleepTimerLabel: null,
            style: 'rich',
            subtitle: '2016  •  PG-13  •  1h 56m',
            subtitleOffsetLabel: null,
            title: 'Arrival',
            transcodeReasonLabel: null
        });

        const pauseEpisodeSession = patchPlaybackSession(createEmptySession(), {
            item: {
                IndexNumber: 4,
                Name: 'Lies',
                ParentIndexNumber: 1,
                SeriesName: 'Dark',
                Type: 'Episode'
            },
            runtimeTicks: 0
        });

        expect(
            buildPauseHudViewModel(pauseEpisodeSession, 0, SERVER, {
                isDimmed: false,
                isSyncPlay: false,
                playbackRate: 1
            })
        ).toMatchObject({
            cinemaIntroLabel: null,
            isLive: false,
            playbackRateLabel: null,
            progressPercent: 0,
            subtitle: 'Dark',
            title: 'S1:E4: Lies'
        });

        const pauseLiveSession = patchPlaybackSession(createEmptySession(), {
            item: liveChannel,
            mediaSource: { IsInfiniteStream: true }
        });

        expect(
            buildPauseHudViewModel(pauseLiveSession, 30, SERVER, {
                isDimmed: false,
                isSyncPlay: false,
                playbackRate: 1
            })
        ).toMatchObject({
            durationLabel: '',
            isLive: true,
            positionLabel: '',
            progressPercent: 0
        });

        const fullMusicVm = buildMusicViewModel(
            patchPlaybackSession(createEmptySession(), {
                item: { ...trkA, ProductionYear: 2021 },
                runtimeTicks: 1_800_000_000
            }),
            30,
            [],
            SERVER,
            {
                isBuffering: true,
                isDimmed: true,
                isPaused: true,
                locale: 'en',
                queue: createQueue([trkA, trkB], 0),
                repeatMode: 'RepeatAll'
            }
        );

        expect(fullMusicVm).toMatchObject({
            isBuffering: true,
            isDimmed: true,
            isPaused: true,
            repeatMode: 'RepeatAll',
            trackCounter: 'Track 1 of 2',
            year: '2021'
        });
        expect(fullMusicVm?.upcomingTracks).toHaveLength(1);
    });

    test('localizes continuing Series yearPresent and photo capture dates across en/de/es/fr', () => {
        const continuingSeries: JellyfinItem = {
            OfficialRating: 'TV-MA',
            ProductionYear: 2022,
            Status: 'Continuing',
            Type: 'Series'
        };

        expect(formatMiscInfo(continuingSeries, 'en')).toBe(
            '2022 - Present  •  TV-MA'
        );
        expect(formatMiscInfo(continuingSeries, 'de')).toBe(
            '2022 - Heute  •  TV-MA'
        );
        expect(formatMiscInfo(continuingSeries, 'es')).toBe(
            '2022 - Presente  •  TV-MA'
        );
        expect(formatMiscInfo(continuingSeries, 'fr')).toBe(
            '2022 - En cours  •  TV-MA'
        );

        const photoItem: JellyfinItem = {
            Id: 'p-loc',
            ImageTags: { Primary: 'pt-loc' },
            MediaType: 'Photo',
            Name: 'Alps',
            PremiereDate: '2024-05-15T12:00:00Z',
            Type: 'Photo'
        };
        const queue = createQueue([photoItem], 0);
        const dePhoto = buildPhotoViewModel(photoItem, SERVER, {
            captionVisible: true,
            isPaused: false,
            kenBurns: false,
            locale: 'de',
            queue,
            repeatMode: 'RepeatNone'
        });
        const dePhotoCached = buildPhotoViewModel(photoItem, SERVER, {
            captionVisible: true,
            isPaused: false,
            kenBurns: false,
            locale: 'de',
            queue,
            repeatMode: 'RepeatNone'
        });
        const esPhoto = buildPhotoViewModel(photoItem, SERVER, {
            captionVisible: true,
            isPaused: false,
            kenBurns: false,
            locale: 'es',
            queue,
            repeatMode: 'RepeatNone'
        });
        const frPhoto = buildPhotoViewModel(photoItem, SERVER, {
            captionVisible: true,
            isPaused: false,
            kenBurns: false,
            locale: 'fr',
            queue,
            repeatMode: 'RepeatNone'
        });

        expect(dePhoto?.dateTaken).toBe(
            new Intl.DateTimeFormat('de', {
                day: 'numeric',
                month: 'short',
                timeZone: 'UTC',
                year: 'numeric'
            }).format(new Date('2024-05-15T12:00:00Z'))
        );
        expect(dePhotoCached?.dateTaken).toBe(dePhoto?.dateTaken);
        expect(esPhoto?.dateTaken).toBe(
            new Intl.DateTimeFormat('es', {
                day: 'numeric',
                month: 'short',
                timeZone: 'UTC',
                year: 'numeric'
            }).format(new Date('2024-05-15T12:00:00Z'))
        );
        expect(frPhoto?.dateTaken).toBe(
            new Intl.DateTimeFormat('fr', {
                day: 'numeric',
                month: 'short',
                timeZone: 'UTC',
                year: 'numeric'
            }).format(new Date('2024-05-15T12:00:00Z'))
        );
    });
});
