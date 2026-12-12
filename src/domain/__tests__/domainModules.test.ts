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
import {
    buildMediaLoadSpec,
    buildMediaMetadataSpec,
    resolveMetadataPosterUrl
} from '../metadata';
import {
    advanceQueue,
    createEmptyQueue,
    createQueue,
    enqueueItems,
    getCurrentQueueItem,
    getNextQueueItem,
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
        expect(hasPreviousQueueItem(empty)).toBe(false);
        expect(retreatQueue(empty).item).toBeNull();
        expect(advanceQueue(empty, 'RepeatNone')).toStrictEqual({
            item: null,
            queue: empty
        });
        expect(createQueue([])).toBe(empty);

        const q = createQueue([MOVIE, { Id: 'm-2', Name: 'B' }], 99);

        expect(q.currentIndex).toBe(1);
        expect(getNextQueueItem(q, 'RepeatNone')).toBeNull();
        expect(advanceQueue(q, 'RepeatNone')).toStrictEqual({
            item: null,
            queue: q
        });
        expect(getNextQueueItem(q, 'RepeatAll')?.index).toBe(0);
        expect(getNextQueueItem(q, 'RepeatOne')?.index).toBe(1);

        const back = retreatQueue(q);

        expect(back.queue.currentIndex).toBe(0);
        expect(back.item?.Id).toBe('m-1');
        expect(q.currentIndex).toBe(1);
        expect(hasPreviousQueueItem(back.queue)).toBe(false);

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

    test('sanitizes negative, fractional, NaN, and out-of-range queue indices safely', () => {
        const items: readonly JellyfinItem[] = [
            MOVIE,
            { Id: 'm-2', Name: 'B' },
            { Id: 'm-3', Name: 'C' }
        ];

        expect(createQueue(items, -5).currentIndex).toBe(0);
        expect(createQueue(items, 1.9).currentIndex).toBe(1);
        expect(createQueue(items, Number.NaN).currentIndex).toBe(0);
        expect(createQueue(items, Number.POSITIVE_INFINITY).currentIndex).toBe(
            0
        );
        expect(getCurrentQueueItem({ currentIndex: 10, items })).toBeNull();
    });
});

