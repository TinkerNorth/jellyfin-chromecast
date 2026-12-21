import { resolveDeliveredStream } from '../domain/deliveredStream';
import { readFiniteNumber } from '../domain/guards';
import { isAudiobookItem } from '../domain/mediaSource';
import type {
    PlaybackTelemetry,
    ReceiverEvent,
    ReceiverState
} from '../domain/state';
import {
    resolveEffectiveSubtitleAppearance,
    resolveVttRenderStyle,
    type VttRenderStyle
} from '../domain/subtitles';
import type { JellyfinItem } from '../jellyfin/types';

const TELEMETRY_KEYS: readonly (keyof PlaybackTelemetry)[] = Object.freeze([
    'decodedFrames',
    'droppedFrames',
    'estimatedBandwidthBps',
    'height',
    'stallsDetected',
    'streamBandwidthBps',
    'width'
]);

/**
 * Compare two optional PlaybackTelemetry snapshots by field value to skip redundant dispatches.
 * @param first - Existing telemetry sample or null.
 * @param second - Incoming telemetry sample or null.
 * @returns True when every telemetry field matches.
 */
export function areTelemetryEqual(
    first: PlaybackTelemetry | null,
    second: PlaybackTelemetry | null
): boolean {
    if (first === second) {
        return true;
    }

    if (first === null || second === null) {
        return false;
    }

    return TELEMETRY_KEYS.every((key) => first[key] === second[key]);
}

/**
 * Determine whether a Jellyfin item renders on an audio-first screen (Music or Audiobook) that shows the ambient clock.
 * @param item - Candidate Jellyfin item.
 * @returns True when the item is an audiobook or audio track.
 */
export function isAudioOrAudiobook(
    item: JellyfinItem | null | undefined
): boolean {
    return isAudiobookItem(item) || item?.MediaType?.toLowerCase() === 'audio';
}

/**
 * Resolve the active video aspect ratio (width / height) for subtitle viewport anchoring, or null when idle or audio-only.
 * @param state - Current ReceiverState.
 * @returns Positive finite aspect ratio or null.
 */
export function resolveSessionVideoAspectRatio(
    state: ReceiverState
): number | null {
    if (
        state.phase === 'idle' ||
        state.session.item?.MediaType?.toLowerCase() === 'audio'
    ) {
        return null;
    }

    const videoStream = state.session.mediaSource?.MediaStreams?.find(
        (stream) => stream.Type === 'Video'
    );
    const width = readFiniteNumber(videoStream?.Width);
    const height = readFiniteNumber(videoStream?.Height);

    return width !== undefined &&
        height !== undefined &&
        width > 0 &&
        height > 0
        ? width / height
        : null;
}

/**
 * Resolve the active canvas WebVTT render style from sender appearance, receiver overrides, and delivered HDR range.
 * @param currentState - Current ReceiverState.
 * @returns Frozen VttRenderStyle for CanvasSubtitleRenderer.
 */
export function resolveActiveVttStyle(
    currentState: ReceiverState
): VttRenderStyle {
    const effectiveAppearance = resolveEffectiveSubtitleAppearance(
        currentState.subtitleAppearance,
        currentState.preferences
    );
    const isHdr =
        resolveDeliveredStream(currentState.session, currentState.telemetry)
            ?.isHdrDelivered ?? false;

    return resolveVttRenderStyle(effectiveAppearance, {
        hdrDimming: currentState.preferences.subtitleHdrDimming,
        isHdr,
        verticalOffsetPct: currentState.preferences.subtitleVerticalOffset
    });
}

/**
 * Serialize a VttRenderStyle into a deterministic comparison signature to avoid redundant redraws.
 * @param style - Active VttRenderStyle.
 * @returns Deterministic comparison key string.
 */
export function serializeVttStyleSignature(style: VttRenderStyle): string {
    return `${style.foregroundColor}|${style.backgroundColor}|${style.edgeColor}|${style.edgeType}|${style.fontFamily}|${style.fontScale}|${style.verticalOffsetPct}`;
}

/**
 * Determine whether live playback telemetry should be sampled for the given transition.
 * @param event - Dispatched ReceiverEvent.
 * @param state - Post-reduce ReceiverState.
 * @returns True when telemetry should be queried from CastRuntimePort.
 */
export function shouldSampleTelemetryForEvent(
    event: ReceiverEvent,
    state: ReceiverState
): boolean {
    if (event.type === 'PlayerTimeUpdate' && state.statsVisible) {
        return true;
    }

    if (state.session.itemId === null) {
        return false;
    }

    return (
        (event.type === 'ToggleStatsRequested' && state.statsVisible) ||
        event.type === 'PlayerPlaying' ||
        event.type === 'PlayerPaused'
    );
}
