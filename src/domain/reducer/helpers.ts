import { appendBreadcrumb, type DiagnosticBreadcrumb } from '../breadcrumbs';
import { formatDisplayName } from '../formatting';
import type {
    JellyfinItem,
    MediaAttachment,
    MediaSourceInfo
} from '../jellyfinTypes';
import { isAudiobookItem, isPhotoItem } from '../mediaSource';
import type { MediaLoadSpec } from '../metadata';
import type { ReceiverPreferences } from '../preferences';
import { getNextQueueItem, type PlaybackQueue } from '../queue';
import {
    type CapabilityOverrides,
    createInitialRecoveryState
} from '../recovery';
import {
    buildReportingParams,
    buildSenderReportingData,
    patchPlaybackSession
} from '../reporting';
import { buildImageUrl, buildServerUrl } from '../serverUrl';
import type {
    OsdToastAccent,
    OsdToastKind,
    OsdToastState,
    PlayOptions,
    ReceiverEffect,
    ReceiverState,
    SyncPlayUiState
} from '../state';
import type { ClientSubtitleFormat } from '../subtitles';

export interface ReduceResult {
    readonly effects: readonly ReceiverEffect[];
    readonly state: ReceiverState;
}

export interface PlaybackCommitPayload {
    readonly currentMediaTimeSec: number;
    readonly generation: number;
    readonly item: JellyfinItem;
    readonly loadSpec: MediaLoadSpec;
    readonly mediaSource: MediaSourceInfo;
}

export interface ReloadOptionOverrides {
    readonly audioStreamIndex?: number;
    readonly forceTranscode?: boolean;
    readonly liveStreamId?: string;
    readonly mediaSourceId?: string;
    readonly startIndex?: number;
    readonly startPositionTicks?: number;
    readonly subtitleStreamIndex?: number;
}

export const BUFFERING_DEBOUNCE_MS = 300;
export const MS_PER_MINUTE = 60_000;
export const ERROR_AUTO_RETURN_MS = MS_PER_MINUTE;
export const ERROR_SKIP_NEXT_MS = 5_000;
export const MAX_SUBTITLE_OFFSET_MS = 5_000;
export const MIN_SUBTITLE_OFFSET_MS = -5_000;
export const NETWORK_RETRY_DELAYS_MS: readonly number[] = Object.freeze([
    3_000, 6_000, 12_000, 20_000
]);
export const OSD_RECOVERY_TOAST_DURATION_MS = 4_000;
export const OSD_STATUS_TOAST_DURATION_MS = 3_000;
export const OSD_TOAST_DURATION_MS = 2_500;
export const PHOTO_CAPTION_DURATION_MS = 4_000;
export const SEGMENT_TOAST_DURATION_MS = 3_500;
export const SLEEP_TIMER_MAX_MINUTES = 240;
export const SLEEP_TIMER_MIN_MINUTES = 1;
export const TRICKPLAY_VISIBLE_DURATION_MS = 3_000;

export const EMPTY_SYNC_PLAY: SyncPlayUiState = Object.freeze({
    groupId: null,
    groupName: null,
    groupState: 'idle',
    participants: Object.freeze([]),
    pendingSyncUntilMs: null
});

const MIN_PLAYBACK_RATE = 0.5;
const MAX_PLAYBACK_RATE = 2.0;
const PHOTO_IMAGE_OPTIONS = Object.freeze({ maxWidth: 1920, quality: 85 });

const ERROR_TIMER_CANCEL_EFFECTS: readonly ReceiverEffect[] = Object.freeze([
    Object.freeze({ timerId: 'error_return', type: 'CancelOverlayTimer' }),
    Object.freeze({ timerId: 'network_retry', type: 'CancelOverlayTimer' }),
    Object.freeze({ timerId: 'skip_next', type: 'CancelOverlayTimer' })
]);

