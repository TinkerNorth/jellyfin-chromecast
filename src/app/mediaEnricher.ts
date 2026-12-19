import type { DeviceCapabilitiesSnapshot } from '../cast/capabilityProbe';
import { normalizeLyrics } from '../domain/lyrics';
import {
    parseReceiverPreferences,
    RECEIVER_PREFERENCES_CLIENT,
    RECEIVER_PREFERENCES_ID
} from '../domain/preferences';
import type { CapabilityOverrides } from '../domain/recovery';
import { normalizeMediaSegments } from '../domain/segments';
import type { PlayOptions, ReceiverEvent } from '../domain/state';
import type { ClientSubtitleFormat } from '../domain/subtitles';
import type { JellyfinClient } from '../jellyfin/client';
import type { JellyfinItem } from '../jellyfin/types';
import { parseAssSubtitles } from '../subtitles/assParser';
import type { CanvasSubtitleRenderer } from '../subtitles/canvasSubtitleRenderer';
import { parsePgsSup } from '../subtitles/pgsParser';
import {
    type BitrateResolver,
    createAbortError,
    raceWithAbort,
    resolvePlaybackForItem
} from './playbackResolver';

export const PREFERENCES_WAIT_TIMEOUT_MS = 3_000;

export interface MediaEnricherDependencies {
    readonly bitrateResolver: BitrateResolver;
    readonly createObjectUrl?: (blob: Blob) => string;
    readonly dispatch: (event: ReceiverEvent) => void;
    readonly getCapabilities: () => DeviceCapabilitiesSnapshot;
    readonly getCapabilityOverrides: () => CapabilityOverrides;
    readonly getClient: () => JellyfinClient | null;
    readonly getCurrentTimeSec: () => number;
    readonly getMaxBitrateOverride: () => number | null;
    readonly isDisposed: () => boolean;
    readonly preferencesWaitTimeoutMs?: number;
    readonly revokeObjectUrl?: (url: string) => void;
    readonly subtitleRenderer: CanvasSubtitleRenderer;
}

export interface MediaEnricher {
    readonly cancelPlaybackEnrichments: () => void;
    readonly clearClientSubtitle: () => void;
    readonly clearTrickplayCache: () => void;
    readonly dispose: () => void;
    readonly fetchLyrics: (itemId: string) => Promise<void>;
    readonly fetchMediaSegments: (itemId: string) => Promise<void>;
    readonly fetchPreferences: () => Promise<void>;
    readonly fetchTrickplayTile: (url: string) => Promise<void>;
    readonly loadClientSubtitle: (
        format: ClientSubtitleFormat,
        url: string
    ) => Promise<void>;
    readonly prefetchNextItem: (
        item: JellyfinItem,
        options?: PlayOptions
    ) => Promise<void>;
    readonly waitForPreferences: (signal?: AbortSignal) => Promise<void>;
}

/**
 * Read signal.aborted via a function boundary so TypeScript preserves async narrowing.
 * @param signal - AbortSignal to inspect.
 * @returns True if the signal has been aborted.
 */
function isAborted(signal: AbortSignal): boolean {
    return signal.aborted;
}

/**
 * Abort an existing AbortController (if any) and allocate a fresh replacement controller.
 * @param current - Previous AbortController or null.
 * @returns New active AbortController.
 */
function replaceAbort(current: AbortController | null): AbortController {
    current?.abort();

    return new AbortController();
}

/**
 * Create a dependency-injected async media enricher managing preferences, segments, lyrics, prefetching, and client subtitles.
 * @param deps - Injected client accessor, bitrate/capability resolvers, event dispatcher, and CanvasSubtitleRenderer.
 * @returns Frozen MediaEnricher handle with deterministic cancellation and disposal.
 */
