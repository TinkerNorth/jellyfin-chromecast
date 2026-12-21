import { buildImageUrl, buildServerUrl } from '../../jellyfin/client';
import type {
    JellyfinItem,
    MediaAttachment,
    MediaSourceInfo
} from '../../jellyfin/types';
import { appendBreadcrumb, type DiagnosticBreadcrumb } from '../breadcrumbs';
import { formatDisplayName } from '../formatting';
import { getStreamByIndex, isPhotoItem, ticksToSeconds } from '../mediaSource';
import type { MediaLoadSpec } from '../metadata';
import type { ReceiverPreferences } from '../preferences';
import {
    getNextQueueItem,
    type PlaybackQueue,
    type QueueStepResult
} from '../queue';
import {
    type CapabilityOverrides,
    createInitialRecoveryState
} from '../recovery';
import {
    buildReportingParams,
    buildSenderReportingData,
    createPlaybackSession,
    patchPlaybackSession
} from '../reporting';
import type {
    OsdToastAccent,
    OsdToastKind,
    OsdToastState,
    PlayOptions,
    ReceiverEffect,
    ReceiverState
} from '../state';
import {
    type ClientSubtitleFormat,
    resolveClientSubtitleSpec
} from '../subtitles';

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

export const BUFFERING_DEBOUNCE_MS = 300;
export const ERROR_AUTO_RETURN_MS = 60_000;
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
export const TRICKPLAY_VISIBLE_DURATION_MS = 3_000;

const MIN_PLAYBACK_RATE = 0.5;
const MAX_PLAYBACK_RATE = 2.0;
const PHOTO_IMAGE_OPTIONS = Object.freeze({ maxWidth: 1920, quality: 85 });
const ERROR_TIMER_CANCEL_EFFECTS: readonly ReceiverEffect[] = Object.freeze([
    Object.freeze({ timerId: 'error_return', type: 'CancelOverlayTimer' }),
    Object.freeze({ timerId: 'network_retry', type: 'CancelOverlayTimer' }),
    Object.freeze({ timerId: 'skip_next', type: 'CancelOverlayTimer' })
]);

/**
 * Return CancelOverlayTimer effects for all error recovery timers so stale error actions never fire after transitions.
 * @returns Frozen array of CancelOverlayTimer effects for error_return, network_retry, and skip_next.
 */