const PLAYBACK_OVERLAY_TIMER_CANCEL_EFFECTS: readonly ReceiverEffect[] =
    Object.freeze([
        Object.freeze({ timerId: 'buffering', type: 'CancelOverlayTimer' }),
        Object.freeze({ timerId: 'pause_dim', type: 'CancelOverlayTimer' }),
        Object.freeze({ timerId: 'osd', type: 'CancelOverlayTimer' }),
        Object.freeze({ timerId: 'photo_slide', type: 'CancelOverlayTimer' }),
        Object.freeze({ timerId: 'photo_caption', type: 'CancelOverlayTimer' }),
        Object.freeze({ timerId: 'segment_toast', type: 'CancelOverlayTimer' }),
        Object.freeze({
            timerId: 'syncplay_resync',
            type: 'CancelOverlayTimer'
        }),
        Object.freeze({ timerId: 'trickplay', type: 'CancelOverlayTimer' })
    ]);

/**
 * Return CancelOverlayTimer effects for all error recovery timers so stale error actions never fire after transitions.
 * @returns Frozen array of CancelOverlayTimer effects for error_return, network_retry, and skip_next.
 */
export function cancelErrorTimers(): readonly ReceiverEffect[] {
    return ERROR_TIMER_CANCEL_EFFECTS;
}

/**
 * Return CancelOverlayTimer effects for all transient playback and HUD overlay timers on teardown.
 * @returns Frozen array of CancelOverlayTimer effects for playback/overlay timers.
 */
export function cancelPlaybackTimers(): readonly ReceiverEffect[] {
    return PLAYBACK_OVERLAY_TIMER_CANCEL_EFFECTS;
}

/**
 * Determine whether the receiver is currently in an active playback phase (playing, paused, or buffering).
 * @param phase - Current ReceiverState phase.
 * @returns True when playback is active.
 */
export function isActivePlaybackPhase(phase: ReceiverState['phase']): boolean {
    return phase === 'playing' || phase === 'paused' || phase === 'buffering';
}

/**
 * Determine whether a Jellyfin item represents video playback (excluding Audio, AudioBook, and Photo items).
 * @param item - Optional Jellyfin item.
 * @returns True when the item should be treated as video playback.
 */
export function isVideoItem(item: JellyfinItem | null | undefined): boolean {
    return (
        !isAudiobookItem(item) &&
        !isPhotoItem(item) &&
        item?.MediaType?.toLowerCase() !== 'audio'
    );
}

/**
 * Clamp a playback speed multiplier into CAF's supported [0.5, 2.0] range.
 * @param rate - Candidate playback rate.
 * @returns Clamped finite playback rate, defaulting to 1 when non-finite.
 */
export function clampPlaybackRate(rate: number): number {
    if (!Number.isFinite(rate)) {
        return 1;
    }

    return Math.max(MIN_PLAYBACK_RATE, Math.min(MAX_PLAYBACK_RATE, rate));
}

/**
 * Clamp a subtitle timing offset in milliseconds to the supported [-5000, 5000] integer range.
 * @param value - Candidate subtitle offset in milliseconds.
 * @returns Clamped finite integer offset in milliseconds, defaulting to 0 when non-finite.
 */
export function clampSubtitleOffsetMs(value: number): number {
    if (!Number.isFinite(value)) {
        return 0;
    }

    return (
        Math.max(
            MIN_SUBTITLE_OFFSET_MS,
            Math.min(MAX_SUBTITLE_OFFSET_MS, Math.round(value))
        ) + 0
    );
}

/**
 * Build an immutable OsdToastState and its paired overlay expiry timer effect.
 * @param kind - Semantic OSD toast category.
 * @param accent - Visual accent color token.
 * @param label - Primary localized toast label.
 * @param nowMs - Current timestamp in milliseconds.
 * @param durationMs - Toast visibility duration in milliseconds.
 * @param detail - Optional secondary detail line.
 * @returns Frozen toast state and ScheduleOverlayTimer effect.
 */
export function createOsdToast(
    kind: OsdToastKind,
    accent: OsdToastAccent,
    label: string,
    nowMs: number,
    durationMs: number,
    detail?: string
): Readonly<{ effect: ReceiverEffect; toast: OsdToastState }> {
    const toast: OsdToastState = Object.freeze({
        accent,
        ...(detail !== undefined && detail.length > 0 ? { detail } : {}),
        expiresAtMs: nowMs + durationMs,
        kind,
        label
    });
    const effect: ReceiverEffect = {
        delayMs: durationMs,
        timerId: 'osd',
        type: 'ScheduleOverlayTimer'
    };

    return Object.freeze({ effect, toast });
}

