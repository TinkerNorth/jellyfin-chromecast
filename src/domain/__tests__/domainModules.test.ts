import { describe, expect, test } from 'vitest';
import type { JellyfinItem, MediaSourceInfo } from '../../jellyfin/types';
import {
    buildPlaybackStats,
    buildUpNextPreview,
    formatDisplayName,
    formatMiscInfo,
    formatRunningTime,
    resolveBackdropImageUrl,
    resolveCriticVerdict,
    resolveLogoImageUrl,
    resolvePlayedIndicator,
    resolvePrimaryImageUrl,
    resolveProgressBarState
} from '../formatting';
import {
    buildExternalSubtitleTracks,
    buildStreamInfo,
    getStreamByIndex,
    isDirectPlayEligible,
    isHlsMediaSource,
    resolveHlsSegmentFormat,
    resolveInitialActiveTrackIds,
    secondsToTicks,
    selectOptimalMediaSource,
    ticksToSeconds
} from '../mediaSource';
import { buildMediaLoadSpec, buildMediaMetadataSpec } from '../metadata';
import {
    advanceQueue,
    createEmptyQueue,
    createQueue,
    enqueueItems,
    getCurrentQueueItem,
    getNextQueueItem,
    hasNextQueueItem,
    hasPreviousQueueItem,
    retreatQueue
} from '../queue';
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
import { createInitialState } from '../state';
import {
    resolveSubtitleFontScale,
    resolveSubtitleSwitchAction,
    resolveTextTrackStyle
} from '../subtitles';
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

describe('queue module', () => {
    test('handles empty, creation clamping, enqueue, advance/retreat, and repeat modes immutably', () => {
        const empty = createEmptyQueue();

        expect(getCurrentQueueItem(empty)).toBeNull();
        expect(getNextQueueItem(empty, 'RepeatNone')).toBeNull();
        expect(hasNextQueueItem(empty, 'RepeatNone')).toBe(false);
        expect(hasPreviousQueueItem(empty)).toBe(false);
        expect(retreatQueue(empty).item).toBeNull();
        expect(createQueue([])).toBe(empty);

        const q = createQueue([MOVIE, { Id: 'm-2', Name: 'B' }], 99);

        expect(q.currentIndex).toBe(1);
        expect(getNextQueueItem(q, 'RepeatNone')).toBeNull();
        expect(getNextQueueItem(q, 'RepeatAll')?.index).toBe(0);
        expect(getNextQueueItem(q, 'RepeatOne')?.index).toBe(1);

        const back = retreatQueue(q);

        expect(back.queue.currentIndex).toBe(0);
        expect(back.item?.Id).toBe('m-1');
        expect(q.currentIndex).toBe(1);

        const grown = enqueueItems(back.queue, [{ Id: 'm-3', Name: 'C' }]);

        expect(grown.items).toHaveLength(3);
        expect(enqueueItems(grown, [])).toBe(grown);

        const next = advanceQueue(grown, 'RepeatNone');

        expect(next.queue.currentIndex).toBe(1);
        expect(next.item?.Id).toBe('m-2');
        expect(
            getNextQueueItem({ currentIndex: -1, items: [MOVIE] }, 'RepeatNone')
                ?.index
        ).toBe(0);
    });
});

