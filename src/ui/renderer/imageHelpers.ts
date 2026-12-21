import type {
    DecodableImage,
    DualLayerFader,
    DualLayerFaderOptions,
    ManagedLogoImage,
    ManagedPosterImage
} from './types';

const SAFE_BLOB_URL_RE = /^blob:(?:https?:\/\/|null\/|nodedata:[0-9a-f-]+$)/i;

/**
 * Validate and normalize an image URL restricted to http/https (and optionally safe blob: URLs).
 * @param url - Raw image URL or null.
 * @param allowBlob - When true, also permit browser blob: object URLs.
 * @returns Normalized safe URL href, or empty string when invalid or disallowed.
 */
export function sanitizeImageUrl(
    url: string | null,
    allowBlob = false
): string {
    const trimmed = url !== null ? url.trim() : '';

    if (trimmed.length === 0) {
        return '';
    }

    let parsed: URL;

    try {
        parsed = new URL(trimmed);
    } catch {
        return '';
    }

    const allowedProtocol =
        parsed.protocol === 'http:' ||
        parsed.protocol === 'https:' ||
        (allowBlob &&
            parsed.protocol === 'blob:' &&
            SAFE_BLOB_URL_RE.test(parsed.href));

    return allowedProtocol ? parsed.href : '';
}

/**
 * Format an image URL into a safe CSS url("...") value restricted to http/https (and optionally blob:).
 * @param url - Raw image URL or null.
 * @param allowBlob - When true, also permit browser blob: object URLs (used for authenticated Trickplay tiles).
 * @returns Escaped CSS url("...") value, or empty string when invalid or disallowed.
 */
export function formatSafeCssUrl(
    url: string | null,
    allowBlob = false
): string {
    const safeUrl = sanitizeImageUrl(url, allowBlob);

    if (safeUrl.length === 0) {
        return '';
    }

    const escaped = safeUrl.replaceAll('\\', '\\\\').replaceAll('"', '\\"');

    return `url("${escaped}")`;
}

/**
 * Decode an already-loaded image off the main thread when supported by the browser engine.
 * @param img - Loaded image handle with optional decode() method.
 */
async function decodeLoadedImage(img: DecodableImage): Promise<void> {
    if (typeof img.decode !== 'function') {
        return;
    }

    try {
        await img.decode();
    } catch {
        return;
    }
}

/**
 * Await off-thread image decode and invoke completion callback with the sanitized URL.
 * @param img - Loaded HTMLImageElement.
 * @param safeUrl - Sanitized URL to report on completion.
 * @param finish - Idempotent settlement callback.
 */
async function finishAfterDecode(
    img: DecodableImage,
    safeUrl: string,
    finish: (result: string | null) => void
): Promise<void> {
    await decodeLoadedImage(img);
    finish(safeUrl);
}

/**
 * Preload a sanitized image URL with AbortSignal cancellation and off-thread decode() support.
 * @param doc - Target Document used to create the Image element.
 * @param url - Image URL or null.
 * @param signal - Optional AbortSignal.
 * @returns Promise resolving to sanitized URL on load or null on failure/abort/unsafe URL.
 */
export function preloadImageWithAbort(
    doc: Document,
    url: string | null,
    signal?: AbortSignal
): Promise<string | null> {
    const safeUrl = sanitizeImageUrl(url);

    if (safeUrl.length === 0 || signal?.aborted === true) {
        return Promise.resolve(null);
    }

    return new Promise((resolve) => {
        const img = doc.createElement('img');
        let settled = false;

        const finish = (result: string | null): void => {
            if (settled) {
                return;
            }

            settled = true;
            img.removeEventListener('load', onLoad);
            img.removeEventListener('error', onError);
            signal?.removeEventListener('abort', onAbort);
            resolve(result);
        };

        const onAbort = (): void => {
            img.src = '';
            finish(null);
        };

        const onError = (): void => {
            finish(null);
        };

        const onLoad = (): void => {
            img.removeEventListener('load', onLoad);
            img.removeEventListener('error', onError);
            void finishAfterDecode(img, safeUrl, finish);
        };

        img.addEventListener('load', onLoad);
        img.addEventListener('error', onError);
        signal?.addEventListener('abort', onAbort, { once: true });
        img.src = safeUrl;
    });
}

