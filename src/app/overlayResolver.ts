import {
    formatClockTime,
    formatDisplayName,
    formatMiscInfo,
    resolveBackdropImageUrl,
    resolveItemPosterUrl,
    resolveLogoImageUrl,
    resolvePrimaryImageUrl,
    resolveProgressBarState
} from '../domain/formatting';
import { readTrimmedString } from '../domain/guards';
import { resolveLocale, t } from '../domain/i18n';
import type { AmbientFeedSource } from '../domain/preferences';
import type {
    BrowseShelfItem,
    ReceiverEvent,
    WaitingBackdropState
} from '../domain/state';
import type { JellyfinClient } from '../jellyfin/client';
import type { JellyfinItem } from '../jellyfin/types';
import type { DomRenderer } from '../ui/renderer';

export const BACKDROP_POOL_TTL_MS = 300_000;
export const BACKDROP_ROTATION_MS = 30_000;
export const CLOCK_MIN_DELAY_MS = 1_000;
export const CLOCK_MINUTE_MS = 60_000;
export const MAX_BROWSE_SHELF_ITEMS = 8;

const FALLBACK_BACKDROP_LIMIT = 5;
const EMPTY_WAITING_BACKDROP: WaitingBackdropState = Object.freeze({
    imageUrl: null,
    label: '',
    title: ''
});

interface BackdropCandidate {
    readonly isResume: boolean;
    readonly title: string;
    readonly url: string;
}

export interface OverlayResolverDependencies {
    readonly dispatch: (event: ReceiverEvent) => void;
    readonly getAmbientFeedSource?: () => AmbientFeedSource;
    readonly getAmbientRotationMs?: () => number;
    readonly getClient: () => JellyfinClient | null;
    readonly getClock24h: () => boolean;
    readonly getDisplaySupported: () => boolean;
    readonly getLocale?: () => string | null;
    readonly isDisposed: () => boolean;
    readonly isIdle: () => boolean;
    readonly nowMs: () => number;
    readonly onDetailsFailed?: (itemId: string) => void;
    readonly preloadImage: DomRenderer['preloadImage'];
    readonly shouldRotateFanart?: () => boolean;
    readonly shouldUpdateClock?: () => boolean;
}

export interface OverlayResolver {
    readonly fetchBrowseItems: (feedSource: AmbientFeedSource) => Promise<void>;
    readonly refreshClock: () => void;
    readonly resolveDetails: (itemId: string) => Promise<void>;
    readonly startClock: () => void;
    readonly startWaitingBackdropRotation: () => void;
    readonly stopAll: () => void;
    readonly stopBackdropRotation: () => void;
}

/**
 * Compute milliseconds until the next exact wall-clock minute boundary with a 1s minimum floor.
 * @param nowMs - Current epoch timestamp in milliseconds.
 * @returns Delay in milliseconds before the next minute-aligned ClockTick.
 */
