import { describe, expect, test } from 'vitest';
import {
    createInitialState,
    type ReceiverEvent,
    type ReceiverState
} from '../../domain/state';
import {
    createReceiverInputHandlers,
    resolveNextSleepTimerEvent
} from '../inputBindings';

describe('resolveNextSleepTimerEvent', () => {
    test('cycles sleep timer presets off -> 15m -> 30m -> 60m -> end_of_item -> off', () => {
        expect(resolveNextSleepTimerEvent(null)).toStrictEqual({
            minutes: 15,
            mode: 'minutes',
            type: 'SleepTimerRequested'
        });
        expect(
            resolveNextSleepTimerEvent({
                expiresAtMs: 900_000,
                mode: 'minutes',
                totalMinutes: 15
            })
        ).toStrictEqual({
            minutes: 30,
            mode: 'minutes',
            type: 'SleepTimerRequested'
        });
        expect(
            resolveNextSleepTimerEvent({
                expiresAtMs: 1_800_000,
                mode: 'minutes',
                totalMinutes: 30
            })
        ).toStrictEqual({
            minutes: 60,
            mode: 'minutes',
            type: 'SleepTimerRequested'
        });
        expect(
            resolveNextSleepTimerEvent({
                expiresAtMs: 3_600_000,
                mode: 'minutes',
                totalMinutes: 60
            })
        ).toStrictEqual({
            mode: 'end_of_item',
            type: 'SleepTimerRequested'
        });
        expect(
            resolveNextSleepTimerEvent({
                expiresAtMs: null,
                mode: 'end_of_item',
                totalMinutes: null
            })
        ).toStrictEqual({
            mode: 'off',
            type: 'SleepTimerRequested'
        });
    });
});

