import { describe, expect, test } from 'vitest';
import type { JellyfinItem, MediaSourceInfo } from '../jellyfinTypes';
import { buildStreamInfo } from '../mediaSource';
import { buildMediaLoadSpec } from '../metadata';
import { reduceReceiver } from '../reducer';
import {
    clampSubtitleOffsetMs,
    MAX_SUBTITLE_OFFSET_MS,
    MIN_SUBTITLE_OFFSET_MS
} from '../reducer/helpers';
import { createInitialState, type ReceiverState } from '../state';
import { deriveViewModel } from '../viewModel';
import {
    AUTH,
    DIRECT_SOURCE,
    MOVIE_A,
    MOVIE_B,
    playingState
} from './reducerTestHelpers';

describe('reduceReceiver FSM — subtitles, offset & binge controls', () => {
    test('handles client PGS/ASS subtitles in PlaybackReady, PlayerLoadComplete, and zero-reload runtime switching', () => {
        const pgsAndAssSource: MediaSourceInfo = {
            Container: 'mkv',
            DefaultSubtitleStreamIndex: 5,
            Id: 'src-client-sub',
            MediaStreams: [
                {
                    Codec: 'vtt',
                    DeliveryMethod: 'External',
                    DeliveryUrl: '/subs/en.vtt',
                    Index: 2,
                    Type: 'Subtitle'
                },
                {
                    Codec: 'pgssub',
                    DeliveryMethod: 'External',
                    DeliveryUrl: '/subs/en.sup',
                    Index: 5,
                    Type: 'Subtitle'
                },
                {
                    Codec: 'ass',
                    DeliveryMethod: 'External',
                    DeliveryUrl: '/subs/jp.ass',
                    Index: 6,
                    Type: 'Subtitle'
                },
                {
                    DeliveryMethod: 'Encode',
                    Index: 7,
                    Type: 'Subtitle'
                }
            ],
            Protocol: 'Http',
            RunTimeTicks: 36_000_000_000,
            SupportsDirectPlay: true,
            SupportsDirectStream: true,
            SupportsTranscoding: true
        };

        let state = reduceReceiver(
            createInitialState(),
            { auth: AUTH, type: 'Authenticate' },
            1_000
        ).state;

        state = reduceReceiver(
            state,
            {
                mode: 'PlayNow',
                options: { items: [MOVIE_A] },
                type: 'PlayRequested'
            },
            1_100
        ).state;
        state = reduceReceiver(
            state,
            {
                generation: state.loadGeneration,
                items: [MOVIE_A],
                options: { items: [MOVIE_A] },
                type: 'PlayItemsResolved'
            },
            1_200
        ).state;

        const streamInfo = buildStreamInfo(
            MOVIE_A,
            pgsAndAssSource,
            0,
            AUTH.serverAddress,
            AUTH.accessToken
        );
        const loadSpec = buildMediaLoadSpec(
            'ps-pgs',
            MOVIE_A,
            streamInfo,
            AUTH.serverAddress
        );

        expect(loadSpec.tracks.map((t) => t.trackId)).toStrictEqual([2, 5, 6]);
        expect(loadSpec.activeTrackIds).toStrictEqual([]);

        const readyPgs = reduceReceiver(
            state,
            {
                currentMediaTimeSec: 0,
                generation: state.loadGeneration,
                item: MOVIE_A,
                loadSpec,
                mediaSource: pgsAndAssSource,
                type: 'PlaybackReady'
            },
            1_300
        );

        expect(readyPgs.state.mediaBadgesVisibleUntilMs).toBe(6_300);
        expect(readyPgs.effects).toContainEqual({
            seconds: 2,
            type: 'SetAutoResumeDuration'
        });
        expect(readyPgs.effects).toContainEqual({
            format: 'pgs',
            type: 'LoadClientSubtitle',
            url: 'https://jellyfin.example/subs/en.sup'
        });
        expect(readyPgs.effects).toContainEqual({
            currentIndex: 0,
            items: [MOVIE_A],
            type: 'SyncCastQueue'
        });
        expect(readyPgs.effects).toContainEqual({
            itemId: 'movie-a',
            type: 'FetchMediaSegments'
        });

        const loadCompletePgs = reduceReceiver(
            readyPgs.state,
            { type: 'PlayerLoadComplete' },
            1_350
        );

        expect(loadCompletePgs.effects).toStrictEqual([
            { appearance: null, trackIndex: null, type: 'ApplyTextTrack' }
        ]);

        const switchToAss = reduceReceiver(
            readyPgs.state,
            {
                currentMediaTimeSec: 30,
                index: 6,
                type: 'SetSubtitleStreamIndexRequested'
            },
            1_400
        );

        expect(switchToAss.state.phase).toBe('loading');
        expect(switchToAss.state.session.subtitleStreamIndex).toBe(6);
        expect(switchToAss.effects).toHaveLength(5);
        expect(switchToAss.effects.slice(0, 3)).toStrictEqual([
            { appearance: null, trackIndex: null, type: 'ApplyTextTrack' },
            {
                format: 'ass',
                type: 'LoadClientSubtitle',
                url: 'https://jellyfin.example/subs/jp.ass'
            },
            { type: 'ClearFontAttachments' }
        ]);
        expect(switchToAss.effects[3]).toMatchObject({
            broadcastType: 'playbackprogress',
            params: {
                PositionTicks: 300_000_000,
                SubtitleStreamIndex: 6
            },
            reportToServer: true,
            type: 'ReportProgress'
        });
        expect(switchToAss.effects[4]).toStrictEqual({
            delayMs: 2_500,
            timerId: 'osd',
            type: 'ScheduleOverlayTimer'
        });

        const switchToVtt = reduceReceiver(
            switchToAss.state,
            {
                currentMediaTimeSec: 35,
                index: 2,
                type: 'SetSubtitleStreamIndexRequested'
            },
            1_500
        );

        expect(switchToVtt.state.session.subtitleStreamIndex).toBe(2);
        expect(switchToVtt.effects).toHaveLength(5);
        expect(switchToVtt.effects.slice(0, 3)).toStrictEqual([
            { appearance: null, trackIndex: null, type: 'ApplyTextTrack' },
            {
                format: 'vtt',
                type: 'LoadClientSubtitle',
                url: 'https://jellyfin.example/subs/en.vtt'
            },
            { type: 'ClearFontAttachments' }
        ]);
        expect(switchToVtt.effects[3]).toMatchObject({
            broadcastType: 'playbackprogress',
            params: {
                PositionTicks: 350_000_000,
                SubtitleStreamIndex: 2
            },
            reportToServer: true,
            type: 'ReportProgress'
        });
        expect(switchToVtt.effects[4]).toStrictEqual({
            delayMs: 2_500,
            timerId: 'osd',
            type: 'ScheduleOverlayTimer'
        });

        const loadCompleteVtt = reduceReceiver(
            switchToVtt.state,
            { type: 'PlayerLoadComplete' },
            1_550
        );

        expect(loadCompleteVtt.effects).toStrictEqual([
            { appearance: null, trackIndex: null, type: 'ApplyTextTrack' }
        ]);

        const switchToEncode = reduceReceiver(
            switchToVtt.state,
            {
                currentMediaTimeSec: 40,
                index: 7,
                type: 'SetSubtitleStreamIndexRequested'
            },
            1_600
        );

        expect(switchToEncode.state.phase).toBe('resolving');
        expect(switchToEncode.effects[0]).toStrictEqual({
            type: 'ClearClientSubtitle'
        });

        const unauthenticatedSubSwitch = reduceReceiver(
            { ...switchToVtt.state, auth: null },
            {
                currentMediaTimeSec: 40,
                index: 5,
                type: 'SetSubtitleStreamIndexRequested'
            },
            1_650
        );

        expect(unauthenticatedSubSwitch.state.phase).toBe('resolving');

        // Once loaded as a client-rendered subtitle, PlayerLoadComplete keeps trackIndex: null even if auth/preferences change before PLAYER_LOAD_COMPLETE
        const loadCompleteStillClient = reduceReceiver(
            {
                ...readyPgs.state,
                preferences: {
                    ...readyPgs.state.preferences,
                    enableClientSubtitles: false,
                    enablePgsSubtitles: false
                }
            },
            { type: 'PlayerLoadComplete' },
            1_660
        );

        expect(loadCompleteStillClient.effects).toStrictEqual([
            { appearance: null, trackIndex: null, type: 'ApplyTextTrack' }
        ]);

        const noStreamsSubSource: MediaSourceInfo = {
            Container: 'mp4',
            DefaultSubtitleStreamIndex: 2,
            Id: 'src-no-streams-sub',
            Protocol: 'Http',
            SupportsDirectPlay: true
        };
        const unauthReady = reduceReceiver(
            {
                ...createInitialState(),
                loadGeneration: 1
            },
            {
                currentMediaTimeSec: 0,
                generation: 1,
                item: { MediaType: 'Video', Name: 'Anonymous' },
                loadSpec: buildMediaLoadSpec(
                    'ps-anon',
                    { MediaType: 'Video', Name: 'Anonymous' },
                    buildStreamInfo(
                        { MediaType: 'Video', Name: 'Anonymous' },
                        noStreamsSubSource,
                        0,
                        AUTH.serverAddress,
                        AUTH.accessToken
                    ),
                    AUTH.serverAddress
                ),
                mediaSource: noStreamsSubSource,
                type: 'PlaybackReady'
            },
            1_700
        );

        expect(
            unauthReady.effects.some((e) => e.type === 'FetchMediaSegments')
        ).toBe(false);
        expect(
            reduceReceiver(
                unauthReady.state,
                { type: 'PlayerLoadComplete' },
                1_710
            ).effects
        ).toStrictEqual([
            { appearance: null, trackIndex: 2, type: 'ApplyTextTrack' }
        ]);

        const noStreamsError = reduceReceiver(
            playingState(
                MOVIE_A,
                {
                    Container: 'mp4',
                    Id: 'src-no-streams-err',
                    Protocol: 'Http',
                    SupportsDirectPlay: true
                },
                'ps-nserr'
            ),
            {
                currentMediaTimeSec: 5,
                detailedErrorCode: '905',
                recoverable: false,
                type: 'PlayerError'
            },
            1_720
        );

        expect(noStreamsError.state.recovery.usedForceTranscode).toBe(true);
    });

    test('handles v4.4 binge controls (autoPlayNext, autoSkipOutro, upNextWindowSec, codecBadgeDurationSec)', () => {
        const ep1: JellyfinItem = {
            Id: 'v44-ep-1',
            MediaType: 'Video',
            Name: 'Episode One',
            RunTimeTicks: 3_000_000_000,
            Type: 'Episode'
        };
        const ep2: JellyfinItem = {
            Id: 'v44-ep-2',
            MediaType: 'Video',
            Name: 'Episode Two',
            RunTimeTicks: 3_000_000_000,
            Type: 'Episode'
        };
        const epSource: MediaSourceInfo = {
            ...DIRECT_SOURCE,
            Id: 'ms-v44-ep',
            RunTimeTicks: 3_000_000_000
        };

        // codecBadgeDurationSec = 0 disables initial and first-frame badge timers; = 8 uses 8000ms
        let stateZeroBadges = reduceReceiver(
            createInitialState(),
            { auth: AUTH, type: 'Authenticate' },
            100
        ).state;

        stateZeroBadges = reduceReceiver(
            stateZeroBadges,
            {
                patch: { codecBadgeDurationSec: 0 },
                type: 'UpdatePreferencesRequested'
            },
            150
        ).state;
        stateZeroBadges = reduceReceiver(
            stateZeroBadges,
            {
                mode: 'PlayNow',
                options: { items: [ep1, ep2] },
                type: 'PlayRequested'
            },
            200
        ).state;
        stateZeroBadges = reduceReceiver(
            stateZeroBadges,
            {
                generation: stateZeroBadges.loadGeneration,
                items: [ep1, ep2],
                options: { items: [ep1, ep2] },
                type: 'PlayItemsResolved'
            },
            250
        ).state;

        const readyZero = reduceReceiver(
            stateZeroBadges,
            {
                currentMediaTimeSec: 0,
                generation: stateZeroBadges.loadGeneration,
                item: ep1,
                loadSpec: buildMediaLoadSpec(
                    'ps-v44-zero',
                    ep1,
                    buildStreamInfo(
                        ep1,
                        epSource,
                        0,
                        AUTH.serverAddress,
                        AUTH.accessToken
                    ),
                    AUTH.serverAddress
                ),
                mediaSource: epSource,
                type: 'PlaybackReady'
            },
            300
        ).state;

        expect(readyZero.mediaBadgesVisibleUntilMs).toBe(0);

        const playingZero = reduceReceiver(
            readyZero,
            { currentMediaTimeSec: 0, type: 'PlayerPlaying' },
            400
        ).state;

        expect(playingZero.mediaBadgesVisibleUntilMs).toBe(0);

        // codecBadgeDurationSec = 8 yields +8000ms on first frame
        const playingEight = reduceReceiver(
            {
                ...readyZero,
                preferences: {
                    ...readyZero.preferences,
                    codecBadgeDurationSec: 8
                }
            },
            { currentMediaTimeSec: 0, type: 'PlayerPlaying' },
            1_000
        ).state;

        expect(playingEight.mediaBadgesVisibleUntilMs).toBe(9_000);

        // upNextWindowSec = 45 triggers Up-Next + PrefetchNextItem at 40s remaining (outside default 30s)
        const with45sWindow = reduceReceiver(
            playingEight,
            {
                patch: { upNextWindowSec: 45 },
                type: 'UpdatePreferencesRequested'
            },
            1_100
        ).state;
        const tickAt40Left = reduceReceiver(
            with45sWindow,
            { currentMediaTimeSec: 260, type: 'PlayerTimeUpdate' },
            2_000
        );

        expect(tickAt40Left.state.upNextCountdownSec).toBe(40);
        expect(tickAt40Left.effects).toContainEqual({
            item: ep2,
            revision: with45sWindow.prefetchRevision,
            type: 'PrefetchNextItem'
        });

        // upNextWindowSec = 15 suppresses Up-Next at 20s remaining
        const with15sWindow = reduceReceiver(
            with45sWindow,
            {
                patch: { upNextWindowSec: 15 },
                type: 'UpdatePreferencesRequested'
            },
            2_100
        ).state;
        const tickAt20Left = reduceReceiver(
            with15sWindow,
            { currentMediaTimeSec: 280, type: 'PlayerTimeUpdate' },
            3_000
        );

        expect(tickAt20Left.state.upNextCountdownSec).toBeNull();

        // autoSkipOutro = true automatically seeks past Outro segment with localized skipOutro toast
        const withOutro = reduceReceiver(
            {
                ...with15sWindow,
                preferences: {
                    ...with15sWindow.preferences,
                    autoSkipOutro: true
                }
            },
            {
                itemId: 'v44-ep-1',
                segments: [
                    {
                        endSec: 298,
                        id: 'outro-auto',
                        startSec: 270,
                        type: 'Outro'
                    }
                ],
                type: 'MediaSegmentsLoaded'
            },
            3_100
        ).state;
        const autoSkippedOutro = reduceReceiver(
            withOutro,
            { currentMediaTimeSec: 272, type: 'PlayerTimeUpdate' },
            4_000
        );

        expect(autoSkippedOutro.state.segmentToast?.label).toBe(
            'Skipping credits'
        );
        expect(autoSkippedOutro.state.phase).toBe('resolving');
        expect(autoSkippedOutro.state.queue.currentIndex).toBe(1);
        expect(autoSkippedOutro.effects).toContainEqual(
            expect.objectContaining({
                item: ep2,
                type: 'ResolvePlayback'
            })
        );

        // autoPlayNext = false returns cleanly to idle at END_OF_STREAM instead of advancing queue
        const noAutoPlay = reduceReceiver(
            {
                ...playingEight,
                preferences: {
                    ...playingEight.preferences,
                    autoPlayNext: false
                }
            },
            {
                currentMediaTimeSec: 300,
                endedReason: 'END_OF_STREAM',
                type: 'MediaFinished'
            },
            5_000
        );

        expect(noAutoPlay.state.phase).toBe('idle');
        expect(noAutoPlay.state.queue.items).toStrictEqual([]);
        expect(
            noAutoPlay.effects.some((e) => e.type === 'ResolvePlayback')
        ).toBe(false);
        expect(noAutoPlay.effects).toContainEqual({
            type: 'StartBackdropRotation'
        });

        // Cinema intro ALWAYS advances to feature movie even when autoPlayNext = false
        const introFinished = reduceReceiver(
            {
                ...playingEight,
                cinemaIntroFeatureTitle: 'Episode Two',
                preferences: {
                    ...playingEight.preferences,
                    autoPlayNext: false
                }
            },
            {
                currentMediaTimeSec: 300,
                endedReason: 'END_OF_STREAM',
                type: 'MediaFinished'
            },
            5_100
        );

        expect(introFinished.state.phase).toBe('resolving');
        expect(introFinished.state.queue.currentIndex).toBe(1);
        expect(introFinished.effects).toContainEqual(
            expect.objectContaining({ item: ep2, type: 'ResolvePlayback' })
        );
    });

    test('gates external ASS/PGS subtitles by preferences while keeping external VTT lazy and recording diagnostic breadcrumbs', () => {
        const subSource: MediaSourceInfo = {
            ...DIRECT_SOURCE,
            DefaultSubtitleStreamIndex: 6,
            Id: 'ms-sub-gate',
            MediaStreams: [
                { Codec: 'h264', Index: 0, Type: 'Video' },
                { Codec: 'aac', Index: 1, Type: 'Audio' },
                {
                    Codec: 'vtt',
                    DeliveryMethod: 'External',
                    DeliveryUrl: '/subs/en.vtt',
                    DisplayTitle: 'English VTT',
                    Index: 2,
                    Language: 'eng',
                    Type: 'Subtitle'
                },
                {
                    Codec: 'pgssub',
                    DeliveryMethod: 'External',
                    DeliveryUrl: '/subs/en.sup',
                    DisplayTitle: 'English PGS',
                    Index: 5,
                    Language: 'eng',
                    Type: 'Subtitle'
                },
                {
                    Codec: 'ass',
                    DeliveryMethod: 'External',
                    DeliveryUrl: '/subs/jp.ass',
                    DisplayTitle: 'Japanese ASS',
                    Index: 6,
                    Language: 'jpn',
                    Type: 'Subtitle'
                },
                {
                    Codec: 'vtt',
                    DeliveryMethod: 'Hls',
                    DisplayTitle: 'HLS VTT',
                    Index: 8,
                    Language: 'eng',
                    Type: 'Subtitle'
                }
            ]
        };

        let base = reduceReceiver(
            createInitialState(),
            { auth: AUTH, type: 'Authenticate' },
            100
        ).state;

        base = reduceReceiver(
            base,
            {
                patch: {
                    enableAssSubtitles: false,
                    enablePgsSubtitles: false
                },
                type: 'UpdatePreferencesRequested'
            },
            150
        ).state;
        base = reduceReceiver(
            base,
            {
                mode: 'PlayNow',
                options: { items: [MOVIE_A] },
                type: 'PlayRequested'
            },
            200
        ).state;

        // PlaybackReady with disabled ASS default clears client subtitle instead of loading ASS
        const unnamedItem: JellyfinItem = {
            Id: 'movie-unnamed',
            MediaType: 'Video',
            Type: 'Movie'
        };
        const readyNoAss = reduceReceiver(
            base,
            {
                currentMediaTimeSec: 0,
                generation: base.loadGeneration,
                item: unnamedItem,
                loadSpec: buildMediaLoadSpec(
                    'ps-sub-gate',
                    unnamedItem,
                    buildStreamInfo(
                        unnamedItem,
                        subSource,
                        0,
                        AUTH.serverAddress,
                        AUTH.accessToken
                    ),
                    AUTH.serverAddress
                ),
                mediaSource: subSource,
                type: 'PlaybackReady'
            },
            300
        );

        expect(readyNoAss.effects).toContainEqual({
            type: 'ClearClientSubtitle'
        });
        expect(
            readyNoAss.state.breadcrumbs[
                readyNoAss.state.breadcrumbs.length - 1
            ]
        ).toMatchObject({
            detail: 'DirectPlay',
            kind: 'playback_ready'
        });

        // Switching to disabled ASS falls back to reload-stream
        const switchDisabledAss = reduceReceiver(
            readyNoAss.state,
            {
                currentMediaTimeSec: 10,
                index: 6,
                type: 'SetSubtitleStreamIndexRequested'
            },
            400
        );

        expect(switchDisabledAss.state.phase).toBe('resolving');
        expect(switchDisabledAss.effects).toContainEqual(
            expect.objectContaining({ type: 'ResolvePlayback' })
        );

        // Switching to disabled PGS falls back to reload-stream
        const switchDisabledPgs = reduceReceiver(
            readyNoAss.state,
            {
                currentMediaTimeSec: 10,
                index: 5,
                type: 'SetSubtitleStreamIndexRequested'
            },
            500
        );

        expect(switchDisabledPgs.state.phase).toBe('resolving');
        expect(switchDisabledPgs.effects).toContainEqual(
            expect.objectContaining({ type: 'ResolvePlayback' })
        );

        // Switching to external VTT routes to reload-stream when enableClientSubtitles = false
        const switchExternalVtt = reduceReceiver(
            {
                ...readyNoAss.state,
                preferences: {
                    ...readyNoAss.state.preferences,
                    enableClientSubtitles: false
                }
            },
            {
                currentMediaTimeSec: 15,
                index: 2,
                type: 'SetSubtitleStreamIndexRequested'
            },
            600
        );

        expect(switchExternalVtt.state.phase).toBe('resolving');
        expect(
            switchExternalVtt.effects.some(
                (e) => e.type === 'LoadClientSubtitle'
            )
        ).toBe(false);
        expect(switchExternalVtt.effects).toContainEqual({
            type: 'ClearClientSubtitle'
        });
        expect(
            switchExternalVtt.effects.find((e) => e.type === 'ResolvePlayback')
        ).toMatchObject({
            options: { subtitleStreamIndex: 2 },
            type: 'ResolvePlayback'
        });

        // Switching to HLS in-band VTT uses ApplyTextTrack(8) and PlayerLoadComplete keeps trackIndex 8
        const switchHlsVtt = reduceReceiver(
            readyNoAss.state,
            {
                currentMediaTimeSec: 20,
                index: 8,
                type: 'SetSubtitleStreamIndexRequested'
            },
            700
        );

        expect(switchHlsVtt.effects).toContainEqual({
            appearance: null,
            trackIndex: 8,
            type: 'ApplyTextTrack'
        });
        expect(
            reduceReceiver(
                switchHlsVtt.state,
                { type: 'PlayerLoadComplete' },
                750
            ).effects
        ).toStrictEqual([
            { appearance: null, trackIndex: 8, type: 'ApplyTextTrack' }
        ]);

        // Verify breadcrumbs across PlayerPlaying (first frame + recovery), WebSocketStatusChanged, PlayerError, PlaybackResolutionFailed, StopRequested
        const firstPlay = reduceReceiver(
            readyNoAss.state,
            { currentMediaTimeSec: 0, type: 'PlayerPlaying' },
            800
        ).state;

        expect(
            firstPlay.breadcrumbs[firstPlay.breadcrumbs.length - 1]
        ).toMatchObject({ detail: 'first_frame', kind: 'playing' });

        const recoveredPlay = reduceReceiver(
            { ...firstPlay, recoveryReason: 'Falling back to SDR video' },
            { currentMediaTimeSec: 5, type: 'PlayerPlaying' },
            900
        ).state;

        expect(
            recoveredPlay.breadcrumbs[recoveredPlay.breadcrumbs.length - 1]
        ).toMatchObject({
            detail: 'Falling back to SDR video',
            kind: 'recovered'
        });

        const wsReconn = reduceReceiver(
            recoveredPlay,
            {
                attempt: 2,
                status: 'reconnecting',
                type: 'WebSocketStatusChanged'
            },
            1_000
        ).state;

        expect(
            wsReconn.breadcrumbs[wsReconn.breadcrumbs.length - 1]
        ).toMatchObject({ detail: 'reconnecting (#2)', kind: 'ws' });

        const wsConn = reduceReceiver(
            wsReconn,
            { attempt: 0, status: 'connected', type: 'WebSocketStatusChanged' },
            1_100
        ).state;

        expect(wsConn.breadcrumbs[wsConn.breadcrumbs.length - 1]).toMatchObject(
            { detail: 'connected', kind: 'ws' }
        );

        const stoppedCaf = reduceReceiver(
            wsConn,
            { fromNativeCaf: true, type: 'StopRequested' },
            1_200
        ).state;

        expect(
            stoppedCaf.breadcrumbs[stoppedCaf.breadcrumbs.length - 1]
        ).toMatchObject({ detail: 'caf', kind: 'stop' });

        const failedHttp = reduceReceiver(
            { ...stoppedCaf, loadGeneration: 99, phase: 'resolving' },
            {
                errorCode: 'HTTP_500',
                generation: 99,
                httpStatus: 500,
                isConnectionError: false,
                type: 'PlaybackResolutionFailed'
            },
            1_300
        ).state;

        expect(
            failedHttp.breadcrumbs[failedHttp.breadcrumbs.length - 1]
        ).toMatchObject({
            detail: 'HTTP 500 HTTP_500',
            kind: 'resolve_failed'
        });
    });

    test('suppresses CAF ApplyTextTrack for burned-in Encode subtitles and gates external VTT on ClientSubtitleLoadFailed recovery', () => {
        const subSource: MediaSourceInfo = {
            Container: 'mkv',
            DefaultSubtitleStreamIndex: 3,
            Id: 'src-sub-gate',
            MediaStreams: [
                {
                    Codec: 'vtt',
                    DeliveryMethod: 'External',
                    DeliveryUrl: '/subs/en.vtt',
                    DisplayTitle: 'English VTT',
                    Index: 2,
                    Type: 'Subtitle'
                },
                {
                    Codec: 'pgssub',
                    DeliveryMethod: 'Encode',
                    DisplayTitle: 'Burned PGS',
                    Index: 3,
                    Type: 'Subtitle'
                }
            ],
            Protocol: 'Http',
            RunTimeTicks: 36_000_000_000,
            SupportsDirectPlay: true
        };

        // Burned-in Encode subtitle passes trackIndex: null on PlayerLoadComplete
        const encodePlaying = playingState(MOVIE_A, subSource, 'ps-enc', [
            MOVIE_A
        ]);
        const encodeLoadComplete = reduceReceiver(
            encodePlaying,
            { type: 'PlayerLoadComplete' },
            1_500
        );

        expect(encodeLoadComplete.effects).toStrictEqual([
            { appearance: null, trackIndex: null, type: 'ApplyTextTrack' }
        ]);

        // External VTT ClientSubtitleLoadFailed disables client subtitles on reload for same item, then resets on new item
        const vttSource: MediaSourceInfo = {
            ...subSource,
            DefaultSubtitleStreamIndex: 2
        };
        const vttPlaying = playingState(MOVIE_A, vttSource, 'ps-vtt', [
            MOVIE_A,
            MOVIE_B
        ]);
        const vttFailed = reduceReceiver(
            vttPlaying,
            { currentMediaTimeSec: 25, type: 'ClientSubtitleLoadFailed' },
            2_000
        );

        expect(vttFailed.state.phase).toBe('resolving');
        expect(vttFailed.state.recovery.overrides.disableClientSubtitles).toBe(
            true
        );

        const reloadedSameItem = reduceReceiver(
            vttFailed.state,
            {
                currentMediaTimeSec: 25,
                generation: vttFailed.state.loadGeneration,
                item: MOVIE_A,
                loadSpec: buildMediaLoadSpec(
                    'ps-vtt-reload',
                    MOVIE_A,
                    buildStreamInfo(
                        MOVIE_A,
                        vttSource,
                        250_000_000,
                        AUTH.serverAddress,
                        AUTH.accessToken
                    ),
                    AUTH.serverAddress
                ),
                mediaSource: vttSource,
                type: 'PlaybackReady'
            },
            2_100
        );

        expect(
            reloadedSameItem.effects.some(
                (e) => e.type === 'LoadClientSubtitle'
            )
        ).toBe(false);
        expect(reloadedSameItem.effects).toContainEqual({
            type: 'ClearClientSubtitle'
        });

        // Selecting external VTT while recovery.overrides.disableClientSubtitles is true routes to reload-stream
        const selectVttWhileDisabled = reduceReceiver(
            reloadedSameItem.state,
            {
                currentMediaTimeSec: 25,
                index: 2,
                type: 'SetSubtitleStreamIndexRequested'
            },
            2_200
        );

        expect(selectVttWhileDisabled.state.phase).toBe('resolving');
        expect(
            selectVttWhileDisabled.effects.find(
                (e) => e.type === 'ResolvePlayback'
            )
        ).toMatchObject({
            options: { subtitleStreamIndex: 2 },
            type: 'ResolvePlayback'
        });

        // Moving to a fresh item resets recovery so external VTT renders client-side again
        const freshItemReady = reduceReceiver(
            reloadedSameItem.state,
            {
                currentMediaTimeSec: 0,
                generation: reloadedSameItem.state.loadGeneration,
                item: MOVIE_B,
                loadSpec: buildMediaLoadSpec(
                    'ps-vtt-b',
                    MOVIE_B,
                    buildStreamInfo(
                        MOVIE_B,
                        vttSource,
                        0,
                        AUTH.serverAddress,
                        AUTH.accessToken
                    ),
                    AUTH.serverAddress
                ),
                mediaSource: vttSource,
                type: 'PlaybackReady'
            },
            2_300
        );

        expect(
            freshItemReady.state.recovery.overrides.disableClientSubtitles
        ).toBe(false);
        expect(freshItemReady.effects).toContainEqual({
            format: 'vtt',
            type: 'LoadClientSubtitle',
            url: 'https://jellyfin.example/subs/en.vtt'
        });
    });

    test('handles SetSubtitleOffsetRequested clamping, breadcrumbs, localized OSD toasts, lifecycle resets, and chapter Trickplay previews', () => {
        expect(MIN_SUBTITLE_OFFSET_MS).toBe(-5_000);
        expect(MAX_SUBTITLE_OFFSET_MS).toBe(5_000);
        expect(clampSubtitleOffsetMs(Number.NaN)).toBe(0);
        expect(clampSubtitleOffsetMs(Number.POSITIVE_INFINITY)).toBe(0);
        expect(Object.is(clampSubtitleOffsetMs(-0.2), 0)).toBe(true);
        expect(clampSubtitleOffsetMs(250.6)).toBe(251);
        expect(clampSubtitleOffsetMs(9_999)).toBe(5_000);
        expect(clampSubtitleOffsetMs(-9_999)).toBe(-5_000);

        const clientSubSource: MediaSourceInfo = {
            ...DIRECT_SOURCE,
            DefaultSubtitleStreamIndex: 2,
            MediaStreams: [
                {
                    Codec: 'vtt',
                    DeliveryMethod: 'External',
                    DeliveryUrl: '/subs/en.vtt',
                    DisplayTitle: 'English (VTT)',
                    Index: 2,
                    Type: 'Subtitle'
                },
                {
                    Codec: 'pgssub',
                    DeliveryMethod: 'Encode',
                    DisplayTitle: 'English (Burn-in)',
                    Index: 3,
                    Type: 'Subtitle'
                },
                {
                    Codec: 'ass',
                    DeliveryMethod: 'External',
                    DeliveryUrl: '/subs/en.ass',
                    DisplayTitle: 'English (ASS)',
                    Index: 4,
                    Type: 'Subtitle'
                },
                {
                    Codec: 'pgssub',
                    DeliveryMethod: 'External',
                    DeliveryUrl: '/subs/en.sup',
                    DisplayTitle: 'English (PGS)',
                    Index: 5,
                    Type: 'Subtitle'
                },
                {
                    Codec: 'vtt',
                    DeliveryMethod: 'Hls',
                    DisplayTitle: 'English (HLS)',
                    Index: 6,
                    Type: 'Subtitle'
                }
            ]
        };
        const active = playingState(MOVIE_A, clientSubSource, 'ps-sync', [
            MOVIE_A,
            MOVIE_B
        ]);

        // playback_ready breadcrumb records ONLY playMethod (omits media title for viewing-history privacy)
        expect(
            active.breadcrumbs.find((entry) => entry.kind === 'playback_ready')
        ).toMatchObject({
            detail: 'DirectPlay',
            kind: 'playback_ready'
        });

        // No-op when idle, non-video (photo/audiobook/audio), subtitles off, HLS in-band, burned-in, or client subtitles disabled
        const idleState = createInitialState();
        const noopIdle = reduceReceiver(
            idleState,
            { deltaMs: 500, type: 'SetSubtitleOffsetRequested' },
            900
        );

        expect(noopIdle.state).toBe(idleState);
        expect(noopIdle.effects).toStrictEqual([]);

        const photoState: ReceiverState = {
            ...active,
            session: {
                ...active.session,
                item: { Id: 'photo-1', MediaType: 'Photo', Type: 'Photo' }
            }
        };
        const noopPhoto = reduceReceiver(
            photoState,
            { deltaMs: 500, type: 'SetSubtitleOffsetRequested' },
            910
        );

        expect(noopPhoto.state).toBe(photoState);
        expect(noopPhoto.effects).toStrictEqual([]);

        const audiobookState: ReceiverState = {
            ...active,
            session: {
                ...active.session,
                item: {
                    Id: 'book-1',
                    MediaType: 'Audio',
                    Type: 'AudioBook'
                }
            }
        };
        const noopAudiobook = reduceReceiver(
            audiobookState,
            { deltaMs: 500, type: 'SetSubtitleOffsetRequested' },
            920
        );

        expect(noopAudiobook.state).toBe(audiobookState);
        expect(noopAudiobook.effects).toStrictEqual([]);

        const audioState: ReceiverState = {
            ...active,
            session: {
                ...active.session,
                item: { Id: 'song-1', MediaType: 'Audio', Type: 'Audio' }
            }
        };
        const noopAudio = reduceReceiver(
            audioState,
            { deltaMs: 500, type: 'SetSubtitleOffsetRequested' },
            930
        );

        expect(noopAudio.state).toBe(audioState);
        expect(noopAudio.effects).toStrictEqual([]);

        // Video session with subtitles off, burned-in (Encode), HLS in-band, or loaded without client subtitles cleanly no-ops
        for (const nonClientSubIdx of [-1, null, 3, 6]) {
            const subState: ReceiverState = {
                ...active,
                session: {
                    ...active.session,
                    hasActiveClientSubtitle: false,
                    subtitleStreamIndex: nonClientSubIdx
                }
            };
            const noopSub = reduceReceiver(
                subState,
                { deltaMs: 500, type: 'SetSubtitleOffsetRequested' },
                940
            );

            expect(noopSub.state).toBe(subState);
            expect(noopSub.effects).toStrictEqual([]);
        }

        // Session initially loaded with enableClientSubtitles: false has hasActiveClientSubtitle === false and cleanly no-ops
        const prefDisabledAuth = reduceReceiver(
            reduceReceiver(
                createInitialState(),
                { auth: AUTH, type: 'Authenticate' },
                800
            ).state,
            {
                patch: { enableClientSubtitles: false },
                type: 'UpdatePreferencesRequested'
            },
            810
        ).state;
        const prefDisabledReady = reduceReceiver(
            { ...prefDisabledAuth, loadGeneration: 1 },
            {
                currentMediaTimeSec: 0,
                generation: 1,
                item: MOVIE_A,
                loadSpec: buildMediaLoadSpec(
                    'ps-sync-disabled',
                    MOVIE_A,
                    buildStreamInfo(
                        MOVIE_A,
                        clientSubSource,
                        0,
                        AUTH.serverAddress,
                        AUTH.accessToken
                    ),
                    AUTH.serverAddress
                ),
                mediaSource: clientSubSource,
                type: 'PlaybackReady'
            },
            820
        ).state;
        const prefDisabledPlaying = reduceReceiver(
            prefDisabledReady,
            { currentMediaTimeSec: 1, type: 'PlayerPlaying' },
            830
        ).state;

        expect(prefDisabledPlaying.session.hasActiveClientSubtitle).toBe(false);

        const noopDisabledClientSubs = reduceReceiver(
            prefDisabledPlaying,
            { deltaMs: 500, type: 'SetSubtitleOffsetRequested' },
            945
        );

        expect(noopDisabledClientSubs.state).toBe(prefDisabledPlaying);
        expect(noopDisabledClientSubs.effects).toStrictEqual([]);

        // Also supports client-rendered ASS and PGS tracks (and video items missing MediaType / item metadata)
        const assActive: ReceiverState = {
            ...active,
            session: {
                ...active.session,
                item: { Id: 'movie-no-mt', Type: 'Movie' },
                subtitleStreamIndex: 4
            }
        };

        expect(
            reduceReceiver(
                assActive,
                { deltaMs: 250, type: 'SetSubtitleOffsetRequested' },
                950
            ).state.subtitleOffsetMs
        ).toBe(250);

        const pgsNullItemActive: ReceiverState = {
            ...active,
            session: {
                ...active.session,
                item: null,
                subtitleStreamIndex: 5
            }
        };

        expect(
            reduceReceiver(
                pgsNullItemActive,
                { deltaMs: -250, type: 'SetSubtitleOffsetRequested' },
                960
            ).state.subtitleOffsetMs
        ).toBe(-250);

        // No-op when neither offsetMs nor deltaMs is finite
        const noopEmpty = reduceReceiver(
            active,
            { type: 'SetSubtitleOffsetRequested' },
            1_000
        );

        expect(noopEmpty.state).toBe(active);
        expect(noopEmpty.effects).toStrictEqual([]);

        const noopNonFinite = reduceReceiver(
            active,
            {
                deltaMs: Number.NaN,
                offsetMs: Number.POSITIVE_INFINITY,
                type: 'SetSubtitleOffsetRequested'
            },
            1_010
        );

        expect(noopNonFinite.state).toBe(active);
        expect(noopNonFinite.effects).toStrictEqual([]);

        // Relative delta accumulation & clamping
        const nudgePos = reduceReceiver(
            active,
            { deltaMs: 500, type: 'SetSubtitleOffsetRequested' },
            1_100
        );

        expect(nudgePos.state.subtitleOffsetMs).toBe(500);
        expect(nudgePos.state.osdToast).toStrictEqual({
            accent: 'frost',
            expiresAtMs: 3_600,
            kind: 'subtitle',
            label: 'Subtitle sync: +0.5s'
        });
        expect(nudgePos.effects).toStrictEqual([
            { delayMs: 2_500, timerId: 'osd', type: 'ScheduleOverlayTimer' }
        ]);
        expect(
            nudgePos.state.breadcrumbs[nudgePos.state.breadcrumbs.length - 1]
        ).toStrictEqual({
            detail: '+0.5s',
            kind: 'subtitle_sync',
            timestampMs: 1_100
        });

        const nudgeClampedHigh = reduceReceiver(
            nudgePos.state,
            { deltaMs: 9_000, type: 'SetSubtitleOffsetRequested' },
            1_200
        );

        expect(nudgeClampedHigh.state.subtitleOffsetMs).toBe(5_000);
        expect(nudgeClampedHigh.state.osdToast?.label).toBe(
            'Subtitle sync: +5.0s'
        );

        // Absolute offsetMs takes precedence over deltaMs and localizes in German
        const absGerman = reduceReceiver(
            { ...nudgeClampedHigh.state, locale: 'de' },
            {
                deltaMs: 500,
                offsetMs: -1_250,
                type: 'SetSubtitleOffsetRequested'
            },
            1_300
        );

        expect(absGerman.state.subtitleOffsetMs).toBe(-1_250);
        expect(absGerman.state.osdToast?.label).toBe('Untertitel-Sync: -1.25s');
        expect(
            absGerman.state.breadcrumbs[absGerman.state.breadcrumbs.length - 1]
        ).toStrictEqual({
            detail: '-1.25s',
            kind: 'subtitle_sync',
            timestampMs: 1_300
        });

        // Reset to 0 emits localized subtitleSyncReset toast
        const resetGerman = reduceReceiver(
            absGerman.state,
            { offsetMs: 0, type: 'SetSubtitleOffsetRequested' },
            1_400
        );

        expect(resetGerman.state.subtitleOffsetMs).toBe(0);
        expect(resetGerman.state.osdToast?.label).toBe('Untertitel-Sync: 0.0s');
        expect(
            resetGerman.state.breadcrumbs[
                resetGerman.state.breadcrumbs.length - 1
            ]
        ).toStrictEqual({
            detail: '0.0s',
            kind: 'subtitle_sync',
            timestampMs: 1_400
        });

        // Preserved on same-item stream reload (audio change), reset on StopRequested and new item load
        const shifted = reduceReceiver(
            active,
            { offsetMs: 750, type: 'SetSubtitleOffsetRequested' },
            1_500
        ).state;
        const audioReload = reduceReceiver(
            shifted,
            {
                currentMediaTimeSec: 40,
                index: 1,
                type: 'SetAudioStreamIndexRequested'
            },
            1_600
        ).state;
        const sameItemReady = reduceReceiver(
            audioReload,
            {
                currentMediaTimeSec: 40,
                generation: audioReload.loadGeneration,
                item: MOVIE_A,
                loadSpec: buildMediaLoadSpec(
                    'ps-sync-reload',
                    MOVIE_A,
                    buildStreamInfo(
                        MOVIE_A,
                        DIRECT_SOURCE,
                        400_000_000,
                        AUTH.serverAddress,
                        AUTH.accessToken
                    ),
                    AUTH.serverAddress
                ),
                mediaSource: DIRECT_SOURCE,
                type: 'PlaybackReady'
            },
            1_700
        ).state;

        expect(sameItemReady.subtitleOffsetMs).toBe(750);

        const nextStep = reduceReceiver(
            sameItemReady,
            { type: 'NextTrackRequested' },
            1_800
        ).state;
        const newItemReady = reduceReceiver(
            nextStep,
            {
                currentMediaTimeSec: 0,
                generation: nextStep.loadGeneration,
                item: MOVIE_B,
                loadSpec: buildMediaLoadSpec(
                    'ps-sync-next',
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
            1_900
        ).state;

        expect(newItemReady.subtitleOffsetMs).toBe(0);

        const stopped = reduceReceiver(
            shifted,
            { fromNativeCaf: false, type: 'StopRequested' },
            2_000
        ).state;

        expect(stopped.subtitleOffsetMs).toBe(0);

        // Chapter jumps trigger FetchTrickplayTile during video playback and skip Trickplay on audiobooks/audio/photos
        const trickplayMeta = {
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
        };
        const videoChaptered: JellyfinItem = {
            ...MOVIE_A,
            Chapters: [
                { Name: 'Prologue', StartPositionTicks: 0 },
                { Name: 'Arrival', StartPositionTicks: 600_000_000 },
                { StartPositionTicks: 1_200_000_000 }
            ],
            Trickplay: trickplayMeta
        };
        const videoActive = {
            ...playingState(videoChaptered, DIRECT_SOURCE, 'ps-ch-tp'),
            locale: 'de' as const
        };

        const nextNamedChapter = reduceReceiver(
            videoActive,
            { currentMediaTimeSec: 5, type: 'NextChapterRequested' },
            3_000
        );

        expect(nextNamedChapter.state.osdToast).toStrictEqual({
            accent: 'frost',
            detail: '1:00',
            expiresAtMs: 5_500,
            kind: 'chapter',
            label: 'Arrival'
        });
        expect(nextNamedChapter.state.trickplayPreview?.timestampSec).toBe(60);
        expect(nextNamedChapter.state.trickplayVisibleUntilMs).toBe(6_000);
        expect(nextNamedChapter.effects).toContainEqual({
            type: 'FetchTrickplayTile',
            url: 'https://jellyfin.example/Videos/movie-a/Trickplay/320/0.jpg?mediaSourceId=src-direct'
        });
        expect(nextNamedChapter.effects).toContainEqual({
            delayMs: 3_000,
            timerId: 'trickplay',
            type: 'ScheduleOverlayTimer'
        });

        const nextUnnamedDe = reduceReceiver(
            nextNamedChapter.state,
            { currentMediaTimeSec: 65, type: 'NextChapterRequested' },
            3_100
        );

        expect(nextUnnamedDe.state.osdToast).toMatchObject({
            detail: '2:00',
            kind: 'chapter',
            label: 'Nächstes Kapitel'
        });
        expect(nextUnnamedDe.state.trickplayPreview?.timestampSec).toBe(120);

        const prevNamedChapter = reduceReceiver(
            nextUnnamedDe.state,
            { currentMediaTimeSec: 121, type: 'PreviousChapterRequested' },
            3_200
        );

        expect(prevNamedChapter.state.osdToast).toMatchObject({
            detail: '1:00',
            kind: 'chapter',
            label: 'Arrival'
        });
        expect(prevNamedChapter.effects).toContainEqual({
            type: 'FetchTrickplayTile',
            url: 'https://jellyfin.example/Videos/movie-a/Trickplay/320/0.jpg?mediaSourceId=src-direct'
        });

        const audiobookChaptered: JellyfinItem = {
            Chapters: [
                { Name: 'Part 1', StartPositionTicks: 0 },
                { Name: 'Part 2', StartPositionTicks: 600_000_000 }
            ],
            Id: 'book-1',
            MediaType: 'Audio',
            Name: 'Dune',
            RunTimeTicks: 36_000_000_000,
            Trickplay: trickplayMeta,
            Type: 'AudioBook'
        };
        const audiobookActive = playingState(
            audiobookChaptered,
            DIRECT_SOURCE,
            'ps-book-ch'
        );
        const bookNext = reduceReceiver(
            audiobookActive,
            { currentMediaTimeSec: 5, type: 'NextChapterRequested' },
            3_300
        );

        expect(bookNext.state.osdToast).toMatchObject({
            detail: '1:00',
            kind: 'chapter',
            label: 'Part 2'
        });
        expect(bookNext.state.trickplayPreview).toBeNull();
        expect(
            bookNext.effects.some((e) => e.type === 'FetchTrickplayTile')
        ).toBe(false);

        const audioChaptered: JellyfinItem = {
            Chapters: [
                { StartPositionTicks: 0 },
                { StartPositionTicks: 300_000_000 }
            ],
            Id: 'track-ch-1',
            MediaType: 'Audio',
            Name: 'Long Mix',
            RunTimeTicks: 36_000_000_000,
            Trickplay: trickplayMeta,
            Type: 'Audio'
        };
        const audioActive = playingState(
            audioChaptered,
            DIRECT_SOURCE,
            'ps-audio-ch'
        );
        const audioNext = reduceReceiver(
            audioActive,
            { currentMediaTimeSec: 5, type: 'NextChapterRequested' },
            3_400
        );

        expect(audioNext.state.trickplayPreview).toBeNull();
        expect(
            audioNext.effects.some((e) => e.type === 'FetchTrickplayTile')
        ).toBe(false);

        const photoChaptered: JellyfinItem = {
            Chapters: [
                { StartPositionTicks: 0 },
                { StartPositionTicks: 300_000_000 }
            ],
            Id: 'photo-ch-1',
            MediaType: 'Photo',
            Name: 'Album Cover',
            Trickplay: trickplayMeta,
            Type: 'Photo'
        };
        const photoActive = playingState(
            photoChaptered,
            DIRECT_SOURCE,
            'ps-photo-ch'
        );
        const photoNext = reduceReceiver(
            photoActive,
            { currentMediaTimeSec: 5, type: 'NextChapterRequested' },
            3_500
        );

        expect(photoNext.state.trickplayPreview).toBeNull();
        expect(
            photoNext.effects.some((e) => e.type === 'FetchTrickplayTile')
        ).toBe(false);
    });

    test('tracks session-scoped hasActiveClientSubtitle across VTT/ASS/PGS loads, mid-playback preference changes, track switches, failures, stop, and MediaFinished', () => {
        const multiSubSource: MediaSourceInfo = {
            Container: 'mkv',
            DefaultSubtitleStreamIndex: 2,
            Id: 'src-session-sub',
            MediaStreams: [
                {
                    Codec: 'h264',
                    Height: 1080,
                    Index: 0,
                    Type: 'Video',
                    Width: 1920
                },
                {
                    Codec: 'vtt',
                    DeliveryMethod: 'External',
                    DeliveryUrl: '/subs/en.vtt',
                    DisplayTitle: 'English VTT',
                    Index: 2,
                    Type: 'Subtitle'
                },
                {
                    Codec: 'ass',
                    DeliveryMethod: 'External',
                    DeliveryUrl: '/subs/jp.ass',
                    DisplayTitle: 'Japanese ASS',
                    Index: 3,
                    Type: 'Subtitle'
                },
                {
                    Codec: 'pgssub',
                    DeliveryMethod: 'External',
                    DeliveryUrl: '/subs/en.sup',
                    DisplayTitle: 'English PGS',
                    Index: 4,
                    Type: 'Subtitle'
                },
                {
                    Codec: 'vtt',
                    DeliveryMethod: 'Hls',
                    DisplayTitle: 'HLS VTT',
                    Index: 5,
                    Type: 'Subtitle'
                },
                {
                    Codec: 'pgssub',
                    DeliveryMethod: 'Encode',
                    DisplayTitle: 'Burned PGS',
                    Index: 6,
                    Type: 'Subtitle'
                }
            ],
            Protocol: 'Http',
            RunTimeTicks: 36_000_000_000,
            SupportsDirectPlay: true
        };

        // 1. Loading VTT, ASS, and PGS each set session.hasActiveClientSubtitle=true -> false in loading, true in playback
        for (const subIdx of [2, 3, 4]) {
            const source: MediaSourceInfo = {
                ...multiSubSource,
                DefaultSubtitleStreamIndex: subIdx
            };
            let state = reduceReceiver(
                createInitialState(),
                { auth: AUTH, type: 'Authenticate' },
                1_000
            ).state;

            state = reduceReceiver(
                state,
                {
                    mode: 'PlayNow',
                    options: { items: [MOVIE_A] },
                    type: 'PlayRequested'
                },
                1_100
            ).state;
            state = reduceReceiver(
                state,
                {
                    generation: state.loadGeneration,
                    items: [MOVIE_A],
                    options: { items: [MOVIE_A] },
                    type: 'PlayItemsResolved'
                },
                1_200
            ).state;

            const ready = reduceReceiver(
                state,
                {
                    currentMediaTimeSec: 0,
                    generation: state.loadGeneration,
                    item: MOVIE_A,
                    loadSpec: buildMediaLoadSpec(
                        `ps-sub-${subIdx}`,
                        MOVIE_A,
                        buildStreamInfo(
                            MOVIE_A,
                            source,
                            0,
                            AUTH.serverAddress,
                            AUTH.accessToken
                        ),
                        AUTH.serverAddress
                    ),
                    mediaSource: source,
                    type: 'PlaybackReady'
                },
                1_300
            );

            expect(ready.state.session.hasActiveClientSubtitle).toBe(true);
            expect(deriveViewModel(ready.state, 1_300).mode).toBe('loading');
            expect(deriveViewModel(ready.state, 1_300).hasClientSubtitle).toBe(
                false
            );

            const playing = reduceReceiver(
                ready.state,
                { currentMediaTimeSec: 0.1, type: 'PlayerPlaying' },
                1_400
            ).state;

            expect(playing.session.hasActiveClientSubtitle).toBe(true);
            expect(deriveViewModel(playing, 1_400).mode).toBe('playback');
            expect(deriveViewModel(playing, 1_400).hasClientSubtitle).toBe(
                true
            );
        }

        // 2. Mid-playback preference toggles via UpdatePreferencesRequested, PreviewPreferencesRequested, and late PreferencesLoaded
        // MUST keep session.hasActiveClientSubtitle===true and viewModel.hasClientSubtitle===true until track switch / stop / failure / next load
        const vttPlaying = playingState(MOVIE_A, multiSubSource, 'ps-pref-vtt');

        expect(vttPlaying.session.hasActiveClientSubtitle).toBe(true);

        const afterUpdatePrefs = reduceReceiver(
            vttPlaying,
            {
                patch: {
                    enableAssSubtitles: false,
                    enableClientSubtitles: false,
                    enablePgsSubtitles: false
                },
                type: 'UpdatePreferencesRequested'
            },
            2_000
        ).state;

        expect(afterUpdatePrefs.session.hasActiveClientSubtitle).toBe(true);
        expect(deriveViewModel(afterUpdatePrefs, 2_000).hasClientSubtitle).toBe(
            true
        );

        const afterPreviewPrefs = reduceReceiver(
            vttPlaying,
            {
                patch: {
                    enableAssSubtitles: false,
                    enableClientSubtitles: false,
                    enablePgsSubtitles: false
                },
                type: 'PreviewPreferencesRequested'
            },
            2_100
        ).state;

        expect(afterPreviewPrefs.session.hasActiveClientSubtitle).toBe(true);
        expect(
            deriveViewModel(afterPreviewPrefs, 2_100).hasClientSubtitle
        ).toBe(true);

        const afterLatePrefsLoaded = reduceReceiver(
            vttPlaying,
            {
                preferences: {
                    ...vttPlaying.preferences,
                    enableAssSubtitles: false,
                    enableClientSubtitles: false,
                    enablePgsSubtitles: false
                },
                type: 'PreferencesLoaded'
            },
            4_500
        ).state;

        expect(afterLatePrefsLoaded.session.hasActiveClientSubtitle).toBe(true);
        expect(
            deriveViewModel(afterLatePrefsLoaded, 4_500).hasClientSubtitle
        ).toBe(true);

        // Next item load AFTER enableClientSubtitles: false commits hasActiveClientSubtitle: false
        const nextLoadReady = reduceReceiver(
            {
                ...afterLatePrefsLoaded,
                loadGeneration: afterLatePrefsLoaded.loadGeneration + 1
            },
            {
                currentMediaTimeSec: 5,
                generation: afterLatePrefsLoaded.loadGeneration + 1,
                item: MOVIE_B,
                loadSpec: buildMediaLoadSpec(
                    'ps-next-no-client-sub',
                    MOVIE_B,
                    buildStreamInfo(
                        MOVIE_B,
                        multiSubSource,
                        0,
                        AUTH.serverAddress,
                        AUTH.accessToken
                    ),
                    AUTH.serverAddress
                ),
                mediaSource: multiSubSource,
                type: 'PlaybackReady'
            },
            5_000
        ).state;

        expect(nextLoadReady.session.hasActiveClientSubtitle).toBe(false);

        // 3. Track switch off (-1), switch to HLS VTT (apply-vtt), switch to burned-in (reload-stream),
        // ClientSubtitleLoadFailed (reload & null-item), StopRequested, and non-END_OF_STREAM MediaFinished all flip hasActiveClientSubtitle to false
        const disabledSub = reduceReceiver(
            vttPlaying,
            {
                currentMediaTimeSec: 10,
                index: -1,
                type: 'SetSubtitleStreamIndexRequested'
            },
            2_200
        ).state;

        expect(disabledSub.session.hasActiveClientSubtitle).toBe(false);
        expect(deriveViewModel(disabledSub, 2_200).hasClientSubtitle).toBe(
            false
        );

        const switchedBackToAss = reduceReceiver(
            disabledSub,
            {
                currentMediaTimeSec: 12,
                index: 3,
                type: 'SetSubtitleStreamIndexRequested'
            },
            2_300
        ).state;

        expect(switchedBackToAss.session.hasActiveClientSubtitle).toBe(true);
        expect(
            deriveViewModel(switchedBackToAss, 2_300).hasClientSubtitle
        ).toBe(true);

        const switchedToHlsVtt = reduceReceiver(
            switchedBackToAss,
            {
                currentMediaTimeSec: 14,
                index: 5,
                type: 'SetSubtitleStreamIndexRequested'
            },
            2_400
        ).state;

        expect(switchedToHlsVtt.session.hasActiveClientSubtitle).toBe(false);
        expect(deriveViewModel(switchedToHlsVtt, 2_400).hasClientSubtitle).toBe(
            false
        );

        const switchedToBurnedIn = reduceReceiver(
            vttPlaying,
            {
                currentMediaTimeSec: 16,
                index: 6,
                type: 'SetSubtitleStreamIndexRequested'
            },
            2_500
        ).state;

        expect(switchedToBurnedIn.session.hasActiveClientSubtitle).toBe(false);

        const failedSubReload = reduceReceiver(
            vttPlaying,
            { currentMediaTimeSec: 18, type: 'ClientSubtitleLoadFailed' },
            2_600
        ).state;

        expect(failedSubReload.session.hasActiveClientSubtitle).toBe(false);

        const failedSubNullItem = reduceReceiver(
            {
                ...vttPlaying,
                session: { ...vttPlaying.session, item: null }
            },
            { currentMediaTimeSec: 18, type: 'ClientSubtitleLoadFailed' },
            2_650
        ).state;

        expect(failedSubNullItem.session.hasActiveClientSubtitle).toBe(false);
        expect(
            deriveViewModel(failedSubNullItem, 2_650).hasClientSubtitle
        ).toBe(false);

        const stopped = reduceReceiver(
            vttPlaying,
            { fromNativeCaf: false, type: 'StopRequested' },
            2_700
        ).state;

        expect(stopped.session.hasActiveClientSubtitle).toBe(false);

        const finishedStopped = reduceReceiver(
            vttPlaying,
            {
                currentMediaTimeSec: 20,
                endedReason: 'STOPPED',
                playSessionId: vttPlaying.session.playSessionId,
                type: 'MediaFinished'
            },
            2_800
        ).state;

        expect(finishedStopped.session.hasActiveClientSubtitle).toBe(false);

        const finishedStoppedWithNext = reduceReceiver(
            playingState(MOVIE_A, multiSubSource, 'ps-pref-vtt-q', [
                MOVIE_A,
                MOVIE_B
            ]),
            {
                currentMediaTimeSec: 20,
                endedReason: 'STOPPED',
                playSessionId: 'ps-pref-vtt-q',
                type: 'MediaFinished'
            },
            2_850
        ).state;

        expect(finishedStoppedWithNext.session.hasActiveClientSubtitle).toBe(
            false
        );
    });

    test('P1 #5: resets subtitleOffsetMs when switching subtitle tracks and preserves it when re-selecting the same track', () => {
        const clientSubSource: MediaSourceInfo = {
            Container: 'mkv',
            Id: 'src-p15',
            MediaStreams: [
                {
                    Codec: 'vtt',
                    DeliveryMethod: 'External',
                    DeliveryUrl: '/subs/en.vtt',
                    DisplayTitle: 'English VTT',
                    Index: 2,
                    Type: 'Subtitle'
                },
                {
                    Codec: 'ass',
                    DeliveryMethod: 'External',
                    DeliveryUrl: '/subs/jp.ass',
                    DisplayTitle: 'Japanese ASS',
                    Index: 6,
                    Type: 'Subtitle'
                },
                {
                    Codec: 'subrip',
                    DeliveryMethod: 'Encode',
                    DisplayTitle: 'Burned Sub',
                    Index: 7,
                    Type: 'Subtitle'
                }
            ],
            Protocol: 'Http',
            SupportsDirectPlay: true
        };
        let state = playingState(MOVIE_A, clientSubSource, 'ps-p15');

        state = reduceReceiver(
            state,
            {
                currentMediaTimeSec: 10,
                index: 6,
                type: 'SetSubtitleStreamIndexRequested'
            },
            1_000
        ).state;
        state = reduceReceiver(
            state,
            { offsetMs: 750, type: 'SetSubtitleOffsetRequested' },
            1_100
        ).state;

        expect(state.subtitleOffsetMs).toBe(750);

        // Re-selecting the SAME subtitle index preserves subtitleOffsetMs
        const sameTrack = reduceReceiver(
            state,
            {
                currentMediaTimeSec: 12,
                index: 6,
                type: 'SetSubtitleStreamIndexRequested'
            },
            1_200
        );

        expect(sameTrack.state.subtitleOffsetMs).toBe(750);
        expect(
            sameTrack.effects.some(
                (e) =>
                    e.type === 'ReportProgress' &&
                    e.params.SubtitleStreamIndex === 6
            )
        ).toBe(true);

        // Switching to a DIFFERENT subtitle index resets subtitleOffsetMs to 0
        const differentTrack = reduceReceiver(
            sameTrack.state,
            {
                currentMediaTimeSec: 14,
                index: 2,
                type: 'SetSubtitleStreamIndexRequested'
            },
            1_300
        );

        expect(differentTrack.state.subtitleOffsetMs).toBe(0);
        expect(
            differentTrack.effects.some(
                (e) =>
                    e.type === 'ReportProgress' &&
                    e.params.SubtitleStreamIndex === 2
            )
        ).toBe(true);

        // Reload-stream subtitle switch to a DIFFERENT index also resets subtitleOffsetMs
        const withOffsetAgain = reduceReceiver(
            differentTrack.state,
            { offsetMs: -500, type: 'SetSubtitleOffsetRequested' },
            1_400
        ).state;
        const reloadDifferent = reduceReceiver(
            withOffsetAgain,
            {
                currentMediaTimeSec: 16,
                index: 7,
                type: 'SetSubtitleStreamIndexRequested'
            },
            1_500
        );

        expect(reloadDifferent.state.subtitleOffsetMs).toBe(0);

        // Reload-stream targeting the SAME burned index preserves subtitleOffsetMs
        const burnedSameState: ReceiverState = {
            ...withOffsetAgain,
            session: {
                ...withOffsetAgain.session,
                subtitleStreamIndex: 7
            }
        };
        const reloadSame = reduceReceiver(
            burnedSameState,
            {
                currentMediaTimeSec: 18,
                index: 7,
                type: 'SetSubtitleStreamIndexRequested'
            },
            1_600
        );

        expect(reloadSame.state.subtitleOffsetMs).toBe(-500);
    });
});