/**
 * Resolve the display/prefetch URL for a Jellyfin Photo item matching PhotoViewModel rendering.
 * @param item - Jellyfin photo item.
 * @param serverAddress - Active Jellyfin server base URL.
 * @param accessToken - Optional API token for Download fallback when Primary tag is absent.
 * @returns Resolved photo URL or null when unavailable.
 */
export function resolvePhotoUrl(
    item: JellyfinItem,
    serverAddress: string,
    accessToken?: string
): string | null {
    if (item.Id === undefined || item.Id.length === 0) {
        return null;
    }

    const primaryTag = item.ImageTags?.['Primary'];

    if (primaryTag !== undefined && primaryTag.length > 0) {
        return buildImageUrl(
            serverAddress,
            item.Id,
            'Primary',
            primaryTag,
            0,
            PHOTO_IMAGE_OPTIONS
        );
    }

    if (accessToken !== undefined && accessToken.length > 0) {
        const params = new URLSearchParams({ ApiKey: accessToken });

        return buildServerUrl(
            serverAddress,
            `Items/${encodeURIComponent(item.Id)}/Download?${params.toString()}`
        );
    }

    return null;
}

/**
 * Preserve the Cinema Intro feature title only while the feature movie still follows currentIndex in the queue.
 * @param currentFeatureTitle - Current cinemaIntroFeatureTitle state value.
 * @param queue - Updated PlaybackQueue after stepping.
 * @returns Feature title if still playing a pre-roll intro, else null.
 */
export function resolveNextCinemaIntroFeatureTitle(
    currentFeatureTitle: string | null,
    queue: PlaybackQueue
): string | null {
    if (currentFeatureTitle === null) {
        return null;
    }

    const hasRemainingFeature = queue.items
        .slice(queue.currentIndex + 1)
        .some((item) => formatDisplayName(item) === currentFeatureTitle);

    return hasRemainingFeature ? currentFeatureTitle : null;
}

/**
 * Build a CloseLiveStream effect when an active LiveStreamId is present.
 * @param liveStreamId - Active Jellyfin LiveStreamId, or null.
 * @param keepalive - True when closing during unload/shutdown.
 * @returns CloseLiveStream effect or null.
 */
export function maybeCloseLiveStreamEffect(
    liveStreamId: string | null,
    keepalive = false
): ReceiverEffect | null {
    if (liveStreamId === null || liveStreamId.length === 0) {
        return null;
    }

    return {
        ...(keepalive ? { keepalive: true } : {}),
        liveStreamId,
        type: 'CloseLiveStream'
    };
}

/**
 * Append a diagnostic breadcrumb entry to ReceiverState.breadcrumbs.
 * @param state - Current ReceiverState.
 * @param kind - Concise event kind label.
 * @param detail - Concise event detail summary.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen updated breadcrumb trail.
 */
export function recordBreadcrumb(
    state: ReceiverState,
    kind: string,
    detail: string,
    nowMs: number
): readonly DiagnosticBreadcrumb[] {
    return appendBreadcrumb(state.breadcrumbs, {
        detail,
        kind,
        timestampMs: nowMs
    });
}

/**
 * Derive ASS/PGS/VTT client subtitle feature flags from active preferences and recovery overrides.
 * @param prefs - Active ReceiverPreferences.
 * @param overrides - Active recovery CapabilityOverrides.
 * @returns Frozen allowAss/allowPgs/allowVtt option bundle.
 */
export function getClientSubtitleOptions(
    prefs: ReceiverPreferences,
    overrides: CapabilityOverrides
): Readonly<{ allowAss: boolean; allowPgs: boolean; allowVtt: boolean }> {
    const clientSubtitlesEnabled =
        prefs.enableClientSubtitles && !overrides.disableClientSubtitles;

    return Object.freeze({
        allowAss: clientSubtitlesEnabled && prefs.enableAssSubtitles,
        allowPgs: clientSubtitlesEnabled && prefs.enablePgsSubtitles,
        allowVtt: clientSubtitlesEnabled
    });
}

