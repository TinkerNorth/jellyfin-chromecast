import { describe, expect, test } from 'vitest';
import type { MediaSourceInfo } from '../jellyfinTypes';
import { buildStreamInfo } from '../mediaSource';
import { buildMediaLoadSpec } from '../metadata';
import { reduceReceiver } from '../reducer';
import type { JellyfinAuthContext } from '../serverUrl';
import { createInitialState } from '../state';
import {
    AUTH,
    CANCEL_ERROR_TIMERS,
    CANCEL_PLAYBACK_TIMERS,
    DIRECT_SOURCE,
    MOVIE_A,
    MOVIE_B,
    playingState,
    TRANSCODE_SOURCE
} from './reducerTestHelpers';

describe('reduceReceiver FSM — session, auth, details & shutdown', () => {
    test('reports capabilities once per server/token pair and stores overrides', () => {
        const r1 = reduceReceiver(
            createInitialState(),
            {
                auth: AUTH,
                maxBitrate: 25_000_000,
                subtitleAppearance: { fontSize: 'large' },
                type: 'Authenticate'
            },
            1_000
        );

        expect(r1.effects).toStrictEqual([
            {
                serverKey: 'https://jellyfin.example|token-1',
                type: 'ReportCapabilities'
            },
            {
                type: 'FetchPreferences'
            },
            {
                feedSource: 'resume',
                type: 'FetchBrowseItems'
            },
            {
                auth: AUTH,
                type: 'ConnectWebSocket'
            }
        ]);
        expect(r1.state.maxBitrateOverride).toBe(25_000_000);
        expect(r1.state.subtitleAppearance).toStrictEqual({
            fontSize: 'large'
        });

        const r2 = reduceReceiver(
            r1.state,
            { auth: AUTH, type: 'Authenticate' },
            2_000
        );

        expect(r2.effects).toStrictEqual([]);
    });

    test('covers Identify, RepeatMode, Volume, PlayNext/Shuffle/InstantMix, Buffering, TimeUpdate, and END_OF_STREAM idle reset', () => {
        const idle = createInitialState();

        expect(
            reduceReceiver(
                idle,
                { currentMediaTimeSec: 0, type: 'IdentifyRequested' },
                100
            ).effects
        ).toStrictEqual([
            ...CANCEL_ERROR_TIMERS,
            { type: 'StartBackdropRotation' }
        ]);

        expect(
            reduceReceiver(
                idle,
                {
                    currentMediaTimeSec: 0,
                    level: 0.5,
                    muted: false,
                    type: 'SystemVolumeChanged'
                },
                100
            ).effects
        ).toStrictEqual([]);

        const authState = reduceReceiver(
            idle,
            { auth: AUTH, type: 'Authenticate' },
            200
        ).state;

        expect(
            reduceReceiver(
                authState,
                {
                    currentMediaTimeSec: 0,
                    level: 0.4,
                    muted: true,
                    type: 'SystemVolumeChanged'
                },
                250
            ).effects[0]?.type
        ).toBe('ReportProgress');

        expect(
            reduceReceiver(
                authState,
                {
                    mode: 'PlayNext',
                    options: { items: [MOVIE_A] },
                    type: 'PlayRequested'
                },
                300
            ).effects[0]?.type
        ).toBe('ResolvePlayItems');

        const shuf = reduceReceiver(
            authState,
            {
                item: MOVIE_A,
                options: { items: [MOVIE_A] },
                type: 'ShuffleRequested'
            },
            350
        );

        expect(shuf.state.phase).toBe('resolving');
        expect(shuf.effects.some((e) => e.type === 'ResolveShuffle')).toBe(
            true
        );

        const mix = reduceReceiver(
            authState,
            {
                item: MOVIE_A,
                options: { items: [MOVIE_A] },
                type: 'InstantMixRequested'
            },
            400
        );

        expect(mix.effects.some((e) => e.type === 'ResolveInstantMix')).toBe(
            true
        );

        const emptyResolved = reduceReceiver(
            mix.state,
            {
                generation: mix.state.loadGeneration,
                items: [],
                options: { items: [] },
                type: 'PlayItemsResolved'
            },
            450
        );

        expect(emptyResolved.state.phase).toBe('idle');

        const connFail = reduceReceiver(
            mix.state,
            {
                errorCode: 'ConnectionFailed',
                generation: mix.state.loadGeneration,
                isConnectionError: true,
                type: 'PlaybackResolutionFailed'
            },
            460
        );

        expect('errorBanner' in connFail.state).toBe(false);
        expect(connFail.state.recoveryError?.kind).toBe('network');
        expect(connFail.state.recoveryError?.retryAttempt).toBe(1);
        expect(connFail.effects).toStrictEqual([
            ...CANCEL_ERROR_TIMERS,
            ...CANCEL_PLAYBACK_TIMERS,
            { type: 'StopTranscoderPing' },
            { type: 'ClearClientSubtitle' },
            { type: 'ClearFontAttachments' },
            { type: 'ClearTrickplayCache' },
            {
                message: {
                    message:
                        'HTTPS connection to Jellyfin failed. Verify a publicly trusted certificate (not self-signed) and CORS.',
                    type: 'connectionerror'
                },
                type: 'BroadcastBus'
            },
            {
                delayMs: 3_000,
                timerId: 'network_retry',
                type: 'ScheduleOverlayTimer'
            }
        ]);

        let active = playingState(MOVIE_A, DIRECT_SOURCE, 'ps-solo', [MOVIE_A]);

        expect(
            reduceReceiver(active, { type: 'PlayerLoadComplete' }, 500).effects
        ).toStrictEqual([
            { appearance: null, trackIndex: null, type: 'ApplyTextTrack' }
        ]);

        const buf = reduceReceiver(active, { type: 'PlayerBuffering' }, 510);

        expect(buf.state.phase).toBe('buffering');

        const resumed = reduceReceiver(
            buf.state,
            { currentMediaTimeSec: 12, type: 'PlayerPlaying' },
            520
        );

        expect(resumed.effects[1]?.type).toBe('ReportProgress');

        const tu1 = reduceReceiver(
            resumed.state,
            { currentMediaTimeSec: 15, type: 'PlayerTimeUpdate' },
            6_000
        );

        expect(tu1.effects[0]?.type).toBe('ReportProgress');

        const tu2 = reduceReceiver(
            tu1.state,
            { currentMediaTimeSec: 15.2, type: 'PlayerTimeUpdate' },
            6_200
        );

        expect(tu2.effects).toStrictEqual([]);

        expect(
            reduceReceiver(
                tu2.state,
                { currentMediaTimeSec: 16, type: 'IdentifyRequested' },
                6_300
            ).effects[0]?.type
        ).toBe('ReportProgress');

        expect(
            reduceReceiver(
                tu2.state,
                {
                    currentMediaTimeSec: 16,
                    repeatMode: 'RepeatOne',
                    type: 'SetRepeatModeRequested'
                },
                6_400
            ).state.repeatMode
        ).toBe('RepeatOne');

        expect(
            reduceReceiver(tu2.state, { type: 'PauseRequested' }, 6_500).effects
        ).toStrictEqual([{ type: 'PlayerPause' }]);
        expect(
            reduceReceiver(tu2.state, { type: 'UnpauseRequested' }, 6_600)
                .effects
        ).toStrictEqual([{ type: 'PlayerPlay' }]);
        expect(
            reduceReceiver(tu2.state, { type: 'NextTrackRequested' }, 6_700)
                .effects
        ).toStrictEqual([]);
        expect(
            reduceReceiver(tu2.state, { type: 'PreviousTrackRequested' }, 6_800)
                .effects
        ).toStrictEqual([]);

        active = tu2.state;

        const eosIdle = reduceReceiver(
            active,
            {
                currentMediaTimeSec: 3600,
                endedReason: 'END_OF_STREAM',
                playSessionId: 'ps-solo',
                type: 'MediaFinished'
            },
            7_000
        );

        expect(eosIdle.state.phase).toBe('idle');
        expect(eosIdle.state.overlayIntent).toBe('waiting');
        expect(
            eosIdle.effects.some((e) => e.type === 'ClearTrickplayCache')
        ).toBe(true);
        expect(
            eosIdle.effects.some((e) => e.type === 'StartBackdropRotation')
        ).toBe(true);

        const stoppedWithNext = reduceReceiver(
            playingState(MOVIE_A, DIRECT_SOURCE, 'ps-q', [MOVIE_A, MOVIE_B]),
            {
                currentMediaTimeSec: 50,
                endedReason: 'STOPPED',
                playSessionId: 'ps-q',
                type: 'MediaFinished'
            },
            7_100
        );

        expect(stoppedWithNext.state.session.playNextItemBool).toBe(true);
        expect(
            stoppedWithNext.effects.some(
                (e) => e.type === 'ClearTrickplayCache'
            )
        ).toBe(true);

        const bd = reduceReceiver(
            eosIdle.state,
            {
                backdrop: {
                    imageUrl: 'https://jf.local/b.jpg',
                    label: 'Featured',
                    title: 'B'
                },
                type: 'WaitingBackdropLoaded'
            },
            7_200
        );

        expect(bd.state.waitingBackdrop.title).toBe('B');
    });

    test('handles ShutdownRequested across active transcode, paused DirectPlay, missing playSessionId, idle, and resolving states', () => {
        const progressiveSource: MediaSourceInfo = {
            Container: 'mkv',
            Id: 'src-prog',
            MediaStreams: [],
            RunTimeTicks: 36_000_000_000,
            SupportsDirectPlay: false,
            SupportsDirectStream: false,
            SupportsTranscoding: true,
            TranscodingContainer: 'mp4',
            TranscodingSubProtocol: 'http',
            TranscodingUrl: '/videos/movie-a/stream.mp4'
        };

        let activeState = reduceReceiver(
            createInitialState(),
            { auth: AUTH, type: 'Authenticate' },
            1_000
        ).state;

        activeState = reduceReceiver(
            activeState,
            { itemId: 'movie-a', type: 'DisplayContentRequested' },
            1_040
        ).state;
        activeState = reduceReceiver(
            activeState,
            {
                details: {
                    backdropUrl: 'https://jf/bd.jpg',
                    item: MOVIE_A,
                    logoUrl: null,
                    posterUrl: null
                },
                type: 'DetailsLoaded'
            },
            1_050
        ).state;
        activeState = reduceReceiver(
            activeState,
            {
                mode: 'PlayNow',
                options: {
                    items: [MOVIE_A, MOVIE_B],
                    startPositionTicks: 600_000_000
                },
                type: 'PlayRequested'
            },
            1_100
        ).state;
        activeState = reduceReceiver(
            activeState,
            {
                generation: activeState.loadGeneration,
                items: [MOVIE_A, MOVIE_B],
                options: {
                    items: [MOVIE_A, MOVIE_B],
                    startPositionTicks: 600_000_000
                },
                type: 'PlayItemsResolved'
            },
            1_200
        ).state;

        const progStream = buildStreamInfo(
            MOVIE_A,
            progressiveSource,
            600_000_000,
            AUTH.serverAddress,
            AUTH.accessToken
        );
        const progSpec = buildMediaLoadSpec(
            'ps-prog-shutdown',
            MOVIE_A,
            progStream,
            AUTH.serverAddress
        );

        activeState = reduceReceiver(
            activeState,
            {
                currentMediaTimeSec: 0,
                generation: activeState.loadGeneration,
                item: MOVIE_A,
                loadSpec: progSpec,
                mediaSource: progressiveSource,
                type: 'PlaybackReady'
            },
            1_300
        ).state;
        activeState = reduceReceiver(
            activeState,
            { currentMediaTimeSec: 0, type: 'PlayerPlaying' },
            1_400
        ).state;

        const preShutdownGen = activeState.loadGeneration;
        const activeWithSleep = reduceReceiver(
            activeState,
            { minutes: 30, mode: 'minutes', type: 'SleepTimerRequested' },
            1_500
        ).state;
        const activeShutdown = reduceReceiver(
            activeWithSleep,
            { currentMediaTimeSec: 25, type: 'ShutdownRequested' },
            2_000
        );

        expect(activeShutdown.state.phase).toBe('idle');
        expect(activeShutdown.state.overlayIntent).toBe('waiting');
        expect(activeShutdown.state.details).toBeNull();
        expect(activeShutdown.state.pendingItem).toBeNull();
        expect(activeShutdown.state.queue.items).toStrictEqual([]);
        expect(activeShutdown.state.session.itemId).toBeNull();
        expect(activeShutdown.state.sleepTimer).toBeNull();
        expect(activeShutdown.state.loadGeneration).toBe(preShutdownGen + 1);
        expect(activeShutdown.effects).toHaveLength(13);
        expect(activeShutdown.effects.slice(0, 5)).toStrictEqual([
            ...CANCEL_ERROR_TIMERS,
            { timerId: 'syncplay_resync', type: 'CancelOverlayTimer' },
            { type: 'CancelSleepTimer' }
        ]);
        expect(activeShutdown.effects[5]).toStrictEqual({
            type: 'StopBackdropRotation'
        });
        expect(activeShutdown.effects[6]).toStrictEqual({
            type: 'StopTranscoderPing'
        });
        expect(activeShutdown.effects[7]).toStrictEqual({
            type: 'ClearClientSubtitle'
        });
        expect(activeShutdown.effects[8]).toStrictEqual({
            type: 'ClearFontAttachments'
        });
        expect(activeShutdown.effects[9]).toStrictEqual({
            type: 'ClearTrickplayCache'
        });
        expect(activeShutdown.effects[10]).toStrictEqual({
            type: 'DisconnectWebSocket'
        });
        expect(activeShutdown.effects[11]).toMatchObject({
            keepalive: true,
            params: {
                IsPaused: false,
                ItemId: 'movie-a',
                PlaySessionId: 'ps-prog-shutdown',
                PositionTicks: 850_000_000
            },
            type: 'ReportStopped'
        });
        expect(activeShutdown.effects[12]).toStrictEqual({
            keepalive: true,
            playSessionId: 'ps-prog-shutdown',
            type: 'StopActiveEncodings'
        });

        const staleAfterShutdown = reduceReceiver(
            activeShutdown.state,
            {
                currentMediaTimeSec: 0,
                generation: preShutdownGen,
                item: MOVIE_B,
                loadSpec: progSpec,
                mediaSource: progressiveSource,
                type: 'PlaybackReady'
            },
            2_100
        );

        expect(staleAfterShutdown.state).toBe(activeShutdown.state);
        expect(staleAfterShutdown.effects).toStrictEqual([]);

        const pausedDirect = reduceReceiver(
            playingState(MOVIE_A, DIRECT_SOURCE, 'ps-dp-shut'),
            { currentMediaTimeSec: 40, type: 'PlayerPaused' },
            3_000
        ).state;
        const pausedShutdown = reduceReceiver(
            pausedDirect,
            { currentMediaTimeSec: 40, type: 'ShutdownRequested' },
            3_100
        );

        expect(pausedShutdown.effects[11]).toMatchObject({
            keepalive: true,
            params: { IsPaused: true, PositionTicks: 400_000_000 },
            type: 'ReportStopped'
        });
        expect(pausedShutdown.effects[12]).toStrictEqual({
            keepalive: true,
            playSessionId: 'ps-dp-shut',
            type: 'StopActiveEncodings'
        });

        const noSessionIdState = playingState(MOVIE_A, DIRECT_SOURCE, '');
        const noSessionIdShutdown = reduceReceiver(
            noSessionIdState,
            { currentMediaTimeSec: 10, type: 'ShutdownRequested' },
            3_200
        );

        expect(noSessionIdShutdown.effects.map((e) => e.type)).toStrictEqual([
            'CancelOverlayTimer',
            'CancelOverlayTimer',
            'CancelOverlayTimer',
            'CancelOverlayTimer',
            'CancelSleepTimer',
            'StopBackdropRotation',
            'StopTranscoderPing',
            'ClearClientSubtitle',
            'ClearFontAttachments',
            'ClearTrickplayCache',
            'DisconnectWebSocket',
            'ReportStopped'
        ]);

        const idleWithDetailsReq = reduceReceiver(
            createInitialState(),
            { itemId: 'movie-a', type: 'DisplayContentRequested' },
            3_950
        ).state;
        const idleWithDetails = reduceReceiver(
            idleWithDetailsReq,
            {
                details: {
                    backdropUrl: null,
                    item: MOVIE_A,
                    logoUrl: null,
                    posterUrl: null
                },
                type: 'DetailsLoaded'
            },
            4_000
        ).state;
        const idleShutdown = reduceReceiver(
            idleWithDetails,
            { currentMediaTimeSec: 0, type: 'ShutdownRequested' },
            4_100
        );

        expect(idleShutdown.state.phase).toBe('idle');
        expect(idleShutdown.state.overlayIntent).toBe('waiting');
        expect(idleShutdown.state.details).toBeNull();
        expect(idleShutdown.state.loadGeneration).toBe(
            idleWithDetails.loadGeneration + 1
        );
        expect(idleShutdown.effects).toStrictEqual([
            ...CANCEL_ERROR_TIMERS,
            { timerId: 'syncplay_resync', type: 'CancelOverlayTimer' },
            { type: 'CancelSleepTimer' },
            { type: 'StopBackdropRotation' },
            { type: 'StopTranscoderPing' },
            { type: 'ClearClientSubtitle' },
            { type: 'ClearFontAttachments' },
            { type: 'ClearTrickplayCache' },
            { type: 'DisconnectWebSocket' }
        ]);

        const resolving = reduceReceiver(
            createInitialState(),
            {
                mode: 'PlayNow',
                options: { items: [MOVIE_A] },
                type: 'PlayRequested'
            },
            4_200
        ).state;
        const resolvingShutdown = reduceReceiver(
            resolving,
            { currentMediaTimeSec: 0, type: 'ShutdownRequested' },
            4_300
        );

        expect(resolvingShutdown.state.phase).toBe('idle');
        expect(resolvingShutdown.state.pendingItem).toBeNull();
        expect(resolvingShutdown.state.loadGeneration).toBe(
            resolving.loadGeneration + 1
        );
        expect(resolvingShutdown.effects).toStrictEqual([
            ...CANCEL_ERROR_TIMERS,
            { timerId: 'syncplay_resync', type: 'CancelOverlayTimer' },
            { type: 'CancelSleepTimer' },
            { type: 'StopBackdropRotation' },
            { type: 'StopTranscoderPing' },
            { type: 'ClearClientSubtitle' },
            { type: 'ClearFontAttachments' },
            { type: 'ClearTrickplayCache' },
            { type: 'DisconnectWebSocket' }
        ]);
    });

    test('handles ClockTick, PreferencesLoaded, UpdatePreferencesRequested, TelemetryUpdated, and statsVisible sync', () => {
        const s0 = createInitialState();
        const clocked = reduceReceiver(
            s0,
            { formattedTime: '14:30', type: 'ClockTick' },
            1_000
        );

        expect(clocked.state.ambientClock).toBe('14:30');
        expect(clocked.effects).toStrictEqual([]);

        const prefsEnabledStats = reduceReceiver(
            clocked.state,
            {
                preferences: {
                    ...s0.preferences,
                    ambientClock24h: true,
                    showStatsOverlay: true
                },
                type: 'PreferencesLoaded'
            },
            1_100
        );

        expect(prefsEnabledStats.state.preferences.ambientClock24h).toBe(true);
        expect(prefsEnabledStats.state.statsVisible).toBe(true);

        const manualToggleOff = reduceReceiver(
            prefsEnabledStats.state,
            { type: 'ToggleStatsRequested' },
            1_200
        );

        expect(manualToggleOff.state.statsVisible).toBe(false);

        const prefsSameStatsFlag = reduceReceiver(
            manualToggleOff.state,
            {
                preferences: {
                    ...manualToggleOff.state.preferences,
                    autoSkipIntro: false
                },
                type: 'PreferencesLoaded'
            },
            1_300
        );

        expect(prefsSameStatsFlag.state.statsVisible).toBe(false);
        expect(prefsSameStatsFlag.state.preferences.autoSkipIntro).toBe(false);

        const patchedNoStatsChange = reduceReceiver(
            prefsSameStatsFlag.state,
            {
                patch: { autoSkipRecap: true, maxBitrateCap: 20_000_000 },
                type: 'UpdatePreferencesRequested'
            },
            1_400
        );

        expect(patchedNoStatsChange.state.statsVisible).toBe(false);
        expect(patchedNoStatsChange.state.preferences.autoSkipRecap).toBe(true);
        expect(patchedNoStatsChange.state.preferences.maxBitrateCap).toBe(
            20_000_000
        );
        expect(patchedNoStatsChange.effects).toStrictEqual([
            {
                message: {
                    preferences: patchedNoStatsChange.state.preferences,
                    type: 'preferenceschange'
                },
                type: 'BroadcastBus'
            }
        ]);

        const patchedStatsChange = reduceReceiver(
            patchedNoStatsChange.state,
            {
                patch: { showStatsOverlay: false },
                type: 'UpdatePreferencesRequested'
            },
            1_500
        );

        expect(patchedStatsChange.state.statsVisible).toBe(false);

        const patchedStatsOn = reduceReceiver(
            patchedStatsChange.state,
            {
                patch: { showStatsOverlay: true },
                type: 'UpdatePreferencesRequested'
            },
            1_600
        );

        expect(patchedStatsOn.state.statsVisible).toBe(true);

        const authed = reduceReceiver(
            patchedStatsOn.state,
            { auth: AUTH, type: 'Authenticate' },
            1_610
        ).state;
        const prefsUiOnly = reduceReceiver(
            authed,
            {
                preferences: {
                    ...authed.preferences,
                    showCodecBadges: false
                },
                type: 'PreferencesLoaded'
            },
            1_620
        );

        expect(prefsUiOnly.effects).toStrictEqual([
            {
                profile: 'balanced',
                type: 'ApplyBufferProfile'
            },
            {
                feedSource: 'resume',
                type: 'FetchBrowseItems'
            }
        ]);

        const prefsBitrateChanged = reduceReceiver(
            prefsUiOnly.state,
            {
                preferences: {
                    ...prefsUiOnly.state.preferences,
                    maxBitrateCap: 15_000_000
                },
                type: 'PreferencesLoaded'
            },
            1_630
        );

        expect(prefsBitrateChanged.effects).toStrictEqual([
            {
                profile: 'balanced',
                type: 'ApplyBufferProfile'
            },
            {
                serverKey: `${AUTH.serverAddress}|${AUTH.accessToken}`,
                type: 'ReportCapabilities'
            },
            {
                feedSource: 'resume',
                type: 'FetchBrowseItems'
            }
        ]);

        const patchHdrChanged = reduceReceiver(
            prefsBitrateChanged.state,
            {
                patch: { enableHdr: false },
                type: 'UpdatePreferencesRequested'
            },
            1_640
        );

        expect(patchHdrChanged.effects).toStrictEqual([
            {
                message: {
                    preferences: patchHdrChanged.state.preferences,
                    type: 'preferenceschange'
                },
                type: 'BroadcastBus'
            },
            {
                serverKey: `${AUTH.serverAddress}|${AUTH.accessToken}`,
                type: 'ReportCapabilities'
            }
        ]);

        const patchSurroundChanged = reduceReceiver(
            patchHdrChanged.state,
            {
                patch: { enableSurroundSound: false },
                type: 'UpdatePreferencesRequested'
            },
            1_650
        );

        expect(
            patchSurroundChanged.effects.some(
                (e) => e.type === 'ReportCapabilities'
            )
        ).toBe(true);

        const patchClientSubsChanged = reduceReceiver(
            patchSurroundChanged.state,
            {
                patch: { enableClientSubtitles: false },
                type: 'UpdatePreferencesRequested'
            },
            1_660
        );

        expect(
            patchClientSubsChanged.effects.some(
                (e) => e.type === 'ReportCapabilities'
            )
        ).toBe(true);

        const patchClockOnly = reduceReceiver(
            patchClientSubsChanged.state,
            {
                patch: { ambientClock24h: false },
                type: 'UpdatePreferencesRequested'
            },
            1_670
        );

        expect(
            patchClockOnly.effects.some((e) => e.type === 'ReportCapabilities')
        ).toBe(false);

        const telemetrySample = {
            decodedFrames: 1200,
            droppedFrames: 1,
            estimatedBandwidthBps: 50_000_000,
            height: 2160,
            stallsDetected: 0,
            streamBandwidthBps: 25_000_000,
            width: 3840
        };
        const withTelemetry = reduceReceiver(
            patchedStatsOn.state,
            { telemetry: telemetrySample, type: 'TelemetryUpdated' },
            1_700
        );

        expect(withTelemetry.state.telemetry).toStrictEqual(telemetrySample);
    });

    test('never emits duplicate CloseLiveStream after stop/failure/finish and tears down active sessions on ResumeSessionRequested', () => {
        const liveTranscodeSource: MediaSourceInfo = {
            ...TRANSCODE_SOURCE,
            Id: 'src-live-tx',
            IsInfiniteStream: true,
            LiveStreamId: 'live-tuner-1'
        };
        const liveDirectSource: MediaSourceInfo = {
            ...DIRECT_SOURCE,
            Id: 'src-live-dp',
            IsInfiniteStream: true,
            LiveStreamId: 'live-tuner-2'
        };

        const liveActive = playingState(
            MOVIE_A,
            liveTranscodeSource,
            'ps-ltx-1',
            [MOVIE_A, MOVIE_B]
        );
        const stoppedLive = reduceReceiver(
            liveActive,
            { fromNativeCaf: false, type: 'StopRequested' },
            1_000
        );

        expect(stoppedLive.state.session.liveStreamId).toBeNull();
        expect(
            stoppedLive.effects.filter((e) => e.type === 'CloseLiveStream')
        ).toStrictEqual([
            { liveStreamId: 'live-tuner-1', type: 'CloseLiveStream' }
        ]);

        const finishedAfterStop = reduceReceiver(
            stoppedLive.state,
            {
                currentMediaTimeSec: 10,
                endedReason: 'STOPPED',
                playSessionId: 'ps-ltx-1',
                type: 'MediaFinished'
            },
            1_050
        );

        expect(
            finishedAfterStop.effects.some((e) => e.type === 'CloseLiveStream')
        ).toBe(false);

        const shutdownAfterStop = reduceReceiver(
            finishedAfterStop.state,
            { currentMediaTimeSec: 10, type: 'ShutdownRequested' },
            1_100
        );

        expect(
            shutdownAfterStop.effects.some((e) => e.type === 'CloseLiveStream')
        ).toBe(false);

        const resolvingLive = reduceReceiver(
            liveActive,
            {
                currentMediaTimeSec: 12,
                index: 1,
                type: 'SetAudioStreamIndexRequested'
            },
            1_200
        ).state;
        const resolutionFailed = reduceReceiver(
            resolvingLive,
            {
                errorCode: 'NoCompatibleStream',
                generation: resolvingLive.loadGeneration,
                isConnectionError: false,
                type: 'PlaybackResolutionFailed'
            },
            1_250
        );

        expect(resolutionFailed.state.session.liveStreamId).toBeNull();
        expect(
            resolutionFailed.effects.filter((e) => e.type === 'CloseLiveStream')
        ).toHaveLength(1);
        expect(
            reduceReceiver(
                resolutionFailed.state,
                { currentMediaTimeSec: 12, type: 'ShutdownRequested' },
                1_300
            ).effects.some((e) => e.type === 'CloseLiveStream')
        ).toBe(false);

        const exhaustedLive = reduceReceiver(
            liveActive,
            {
                currentMediaTimeSec: 15,
                detailedErrorCode: '905',
                recoverable: false,
                type: 'PlayerError'
            },
            1_400
        );

        expect(exhaustedLive.state.phase).toBe('idle');
        expect(exhaustedLive.state.session.liveStreamId).toBeNull();
        expect(
            exhaustedLive.effects.filter((e) => e.type === 'CloseLiveStream')
        ).toHaveLength(1);
        expect(
            reduceReceiver(
                exhaustedLive.state,
                { currentMediaTimeSec: 15, type: 'ShutdownRequested' },
                1_450
            ).effects.some((e) => e.type === 'CloseLiveStream')
        ).toBe(false);

        const finishedLiveWithNext = reduceReceiver(
            liveActive,
            {
                currentMediaTimeSec: 20,
                endedReason: 'STOPPED',
                playSessionId: 'ps-ltx-1',
                type: 'MediaFinished'
            },
            1_500
        );

        expect(finishedLiveWithNext.state.session.liveStreamId).toBeNull();
        expect(
            finishedLiveWithNext.effects.filter(
                (e) => e.type === 'CloseLiveStream'
            )
        ).toHaveLength(1);
        expect(
            reduceReceiver(
                finishedLiveWithNext.state,
                { currentMediaTimeSec: 20, type: 'ShutdownRequested' },
                1_550
            ).effects.some((e) => e.type === 'CloseLiveStream')
        ).toBe(false);

        const resumeToIdleFromLiveTx = reduceReceiver(
            liveActive,
            {
                transferState: {
                    auth: AUTH,
                    currentIndex: 0,
                    playbackRate: 1,
                    preferences: createInitialState().preferences,
                    queueItems: [],
                    repeatMode: 'RepeatNone',
                    startPositionTicks: 0
                },
                type: 'ResumeSessionRequested'
            },
            2_000
        );

        expect(resumeToIdleFromLiveTx.state.phase).toBe('idle');
        expect(resumeToIdleFromLiveTx.state.session.itemId).toBeNull();
        expect(resumeToIdleFromLiveTx.effects).toHaveLength(14);
        expect(resumeToIdleFromLiveTx.effects.slice(0, 3)).toStrictEqual([
            ...CANCEL_ERROR_TIMERS
        ]);
        expect(resumeToIdleFromLiveTx.effects[3]).toMatchObject({
            params: {
                ItemId: 'movie-a',
                PlaySessionId: 'ps-ltx-1'
            },
            type: 'ReportStopped'
        });
        expect(resumeToIdleFromLiveTx.effects.slice(4)).toStrictEqual([
            { type: 'StopTranscoderPing' },
            { type: 'ClearClientSubtitle' },
            { type: 'ClearFontAttachments' },
            { type: 'ClearTrickplayCache' },
            { playSessionId: 'ps-ltx-1', type: 'StopActiveEncodings' },
            { liveStreamId: 'live-tuner-1', type: 'CloseLiveStream' },
            { profile: 'balanced', type: 'ApplyBufferProfile' },
            { auth: AUTH, type: 'ConnectWebSocket' },
            {
                serverKey: 'https://jellyfin.example|token-1',
                type: 'ReportCapabilities'
            },
            { currentIndex: -1, items: [], type: 'SyncCastQueue' }
        ]);

        const resumeToItemFromLiveTx = reduceReceiver(
            liveActive,
            {
                transferState: {
                    auth: AUTH,
                    currentIndex: 0,
                    playbackRate: 1,
                    preferences: createInitialState().preferences,
                    queueItems: [MOVIE_B],
                    repeatMode: 'RepeatNone',
                    startPositionTicks: 500_000_000
                },
                type: 'ResumeSessionRequested'
            },
            2_100
        );

        expect(resumeToItemFromLiveTx.state.phase).toBe('resolving');
        expect(resumeToItemFromLiveTx.state.session.itemId).toBeNull();
        expect(resumeToItemFromLiveTx.effects.slice(0, 3)).toStrictEqual([
            ...CANCEL_ERROR_TIMERS
        ]);
        expect(resumeToItemFromLiveTx.effects[3]).toMatchObject({
            params: {
                ItemId: 'movie-a',
                PlaySessionId: 'ps-ltx-1'
            },
            type: 'ReportStopped'
        });
        expect(resumeToItemFromLiveTx.effects.slice(4, 11)).toStrictEqual([
            { type: 'StopTranscoderPing' },
            { type: 'ClearClientSubtitle' },
            { type: 'ClearFontAttachments' },
            { type: 'ClearTrickplayCache' },
            { playSessionId: 'ps-ltx-1', type: 'StopActiveEncodings' },
            { liveStreamId: 'live-tuner-1', type: 'CloseLiveStream' },
            { profile: 'balanced', type: 'ApplyBufferProfile' }
        ]);

        const resumedItemReady = reduceReceiver(
            resumeToItemFromLiveTx.state,
            {
                currentMediaTimeSec: 0,
                generation: resumeToItemFromLiveTx.state.loadGeneration,
                item: MOVIE_B,
                loadSpec: buildMediaLoadSpec(
                    'ps-resumed-b',
                    MOVIE_B,
                    buildStreamInfo(
                        MOVIE_B,
                        DIRECT_SOURCE,
                        500_000_000,
                        AUTH.serverAddress,
                        AUTH.accessToken
                    ),
                    AUTH.serverAddress
                ),
                mediaSource: DIRECT_SOURCE,
                type: 'PlaybackReady'
            },
            2_150
        );

        expect(
            resumedItemReady.effects.some(
                (e) =>
                    e.type === 'CloseLiveStream' ||
                    e.type === 'StopActiveEncodings'
            )
        ).toBe(false);

        const directActive = playingState(
            MOVIE_A,
            liveDirectSource,
            'ps-ldp-1'
        );
        const resumeFromDirectNoTx = reduceReceiver(
            {
                ...directActive,
                session: {
                    ...directActive.session,
                    liveStreamId: null
                }
            },
            {
                transferState: {
                    auth: AUTH,
                    currentIndex: 0,
                    playbackRate: 1,
                    preferences: createInitialState().preferences,
                    queueItems: [],
                    repeatMode: 'RepeatNone',
                    startPositionTicks: 0
                },
                type: 'ResumeSessionRequested'
            },
            2_200
        );

        expect(resumeFromDirectNoTx.effects).toHaveLength(12);
        expect(resumeFromDirectNoTx.effects.slice(0, 3)).toStrictEqual([
            ...CANCEL_ERROR_TIMERS
        ]);
        expect(resumeFromDirectNoTx.effects[3]).toMatchObject({
            params: {
                ItemId: 'movie-a',
                PlaySessionId: 'ps-ldp-1'
            },
            type: 'ReportStopped'
        });
        expect(resumeFromDirectNoTx.effects.slice(4)).toStrictEqual([
            { type: 'StopTranscoderPing' },
            { type: 'ClearClientSubtitle' },
            { type: 'ClearFontAttachments' },
            { type: 'ClearTrickplayCache' },
            { profile: 'balanced', type: 'ApplyBufferProfile' },
            { auth: AUTH, type: 'ConnectWebSocket' },
            {
                serverKey: 'https://jellyfin.example|token-1',
                type: 'ReportCapabilities'
            },
            { currentIndex: -1, items: [], type: 'SyncCastQueue' }
        ]);
    });

    test('handles BootStageChanged, DisplayContent skeleton & DetailsLoadFailed, auth error clearing, Identify cleanup, and Shutdown fade', () => {
        const boot0 = createInitialState('starting');
        const bootCheck = reduceReceiver(
            boot0,
            { stage: 'checking_tv', type: 'BootStageChanged' },
            100
        );

        expect(bootCheck.state.bootStage).toBe('checking_tv');
        expect(bootCheck.effects).toStrictEqual([]);

        const bootReadyUnauth = reduceReceiver(
            bootCheck.state,
            { stage: 'ready', type: 'BootStageChanged' },
            200
        );

        expect(bootReadyUnauth.state.bootStage).toBe('ready');
        expect(bootReadyUnauth.effects).toStrictEqual([]);

        const authedBooting = reduceReceiver(
            bootCheck.state,
            { auth: AUTH, type: 'Authenticate' },
            250
        ).state;
        const bootReadyAuthed = reduceReceiver(
            authedBooting,
            { stage: 'ready', type: 'BootStageChanged' },
            300
        );

        expect(bootReadyAuthed.state.bootStage).toBe('ready');
        expect(bootReadyAuthed.effects).toStrictEqual([
            { type: 'StartBackdropRotation' }
        ]);

        const bootReadyFanartOff = reduceReceiver(
            {
                ...authedBooting,
                preferences: {
                    ...authedBooting.preferences,
                    showAmbientFanart: false
                }
            },
            { stage: 'ready', type: 'BootStageChanged' },
            310
        );

        expect(bootReadyFanartOff.effects).toStrictEqual([]);

        const bootReadyWhilePlaying = reduceReceiver(
            {
                ...playingState(MOVIE_A, DIRECT_SOURCE, 'ps-boot'),
                bootStage: 'contacting_jellyfin'
            },
            { stage: 'ready', type: 'BootStageChanged' },
            320
        );

        expect(bootReadyWhilePlaying.effects).toStrictEqual([]);

        const authFailPlay = reduceReceiver(
            bootReadyAuthed.state,
            {
                mode: 'PlayNow',
                options: { items: [MOVIE_A] },
                type: 'PlayRequested'
            },
            400
        ).state;
        const authFailed = reduceReceiver(
            authFailPlay,
            {
                errorCode: 'Unauthorized',
                generation: authFailPlay.loadGeneration,
                httpStatus: 401,
                isConnectionError: false,
                type: 'PlaybackResolutionFailed'
            },
            410
        );

        expect(authFailed.state.recoveryError?.kind).toBe('auth');

        const reauthedSameKey = reduceReceiver(
            authFailed.state,
            { auth: AUTH, type: 'Authenticate' },
            420
        );

        expect(reauthedSameKey.state.recoveryError).toBeNull();
        expect(reauthedSameKey.effects).toStrictEqual([...CANCEL_ERROR_TIMERS]);

        const reauthedNewKey = reduceReceiver(
            authFailed.state,
            {
                auth: { ...AUTH, accessToken: 'token-fresh' },
                type: 'Authenticate'
            },
            430
        );

        expect(reauthedNewKey.state.recoveryError).toBeNull();
        expect(reauthedNewKey.effects).toContainEqual({
            timerId: 'error_return',
            type: 'CancelOverlayTimer'
        });
        expect(reauthedNewKey.effects).toContainEqual({
            auth: { ...AUTH, accessToken: 'token-fresh' },
            type: 'ConnectWebSocket'
        });

        const detailsReqFromErr = reduceReceiver(
            authFailed.state,
            { itemId: 'movie-a', type: 'DisplayContentRequested' },
            500
        );

        expect(detailsReqFromErr.state.detailsLoadingItemId).toBe('movie-a');
        expect(detailsReqFromErr.state.overlayIntent).toBe('details');
        expect(detailsReqFromErr.state.recoveryError).toBeNull();

        const wrongDetailsFail = reduceReceiver(
            detailsReqFromErr.state,
            { itemId: 'other-id', type: 'DetailsLoadFailed' },
            510
        );

        expect(wrongDetailsFail.state).toBe(detailsReqFromErr.state);

        const skeletonFail = reduceReceiver(
            detailsReqFromErr.state,
            { itemId: 'movie-a', type: 'DetailsLoadFailed' },
            520
        );

        expect(skeletonFail.state.detailsLoadingItemId).toBeNull();
        expect(skeletonFail.state.overlayIntent).toBe('waiting');

        const detailsLoaded = reduceReceiver(
            detailsReqFromErr.state,
            {
                details: {
                    backdropUrl: null,
                    item: MOVIE_A,
                    logoUrl: null,
                    posterUrl: null
                },
                type: 'DetailsLoaded'
            },
            530
        );

        expect(detailsLoaded.state.detailsLoadingItemId).toBeNull();

        const secondDetailsReq = reduceReceiver(
            detailsLoaded.state,
            { itemId: 'movie-b', type: 'DisplayContentRequested' },
            540
        );
        const secondDetailsFail = reduceReceiver(
            secondDetailsReq.state,
            { itemId: 'movie-b', type: 'DetailsLoadFailed' },
            550
        );

        expect(secondDetailsFail.state.detailsLoadingItemId).toBeNull();
        expect(secondDetailsFail.state.overlayIntent).toBe('details');

        const identifyClearsErr = reduceReceiver(
            authFailed.state,
            { currentMediaTimeSec: 0, type: 'IdentifyRequested' },
            600
        );

        expect(identifyClearsErr.state.recoveryError).toBeNull();
        expect(identifyClearsErr.state.overlayIntent).toBe('waiting');
        expect(identifyClearsErr.effects).toStrictEqual([
            ...CANCEL_ERROR_TIMERS,
            { type: 'StartBackdropRotation' }
        ]);

        const shutDown = reduceReceiver(
            secondDetailsReq.state,
            { currentMediaTimeSec: 0, type: 'ShutdownRequested' },
            700
        );

        expect(shutDown.state.isShuttingDown).toBe(true);
        expect(shutDown.state.detailsLoadingItemId).toBeNull();
        expect(shutDown.state.syncPlay.groupId).toBeNull();
    });

    test('handles SenderConnected, SenderDisconnected, WebSocketStatusChanged, and active SystemVolumeChanged OSD toasts', () => {
        const active = playingState(MOVIE_A, DIRECT_SOURCE, 'ps-conn');

        const connected = reduceReceiver(
            active,
            { senderCount: 2, type: 'SenderConnected' },
            1_000
        );

        expect(connected.state.connectedSenderCount).toBe(2);

        const clampedNeg = reduceReceiver(
            connected.state,
            { senderCount: -3, type: 'SenderConnected' },
            1_050
        );

        expect(clampedNeg.state.connectedSenderCount).toBe(0);

        const partialDisconnect = reduceReceiver(
            connected.state,
            { senderCount: 1, type: 'SenderDisconnected' },
            1_100
        );

        expect(partialDisconnect.state.connectedSenderCount).toBe(1);
        expect(partialDisconnect.state.osdToast).toBeNull();
        expect(partialDisconnect.effects).toStrictEqual([]);

        const lastDisconnectPlaying = reduceReceiver(
            partialDisconnect.state,
            { senderCount: 0, type: 'SenderDisconnected' },
            1_200
        );

        expect(lastDisconnectPlaying.state.connectedSenderCount).toBe(0);
        expect(lastDisconnectPlaying.state.osdToast).toStrictEqual({
            accent: 'frost',
            expiresAtMs: 4_200,
            kind: 'disconnect',
            label: 'Controller disconnected · Playback continues'
        });
        expect(lastDisconnectPlaying.effects).toStrictEqual([
            { delayMs: 3_000, timerId: 'osd', type: 'ScheduleOverlayTimer' }
        ]);

        const pausedState = reduceReceiver(
            active,
            { currentMediaTimeSec: 5, type: 'PlayerPaused' },
            1_250
        ).state;
        const disconnectPaused = reduceReceiver(
            pausedState,
            { senderCount: 0, type: 'SenderDisconnected' },
            1_300
        );

        expect(disconnectPaused.state.osdToast?.kind).toBe('disconnect');

        const bufferingState = reduceReceiver(
            active,
            { type: 'PlayerBuffering' },
            1_350
        ).state;
        const disconnectBuffering = reduceReceiver(
            bufferingState,
            { senderCount: 0, type: 'SenderDisconnected' },
            1_400
        );

        expect(disconnectBuffering.state.osdToast?.kind).toBe('disconnect');

        const disconnectIdle = reduceReceiver(
            createInitialState(),
            { senderCount: 0, type: 'SenderDisconnected' },
            1_450
        );

        expect(disconnectIdle.state.osdToast).toBeNull();
        expect(disconnectIdle.effects).toStrictEqual([]);

        const wsReconnecting = reduceReceiver(
            active,
            {
                attempt: 3,
                status: 'reconnecting',
                type: 'WebSocketStatusChanged'
            },
            1_500
        );

        expect(wsReconnecting.state.wsStatus).toBe('reconnecting');
        expect(wsReconnecting.state.wsReconnectAttempt).toBe(3);

        const wsConnected = reduceReceiver(
            wsReconnecting.state,
            {
                attempt: -1,
                status: 'connected',
                type: 'WebSocketStatusChanged'
            },
            1_550
        );

        expect(wsConnected.state.wsStatus).toBe('connected');
        expect(wsConnected.state.wsReconnectAttempt).toBe(0);

        const volUnchanged = reduceReceiver(
            active,
            {
                currentMediaTimeSec: 10,
                level: 1,
                muted: false,
                type: 'SystemVolumeChanged'
            },
            1_600
        );

        expect(volUnchanged.state.osdToast).toBeNull();
        expect(volUnchanged.effects).toHaveLength(1);
        expect(volUnchanged.effects[0]?.type).toBe('ReportProgress');

        const volChanged = reduceReceiver(
            active,
            {
                currentMediaTimeSec: 10,
                level: 0.75,
                muted: false,
                type: 'SystemVolumeChanged'
            },
            1_650
        );

        expect(volChanged.state.osdToast).toStrictEqual({
            accent: 'frost',
            expiresAtMs: 4_150,
            kind: 'volume',
            label: 'Volume 75%'
        });
        expect(volChanged.effects).toContainEqual({
            delayMs: 2_500,
            timerId: 'osd',
            type: 'ScheduleOverlayTimer'
        });

        const volMutedUnauth = reduceReceiver(
            { ...volChanged.state, auth: null },
            {
                currentMediaTimeSec: 10,
                level: 0.75,
                muted: true,
                type: 'SystemVolumeChanged'
            },
            1_700
        );

        expect(volMutedUnauth.state.osdToast?.label).toBe('Muted');
        expect(volMutedUnauth.effects).toStrictEqual([
            { delayMs: 2_500, timerId: 'osd', type: 'ScheduleOverlayTimer' }
        ]);
    });

    test('P0 #4: preserves state.auth object identity on repeated value-equal Authenticate events and updates on value change', () => {
        const firstAuth = reduceReceiver(
            createInitialState(),
            { auth: AUTH, type: 'Authenticate' },
            100
        ).state;
        const clonedAuth: JellyfinAuthContext = { ...AUTH };
        const repeatedAuth = reduceReceiver(
            firstAuth,
            { auth: clonedAuth, type: 'Authenticate' },
            200
        );

        expect(repeatedAuth.state.auth).toBe(firstAuth.auth);
        expect(repeatedAuth.effects).toStrictEqual([]);

        const renamedAuth: JellyfinAuthContext = {
            ...AUTH,
            deviceName: 'Bedroom TV'
        };
        const changedAuth = reduceReceiver(
            firstAuth,
            { auth: renamedAuth, type: 'Authenticate' },
            300
        );

        expect(changedAuth.state.auth).toBe(renamedAuth);
    });
});
