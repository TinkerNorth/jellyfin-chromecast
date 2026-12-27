import { describe, expect, test } from 'vitest';
import type { MediaSourceInfo } from '../jellyfinTypes';
import { buildStreamInfo } from '../mediaSource';
import { buildMediaLoadSpec } from '../metadata';
import { reduceReceiver } from '../reducer';
import { buildResumeTeardownEffects } from '../reducer/sessionCommands';
import {
    createInitialState,
    type ReceiverEvent,
    type ReceiverState
} from '../state';
import {
    AUTH,
    completeReload,
    DIRECT_SOURCE,
    MOVIE_A,
    MOVIE_B,
    playingState,
    TRANSCODE_SOURCE
} from './reducerTestHelpers';

const HEVC: MediaSourceInfo = {
    ...DIRECT_SOURCE,
    DefaultAudioStreamIndex: 1,
    DefaultSubtitleStreamIndex: 2,
    MediaStreams: [
        { Codec: 'hevc', Height: 2160, Index: 0, Type: 'Video', Width: 3840 },
        { Codec: 'aac', Index: 1, Type: 'Audio' },
        ...(DIRECT_SOURCE.MediaStreams ?? [])
    ]
};
const DECODE_ERROR: ReceiverEvent = {
    currentMediaTimeSec: 43,
    detailedErrorCode: '905',
    recoverable: false,
    type: 'PlayerError'
};
const NEXT: ReceiverEvent = { type: 'NextTrackRequested' };
const EOS: ReceiverEvent = {
    currentMediaTimeSec: 3600,
    endedReason: 'END_OF_STREAM',
    type: 'MediaFinished'
};

/**
 * Prepare a speculative result with the revision active at dispatch time.
 * @param state - Receiver state before the background request started.
 * @returns Background response for the second title.
 */
function prefetchResponse(
    state: ReceiverState
): Extract<ReceiverEvent, { readonly type: 'NextItemPrefetched' }> {
    const stream = buildStreamInfo(
        MOVIE_B,
        HEVC,
        0,
        AUTH.serverAddress,
        AUTH.accessToken
    );

    return {
        prefetched: {
            item: MOVIE_B,
            itemId: 'movie-b',
            loadSpec: buildMediaLoadSpec(
                'ps-b',
                MOVIE_B,
                stream,
                AUTH.serverAddress
            ),
            mediaSource: HEVC,
            revision: state.prefetchRevision
        },
        type: 'NextItemPrefetched'
    };
}

