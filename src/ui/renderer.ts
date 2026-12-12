import type { CriticVerdict } from '../domain/formatting';
import type { ReceiverViewModel } from '../domain/state';

export interface DomRenderer {
    readonly dispose: () => void;
    readonly preloadImage: (
        url: string | null,
        signal?: AbortSignal
    ) => Promise<string | null>;
    readonly render: (viewModel: ReceiverViewModel) => void;
}

interface RenderCache {
    criticRating: string | undefined;
    criticVerdict: CriticVerdict | undefined;
    criticVisible: boolean | undefined;
    detailLogoCss: string | undefined;
    detailPosterCss: string | undefined;
    displayName: string | undefined;
    genres: string | undefined;
    loadingBackdropCss: string | undefined;
    loadingSubtitle: string | undefined;
    loadingTitle: string | undefined;
    miscInfo: string | undefined;
    mode: ReceiverViewModel['mode'] | undefined;
    overview: string | undefined;
    playedCountText: string | undefined;
    playedOkVisible: boolean | undefined;
    playedValueVisible: boolean | undefined;
    playerBackdropCss: string | undefined;
    progressPercentage: number | undefined;
    progressVisible: boolean | undefined;
    starRating: string | undefined;
    starVisible: boolean | undefined;
    statsText: string | undefined;
    statsVisible: boolean | undefined;
    waitingBackdropCss: string | undefined;
    waitingDescription: string | undefined;
}

type BackgroundCacheKey =
    | 'detailLogoCss'
    | 'detailPosterCss'
    | 'loadingBackdropCss'
    | 'waitingBackdropCss';

type TextCacheKey =
    | 'criticRating'
    | 'displayName'
    | 'genres'
    | 'loadingSubtitle'
    | 'loadingTitle'
    | 'miscInfo'
    | 'overview'
    | 'playedCountText'
    | 'starRating'
    | 'statsText'
    | 'waitingDescription';

type VisibilityCacheKey =
    | 'playedOkVisible'
    | 'playedValueVisible'
    | 'progressVisible'
    | 'statsVisible';

/**
 * Create an empty per-field render cache for DOM diffing.
 * @returns RenderCache with all fields uninitialized.
 */
function createRenderCache(): RenderCache {
    return {
        criticRating: undefined,
        criticVerdict: undefined,
        criticVisible: undefined,
        detailLogoCss: undefined,
        detailPosterCss: undefined,
        displayName: undefined,
        genres: undefined,
        loadingBackdropCss: undefined,
        loadingSubtitle: undefined,
        loadingTitle: undefined,
        miscInfo: undefined,
        mode: undefined,
        overview: undefined,
        playedCountText: undefined,
        playedOkVisible: undefined,
        playedValueVisible: undefined,
        playerBackdropCss: undefined,
        progressPercentage: undefined,
        progressVisible: undefined,
        starRating: undefined,
        starVisible: undefined,
        statsText: undefined,
        statsVisible: undefined,
        waitingBackdropCss: undefined,
        waitingDescription: undefined
    };
}

/**
 * Resolve a required HTMLElement by selector or throw a descriptive error.
 * @param doc - Target Document.
 * @param selector - CSS selector string.
 * @returns Matched HTMLElement.
 */
function requireElement(doc: Document, selector: string): HTMLElement {
    const element = doc.querySelector<HTMLElement>(selector);

    if (!element) {
        throw new ReferenceError(`Missing required DOM element: ${selector}`);
    }

    return element;
}

/**
 * Format an image URL into a safe CSS url("...") value restricted to http/https.
 * @param url - Raw image URL or null.
 * @returns Escaped CSS url("...") value, or empty string when invalid or disallowed.
 */
export function formatSafeCssUrl(url: string | null): string {
    const trimmed = url?.trim();

    if (!trimmed) {
        return '';
    }

    let parsed: URL;

    try {
        parsed = new URL(trimmed);
    } catch {
        return '';
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return '';
    }

    const escaped = parsed.href.replaceAll('\\', '\\\\').replaceAll('"', '\\"');

    return `url("${escaped}")`;
}

/**
 * Set or clear an element's CSS backgroundImage safely via formatSafeCssUrl.
 * @param element - Target HTMLElement.
 * @param url - Image URL or null to clear.
 */
function setBackgroundImage(element: HTMLElement, url: string | null): void {
    element.style.backgroundImage = formatSafeCssUrl(url);
}

/**
 * Toggle the d-none utility class on an element.
 * @param element - Target HTMLElement.
 * @param visible - True to display, false to hide.
 */
function setVisible(element: HTMLElement, visible: boolean): void {
    element.classList.toggle('d-none', !visible);
}

/**
 * Preload an image URL with AbortSignal cancellation support.
 * @param doc - Target Document used to create the Image element.
 * @param url - Image URL or null.
 * @param signal - Optional AbortSignal.
 * @returns Promise resolving to url on load or null on failure/abort.
 */
