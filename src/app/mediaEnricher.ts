import type { DeviceCapabilitiesSnapshot } from '../cast/capabilityProbe';
import { readNonEmptyString, readTrimmedString } from '../domain/guards';
import { normalizeLyrics } from '../domain/lyrics';
import {
    parseCustomPrefsBundle,
    RECEIVER_PREFERENCES_CLIENT,
    RECEIVER_PREFERENCES_ID,
    resolveDevicePreferences
} from '../domain/preferences';
import type { CapabilityOverrides } from '../domain/recovery';
import { normalizeMediaSegments } from '../domain/segments';
import type { ReceiverEvent } from '../domain/state';
import type { ClientSubtitleFormat, VttRenderStyle } from '../domain/subtitles';
import {
    isFontAttachment,
    isSameServerOrigin,
    resolveAttachmentUrl,
    type JellyfinClient
} from '../jellyfin/client';
import type {
    DisplayPreferencesDto,
    JellyfinItem,
    LyricResponseDto,
    MediaAttachment,
    MediaSegmentsResult
} from '../jellyfin/types';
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
    readonly cancelPrefetch: () => void;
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
        revision?: number,
        playbackRate?: number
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
 * Obtain a zero-copy ArrayBuffer-backed Uint8Array view when bytes already reside in an ArrayBuffer,
 * copying only when backed by a SharedArrayBuffer so FontFace and Blob never allocate redundant copies.
 * @param bytes - Input Uint8Array binary payload.
 * @returns ArrayBuffer-backed Uint8Array view compatible with BufferSource and BlobPart.
 */
function toArrayBufferBackedView(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
    if (bytes.buffer instanceof ArrayBuffer) {
        return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    }

    return new Uint8Array(bytes);
}

/**
 * Derive a CSS font family name from an MKV attachment filename by stripping directories and file extension.
 * @param fileName - Raw attachment filename.
 * @returns Trimmed font family name, or empty string when missing.
 */
function deriveFontFamilyName(fileName: string | null | undefined): string {
    const trimmed = readTrimmedString(fileName);

    if (trimmed === undefined) {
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
        toArrayBufferBackedView(bytes)
    );
    const loaded = await face.load();

    document.fonts.add(loaded);

    return (): void => {
        document.fonts.delete(loaded);
    };
}

/**
 * Async media enricher managing DisplayPreferences, MediaSegments, audio lyrics, gapless next-item prefetching,
 * origin-scoped MKV font attachments, bounded-LRU Trickplay tile caching, and client-side PGS/ASS/VTT subtitles.
 */
export class MediaEnricherController implements MediaEnricher {
    private readonly createObjectUrl: (blob: Blob) => string;
    private readonly deps: MediaEnricherDependencies;
    private readonly fontCleanups: (() => void)[] = [];
    private fontsAbort: AbortController | null = null;
    private readonly getEffectiveTimeSec: () => number;
    private inFlightPreferences: Promise<void> | null = null;
    private inFlightPrefetchItemId: string | null = null;
    private inFlightPrefetchRevision = 0;
    private lyricsAbort: AbortController | null = null;
    private readonly maxTrickplayCacheEntries: number;
    private preferencesAbort: AbortController | null = null;
    private preferencesGeneration = 0;
    private readonly preferencesWaitTimeoutMs: number;
    private prefetchAbort: AbortController | null = null;
    private readonly registerFontFace: (
        family: string,
        bytes: Uint8Array
    ) => Promise<(() => void) | undefined>;
    private readonly revokeObjectUrl: (url: string) => void;
    private segmentsAbort: AbortController | null = null;
    private subtitleAbort: AbortController | null = null;
    private trickplayAbort: AbortController | null = null;
    private readonly trickplayCache = new Map<string, string>();

