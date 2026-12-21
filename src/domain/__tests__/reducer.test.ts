import { describe, expect, test } from 'vitest';
import { buildPlaybackStats } from '../formatting';
import type { JellyfinItem, MediaSourceInfo } from '../jellyfinTypes';
import { buildStreamInfo } from '../mediaSource';
import { buildMediaLoadSpec } from '../metadata';
import { reduceReceiver } from '../reducer';
import {
    clampSubtitleOffsetMs,
    MAX_SUBTITLE_OFFSET_MS,
    MIN_SUBTITLE_OFFSET_MS
} from '../reducer/helpers';
import type { JellyfinAuthContext } from '../serverUrl';
import { createInitialState, type ReceiverState } from '../state';
import { deriveViewModel } from '../viewModel';

const CANCEL_ERROR_TIMERS = [
    { timerId: 'error_return', type: 'CancelOverlayTimer' },
    { timerId: 'network_retry', type: 'CancelOverlayTimer' },
    { timerId: 'skip_next', type: 'CancelOverlayTimer' }
] as const;

const CANCEL_PLAYBACK_TIMERS = [
    { timerId: 'buffering', type: 'CancelOverlayTimer' },
    { timerId: 'pause_dim', type: 'CancelOverlayTimer' },
    { timerId: 'osd', type: 'CancelOverlayTimer' },
    { timerId: 'photo_slide', type: 'CancelOverlayTimer' },
    { timerId: 'photo_caption', type: 'CancelOverlayTimer' },
    { timerId: 'segment_toast', type: 'CancelOverlayTimer' },
    { timerId: 'syncplay_resync', type: 'CancelOverlayTimer' },
    { timerId: 'trickplay', type: 'CancelOverlayTimer' }
] as const;

const AUTH: JellyfinAuthContext = Object.freeze({
    accessToken: 'token-1',
    clientVersion: '3.0.0',
    deviceId: 'dev-1',
    deviceName: 'Living Room',
    serverAddress: 'https://jellyfin.example'
});

const MOVIE_A: JellyfinItem = {
    Id: 'movie-a',
    MediaType: 'Video',
    Name: 'Movie A',
    RunTimeTicks: 36_000_000_000,
    Type: 'Movie'
};

const MOVIE_B: JellyfinItem = {
    Id: 'movie-b',
    MediaType: 'Video',
    Name: 'Movie B',
    RunTimeTicks: 42_000_000_000,
    Type: 'Movie'
};

const DIRECT_SOURCE: MediaSourceInfo = {
    Container: 'mp4',
    Id: 'src-direct',
    MediaStreams: [
        {
            DeliveryMethod: 'External',
            DeliveryUrl: '/subs/en.vtt',
            DisplayTitle: 'English',
            Index: 2,
            Type: 'Subtitle'
        },
        {
            DeliveryMethod: 'Encode',
            Index: 3,
            Type: 'Subtitle'
        }
    ],
    Protocol: 'Http',
    RunTimeTicks: 36_000_000_000,
    SupportsDirectPlay: true,
    SupportsDirectStream: true,
    SupportsTranscoding: true
};

const TRANSCODE_SOURCE: MediaSourceInfo = {
    Container: 'mkv',
    Id: 'src-tx',
    MediaStreams: [],
    RunTimeTicks: 36_000_000_000,
    SupportsDirectPlay: false,
    SupportsDirectStream: false,
    SupportsTranscoding: true,
    TranscodingContainer: 'mp4',
    TranscodingSubProtocol: 'hls',
    TranscodingUrl: '/videos/movie-a/main.m3u8'
};

/**
 * Helper to create a ReceiverState actively playing a given item and media source.
 * @param item - Active item.
 * @param source - Selected MediaSourceInfo.
 * @param playSessionId - Active playSessionId.
 * @param queueItems - Queue items.
 * @returns Active playing ReceiverState.
 */
function playingState(
    item: JellyfinItem,
    source: MediaSourceInfo,
    playSessionId: string,
    queueItems: readonly JellyfinItem[] = [item]
): ReceiverState {
    let state = reduceReceiver(
        createInitialState(),
        { auth: AUTH, type: 'Authenticate' },
        1_000
    ).state;

    state = reduceReceiver(
        state,
        {
            mode: 'PlayNow',
            options: { items: queueItems },
            type: 'PlayRequested'
        },
        1_100
    ).state;
    state = reduceReceiver(
        state,
        {
            generation: state.loadGeneration,
            items: queueItems,
            options: { items: queueItems },
            type: 'PlayItemsResolved'
        },
        1_200
    ).state;

    const streamInfo = buildStreamInfo(
        item,
        source,
        0,
        AUTH.serverAddress,
        AUTH.accessToken
    );
    const loadSpec = buildMediaLoadSpec(
        playSessionId,
        item,
        streamInfo,
        AUTH.serverAddress
    );

    state = reduceReceiver(
        state,
        {
            currentMediaTimeSec: 0,
            generation: state.loadGeneration,
            item,
            loadSpec,
            mediaSource: source,
            type: 'PlaybackReady'
        },
        1_300
    ).state;

    return reduceReceiver(
        state,
        { currentMediaTimeSec: 0, type: 'PlayerPlaying' },
        1_400
    ).state;
}