export function computeNextMinuteDelayMs(nowMs: number): number {
    const remainder =
        ((nowMs % CLOCK_MINUTE_MS) + CLOCK_MINUTE_MS) % CLOCK_MINUTE_MS;

    return Math.max(CLOCK_MIN_DELAY_MS, CLOCK_MINUTE_MS - remainder);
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
 * Append deduplicated backdrop candidates resolved from a list of Jellyfin items.
 * @param items - Source Jellyfin items.
 * @param serverAddress - Active Jellyfin server URL.
 * @param isResume - True when sourced from Continue Watching resume items.
 * @param seenUrls - Deduplication set updated in place.
 * @param target - Destination BackdropCandidate list updated in place.
 */
function appendBackdropCandidates(
    items: readonly JellyfinItem[],
    serverAddress: string,
    isResume: boolean,
    seenUrls: Set<string>,
    target: BackdropCandidate[]
): void {
    for (const item of items) {
        const url = resolveBackdropImageUrl(item, serverAddress);

        if (url !== null && !seenUrls.has(url)) {
            seenUrls.add(url);
            target.push({
                isResume,
                title: formatDisplayName(item),
                url
            });
        }
    }
}

/**
 * Build up to MAX_BROWSE_SHELF_ITEMS immutable BrowseShelfItem cards from raw Jellyfin items.
 * @param rawItems - Candidate ambient feed items.
 * @param serverAddress - Active Jellyfin server URL.
 * @returns Frozen list of BrowseShelfItem entries.
 */
function buildBrowseShelfItems(
    rawItems: readonly JellyfinItem[],
    serverAddress: string
): readonly BrowseShelfItem[] {
    const items: BrowseShelfItem[] = [];

    for (const item of rawItems) {
        if (items.length >= MAX_BROWSE_SHELF_ITEMS) {
            break;
        }

        const id = readTrimmedString(item.Id);

        if (id === undefined) {
            continue;
        }

        const progress = resolveProgressBarState(item);
        const trimmedSeries = readTrimmedString(item.SeriesName);
        const subtitle = trimmedSeries ?? formatMiscInfo(item);
        const imageUrl =
            resolveItemPosterUrl(item, serverAddress) ??
            resolveBackdropImageUrl(item, serverAddress);

        items.push(
            Object.freeze({
                id,
                imageUrl,
                item,
                progressPct: progress.visible ? progress.percentage : null,
                subtitle,
                title: formatDisplayName(item)
            })
        );
    }

    return Object.freeze(items);
}

/**
 * Overlay coordinator managing chained waiting-backdrop rotation, minute-aligned ambient wall clock,
 * interactive browse shelf fetches, and DisplayContent artwork resolution.
 */
export class OverlayResolverController implements OverlayResolver {
    private activeAbort: AbortController | null = null;
    private backdropTimer: ReturnType<typeof setTimeout> | null = null;
    private browseAbort: AbortController | null = null;
    private cachedCandidates: readonly BackdropCandidate[] = [];
    private cachedClient: JellyfinClient | null = null;
    private cachedFeedSource: AmbientFeedSource | null = null;
    private cachedPoolAtMs = 0;
    private candidateCursor = 0;
    private clockTimer: ReturnType<typeof setTimeout> | null = null;
    private readonly deps: OverlayResolverDependencies;
    private rotationActive = false;
    private rotationGeneration = 0;

    /**
     * Construct an OverlayResolverController with injected runtime dependencies.
     * @param deps - Dispatch callback, capability flags, client accessor, clock accessors, and image preloader.
     */
    public constructor(deps: OverlayResolverDependencies) {
        this.deps = deps;
    }

    /**
     * Emit an immediate wall-clock tick when clock updates are active.
     */
    public readonly refreshClock = (): void => {
        this.emitClockTick();
    };

    /**
     * Start the exact-minute aligned ambient wall-clock ticker and emit an immediate ClockTick.
     */
    public readonly startClock = (): void => {
        this.emitClockTick();
        this.scheduleNextClockTick();
    };

    /**
     * Stop the waiting-backdrop rotation timer and abort any in-flight overlay request.
     */
    public readonly stopBackdropRotation = (): void => {
        this.rotationActive = false;
        this.rotationGeneration += 1;

        if (this.backdropTimer !== null) {
            clearTimeout(this.backdropTimer);
            this.backdropTimer = null;
        }

        this.activeAbort?.abort();
        this.activeAbort = null;
    };

    /**
     * Stop waiting-backdrop rotation, ambient wall-clock ticks, browse shelf fetches, and any in-flight overlay requests.
     */
    public readonly stopAll = (): void => {
        this.stopBackdropRotation();
        this.clearClockTimer();
        this.browseAbort?.abort();
        this.browseAbort = null;
    };

    /**
     * Start chained waiting-backdrop rotation and fetch one immediately when ambient fanart is enabled.
     * Clears waiting backdrop without fetching artwork when ambientFeedSource is 'branded'.
     */
    public readonly startWaitingBackdropRotation = (): void => {
        this.stopBackdropRotation();

        if (!this.deps.getDisplaySupported() || this.deps.isDisposed()) {
            return;
        }

        if (this.getAmbientFeedSource() === 'branded') {
            this.deps.dispatch({
                backdrop: EMPTY_WAITING_BACKDROP,
                type: 'WaitingBackdropLoaded'
            });

            return;
        }

        if (!this.isFanartEnabled() || this.deps.getClient() === null) {
            return;
        }

        this.rotationActive = true;

        const generation = this.rotationGeneration;

        void this.runBackdropCycle(generation);
    };

    /**
     * Fetch up to 8 interactive browse shelf items for touch/D-pad idle browsing, falling back to 'resume' when feedSource is 'branded'.
     * @param feedSource - Active AmbientFeedSource preference.
     */
    public readonly fetchBrowseItems = async (
        feedSource: AmbientFeedSource
    ): Promise<void> => {
        if (!this.deps.getDisplaySupported() || this.deps.isDisposed()) {
            return;
        }

        const client = this.deps.getClient();

        if (client === null) {
            return;
        }

        this.browseAbort?.abort();
        this.browseAbort = new AbortController();

        const { signal } = this.browseAbort;
        const effectiveFeed = feedSource === 'branded' ? 'resume' : feedSource;

        let rawItems: readonly JellyfinItem[];

        try {
            rawItems = await client.getAmbientItems(
                effectiveFeed,
                null,
                signal
            );
        } catch {
            return;
        }

        if (isAborted(signal) || this.deps.isDisposed()) {
            return;
        }

        this.deps.dispatch({
            items: buildBrowseShelfItems(rawItems, client.auth.serverAddress),
            type: 'BrowseItemsLoaded'
        });
    };

    /**
     * Resolve DisplayContent item metadata and preload backdrop, poster, and logo artwork.
     * @param itemId - Jellyfin item identifier.
     */
    public readonly resolveDetails = async (itemId: string): Promise<void> => {
        if (!this.deps.getDisplaySupported() || this.deps.isDisposed()) {
            return;
        }

        const client = this.deps.getClient();

        if (client === null) {
            return;
        }

        this.stopBackdropRotation();

        const signal = this.resetAbort();

        let rawItem: JellyfinItem;
        let backdropUrl: string | null;
        let posterUrl: string | null;
        let logoUrl: string | null;

        try {
            rawItem = await client.getItem(itemId, signal);

            if (isAborted(signal) || this.deps.isDisposed()) {
                return;
            }

            const { serverAddress } = client.auth;

            [backdropUrl, posterUrl, logoUrl] = await Promise.all([
                this.deps.preloadImage(
                    resolveBackdropImageUrl(rawItem, serverAddress),
                    signal
                ),
                this.deps.preloadImage(
                    resolvePrimaryImageUrl(rawItem, serverAddress),
                    signal
                ),
                this.deps.preloadImage(
                    resolveLogoImageUrl(rawItem, serverAddress),
                    signal
                )
            ]);
        } catch {
            if (!isAborted(signal) && !this.deps.isDisposed()) {
                this.notifyDetailsFailed(itemId);
            }

            return;
        }

        if (isAborted(signal) || this.deps.isDisposed()) {
            return;
        }

        this.deps.dispatch({
            details: Object.freeze({
                backdropUrl,
                item: rawItem,
                logoUrl,
                posterUrl
            }),
            type: 'DetailsLoaded'
        });
    };

    /**
     * Resolve the configured ambient feed source, defaulting to 'resume'.
     * @returns Active AmbientFeedSource.
     */
    private getAmbientFeedSource(): AmbientFeedSource {
        return this.deps.getAmbientFeedSource !== undefined
            ? this.deps.getAmbientFeedSource()
            : 'resume';
    }

    /**
     * Resolve the ambient backdrop rotation interval in milliseconds, defaulting to 30s.
     * @returns Positive finite rotation interval in milliseconds.
     */
    private getAmbientRotationMs(): number {
        const raw = this.deps.getAmbientRotationMs?.();

        return raw !== undefined && Number.isFinite(raw) && raw > 0
            ? raw
            : BACKDROP_ROTATION_MS;
    }

    /**
     * Cancel and replace the active overlay AbortController.
     * @returns Fresh AbortSignal for the new overlay request.
     */
    private resetAbort(): AbortSignal {
        this.activeAbort?.abort();
        this.activeAbort = new AbortController();

        return this.activeAbort.signal;
    }

    /**
     * Determine whether ambient library fanart rotation is currently enabled.
     * @returns True when ambient fanart should rotate.
     */
    private isFanartEnabled(): boolean {
        return this.deps.shouldRotateFanart !== undefined
            ? this.deps.shouldRotateFanart()
            : true;
    }

    /**
     * Determine whether ambient wall-clock updates are enabled for the current UI state.
     * @returns True when the ambient clock should tick and refresh.
     */
    private isClockUpdateEnabled(): boolean {
        return this.deps.shouldUpdateClock !== undefined
            ? this.deps.shouldUpdateClock()
            : this.deps.isIdle();
    }

    /**
     * Notify the caller when a DisplayContent item lookup fails without abort or disposal.
     * @param itemId - Failed Jellyfin item identifier.
     */
    private notifyDetailsFailed(itemId: string): void {
        this.deps.onDetailsFailed?.(itemId);
    }

    /**
     * Clear any pending minute-aligned ambient clock timeout.
     */
    private clearClockTimer(): void {
        if (this.clockTimer !== null) {
            clearTimeout(this.clockTimer);
            this.clockTimer = null;
        }
    }

    /**
     * Emit a ClockTick event with the formatted wall-clock time when clock updates are enabled on display-capable devices.
     */
    private emitClockTick(): void {
        if (
            !this.deps.getDisplaySupported() ||
            this.deps.isDisposed() ||
            !this.isClockUpdateEnabled()
        ) {
            return;
        }

        this.deps.dispatch({
            formattedTime: formatClockTime(
                this.deps.nowMs(),
                this.deps.getClock24h(),
                this.deps.getLocale?.()
            ),
            type: 'ClockTick'
        });
    }

    /**
     * Schedule the next ambient wall-clock tick aligned to the upcoming exact minute boundary.
     */
    private scheduleNextClockTick(): void {
        this.clearClockTimer();

        if (!this.deps.getDisplaySupported() || this.deps.isDisposed()) {
            return;
        }

        this.clockTimer = setTimeout(() => {
            this.clockTimer = null;
            this.emitClockTick();
            this.scheduleNextClockTick();
        }, computeNextMinuteDelayMs(this.deps.nowMs()));
    }

    /**
     * Execute one backdrop fetch cycle and chain the next setTimeout only after settlement
     * so slow networks never cancel in-flight fetches.
     * @param generation - Active rotation generation token.
     */
    private async runBackdropCycle(generation: number): Promise<void> {
        await this.fetchWaitingBackdrop();

        if (
            !this.rotationActive ||
            this.rotationGeneration !== generation ||
            this.deps.isDisposed()
        ) {
            return;
        }

        this.backdropTimer = setTimeout(() => {
            this.backdropTimer = null;
            void this.runBackdropCycle(generation);
        }, this.getAmbientRotationMs());
    }

    /**
     * Fetch ambient backdrop candidates for the selected feed source, enriching with random PG-13 library items when fewer than 2 unique candidates exist.
     * @param client - Active JellyfinClient.
     * @param feedSource - Active non-branded ambient feed source.
     * @param signal - AbortSignal for the active overlay refresh.
     * @returns Candidate list or null when aborted/disposed.
     */
    private async populateCandidatePool(
        client: JellyfinClient,
        feedSource: Exclude<AmbientFeedSource, 'branded'>,
        signal: AbortSignal
    ): Promise<readonly BackdropCandidate[] | null> {
        const candidates: BackdropCandidate[] = [];
        const seenUrls = new Set<string>();

        let feedItems: readonly JellyfinItem[] | null;

        try {
            feedItems = await client.getAmbientItems(feedSource, null, signal);
        } catch {
            feedItems = null;
        }

        if (isAborted(signal) || this.deps.isDisposed()) {
            return null;
        }

        if (feedItems !== null) {
            appendBackdropCandidates(
                feedItems,
                client.auth.serverAddress,
                feedSource === 'resume',
                seenUrls,
                candidates
            );
        }

        if (candidates.length < 2) {
            let fallbackItems: readonly JellyfinItem[] | null;

            try {
                const response = await client.getItems(
                    {
                        imageTypes: ['Backdrop'],
                        includeItemTypes: ['Movie', 'Series'],
                        limit: FALLBACK_BACKDROP_LIMIT,
                        maxOfficialRating: 'PG-13',
                        recursive: true,
                        sortBy: ['Random']
                    },
                    signal
                );

                fallbackItems = response.Items ?? [];
            } catch {
                fallbackItems = null;
            }

            if (isAborted(signal) || this.deps.isDisposed()) {
                return null;
            }

            if (fallbackItems !== null) {
                appendBackdropCandidates(
                    fallbackItems,
                    client.auth.serverAddress,
                    false,
                    seenUrls,
                    candidates
                );
            }
        }

        return candidates;
    }

    /**
     * Determine whether the cached backdrop candidate pool must be refreshed.
     * @param client - Active JellyfinClient.
     * @param feedSource - Active non-branded ambient feed source.
     * @returns True when client, feed source, emptiness, or TTL requires refresh.
     */
    private needsPoolRefresh(
        client: JellyfinClient,
        feedSource: Exclude<AmbientFeedSource, 'branded'>
    ): boolean {
        return (
            this.cachedClient !== client ||
            this.cachedFeedSource !== feedSource ||
            this.cachedCandidates.length === 0 ||
            this.deps.nowMs() - this.cachedPoolAtMs >= BACKDROP_POOL_TTL_MS
        );
    }

    /**
     * Dispatch a preloaded waiting backdrop event with localized Continue Watching label when applicable.
     * @param chosen - Selected BackdropCandidate.
     * @param preloadedUrl - Preloaded image URL.
     */
    private dispatchWaitingBackdrop(
        chosen: BackdropCandidate,
        preloadedUrl: string
    ): void {
        this.deps.dispatch({
            backdrop: Object.freeze({
                imageUrl: preloadedUrl,
                label: chosen.isResume
                    ? t(
                          'ambientContinueWatching',
                          resolveLocale(this.deps.getLocale?.())
                      )
                    : '',
                title: chosen.title
            }),
            type: 'WaitingBackdropLoaded'
        });
    }

    /**
     * Check whether ambient waiting-backdrop fetching is permitted in the current state.
     * @returns True when display-capable, active, idle, and fanart rotation is enabled.
     */
    private canFetchWaitingBackdrop(): boolean {
        return (
            this.deps.getDisplaySupported() &&
            !this.deps.isDisposed() &&
            this.deps.isIdle() &&
            this.isFanartEnabled()
        );
    }

    /**
     * Store a newly fetched backdrop candidate pool, resetting cursor when client or feed source changed.
     * @param client - Active JellyfinClient.
     * @param feedSource - Active non-branded ambient feed source.
     * @param refreshed - Newly populated BackdropCandidate list.
     */
    private storeCandidatePool(
        client: JellyfinClient,
        feedSource: Exclude<AmbientFeedSource, 'branded'>,
        refreshed: readonly BackdropCandidate[]
    ): void {
        if (
            this.cachedClient !== client ||
            this.cachedFeedSource !== feedSource
        ) {
            this.candidateCursor = 0;
        }

        this.cachedCandidates = refreshed;
        this.cachedClient = client;
        this.cachedFeedSource = feedSource;
        this.cachedPoolAtMs = this.deps.nowMs();
    }

    /**
     * Advance the round-robin cursor and return the next BackdropCandidate, or undefined when pool is empty.
     * @returns Next BackdropCandidate or undefined.
     */
    private pickNextBackdropCandidate(): BackdropCandidate | undefined {
        if (this.cachedCandidates.length === 0) {
            return undefined;
        }

        const chosen =
            this.cachedCandidates[
                this.candidateCursor % this.cachedCandidates.length
            ];

        this.candidateCursor += 1;

        return chosen;
    }

    /**
     * Rotate across the cached waiting-backdrop candidate pool, keeping the last good backdrop on preload failure.
     */
    private async fetchWaitingBackdrop(): Promise<void> {
        if (!this.canFetchWaitingBackdrop()) {
            return;
        }

        const feedSource = this.getAmbientFeedSource();

        if (feedSource === 'branded') {
            this.deps.dispatch({
                backdrop: EMPTY_WAITING_BACKDROP,
                type: 'WaitingBackdropLoaded'
            });

            return;
        }

        const client = this.deps.getClient();

        if (client === null) {
            return;
        }

        const signal = this.resetAbort();

        if (this.needsPoolRefresh(client, feedSource)) {
            const refreshed = await this.populateCandidatePool(
                client,
                feedSource,
                signal
            );

            if (refreshed === null) {
                return;
            }

            this.storeCandidatePool(client, feedSource, refreshed);
        }

        const chosen = this.pickNextBackdropCandidate();

        if (chosen === undefined) {
            return;
        }

        let preloaded: string | null;

        try {
            preloaded = await this.deps.preloadImage(chosen.url, signal);
        } catch {
            return;
        }

        if (
            isAborted(signal) ||
            this.deps.isDisposed() ||
            preloaded === null ||
            preloaded.length === 0
        ) {
            return;
        }

        this.dispatchWaitingBackdrop(chosen, preloaded);
    }
}

/**
 * Create an overlay resolver managing chained waiting-backdrop rotation, minute-aligned ambient wall clock, and DisplayContent artwork fetches.
 * @param deps - Dispatch callback, display capability flag, client accessor, clock accessors, fanart toggle, failure hook, and image preloader.
 * @returns Frozen OverlayResolver handle with deterministic AbortController and timer cleanup.
 */
export function createOverlayResolver(
    deps: OverlayResolverDependencies
): OverlayResolver {
    const controller = new OverlayResolverController(deps);

    return Object.freeze({
        fetchBrowseItems: controller.fetchBrowseItems,
        refreshClock: controller.refreshClock,
        resolveDetails: controller.resolveDetails,
        startClock: controller.startClock,
        startWaitingBackdropRotation: controller.startWaitingBackdropRotation,
        stopAll: controller.stopAll,
        stopBackdropRotation: controller.stopBackdropRotation
    });
}
