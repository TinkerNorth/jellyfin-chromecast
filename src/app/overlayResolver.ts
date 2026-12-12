import {
    resolveBackdropImageUrl,
    resolveLogoImageUrl,
    resolvePrimaryImageUrl
} from '../domain/formatting';
import type { ReceiverEvent } from '../domain/state';
import type { JellyfinClient } from '../jellyfin/client';
import type { DomRenderer } from '../ui/renderer';

export const BACKDROP_ROTATION_MS = 30_000;

export interface OverlayResolverDependencies {
    readonly dispatch: (event: ReceiverEvent) => void;
    readonly displaySupported: boolean;
    readonly getClient: () => JellyfinClient | null;
    readonly isDisposed: () => boolean;
    readonly preloadImage: DomRenderer['preloadImage'];
}

export interface OverlayResolver {
    readonly resolveDetails: (itemId: string) => Promise<void>;
    readonly startWaitingBackdropRotation: () => void;
    readonly stopAll: () => void;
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
 * Create an overlay resolver managing waiting-backdrop rotation and DisplayContent artwork fetches.
 * @param deps - Dispatch callback, display capability flag, client accessor, and image preloader.
 * @returns Frozen OverlayResolver handle with deterministic AbortController cleanup.
 */
export function createOverlayResolver(
    deps: OverlayResolverDependencies
): OverlayResolver {
    let activeAbort: AbortController | null = null;
    let backdropTimer: ReturnType<typeof setInterval> | null = null;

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
     * Stop the waiting-backdrop rotation timer and abort any in-flight overlay request.
     */
    function stopAll(): void {
        if (backdropTimer !== null) {
            clearInterval(backdropTimer);
            backdropTimer = null;
        }

        activeAbort?.abort();
        activeAbort = null;
    }

    /**
     * Fetch a random PG-13-or-lower library backdrop, preload it, and dispatch WaitingBackdropLoaded.
     */
    async function fetchWaitingBackdrop(): Promise<void> {
        if (!deps.displaySupported || deps.isDisposed()) {
            return;
        }

        const client = deps.getClient();

        if (!client) {
            return;
        }

        const signal = resetAbort();

        try {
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

            const candidate = response.Items?.[0] ?? null;
            const rawUrl = resolveBackdropImageUrl(
                candidate,
                client.auth.serverAddress
            );
            const preloaded = await deps.preloadImage(rawUrl, signal);

            if (isAborted(signal) || deps.isDisposed()) {
                return;
            }

            deps.dispatch({
                backdrop: Object.freeze({
                    imageUrl: preloaded,
                    title: candidate?.Name ?? ''
                }),
                type: 'WaitingBackdropLoaded'
            });
        } catch {
            return;
        }
    }

    /**
     * Start rotating random waiting backdrops every 30s and fetch one immediately.
     */
    function startWaitingBackdropRotation(): void {
        if (!deps.displaySupported || deps.isDisposed() || !deps.getClient()) {
            return;
        }

        stopAll();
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
        if (!deps.displaySupported || deps.isDisposed()) {
            return;
        }

        const client = deps.getClient();

        if (!client) {
            return;
        }

        stopAll();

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
        resolveDetails,
        startWaitingBackdropRotation,
        stopAll
    });
}
