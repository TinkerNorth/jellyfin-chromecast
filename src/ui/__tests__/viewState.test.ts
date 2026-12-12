import { beforeEach, describe, expect, test } from 'vitest';
import { installCastTestHarness } from '../../test/castTestHarness';
import { deriveViewState, type OverlayIntent } from '../viewState';

describe('deriveViewState exhaustive invariant truth table', () => {
    beforeEach(() => {
        installCastTestHarness();
    });

    test('always projects playback whenever player is non-IDLE or a load is in flight', () => {
        const playerStates: framework.messages.PlayerState[] = [
            cast.framework.messages.PlayerState.IDLE,
            cast.framework.messages.PlayerState.BUFFERING,
            cast.framework.messages.PlayerState.PLAYING,
            cast.framework.messages.PlayerState.PAUSED
        ];
        const intents: OverlayIntent[] = ['waiting', 'details'];
        const loadingFlags = [false, true];

        for (const playerState of playerStates) {
            for (const overlayIntent of intents) {
                for (const isLoading of loadingFlags) {
                    const result = deriveViewState({
                        isLoading,
                        overlayIntent,
                        playerState
                    });

                    expect(Object.isFrozen(result)).toBe(true);

                    if (
                        isLoading ||
                        playerState !== cast.framework.messages.PlayerState.IDLE
                    ) {
                        expect(result).toStrictEqual({
                            mode: 'playback',
                            showDetailsOverlay: false,
                            showWaitingOverlay: false
                        });
                    } else if (overlayIntent === 'details') {
                        expect(result).toStrictEqual({
                            mode: 'details',
                            showDetailsOverlay: true,
                            showWaitingOverlay: false
                        });
                    } else {
                        expect(result).toStrictEqual({
                            mode: 'waiting',
                            showDetailsOverlay: false,
                            showWaitingOverlay: true
                        });
                    }
                }
            }
        }
    });
});
