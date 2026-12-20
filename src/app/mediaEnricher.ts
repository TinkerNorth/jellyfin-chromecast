import type { DeviceCapabilitiesSnapshot } from '../cast/capabilityProbe';
import { normalizeLyrics } from '../domain/lyrics';
import {
    parseCustomPrefsBundle,
    RECEIVER_PREFERENCES_CLIENT,
    RECEIVER_PREFERENCES_ID,
    resolveDevicePreferences
} from '../domain/preferences';
import type { CapabilityOverrides } from '../domain/recovery';
import { normalizeMediaSegments } from '../domain/segments';
import type { PlayOptions, ReceiverEvent } from '../domain/state';
import type { ClientSubtitleFormat, VttRenderStyle } from '../domain/subtitles';
import {
    isFontAttachment,
    isSameServerOrigin,
    resolveAttachmentUrl,
    type JellyfinClient
} from '../jellyfin/client';
import type { JellyfinItem, MediaAttachment } from '../jellyfin/types';
import { parseAssSubtitles } from '../subtitles/assParser';
import type { CanvasSubtitleRenderer } from '../subtitles/canvasSubtitleRenderer';
import { parsePgsSup } from '../subtitles/pgsParser';
import {
    type BitrateResolver,
    createAbortError,
    isAbortError,
    raceWithAbort,
    resolvePlaybackForItem
} from './playbackResolver';

export const MAX_FONT_ATTACHMENTS = 8;
export const MAX_TRICKPLAY_CACHE_ENTRIES = 12;
export const PREFERENCES_WAIT_TIMEOUT_MS = 3_000;

export interface MediaEnricherDependencies {
    readonly bitrateResolver: BitrateResolver;
    readonly createObjectUrl?: (blob: Blob) => string;
    readonly dispatch: (event: ReceiverEvent) => void;
    readonly getCapabilities: () => DeviceCapabilitiesSnapshot;
    readonly getCapabilityOverrides: () => CapabilityOverrides;
    readonly getClient: () => JellyfinClient | null;
    readonly getCurrentTimeSec: () => number;
    readonly getEffectiveTimeSec?: () => number;
    readonly getMaxBitrateOverride: () => number | null;
    readonly isDisposed: () => boolean;
    readonly maxTrickplayCacheEntries?: number;
    readonly preferencesWaitTimeoutMs?: number;
    readonly registerFontFace?: (
        family: string,
        bytes: Uint8Array
    ) => Promise<(() => void) | undefined>;
    readonly revokeObjectUrl?: (url: string) => void;
    readonly subtitleRenderer: CanvasSubtitleRenderer;
}