    /**
     * Construct a MediaEnricherController with injected runtime dependencies.
     * @param deps - Injected client accessor, bitrate/capability resolvers, dispatcher, and CanvasSubtitleRenderer.
     */
    public constructor(deps: MediaEnricherDependencies) {
        this.deps = deps;
        this.createObjectUrl =
            deps.createObjectUrl ??
            ((blob: Blob): string => URL.createObjectURL(blob));
        this.getEffectiveTimeSec =
            deps.getEffectiveTimeSec ?? deps.getCurrentTimeSec;
        this.maxTrickplayCacheEntries = Math.max(
            1,
            Math.floor(
                deps.maxTrickplayCacheEntries ?? MAX_TRICKPLAY_CACHE_ENTRIES
            )
        );
        this.preferencesWaitTimeoutMs =
            deps.preferencesWaitTimeoutMs ?? PREFERENCES_WAIT_TIMEOUT_MS;
        this.registerFontFace =
            deps.registerFontFace ?? defaultRegisterFontFace;
        this.revokeObjectUrl =
            deps.revokeObjectUrl ??
            ((url: string): void => {
                URL.revokeObjectURL(url);
            });
    }

    /**
     * Fetch user DisplayPreferences from Jellyfin and dispatch PreferencesLoaded.
     */
    public readonly fetchPreferences = async (): Promise<void> => {
        if (this.deps.isDisposed()) {
            return;
        }

        const client = this.deps.getClient();

        if (client === null) {
            return;
        }

        this.preferencesAbort = replaceAbort(this.preferencesAbort);
        this.preferencesGeneration += 1;

        const currentGeneration = this.preferencesGeneration;
        const { signal } = this.preferencesAbort;
        const task = this.runPreferencesFetch(client, signal);

        this.inFlightPreferences = task;

        try {
            await task;
        } finally {
            if (this.preferencesGeneration === currentGeneration) {
                this.inFlightPreferences = null;
            }
        }
    };

    /**
     * Await any in-flight DisplayPreferences fetch up to preferencesWaitTimeoutMs so initial playback honors saved overrides without hanging.
     * @param signal - Optional caller AbortSignal to cancel waiting if the load is superseded.
     */
    public readonly waitForPreferences = async (
        signal?: AbortSignal
    ): Promise<void> => {
        if (signal?.aborted === true) {
            throw createAbortError();
        }

        let pending = this.inFlightPreferences;

        if (pending === null) {
            return;
        }

        let timer: ReturnType<typeof setTimeout> | undefined;
        const timeoutPromise = new Promise<boolean>((resolve) => {
            timer = setTimeout(() => {
                resolve(true);
            }, this.preferencesWaitTimeoutMs);
        });

        try {
            while (pending !== null) {
                const timedOut = await raceWithAbort(
                    Promise.race([pending, timeoutPromise]),
                    signal
                );

                if (timedOut === true || pending === this.inFlightPreferences) {
                    return;
                }

                pending = this.inFlightPreferences;
            }
        } finally {
            clearTimeout(timer);
        }
    };

    /**
     * Fetch MediaSegments (Intro, Recap, Outro, Commercial, Preview) for an active item.
     * @param itemId - Active Jellyfin item identifier.
     */
    public readonly fetchMediaSegments = async (
        itemId: string
    ): Promise<void> => {
        if (this.deps.isDisposed() || itemId.length === 0) {
            return;
        }

        const client = this.deps.getClient();

        if (client === null) {
            return;
        }

        this.segmentsAbort = replaceAbort(this.segmentsAbort);

        const { signal } = this.segmentsAbort;

        let result: MediaSegmentsResult;

        try {
            result = await client.getMediaSegments(itemId, signal);
        } catch {
            return;
        }

        if (isAborted(signal) || this.deps.isDisposed()) {
            return;
        }

        this.deps.dispatch({
            itemId,
            segments: normalizeMediaSegments(result.Items),
            type: 'MediaSegmentsLoaded'
        });
    };

