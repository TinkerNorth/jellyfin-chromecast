import type { MaxResolutionCap } from './capabilities';
import { t, type SupportedLocale } from './i18n';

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

const SUBTITLE_CODEC_ERROR_RE = /\b(?:pgs|ass|ssa)\b/;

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
        prefs.maxResolutionCap !== undefined &&
        prefs.maxResolutionCap !== 'auto'
            ? prefs.maxResolutionCap
            : baseCap;

    return Object.freeze({
        disableAssSubtitles:
            recoveryOverrides.disableAssSubtitles === true ||
            prefs.enableAssSubtitles === false,
        disableAv1: recoveryOverrides.disableAv1,
        disableClientSubtitles:
            recoveryOverrides.disableClientSubtitles ||
            !prefs.enableClientSubtitles,
        disableDolbyVision:
            recoveryOverrides.disableDolbyVision === true ||
            prefs.disableDolbyVision === true,
        disableHdr: recoveryOverrides.disableHdr || !prefs.enableHdr,
        disableHevc:
            recoveryOverrides.disableHevc || prefs.disableHevc === true,
        disablePgsSubtitles:
            recoveryOverrides.disablePgsSubtitles === true ||
            prefs.enablePgsSubtitles === false,
        disableSurround:
            recoveryOverrides.disableSurround || !prefs.enableSurroundSound,
        forceStereoDownmix:
            recoveryOverrides.forceStereoDownmix === true ||
            prefs.forceStereoDownmix === true,
        maxResolutionCap
    });
}

/**
 * Check whether a normalized CAF error code indicates a transient network or manifest error.
 * @param normalized - Lowercased error code string.
 * @returns True for network-related error codes.
 */
function isNetworkErrorCode(normalized: string): boolean {
    return (
        normalized === '102' ||
        normalized === '104' ||
        normalized.includes('network') ||
        normalized.includes('http') ||
        normalized.includes('timeout') ||
        normalized.includes('manifest')
    );
}

/**
 * Check whether a normalized CAF error code indicates a subtitle rendering or parsing error.
 * Uses word boundaries (treating underscores as token separators) so words like `passthrough` or `assertion` never collide with `ass`.
 * @param normalized - Lowercased error code string.
 * @returns True for subtitle-related error codes.
 */
function isSubtitleErrorCode(normalized: string): boolean {
    return (
        normalized.includes('subtitle') ||
        normalized.includes('caption') ||
        normalized.includes('text_track') ||
        SUBTITLE_CODEC_ERROR_RE.test(normalized.replace(/_/g, ' '))
    );
}

/**
 * Check whether a normalized CAF error code indicates an audio decoding error.
 * @param normalized - Lowercased error code string.
 * @returns True for audio-related error codes.
 */
function isAudioErrorCode(normalized: string): boolean {
    return (
        normalized === '301' ||
        normalized === '302' ||
        normalized.includes('audio')
    );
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

    if (isNetworkErrorCode(normalized)) {
        return 'network';
    }

    if (isSubtitleErrorCode(normalized)) {
        return 'subtitle';
    }

    if (isAudioErrorCode(normalized)) {
        return 'audio';
    }

    return 'video';
}

/**
 * Create a non-transcoding retry RecoveryStep applying a partial override downgrade.
 * @param recovery - Current RecoveryState.
 * @param patch - Override fields to disable for the retry.
 * @param reason - User-facing recovery reason label.
 * @returns Frozen retry RecoveryStep.
 */
function createOverrideRetryStep(
    recovery: RecoveryState,
    patch: Partial<CapabilityOverrides>,
    reason: string
): RecoveryStep {
    return Object.freeze({
        forceTranscode: false,
        kind: 'retry',
        nextRecovery: Object.freeze({
            ...recovery,
            overrides: Object.freeze({
                ...recovery.overrides,
                ...patch
            })
        }),
        reason
    });
}

interface RecoveryContext {
    readonly detailedErrorCode?: string;
    readonly isClientSubtitleActive?: boolean;
    readonly isDolbyVisionActive?: boolean;
    readonly isHdrActive: boolean;
    readonly isHevcOrAv1Active: boolean;
    readonly isSurroundActive: boolean;
    readonly isTranscoding: boolean;
}

/**
 * Evaluate video, subtitle-secondary, and forced-transcode fallback steps after category-specific checks.
 * @param recovery - Current RecoveryState for the active item.
 * @param context - Active stream traits and detailed CAF error code.
 * @param locale - Target SupportedLocale for user-facing recovery reasons.
 * @returns Next RecoveryStep or exhausted.
 */
function computeGeneralFallbackStep(
    recovery: RecoveryState,
    context: RecoveryContext,
    locale: SupportedLocale
): RecoveryStep {
    if (
        context.isDolbyVisionActive === true &&
        recovery.overrides.disableDolbyVision !== true &&
        !recovery.overrides.disableHdr
    ) {
        return createOverrideRetryStep(
            recovery,
            { disableDolbyVision: true },
            t('recoveryFallbackDolbyVision', locale)
        );
    }

    if (context.isHdrActive && !recovery.overrides.disableHdr) {
        return createOverrideRetryStep(
            recovery,
            { disableHdr: true },
            t('recoveryFallbackSdr', locale)
        );
    }

    if (
        context.isHevcOrAv1Active &&
        (!recovery.overrides.disableHevc || !recovery.overrides.disableAv1)
    ) {
        return createOverrideRetryStep(
            recovery,
            { disableAv1: true, disableHevc: true },
            t('recoveryFallbackH264', locale)
        );
    }

    if (
        context.isClientSubtitleActive === true &&
        !recovery.overrides.disableClientSubtitles
    ) {
        return createOverrideRetryStep(
            recovery,
            { disableClientSubtitles: true },
            t('recoveryFallbackSubtitles', locale)
        );
    }

    if (!context.isTranscoding && !recovery.usedForceTranscode) {
        return Object.freeze({
            forceTranscode: true,
            kind: 'retry',
            nextRecovery: Object.freeze({
                ...recovery,
                usedForceTranscode: true
            }),
            reason: t('recoveryFallbackTranscode', locale)
        });
    }

    return Object.freeze({
        kind: 'exhausted',
        message: `Playback failed (${context.detailedErrorCode ?? 'MediaError'})`
    });
}

/**
 * Advance surgical multi-step error recovery before resorting to full transcode or failing.
 * @param recovery - Current RecoveryState for the active item.
 * @param context - Active stream traits and detailed CAF error code.
 * @param locale - Target SupportedLocale for user-facing recovery reasons (defaults to 'en').
 * @returns Next RecoveryStep (surgical retry or exhausted).
 */
export function computeNextRecoveryStep(
    recovery: RecoveryState,
    context: RecoveryContext,
    locale: SupportedLocale = 'en'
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
            reason: t('recoveryRetryNetwork', locale)
        });
    }

    if (
        category === 'subtitle' &&
        context.isClientSubtitleActive === true &&
        !recovery.overrides.disableClientSubtitles
    ) {
        return createOverrideRetryStep(
            recovery,
            { disableClientSubtitles: true },
            t('recoveryFallbackSubtitles', locale)
        );
    }

    if (
        category === 'audio' &&
        context.isSurroundActive &&
        !recovery.overrides.disableSurround
    ) {
        return createOverrideRetryStep(
            recovery,
            { disableSurround: true },
            t('recoveryFallbackStereo', locale)
        );
    }

    return computeGeneralFallbackStep(recovery, context, locale);
}