export function createMediaEnricher(
    deps: MediaEnricherDependencies
): MediaEnricher {
    const createObjectUrl =
        deps.createObjectUrl ??
        ((blob: Blob): string => URL.createObjectURL(blob));
    const preferencesWaitTimeoutMs =
        deps.preferencesWaitTimeoutMs ?? PREFERENCES_WAIT_TIMEOUT_MS;
    const revokeObjectUrl =
        deps.revokeObjectUrl ??
        ((url: string): void => {
            URL.revokeObjectURL(url);
        });
    const trickplayCache = new Map<string, string>();
    let inFlightPreferences: Promise<void> | null = null;
    let inFlightPrefetchItemId: string | null = null;
    let lyricsAbort: AbortController | null = null;
    let preferencesAbort: AbortController | null = null;
    let prefetchAbort: AbortController | null = null;
    let segmentsAbort: AbortController | null = null;
    let subtitleAbort: AbortController | null = null;
    let trickplayAbort: AbortController | null = null;

    /**
     * Fetch user DisplayPreferences from Jellyfin and dispatch PreferencesLoaded.
     */
    async function fetchPreferences(): Promise<void> {
        if (deps.isDisposed()) {
            return;
        }

        const client = deps.getClient();

        if (!client) {
            return;
        }

        preferencesAbort = replaceAbort(preferencesAbort);

        const { signal } = preferencesAbort;
        const task = (async (): Promise<void> => {
            try {
                const dto = await client.getDisplayPreferences(
                    RECEIVER_PREFERENCES_CLIENT,
                    RECEIVER_PREFERENCES_ID,
                    signal
                );

                if (isAborted(signal) || deps.isDisposed()) {
                    return;
                }

                deps.dispatch({
                    preferences: parseReceiverPreferences(dto?.CustomPrefs),
                    type: 'PreferencesLoaded'
                });
            } catch {
                return;
            }
        })();

        inFlightPreferences = task;

        try {
            await task;
        } finally {
            if (inFlightPreferences === task) {
                inFlightPreferences = null;
            }
        }
    }

    /**
     * Await any in-flight DisplayPreferences fetch up to preferencesWaitTimeoutMs so initial playback honors saved overrides without hanging.
     * @param signal - Optional caller AbortSignal to cancel waiting if the load is superseded.
     */
    async function waitForPreferences(signal?: AbortSignal): Promise<void> {
        if (signal?.aborted) {
            throw createAbortError();
        }

        if (!inFlightPreferences) {
            return;
        }

        let timer: ReturnType<typeof setTimeout> | undefined;
        const timeoutPromise = new Promise<void>((resolve) => {
            timer = setTimeout(resolve, preferencesWaitTimeoutMs);
        });

        try {
            await raceWithAbort(
                Promise.race([inFlightPreferences, timeoutPromise]),
                signal
            );
        } finally {
            clearTimeout(timer);
        }
    }

    /**
     * Fetch MediaSegments (Intro, Recap, Outro, Commercial, Preview) for an active item.
     * @param itemId - Active Jellyfin item identifier.
     */
    async function fetchMediaSegments(itemId: string): Promise<void> {
        if (deps.isDisposed() || !itemId) {
            return;
        }

        const client = deps.getClient();

        if (!client) {
            return;
        }

        segmentsAbort = replaceAbort(segmentsAbort);

        const { signal } = segmentsAbort;

        try {
            const result = await client.getMediaSegments(itemId, signal);

            if (isAborted(signal) || deps.isDisposed()) {
                return;
            }

            deps.dispatch({
                itemId,
                segments: normalizeMediaSegments(result.Items),
                type: 'MediaSegmentsLoaded'
            });
        } catch {
            return;
        }
    }

    /**
     * Fetch synchronized or static audio lyrics for an active music track.
     * @param itemId - Active Jellyfin audio item identifier.
     */
    async function fetchLyrics(itemId: string): Promise<void> {
        if (deps.isDisposed() || !itemId) {
            return;
        }

        const client = deps.getClient();

        if (!client) {
            return;
        }

        lyricsAbort = replaceAbort(lyricsAbort);

        const { signal } = lyricsAbort;

        try {
            const result = await client.getAudioLyrics(itemId, signal);

            if (isAborted(signal) || deps.isDisposed()) {
                return;
            }

            deps.dispatch({
                itemId,
                lines: normalizeLyrics(result?.Lyrics),
                type: 'LyricsLoaded'
            });
        } catch {
            return;
        }
    }

    /**
     * Pre-resolve PlaybackInfo and MediaLoadSpec for the next queued item to enable gapless transitions.
     * Deduplicates concurrent prefetches for the same itemId.
     * @param item - Next queued Jellyfin item.
     * @param options - Optional PlayOptions overrides.
     */
    async function prefetchNextItem(
        item: JellyfinItem,
        options: PlayOptions = { items: [] }
    ): Promise<void> {
        const itemId = item.Id;

        if (deps.isDisposed() || !itemId) {
            return;
        }

        const client = deps.getClient();

        if (!client) {
            return;
        }

        if (
            inFlightPrefetchItemId === itemId &&
            prefetchAbort !== null &&
            !prefetchAbort.signal.aborted
        ) {
            return;
        }

        const controller = replaceAbort(prefetchAbort);

        prefetchAbort = controller;
        inFlightPrefetchItemId = itemId;

        const { signal } = controller;

        try {
            const resolved = await resolvePlaybackForItem({
                allowBitrateRefresh: false,
                bitrateResolver: deps.bitrateResolver,
                capabilities: deps.getCapabilities(),
                capabilityOverrides: deps.getCapabilityOverrides(),
                client,
                generation: 0,
                getCurrentTimeSec: deps.getCurrentTimeSec,
                isCurrentGeneration: (): boolean =>
                    !isAborted(signal) && !deps.isDisposed(),
                item,
                maxBitrateOverride: deps.getMaxBitrateOverride(),
                options,
                signal,
                skipItemLookup: false
            });

            if (
                isAborted(signal) ||
                deps.isDisposed() ||
                resolved?.type !== 'PlaybackReady'
            ) {
                return;
            }

            deps.dispatch({
                prefetched: Object.freeze({
                    item: resolved.item,
                    itemId,
                    loadSpec: resolved.loadSpec,
                    mediaSource: resolved.mediaSource
                }),
                type: 'NextItemPrefetched'
            });
        } finally {
            if (prefetchAbort === controller) {
                prefetchAbort = null;
                inFlightPrefetchItemId = null;
            }
        }
    }

    /**
     * Download and parse a client-rendered PGS (.sup) or ASS/SSA subtitle track and render at the current playhead.
     * @param format - Client subtitle format ('pgs' or 'ass').
     * @param url - External subtitle delivery URL.
     */
    async function loadClientSubtitle(
        format: ClientSubtitleFormat,
        url: string
    ): Promise<void> {
        if (deps.isDisposed() || !url) {
            return;
        }

        const client = deps.getClient();

        if (!client) {
            return;
        }

        subtitleAbort = replaceAbort(subtitleAbort);

        const { signal } = subtitleAbort;

        try {
            if (format === 'pgs') {
                const bytes = await client.fetchBinary(url, signal);

                if (isAborted(signal) || deps.isDisposed()) {
                    return;
                }

                deps.subtitleRenderer.setPgsTrack(parsePgsSup(bytes));
            } else {
                const text = await client.fetchText(url, signal);

                if (isAborted(signal) || deps.isDisposed()) {
                    return;
                }

                deps.subtitleRenderer.setAssTrack(parseAssSubtitles(text));
            }

            deps.subtitleRenderer.renderAtTime(deps.getCurrentTimeSec());
        } catch {
            return;
        }
    }

    /**
     * Fetch a Trickplay tile image via authenticated binary request, caching its blob URL per playback session.
     * @param url - Authenticated Jellyfin Trickplay tile URL without query-string API keys.
     */
    async function fetchTrickplayTile(url: string): Promise<void> {
        if (deps.isDisposed() || !url) {
            return;
        }

        const cached = trickplayCache.get(url);

        if (cached !== undefined) {
            trickplayAbort?.abort();
            trickplayAbort = null;
            deps.dispatch({
                blobUrl: cached,
                sourceUrl: url,
                type: 'TrickplayTileLoaded'
            });

            return;
        }

        const client = deps.getClient();

        if (!client) {
            return;
        }

        trickplayAbort = replaceAbort(trickplayAbort);

        const { signal } = trickplayAbort;

        try {
            const bytes = await client.fetchBinary(url, signal);

            if (isAborted(signal) || deps.isDisposed()) {
                return;
            }

            const blob = new Blob([new Uint8Array(bytes)], {
                type: 'image/jpeg'
            });
            const blobUrl = createObjectUrl(blob);

            trickplayCache.set(url, blobUrl);
            deps.dispatch({
                blobUrl,
                sourceUrl: url,
                type: 'TrickplayTileLoaded'
            });
        } catch {
            return;
        }
    }

    /**
     * Abort any in-flight Trickplay tile request and revoke every cached object URL.
     */
    function clearTrickplayCache(): void {
        trickplayAbort?.abort();
        trickplayAbort = null;

        for (const blobUrl of trickplayCache.values()) {
            revokeObjectUrl(blobUrl);
        }

        trickplayCache.clear();
    }

    /**
     * Abort any in-flight subtitle download and clear the active client subtitle canvas.
     */
    function clearClientSubtitle(): void {
        subtitleAbort?.abort();
        subtitleAbort = null;
        deps.subtitleRenderer.clear();
    }

    /**
     * Abort all in-flight playback-scoped enrichments (segments, lyrics, prefetch, and client subtitle downloads).
     */
    function cancelPlaybackEnrichments(): void {
        segmentsAbort?.abort();
        segmentsAbort = null;
        lyricsAbort?.abort();
        lyricsAbort = null;
        prefetchAbort?.abort();
        prefetchAbort = null;
        inFlightPrefetchItemId = null;
        subtitleAbort?.abort();
        subtitleAbort = null;
    }

    /**
     * Abort every in-flight enricher request and dispose the underlying CanvasSubtitleRenderer.
     */
    function dispose(): void {
        preferencesAbort?.abort();
        preferencesAbort = null;
        cancelPlaybackEnrichments();
        clearTrickplayCache();
        deps.subtitleRenderer.dispose();
    }

    return Object.freeze({
        cancelPlaybackEnrichments,
        clearClientSubtitle,
        clearTrickplayCache,
        dispose,
        fetchLyrics,
        fetchMediaSegments,
        fetchPreferences,
        fetchTrickplayTile,
        loadClientSubtitle,
        prefetchNextItem,
        waitForPreferences
    });
}
