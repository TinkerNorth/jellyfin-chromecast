import {
    formatClockTime,
    formatDisplayName,
    resolveBackdropImageUrl,
    resolveLogoImageUrl,
    resolvePrimaryImageUrl
} from '../domain/formatting';
import { resolveLocale, t } from '../domain/i18n';
import type { ReceiverEvent } from '../domain/state';
import type { JellyfinClient } from '../jellyfin/client';
import type { DomRenderer } from '../ui/renderer';

export const BACKDROP_POOL_TTL_MS = 300_000;
export const BACKDROP_ROTATION_MS = 30_000;
export const CLOCK_TICK_MS = 30_000;

const FALLBACK_BACKDROP_LIMIT = 5;
const RESUME_BACKDROP_LIMIT = 5;

interface BackdropCandidate {
    readonly isResume: boolean;
    readonly title: string;
    readonly url: string;
}

export interface OverlayResolverDependencies {
    readonly dispatch: (event: ReceiverEvent) => void;
    readonly getClient: () => JellyfinClient | null;
    readonly getClock24h: () => boolean;
    readonly getDisplaySupported: () => boolean;
    readonly getLocale?: () => string | null;
    readonly isDisposed: () => boolean;
    readonly isIdle: () => boolean;
    readonly nowMs: () => number;
    readonly preloadImage: DomRenderer['preloadImage'];
}

export interface OverlayResolver {
    readonly refreshClock: () => void;
    readonly resolveDetails: (itemId: string) => Promise<void>;
    readonly startClock: () => void;
    readonly startWaitingBackdropRotation: () => void;
    readonly stopAll: () => void;
    readonly stopBackdropRotation: () => void;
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
 * Create an overlay resolver managing waiting-backdrop rotation, ambient wall clock, and DisplayContent artwork fetches.
 * @param deps - Dispatch callback, display capability flag, client accessor, clock accessors, and image preloader.
 * @returns Frozen OverlayResolver handle with deterministic AbortController and timer cleanup.
 */
export function createOverlayResolver(
    deps: OverlayResolverDependencies
): OverlayResolver {
    let activeAbort: AbortController | null = null;
    let backdropTimer: ReturnType<typeof setInterval> | null = null;
    let cachedCandidates: readonly BackdropCandidate[] = [];
    let cachedClient: JellyfinClient | null = null;
    let cachedPoolAtMs = 0;
    let candidateCursor = 0;
    let clockTimer: ReturnType<typeof setInterval> | null = null;

    /**
     * Cancel and replace the active overlay AbortController.
     * @returns Fresh AbortSignal for the new overlay request.
     */
    function resetAbort(): AbortSignal {
        activeAbort?.abort();
        activeAbort = new AbortController();

        return activeAbort.signal;
    }

    /**
     * Emit a ClockTick event with the formatted wall-clock time while idle on display-capable devices.
     */
    function emitClockTick(): void {
        if (
            !deps.getDisplaySupported() ||
            deps.isDisposed() ||
            !deps.isIdle()
        ) {
            return;
        }

        deps.dispatch({
            formattedTime: formatClockTime(
                deps.nowMs(),
                deps.getClock24h(),
                deps.getLocale?.()
            ),
            type: 'ClockTick'
        });
    }

    /**
     * Start the 30-second ambient wall-clock ticker and emit an immediate ClockTick.
     */
    function startClock(): void {
        if (!deps.getDisplaySupported() || deps.isDisposed()) {
            return;
        }

        if (clockTimer !== null) {
            clearInterval(clockTimer);
        }

        emitClockTick();
        clockTimer = setInterval(() => {
            emitClockTick();
        }, CLOCK_TICK_MS);
    }

    /**
     * Stop the waiting-backdrop rotation timer and abort any in-flight overlay request.
     */
    function stopBackdropRotation(): void {
        if (backdropTimer !== null) {
            clearInterval(backdropTimer);
            backdropTimer = null;
        }

        activeAbort?.abort();
        activeAbort = null;
    }

    /**
     * Stop waiting-backdrop rotation, ambient wall-clock ticks, and any in-flight overlay requests.
     */
    function stopAll(): void {
        stopBackdropRotation();

        if (clockTimer !== null) {
            clearInterval(clockTimer);
            clockTimer = null;
        }
    }

    /**
     * Fetch Continue Watching backdrop candidates, enriching with random PG-13 library items when fewer than 2 unique candidates exist.
     * @param client - Active JellyfinClient.
     * @param signal - AbortSignal for the active overlay refresh.
     * @returns Candidate list or null when aborted/disposed.
     */
    async function populateCandidatePool(
        client: JellyfinClient,
        signal: AbortSignal
    ): Promise<readonly BackdropCandidate[] | null> {
        const candidates: BackdropCandidate[] = [];
        const seenUrls = new Set<string>();

        try {
            const resumeResponse = await client.getResumeItems(
                RESUME_BACKDROP_LIMIT,
                signal
            );

            if (isAborted(signal) || deps.isDisposed()) {
                return null;
            }

            for (const item of resumeResponse.Items ?? []) {
                const url = resolveBackdropImageUrl(
                    item,
                    client.auth.serverAddress
                );

                if (url && !seenUrls.has(url)) {
                    seenUrls.add(url);
                    candidates.push({
                        isResume: true,
                        title: formatDisplayName(item),
                        url
                    });
                }
            }
        } catch {
            if (isAborted(signal) || deps.isDisposed()) {
                return null;
            }
        }

        if (candidates.length < 2) {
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

                if (isAborted(signal) || deps.isDisposed()) {
                    return null;
                }

                for (const item of response.Items ?? []) {
                    const url = resolveBackdropImageUrl(
                        item,
                        client.auth.serverAddress
                    );

                    if (url && !seenUrls.has(url)) {
                        seenUrls.add(url);
                        candidates.push({
                            isResume: false,
                            title: formatDisplayName(item),
                            url
                        });
                    }
                }
            } catch {
                if (isAborted(signal) || deps.isDisposed()) {
                    return null;
                }
            }
        }

        return candidates;
    }