describe('subtitles module', () => {
    test('resolves subtitle switch actions for external, encoded, missing, and disabled targets', () => {
        const ext = { DeliveryMethod: 'External' as const, Index: 2 };
        const enc = { DeliveryMethod: 'Encode' as const, Index: 3 };
        const embed = { DeliveryMethod: 'Embed' as const, Index: 4 };

        expect(resolveSubtitleSwitchAction(undefined, -1, undefined)).toEqual({
            kind: 'disable-text-track'
        });
        expect(resolveSubtitleSwitchAction(undefined, null, undefined)).toEqual(
            {
                kind: 'disable-text-track'
            }
        );
        expect(resolveSubtitleSwitchAction(enc, -1, undefined)).toEqual({
            kind: 'reload-stream',
            subtitleStreamIndex: -1
        });
        expect(resolveSubtitleSwitchAction(enc, null, undefined)).toEqual({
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
        expect(resolveSubtitleSwitchAction(ext, 4, embed)).toEqual({
            kind: 'reload-stream',
            subtitleStreamIndex: 4
        });
    });

    test('maps font scales and CAF text track styles including fallback shadow and alpha hex values', () => {
        expect(resolveSubtitleFontScale('smaller')).toBe(0.75);
        expect(resolveSubtitleFontScale('small')).toBe(0.9);
        expect(resolveSubtitleFontScale('LARGE')).toBe(1.2);
        expect(resolveSubtitleFontScale('ExtraLarge')).toBe(1.4);
        expect(resolveSubtitleFontScale('medium')).toBe(1);
        expect(resolveSubtitleFontScale('')).toBe(1);
        expect(resolveSubtitleFontScale(null)).toBe(1);
        expect(resolveSubtitleFontScale(undefined)).toBe(1);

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

        const withAlphaAndUnknownShadow = resolveTextTrackStyle({
            dropShadow: 'unrecognized',
            fontSize: 'small',
            textBackground: '#11223380',
            textColor: '#AABBCCEE'
        });

        expect(withAlphaAndUnknownShadow.edgeType).toBe('DROP_SHADOW');
        expect(withAlphaAndUnknownShadow.backgroundColor).toBe('#11223380');
        expect(withAlphaAndUnknownShadow.foregroundColor).toBe('#AABBCCEE');

        expect(
            resolveTextTrackStyle({ dropShadow: 'depressed' }).edgeType
        ).toBe('DEPRESSED');
        expect(resolveTextTrackStyle({ dropShadow: 'raised' }).edgeType).toBe(
            'RAISED'
        );
        expect(resolveTextTrackStyle({ dropShadow: 'none' }).edgeType).toBe(
            'NONE'
        );

        const defaults = resolveTextTrackStyle(undefined);

        expect(defaults.edgeType).toBe('DROP_SHADOW');
        expect(defaults.fontScale).toBe(1);
        expect(defaults.backgroundColor).toBe('#00000000');
        expect(defaults.foregroundColor).toBe('#FFFFFFFF');
    });
});

describe('mediaSource and metadata modules', () => {
    test('selects optimal source (DirectPlay > DirectStream > Transcode) without mutating DTOs', () => {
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
        const directPlaySource: MediaSourceInfo = {
            Id: 'dp-1',
            Protocol: 'Http',
            SupportsDirectPlay: true,
            SupportsDirectStream: true,
            SupportsTranscoding: true
        };
        const unplayableSource: MediaSourceInfo = {
            Id: 'none-1',
            Protocol: 'Http',
            SupportsDirectPlay: false,
            SupportsDirectStream: false,
            SupportsTranscoding: false
        };

        expect(isDirectPlayEligible(fileSource)).toBe(false);
        expect(isDirectPlayEligible(headerSource)).toBe(false);
        expect(isDirectPlayEligible({ Protocol: 'Http' })).toBe(true);
        expect(
            isDirectPlayEligible({ Protocol: 'Http', RequiredHttpHeaders: {} })
        ).toBe(true);

        expect(
            selectOptimalMediaSource([
                fileSource,
                headerSource,
                directPlaySource
            ])?.Id
        ).toBe('dp-1');

        const chosenDirectStream = selectOptimalMediaSource([
            fileSource,
            headerSource
        ]);

        expect(chosenDirectStream?.Id).toBe('hdr-1');
        expect(chosenDirectStream?.SupportsDirectPlay).toBe(false);
        expect(fileSource.SupportsDirectPlay).toBe(true);

        const chosenTranscode = selectOptimalMediaSource([
            unplayableSource,
            fileSource
        ]);

        expect(chosenTranscode?.Id).toBe('file-1');
        expect(chosenTranscode?.SupportsDirectPlay).toBe(false);
        expect(chosenTranscode?.SupportsTranscoding).toBe(true);

        expect(selectOptimalMediaSource([unplayableSource])).toBeNull();
        expect(selectOptimalMediaSource([])).toBeNull();
    });

    test('builds external subtitle tracks, HLS/DirectPlay/DirectStream/progressive StreamInfo, and consistent seek offsets', () => {
        const hlsSource: MediaSourceInfo = {
            Container: 'mkv',
            DefaultAudioStreamIndex: 1,
            DefaultSubtitleStreamIndex: null,
            Id: 'hls-1',
            MediaStreams: [
                {
                    Index: 0,
                    Type: 'Video'
                },
                {
                    DeliveryMethod: 'Encode',
                    DeliveryUrl: '/subs/burned.vtt',
                    Index: 1,
                    Type: 'Subtitle'
                },
                {
                    DeliveryMethod: 'External',
                    Index: 4,
                    Type: 'Subtitle'
                },
                {
                    DeliveryMethod: 'External',
                    DeliveryUrl: '/subs/no-index.vtt',
                    Type: 'Subtitle'
                },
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
                TranscodingSubProtocol: 'HLS'
            })
        ).toBe('TS');
        expect(resolveHlsSegmentFormat({ TranscodingSubProtocol: 'hls' })).toBe(
            'TS'
        );
        expect(resolveHlsSegmentFormat({ Protocol: 'File' })).toBeNull();
        expect(resolveInitialActiveTrackIds(null)).toStrictEqual([]);
        expect(resolveInitialActiveTrackIds(-1)).toStrictEqual([]);
        expect(resolveInitialActiveTrackIds(0)).toStrictEqual([0]);
        expect(resolveInitialActiveTrackIds(2)).toStrictEqual([2]);

        expect(buildExternalSubtitleTracks({}, SERVER)).toStrictEqual([]);

        const tracks = buildExternalSubtitleTracks(hlsSource, SERVER);

        expect(tracks).toHaveLength(2);
        expect(tracks[0]).toStrictEqual({
            contentId: 'https://jellyfin.example/subs/en.vtt',
            contentType: 'text/vtt',
            language: 'eng',
            name: 'English',
            trackId: 2
        });
        expect(tracks[1]).toStrictEqual({
            contentId: 'https://cdn.example/fr.vtt',
            contentType: 'text/vtt',
            language: 'und',
            name: 'Subtitle 3',
            trackId: 3
        });
        expect(
            getStreamByIndex(hlsSource.MediaStreams ?? [], 'Subtitle', 2)?.Index
        ).toBe(2);
        expect(
            getStreamByIndex(hlsSource.MediaStreams ?? [], 'Audio', 2)
        ).toBeUndefined();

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
        expect(hlsInfo.playerStartPositionTicks).toBe(600_000_000);
        expect(hlsInfo.startPositionTicks).toBe(600_000_000);

        const hlsLive = buildStreamInfo(
            MOVIE,
            {
                ...hlsSource,
                IsInfiniteStream: true,
                TranscodingUrl: undefined
            },
            Number.NaN,
            SERVER,
            'tok'
        );

        expect(hlsLive.canClientSeek).toBe(true);
        expect(hlsLive.isLive).toBe(true);
        expect(hlsLive.playerStartPositionTicks).toBe(0);
        expect(hlsLive.startPositionTicks).toBe(0);
        expect(hlsLive.url).toBe('');

        const progressiveSeeked = buildStreamInfo(
            MOVIE,
            {
                Id: 'prog-1',
                IsInfiniteStream: false,
                SupportsTranscoding: true,
                TranscodingContainer: 'mp4',
                TranscodingSubProtocol: 'http',
                TranscodingUrl: '/videos/m-1/stream.mp4'
            },
            300_000_000,
            SERVER,
            'tok'
        );

        expect(progressiveSeeked.canClientSeek).toBe(false);
        expect(progressiveSeeked.playerStartPositionTicks).toBe(0);
        expect(progressiveSeeked.startPositionTicks).toBe(300_000_000);
        expect(progressiveSeeked.contentType).toBe('video/mp4');

        const progressiveDefaultContainer = buildStreamInfo(
            MOVIE,
            {
                Id: 'prog-2',
                IsInfiniteStream: true,
                SupportsTranscoding: true,
                TranscodingSubProtocol: 'http',
                TranscodingUrl: '/videos/m-1/live.mp4'
            },
            0,
            SERVER,
            'tok'
        );

        expect(progressiveDefaultContainer.canClientSeek).toBe(false);
        expect(progressiveDefaultContainer.isLive).toBe(true);
        expect(progressiveDefaultContainer.playerStartPositionTicks).toBe(0);
        expect(progressiveDefaultContainer.contentType).toBe('video/mp4');

        const directStreamM4v = buildStreamInfo(
            { MediaType: 'Video', Type: 'Movie' },
            {
                Container: 'm4v',
                Protocol: 'Http',
                SupportsDirectPlay: false,
                SupportsDirectStream: true
            },
            -100,
            SERVER,
            'tok'
        );

        expect(directStreamM4v.playMethod).toBe('DirectStream');
        expect(directStreamM4v.contentType).toBe('video/mp4');
        expect(directStreamM4v.startPositionTicks).toBe(0);
        expect(directStreamM4v.url).toContain('/Videos//stream.m4v?');

        const directVideoFallbackContainer = buildStreamInfo(
            MOVIE,
            {
                Container: '',
                Id: 'v-empty',
                Protocol: 'Http',
                SupportsDirectPlay: true
            },
            null,
            SERVER,
            'tok'
        );

        expect(directVideoFallbackContainer.contentType).toBe('video/mp4');

        const directVideoUndefinedContainer = buildStreamInfo(
            MOVIE,
            {
                Id: 'v-undef',
                Protocol: 'Http',
                SupportsDirectPlay: true
            },
            null,
            SERVER,
            'tok'
        );

        expect(directVideoUndefinedContainer.contentType).toBe('video/mp4');

        const audioM4a = buildStreamInfo(
            { Id: 'song-m4a', MediaType: 'Audio', Type: 'Audio' },
            {
                Container: 'm4a',
                Id: 'a-m4a',
                Protocol: 'Http',
                SupportsDirectPlay: true
            },
            0,
            SERVER,
            'tok'
        );

        expect(audioM4a.contentType).toBe('audio/mp4');

        const audioDefaultContainer = buildStreamInfo(
            { Id: 'song-1', MediaType: 'Audio', Type: 'Audio' },
            {
                Id: 'a-1',
                Protocol: 'Http',
                SupportsDirectPlay: true
            },
            0,
            SERVER,
            'tok'
        );

        expect(audioDefaultContainer.playMethod).toBe('DirectPlay');
        expect(audioDefaultContainer.contentType).toBe('audio/mpeg');
        expect(audioDefaultContainer.url).toContain(
            '/Audio/song-1/stream.mp3?'
        );
    });

    test('builds metadata specs and MediaLoadSpec for all item types, live streams, and missing optional fields', () => {
        expect(resolveMetadataPosterUrl({}, SERVER)).toBeNull();
        expect(
            resolveMetadataPosterUrl(
                { Id: 'm-1', ImageTags: { Primary: 'p-1' } },
                SERVER
            )
        ).toContain('/Items/m-1/Images/Primary/0?tag=p-1');
        expect(
            resolveMetadataPosterUrl(
                { AlbumId: 'al-1', AlbumPrimaryImageTag: 'ap-1' },
                SERVER
            )
        ).toContain('/Items/al-1/Images/Primary/0?tag=ap-1');
        expect(
            resolveMetadataPosterUrl(
                { SeriesId: 's-1', SeriesPrimaryImageTag: 'sp-1' },
                SERVER
            )
        ).toContain('/Items/s-1/Images/Primary/0?tag=sp-1');

        const episodeFull = buildMediaMetadataSpec(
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
        );

        expect(episodeFull).toMatchObject({
            episode: 4,
            kind: 'tvShow',
            season: 1,
            seriesTitle: 'Dark',
            title: 'Pilot'
        });

        const episodeMinimal = buildMediaMetadataSpec(
            { Type: 'Episode' },
            SERVER
        );

        expect(episodeMinimal).toStrictEqual({
            episode: undefined,
            kind: 'tvShow',
            posterUrl: null,
            releaseDate: undefined,
            season: undefined,
            seriesTitle: undefined,
            title: ''
        });

        const movieMinimal = buildMediaMetadataSpec({ Type: 'Movie' }, SERVER);

        expect(movieMinimal).toStrictEqual({
            kind: 'movie',
            posterUrl: null,
            releaseDate: undefined,
            subtitle: undefined,
            title: ''
        });

        const musicFull = buildMediaMetadataSpec(
            {
                Album: 'Kind of Blue',
                AlbumArtist: 'Miles Davis',
                AlbumId: 'al-1',
                AlbumPrimaryImageTag: 'ap-1',
                Artists: ['Miles Davis', 'John Coltrane'],
                Name: 'So What',
                Type: 'Audio'
            },
            SERVER
        );

        expect(musicFull).toMatchObject({
            albumArtist: 'Miles Davis',
            albumName: 'Kind of Blue',
            artist: 'Miles Davis, John Coltrane',
            kind: 'music',
            title: 'So What'
        });

        const musicMinimal = buildMediaMetadataSpec({ Type: 'Audio' }, SERVER);

        expect(musicMinimal).toStrictEqual({
            albumArtist: undefined,
            albumName: undefined,
            artist: undefined,
            kind: 'music',
            posterUrl: null,
            releaseDate: undefined,
            title: ''
        });

        expect(
            buildMediaMetadataSpec({ Name: 'Pic', Type: 'Photo' }, SERVER).kind
        ).toBe('photo');
        expect(
            buildMediaMetadataSpec({ Name: 'Other', Type: 'Video' }, SERVER)
                .kind
        ).toBe('generic');

        const hlsInfo = buildStreamInfo(
            MOVIE,
            {
                Id: 'hls-1',
                LiveStreamId: 'live-7',
                RunTimeTicks: 36_000_000_000,
                SupportsTranscoding: true,
                TranscodingContainer: 'mp4',
                TranscodingSubProtocol: 'hls',
                TranscodingUrl: '/videos/m-1/main.m3u8'
            },
            600_000_000,
            SERVER,
            'tok'
        );
        const bufferedSpec = buildMediaLoadSpec('ps-1', MOVIE, hlsInfo, SERVER);

        expect(bufferedSpec.activeTrackIds).toStrictEqual([]);
        expect(bufferedSpec.currentTime).toBe(60);
        expect(bufferedSpec.duration).toBe(3600);
        expect(bufferedSpec.streamType).toBe('BUFFERED');
        expect(bufferedSpec.customData.liveStreamId).toBe('live-7');

        const liveInfo = buildStreamInfo(
            { MediaType: 'Video', Name: 'News' },
            {
                IsInfiniteStream: true,
                SupportsTranscoding: true,
                TranscodingSubProtocol: 'http',
                TranscodingUrl: '/live/news.mp4'
            },
            300_000_000,
            SERVER,
            'tok'
        );
        const liveSpec = buildMediaLoadSpec(
            'ps-live',
            { MediaType: 'Video', Name: 'News' },
            liveInfo,
            SERVER
        );

        expect(liveSpec.streamType).toBe('LIVE');
        expect(liveSpec.duration).toBeUndefined();
        expect(liveSpec.currentTime).toBeUndefined();
        expect(liveSpec.customData.itemId).toBe('');
        expect(liveSpec.customData.mediaSourceId).toBe('');
        expect(liveSpec.customData.runtimeTicks).toBe(0);

        const itemFallbackRuntime = buildMediaLoadSpec(
            'ps-rt',
            MOVIE,
            buildStreamInfo(
                MOVIE,
                {
                    Id: 'ms-no-rt',
                    Protocol: 'Http',
                    SupportsDirectPlay: true
                },
                0,
                SERVER,
                'tok'
            ),
            SERVER
        );

        expect(itemFallbackRuntime.duration).toBe(6960);
        expect(itemFallbackRuntime.currentTime).toBeUndefined();
    });
});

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
            container: 'MP4',
            playMethod: 'Transcode',
            playSessionId: 'ps-1',
            resolution: '3840×2160',
            subtitle: 'English',
            videoCodec: 'HEVC'
        });
        expect(buildPlaybackStats(empty)).toBeNull();
    });

    test('covers all artwork fallbacks, display formatting, playback stats fallbacks, and viewModel modes', () => {
        expect(resolvePrimaryImageUrl(MOVIE, SERVER)).toContain('pri-1');
        expect(
            resolvePrimaryImageUrl(
                { AlbumId: 'al-1', AlbumPrimaryImageTag: 'ap-1' },
                SERVER
            )
        ).toContain('/Items/al-1/Images/Primary/0?tag=ap-1');
        expect(
            resolvePrimaryImageUrl(
                { SeriesId: 's-1', SeriesPrimaryImageTag: 'sp-1' },
                SERVER
            )
        ).toContain('/Items/s-1/Images/Primary/0?tag=sp-1');
        expect(resolvePrimaryImageUrl({}, SERVER)).toBeNull();

        expect(resolveBackdropImageUrl(MOVIE, SERVER)).toContain('bd-1');
        expect(
            resolveBackdropImageUrl(
                {
                    ParentBackdropImageTags: ['pbd-1'],
                    ParentBackdropItemId: 'parent-1'
                },
                SERVER
            )
        ).toContain('/Items/parent-1/Images/Backdrop/0?tag=pbd-1');
        expect(resolveBackdropImageUrl({}, SERVER)).toBeNull();
        expect(resolveBackdropImageUrl(null, SERVER)).toBeNull();

        expect(resolveLogoImageUrl(MOVIE, SERVER)).toContain('logo-1');
        expect(
            resolveLogoImageUrl(
                { ParentLogoImageTag: 'pl-1', ParentLogoItemId: 'parent-1' },
                SERVER
            )
        ).toContain('/Items/parent-1/Images/Logo/0?tag=pl-1');
        expect(resolveLogoImageUrl({}, SERVER)).toBeNull();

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
            audioCodec: 'OPUS',
            bitrateMbps: 'N/A',
            container: 'WEBM',
            playMethod: 'Unknown',
            playSessionId: 'N/A',
            resolution: 'N/A',
            subtitle: 'eng',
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
            playMethod: 'Unknown',
            playSessionId: 'N/A',
            resolution: 'N/A',
            subtitle: 'Off',
            videoCodec: 'N/A'
        });

        const moviePreview = buildUpNextPreview(MOVIE, SERVER);

        expect(moviePreview).toStrictEqual({
            artworkUrl:
                'https://jellyfin.example/Items/m-1/Images/Backdrop/0?tag=bd-1',
            subtitle: '2016  •  PG-13  •  1h 56m',
            title: 'Arrival'
        });

        const episodePreview = buildUpNextPreview(
            {
                Id: 'ep-2',
                ImageTags: { Primary: 'ep-pri' },
                IndexNumber: 2,
                Name: 'Next Ep',
                ParentIndexNumber: 1,
                SeriesName: 'Dark',
                Type: 'Episode'
            },
            SERVER
        );

        expect(episodePreview).toStrictEqual({
            artworkUrl:
                'https://jellyfin.example/Items/ep-2/Images/Primary/0?tag=ep-pri',
            subtitle: 'Dark',
            title: 'S1:E2: Next Ep'
        });
        expect(buildUpNextPreview(null, SERVER)).toBeNull();

        const initial = createInitialState();

        expect(deriveViewModel(initial).mode).toBe('waiting');
        expect(
            deriveViewModel({ ...initial, overlayIntent: 'details' }).mode
        ).toBe('waiting');

        const loadingFromPending = deriveViewModel({
            ...initial,
            pendingItem: MOVIE,
            phase: 'resolving'
        });

        expect(loadingFromPending.mode).toBe('loading');
        expect(loadingFromPending.showPlayer).toBe(true);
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
            backdropUrl: null,
            subtitle: '',
            title: 'Loading…'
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
        expect(playingVm.showPlayer).toBe(true);
        expect(playingVm.stats?.playMethod).toBe('DirectPlay');
        expect(playingVm.upNext?.title).toBe('Up Next');
        expect(playingVm.playerBackdropUrl).toContain('bd-1');

        for (const phase of ['loading', 'buffering', 'paused'] as const) {
            expect(deriveViewModel({ ...initial, phase }).mode).toBe(
                'playback'
            );
        }
    });
});
