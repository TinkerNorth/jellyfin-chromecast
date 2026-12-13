import {
    formatClockTime,
    formatDisplayName,
    resolveBackdropImageUrl,
    resolveLogoImageUrl,
    resolvePrimaryImageUrl
} from '../domain/formatting';
import type { ReceiverEvent } from '../domain/state';
import type { JellyfinClient } from '../jellyfin/client';
import type { JellyfinItem } from '../jellyfin/types';
import type { DomRenderer } from '../ui/renderer';

export const BACKDROP_ROTATION_MS = 30_000;
export const CLOCK_TICK_MS = 30_000;

const RESUME_BACKDROP_LIMIT = 5;

export interface OverlayResolverDependencies {
    readonly dispatch: (event: ReceiverEvent) => void;
    readonly getClient: () => JellyfinClient | null;
    readonly getClock24h: () => boolean;
    readonly getDisplaySupported: () => boolean;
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
    let clockTimer: ReturnType<typeof setInterval> | null = null;
    let resumeCursor = 0;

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
            formattedTime: formatClockTime(deps.nowMs(), deps.getClock24h()),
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
     * Fetch a Continue Watching backdrop (falling back to a random PG-13 library item), preload it, and dispatch WaitingBackdropLoaded.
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
        let candidate: JellyfinItem | null = null;
        let label = '';
        let rawUrl: string | null = null;

        try {
            const resumeResponse = await client.getResumeItems(
                RESUME_BACKDROP_LIMIT,
                signal
            );

            if (isAborted(signal) || deps.isDisposed()) {
                return;
            }

            const withBackdrops: { item: JellyfinItem; url: string }[] = [];

            for (const item of resumeResponse.Items ?? []) {
                const url = resolveBackdropImageUrl(
                    item,
                    client.auth.serverAddress
                );

                if (url) {
                    withBackdrops.push({ item, url });
                }
            }

            const idx =
                withBackdrops.length > 0
                    ? resumeCursor % withBackdrops.length
                    : -1;
            const chosen = withBackdrops[idx];

            if (chosen) {
                resumeCursor += 1;
                candidate = chosen.item;
                label = 'Continue Watching';
                rawUrl = chosen.url;
            }
        } catch {
            if (isAborted(signal) || deps.isDisposed()) {
                return;
            }
        }

        try {
            if (!candidate) {
                const response = await client.getItems(
                    {
                        imageTypes: ['Backdrop'],
                        includeItemTypes: ['Movie', 'Series'],
                        limit: 1,
                        maxOfficialRating: 'PG-13',
                        recursive: true,
                        sortBy: ['Random']
                    },
                    signal
                );

                if (isAborted(signal) || deps.isDisposed()) {
                    return;
                }

                candidate = response.Items?.[0] ?? null;
                label = '';
                rawUrl = resolveBackdropImageUrl(
                    candidate,
                    client.auth.serverAddress
                );
            }

            const preloaded = await deps.preloadImage(rawUrl, signal);

            if (isAborted(signal) || deps.isDisposed()) {
                return;
            }

            deps.dispatch({
                backdrop: Object.freeze({
                    imageUrl: preloaded,
                    label,
                    title: candidate ? formatDisplayName(candidate) : ''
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
