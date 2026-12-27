import { formatSubtitleOffsetLabel } from '../formatting';
import { t } from '../i18n';
import type { MediaStream } from '../jellyfinTypes';
import { getStreamByIndex, ticksToSeconds } from '../mediaSource';
import { computePositionTicks, patchPlaybackSession } from '../reporting';
import { evaluateMediaSegments } from '../segments';
import type { ReceiverEffect, ReceiverEvent, ReceiverState } from '../state';
import {
    resolveSubtitleSwitchAction,
    type SubtitleSwitchAction
} from '../subtitles';
import {
    buildFontAttachmentEffect,
    buildProgressPair,
    buildReloadOptions,
    clampSubtitleOffsetMs,
    createOsdToast,
    getClientSubtitleOptions,
    isSelectingNewItem,
    isVideoItem,
    OSD_TOAST_DURATION_MS,
    recordBreadcrumb,
    type ReduceResult,
    transition
} from './helpers';
import { beginStreamReload, executeSegmentSkip } from './playbackLifecycle';

export type StreamTrackCommandEvent = Extract<
    ReceiverEvent,
    {
        readonly type:
            | 'SetAudioStreamIndexRequested'
            | 'SetSubtitleOffsetRequested'
            | 'SetSubtitleStreamIndexRequested'
            | 'SkipActiveSegmentRequested';
    }
>;

interface InPlaceSubtitleSwitchInput {
    readonly currentMediaTimeSec: number;
    readonly hasActiveClientSubtitle: boolean;
    readonly nextSubtitleIndex: number;
    readonly nowMs: number;
    readonly osdLabel: string;
    readonly trackEffects: readonly ReceiverEffect[];
}

const STREAM_TRACK_COMMAND_TYPES: Readonly<
    Record<StreamTrackCommandEvent['type'], true>
> = Object.freeze({
    SetAudioStreamIndexRequested: true,
    SetSubtitleOffsetRequested: true,
    SetSubtitleStreamIndexRequested: true,
    SkipActiveSegmentRequested: true
});

/**
 * Type guard identifying audio/subtitle stream switching, subtitle sync offset, and manual segment-skip ReceiverEvents.
 * @param event - Incoming ReceiverEvent.
 * @returns True when event belongs to StreamTrackCommandEvent.
 */
export function isStreamTrackCommandEvent(
    event: ReceiverEvent
): event is StreamTrackCommandEvent {
    return Object.prototype.hasOwnProperty.call(
        STREAM_TRACK_COMMAND_TYPES,
        event.type
    );
}

/**
 * Format a concise human-readable audio or subtitle track label for OSD toasts.
 * @param stream - Matched MediaStream metadata, if available.
 * @param fallbackPrefix - Fallback label prefix (e.g. 'Audio' or 'Subtitle').
 * @param index - Numeric Jellyfin stream index.
 * @returns Human-readable track display label.
 */
function formatStreamTrackLabel(
    stream: MediaStream | undefined,
    fallbackPrefix: string,
    index: number
): string {
    const displayTitle = stream?.DisplayTitle?.trim();

    if (displayTitle !== undefined && displayTitle.length > 0) {
        return displayTitle;
    }

    const language = stream?.Language?.trim();

    if (language !== undefined && language.length > 0) {
        return language.toUpperCase();
    }

    return `${fallbackPrefix} ${index}`;
}

