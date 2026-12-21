import { afterEach, describe, expect, test, vi } from 'vitest';
import type { MediaMetadataSpec } from '../../domain/metadata';
import type { SubtitleEdgeType } from '../../domain/subtitles';
import { createCafRuntime } from '../cafRuntime';
import type { CastQueueSyncItem } from '../types';
import {
    createLoadSpec,
    createStyleSpec,
    installMockCaf,
    installMockNativeVideo,
    MockAudiobookChapterMediaMetadata,
    MockGenericMediaMetadata,
    MockMovieMediaMetadata,
    MockMusicTrackMediaMetadata,
    MockPhotoMediaMetadata,
    MockSetPlaybackRateRequestData,
    MockTvShowMediaMetadata,
    resetCafTestMocks
} from './cafRuntimeTestHelpers';

afterEach(() => {
    resetCafTestMocks();
});

describe('createCafRuntime — playback, tracks, metadata, and queue sync', () => {
    test('builds CAF MediaMetadata for all 6 kinds with full and minimal fields', async () => {
        const env = installMockCaf();
        const runtime = createCafRuntime();

        const metadataCases: readonly MediaMetadataSpec[] = [
            {
                bookTitle: 'Dune',
                chapterNumber: 4,
                chapterTitle: 'The Spice',
                kind: 'audiobook',
                posterUrl: 'https://jf.example/img/book.jpg',
                title: 'Chapter 4'
            },
            {
                kind: 'audiobook',
                posterUrl: null,
                title: 'Minimal Audiobook'
            },
            {
                kind: 'movie',
                posterUrl: 'https://jf.example/img/movie.jpg',
                releaseDate: '2024-05-01',
                subtitle: 'PG-13',
                title: 'Full Movie'
            },
            {
                kind: 'movie',
                posterUrl: null,
                title: 'Minimal Movie'
            },
            {
                episode: 7,
                kind: 'tvShow',
                posterUrl: 'https://jf.example/img/ep.jpg',
                releaseDate: '2023-10-12',
                season: 2,
                seriesTitle: 'Great Show',
                title: 'Full Episode'
            },
            {
                kind: 'tvShow',
                posterUrl: null,
                title: 'Minimal Episode'
            },
            {
                albumArtist: 'Band AA',
                albumName: 'Greatest Hits',
                artist: 'Singer A',
                kind: 'music',
                posterUrl: 'https://jf.example/img/album.jpg',
                releaseDate: '2021-03-14',
                title: 'Full Track'
            },
            {
                kind: 'music',
                posterUrl: null,
                title: 'Minimal Track'
            },
            {
                kind: 'photo',
                posterUrl: 'https://jf.example/img/photo.jpg',
                title: 'Full Photo'
            },
            {
                kind: 'photo',
                posterUrl: null,
                title: 'Minimal Photo'
            },
            {
                kind: 'generic',
                posterUrl: 'https://jf.example/img/gen.jpg',
                releaseDate: '2020-01-01',
                title: 'Full Generic'
            },
            {
                kind: 'generic',
                posterUrl: null,
                title: 'Minimal Generic'
            }
        ];

        for (const metadata of metadataCases) {
            await runtime.loadMedia(createLoadSpec({ metadata }));
        }

        const requests = env.getLoadedRequests();

        expect(requests).toHaveLength(metadataCases.length);

        const audiobookFull = requests[0]?.media?.metadata;

        expect(audiobookFull).toBeInstanceOf(MockAudiobookChapterMediaMetadata);
        expect(audiobookFull).toMatchObject({
            bookTitle: 'Dune',
            chapterNumber: 4,
            chapterTitle: 'The Spice',
            images: [{ url: 'https://jf.example/img/book.jpg' }],
            title: 'Chapter 4'
        });

        const audiobookMin = requests[1]?.media?.metadata;

        expect(audiobookMin).toBeInstanceOf(MockAudiobookChapterMediaMetadata);
        expect(audiobookMin).toMatchObject({
            bookTitle: '',
            chapterNumber: 0,
            chapterTitle: '',
            images: [],
            title: 'Minimal Audiobook'
        });

        const movieFull = requests[2]?.media?.metadata;

        expect(movieFull).toBeInstanceOf(MockMovieMediaMetadata);
        expect(movieFull).toMatchObject({
            images: [{ url: 'https://jf.example/img/movie.jpg' }],
            releaseDate: '2024-05-01',
            subtitle: 'PG-13',
            title: 'Full Movie'
        });

        const movieMin = requests[3]?.media?.metadata;

        expect(movieMin).toBeInstanceOf(MockMovieMediaMetadata);
        expect(movieMin).toMatchObject({
            images: [],
            releaseDate: '',
            subtitle: '',
            title: 'Minimal Movie'
        });

        const tvFull = requests[4]?.media?.metadata;

        expect(tvFull).toBeInstanceOf(MockTvShowMediaMetadata);
        expect(tvFull).toMatchObject({
            episode: 7,
            images: [{ url: 'https://jf.example/img/ep.jpg' }],
            originalAirdate: '2023-10-12',
            season: 2,
            seriesTitle: 'Great Show',
            title: 'Full Episode'
        });

        const tvMin = requests[5]?.media?.metadata;

        expect(tvMin).toBeInstanceOf(MockTvShowMediaMetadata);
        expect(tvMin).toMatchObject({
            episode: 0,
            images: [],
            originalAirdate: '',
            season: 0,
            seriesTitle: '',
            title: 'Minimal Episode'
        });

        const musicFull = requests[6]?.media?.metadata;

        expect(musicFull).toBeInstanceOf(MockMusicTrackMediaMetadata);
        expect(musicFull).toMatchObject({
            albumArtist: 'Band AA',
            albumName: 'Greatest Hits',
            artist: 'Singer A',
            images: [{ url: 'https://jf.example/img/album.jpg' }],
            releaseDate: '2021-03-14',
            title: 'Full Track'
        });

        const musicMin = requests[7]?.media?.metadata;

        expect(musicMin).toBeInstanceOf(MockMusicTrackMediaMetadata);
        expect(musicMin).toMatchObject({
            albumArtist: '',
            albumName: '',
            artist: '',
            images: [],
            releaseDate: '',
            title: 'Minimal Track'
        });

        const photoFull = requests[8]?.media?.metadata;

        expect(photoFull).toBeInstanceOf(MockPhotoMediaMetadata);
        expect(photoFull).toMatchObject({
            images: [{ url: 'https://jf.example/img/photo.jpg' }],
            title: 'Full Photo'
        });

        const photoMin = requests[9]?.media?.metadata;

        expect(photoMin).toBeInstanceOf(MockPhotoMediaMetadata);
        expect(photoMin).toMatchObject({
            images: [],
            title: 'Minimal Photo'
        });

        const genericFull = requests[10]?.media?.metadata;

        expect(genericFull).toBeInstanceOf(MockGenericMediaMetadata);
        expect(genericFull).toMatchObject({
            images: [{ url: 'https://jf.example/img/gen.jpg' }],
            releaseDate: '2020-01-01',
            title: 'Full Generic'
        });

        const genericMin = requests[11]?.media?.metadata;

        expect(genericMin).toBeInstanceOf(MockGenericMediaMetadata);
        expect(genericMin).toMatchObject({
            images: [],
            releaseDate: '',
            title: 'Minimal Generic'
        });
    });

    test('loads media across LIVE/BUFFERED streams, FMP4/TS/null HLS formats, subtitle/audio tracks, playbackRate, duration, and currentTime', async () => {
        const env = installMockCaf();
        const runtime = createCafRuntime();

        await runtime.loadMedia(
            createLoadSpec({
                activeTrackIds: [3],
                audioTracks: [
                    { language: 'en', name: 'English 5.1', trackId: 1 },
                    { language: 'fr', name: 'French Stereo', trackId: 2 }
                ],
                autoplay: true,
                contentId: 'https://jf.example/hls/master.m3u8',
                contentType: 'application/x-mpegurl',
                currentTime: 42.5,
                duration: 3600,
                hlsSegmentFormat: 'FMP4',
                playbackRate: 1.5,
                streamType: 'BUFFERED',
                tracks: [
                    {
                        contentId: 'https://jf.example/subs/3.vtt',
                        contentType: 'text/vtt',
                        language: 'en',
                        name: 'English',
                        trackId: 3
                    },
                    {
                        contentId: '',
                        contentType: 'text/vtt',
                        isHlsInband: true,
                        language: 'es',
                        name: 'Spanish HLS',
                        trackId: 4
                    },
                    {
                        contentId: '',
                        contentType: 'text/vtt',
                        isClientRendered: true,
                        language: 'ja',
                        name: 'Japanese ASS',
                        trackId: 5
                    }
                ]
            })
        );

        await runtime.loadMedia(
            createLoadSpec({
                activeTrackIds: [],
                autoplay: false,
                contentId: 'https://jf.example/live/stream.m3u8',
                contentType: 'application/x-mpegurl',
                hlsSegmentFormat: 'TS',
                playbackRate: 1,
                streamType: 'LIVE',
                tracks: []
            })
        );

        await runtime.loadMedia(
            createLoadSpec({
                hlsSegmentFormat: null,
                streamType: 'BUFFERED'
            })
        );

        await runtime.loadMedia(
            createLoadSpec({
                audioTracks: [
                    { language: 'en', name: 'English 5.1', trackId: 1 },
                    { language: 'ja', name: 'Japanese 5.1', trackId: 2 }
                ],
                customData: {
                    ...createLoadSpec().customData,
                    playMethod: 'Transcode'
                },
                hlsSegmentFormat: 'FMP4',
                streamType: 'BUFFERED'
            })
        );

        const [fmp4Req, tsLiveReq, plainReq, transcodeReq] =
            env.getLoadedRequests();

        expect(fmp4Req?.autoplay).toBe(true);
        expect(fmp4Req?.activeTrackIds).toStrictEqual([3]);
        expect(fmp4Req?.currentTime).toBe(42.5);
        expect(fmp4Req?.playbackRate).toBe(1.5);
        expect(fmp4Req?.media?.streamType).toBe('BUFFERED');
        expect(fmp4Req?.media?.duration).toBe(3600);
        expect(fmp4Req?.media?.hlsSegmentFormat).toBe('fmp4');
        expect(fmp4Req?.media?.hlsVideoSegmentFormat).toBe('fmp4');
        expect(fmp4Req?.media?.tracks).toHaveLength(4);
        expect(fmp4Req?.media?.tracks[0]).toMatchObject({
            language: 'en',
            name: 'English',
            subtype: 'SUBTITLES',
            trackContentId: 'https://jf.example/subs/3.vtt',
            trackContentType: 'text/vtt',
            trackId: 3,
            type: 'TEXT'
        });
        expect(fmp4Req?.media?.tracks[1]).toMatchObject({
            language: 'ja',
            name: 'Japanese ASS',
            subtype: 'SUBTITLES',
            trackId: 5,
            type: 'TEXT'
        });
        expect(fmp4Req?.media?.tracks[1]?.trackContentId).toBeUndefined();
        expect(fmp4Req?.media?.tracks[1]?.trackContentType).toBeUndefined();
        expect(fmp4Req?.media?.tracks[2]).toMatchObject({
            language: 'en',
            name: 'English 5.1',
            trackId: 1,
            type: 'AUDIO'
        });
        expect(fmp4Req?.media?.tracks[3]).toMatchObject({
            language: 'fr',
            name: 'French Stereo',
            trackId: 2,
            type: 'AUDIO'
        });

        expect(tsLiveReq?.autoplay).toBe(false);
        expect(tsLiveReq?.activeTrackIds).toStrictEqual([]);
        expect(tsLiveReq?.currentTime).toBeUndefined();
        expect(tsLiveReq?.playbackRate).toBeUndefined();
        expect(tsLiveReq?.media?.duration).toBeUndefined();
        expect(tsLiveReq?.media?.streamType).toBe('LIVE');
        expect(tsLiveReq?.media?.hlsSegmentFormat).toBe('ts');
        expect(tsLiveReq?.media?.hlsVideoSegmentFormat).toBe('mpeg2_ts');

        expect(plainReq?.playbackRate).toBeUndefined();
        expect(plainReq?.media?.hlsSegmentFormat).toBeUndefined();
        expect(plainReq?.media?.hlsVideoSegmentFormat).toBeUndefined();
        expect(plainReq?.media?.customData).toMatchObject({
            itemId: 'item-1',
            playSessionId: 'ps-1'
        });

        expect(transcodeReq?.media?.tracks).toStrictEqual([]);
    });

    test('applies text tracks for null, unknown track IDs, HLS in-band language matching, and all 5 SubtitleEdgeType values', () => {
        const env = installMockCaf();
        const runtime = createCafRuntime();

        env.setTracks([
            { trackId: 2, type: 'TEXT' },
            { language: 'fr-CA', trackId: 5, type: 'TEXT' },
            { isInband: true, language: 'en-US', trackId: 101, type: 'TEXT' },
            { language: 'en', trackId: 102, type: 'TEXT' },
            { isInband: true, language: 'pt', trackId: 103, type: 'TEXT' }
        ]);

        const listedTracks = runtime.getTextTracks?.();

        expect(listedTracks).toStrictEqual([
            { trackId: 2 },
            { language: 'fr-CA', trackId: 5 },
            { language: 'en-US', trackId: 101 },
            { language: 'en', trackId: 102 },
            { language: 'pt', trackId: 103 }
        ]);
        expect(Object.isFrozen(listedTracks)).toBe(true);

        runtime.applyTextTrack(null, createStyleSpec('NONE'));
        expect(env.getActiveTrackCalls()).toStrictEqual([null]);
        expect(env.getAppliedStyles()).toHaveLength(0);

        runtime.applyTextTrack(99, createStyleSpec('OUTLINE'));
        runtime.applyTextTrack(99, createStyleSpec('OUTLINE'), 'de');
        expect(env.getActiveTrackCalls()).toStrictEqual([null]);
        expect(env.getAppliedStyles()).toHaveLength(0);

        runtime.applyTextTrack(4, createStyleSpec('OUTLINE'), 'en');
        expect(
            env.getActiveTrackCalls()[env.getActiveTrackCalls().length - 1]
        ).toStrictEqual([101]);

        runtime.applyTextTrack(4, createStyleSpec('OUTLINE'), 'pt_BR');
        expect(
            env.getActiveTrackCalls()[env.getActiveTrackCalls().length - 1]
        ).toStrictEqual([103]);

        runtime.applyTextTrack(4, createStyleSpec('OUTLINE'), 'fr');
        expect(
            env.getActiveTrackCalls()[env.getActiveTrackCalls().length - 1]
        ).toStrictEqual([5]);

        const edgeTypes: readonly SubtitleEdgeType[] = [
            'DEPRESSED',
            'DROP_SHADOW',
            'NONE',
            'OUTLINE',
            'RAISED'
        ];

        for (const edgeType of edgeTypes) {
            runtime.applyTextTrack(5, createStyleSpec(edgeType));
        }

        const styles = env.getAppliedStyles();

        expect(styles).toHaveLength(8);
        expect(styles.slice(3).map((style) => style.edgeType)).toStrictEqual([
            'DEPRESSED',
            'DROP_SHADOW',
            'NONE',
            'OUTLINE',
            'RAISED'
        ]);
        expect(styles[3]).toMatchObject({
            backgroundColor: '#00000080',
            edgeColor: '#111111FF',
            edgeType: 'DEPRESSED',
            fontFamily: 'sans-serif',
            fontScale: 1.2,
            foregroundColor: '#FFFFFFFF',
            windowColor: '#00000000',
            windowType: 'NONE'
        });

        env.setTextManagerError(new Error('TextTracksManager unavailable'));
        expect(runtime.getTextTracks?.()).toStrictEqual([]);
        expect(() => {
            runtime.applyTextTrack(5, createStyleSpec('OUTLINE'), 'en');
        }).not.toThrow();
        expect(() => {
            runtime.applyTextTrack(null, createStyleSpec('NONE'));
        }).not.toThrow();
    });

    test('finds and applies in-place audio tracks across exact ID, unique language prefix, ambiguity, and CAF errors', () => {
        const env = installMockCaf();
        const runtime = createCafRuntime();

        env.setAudioTracks([{ language: 'en', trackId: 1, type: 'AUDIO' }]);
        expect(runtime.findInPlaceAudioTrackId(1, 'en')).toBeUndefined();

        env.setAudioTracks([
            { language: 'en-US', trackId: 10, type: 'AUDIO' },
            { language: 'en-GB', trackId: 11, type: 'AUDIO' },
            { language: 'fr', trackId: 12, type: 'AUDIO' },
            { trackId: 13, type: 'AUDIO' }
        ]);

        expect(runtime.findInPlaceAudioTrackId(10, 'en')).toBe(10);
        expect(runtime.findInPlaceAudioTrackId(99, null)).toBeUndefined();
        expect(runtime.findInPlaceAudioTrackId(99, 'en')).toBeUndefined();
        expect(runtime.findInPlaceAudioTrackId(99, 'de')).toBeUndefined();
        expect(runtime.findInPlaceAudioTrackId(99, 'fr-CA')).toBe(12);
        expect(runtime.findInPlaceAudioTrackId(99, 'en-GB')).toBe(11);

        expect(runtime.applyAudioTrack(12)).toBe(true);
        expect(env.getActiveAudioIdCalls()).toStrictEqual([12]);

        expect(runtime.applyAudioTrack(999, ' fr ')).toBe(true);
        expect(env.getActiveAudioLanguageCalls()).toStrictEqual(['fr']);

        expect(runtime.applyAudioTrack(999, '   ')).toBe(false);
        expect(runtime.applyAudioTrack(999, 'ja')).toBe(false);
        expect(runtime.applyAudioTrack(999)).toBe(false);

        env.setAudioManagerError(new Error('AudioTracksManager unavailable'));
        expect(runtime.applyAudioTrack(10, 'en')).toBe(false);
        expect(runtime.findInPlaceAudioTrackId(10, 'en')).toBeUndefined();
    });

    test('reads normalized playbackRate and sends clamped local SetPlaybackRateRequestData', () => {
        const env = installMockCaf();
        const runtime = createCafRuntime();

        env.setPlaybackRateValue(1.75);
        expect(runtime.getPlaybackRate()).toBe(1.75);

        env.setPlaybackRateValue(0);
        expect(runtime.getPlaybackRate()).toBe(1);

        env.setPlaybackRateValue(-2);
        expect(runtime.getPlaybackRate()).toBe(1);

        env.setPlaybackRateValue(Number.NaN);
        expect(runtime.getPlaybackRate()).toBe(1);

        runtime.setPlaybackRate(0);
        runtime.setPlaybackRate(-1);
        runtime.setPlaybackRate(Number.NaN);
        runtime.setPlaybackRate(Number.POSITIVE_INFINITY);
        expect(env.getLocalMediaRequests()).toHaveLength(0);

        runtime.setPlaybackRate(0.1);
        runtime.setPlaybackRate(1.5);
        runtime.setPlaybackRate(8);

        const sent = env.getLocalMediaRequests();

        expect(sent).toHaveLength(3);
        expect(sent[0]).toBeInstanceOf(MockSetPlaybackRateRequestData);
        expect(sent[0]).toMatchObject({ playbackRate: 0.5 });
        expect(sent[1]).toMatchObject({ playbackRate: 1.5 });
        expect(sent[2]).toMatchObject({ playbackRate: 2 });

        // Regression test: sendLocalMediaRequest re-entering SET_PLAYBACK_RATE must NEVER recurse
        const onSetPlaybackRate = vi.fn((rate: number): boolean => {
            runtime.setPlaybackRate(rate);

            return false;
        });

        runtime.installInterceptors({
            onEditTracksInfo: () => false,
            onQueueJump: () => false,
            onSeek: () => false,
            onSetPlaybackRate,
            onStop: vi.fn()
        });

        env.mocks.sendLocalMediaRequest.mockImplementation((request) => {
            env.interceptors.get('SET_PLAYBACK_RATE')?.(request);
        });

        runtime.setPlaybackRate(1.75);
        expect(onSetPlaybackRate).not.toHaveBeenCalled();

        // Resets guard in finally even if sendLocalMediaRequest throws
        env.mocks.sendLocalMediaRequest.mockImplementationOnce(() => {
            throw new Error('CAF local request failure');
        });
        expect(() => {
            runtime.setPlaybackRate(2);
        }).toThrow('CAF local request failure');

        // External sender SET_PLAYBACK_RATE still invokes handler without recursion
        const externalReq = { playbackRate: 1.25 };

        expect(env.interceptors.get('SET_PLAYBACK_RATE')?.(externalReq)).toBe(
            externalReq
        );
        expect(onSetPlaybackRate).toHaveBeenCalledTimes(1);
        expect(onSetPlaybackRate).toHaveBeenCalledWith(1.25);
    });

    test('synchronizes Cast QueueManager preserving current item, defers when idle until load/loadComplete, marks placeholders autoplay=false, and clears placeholders on stop/non-recoverable error', async () => {
        const env = installMockCaf();
        const runtime = createCafRuntime();

        const syncItems: readonly CastQueueSyncItem[] = [
            {
                contentId: 'https://jf.example/Videos/1/stream.mp4',
                contentType: 'video/mp4',
                metadata: {
                    kind: 'movie',
                    posterUrl: 'https://jf.example/img/1.jpg',
                    releaseDate: '2024-01-01',
                    subtitle: 'PG-13',
                    title: 'Movie One'
                }
            },
            {
                contentId: 'https://jf.example/Videos/2/stream.mp4',
                contentType: 'video/mp4',
                metadata: {
                    episode: 3,
                    kind: 'tvShow',
                    posterUrl: null,
                    season: 1,
                    seriesTitle: 'Show A',
                    title: 'Episode Three'
                }
            },
            {
                contentId: 'https://jf.example/Audio/3/stream.mp3',
                contentType: 'audio/mpeg',
                metadata: {
                    artist: 'Artist Z',
                    kind: 'music',
                    posterUrl: null,
                    title: 'Track Three'
                }
            }
        ];

        env.setQueueManagerAvailable(false);
        runtime.syncQueue(syncItems, 0);
        expect(env.getRemovedQueueIdBatches()).toHaveLength(0);
        expect(env.getInsertedQueueBatches()).toHaveLength(0);

        env.setQueueManagerAvailable(true);
        env.setCurrentQueueItem({ itemId: 500 });
        env.setExistingQueueItems([
            { itemId: 11 },
            {},
            { itemId: 500 },
            { itemId: 12 }
        ]);
        runtime.syncQueue(syncItems, 1);

        expect(env.getRemovedQueueIdBatches()).toStrictEqual([[11, 12]]);
        expect(env.getInsertedQueueBatches()).toHaveLength(2);
        expect(env.getInsertedQueueBatches()[0]?.insertBefore).toBe(500);
        expect(env.getInsertedQueueBatches()[0]?.items).toHaveLength(1);
        expect(
            env.getInsertedQueueBatches()[0]?.items[0]?.itemId
        ).toBeUndefined();
        expect(env.getInsertedQueueBatches()[0]?.items[0]?.autoplay).toBe(
            false
        );
        expect(
            env.getInsertedQueueBatches()[0]?.items[0]?.media?.customData
        ).toStrictEqual({ jellyfinQueuePlaceholder: true });
        expect(
            env.getInsertedQueueBatches()[0]?.items[0]?.media?.contentId
        ).toBe('https://jf.example/Videos/1/stream.mp4');
        expect(
            env.getInsertedQueueBatches()[0]?.items[0]?.media?.metadata
        ).toBeInstanceOf(MockMovieMediaMetadata);
        expect(env.getInsertedQueueBatches()[1]?.insertBefore).toBeUndefined();
        expect(env.getInsertedQueueBatches()[1]?.items).toHaveLength(1);
        expect(
            env.getInsertedQueueBatches()[1]?.items[0]?.itemId
        ).toBeUndefined();
        expect(env.getInsertedQueueBatches()[1]?.items[0]?.autoplay).toBe(
            false
        );
        expect(
            env.getInsertedQueueBatches()[1]?.items[0]?.media?.customData
        ).toStrictEqual({ jellyfinQueuePlaceholder: true });
        expect(
            env.getInsertedQueueBatches()[1]?.items[0]?.media?.contentId
        ).toBe('https://jf.example/Audio/3/stream.mp3');
        expect(
            env.getInsertedQueueBatches()[1]?.items[0]?.media?.metadata
        ).toBeInstanceOf(MockMusicTrackMediaMetadata);

        env.setExistingQueueItems([{ itemId: 500 }]);
        runtime.syncQueue(syncItems, -5);
        expect(env.getRemovedQueueIdBatches()).toHaveLength(1);
        expect(env.getInsertedQueueBatches()).toHaveLength(3);
        expect(env.getInsertedQueueBatches()[2]?.insertBefore).toBeUndefined();
        expect(
            env
                .getInsertedQueueBatches()[2]
                ?.items.map((item) => item.media?.contentId)
        ).toStrictEqual([
            'https://jf.example/Videos/2/stream.mp4',
            'https://jf.example/Audio/3/stream.mp3'
        ]);

        runtime.syncQueue(syncItems, 99);
        expect(env.getInsertedQueueBatches()).toHaveLength(4);
        expect(env.getInsertedQueueBatches()[3]?.insertBefore).toBe(500);
        expect(
            env
                .getInsertedQueueBatches()[3]
                ?.items.map((item) => item.media?.contentId)
        ).toStrictEqual([
            'https://jf.example/Videos/1/stream.mp4',
            'https://jf.example/Videos/2/stream.mp4'
        ]);
        expect(
            env.getInsertedQueueBatches()[3]?.items[1]?.media?.metadata
        ).toBeInstanceOf(MockTvShowMediaMetadata);

        runtime.syncQueue(syncItems.slice(0, 1), Number.NaN);
        expect(env.getInsertedQueueBatches()).toHaveLength(4);

        // When idle (no active currentItemId), syncQueue MUST defer instead of inserting raw-UUID items
        env.setCurrentQueueItem(null);
        env.setExistingQueueItems([]);
        runtime.syncQueue(syncItems, 1);
        expect(env.getInsertedQueueBatches()).toHaveLength(4);

        // Flush deferred queue automatically once playerManager.load() resolves with currentItemId
        env.mocks.load.mockImplementationOnce((request) => {
            env.getLoadedRequests().push(request);
            env.setCurrentQueueItem({ itemId: 777 });
            env.setExistingQueueItems([{ itemId: 777 }]);

            return Promise.resolve();
        });
        await runtime.loadMedia(createLoadSpec());
        expect(env.getInsertedQueueBatches()).toHaveLength(6);
        expect(env.getInsertedQueueBatches()[4]?.insertBefore).toBe(777);
        expect(
            env
                .getInsertedQueueBatches()[4]
                ?.items.map((item) => item.media?.contentId)
        ).toStrictEqual(['https://jf.example/Videos/1/stream.mp4']);
        expect(env.getInsertedQueueBatches()[5]?.insertBefore).toBeUndefined();
        expect(
            env
                .getInsertedQueueBatches()[5]
                ?.items.map((item) => item.media?.contentId)
        ).toStrictEqual(['https://jf.example/Audio/3/stream.mp3']);

        // Subsequent PLAYER_LOAD_COMPLETE is a no-op once already flushed
        const errorTrace: string[] = [];
        const onError = vi.fn(() => {
            errorTrace.push(
                `onError:removed=${env.getRemovedQueueIdBatches().length}`
            );
        });
        const unsubscribe = runtime.subscribePlayerEvents({
            onBuffering: vi.fn(),
            onError,
            onLoadComplete: vi.fn(),
            onMediaFinished: vi.fn(),
            onPaused: vi.fn(),
            onPlaying: vi.fn(),
            onTimeUpdate: vi.fn()
        });

        env.dispatchPlayerEvent('PLAYER_LOAD_COMPLETE');
        expect(env.getInsertedQueueBatches()).toHaveLength(6);

        // If loadMedia resolves before CAF populates currentItemId, PLAYER_LOAD_COMPLETE flushes pendingQueueSync
        env.setCurrentQueueItem(null);
        runtime.syncQueue(syncItems, 1);
        await runtime.loadMedia(createLoadSpec());
        expect(env.getInsertedQueueBatches()).toHaveLength(6);

        env.setCurrentQueueItem({ itemId: 888 });
        env.setExistingQueueItems([{ itemId: 888 }]);
        env.dispatchPlayerEvent('PLAYER_LOAD_COMPLETE');
        expect(env.getInsertedQueueBatches()).toHaveLength(8);
        expect(env.getInsertedQueueBatches()[6]?.insertBefore).toBe(888);
        expect(env.getInsertedQueueBatches()[7]?.insertBefore).toBeUndefined();

        // Non-recoverable ERROR clears pendingQueueSync and non-current placeholders BEFORE invoking callbacks.onError
        env.setCurrentQueueItem(null);
        runtime.syncQueue(syncItems, 1);
        env.setCurrentQueueItem({ itemId: 888 });
        env.setExistingQueueItems([
            { itemId: 887 },
            { itemId: 888 },
            { itemId: 889 }
        ]);
        // Recoverable error preserves placeholders and pendingQueueSync
        env.dispatchPlayerEvent('ERROR', {
            detailedErrorCode: 104,
            severity: 1
        });
        expect(env.getRemovedQueueIdBatches()).toHaveLength(1);

        env.dispatchPlayerEvent('ERROR', {
            detailedErrorCode: 905,
            severity: 2
        });
        expect(env.getRemovedQueueIdBatches()).toStrictEqual([
            [11, 12],
            [887, 889]
        ]);
        expect(errorTrace).toStrictEqual([
            'onError:removed=1',
            'onError:removed=2'
        ]);

        // Pending sync was cancelled by non-recoverable error so PLAYER_LOAD_COMPLETE does not resurrect it
        env.dispatchPlayerEvent('PLAYER_LOAD_COMPLETE');
        expect(env.getInsertedQueueBatches()).toHaveLength(8);

        // stop() cancels pendingQueueSync and removes ALL queue items (including current)
        env.setCurrentQueueItem(null);
        runtime.syncQueue(syncItems, 1);
        env.setCurrentQueueItem({ itemId: 888 });
        env.setExistingQueueItems([{ itemId: 888 }, { itemId: 890 }]);
        runtime.stop();
        expect(env.getRemovedQueueIdBatches()).toStrictEqual([
            [11, 12],
            [887, 889],
            [888, 890]
        ]);
        env.dispatchPlayerEvent('PLAYER_LOAD_COMPLETE');
        expect(env.getInsertedQueueBatches()).toHaveLength(8);

        // Clearing queue with empty items removes existing items and cancels any pending sync
        env.setCurrentQueueItem(null);
        runtime.syncQueue(syncItems, 1);
        env.setExistingQueueItems([{ itemId: 101 }, { itemId: 102 }]);
        runtime.syncQueue([], 0);
        expect(env.getRemovedQueueIdBatches()).toStrictEqual([
            [11, 12],
            [887, 889],
            [888, 890],
            [101, 102]
        ]);
        env.setCurrentQueueItem({ itemId: 900 });
        env.dispatchPlayerEvent('PLAYER_LOAD_COMPLETE');
        expect(env.getInsertedQueueBatches()).toHaveLength(8);

        env.setExistingQueueItems([]);
        runtime.syncQueue([], 0);
        expect(env.getRemovedQueueIdBatches()).toHaveLength(4);

        unsubscribe();

        // Regression test: inserted QueueItems must NEVER carry itemId so CAF InsertQueueItems assigns IDs
        // without failing with INVALID_REQUEST INVALID_PARAMS ("Item contains an itemId at index: 0")
        const matchingCurrentIdItems: readonly CastQueueSyncItem[] = [
            {
                contentId: 'https://jf.example/Videos/1/stream.mp4',
                contentType: 'video/mp4',
                metadata: {
                    kind: 'movie',
                    posterUrl: null,
                    title: 'First'
                }
            },
            {
                contentId: 'https://jf.example/Videos/2/stream.mp4',
                contentType: 'video/mp4',
                metadata: {
                    kind: 'movie',
                    posterUrl: null,
                    title: 'Second'
                }
            },
            {
                contentId: 'https://jf.example/Videos/3/stream.mp4',
                contentType: 'video/mp4',
                metadata: {
                    kind: 'movie',
                    posterUrl: null,
                    title: 'Third'
                }
            }
        ];

        env.setCurrentQueueItem({ itemId: 1 });
        env.setExistingQueueItems([{ itemId: 1 }]);
        runtime.syncQueue(matchingCurrentIdItems, 1);

        const batches = env.getInsertedQueueBatches();
        const prevBatch = batches[batches.length - 2];
        const nextBatch = batches[batches.length - 1];

        expect(prevBatch?.insertBefore).toBe(1);
        expect(prevBatch?.items).toHaveLength(1);
        expect(prevBatch?.items[0]?.media?.contentId).toBe(
            'https://jf.example/Videos/1/stream.mp4'
        );
        expect(nextBatch?.insertBefore).toBeUndefined();
        expect(nextBatch?.items).toHaveLength(1);
        expect(nextBatch?.items[0]?.media?.contentId).toBe(
            'https://jf.example/Videos/3/stream.mp4'
        );

        for (const batch of env.getInsertedQueueBatches()) {
            for (const inserted of batch.items) {
                expect(inserted.receivedArgs).toStrictEqual([]);
                expect(inserted.itemId).toBeUndefined();
                expect(inserted.autoplay).toBe(false);
                expect(inserted.media?.customData).toStrictEqual({
                    jellyfinQueuePlaceholder: true
                });
            }
        }
    });

    test('defers queue sync while loadMedia is in-flight, isolates rapid load races, cleans up standalone load failures, and catches QueueManager errors safely', async () => {
        /**
         * Create a manually controlled deferred promise for deterministic async load-race tests.
         * @returns Deferred promise handle with resolve and reject triggers.
         */
        function createDeferred(): {
            readonly promise: Promise<void>;
            readonly reject: (error: Error) => void;
            readonly resolve: () => void;
        } {
            let rejectFn: (error: Error) => void = (): void => undefined;
            let resolveFn: () => void = (): void => undefined;
            const promise = new Promise<void>((resolve, reject) => {
                resolveFn = resolve;
                rejectFn = reject;
            });

            return {
                promise,
                reject: (error: Error): void => {
                    rejectFn(error);
                },
                resolve: (): void => {
                    resolveFn();
                }
            };
        }

        const env = installMockCaf();
        const runtime = createCafRuntime();
        const video = installMockNativeVideo({
            currentTime: 42,
            paused: false,
            readyState: 4
        });
        const onLoadComplete = vi.fn();
        const onPlaying = vi.fn();
        const unsubscribe = runtime.subscribePlayerEvents({
            onBuffering: vi.fn(),
            onError: vi.fn(),
            onLoadComplete,
            onMediaFinished: vi.fn(),
            onPaused: vi.fn(),
            onPlaying,
            onTimeUpdate: vi.fn()
        });

        const queueA: readonly CastQueueSyncItem[] = [
            {
                contentId: 'https://jf.example/Videos/a1/stream.mp4',
                contentType: 'video/mp4',
                metadata: { kind: 'movie', posterUrl: null, title: 'A1' }
            },
            {
                contentId: 'https://jf.example/Videos/a2/stream.mp4',
                contentType: 'video/mp4',
                metadata: { kind: 'movie', posterUrl: null, title: 'A2' }
            }
        ];
        const queueB: readonly CastQueueSyncItem[] = [
            {
                contentId: 'https://jf.example/Videos/b1/stream.mp4',
                contentType: 'video/mp4',
                metadata: { kind: 'movie', posterUrl: null, title: 'B1' }
            },
            {
                contentId: 'https://jf.example/Videos/b2/stream.mp4',
                contentType: 'video/mp4',
                metadata: { kind: 'movie', posterUrl: null, title: 'B2' }
            },
            {
                contentId: 'https://jf.example/Videos/b3/stream.mp4',
                contentType: 'video/mp4',
                metadata: { kind: 'movie', posterUrl: null, title: 'B3' }
            }
        ];

        // 1. syncQueue() while loadMedia() is in-flight with a stale outgoing currentItemId defers instead of mutating outgoing queue
        env.setCurrentQueueItem({ itemId: 100 });
        env.setExistingQueueItems([{ itemId: 99 }, { itemId: 100 }]);

        const firstLoadDeferred = createDeferred();

        env.mocks.load.mockImplementationOnce((request) => {
            env.getLoadedRequests().push(request);

            return firstLoadDeferred.promise;
        });

        const firstLoadPromise = runtime.loadMedia(createLoadSpec());

        // Outgoing currentItemId (100) is still present in CAF, but loadInFlight must force deferral
        runtime.syncQueue(queueA, 0);
        expect(env.getRemovedQueueIdBatches()).toHaveLength(0);
        expect(env.getInsertedQueueBatches()).toHaveLength(0);

        // PLAYER_LOAD_COMPLETE arriving while loadInFlight is true must NOT flush onto stale outgoing item 100
        env.dispatchPlayerEvent('PLAYER_LOAD_COMPLETE');
        expect(env.getRemovedQueueIdBatches()).toHaveLength(0);
        expect(env.getInsertedQueueBatches()).toHaveLength(0);
        expect(onLoadComplete).toHaveBeenCalledTimes(1);

        // Once loadMedia() resolves with the new itemId (200), deferred queueA flushes cleanly onto 200
        env.setCurrentQueueItem({ itemId: 200 });
        env.setExistingQueueItems([{ itemId: 200 }]);
        firstLoadDeferred.resolve();
        await firstLoadPromise;

        expect(env.getInsertedQueueBatches()).toHaveLength(1);
        expect(env.getInsertedQueueBatches()[0]?.insertBefore).toBeUndefined();
        expect(
            env
                .getInsertedQueueBatches()[0]
                ?.items.map((item) => item.media?.contentId)
        ).toStrictEqual(['https://jf.example/Videos/a2/stream.mp4']);

        // 2. syncQueue([], 0) while loadMedia() is in-flight clears pendingQueueSync WITHOUT mutating the outgoing queue
        const emptyClearDeferred = createDeferred();

        env.mocks.load.mockImplementationOnce((request) => {
            env.getLoadedRequests().push(request);

            return emptyClearDeferred.promise;
        });
        env.setCurrentQueueItem({ itemId: 200 });
        env.setExistingQueueItems([{ itemId: 200 }, { itemId: 201 }]);

        const emptyClearLoadPromise = runtime.loadMedia(createLoadSpec());

        runtime.syncQueue(queueA, 0);
        runtime.syncQueue([], 0);
        expect(env.getRemovedQueueIdBatches()).toHaveLength(0);
        expect(env.getInsertedQueueBatches()).toHaveLength(1);

        env.setCurrentQueueItem({ itemId: 250 });
        env.setExistingQueueItems([{ itemId: 250 }]);
        emptyClearDeferred.resolve();
        await emptyClearLoadPromise;
        expect(env.getRemovedQueueIdBatches()).toHaveLength(0);
        expect(env.getInsertedQueueBatches()).toHaveLength(1);

        // 3. Rapid loadMedia(A) -> loadMedia(B): stale A rejecting after B starts MUST NOT clobber B's awaitingFirstFrame/awaitingMediaReset, placeholders, or pendingQueueSync
        video.element.readyState = 4;
        video.element.paused = false;
        video.element.currentTime = 120;
        env.setCurrentQueueItem({ itemId: 250 });
        env.setExistingQueueItems([{ itemId: 250 }, { itemId: 251 }]);

        const loadADeferred = createDeferred();
        const loadBDeferred = createDeferred();

        env.mocks.load.mockImplementationOnce((request) => {
            env.getLoadedRequests().push(request);

            return loadADeferred.promise;
        });
        env.mocks.load.mockImplementationOnce((request) => {
            env.getLoadedRequests().push(request);

            return loadBDeferred.promise;
        });

        const loadAPromise = runtime.loadMedia(createLoadSpec());
        const loadBPromise = runtime.loadMedia(createLoadSpec());

        runtime.syncQueue(queueB, 1);

        // Reject stale A after B has started
        loadADeferred.reject(new Error('Stale A aborted'));
        await expect(loadAPromise).rejects.toThrow('Stale A aborted');

        // Stale A rejection must NOT remove placeholders or disarm B's awaitingMediaReset/awaitingFirstFrame
        expect(env.getRemovedQueueIdBatches()).toHaveLength(0);
        expect(env.getInsertedQueueBatches()).toHaveLength(1);

        // Stale outgoing native playing event before loadstart is STILL blocked because B's awaitingMediaReset survived A's rejection
        const playingCountBeforeB = onPlaying.mock.calls.length;

        video.dispatch('playing');
        expect(onPlaying).toHaveBeenCalledTimes(playingCountBeforeB);

        // B's new media resets and plays -> B's awaitingFirstFrame survived A's rejection and promotes immediately
        video.dispatch('loadstart');
        video.element.readyState = 3;
        video.element.currentTime = 0.2;
        video.element.paused = false;
        video.dispatch('playing');
        expect(onPlaying).toHaveBeenCalledTimes(playingCountBeforeB + 1);

        // Resolving B flushes B's preserved pendingQueueSync onto B's itemId (300)
        env.setCurrentQueueItem({ itemId: 300 });
        env.setExistingQueueItems([{ itemId: 300 }]);
        loadBDeferred.resolve();
        await loadBPromise;

        expect(env.getInsertedQueueBatches()).toHaveLength(3);
        expect(env.getInsertedQueueBatches()[1]?.insertBefore).toBe(300);
        expect(
            env
                .getInsertedQueueBatches()[1]
                ?.items.map((item) => item.media?.contentId)
        ).toStrictEqual(['https://jf.example/Videos/b1/stream.mp4']);
        expect(env.getInsertedQueueBatches()[2]?.insertBefore).toBeUndefined();
        expect(
            env
                .getInsertedQueueBatches()[2]
                ?.items.map((item) => item.media?.contentId)
        ).toStrictEqual(['https://jf.example/Videos/b3/stream.mp4']);

        // 4. Rapid loadMedia(A) -> loadMedia(B): stale A resolving after B starts MUST NOT clear loadInFlight or flush B's pendingQueueSync prematurely
        const staleADeferred = createDeferred();
        const freshBDeferred = createDeferred();

        env.mocks.load.mockImplementationOnce((request) => {
            env.getLoadedRequests().push(request);

            return staleADeferred.promise;
        });
        env.mocks.load.mockImplementationOnce((request) => {
            env.getLoadedRequests().push(request);

            return freshBDeferred.promise;
        });

        env.setCurrentQueueItem({ itemId: 300 });
        env.setExistingQueueItems([{ itemId: 300 }]);

        const staleAPromise = runtime.loadMedia(createLoadSpec());
        const freshBPromise = runtime.loadMedia(createLoadSpec());

        runtime.syncQueue(queueA, 0);

        // Stale A resolves while B is still in flight -> must NOT flush queueA onto stale 300
        staleADeferred.resolve();
        await staleAPromise;
        expect(env.getInsertedQueueBatches()).toHaveLength(3);

        // Fresh B resolves with itemId 400 -> now queueA flushes onto 400
        env.setCurrentQueueItem({ itemId: 400 });
        env.setExistingQueueItems([{ itemId: 400 }]);
        freshBDeferred.resolve();
        await freshBPromise;
        expect(env.getInsertedQueueBatches()).toHaveLength(4);
        expect(
            env
                .getInsertedQueueBatches()[3]
                ?.items.map((item) => item.media?.contentId)
        ).toStrictEqual(['https://jf.example/Videos/a2/stream.mp4']);

        // 5. Standalone loadMedia() rejection clears pendingQueueSync AND non-current placeholders so nothing leaks to a future load
        const standaloneDeferred = createDeferred();

        env.mocks.load.mockImplementationOnce((request) => {
            env.getLoadedRequests().push(request);

            return standaloneDeferred.promise;
        });
        env.setCurrentQueueItem({ itemId: 400 });
        env.setExistingQueueItems([
            { itemId: 399 },
            { itemId: 400 },
            { itemId: 401 }
        ]);

        const standalonePromise = runtime.loadMedia(createLoadSpec());

        runtime.syncQueue(queueB, 1);
        standaloneDeferred.reject(new Error('Standalone CAF load failure'));
        await expect(standalonePromise).rejects.toThrow(
            'Standalone CAF load failure'
        );

        expect(env.getRemovedQueueIdBatches()).toStrictEqual([[399, 401]]);

        // Future loadMedia() resolving must NOT inherit the rejected load's pendingQueueSync
        env.setCurrentQueueItem({ itemId: 500 });
        env.setExistingQueueItems([{ itemId: 500 }]);
        await runtime.loadMedia(createLoadSpec());
        expect(env.getInsertedQueueBatches()).toHaveLength(4);

        // 6. stop() invalidates an in-flight loadMedia() so late settlement never flushes stale queues
        const stoppedLoadDeferred = createDeferred();

        env.mocks.load.mockImplementationOnce((request) => {
            env.getLoadedRequests().push(request);

            return stoppedLoadDeferred.promise;
        });
        env.setCurrentQueueItem({ itemId: 500 });
        env.setExistingQueueItems([{ itemId: 500 }, { itemId: 501 }]);

        const stoppedLoadPromise = runtime.loadMedia(createLoadSpec());

        runtime.syncQueue(queueA, 0);
        runtime.stop();
        expect(env.getRemovedQueueIdBatches()).toStrictEqual([
            [399, 401],
            [500, 501]
        ]);

        env.setCurrentQueueItem({ itemId: 550 });
        env.setExistingQueueItems([{ itemId: 550 }]);
        stoppedLoadDeferred.resolve();
        await stoppedLoadPromise;
        expect(env.getInsertedQueueBatches()).toHaveLength(4);

        // 7. QueueManager throwing or returning non-array / non-record getItems() NEVER throws out of syncQueue(), rejects loadMedia(), or aborts onLoadComplete
        env.setQueueItemsProvider(() => null);
        env.setCurrentQueueItem({ itemId: 600 });
        expect(() => {
            runtime.syncQueue(queueA, 0);
        }).not.toThrow();
        expect(env.getInsertedQueueBatches()).toHaveLength(5);

        env.setQueueItemsProvider(() => [
            null,
            { itemId: undefined },
            { itemId: 599 },
            { itemId: 600 }
        ]);
        runtime.syncQueue(queueA, 0);

        const removedBatches = env.getRemovedQueueIdBatches();

        expect(removedBatches[removedBatches.length - 1]).toStrictEqual([599]);
        env.setQueueItemsProvider(null);

        env.setQueueManagerError(new Error('QueueManager crashed'));
        expect(() => {
            runtime.syncQueue(queueA, 0);
        }).not.toThrow();

        // Defer a sync while in-flight, then make QueueManager throw during loadMedia() flush -> loadMedia() still resolves cleanly
        const throwingFlushDeferred = createDeferred();

        env.mocks.load.mockImplementationOnce((request) => {
            env.getLoadedRequests().push(request);

            return throwingFlushDeferred.promise;
        });
        env.setQueueManagerError(null);

        const throwingFlushPromise = runtime.loadMedia(createLoadSpec());

        runtime.syncQueue(queueA, 0);
        env.setQueueManagerError(new Error('QueueManager threw on flush'));
        throwingFlushDeferred.resolve();
        await expect(throwingFlushPromise).resolves.toBeUndefined();

        // PLAYER_LOAD_COMPLETE when QueueManager throws inside flushPendingQueueSync still promotes video playback AND invokes callbacks.onLoadComplete
        const loadCompleteCountBefore = onLoadComplete.mock.calls.length;
        const playingCountBeforeErrorFlush = onPlaying.mock.calls.length;

        video.element.readyState = 4;
        video.element.paused = false;
        video.element.currentTime = 1.5;
        env.dispatchPlayerEvent('PLAYER_LOAD_COMPLETE');

        expect(onPlaying).toHaveBeenCalledTimes(
            playingCountBeforeErrorFlush + 1
        );
        expect(onLoadComplete).toHaveBeenCalledTimes(
            loadCompleteCountBefore + 1
        );

        env.setQueueManagerError(null);
        unsubscribe();
    });

    test('contains CAF SDK boundary exceptions across individual AudioTracksManager, TextTracksManager, and QueueManager calls', () => {
        const env = installMockCaf();
        const runtime = createCafRuntime();

        env.setAudioTracks([
            { language: 'en', trackId: 10, type: 'AUDIO' },
            { language: 'fr', trackId: 12, type: 'AUDIO' }
        ]);
        env.setAudioTrackOpError(
            'getTrackById',
            new Error('getTrackById failed')
        );
        expect(runtime.applyAudioTrack(10, 'en')).toBe(false);

        env.setAudioTrackOpError(
            'setActiveById',
            new Error('setActiveById failed')
        );
        expect(runtime.applyAudioTrack(10, 'en')).toBe(false);

        env.setAudioTrackOpError(
            'getTracksByLanguage',
            new Error('getTracksByLanguage failed')
        );
        expect(runtime.applyAudioTrack(999, 'fr')).toBe(false);

        env.setAudioTrackOpError(
            'setActiveByLanguage',
            new Error('setActiveByLanguage failed')
        );
        expect(runtime.applyAudioTrack(999, 'fr')).toBe(false);
        env.setAudioTrackOpError(null, null);

        env.setTracks([{ language: 'en', trackId: 5, type: 'TEXT' }]);
        env.setTextTrackOpError('getTracks', new Error('getTracks failed'));
        expect(() => {
            runtime.applyTextTrack(5, createStyleSpec('OUTLINE'), 'en');
        }).not.toThrow();

        env.setTextTrackOpError(
            'setTextTrackStyle',
            new Error('setTextTrackStyle failed')
        );
        expect(() => {
            runtime.applyTextTrack(5, createStyleSpec('OUTLINE'), 'en');
        }).not.toThrow();
        expect(env.getActiveTrackCalls()).toHaveLength(0);

        env.setTextTrackOpError(
            'setActiveByIds',
            new Error('setActiveByIds failed')
        );
        expect(() => {
            runtime.applyTextTrack(null, createStyleSpec('NONE'));
            runtime.applyTextTrack(5, createStyleSpec('OUTLINE'), 'en');
        }).not.toThrow();
        env.setTextTrackOpError(null, null);

        const items: readonly CastQueueSyncItem[] = [
            {
                contentId: 'https://jf.example/Videos/1/stream.mp4',
                contentType: 'video/mp4',
                metadata: { kind: 'movie', posterUrl: null, title: 'One' }
            },
            {
                contentId: 'https://jf.example/Videos/2/stream.mp4',
                contentType: 'video/mp4',
                metadata: { kind: 'movie', posterUrl: null, title: 'Two' }
            },
            {
                contentId: 'https://jf.example/Videos/3/stream.mp4',
                contentType: 'video/mp4',
                metadata: { kind: 'movie', posterUrl: null, title: 'Three' }
            }
        ];

        env.setCurrentQueueItem({ itemId: 50 });
        env.setExistingQueueItems([{ itemId: 49 }, { itemId: 50 }]);

        env.setQueueOpError('getItems', new Error('getItems failed'));
        expect(() => {
            runtime.syncQueue(items, 1);
            runtime.stop();
        }).not.toThrow();

        env.setQueueOpError(
            'getCurrentItem',
            new Error('getCurrentItem failed')
        );
        expect(() => {
            runtime.syncQueue(items, 1);
        }).not.toThrow();

        const unsubscribe = runtime.subscribePlayerEvents({
            onBuffering: vi.fn(),
            onError: vi.fn(),
            onLoadComplete: vi.fn(),
            onMediaFinished: vi.fn(),
            onPaused: vi.fn(),
            onPlaying: vi.fn(),
            onTimeUpdate: vi.fn()
        });

        // Triggers clearPlaceholders(false) while getCurrentItem throws
        env.dispatchPlayerEvent('ERROR', {
            detailedErrorCode: 905,
            severity: 2
        });
        unsubscribe();

        env.setQueueOpError('removeItems', new Error('removeItems failed'));
        expect(() => {
            runtime.syncQueue(items, 1);
        }).not.toThrow();
        expect(env.getInsertedQueueBatches()).toHaveLength(0);

        env.setQueueOpError('insertBefore', new Error('insertBefore failed'));
        expect(() => {
            runtime.syncQueue(items, 1);
        }).not.toThrow();
        expect(env.getInsertedQueueBatches()).toHaveLength(0);

        env.setExistingQueueItems([{ itemId: 50 }]);
        env.setQueueOpError('insertAfter', new Error('insertAfter failed'));
        expect(() => {
            runtime.syncQueue(items, 1);
        }).not.toThrow();
        expect(env.getInsertedQueueBatches()).toHaveLength(1);
        env.setQueueOpError(null, null);
    });
});