/**
 * Compute the codec-badges visibility deadline from the user's configured duration preference.
 * @param nowMs - Current timestamp in milliseconds.
 * @param prefs - Active ReceiverPreferences.
 * @returns Expiration timestamp in milliseconds, or 0 when badge display duration is disabled.
 */
export function resolveMediaBadgesVisibleUntilMs(
    nowMs: number,
    prefs: ReceiverPreferences
): number {
    return prefs.codecBadgeDurationSec > 0
        ? nowMs + prefs.codecBadgeDurationSec * 1_000
        : 0;
}

/**
 * Build a LoadFontAttachments effect when ASS subtitles have embedded font attachments, or ClearFontAttachments otherwise.
 * @param format - Active client subtitle format, or null.
 * @param itemId - Active Jellyfin item identifier.
 * @param mediaSourceId - Active MediaSource identifier.
 * @param attachments - Optional MediaSource.MediaAttachments array.
 * @returns LoadFontAttachments or ClearFontAttachments effect.
 */
export function buildFontAttachmentEffect(
    format: ClientSubtitleFormat | null,
    itemId: string | null,
    mediaSourceId: string | null,
    attachments: readonly MediaAttachment[] | null | undefined
): ReceiverEffect {
    if (
        format === 'ass' &&
        itemId !== null &&
        mediaSourceId !== null &&
        attachments !== null &&
        attachments !== undefined &&
        attachments.length > 0
    ) {
        return {
            attachments,
            itemId,
            mediaSourceId,
            type: 'LoadFontAttachments'
        };
    }

    return { type: 'ClearFontAttachments' };
}

/**
 * Freeze and return a ReduceResult pair.
 * @param state - Next immutable ReceiverState.
 * @param effects - Side effects to execute.
 * @returns Frozen ReduceResult.
 */
export function transition(
    state: ReceiverState,
    effects: readonly ReceiverEffect[] = []
): ReduceResult {
    return Object.freeze({
        effects: Object.freeze(effects.map((effect) => Object.freeze(effect))),
        state: Object.freeze(state)
    });
}

/**
 * Check whether player callbacks belong to a superseded attempt.
 * @param state - Current playback state.
 * @returns True during resolution and network retry backoff.
 */
export function isPlaybackPending(state: ReceiverState): boolean {
    return (
        state.phase === 'resolving' || state.recoveryError?.kind === 'network'
    );
}

/**
 * Create a clean reset patch when initiating loading of a brand-new item.
 * @param session - Previous playback session retained for stop reporting.
 * @returns Partial ReceiverState resetting first-frame, pause, buffer, toast, pending play options, and error flags.
 */
export function createStartLoadingFields(
    session: ReceiverState['session']
): Pick<
    ReceiverState,
    | 'bufferingSinceMs'
    | 'detailsLoadingItemId'
    | 'hasRenderedFirstFrame'
    | 'networkRetryAttempt'
    | 'osdToast'
    | 'pausedSinceMs'
    | 'pendingPlayOptions'
    | 'pendingQueueRequest'
    | 'recovery'
    | 'recoveryError'
    | 'recoveryReason'
    | 'session'
> {
    return {
        bufferingSinceMs: null,
        detailsLoadingItemId: null,
        hasRenderedFirstFrame: false,
        networkRetryAttempt: 0,
        osdToast: null,
        pausedSinceMs: null,
        pendingPlayOptions: null,
        pendingQueueRequest: null,
        recovery: createInitialRecoveryState(),
        recoveryError: null,
        recoveryReason: null,
        session: session.isChangingStream
            ? patchPlaybackSession(session, { isChangingStream: false })
            : session
    };
}

/**
 * Create a clean reset patch for transient playback overlays, prefetch cache, and recovery state.
 * @returns Partial ReceiverState clearing transient playback fields.
 */
