import { describe, expect, test } from 'vitest';
import { buildPlaybackStats } from '../formatting';
import type { JellyfinItem, MediaSourceInfo } from '../jellyfinTypes';
import { buildStreamInfo } from '../mediaSource';
import { buildMediaLoadSpec } from '../metadata';
import { reduceReceiver } from '../reducer';
import { createInitialState, type ReceiverState } from '../state';
import { deriveViewModel } from '../viewModel';
import {
    AUTH,
    DIRECT_SOURCE,
    MOVIE_A,
    MOVIE_B,
    playingState,
    TRANSCODE_SOURCE
} from './reducerTestHelpers';

describe('reduceReceiver FSM — player events, loading, photos & overlays', () => {
    test('holds Stage 4 loading until first frame, debounces mid-playback buffering, schedules pause dimmer, surfaces recovery reason toast, and prevents leaked stats', () => {
        const authed = reduceReceiver(
            createInitialState(),
            { auth: AUTH, type: 'Authenticate' },
            1_000
        ).state;
        const playReq = reduceReceiver(
            authed,
            {
                mode: 'PlayNow',
                options: { items: [MOVIE_A] },
                type: 'PlayRequested'
            },
            1_100
        ).state;
        const resolved = reduceReceiver(
            playReq,
            {
                generation: playReq.loadGeneration,
                items: [MOVIE_A],
                options: { items: [MOVIE_A] },
                type: 'PlayItemsResolved'
            },
            1_200
        ).state;
        const ready = reduceReceiver(
            resolved,
            {
                currentMediaTimeSec: 0,
                generation: resolved.loadGeneration,
                item: MOVIE_A,
                loadSpec: buildMediaLoadSpec(
                    'ps-hold',
                    MOVIE_A,
                    buildStreamInfo(
                        MOVIE_A,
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
            1_300
        ).state;

        expect(ready.hasRenderedFirstFrame).toBe(false);

        const preFirstFrameBuffer = reduceReceiver(
            ready,
            { type: 'PlayerBuffering' },
            1_350
        );

        expect(preFirstFrameBuffer.state.phase).toBe('buffering');
        expect(preFirstFrameBuffer.state.bufferingSinceMs).toBeNull();
        expect(preFirstFrameBuffer.effects).toStrictEqual([]);

        const firstPlaying = reduceReceiver(
            preFirstFrameBuffer.state,
            { currentMediaTimeSec: 0, type: 'PlayerPlaying' },
            1_500
        );

        expect(firstPlaying.state.hasRenderedFirstFrame).toBe(true);
        expect(firstPlaying.state.bufferingSinceMs).toBeNull();
        expect(firstPlaying.effects).toContainEqual({
            timerId: 'buffering',
            type: 'CancelOverlayTimer'
        });
        expect(firstPlaying.effects).toContainEqual({
            timerId: 'pause_dim',
            type: 'CancelOverlayTimer'
        });

        const midBuffer1 = reduceReceiver(
            firstPlaying.state,
            { type: 'PlayerBuffering' },
            2_000
        );

        expect(midBuffer1.state.bufferingSinceMs).toBe(2_000);
        expect(midBuffer1.effects).toStrictEqual([
            {
                delayMs: 300,
                timerId: 'buffering',
                type: 'ScheduleOverlayTimer'
            }
        ]);

        const midBuffer2 = reduceReceiver(
            midBuffer1.state,
            { type: 'PlayerBuffering' },
            2_100
        );

        expect(midBuffer2.state.bufferingSinceMs).toBe(2_000);

        const pausedWithDim = reduceReceiver(
            firstPlaying.state,
            { currentMediaTimeSec: 15, type: 'PlayerPaused' },
            3_000
        );

        expect(pausedWithDim.state.pausedSinceMs).toBe(3_000);
        expect(pausedWithDim.effects).toContainEqual({
            delayMs: 120_000,
            timerId: 'pause_dim',
            type: 'ScheduleOverlayTimer'
        });

        const pausedNoDim = reduceReceiver(
            {
                ...firstPlaying.state,
                preferences: {
                    ...firstPlaying.state.preferences,
                    pauseDimDelaySec: 0
                }
            },
            { currentMediaTimeSec: 15, type: 'PlayerPaused' },
            3_100
        );

        expect(
            pausedNoDim.effects.some(
                (e) =>
                    e.type === 'ScheduleOverlayTimer' &&
                    e.timerId === 'pause_dim'
            )
        ).toBe(false);

        const errRetry = reduceReceiver(
            firstPlaying.state,
            {
                currentMediaTimeSec: 20,
                detailedErrorCode: '905',
                recoverable: false,
                type: 'PlayerError'
            },
            4_000
        );

        expect(errRetry.state.recoveryReason).toBe(
            'Switching to server transcode'
        );
        expect(errRetry.state.hasRenderedFirstFrame).toBe(true);

        const recoveredReady = reduceReceiver(
            errRetry.state,
            {
                currentMediaTimeSec: 20,
                generation: errRetry.state.loadGeneration,
                item: MOVIE_A,
                loadSpec: buildMediaLoadSpec(
                    'ps-hold-tx',
                    MOVIE_A,
                    buildStreamInfo(
                        MOVIE_A,
                        TRANSCODE_SOURCE,
                        200_000_000,
                        AUTH.serverAddress,
                        AUTH.accessToken
                    ),
                    AUTH.serverAddress
                ),
                mediaSource: TRANSCODE_SOURCE,
                type: 'PlaybackReady'
            },
            4_100
        );

        expect(recoveredReady.state.recoveryReason).toBe(
            'Switching to server transcode'
        );
        expect(recoveredReady.state.hasRenderedFirstFrame).toBe(true);

        const recoveredPlaying = reduceReceiver(
            recoveredReady.state,
            { currentMediaTimeSec: 20, type: 'PlayerPlaying' },
            4_300
        );

        expect(recoveredPlaying.state.recoveryReason).toBeNull();
        expect(recoveredPlaying.state.osdToast).toStrictEqual({
            accent: 'amber',
            detail: 'Switching to server transcode',
            expiresAtMs: 8_300,
            kind: 'recovery',
            label: 'Playback optimized for this TV'
        });
        expect(recoveredPlaying.effects).toContainEqual({
            delayMs: 4_000,
            timerId: 'osd',
            type: 'ScheduleOverlayTimer'
        });

        const withStatsOn = reduceReceiver(
            recoveredPlaying.state,
            { type: 'ToggleStatsRequested' },
            4_400
        ).state;

        expect(
            buildPlaybackStats(withStatsOn.session, withStatsOn.telemetry)
        ).not.toBeNull();

        const stoppedWithStats = reduceReceiver(
            withStatsOn,
            { fromNativeCaf: false, type: 'StopRequested' },
            4_500
        ).state;

        expect(stoppedWithStats.session.mediaSource).toBeNull();
        expect(
            buildPlaybackStats(
                stoppedWithStats.session,
                stoppedWithStats.telemetry
            )
        ).toBeNull();
    });

    test('handles Photo playback bypassing CAF video, PhotoLoaded prefetch/timers, PhotoAdvanceRequested, pause/resume/toggle, and StopRequested', () => {
        const photo1: JellyfinItem = {
            Id: 'photo-1',
            ImageTags: { Primary: 'tag-p1' },
            MediaType: 'Photo',
            Name: 'Alps',
            Type: 'Photo'
        };
        const photo2: JellyfinItem = {
            Id: 'photo-2',
            MediaType: 'Photo',
            Name: 'Fjord',
            Type: 'Photo'
        };
        const photoNoId: JellyfinItem = {
            MediaType: 'Photo',
            Name: 'NoId',
            Type: 'Photo'
        };

        const authed = reduceReceiver(
            createInitialState(),
            { auth: AUTH, type: 'Authenticate' },
            1_000
        ).state;
        const playReq = reduceReceiver(
            authed,
            {
                mode: 'PlayNow',
                options: { items: [photo1, photo2] },
                type: 'PlayRequested'
            },
            1_100
        ).state;
        const resolved = reduceReceiver(
            playReq,
            {
                generation: playReq.loadGeneration,
                items: [photo1, photo2],
                options: { items: [photo1, photo2] },
                type: 'PlayItemsResolved'
            },
            1_200
        ).state;
        const readyPhoto1 = reduceReceiver(
            resolved,
            {
                currentMediaTimeSec: 0,
                generation: resolved.loadGeneration,
                item: photo1,
                loadSpec: buildMediaLoadSpec(
                    'ps-photo-1',
                    photo1,
                    buildStreamInfo(
                        photo1,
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
            1_300
        );

        expect(readyPhoto1.state.phase).toBe('loading');
        expect(
            readyPhoto1.effects.some((e) => e.type === 'LoadMediaOnPlayer')
        ).toBe(false);
        expect(readyPhoto1.effects.some((e) => e.type === 'ReportStart')).toBe(
            true
        );
        expect(
            readyPhoto1.effects.some((e) => e.type === 'SyncCastQueue')
        ).toBe(true);
        expect(readyPhoto1.effects).toContainEqual({
            type: 'PrefetchPhoto',
            url: 'https://jellyfin.example/Items/photo-1/Images/Primary/0?tag=tag-p1&maxWidth=1920&quality=85'
        });

        expect(
            reduceReceiver(
                createInitialState(),
                { itemId: 'photo-1', type: 'PhotoLoaded' },
                1_350
            ).effects
        ).toStrictEqual([]);
        expect(
            reduceReceiver(
                readyPhoto1.state,
                { itemId: 'wrong-photo', type: 'PhotoLoaded' },
                1_360
            ).effects
        ).toStrictEqual([]);
        expect(
            reduceReceiver(
                playingState(MOVIE_A, DIRECT_SOURCE, 'ps-v'),
                { itemId: 'movie-a', type: 'PhotoLoaded' },
                1_370
            ).effects
        ).toStrictEqual([]);

        const loadedPhoto1 = reduceReceiver(
            readyPhoto1.state,
            { itemId: 'photo-1', type: 'PhotoLoaded' },
            2_000
        );

        expect(loadedPhoto1.state.phase).toBe('playing');
        expect(loadedPhoto1.state.hasRenderedFirstFrame).toBe(true);
        expect(loadedPhoto1.state.photoCaptionVisibleUntilMs).toBe(6_000);
        expect(loadedPhoto1.effects).toStrictEqual([
            { type: 'StopBackdropRotation' },
            {
                delayMs: 4_000,
                timerId: 'photo_caption',
                type: 'ScheduleOverlayTimer'
            },
            {
                delayMs: 8_000,
                timerId: 'photo_slide',
                type: 'ScheduleOverlayTimer'
            },
            {
                type: 'PrefetchPhoto',
                url: 'https://jellyfin.example/Items/photo-2/Download?ApiKey=token-1'
            }
        ]);

        const loadedNoSlideNoUrl = reduceReceiver(
            {
                ...readyPhoto1.state,
                auth: null,
                preferences: {
                    ...readyPhoto1.state.preferences,
                    photoSlideshowSec: 0
                }
            },
            { itemId: 'photo-1', type: 'PhotoLoaded' },
            2_100
        );

        expect(
            loadedNoSlideNoUrl.effects.some(
                (e) =>
                    e.type === 'PrefetchPhoto' ||
                    (e.type === 'ScheduleOverlayTimer' &&
                        e.timerId === 'photo_slide')
            )
        ).toBe(false);

        const loadedEndOfAlbum = reduceReceiver(
            {
                ...readyPhoto1.state,
                queue: { currentIndex: 0, items: [photo1] }
            },
            { itemId: 'photo-1', type: 'PhotoLoaded' },
            2_120
        );

        expect(
            loadedEndOfAlbum.effects.some((e) => e.type === 'PrefetchPhoto')
        ).toBe(false);

        const loadedNextIsVideo = reduceReceiver(
            {
                ...readyPhoto1.state,
                queue: { currentIndex: 0, items: [photo1, MOVIE_A] }
            },
            { itemId: 'photo-1', type: 'PhotoLoaded' },
            2_130
        );

        expect(
            loadedNextIsVideo.effects.some((e) => e.type === 'PrefetchPhoto')
        ).toBe(false);

        const pausedPhoto = reduceReceiver(
            loadedPhoto1.state,
            { type: 'PauseRequested' },
            2_200
        );

        expect(pausedPhoto.state.phase).toBe('paused');
        expect(pausedPhoto.state.pausedSinceMs).toBe(2_200);
        expect(pausedPhoto.effects.some((e) => e.type === 'PlayerPause')).toBe(
            false
        );
        expect(pausedPhoto.effects).toContainEqual({
            timerId: 'photo_slide',
            type: 'CancelOverlayTimer'
        });
        expect(pausedPhoto.effects).toContainEqual({
            delayMs: 120_000,
            timerId: 'pause_dim',
            type: 'ScheduleOverlayTimer'
        });

        const pausedPhotoNoDim = reduceReceiver(
            {
                ...loadedPhoto1.state,
                preferences: {
                    ...loadedPhoto1.state.preferences,
                    pauseDimDelaySec: 0
                }
            },
            { type: 'PlayPauseRequested' },
            2_250
        );

        expect(pausedPhotoNoDim.state.phase).toBe('paused');
        expect(
            pausedPhotoNoDim.effects.some(
                (e) =>
                    e.type === 'ScheduleOverlayTimer' &&
                    e.timerId === 'pause_dim'
            )
        ).toBe(false);

        const advanceWhilePaused = reduceReceiver(
            pausedPhoto.state,
            { type: 'PhotoAdvanceRequested' },
            2_300
        );

        expect(advanceWhilePaused.state).toBe(pausedPhoto.state);

        const unpausedPhoto = reduceReceiver(
            pausedPhoto.state,
            { type: 'UnpauseRequested' },
            2_400
        );

        expect(unpausedPhoto.state.phase).toBe('playing');
        expect(unpausedPhoto.state.pausedSinceMs).toBeNull();
        expect(unpausedPhoto.effects.some((e) => e.type === 'PlayerPlay')).toBe(
            false
        );
        expect(unpausedPhoto.effects).toContainEqual({
            delayMs: 8_000,
            timerId: 'photo_slide',
            type: 'ScheduleOverlayTimer'
        });

        const toggledUnpauseNoSlide = reduceReceiver(
            {
                ...pausedPhoto.state,
                preferences: {
                    ...pausedPhoto.state.preferences,
                    photoSlideshowSec: 0
                }
            },
            { type: 'PlayPauseRequested' },
            2_450
        );

        expect(toggledUnpauseNoSlide.state.phase).toBe('playing');
        expect(
            toggledUnpauseNoSlide.effects.some(
                (e) =>
                    e.type === 'ScheduleOverlayTimer' &&
                    e.timerId === 'photo_slide'
            )
        ).toBe(false);

        const playerPausedPhoto = reduceReceiver(
            unpausedPhoto.state,
            { currentMediaTimeSec: 0, type: 'PlayerPaused' },
            2_500
        );

        expect(playerPausedPhoto.state.photoCaptionVisibleUntilMs).toBe(0);
        expect(playerPausedPhoto.effects).toContainEqual({
            timerId: 'photo_slide',
            type: 'CancelOverlayTimer'
        });

        const advanced = reduceReceiver(
            unpausedPhoto.state,
            { type: 'PhotoAdvanceRequested' },
            3_000
        );

        expect(advanced.state.phase).toBe('resolving');
        expect(advanced.state.queue.currentIndex).toBe(1);
        expect(
            advanced.effects.find((e) => e.type === 'ResolvePlayback')
        ).toMatchObject({ item: photo2 });

        const endOfAlbumPause = reduceReceiver(
            {
                ...unpausedPhoto.state,
                queue: { currentIndex: 1, items: [photo1, photo2] }
            },
            { type: 'PhotoAdvanceRequested' },
            3_100
        );

        expect(endOfAlbumPause.state.phase).toBe('paused');
        expect(endOfAlbumPause.effects).toContainEqual({
            timerId: 'photo_slide',
            type: 'CancelOverlayTimer'
        });

        const photoStoppedAuthed = reduceReceiver(
            unpausedPhoto.state,
            { fromNativeCaf: false, type: 'StopRequested' },
            3_200
        );

        expect(photoStoppedAuthed.state.phase).toBe('idle');
        expect(photoStoppedAuthed.state.session.itemId).toBeNull();
        expect(
            photoStoppedAuthed.effects.some((e) => e.type === 'PlayerStop')
        ).toBe(false);
        expect(
            photoStoppedAuthed.effects.some((e) => e.type === 'ReportStopped')
        ).toBe(true);
        expect(
            photoStoppedAuthed.effects.some(
                (e) => e.type === 'StartBackdropRotation'
            )
        ).toBe(true);

        const photoStoppedUnauthNoId = reduceReceiver(
            {
                ...unpausedPhoto.state,
                auth: null,
                session: {
                    ...unpausedPhoto.state.session,
                    itemId: null,
                    playSessionId: null
                }
            },
            { fromNativeCaf: true, type: 'StopRequested' },
            3_300
        );

        expect(
            photoStoppedUnauthNoId.effects.some(
                (e) =>
                    e.type === 'ReportStopped' ||
                    e.type === 'StartBackdropRotation'
            )
        ).toBe(false);

        const noIdPhotoReady = reduceReceiver(
            { ...createInitialState(), loadGeneration: 1 },
            {
                currentMediaTimeSec: 0,
                generation: 1,
                item: photoNoId,
                loadSpec: buildMediaLoadSpec(
                    'ps-noid',
                    photoNoId,
                    buildStreamInfo(
                        photoNoId,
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
            3_400
        );

        expect(
            noIdPhotoReady.effects.some((e) => e.type === 'PrefetchPhoto')
        ).toBe(false);
    });

    test('guards stale CAF player events during resolving and post-stop teardown and marks first frame when paused before first frame', () => {
        const active = playingState(MOVIE_A, DIRECT_SOURCE, 'ps-stale-guard');

        const resolvingPlay = reduceReceiver(
            active,
            {
                mode: 'PlayNow',
                options: { items: [MOVIE_B] },
                type: 'PlayRequested'
            },
            2_000
        );

        expect(resolvingPlay.state.phase).toBe('resolving');
        expect(resolvingPlay.effects).toContainEqual({
            timerId: 'pause_dim',
            type: 'CancelOverlayTimer'
        });
        expect(resolvingPlay.effects).toContainEqual({
            timerId: 'buffering',
            type: 'CancelOverlayTimer'
        });
        expect(resolvingPlay.effects).toContainEqual({
            timerId: 'osd',
            type: 'CancelOverlayTimer'
        });

        expect(
            reduceReceiver(
                resolvingPlay.state,
                { type: 'PlayerBuffering' },
                2_010
            )
        ).toStrictEqual({ effects: [], state: resolvingPlay.state });
        expect(
            reduceReceiver(
                resolvingPlay.state,
                { currentMediaTimeSec: 10, type: 'PlayerPaused' },
                2_020
            )
        ).toStrictEqual({ effects: [], state: resolvingPlay.state });
        expect(
            reduceReceiver(
                resolvingPlay.state,
                { currentMediaTimeSec: 10, type: 'PlayerPlaying' },
                2_030
            )
        ).toStrictEqual({ effects: [], state: resolvingPlay.state });

        const stoppedTeardown = reduceReceiver(
            active,
            { fromNativeCaf: false, type: 'StopRequested' },
            2_100
        ).state;

        expect(stoppedTeardown.phase).toBe('idle');
        expect(stoppedTeardown.session.itemId).toBe('movie-a');
        expect(stoppedTeardown.session.mediaSource).toBeNull();
        expect(
            reduceReceiver(stoppedTeardown, { type: 'PlayerBuffering' }, 2_110)
        ).toStrictEqual({ effects: [], state: stoppedTeardown });
        expect(
            reduceReceiver(
                stoppedTeardown,
                { currentMediaTimeSec: 5, type: 'PlayerPaused' },
                2_120
            )
        ).toStrictEqual({ effects: [], state: stoppedTeardown });
        expect(
            reduceReceiver(
                stoppedTeardown,
                { currentMediaTimeSec: 5, type: 'PlayerPlaying' },
                2_130
            )
        ).toStrictEqual({ effects: [], state: stoppedTeardown });

        const idleWithActiveMediaSource: ReceiverState = {
            ...active,
            phase: 'idle'
        };
        const nonStaleIdleBuffer = reduceReceiver(
            idleWithActiveMediaSource,
            { type: 'PlayerBuffering' },
            2_140
        );

        expect(nonStaleIdleBuffer.state.phase).toBe('buffering');

        const loadingBeforeFirstFrame = reduceReceiver(
            resolvingPlay.state,
            {
                currentMediaTimeSec: 0,
                generation: resolvingPlay.state.loadGeneration,
                item: MOVIE_B,
                loadSpec: buildMediaLoadSpec(
                    'ps-paused-on-load',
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
            2_200
        ).state;

        expect(loadingBeforeFirstFrame.phase).toBe('loading');
        expect(loadingBeforeFirstFrame.hasRenderedFirstFrame).toBe(false);

        const pausedOnLoad = reduceReceiver(
            loadingBeforeFirstFrame,
            { currentMediaTimeSec: 0, type: 'PlayerPaused' },
            2_250
        );

        expect(pausedOnLoad.state.phase).toBe('paused');
        expect(pausedOnLoad.state.hasRenderedFirstFrame).toBe(true);
        expect(pausedOnLoad.effects).toContainEqual({
            timerId: 'buffering',
            type: 'CancelOverlayTimer'
        });

        const bufferingOnUnpause = reduceReceiver(
            pausedOnLoad.state,
            { type: 'PlayerBuffering' },
            2_300
        );

        expect(bufferingOnUnpause.state.hasRenderedFirstFrame).toBe(true);
        expect(bufferingOnUnpause.state.bufferingSinceMs).toBe(2_300);

        const bufferingBeforeFirstFrame = reduceReceiver(
            loadingBeforeFirstFrame,
            { type: 'PlayerBuffering' },
            2_260
        ).state;
        const pausedFromInitialBuffer = reduceReceiver(
            bufferingBeforeFirstFrame,
            { currentMediaTimeSec: 0, type: 'PlayerPaused' },
            2_270
        );

        expect(pausedFromInitialBuffer.state.phase).toBe('paused');
        expect(pausedFromInitialBuffer.state.hasRenderedFirstFrame).toBe(true);
        expect(pausedFromInitialBuffer.effects).toContainEqual({
            timerId: 'buffering',
            type: 'CancelOverlayTimer'
        });
    });

    test('clears stale osdToast when starting a new item while preserving it on same-item reloads', () => {
        const active = playingState(MOVIE_A, DIRECT_SOURCE, 'ps-osd-1', [
            MOVIE_A,
            MOVIE_B
        ]);
        const withSpeedToast = reduceReceiver(
            active,
            {
                fromNativeCaf: false,
                playbackRate: 1.25,
                type: 'SetPlaybackRateRequested'
            },
            2_000
        ).state;

        expect(withSpeedToast.osdToast?.kind).toBe('speed');

        const playNewItem = reduceReceiver(
            withSpeedToast,
            {
                mode: 'PlayNow',
                options: { items: [MOVIE_B] },
                type: 'PlayRequested'
            },
            2_100
        );

        expect(playNewItem.state.osdToast).toBeNull();
        expect(playNewItem.effects).toContainEqual({
            timerId: 'osd',
            type: 'CancelOverlayTimer'
        });

        const steppedQueue = reduceReceiver(
            withSpeedToast,
            { type: 'NextTrackRequested' },
            2_150
        );

        expect(steppedQueue.state.osdToast).toBeNull();
        expect(steppedQueue.effects).toContainEqual({
            timerId: 'osd',
            type: 'CancelOverlayTimer'
        });

        const photoItem: JellyfinItem = {
            Id: 'photo-fresh',
            ImageTags: { Primary: 'pt' },
            MediaType: 'Photo',
            Name: 'Alps',
            Type: 'Photo'
        };
        const readyPhoto = reduceReceiver(
            withSpeedToast,
            {
                currentMediaTimeSec: 0,
                generation: withSpeedToast.loadGeneration,
                item: photoItem,
                loadSpec: buildMediaLoadSpec(
                    'ps-photo-osd',
                    photoItem,
                    buildStreamInfo(
                        photoItem,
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
            2_200
        );

        expect(readyPhoto.state.osdToast).toBeNull();
        expect(readyPhoto.effects).toContainEqual({
            timerId: 'osd',
            type: 'CancelOverlayTimer'
        });

        const audioReload = reduceReceiver(
            withSpeedToast,
            {
                currentMediaTimeSec: 10,
                index: 1,
                type: 'SetAudioStreamIndexRequested'
            },
            2_250
        ).state;

        expect(audioReload.osdToast?.kind).toBe('audio');

        const readySameItem = reduceReceiver(
            audioReload,
            {
                currentMediaTimeSec: 10,
                generation: audioReload.loadGeneration,
                item: MOVIE_A,
                loadSpec: buildMediaLoadSpec(
                    'ps-osd-same',
                    MOVIE_A,
                    buildStreamInfo(
                        MOVIE_A,
                        DIRECT_SOURCE,
                        100_000_000,
                        AUTH.serverAddress,
                        AUTH.accessToken
                    ),
                    AUTH.serverAddress
                ),
                mediaSource: DIRECT_SOURCE,
                type: 'PlaybackReady'
            },
            2_300
        );

        expect(readySameItem.state.osdToast?.kind).toBe('audio');
        expect(
            readySameItem.effects.some(
                (e) => e.type === 'CancelOverlayTimer' && e.timerId === 'osd'
            )
        ).toBe(false);
    });

    test('promotes loading/buffering to playing on forward-ticking PlayerTimeUpdate without dismissing on initial seek jump, and suppresses pre-start rate progress', () => {
        let ready = reduceReceiver(
            createInitialState(),
            { auth: AUTH, type: 'Authenticate' },
            900
        ).state;

        ready = reduceReceiver(
            ready,
            {
                mode: 'PlayNow',
                options: { items: [MOVIE_A] },
                type: 'PlayRequested'
            },
            910
        ).state;
        ready = reduceReceiver(
            ready,
            {
                generation: ready.loadGeneration,
                items: [MOVIE_A],
                options: { items: [MOVIE_A] },
                type: 'PlayItemsResolved'
            },
            920
        ).state;
        ready = reduceReceiver(
            ready,
            {
                currentMediaTimeSec: 0,
                generation: ready.loadGeneration,
                item: MOVIE_A,
                loadSpec: buildMediaLoadSpec(
                    'ps-time-promote',
                    MOVIE_A,
                    buildStreamInfo(
                        MOVIE_A,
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
            950
        ).state;

        const buffering = reduceReceiver(
            ready,
            { type: 'PlayerBuffering' },
            1_000
        ).state;

        expect(buffering.phase).toBe('buffering');
        expect(buffering.hasRenderedFirstFrame).toBe(false);

        // Rate change during Shaka startup before ReportStart does not spam ReportProgress
        const preStartRate = reduceReceiver(
            buffering,
            {
                currentMediaTimeSec: 0,
                playbackRate: 1,
                type: 'PlayerRateChanged'
            },
            1_050
        );

        expect(preStartRate.effects).toStrictEqual([]);

        // Zero-delta tick stays in Stage 4 loading/buffering
        const zeroTick = reduceReceiver(
            buffering,
            { currentMediaTimeSec: 0, type: 'PlayerTimeUpdate' },
            1_100
        );

        expect(zeroTick.state.phase).toBe('buffering');
        expect(zeroTick.state.hasRenderedFirstFrame).toBe(false);

        // Large initial resume seek jump (0 -> 186.3s) stays in Stage 4 until playhead ticks forward
        const seekJumpTick = reduceReceiver(
            zeroTick.state,
            { currentMediaTimeSec: 186.3, type: 'PlayerTimeUpdate' },
            1_200
        );

        expect(seekJumpTick.state.phase).toBe('buffering');
        expect(seekJumpTick.state.hasRenderedFirstFrame).toBe(false);
        expect(seekJumpTick.state.currentMediaTimeSec).toBe(186.3);

        // Forward real-time tick (186.3 -> 186.55s) immediately promotes to playing + ReportStart
        const forwardTick = reduceReceiver(
            seekJumpTick.state,
            { currentMediaTimeSec: 186.55, type: 'PlayerTimeUpdate' },
            1_450
        );

        expect(forwardTick.state.phase).toBe('playing');
        expect(forwardTick.state.hasRenderedFirstFrame).toBe(true);
        expect(forwardTick.state.session.hasReportedStart).toBe(true);
        expect(forwardTick.effects).toContainEqual(
            expect.objectContaining({ type: 'ReportStart' })
        );
    });

    test('recovers mid-playback permanent buffering on smooth forward PlayerTimeUpdate while ignoring flat or seek-jump ticks', () => {
        const playing = reduceReceiver(
            playingState(MOVIE_A, DIRECT_SOURCE, 'ps-rebuf', [MOVIE_A]),
            { currentMediaTimeSec: 42, type: 'PlayerPlaying' },
            9_000
        ).state;

        expect(playing.hasRenderedFirstFrame).toBe(true);
        expect(playing.phase).toBe('playing');

        const buffering = reduceReceiver(
            playing,
            { type: 'PlayerBuffering' },
            10_000
        );

        expect(buffering.state.phase).toBe('buffering');
        expect(buffering.state.bufferingSinceMs).toBe(10_000);
        expect(
            deriveViewModel(buffering.state, 10_500).rebufferCapsule
        ).toStrictEqual({
            accent: 'frost',
            badge: null,
            label: 'Buffering…',
            sublabel: null
        });

        // Flat / non-advancing time update (+0s) keeps phase in buffering
        const flatTick = reduceReceiver(
            buffering.state,
            { currentMediaTimeSec: 42, type: 'PlayerTimeUpdate' },
            10_600
        );

        expect(flatTick.state.phase).toBe('buffering');
        expect(flatTick.state.bufferingSinceMs).toBe(10_000);

        // Large seek jump (> 2.5s) keeps phase in buffering
        const jumpTick = reduceReceiver(
            flatTick.state,
            { currentMediaTimeSec: 50, type: 'PlayerTimeUpdate' },
            10_700
        );

        expect(jumpTick.state.phase).toBe('buffering');
        expect(jumpTick.state.bufferingSinceMs).toBe(10_000);
        expect(jumpTick.state.currentMediaTimeSec).toBe(50);

        // Smooth forward advance (+0.5s) recovers immediately to playing and hides rebufferCapsule
        const recovered = reduceReceiver(
            jumpTick.state,
            { currentMediaTimeSec: 50.5, type: 'PlayerTimeUpdate' },
            11_000
        );

        expect(recovered.state.phase).toBe('playing');
        expect(recovered.state.bufferingSinceMs).toBeNull();
        expect(recovered.state.currentMediaTimeSec).toBe(50.5);
        expect(recovered.effects).toContainEqual({
            timerId: 'buffering',
            type: 'CancelOverlayTimer'
        });
        expect(
            deriveViewModel(recovered.state, 11_000).rebufferCapsule
        ).toBeNull();

        // Non-buffering, non-loading phase with hasRenderedFirstFrame: false does not spuriously transition to playing
        const pausedBeforeFirstFrame = reduceReceiver(
            {
                ...playing,
                currentMediaTimeSec: 10,
                hasRenderedFirstFrame: false,
                phase: 'paused'
            },
            { currentMediaTimeSec: 10.5, type: 'PlayerTimeUpdate' },
            11_500
        );

        expect(pausedBeforeFirstFrame.state.phase).toBe('paused');
    });

    test('P0 #1: handles MediaFinished END_OF_STREAM during post-first-frame buffering while ignoring pre-first-frame buffering', () => {
        // Pre-first-frame buffering MUST still ignore stale MediaFinished
        let preFirstFrame = reduceReceiver(
            createInitialState(),
            { auth: AUTH, type: 'Authenticate' },
            100
        ).state;

        preFirstFrame = reduceReceiver(
            preFirstFrame,
            {
                mode: 'PlayNow',
                options: { items: [MOVIE_A, MOVIE_B] },
                type: 'PlayRequested'
            },
            150
        ).state;
        preFirstFrame = reduceReceiver(
            preFirstFrame,
            {
                generation: preFirstFrame.loadGeneration,
                items: [MOVIE_A, MOVIE_B],
                options: { items: [MOVIE_A, MOVIE_B] },
                type: 'PlayItemsResolved'
            },
            200
        ).state;
        preFirstFrame = reduceReceiver(
            preFirstFrame,
            {
                currentMediaTimeSec: 0,
                generation: preFirstFrame.loadGeneration,
                item: MOVIE_A,
                loadSpec: buildMediaLoadSpec(
                    'ps-p0-1',
                    MOVIE_A,
                    buildStreamInfo(
                        MOVIE_A,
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
            250
        ).state;
        preFirstFrame = reduceReceiver(
            preFirstFrame,
            { type: 'PlayerBuffering' },
            300
        ).state;

        expect(preFirstFrame.phase).toBe('buffering');
        expect(preFirstFrame.hasRenderedFirstFrame).toBe(false);

        const ignoredDuringInitBuffer = reduceReceiver(
            preFirstFrame,
            {
                currentMediaTimeSec: 0,
                endedReason: 'END_OF_STREAM',
                playSessionId: 'ps-p0-1',
                type: 'MediaFinished'
            },
            350
        );

        expect(ignoredDuringInitBuffer.state).toBe(preFirstFrame);
        expect(ignoredDuringInitBuffer.effects).toStrictEqual([]);

        // Post-first-frame buffering (HLS buffer drain at EOF) MUST NOT swallow END_OF_STREAM
        const active = playingState(MOVIE_A, DIRECT_SOURCE, 'ps-p0-1b', [
            MOVIE_A,
            MOVIE_B
        ]);
        const eofBuffering = reduceReceiver(
            active,
            { type: 'PlayerBuffering' },
            2_000
        ).state;

        expect(eofBuffering.phase).toBe('buffering');
        expect(eofBuffering.hasRenderedFirstFrame).toBe(true);

        const finishedDuringDrain = reduceReceiver(
            eofBuffering,
            {
                currentMediaTimeSec: 3_600,
                endedReason: 'END_OF_STREAM',
                playSessionId: 'ps-p0-1b',
                type: 'MediaFinished'
            },
            2_100
        );

        expect(finishedDuringDrain.state.phase).toBe('resolving');
        expect(finishedDuringDrain.state.queue.currentIndex).toBe(1);
        expect(
            finishedDuringDrain.effects.some((e) => e.type === 'ReportStopped')
        ).toBe(true);
        expect(finishedDuringDrain.effects).toContainEqual(
            expect.objectContaining({ item: MOVIE_B, type: 'ResolvePlayback' })
        );
    });

    test('P0 #2: emits PlayerStop when transitioning from active non-photo media to Photo, but not from Photo or idle', () => {
        const photo1: JellyfinItem = {
            Id: 'p0-photo-1',
            ImageTags: { Primary: 'tag-1' },
            MediaType: 'Photo',
            Name: 'Glacier',
            Type: 'Photo'
        };
        const photo2: JellyfinItem = {
            Id: 'p0-photo-2',
            ImageTags: { Primary: 'tag-2' },
            MediaType: 'Photo',
            Name: 'Summit',
            Type: 'Photo'
        };
        const photo1LoadSpec = buildMediaLoadSpec(
            'ps-p0-photo-1',
            photo1,
            buildStreamInfo(
                photo1,
                DIRECT_SOURCE,
                0,
                AUTH.serverAddress,
                AUTH.accessToken
            ),
            AUTH.serverAddress
        );
        const photo2LoadSpec = buildMediaLoadSpec(
            'ps-p0-photo-2',
            photo2,
            buildStreamInfo(
                photo2,
                DIRECT_SOURCE,
                0,
                AUTH.serverAddress,
                AUTH.accessToken
            ),
            AUTH.serverAddress
        );

        // Video playing -> PlayRequested([photo1]) -> PlaybackReady(photo1) emits PlayerStop + ReportStopped + StopActiveEncodings
        const activeVideoTx = playingState(
            MOVIE_A,
            TRANSCODE_SOURCE,
            'ps-v-tx',
            [MOVIE_A]
        );
        const reqPhoto = reduceReceiver(
            activeVideoTx,
            {
                mode: 'PlayNow',
                options: { items: [photo1] },
                type: 'PlayRequested'
            },
            2_000
        ).state;
        const resolvedPhoto = reduceReceiver(
            reqPhoto,
            {
                generation: reqPhoto.loadGeneration,
                items: [photo1],
                options: { items: [photo1] },
                type: 'PlayItemsResolved'
            },
            2_050
        ).state;
        const videoToPhoto = reduceReceiver(
            resolvedPhoto,
            {
                currentMediaTimeSec: 42,
                generation: resolvedPhoto.loadGeneration,
                item: photo1,
                loadSpec: photo1LoadSpec,
                mediaSource: DIRECT_SOURCE,
                type: 'PlaybackReady'
            },
            2_100
        );

        expect(videoToPhoto.effects).toContainEqual({ type: 'PlayerStop' });
        expect(
            videoToPhoto.effects.some((e) => e.type === 'ReportStopped')
        ).toBe(true);
        expect(videoToPhoto.effects).toContainEqual({
            playSessionId: 'ps-v-tx',
            type: 'StopActiveEncodings'
        });

        // Photo -> Photo does NOT emit PlayerStop
        const photoLoaded = reduceReceiver(
            videoToPhoto.state,
            { itemId: 'p0-photo-1', type: 'PhotoLoaded' },
            2_200
        ).state;
        const reqPhoto2 = reduceReceiver(
            photoLoaded,
            {
                mode: 'PlayNow',
                options: { items: [photo2] },
                type: 'PlayRequested'
            },
            2_300
        ).state;
        const photoToPhoto = reduceReceiver(
            reqPhoto2,
            {
                currentMediaTimeSec: 0,
                generation: reqPhoto2.loadGeneration,
                item: photo2,
                loadSpec: photo2LoadSpec,
                mediaSource: DIRECT_SOURCE,
                type: 'PlaybackReady'
            },
            2_400
        );

        expect(photoToPhoto.effects.some((e) => e.type === 'PlayerStop')).toBe(
            false
        );

        // Idle -> Photo does NOT emit PlayerStop
        const idleReqPhoto = reduceReceiver(
            reduceReceiver(
                createInitialState(),
                { auth: AUTH, type: 'Authenticate' },
                100
            ).state,
            {
                mode: 'PlayNow',
                options: { items: [photo1] },
                type: 'PlayRequested'
            },
            150
        ).state;
        const idleToPhoto = reduceReceiver(
            idleReqPhoto,
            {
                currentMediaTimeSec: 0,
                generation: idleReqPhoto.loadGeneration,
                item: photo1,
                loadSpec: photo1LoadSpec,
                mediaSource: DIRECT_SOURCE,
                type: 'PlaybackReady'
            },
            200
        );

        expect(idleToPhoto.effects.some((e) => e.type === 'PlayerStop')).toBe(
            false
        );
    });

    test('P0 #3: autoSkipOutro matches manual outro skip across end_of_item sleep timer, instant prefetch, clamped seek, and progressive stop', () => {
        const ep1: JellyfinItem = {
            Id: 'p03-ep-1',
            MediaType: 'Video',
            Name: 'Ep 1',
            RunTimeTicks: 3_000_000_000,
            Type: 'Episode'
        };
        const ep2: JellyfinItem = {
            Id: 'p03-ep-2',
            MediaType: 'Video',
            Name: 'Ep 2',
            RunTimeTicks: 3_000_000_000,
            Type: 'Episode'
        };
        const epSource: MediaSourceInfo = {
            ...DIRECT_SOURCE,
            RunTimeTicks: 3_000_000_000
        };
        const progSource: MediaSourceInfo = {
            ...TRANSCODE_SOURCE,
            RunTimeTicks: 3_000_000_000,
            TranscodingSubProtocol: 'http',
            TranscodingUrl: '/videos/p03-ep-1/stream.mp4'
        };
        const outroSegments = [
            { endSec: 300, id: 'p03-outro', startSec: 270, type: 'Outro' }
        ] as const;

        // 1. autoSkipOutro with sleepTimer.mode === 'end_of_item' stops playback cleanly
        const withSleep = reduceReceiver(
            reduceReceiver(
                {
                    ...playingState(ep1, epSource, 'ps-p03-1', [ep1, ep2]),
                    preferences: {
                        ...createInitialState().preferences,
                        autoSkipOutro: true
                    }
                },
                {
                    itemId: 'p03-ep-1',
                    segments: outroSegments,
                    type: 'MediaSegmentsLoaded'
                },
                2_000
            ).state,
            { mode: 'end_of_item', type: 'SleepTimerRequested' },
            2_100
        ).state;
        const sleepAutoSkip = reduceReceiver(
            withSleep,
            { currentMediaTimeSec: 272, type: 'PlayerTimeUpdate' },
            2_200
        );

        expect(sleepAutoSkip.state.phase).toBe('idle');
        expect(sleepAutoSkip.state.sleepTimer).toBeNull();
        expect(sleepAutoSkip.state.osdToast?.label).toBe(
            'Sleep timer finished'
        );
        expect(sleepAutoSkip.effects).toContainEqual({
            type: 'CancelSleepTimer'
        });
        expect(sleepAutoSkip.effects).toContainEqual({ type: 'PlayerStop' });

        // 2. autoSkipOutro with prefetched next item commits LoadMediaOnPlayer instantly
        const ep2LoadSpec = buildMediaLoadSpec(
            'ps-p03-ep2',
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
        const prefetching = reduceReceiver(
            {
                ...playingState(ep1, epSource, 'ps-p03-2', [ep1, ep2]),
                preferences: {
                    ...createInitialState().preferences,
                    autoSkipOutro: true
                }
            },
            {
                itemId: 'p03-ep-1',
                segments: outroSegments,
                type: 'MediaSegmentsLoaded'
            },
            2_000
        ).state;
        const withPrefetch = reduceReceiver(
            prefetching,
            {
                prefetched: {
                    item: ep2,
                    itemId: 'p03-ep-2',
                    loadSpec: ep2LoadSpec,
                    mediaSource: epSource,
                    revision: prefetching.prefetchRevision
                },
                type: 'NextItemPrefetched'
            },
            2_100
        ).state;
        const prefetchedAutoSkip = reduceReceiver(
            withPrefetch,
            { currentMediaTimeSec: 272, type: 'PlayerTimeUpdate' },
            2_200
        );

        expect(prefetchedAutoSkip.state.phase).toBe('loading');
        expect(prefetchedAutoSkip.state.session.itemId).toBe('p03-ep-2');
        expect(prefetchedAutoSkip.state.segmentToast?.label).toBe(
            'Skipping credits'
        );
        expect(prefetchedAutoSkip.effects).toContainEqual(
            expect.objectContaining({
                item: ep2,
                loadSpec: ep2LoadSpec,
                type: 'LoadMediaOnPlayer'
            })
        );
        expect(
            prefetchedAutoSkip.effects.some((e) => e.type === 'ResolvePlayback')
        ).toBe(false);

        // 3. autoSkipOutro on solo client-seekable stream clamps PlayerSeek to durationSec - 0.5
        const soloDirect = reduceReceiver(
            {
                ...playingState(ep1, epSource, 'ps-p03-3', [ep1]),
                preferences: {
                    ...createInitialState().preferences,
                    autoSkipOutro: true
                }
            },
            {
                itemId: 'p03-ep-1',
                segments: outroSegments,
                type: 'MediaSegmentsLoaded'
            },
            2_000
        ).state;
        const clampedAutoSkip = reduceReceiver(
            soloDirect,
            { currentMediaTimeSec: 272, type: 'PlayerTimeUpdate' },
            2_200
        );

        expect(clampedAutoSkip.effects).toStrictEqual([
            { positionSec: 299.5, type: 'PlayerSeek' },
            {
                delayMs: 3_500,
                timerId: 'segment_toast',
                type: 'ScheduleOverlayTimer'
            }
        ]);

        // 4. autoSkipOutro on solo progressive transcode stops instead of reloading at EOF
        const soloProgressive = reduceReceiver(
            {
                ...playingState(ep1, progSource, 'ps-p03-4', [ep1]),
                preferences: {
                    ...createInitialState().preferences,
                    autoSkipOutro: true
                }
            },
            {
                itemId: 'p03-ep-1',
                segments: outroSegments,
                type: 'MediaSegmentsLoaded'
            },
            2_000
        ).state;
        const progAutoSkip = reduceReceiver(
            soloProgressive,
            { currentMediaTimeSec: 272, type: 'PlayerTimeUpdate' },
            2_200
        );

        expect(progAutoSkip.state.phase).toBe('idle');
        expect(progAutoSkip.effects).toContainEqual({ type: 'PlayerStop' });
        expect(
            progAutoSkip.effects.some((e) => e.type === 'ResolvePlayback')
        ).toBe(false);
    });

    test('P1 #6, #7, #8, #9, #10: guards stale DetailsLoaded, SyncPlay resync timers, ResumeSession edge cases, seek time, photo rate, auth-guarded backdrop, and video Up-Next filtering', () => {
        // P1 #6: stale DetailsLoaded race when switching from movie-a to movie-b
        const reqA = reduceReceiver(
            createInitialState(),
            { itemId: 'movie-a', type: 'DisplayContentRequested' },
            100
        ).state;
        const reqB = reduceReceiver(
            reqA,
            { itemId: 'movie-b', type: 'DisplayContentRequested' },
            150
        ).state;
        const lateA = reduceReceiver(
            reqB,
            {
                details: {
                    backdropUrl: null,
                    item: MOVIE_A,
                    logoUrl: null,
                    posterUrl: null
                },
                type: 'DetailsLoaded'
            },
            200
        );

        expect(lateA.state).toBe(reqB);
        expect(lateA.state.detailsLoadingItemId).toBe('movie-b');
        expect(lateA.state.details).toBeNull();

        const arrivalB = reduceReceiver(
            lateA.state,
            {
                details: {
                    backdropUrl: null,
                    item: MOVIE_B,
                    logoUrl: null,
                    posterUrl: null
                },
                type: 'DetailsLoaded'
            },
            250
        );

        expect(arrivalB.state.details?.item).toBe(MOVIE_B);
        expect(arrivalB.state.detailsLoadingItemId).toBeNull();

        // P1 #7: SyncPlayCommandPending pause/seek with future vs elapsed untilMs
        const inGroup = reduceReceiver(
            createInitialState(),
            {
                groupId: 'grp-p17',
                groupName: 'Party',
                groupState: 'playing',
                type: 'SyncPlayStateChanged'
            },
            500
        ).state;
        const elapsedPause = reduceReceiver(
            inGroup,
            { action: 'pause', type: 'SyncPlayCommandPending', untilMs: 500 },
            600
        );

        expect(elapsedPause.state.syncPlay.pendingSyncUntilMs).toBeNull();
        expect(elapsedPause.effects).toStrictEqual([
            { delayMs: 3_000, timerId: 'osd', type: 'ScheduleOverlayTimer' }
        ]);

        const futureSeek = reduceReceiver(
            inGroup,
            { action: 'seek', type: 'SyncPlayCommandPending', untilMs: 1_500 },
            700
        );

        expect(futureSeek.state.syncPlay.pendingSyncUntilMs).toBe(1_500);
        expect(futureSeek.effects).toStrictEqual([
            { delayMs: 3_000, timerId: 'osd', type: 'ScheduleOverlayTimer' },
            {
                delayMs: 800,
                timerId: 'syncplay_resync',
                type: 'ScheduleOverlayTimer'
            }
        ]);

        // P1 #8: ResumeSessionRequested skips ReportStopped when active session has null playSessionId and applies custom bufferProfile
        const activeNoPlaySessionId: ReceiverState = {
            ...playingState(MOVIE_A, DIRECT_SOURCE, 'ps-tmp'),
            session: {
                ...playingState(MOVIE_A, DIRECT_SOURCE, 'ps-tmp').session,
                playSessionId: null
            }
        };
        const resumedCustomProfile = reduceReceiver(
            activeNoPlaySessionId,
            {
                transferState: {
                    auth: AUTH,
                    currentIndex: 0,
                    playbackRate: 1,
                    preferences: {
                        ...createInitialState().preferences,
                        bufferProfile: 'stable'
                    },
                    queueItems: [],
                    repeatMode: 'RepeatNone',
                    startPositionTicks: 0
                },
                type: 'ResumeSessionRequested'
            },
            1_000
        );

        expect(
            resumedCustomProfile.effects.some((e) => e.type === 'ReportStopped')
        ).toBe(false);
        expect(resumedCustomProfile.effects).toContainEqual({
            profile: 'stable',
            type: 'ApplyBufferProfile'
        });

        // P1 #10a: SeekRequested on canClientSeek updates currentMediaTimeSec
        const directActive = playingState(MOVIE_A, DIRECT_SOURCE, 'ps-p10', [
            MOVIE_A,
            MOVIE_B
        ]);
        const seeked = reduceReceiver(
            directActive,
            {
                currentMediaTimeSec: 10,
                positionTicks: 1_250_000_000,
                type: 'SeekRequested'
            },
            1_200
        );

        expect(seeked.state.currentMediaTimeSec).toBe(125);

        // P1 #10b: SetPlaybackRateRequested is a no-op on Photo items
        const photoItem: JellyfinItem = {
            Id: 'p10-photo',
            MediaType: 'Photo',
            Name: 'Canyon',
            Type: 'Photo'
        };
        const photoState: ReceiverState = {
            ...directActive,
            session: {
                ...directActive.session,
                item: photoItem,
                itemId: 'p10-photo'
            }
        };
        const rateOnPhoto = reduceReceiver(
            photoState,
            { playbackRate: 1.5, type: 'SetPlaybackRateRequested' },
            1_300
        );

        expect(rateOnPhoto.state).toBe(photoState);
        expect(rateOnPhoto.effects).toStrictEqual([]);

        // P1 #10c: MediaFinished non-END_OF_STREAM with hasNext resets overlayIntent/pendingItem and guards StartBackdropRotation on auth
        const withStaleOverlay: ReceiverState = {
            ...directActive,
            overlayIntent: 'details',
            pendingItem: MOVIE_B
        };
        const nonEosHasNextAuthed = reduceReceiver(
            withStaleOverlay,
            {
                currentMediaTimeSec: 50,
                endedReason: 'STOPPED',
                playSessionId: 'ps-p10',
                type: 'MediaFinished'
            },
            1_400
        );

        expect(nonEosHasNextAuthed.state.overlayIntent).toBe('waiting');
        expect(nonEosHasNextAuthed.state.pendingItem).toBeNull();
        expect(nonEosHasNextAuthed.state.session.playNextItemBool).toBe(true);
        expect(nonEosHasNextAuthed.effects).toContainEqual({
            type: 'StartBackdropRotation'
        });

        const nonEosHasNextNoAuth = reduceReceiver(
            { ...withStaleOverlay, auth: null },
            {
                currentMediaTimeSec: 50,
                endedReason: 'STOPPED',
                playSessionId: 'ps-p10',
                type: 'MediaFinished'
            },
            1_450
        );

        expect(
            nonEosHasNextNoAuth.effects.some(
                (e) => e.type === 'StartBackdropRotation'
            )
        ).toBe(false);

        // P1 #10d: MediaFinished END_OF_STREAM sleep timer guards StartBackdropRotation on auth === null
        const sleepNoAuth = reduceReceiver(
            {
                ...directActive,
                auth: null,
                sleepTimer: Object.freeze({
                    expiresAtMs: null,
                    mode: 'end_of_item',
                    totalMinutes: null
                })
            },
            {
                currentMediaTimeSec: 3_600,
                endedReason: 'END_OF_STREAM',
                playSessionId: 'ps-p10',
                type: 'MediaFinished'
            },
            1_500
        );

        expect(
            sleepNoAuth.effects.some((e) => e.type === 'StartBackdropRotation')
        ).toBe(false);

        // P1 #10e: PlayerTimeUpdate excludes AudioBook and Photo from video Up-Next countdown
        const audiobook1: JellyfinItem = {
            Id: 'ab-1',
            MediaType: 'Book',
            Name: 'Chapter 1',
            RunTimeTicks: 3_000_000_000,
            Type: 'AudioBook'
        };
        const audiobook2: JellyfinItem = {
            Id: 'ab-2',
            MediaType: 'Book',
            Name: 'Chapter 2',
            RunTimeTicks: 3_000_000_000,
            Type: 'AudioBook'
        };
        const abSource: MediaSourceInfo = {
            ...DIRECT_SOURCE,
            RunTimeTicks: 3_000_000_000
        };
        const abPlaying = playingState(audiobook1, abSource, 'ps-ab', [
            audiobook1,
            audiobook2
        ]);
        const abNearEnd = reduceReceiver(
            abPlaying,
            { currentMediaTimeSec: 285, type: 'PlayerTimeUpdate' },
            2_000
        );

        expect(abNearEnd.state.upNextCountdownSec).toBeNull();

        const videoThenPhoto = playingState(MOVIE_A, abSource, 'ps-vp', [
            MOVIE_A,
            photoItem
        ]);
        const vpNearEnd = reduceReceiver(
            videoThenPhoto,
            { currentMediaTimeSec: 285, type: 'PlayerTimeUpdate' },
            2_100
        );

        expect(vpNearEnd.state.upNextCountdownSec).toBeNull();

        // Cover OverlayTimerExpired skip-next fallback without auth & PlaybackResolutionFailed with HTTP status + isTimeout
        const skipFallbackNoAuth = reduceReceiver(
            {
                ...createInitialState(),
                recoveryError: Object.freeze({
                    guidance: 'Not found',
                    headline: 'Unavailable',
                    kind: 'not_found',
                    skipNextAtMs: 5_000,
                    techCode: 'HTTP 404'
                })
            },
            { type: 'OverlayTimerExpired' },
            5_000
        );

        expect(skipFallbackNoAuth.state.recoveryError).toBeNull();
        expect(skipFallbackNoAuth.effects).toStrictEqual([]);

        const httpTimeoutResolving = reduceReceiver(
            reduceReceiver(
                createInitialState(),
                { auth: AUTH, type: 'Authenticate' },
                2_200
            ).state,
            {
                mode: 'PlayNow',
                options: { items: [MOVIE_A] },
                type: 'PlayRequested'
            },
            2_250
        ).state;
        const http504Timeout = reduceReceiver(
            httpTimeoutResolving,
            {
                errorCode: 'GatewayTimeout',
                generation: httpTimeoutResolving.loadGeneration,
                httpStatus: 504,
                isConnectionError: false,
                isTimeout: true,
                type: 'PlaybackResolutionFailed'
            },
            2_300
        );

        expect(http504Timeout.state.recoveryError?.kind).toBe('fatal');
        expect(http504Timeout.state.recoveryError?.techCode).toContain(
            'HTTP 504'
        );
    });
});