    /**
     * Fetch synchronized or static audio lyrics for an active music track.
     * @param itemId - Active Jellyfin audio item identifier.
     */
    public readonly fetchLyrics = async (itemId: string): Promise<void> => {
        if (this.deps.isDisposed() || itemId.length === 0) {
            return;
        }

        const client = this.deps.getClient();

        if (client === null) {
            return;
        }

        this.lyricsAbort = replaceAbort(this.lyricsAbort);

        const { signal } = this.lyricsAbort;

        let result: LyricResponseDto | null;

        try {
            result = await client.getAudioLyrics(itemId, signal);
        } catch {
            return;
        }

        if (isAborted(signal) || this.deps.isDisposed()) {
            return;
        }

        this.deps.dispatch({
            itemId,
            lines: normalizeLyrics(result?.Lyrics),
            type: 'LyricsLoaded'
        });
    };

    /**
     * Pre-resolve PlaybackInfo and MediaLoadSpec for the next queued item to enable gapless transitions.
     * Deduplicates concurrent prefetches for the same itemId and skips opening server LiveStreams speculatively.
     * @param item - Next queued Jellyfin item.
     * @param revision - Queue and profile revision for this request.
     * @param playbackRate - Receiver playback speed for the next item.
     */
    public readonly prefetchNextItem = async (
        item: JellyfinItem,
        revision = 0,
        playbackRate = 1
    ): Promise<void> => {
        const itemId = readNonEmptyString(item.Id);

        if (this.deps.isDisposed() || itemId === undefined) {
            return;
        }

        const client = this.deps.getClient();

        if (client === null) {
            return;
        }

        if (
            this.inFlightPrefetchItemId === itemId &&
            this.inFlightPrefetchRevision === revision &&
            this.prefetchAbort !== null &&
            !this.prefetchAbort.signal.aborted
        ) {
            return;
        }

        const controller = replaceAbort(this.prefetchAbort);

        this.prefetchAbort = controller;
        this.inFlightPrefetchItemId = itemId;
        this.inFlightPrefetchRevision = revision;

        const { signal } = controller;

        try {
            const resolved = await resolvePlaybackForItem({
                allowBitrateRefresh: false,
                allowOpenLiveStream: false,
                bitrateResolver: this.deps.bitrateResolver,
                capabilities: this.deps.getCapabilities(),
                client,
                generation: 0,
                getCapabilityOverrides: this.deps.getCapabilityOverrides,
                getCurrentTimeSec: this.deps.getCurrentTimeSec,
                getMaxBitrateOverride: this.deps.getMaxBitrateOverride,
                isCurrentGeneration: (): boolean =>
                    !isAborted(signal) && !this.deps.isDisposed(),
                item,
                maxBitrateOverride: this.deps.getMaxBitrateOverride(),
                options: { items: [] },
                playbackRate,
                signal,
                skipItemLookup: false,
                waitForPreferences: this.waitForPreferences
            });

            if (
                isAborted(signal) ||
                this.deps.isDisposed() ||
                resolved?.type !== 'PlaybackReady'
            ) {
                return;
            }

            this.deps.dispatch({
                prefetched: Object.freeze({
                    item: resolved.item,
                    itemId,
                    loadSpec: resolved.loadSpec,
                    mediaSource: resolved.mediaSource,
                    revision
                }),
                type: 'NextItemPrefetched'
            });
        } finally {
            if (this.prefetchAbort === controller) {
                this.prefetchAbort = null;
                this.inFlightPrefetchItemId = null;
            }
        }
    };

    /**
     * Download and parse a client-rendered PGS (.sup), ASS/SSA, or WebVTT/SRT subtitle track and render at the current playhead.
     * @param format - Client subtitle format ('pgs', 'ass', or 'vtt').
     * @param url - External subtitle delivery URL.
     * @param vttStyle - Optional VttRenderStyle applied when rendering VTT tracks on canvas.
     */
    public readonly loadClientSubtitle = async (
        format: ClientSubtitleFormat,
        url: string,
        vttStyle?: VttRenderStyle
    ): Promise<void> => {
        if (this.deps.isDisposed() || url.length === 0) {
            return;
        }

        const client = this.deps.getClient();

        if (client === null) {
            return;
        }

        this.subtitleAbort = replaceAbort(this.subtitleAbort);

        const { signal } = this.subtitleAbort;

        try {
            const loaded = await this.fetchAndApplySubtitleTrack(
                client,
                format,
                url,
                signal,
                vttStyle
            );

            if (loaded) {
                this.deps.subtitleRenderer.renderAtTime(
                    this.getEffectiveTimeSec()
                );
            }
        } catch (error) {
            if (
                isAborted(signal) ||
                this.deps.isDisposed() ||
                isAbortError(error)
            ) {
                return;
            }

            this.deps.dispatch({
                currentMediaTimeSec: this.deps.getCurrentTimeSec(),
                type: 'ClientSubtitleLoadFailed'
            });
        }
    };