/**
 * Switch the active audio stream in-place when CAF exposes a matching audio track, or reload at the active position, emitting an audio OSD toast.
 * @param state - Current ReceiverState.
 * @param event - Incoming SetAudioStreamIndexRequested event.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
function handleSetAudioStreamIndexRequested(
    state: ReceiverState,
    event: Extract<
        StreamTrackCommandEvent,
        { readonly type: 'SetAudioStreamIndexRequested' }
    >,
    nowMs: number
): ReduceResult {
    const audioStream = getStreamByIndex(
        state.session.mediaSource?.MediaStreams ?? [],
        'Audio',
        event.index
    );

    if (event.inPlaceTrackId !== undefined) {
        if (state.session.itemId === null) {
            return transition(state);
        }

        const language = audioStream?.Language ?? undefined;
        const osd = createOsdToast(
            'audio',
            'frost',
            formatStreamTrackLabel(audioStream, 'Audio', event.index),
            nowMs,
            OSD_TOAST_DURATION_MS
        );
        const nextState: ReceiverState = {
            ...state,
            osdToast: osd.toast,
            session: patchPlaybackSession(state.session, {
                audioStreamIndex: event.index
            })
        };
        const { params, senderData } = buildProgressPair(
            nextState,
            event.currentMediaTimeSec
        );

        return transition(nextState, [
            {
                ...(language !== undefined && language.length > 0
                    ? { language }
                    : {}),
                trackId: event.inPlaceTrackId,
                type: 'ApplyAudioTrack'
            },
            {
                broadcastType: 'playbackprogress',
                params,
                reportToServer: true,
                senderData,
                type: 'ReportProgress'
            },
            osd.effect
        ]);
    }

    if (state.session.item === null) {
        return transition(state);
    }

    const osd = createOsdToast(
        'audio',
        'frost',
        formatStreamTrackLabel(audioStream, 'Audio', event.index),
        nowMs,
        OSD_TOAST_DURATION_MS
    );
    const positionTicks = computePositionTicks(
        state.session,
        event.currentMediaTimeSec
    );
    const reload = beginStreamReload(
        {
            ...state,
            osdToast: osd.toast
        },
        buildReloadOptions(state.session, {
            audioStreamIndex: event.index,
            startPositionTicks: positionTicks
        })
    );

    return transition(reload.state, [...reload.effects, osd.effect]);
}

/**
 * Adjust or set the client subtitle timing offset in milliseconds, record a diagnostic breadcrumb, and emit a localized subtitle OSD toast.
 * @param state - Current ReceiverState.
 * @param event - Incoming SetSubtitleOffsetRequested event.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
function handleSetSubtitleOffsetRequested(
    state: ReceiverState,
    event: Extract<
        StreamTrackCommandEvent,
        { readonly type: 'SetSubtitleOffsetRequested' }
    >,
    nowMs: number
): ReduceResult {
    if (
        state.session.itemId === null ||
        !isVideoItem(state.session.item) ||
        !state.session.hasActiveClientSubtitle
    ) {
        return transition(state);
    }

    let nextOffsetMs: number;

    if (typeof event.offsetMs === 'number' && Number.isFinite(event.offsetMs)) {
        nextOffsetMs = clampSubtitleOffsetMs(event.offsetMs);
    } else if (
        typeof event.deltaMs === 'number' &&
        Number.isFinite(event.deltaMs)
    ) {
        nextOffsetMs = clampSubtitleOffsetMs(
            state.subtitleOffsetMs + event.deltaMs
        );
    } else {
        return transition(state);
    }

    const formattedOffset = formatSubtitleOffsetLabel(nextOffsetMs);
    const label =
        nextOffsetMs === 0
            ? t('subtitleSyncReset', state.locale)
            : t('subtitleSyncLabel', state.locale, {
                  offset: formattedOffset
              });
    const osd = createOsdToast(
        'subtitle',
        'frost',
        label,
        nowMs,
        OSD_TOAST_DURATION_MS
    );

    return transition(
        {
            ...state,
            breadcrumbs: recordBreadcrumb(
                state,
                'subtitle_sync',
                formattedOffset,
                nowMs
            ),
            osdToast: osd.toast,
            subtitleOffsetMs: nextOffsetMs
        },
        [osd.effect]
    );
}

/**
 * Resolve the effective SubtitleSwitchAction after applying user/recovery client-subtitle feature gates.
 * @param state - Current ReceiverState.
 * @param event - Incoming SetSubtitleStreamIndexRequested event.
 * @returns Resolved action along with matched target MediaStream metadata.
 */
function resolveEffectiveSubtitleAction(
    state: ReceiverState,
    event: Extract<
        StreamTrackCommandEvent,
        { readonly type: 'SetSubtitleStreamIndexRequested' }
    >
): Readonly<{
    action: SubtitleSwitchAction;
    targetStream: MediaStream | undefined;
}> {
    const mediaStreams = state.session.mediaSource?.MediaStreams ?? [];
    const currentStream =
        state.session.subtitleStreamIndex !== null
            ? getStreamByIndex(
                  mediaStreams,
                  'Subtitle',
                  state.session.subtitleStreamIndex
              )
            : undefined;
    const targetStream =
        event.index !== null && event.index !== -1
            ? getStreamByIndex(mediaStreams, 'Subtitle', event.index)
            : undefined;
    const rawAction = resolveSubtitleSwitchAction(
        currentStream,
        event.index,
        targetStream,
        state.auth?.serverAddress ?? ''
    );
    const clientSubOpts = getClientSubtitleOptions(
        state.preferences,
        state.recovery.overrides
    );
    const action: SubtitleSwitchAction =
        rawAction.kind === 'apply-client' &&
        ((rawAction.format === 'ass' && !clientSubOpts.allowAss) ||
            (rawAction.format === 'pgs' && !clientSubOpts.allowPgs) ||
            (rawAction.format === 'vtt' && !clientSubOpts.allowVtt))
            ? Object.freeze({
                  kind: 'reload-stream',
                  targetIndex: rawAction.trackIndex
              })
            : rawAction;

    return { action, targetStream };
}

