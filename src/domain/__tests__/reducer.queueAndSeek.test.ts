import { describe, expect, test } from 'vitest';
import type { JellyfinItem, MediaSourceInfo } from '../jellyfinTypes';
import { buildStreamInfo } from '../mediaSource';
import { buildMediaLoadSpec } from '../metadata';
import { reduceReceiver } from '../reducer';
import { createInitialState } from '../state';
import {
    AUTH,
    DIRECT_SOURCE,
    MOVIE_A,
    MOVIE_B,
    playingState,
    TRANSCODE_SOURCE
} from './reducerTestHelpers';

describe('reduceReceiver FSM — queue, seek, chapters, segments & trickplay', () => {
    test('handles MediaSegmentsLoaded, auto-skip, SkipActiveSegmentRequested, Up-Next countdown, PrefetchNextItem, and gapless transitions', () => {
        const ep1: JellyfinItem = {
            Id: 'ep-1',
            MediaType: 'Video',
            Name: 'Episode 1',
            RunTimeTicks: 3_000_000_000,
            Type: 'Episode'
        };
        const ep2: JellyfinItem = {
            Id: 'ep-2',
            MediaType: 'Video',
            Name: 'Episode 2',
            RunTimeTicks: 3_000_000_000,
            Type: 'Episode'
        };
        const epSource: MediaSourceInfo = {
            ...DIRECT_SOURCE,
            RunTimeTicks: 3_000_000_000
        };

        let state = playingState(ep1, epSource, 'ps-ep1', [ep1, ep2]);

        const staleSegs = reduceReceiver(
            state,
            {
                itemId: 'other-ep',
                segments: [
                    { endSec: 60, id: 's1', startSec: 10, type: 'Intro' }
                ],
                type: 'MediaSegmentsLoaded'
            },
            2_000
        );

        expect(staleSegs.state.segments).toStrictEqual([]);

        const loadedSegs = reduceReceiver(
            state,
            {
                itemId: 'ep-1',
                segments: [
                    { endSec: 60, id: 'intro-1', startSec: 10, type: 'Intro' },
                    {
                        endSec: 150,
                        id: 'recap-1',
                        startSec: 100,
                        type: 'Recap'
                    },
                    {
                        endSec: 300,
                        id: 'outro-1',
                        startSec: 250,
                        type: 'Outro'
                    }
                ],
                type: 'MediaSegmentsLoaded'
            },
            2_100
        );

        state = loadedSegs.state;

        const autoSkipIntro = reduceReceiver(
            state,
            { currentMediaTimeSec: 15, type: 'PlayerTimeUpdate' },
            3_000
        );

        expect(autoSkipIntro.effects).toContainEqual({
            positionSec: 60,
            type: 'PlayerSeek'
        });
        expect(autoSkipIntro.state.skippedSegmentIds).toStrictEqual([
            'intro-1'
        ]);
        expect(autoSkipIntro.state.segmentToast).toStrictEqual({
            expiresAtMs: 6_500,
            label: 'Skipped Intro'
        });

        const secondTickInIntro = reduceReceiver(
            autoSkipIntro.state,
            { currentMediaTimeSec: 16, type: 'PlayerTimeUpdate' },
            3_200
        );

        expect(
            secondTickInIntro.effects.some((e) => e.type === 'PlayerSeek')
        ).toBe(false);

        expect(
            reduceReceiver(
                createInitialState(),
                {
                    currentMediaTimeSec: 110,
                    type: 'SkipActiveSegmentRequested'
                },
                3_300
            ).effects
        ).toStrictEqual([]);

        expect(
            reduceReceiver(
                autoSkipIntro.state,
                { currentMediaTimeSec: 80, type: 'SkipActiveSegmentRequested' },
                3_400
            ).effects
        ).toStrictEqual([]);

        const manualSkipRecap = reduceReceiver(
            autoSkipIntro.state,
            { currentMediaTimeSec: 110, type: 'SkipActiveSegmentRequested' },
            3_500
        );

        expect(manualSkipRecap.effects).toStrictEqual([
            { positionSec: 150, type: 'PlayerSeek' },
            {
                delayMs: 3_500,
                timerId: 'segment_toast',
                type: 'ScheduleOverlayTimer'
            }
        ]);
        expect(manualSkipRecap.state.segmentToast).toStrictEqual({
            expiresAtMs: 7_000,
            label: 'Skipped Recap'
        });
        expect(manualSkipRecap.state.skippedSegmentIds).toStrictEqual([
            'intro-1',
            'recap-1'
        ]);

        const duplicateManualSkip = reduceReceiver(
            manualSkipRecap.state,
            { currentMediaTimeSec: 112, type: 'SkipActiveSegmentRequested' },
            3_600
        );

        expect(duplicateManualSkip.state.skippedSegmentIds).toStrictEqual([
            'intro-1',
            'recap-1'
        ]);

        const inOutro = reduceReceiver(
            manualSkipRecap.state,
            { currentMediaTimeSec: 260, type: 'PlayerTimeUpdate' },
            5_000
        );

        expect(inOutro.state.upNextCountdownSec).toBe(40);
        expect(inOutro.effects).toContainEqual({
            item: ep2,
            revision: inOutro.state.prefetchRevision,
            type: 'PrefetchNextItem'
        });

        const ep2Stream = buildStreamInfo(
            ep2,
            epSource,
            0,
            AUTH.serverAddress,
            AUTH.accessToken
        );
        const ep2LoadSpec = buildMediaLoadSpec(
            'ps-ep2-prefetch',
            ep2,
            ep2Stream,
            AUTH.serverAddress
        );
        const prefetchedState = reduceReceiver(
            inOutro.state,
            {
                prefetched: {
                    item: ep2,
                    itemId: 'ep-2',
                    loadSpec: ep2LoadSpec,
                    mediaSource: epSource,
                    revision: inOutro.state.prefetchRevision
                },
                type: 'NextItemPrefetched'
            },
            5_500
        ).state;

        const alreadyPrefetchedTick = reduceReceiver(
            prefetchedState,
            { currentMediaTimeSec: 275, type: 'PlayerTimeUpdate' },
            6_200
        );

        expect(alreadyPrefetchedTick.state.upNextCountdownSec).toBe(25);
        expect(
            alreadyPrefetchedTick.effects.some(
                (e) => e.type === 'PrefetchNextItem'
            )
        ).toBe(false);

        const gaplessEos = reduceReceiver(
            alreadyPrefetchedTick.state,
            {
                currentMediaTimeSec: 300,
                endedReason: 'END_OF_STREAM',
                playSessionId: 'ps-ep1',
                type: 'MediaFinished'
            },
            7_000
        );

        expect(gaplessEos.state.phase).toBe('loading');
        expect(gaplessEos.state.session.itemId).toBe('ep-2');
        expect(gaplessEos.state.prefetchedNext).toBeNull();
        expect(
            gaplessEos.effects.some((e) => e.type === 'ResolvePlayback')
        ).toBe(false);
        expect(
            gaplessEos.effects.find((e) => e.type === 'LoadMediaOnPlayer')
        ).toMatchObject({
            item: ep2,
            loadSpec: ep2LoadSpec
        });
        expect(
            gaplessEos.effects.filter((e) => e.type === 'ReportStopped')
        ).toHaveLength(1);

        const gaplessNextTrack = reduceReceiver(
            prefetchedState,
            { type: 'NextTrackRequested' },
            7_500
        );

        expect(gaplessNextTrack.state.phase).toBe('loading');
        expect(gaplessNextTrack.state.session.itemId).toBe('ep-2');
        expect(gaplessNextTrack.state.prefetchedNext).toBeNull();
        expect(
            gaplessNextTrack.effects.some((e) => e.type === 'ResolvePlayback')
        ).toBe(false);
        expect(
            gaplessNextTrack.effects.some((e) => e.type === 'ReportStopped')
        ).toBe(true);
        expect(
            gaplessNextTrack.effects.some((e) => e.type === 'LoadMediaOnPlayer')
        ).toBe(true);

        const last30sNoOutro = reduceReceiver(
            playingState(ep1, epSource, 'ps-tail', [ep1, ep2]),
            { currentMediaTimeSec: 280, type: 'PlayerTimeUpdate' },
            8_000
        );

        expect(last30sNoOutro.state.upNextCountdownSec).toBe(20);
        expect(last30sNoOutro.effects).toContainEqual({
            item: ep2,
            revision: last30sNoOutro.state.prefetchRevision,
            type: 'PrefetchNextItem'
        });

        const zeroDurationSession = playingState(
            { Id: 'live-1', MediaType: 'Video', Name: 'Live' },
            { ...DIRECT_SOURCE, RunTimeTicks: 0 },
            'ps-live',
            [
                { Id: 'live-1', MediaType: 'Video', Name: 'Live' },
                { Id: 'live-2', MediaType: 'Video', Name: 'Next' }
            ]
        );
        const liveTimeUpdate = reduceReceiver(
            zeroDurationSession,
            { currentMediaTimeSec: 10, type: 'PlayerTimeUpdate' },
            9_000
        );

        expect(liveTimeUpdate.state.upNextCountdownSec).toBeNull();

        const liveWithSeg = reduceReceiver(
            zeroDurationSession,
            {
                itemId: 'live-1',
                segments: [
                    { endSec: 50, id: 's-live', startSec: 5, type: 'Intro' }
                ],
                type: 'MediaSegmentsLoaded'
            },
            9_100
        ).state;
        const skipLiveZeroDuration = reduceReceiver(
            liveWithSeg,
            { currentMediaTimeSec: 10, type: 'SkipActiveSegmentRequested' },
            9_200
        );

        expect(skipLiveZeroDuration.effects).toStrictEqual([
            { positionSec: 50, type: 'PlayerSeek' },
            {
                delayMs: 3_500,
                timerId: 'segment_toast',
                type: 'ScheduleOverlayTimer'
            }
        ]);
    });

    test('computes header-auth Trickplay previews on SeekRequested, caches blob URL within tile, and preserves preview on same-item reload', () => {
        const trickplayMovie: JellyfinItem = {
            ...MOVIE_A,
            Trickplay: {
                'src-direct': {
                    '320': {
                        Height: 180,
                        Interval: 10_000,
                        ThumbnailCount: 100,
                        TileHeight: 5,
                        TileWidth: 5,
                        Width: 320
                    }
                }
            }
        };

        const active = playingState(trickplayMovie, DIRECT_SOURCE, 'ps-tp');
        const tile0Url =
            'https://jellyfin.example/Videos/movie-a/Trickplay/320/0.jpg?mediaSourceId=src-direct';
        const tile1Url =
            'https://jellyfin.example/Videos/movie-a/Trickplay/320/1.jpg?mediaSourceId=src-direct';
        const seeked = reduceReceiver(
            active,
            {
                currentMediaTimeSec: 10,
                positionTicks: 450_000_000,
                type: 'SeekRequested'
            },
            5_000
        );

        expect(seeked.state.trickplayBlobUrl).toBeNull();
        expect(seeked.state.trickplayPreview).toStrictEqual({
            height: 180,
            offsetX: 1280,
            offsetY: 0,
            tileIndex: 0,
            timestampSec: 45,
            url: tile0Url,
            width: 320
        });
        expect(seeked.state.trickplayVisibleUntilMs).toBe(8_000);
        expect(seeked.effects).toContainEqual({
            type: 'FetchTrickplayTile',
            url: tile0Url
        });

        const staleTile = reduceReceiver(
            seeked.state,
            {
                blobUrl: 'blob:https://jellyfin.example/stale',
                sourceUrl: tile1Url,
                type: 'TrickplayTileLoaded'
            },
            5_020
        );

        expect(staleTile.state.trickplayBlobUrl).toBeNull();

        const loadedTile0 = reduceReceiver(
            seeked.state,
            {
                blobUrl: 'blob:https://jellyfin.example/tile-0',
                sourceUrl: tile0Url,
                type: 'TrickplayTileLoaded'
            },
            5_040
        );

        expect(loadedTile0.state.trickplayBlobUrl).toBe(
            'blob:https://jellyfin.example/tile-0'
        );

        const sameTileSeek = reduceReceiver(
            loadedTile0.state,
            {
                currentMediaTimeSec: 45,
                positionTicks: 550_000_000,
                type: 'SeekRequested'
            },
            5_060
        );

        expect(sameTileSeek.state.trickplayBlobUrl).toBe(
            'blob:https://jellyfin.example/tile-0'
        );
        expect(sameTileSeek.state.trickplayPreview?.url).toBe(tile0Url);
        expect(sameTileSeek.effects).toContainEqual({
            type: 'FetchTrickplayTile',
            url: tile0Url
        });

        const nextTileSeek = reduceReceiver(
            sameTileSeek.state,
            {
                currentMediaTimeSec: 55,
                positionTicks: 2_600_000_000,
                type: 'SeekRequested'
            },
            5_080
        );

        expect(nextTileSeek.state.trickplayBlobUrl).toBeNull();
        expect(nextTileSeek.state.trickplayPreview?.url).toBe(tile1Url);
        expect(nextTileSeek.effects).toContainEqual({
            type: 'FetchTrickplayTile',
            url: tile1Url
        });

        const noAuthSeek = reduceReceiver(
            { ...loadedTile0.state, auth: null },
            {
                currentMediaTimeSec: 10,
                positionTicks: 450_000_000,
                type: 'SeekRequested'
            },
            5_100
        );

        expect(noAuthSeek.state.trickplayBlobUrl).toBeNull();
        expect(noAuthSeek.state.trickplayPreview).toBeNull();
        expect(noAuthSeek.state.trickplayVisibleUntilMs).toBe(0);
        expect(
            noAuthSeek.effects.some((e) => e.type === 'FetchTrickplayTile')
        ).toBe(false);

        const stopped = reduceReceiver(
            loadedTile0.state,
            { fromNativeCaf: false, type: 'StopRequested' },
            5_200
        );

        expect(stopped.state.trickplayBlobUrl).toBeNull();
        expect(stopped.effects).toContainEqual({
            type: 'ClearTrickplayCache'
        });

        const progressiveWithTp: MediaSourceInfo = {
            ...TRANSCODE_SOURCE,
            Id: 'src-direct',
            TranscodingSubProtocol: 'http',
            TranscodingUrl: '/videos/movie-a/stream.mp4'
        };
        const progActive = playingState(
            trickplayMovie,
            progressiveWithTp,
            'ps-tp-prog'
        );
        const progSeeked = reduceReceiver(
            progActive,
            {
                currentMediaTimeSec: 10,
                positionTicks: 450_000_000,
                type: 'SeekRequested'
            },
            6_000
        );

        expect(progSeeked.state.trickplayPreview?.timestampSec).toBe(45);
        expect(progSeeked.state.trickplayVisibleUntilMs).toBe(9_000);
        expect(progSeeked.effects).toContainEqual({
            type: 'FetchTrickplayTile',
            url: tile0Url
        });
        expect(progSeeked.effects).toContainEqual({
            delayMs: 3_000,
            timerId: 'trickplay',
            type: 'ScheduleOverlayTimer'
        });

        const progTileLoaded = reduceReceiver(
            progSeeked.state,
            {
                blobUrl: 'blob:https://jellyfin.example/prog-tile-0',
                sourceUrl: tile0Url,
                type: 'TrickplayTileLoaded'
            },
            6_050
        );
        const progReloadReady = reduceReceiver(
            progTileLoaded.state,
            {
                currentMediaTimeSec: 10,
                generation: progSeeked.state.loadGeneration,
                item: trickplayMovie,
                loadSpec: buildMediaLoadSpec(
                    'ps-tp-prog-2',
                    trickplayMovie,
                    buildStreamInfo(
                        trickplayMovie,
                        progressiveWithTp,
                        450_000_000,
                        AUTH.serverAddress,
                        AUTH.accessToken
                    ),
                    AUTH.serverAddress
                ),
                mediaSource: progressiveWithTp,
                type: 'PlaybackReady'
            },
            6_100
        );

        expect(progReloadReady.state.trickplayBlobUrl).toBe(
            'blob:https://jellyfin.example/prog-tile-0'
        );
        expect(progReloadReady.state.trickplayPreview?.timestampSec).toBe(45);
        expect(progReloadReady.state.trickplayVisibleUntilMs).toBe(9_000);
        expect(
            progReloadReady.effects.some(
                (e) => e.type === 'ClearTrickplayCache'
            )
        ).toBe(false);

        const diffItemReady = reduceReceiver(
            progReloadReady.state,
            {
                currentMediaTimeSec: 10,
                generation: progReloadReady.state.loadGeneration,
                item: MOVIE_B,
                loadSpec: buildMediaLoadSpec(
                    'ps-movie-b',
                    MOVIE_B,
                    buildStreamInfo(
                        MOVIE_B,
                        DIRECT_SOURCE,
                        0,
                        AUTH.serverAddress,
                        AUTH.accessToken
                    ),
                    AUTH.serverAddress
                ),
                mediaSource: DIRECT_SOURCE,
                type: 'PlaybackReady'
            },
            6_200
        );

        expect(diffItemReady.state.trickplayBlobUrl).toBeNull();
        expect(diffItemReady.state.trickplayPreview).toBeNull();
        expect(diffItemReady.effects).toContainEqual({
            type: 'ClearTrickplayCache'
        });
    });

    test('handles PlayNext insertion, full queue management, RepeatAll PreviousTrack, and Live TV CloseLiveStream lifecycle', () => {
        const movieC: JellyfinItem = {
            Id: 'movie-c',
            MediaType: 'Video',
            Name: 'Movie C',
            RunTimeTicks: 30_000_000_000,
            Type: 'Movie'
        };
        const movieD: JellyfinItem = {
            Id: 'movie-d',
            MediaType: 'Video',
            Name: 'Movie D',
            RunTimeTicks: 30_000_000_000,
            Type: 'Movie'
        };
        const base = playingState(MOVIE_A, DIRECT_SOURCE, 'ps-q', [
            MOVIE_A,
            MOVIE_B
        ]);

        expect(
            reduceReceiver(
                base,
                { items: [], type: 'QueueItemsAppended' },
                2_000
            ).effects
        ).toStrictEqual([]);
        expect(
            reduceReceiver(
                base,
                { items: [], type: 'QueueItemsInsertedNext' },
                2_010
            ).effects
        ).toStrictEqual([]);

        const appended = reduceReceiver(
            base,
            { items: [movieC], type: 'QueueItemsAppended' },
            2_020
        );

        expect(appended.state.queue.items.map((i) => i.Id)).toStrictEqual([
            'movie-a',
            'movie-b',
            'movie-c'
        ]);
        expect(appended.effects).toStrictEqual([
            {
                currentIndex: 0,
                items: [MOVIE_A, MOVIE_B, movieC],
                type: 'SyncCastQueue'
            }
        ]);

        const insertedNext = reduceReceiver(
            appended.state,
            { items: [movieD], type: 'QueueItemsInsertedNext' },
            2_030
        );

        expect(insertedNext.state.queue.items.map((i) => i.Id)).toStrictEqual([
            'movie-a',
            'movie-d',
            'movie-b',
            'movie-c'
        ]);
        expect(insertedNext.state.prefetchedNext).toBeNull();
        expect(insertedNext.effects).toStrictEqual([
            {
                currentIndex: 0,
                items: [MOVIE_A, movieD, MOVIE_B, movieC],
                type: 'SyncCastQueue'
            }
        ]);

        expect(
            reduceReceiver(
                insertedNext.state,
                { fromIndex: 0, toIndex: 0, type: 'ReorderQueueItemRequested' },
                2_040
            ).effects
        ).toStrictEqual([]);

        const reordered = reduceReceiver(
            insertedNext.state,
            { fromIndex: 3, toIndex: 1, type: 'ReorderQueueItemRequested' },
            2_050
        );

        expect(reordered.state.queue.items.map((i) => i.Id)).toStrictEqual([
            'movie-a',
            'movie-c',
            'movie-d',
            'movie-b'
        ]);
        expect(reordered.effects).toStrictEqual([
            {
                currentIndex: 0,
                items: [MOVIE_A, movieC, movieD, MOVIE_B],
                type: 'SyncCastQueue'
            }
        ]);

        const shuffled = reduceReceiver(
            reordered.state,
            { type: 'ShuffleQueueRequested' },
            2_060
        );

        expect(shuffled.state.queue.currentIndex).toBe(0);
        expect(shuffled.state.queue.items[0]?.Id).toBe('movie-a');
        expect(shuffled.effects[0]?.type).toBe('SyncCastQueue');

        expect(
            reduceReceiver(
                createInitialState(),
                { type: 'ShuffleQueueRequested' },
                2_070
            ).effects
        ).toStrictEqual([]);

        expect(
            reduceReceiver(
                reordered.state,
                { index: 99, type: 'JumpToQueueIndexRequested' },
                2_080
            ).effects
        ).toStrictEqual([]);

        const jumped = reduceReceiver(
            reordered.state,
            { index: 2, type: 'JumpToQueueIndexRequested' },
            2_090
        );

        expect(jumped.state.phase).toBe('resolving');
        expect(jumped.state.queue.currentIndex).toBe(2);
        expect(jumped.effects.some((e) => e.type === 'SyncCastQueue')).toBe(
            false
        );
        expect(jumped.effects).toContainEqual({
            type: 'StopBackdropRotation'
        });
        expect(
            jumped.effects.find((e) => e.type === 'ResolvePlayback')
        ).toMatchObject({
            item: movieD,
            type: 'ResolvePlayback'
        });

        const jumpedReady = reduceReceiver(
            jumped.state,
            {
                currentMediaTimeSec: 0,
                generation: jumped.state.loadGeneration,
                item: movieD,
                loadSpec: buildMediaLoadSpec(
                    'ps-jump-d',
                    movieD,
                    buildStreamInfo(
                        movieD,
                        DIRECT_SOURCE,
                        0,
                        AUTH.serverAddress,
                        AUTH.accessToken
                    ),
                    AUTH.serverAddress
                ),
                mediaSource: DIRECT_SOURCE,
                type: 'PlaybackReady'
            },
            2_095
        );

        expect(jumpedReady.effects).toContainEqual({
            currentIndex: 2,
            items: [MOVIE_A, movieC, movieD, MOVIE_B],
            type: 'SyncCastQueue'
        });

        expect(
            reduceReceiver(
                reordered.state,
                { index: 99, type: 'RemoveQueueItemRequested' },
                2_100
            ).effects
        ).toStrictEqual([]);

        const removedNonActive = reduceReceiver(
            reordered.state,
            { index: 3, type: 'RemoveQueueItemRequested' },
            2_110
        );

        expect(
            removedNonActive.state.queue.items.map((i) => i.Id)
        ).toStrictEqual(['movie-a', 'movie-c', 'movie-d']);
        expect(removedNonActive.state.phase).toBe('playing');
        expect(removedNonActive.effects).toStrictEqual([
            {
                currentIndex: 0,
                items: [MOVIE_A, movieC, movieD],
                type: 'SyncCastQueue'
            }
        ]);

        const removedActiveWithNext = reduceReceiver(
            removedNonActive.state,
            { index: 0, type: 'RemoveQueueItemRequested' },
            2_120
        );

        expect(removedActiveWithNext.state.phase).toBe('resolving');
        expect(
            removedActiveWithNext.state.queue.items.map((i) => i.Id)
        ).toStrictEqual(['movie-c', 'movie-d']);
        expect(
            removedActiveWithNext.effects.find(
                (e) => e.type === 'ResolvePlayback'
            )
        ).toMatchObject({
            item: movieC,
            type: 'ResolvePlayback'
        });

        const singleItemPlaying = playingState(MOVIE_A, DIRECT_SOURCE, 'ps-1', [
            MOVIE_A
        ]);
        const removedLastActive = reduceReceiver(
            singleItemPlaying,
            { index: 0, type: 'RemoveQueueItemRequested' },
            2_130
        );

        expect(removedLastActive.state.phase).toBe('idle');
        expect(removedLastActive.effects).toContainEqual({
            type: 'PlayerStop'
        });
        expect(removedLastActive.effects).toContainEqual({
            currentIndex: -1,
            items: [],
            type: 'SyncCastQueue'
        });

        const repeatAllStart = reduceReceiver(
            base,
            {
                currentMediaTimeSec: 5,
                repeatMode: 'RepeatAll',
                type: 'SetRepeatModeRequested'
            },
            2_140
        ).state;
        const wrappedPrev = reduceReceiver(
            repeatAllStart,
            { type: 'PreviousTrackRequested' },
            2_150
        );

        expect(wrappedPrev.state.queue.currentIndex).toBe(1);
        expect(
            wrappedPrev.effects.find((e) => e.type === 'ResolvePlayback')
        ).toMatchObject({
            item: MOVIE_B,
            type: 'ResolvePlayback'
        });

        const liveSourceA: MediaSourceInfo = {
            ...DIRECT_SOURCE,
            Id: 'src-live-a',
            IsInfiniteStream: true,
            LiveStreamId: 'tuner-a'
        };
        const liveSourceB: MediaSourceInfo = {
            ...DIRECT_SOURCE,
            Id: 'src-live-b',
            IsInfiniteStream: true,
            LiveStreamId: 'tuner-b'
        };
        const livePlaying = playingState(MOVIE_A, liveSourceA, 'ps-live-a');

        const liveSwitch = reduceReceiver(
            livePlaying,
            {
                currentMediaTimeSec: 10,
                generation: livePlaying.loadGeneration,
                item: MOVIE_B,
                loadSpec: buildMediaLoadSpec(
                    'ps-live-b',
                    MOVIE_B,
                    buildStreamInfo(
                        MOVIE_B,
                        liveSourceB,
                        0,
                        AUTH.serverAddress,
                        AUTH.accessToken
                    ),
                    AUTH.serverAddress
                ),
                mediaSource: liveSourceB,
                type: 'PlaybackReady'
            },
            2_200
        );

        expect(liveSwitch.effects).toContainEqual({
            liveStreamId: 'tuner-a',
            type: 'CloseLiveStream'
        });

        const sameLiveReload = reduceReceiver(
            livePlaying,
            {
                currentMediaTimeSec: 12,
                generation: livePlaying.loadGeneration,
                item: MOVIE_A,
                loadSpec: buildMediaLoadSpec(
                    'ps-live-a2',
                    MOVIE_A,
                    buildStreamInfo(
                        MOVIE_A,
                        liveSourceA,
                        0,
                        AUTH.serverAddress,
                        AUTH.accessToken
                    ),
                    AUTH.serverAddress
                ),
                mediaSource: liveSourceA,
                type: 'PlaybackReady'
            },
            2_210
        );

        expect(
            sameLiveReload.effects.some((e) => e.type === 'CloseLiveStream')
        ).toBe(false);

        const liveShutdown = reduceReceiver(
            livePlaying,
            { currentMediaTimeSec: 15, type: 'ShutdownRequested' },
            2_220
        );

        expect(liveShutdown.effects).toContainEqual({
            keepalive: true,
            liveStreamId: 'tuner-a',
            type: 'CloseLiveStream'
        });

        const liveFinished = reduceReceiver(
            livePlaying,
            {
                currentMediaTimeSec: 20,
                endedReason: 'END_OF_STREAM',
                playSessionId: 'ps-live-a',
                type: 'MediaFinished'
            },
            2_230
        );

        expect(liveFinished.effects).toContainEqual({
            liveStreamId: 'tuner-a',
            type: 'CloseLiveStream'
        });
    });

    test('handles chapters, NativeSeekPerformed, progressive segment skip, music prefetch, audiobook lyric skip, playback rate, in-place audio, and multi-version switch', () => {
        const chapteredMovie: JellyfinItem = {
            ...MOVIE_A,
            Chapters: [
                { Name: 'Act 2', StartPositionTicks: 600_000_000 },
                { Name: 'Act 1', StartPositionTicks: 100_000_000 },
                { Name: 'Act 3', StartPositionTicks: 1_200_000_000 },
                { Name: 'Invalid', StartPositionTicks: -1 }
            ],
            Trickplay: {
                'src-direct': {
                    '320': {
                        Height: 180,
                        Interval: 10_000,
                        ThumbnailCount: 50,
                        TileHeight: 5,
                        TileWidth: 5,
                        Width: 320
                    }
                }
            }
        };

        expect(
            reduceReceiver(
                createInitialState(),
                { currentMediaTimeSec: 5, type: 'NextChapterRequested' },
                1_000
            ).effects
        ).toStrictEqual([]);
        expect(
            reduceReceiver(
                createInitialState(),
                { currentMediaTimeSec: 5, type: 'PreviousChapterRequested' },
                1_010
            ).effects
        ).toStrictEqual([]);
        expect(
            reduceReceiver(
                createInitialState(),
                { positionSec: 20, type: 'NativeSeekPerformed' },
                1_020
            ).effects
        ).toStrictEqual([]);

        const noChapterActive = playingState(
            MOVIE_A,
            DIRECT_SOURCE,
            'ps-nochap'
        );

        expect(
            reduceReceiver(
                noChapterActive,
                { currentMediaTimeSec: 15, type: 'NextChapterRequested' },
                1_030
            ).effects
        ).toStrictEqual([]);
        expect(
            reduceReceiver(
                noChapterActive,
                { currentMediaTimeSec: 15, type: 'PreviousChapterRequested' },
                1_040
            ).effects
        ).toStrictEqual([]);

        const chapterActive = playingState(
            chapteredMovie,
            DIRECT_SOURCE,
            'ps-chap'
        );

        const nextChap1 = reduceReceiver(
            chapterActive,
            { currentMediaTimeSec: 5, type: 'NextChapterRequested' },
            1_100
        );

        expect(nextChap1.effects[0]).toStrictEqual({
            positionSec: 10,
            type: 'PlayerSeek'
        });
        expect(nextChap1.effects[1]?.type).toBe('ReportProgress');

        expect(
            reduceReceiver(
                chapterActive,
                { currentMediaTimeSec: 130, type: 'NextChapterRequested' },
                1_110
            ).effects
        ).toStrictEqual([]);

        expect(
            reduceReceiver(
                chapterActive,
                { currentMediaTimeSec: 5, type: 'PreviousChapterRequested' },
                1_120
            ).effects
        ).toStrictEqual([]);

        const prevRestart = reduceReceiver(
            chapterActive,
            { currentMediaTimeSec: 70, type: 'PreviousChapterRequested' },
            1_130
        );

        expect(prevRestart.effects[0]).toStrictEqual({
            positionSec: 60,
            type: 'PlayerSeek'
        });

        const prevEarlier = reduceReceiver(
            chapterActive,
            { currentMediaTimeSec: 62, type: 'PreviousChapterRequested' },
            1_140
        );

        expect(prevEarlier.effects[0]).toStrictEqual({
            positionSec: 10,
            type: 'PlayerSeek'
        });

        const prevAtFirst = reduceReceiver(
            chapterActive,
            { currentMediaTimeSec: 11, type: 'PreviousChapterRequested' },
            1_150
        );

        expect(prevAtFirst.effects[0]).toStrictEqual({
            positionSec: 10,
            type: 'PlayerSeek'
        });

        const progSource: MediaSourceInfo = {
            Container: 'mkv',
            Id: 'src-prog-chap',
            MediaStreams: [],
            RunTimeTicks: 3_000_000_000,
            SupportsDirectPlay: false,
            SupportsDirectStream: false,
            SupportsTranscoding: true,
            TranscodingContainer: 'mp4',
            TranscodingSubProtocol: 'http',
            TranscodingUrl: '/videos/movie-a/stream.mp4'
        };
        const progChapActive = playingState(
            chapteredMovie,
            progSource,
            'ps-pchap'
        );
        const progNextChap = reduceReceiver(
            progChapActive,
            { currentMediaTimeSec: 15, type: 'NextChapterRequested' },
            1_160
        );

        expect(progNextChap.state.phase).toBe('resolving');
        expect(progNextChap.effects[1]).toMatchObject({
            options: { startPositionTicks: 600_000_000 },
            type: 'ResolvePlayback'
        });

        const nativeSeek = reduceReceiver(
            chapterActive,
            { positionSec: 45, type: 'NativeSeekPerformed' },
            2_000
        );

        expect(nativeSeek.state.currentMediaTimeSec).toBe(45);
        expect(nativeSeek.state.trickplayPreview?.timestampSec).toBe(45);
        expect(nativeSeek.effects).toStrictEqual([
            {
                type: 'FetchTrickplayTile',
                url: 'https://jellyfin.example/Videos/movie-a/Trickplay/320/0.jpg?mediaSourceId=src-direct'
            },
            {
                delayMs: 3_000,
                timerId: 'trickplay',
                type: 'ScheduleOverlayTimer'
            }
        ]);

        const nativeSeekNeg = reduceReceiver(
            noChapterActive,
            { positionSec: -5, type: 'NativeSeekPerformed' },
            2_010
        );

        expect(nativeSeekNeg.state.currentMediaTimeSec).toBe(0);
        expect(nativeSeekNeg.effects).toStrictEqual([]);

        const progWithSegs = reduceReceiver(
            progChapActive,
            {
                itemId: 'movie-a',
                segments: [
                    { endSec: 60, id: 'intro-p', startSec: 10, type: 'Intro' },
                    {
                        endSec: 120,
                        id: 'recap-p',
                        startSec: 90,
                        type: 'Recap'
                    }
                ],
                type: 'MediaSegmentsLoaded'
            },
            3_000
        ).state;
        const progAutoSkip = reduceReceiver(
            progWithSegs,
            { currentMediaTimeSec: 15, type: 'PlayerTimeUpdate' },
            3_100
        );

        expect(progAutoSkip.state.phase).toBe('resolving');
        expect(progAutoSkip.state.skippedSegmentIds).toStrictEqual(['intro-p']);
        expect(progAutoSkip.state.segmentToast?.label).toBe('Skipped Intro');
        expect(progAutoSkip.effects[1]).toMatchObject({
            options: { startPositionTicks: 600_000_000 },
            type: 'ResolvePlayback'
        });

        const progReloaded = reduceReceiver(
            progAutoSkip.state,
            {
                currentMediaTimeSec: 15,
                generation: progAutoSkip.state.loadGeneration,
                item: chapteredMovie,
                loadSpec: buildMediaLoadSpec(
                    'ps-pchap-2',
                    chapteredMovie,
                    buildStreamInfo(
                        chapteredMovie,
                        progSource,
                        600_000_000,
                        AUTH.serverAddress,
                        AUTH.accessToken
                    ),
                    AUTH.serverAddress
                ),
                mediaSource: progSource,
                type: 'PlaybackReady'
            },
            3_200
        ).state;

        expect(progReloaded.skippedSegmentIds).toStrictEqual(['intro-p']);
        expect(progReloaded.segmentToast?.label).toBe('Skipped Intro');

        const progManualSkip = reduceReceiver(
            progWithSegs,
            { currentMediaTimeSec: 95, type: 'SkipActiveSegmentRequested' },
            3_300
        );

        expect(progManualSkip.state.phase).toBe('resolving');
        expect(progManualSkip.effects[1]).toMatchObject({
            options: { startPositionTicks: 1_200_000_000 },
            type: 'ResolvePlayback'
        });

        const song1: JellyfinItem = {
            Id: 'song-1',
            MediaType: 'Audio',
            Name: 'Song 1',
            RunTimeTicks: 2_000_000_000,
            Type: 'Audio'
        };
        const song2: JellyfinItem = {
            Id: 'song-2',
            MediaType: 'Audio',
            Name: 'Song 2',
            RunTimeTicks: 2_000_000_000,
            Type: 'Audio'
        };
        const audioPlaying = playingState(
            song1,
            { ...DIRECT_SOURCE, RunTimeTicks: 2_000_000_000 },
            'ps-audio-1',
            [song1, song2]
        );
        const audioTailTick = reduceReceiver(
            audioPlaying,
            { currentMediaTimeSec: 180, type: 'PlayerTimeUpdate' },
            6_000
        );

        expect(audioTailTick.state.upNextCountdownSec).toBeNull();
        expect(audioTailTick.effects).toContainEqual({
            item: song2,
            revision: audioPlaying.prefetchRevision,
            type: 'PrefetchNextItem'
        });

        const audiobookItem: JellyfinItem = {
            Id: 'ab-1',
            MediaType: 'Audio',
            Name: 'Chapter 1',
            Type: 'AudioBook'
        };
        const abReady = reduceReceiver(
            audioPlaying,
            {
                currentMediaTimeSec: 10,
                generation: audioPlaying.loadGeneration,
                item: audiobookItem,
                loadSpec: buildMediaLoadSpec(
                    'ps-ab',
                    audiobookItem,
                    buildStreamInfo(
                        audiobookItem,
                        DIRECT_SOURCE,
                        0,
                        AUTH.serverAddress,
                        AUTH.accessToken
                    ),
                    AUTH.serverAddress
                ),
                mediaSource: DIRECT_SOURCE,
                type: 'PlaybackReady'
            },
            6_100
        );

        expect(
            abReady.effects.some(
                (e) =>
                    e.type === 'FetchLyrics' || e.type === 'FetchMediaSegments'
            )
        ).toBe(false);

        const bookItem: JellyfinItem = {
            Id: 'bk-1',
            MediaType: 'Book',
            Name: 'Book 1',
            Type: 'Book'
        };
        const bkReady = reduceReceiver(
            abReady.state,
            {
                currentMediaTimeSec: 0,
                generation: abReady.state.loadGeneration,
                item: bookItem,
                loadSpec: buildMediaLoadSpec(
                    'ps-bk',
                    bookItem,
                    buildStreamInfo(
                        bookItem,
                        DIRECT_SOURCE,
                        0,
                        AUTH.serverAddress,
                        AUTH.accessToken
                    ),
                    AUTH.serverAddress
                ),
                mediaSource: DIRECT_SOURCE,
                type: 'PlaybackReady'
            },
            6_150
        );

        expect(bkReady.effects.some((e) => e.type === 'FetchLyrics')).toBe(
            false
        );

        const clampedSlow = reduceReceiver(
            chapterActive,
            { playbackRate: 0.1, type: 'SetPlaybackRateRequested' },
            7_000
        );

        expect(clampedSlow.state.playbackRate).toBe(0.5);
        expect(clampedSlow.state.session.playbackRate).toBe(0.5);
        expect(clampedSlow.effects).toStrictEqual([
            { playbackRate: 0.5, type: 'SetPlayerPlaybackRate' },
            { delayMs: 2_500, timerId: 'osd', type: 'ScheduleOverlayTimer' }
        ]);

        const clampedFast = reduceReceiver(
            clampedSlow.state,
            { playbackRate: 8, type: 'SetPlaybackRateRequested' },
            7_010
        );

        expect(clampedFast.state.playbackRate).toBe(2);

        const nanRate = reduceReceiver(
            clampedFast.state,
            { playbackRate: Number.NaN, type: 'SetPlaybackRateRequested' },
            7_020
        );

        expect(nanRate.state.playbackRate).toBe(1);

        const idleRateEvent = reduceReceiver(
            createInitialState(),
            {
                currentMediaTimeSec: 0,
                playbackRate: 1.5,
                type: 'PlayerRateChanged'
            },
            7_030
        );

        expect(idleRateEvent.state.playbackRate).toBe(1.5);
        expect(idleRateEvent.effects).toStrictEqual([]);

        const activeRateEvent = reduceReceiver(
            chapterActive,
            {
                currentMediaTimeSec: 25,
                playbackRate: 1.75,
                type: 'PlayerRateChanged'
            },
            7_040
        );

        expect(activeRateEvent.state.playbackRate).toBe(1.75);
        expect(activeRateEvent.effects[0]).toMatchObject({
            broadcastType: 'playstatechange',
            params: { PlaybackRate: 1.75 },
            reportToServer: true,
            type: 'ReportProgress'
        });

        const ratePersistedLoad = reduceReceiver(
            activeRateEvent.state,
            {
                currentMediaTimeSec: 25,
                generation: activeRateEvent.state.loadGeneration,
                item: MOVIE_B,
                loadSpec: buildMediaLoadSpec(
                    'ps-rate-next',
                    MOVIE_B,
                    buildStreamInfo(
                        MOVIE_B,
                        DIRECT_SOURCE,
                        0,
                        AUTH.serverAddress,
                        AUTH.accessToken
                    ),
                    AUTH.serverAddress
                ),
                mediaSource: DIRECT_SOURCE,
                type: 'PlaybackReady'
            },
            7_050
        );

        expect(ratePersistedLoad.state.session.playbackRate).toBe(1.75);
        expect(ratePersistedLoad.effects).toContainEqual({
            playbackRate: 1.75,
            type: 'SetPlayerPlaybackRate'
        });

        expect(
            reduceReceiver(
                createInitialState(),
                {
                    currentMediaTimeSec: 0,
                    index: 1,
                    inPlaceTrackId: 10,
                    type: 'SetAudioStreamIndexRequested'
                },
                8_000
            ).effects
        ).toStrictEqual([]);

        const multiAudioSource: MediaSourceInfo = {
            ...DIRECT_SOURCE,
            MediaStreams: [
                { Index: 1, Language: 'eng', Type: 'Audio' },
                { Index: 2, Type: 'Audio' }
            ]
        };
        const multiAudioPlaying = playingState(
            MOVIE_A,
            multiAudioSource,
            'ps-maudio'
        );
        const inPlaceWithLang = reduceReceiver(
            multiAudioPlaying,
            {
                currentMediaTimeSec: 30,
                index: 1,
                inPlaceTrackId: 101,
                type: 'SetAudioStreamIndexRequested'
            },
            8_010
        );

        expect(inPlaceWithLang.state.phase).toBe('playing');
        expect(inPlaceWithLang.state.session.audioStreamIndex).toBe(1);
        expect(inPlaceWithLang.effects[0]).toStrictEqual({
            language: 'eng',
            trackId: 101,
            type: 'ApplyAudioTrack'
        });
        expect(inPlaceWithLang.effects[1]?.type).toBe('ReportProgress');

        const inPlaceNoLang = reduceReceiver(
            {
                ...multiAudioPlaying,
                session: {
                    ...multiAudioPlaying.session,
                    mediaSource: null
                }
            },
            {
                currentMediaTimeSec: 32,
                index: 2,
                inPlaceTrackId: 102,
                type: 'SetAudioStreamIndexRequested'
            },
            8_020
        );

        expect(inPlaceNoLang.effects[0]).toStrictEqual({
            trackId: 102,
            type: 'ApplyAudioTrack'
        });

        expect(
            reduceReceiver(
                multiAudioPlaying,
                {
                    currentMediaTimeSec: 40,
                    mediaSourceId: '   ',
                    type: 'SetMediaSourceIdRequested'
                },
                8_030
            ).effects
        ).toStrictEqual([]);

        const versionSwitch = reduceReceiver(
            multiAudioPlaying,
            {
                currentMediaTimeSec: 40,
                mediaSourceId: 'src-1080p',
                type: 'SetMediaSourceIdRequested'
            },
            8_040
        );

        expect(versionSwitch.state.phase).toBe('resolving');
        expect(versionSwitch.effects[1]).toMatchObject({
            options: {
                items: [],
                mediaSourceId: 'src-1080p',
                startPositionTicks: 400_000_000
            },
            skipItemLookup: true,
            type: 'ResolvePlayback'
        });
    });

    test('prevents SetPlaybackRateRequested re-entrancy from native CAF, deduplicates chapter timestamps, and handles empty QueueItemsInsertedNext', () => {
        const dupChaptersMovie: JellyfinItem = {
            ...MOVIE_A,
            Chapters: [
                { Name: 'Intro', StartPositionTicks: 0 },
                { Name: 'Scene 2 (dup A)', StartPositionTicks: 600_000_000 },
                { Name: 'Scene 2 (dup B)', StartPositionTicks: 600_000_000 },
                { Name: 'Scene 3', StartPositionTicks: 1_200_000_000 }
            ]
        };
        const active = playingState(dupChaptersMovie, DIRECT_SOURCE, 'ps-dup');

        const nativeRate = reduceReceiver(
            active,
            {
                fromNativeCaf: true,
                playbackRate: 1.5,
                type: 'SetPlaybackRateRequested'
            },
            1_000
        );

        expect(nativeRate.state.playbackRate).toBe(1.5);
        expect(nativeRate.state.session.playbackRate).toBe(1.5);
        expect(
            nativeRate.effects.some((e) => e.type === 'SetPlayerPlaybackRate')
        ).toBe(false);
        expect(nativeRate.effects).toStrictEqual([
            { delayMs: 2_500, timerId: 'osd', type: 'ScheduleOverlayTimer' }
        ]);

        const senderRate = reduceReceiver(
            nativeRate.state,
            {
                fromNativeCaf: false,
                playbackRate: 2,
                type: 'SetPlaybackRateRequested'
            },
            1_050
        );

        expect(senderRate.state.playbackRate).toBe(2);
        expect(senderRate.effects).toStrictEqual([
            { playbackRate: 2, type: 'SetPlayerPlaybackRate' },
            { delayMs: 2_500, timerId: 'osd', type: 'ScheduleOverlayTimer' }
        ]);

        const prevPastDuplicate = reduceReceiver(
            active,
            { currentMediaTimeSec: 61, type: 'PreviousChapterRequested' },
            1_100
        );

        expect(prevPastDuplicate.effects[0]).toStrictEqual({
            positionSec: 0,
            type: 'PlayerSeek'
        });

        const insertedOnIdle = reduceReceiver(
            createInitialState(),
            { items: [MOVIE_A, MOVIE_B], type: 'QueueItemsInsertedNext' },
            1_200
        );

        expect(insertedOnIdle.state.queue.currentIndex).toBe(-1);
        expect(insertedOnIdle.effects).toStrictEqual([
            {
                currentIndex: -1,
                items: [MOVIE_A, MOVIE_B],
                type: 'SyncCastQueue'
            }
        ]);

        const startedFromInserted = reduceReceiver(
            insertedOnIdle.state,
            { type: 'NextTrackRequested' },
            1_250
        );

        expect(startedFromInserted.state.queue.currentIndex).toBe(0);
        expect(
            startedFromInserted.effects.find(
                (e) => e.type === 'ResolvePlayback'
            )
        ).toMatchObject({
            item: MOVIE_A,
            type: 'ResolvePlayback'
        });
    });

    test('handles Outro and EOF segment skips cleanly across next-item, prefetched, clamped seek, progressive stop, and localized toasts', () => {
        const ep1: JellyfinItem = {
            Id: 'ep-outro-1',
            MediaType: 'Video',
            Name: 'Episode 1',
            RunTimeTicks: 3_000_000_000,
            Type: 'Episode'
        };
        const ep2: JellyfinItem = {
            Id: 'ep-outro-2',
            MediaType: 'Video',
            Name: 'Episode 2',
            RunTimeTicks: 3_000_000_000,
            Type: 'Episode'
        };
        const epSource: MediaSourceInfo = {
            ...DIRECT_SOURCE,
            RunTimeTicks: 3_000_000_000
        };
        const progEpSource: MediaSourceInfo = {
            ...TRANSCODE_SOURCE,
            RunTimeTicks: 3_000_000_000,
            TranscodingSubProtocol: 'http',
            TranscodingUrl: '/videos/ep-outro-1/stream.mp4'
        };

        const basePlaying = playingState(ep1, epSource, 'ps-o1', [ep1, ep2]);
        const localizedState = reduceReceiver(
            {
                ...basePlaying,
                locale: 'de'
            },
            {
                itemId: 'ep-outro-1',
                segments: [
                    { endSec: 40, id: 'intro-de', startSec: 5, type: 'Intro' },
                    {
                        endSec: 300,
                        id: 'outro-de',
                        startSec: 260,
                        type: 'Outro'
                    }
                ],
                type: 'MediaSegmentsLoaded'
            },
            2_000
        ).state;

        const autoSkipDe = reduceReceiver(
            localizedState,
            { currentMediaTimeSec: 10, type: 'PlayerTimeUpdate' },
            2_100
        );

        expect(autoSkipDe.state.segmentToast?.label).toBe('Intro übersprungen');

        const skipOutroNext = reduceReceiver(
            autoSkipDe.state,
            { currentMediaTimeSec: 270, type: 'SkipActiveSegmentRequested' },
            2_200
        );

        expect(skipOutroNext.state.phase).toBe('resolving');
        expect(skipOutroNext.state.queue.currentIndex).toBe(1);
        expect(skipOutroNext.state.segmentToast?.label).toBe(
            'Abspann wird übersprungen'
        );
        expect(skipOutroNext.effects.some((e) => e.type === 'PlayerSeek')).toBe(
            false
        );
        expect(
            skipOutroNext.effects.find((e) => e.type === 'ResolvePlayback')
        ).toMatchObject({
            item: ep2,
            type: 'ResolvePlayback'
        });

        const ep2PrefetchSpec = buildMediaLoadSpec(
            'ps-o2-pf',
            ep2,
            buildStreamInfo(
                ep2,
                epSource,
                0,
                AUTH.serverAddress,
                AUTH.accessToken
            ),
            AUTH.serverAddress
        );
        const withPrefetch = reduceReceiver(
            autoSkipDe.state,
            {
                prefetched: {
                    item: ep2,
                    itemId: 'ep-outro-2',
                    loadSpec: ep2PrefetchSpec,
                    mediaSource: epSource,
                    revision: autoSkipDe.state.prefetchRevision
                },
                type: 'NextItemPrefetched'
            },
            2_250
        ).state;
        const skipOutroPrefetched = reduceReceiver(
            withPrefetch,
            { currentMediaTimeSec: 275, type: 'SkipActiveSegmentRequested' },
            2_300
        );

        expect(skipOutroPrefetched.state.phase).toBe('loading');
        expect(skipOutroPrefetched.state.session.itemId).toBe('ep-outro-2');
        expect(skipOutroPrefetched.state.segmentToast?.label).toBe(
            'Abspann wird übersprungen'
        );
        expect(
            skipOutroPrefetched.effects.some(
                (e) => e.type === 'LoadMediaOnPlayer'
            )
        ).toBe(true);

        const eofCommercialState = reduceReceiver(
            basePlaying,
            {
                itemId: 'ep-outro-1',
                segments: [
                    {
                        endSec: 299.5,
                        id: 'ad-eof',
                        startSec: 280,
                        type: 'Commercial'
                    }
                ],
                type: 'MediaSegmentsLoaded'
            },
            2_400
        ).state;
        const skipEofCommercial = reduceReceiver(
            eofCommercialState,
            { currentMediaTimeSec: 285, type: 'SkipActiveSegmentRequested' },
            2_450
        );

        expect(skipEofCommercial.state.phase).toBe('resolving');
        expect(skipEofCommercial.state.queue.currentIndex).toBe(1);
        expect(skipEofCommercial.state.segmentToast?.label).toBe('Skipped Ad');

        const soloDirect = reduceReceiver(
            playingState(ep1, epSource, 'ps-solo-outro', [ep1]),
            {
                itemId: 'ep-outro-1',
                segments: [
                    {
                        endSec: 300,
                        id: 'outro-solo',
                        startSec: 260,
                        type: 'Outro'
                    }
                ],
                type: 'MediaSegmentsLoaded'
            },
            3_000
        ).state;
        const skipSoloDirect = reduceReceiver(
            soloDirect,
            { currentMediaTimeSec: 270, type: 'SkipActiveSegmentRequested' },
            3_100
        );

        expect(skipSoloDirect.effects).toStrictEqual([
            { positionSec: 299.5, type: 'PlayerSeek' },
            {
                delayMs: 3_500,
                timerId: 'segment_toast',
                type: 'ScheduleOverlayTimer'
            }
        ]);
        expect(skipSoloDirect.state.segmentToast?.label).toBe(
            'Skipping credits'
        );

        const soloZeroDuration = reduceReceiver(
            playingState(
                { Id: 'ep-zero', MediaType: 'Video', Name: 'Zero' },
                { ...DIRECT_SOURCE, RunTimeTicks: 0 },
                'ps-zero',
                [{ Id: 'ep-zero', MediaType: 'Video', Name: 'Zero' }]
            ),
            {
                itemId: 'ep-zero',
                segments: [
                    {
                        endSec: 120,
                        id: 'outro-zero',
                        startSec: 90,
                        type: 'Outro'
                    }
                ],
                type: 'MediaSegmentsLoaded'
            },
            3_200
        ).state;
        const skipSoloZero = reduceReceiver(
            soloZeroDuration,
            { currentMediaTimeSec: 100, type: 'SkipActiveSegmentRequested' },
            3_250
        );

        expect(skipSoloZero.effects).toStrictEqual([
            { positionSec: 120, type: 'PlayerSeek' },
            {
                delayMs: 3_500,
                timerId: 'segment_toast',
                type: 'ScheduleOverlayTimer'
            }
        ]);

        const soloProgressive = reduceReceiver(
            playingState(ep1, progEpSource, 'ps-prog-outro', [ep1]),
            {
                itemId: 'ep-outro-1',
                segments: [
                    {
                        endSec: 300,
                        id: 'outro-prog',
                        startSec: 260,
                        type: 'Outro'
                    }
                ],
                type: 'MediaSegmentsLoaded'
            },
            3_300
        ).state;
        const skipSoloProgressive = reduceReceiver(
            soloProgressive,
            { currentMediaTimeSec: 270, type: 'SkipActiveSegmentRequested' },
            3_350
        );

        expect(skipSoloProgressive.state.phase).toBe('idle');
        expect(skipSoloProgressive.effects).toContainEqual({
            type: 'PlayerStop'
        });
        expect(
            skipSoloProgressive.effects.some(
                (e) => e.type === 'ResolvePlayback'
            )
        ).toBe(false);
    });

    test('preserves segments, skippedSegmentIds, and lyrics on same-item stream reload without re-fetching', () => {
        const progSource: MediaSourceInfo = {
            ...TRANSCODE_SOURCE,
            TranscodingSubProtocol: 'http',
            TranscodingUrl: '/videos/movie-a/stream.mp4'
        };
        const activeVideo = reduceReceiver(
            playingState(MOVIE_A, progSource, 'ps-same-v1'),
            {
                itemId: 'movie-a',
                segments: [
                    {
                        endSec: 60,
                        id: 'intro-once',
                        startSec: 10,
                        type: 'Intro'
                    }
                ],
                type: 'MediaSegmentsLoaded'
            },
            1_000
        ).state;
        const autoSkipped = reduceReceiver(
            activeVideo,
            { currentMediaTimeSec: 15, type: 'PlayerTimeUpdate' },
            1_100
        );

        expect(autoSkipped.state.skippedSegmentIds).toStrictEqual([
            'intro-once'
        ]);

        const reloadedVideo = reduceReceiver(
            autoSkipped.state,
            {
                currentMediaTimeSec: 15,
                generation: autoSkipped.state.loadGeneration,
                item: MOVIE_A,
                loadSpec: buildMediaLoadSpec(
                    'ps-same-v2',
                    MOVIE_A,
                    buildStreamInfo(
                        MOVIE_A,
                        progSource,
                        600_000_000,
                        AUTH.serverAddress,
                        AUTH.accessToken
                    ),
                    AUTH.serverAddress
                ),
                mediaSource: progSource,
                type: 'PlaybackReady'
            },
            1_200
        );

        expect(
            reloadedVideo.effects.some((e) => e.type === 'FetchMediaSegments')
        ).toBe(false);
        expect(reloadedVideo.state.segments).toHaveLength(1);
        expect(reloadedVideo.state.skippedSegmentIds).toStrictEqual([
            'intro-once'
        ]);

        const playingAfterReload = reduceReceiver(
            reloadedVideo.state,
            { currentMediaTimeSec: 0, type: 'PlayerPlaying' },
            1_300
        ).state;
        const noLoopTick = reduceReceiver(
            {
                ...playingAfterReload,
                session: {
                    ...playingAfterReload.session,
                    startPositionTicks: 150_000_000
                }
            },
            { currentMediaTimeSec: 0, type: 'PlayerTimeUpdate' },
            1_400
        );

        expect(
            noLoopTick.effects.some((e) => e.type === 'ResolvePlayback')
        ).toBe(false);

        const songItem: JellyfinItem = {
            Id: 'song-reload',
            MediaType: 'Audio',
            Name: 'Reloadable Song',
            RunTimeTicks: 2_000_000_000,
            Type: 'Audio'
        };
        const activeSong = reduceReceiver(
            playingState(songItem, DIRECT_SOURCE, 'ps-song-1'),
            {
                itemId: 'song-reload',
                lines: [{ startSec: 5, text: 'Keep these lyrics' }],
                type: 'LyricsLoaded'
            },
            2_000
        ).state;
        const reloadedSong = reduceReceiver(
            activeSong,
            {
                currentMediaTimeSec: 10,
                generation: activeSong.loadGeneration,
                item: songItem,
                loadSpec: buildMediaLoadSpec(
                    'ps-song-2',
                    songItem,
                    buildStreamInfo(
                        songItem,
                        TRANSCODE_SOURCE,
                        100_000_000,
                        AUTH.serverAddress,
                        AUTH.accessToken
                    ),
                    AUTH.serverAddress
                ),
                mediaSource: TRANSCODE_SOURCE,
                type: 'PlaybackReady'
            },
            2_100
        );

        expect(reloadedSong.effects.some((e) => e.type === 'FetchLyrics')).toBe(
            false
        );
        expect(reloadedSong.state.lyrics).toStrictEqual([
            { startSec: 5, text: 'Keep these lyrics' }
        ]);
    });
});
