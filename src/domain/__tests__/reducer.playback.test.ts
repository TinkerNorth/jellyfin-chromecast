import { describe, expect, test } from 'vitest';
import type { JellyfinItem, MediaSourceInfo } from '../jellyfinTypes';
import { buildStreamInfo } from '../mediaSource';
import { buildMediaLoadSpec } from '../metadata';
import { reduceReceiver } from '../reducer';
import { createInitialState } from '../state';
import {
    AUTH,
    CANCEL_ERROR_TIMERS,
    CANCEL_PLAYBACK_TIMERS,
    completeReload,
    DIRECT_SOURCE,
    MOVIE_A,
    MOVIE_B,
    playingState,
    TRANSCODE_SOURCE
} from './reducerTestHelpers';

describe('reduceReceiver FSM — playback lifecycle & stream switching', () => {
    test('switches directly from Movie A transcode to Movie B, reporting exact stop time and stopping encoding', () => {
        const activeA = playingState(MOVIE_A, TRANSCODE_SOURCE, 'ps-a', [
            MOVIE_A
        ]);
        const playB = reduceReceiver(
            activeA,
            {
                mode: 'PlayNow',
                options: { items: [MOVIE_B] },
                type: 'PlayRequested'
            },
            5_000
        );

        expect(playB.state.phase).toBe('resolving');
        expect(playB.state.loadGeneration).toBe(activeA.loadGeneration + 1);
        expect(playB.effects.some((e) => e.type === 'PlayerStop')).toBe(false);

        const resolvedB = reduceReceiver(
            playB.state,
            {
                generation: playB.state.loadGeneration,
                items: [MOVIE_B],
                options: { items: [MOVIE_B] },
                type: 'PlayItemsResolved'
            },
            5_100
        );

        const streamB = buildStreamInfo(
            MOVIE_B,
            DIRECT_SOURCE,
            0,
            AUTH.serverAddress,
            AUTH.accessToken
        );
        const readyB = reduceReceiver(
            resolvedB.state,
            {
                currentMediaTimeSec: 120,
                generation: playB.state.loadGeneration,
                item: MOVIE_B,
                loadSpec: buildMediaLoadSpec(
                    'ps-b',
                    MOVIE_B,
                    streamB,
                    AUTH.serverAddress
                ),
                mediaSource: DIRECT_SOURCE,
                type: 'PlaybackReady'
            },
            5_200
        );

        expect(readyB.state.phase).toBe('loading');
        expect(
            readyB.effects.find((e) => e.type === 'ReportStopped')
        ).toMatchObject({
            params: { ItemId: 'movie-a', PositionTicks: 1_200_000_000 }
        });
        expect(
            readyB.effects.find((e) => e.type === 'StopActiveEncodings')
        ).toStrictEqual({
            playSessionId: 'ps-a',
            type: 'StopActiveEncodings'
        });

        const staleInterrupted = reduceReceiver(
            readyB.state,
            {
                currentMediaTimeSec: 120,
                endedReason: 'INTERRUPTED',
                playSessionId: 'ps-a',
                type: 'MediaFinished'
            },
            5_250
        );

        expect(staleInterrupted.state.phase).toBe('loading');
        expect(staleInterrupted.effects).toStrictEqual([]);
    });

    test('discards stale PlayItemsResolved and PlaybackReady from superseded generations', () => {
        const s0 = createInitialState();
        const r1 = reduceReceiver(
            s0,
            {
                mode: 'PlayNow',
                options: { items: [MOVIE_A] },
                type: 'PlayRequested'
            },
            1_000
        );
        const r2 = reduceReceiver(
            r1.state,
            {
                mode: 'PlayNow',
                options: { items: [MOVIE_B] },
                type: 'PlayRequested'
            },
            1_100
        );

        const staleItems = reduceReceiver(
            r2.state,
            {
                generation: r1.state.loadGeneration,
                items: [MOVIE_A],
                options: { items: [MOVIE_A] },
                type: 'PlayItemsResolved'
            },
            1_200
        );

        expect(staleItems.effects).toStrictEqual([]);
        expect(staleItems.state).toBe(r2.state);

        const staleFail = reduceReceiver(
            r2.state,
            {
                errorCode: 'NoCompatibleStream',
                generation: r1.state.loadGeneration,
                isConnectionError: false,
                type: 'PlaybackResolutionFailed'
            },
            1_250
        );

        expect(staleFail.effects).toStrictEqual([]);
    });

    test('handles subtitles, audio switch, seeking, queue navigation, END_OF_STREAM, stop, details, and diagnostics', () => {
        let state = playingState(MOVIE_A, DIRECT_SOURCE, 'ps-1', [
            MOVIE_A,
            MOVIE_B
        ]);

        const subOn = reduceReceiver(
            state,
            {
                currentMediaTimeSec: 20,
                index: 2,
                type: 'SetSubtitleStreamIndexRequested'
            },
            3_000
        );

        expect(subOn.state.session.subtitleStreamIndex).toBe(2);
        expect(subOn.state.osdToast?.kind).toBe('subtitle');
        expect(subOn.state.osdToast?.label).toBe('English');
        expect(subOn.effects).toHaveLength(5);
        expect(subOn.effects.slice(0, 3)).toStrictEqual([
            { appearance: null, trackIndex: 2, type: 'ApplyTextTrack' },
            { type: 'ClearClientSubtitle' },
            { type: 'ClearFontAttachments' }
        ]);
        expect(subOn.effects[3]).toMatchObject({
            broadcastType: 'playbackprogress',
            params: {
                PositionTicks: 200_000_000,
                SubtitleStreamIndex: 2
            },
            reportToServer: true,
            type: 'ReportProgress'
        });
        expect(subOn.effects[4]).toStrictEqual({
            delayMs: 2_500,
            timerId: 'osd',
            type: 'ScheduleOverlayTimer'
        });

        const subOff = reduceReceiver(
            subOn.state,
            {
                currentMediaTimeSec: 21,
                index: -1,
                type: 'SetSubtitleStreamIndexRequested'
            },
            3_100
        );

        expect(subOff.state.session.subtitleStreamIndex).toBe(-1);
        expect(subOff.state.osdToast?.label).toBe('Subtitles Off');
        expect(subOff.effects).toHaveLength(5);
        expect(subOff.effects.slice(0, 3)).toStrictEqual([
            { appearance: null, trackIndex: null, type: 'ApplyTextTrack' },
            { type: 'ClearClientSubtitle' },
            { type: 'ClearFontAttachments' }
        ]);
        expect(subOff.effects[3]).toMatchObject({
            broadcastType: 'playbackprogress',
            params: {
                PositionTicks: 210_000_000,
                SubtitleStreamIndex: -1
            },
            reportToServer: true,
            type: 'ReportProgress'
        });
        expect(subOff.effects[4]).toStrictEqual({
            delayMs: 2_500,
            timerId: 'osd',
            type: 'ScheduleOverlayTimer'
        });

        const subBurn = reduceReceiver(
            subOff.state,
            {
                currentMediaTimeSec: 22,
                index: 3,
                type: 'SetSubtitleStreamIndexRequested'
            },
            3_200
        );

        expect(subBurn.state.phase).toBe('resolving');
        expect(subBurn.state.session.isChangingStream).toBe(true);

        const clientSeek = reduceReceiver(
            state,
            {
                currentMediaTimeSec: 20,
                positionTicks: 900_000_000,
                type: 'SeekRequested'
            },
            3_300
        );

        expect(
            clientSeek.effects.some(
                (e) => e.type === 'PlayerSeek' && e.positionSec === 90
            )
        ).toBe(true);

        const audioReload = reduceReceiver(
            state,
            {
                currentMediaTimeSec: 25,
                index: 4,
                type: 'SetAudioStreamIndexRequested'
            },
            3_400
        );

        expect(audioReload.state.phase).toBe('resolving');

        const paused = reduceReceiver(
            state,
            { currentMediaTimeSec: 30, type: 'PlayerPaused' },
            3_500
        );

        expect(paused.state.phase).toBe('paused');
        expect(
            reduceReceiver(paused.state, { type: 'PlayPauseRequested' }, 3_600)
                .effects
        ).toStrictEqual([{ type: 'PlayerPlay' }]);
        expect(
            reduceReceiver(state, { type: 'PlayPauseRequested' }, 3_650).effects
        ).toStrictEqual([{ type: 'PlayerPause' }]);

        const eos = reduceReceiver(
            state,
            {
                currentMediaTimeSec: 3600,
                endedReason: 'END_OF_STREAM',
                playSessionId: 'ps-1',
                type: 'MediaFinished'
            },
            4_000
        );

        expect(eos.state.queue.currentIndex).toBe(1);
        expect(eos.state.phase).toBe('resolving');
        expect(
            eos.effects.some(
                (e) => e.type === 'ResolvePlayback' && e.item.Id === 'movie-b'
            )
        ).toBe(true);

        const prev = reduceReceiver(
            eos.state,
            { type: 'PreviousTrackRequested' },
            4_100
        );

        expect(prev.state.queue.currentIndex).toBe(0);

        const appended = reduceReceiver(
            prev.state,
            { items: [MOVIE_B], type: 'QueueItemsAppended' },
            4_200
        );

        expect(appended.state.queue.items).toHaveLength(3);

        const stopped = reduceReceiver(
            appended.state,
            { fromNativeCaf: false, type: 'StopRequested' },
            4_300
        );

        expect(stopped.state.phase).toBe('idle');
        expect(stopped.state.queue.items).toStrictEqual([]);
        expect(stopped.effects.some((e) => e.type === 'PlayerStop')).toBe(true);

        state = stopped.state;

        const detailsReq = reduceReceiver(
            state,
            { itemId: 'movie-a', type: 'DisplayContentRequested' },
            4_400
        );

        expect(detailsReq.effects).toStrictEqual([
            ...CANCEL_ERROR_TIMERS,
            { itemId: 'movie-a', type: 'ResolveDetails' }
        ]);

        const detailsLoaded = reduceReceiver(
            detailsReq.state,
            {
                details: {
                    backdropUrl: null,
                    item: MOVIE_A,
                    logoUrl: null,
                    posterUrl: null
                },
                type: 'DetailsLoaded'
            },
            4_500
        );

        expect(detailsLoaded.state.overlayIntent).toBe('details');

        const toggled = reduceReceiver(
            detailsLoaded.state,
            { type: 'ToggleStatsRequested' },
            4_600
        );

        expect(toggled.state.statsVisible).toBe(true);

        const unsupported = reduceReceiver(
            toggled.state,
            { command: 'Bogus', type: 'UnsupportedCommand' },
            4_700
        );

        expect(unsupported.effects).toStrictEqual([
            {
                message: {
                    message: 'Unsupported command: Bogus',
                    type: 'error'
                },
                type: 'BroadcastBus'
            }
        ]);
    });

    test('handles progressive server-seek reloads, transcode stream switches, and MediaFinished filtering', () => {
        const progressiveSource: MediaSourceInfo = {
            Container: 'mkv',
            DefaultAudioStreamIndex: 1,
            DefaultSubtitleStreamIndex: 3,
            Id: 'src-prog',
            LiveStreamId: 'live-1',
            MediaStreams: [
                {
                    DeliveryMethod: 'Encode',
                    Index: 3,
                    Type: 'Subtitle'
                }
            ],
            RunTimeTicks: 36_000_000_000,
            SupportsDirectPlay: false,
            SupportsDirectStream: false,
            SupportsTranscoding: true,
            TranscodingContainer: 'mp4',
            TranscodingSubProtocol: 'http',
            TranscodingUrl: '/videos/movie-a/stream.mp4'
        };

        const activeProg = playingState(MOVIE_A, progressiveSource, 'ps-prog1');

        const serverSeek = reduceReceiver(
            activeProg,
            {
                currentMediaTimeSec: 10,
                positionTicks: 1_200_000_000,
                type: 'SeekRequested'
            },
            2_000
        );

        expect(serverSeek.state.phase).toBe('resolving');
        expect(serverSeek.state.session.isChangingStream).toBe(true);
        expect(
            serverSeek.effects.find((e) => e.type === 'ResolvePlayback')
        ).toMatchObject({
            options: {
                audioStreamIndex: 1,
                liveStreamId: 'live-1',
                mediaSourceId: 'src-prog',
                startPositionTicks: 1_200_000_000,
                subtitleStreamIndex: 3
            },
            skipItemLookup: true
        });

        expect(
            reduceReceiver(
                serverSeek.state,
                { currentMediaTimeSec: 10, type: 'PlayerPaused' },
                2_010
            ).effects
        ).toStrictEqual([]);
        expect(
            reduceReceiver(
                serverSeek.state,
                { currentMediaTimeSec: 11, type: 'PlayerTimeUpdate' },
                8_000
            ).effects
        ).toStrictEqual([]);

        const seekStream = buildStreamInfo(
            MOVIE_A,
            progressiveSource,
            1_200_000_000,
            AUTH.serverAddress,
            AUTH.accessToken
        );
        const seekReady = reduceReceiver(
            serverSeek.state,
            {
                currentMediaTimeSec: 10,
                generation: serverSeek.state.loadGeneration,
                item: MOVIE_A,
                loadSpec: buildMediaLoadSpec(
                    'ps-prog2',
                    MOVIE_A,
                    seekStream,
                    AUTH.serverAddress
                ),
                mediaSource: progressiveSource,
                type: 'PlaybackReady'
            },
            2_100
        );

        expect(seekReady.effects.some((e) => e.type === 'ReportStopped')).toBe(
            false
        );
        expect(
            seekReady.effects.some((e) => e.type === 'StopTranscoderPing')
        ).toBe(true);
        expect(
            seekReady.effects.find((e) => e.type === 'StopActiveEncodings')
        ).toStrictEqual({
            playSessionId: 'ps-prog1',
            type: 'StopActiveEncodings'
        });

        const midSwitchFinish = reduceReceiver(
            seekReady.state,
            {
                currentMediaTimeSec: 10,
                endedReason: 'STOPPED',
                playSessionId: 'ps-prog1',
                type: 'MediaFinished'
            },
            2_150
        );

        expect(midSwitchFinish.state.session.isChangingStream).toBe(false);
        expect(midSwitchFinish.effects).toStrictEqual([]);

        const loadingFinish = reduceReceiver(
            midSwitchFinish.state,
            {
                currentMediaTimeSec: 0,
                endedReason: 'END_OF_STREAM',
                playSessionId: 'ps-prog2',
                type: 'MediaFinished'
            },
            2_200
        );

        expect(loadingFinish.effects).toStrictEqual([]);

        const playingSeeked = reduceReceiver(
            midSwitchFinish.state,
            { currentMediaTimeSec: 0, type: 'PlayerPlaying' },
            2_300
        );

        expect(
            playingSeeked.effects.some(
                (e) =>
                    e.type === 'StartTranscoderPing' &&
                    e.playSessionId === 'ps-prog2'
            )
        ).toBe(true);

        const wrongSessionFinish = reduceReceiver(
            playingSeeked.state,
            {
                currentMediaTimeSec: 5,
                endedReason: 'END_OF_STREAM',
                playSessionId: 'ps-old',
                type: 'MediaFinished'
            },
            2_400
        );

        expect(wrongSessionFinish.effects).toStrictEqual([]);

        const disableBurned = reduceReceiver(
            playingSeeked.state,
            {
                currentMediaTimeSec: 15,
                index: -1,
                type: 'SetSubtitleStreamIndexRequested'
            },
            2_500
        );

        expect(disableBurned.state.phase).toBe('resolving');
        expect(
            disableBurned.effects.find((e) => e.type === 'ResolvePlayback')
        ).toMatchObject({
            options: {
                startPositionTicks: 1_350_000_000,
                subtitleStreamIndex: -1
            }
        });

        const nativeCafStop = reduceReceiver(
            playingSeeked.state,
            { fromNativeCaf: true, type: 'StopRequested' },
            2_600
        );

        expect(nativeCafStop.effects).toStrictEqual([
            ...CANCEL_ERROR_TIMERS,
            ...CANCEL_PLAYBACK_TIMERS,
            { type: 'StopTranscoderPing' },
            { type: 'ClearClientSubtitle' },
            { type: 'ClearFontAttachments' },
            { type: 'ClearTrickplayCache' },
            { playSessionId: 'ps-prog2', type: 'StopActiveEncodings' },
            { liveStreamId: 'live-1', type: 'CloseLiveStream' }
        ]);

        const stoppedFinishNoNext = reduceReceiver(
            nativeCafStop.state,
            {
                currentMediaTimeSec: 20,
                endedReason: 'STOPPED',
                playSessionId: 'ps-prog2',
                type: 'MediaFinished'
            },
            2_700
        );

        expect(stoppedFinishNoNext.state.phase).toBe('idle');
        expect(stoppedFinishNoNext.state.session.playNextItemBool).toBe(false);
        expect(
            stoppedFinishNoNext.effects.some(
                (e) => e.type === 'StartBackdropRotation'
            )
        ).toBe(true);
    });

    test('covers DirectPlay switching, idle guards, queue stepping, nextMediaType, and defensive error/player paths', () => {
        const idle = createInitialState();

        expect(
            reduceReceiver(
                idle,
                {
                    currentMediaTimeSec: 0,
                    positionTicks: 500,
                    type: 'SeekRequested'
                },
                100
            ).effects
        ).toStrictEqual([]);

        expect(
            reduceReceiver(
                idle,
                {
                    currentMediaTimeSec: 0,
                    index: 1,
                    type: 'SetAudioStreamIndexRequested'
                },
                110
            ).effects
        ).toStrictEqual([]);

        expect(
            reduceReceiver(
                idle,
                {
                    currentMediaTimeSec: 0,
                    index: -1,
                    type: 'SetSubtitleStreamIndexRequested'
                },
                120
            ).effects
        ).toStrictEqual([]);

        const emptyPlayNow = reduceReceiver(
            idle,
            {
                mode: 'PlayNow',
                options: { items: [] },
                type: 'PlayRequested'
            },
            130
        );

        expect(emptyPlayNow.state.pendingItem).toBeNull();
        expect(emptyPlayNow.state.phase).toBe('resolving');

        const idleRepeat = reduceReceiver(
            idle,
            {
                currentMediaTimeSec: 0,
                repeatMode: 'RepeatAll',
                type: 'SetRepeatModeRequested'
            },
            140
        );

        expect(idleRepeat.effects[0]).toMatchObject({
            reportToServer: false,
            type: 'ReportProgress'
        });

        const idlePlayingEvent = reduceReceiver(
            idle,
            { currentMediaTimeSec: 0, type: 'PlayerPlaying' },
            150
        );

        expect(idlePlayingEvent.state.phase).toBe('playing');
        expect(idlePlayingEvent.state.hasRenderedFirstFrame).toBe(true);
        expect(idlePlayingEvent.effects).toStrictEqual([
            { type: 'StopBackdropRotation' },
            { timerId: 'buffering', type: 'CancelOverlayTimer' },
            { timerId: 'pause_dim', type: 'CancelOverlayTimer' }
        ]);

        const idlePausedEvent = reduceReceiver(
            idle,
            { currentMediaTimeSec: 0, type: 'PlayerPaused' },
            160
        );

        expect(idlePausedEvent.state.phase).toBe('paused');
        expect(idlePausedEvent.effects).toStrictEqual([]);

        const idleError = reduceReceiver(
            idle,
            {
                currentMediaTimeSec: 0,
                recoverable: false,
                type: 'PlayerError'
            },
            170
        );

        expect(idleError.effects).toStrictEqual([
            ...CANCEL_ERROR_TIMERS,
            ...CANCEL_PLAYBACK_TIMERS,
            { type: 'StopTranscoderPing' },
            { type: 'ClearClientSubtitle' },
            { type: 'ClearFontAttachments' },
            { type: 'ClearTrickplayCache' },
            {
                message: { message: 'PlaybackError', type: 'playbackerror' },
                type: 'BroadcastBus'
            },
            {
                delayMs: 60_000,
                timerId: 'error_return',
                type: 'ScheduleOverlayTimer'
            }
        ]);
        expect(idleError.state.recoveryError?.kind).toBe('fatal');
        expect(idleError.state.recoveryError?.techCode).toBe('MediaError');

        const idleMediaFinished = reduceReceiver(
            idle,
            {
                currentMediaTimeSec: 0,
                endedReason: 'END_OF_STREAM',
                type: 'MediaFinished'
            },
            180
        );

        expect(
            idleMediaFinished.effects.some((e) => e.type === 'ReportStopped')
        ).toBe(false);
        expect(
            idleMediaFinished.effects.some(
                (e) => e.type === 'StartBackdropRotation'
            )
        ).toBe(false);

        const activeDirect = playingState(MOVIE_A, DIRECT_SOURCE, 'ps-dp-1', [
            MOVIE_A,
            MOVIE_B
        ]);

        expect(
            reduceReceiver(
                activeDirect,
                { itemId: 'movie-b', type: 'DisplayContentRequested' },
                200
            ).effects
        ).toStrictEqual([]);

        expect(
            reduceReceiver(
                activeDirect,
                {
                    details: {
                        backdropUrl: null,
                        item: MOVIE_B,
                        logoUrl: null,
                        posterUrl: null
                    },
                    type: 'DetailsLoaded'
                },
                210
            ).effects
        ).toStrictEqual([]);

        expect(
            reduceReceiver(
                activeDirect,
                {
                    currentMediaTimeSec: 5,
                    index: 99,
                    type: 'SetSubtitleStreamIndexRequested'
                },
                220
            ).effects
        ).toStrictEqual([]);

        const noStreamsActive = playingState(
            MOVIE_A,
            {
                Container: 'mp4',
                Id: 'src-no-streams',
                Protocol: 'Http',
                SupportsDirectPlay: true
            },
            'ps-ns'
        );

        expect(
            reduceReceiver(
                noStreamsActive,
                {
                    currentMediaTimeSec: 5,
                    index: 2,
                    type: 'SetSubtitleStreamIndexRequested'
                },
                225
            ).effects
        ).toStrictEqual([]);

        const negativeClientSeek = reduceReceiver(
            activeDirect,
            {
                currentMediaTimeSec: 10,
                positionTicks: -500,
                type: 'SeekRequested'
            },
            230
        );

        expect(negativeClientSeek.effects[0]).toStrictEqual({
            positionSec: 0,
            type: 'PlayerSeek'
        });

        const nextTrack = reduceReceiver(
            activeDirect,
            { type: 'NextTrackRequested' },
            240
        );

        expect(nextTrack.state.queue.currentIndex).toBe(1);
        expect(nextTrack.state.phase).toBe('resolving');
        expect(
            reduceReceiver(
                nextTrack.state,
                { currentMediaTimeSec: 0, type: 'IdentifyRequested' },
                250
            ).effects
        ).toStrictEqual([]);

        const emptyResolveWhileActive = reduceReceiver(
            nextTrack.state,
            {
                generation: nextTrack.state.loadGeneration,
                items: [],
                options: { items: [] },
                type: 'PlayItemsResolved'
            },
            260
        );

        expect(emptyResolveWhileActive.state.phase).toBe('idle');
        expect(emptyResolveWhileActive.state.pendingItem).toBeNull();

        const switchDirectToDirect = reduceReceiver(
            nextTrack.state,
            {
                currentMediaTimeSec: 45,
                generation: nextTrack.state.loadGeneration,
                item: MOVIE_B,
                loadSpec: buildMediaLoadSpec(
                    'ps-dp-2',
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
            270
        );

        expect(
            switchDirectToDirect.effects.some((e) => e.type === 'ReportStopped')
        ).toBe(true);
        expect(
            switchDirectToDirect.effects.some(
                (e) => e.type === 'StopActiveEncodings'
            )
        ).toBe(false);

        const stoppedWithNextItem = reduceReceiver(
            activeDirect,
            {
                currentMediaTimeSec: 30,
                endedReason: 'STOPPED',
                playSessionId: 'ps-dp-1',
                type: 'MediaFinished'
            },
            300
        );
        const volumeAfterStoppedWithNext = reduceReceiver(
            stoppedWithNextItem.state,
            {
                currentMediaTimeSec: 30,
                level: 0.6,
                muted: false,
                type: 'SystemVolumeChanged'
            },
            310
        );

        expect(volumeAfterStoppedWithNext.effects[0]).toMatchObject({
            senderData: { NextMediaType: 'Video' },
            type: 'ReportProgress'
        });

        const untypedNext = playingState(MOVIE_A, DIRECT_SOURCE, 'ps-untyped', [
            MOVIE_A,
            { Id: 'untyped-b', Name: 'Untyped' }
        ]);
        const stoppedUntyped = reduceReceiver(
            untypedNext,
            {
                currentMediaTimeSec: 10,
                endedReason: 'STOPPED',
                playSessionId: 'ps-untyped',
                type: 'MediaFinished'
            },
            320
        );
        const volUntyped = reduceReceiver(
            stoppedUntyped.state,
            {
                currentMediaTimeSec: 10,
                level: 0.8,
                muted: false,
                type: 'SystemVolumeChanged'
            },
            330
        );

        const firstUntypedEffect = volUntyped.effects[0];

        expect(firstUntypedEffect?.type).toBe('ReportProgress');

        if (firstUntypedEffect?.type === 'ReportProgress') {
            expect('NextMediaType' in firstUntypedEffect.senderData).toBe(
                false
            );
        }

        const pausedActive = reduceReceiver(
            activeDirect,
            { currentMediaTimeSec: 20, type: 'PlayerPaused' },
            340
        ).state;
        const pausedIdentify = reduceReceiver(
            pausedActive,
            { currentMediaTimeSec: 20, type: 'IdentifyRequested' },
            350
        );

        expect(pausedIdentify.effects[0]).toMatchObject({
            broadcastType: 'playstatechange',
            params: { IsPaused: true },
            reportToServer: false,
            type: 'ReportProgress'
        });

        const authWithOverride = reduceReceiver(
            activeDirect,
            { auth: AUTH, maxBitrate: 15_000_000, type: 'Authenticate' },
            360
        ).state;
        const authZeroBitrate = reduceReceiver(
            authWithOverride,
            {
                auth: { ...AUTH, accessToken: 'token-2' },
                maxBitrate: 0,
                type: 'Authenticate'
            },
            370
        );

        expect(authZeroBitrate.state.maxBitrateOverride).toBe(15_000_000);
        expect(authZeroBitrate.effects).toStrictEqual([
            {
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
                auth: { ...AUTH, accessToken: 'token-2' },
                type: 'ConnectWebSocket'
            }
        ]);

        const fallbackFromDirectWithMeta = reduceReceiver(
            playingState(
                MOVIE_A,
                {
                    ...DIRECT_SOURCE,
                    DefaultAudioStreamIndex: 1,
                    DefaultSubtitleStreamIndex: 2,
                    LiveStreamId: 'live-dp'
                },
                'ps-dp-meta'
            ),
            {
                currentMediaTimeSec: 12,
                detailedErrorCode: '900',
                recoverable: false,
                type: 'PlayerError'
            },
            380
        );

        expect(
            fallbackFromDirectWithMeta.effects.find(
                (e) => e.type === 'ResolvePlayback'
            )
        ).toMatchObject({
            options: {
                audioStreamIndex: 1,
                forceTranscode: true,
                liveStreamId: 'live-dp',
                subtitleStreamIndex: 2
            }
        });

        const directFallbackFailed = reduceReceiver(
            completeReload(fallbackFromDirectWithMeta.state, {
                ...DIRECT_SOURCE,
                LiveStreamId: 'live-dp'
            }),
            {
                currentMediaTimeSec: 12,
                recoverable: false,
                type: 'PlayerError'
            },
            390
        );

        expect(directFallbackFailed.effects).toStrictEqual([
            ...CANCEL_ERROR_TIMERS,
            ...CANCEL_PLAYBACK_TIMERS,
            { type: 'StopTranscoderPing' },
            { type: 'ClearClientSubtitle' },
            { type: 'ClearFontAttachments' },
            { type: 'ClearTrickplayCache' },
            { liveStreamId: 'live-dp', type: 'CloseLiveStream' },
            {
                message: { message: 'PlaybackError', type: 'playbackerror' },
                type: 'BroadcastBus'
            },
            {
                delayMs: 60_000,
                timerId: 'error_return',
                type: 'ScheduleOverlayTimer'
            }
        ]);
        expect(directFallbackFailed.state.recoveryError?.kind).toBe('fatal');
        expect(directFallbackFailed.state.recoveryError?.techCode).toBe(
            'MediaError'
        );

        const activePlaybackFail = reduceReceiver(
            fallbackFromDirectWithMeta.state,
            {
                errorCode: 'NoCompatibleStream',
                generation: fallbackFromDirectWithMeta.state.loadGeneration,
                isConnectionError: false,
                type: 'PlaybackResolutionFailed'
            },
            400
        );

        expect(activePlaybackFail.state.phase).toBe('idle');
        expect(activePlaybackFail.state.loadGeneration).toBe(
            fallbackFromDirectWithMeta.state.loadGeneration + 1
        );
        expect(activePlaybackFail.state.session.isChangingStream).toBe(false);
        expect(activePlaybackFail.effects).toStrictEqual([
            ...CANCEL_ERROR_TIMERS,
            ...CANCEL_PLAYBACK_TIMERS,
            { type: 'StopTranscoderPing' },
            { type: 'ClearClientSubtitle' },
            { type: 'ClearFontAttachments' },
            { type: 'ClearTrickplayCache' },
            { liveStreamId: 'live-dp', type: 'CloseLiveStream' },
            {
                message: {
                    message: 'NoCompatibleStream',
                    type: 'playbackerror'
                },
                type: 'BroadcastBus'
            },
            {
                delayMs: 60_000,
                timerId: 'error_return',
                type: 'ScheduleOverlayTimer'
            }
        ]);

        const noMediaSourceIdState = playingState(
            MOVIE_A,
            {
                SupportsTranscoding: true,
                TranscodingSubProtocol: 'http',
                TranscodingUrl: '/videos/movie-a/stream.mp4'
            },
            'ps-no-msid'
        );
        const seekNoMediaSourceId = reduceReceiver(
            noMediaSourceIdState,
            {
                currentMediaTimeSec: 5,
                positionTicks: 200_000_000,
                type: 'SeekRequested'
            },
            410
        );

        expect(
            seekNoMediaSourceId.effects.find(
                (e) => e.type === 'ResolvePlayback'
            )
        ).toMatchObject({
            options: {
                items: [],
                startPositionTicks: 200_000_000
            }
        });

        const resolveNoMsid = seekNoMediaSourceId.effects.find(
            (e) => e.type === 'ResolvePlayback'
        );

        if (resolveNoMsid?.type === 'ResolvePlayback') {
            expect(resolveNoMsid.options).toStrictEqual({
                items: [],
                startPositionTicks: 200_000_000
            });
        }
    });

    test('handles audio PlaybackReady (FetchLyrics + 5s DirectStream), LyricsLoaded, and non-media PlaybackReady', () => {
        const song: JellyfinItem = {
            Id: 'song-1',
            MediaType: 'Audio',
            Name: 'Track 1',
            RunTimeTicks: 2_400_000_000,
            Type: 'Audio'
        };
        const directStreamAudio: MediaSourceInfo = {
            Container: 'flac',
            Id: 'src-audio',
            Protocol: 'Http',
            RunTimeTicks: 2_400_000_000,
            SupportsDirectPlay: false,
            SupportsDirectStream: true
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
                options: { items: [song] },
                type: 'PlayRequested'
            },
            1_100
        ).state;
        state = reduceReceiver(
            state,
            {
                generation: state.loadGeneration,
                items: [song],
                options: { items: [song] },
                type: 'PlayItemsResolved'
            },
            1_200
        ).state;

        const streamInfo = buildStreamInfo(
            song,
            directStreamAudio,
            0,
            AUTH.serverAddress,
            AUTH.accessToken
        );
        const readyAudio = reduceReceiver(
            state,
            {
                currentMediaTimeSec: 0,
                generation: state.loadGeneration,
                item: song,
                loadSpec: buildMediaLoadSpec(
                    'ps-song',
                    song,
                    streamInfo,
                    AUTH.serverAddress
                ),
                mediaSource: directStreamAudio,
                type: 'PlaybackReady'
            },
            1_300
        );

        expect(readyAudio.effects).toContainEqual({
            seconds: 5,
            type: 'SetAutoResumeDuration'
        });
        expect(readyAudio.effects).toContainEqual({
            itemId: 'song-1',
            type: 'FetchLyrics'
        });
        expect(readyAudio.effects).toContainEqual({
            type: 'ClearClientSubtitle'
        });

        const staleLyrics = reduceReceiver(
            readyAudio.state,
            {
                itemId: 'other-song',
                lines: [{ startSec: 1, text: 'Wrong' }],
                type: 'LyricsLoaded'
            },
            1_400
        );

        expect(staleLyrics.state.lyrics).toStrictEqual([]);

        const loadedLyrics = reduceReceiver(
            readyAudio.state,
            {
                itemId: 'song-1',
                lines: [{ startSec: 1, text: 'Right' }],
                type: 'LyricsLoaded'
            },
            1_500
        );

        expect(loadedLyrics.state.lyrics).toStrictEqual([
            { startSec: 1, text: 'Right' }
        ]);

        const photoItem: JellyfinItem = {
            Id: 'photo-1',
            MediaType: 'Photo',
            Name: 'Sunset',
            Type: 'Photo'
        };
        const photoReq = reduceReceiver(
            loadedLyrics.state,
            {
                mode: 'PlayNow',
                options: { items: [photoItem] },
                type: 'PlayRequested'
            },
            2_000
        ).state;
        const photoReady = reduceReceiver(
            photoReq,
            {
                currentMediaTimeSec: 12,
                generation: photoReq.loadGeneration,
                item: photoItem,
                loadSpec: buildMediaLoadSpec(
                    'ps-photo',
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
            2_100
        );

        expect(
            photoReady.effects.some(
                (e) =>
                    e.type === 'FetchLyrics' || e.type === 'FetchMediaSegments'
            )
        ).toBe(false);
    });

    test('refreshes mediaBadgesVisibleUntilMs on initial PlayerPlaying start but not on subsequent resume', () => {
        const authState = reduceReceiver(
            createInitialState(),
            { auth: AUTH, type: 'Authenticate' },
            1_000
        ).state;
        const loadReq = reduceReceiver(
            authState,
            {
                mode: 'PlayNow',
                options: { items: [MOVIE_A] },
                type: 'PlayRequested'
            },
            1_100
        ).state;
        const streamInfo = buildStreamInfo(
            MOVIE_A,
            TRANSCODE_SOURCE,
            0,
            AUTH.serverAddress,
            AUTH.accessToken
        );
        const ready = reduceReceiver(
            loadReq,
            {
                currentMediaTimeSec: 0,
                generation: loadReq.loadGeneration,
                item: MOVIE_A,
                loadSpec: buildMediaLoadSpec(
                    'ps-badge-refresh',
                    MOVIE_A,
                    streamInfo,
                    AUTH.serverAddress
                ),
                mediaSource: TRANSCODE_SOURCE,
                type: 'PlaybackReady'
            },
            2_000
        ).state;

        expect(ready.mediaBadgesVisibleUntilMs).toBe(7_000);

        const firstPlaying = reduceReceiver(
            ready,
            { currentMediaTimeSec: 0, type: 'PlayerPlaying' },
            10_000
        ).state;

        expect(firstPlaying.mediaBadgesVisibleUntilMs).toBe(15_000);

        const paused = reduceReceiver(
            firstPlaying,
            { currentMediaTimeSec: 30, type: 'PlayerPaused' },
            20_000
        ).state;
        const resumed = reduceReceiver(
            paused,
            { currentMediaTimeSec: 30, type: 'PlayerPlaying' },
            25_000
        ).state;

        expect(resumed.mediaBadgesVisibleUntilMs).toBe(15_000);
    });

    test('tracks Cinema Intros feature title across multi-intro playback and clears when reaching feature movie', () => {
        const intro1: JellyfinItem = {
            Id: 'intro-1',
            MediaType: 'Video',
            Name: 'Studio Bumper',
            Type: 'Video'
        };
        const intro2: JellyfinItem = {
            Id: 'intro-2',
            MediaType: 'Video',
            Name: 'Trailer',
            Type: 'Trailer'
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
                options: { items: [intro1, intro2, MOVIE_A] },
                type: 'PlayRequested'
            },
            1_100
        ).state;
        const resolved = reduceReceiver(
            playReq,
            {
                cinemaIntroCount: 2,
                generation: playReq.loadGeneration,
                items: [intro1, intro2, MOVIE_A],
                options: { items: [intro1, intro2, MOVIE_A] },
                type: 'PlayItemsResolved'
            },
            1_200
        );

        expect(resolved.state.cinemaIntroFeatureTitle).toBe('Movie A');

        const intro2Step = reduceReceiver(
            resolved.state,
            { type: 'NextTrackRequested' },
            1_300
        );

        expect(intro2Step.state.cinemaIntroFeatureTitle).toBe('Movie A');

        const featureStep = reduceReceiver(
            intro2Step.state,
            { type: 'NextTrackRequested' },
            1_400
        );

        expect(featureStep.state.cinemaIntroFeatureTitle).toBeNull();

        const startAtFeature = reduceReceiver(
            playReq,
            {
                cinemaIntroCount: 2,
                generation: playReq.loadGeneration,
                items: [intro1, intro2, MOVIE_A],
                options: { items: [intro1, intro2, MOVIE_A], startIndex: 2 },
                type: 'PlayItemsResolved'
            },
            1_500
        );

        expect(startAtFeature.state.cinemaIntroFeatureTitle).toBeNull();

        const introCountOutOfBounds = reduceReceiver(
            playReq,
            {
                cinemaIntroCount: 2,
                generation: playReq.loadGeneration,
                items: [intro1, intro2],
                options: { items: [intro1, intro2] },
                type: 'PlayItemsResolved'
            },
            1_600
        );

        expect(introCountOutOfBounds.state.cinemaIntroFeatureTitle).toBeNull();
    });

    test('covers track/chapter/repeat/rate OSD label fallbacks, idle SetMediaSourceIdRequested, and non-media PlaybackReady', () => {
        expect(
            reduceReceiver(
                createInitialState(),
                {
                    currentMediaTimeSec: 0,
                    mediaSourceId: 'src-idle',
                    type: 'SetMediaSourceIdRequested'
                },
                100
            ).effects
        ).toStrictEqual([]);

        const multiTrackSource: MediaSourceInfo = {
            ...DIRECT_SOURCE,
            MediaStreams: [
                {
                    DisplayTitle: 'English 5.1',
                    Index: 1,
                    Language: 'eng',
                    Type: 'Audio'
                },
                { Index: 2, Language: 'jpn', Type: 'Audio' },
                { Index: 3, Type: 'Audio' }
            ]
        };
        const unnamedChaptersMovie: JellyfinItem = {
            ...MOVIE_A,
            Chapters: [
                { StartPositionTicks: 0 },
                { StartPositionTicks: 300_000_000 }
            ]
        };
        const active = playingState(
            unnamedChaptersMovie,
            multiTrackSource,
            'ps-osd'
        );

        const audioByTitle = reduceReceiver(
            active,
            {
                currentMediaTimeSec: 5,
                index: 1,
                inPlaceTrackId: 10,
                type: 'SetAudioStreamIndexRequested'
            },
            1_000
        );

        expect(audioByTitle.state.osdToast?.label).toBe('English 5.1');

        const audioByLang = reduceReceiver(
            active,
            {
                currentMediaTimeSec: 5,
                index: 2,
                inPlaceTrackId: 20,
                type: 'SetAudioStreamIndexRequested'
            },
            1_100
        );

        expect(audioByLang.state.osdToast?.label).toBe('JPN');

        const audioByFallback = reduceReceiver(
            active,
            {
                currentMediaTimeSec: 5,
                index: 3,
                type: 'SetAudioStreamIndexRequested'
            },
            1_200
        );

        expect(audioByFallback.state.osdToast?.label).toBe('Audio 3');

        const nextUnnamedChapter = reduceReceiver(
            active,
            { currentMediaTimeSec: 5, type: 'NextChapterRequested' },
            1_300
        );

        expect(nextUnnamedChapter.state.osdToast?.label).toBe('Next chapter');
        expect(nextUnnamedChapter.state.osdToast?.detail).toBe('0:30');

        const prevUnnamedChapter = reduceReceiver(
            active,
            { currentMediaTimeSec: 31, type: 'PreviousChapterRequested' },
            1_400
        );

        expect(prevUnnamedChapter.state.osdToast?.label).toBe(
            'Previous chapter'
        );
        expect(prevUnnamedChapter.state.osdToast?.detail).toBe('0:00');

        const repeatOff = reduceReceiver(
            active,
            {
                currentMediaTimeSec: 5,
                repeatMode: 'RepeatNone',
                type: 'SetRepeatModeRequested'
            },
            1_500
        );

        expect(repeatOff.state.osdToast?.label).toBe('Repeat Off');

        const sameRateCmd = reduceReceiver(
            active,
            {
                fromNativeCaf: true,
                playbackRate: 1,
                type: 'SetPlaybackRateRequested'
            },
            1_600
        );

        expect(sameRateCmd.state.osdToast).toBeNull();
        expect(sameRateCmd.effects).toStrictEqual([]);

        const sameRateEvt = reduceReceiver(
            active,
            {
                currentMediaTimeSec: 5,
                playbackRate: 1,
                type: 'PlayerRateChanged'
            },
            1_700
        );

        expect(sameRateEvt.state.osdToast).toBeNull();
        expect(sameRateEvt.effects).toHaveLength(1);
        expect(sameRateEvt.effects[0]?.type).toBe('ReportProgress');

        const unknownMediaItem: JellyfinItem = {
            Id: 'other-1',
            MediaType: 'Unknown',
            Name: 'Misc',
            Type: 'Folder'
        };
        const otherReady = reduceReceiver(
            { ...active, loadGeneration: 9 },
            {
                currentMediaTimeSec: 0,
                generation: 9,
                item: unknownMediaItem,
                loadSpec: buildMediaLoadSpec(
                    'ps-other',
                    unknownMediaItem,
                    buildStreamInfo(
                        unknownMediaItem,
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
            1_800
        );

        expect(
            otherReady.effects.some(
                (e) =>
                    e.type === 'FetchLyrics' || e.type === 'FetchMediaSegments'
            )
        ).toBe(false);
    });

    test('seeds progressThrottle on ReportStart to avoid redundant immediate Progress POST after startup', () => {
        let state = reduceReceiver(
            createInitialState(),
            { auth: AUTH, type: 'Authenticate' },
            8_000
        ).state;

        state = reduceReceiver(
            state,
            {
                mode: 'PlayNow',
                options: { items: [MOVIE_A] },
                type: 'PlayRequested'
            },
            9_000
        ).state;
        state = reduceReceiver(
            state,
            {
                generation: state.loadGeneration,
                items: [MOVIE_A],
                options: { items: [MOVIE_A] },
                type: 'PlayItemsResolved'
            },
            9_100
        ).state;

        const streamInfo = buildStreamInfo(
            MOVIE_A,
            DIRECT_SOURCE,
            0,
            AUTH.serverAddress,
            AUTH.accessToken
        );
        const loadSpec = buildMediaLoadSpec(
            'ps-throttle-start',
            MOVIE_A,
            streamInfo,
            AUTH.serverAddress
        );

        state = reduceReceiver(
            state,
            {
                currentMediaTimeSec: 0,
                generation: state.loadGeneration,
                item: MOVIE_A,
                loadSpec,
                mediaSource: DIRECT_SOURCE,
                type: 'PlaybackReady'
            },
            9_500
        ).state;

        const started = reduceReceiver(
            state,
            { currentMediaTimeSec: 0.05, type: 'PlayerPlaying' },
            10_000
        );

        expect(started.effects).toContainEqual(
            expect.objectContaining({ type: 'ReportStart' })
        );
        expect(started.state.progressThrottle).toStrictEqual({
            lastSenderReportMs: 10_000,
            lastServerReportMs: 10_000
        });

        // 100 ms after ReportStart: neither sender nor server ReportProgress should fire
        const tick100ms = reduceReceiver(
            started.state,
            { currentMediaTimeSec: 0.15, type: 'PlayerTimeUpdate' },
            10_100
        );

        expect(tick100ms.effects).toStrictEqual([]);

        // +1_000 ms after ReportStart: sender-only progress updates resume without hitting server
        const tick1s = reduceReceiver(
            tick100ms.state,
            { currentMediaTimeSec: 1.05, type: 'PlayerTimeUpdate' },
            11_000
        );

        expect(tick1s.effects).toStrictEqual([
            expect.objectContaining({
                broadcastType: 'playbackprogress',
                reportToServer: false,
                type: 'ReportProgress'
            })
        ]);

        // +5_000 ms after ReportStart: server progress reporting resumes normally
        const tick5s = reduceReceiver(
            tick1s.state,
            { currentMediaTimeSec: 5.05, type: 'PlayerTimeUpdate' },
            15_000
        );

        expect(tick5s.effects).toStrictEqual([
            expect.objectContaining({
                broadcastType: 'playbackprogress',
                reportToServer: true,
                type: 'ReportProgress'
            })
        ]);
    });
});