export function cancelErrorTimers(): readonly ReceiverEffect[] {
    return ERROR_TIMER_CANCEL_EFFECTS;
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
        ...(detail ? { detail } : {}),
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
    if (!item.Id) {
        return null;
    }

    const primaryTag = item.ImageTags?.['Primary'];

    if (primaryTag) {
        return buildImageUrl(
            serverAddress,
            item.Id,
            'Primary',
            primaryTag,
            0,
            PHOTO_IMAGE_OPTIONS
        );
    }

    if (accessToken) {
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
 * @param liveStreamId - Active Jellyfin LiveStreamId, or null/undefined.
 * @param keepalive - True when closing during unload/shutdown.
 * @returns CloseLiveStream effect or null.
 */
export function maybeCloseLiveStreamEffect(
    liveStreamId: string | null | undefined,
    keepalive?: boolean
): ReceiverEffect | null {
    if (!liveStreamId) {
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
        itemId &&
        mediaSourceId &&
        attachments &&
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
 * Create a clean reset patch when initiating loading of a brand-new item.
 * @returns Partial ReceiverState resetting first-frame, pause, buffer, toast, pending play options, and error flags.
 */
export function createStartLoadingFields(): Pick<
    ReceiverState,
    | 'bufferingSinceMs'
    | 'detailsLoadingItemId'
    | 'errorBanner'
    | 'hasRenderedFirstFrame'
    | 'networkRetryAttempt'
    | 'osdToast'
    | 'pausedSinceMs'
    | 'pendingPlayOptions'
    | 'recoveryError'
    | 'recoveryReason'
> {
    return {
        bufferingSinceMs: null,
        detailsLoadingItemId: null,
        errorBanner: null,
        hasRenderedFirstFrame: false,
        networkRetryAttempt: 0,
        osdToast: null,
        pausedSinceMs: null,
        pendingPlayOptions: null,
        recoveryError: null,
        recoveryReason: null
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
    | 'errorBanner'
    | 'hasRenderedFirstFrame'
    | 'lyrics'
    | 'mediaBadgesVisibleUntilMs'
    | 'networkRetryAttempt'
    | 'osdToast'
    | 'pausedSinceMs'
    | 'pendingPlayOptions'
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
        errorBanner: null,
        hasRenderedFirstFrame: false,
        lyrics: Object.freeze([]),
        mediaBadgesVisibleUntilMs: 0,
        networkRetryAttempt: 0,
        osdToast: null,
        pausedSinceMs: null,
        pendingPlayOptions: null,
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
            reportToServer: Boolean(nextState.session.itemId),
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
 * Build stream-reload PlayOptions preserving active session identifiers and stream indices.
 * @param session - Current PlaybackSession.
 * @param overrides - Fields overriding the active session defaults.
 * @returns PlayOptions for beginStreamReload.
 */
export function buildReloadOptions(
    session: ReceiverState['session'],
    overrides: Partial<Omit<PlayOptions, 'items'>>
): PlayOptions {
    return {
        audioStreamIndex: session.audioStreamIndex ?? undefined,
        items: [],
        liveStreamId: session.liveStreamId ?? undefined,
        mediaSourceId: session.mediaSourceId ?? undefined,
        subtitleStreamIndex: session.subtitleStreamIndex ?? undefined,
        ...overrides
    };
}

/**
 * Commit a resolved or prefetched MediaLoadSpec, stopping any superseded session/transcode before loading on CAF or photo view.
 * @param state - Current ReceiverState.
 * @param payload - Resolved item, mediaSource, MediaLoadSpec, generation, and stop timestamp.
 * @param nowMs - Current timestamp in milliseconds for HUD badge timers.
 * @param leadingEffects - Optional side effects to emit before session cleanup and load effects.
 * @returns Frozen ReduceResult transitioning into the loading phase.
 */
export function commitPlaybackLoad(
    state: ReceiverState,
    payload: PlaybackCommitPayload,
    nowMs: number,
    leadingEffects: readonly ReceiverEffect[] = []
): ReduceResult {
    const effects: ReceiverEffect[] = [...leadingEffects];
    const prev = state.session;
    const wasChangingStream = prev.isChangingStream;

    if (!wasChangingStream && prev.itemId && prev.playSessionId) {
        const { params, senderData } = buildProgressPair(
            state,
            payload.currentMediaTimeSec
        );

        effects.push({ params, senderData, type: 'ReportStopped' });

        if (prev.playMethod === 'Transcode') {
            effects.push(
                { type: 'StopTranscoderPing' },
                {
                    playSessionId: prev.playSessionId,
                    type: 'StopActiveEncodings'
                }
            );
        }
    } else if (
        wasChangingStream &&
        prev.playMethod === 'Transcode' &&
        prev.playSessionId
    ) {
        effects.push(
            { type: 'StopTranscoderPing' },
            {
                playSessionId: prev.playSessionId,
                type: 'StopActiveEncodings'
            }
        );
    }

    const closePrevLive =
        prev.liveStreamId !== payload.loadSpec.customData.liveStreamId
            ? maybeCloseLiveStreamEffect(prev.liveStreamId)
            : null;

    if (closePrevLive) {
        effects.push(closePrevLive);
    }

    const isPhoto = isPhotoItem(payload.item);
    const rawNextSession = createPlaybackSession(
        payload.loadSpec.customData,
        payload.item,
        payload.mediaSource,
        wasChangingStream,
        prev.hasFallenBackToTranscode && wasChangingStream,
        isPhoto ? 1 : state.playbackRate
    );
    const nextSession = isPhoto
        ? patchPlaybackSession(rawNextSession, { hasReportedStart: true })
        : rawNextSession;
    const isSameItem = Boolean(
        (wasChangingStream || state.phase !== 'resolving') &&
        prev.itemId &&
        nextSession.itemId &&
        prev.itemId === nextSession.itemId
    );

    if (!isSameItem) {
        effects.push(
            { type: 'ClearTrickplayCache' },
            { timerId: 'osd', type: 'CancelOverlayTimer' }
        );
    }

    if (isPhoto) {
        const nextState: ReceiverState = {
            ...state,
            bufferingSinceMs: null,
            currentMediaTimeSec: 0,
            errorBanner: null,
            hasRenderedFirstFrame: false,
            lyrics: Object.freeze([]),
            mediaBadgesVisibleUntilMs: 0,
            networkRetryAttempt: 0,
            osdToast: null,
            pausedSinceMs: null,
            pendingItem: payload.item,
            pendingPlayOptions: null,
            phase: 'loading',
            photoCaptionVisibleUntilMs: 0,
            prefetchedNext: null,
            recovery: createInitialRecoveryState(),
            recoveryError: null,
            recoveryReason: null,
            segments: Object.freeze([]),
            segmentToast: null,
            session: nextSession,
            skippedSegmentIds: Object.freeze([]),
            subtitleOffsetMs: 0,
            telemetry: null,
            trickplayBlobUrl: null,
            trickplayPreview: null,
            trickplayVisibleUntilMs: 0,
            upNextCountdownSec: null
        };
        const { params, senderData } = buildProgressPair(nextState, 0);
        const photoUrl = resolvePhotoUrl(
            payload.item,
            state.auth?.serverAddress ?? '',
            state.auth?.accessToken
        );

        effects.push(
            { type: 'ClearClientSubtitle' },
            { type: 'ClearFontAttachments' },
            { timerId: 'photo_slide', type: 'CancelOverlayTimer' },
            { params, senderData, type: 'ReportStart' },
            {
                currentIndex: state.queue.currentIndex,
                items: state.queue.items,
                type: 'SyncCastQueue'
            }
        );

        if (photoUrl) {
            effects.push({ type: 'PrefetchPhoto', url: photoUrl });
        }

        return transition(nextState, effects);
    }

    const nextRecovery = isSameItem
        ? state.recovery
        : createInitialRecoveryState();
    const defaultSubtitleStream =
        nextSession.subtitleStreamIndex != null &&
        nextSession.subtitleStreamIndex >= 0
            ? getStreamByIndex(
                  payload.mediaSource.MediaStreams ?? [],
                  'Subtitle',
                  nextSession.subtitleStreamIndex
              )
            : undefined;
    const clientSub = resolveClientSubtitleSpec(
        defaultSubtitleStream,
        state.auth?.serverAddress ?? '',
        getClientSubtitleOptions(state.preferences, nextRecovery.overrides)
    );
    const committedSession = patchPlaybackSession(nextSession, {
        hasActiveClientSubtitle: clientSub !== null
    });

    effects.push(
        {
            seconds: nextSession.playMethod === 'DirectPlay' ? 2 : 5,
            type: 'SetAutoResumeDuration'
        },
        {
            generation: payload.generation,
            item: payload.item,
            loadSpec: payload.loadSpec,
            type: 'LoadMediaOnPlayer'
        },
        clientSub
            ? {
                  format: clientSub.format,
                  type: 'LoadClientSubtitle',
                  url: clientSub.url
              }
            : { type: 'ClearClientSubtitle' },
        buildFontAttachmentEffect(
            clientSub?.format ?? null,
            nextSession.itemId,
            nextSession.mediaSourceId,
            payload.mediaSource.MediaAttachments
        ),
        {
            currentIndex: state.queue.currentIndex,
            items: state.queue.items,
            type: 'SyncCastQueue'
        }
    );

    if (state.playbackRate !== 1) {
        effects.push({
            playbackRate: state.playbackRate,
            type: 'SetPlayerPlaybackRate'
        });
    }

    const mediaType = payload.item.MediaType?.toLowerCase();
    const isAudioBook =
        payload.item.Type === 'AudioBook' || mediaType === 'book';

    if (!isSameItem && nextSession.itemId && !isAudioBook) {
        if (mediaType === 'audio') {
            effects.push({
                itemId: nextSession.itemId,
                type: 'FetchLyrics'
            });
        } else if (mediaType === 'video') {
            effects.push({
                itemId: nextSession.itemId,
                type: 'FetchMediaSegments'
            });
        }
    }

    return transition(
        {
            ...state,
            bufferingSinceMs: null,
            currentMediaTimeSec: ticksToSeconds(
                payload.loadSpec.customData.startPositionTicks
            ),
            errorBanner: null,
            hasRenderedFirstFrame: isSameItem
                ? state.hasRenderedFirstFrame
                : false,
            lyrics: isSameItem ? state.lyrics : Object.freeze([]),
            mediaBadgesVisibleUntilMs: resolveMediaBadgesVisibleUntilMs(
                nowMs,
                state.preferences
            ),
            networkRetryAttempt: 0,
            osdToast: isSameItem ? state.osdToast : null,
            pausedSinceMs: null,
            pendingItem: payload.item,
            pendingPlayOptions: null,
            phase: 'loading',
            photoCaptionVisibleUntilMs: 0,
            prefetchedNext: null,
            recovery: nextRecovery,
            recoveryError: null,
            recoveryReason: isSameItem ? state.recoveryReason : null,
            segments: isSameItem ? state.segments : Object.freeze([]),
            segmentToast: isSameItem ? state.segmentToast : null,
            session: committedSession,
            skippedSegmentIds: isSameItem
                ? state.skippedSegmentIds
                : Object.freeze([]),
            subtitleOffsetMs: isSameItem ? state.subtitleOffsetMs : 0,
            telemetry: null,
            trickplayBlobUrl: isSameItem ? state.trickplayBlobUrl : null,
            trickplayPreview: isSameItem ? state.trickplayPreview : null,
            trickplayVisibleUntilMs: isSameItem
                ? state.trickplayVisibleUntilMs
                : 0,
            upNextCountdownSec: null
        },
        effects
    );
}

/**
 * Begin a stream reload for the currently active item (seek, audio/subtitle switch, or fallback).
 * @param state - Current ReceiverState.
 * @param options - Stream reload PlayOptions.
 * @param markFallback - True when triggering forced transcode fallback.
 * @param leadingEffects - Optional side effects to emit before resolving playback.
 * @returns ReduceResult scheduling playback resolution.
 */
export function beginStreamReload(
    state: ReceiverState,
    options: PlayOptions,
    markFallback = false,
    leadingEffects: readonly ReceiverEffect[] = []
): ReduceResult {
    if (!state.session.item) {
        return transition(state);
    }

    const generation = state.loadGeneration + 1;
    const nextSession = patchPlaybackSession(state.session, {
        hasFallenBackToTranscode:
            markFallback || state.session.hasFallenBackToTranscode,
        isChangingStream: true
    });

    return transition(
        {
            ...state,
            bufferingSinceMs: null,
            loadGeneration: generation,
            pausedSinceMs: null,
            pendingItem: state.session.item,
            phase: 'resolving',
            session: nextSession
        },
        [
            ...leadingEffects,
            { type: 'StopBackdropRotation' },
            {
                generation,
                item: state.session.item,
                options,
                skipItemLookup: true,
                type: 'ResolvePlayback'
            }
        ]
    );
}

/**
 * Transition to resolving the next or previous queue item when a queue step yields an item.
 * @param state - Current ReceiverState.
 * @param step - Computed QueueStepResult.
 * @param leadingEffects - Optional side effects to emit before playback resolution.
 * @returns ReduceResult scheduling playback resolution or no-op.
 */
export function beginQueueStep(
    state: ReceiverState,
    step: QueueStepResult,
    leadingEffects: readonly ReceiverEffect[] = []
): ReduceResult {
    if (!step.item) {
        return transition(state);
    }

    const generation = state.loadGeneration + 1;

    return transition(
        {
            ...state,
            ...createStartLoadingFields(),
            cinemaIntroFeatureTitle: resolveNextCinemaIntroFeatureTitle(
                state.cinemaIntroFeatureTitle,
                step.queue
            ),
            loadGeneration: generation,
            pendingItem: step.item,
            phase: 'resolving',
            prefetchedNext: null,
            queue: step.queue
        },
        [
            ...leadingEffects,
            ...cancelErrorTimers(),
            { timerId: 'buffering', type: 'CancelOverlayTimer' },
            { timerId: 'pause_dim', type: 'CancelOverlayTimer' },
            { timerId: 'osd', type: 'CancelOverlayTimer' },
            { type: 'StopBackdropRotation' },
            {
                generation,
                item: step.item,
                options: { items: [] },
                skipItemLookup: false,
                type: 'ResolvePlayback'
            }
        ]
    );
}
