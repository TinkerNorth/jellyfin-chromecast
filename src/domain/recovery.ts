import type { MaxResolutionCap } from './preferences';

export interface CapabilityOverrides {
    readonly disableAssSubtitles?: boolean;
    readonly disableAv1: boolean;
    readonly disableClientSubtitles: boolean;
    readonly disableDolbyVision?: boolean;
    readonly disableHdr: boolean;
    readonly disableHevc: boolean;
    readonly disablePgsSubtitles?: boolean;
    readonly disableSurround: boolean;
    readonly forceStereoDownmix?: boolean;
    readonly maxResolutionCap?: MaxResolutionCap;
}

export interface RecoveryState {
    readonly networkRetryCount: number;
    readonly overrides: CapabilityOverrides;
    readonly stallNudgeUsed: boolean;
    readonly usedForceTranscode: boolean;
}

export type RecoveryStep =
    | Readonly<{
          forceTranscode: boolean;
          kind: 'retry';
          nextRecovery: RecoveryState;
          reason: string;
      }>
    | Readonly<{
          kind: 'exhausted';
          message: string;
      }>;

export const EMPTY_CAPABILITY_OVERRIDES: CapabilityOverrides = Object.freeze({
    disableAssSubtitles: false,
    disableAv1: false,
    disableClientSubtitles: false,
    disableDolbyVision: false,
    disableHdr: false,
    disableHevc: false,
    disablePgsSubtitles: false,
    disableSurround: false,
    forceStereoDownmix: false,
    maxResolutionCap: 'auto'
});

/**
 * Create a clean initial RecoveryState for a brand-new playback item.
 * @returns Frozen RecoveryState.
 */
export function createInitialRecoveryState(): RecoveryState {
    return Object.freeze({
        networkRetryCount: 0,
        overrides: EMPTY_CAPABILITY_OVERRIDES,
        stallNudgeUsed: false,
        usedForceTranscode: false
    });
}

/**
 * Merge user preferences with active error-recovery downgrades into effective profile overrides.
 * @param recoveryOverrides - Active session downgrade flags.
 * @param prefs - User preference flags affecting capabilities.
 * @returns Frozen effective CapabilityOverrides.
 */
export function mergeCapabilityOverrides(
    recoveryOverrides: CapabilityOverrides,
    prefs: Readonly<{
        disableDolbyVision?: boolean;
        disableHevc?: boolean;
        enableAssSubtitles?: boolean;
        enableClientSubtitles: boolean;
        enableHdr: boolean;
        enablePgsSubtitles?: boolean;
        enableSurroundSound: boolean;
        forceStereoDownmix?: boolean;
        maxResolutionCap?: MaxResolutionCap;
    }>
): CapabilityOverrides {
    const baseCap = recoveryOverrides.maxResolutionCap ?? 'auto';
    const maxResolutionCap =
        prefs.maxResolutionCap && prefs.maxResolutionCap !== 'auto'
            ? prefs.maxResolutionCap
            : baseCap;

    return Object.freeze({
        disableAssSubtitles:
            Boolean(recoveryOverrides.disableAssSubtitles) ||
            prefs.enableAssSubtitles === false,
        disableAv1: recoveryOverrides.disableAv1,
        disableClientSubtitles:
            recoveryOverrides.disableClientSubtitles ||
            !prefs.enableClientSubtitles,
        disableDolbyVision:
            Boolean(recoveryOverrides.disableDolbyVision) ||
            Boolean(prefs.disableDolbyVision),
        disableHdr: recoveryOverrides.disableHdr || !prefs.enableHdr,
        disableHevc:
            recoveryOverrides.disableHevc || Boolean(prefs.disableHevc),
        disablePgsSubtitles:
            Boolean(recoveryOverrides.disablePgsSubtitles) ||
            prefs.enablePgsSubtitles === false,
        disableSurround:
            recoveryOverrides.disableSurround || !prefs.enableSurroundSound,
        forceStereoDownmix:
            Boolean(recoveryOverrides.forceStereoDownmix) ||
            Boolean(prefs.forceStereoDownmix),
        maxResolutionCap
    });
}

/**
 * Classify a CAF detailed error code into a recovery category.
 * @param code - Optional CAF/Shaka detailed error code string.
 * @returns Classification category.
 */
export function classifyPlaybackError(
    code?: string
): 'audio' | 'network' | 'subtitle' | 'video' {
    const normalized = (code ?? '').toLowerCase();

    if (
        normalized === '102' ||
        normalized === '104' ||
        normalized.includes('network') ||
        normalized.includes('http') ||
        normalized.includes('timeout') ||
        normalized.includes('manifest')
    ) {
        return 'network';
    }

    if (
        normalized.includes('subtitle') ||
        normalized.includes('caption') ||
        normalized.includes('text_track') ||
        normalized.includes('pgs') ||
        normalized.includes('ass') ||
        normalized.includes('ssa')
    ) {
        return 'subtitle';
    }

    if (
        normalized === '301' ||
        normalized === '302' ||
        normalized.includes('audio')
    ) {
        return 'audio';
    }

    return 'video';
}