describe('subtitles module', () => {
    test('resolves subtitle switch actions, font scales, and CAF text track styles', () => {
        const ext = { DeliveryMethod: 'External' as const, Index: 2 };
        const enc = { DeliveryMethod: 'Encode' as const, Index: 3 };

        expect(resolveSubtitleSwitchAction(undefined, -1, undefined)).toEqual({
            kind: 'disable-text-track'
        });
        expect(resolveSubtitleSwitchAction(enc, -1, undefined)).toEqual({
            kind: 'reload-stream',
            subtitleStreamIndex: -1
        });
        expect(resolveSubtitleSwitchAction(undefined, 9, undefined)).toEqual({
            kind: 'noop'
        });
        expect(resolveSubtitleSwitchAction(undefined, 2, ext)).toEqual({
            kind: 'activate-text-track',
            trackIndex: 2
        });
        expect(resolveSubtitleSwitchAction(enc, 2, ext)).toEqual({
            kind: 'reload-stream',
            subtitleStreamIndex: 2
        });
        expect(resolveSubtitleSwitchAction(ext, 3, enc)).toEqual({
            kind: 'reload-stream',
            subtitleStreamIndex: 3
        });

        expect(resolveSubtitleFontScale('smaller')).toBe(0.75);
        expect(resolveSubtitleFontScale('small')).toBe(0.9);
        expect(resolveSubtitleFontScale('large')).toBe(1.2);
        expect(resolveSubtitleFontScale('extralarge')).toBe(1.4);
        expect(resolveSubtitleFontScale('medium')).toBe(1);
        expect(resolveSubtitleFontScale(null)).toBe(1);

        const styled = resolveTextTrackStyle({
            dropShadow: 'uniform',
            fontSize: 'large',
            textBackground: '#112233',
            textColor: '#FAFAFA'
        });

        expect(styled).toStrictEqual({
            backgroundColor: '#112233FF',
            edgeColor: '#000000FF',
            edgeType: 'OUTLINE',
            fontFamily: 'sans-serif',
            fontScale: 1.2,
            foregroundColor: '#FAFAFAFF',
            windowColor: '#00000000',
            windowType: 'NONE'
        });

        const defaults = resolveTextTrackStyle(undefined);

        expect(defaults.edgeType).toBe('DROP_SHADOW');
        expect(defaults.fontScale).toBe(1);
    });
});