    /**
     * Abort any in-flight font attachment downloads and unregister all active custom FontFaces.
     */
    public readonly clearFontAttachments = (): void => {
        this.fontsAbort?.abort();
        this.fontsAbort = null;

        for (const cleanup of this.fontCleanups) {
            cleanup();
        }

        this.fontCleanups.length = 0;
    };

    /**
     * Download and register up to 8 origin-scoped MKV subtitle font attachments for ASS/SSA rendering.
     * @param itemId - Active Jellyfin item identifier.
     * @param mediaSourceId - Active Jellyfin media source identifier.
     * @param attachments - MediaSource MediaAttachments metadata list.
     */
    public readonly loadFontAttachments = async (
        itemId: string,
        mediaSourceId: string,
        attachments: readonly MediaAttachment[]
    ): Promise<void> => {
        if (
            this.deps.isDisposed() ||
            itemId.length === 0 ||
            mediaSourceId.length === 0
        ) {
            return;
        }

        const client = this.deps.getClient();

        if (client === null) {
            return;
        }

        this.clearFontAttachments();

        const fontAttachments = attachments
            .filter(isFontAttachment)
            .slice(0, MAX_FONT_ATTACHMENTS);

        if (fontAttachments.length === 0) {
            return;
        }

        this.fontsAbort = replaceAbort(this.fontsAbort);

        const { signal } = this.fontsAbort;
        const results = await Promise.all(
            fontAttachments.map((attachment) =>
                this.loadSingleFontAttachment(
                    client,
                    itemId,
                    mediaSourceId,
                    attachment,
                    signal
                )
            )
        );
        const registeredCount = results.filter(Boolean).length;

        if (
            registeredCount > 0 &&
            !isAborted(signal) &&
            !this.deps.isDisposed()
        ) {
            this.deps.subtitleRenderer.invalidateCache?.();
            this.deps.subtitleRenderer.renderAtTime(this.getEffectiveTimeSec());
        }
    };

    /**
     * Fetch a Trickplay tile image via authenticated binary request, caching its blob URL in a bounded LRU cache.
     * @param url - Authenticated Jellyfin Trickplay tile URL without query-string API keys.
     */
    public readonly fetchTrickplayTile = async (url: string): Promise<void> => {
        if (this.deps.isDisposed() || url.length === 0) {
            return;
        }

        const cached = this.trickplayCache.get(url);

        if (cached !== undefined) {
            this.trickplayCache.delete(url);
            this.trickplayCache.set(url, cached);
            this.trickplayAbort?.abort();
            this.trickplayAbort = null;
            this.deps.dispatch({
                blobUrl: cached,
                sourceUrl: url,
                type: 'TrickplayTileLoaded'
            });

            return;
        }

        const client = this.deps.getClient();

        if (client === null) {
            return;
        }

        this.trickplayAbort = replaceAbort(this.trickplayAbort);

        const { signal } = this.trickplayAbort;

        let bytes: Uint8Array;

        try {
            bytes = await client.fetchBinary(url, signal);
        } catch {
            return;
        }

        if (isAborted(signal) || this.deps.isDisposed()) {
            return;
        }

        const blobUrl = this.cacheTrickplayTile(url, bytes);

        this.deps.dispatch({
            blobUrl,
            sourceUrl: url,
            type: 'TrickplayTileLoaded'
        });
    };

