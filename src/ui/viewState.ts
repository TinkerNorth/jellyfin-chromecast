export type OverlayIntent = 'details' | 'waiting';
export type ReceiverViewMode = 'details' | 'playback' | 'waiting';

export interface ViewStateInput {
    readonly isLoading: boolean;
    readonly overlayIntent: OverlayIntent;
    readonly playerState: framework.messages.PlayerState;
}

export interface ReceiverViewState {
    readonly mode: ReceiverViewMode;
    readonly showDetailsOverlay: boolean;
    readonly showWaitingOverlay: boolean;
}

const PLAYBACK_VIEW_STATE: ReceiverViewState = Object.freeze({
    mode: 'playback',
    showDetailsOverlay: false,
    showWaitingOverlay: false
});

const WAITING_VIEW_STATE: ReceiverViewState = Object.freeze({
    mode: 'waiting',
    showDetailsOverlay: false,
    showWaitingOverlay: true
});

const DETAILS_VIEW_STATE: ReceiverViewState = Object.freeze({
    mode: 'details',
    showDetailsOverlay: true,
    showWaitingOverlay: false
});

/**
 * Derive the immutable receiver UI state from CAF player state and overlay intent.
 * @param input - Current player, loading, and overlay intent state.
 * @returns Frozen receiver UI state projection.
 */
export function deriveViewState(input: ViewStateInput): ReceiverViewState {
    const isIdle =
        input.playerState === cast.framework.messages.PlayerState.IDLE;

    if (input.isLoading || !isIdle) {
        return PLAYBACK_VIEW_STATE;
    }

    if (input.overlayIntent === 'details') {
        return DETAILS_VIEW_STATE;
    }

    return WAITING_VIEW_STATE;
}
