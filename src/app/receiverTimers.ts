import { ignorePromiseErrors } from '../domain/guards';
import { buildReportingParams } from '../domain/reporting';
import type {
    OverlayTimerId,
    ReceiverEvent,
    ReceiverState
} from '../domain/state';
import type { JellyfinClient } from '../jellyfin/client';

export const INITIAL_TRANSCODE_STALL_WATCHDOG_MS = 30_000;
export const STALL_WATCHDOG_MS = 15_000;

const ERROR_COUNTDOWN_TICK_MS = 1_000;
const PAUSED_PROGRESS_HEARTBEAT_MS = 60_000;
const TRANSCODER_PING_MIN_GAP_MS = 5_000;

export interface ReceiverTimerManagerDeps {
    readonly dispatch: (event: ReceiverEvent) => void;
    readonly getClient: () => JellyfinClient | null;
    readonly getCurrentTimeSec: () => number;
    readonly getState: () => ReceiverState;
    readonly nowMs: () => number;
    readonly renderCurrent: () => void;
}

/**
 * Map an OverlayTimerId exhaustively to the ReceiverEvent dispatched when that timer fires.
 * @param timerId - Expired OverlayTimerId slot.
 * @returns Corresponding ReceiverEvent.
 */
function resolveOverlayTimerEvent(timerId: OverlayTimerId): ReceiverEvent {
    switch (timerId) {
        case 'error_return':
            return { type: 'ErrorScreenExpired' };
        case 'network_retry':
            return { type: 'NetworkRetryTriggered' };
        case 'photo_slide':
            return { type: 'PhotoAdvanceRequested' };
        case 'buffering':
        case 'osd':
        case 'pause_dim':
        case 'photo_caption':
        case 'segment_toast':
        case 'skip_next':
        case 'syncplay_resync':
        case 'trickplay':
            return { type: 'OverlayTimerExpired' };
    }
}

/**
 * Manages all receiver-scoped timers (overlay timers, sleep timer, error countdown ticker,
 * buffering stall watchdog, paused progress heartbeat, and transcoder keepalive pings).
 */
export class ReceiverTimerManager {
    private readonly deps: ReceiverTimerManagerDeps;
    private errorCountdownTimer: ReturnType<typeof setInterval> | null = null;
    private lastTranscoderCheckInMs = 0;
    private readonly overlayTimers = new Map<
        OverlayTimerId,
        ReturnType<typeof setTimeout>
    >();
    private pausedProgressTimer: ReturnType<typeof setInterval> | null = null;
    private sleepTimerHandle: ReturnType<typeof setTimeout> | null = null;
    private stallWatchdogTimer: ReturnType<typeof setTimeout> | null = null;
    private transcoderPingTimer: ReturnType<typeof setInterval> | null = null;

    /**
     * Construct a ReceiverTimerManager with injected receiver callbacks.
     * @param deps - Dispatcher, client/state/time accessors, and render callback.
     */
    public constructor(deps: ReceiverTimerManagerDeps) {
        this.deps = deps;
    }

    /**
     * Record the timestamp of the most recent transcoder keepalive or progress report.
     */
    public readonly markTranscoderCheckIn = (): void => {
        this.lastTranscoderCheckInMs = this.deps.nowMs();
    };

    /**
     * Cancel and remove a single scheduled overlay timer by identifier.
     * @param timerId - OverlayTimerId to cancel.
     */
    public readonly cancelOverlayTimer = (timerId: OverlayTimerId): void => {
        const existing = this.overlayTimers.get(timerId);

        if (existing !== undefined) {
            clearTimeout(existing);
            this.overlayTimers.delete(timerId);
        }
    };

    /**
     * Schedule or replace a one-shot overlay timer dispatching its corresponding lifecycle event when it fires.
     * @param timerId - OverlayTimerId identifying the timer slot.
     * @param delayMs - Delay in milliseconds before firing.
     */
    public readonly scheduleOverlayTimer = (
        timerId: OverlayTimerId,
        delayMs: number
    ): void => {
        this.cancelOverlayTimer(timerId);

        const safeDelayMs = Math.max(0, delayMs);
        const handle = setTimeout(() => {
            this.overlayTimers.delete(timerId);
            this.deps.dispatch(resolveOverlayTimerEvent(timerId));
        }, safeDelayMs);

        this.overlayTimers.set(timerId, handle);
    };

    /**
     * Clear any armed sleep timer timeout handle.
     */
    public readonly clearSleepTimer = (): void => {
        if (this.sleepTimerHandle !== null) {
            clearTimeout(this.sleepTimerHandle);
            this.sleepTimerHandle = null;
        }
    };