/**
 * Apply an in-place subtitle track change, resetting subtitleOffsetMs when switching tracks, emitting ReportProgress, and scheduling the subtitle OSD toast.
 * @param state - Current ReceiverState.
 * @param input - In-place subtitle switch parameters and track effects.
 * @returns Frozen ReduceResult.
 */
function applyInPlaceSubtitleSwitch(
    state: ReceiverState,
    input: InPlaceSubtitleSwitchInput
): ReduceResult {
    const osd = createOsdToast(
        'subtitle',
        'frost',
        input.osdLabel,
        input.nowMs,
        OSD_TOAST_DURATION_MS
    );
    const subtitleOffsetMs =
        input.nextSubtitleIndex !== state.session.subtitleStreamIndex
            ? 0
            : state.subtitleOffsetMs;
    const nextState: ReceiverState = {
        ...state,
        osdToast: osd.toast,
        session: patchPlaybackSession(state.session, {
            hasActiveClientSubtitle: input.hasActiveClientSubtitle,
            subtitleStreamIndex: input.nextSubtitleIndex
        }),
        subtitleOffsetMs
    };
    const { params, senderData } = buildProgressPair(
        nextState,
        input.currentMediaTimeSec
    );

    return transition(nextState, [
        ...input.trackEffects,
        {
            broadcastType: 'playbackprogress',
            params,
            reportToServer: true,
            senderData,
            type: 'ReportProgress'
        },
        osd.effect
    ]);
}

/**
 * Reload the stream at the active position when switching to or from server-burned subtitles.
 * @param state - Current ReceiverState.
 * @param targetIndex - Requested subtitle stream index (-1 to disable).
 * @param targetStream - Matched target MediaStream metadata, if available.
 * @param currentMediaTimeSec - Current player time in seconds.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult scheduling stream reload.
 */
function applySubtitleStreamReload(
    state: ReceiverState,
    targetIndex: number,
    targetStream: MediaStream | undefined,
    currentMediaTimeSec: number,
    nowMs: number
): ReduceResult {
    const osdLabel =
        targetIndex < 0
            ? t('subtitlesOff', state.locale)
            : formatStreamTrackLabel(targetStream, 'Subtitle', targetIndex);
    const osd = createOsdToast(
        'subtitle',
        'frost',
        osdLabel,
        nowMs,
        OSD_TOAST_DURATION_MS
    );
    const positionTicks = computePositionTicks(
        state.session,
        currentMediaTimeSec
    );
    const subtitleOffsetMs =
        targetIndex !== state.session.subtitleStreamIndex
            ? 0
            : state.subtitleOffsetMs;
    const reload = beginStreamReload(
        {
            ...state,
            osdToast: osd.toast,
            session: patchPlaybackSession(state.session, {
                hasActiveClientSubtitle: false
            }),
            subtitleOffsetMs
        },
        buildReloadOptions(state.session, {
            startPositionTicks: positionTicks,
            subtitleStreamIndex: targetIndex
        }),
        [{ type: 'ClearClientSubtitle' }, { type: 'ClearFontAttachments' }]
    );

    return transition(reload.state, [...reload.effects, osd.effect]);
}

