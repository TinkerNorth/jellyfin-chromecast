import {
    isLiveTvItem,
    isPhotoItem,
    secondsToTicks,
    ticksToSeconds
} from '../domain/mediaSource';
import { computePositionTicks } from '../domain/reporting';
import type {
    ReceiverEvent,
    ReceiverState,
    SleepTimerState
} from '../domain/state';
import type { InputControllerHandlers } from '../ui/inputController';

export interface ReceiverInputDeps {
    readonly dispatch: (event: ReceiverEvent) => void;
    readonly getCurrentTimeSec: () => number;
    readonly getState: () => ReceiverState;
}

/**
 * Resolve the next sleep timer preset in the cycle: off -> 15m -> 30m -> 60m -> end_of_item -> off.
 * @param sleepTimer - Active SleepTimerState, or null when off.
 * @returns Next SleepTimerRequested event.
 */
export function resolveNextSleepTimerEvent(
    sleepTimer: SleepTimerState | null
): Extract<ReceiverEvent, { readonly type: 'SleepTimerRequested' }> {
    if (sleepTimer === null) {
        return { minutes: 15, mode: 'minutes', type: 'SleepTimerRequested' };
    }

    if (sleepTimer.mode === 'end_of_item') {
        return { mode: 'off', type: 'SleepTimerRequested' };
    }

    if (sleepTimer.totalMinutes === 15) {
        return { minutes: 30, mode: 'minutes', type: 'SleepTimerRequested' };
    }

    if (sleepTimer.totalMinutes === 30) {
        return { minutes: 60, mode: 'minutes', type: 'SleepTimerRequested' };
    }

    return { mode: 'end_of_item', type: 'SleepTimerRequested' };
}

/**
 * Cycle through available subtitle streams for the current playback session, turning captions off after the last track.
 * @param deps - Input binding dependencies.
 */
function handleCycleCaptions(deps: ReceiverInputDeps): void {
    const currentState = deps.getState();
    const subtitleIndices: number[] = [];

    for (const stream of currentState.session.mediaSource?.MediaStreams ?? []) {
        if (
            stream.Type === 'Subtitle' &&
            stream.Index !== null &&
            stream.Index !== undefined
        ) {
            subtitleIndices.push(stream.Index);
        }
    }

    if (subtitleIndices.length === 0) {
        return;
    }

    const currentIndex = currentState.session.subtitleStreamIndex;
    const pos =
        currentIndex !== null && currentIndex >= 0
            ? subtitleIndices.indexOf(currentIndex)
            : -1;
    const candidate = pos < 0 ? subtitleIndices[0] : subtitleIndices[pos + 1];

    deps.dispatch({
        currentMediaTimeSec: deps.getCurrentTimeSec(),
        index: candidate ?? -1,
        type: 'SetSubtitleStreamIndexRequested'
    });
}

/**
 * Start immediate playback for a selected item from the idle interactive browse shelf.
 * @param deps - Input binding dependencies.
 * @param itemId - Selected Jellyfin browse shelf item ID.
 */
function handlePlayBrowseItem(deps: ReceiverInputDeps, itemId: string): void {
    const match = deps
        .getState()
        .browseItems.find((entry) => entry.id === itemId);

    if (match === undefined) {
        return;
    }

    deps.dispatch({
        mode: 'PlayNow',
        options: Object.freeze({
            items: Object.freeze([match.item])
        }),
        type: 'PlayRequested'
    });
}

/**
 * Seek playback to a normalized progress fraction in [0, 1] when the active item supports scrubbing.
 * @param deps - Input binding dependencies.
 * @param fraction - Normalized target fraction across total runtime.
 */
function handleScrubToFraction(
    deps: ReceiverInputDeps,
    fraction: number
): void {
    const currentState = deps.getState();
    const runtimeTicks = currentState.session.runtimeTicks;

    if (
        currentState.session.itemId === null ||
        isPhotoItem(currentState.session.item) ||
        isLiveTvItem(
            currentState.session.item,
            currentState.session.mediaSource
        ) ||
        !Number.isFinite(fraction) ||
        runtimeTicks <= 0
    ) {
        return;
    }

    const clamped = Math.max(0, Math.min(1, fraction));
    const positionSec = ticksToSeconds(runtimeTicks) * clamped;

    deps.dispatch({
        currentMediaTimeSec: deps.getCurrentTimeSec(),
        positionTicks: secondsToTicks(positionSec),
        type: 'SeekRequested'
    });
}

/**
 * Seek playback by a relative number of seconds, or step photos prev/next when displaying a photo slideshow.
 * @param deps - Input binding dependencies.
 * @param deltaSec - Relative seek delta in seconds.
 */
function handleSeekBySec(deps: ReceiverInputDeps, deltaSec: number): void {
    const currentState = deps.getState();

    if (currentState.session.itemId === null) {
        return;
    }

    if (isPhotoItem(currentState.session.item)) {
        deps.dispatch({
            type: deltaSec < 0 ? 'PreviousTrackRequested' : 'NextTrackRequested'
        });

        return;
    }

    const currentMediaTimeSec = deps.getCurrentTimeSec();
    const currentTicks = computePositionTicks(
        currentState.session,
        currentMediaTimeSec
    );

    deps.dispatch({
        currentMediaTimeSec,
        positionTicks: Math.max(0, currentTicks + secondsToTicks(deltaSec)),
        type: 'SeekRequested'
    });
}

/**
 * Build the complete InputControllerHandlers map translating D-pad/touch/keyboard interactions into ReceiverEvents.
 * @param deps - Dispatcher, current playback clock, and state accessor.
 * @returns Frozen InputControllerHandlers bound to the active receiver.
 */
export function createReceiverInputHandlers(
    deps: ReceiverInputDeps
): InputControllerHandlers {
    return Object.freeze({
        onAdjustSubtitleOffset: (deltaMs: number): void => {
            deps.dispatch({
                deltaMs,
                type: 'SetSubtitleOffsetRequested'
            });
        },
        onCycleCaptions: (): void => {
            handleCycleCaptions(deps);
        },
        onCycleSleepTimer: (): void => {
            deps.dispatch(
                resolveNextSleepTimerEvent(deps.getState().sleepTimer)
            );
        },
        onNextChapter: (): void => {
            deps.dispatch({
                currentMediaTimeSec: deps.getCurrentTimeSec(),
                type: 'NextChapterRequested'
            });
        },
        onNextTrack: (): void => {
            deps.dispatch({ type: 'NextTrackRequested' });
        },
        onPlayBrowseItem: (itemId: string): void => {
            handlePlayBrowseItem(deps, itemId);
        },
        onPlayPause: (): void => {
            deps.dispatch({ type: 'PlayPauseRequested' });
        },
        onPreviousChapter: (): void => {
            deps.dispatch({
                currentMediaTimeSec: deps.getCurrentTimeSec(),
                type: 'PreviousChapterRequested'
            });
        },
        onPrevTrack: (): void => {
            deps.dispatch({ type: 'PreviousTrackRequested' });
        },
        onResetSubtitleOffset: (): void => {
            deps.dispatch({
                offsetMs: 0,
                type: 'SetSubtitleOffsetRequested'
            });
        },
        onScrubToFraction: (fraction: number): void => {
            handleScrubToFraction(deps, fraction);
        },
        onSeekBySec: (deltaSec: number): void => {
            handleSeekBySec(deps, deltaSec);
        },
        onStop: (): void => {
            deps.dispatch({ fromNativeCaf: false, type: 'StopRequested' });
        },
        onToggleStats: (): void => {
            deps.dispatch({ type: 'ToggleStatsRequested' });
        }
    });
}
