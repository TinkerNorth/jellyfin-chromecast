export interface ProgressThrottleState {
    readonly lastSenderReportMs: number;
    readonly lastServerReportMs: number;
}

export interface ProgressThrottleDecision {
    readonly nextState: ProgressThrottleState;
    readonly reportToSender: boolean;
    readonly reportToServer: boolean;
}

export interface ProgressThrottleConfig {
    readonly senderIntervalMs: number;
    readonly serverIntervalMs: number;
}

export const DEFAULT_PROGRESS_THROTTLE_CONFIG: ProgressThrottleConfig =
    Object.freeze({
        senderIntervalMs: 1500,
        serverIntervalMs: 5000
    });

/**
 * Create an initial immutable progress throttle state.
 * @param initialTimestampMs - Baseline timestamp in milliseconds.
 * @returns Frozen initial throttle state.
 */
export function createProgressThrottleState(
    initialTimestampMs = 0
): ProgressThrottleState {
    return Object.freeze({
        lastSenderReportMs: initialTimestampMs,
        lastServerReportMs: initialTimestampMs
    });
}

/**
 * Decide whether to report progress to senders and/or Jellyfin server, advancing timestamps independently.
 * @param state - Current immutable throttle state.
 * @param nowMs - Current epoch time in milliseconds.
 * @param config - Interval thresholds.
 * @returns Immutable throttle decision and next state.
 */
export function evaluateProgressThrottle(
    state: ProgressThrottleState,
    nowMs: number,
    config: ProgressThrottleConfig = DEFAULT_PROGRESS_THROTTLE_CONFIG
): ProgressThrottleDecision {
    const reportToServer =
        nowMs - state.lastServerReportMs >= config.serverIntervalMs;
    const reportToSender =
        reportToServer ||
        nowMs - state.lastSenderReportMs >= config.senderIntervalMs;

    if (!reportToSender) {
        return Object.freeze({
            nextState: state,
            reportToSender: false,
            reportToServer: false
        });
    }

    return Object.freeze({
        nextState: Object.freeze({
            lastSenderReportMs: nowMs,
            lastServerReportMs: reportToServer
                ? nowMs
                : state.lastServerReportMs
        }),
        reportToSender: true,
        reportToServer
    });
}
