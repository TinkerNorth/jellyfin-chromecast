import { version as clientVersion } from '../package.json';
import { createReceiver } from './app/receiver';
import { createCafRuntime } from './cast/cafRuntime';
import {
    isLiveTvItem,
    isPhotoItem,
    secondsToTicks,
    ticksToSeconds
} from './domain/mediaSource';
import { computePositionTicks } from './domain/reporting';
import type { ReceiverEvent, SleepTimerState } from './domain/state';
import { createInputController } from './ui/inputController';
import { createDomRenderer } from './ui/renderer';

const CAF_UNAVAILABLE_MESSAGE =
    'Unable to initialize Google Cast. Please reload.';
const STYLES_LOAD_ERROR_MESSAGE =
    'Unable to load receiver styles. Please reload.';

let booted = false;
let loadListenerRegistered = false;

/**
 * Determine whether the Google Cast Receiver Framework SDK global is available.
 * @returns True when cast.framework is defined.
 */
function isCafSdkAvailable(): boolean {
    return typeof cast !== 'undefined' && typeof cast.framework !== 'undefined';
}

/**
 * Display a Stage 1 boot status error message without throwing.
 * @param message - User-facing status text for #boot-status.
 */
function renderBootStatusMessage(message: string): void {
    const bootStatus = document.getElementById('boot-status');

    if (bootStatus) {
        bootStatus.textContent = message;
    }
}

/**
 * Resolve the next sleep timer preset in the cycle: off -> 15m -> 30m -> 60m -> end_of_item -> off.
 * @param sleepTimer - Active SleepTimerState, or null when off.
 * @returns Next SleepTimerRequested event.
 */
function resolveNextSleepTimerEvent(
    sleepTimer: SleepTimerState | null
): Extract<ReceiverEvent, { type: 'SleepTimerRequested' }> {
    if (!sleepTimer) {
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
 * Load deferred receiver styles, verify CAF SDK availability, and initialize the receiver controller once.
 * @returns Promise resolving after boot completes or defers.
 */
async function bootReceiver(): Promise<void> {
    if (booted) {
        return;
    }

    if (!isCafSdkAvailable()) {
        if (document.readyState !== 'complete') {
            if (!loadListenerRegistered) {
                loadListenerRegistered = true;
                window.addEventListener(
                    'load',
                    () => {
                        void bootReceiver();
                    },
                    { once: true }
                );
            }

            return;
        }

        renderBootStatusMessage(CAF_UNAVAILABLE_MESSAGE);

        return;
    }

    booted = true;

    try {
        await import('./css/receiver.css');
    } catch {
        renderBootStatusMessage(STYLES_LOAD_ERROR_MESSAGE);

        return;
    }

    const castRuntime = createCafRuntime();
    const renderer = createDomRenderer(document, true);
    const receiver = createReceiver({
        castRuntime,
        clientVersion,
        renderer
    });
    const inputController = createInputController(document, {
        onAdjustSubtitleOffset: (deltaMs: number): void => {
            receiver.dispatch({
                deltaMs,
                type: 'SetSubtitleOffsetRequested'
            });
        },
        onCycleCaptions: (): void => {
            const currentState = receiver.getState();
            const subtitleIndices: number[] = [];

            for (const stream of currentState.session.mediaSource
                ?.MediaStreams ?? []) {
                if (stream.Type === 'Subtitle' && stream.Index != null) {
                    subtitleIndices.push(stream.Index);
                }
            }

            if (subtitleIndices.length === 0) {
                return;
            }

            const currentIndex = currentState.session.subtitleStreamIndex;
            const pos =
                currentIndex != null && currentIndex >= 0
                    ? subtitleIndices.indexOf(currentIndex)
                    : -1;
            const nextIndex =
                pos < 0
                    ? (subtitleIndices[0] ?? -1)
                    : pos + 1 < subtitleIndices.length
                      ? (subtitleIndices[pos + 1] ?? -1)
                      : -1;

            receiver.dispatch({
                currentMediaTimeSec: castRuntime.getCurrentTimeSec(),
                index: nextIndex,
                type: 'SetSubtitleStreamIndexRequested'
            });
        },
        onCycleSleepTimer: (): void => {
            receiver.dispatch(
                resolveNextSleepTimerEvent(receiver.getState().sleepTimer)
            );
        },
        onNextChapter: (): void => {
            receiver.dispatch({
                currentMediaTimeSec: castRuntime.getCurrentTimeSec(),
                type: 'NextChapterRequested'
            });
        },
        onNextTrack: (): void => {
            receiver.dispatch({ type: 'NextTrackRequested' });
        },
        onPlayBrowseItem: (itemId: string): void => {
            const match = receiver
                .getState()
                .browseItems.find((entry) => entry.id === itemId);

            if (!match) {
                return;
            }

            receiver.dispatch({
                mode: 'PlayNow',
                options: Object.freeze({
                    items: Object.freeze([match.item])
                }),
                type: 'PlayRequested'
            });
        },
        onPlayPause: (): void => {
            receiver.dispatch({ type: 'PlayPauseRequested' });
        },
        onPreviousChapter: (): void => {
            receiver.dispatch({
                currentMediaTimeSec: castRuntime.getCurrentTimeSec(),
                type: 'PreviousChapterRequested'
            });
        },
        onPrevTrack: (): void => {
            receiver.dispatch({ type: 'PreviousTrackRequested' });
        },
        onResetSubtitleOffset: (): void => {
            receiver.dispatch({
                offsetMs: 0,
                type: 'SetSubtitleOffsetRequested'
            });
        },
        onScrubToFraction: (fraction: number): void => {
            const currentState = receiver.getState();
            const runtimeTicks = currentState.session.runtimeTicks;

            if (
                !currentState.session.itemId ||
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

            receiver.dispatch({
                currentMediaTimeSec: castRuntime.getCurrentTimeSec(),
                positionTicks: secondsToTicks(positionSec),
                type: 'SeekRequested'
            });
        },
        onSeekBySec: (deltaSec: number): void => {
            const currentState = receiver.getState();

            if (!currentState.session.itemId) {
                return;
            }

            if (isPhotoItem(currentState.session.item)) {
                receiver.dispatch({
                    type:
                        deltaSec < 0
                            ? 'PreviousTrackRequested'
                            : 'NextTrackRequested'
                });

                return;
            }

            const currentMediaTimeSec = castRuntime.getCurrentTimeSec();
            const currentTicks = computePositionTicks(
                currentState.session,
                currentMediaTimeSec
            );

            receiver.dispatch({
                currentMediaTimeSec,
                positionTicks: Math.max(
                    0,
                    currentTicks + secondsToTicks(deltaSec)
                ),
                type: 'SeekRequested'
            });
        },
        onStop: (): void => {
            receiver.dispatch({ fromNativeCaf: false, type: 'StopRequested' });
        },
        onToggleStats: (): void => {
            receiver.dispatch({ type: 'ToggleStatsRequested' });
        }
    });

    let shuttingDown = false;

    /**
     * Flush active transcode sessions and dispose receiver resources once on page unload.
     */
    function handleShutdown(): void {
        if (shuttingDown) {
            return;
        }

        shuttingDown = true;
        inputController.dispose();
        receiver.shutdown();
    }

    window.addEventListener('pagehide', handleShutdown, { once: true });
    window.addEventListener('beforeunload', handleShutdown, { once: true });

    receiver.start();
}

if (document.readyState !== 'loading') {
    void bootReceiver();
} else {
    window.addEventListener(
        'DOMContentLoaded',
        () => {
            void bootReceiver();
        },
        { once: true }
    );
}