describe('mediaSource and metadata modules', () => {
    test('selects optimal source without mutating DTOs and builds DirectStream, HLS, and progressive StreamInfo', () => {
        expect(ticksToSeconds(20_000_000)).toBe(2);
        expect(secondsToTicks(2.5)).toBe(25_000_000);

        const fileSource: MediaSourceInfo = {
            Id: 'file-1',
            Protocol: 'File',
            SupportsDirectPlay: true,
            SupportsDirectStream: false,
            SupportsTranscoding: true
        };
        const headerSource: MediaSourceInfo = {
            Id: 'hdr-1',
            Protocol: 'Http',
            RequiredHttpHeaders: { 'X-Custom': '1' },
            SupportsDirectPlay: true,
            SupportsDirectStream: true,
            SupportsTranscoding: true
        };

        expect(isDirectPlayEligible(fileSource)).toBe(false);
        expect(isDirectPlayEligible(headerSource)).toBe(false);
        expect(
            isDirectPlayEligible({ Protocol: 'Http', RequiredHttpHeaders: {} })
        ).toBe(true);

        const chosen = selectOptimalMediaSource([fileSource, headerSource]);

        expect(chosen?.Id).toBe('hdr-1');
        expect(chosen?.SupportsDirectPlay).toBe(false);
        expect(fileSource.SupportsDirectPlay).toBe(true);
        expect(selectOptimalMediaSource([])).toBeNull();

        const hlsSource: MediaSourceInfo = {
            Container: 'mkv',
            DefaultAudioStreamIndex: 1,
            DefaultSubtitleStreamIndex: null,
            Id: 'hls-1',
            MediaStreams: [
                {
                    DeliveryMethod: 'External',
                    DeliveryUrl: '/subs/en.vtt',
                    DisplayTitle: 'English',
                    Index: 2,
                    Language: 'eng',
                    Type: 'Subtitle'
                },
                {
                    DeliveryMethod: 'External',
                    DeliveryUrl: 'https://cdn.example/fr.vtt',
                    Index: 3,
                    IsExternalUrl: true,
                    Type: 'Subtitle'
                }
            ],
            RunTimeTicks: 36_000_000_000,
            SupportsDirectPlay: false,
            SupportsDirectStream: false,
            SupportsTranscoding: true,
            TranscodingContainer: 'mp4',
            TranscodingSubProtocol: 'hls',
            TranscodingUrl: '/videos/m-1/main.m3u8'
        };

        expect(isHlsMediaSource(hlsSource)).toBe(true);
        expect(resolveHlsSegmentFormat(hlsSource)).toBe('FMP4');
        expect(
            resolveHlsSegmentFormat({
                TranscodingContainer: 'ts',
                TranscodingSubProtocol: 'hls'
            })
        ).toBe('TS');
        expect(resolveHlsSegmentFormat(fileSource)).toBeNull();
        expect(resolveInitialActiveTrackIds(null)).toStrictEqual([]);
        expect(resolveInitialActiveTrackIds(-1)).toStrictEqual([]);
        expect(resolveInitialActiveTrackIds(2)).toStrictEqual([2]);

        const tracks = buildExternalSubtitleTracks(hlsSource, SERVER);

        expect(tracks).toHaveLength(2);
        expect(tracks[0].contentId).toBe(
            'https://jellyfin.example/subs/en.vtt'
        );
        expect(tracks[1].contentId).toBe('https://cdn.example/fr.vtt');
        expect(
            getStreamByIndex(hlsSource.MediaStreams ?? [], 'Subtitle', 2)?.Index
        ).toBe(2);

        const hlsInfo = buildStreamInfo(
            MOVIE,
            hlsSource,
            600_000_000,
            SERVER,
            'tok'
        );

        expect(hlsInfo.playMethod).toBe('Transcode');
        expect(hlsInfo.contentType).toBe('application/x-mpegurl');
        expect(hlsInfo.hlsSegmentFormat).toBe('FMP4');
        expect(hlsInfo.canClientSeek).toBe(true);

        const loadSpec = buildMediaLoadSpec('ps-1', MOVIE, hlsInfo, SERVER);

        expect(loadSpec.activeTrackIds).toStrictEqual([]);
        expect(loadSpec.currentTime).toBe(60);
        expect(loadSpec.duration).toBe(3600);
        expect(loadSpec.metadata.kind).toBe('movie');
        expect(loadSpec.metadata.posterUrl).toContain(
            '/Items/m-1/Images/Primary/0?tag=pri-1'
        );

        const progressive = buildStreamInfo(
            MOVIE,
            {
                Id: 'prog-1',
                SupportsTranscoding: true,
                TranscodingContainer: 'mp4',
                TranscodingSubProtocol: 'http',
                TranscodingUrl: '/videos/m-1/stream.mp4'
            },
            300_000_000,
            SERVER,
            'tok'
        );

        expect(progressive.canClientSeek).toBe(false);
        expect(progressive.playerStartPositionTicks).toBe(0);
        expect(progressive.startPositionTicks).toBe(300_000_000);

        const audioDirect = buildStreamInfo(
            { Id: 'song-1', MediaType: 'Audio', Type: 'Audio' },
            {
                Container: 'mp3',
                Id: 'a-1',
                Protocol: 'Http',
                SupportsDirectPlay: true
            },
            0,
            SERVER,
            'tok'
        );

        expect(audioDirect.playMethod).toBe('DirectPlay');
        expect(audioDirect.contentType).toBe('audio/mpeg');
        expect(audioDirect.url).toContain('/Audio/song-1/stream.mp3?');

        expect(
            buildMediaMetadataSpec(
                {
                    IndexNumber: 4,
                    Name: 'Pilot',
                    ParentIndexNumber: 1,
                    SeriesId: 's-1',
                    SeriesName: 'Dark',
                    SeriesPrimaryImageTag: 'sp-1',
                    Type: 'Episode'
                },
                SERVER
            ).kind
        ).toBe('tvShow');
        expect(
            buildMediaMetadataSpec(
                {
                    Album: 'Kind of Blue',
                    AlbumId: 'al-1',
                    AlbumPrimaryImageTag: 'ap-1',
                    Artists: ['Miles Davis'],
                    Name: 'So What',
                    Type: 'Audio'
                },
                SERVER
            ).kind
        ).toBe('music');
        expect(
            buildMediaMetadataSpec({ Name: 'Pic', Type: 'Photo' }, SERVER).kind
        ).toBe('photo');
        expect(
            buildMediaMetadataSpec({ Name: 'Other', Type: 'Video' }, SERVER)
                .kind
        ).toBe('generic');
    });
});