/**
 * Switch subtitle tracks in-place for external VTT/TTML, HLS VTT, or client-rendered PGS/ASS tracks, or reload for burned-in streams, emitting ReportProgress and resetting subtitleOffsetMs when changing index.
 * @param state - Current ReceiverState.
 * @param event - Incoming SetSubtitleStreamIndexRequested event.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
function handleSetSubtitleStreamIndexRequested(
    state: ReceiverState,
    event: Extract<
        StreamTrackCommandEvent,
        { readonly type: 'SetSubtitleStreamIndexRequested' }
    >,
    nowMs: number
): ReduceResult {
    if (state.session.itemId === null) {
        return transition(state);
    }

    const { action, targetStream } = resolveEffectiveSubtitleAction(
        state,
        event
    );

    switch (action.kind) {
        case 'noop':
            return transition(state);
        case 'disable':
            return applyInPlaceSubtitleSwitch(state, {
                currentMediaTimeSec: event.currentMediaTimeSec,
                hasActiveClientSubtitle: false,
                nextSubtitleIndex: -1,
                nowMs,
                osdLabel: t('subtitlesOff', state.locale),
                trackEffects: [
                    {
                        appearance: state.subtitleAppearance,
                        trackIndex: null,
                        type: 'ApplyTextTrack'
                    },
                    { type: 'ClearClientSubtitle' },
                    { type: 'ClearFontAttachments' }
                ]
            });
        case 'apply-vtt':
            return applyInPlaceSubtitleSwitch(state, {
                currentMediaTimeSec: event.currentMediaTimeSec,
                hasActiveClientSubtitle: false,
                nextSubtitleIndex: action.trackIndex,
                nowMs,
                osdLabel: formatStreamTrackLabel(
                    targetStream,
                    'Subtitle',
                    action.trackIndex
                ),
                trackEffects: [
                    {
                        appearance: state.subtitleAppearance,
                        trackIndex: action.trackIndex,
                        type: 'ApplyTextTrack'
                    },
                    { type: 'ClearClientSubtitle' },
                    { type: 'ClearFontAttachments' }
                ]
            });
        case 'apply-client':
            return applyInPlaceSubtitleSwitch(state, {
                currentMediaTimeSec: event.currentMediaTimeSec,
                hasActiveClientSubtitle: true,
                nextSubtitleIndex: action.trackIndex,
                nowMs,
                osdLabel: formatStreamTrackLabel(
                    targetStream,
                    'Subtitle',
                    action.trackIndex
                ),
                trackEffects: [
                    {
                        appearance: state.subtitleAppearance,
                        trackIndex: null,
                        type: 'ApplyTextTrack'
                    },
                    {
                        format: action.format,
                        type: 'LoadClientSubtitle',
                        url: action.url
                    },
                    buildFontAttachmentEffect(
                        action.format,
                        state.session.itemId,
                        state.session.mediaSourceId,
                        state.session.mediaSource?.MediaAttachments
                    )
                ]
            });
        case 'reload-stream':
            return applySubtitleStreamReload(
                state,
                action.targetIndex,
                targetStream,
                event.currentMediaTimeSec,
                nowMs
            );
    }
}

/**
 * Skip the currently active skippable media segment (Intro, Recap, Commercial, Preview, Outro) on user demand.
 * @param state - Current ReceiverState.
 * @param event - Incoming SkipActiveSegmentRequested event.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
function handleSkipActiveSegmentRequested(
    state: ReceiverState,
    event: Extract<
        StreamTrackCommandEvent,
        { readonly type: 'SkipActiveSegmentRequested' }
    >,
    nowMs: number
): ReduceResult {
    if (state.session.itemId === null || state.segments.length === 0) {
        return transition(state);
    }

    const effectiveTimeSec = ticksToSeconds(
        computePositionTicks(state.session, event.currentMediaTimeSec)
    );
    const durationSec =
        state.session.runtimeTicks > 0
            ? ticksToSeconds(state.session.runtimeTicks)
            : 0;
    const evaluation = evaluateMediaSegments(
        state.segments,
        state.skippedSegmentIds,
        effectiveTimeSec,
        durationSec,
        state.preferences
    );
    const target = evaluation.skippableSegment;

    if (target === null) {
        return transition(state);
    }

    return executeSegmentSkip(state, target, durationSec, nowMs);
}

/**
 * Exhaustive sub-dispatcher for audio/subtitle stream switching, subtitle sync offset, and segment-skip ReceiverEvents.
 * @param state - Current immutable ReceiverState.
 * @param event - Narrowed StreamTrackCommandEvent.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
export function reduceStreamTrackCommand(
    state: ReceiverState,
    event: StreamTrackCommandEvent,
    nowMs: number
): ReduceResult {
    if (isSelectingNewItem(state)) {
        return transition(state);
    }

    switch (event.type) {
        case 'SetAudioStreamIndexRequested':
            return handleSetAudioStreamIndexRequested(state, event, nowMs);
        case 'SetSubtitleOffsetRequested':
            return handleSetSubtitleOffsetRequested(state, event, nowMs);
        case 'SetSubtitleStreamIndexRequested':
            return handleSetSubtitleStreamIndexRequested(state, event, nowMs);
        case 'SkipActiveSegmentRequested':
            return handleSkipActiveSegmentRequested(state, event, nowMs);
    }
}