    /**
     * Schedule a one-shot sleep timer dispatching SleepTimerExpired when elapsed.
     * @param delayMs - Delay in milliseconds before stopping playback.
     */
    public readonly scheduleSleepTimer = (delayMs: number): void => {
        this.clearSleepTimer();

        const safeDelayMs = Math.max(0, delayMs);

        this.sleepTimerHandle = setTimeout(() => {
            this.sleepTimerHandle = null;
            this.deps.dispatch({ type: 'SleepTimerExpired' });
        }, safeDelayMs);
    };

    /**
     * Stop the 1-second live error-screen countdown ticker when active.
     */
    public readonly clearErrorCountdownTimer = (): void => {
        if (this.errorCountdownTimer !== null) {
            clearInterval(this.errorCountdownTimer);
            this.errorCountdownTimer = null;
        }
    };

    /**
     * Start an idempotent 1-second live countdown render ticker while a recovery error deadline is active.
     */
    public readonly startErrorCountdownTimer = (): void => {
        if (this.errorCountdownTimer !== null) {
            return;
        }

        this.errorCountdownTimer = setInterval(() => {
            this.deps.renderCurrent();
        }, ERROR_COUNTDOWN_TICK_MS);
    };

    /**
     * Clear any armed buffering stall watchdog timeout.
     */
    public readonly clearStallWatchdog = (): void => {
        if (this.stallWatchdogTimer !== null) {
            clearTimeout(this.stallWatchdogTimer);
            this.stallWatchdogTimer = null;
        }
    };

    /**
     * Arm a one-shot buffering stall watchdog timeout when none is currently pending,
     * using a 30s grace period for initial cold-start or stream-reload transcodes and 15s otherwise.
     */
    public readonly armStallWatchdog = (): void => {
        if (this.stallWatchdogTimer !== null) {
            return;
        }

        const state = this.deps.getState();
        const timeoutMs =
            (!state.hasRenderedFirstFrame || state.session.isChangingStream) &&
            state.session.playMethod === 'Transcode'
                ? INITIAL_TRANSCODE_STALL_WATCHDOG_MS
                : STALL_WATCHDOG_MS;

        this.stallWatchdogTimer = setTimeout(() => {
            this.stallWatchdogTimer = null;
            this.deps.dispatch({
                currentMediaTimeSec: this.deps.getCurrentTimeSec(),
                type: 'PlaybackStalled'
            });
        }, timeoutMs);
    };

    /**
     * Stop the periodic paused-session progress heartbeat timer.
     */
    public readonly stopPausedProgressTimer = (): void => {
        if (this.pausedProgressTimer !== null) {
            clearInterval(this.pausedProgressTimer);
            this.pausedProgressTimer = null;
        }
    };

    /**
     * Start a 60-second paused progress heartbeat so Jellyfin SessionManager keeps paused sessions active past its 5-minute sweep.
     */
    public readonly startPausedProgressTimer = (): void => {
        if (this.pausedProgressTimer !== null) {
            return;
        }

        this.pausedProgressTimer = setInterval(() => {
            const client = this.deps.getClient();

            if (client === null) {
                return;
            }

            const state = this.deps.getState();
            const params = buildReportingParams(
                state.session,
                state.currentMediaTimeSec,
                true,
                state.volume,
                state.repeatMode
            );

            this.markTranscoderCheckIn();
            void ignorePromiseErrors(client.reportPlaybackProgress(params));
        }, PAUSED_PROGRESS_HEARTBEAT_MS);
    };

    /**
     * Stop the transcoder keepalive ping interval timer.
     */
    public readonly stopTranscoderPingTimer = (): void => {
        if (this.transcoderPingTimer !== null) {
            clearInterval(this.transcoderPingTimer);
            this.transcoderPingTimer = null;
        }
    };

    /**
     * Start periodic transcoder keepalive pings for active/paused transcodes.
     * @param playSessionId - Active Jellyfin PlaySessionId.
     */
    public readonly startTranscoderPing = (playSessionId: string): void => {
        this.stopTranscoderPingTimer();
        this.markTranscoderCheckIn();

        this.transcoderPingTimer = setInterval(() => {
            const client = this.deps.getClient();

            if (
                client === null ||
                this.deps.nowMs() - this.lastTranscoderCheckInMs <
                    TRANSCODER_PING_MIN_GAP_MS
            ) {
                return;
            }

            this.markTranscoderCheckIn();
            void ignorePromiseErrors(client.pingPlaybackSession(playSessionId));
        }, TRANSCODER_PING_MIN_GAP_MS);
    };

    /**
     * Clear every timer owned by this manager deterministically during disposal or shutdown.
     */
    public readonly dispose = (): void => {
        for (const timer of this.overlayTimers.values()) {
            clearTimeout(timer);
        }

        this.overlayTimers.clear();
        this.clearErrorCountdownTimer();
        this.clearSleepTimer();
        this.clearStallWatchdog();
        this.stopPausedProgressTimer();
        this.stopTranscoderPingTimer();
    };
}