/**
 * Create a dual-layer crossfade controller that preserves the outgoing layer during CSS transitions
 * (preventing dip-to-black flashes) and releases GPU texture memory only after the fade completes.
 * @param options - Layer pair, active class name, value mutators, and outgoing cleanup delay.
 * @returns Frozen DualLayerFader handle.
 */
export function createDualLayerFader<T extends HTMLElement>(
    options: DualLayerFaderOptions<T>
): DualLayerFader<T> {
    const { activeClass, applyValue, clearDelayMs, clearValue, layers } =
        options;
    let activeIndex: 0 | 1 | undefined;
    let clearTimer: ReturnType<typeof setTimeout> | null = null;
    let currentValue = '';

    const cancelPendingClear = (): void => {
        if (clearTimer !== null) {
            clearTimeout(clearTimer);
            clearTimer = null;
        }
    };

    const resetLayers = (): void => {
        layers[0].classList.remove(activeClass);
        layers[1].classList.remove(activeClass);
        clearValue(layers[0]);
        clearValue(layers[1]);
    };

    const clear = (): void => {
        cancelPendingClear();

        if (currentValue === '' && activeIndex === undefined) {
            return;
        }

        resetLayers();
        activeIndex = undefined;
        currentValue = '';
    };

    const dispose = (preserveDom: boolean): void => {
        cancelPendingClear();

        if (!preserveDom) {
            resetLayers();
        }

        activeIndex = undefined;
        currentValue = '';
    };

    const setValue = (nextValue: string): void => {
        if (nextValue.length === 0) {
            clear();

            return;
        }

        if (nextValue === currentValue && activeIndex !== undefined) {
            return;
        }

        cancelPendingClear();

        const previousIndex = activeIndex;
        const nextIndex: 0 | 1 = previousIndex === 0 ? 1 : 0;
        const incoming = layers[nextIndex];
        const outgoing = layers[nextIndex === 0 ? 1 : 0];

        applyValue(incoming, nextValue);
        incoming.classList.add(activeClass);
        outgoing.classList.remove(activeClass);

        if (previousIndex !== undefined) {
            clearTimer = setTimeout(() => {
                clearTimer = null;
                clearValue(outgoing);
            }, clearDelayMs);
        }

        activeIndex = nextIndex;
        currentValue = nextValue;
    };

    return Object.freeze({
        clear,
        dispose,
        getActiveLayer: (): T | null =>
            activeIndex !== undefined ? layers[activeIndex] : null,
        setValue
    });
}

/**
 * Create a CSS background-image DualLayerFader for a pair of container elements.
 * @param layers - Two sibling backdrop/artwork elements.
 * @param activeClass - CSS class marking the visible layer.
 * @param clearDelayMs - Delay in milliseconds before clearing outgoing backgroundImage.
 * @returns Frozen DualLayerFader handle.
 */
export function createBackgroundFader(
    layers: readonly [HTMLElement, HTMLElement],
    activeClass: string,
    clearDelayMs: number
): DualLayerFader<HTMLElement> {
    return createDualLayerFader({
        activeClass,
        applyValue: (layer: HTMLElement, value: string): void => {
            layer.style.backgroundImage = value;
        },
        clearDelayMs,
        clearValue: (layer: HTMLElement): void => {
            layer.style.backgroundImage = '';
        },
        layers
    });
}

/**
 * Create an HTMLImageElement src DualLayerFader for crossfaded foreground imagery.
 * @param layers - Two sibling HTMLImageElement nodes.
 * @param activeClass - CSS class marking the visible image.
 * @param clearDelayMs - Delay in milliseconds before clearing outgoing src attribute.
 * @returns Frozen DualLayerFader handle.
 */
export function createImageFader(
    layers: readonly [HTMLImageElement, HTMLImageElement],
    activeClass: string,
    clearDelayMs: number
): DualLayerFader<HTMLImageElement> {
    return createDualLayerFader({
        activeClass,
        applyValue: (layer: HTMLImageElement, value: string): void => {
            layer.src = value;
        },
        clearDelayMs,
        clearValue: (layer: HTMLImageElement): void => {
            layer.removeAttribute('src');
            layer.classList.remove('ken-burns');
        },
        layers
    });
}