describe('per-item playback negotiation', () => {
    test('retains source, tracks, position and recovery through a failed fallback request and its retry', () => {
        const state = playingState(MOVIE_A, HEVC, 'ps-a', [MOVIE_A, MOVIE_B]);
        const fallback = reduceReceiver(state, DECODE_ERROR, 3000);
        const expected = {
            audioStreamIndex: 1,
            items: [],
            mediaSourceId: 'src-direct',
            startPositionTicks: 430_000_000,
            subtitleStreamIndex: 2
        };

        expect(fallback.state.pendingPlayOptions).toStrictEqual(expected);
        expect(fallback.state.recovery.overrides.disableHevc).toBe(true);

        const failed = reduceReceiver(
            fallback.state,
            {
                errorCode: 'ConnectionFailed',
                generation: fallback.state.loadGeneration,
                isConnectionError: true,
                type: 'PlaybackResolutionFailed'
            },
            3200
        );

        expect(failed.state.recoveryError?.nextRetryAtMs).toBe(6200);
        expect(reduceReceiver(failed.state, DECODE_ERROR, 3500).state).toBe(
            failed.state
        );

        const retried = reduceReceiver(
            failed.state,
            { type: 'NetworkRetryTriggered' },
            6200
        );

        expect(retried.state.recovery).toBe(fallback.state.recovery);
        expect(
            retried.effects.find((effect) => effect.type === 'ResolvePlayback')
        ).toMatchObject({
            item: MOVIE_A,
            options: expected
        });

        const loaded = completeReload(retried.state, TRANSCODE_SOURCE);

        expect(loaded.recovery).toBe(fallback.state.recovery);
        expect(loaded.recoveryReason).toBe(fallback.state.recoveryReason);
        expect(loaded.pendingPlayOptions).toBeNull();
        expect(loaded.networkRetryAttempt).toBe(0);
        expect(loaded.currentMediaTimeSec).toBe(43);
    });

    test('cancels pending network retries on a credential change but allows a TV rename', () => {
        const state = playingState(MOVIE_A, HEVC, 'ps-a', [MOVIE_A, MOVIE_B]);
        const fallback = reduceReceiver(state, DECODE_ERROR, 3000).state;
        const waiting = reduceReceiver(
            fallback,
            {
                errorCode: 'ConnectionFailed',
                generation: fallback.loadGeneration,
                isConnectionError: true,
                type: 'PlaybackResolutionFailed'
            },
            3200
        ).state;
        const named = reduceReceiver(
            waiting,
            {
                auth: { ...AUTH, deviceName: 'Den' },
                type: 'Authenticate'
            },
            3400
        ).state;

        expect(named.pendingPlayOptions).toBe(waiting.pendingPlayOptions);
        expect(named.recoveryError).toBe(waiting.recoveryError);

        for (const auth of [
            { ...AUTH, accessToken: 'second-user' },
            { ...AUTH, serverAddress: 'https://other.example' }
        ]) {
            const changed = reduceReceiver(
                waiting,
                { auth, type: 'Authenticate' },
                3500
            );

            expect(changed.state.pendingPlayOptions).toBeNull();
            expect(changed.state.pendingItem).toBeNull();
            expect(changed.state.queue).toStrictEqual(
                createInitialState().queue
            );
            expect(changed.state.recoveryError).toBeNull();
            expect(changed.state.recovery.overrides.disableHevc).toBe(false);
            expect(changed.effects).toContainEqual({
                timerId: 'network_retry',
                type: 'CancelOverlayTimer'
            });
            expect(
                reduceReceiver(
                    changed.state,
                    { type: 'NetworkRetryTriggered' },
                    6200
                ).effects
            ).toStrictEqual([]);
        }
    });

    test('resets temporary overrides before resolving a different title and ignores late callbacks', () => {
        const state = playingState(MOVIE_A, HEVC, 'ps-a', [MOVIE_A, MOVIE_B]);
        const fallback = reduceReceiver(state, DECODE_ERROR, 3000).state;
        const reloaded = completeReload(fallback, TRANSCODE_SOURCE);
        const playing = reduceReceiver(
            reloaded,
            { currentMediaTimeSec: 43, type: 'PlayerPlaying' },
            3200
        ).state;
        const playNow: ReceiverEvent = {
            mode: 'PlayNow',
            options: { items: [MOVIE_B] },
            type: 'PlayRequested'
        };

        expect(playing.recovery.overrides.disableHevc).toBe(true);

        for (const event of [NEXT, EOS, playNow]) {
            const switching = reduceReceiver(playing, event, 4000).state;

            expect(switching.phase).toBe('resolving');
            expect(switching.pendingItem).toStrictEqual(MOVIE_B);
            expect(switching.recovery.overrides.disableHevc).toBe(false);

            for (const stale of [
                DECODE_ERROR,
                EOS,
                { currentMediaTimeSec: 3599, type: 'PlayerTimeUpdate' },
                { currentMediaTimeSec: 43, type: 'PlaybackStalled' },
                { currentMediaTimeSec: 43, type: 'ClientSubtitleLoadFailed' }
            ] as const) {
                const ignored = reduceReceiver(switching, stale, 4100);

                expect(ignored.state).toBe(switching);
                expect(ignored.effects).toStrictEqual([]);
            }
        }
    });

    test('treats an explicit PlayNow during a pending reload as a fresh selection even when the item ID matches', () => {
        const state = playingState(MOVIE_A, DIRECT_SOURCE, 'ps-a', [
            MOVIE_A,
            MOVIE_B
        ]);
        const fallback = reduceReceiver(state, DECODE_ERROR, 3000).state;

        expect(fallback.session.isChangingStream).toBe(true);
        expect(fallback.pendingPlayOptions?.forceTranscode).toBe(true);
        expect(reduceReceiver(fallback, EOS, 3010).state).toBe(fallback);

        const fresh = reduceReceiver(
            fallback,
            {
                mode: 'PlayNow',
                options: { items: [MOVIE_A] },
                type: 'PlayRequested'
            },
            3100
        ).state;
        const reloaded = completeReload(fresh, DIRECT_SOURCE);

        expect(fresh.session.isChangingStream).toBe(false);
        expect(reloaded.session.hasFallenBackToTranscode).toBe(false);
        expect(reloaded.recovery.usedForceTranscode).toBe(false);
        expect(reloaded.recoveryReason).toBeNull();
    });

    test('expires an old response before and after caching and verifies revision on both handoff paths', () => {
        const state = playingState(MOVIE_A, HEVC, 'ps-a', [MOVIE_A, MOVIE_B]);
        const response = prefetchResponse(state);
        const cached = reduceReceiver(state, response, 3100).state;

        expect(cached.prefetchedNext?.itemId).toBe('movie-b');

        const profileChanges: ReceiverEvent[] = [
            {
                patch: { maxResolutionCap: '1080p' },
                type: 'UpdatePreferencesRequested'
            },
            {
                patch: { disableHevc: true },
                type: 'PreviewPreferencesRequested'
            },
            {
                preferences: {
                    ...state.preferences,
                    enableHdr: !state.preferences.enableHdr
                },
                type: 'PreferencesLoaded'
            },
            { auth: AUTH, maxBitrate: 4_000_000, type: 'Authenticate' },
            { auth: { ...AUTH, accessToken: 'updated' }, type: 'Authenticate' },
            { items: [MOVIE_A], type: 'QueueItemsInsertedNext' },
            { playbackRate: 1.5, type: 'SetPlaybackRateRequested' },
            { stage: 'checking_tv', type: 'BootStageChanged' }
        ];

        for (const change of profileChanges) {
            const changed = reduceReceiver(cached, change, 3200).state;

            expect(changed.prefetchedNext).toBeNull();
            expect(changed.prefetchRevision).toBeGreaterThan(
                state.prefetchRevision
            );
            expect(reduceReceiver(changed, response, 3300).state).toBe(changed);
        }

        for (const event of [NEXT, EOS]) {
            const stale = reduceReceiver(
                { ...cached, prefetchRevision: cached.prefetchRevision + 1 },
                event,
                3300
            );

            expect(
                stale.effects.some(
                    (effect) => effect.type === 'ResolvePlayback'
                )
            ).toBe(true);
            expect(
                stale.effects.some(
                    (effect) => effect.type === 'LoadMediaOnPlayer'
                )
            ).toBe(false);
        }

        const wrongQueue = playingState(MOVIE_A, HEVC, 'ps-solo');

        expect(
            reduceReceiver(wrongQueue, prefetchResponse(wrongQueue), 3300).state
                .prefetchedNext
        ).toBeNull();
    });

    test('retains reusable plans through cosmetic changes and a new sender limit above the saved cap', () => {
        const state = playingState(MOVIE_A, HEVC, 'ps-a', [MOVIE_A, MOVIE_B]);
        const capped = reduceReceiver(
            state,
            {
                patch: { maxBitrateCap: 12_000_000 },
                type: 'UpdatePreferencesRequested'
            },
            3000
        ).state;
        const cached = reduceReceiver(
            capped,
            prefetchResponse(capped),
            3100
        ).state;
        const updated = reduceReceiver(
            cached,
            { auth: AUTH, maxBitrate: 80_000_000, type: 'Authenticate' },
            3200
        );
        const cosmetic = reduceReceiver(
            updated.state,
            {
                patch: { showStatsOverlay: true },
                type: 'UpdatePreferencesRequested'
            },
            3300
        );

        expect(cached.prefetchedNext).not.toBeNull();
        expect(updated.effects).toStrictEqual([]);
        expect(cosmetic.state.prefetchedNext).toBe(cached.prefetchedNext);
        expect(cosmetic.state.prefetchRevision).toBe(cached.prefetchRevision);
    });

    test('distinguishes active token refresh from a different sender, server or idle user', () => {
        const playing = playingState(MOVIE_A, HEVC, 'ps-a');
        const limited = reduceReceiver(
            playing,
            {
                auth: AUTH,
                maxBitrate: 4_000_000,
                senderId: 'one',
                type: 'Authenticate'
            },
            2000
        );
        const refreshed: ReceiverEvent = {
            auth: { ...AUTH, accessToken: 'new' },
            senderId: 'one',
            type: 'Authenticate'
        };

        expect(limited.effects).toStrictEqual([{ type: 'ReportCapabilities' }]);
        expect(
            reduceReceiver(limited.state, refreshed, 2100).state
                .maxBitrateOverride
        ).toBe(4_000_000);
        expect(
            reduceReceiver(
                limited.state,
                { auth: AUTH, senderId: 'two', type: 'Authenticate' },
                2100
            ).state.maxBitrateOverride
        ).toBeNull();
        expect(
            reduceReceiver(
                limited.state,
                {
                    auth: { ...AUTH, serverAddress: 'https://other.example' },
                    senderId: 'one',
                    type: 'Authenticate'
                },
                2100
            ).state.maxBitrateOverride
        ).toBeNull();

        const stopped = reduceReceiver(
            limited.state,
            { fromNativeCaf: false, type: 'StopRequested' },
            2200
        ).state;

        expect(
            reduceReceiver(stopped, refreshed, 2300).state.maxBitrateOverride
        ).toBeNull();
    });

    test('drops stale user and device preferences until settings for the new identity arrive', () => {
        const initial = playingState(MOVIE_A, HEVC, 'ps-a');
        const limited = reduceReceiver(
            initial,
            {
                patch: {
                    bufferProfile: 'fast',
                    disableHevc: true,
                    maxBitrateCap: 5_000_000,
                    maxResolutionCap: '1080p',
                    showStatsOverlay: true
                },
                type: 'UpdatePreferencesRequested'
            },
            2000
        ).state;
        const omitted = reduceReceiver(
            limited,
            {
                auth: {
                    ...AUTH,
                    deviceId: 'sender',
                    deviceName: 'Google Cast'
                },
                receiverNameMissing: true,
                type: 'Authenticate'
            },
            2100
        );

        expect(omitted.state.auth).toBe(initial.auth);
        expect(omitted.state.preferences).toBe(limited.preferences);
        expect(omitted.effects).toStrictEqual([]);

        for (const auth of [
            { ...AUTH, deviceId: 'bedroom', deviceName: 'Bedroom' },
            { ...AUTH, serverAddress: 'https://other.example' },
            { ...AUTH, accessToken: 'second-user' }
        ]) {
            const changed = reduceReceiver(
                limited,
                { auth, type: 'Authenticate' },
                2300
            );

            expect(changed.state.preferences).toBe(
                createInitialState().preferences
            );
            expect(changed.state.statsVisible).toBe(false);
            expect(changed.effects).toContainEqual({
                profile: 'balanced',
                type: 'ApplyBufferProfile'
            });
            expect(changed.effects).toContainEqual({
                type: 'FetchPreferences'
            });
        }
    });

    test('requests preferences under the discovered TV identity exactly once', () => {
        const provisional = reduceReceiver(
            createInitialState(),
            {
                auth: {
                    ...AUTH,
                    deviceId: 'sender-1',
                    deviceName: 'Google Cast'
                },
                type: 'Authenticate'
            },
            1000
        );
        const named = reduceReceiver(
            provisional.state,
            { auth: AUTH, type: 'Authenticate' },
            1100
        );

        expect(named.effects).toContainEqual({ type: 'FetchPreferences' });
        expect(named.effects).toContainEqual({
            auth: AUTH,
            type: 'ConnectWebSocket'
        });
        expect(
            reduceReceiver(
                named.state,
                { auth: AUTH, type: 'Authenticate' },
                1200
            ).effects
        ).toStrictEqual([]);
    });
});