export function createClearedPlaybackFields(): Pick<
    ReceiverState,
    | 'bufferingSinceMs'
    | 'cinemaIntroFeatureTitle'
    | 'currentMediaTimeSec'
    | 'hasRenderedFirstFrame'
    | 'lyrics'
    | 'mediaBadgesVisibleUntilMs'
    | 'networkRetryAttempt'
    | 'osdToast'
    | 'pausedSinceMs'
    | 'pendingPlayOptions'
    | 'pendingQueueRequest'
    | 'photoCaptionVisibleUntilMs'
    | 'prefetchedNext'
    | 'recovery'
    | 'recoveryError'
    | 'recoveryReason'
    | 'segments'
    | 'segmentToast'
    | 'skippedSegmentIds'
    | 'subtitleOffsetMs'
    | 'telemetry'
    | 'trickplayBlobUrl'
    | 'trickplayPreview'
    | 'trickplayVisibleUntilMs'
    | 'upNextCountdownSec'
> {
    return {
        bufferingSinceMs: null,
        cinemaIntroFeatureTitle: null,
        currentMediaTimeSec: 0,
        hasRenderedFirstFrame: false,
        lyrics: Object.freeze([]),
        mediaBadgesVisibleUntilMs: 0,
        networkRetryAttempt: 0,
        osdToast: null,
        pausedSinceMs: null,
        pendingPlayOptions: null,
        pendingQueueRequest: null,
        photoCaptionVisibleUntilMs: 0,
        prefetchedNext: null,
        recovery: createInitialRecoveryState(),
        recoveryError: null,
        recoveryReason: null,
        segments: Object.freeze([]),
        segmentToast: null,
        skippedSegmentIds: Object.freeze([]),
        subtitleOffsetMs: 0,
        telemetry: null,
        trickplayBlobUrl: null,
        trickplayPreview: null,
        trickplayVisibleUntilMs: 0,
        upNextCountdownSec: null
    };
}

/**
 * Resolve the MediaType of the next queued item when playNextItemBool is active.
 * @param state - Current ReceiverState.
 * @returns Next item MediaType or undefined.
 */
function resolveNextMediaType(state: ReceiverState): string | undefined {
    if (!state.session.playNextItemBool) {
        return undefined;
    }

    return (
        getNextQueueItem(state.queue, state.repeatMode)?.item.MediaType ??
        undefined
    );
}

/**
 * Build both server and sender reporting structures for the current state and time.
 * @param state - Current ReceiverState.
 * @param mediaTimeSec - Current player media time in seconds.
 * @returns Frozen server params and sender reporting payload.
 */
export function buildProgressPair(
    state: ReceiverState,
    mediaTimeSec: number
): Readonly<{
    params: ReturnType<typeof buildReportingParams>;
    senderData: ReturnType<typeof buildSenderReportingData>;
}> {
    const params = buildReportingParams(
        state.session,
        mediaTimeSec,
        state.phase === 'paused',
        state.volume,
        state.repeatMode
    );
    const senderData = buildSenderReportingData(
        state.session,
        params,
        resolveNextMediaType(state)
    );

    return Object.freeze({ params, senderData });
}

/**
 * Pause an active photo slideshow directly in the reducer without invoking CAF video playback controls.
 * @param state - Current ReceiverState displaying a photo.
 * @param nowMs - Current timestamp in milliseconds.
 * @param extraEffects - Optional additional side effects appended after photo pause reporting.
 * @returns Frozen ReduceResult transitioning to paused with slideshow timers cancelled.
 */
export function pausePhoto(
    state: ReceiverState,
    nowMs: number,
    extraEffects: readonly ReceiverEffect[] = []
): ReduceResult {
    const nextState: ReceiverState = {
        ...state,
        bufferingSinceMs: null,
        pausedSinceMs: nowMs,
        phase: 'paused'
    };
    const { params, senderData } = buildProgressPair(nextState, 0);
    const effects: ReceiverEffect[] = [
        { timerId: 'photo_slide', type: 'CancelOverlayTimer' },
        { timerId: 'photo_caption', type: 'CancelOverlayTimer' },
        {
            broadcastType: 'playstatechange',
            params,
            reportToServer: nextState.session.itemId !== null,
            senderData,
            type: 'ReportProgress'
        },
        ...extraEffects
    ];

    if (state.preferences.pauseDimDelaySec > 0) {
        effects.push({
            delayMs: state.preferences.pauseDimDelaySec * 1_000,
            timerId: 'pause_dim',
            type: 'ScheduleOverlayTimer'
        });
    }

    return transition(nextState, effects);
}

