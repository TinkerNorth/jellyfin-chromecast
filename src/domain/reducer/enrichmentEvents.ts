import { getNextQueueItem } from '../queue';
import type { ReceiverEvent, ReceiverState } from '../state';
import { type ReduceResult, transition } from './helpers';

export type EnrichmentEvent = Extract<
    ReceiverEvent,
    {
        readonly type:
            | 'LyricsLoaded'
            | 'MediaSegmentsLoaded'
            | 'NextItemPrefetched'
            | 'TrickplayTileLoaded';
    }
>;

const ENRICHMENT_EVENT_TYPES: Readonly<Record<EnrichmentEvent['type'], true>> =
    Object.freeze({
        LyricsLoaded: true,
        MediaSegmentsLoaded: true,
        NextItemPrefetched: true,
        TrickplayTileLoaded: true
    });

/**
 * Type guard identifying asynchronous media-enrichment ReceiverEvents (lyrics, segments, trickplay, prefetch).
 * @param event - Incoming ReceiverEvent.
 * @returns True when event belongs to EnrichmentEvent.
 */
export function isEnrichmentEvent(
    event: ReceiverEvent
): event is EnrichmentEvent {
    return Object.prototype.hasOwnProperty.call(
        ENRICHMENT_EVENT_TYPES,
        event.type
    );
}

/**
 * Store loaded media segments (Intro, Recap, Outro, Commercial, Preview) for the active item.
 * @param state - Current ReceiverState.
 * @param event - Incoming MediaSegmentsLoaded event.
 * @returns Frozen ReduceResult.
 */
function handleMediaSegmentsLoaded(
    state: ReceiverState,
    event: Extract<EnrichmentEvent, { readonly type: 'MediaSegmentsLoaded' }>
): ReduceResult {
    if (event.itemId !== state.session.itemId) {
        return transition(state);
    }

    return transition({
        ...state,
        segments: Object.freeze([...event.segments]),
        skippedSegmentIds: Object.freeze([])
    });
}

/**
 * Store loaded synced or static lyrics for the active audio item.
 * @param state - Current ReceiverState.
 * @param event - Incoming LyricsLoaded event.
 * @returns Frozen ReduceResult.
 */
function handleLyricsLoaded(
    state: ReceiverState,
    event: Extract<EnrichmentEvent, { readonly type: 'LyricsLoaded' }>
): ReduceResult {
    if (event.itemId !== state.session.itemId) {
        return transition(state);
    }

    return transition({
        ...state,
        lyrics: Object.freeze([...event.lines])
    });
}

/**
 * Store the resolved object URL for the active Trickplay tile once fetched via authenticated binary request.
 * @param state - Current ReceiverState.
 * @param event - Incoming TrickplayTileLoaded event.
 * @returns Frozen ReduceResult.
 */
function handleTrickplayTileLoaded(
    state: ReceiverState,
    event: Extract<EnrichmentEvent, { readonly type: 'TrickplayTileLoaded' }>
): ReduceResult {
    if (state.trickplayPreview?.url !== event.sourceUrl) {
        return transition(state);
    }

    return transition({
        ...state,
        trickplayBlobUrl: event.blobUrl
    });
}

/**
 * Cache a prefetched next queue item's PlaybackInfo and MediaLoadSpec for gapless transitions.
 * @param state - Current ReceiverState.
 * @param event - Incoming NextItemPrefetched event.
 * @returns Frozen ReduceResult.
 */
function handleNextItemPrefetched(
    state: ReceiverState,
    event: Extract<EnrichmentEvent, { readonly type: 'NextItemPrefetched' }>
): ReduceResult {
    if (
        event.prefetched.revision !== state.prefetchRevision ||
        event.prefetched.itemId !==
            getNextQueueItem(state.queue, state.repeatMode)?.item.Id
    ) {
        return transition(state);
    }

    return transition({
        ...state,
        prefetchedNext: event.prefetched
    });
}

/**
 * Exhaustive sub-dispatcher for media-enrichment ReceiverEvents.
 * @param state - Current immutable ReceiverState.
 * @param event - Narrowed EnrichmentEvent.
 * @returns Frozen ReduceResult.
 */
export function reduceEnrichmentEvent(
    state: ReceiverState,
    event: EnrichmentEvent
): ReduceResult {
    switch (event.type) {
        case 'LyricsLoaded':
            return handleLyricsLoaded(state, event);
        case 'MediaSegmentsLoaded':
            return handleMediaSegmentsLoaded(state, event);
        case 'NextItemPrefetched':
            return handleNextItemPrefetched(state, event);
        case 'TrickplayTileLoaded':
            return handleTrickplayTileLoaded(state, event);
    }
}