describe('ownership of pending playback requests', () => {
    const otherServer = { ...AUTH, serverAddress: 'https://other.example' };
    const refresh: ReceiverEvent = {
        auth: { ...AUTH, accessToken: 'new' },
        type: 'Authenticate'
    };

    test('forgets a closed live tuner during backoff and retains the rest of the recovery request', () => {
        const live = playingState(
            MOVIE_A,
            { ...HEVC, IsInfiniteStream: true, LiveStreamId: 'live-123' },
            'ps-live'
        );
        const fallback = reduceReceiver(live, DECODE_ERROR, 3000).state;
        const failed = reduceReceiver(
            fallback,
            {
                errorCode: 'ConnectionFailed',
                generation: fallback.loadGeneration,
                isConnectionError: true,
                type: 'PlaybackResolutionFailed'
            },
            3200
        );

        expect(fallback.pendingPlayOptions?.liveStreamId).toBe('live-123');
        expect(failed.effects).toContainEqual({
            liveStreamId: 'live-123',
            type: 'CloseLiveStream'
        });

        const retry = reduceReceiver(
            failed.state,
            { type: 'NetworkRetryTriggered' },
            6200
        );
        const expected = {
            audioStreamIndex: 1,
            items: [],
            mediaSourceId: 'src-direct',
            startPositionTicks: 430_000_000,
            subtitleStreamIndex: 2
        };

        expect(retry.state.pendingPlayOptions).toStrictEqual(expected);
        expect(retry.state.recovery).toBe(fallback.recovery);
        expect(
            retry.effects.find((effect) => effect.type === 'ResolvePlayback')
                ?.options
        ).toStrictEqual(expected);
    });

    test('retries a plain next-item lookup without injecting the old session tracks or tuner', () => {
        const playing = playingState(
            MOVIE_A,
            { ...HEVC, IsInfiniteStream: true, LiveStreamId: 'live-a' },
            'ps-a',
            [MOVIE_A, MOVIE_B]
        );
        const switching = reduceReceiver(playing, NEXT, 3000).state;
        const failed = reduceReceiver(
            switching,
            {
                errorCode: 'ConnectionFailed',
                generation: switching.loadGeneration,
                isConnectionError: true,
                type: 'PlaybackResolutionFailed'
            },
            3200
        );
        const retry = reduceReceiver(
            failed.state,
            { type: 'NetworkRetryTriggered' },
            6200
        );

        expect(failed.state.pendingPlayOptions).toBeNull();
        expect(
            retry.effects.find((effect) => effect.type === 'ResolvePlayback')
                ?.options
        ).toStrictEqual({ items: [MOVIE_B] });
    });

    test('drops late source and queue results after switching Jellyfin servers without PlayNow', () => {
        const playing = playingState(MOVIE_A, HEVC, 'ps-a', [MOVIE_A, MOVIE_B]);
        const resolving = reduceReceiver(playing, NEXT, 3000).state;
        const switched = reduceReceiver(
            resolving,
            { auth: otherServer, type: 'Authenticate' },
            3100
        );
        const plan = prefetchResponse(playing);

        expect(switched.state.phase).toBe('idle');
        expect(switched.state.queue.items).toStrictEqual([]);
        expect(switched.state.pendingItem).toBeNull();
        expect(switched.state.session.itemId).toBeNull();
        expect(switched.effects).toContainEqual({ type: 'PlayerStop' });
        expect(switched.effects).toContainEqual({
            currentIndex: -1,
            items: [],
            type: 'SyncCastQueue'
        });

        const generation = resolving.loadGeneration;
        const staleEvents: ReceiverEvent[] = [
            {
                generation,
                items: [MOVIE_B],
                options: { items: [MOVIE_B] },
                type: 'PlayItemsResolved'
            },
            {
                currentMediaTimeSec: 0,
                generation,
                item: MOVIE_B,
                loadSpec: plan.prefetched.loadSpec,
                mediaSource: HEVC,
                type: 'PlaybackReady'
            },
            {
                errorCode: 'ConnectionFailed',
                generation,
                isConnectionError: true,
                type: 'PlaybackResolutionFailed'
            }
        ];

        for (const event of staleEvents) {
            const discarded = reduceReceiver(switched.state, event, 3200);

            expect(discarded.state).toBe(switched.state);
            expect(discarded.effects).toStrictEqual([]);
        }
    });

    test('keeps live IDs out of the new client on both authentication and session transfer', () => {
        const active = playingState(
            MOVIE_A,
            {
                ...TRANSCODE_SOURCE,
                IsInfiniteStream: true,
                LiveStreamId: 'live-a'
            },
            'ps-live-a'
        );
        const events: ReceiverEvent[] = [
            { auth: otherServer, type: 'Authenticate' },
            {
                transferState: {
                    auth: otherServer,
                    currentIndex: 0,
                    playbackRate: 1,
                    preferences: active.preferences,
                    queueItems: [MOVIE_B],
                    repeatMode: 'RepeatNone',
                    startPositionTicks: 100
                },
                type: 'ResumeSessionRequested'
            }
        ];

        expect(buildResumeTeardownEffects(active)).toMatchObject([
            { params: { PlaySessionId: 'ps-live-a' }, type: 'ReportStopped' },
            { playSessionId: 'ps-live-a', type: 'StopActiveEncodings' },
            { liveStreamId: 'live-a', type: 'CloseLiveStream' }
        ]);

        for (const event of events) {
            const switched = reduceReceiver(active, event, 3000);
            const stop = reduceReceiver(
                switched.state,
                { fromNativeCaf: false, type: 'StopRequested' },
                3100
            );

            expect(switched.state.auth).toBe(otherServer);
            expect(switched.state.session.liveStreamId).toBeNull();
            expect(switched.state.sleepTimer).toBeNull();
            expect(switched.effects).toContainEqual({
                type: 'CancelSleepTimer'
            });
            expect(
                [...switched.effects, ...stop.effects].some(
                    (effect) =>
                        effect.type === 'CloseLiveStream' ||
                        effect.type === 'StopActiveEncodings' ||
                        effect.type === 'ReportStopped'
                )
            ).toBe(false);
        }
    });

    test('preserves PlayNow, shuffle and instant mix when a token refresh supersedes the lookup', () => {
        const playing = playingState(MOVIE_A, HEVC, 'ps-a');
        const options = { items: [MOVIE_B], startPositionTicks: 700 };
        const events: ReceiverEvent[] = [
            { mode: 'PlayNow', options, type: 'PlayRequested' },
            { item: MOVIE_B, options, type: 'ShuffleRequested' },
            { item: MOVIE_B, options, type: 'InstantMixRequested' }
        ];

        for (const event of events) {
            const initial = reduceReceiver(playing, event, 3000);
            const updated = reduceReceiver(initial.state, refresh, 3100);
            const replacement = {
                ...initial.effects[initial.effects.length - 1],
                generation: initial.state.loadGeneration + 1
            };

            expect(updated.effects[updated.effects.length - 1]).toStrictEqual(
                replacement
            );
            expect(updated.state.pendingQueueRequest).toStrictEqual(
                replacement
            );
            expect(updated.state.pendingPlayOptions).toBe(options);
            expect(
                reduceReceiver(
                    updated.state,
                    {
                        generation: initial.state.loadGeneration,
                        items: [MOVIE_B],
                        options,
                        type: 'PlayItemsResolved'
                    },
                    3200
                ).state
            ).toBe(updated.state);
        }
    });

    test('restarts only pending negotiation with the updated credentials and original reload intent', () => {
        const playing = playingState(MOVIE_A, HEVC, 'ps-a', [MOVIE_A, MOVIE_B]);
        const refreshed = reduceReceiver(playing, refresh, 3000);

        expect(refreshed.state.session).toBe(playing.session);
        expect(refreshed.state.loadGeneration).toBe(playing.loadGeneration);

        const reloading = reduceReceiver(playing, DECODE_ERROR, 3100).state;
        const rebound = reduceReceiver(reloading, refresh, 3200);

        expect(rebound.state.recovery).toBe(reloading.recovery);
        expect(rebound.effects[rebound.effects.length - 1]).toStrictEqual({
            generation: reloading.loadGeneration + 1,
            item: MOVIE_A,
            options: reloading.pendingPlayOptions,
            skipItemLookup: true,
            type: 'ResolvePlayback'
        });

        const switching = reduceReceiver(playing, NEXT, 3300).state;
        const named = reduceReceiver(
            switching,
            {
                auth: { ...AUTH, deviceName: 'Den' },
                type: 'Authenticate'
            },
            3400
        );

        expect(named.effects[named.effects.length - 1]).toStrictEqual({
            generation: switching.loadGeneration + 1,
            item: MOVIE_B,
            options: { items: [] },
            skipItemLookup: false,
            type: 'ResolvePlayback'
        });
        expect(
            reduceReceiver(
                { ...switching, pendingItem: null },
                refresh,
                3500
            ).effects.some((effect) => effect.type === 'ResolvePlayback')
        ).toBe(false);
    });
});

