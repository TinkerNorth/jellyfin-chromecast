import { describe, expect, test } from 'vitest';
import type { JellyfinAuthContext } from '../../jellyfin/client';
import type { JellyfinItem, MediaSourceInfo } from '../../jellyfin/types';
import { buildStreamInfo } from '../mediaSource';
import { buildMediaLoadSpec } from '../metadata';
import { reduceReceiver } from '../reducer';
import { createInitialState, type ReceiverState } from '../state';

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
        expect(subOn.effects).toStrictEqual([
            { appearance: null, trackIndex: 2, type: 'ApplyTextTrack' }
        ]);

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
        expect(subOff.effects).toStrictEqual([
            { appearance: null, trackIndex: null, type: 'ApplyTextTrack' }
        ]);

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
        ).toStrictEqual([{ type: 'StartBackdropRotation' }]);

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
        expect(shuf.effects[1]?.type).toBe('ResolveShuffle');

        const mix = reduceReceiver(
            authState,
            {
                item: MOVIE_A,
                options: { items: [MOVIE_A] },
                type: 'InstantMixRequested'
            },
            400
        );

        expect(mix.effects[1]?.type).toBe('ResolveInstantMix');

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

        expect(connFail.effects[0]).toStrictEqual({
            message: { message: '', type: 'connectionerror' },
            type: 'BroadcastBus'
        });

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

        const bd = reduceReceiver(
            eosIdle.state,
            {
                backdrop: { imageUrl: 'https://jf.local/b.jpg', title: 'B' },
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
        const activeShutdown = reduceReceiver(
            activeState,
            { currentMediaTimeSec: 25, type: 'ShutdownRequested' },
            2_000
        );

        expect(activeShutdown.state.phase).toBe('idle');
        expect(activeShutdown.state.overlayIntent).toBe('waiting');
        expect(activeShutdown.state.details).toBeNull();
        expect(activeShutdown.state.pendingItem).toBeNull();
        expect(activeShutdown.state.queue.items).toStrictEqual([]);
        expect(activeShutdown.state.session.itemId).toBeNull();
        expect(activeShutdown.state.loadGeneration).toBe(preShutdownGen + 1);
        expect(activeShutdown.effects).toHaveLength(4);
        expect(activeShutdown.effects[0]).toStrictEqual({
            type: 'StopBackdropRotation'
        });
        expect(activeShutdown.effects[1]).toStrictEqual({
            type: 'StopTranscoderPing'
        });
        expect(activeShutdown.effects[2]).toMatchObject({
            keepalive: true,
            params: {
                IsPaused: false,
                ItemId: 'movie-a',
                PlaySessionId: 'ps-prog-shutdown',
                PositionTicks: 850_000_000
            },
            type: 'ReportStopped'
        });
        expect(activeShutdown.effects[3]).toStrictEqual({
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

        expect(pausedShutdown.effects[2]).toMatchObject({
            keepalive: true,
            params: { IsPaused: true, PositionTicks: 400_000_000 },
            type: 'ReportStopped'
        });
        expect(pausedShutdown.effects[3]).toStrictEqual({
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
            'StopBackdropRotation',
            'StopTranscoderPing',
            'ReportStopped'
        ]);

        const idleWithDetails = reduceReceiver(
            createInitialState(),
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
            { type: 'StopBackdropRotation' },
            { type: 'StopTranscoderPing' }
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
            { type: 'StopBackdropRotation' },
            { type: 'StopTranscoderPing' }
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
            { type: 'StopTranscoderPing' },
            { playSessionId: 'ps-prog2', type: 'StopActiveEncodings' }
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
        expect(idlePlayingEvent.effects).toStrictEqual([
            { type: 'StopBackdropRotation' }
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
            { type: 'StopTranscoderPing' },
            {
                message: { message: 'PlaybackError', type: 'playbackerror' },
                type: 'BroadcastBus'
            }
        ]);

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
        ).toBe(true);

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

        expect(emptyResolveWhileActive.state.phase).toBe('playing');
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

        expect(volUntyped.effects[0]).toMatchObject({
            type: 'ReportProgress'
        });
        expect(
            'NextMediaType' in
                (
                    volUntyped.effects[0] as Extract<
                        (typeof volUntyped.effects)[number],
                        { type: 'ReportProgress' }
                    >
                ).senderData
        ).toBe(false);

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
            { type: 'StopTranscoderPing' },
            {
                message: { message: 'PlaybackError', type: 'playbackerror' },
                type: 'BroadcastBus'
            }
        ]);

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
        expect(activePlaybackFail.state.session.isChangingStream).toBe(false);
        expect(activePlaybackFail.effects).toStrictEqual([
            {
                message: {
                    message: 'NoCompatibleStream',
                    type: 'playbackerror'
                },
                type: 'BroadcastBus'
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
                audioStreamIndex: undefined,
                liveStreamId: undefined,
                mediaSourceId: undefined,
                startPositionTicks: 200_000_000,
                subtitleStreamIndex: undefined
            }
        });
    });
});