function preloadImageWithAbort(
    doc: Document,
    url: string | null,
    signal?: AbortSignal
): Promise<string | null> {
    if (!url || signal?.aborted) {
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
            signal?.removeEventListener('abort', onAbort);
            resolve(result);
        };

        const onAbort = (): void => {
            img.src = '';
            finish(null);
        };

        img.addEventListener('load', () => {
            finish(url);
        });
        img.addEventListener('error', () => {
            finish(null);
        });
        signal?.addEventListener('abort', onAbort, { once: true });
        img.src = url;
    });
}

/**
 * Create a pure DOM projection renderer bound to a Document instance.
 * @param doc - Browser or test Document.
 * @param displaySupported - Whether the Cast device has video display output.
 * @returns Frozen DomRenderer handle.
 */
export function createDomRenderer(
    doc: Document,
    displaySupported: boolean
): DomRenderer {
    if (!displaySupported) {
        doc.body.style.display = 'none';
    }

    const elements = {
        criticRating: requireElement(doc, '#critic-rating'),
        criticRatingValue: requireElement(doc, '#critic-rating-value'),
        detailImage: requireElement(doc, '.detailImage'),
        detailLogo: requireElement(doc, '.detailLogo'),
        displayName: requireElement(doc, '.displayName'),
        genres: requireElement(doc, '.genres'),
        loadingBackdrop: requireElement(doc, '#loading-backdrop'),
        loadingSubtitle: requireElement(doc, '#loading-subtitle'),
        loadingTitle: requireElement(doc, '#loading-title'),
        miscInfo: requireElement(doc, '#miscInfo'),
        overview: requireElement(doc, '.overview'),
        playedOk: requireElement(doc, '#played-indicator-ok'),
        playedValue: requireElement(doc, '#played-indicator-value'),
        progressBar: requireElement(
            doc,
            '.itemProgressBar'
        ) as HTMLProgressElement,
        progressContainer: requireElement(doc, '.detailImageProgressContainer'),
        starRating: requireElement(doc, '#star-rating'),
        starRatingValue: requireElement(doc, '#star-rating-value'),
        statsOverlay: requireElement(doc, '#stats-overlay'),
        videoPlayer: requireElement(doc, '#video-player'),
        waitingBackdrop: requireElement(doc, '#waiting-container-backdrop'),
        waitingDescription: requireElement(doc, '#waiting-description')
    };

    let cache = createRenderCache();

    const setText = (
        key: TextCacheKey,
        element: HTMLElement,
        value: string
    ): void => {
        if (cache[key] !== value) {
            element.textContent = value;
            cache[key] = value;
        }
    };

    const setBackground = (
        key: BackgroundCacheKey,
        element: HTMLElement,
        url: string | null
    ): void => {
        const cssUrl = formatSafeCssUrl(url);

        if (cache[key] !== cssUrl) {
            setBackgroundImage(element, url);
            cache[key] = cssUrl;
        }
    };

    const setVisibility = (
        key: VisibilityCacheKey,
        element: HTMLElement,
        visible: boolean
    ): void => {
        if (cache[key] !== visible) {
            setVisible(element, visible);
            cache[key] = visible;
        }
    };

    return Object.freeze({
        dispose: (): void => {
            doc.body.className = 'waiting';
            setBackgroundImage(elements.waitingBackdrop, null);
            setBackgroundImage(elements.detailImage, null);
            setBackgroundImage(elements.detailLogo, null);
            setBackgroundImage(elements.loadingBackdrop, null);
            elements.videoPlayer.style.removeProperty('--background-image');
            elements.waitingDescription.textContent = '';
            elements.loadingTitle.textContent = '';
            elements.loadingSubtitle.textContent = '';
            elements.displayName.textContent = '';
            elements.miscInfo.textContent = '';
            elements.genres.textContent = '';
            elements.overview.textContent = '';
            elements.starRatingValue.textContent = '';
            setVisible(elements.starRating, false);
            setVisible(elements.starRatingValue, false);
            elements.criticRating.classList.remove('fresh', 'rotten');
            elements.criticRatingValue.textContent = '';
            setVisible(elements.criticRating, false);
            setVisible(elements.criticRatingValue, false);
            elements.playedValue.textContent = '';
            setVisible(elements.playedOk, false);
            setVisible(elements.playedValue, false);
            setVisible(elements.progressContainer, false);
            elements.progressBar.value = 0;
            elements.statsOverlay.textContent = '';
            setVisible(elements.statsOverlay, false);
            cache = createRenderCache();
        },
        preloadImage: (
            url: string | null,
            signal?: AbortSignal
        ): Promise<string | null> => preloadImageWithAbort(doc, url, signal),
        render: (viewModel: ReceiverViewModel): void => {
            if (!displaySupported) {
                return;
            }

            if (cache.mode !== viewModel.mode) {
                doc.body.className = viewModel.mode;
                cache.mode = viewModel.mode;
            }

            const playerBackdropCss = formatSafeCssUrl(
                viewModel.playerBackdropUrl
            );

            if (cache.playerBackdropCss !== playerBackdropCss) {
                if (playerBackdropCss) {
                    elements.videoPlayer.style.setProperty(
                        '--background-image',
                        playerBackdropCss
                    );
                } else {
                    elements.videoPlayer.style.removeProperty(
                        '--background-image'
                    );
                }

                cache.playerBackdropCss = playerBackdropCss;
            }

            if (viewModel.mode === 'waiting') {
                setBackground(
                    'waitingBackdropCss',
                    elements.waitingBackdrop,
                    viewModel.waiting.imageUrl
                );
                setText(
                    'waitingDescription',
                    elements.waitingDescription,
                    viewModel.waiting.title
                );
            }

            if (viewModel.loading) {
                setBackground(
                    'loadingBackdropCss',
                    elements.loadingBackdrop,
                    viewModel.loading.backdropUrl
                );
                setText(
                    'loadingTitle',
                    elements.loadingTitle,
                    viewModel.loading.title
                );
                setText(
                    'loadingSubtitle',
                    elements.loadingSubtitle,
                    viewModel.loading.subtitle
                );
            }

            if (viewModel.details) {
                const { details } = viewModel;

                if (viewModel.mode === 'details') {
                    setBackground(
                        'waitingBackdropCss',
                        elements.waitingBackdrop,
                        details.backdropUrl
                    );
                }

                setBackground(
                    'detailPosterCss',
                    elements.detailImage,
                    details.posterUrl
                );
                setBackground(
                    'detailLogoCss',
                    elements.detailLogo,
                    details.logoUrl
                );
                setText('displayName', elements.displayName, details.title);
                setText('miscInfo', elements.miscInfo, details.miscInfo);
                setText('genres', elements.genres, details.genres);
                setText('overview', elements.overview, details.overview);

                const hasCommunityRating = Boolean(details.communityRating);

                if (details.communityRating) {
                    setText(
                        'starRating',
                        elements.starRatingValue,
                        details.communityRating
                    );
                }

                if (cache.starVisible !== hasCommunityRating) {
                    setVisible(elements.starRating, hasCommunityRating);
                    setVisible(elements.starRatingValue, hasCommunityRating);
                    cache.starVisible = hasCommunityRating;
                }

                let hasCriticRating = false;

                if (details.criticVerdict && details.criticRating) {
                    hasCriticRating = true;

                    if (cache.criticVerdict !== details.criticVerdict) {
                        elements.criticRating.classList.toggle(
                            'fresh',
                            details.criticVerdict === 'fresh'
                        );
                        elements.criticRating.classList.toggle(
                            'rotten',
                            details.criticVerdict === 'rotten'
                        );
                        cache.criticVerdict = details.criticVerdict;
                    }

                    setText(
                        'criticRating',
                        elements.criticRatingValue,
                        details.criticRating
                    );
                }

                if (cache.criticVisible !== hasCriticRating) {
                    setVisible(elements.criticRating, hasCriticRating);
                    setVisible(elements.criticRatingValue, hasCriticRating);
                    cache.criticVisible = hasCriticRating;
                }

                switch (details.playedIndicator.kind) {
                    case 'played':
                        setVisibility(
                            'playedOkVisible',
                            elements.playedOk,
                            true
                        );
                        setVisibility(
                            'playedValueVisible',
                            elements.playedValue,
                            false
                        );
                        break;
                    case 'count':
                        setText(
                            'playedCountText',
                            elements.playedValue,
                            details.playedIndicator.count.toString()
                        );
                        setVisibility(
                            'playedOkVisible',
                            elements.playedOk,
                            false
                        );
                        setVisibility(
                            'playedValueVisible',
                            elements.playedValue,
                            true
                        );
                        break;
                    case 'hidden':
                        setVisibility(
                            'playedOkVisible',
                            elements.playedOk,
                            false
                        );
                        setVisibility(
                            'playedValueVisible',
                            elements.playedValue,
                            false
                        );
                        break;
                }

                setVisibility(
                    'progressVisible',
                    elements.progressContainer,
                    details.progressBar.visible
                );

                if (
                    cache.progressPercentage !== details.progressBar.percentage
                ) {
                    elements.progressBar.value = details.progressBar.percentage;
                    cache.progressPercentage = details.progressBar.percentage;
                }
            }

            if (viewModel.stats) {
                const { stats } = viewModel;
                const statsText = `${stats.playMethod} • ${stats.videoCodec} ${stats.resolution} • ${stats.audioCodec} • ${stats.container} • ${stats.bitrateMbps} • Sub: ${stats.subtitle}`;

                setText('statsText', elements.statsOverlay, statsText);
                setVisibility('statsVisible', elements.statsOverlay, true);
            } else {
                setText('statsText', elements.statsOverlay, '');
                setVisibility('statsVisible', elements.statsOverlay, false);
            }
        }
    });
}