/**
 * Resume a paused photo slideshow directly in the reducer, scheduling caption fade and slide advance timers.
 * @param state - Current ReceiverState displaying a photo.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult transitioning to playing.
 */
export function unpausePhoto(
    state: ReceiverState,
    nowMs: number
): ReduceResult {
    const nextState: ReceiverState = {
        ...state,
        bufferingSinceMs: null,
        pausedSinceMs: null,
        phase: 'playing',
        photoCaptionVisibleUntilMs: nowMs + PHOTO_CAPTION_DURATION_MS
    };
    const { params, senderData } = buildProgressPair(nextState, 0);
    const effects: ReceiverEffect[] = [
        { timerId: 'pause_dim', type: 'CancelOverlayTimer' },
        {
            delayMs: PHOTO_CAPTION_DURATION_MS,
            timerId: 'photo_caption',
            type: 'ScheduleOverlayTimer'
        },
        {
            broadcastType: 'playstatechange',
            params,
            reportToServer: nextState.session.itemId !== null,
            senderData,
            type: 'ReportProgress'
        }
    ];

    if (state.preferences.photoSlideshowSec > 0) {
        effects.push({
            delayMs: state.preferences.photoSlideshowSec * 1_000,
            timerId: 'photo_slide',
            type: 'ScheduleOverlayTimer'
        });
    }

    return transition(nextState, effects);
}

/**
 * Detect track and seek commands that would reload the previous item.
 * @param state - Current receiver state.
 * @returns True while a new item selection supersedes the previous player.
 */
export function isSelectingNewItem(state: ReceiverState): boolean {
    return state.phase === 'resolving' && !state.session.isChangingStream;
}

/**
 * Determine whether an explicit media version replaces the current source.
 * @param session - Current playback session.
 * @param sourceId - Requested media source, if specified.
 * @returns True when previous tracks, tuner and recovery decisions no longer apply.
 */
export function isSourceSwitch(
    session: ReceiverState['session'],
    sourceId: string | undefined
): boolean {
    return sourceId !== undefined && sourceId !== session.mediaSourceId;
}

/**
 * Build stream-reload PlayOptions preserving active session identifiers and stream indices.
 * @param session - Current PlaybackSession.
 * @param overrides - Fields overriding the active session defaults.
 * @returns PlayOptions for beginStreamReload.
 */
export function buildReloadOptions(
    session: ReceiverState['session'],
    overrides: ReloadOptionOverrides
): PlayOptions {
    if (isSourceSwitch(session, overrides.mediaSourceId)) {
        return Object.freeze({ items: Object.freeze([]), ...overrides });
    }

    return Object.freeze({
        ...(session.audioStreamIndex !== null
            ? { audioStreamIndex: session.audioStreamIndex }
            : {}),
        ...(session.hasFallenBackToTranscode ? { forceTranscode: true } : {}),
        items: Object.freeze([]),
        ...(session.liveStreamId !== null
            ? { liveStreamId: session.liveStreamId }
            : {}),
        ...(session.mediaSourceId !== null
            ? { mediaSourceId: session.mediaSourceId }
            : {}),
        ...(session.subtitleStreamIndex !== null
            ? { subtitleStreamIndex: session.subtitleStreamIndex }
            : {}),
        ...overrides
    });
}

/**
 * Clear only local playback resources, without contacting a server.
 * @returns Effects safe to run after rebinding the client.
 */
export function localSessionCleanup(): readonly ReceiverEffect[] {
    return [
        { type: 'StopTranscoderPing' },
        { type: 'ClearClientSubtitle' },
        { type: 'ClearFontAttachments' },
        { type: 'ClearTrickplayCache' }
    ];
}

/**
 * Stop local playback resources and cancel any outstanding playback timers.
 * @returns Cleanup effects ready for caller-specific additions.
 */
export function buildLocalTeardownEffects(): ReceiverEffect[] {
    return [
        ...cancelErrorTimers(),
        ...cancelPlaybackTimers(),
        ...localSessionCleanup()
    ];
}