describe('reporting, formatting, and viewModel modules', () => {
    test('computes server-seek ticks, reporting payloads, and throttle windows', () => {
        const empty = createEmptySession();

        expect(computePositionTicks(empty, -5)).toBe(0);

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

        const sender = buildSenderReportingData(session, params, 'Video');

        expect(sender.NextMediaType).toBe('Video');
        expect(sender.PlayState.RepeatMode).toBe('RepeatAll');

        const t0 = createProgressThrottleState();
        const d1 = evaluateProgressThrottle(t0, 5_000);

        expect(d1.reportToSender).toBe(true);
        expect(d1.reportToServer).toBe(true);

        const d2 = evaluateProgressThrottle(d1.nextState, 5_500);

        expect(d2.reportToSender).toBe(false);

        const d3 = evaluateProgressThrottle(d2.nextState, 6_100);

        expect(d3.reportToSender).toBe(true);
        expect(d3.reportToServer).toBe(false);

        const stats = buildPlaybackStats(session);

        expect(stats).toStrictEqual({
            audioCodec: 'AAC',
            bitrateMbps: '15.0 Mbps',
            container: 'MP4',
            playMethod: 'Transcode',
            playSessionId: 'ps-1',
            resolution: '3840×2160',
            subtitle: 'English',
            videoCodec: 'HEVC'
        });
        expect(buildPlaybackStats(empty)).toBeNull();
    });

    test('formats titles, runtimes, misc info, badges, up-next previews, and viewModel modes', () => {
        expect(resolvePrimaryImageUrl(MOVIE, SERVER)).toContain('pri-1');
        expect(resolveBackdropImageUrl(MOVIE, SERVER)).toContain('bd-1');
        expect(resolveBackdropImageUrl(null, SERVER)).toBeNull();
        expect(resolveLogoImageUrl(MOVIE, SERVER)).toContain('logo-1');
        expect(formatDisplayName(MOVIE)).toBe('Arrival');
        expect(
            formatDisplayName({
                IndexNumber: 2,
                IndexNumberEnd: 3,
                Name: 'Two-Parter',
                ParentIndexNumber: 1,
                Type: 'Episode'
            })
        ).toBe('S1:E2-3: Two-Parter');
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

        expect(resolvePlayedIndicator({ UserData: { Played: true } })).toEqual({
            kind: 'played'
        });
        expect(
            resolvePlayedIndicator({ UserData: { UnplayedItemCount: 7 } })
        ).toEqual({ count: 7, kind: 'count' });
        expect(resolvePlayedIndicator({})).toEqual({ kind: 'hidden' });
        expect(resolveProgressBarState(MOVIE)).toEqual({
            percentage: 43,
            visible: true
        });
        expect(resolveProgressBarState({})).toEqual({
            percentage: 0,
            visible: false
        });
        expect(resolveCriticVerdict(85)).toBe('fresh');
        expect(resolveCriticVerdict(40)).toBe('rotten');
        expect(resolveCriticVerdict(null)).toBeNull();

        const preview = buildUpNextPreview(MOVIE, SERVER);

        expect(preview?.title).toBe('Arrival');
        expect(buildUpNextPreview(null, SERVER)).toBeNull();

        const initial = createInitialState();

        expect(deriveViewModel(initial).mode).toBe('waiting');
        expect(
            deriveViewModel({
                ...initial,
                pendingItem: MOVIE,
                phase: 'resolving'
            }).mode
        ).toBe('loading');
        expect(
            deriveViewModel({
                ...initial,
                details: {
                    backdropUrl: null,
                    item: MOVIE,
                    logoUrl: null,
                    posterUrl: null
                },
                overlayIntent: 'details',
                phase: 'idle'
            }).mode
        ).toBe('details');
        expect(
            deriveViewModel({
                ...initial,
                overlayIntent: 'details',
                phase: 'playing',
                session: patchPlaybackSession(createEmptySession(), {
                    item: MOVIE,
                    itemId: 'm-1'
                })
            }).mode
        ).toBe('playback');
    });
});