/**
 * Create a managed logo image controller that tracks URL changes, detaches error listeners cleanly,
 * and remembers failed URLs until the source changes or the controller resets.
 * @param img - Target HTMLImageElement.
 * @param onError - Callback invoked once when the active image URL fails to load.
 * @returns Frozen ManagedLogoImage handle.
 */
export function createManagedLogoImage(
    img: HTMLImageElement,
    onError: () => void
): ManagedLogoImage {
    let cleanup: (() => void) | null = null;
    let currentAlt = '';
    let currentUrl = '';
    let failed = false;

    const detach = (): void => {
        if (cleanup !== null) {
            cleanup();
            cleanup = null;
        }
    };

    const reset = (): void => {
        detach();
        currentAlt = '';
        currentUrl = '';
        failed = false;
    };

    const setSource = (url: string | null, alt: string): boolean => {
        const safeUrl = sanitizeImageUrl(url);

        if (safeUrl.length === 0) {
            if (currentUrl !== '') {
                detach();
                img.removeAttribute('src');
                img.alt = '';
                currentAlt = '';
                currentUrl = '';
                failed = false;
            }

            return false;
        }

        if (safeUrl !== currentUrl) {
            detach();
            failed = false;
            currentUrl = safeUrl;
            currentAlt = alt;

            const handleError = (): void => {
                detach();
                failed = true;
                onError();
            };

            img.addEventListener('error', handleError);
            cleanup = (): void => {
                img.removeEventListener('error', handleError);
            };
            img.alt = alt;
            img.src = safeUrl;

            return true;
        }

        if (currentAlt !== alt) {
            img.alt = alt;
            currentAlt = alt;
        }

        return !failed;
    };

    return Object.freeze({
        reset,
        setSource
    });
}

/**
 * Create a managed Stage 4 poster image controller that holds the shimmer skeleton visible
 * until the poster finishes loading (or is already complete in cache) and preserves the skeleton
 * on load error so no broken image icon appears.
 * @param card - Parent `#loading-poster-card` element.
 * @param img - Child `#loading-poster-img` element.
 * @returns Frozen ManagedPosterImage handle.
 */
export function createManagedPosterImage(
    card: HTMLElement,
    img: HTMLImageElement
): ManagedPosterImage {
    let cleanup: (() => void) | null = null;
    let currentAlt = '';
    let currentUrl = '';

    const detach = (): void => {
        if (cleanup !== null) {
            cleanup();
            cleanup = null;
        }
    };

    const hideToSkeleton = (): void => {
        card.classList.remove('has-poster');
        img.classList.remove('is-loaded');
    };

    const reveal = (): void => {
        detach();
        card.classList.add('has-poster');
        img.classList.add('is-loaded');
    };

    const reset = (): void => {
        detach();
        currentAlt = '';
        currentUrl = '';
    };

    const setSource = (url: string | null, alt: string): void => {
        const safeUrl = sanitizeImageUrl(url);

        if (safeUrl.length === 0) {
            if (currentUrl !== '') {
                detach();
                img.removeAttribute('src');
                img.alt = '';
                hideToSkeleton();
                currentAlt = '';
                currentUrl = '';
            }

            return;
        }

        if (safeUrl !== currentUrl) {
            detach();
            hideToSkeleton();
            currentUrl = safeUrl;
            currentAlt = alt;

            const handleError = (): void => {
                detach();
                hideToSkeleton();
            };

            img.addEventListener('load', reveal);
            img.addEventListener('error', handleError);
            cleanup = (): void => {
                img.removeEventListener('load', reveal);
                img.removeEventListener('error', handleError);
            };
            img.alt = alt;
            img.src = safeUrl;

            if (img.complete && img.naturalWidth > 0) {
                reveal();
            }

            return;
        }

        if (currentAlt !== alt) {
            img.alt = alt;
            currentAlt = alt;
        }
    };

    return Object.freeze({
        reset,
        setSource
    });
}
