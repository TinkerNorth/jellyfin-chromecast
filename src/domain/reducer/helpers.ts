import type {
    JellyfinItem,
    MediaAttachment,
    MediaSourceInfo
} from '../../jellyfin/types';
import { getStreamByIndex, ticksToSeconds } from '../mediaSource';
import type { MediaLoadSpec } from '../metadata';
import { getNextQueueItem, type QueueStepResult } from '../queue';
import { createInitialRecoveryState } from '../recovery';
import {
    buildReportingParams,
    buildSenderReportingData,
    createPlaybackSession,
    patchPlaybackSession
} from '../reporting';
import type { PlayOptions, ReceiverEffect, ReceiverState } from '../state';
import { resolveClientSubtitleSpec } from '../subtitles';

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

export const MEDIA_BADGES_DURATION_MS = 4_500;

const MIN_PLAYBACK_RATE = 0.5;
const MAX_PLAYBACK_RATE = 2.0;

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
 * Build a LoadFontAttachments effect when ASS subtitles have embedded font attachments, or ClearFontAttachments otherwise.
 * @param format - Active client subtitle format, or null.
 * @param itemId - Active Jellyfin item identifier.
 * @param mediaSourceId - Active MediaSource identifier.
 * @param attachments - Optional MediaSource.MediaAttachments array.
 * @returns LoadFontAttachments or ClearFontAttachments effect.
 */
export function buildFontAttachmentEffect(
    format: 'ass' | 'pgs' | null,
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
 * Create a clean reset patch for transient playback overlays, prefetch cache, and recovery state.
 * @returns Partial ReceiverState clearing transient playback fields.
 */
export function createClearedPlaybackFields(): Pick<
    ReceiverState,
    | 'currentMediaTimeSec'
    | 'errorBanner'
    | 'lyrics'
    | 'mediaBadgesVisibleUntilMs'
    | 'prefetchedNext'
    | 'recovery'
    | 'segments'
    | 'segmentToast'
    | 'skippedSegmentIds'
    | 'telemetry'
    | 'trickplayBlobUrl'
    | 'trickplayPreview'
    | 'trickplayVisibleUntilMs'
    | 'upNextCountdownSec'
> {
    return {
        currentMediaTimeSec: 0,
        errorBanner: null,
        lyrics: Object.freeze([]),
        mediaBadgesVisibleUntilMs: 0,
        prefetchedNext: null,
        recovery: createInitialRecoveryState(),
        segments: Object.freeze([]),
        segmentToast: null,
        skippedSegmentIds: Object.freeze([]),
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
 * Commit a resolved or prefetched MediaLoadSpec, stopping any superseded session/transcode before loading on CAF.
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

    const nextSession = createPlaybackSession(
        payload.loadSpec.customData,
        payload.item,
        payload.mediaSource,
        wasChangingStream,
        prev.hasFallenBackToTranscode && wasChangingStream,
        state.playbackRate
    );
    const isSameItem = Boolean(
        (wasChangingStream || state.phase !== 'resolving') &&
        prev.itemId &&
        nextSession.itemId &&
        prev.itemId === nextSession.itemId
    );

    if (!isSameItem) {
        effects.push({ type: 'ClearTrickplayCache' });
    }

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
        state.auth?.serverAddress ?? ''
    );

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
            currentMediaTimeSec: ticksToSeconds(
                payload.loadSpec.customData.startPositionTicks
            ),
            errorBanner: null,
            lyrics: isSameItem ? state.lyrics : Object.freeze([]),
            mediaBadgesVisibleUntilMs: nowMs + MEDIA_BADGES_DURATION_MS,
            pendingItem: payload.item,
            phase: 'loading',
            prefetchedNext: null,
            recovery: isSameItem
                ? state.recovery
                : createInitialRecoveryState(),
            segments: isSameItem ? state.segments : Object.freeze([]),
            segmentToast: isSameItem ? state.segmentToast : null,
            session: nextSession,
            skippedSegmentIds: isSameItem
                ? state.skippedSegmentIds
                : Object.freeze([]),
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
            loadGeneration: generation,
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
            errorBanner: null,
            loadGeneration: generation,
            pendingItem: step.item,
            phase: 'resolving',
            prefetchedNext: null,
            queue: step.queue
        },
        [
            ...leadingEffects,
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