describe('createReceiverInputHandlers', () => {
    test('dispatches direct transport, chapter, subtitle offset, stats, stop, and sleep timer actions', () => {
        const events: ReceiverEvent[] = [];
        let currentTimeSec = 42.5;
        let state: ReceiverState = createInitialState();

        const handlers = createReceiverInputHandlers({
            dispatch: (event): void => {
                events.push(event);
            },
            getCurrentTimeSec: (): number => currentTimeSec,
            getState: (): ReceiverState => state
        });

        handlers.onAdjustSubtitleOffset?.(500);
        handlers.onResetSubtitleOffset?.();
        handlers.onCycleSleepTimer();
        handlers.onNextChapter?.();
        handlers.onPreviousChapter?.();
        handlers.onNextTrack();
        handlers.onPrevTrack();
        handlers.onPlayPause();
        handlers.onStop();
        handlers.onToggleStats();

        currentTimeSec = 100;
        state = {
            ...state,
            sleepTimer: {
                expiresAtMs: 900_000,
                mode: 'minutes',
                totalMinutes: 15
            }
        };
        handlers.onCycleSleepTimer();

        expect(events).toStrictEqual([
            { deltaMs: 500, type: 'SetSubtitleOffsetRequested' },
            { offsetMs: 0, type: 'SetSubtitleOffsetRequested' },
            { minutes: 15, mode: 'minutes', type: 'SleepTimerRequested' },
            { currentMediaTimeSec: 42.5, type: 'NextChapterRequested' },
            { currentMediaTimeSec: 42.5, type: 'PreviousChapterRequested' },
            { type: 'NextTrackRequested' },
            { type: 'PreviousTrackRequested' },
            { type: 'PlayPauseRequested' },
            { fromNativeCaf: false, type: 'StopRequested' },
            { type: 'ToggleStatsRequested' },
            { minutes: 30, mode: 'minutes', type: 'SleepTimerRequested' }
        ]);
    });

    test('cycles through available subtitle streams and wraps back to off (-1)', () => {
        const events: ReceiverEvent[] = [];
        let state: ReceiverState = createInitialState();

        const handlers = createReceiverInputHandlers({
            dispatch: (event): void => {
                events.push(event);
            },
            getCurrentTimeSec: (): number => 12,
            getState: (): ReceiverState => state
        });

        // No mediaSource -> no-op
        handlers.onCycleCaptions();
        expect(events).toHaveLength(0);

        // MediaStreams without valid subtitle indices -> no-op
        state = {
            ...state,
            session: {
                ...state.session,
                mediaSource: {
                    Id: 'ms-no-subs',
                    MediaStreams: [
                        { Index: 0, Type: 'Video' },
                        { Index: null, Type: 'Subtitle' },
                        { Type: 'Subtitle' }
                    ]
                }
            }
        };
        handlers.onCycleCaptions();
        expect(events).toHaveLength(0);

        // Two valid subtitle tracks: null -> 2 -> 5 -> -1, and unknown index -> 2
        state = {
            ...state,
            session: {
                ...state.session,
                mediaSource: {
                    Id: 'ms-subs',
                    MediaStreams: [
                        { Index: 0, Type: 'Video' },
                        { Index: 2, Language: 'eng', Type: 'Subtitle' },
                        { Index: 5, Language: 'spa', Type: 'Subtitle' }
                    ]
                },
                subtitleStreamIndex: null
            }
        };

        handlers.onCycleCaptions();
        expect(events[events.length - 1]).toStrictEqual({
            currentMediaTimeSec: 12,
            index: 2,
            type: 'SetSubtitleStreamIndexRequested'
        });

        state = {
            ...state,
            session: { ...state.session, subtitleStreamIndex: 2 }
        };
        handlers.onCycleCaptions();
        expect(events[events.length - 1]).toStrictEqual({
            currentMediaTimeSec: 12,
            index: 5,
            type: 'SetSubtitleStreamIndexRequested'
        });

        state = {
            ...state,
            session: { ...state.session, subtitleStreamIndex: 5 }
        };
        handlers.onCycleCaptions();
        expect(events[events.length - 1]).toStrictEqual({
            currentMediaTimeSec: 12,
            index: -1,
            type: 'SetSubtitleStreamIndexRequested'
        });

        state = {
            ...state,
            session: { ...state.session, subtitleStreamIndex: -1 }
        };
        handlers.onCycleCaptions();
        expect(events[events.length - 1]).toStrictEqual({
            currentMediaTimeSec: 12,
            index: 2,
            type: 'SetSubtitleStreamIndexRequested'
        });

        state = {
            ...state,
            session: { ...state.session, subtitleStreamIndex: 99 }
        };
        handlers.onCycleCaptions();
        expect(events[events.length - 1]).toStrictEqual({
            currentMediaTimeSec: 12,
            index: 2,
            type: 'SetSubtitleStreamIndexRequested'
        });
    });

    test('plays matching browse shelf items and ignores unknown item IDs', () => {
        const events: ReceiverEvent[] = [];
        const browseMovie = Object.freeze({
            Id: 'movie-42',
            Name: 'Dune',
            Type: 'Movie'
        });
        const state: ReceiverState = {
            ...createInitialState(),
            browseItems: Object.freeze([
                Object.freeze({
                    id: 'movie-42',
                    imageUrl: 'https://jf.example/poster.jpg',
                    item: browseMovie,
                    progressPct: 35,
                    subtitle: '2021',
                    title: 'Dune'
                })
            ])
        };

        const handlers = createReceiverInputHandlers({
            dispatch: (event): void => {
                events.push(event);
            },
            getCurrentTimeSec: (): number => 0,
            getState: (): ReceiverState => state
        });

        handlers.onPlayBrowseItem('missing-id');
        expect(events).toHaveLength(0);

        handlers.onPlayBrowseItem('movie-42');
        expect(events).toStrictEqual([
            {
                mode: 'PlayNow',
                options: { items: [browseMovie] },
                type: 'PlayRequested'
            }
        ]);
    });

    test('scrubs video fractions with [0, 1] clamping while ignoring idle, photo, Live TV, non-finite, and zero-runtime sessions', () => {
        const events: ReceiverEvent[] = [];
        let state: ReceiverState = createInitialState();

        const handlers = createReceiverInputHandlers({
            dispatch: (event): void => {
                events.push(event);
            },
            getCurrentTimeSec: (): number => 25,
            getState: (): ReceiverState => state
        });

        // Idle (no itemId)
        handlers.onScrubToFraction?.(0.5);
        expect(events).toHaveLength(0);

        // Photo item
        state = {
            ...state,
            session: {
                ...state.session,
                item: { Id: 'p-1', MediaType: 'Photo', Type: 'Photo' },
                itemId: 'p-1',
                runtimeTicks: 100_000_000
            }
        };
        handlers.onScrubToFraction?.(0.5);
        expect(events).toHaveLength(0);

        // Live TV item
        state = {
            ...state,
            session: {
                ...state.session,
                item: { Id: 'ch-1', Type: 'TvChannel' },
                itemId: 'ch-1',
                mediaSource: { Id: 'live', IsInfiniteStream: true },
                runtimeTicks: 100_000_000
            }
        };
        handlers.onScrubToFraction?.(0.5);
        expect(events).toHaveLength(0);

        // Video with invalid runtime or non-finite fraction
        state = {
            ...state,
            session: {
                ...state.session,
                item: { Id: 'm-1', MediaType: 'Video', Type: 'Movie' },
                itemId: 'm-1',
                mediaSource: { Id: 'ms-1', IsInfiniteStream: false },
                runtimeTicks: 0
            }
        };
        handlers.onScrubToFraction?.(0.5);

        state = {
            ...state,
            session: { ...state.session, runtimeTicks: 1_000_000_000 }
        };
        handlers.onScrubToFraction?.(Number.NaN);
        handlers.onScrubToFraction?.(Number.POSITIVE_INFINITY);
        expect(events).toHaveLength(0);

        // Valid scrubbing with clamping
        handlers.onScrubToFraction?.(0.5);
        handlers.onScrubToFraction?.(-0.25);
        handlers.onScrubToFraction?.(1.5);

        expect(events).toStrictEqual([
            {
                currentMediaTimeSec: 25,
                positionTicks: 500_000_000,
                type: 'SeekRequested'
            },
            {
                currentMediaTimeSec: 25,
                positionTicks: 0,
                type: 'SeekRequested'
            },
            {
                currentMediaTimeSec: 25,
                positionTicks: 1_000_000_000,
                type: 'SeekRequested'
            }
        ]);
    });

    test('seeks by relative delta with zero clamping and maps photo deltas to prev/next track', () => {
        const events: ReceiverEvent[] = [];
        let state: ReceiverState = createInitialState();

        const handlers = createReceiverInputHandlers({
            dispatch: (event): void => {
                events.push(event);
            },
            getCurrentTimeSec: (): number => 20,
            getState: (): ReceiverState => state
        });

        // Idle -> no-op
        handlers.onSeekBySec(30);
        expect(events).toHaveLength(0);

        // Photo -> PreviousTrack / NextTrack
        state = {
            ...state,
            session: {
                ...state.session,
                item: { Id: 'p-1', MediaType: 'Photo', Type: 'Photo' },
                itemId: 'p-1'
            }
        };
        handlers.onSeekBySec(-30);
        handlers.onSeekBySec(30);

        // Video with server-seek offset -> SeekRequested clamped at 0
        state = {
            ...state,
            session: {
                ...state.session,
                canClientSeek: false,
                item: { Id: 'm-1', MediaType: 'Video', Type: 'Movie' },
                itemId: 'm-1',
                startPositionTicks: 100_000_000
            }
        };
        handlers.onSeekBySec(30);
        handlers.onSeekBySec(-120);

        expect(events).toStrictEqual([
            { type: 'PreviousTrackRequested' },
            { type: 'NextTrackRequested' },
            {
                currentMediaTimeSec: 20,
                positionTicks: 600_000_000,
                type: 'SeekRequested'
            },
            {
                currentMediaTimeSec: 20,
                positionTicks: 0,
                type: 'SeekRequested'
            }
        ]);
    });
});