export interface MediaEnricher {
    readonly cancelPlaybackEnrichments: () => void;
    readonly clearClientSubtitle: () => void;
    readonly clearFontAttachments: () => void;
    readonly clearTrickplayCache: () => void;
    readonly dispose: () => void;
    readonly fetchLyrics: (itemId: string) => Promise<void>;
    readonly fetchMediaSegments: (itemId: string) => Promise<void>;
    readonly fetchPreferences: () => Promise<void>;
    readonly fetchTrickplayTile: (url: string) => Promise<void>;
    readonly loadClientSubtitle: (
        format: ClientSubtitleFormat,
        url: string,
        vttStyle?: VttRenderStyle
    ) => Promise<void>;
    readonly loadFontAttachments: (
        itemId: string,
        mediaSourceId: string,
        attachments: readonly MediaAttachment[]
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
 * Derive a CSS font family name from an MKV attachment filename by stripping directories and file extension.
 * @param fileName - Raw attachment filename.
 * @returns Trimmed font family name, or empty string when missing.
 */
function deriveFontFamilyName(fileName: string | null | undefined): string {
    const trimmed = fileName?.trim();

    if (!trimmed) {
        return '';
    }

    const lastSlash = Math.max(
        trimmed.lastIndexOf('/'),
        trimmed.lastIndexOf('\\')
    );
    const baseName = lastSlash >= 0 ? trimmed.slice(lastSlash + 1) : trimmed;

    return baseName.replace(/\.[^.]+$/, '').trim();
}

/**
 * Sanitize and quote a CSS font family identifier so numeric, punctuated, or untrusted MKV filenames load safely.
 * @param family - Raw derived font family name.
 * @returns Escaped double-quoted CSS font family string.
 */
export function quoteCssFontFamily(family: string): string {
    const escaped = family
        .replaceAll('\\', '\\\\')
        .replaceAll('"', '\\"')
        .replaceAll('\r', '')
        .replaceAll('\n', '');

    return `"${escaped}"`;
}

/**
 * Register a binary font attachment with the browser FontFaceSet when supported by the runtime.
 * @param family - Derived CSS font family name.
 * @param bytes - Raw font binary payload.
 * @returns Cleanup callback removing the loaded FontFace, or undefined when FontFace is unavailable.
 */
async function defaultRegisterFontFace(
    family: string,
    bytes: Uint8Array
): Promise<(() => void) | undefined> {
    if (typeof FontFace === 'undefined' || typeof document === 'undefined') {
        return undefined;
    }

    const face = new FontFace(
        quoteCssFontFamily(family),
        new Uint8Array(bytes)
    );
    const loaded = await face.load();

    document.fonts.add(loaded);

    return (): void => {
        document.fonts.delete(loaded);
    };
}

/**
 * Create a dependency-injected async media enricher managing preferences, segments, lyrics, prefetching, font attachments, and client subtitles.
 * @param deps - Injected client accessor, bitrate/capability resolvers, event dispatcher, and CanvasSubtitleRenderer.
 * @returns Frozen MediaEnricher handle with deterministic cancellation and disposal.
 */
export function createMediaEnricher(
    deps: MediaEnricherDependencies
): MediaEnricher {
    const createObjectUrl =
        deps.createObjectUrl ??
        ((blob: Blob): string => URL.createObjectURL(blob));
    const getEffectiveTimeSec =
        deps.getEffectiveTimeSec ?? deps.getCurrentTimeSec;
    const maxTrickplayCacheEntries = Math.max(
        1,
        Math.floor(deps.maxTrickplayCacheEntries ?? MAX_TRICKPLAY_CACHE_ENTRIES)
    );
    const preferencesWaitTimeoutMs =
        deps.preferencesWaitTimeoutMs ?? PREFERENCES_WAIT_TIMEOUT_MS;
    const registerFontFace = deps.registerFontFace ?? defaultRegisterFontFace;
    const revokeObjectUrl =
        deps.revokeObjectUrl ??
        ((url: string): void => {
            URL.revokeObjectURL(url);
        });
    const fontCleanups: (() => void)[] = [];
    const trickplayCache = new Map<string, string>();
    let fontsAbort: AbortController | null = null;
    let inFlightPreferences: Promise<void> | null = null;
    let inFlightPrefetchItemId: string | null = null;
    let lyricsAbort: AbortController | null = null;
    let preferencesAbort: AbortController | null = null;
    let preferencesGeneration = 0;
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
        preferencesGeneration += 1;

        const currentGeneration = preferencesGeneration;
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

                const bundle = parseCustomPrefsBundle(dto?.CustomPrefs);
                const preferences = resolveDevicePreferences(
                    bundle.preferences,
                    bundle.deviceProfiles,
                    client.auth.deviceName
                );

                deps.dispatch({
                    preferences,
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
            if (preferencesGeneration === currentGeneration) {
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

        const pending = inFlightPreferences;

        if (pending === null) {
            return;
        }

        let timer: ReturnType<typeof setTimeout> | undefined;
        const timeoutPromise = new Promise<void>((resolve) => {
            timer = setTimeout(resolve, preferencesWaitTimeoutMs);
        });

        try {
            await raceWithAbort(
                Promise.race([pending, timeoutPromise]),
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
     * Download and parse a client-rendered PGS (.sup), ASS/SSA, or WebVTT/SRT subtitle track and render at the current playhead.
     * @param format - Client subtitle format ('pgs', 'ass', or 'vtt').
     * @param url - External subtitle delivery URL.
     * @param vttStyle - Optional VttRenderStyle applied when rendering VTT tracks on canvas.
     */
    async function loadClientSubtitle(
        format: ClientSubtitleFormat,
        url: string,
        vttStyle?: VttRenderStyle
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

                if (format === 'vtt') {
                    deps.subtitleRenderer.loadVtt(text, vttStyle);
                } else {
                    deps.subtitleRenderer.setAssTrack(parseAssSubtitles(text));
                }
            }

            deps.subtitleRenderer.renderAtTime(getEffectiveTimeSec());
        } catch (error) {
            if (isAborted(signal) || deps.isDisposed() || isAbortError(error)) {
                return;
            }

            deps.dispatch({
                currentMediaTimeSec: deps.getCurrentTimeSec(),
                type: 'ClientSubtitleLoadFailed'
            });
        }
    }

    /**
     * Abort any in-flight font attachment downloads and unregister all active custom FontFaces.
     */
    function clearFontAttachments(): void {
        fontsAbort?.abort();
        fontsAbort = null;

        for (const cleanup of fontCleanups) {
            cleanup();
        }

        fontCleanups.length = 0;
    }

    /**
     * Download and register up to 8 origin-scoped MKV subtitle font attachments for ASS/SSA rendering.
     * @param itemId - Active Jellyfin item identifier.
     * @param mediaSourceId - Active Jellyfin media source identifier.
     * @param attachments - MediaSource MediaAttachments metadata list.
     */
    async function loadFontAttachments(
        itemId: string,
        mediaSourceId: string,
        attachments: readonly MediaAttachment[]
    ): Promise<void> {
        if (deps.isDisposed() || !itemId || !mediaSourceId) {
            return;
        }

        const client = deps.getClient();

        if (!client) {
            return;
        }

        clearFontAttachments();

        const fontAttachments = attachments
            .filter(isFontAttachment)
            .slice(0, MAX_FONT_ATTACHMENTS);

        if (fontAttachments.length === 0) {
            return;
        }

        fontsAbort = replaceAbort(fontsAbort);

        const { signal } = fontsAbort;
        let registeredCount = 0;

        await Promise.all(
            fontAttachments.map(async (attachment): Promise<void> => {
                const family = deriveFontFamilyName(attachment.FileName);
                const url = resolveAttachmentUrl(
                    client.auth.serverAddress,
                    itemId,
                    mediaSourceId,
                    attachment
                );

                if (
                    !family ||
                    !url ||
                    !isSameServerOrigin(client.auth.serverAddress, url)
                ) {
                    return;
                }

                try {
                    const bytes = await client.fetchBinary(url, signal);

                    if (isAborted(signal) || deps.isDisposed()) {
                        return;
                    }

                    const cleanup = await registerFontFace(family, bytes);

                    if (isAborted(signal) || deps.isDisposed()) {
                        cleanup?.();

                        return;
                    }

                    if (cleanup) {
                        fontCleanups.push(cleanup);
                        registeredCount += 1;
                    }
                } catch {
                    return;
                }
            })
        );

        if (registeredCount > 0 && !isAborted(signal) && !deps.isDisposed()) {
            deps.subtitleRenderer.invalidateCache?.();
            deps.subtitleRenderer.renderAtTime(getEffectiveTimeSec());
        }
    }

    /**
     * Fetch a Trickplay tile image via authenticated binary request, caching its blob URL in a bounded LRU cache.
     * @param url - Authenticated Jellyfin Trickplay tile URL without query-string API keys.
     */
    async function fetchTrickplayTile(url: string): Promise<void> {
        if (deps.isDisposed() || !url) {
            return;
        }

        const cached = trickplayCache.get(url);

        if (cached !== undefined) {
            trickplayCache.delete(url);
            trickplayCache.set(url, cached);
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
            const oldestEntry =
                trickplayCache.size >= maxTrickplayCacheEntries
                    ? trickplayCache.entries().next().value
                    : undefined;

            if (oldestEntry !== undefined) {
                trickplayCache.delete(oldestEntry[0]);
                revokeObjectUrl(oldestEntry[1]);
            }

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
     * Abort all in-flight playback-scoped enrichments (segments, lyrics, prefetch, fonts, and client subtitle downloads).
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
        fontsAbort?.abort();
        fontsAbort = null;
    }

    /**
     * Abort every in-flight enricher request and dispose fonts, Trickplay cache, and CanvasSubtitleRenderer.
     */
    function dispose(): void {
        preferencesAbort?.abort();
        preferencesAbort = null;
        cancelPlaybackEnrichments();
        clearFontAttachments();
        clearTrickplayCache();
        deps.subtitleRenderer.dispose();
    }

    return Object.freeze({
        cancelPlaybackEnrichments,
        clearClientSubtitle,
        clearFontAttachments,
        clearTrickplayCache,
        dispose,
        fetchLyrics,
        fetchMediaSegments,
        fetchPreferences,
        fetchTrickplayTile,
        loadClientSubtitle,
        loadFontAttachments,
        prefetchNextItem,
        waitForPreferences
    });
}