    /**
     * Rotate across the cached waiting-backdrop candidate pool (refreshed every 5 minutes or on empty/client change), keeping the last good backdrop on preload failure.
     */
    async function fetchWaitingBackdrop(): Promise<void> {
        if (!deps.getDisplaySupported() || deps.isDisposed()) {
            return;
        }

        const client = deps.getClient();

        if (!client) {
            return;
        }

        const signal = resetAbort();
        const clientChanged = cachedClient !== client;
        const poolExpired =
            deps.nowMs() - cachedPoolAtMs >= BACKDROP_POOL_TTL_MS;

        if (clientChanged || cachedCandidates.length === 0 || poolExpired) {
            const refreshed = await populateCandidatePool(client, signal);

            if (refreshed === null) {
                return;
            }

            if (clientChanged) {
                candidateCursor = 0;
            }

            cachedCandidates = refreshed;
            cachedClient = client;
            cachedPoolAtMs = deps.nowMs();
        }

        const chosen =
            cachedCandidates.length > 0
                ? cachedCandidates[candidateCursor % cachedCandidates.length]
                : undefined;

        if (!chosen) {
            return;
        }

        candidateCursor += 1;

        try {
            const preloaded = await deps.preloadImage(chosen.url, signal);

            if (isAborted(signal) || deps.isDisposed() || !preloaded) {
                return;
            }

            deps.dispatch({
                backdrop: Object.freeze({
                    imageUrl: preloaded,
                    label: chosen.isResume
                        ? t(
                              'ambientContinueWatching',
                              resolveLocale(deps.getLocale?.())
                          )
                        : '',
                    title: chosen.title
                }),
                type: 'WaitingBackdropLoaded'
            });
        } catch {
            return;
        }
    }

    /**
     * Start rotating waiting backdrops every 30s and fetch one immediately.
     */
    function startWaitingBackdropRotation(): void {
        if (
            !deps.getDisplaySupported() ||
            deps.isDisposed() ||
            !deps.getClient()
        ) {
            return;
        }

        stopBackdropRotation();
        backdropTimer = setInterval(() => {
            void fetchWaitingBackdrop();
        }, BACKDROP_ROTATION_MS);
        void fetchWaitingBackdrop();
    }

    /**
     * Resolve DisplayContent item metadata and preload backdrop, poster, and logo artwork.
     * @param itemId - Jellyfin item identifier.
     */
    async function resolveDetails(itemId: string): Promise<void> {
        if (!deps.getDisplaySupported() || deps.isDisposed()) {
            return;
        }

        const client = deps.getClient();

        if (!client) {
            return;
        }

        stopBackdropRotation();

        const signal = resetAbort();

        try {
            const item = await client.getItem(itemId, signal);

            if (isAborted(signal) || deps.isDisposed()) {
                return;
            }

            const { serverAddress } = client.auth;
            const [backdropUrl, posterUrl, logoUrl] = await Promise.all([
                deps.preloadImage(
                    resolveBackdropImageUrl(item, serverAddress),
                    signal
                ),
                deps.preloadImage(
                    resolvePrimaryImageUrl(item, serverAddress),
                    signal
                ),
                deps.preloadImage(
                    resolveLogoImageUrl(item, serverAddress),
                    signal
                )
            ]);

            if (isAborted(signal) || deps.isDisposed()) {
                return;
            }

            deps.dispatch({
                details: Object.freeze({
                    backdropUrl,
                    item,
                    logoUrl,
                    posterUrl
                }),
                type: 'DetailsLoaded'
            });
        } catch {
            return;
        }
    }

    return Object.freeze({
        refreshClock: emitClockTick,
        resolveDetails,
        startClock,
        startWaitingBackdropRotation,
        stopAll,
        stopBackdropRotation
    });
}