    /**
     * Abort any in-flight Trickplay tile request and revoke every cached object URL.
     */
    public readonly clearTrickplayCache = (): void => {
        this.trickplayAbort?.abort();
        this.trickplayAbort = null;

        for (const blobUrl of this.trickplayCache.values()) {
            this.revokeObjectUrl(blobUrl);
        }

        this.trickplayCache.clear();
    };

    /**
     * Abort any in-flight subtitle download and clear the active client subtitle canvas.
     */
    public readonly clearClientSubtitle = (): void => {
        this.subtitleAbort?.abort();
        this.subtitleAbort = null;
        this.deps.subtitleRenderer.clear();
    };

    /** Cancel a superseded queue or capability revision without disturbing active media. */
    public readonly cancelPrefetch = (): void => {
        this.prefetchAbort?.abort();
        this.prefetchAbort = null;
        this.inFlightPrefetchItemId = null;
    };

    /**
     * Abort all in-flight playback-scoped enrichments (segments, lyrics, prefetch, fonts, and client subtitle downloads).
     */
    public readonly cancelPlaybackEnrichments = (): void => {
        this.segmentsAbort?.abort();
        this.segmentsAbort = null;
        this.lyricsAbort?.abort();
        this.lyricsAbort = null;
        this.cancelPrefetch();
        this.subtitleAbort?.abort();
        this.subtitleAbort = null;
        this.fontsAbort?.abort();
        this.fontsAbort = null;
    };

    /**
     * Abort every in-flight enricher request and dispose fonts, Trickplay cache, and CanvasSubtitleRenderer.
     */
    public readonly dispose = (): void => {
        this.preferencesAbort?.abort();
        this.preferencesAbort = null;
        this.cancelPlaybackEnrichments();
        this.clearFontAttachments();
        this.clearTrickplayCache();
        this.deps.subtitleRenderer.dispose();
    };

    /**
     * Perform the DisplayPreferences network request and dispatch PreferencesLoaded if still active.
     * @param client - Active JellyfinClient.
     * @param signal - AbortSignal for the fetch.
     */
    private async runPreferencesFetch(
        client: JellyfinClient,
        signal: AbortSignal
    ): Promise<void> {
        let dto: DisplayPreferencesDto | null;

        try {
            dto = await client.getDisplayPreferences(
                RECEIVER_PREFERENCES_CLIENT,
                RECEIVER_PREFERENCES_ID,
                signal
            );
        } catch {
            return;
        }

        if (isAborted(signal) || this.deps.isDisposed()) {
            return;
        }

        const bundle = parseCustomPrefsBundle(dto?.CustomPrefs);
        const preferences = resolveDevicePreferences(
            bundle.preferences,
            bundle.deviceProfiles,
            client.auth.deviceName
        );

        this.deps.dispatch({
            preferences,
            type: 'PreferencesLoaded'
        });
    }

    /**
     * Fetch and install a single PGS, VTT, or ASS client subtitle track onto CanvasSubtitleRenderer.
     * @param client - Active JellyfinClient.
     * @param format - Client subtitle format.
     * @param url - External subtitle URL.
     * @param signal - AbortSignal for cancellation.
     * @param vttStyle - Optional VTT styling configuration.
     * @returns True when the track was installed, false if aborted/disposed before applying.
     */
    private async fetchAndApplySubtitleTrack(
        client: JellyfinClient,
        format: ClientSubtitleFormat,
        url: string,
        signal: AbortSignal,
        vttStyle?: VttRenderStyle
    ): Promise<boolean> {
        if (format === 'pgs') {
            const bytes = await client.fetchBinary(url, signal);

            if (isAborted(signal) || this.deps.isDisposed()) {
                return false;
            }

            this.deps.subtitleRenderer.setPgsTrack(parsePgsSup(bytes));

            return true;
        }

        const text = await client.fetchText(url, signal);

        if (isAborted(signal) || this.deps.isDisposed()) {
            return false;
        }

        if (format === 'vtt') {
            this.deps.subtitleRenderer.loadVtt(text, vttStyle);
        } else {
            this.deps.subtitleRenderer.setAssTrack(parseAssSubtitles(text));
        }

        return true;
    }