describe('reduceReceiver FSM', () => {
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

    test('performs one-shot forced transcode fallback on fatal DirectPlay error, then reports playbackerror on second error', () => {
        const active = playingState(MOVIE_A, DIRECT_SOURCE, 'ps-direct');
        const recoverable = reduceReceiver(
            active,
            { currentMediaTimeSec: 15, recoverable: true, type: 'PlayerError' },
            2_000
        );

        expect(recoverable.effects).toStrictEqual([]);

        const fallback = reduceReceiver(
            active,
            {
                currentMediaTimeSec: 15,
                detailedErrorCode: '905',
                recoverable: false,
                type: 'PlayerError'
            },
            2_100
        );

        expect(fallback.state.phase).toBe('resolving');
        expect(fallback.state.session.hasFallenBackToTranscode).toBe(true);
        expect(
            fallback.effects.find((e) => e.type === 'ResolvePlayback')
        ).toMatchObject({
            options: { forceTranscode: true, startPositionTicks: 150_000_000 }
        });

        const txStream = buildStreamInfo(
            MOVIE_A,
            TRANSCODE_SOURCE,
            150_000_000,
            AUTH.serverAddress,
            AUTH.accessToken
        );
        const readyTx = reduceReceiver(
            fallback.state,
            {
                currentMediaTimeSec: 15,
                generation: fallback.state.loadGeneration,
                item: MOVIE_A,
                loadSpec: buildMediaLoadSpec(
                    'ps-fallback',
                    MOVIE_A,
                    txStream,
                    AUTH.serverAddress
                ),
                mediaSource: TRANSCODE_SOURCE,
                type: 'PlaybackReady'
            },
            2_200
        );

        const secondError = reduceReceiver(
            readyTx.state,
            {
                currentMediaTimeSec: 15,
                detailedErrorCode: 'MEDIA_ERR',
                recoverable: false,
                type: 'PlayerError'
            },
            2_300
        );

        expect(secondError.state.phase).toBe('idle');
        expect(
            secondError.effects.some(
                (e) =>
                    e.type === 'StopActiveEncodings' &&
                    e.playSessionId === 'ps-fallback'
            )
        ).toBe(true);
        expect(
            secondError.effects.some(
                (e) =>
                    e.type === 'BroadcastBus' &&
                    e.message.type === 'playbackerror' &&
                    e.message.message === 'MEDIA_ERR'
            )
        ).toBe(true);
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

        expect(connFail.state.errorBanner).toBe(
            'HTTPS connection to Jellyfin failed. Verify a publicly trusted certificate (not self-signed) and CORS.'
        );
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
        expect(idleError.state.errorBanner).toBe(
            'Playback failed (MediaError)'
        );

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
                serverKey: 'https://jellyfin.example|token-2',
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
            fallbackFromDirectWithMeta.state,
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
        expect(directFallbackFailed.state.errorBanner).toBe(
            'Playback failed (MediaError)'
        );
        expect(directFallbackFailed.state.recoveryError?.kind).toBe('fatal');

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
                    mediaSource: epSource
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

    test('formats actionable errorBanner and BroadcastBus payloads on PlaybackResolutionFailed', () => {
        const loopbackAuth = reduceReceiver(
            createInitialState(),
            {
                auth: {
                    ...AUTH,
                    serverAddress: 'http://localhost:8096'
                },
                type: 'Authenticate'
            },
            1_000
        ).state;
        const loopbackPlay = reduceReceiver(
            loopbackAuth,
            {
                mode: 'PlayNow',
                options: { items: [MOVIE_A] },
                type: 'PlayRequested'
            },
            1_100
        ).state;
        const loopbackFail = reduceReceiver(
            loopbackPlay,
            {
                errorCode: 'ConnectionFailed',
                generation: loopbackPlay.loadGeneration,
                isConnectionError: true,
                type: 'PlaybackResolutionFailed'
            },
            1_200
        );

        expect(loopbackFail.state.errorBanner).toBe(
            'Cannot reach localhost from Chromecast. Connect using your server LAN IP or domain.'
        );
        expect(loopbackFail.effects).toStrictEqual([
            ...CANCEL_ERROR_TIMERS,
            ...CANCEL_PLAYBACK_TIMERS,
            { type: 'StopTranscoderPing' },
            { type: 'ClearClientSubtitle' },
            { type: 'ClearFontAttachments' },
            { type: 'ClearTrickplayCache' },
            {
                message: {
                    message:
                        'Cannot reach localhost from Chromecast. Connect using your server LAN IP or domain.',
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

        const timeoutFail = reduceReceiver(
            {
                ...loopbackPlay,
                auth: AUTH
            },
            {
                errorCode: 'ConnectionTimedOut',
                generation: loopbackPlay.loadGeneration,
                isConnectionError: true,
                isTimeout: true,
                type: 'PlaybackResolutionFailed'
            },
            1_300
        );

        expect(timeoutFail.state.errorBanner).toBe(
            'Timed out connecting to Jellyfin. Verify the server is reachable from your Chromecast.'
        );
        expect(timeoutFail.effects).toStrictEqual([
            ...CANCEL_ERROR_TIMERS,
            ...CANCEL_PLAYBACK_TIMERS,
            { type: 'StopTranscoderPing' },
            { type: 'ClearClientSubtitle' },
            { type: 'ClearFontAttachments' },
            { type: 'ClearTrickplayCache' },
            {
                message: {
                    message:
                        'Timed out connecting to Jellyfin. Verify the server is reachable from your Chromecast.',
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

        const httpAuthFail = reduceReceiver(
            {
                ...loopbackPlay,
                auth: AUTH
            },
            {
                errorCode: 'ConnectionFailed',
                generation: loopbackPlay.loadGeneration,
                httpStatus: 401,
                isConnectionError: false,
                type: 'PlaybackResolutionFailed'
            },
            1_400
        );

        expect(httpAuthFail.state.errorBanner).toBe(
            'Jellyfin rejected authentication (HTTP 401). Reconnect in your Jellyfin app.'
        );
        expect(httpAuthFail.effects).toStrictEqual([
            ...CANCEL_ERROR_TIMERS,
            ...CANCEL_PLAYBACK_TIMERS,
            { type: 'StopTranscoderPing' },
            { type: 'ClearClientSubtitle' },
            { type: 'ClearFontAttachments' },
            { type: 'ClearTrickplayCache' },
            {
                message: {
                    message: 'ConnectionFailed',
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

        const codeFail = reduceReceiver(
            {
                ...loopbackPlay,
                auth: null
            },
            {
                errorCode: 'NoCompatibleStream',
                generation: loopbackPlay.loadGeneration,
                isConnectionError: false,
                type: 'PlaybackResolutionFailed'
            },
            1_500
        );

        expect(codeFail.state.errorBanner).toBe(
            'Playback failed (NoCompatibleStream)'
        );
        expect(codeFail.effects).toStrictEqual([
            ...CANCEL_ERROR_TIMERS,
            ...CANCEL_PLAYBACK_TIMERS,
            { type: 'StopTranscoderPing' },
            { type: 'ClearClientSubtitle' },
            { type: 'ClearFontAttachments' },
            { type: 'ClearTrickplayCache' },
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

        const activeTxReload = reduceReceiver(
            playingState(MOVIE_A, TRANSCODE_SOURCE, 'ps-tx-fail'),
            {
                currentMediaTimeSec: 45,
                index: 2,
                type: 'SetAudioStreamIndexRequested'
            },
            1_600
        ).state;
        const activeTxFail = reduceReceiver(
            {
                ...activeTxReload,
                segmentToast: Object.freeze({
                    expiresAtMs: 5_000,
                    label: 'Skipped Intro'
                }),
                trickplayBlobUrl: 'blob:https://jellyfin.example/tile-0',
                trickplayPreview: Object.freeze({
                    height: 180,
                    offsetX: 0,
                    offsetY: 0,
                    tileIndex: 0,
                    timestampSec: 45,
                    url: 'https://jellyfin.example/Videos/movie-a/Trickplay/320/0.jpg',
                    width: 320
                }),
                trickplayVisibleUntilMs: 5_000,
                upNextCountdownSec: 12
            },
            {
                errorCode: 'LoadFailed',
                generation: activeTxReload.loadGeneration,
                isConnectionError: false,
                type: 'PlaybackResolutionFailed'
            },
            1_700
        );

        expect(activeTxFail.state.phase).toBe('idle');
        expect(activeTxFail.state.loadGeneration).toBe(
            activeTxReload.loadGeneration + 1
        );
        expect(activeTxFail.state.errorBanner).toBe(
            'Playback failed (LoadFailed)'
        );
        expect(activeTxFail.state.trickplayBlobUrl).toBeNull();
        expect(activeTxFail.state.trickplayPreview).toBeNull();
        expect(activeTxFail.state.trickplayVisibleUntilMs).toBe(0);
        expect(activeTxFail.state.segmentToast).toBeNull();
        expect(activeTxFail.state.upNextCountdownSec).toBeNull();
        expect(activeTxFail.effects).toStrictEqual([
            ...CANCEL_ERROR_TIMERS,
            ...CANCEL_PLAYBACK_TIMERS,
            { type: 'StopTranscoderPing' },
            { type: 'ClearClientSubtitle' },
            { type: 'ClearFontAttachments' },
            { type: 'ClearTrickplayCache' },
            { playSessionId: 'ps-tx-fail', type: 'StopActiveEncodings' },
            {
                message: {
                    message: 'LoadFailed',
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

        const txNoSessionReload = reduceReceiver(
            playingState(MOVIE_A, TRANSCODE_SOURCE, ''),
            {
                currentMediaTimeSec: 10,
                index: 1,
                type: 'SetAudioStreamIndexRequested'
            },
            1_800
        ).state;
        const txNoSessionFail = reduceReceiver(
            txNoSessionReload,
            {
                errorCode: 'LoadFailed',
                generation: txNoSessionReload.loadGeneration,
                isConnectionError: false,
                type: 'PlaybackResolutionFailed'
            },
            1_900
        );

        expect(txNoSessionFail.effects).toStrictEqual([
            ...CANCEL_ERROR_TIMERS,
            ...CANCEL_PLAYBACK_TIMERS,
            { type: 'StopTranscoderPing' },
            { type: 'ClearClientSubtitle' },
            { type: 'ClearFontAttachments' },
            { type: 'ClearTrickplayCache' },
            {
                message: {
                    message: 'LoadFailed',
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
    });

    test('walks full surgical PlayerError recovery and PlaybackStalled nudge-then-recover sequence', () => {
        expect(
            reduceReceiver(
                createInitialState(),
                { currentMediaTimeSec: 5, type: 'PlaybackStalled' },
                1_000
            ).effects
        ).toStrictEqual([]);

        const flagshipSource: MediaSourceInfo = {
            Container: 'mkv',
            DefaultAudioStreamIndex: 1,
            Id: 'src-4k-hdr',
            MediaStreams: [
                {
                    Codec: 'hevc',
                    Height: 2160,
                    Index: 0,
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
            ],
            Protocol: 'Http',
            RunTimeTicks: 36_000_000_000,
            SupportsDirectPlay: true,
            SupportsDirectStream: true,
            SupportsTranscoding: true
        };

        const state = playingState(MOVIE_A, flagshipSource, 'ps-4k');

        const stallNudge = reduceReceiver(
            state,
            { currentMediaTimeSec: 42, type: 'PlaybackStalled' },
            2_000
        );

        expect(stallNudge.state.recovery.stallNudgeUsed).toBe(true);
        expect(stallNudge.effects).toStrictEqual([
            { positionSec: 42.1, type: 'PlayerSeek' }
        ]);

        const audioErr = reduceReceiver(
            stallNudge.state,
            {
                currentMediaTimeSec: 42,
                detailedErrorCode: '301',
                recoverable: false,
                type: 'PlayerError'
            },
            2_100
        );

        expect(audioErr.state.phase).toBe('resolving');
        expect(audioErr.state.recovery.overrides.disableSurround).toBe(true);
        expect(
            audioErr.effects.find((e) => e.type === 'ResolvePlayback')
        ).toMatchObject({
            options: { startPositionTicks: 420_000_000 }
        });

        const readyAfterAudio = reduceReceiver(
            audioErr.state,
            {
                currentMediaTimeSec: 42,
                generation: audioErr.state.loadGeneration,
                item: MOVIE_A,
                loadSpec: buildMediaLoadSpec(
                    'ps-4k-2',
                    MOVIE_A,
                    buildStreamInfo(
                        MOVIE_A,
                        flagshipSource,
                        420_000_000,
                        AUTH.serverAddress,
                        AUTH.accessToken
                    ),
                    AUTH.serverAddress
                ),
                mediaSource: flagshipSource,
                type: 'PlaybackReady'
            },
            2_200
        ).state;

        expect(readyAfterAudio.recovery.overrides.disableSurround).toBe(true);
        expect(readyAfterAudio.recovery.stallNudgeUsed).toBe(true);

        const secondStall = reduceReceiver(
            readyAfterAudio,
            { currentMediaTimeSec: 43, type: 'PlaybackStalled' },
            2_300
        );

        expect(secondStall.state.phase).toBe('resolving');
        expect(secondStall.state.recovery.overrides.disableDolbyVision).toBe(
            true
        );
        expect(secondStall.state.recovery.overrides.disableHdr).toBe(false);

        const hdrFallback = reduceReceiver(
            secondStall.state,
            {
                currentMediaTimeSec: 43,
                detailedErrorCode: '905',
                recoverable: false,
                type: 'PlayerError'
            },
            2_350
        );

        expect(hdrFallback.state.recovery.overrides.disableHdr).toBe(true);

        const hevcFallback = reduceReceiver(
            hdrFallback.state,
            {
                currentMediaTimeSec: 43,
                detailedErrorCode: '905',
                recoverable: false,
                type: 'PlayerError'
            },
            2_400
        );

        expect(hevcFallback.state.recovery.overrides.disableHevc).toBe(true);
        expect(hevcFallback.state.recovery.overrides.disableAv1).toBe(true);

        const forceTx = reduceReceiver(
            hevcFallback.state,
            {
                currentMediaTimeSec: 43,
                detailedErrorCode: '905',
                recoverable: false,
                type: 'PlayerError'
            },
            2_500
        );

        expect(forceTx.state.recovery.usedForceTranscode).toBe(true);
        expect(
            forceTx.effects.find((e) => e.type === 'ResolvePlayback')
        ).toMatchObject({
            options: { forceTranscode: true }
        });

        const exhausted = reduceReceiver(
            forceTx.state,
            {
                currentMediaTimeSec: 43,
                detailedErrorCode: '905',
                recoverable: false,
                type: 'PlayerError'
            },
            2_600
        );

        expect(exhausted.state.phase).toBe('idle');
        expect(exhausted.state.errorBanner).toBe('Playback failed (905)');
        expect(exhausted.effects).toContainEqual({
            type: 'ClearClientSubtitle'
        });
        expect(exhausted.effects).toContainEqual({
            type: 'ClearTrickplayCache'
        });

        const hdrRangeAv1Source: MediaSourceInfo = {
            Container: 'mp4',
            Id: 'src-av1',
            MediaStreams: [{ Codec: 'av1', Type: 'Video', VideoRange: 'HDR' }],
            Protocol: 'Http',
            SupportsDirectPlay: true
        };
        const av1State = playingState(MOVIE_B, hdrRangeAv1Source, 'ps-av1');
        const av1Err = reduceReceiver(
            av1State,
            {
                currentMediaTimeSec: 10,
                detailedErrorCode: '905',
                recoverable: false,
                type: 'PlayerError'
            },
            3_000
        );

        expect(av1Err.state.recovery.overrides.disableHdr).toBe(true);

        const h265Source: MediaSourceInfo = {
            Container: 'mp4',
            Id: 'src-h265',
            MediaStreams: [{ Codec: 'h265', Type: 'Video' }],
            Protocol: 'Http',
            SupportsDirectPlay: true
        };
        const h265Err = reduceReceiver(
            playingState(MOVIE_B, h265Source, 'ps-h265'),
            {
                currentMediaTimeSec: 10,
                detailedErrorCode: '905',
                recoverable: false,
                type: 'PlayerError'
            },
            3_100
        );

        expect(h265Err.state.recovery.overrides.disableHevc).toBe(true);

        const sdrStereoTranscode: MediaSourceInfo = {
            Bitrate: 65_426_973,
            Container: 'mkv',
            DefaultAudioStreamIndex: 1,
            Id: 'src-grinch-sdr',
            MediaStreams: [
                {
                    BitRate: 60_524_721,
                    Codec: 'hevc',
                    Height: 2160,
                    Index: 0,
                    Type: 'Video',
                    VideoRangeType: 'HDR10',
                    Width: 3840
                },
                {
                    BitRate: 4_288_624,
                    Channels: 8,
                    Codec: 'truehd',
                    Index: 1,
                    Type: 'Audio'
                }
            ],
            SupportsDirectPlay: false,
            SupportsDirectStream: false,
            SupportsTranscoding: true,
            TranscodingContainer: 'mp4',
            TranscodingSubProtocol: 'hls',
            TranscodingUrl:
                '/videos/movie-a/main.m3u8?VideoCodec=hevc,h264&AudioCodec=aac&VideoBitrate=35711376&AudioBitrate=4288624&hevc-rangetype=SDR&aac-audiochannels=2&TranscodeReasons=AudioCodecNotSupported,ContainerBitrateExceedsLimit'
        };
        const alreadySdrStereo = playingState(
            MOVIE_A,
            sdrStereoTranscode,
            'ps-sdr-stereo'
        );

        const sdrStereoAudioErr = reduceReceiver(
            alreadySdrStereo,
            {
                currentMediaTimeSec: 20,
                detailedErrorCode: '301',
                recoverable: false,
                type: 'PlayerError'
            },
            3_200
        );

        expect(sdrStereoAudioErr.state.recovery.overrides.disableSurround).toBe(
            false
        );
        expect(sdrStereoAudioErr.state.recovery.overrides.disableHdr).toBe(
            false
        );
        expect(sdrStereoAudioErr.state.recovery.overrides.disableHevc).toBe(
            true
        );

        const h264SdrStereo: MediaSourceInfo = {
            ...sdrStereoTranscode,
            TranscodingUrl:
                '/videos/movie-a/main.m3u8?VideoCodec=h264&AudioCodec=aac&aac-audiochannels=2&TranscodeReasons=VideoCodecNotSupported,AudioCodecNotSupported'
        };
        const alreadyH264Sdr = playingState(
            MOVIE_A,
            h264SdrStereo,
            'ps-h264-sdr'
        );
        const exhaustedImmediately = reduceReceiver(
            alreadyH264Sdr,
            {
                currentMediaTimeSec: 25,
                detailedErrorCode: '905',
                recoverable: false,
                type: 'PlayerError'
            },
            3_300
        );

        expect(exhaustedImmediately.state.phase).toBe('idle');
        expect(exhaustedImmediately.state.errorBanner).toBe(
            'Playback failed (905)'
        );

        const itemWithoutMediaSourceErr = reduceReceiver(
            {
                ...alreadyH264Sdr,
                session: {
                    ...alreadyH264Sdr.session,
                    mediaSource: null
                }
            },
            {
                currentMediaTimeSec: 12,
                detailedErrorCode: '905',
                recoverable: false,
                type: 'PlayerError'
            },
            3_400
        );

        expect(itemWithoutMediaSourceErr.state.phase).toBe('idle');
        expect(itemWithoutMediaSourceErr.state.errorBanner).toBe(
            'Playback failed (905)'
        );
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

    test('handles MKV font attachments, ClientSubtitleLoadFailed recovery, locale auth, SyncPlay, and STREAM_TRANSFER ResumeSessionRequested', () => {
        const fontAttachments = [
            {
                Codec: 'ttf',
                DeliveryUrl: '/Videos/movie-a/src-ass/Attachments/0',
                FileName: 'OpenSans.ttf',
                Index: 0,
                MimeType: 'application/x-truetype-font'
            }
        ];
        const assWithFontsSource: MediaSourceInfo = {
            Container: 'mkv',
            DefaultSubtitleStreamIndex: 6,
            Id: 'src-ass',
            MediaAttachments: fontAttachments,
            MediaStreams: [
                {
                    Codec: 'ass',
                    DeliveryMethod: 'External',
                    DeliveryUrl: '/subs/jp.ass',
                    Index: 6,
                    Type: 'Subtitle'
                },
                {
                    Codec: 'pgssub',
                    DeliveryMethod: 'External',
                    DeliveryUrl: '/subs/en.sup',
                    Index: 5,
                    Type: 'Subtitle'
                }
            ],
            Protocol: 'Http',
            SupportsDirectPlay: true
        };

        const authedLocale = reduceReceiver(
            createInitialState(),
            {
                auth: AUTH,
                locale: 'fr-CA',
                type: 'Authenticate'
            },
            1_000
        );

        expect(authedLocale.state.locale).toBe('fr');
        expect(authedLocale.effects).toContainEqual({
            auth: AUTH,
            type: 'ConnectWebSocket'
        });

        const readyAss = reduceReceiver(
            {
                ...authedLocale.state,
                loadGeneration: 1
            },
            {
                currentMediaTimeSec: 0,
                generation: 1,
                item: MOVIE_A,
                loadSpec: buildMediaLoadSpec(
                    'ps-ass',
                    MOVIE_A,
                    buildStreamInfo(
                        MOVIE_A,
                        assWithFontsSource,
                        0,
                        AUTH.serverAddress,
                        AUTH.accessToken
                    ),
                    AUTH.serverAddress
                ),
                mediaSource: assWithFontsSource,
                type: 'PlaybackReady'
            },
            1_100
        );

        expect(readyAss.effects).toContainEqual({
            attachments: fontAttachments,
            itemId: 'movie-a',
            mediaSourceId: 'src-ass',
            type: 'LoadFontAttachments'
        });

        const switchToPgs = reduceReceiver(
            readyAss.state,
            {
                currentMediaTimeSec: 10,
                index: 5,
                type: 'SetSubtitleStreamIndexRequested'
            },
            1_200
        );

        expect(switchToPgs.effects).toContainEqual({
            type: 'ClearFontAttachments'
        });

        const switchBackToAss = reduceReceiver(
            switchToPgs.state,
            {
                currentMediaTimeSec: 12,
                index: 6,
                type: 'SetSubtitleStreamIndexRequested'
            },
            1_300
        );

        expect(switchBackToAss.effects).toContainEqual({
            attachments: fontAttachments,
            itemId: 'movie-a',
            mediaSourceId: 'src-ass',
            type: 'LoadFontAttachments'
        });

        expect(
            reduceReceiver(
                createInitialState(),
                { currentMediaTimeSec: 0, type: 'ClientSubtitleLoadFailed' },
                1_350
            ).effects
        ).toStrictEqual([]);

        const subFailedRecovery = reduceReceiver(
            switchBackToAss.state,
            { currentMediaTimeSec: 15, type: 'ClientSubtitleLoadFailed' },
            1_400
        );

        expect(subFailedRecovery.state.phase).toBe('resolving');
        expect(
            subFailedRecovery.state.recovery.overrides.disableClientSubtitles
        ).toBe(true);
        expect(
            subFailedRecovery.state.recovery.overrides.disableDolbyVision
        ).toBe(false);
        expect(subFailedRecovery.state.recovery.overrides.disableHdr).toBe(
            false
        );
        expect(subFailedRecovery.effects[0]).toStrictEqual({
            type: 'ClearClientSubtitle'
        });
        expect(subFailedRecovery.effects[1]).toStrictEqual({
            type: 'ClearFontAttachments'
        });
        expect(subFailedRecovery.effects[2]).toStrictEqual({
            type: 'StopBackdropRotation'
        });
        expect(subFailedRecovery.effects[3]).toMatchObject({
            options: { startPositionTicks: 150_000_000 },
            type: 'ResolvePlayback'
        });

        const unauthNoStreamsSubFail = reduceReceiver(
            {
                ...switchBackToAss.state,
                auth: null,
                session: {
                    ...switchBackToAss.state.session,
                    hasActiveClientSubtitle: false,
                    mediaSource: null,
                    subtitleStreamIndex: 6
                }
            },
            { currentMediaTimeSec: 15, type: 'ClientSubtitleLoadFailed' },
            1_410
        );

        expect(unauthNoStreamsSubFail.state.phase).toBe('loading');
        expect(unauthNoStreamsSubFail.state.recovery.usedForceTranscode).toBe(
            false
        );
        expect(unauthNoStreamsSubFail.effects).toStrictEqual([
            { type: 'ClearClientSubtitle' },
            { type: 'ClearFontAttachments' }
        ]);

        const unauthPlayerError = reduceReceiver(
            {
                ...switchBackToAss.state,
                auth: null,
                session: {
                    ...switchBackToAss.state.session,
                    hasActiveClientSubtitle: false,
                    mediaSource: null,
                    subtitleStreamIndex: 6
                }
            },
            {
                currentMediaTimeSec: 15,
                detailedErrorCode: '905',
                recoverable: false,
                type: 'PlayerError'
            },
            1_415
        );

        expect(unauthPlayerError.state.recovery.usedForceTranscode).toBe(true);

        const syncJoined = reduceReceiver(
            switchBackToAss.state,
            { groupId: 'sync-group-1', type: 'SyncPlayStateChanged' },
            1_500
        );

        expect(syncJoined.state.syncPlayGroupId).toBe('sync-group-1');

        const syncLeft = reduceReceiver(
            syncJoined.state,
            { groupId: null, type: 'SyncPlayStateChanged' },
            1_510
        );

        expect(syncLeft.state.syncPlayGroupId).toBeNull();

        const resumed = reduceReceiver(
            createInitialState(),
            {
                transferState: {
                    auth: AUTH,
                    currentIndex: 1,
                    playbackRate: 1.5,
                    preferences: {
                        ...createInitialState().preferences,
                        showStatsOverlay: true
                    },
                    queueItems: [MOVIE_A, MOVIE_B],
                    repeatMode: 'RepeatAll',
                    startPositionTicks: 900_000_000
                },
                type: 'ResumeSessionRequested'
            },
            2_000
        );

        expect(resumed.state.auth).toBe(AUTH);
        expect(resumed.state.phase).toBe('resolving');
        expect(resumed.state.playbackRate).toBe(1.5);
        expect(resumed.state.repeatMode).toBe('RepeatAll');
        expect(resumed.state.statsVisible).toBe(true);
        expect(resumed.state.queue.currentIndex).toBe(1);
        expect(resumed.effects).toStrictEqual([
            ...CANCEL_ERROR_TIMERS,
            { profile: 'balanced', type: 'ApplyBufferProfile' },
            { auth: AUTH, type: 'ConnectWebSocket' },
            {
                serverKey: 'https://jellyfin.example|token-1',
                type: 'ReportCapabilities'
            },
            {
                currentIndex: 1,
                items: [MOVIE_A, MOVIE_B],
                type: 'SyncCastQueue'
            },
            { type: 'StopBackdropRotation' },
            {
                generation: 1,
                item: MOVIE_B,
                options: {
                    items: [MOVIE_A, MOVIE_B],
                    startIndex: 1,
                    startPositionTicks: 900_000_000
                },
                skipItemLookup: false,
                type: 'ResolvePlayback'
            }
        ]);

        const resumedEmpty = reduceReceiver(
            createInitialState(),
            {
                transferState: {
                    auth: AUTH,
                    currentIndex: 0,
                    playbackRate: 1,
                    preferences: createInitialState().preferences,
                    queueItems: [],
                    repeatMode: 'RepeatNone',
                    startPositionTicks: -10
                },
                type: 'ResumeSessionRequested'
            },
            2_100
        );

        expect(resumedEmpty.state.phase).toBe('idle');
        expect(resumedEmpty.effects).toStrictEqual([
            ...CANCEL_ERROR_TIMERS,
            { profile: 'balanced', type: 'ApplyBufferProfile' },
            { auth: AUTH, type: 'ConnectWebSocket' },
            {
                serverKey: 'https://jellyfin.example|token-1',
                type: 'ReportCapabilities'
            },
            {
                currentIndex: -1,
                items: [],
                type: 'SyncCastQueue'
            }
        ]);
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
                    mediaSource: epSource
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

    test('never downgrades DV/HDR/HEVC or kills playback on ClientSubtitleLoadFailed and escalates non-seekable PlaybackStalled directly', () => {
        const dvAssSource: MediaSourceInfo = {
            Container: 'mkv',
            DefaultSubtitleStreamIndex: 6,
            Id: 'src-dv-ass',
            MediaStreams: [
                {
                    Codec: 'hevc',
                    Height: 2160,
                    Index: 0,
                    Type: 'Video',
                    VideoRangeType: 'DOVIWithHDR10',
                    Width: 3840
                },
                {
                    Codec: 'ass',
                    DeliveryMethod: 'External',
                    DeliveryUrl: '/subs/jp.ass',
                    Index: 6,
                    Type: 'Subtitle'
                }
            ],
            Protocol: 'Http',
            SupportsDirectPlay: true
        };
        const dvPlaying = playingState(MOVIE_A, dvAssSource, 'ps-dv-ass');

        const firstSubFail = reduceReceiver(
            dvPlaying,
            { currentMediaTimeSec: 20, type: 'ClientSubtitleLoadFailed' },
            1_000
        );

        expect(firstSubFail.state.phase).toBe('resolving');
        expect(
            firstSubFail.state.recovery.overrides.disableClientSubtitles
        ).toBe(true);
        expect(firstSubFail.state.recovery.overrides.disableDolbyVision).toBe(
            false
        );

        const reloadedWithSubDisabled = reduceReceiver(
            firstSubFail.state,
            {
                currentMediaTimeSec: 20,
                generation: firstSubFail.state.loadGeneration,
                item: MOVIE_A,
                loadSpec: buildMediaLoadSpec(
                    'ps-dv-sub-reload',
                    MOVIE_A,
                    buildStreamInfo(
                        MOVIE_A,
                        dvAssSource,
                        200_000_000,
                        AUTH.serverAddress,
                        AUTH.accessToken
                    ),
                    AUTH.serverAddress
                ),
                mediaSource: dvAssSource,
                type: 'PlaybackReady'
            },
            1_050
        ).state;
        const resumedWithSubDisabled = reduceReceiver(
            reloadedWithSubDisabled,
            { currentMediaTimeSec: 20, type: 'PlayerPlaying' },
            1_100
        ).state;
        const secondSubFail = reduceReceiver(
            resumedWithSubDisabled,
            { currentMediaTimeSec: 22, type: 'ClientSubtitleLoadFailed' },
            1_200
        );

        expect(secondSubFail.state).toBe(resumedWithSubDisabled);
        expect(secondSubFail.state.phase).toBe('playing');
        expect(secondSubFail.state.recovery.overrides.disableDolbyVision).toBe(
            false
        );
        expect(secondSubFail.state.recovery.overrides.disableHdr).toBe(false);
        expect(secondSubFail.state.recovery.overrides.disableHevc).toBe(false);
        expect(secondSubFail.state.recovery.usedForceTranscode).toBe(false);
        expect(secondSubFail.effects).toStrictEqual([
            { type: 'ClearClientSubtitle' },
            { type: 'ClearFontAttachments' }
        ]);

        const nullItemSubFail = reduceReceiver(
            {
                ...dvPlaying,
                session: {
                    ...dvPlaying.session,
                    item: null
                }
            },
            { currentMediaTimeSec: 25, type: 'ClientSubtitleLoadFailed' },
            1_300
        );

        expect(nullItemSubFail.state.phase).toBe('playing');
        expect(nullItemSubFail.effects).toStrictEqual([
            { type: 'ClearClientSubtitle' },
            { type: 'ClearFontAttachments' }
        ]);

        const progStallSource: MediaSourceInfo = {
            Container: 'mkv',
            Id: 'src-prog-stall',
            MediaStreams: [
                {
                    Codec: 'hevc',
                    Height: 2160,
                    Index: 0,
                    Type: 'Video',
                    VideoRangeType: 'HDR10',
                    Width: 3840
                }
            ],
            RunTimeTicks: 3_600_000_000,
            SupportsDirectPlay: false,
            SupportsDirectStream: false,
            SupportsTranscoding: true,
            TranscodingContainer: 'mp4',
            TranscodingSubProtocol: 'http',
            TranscodingUrl: '/videos/movie-a/stream.mp4'
        };
        const progPlaying = playingState(MOVIE_A, progStallSource, 'ps-pstall');
        const firstProgStall = reduceReceiver(
            progPlaying,
            { currentMediaTimeSec: 30, type: 'PlaybackStalled' },
            2_000
        );

        expect(firstProgStall.state.recovery.stallNudgeUsed).toBe(false);
        expect(firstProgStall.state.phase).toBe('resolving');
        expect(firstProgStall.state.recovery.overrides.disableHdr).toBe(true);
        expect(
            firstProgStall.effects.some((e) => e.type === 'PlayerSeek')
        ).toBe(false);
        expect(
            firstProgStall.effects.some((e) => e.type === 'ResolvePlayback')
        ).toBe(true);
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
        expect(reauthedSameKey.state.errorBanner).toBeNull();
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
        expect(detailsReqFromErr.state.errorBanner).toBeNull();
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

        expect(identifyClearsErr.state.errorBanner).toBeNull();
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

        expect(joinedNamed.state.syncPlayGroupId).toBe('grp-1');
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

        expect(leftGroup.state.syncPlayGroupId).toBeNull();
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

    test('walks 4-step network retry backoff, 404/NoCompatibleStream auto-skip, ErrorScreenExpired, and OverlayTimerExpired while paused', () => {
        const authed = reduceReceiver(
            createInitialState(),
            { auth: AUTH, type: 'Authenticate' },
            1_000
        ).state;
        const playReq = reduceReceiver(
            authed,
            {
                mode: 'PlayNow',
                options: { items: [MOVIE_A, MOVIE_B] },
                type: 'PlayRequested'
            },
            1_100
        ).state;
        const resolved = reduceReceiver(
            playReq,
            {
                generation: playReq.loadGeneration,
                items: [MOVIE_A, MOVIE_B],
                options: { items: [MOVIE_A, MOVIE_B] },
                type: 'PlayItemsResolved'
            },
            1_200
        ).state;

        expect(
            reduceReceiver(resolved, { type: 'NetworkRetryTriggered' }, 1_210)
                .state
        ).toBe(resolved);

        const expectedDelays = [3_000, 6_000, 12_000, 20_000];
        let state = resolved;
        let clock = 2_000;

        for (let i = 0; i < expectedDelays.length; i += 1) {
            const delay = expectedDelays[i] ?? 0;
            const fail = reduceReceiver(
                state,
                {
                    errorCode: 'ConnectionFailed',
                    generation: state.loadGeneration,
                    isConnectionError: true,
                    type: 'PlaybackResolutionFailed'
                },
                clock
            );

            expect(fail.state.networkRetryAttempt).toBe(i + 1);
            expect(fail.state.recoveryError?.kind).toBe('network');
            expect(fail.state.recoveryError?.retryAttempt).toBe(i + 1);
            expect(fail.state.recoveryError?.maxRetries).toBe(4);
            expect(fail.state.recoveryError?.nextRetryAtMs).toBe(clock + delay);
            expect(fail.effects).toContainEqual({
                delayMs: delay,
                timerId: 'network_retry',
                type: 'ScheduleOverlayTimer'
            });

            clock += delay;

            const retried = reduceReceiver(
                fail.state,
                { type: 'NetworkRetryTriggered' },
                clock
            );

            expect(retried.state.phase).toBe('resolving');
            expect(retried.state.recoveryError).toBeNull();
            expect(retried.state.networkRetryAttempt).toBe(i + 1);
            expect(retried.effects).toContainEqual({
                type: 'StopBackdropRotation'
            });
            expect(
                retried.effects.find((e) => e.type === 'ResolvePlayback')
            ).toMatchObject({
                generation: retried.state.loadGeneration,
                item: MOVIE_A
            });
            state = retried.state;
        }

        const exhaustedNet = reduceReceiver(
            state,
            {
                errorCode: 'ConnectionTimedOut',
                generation: state.loadGeneration,
                isConnectionError: false,
                isTimeout: true,
                type: 'PlaybackResolutionFailed'
            },
            clock + 100
        );

        expect(exhaustedNet.state.networkRetryAttempt).toBe(0);
        expect(exhaustedNet.state.pendingItem).toBeNull();
        expect(exhaustedNet.state.recoveryError?.kind).toBe('network');
        expect(exhaustedNet.state.recoveryError?.nextRetryAtMs).toBeUndefined();
        expect(exhaustedNet.state.recoveryError?.autoReturnAtMs).toBe(
            clock + 100 + 60_000
        );
        expect(exhaustedNet.effects).toContainEqual({
            delayMs: 60_000,
            timerId: 'error_return',
            type: 'ScheduleOverlayTimer'
        });

        const netRetryNoItem = reduceReceiver(
            exhaustedNet.state,
            { type: 'NetworkRetryTriggered' },
            clock + 200
        );

        expect(netRetryNoItem.state.recoveryError).toBeNull();
        expect(netRetryNoItem.state.errorBanner).toBeNull();
        expect(netRetryNoItem.effects).toStrictEqual([]);

        const netRetryFromSession = reduceReceiver(
            {
                ...exhaustedNet.state,
                session: {
                    ...exhaustedNet.state.session,
                    item: MOVIE_B
                }
            },
            { type: 'NetworkRetryTriggered' },
            clock + 250
        );

        expect(netRetryFromSession.state.phase).toBe('resolving');
        expect(netRetryFromSession.state.pendingItem).toBe(MOVIE_B);

        const netFailNoPending = reduceReceiver(
            {
                ...resolved,
                pendingItem: null
            },
            {
                errorCode: 'Timeout',
                generation: resolved.loadGeneration,
                isConnectionError: false,
                isTimeout: true,
                type: 'PlaybackResolutionFailed'
            },
            clock + 300
        );

        expect(netFailNoPending.effects).toContainEqual({
            delayMs: 60_000,
            timerId: 'error_return',
            type: 'ScheduleOverlayTimer'
        });

        const notFoundWithNext = reduceReceiver(
            resolved,
            {
                errorCode: 'NotFound',
                generation: resolved.loadGeneration,
                httpStatus: 404,
                isConnectionError: false,
                type: 'PlaybackResolutionFailed'
            },
            50_000
        );

        expect(notFoundWithNext.state.recoveryError?.kind).toBe('not_found');
        expect(notFoundWithNext.state.recoveryError?.nextItemTitle).toBe(
            'Movie B'
        );
        expect(notFoundWithNext.state.recoveryError?.skipNextAtMs).toBe(55_000);
        expect(notFoundWithNext.effects).toContainEqual({
            delayMs: 5_000,
            timerId: 'skip_next',
            type: 'ScheduleOverlayTimer'
        });

        const beforeSkip = reduceReceiver(
            notFoundWithNext.state,
            { type: 'OverlayTimerExpired' },
            54_999
        );

        expect(beforeSkip.state).toBe(notFoundWithNext.state);

        const autoSkipped = reduceReceiver(
            notFoundWithNext.state,
            { type: 'OverlayTimerExpired' },
            55_000
        );

        expect(autoSkipped.state.phase).toBe('resolving');
        expect(autoSkipped.state.recoveryError).toBeNull();
        expect(autoSkipped.state.queue.currentIndex).toBe(1);
        expect(
            autoSkipped.effects.find((e) => e.type === 'ResolvePlayback')
        ).toMatchObject({ item: MOVIE_B });

        const skipWhenQueueCleared = reduceReceiver(
            {
                ...notFoundWithNext.state,
                queue: { currentIndex: -1, items: [] }
            },
            { type: 'OverlayTimerExpired' },
            55_000
        );

        expect(skipWhenQueueCleared.state.recoveryError).toBeNull();
        expect(skipWhenQueueCleared.effects).toStrictEqual([
            { type: 'StartBackdropRotation' }
        ]);

        const noSourceRepeatOne = reduceReceiver(
            {
                ...resolved,
                repeatMode: 'RepeatOne'
            },
            {
                errorCode: 'NO_PLAYABLE_SOURCE',
                generation: resolved.loadGeneration,
                isConnectionError: false,
                type: 'PlaybackResolutionFailed'
            },
            56_000
        );

        expect(
            noSourceRepeatOne.state.recoveryError?.skipNextAtMs
        ).toBeUndefined();
        expect(noSourceRepeatOne.effects).toContainEqual({
            delayMs: 60_000,
            timerId: 'error_return',
            type: 'ScheduleOverlayTimer'
        });

        const expiredAuthed = reduceReceiver(
            noSourceRepeatOne.state,
            { type: 'ErrorScreenExpired' },
            116_000
        );

        expect(expiredAuthed.state.recoveryError).toBeNull();
        expect(expiredAuthed.state.errorBanner).toBeNull();
        expect(expiredAuthed.effects).toStrictEqual([
            { type: 'StartBackdropRotation' }
        ]);

        const expiredNoop = reduceReceiver(
            expiredAuthed.state,
            { type: 'ErrorScreenExpired' },
            116_100
        );

        expect(expiredNoop.state).toBe(expiredAuthed.state);
        expect(expiredNoop.effects).toStrictEqual([]);

        const expiredUnauthBannerOnly = reduceReceiver(
            {
                ...createInitialState(),
                errorBanner: 'Stale error'
            },
            { type: 'ErrorScreenExpired' },
            116_200
        );

        expect(expiredUnauthBannerOnly.state.errorBanner).toBeNull();
        expect(expiredUnauthBannerOnly.effects).toStrictEqual([]);

        const activePlaying = playingState(MOVIE_A, DIRECT_SOURCE, 'ps-exp');

        expect(
            reduceReceiver(
                { ...activePlaying, errorBanner: 'ignored' },
                { type: 'ErrorScreenExpired' },
                116_300
            ).state.errorBanner
        ).toBe('ignored');

        const pausedWithOverlays: ReceiverState = {
            ...activePlaying,
            osdToast: Object.freeze({
                accent: 'frost',
                expiresAtMs: 120_000,
                kind: 'volume',
                label: 'Volume 50%'
            }),
            phase: 'paused',
            photoCaptionVisibleUntilMs: 121_000,
            segmentToast: Object.freeze({
                expiresAtMs: 122_000,
                label: 'Skipped Intro'
            }),
            syncPlay: Object.freeze({
                ...activePlaying.syncPlay,
                pendingSyncUntilMs: 123_000
            }),
            trickplayBlobUrl: 'blob:tile',
            trickplayPreview: Object.freeze({
                height: 180,
                offsetX: 0,
                offsetY: 0,
                tileIndex: 0,
                timestampSec: 10,
                url: 'https://jf/tile.jpg',
                width: 320
            }),
            trickplayVisibleUntilMs: 124_000
        };

        const tickBeforeAny = reduceReceiver(
            pausedWithOverlays,
            { type: 'OverlayTimerExpired' },
            119_500
        );

        expect(tickBeforeAny.state).toBe(pausedWithOverlays);

        const tickOsd = reduceReceiver(
            pausedWithOverlays,
            { type: 'OverlayTimerExpired' },
            120_000
        );

        expect(tickOsd.state.osdToast).toBeNull();
        expect(tickOsd.state.photoCaptionVisibleUntilMs).toBe(121_000);

        const tickCaption = reduceReceiver(
            tickOsd.state,
            { type: 'OverlayTimerExpired' },
            121_000
        );

        expect(tickCaption.state.photoCaptionVisibleUntilMs).toBe(0);
        expect(tickCaption.state.segmentToast).not.toBeNull();

        const tickSeg = reduceReceiver(
            tickCaption.state,
            { type: 'OverlayTimerExpired' },
            122_000
        );

        expect(tickSeg.state.segmentToast).toBeNull();
        expect(tickSeg.state.syncPlay.pendingSyncUntilMs).toBe(123_000);

        const tickSync = reduceReceiver(
            tickSeg.state,
            { type: 'OverlayTimerExpired' },
            123_000
        );

        expect(tickSync.state.syncPlay.pendingSyncUntilMs).toBeNull();
        expect(tickSync.state.trickplayPreview).not.toBeNull();

        const tickTrickplay = reduceReceiver(
            tickSync.state,
            { type: 'OverlayTimerExpired' },
            124_000
        );

        expect(tickTrickplay.state.trickplayPreview).toBeNull();
        expect(tickTrickplay.state.trickplayBlobUrl).toBeNull();
        expect(tickTrickplay.state.trickplayVisibleUntilMs).toBe(0);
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

    test('preserves pendingPlayOptions across network retries and guards stale DetailsLoaded after IdentifyRequested', () => {
        const authed = reduceReceiver(
            createInitialState(),
            { auth: AUTH, type: 'Authenticate' },
            1_000
        ).state;
        const richOptions = {
            audioStreamIndex: 2,
            items: [MOVIE_A, MOVIE_B],
            mediaSourceId: 'src-direct',
            startPositionTicks: 900_000_000,
            subtitleStreamIndex: 4
        };
        const playReq = reduceReceiver(
            authed,
            {
                mode: 'PlayNow',
                options: richOptions,
                type: 'PlayRequested'
            },
            1_100
        );

        expect(playReq.state.pendingPlayOptions).toBe(richOptions);

        const itemsResolved = reduceReceiver(
            playReq.state,
            {
                generation: playReq.state.loadGeneration,
                items: [MOVIE_A, MOVIE_B],
                options: richOptions,
                type: 'PlayItemsResolved'
            },
            1_150
        );

        expect(itemsResolved.state.pendingPlayOptions).toStrictEqual(
            richOptions
        );

        const netFail1 = reduceReceiver(
            itemsResolved.state,
            {
                errorCode: 'ConnectionFailed',
                generation: itemsResolved.state.loadGeneration,
                isConnectionError: true,
                type: 'PlaybackResolutionFailed'
            },
            1_200
        );

        expect(netFail1.state.pendingPlayOptions).toStrictEqual(richOptions);

        const retry1 = reduceReceiver(
            netFail1.state,
            { type: 'NetworkRetryTriggered' },
            4_200
        );

        expect(retry1.state.pendingPlayOptions).toStrictEqual(richOptions);
        expect(
            retry1.effects.find((e) => e.type === 'ResolvePlayback')
        ).toMatchObject({
            item: MOVIE_A,
            options: richOptions
        });

        const netFail2 = reduceReceiver(
            retry1.state,
            {
                errorCode: 'ConnectionTimedOut',
                generation: retry1.state.loadGeneration,
                isConnectionError: true,
                isTimeout: true,
                type: 'PlaybackResolutionFailed'
            },
            4_300
        );

        expect(netFail2.state.pendingPlayOptions).toStrictEqual(richOptions);

        const stoppedFromRetry = reduceReceiver(
            netFail2.state,
            { fromNativeCaf: false, type: 'StopRequested' },
            4_400
        );

        expect(stoppedFromRetry.state.pendingPlayOptions).toBeNull();
        expect(stoppedFromRetry.effects).toContainEqual({
            timerId: 'network_retry',
            type: 'CancelOverlayTimer'
        });

        const expiredFromRetry = reduceReceiver(
            netFail2.state,
            { type: 'ErrorScreenExpired' },
            4_500
        );

        expect(expiredFromRetry.state.pendingPlayOptions).toBeNull();

        const shutdownFromRetry = reduceReceiver(
            netFail2.state,
            { currentMediaTimeSec: 0, type: 'ShutdownRequested' },
            4_600
        );

        expect(shutdownFromRetry.state.pendingPlayOptions).toBeNull();

        const readyFromRetry = reduceReceiver(
            retry1.state,
            {
                currentMediaTimeSec: 0,
                generation: retry1.state.loadGeneration,
                item: MOVIE_A,
                loadSpec: buildMediaLoadSpec(
                    'ps-retry-ok',
                    MOVIE_A,
                    buildStreamInfo(
                        MOVIE_A,
                        DIRECT_SOURCE,
                        900_000_000,
                        AUTH.serverAddress,
                        AUTH.accessToken
                    ),
                    AUTH.serverAddress
                ),
                mediaSource: DIRECT_SOURCE,
                type: 'PlaybackReady'
            },
            4_700
        );

        expect(readyFromRetry.state.pendingPlayOptions).toBeNull();

        const retryFallbackOptions = reduceReceiver(
            {
                ...netFail1.state,
                pendingPlayOptions: null
            },
            { type: 'NetworkRetryTriggered' },
            4_800
        );

        expect(
            retryFallbackOptions.effects.find(
                (e) => e.type === 'ResolvePlayback'
            )
        ).toMatchObject({
            item: MOVIE_A,
            options: { items: [MOVIE_A] }
        });

        const detailsReq = reduceReceiver(
            authed,
            { itemId: 'movie-a', type: 'DisplayContentRequested' },
            5_000
        );

        expect(detailsReq.state.overlayIntent).toBe('details');

        const cancelledByIdentify = reduceReceiver(
            detailsReq.state,
            { currentMediaTimeSec: 0, type: 'IdentifyRequested' },
            5_100
        );

        expect(cancelledByIdentify.state.overlayIntent).toBe('waiting');

        const staleDetailsLoaded = reduceReceiver(
            cancelledByIdentify.state,
            {
                details: {
                    backdropUrl: null,
                    item: MOVIE_A,
                    logoUrl: null,
                    posterUrl: null
                },
                type: 'DetailsLoaded'
            },
            5_200
        );

        expect(staleDetailsLoaded.state).toBe(cancelledByIdentify.state);
        expect(staleDetailsLoaded.state.overlayIntent).toBe('waiting');
        expect(staleDetailsLoaded.state.details).toBeNull();
        expect(staleDetailsLoaded.effects).toStrictEqual([]);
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

    test('skips +0.1s stall seek nudge before hasRenderedFirstFrame and preserves post-first-frame nudge-then-recover sequence', () => {
        const transcodeHls4kSource: MediaSourceInfo = {
            Container: 'mkv',
            Id: 'src-4k-hls-tx',
            MediaStreams: [
                {
                    Codec: 'hevc',
                    Height: 2160,
                    Index: 0,
                    Type: 'Video',
                    VideoRangeType: 'DOVIWithHDR10',
                    Width: 3840
                }
            ],
            RunTimeTicks: 36_000_000_000,
            SupportsDirectPlay: false,
            SupportsDirectStream: false,
            SupportsTranscoding: true,
            TranscodingContainer: 'mp4',
            TranscodingSubProtocol: 'hls',
            TranscodingUrl: '/videos/movie-a/main.m3u8'
        };

        let coldStart = reduceReceiver(
            createInitialState(),
            { auth: AUTH, type: 'Authenticate' },
            1_000
        ).state;

        coldStart = reduceReceiver(
            coldStart,
            {
                mode: 'PlayNow',
                options: { items: [MOVIE_A] },
                type: 'PlayRequested'
            },
            1_100
        ).state;
        coldStart = reduceReceiver(
            coldStart,
            {
                generation: coldStart.loadGeneration,
                items: [MOVIE_A],
                options: { items: [MOVIE_A] },
                type: 'PlayItemsResolved'
            },
            1_200
        ).state;

        const coldStream = buildStreamInfo(
            MOVIE_A,
            transcodeHls4kSource,
            0,
            AUTH.serverAddress,
            AUTH.accessToken
        );

        coldStart = reduceReceiver(
            coldStart,
            {
                currentMediaTimeSec: 0,
                generation: coldStart.loadGeneration,
                item: MOVIE_A,
                loadSpec: buildMediaLoadSpec(
                    'ps-cold-tx',
                    MOVIE_A,
                    coldStream,
                    AUTH.serverAddress
                ),
                mediaSource: transcodeHls4kSource,
                type: 'PlaybackReady'
            },
            1_300
        ).state;
        coldStart = reduceReceiver(
            coldStart,
            { type: 'PlayerBuffering' },
            1_400
        ).state;

        expect(coldStart.hasRenderedFirstFrame).toBe(false);
        expect(coldStart.session.canClientSeek).toBe(true);
        expect(coldStart.recovery.stallNudgeUsed).toBe(false);

        const coldStall = reduceReceiver(
            coldStart,
            { currentMediaTimeSec: 0, type: 'PlaybackStalled' },
            31_400
        );

        expect(coldStall.state.recovery.stallNudgeUsed).toBe(false);
        expect(coldStall.effects.some((e) => e.type === 'PlayerSeek')).toBe(
            false
        );
        expect(coldStall.state.phase).toBe('resolving');
        expect(coldStall.state.recovery.overrides.disableDolbyVision).toBe(
            true
        );
        expect(
            coldStall.effects.some((e) => e.type === 'ResolvePlayback')
        ).toBe(true);

        const postFirstFrame = reduceReceiver(
            reduceReceiver(
                coldStart,
                { currentMediaTimeSec: 0, type: 'PlayerPlaying' },
                2_000
            ).state,
            { type: 'PlayerBuffering' },
            10_000
        ).state;

        expect(postFirstFrame.hasRenderedFirstFrame).toBe(true);
        expect(postFirstFrame.session.canClientSeek).toBe(true);
        expect(postFirstFrame.recovery.stallNudgeUsed).toBe(false);

        const firstMidStall = reduceReceiver(
            postFirstFrame,
            { currentMediaTimeSec: 18, type: 'PlaybackStalled' },
            25_000
        );

        expect(firstMidStall.state.recovery.stallNudgeUsed).toBe(true);
        expect(firstMidStall.state.phase).toBe('buffering');
        expect(firstMidStall.effects).toStrictEqual([
            { positionSec: 18.1, type: 'PlayerSeek' }
        ]);

        const secondMidStall = reduceReceiver(
            firstMidStall.state,
            { currentMediaTimeSec: 18.1, type: 'PlaybackStalled' },
            40_000
        );

        expect(secondMidStall.state.phase).toBe('resolving');
        expect(secondMidStall.state.recovery.overrides.disableDolbyVision).toBe(
            true
        );
        expect(
            secondMidStall.effects.some((e) => e.type === 'PlayerSeek')
        ).toBe(false);
        expect(
            secondMidStall.effects.some((e) => e.type === 'ResolvePlayback')
        ).toBe(true);

        // Mid-playback stream reload (hasRenderedFirstFrame === true, isChangingStream === true) skips +0.1s PlayerSeek nudge and escalates directly
        const playingForReload = reduceReceiver(
            coldStart,
            { currentMediaTimeSec: 0, type: 'PlayerPlaying' },
            2_000
        ).state;
        const reloadRequested = reduceReceiver(
            playingForReload,
            {
                currentMediaTimeSec: 45,
                index: 2,
                type: 'SetAudioStreamIndexRequested'
            },
            3_000
        ).state;
        const reloadStream = buildStreamInfo(
            MOVIE_A,
            transcodeHls4kSource,
            450_000_000,
            AUTH.serverAddress,
            AUTH.accessToken
        );
        const reloadCommitted = reduceReceiver(
            reloadRequested,
            {
                currentMediaTimeSec: 45,
                generation: reloadRequested.loadGeneration,
                item: MOVIE_A,
                loadSpec: buildMediaLoadSpec(
                    'ps-reload-tx',
                    MOVIE_A,
                    reloadStream,
                    AUTH.serverAddress
                ),
                mediaSource: transcodeHls4kSource,
                type: 'PlaybackReady'
            },
            3_100
        ).state;
        const reloadBuffering = reduceReceiver(
            reloadCommitted,
            { type: 'PlayerBuffering' },
            3_200
        ).state;

        expect(reloadBuffering.hasRenderedFirstFrame).toBe(true);
        expect(reloadBuffering.session.isChangingStream).toBe(true);
        expect(reloadBuffering.session.canClientSeek).toBe(true);
        expect(reloadBuffering.recovery.stallNudgeUsed).toBe(false);

        const reloadStall = reduceReceiver(
            reloadBuffering,
            { currentMediaTimeSec: 0, type: 'PlaybackStalled' },
            33_200
        );

        expect(reloadStall.state.recovery.stallNudgeUsed).toBe(false);
        expect(reloadStall.effects.some((e) => e.type === 'PlayerSeek')).toBe(
            false
        );
        expect(reloadStall.state.phase).toBe('resolving');
        expect(reloadStall.state.recovery.overrides.disableDolbyVision).toBe(
            true
        );
        expect(
            reloadStall.effects.some((e) => e.type === 'ResolvePlayback')
        ).toBe(true);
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
        const withPrefetch = reduceReceiver(
            reduceReceiver(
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
            ).state,
            {
                prefetched: {
                    item: ep2,
                    itemId: 'p03-ep-2',
                    loadSpec: ep2LoadSpec,
                    mediaSource: epSource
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
        expect(http504Timeout.state.errorBanner).toContain('HTTP 504');
    });
});
