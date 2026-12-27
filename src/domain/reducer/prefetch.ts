import { resolveBitrateCap } from '../playbackPlan';
import type { ReceiverPreferences } from '../preferences';
import type { PrefetchedPlayback, ReceiverState } from '../state';
import type { ReduceResult } from './helpers';

/**
 * Determine whether any DeviceProfile-affecting receiver preference changed.
 * @param state - Active receiver state.
 * @param next - Updated ReceiverPreferences.
 * @param senderCap - Sender override for the new profile.
 * @returns True when Jellyfin capabilities should be re-reported.
 */
export function didProfilePreferencesChange(
    state: ReceiverState,
    next: ReceiverPreferences,
    senderCap = state.maxBitrateOverride
): boolean {
    const prev = state.preferences;

    return (
        prev.disableDolbyVision !== next.disableDolbyVision ||
        prev.disableHevc !== next.disableHevc ||
        prev.enableAssSubtitles !== next.enableAssSubtitles ||
        prev.enableClientSubtitles !== next.enableClientSubtitles ||
        prev.enableHdr !== next.enableHdr ||
        prev.enablePgsSubtitles !== next.enablePgsSubtitles ||
        prev.enableSurroundSound !== next.enableSurroundSound ||
        prev.forceStereoDownmix !== next.forceStereoDownmix ||
        resolveBitrateCap(state.maxBitrateOverride, prev.maxBitrateCap) !==
            resolveBitrateCap(senderCap, next.maxBitrateCap) ||
        prev.maxResolutionCap !== next.maxResolutionCap
    );
}

/**
 * Invalidate both cached and in-flight plans when the queue or negotiation changes.
 * @param state - State before the transition.
 * @param result - Reduced state and effects.
 * @returns The original result unless a revision boundary was crossed.
 */
export function invalidateStalePrefetch(
    state: ReceiverState,
    result: ReduceResult
): ReduceResult {
    const next = result.state;
    const profileChanged =
        (state.preferences !== next.preferences ||
            state.maxBitrateOverride !== next.maxBitrateOverride) &&
        didProfilePreferencesChange(
            state,
            next.preferences,
            next.maxBitrateOverride
        );

    if (
        state.auth === next.auth &&
        state.senderId === next.senderId &&
        state.loadGeneration === next.loadGeneration &&
        state.queue === next.queue &&
        state.playbackRate === next.playbackRate &&
        !(
            next.bootStage === 'checking_tv' &&
            state.bootStage !== next.bootStage
        ) &&
        state.repeatMode === next.repeatMode &&
        !profileChanged
    ) {
        return result;
    }

    return Object.freeze({
        effects: result.effects,
        state: Object.freeze({
            ...next,
            prefetchedNext: null,
            prefetchRevision: state.prefetchRevision + 1
        })
    });
}

/**
 * Match a cached plan to the next item and current playback inputs.
 * @param state - State at queue handoff.
 * @param itemId - Selected next item ID, if any.
 * @returns The matching plan or null when a fresh request is required.
 */
export function matchingPrefetch(
    state: ReceiverState,
    itemId: string | undefined
): PrefetchedPlayback | null {
    const plan = state.prefetchedNext;

    return plan !== null &&
        plan.itemId === itemId &&
        plan.revision === state.prefetchRevision
        ? plan
        : null;
}
