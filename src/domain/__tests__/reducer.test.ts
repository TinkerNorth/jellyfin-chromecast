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
            },
            {
                type: 'FetchPreferences'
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
            { appearance: null, trackIndex: 2, type: 'ApplyTextTrack' },
            { type: 'ClearClientSubtitle' }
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
            { appearance: null, trackIndex: null, type: 'ApplyTextTrack' },
            { type: 'ClearClientSubtitle' }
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

        expect(connFail.state.errorBanner).toBe(
            'HTTPS connection to Jellyfin failed. Verify a publicly trusted certificate (not self-signed) and CORS.'
        );
        expect(connFail.effects).toStrictEqual([
            { type: 'StopTranscoderPing' },
            { type: 'ClearClientSubtitle' },
            { type: 'ClearTrickplayCache' },
            {
                message: {
                    message:
                        'HTTPS connection to Jellyfin failed. Verify a publicly trusted certificate (not self-signed) and CORS.',
                    type: 'connectionerror'
                },
                type: 'BroadcastBus'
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
        expect(activeShutdown.effects).toHaveLength(6);
        expect(activeShutdown.effects[0]).toStrictEqual({
            type: 'StopBackdropRotation'
        });
        expect(activeShutdown.effects[1]).toStrictEqual({
            type: 'StopTranscoderPing'
        });
        expect(activeShutdown.effects[2]).toStrictEqual({
            type: 'ClearClientSubtitle'
        });
        expect(activeShutdown.effects[3]).toStrictEqual({
            type: 'ClearTrickplayCache'
        });
        expect(activeShutdown.effects[4]).toMatchObject({
            keepalive: true,
            params: {
                IsPaused: false,
                ItemId: 'movie-a',
                PlaySessionId: 'ps-prog-shutdown',
                PositionTicks: 850_000_000
            },
            type: 'ReportStopped'
        });
        expect(activeShutdown.effects[5]).toStrictEqual({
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

        expect(pausedShutdown.effects[4]).toMatchObject({
            keepalive: true,
            params: { IsPaused: true, PositionTicks: 400_000_000 },
            type: 'ReportStopped'
        });
        expect(pausedShutdown.effects[5]).toStrictEqual({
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
            'ClearClientSubtitle',
            'ClearTrickplayCache',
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
            { type: 'StopTranscoderPing' },
            { type: 'ClearClientSubtitle' },
            { type: 'ClearTrickplayCache' }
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
            { type: 'StopTranscoderPing' },
            { type: 'ClearClientSubtitle' },
            { type: 'ClearTrickplayCache' }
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
            { type: 'ClearClientSubtitle' },
            { type: 'ClearTrickplayCache' },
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
            { type: 'ClearClientSubtitle' },
            { type: 'ClearTrickplayCache' },
            {
                message: { message: 'PlaybackError', type: 'playbackerror' },
                type: 'BroadcastBus'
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
            },
            {
                type: 'FetchPreferences'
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
            { type: 'ClearClientSubtitle' },
            { type: 'ClearTrickplayCache' },
            {
                message: { message: 'PlaybackError', type: 'playbackerror' },
                type: 'BroadcastBus'
            }
        ]);
        expect(directFallbackFailed.state.errorBanner).toBe(
            'Playback failed (MediaError)'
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
            { type: 'StopTranscoderPing' },
            { type: 'ClearClientSubtitle' },
            { type: 'ClearTrickplayCache' },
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

        // Authenticated PreferencesLoaded and UpdatePreferencesRequested re-report capabilities only when profile overrides change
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

        expect(prefsUiOnly.effects).toStrictEqual([]);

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
                serverKey: `${AUTH.serverAddress}|${AUTH.accessToken}`,
                type: 'ReportCapabilities'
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

        expect(loadSpec.tracks.map((t) => t.trackId)).toStrictEqual([2]);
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

        expect(readyPgs.state.mediaBadgesVisibleUntilMs).toBe(5_800);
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
        expect(switchToAss.effects).toStrictEqual([
            { appearance: null, trackIndex: null, type: 'ApplyTextTrack' },
            {
                format: 'ass',
                type: 'LoadClientSubtitle',
                url: 'https://jellyfin.example/subs/jp.ass'
            }
        ]);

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
        expect(switchToVtt.effects).toStrictEqual([
            { appearance: null, trackIndex: 2, type: 'ApplyTextTrack' },
            { type: 'ClearClientSubtitle' }
        ]);

        const loadCompleteVtt = reduceReceiver(
            switchToVtt.state,
            { type: 'PlayerLoadComplete' },
            1_550
        );

        expect(loadCompleteVtt.effects).toStrictEqual([
            { appearance: null, trackIndex: 2, type: 'ApplyTextTrack' }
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

        const unauthenticatedLoadComplete = reduceReceiver(
            { ...readyPgs.state, auth: null },
            { type: 'PlayerLoadComplete' },
            1_660
        );

        expect(unauthenticatedLoadComplete.effects).toStrictEqual([
            { appearance: null, trackIndex: 5, type: 'ApplyTextTrack' }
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
            { positionSec: 150, type: 'PlayerSeek' }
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
            { positionSec: 50, type: 'PlayerSeek' }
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
        expect(progSeeked.effects.at(-1)).toStrictEqual({
            type: 'FetchTrickplayTile',
            url: tile0Url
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
            { type: 'StopTranscoderPing' },
            { type: 'ClearClientSubtitle' },
            { type: 'ClearTrickplayCache' },
            {
                message: {
                    message:
                        'Cannot reach localhost from Chromecast. Connect using your server LAN IP or domain.',
                    type: 'connectionerror'
                },
                type: 'BroadcastBus'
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
            { type: 'StopTranscoderPing' },
            { type: 'ClearClientSubtitle' },
            { type: 'ClearTrickplayCache' },
            {
                message: {
                    message:
                        'Timed out connecting to Jellyfin. Verify the server is reachable from your Chromecast.',
                    type: 'connectionerror'
                },
                type: 'BroadcastBus'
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
            { type: 'StopTranscoderPing' },
            { type: 'ClearClientSubtitle' },
            { type: 'ClearTrickplayCache' },
            {
                message: {
                    message: 'ConnectionFailed',
                    type: 'playbackerror'
                },
                type: 'BroadcastBus'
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
            { type: 'StopTranscoderPing' },
            { type: 'ClearClientSubtitle' },
            { type: 'ClearTrickplayCache' },
            {
                message: {
                    message: 'NoCompatibleStream',
                    type: 'playbackerror'
                },
                type: 'BroadcastBus'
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
            { type: 'StopTranscoderPing' },
            { type: 'ClearClientSubtitle' },
            { type: 'ClearTrickplayCache' },
            { playSessionId: 'ps-tx-fail', type: 'StopActiveEncodings' },
            {
                message: {
                    message: 'LoadFailed',
                    type: 'playbackerror'
                },
                type: 'BroadcastBus'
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
            { type: 'StopTranscoderPing' },
            { type: 'ClearClientSubtitle' },
            { type: 'ClearTrickplayCache' },
            {
                message: {
                    message: 'LoadFailed',
                    type: 'playbackerror'
                },
                type: 'BroadcastBus'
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
        expect(secondStall.state.recovery.overrides.disableHdr).toBe(true);

        const hevcFallback = reduceReceiver(
            secondStall.state,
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

        expect(ready.mediaBadgesVisibleUntilMs).toBe(6_500);

        const firstPlaying = reduceReceiver(
            ready,
            { currentMediaTimeSec: 0, type: 'PlayerPlaying' },
            10_000
        ).state;

        expect(firstPlaying.mediaBadgesVisibleUntilMs).toBe(14_500);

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

        expect(resumed.mediaBadgesVisibleUntilMs).toBe(14_500);
    });
});