/**
 * Create a recovery step disabling client-rendered subtitles in favor of server-rendered subtitles.
 * @param recovery - Current RecoveryState.
 * @returns Frozen retry RecoveryStep.
 */
function createSubtitleFallbackStep(recovery: RecoveryState): RecoveryStep {
    return Object.freeze({
        forceTranscode: false,
        kind: 'retry',
        nextRecovery: Object.freeze({
            ...recovery,
            overrides: Object.freeze({
                ...recovery.overrides,
                disableClientSubtitles: true
            })
        }),
        reason: 'Falling back to server-rendered subtitles'
    });
}

/**
 * Advance surgical multi-step error recovery before resorting to full transcode or failing.
 * @param recovery - Current RecoveryState for the active item.
 * @param context - Active stream traits and detailed CAF error code.
 * @returns Next RecoveryStep (surgical retry or exhausted).
 */
export function computeNextRecoveryStep(
    recovery: RecoveryState,
    context: Readonly<{
        detailedErrorCode?: string;
        isClientSubtitleActive?: boolean;
        isDolbyVisionActive?: boolean;
        isHdrActive: boolean;
        isHevcOrAv1Active: boolean;
        isSurroundActive: boolean;
        isTranscoding: boolean;
    }>
): RecoveryStep {
    const category = classifyPlaybackError(context.detailedErrorCode);

    if (category === 'network' && recovery.networkRetryCount < 1) {
        return Object.freeze({
            forceTranscode: false,
            kind: 'retry',
            nextRecovery: Object.freeze({
                ...recovery,
                networkRetryCount: recovery.networkRetryCount + 1
            }),
            reason: 'Retrying after transient network error'
        });
    }

    if (
        category === 'subtitle' &&
        context.isClientSubtitleActive &&
        !recovery.overrides.disableClientSubtitles
    ) {
        return createSubtitleFallbackStep(recovery);
    }

    if (
        category === 'audio' &&
        context.isSurroundActive &&
        !recovery.overrides.disableSurround
    ) {
        return Object.freeze({
            forceTranscode: false,
            kind: 'retry',
            nextRecovery: Object.freeze({
                ...recovery,
                overrides: Object.freeze({
                    ...recovery.overrides,
                    disableSurround: true
                })
            }),
            reason: 'Falling back to stereo audio'
        });
    }

    if (
        context.isDolbyVisionActive &&
        !recovery.overrides.disableDolbyVision &&
        !recovery.overrides.disableHdr
    ) {
        return Object.freeze({
            forceTranscode: false,
            kind: 'retry',
            nextRecovery: Object.freeze({
                ...recovery,
                overrides: Object.freeze({
                    ...recovery.overrides,
                    disableDolbyVision: true
                })
            }),
            reason: 'Falling back from Dolby Vision to HDR10'
        });
    }

    if (context.isHdrActive && !recovery.overrides.disableHdr) {
        return Object.freeze({
            forceTranscode: false,
            kind: 'retry',
            nextRecovery: Object.freeze({
                ...recovery,
                overrides: Object.freeze({
                    ...recovery.overrides,
                    disableHdr: true
                })
            }),
            reason: 'Falling back to SDR video'
        });
    }

    if (
        context.isHevcOrAv1Active &&
        (!recovery.overrides.disableHevc || !recovery.overrides.disableAv1)
    ) {
        return Object.freeze({
            forceTranscode: false,
            kind: 'retry',
            nextRecovery: Object.freeze({
                ...recovery,
                overrides: Object.freeze({
                    ...recovery.overrides,
                    disableAv1: true,
                    disableHevc: true
                })
            }),
            reason: 'Falling back to H.264 video'
        });
    }

    if (
        context.isClientSubtitleActive &&
        !recovery.overrides.disableClientSubtitles
    ) {
        return createSubtitleFallbackStep(recovery);
    }

    if (!context.isTranscoding && !recovery.usedForceTranscode) {
        return Object.freeze({
            forceTranscode: true,
            kind: 'retry',
            nextRecovery: Object.freeze({
                ...recovery,
                usedForceTranscode: true
            }),
            reason: 'Switching to server transcode'
        });
    }

    return Object.freeze({
        kind: 'exhausted',
        message: `Playback failed (${context.detailedErrorCode ?? 'MediaError'})`
    });
}
