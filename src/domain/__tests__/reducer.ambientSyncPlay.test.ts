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

describe('reduceReceiver FSM — ambient preferences, sleep timer & SyncPlay', () => {
    test('handles enhanced SyncPlayStateChanged join/update/leave and SyncPlayCommandPending actions', () => {
        const base = createInitialState();
        const joinedNamed = reduceReceiver(
            base,
            {
                groupId: 'grp-1',
                groupName: 'Friday Night',
                groupState: 'waiting',
                participants: ['Alice', 'Bob'],
                type: 'SyncPlayStateChanged'
            },
            1_000
        );

        expect('syncPlayGroupId' in joinedNamed.state).toBe(false);
        expect(joinedNamed.state.syncPlay).toStrictEqual({
            groupId: 'grp-1',
            groupName: 'Friday Night',
            groupState: 'waiting',
            participants: ['Alice', 'Bob'],
            pendingSyncUntilMs: null
        });
        expect(joinedNamed.state.osdToast).toStrictEqual({
            accent: 'violet',
            expiresAtMs: 4_000,
            kind: 'syncplay',
            label: 'Joined SyncPlay · Friday Night'
        });
        expect(joinedNamed.effects).toStrictEqual([
            { delayMs: 3_000, timerId: 'osd', type: 'ScheduleOverlayTimer' }
        ]);

        const pendingPause = reduceReceiver(
            joinedNamed.state,
            { action: 'pause', type: 'SyncPlayCommandPending', untilMs: 2_000 },
            1_200
        );

        expect(pendingPause.state.syncPlay.pendingSyncUntilMs).toBe(2_000);
        expect(pendingPause.state.osdToast?.label).toBe(
            'Paused by watch party'
        );
        expect(pendingPause.effects).toStrictEqual([
            { delayMs: 3_000, timerId: 'osd', type: 'ScheduleOverlayTimer' },
            {
                delayMs: 800,
                timerId: 'syncplay_resync',
                type: 'ScheduleOverlayTimer'
            }
        ]);

        const pendingSeek = reduceReceiver(
            pendingPause.state,
            { action: 'seek', type: 'SyncPlayCommandPending', untilMs: 2_500 },
            1_300
        );

        expect(pendingSeek.state.osdToast?.label).toBe('Seeked by watch party');

        const pendingUnpauseFuture = reduceReceiver(
            pendingSeek.state,
            {
                action: 'unpause',
                type: 'SyncPlayCommandPending',
                untilMs: 3_200
            },
            1_400
        );

        expect(pendingUnpauseFuture.state.syncPlay.pendingSyncUntilMs).toBe(
            3_200
        );
        expect(pendingUnpauseFuture.effects).toStrictEqual([
            {
                delayMs: 1_800,
                timerId: 'syncplay_resync',
                type: 'ScheduleOverlayTimer'
            }
        ]);

        const pendingUnpauseNow = reduceReceiver(
            pendingUnpauseFuture.state,
            {
                action: 'unpause',
                type: 'SyncPlayCommandPending',
                untilMs: 3_200
            },
            3_200
        );

        expect(pendingUnpauseNow.state.syncPlay.pendingSyncUntilMs).toBeNull();
        expect(pendingUnpauseNow.effects).toStrictEqual([]);

        const sameGroupPartialUpdate = reduceReceiver(
            pendingUnpauseFuture.state,
            {
                groupId: 'grp-1',
                type: 'SyncPlayStateChanged'
            },
            1_500
        );

        expect(sameGroupPartialUpdate.state.syncPlay).toStrictEqual({
            groupId: 'grp-1',
            groupName: 'Friday Night',
            groupState: 'waiting',
            participants: ['Alice', 'Bob'],
            pendingSyncUntilMs: 3_200
        });
        expect(sameGroupPartialUpdate.effects).toStrictEqual([]);

        const leftGroup = reduceReceiver(
            sameGroupPartialUpdate.state,
            { groupId: null, type: 'SyncPlayStateChanged' },
            1_600
        );

        expect(leftGroup.state.syncPlay).toStrictEqual({
            groupId: null,
            groupName: null,
            groupState: 'idle',
            participants: [],
            pendingSyncUntilMs: null
        });
        expect(leftGroup.state.osdToast?.label).toBe('Left SyncPlay');
        expect(leftGroup.effects).toStrictEqual([
            { timerId: 'syncplay_resync', type: 'CancelOverlayTimer' },
            { delayMs: 3_000, timerId: 'osd', type: 'ScheduleOverlayTimer' }
        ]);

        const alreadyLeft = reduceReceiver(
            leftGroup.state,
            { groupId: null, type: 'SyncPlayStateChanged' },
            1_700
        );

        expect(alreadyLeft.effects).toStrictEqual([]);

        const joinedUnnamed = reduceReceiver(
            leftGroup.state,
            {
                groupId: 'grp-2',
                groupName: '   ',
                type: 'SyncPlayStateChanged'
            },
            1_800
        );

        expect(joinedUnnamed.state.osdToast?.label).toBe(
            'Joined SyncPlay · Watch Party'
        );
    });

    test('handles SleepTimerRequested, SleepTimerExpired, and end_of_item sleep termination', () => {
        const active = playingState(MOVIE_A, DIRECT_SOURCE, 'ps-sleep', [
            MOVIE_A,
            MOVIE_B
        ]);

        // Set minutes timer (clamped high > 240 -> 240)
        const clampedHigh = reduceReceiver(
            active,
            { minutes: 999, mode: 'minutes', type: 'SleepTimerRequested' },
            10_000
        );

        expect(clampedHigh.state.sleepTimer).toStrictEqual({
            expiresAtMs: 10_000 + 240 * 60_000,
            mode: 'minutes',
            totalMinutes: 240
        });
        expect(clampedHigh.state.osdToast).toMatchObject({
            accent: 'violet',
            kind: 'sleep',
            label: 'Sleep in 240m'
        });
        expect(clampedHigh.effects).toContainEqual({
            delayMs: 240 * 60_000,
            type: 'ScheduleSleepTimer'
        });

        // Fractional positive minutes clamps to minimum 1 minute
        const clampedLow = reduceReceiver(
            clampedHigh.state,
            { minutes: 0.4, mode: 'minutes', type: 'SleepTimerRequested' },
            11_000
        );

        expect(clampedLow.state.sleepTimer).toStrictEqual({
            expiresAtMs: 11_000 + 60_000,
            mode: 'minutes',
            totalMinutes: 1
        });
        expect(clampedLow.state.osdToast?.label).toBe('Sleep in 1m');

        // Zero, negative, missing, NaN minutes or mode='off' cancels sleep timer
        const invalidZero = reduceReceiver(
            clampedLow.state,
            { minutes: 0, mode: 'minutes', type: 'SleepTimerRequested' },
            12_000
        );

        expect(invalidZero.state.sleepTimer).toBeNull();
        expect(invalidZero.state.osdToast).toMatchObject({
            accent: 'frost',
            kind: 'sleep',
            label: 'Sleep timer off'
        });
        expect(invalidZero.effects).toContainEqual({
            type: 'CancelSleepTimer'
        });

        const explicitOff = reduceReceiver(
            clampedLow.state,
            { mode: 'off', type: 'SleepTimerRequested' },
            12_500
        );

        expect(explicitOff.state.sleepTimer).toBeNull();

        const missingMinutes = reduceReceiver(
            clampedLow.state,
            { mode: 'minutes', type: 'SleepTimerRequested' },
            12_600
        );

        expect(missingMinutes.state.sleepTimer).toBeNull();

        // SleepTimerExpired while playing emits CancelSleepTimer, amber toast, and PlayerPause
        const expiredPlaying = reduceReceiver(
            clampedLow.state,
            { type: 'SleepTimerExpired' },
            71_000
        );

        expect(expiredPlaying.state.sleepTimer).toBeNull();
        expect(expiredPlaying.state.osdToast).toMatchObject({
            accent: 'amber',
            kind: 'sleep',
            label: 'Sleep timer finished'
        });
        expect(expiredPlaying.effects).toContainEqual({
            type: 'CancelSleepTimer'
        });
        expect(expiredPlaying.effects).toContainEqual({ type: 'PlayerPause' });

        // SleepTimerExpired while buffering also emits PlayerPause
        const expiredBuffering = reduceReceiver(
            { ...clampedLow.state, phase: 'buffering' },
            { type: 'SleepTimerExpired' },
            72_000
        );

        expect(expiredBuffering.effects).toContainEqual({
            type: 'PlayerPause'
        });

        // SleepTimerExpired while paused does NOT emit PlayerPause
        const expiredPaused = reduceReceiver(
            { ...clampedLow.state, phase: 'paused' },
            { type: 'SleepTimerExpired' },
            73_000
        );

        expect(
            expiredPaused.effects.some((e) => e.type === 'PlayerPause')
        ).toBe(false);

        // end_of_item mode cancels scheduled timer, sets violet toast, and stops after END_OF_STREAM
        const endOfItemSet = reduceReceiver(
            active,
            { mode: 'end_of_item', type: 'SleepTimerRequested' },
            20_000
        );

        expect(endOfItemSet.state.sleepTimer).toStrictEqual({
            expiresAtMs: null,
            mode: 'end_of_item',
            totalMinutes: null
        });
        expect(endOfItemSet.state.osdToast).toMatchObject({
            accent: 'violet',
            kind: 'sleep',
            label: 'Sleep after current'
        });
        expect(endOfItemSet.effects).toContainEqual({
            type: 'CancelSleepTimer'
        });

        const endOfItemFinished = reduceReceiver(
            endOfItemSet.state,
            {
                currentMediaTimeSec: 120,
                endedReason: 'END_OF_STREAM',
                type: 'MediaFinished'
            },
            30_000
        );

        expect(endOfItemFinished.state.phase).toBe('idle');
        expect(endOfItemFinished.state.sleepTimer).toBeNull();
        expect(endOfItemFinished.state.queue.items).toStrictEqual([]);
        expect(endOfItemFinished.state.osdToast).toMatchObject({
            accent: 'amber',
            kind: 'sleep',
            label: 'Sleep timer finished'
        });
        expect(
            endOfItemFinished.effects.some((e) => e.type === 'ResolvePlayback')
        ).toBe(false);
        expect(endOfItemFinished.effects).toContainEqual({
            type: 'StartBackdropRotation'
        });
    });

    test('handles BrowseItemsLoaded, ReloadPreferencesRequested, PreviewPreferencesRequested, buffer/browse preference effects, and profile diffing', () => {
        const unauthed = createInitialState();

        // ReloadPreferencesRequested is a no-op when unauthenticated
        expect(
            reduceReceiver(
                unauthed,
                { type: 'ReloadPreferencesRequested' },
                1_000
            ).effects
        ).toStrictEqual([]);

        const authed = reduceReceiver(
            unauthed,
            { auth: AUTH, type: 'Authenticate' },
            1_100
        ).state;

        expect(
            reduceReceiver(
                authed,
                { type: 'ReloadPreferencesRequested' },
                1_200
            ).effects
        ).toStrictEqual([{ type: 'FetchPreferences' }]);

        // BrowseItemsLoaded stores frozen shelf items
        const shelfItem = Object.freeze({
            id: 'movie-a',
            imageUrl: 'https://jellyfin.example/img.jpg',
            item: MOVIE_A,
            progressPct: 30,
            subtitle: '2020',
            title: 'Movie A'
        });
        const loadedShelf = reduceReceiver(
            authed,
            { items: [shelfItem], type: 'BrowseItemsLoaded' },
            1_300
        );

        expect(loadedShelf.state.browseItems).toStrictEqual([shelfItem]);
        expect(Object.isFrozen(loadedShelf.state.browseItems)).toBe(true);

        // PreviewPreferencesRequested updates in memory without BroadcastBus, triggers ApplyBufferProfile & FetchBrowseItems when idle
        const previewIdle = reduceReceiver(
            loadedShelf.state,
            {
                patch: {
                    ambientFeedSource: 'latest',
                    bufferProfile: 'fast',
                    showStatsOverlay: true,
                    tvTheme: 'oled'
                },
                type: 'PreviewPreferencesRequested'
            },
            1_400
        );

        expect(previewIdle.state.preferences.tvTheme).toBe('oled');
        expect(previewIdle.state.preferences.bufferProfile).toBe('fast');
        expect(previewIdle.state.preferences.ambientFeedSource).toBe('latest');
        expect(previewIdle.state.statsVisible).toBe(true);
        expect(previewIdle.effects).toStrictEqual([
            { profile: 'fast', type: 'ApplyBufferProfile' },
            { feedSource: 'latest', type: 'FetchBrowseItems' }
        ]);

        // PreviewPreferencesRequested with empty/unchanged patch emits no effects and logs 'none'
        const previewNoop = reduceReceiver(
            previewIdle.state,
            { patch: {}, type: 'PreviewPreferencesRequested' },
            1_500
        );

        expect(previewNoop.effects).toStrictEqual([]);
        expect(
            previewNoop.state.breadcrumbs[
                previewNoop.state.breadcrumbs.length - 1
            ]
        ).toMatchObject({ detail: 'none', kind: 'prefs_preview' });

        // PreviewPreferencesRequested while playing still emits FetchBrowseItems when authenticated
        const previewWhilePlaying = reduceReceiver(
            { ...previewIdle.state, phase: 'playing' },
            {
                patch: { ambientFeedSource: 'favorites' },
                type: 'PreviewPreferencesRequested'
            },
            1_600
        );

        expect(previewWhilePlaying.effects).toStrictEqual([
            { feedSource: 'favorites', type: 'FetchBrowseItems' }
        ]);

        // PreviewPreferencesRequested while unauthenticated does NOT emit FetchBrowseItems
        const previewUnauthed = reduceReceiver(
            unauthed,
            {
                patch: { ambientFeedSource: 'favorites' },
                type: 'PreviewPreferencesRequested'
            },
            1_650
        );

        expect(previewUnauthed.effects).toStrictEqual([]);

        // UpdatePreferencesRequested emits ApplyBufferProfile, FetchBrowseItems, and ReportCapabilities for all v4.4 profile fields
        const updateBufferAndFeed = reduceReceiver(
            authed,
            {
                patch: {
                    ambientFeedSource: 'favorites',
                    bufferProfile: 'stable'
                },
                type: 'UpdatePreferencesRequested'
            },
            1_700
        );

        expect(updateBufferAndFeed.effects).toContainEqual({
            profile: 'stable',
            type: 'ApplyBufferProfile'
        });
        expect(updateBufferAndFeed.effects).toContainEqual({
            feedSource: 'favorites',
            type: 'FetchBrowseItems'
        });

        const updateEmpty = reduceReceiver(
            authed,
            { patch: {}, type: 'UpdatePreferencesRequested' },
            1_750
        );

        expect(
            updateEmpty.state.breadcrumbs[
                updateEmpty.state.breadcrumbs.length - 1
            ]
        ).toMatchObject({ detail: 'none', kind: 'prefs_updated' });

        const profilePatches: readonly Readonly<Record<string, unknown>>[] = [
            { disableDolbyVision: true },
            { disableHevc: true },
            { enableAssSubtitles: false },
            { enablePgsSubtitles: false },
            { forceStereoDownmix: true },
            { maxResolutionCap: '1080p' }
        ];

        for (const patch of profilePatches) {
            const res = reduceReceiver(
                authed,
                { patch, type: 'UpdatePreferencesRequested' },
                1_800
            );

            expect(
                res.effects.some((e) => e.type === 'ReportCapabilities')
            ).toBe(true);
        }
    });

    test('handles sleep timer FSM edge cases for photos, loading/resolving, Cinema Intros, and manual Outro skips', () => {
        const photoA: JellyfinItem = {
            Id: 'photo-1',
            ImageTags: { Primary: 'pt-1' },
            MediaType: 'Photo',
            Name: 'Sunset',
            Type: 'Photo'
        };
        const photoB: JellyfinItem = {
            Id: 'photo-2',
            ImageTags: { Primary: 'pt-2' },
            MediaType: 'Photo',
            Name: 'Alps',
            Type: 'Photo'
        };

        // 1. SleepTimerExpired while playing a photo pauses slideshow cleanly without PlayerPause
        let photoState = reduceReceiver(
            createInitialState(),
            { auth: AUTH, type: 'Authenticate' },
            1_000
        ).state;

        photoState = reduceReceiver(
            photoState,
            {
                mode: 'PlayNow',
                options: { items: [photoA, photoB] },
                type: 'PlayRequested'
            },
            1_100
        ).state;
        photoState = reduceReceiver(
            photoState,
            {
                generation: photoState.loadGeneration,
                items: [photoA, photoB],
                options: { items: [photoA, photoB] },
                type: 'PlayItemsResolved'
            },
            1_200
        ).state;

        const photoLoading = reduceReceiver(
            photoState,
            {
                currentMediaTimeSec: 0,
                generation: photoState.loadGeneration,
                item: photoA,
                loadSpec: buildMediaLoadSpec(
                    'ps-photo',
                    photoA,
                    buildStreamInfo(
                        photoA,
                        { Id: 'src-photo' },
                        0,
                        AUTH.serverAddress,
                        AUTH.accessToken
                    ),
                    AUTH.serverAddress
                ),
                mediaSource: { Id: 'src-photo' },
                type: 'PlaybackReady'
            },
            1_300
        ).state;

        // SleepTimerExpired while photo is loading cancels pending load cleanly without PlayerStop
        const expiredPhotoLoading = reduceReceiver(
            photoLoading,
            { type: 'SleepTimerExpired' },
            1_350
        );

        expect(expiredPhotoLoading.state.phase).toBe('idle');
        expect(expiredPhotoLoading.state.sleepTimer).toBeNull();
        expect(expiredPhotoLoading.state.loadGeneration).toBe(
            photoLoading.loadGeneration + 1
        );
        expect(expiredPhotoLoading.state.osdToast).toMatchObject({
            accent: 'amber',
            kind: 'sleep',
            label: 'Sleep timer finished'
        });
        expect(
            expiredPhotoLoading.effects.some((e) => e.type === 'PlayerStop')
        ).toBe(false);
        expect(expiredPhotoLoading.effects).toContainEqual({
            type: 'CancelSleepTimer'
        });
        expect(expiredPhotoLoading.effects).toContainEqual({
            type: 'StartBackdropRotation'
        });
        expect(expiredPhotoLoading.effects).toContainEqual(
            expect.objectContaining({ type: 'ReportStopped' })
        );

        const photoPlaying = reduceReceiver(
            photoLoading,
            { itemId: 'photo-1', type: 'PhotoLoaded' },
            1_400
        ).state;
        const photoWithMinutes = reduceReceiver(
            photoPlaying,
            { minutes: 5, mode: 'minutes', type: 'SleepTimerRequested' },
            1_500
        ).state;
        const photoExpired = reduceReceiver(
            photoWithMinutes,
            { type: 'SleepTimerExpired' },
            301_500
        );

        expect(photoExpired.state.phase).toBe('paused');
        expect(photoExpired.state.pausedSinceMs).toBe(301_500);
        expect(photoExpired.state.sleepTimer).toBeNull();
        expect(photoExpired.state.osdToast).toMatchObject({
            accent: 'amber',
            kind: 'sleep',
            label: 'Sleep timer finished'
        });
        expect(photoExpired.effects.some((e) => e.type === 'PlayerPause')).toBe(
            false
        );
        expect(photoExpired.effects).toContainEqual({
            timerId: 'photo_slide',
            type: 'CancelOverlayTimer'
        });
        expect(photoExpired.effects).toContainEqual({
            timerId: 'photo_caption',
            type: 'CancelOverlayTimer'
        });
        expect(photoExpired.effects).toContainEqual({
            type: 'CancelSleepTimer'
        });
        expect(
            photoExpired.effects.find((e) => e.type === 'ReportProgress')
        ).toMatchObject({
            broadcastType: 'playstatechange',
            params: { IsPaused: true },
            type: 'ReportProgress'
        });

        // 2. PhotoAdvanceRequested honors end_of_item by pausing instead of advancing
        const photoWithEndOfItem = reduceReceiver(
            photoPlaying,
            { mode: 'end_of_item', type: 'SleepTimerRequested' },
            1_600
        ).state;
        const photoAdvanceEnd = reduceReceiver(
            photoWithEndOfItem,
            { type: 'PhotoAdvanceRequested' },
            9_600
        );

        expect(photoAdvanceEnd.state.phase).toBe('paused');
        expect(photoAdvanceEnd.state.sleepTimer).toBeNull();
        expect(photoAdvanceEnd.state.queue.currentIndex).toBe(0);
        expect(photoAdvanceEnd.state.osdToast).toMatchObject({
            accent: 'amber',
            kind: 'sleep',
            label: 'Sleep timer finished'
        });
        expect(photoAdvanceEnd.effects).toContainEqual({
            timerId: 'photo_slide',
            type: 'CancelOverlayTimer'
        });
        expect(photoAdvanceEnd.effects).toContainEqual({
            timerId: 'photo_caption',
            type: 'CancelOverlayTimer'
        });
        expect(photoAdvanceEnd.effects).toContainEqual({
            type: 'CancelSleepTimer'
        });
        expect(
            photoAdvanceEnd.effects.some((e) => e.type === 'ResolvePlayback')
        ).toBe(false);

        // 3. SleepTimerExpired while loading a transcoding live video stops player, encodings, and live stream cleanly
        const txLiveSource: MediaSourceInfo = {
            ...TRANSCODE_SOURCE,
            LiveStreamId: 'live-sleep-1'
        };
        let txLoading = reduceReceiver(
            createInitialState(),
            { auth: AUTH, type: 'Authenticate' },
            2_000
        ).state;

        txLoading = reduceReceiver(
            txLoading,
            {
                mode: 'PlayNow',
                options: { items: [MOVIE_A] },
                type: 'PlayRequested'
            },
            2_100
        ).state;
        txLoading = reduceReceiver(
            txLoading,
            {
                currentMediaTimeSec: 0,
                generation: txLoading.loadGeneration,
                item: MOVIE_A,
                loadSpec: buildMediaLoadSpec(
                    'ps-tx-sleep',
                    MOVIE_A,
                    buildStreamInfo(
                        MOVIE_A,
                        txLiveSource,
                        0,
                        AUTH.serverAddress,
                        AUTH.accessToken
                    ),
                    AUTH.serverAddress
                ),
                mediaSource: txLiveSource,
                type: 'PlaybackReady'
            },
            2_200
        ).state;

        const expiredTxLoading = reduceReceiver(
            txLoading,
            { type: 'SleepTimerExpired' },
            2_300
        );

        expect(expiredTxLoading.state.phase).toBe('idle');
        expect(expiredTxLoading.state.session.itemId).toBeNull();
        expect(expiredTxLoading.state.loadGeneration).toBe(
            txLoading.loadGeneration + 1
        );
        expect(expiredTxLoading.state.sleepTimer).toBeNull();
        expect(expiredTxLoading.state.osdToast).toMatchObject({
            accent: 'amber',
            kind: 'sleep',
            label: 'Sleep timer finished'
        });
        expect(expiredTxLoading.effects).toContainEqual({
            type: 'CancelSleepTimer'
        });
        expect(expiredTxLoading.effects).toContainEqual({
            playSessionId: 'ps-tx-sleep',
            type: 'StopActiveEncodings'
        });
        expect(expiredTxLoading.effects).toContainEqual({
            liveStreamId: 'live-sleep-1',
            type: 'CloseLiveStream'
        });
        expect(expiredTxLoading.effects).toContainEqual({ type: 'PlayerStop' });
        expect(expiredTxLoading.effects).toContainEqual({
            type: 'StartBackdropRotation'
        });

        // 4. SleepTimerExpired while resolving unauthenticated cancels pending resolution cleanly
        const resolvingUnauth = reduceReceiver(
            createInitialState(),
            {
                mode: 'PlayNow',
                options: { items: [MOVIE_A] },
                type: 'PlayRequested'
            },
            3_000
        ).state;
        const expiredResolving = reduceReceiver(
            resolvingUnauth,
            { type: 'SleepTimerExpired' },
            3_100
        );

        expect(expiredResolving.state.phase).toBe('idle');
        expect(expiredResolving.state.loadGeneration).toBe(
            resolvingUnauth.loadGeneration + 1
        );
        expect(expiredResolving.effects).toContainEqual({ type: 'PlayerStop' });
        expect(
            expiredResolving.effects.some(
                (e) => e.type === 'StartBackdropRotation'
            )
        ).toBe(false);
        expect(
            expiredResolving.effects.some((e) => e.type === 'ReportStopped')
        ).toBe(false);

        // 5. Cinema Intro END_OF_STREAM defers end_of_item sleep timer until the feature ends
        const introItem: JellyfinItem = {
            Id: 'intro-1',
            MediaType: 'Video',
            Name: 'Studio Bumper',
            RunTimeTicks: 150_000_000,
            Type: 'Trailer'
        };
        let introState = reduceReceiver(
            createInitialState(),
            { auth: AUTH, type: 'Authenticate' },
            4_000
        ).state;

        introState = reduceReceiver(
            introState,
            {
                mode: 'PlayNow',
                options: { items: [MOVIE_A] },
                type: 'PlayRequested'
            },
            4_100
        ).state;
        introState = reduceReceiver(
            introState,
            {
                cinemaIntroCount: 1,
                generation: introState.loadGeneration,
                items: [introItem, MOVIE_A],
                options: { items: [introItem, MOVIE_A] },
                type: 'PlayItemsResolved'
            },
            4_200
        ).state;
        introState = reduceReceiver(
            introState,
            {
                currentMediaTimeSec: 0,
                generation: introState.loadGeneration,
                item: introItem,
                loadSpec: buildMediaLoadSpec(
                    'ps-intro',
                    introItem,
                    buildStreamInfo(
                        introItem,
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
            4_300
        ).state;
        introState = reduceReceiver(
            introState,
            { currentMediaTimeSec: 0, type: 'PlayerPlaying' },
            4_400
        ).state;
        introState = reduceReceiver(
            introState,
            { mode: 'end_of_item', type: 'SleepTimerRequested' },
            4_500
        ).state;

        expect(introState.cinemaIntroFeatureTitle).toBe('Movie A');

        const introFinished = reduceReceiver(
            introState,
            {
                currentMediaTimeSec: 15,
                endedReason: 'END_OF_STREAM',
                type: 'MediaFinished'
            },
            4_600
        );

        expect(introFinished.state.phase).toBe('resolving');
        expect(introFinished.state.cinemaIntroFeatureTitle).toBeNull();
        expect(introFinished.state.sleepTimer?.mode).toBe('end_of_item');
        expect(introFinished.effects).toContainEqual(
            expect.objectContaining({ item: MOVIE_A, type: 'ResolvePlayback' })
        );

        let featureState = reduceReceiver(
            introFinished.state,
            {
                currentMediaTimeSec: 0,
                generation: introFinished.state.loadGeneration,
                item: MOVIE_A,
                loadSpec: buildMediaLoadSpec(
                    'ps-feature',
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
            4_700
        ).state;

        featureState = reduceReceiver(
            featureState,
            { currentMediaTimeSec: 0, type: 'PlayerPlaying' },
            4_800
        ).state;

        const featureFinished = reduceReceiver(
            featureState,
            {
                currentMediaTimeSec: 3_600,
                endedReason: 'END_OF_STREAM',
                type: 'MediaFinished'
            },
            4_900
        );

        expect(featureFinished.state.phase).toBe('idle');
        expect(featureFinished.state.sleepTimer).toBeNull();
        expect(featureFinished.state.osdToast).toMatchObject({
            accent: 'amber',
            kind: 'sleep',
            label: 'Sleep timer finished'
        });

        // 6. Manual Outro skip while sleepTimer.mode === 'end_of_item' stops playback instead of advancing queue
        let outroState = playingState(MOVIE_A, DIRECT_SOURCE, 'ps-outro', [
            MOVIE_A,
            MOVIE_B
        ]);

        outroState = reduceReceiver(
            outroState,
            {
                itemId: 'movie-a',
                segments: [
                    {
                        endSec: 3_600,
                        id: 'seg-outro',
                        startSec: 3_500,
                        type: 'Outro'
                    }
                ],
                type: 'MediaSegmentsLoaded'
            },
            5_000
        ).state;
        outroState = reduceReceiver(
            outroState,
            { mode: 'end_of_item', type: 'SleepTimerRequested' },
            5_100
        ).state;

        const outroSkipped = reduceReceiver(
            outroState,
            { currentMediaTimeSec: 3_520, type: 'SkipActiveSegmentRequested' },
            5_200
        );

        expect(outroSkipped.state.phase).toBe('idle');
        expect(outroSkipped.state.sleepTimer).toBeNull();
        expect(outroSkipped.state.queue.items).toStrictEqual([]);
        expect(outroSkipped.state.osdToast).toMatchObject({
            accent: 'amber',
            kind: 'sleep',
            label: 'Sleep timer finished'
        });
        expect(outroSkipped.effects).toContainEqual({ type: 'PlayerStop' });
        expect(outroSkipped.effects).toContainEqual({
            type: 'CancelSleepTimer'
        });
        expect(
            outroSkipped.effects.some((e) => e.type === 'ResolvePlayback')
        ).toBe(false);
    });
});