    /**
     * Download and register a single origin-scoped MKV font attachment.
     * @param client - Active JellyfinClient.
     * @param itemId - Active Jellyfin item identifier.
     * @param mediaSourceId - Active Jellyfin media source identifier.
     * @param attachment - MediaAttachment descriptor.
     * @param signal - AbortSignal for cancellation.
     * @returns True when a FontFace cleanup handle was registered.
     */
    private async loadSingleFontAttachment(
        client: JellyfinClient,
        itemId: string,
        mediaSourceId: string,
        attachment: MediaAttachment,
        signal: AbortSignal
    ): Promise<boolean> {
        const family = deriveFontFamilyName(attachment.FileName);
        const url = resolveAttachmentUrl(
            client.auth.serverAddress,
            itemId,
            mediaSourceId,
            attachment
        );

        if (
            family.length === 0 ||
            url.length === 0 ||
            !isSameServerOrigin(client.auth.serverAddress, url)
        ) {
            return false;
        }

        let cleanup: (() => void) | undefined;

        try {
            const bytes = await client.fetchBinary(url, signal);

            if (isAborted(signal) || this.deps.isDisposed()) {
                return false;
            }

            cleanup = await this.registerFontFace(family, bytes);
        } catch {
            return false;
        }

        if (isAborted(signal) || this.deps.isDisposed()) {
            cleanup?.();

            return false;
        }

        if (cleanup !== undefined) {
            this.fontCleanups.push(cleanup);

            return true;
        }

        return false;
    }

    /**
     * Create a JPEG object URL for a downloaded Trickplay tile without copying its underlying ArrayBuffer,
     * evicting the least-recently-used entry when the cache reaches capacity.
     * @param url - Source Trickplay tile URL.
     * @param bytes - Downloaded JPEG binary bytes.
     * @returns Newly created object URL stored in the LRU cache.
     */
    private cacheTrickplayTile(url: string, bytes: Uint8Array): string {
        const blob = new Blob([toArrayBufferBackedView(bytes)], {
            type: 'image/jpeg'
        });
        const blobUrl = this.createObjectUrl(blob);
        const oldestEntry =
            this.trickplayCache.size >= this.maxTrickplayCacheEntries
                ? this.trickplayCache.entries().next().value
                : undefined;

        if (oldestEntry !== undefined) {
            this.trickplayCache.delete(oldestEntry[0]);
            this.revokeObjectUrl(oldestEntry[1]);
        }

        this.trickplayCache.set(url, blobUrl);

        return blobUrl;
    }
}

/**
 * Create a dependency-injected async media enricher managing preferences, segments, lyrics, prefetching, font attachments, and client subtitles.
 * @param deps - Injected client accessor, bitrate/capability resolvers, event dispatcher, and CanvasSubtitleRenderer.
 * @returns Frozen MediaEnricher handle with deterministic cancellation and disposal.
 */
export function createMediaEnricher(
    deps: MediaEnricherDependencies
): MediaEnricher {
    const controller = new MediaEnricherController(deps);

    return Object.freeze({
        cancelPlaybackEnrichments: controller.cancelPlaybackEnrichments,
        cancelPrefetch: controller.cancelPrefetch,
        clearClientSubtitle: controller.clearClientSubtitle,
        clearFontAttachments: controller.clearFontAttachments,
        clearTrickplayCache: controller.clearTrickplayCache,
        dispose: controller.dispose,
        fetchLyrics: controller.fetchLyrics,
        fetchMediaSegments: controller.fetchMediaSegments,
        fetchPreferences: controller.fetchPreferences,
        fetchTrickplayTile: controller.fetchTrickplayTile,
        loadClientSubtitle: controller.loadClientSubtitle,
        loadFontAttachments: controller.loadFontAttachments,
        prefetchNextItem: controller.prefetchNextItem,
        waitForPreferences: controller.waitForPreferences
    });
}
