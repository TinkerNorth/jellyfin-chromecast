import type { ReceiverPreferences } from './preferences';
import {
    EMPTY_CAPABILITY_OVERRIDES,
    mergeCapabilityOverrides,
    type CapabilityOverrides
} from './recovery';

/**
 * Intersect validated sender and saved ceilings. A missing ceiling imposes no limit.
 * @param senderBps - Positive sender bitrate or null for automatic selection.
 * @param preferenceBps - Positive saved bitrate or null for automatic selection.
 * @returns Tightest applicable bitrate in bits per second, or null for automatic selection.
 */
export function resolveBitrateCap(
    senderBps: number | null,
    preferenceBps: number | null
): number | null {
    if (senderBps === null) {
        return preferenceBps;
    }

    return preferenceBps === null
        ? senderBps
        : Math.min(senderBps, preferenceBps);
}

/**
 * Derive receiver policy for new items and capability reports. Only an active
 * attempt can additionally restrict the profile with its recovery state.
 * @param preferences - Resolved global and device preferences.
 * @param recovery - Downgrades owned by the current item, if applicable.
 * @returns Immutable playback constraints.
 */
export function resolvePlaybackOverrides(
    preferences: ReceiverPreferences,
    recovery: CapabilityOverrides = EMPTY_CAPABILITY_OVERRIDES
): CapabilityOverrides {
    return mergeCapabilityOverrides(recovery, {
        ...preferences,
        enableAssSubtitles:
            preferences.enableClientSubtitles && preferences.enableAssSubtitles,
        enablePgsSubtitles:
            preferences.enableClientSubtitles && preferences.enablePgsSubtitles
    });
}