describe('reload decisions during receiver commands', () => {
    const progressive: MediaSourceInfo = {
        ...TRANSCODE_SOURCE,
        DefaultAudioStreamIndex: 1,
        DefaultSubtitleStreamIndex: 3,
        Id: 'src-direct',
        TranscodingSubProtocol: 'http',
        TranscodingUrl: '/videos/movie-a/stream.mp4'
    };
    const audio: ReceiverEvent = {
        currentMediaTimeSec: 12,
        index: 2,
        type: 'SetAudioStreamIndexRequested'
    };
    const seek: ReceiverEvent = {
        currentMediaTimeSec: 12,
        positionTicks: 900_000_000,
        type: 'SeekRequested'
    };

    test('keeps a forced transcode for subsequent audio, progressive seek and same-version requests', () => {
        const initial = playingState(MOVIE_A, DIRECT_SOURCE, 'ps-a');
        const fallback = reduceReceiver(initial, DECODE_ERROR, 3000).state;
        const loaded = completeReload(fallback, progressive);
        const active = reduceReceiver(
            loaded,
            { currentMediaTimeSec: 10, type: 'PlayerPlaying' },
            3100
        ).state;
        const sameSource: ReceiverEvent = {
            currentMediaTimeSec: 12,
            mediaSourceId: 'src-direct',
            type: 'SetMediaSourceIdRequested'
        };

        expect(active.session.hasFallenBackToTranscode).toBe(true);

        for (const event of [audio, seek, sameSource]) {
            const reload = reduceReceiver(active, event, 3200);

            expect(reload.state.recovery).toBe(active.recovery);
            expect(reload.state.pendingPlayOptions?.forceTranscode).toBe(true);
            expect(
                reload.effects.find(
                    (effect) => effect.type === 'ResolvePlayback'
                )?.options
            ).toMatchObject({
                audioStreamIndex: event === audio ? 2 : 1,
                forceTranscode: true,
                mediaSourceId: 'src-direct',
                subtitleStreamIndex: 3
            });
        }

        const alternate = reduceReceiver(
            active,
            {
                currentMediaTimeSec: 12,
                mediaSourceId: 'alternate',
                type: 'SetMediaSourceIdRequested'
            },
            3300
        );

        expect(alternate.state.pendingPlayOptions).toStrictEqual({
            items: [],
            mediaSourceId: 'alternate',
            startPositionTicks: 550_000_000
        });
        expect(alternate.state.session.hasFallenBackToTranscode).toBe(false);
        expect(alternate.state.recovery).toStrictEqual(
            createInitialState().recovery
        );
        expect(alternate.state.recoveryReason).toBeNull();
        expect(
            completeReload(alternate.state, {
                ...DIRECT_SOURCE,
                Id: 'alternate'
            }).session.hasFallenBackToTranscode
        ).toBe(false);
    });

    test('keeps the next title selected when a late audio or seek command targets the old player', () => {
        const playing = playingState(MOVIE_A, progressive, 'ps-a', [
            MOVIE_A,
            MOVIE_B
        ]);
        const next = reduceReceiver(playing, NEXT, 3000).state;

        expect(next.pendingItem).toBe(MOVIE_B);
        expect(next.queue.currentIndex).toBe(1);

        for (const event of [audio, seek]) {
            const ignored = reduceReceiver(next, event, 3100);

            expect(ignored.state).toBe(next);
            expect(ignored.effects).toStrictEqual([]);
        }
    });

    test('restarts a pending negotiation only for an explicit effective profile change', () => {
        const playing = playingState(MOVIE_A, HEVC, 'ps-a', [MOVIE_A, MOVIE_B]);
        const pending = reduceReceiver(playing, NEXT, 3000).state;
        const generation = pending.loadGeneration;
        const changed = reduceReceiver(
            pending,
            {
                patch: { maxResolutionCap: '1080p' },
                type: 'UpdatePreferencesRequested'
            },
            3100
        );

        expect(changed.state.loadGeneration).toBe(generation + 1);
        expect(changed.effects).toContainEqual({
            generation: generation + 1,
            item: MOVIE_B,
            options: { items: [] },
            skipItemLookup: false,
            type: 'ResolvePlayback'
        });

        const preserved: ReceiverEvent[] = [
            {
                preferences: changed.state.preferences,
                type: 'PreferencesLoaded'
            },
            {
                patch: { showStatsOverlay: true },
                type: 'UpdatePreferencesRequested'
            }
        ];

        for (const event of preserved) {
            const unchanged = reduceReceiver(pending, event, 3200);

            expect(unchanged.state.loadGeneration).toBe(generation);
            expect(
                unchanged.effects.some(
                    (effect) => effect.type === 'ResolvePlayback'
                )
            ).toBe(false);
        }
    });
});
