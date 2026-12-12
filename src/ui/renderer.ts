import type { ReceiverViewModel } from '../domain/state';

export interface DomRenderer {
    readonly dispose: () => void;
    readonly preloadImage: (
        url: string | null,
        signal?: AbortSignal
    ) => Promise<string | null>;
    readonly render: (viewModel: ReceiverViewModel) => void;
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
 * Set or clear an element's CSS backgroundImage safely.
 * @param element - Target HTMLElement.
 * @param url - Image URL or null to clear.
 */
function setBackgroundImage(element: HTMLElement, url: string | null): void {
    element.style.backgroundImage = url ? `url("${url}")` : '';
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

    return Object.freeze({
        dispose: (): void => {
            doc.body.className = 'waiting';
            setBackgroundImage(elements.waitingBackdrop, null);
            setBackgroundImage(elements.detailImage, null);
            setBackgroundImage(elements.detailLogo, null);
            setBackgroundImage(elements.loadingBackdrop, null);
            elements.videoPlayer.style.removeProperty('--background-image');
        },
        preloadImage: (
            url: string | null,
            signal?: AbortSignal
        ): Promise<string | null> => preloadImageWithAbort(doc, url, signal),
        render: (viewModel: ReceiverViewModel): void => {
            if (!displaySupported) {
                return;
            }

            doc.body.className = viewModel.mode;

            if (viewModel.playerBackdropUrl) {
                elements.videoPlayer.style.setProperty(
                    '--background-image',
                    `url("${viewModel.playerBackdropUrl}")`
                );
            } else {
                elements.videoPlayer.style.removeProperty('--background-image');
            }

            if (viewModel.mode === 'waiting') {
                setBackgroundImage(
                    elements.waitingBackdrop,
                    viewModel.waiting.imageUrl
                );
                elements.waitingDescription.textContent =
                    viewModel.waiting.title;
            }

            if (viewModel.loading) {
                setBackgroundImage(
                    elements.loadingBackdrop,
                    viewModel.loading.backdropUrl
                );
                elements.loadingTitle.textContent = viewModel.loading.title;
                elements.loadingSubtitle.textContent =
                    viewModel.loading.subtitle;
            }

            if (viewModel.details) {
                const { details } = viewModel;

                if (viewModel.mode === 'details') {
                    setBackgroundImage(
                        elements.waitingBackdrop,
                        details.backdropUrl
                    );
                }

                setBackgroundImage(elements.detailImage, details.posterUrl);
                setBackgroundImage(elements.detailLogo, details.logoUrl);
                elements.displayName.textContent = details.title;
                elements.miscInfo.textContent = details.miscInfo;
                elements.genres.textContent = details.genres;
                elements.overview.textContent = details.overview;

                if (details.communityRating) {
                    elements.starRatingValue.textContent =
                        details.communityRating;
                    setVisible(elements.starRating, true);
                    setVisible(elements.starRatingValue, true);
                } else {
                    setVisible(elements.starRating, false);
                    setVisible(elements.starRatingValue, false);
                }

                if (details.criticVerdict && details.criticRating) {
                    elements.criticRating.classList.toggle(
                        'fresh',
                        details.criticVerdict === 'fresh'
                    );
                    elements.criticRating.classList.toggle(
                        'rotten',
                        details.criticVerdict === 'rotten'
                    );
                    elements.criticRatingValue.textContent =
                        details.criticRating;
                    setVisible(elements.criticRating, true);
                    setVisible(elements.criticRatingValue, true);
                } else {
                    setVisible(elements.criticRating, false);
                    setVisible(elements.criticRatingValue, false);
                }

                switch (details.playedIndicator.kind) {
                    case 'played':
                        setVisible(elements.playedOk, true);
                        setVisible(elements.playedValue, false);
                        break;
                    case 'count':
                        elements.playedValue.textContent =
                            details.playedIndicator.count.toString();
                        setVisible(elements.playedOk, false);
                        setVisible(elements.playedValue, true);
                        break;
                    case 'hidden':
                        setVisible(elements.playedOk, false);
                        setVisible(elements.playedValue, false);
                        break;
                }

                setVisible(
                    elements.progressContainer,
                    details.progressBar.visible
                );
                elements.progressBar.value = details.progressBar.percentage;
            }

            if (viewModel.stats) {
                const { stats } = viewModel;

                elements.statsOverlay.textContent = `${stats.playMethod} • ${stats.videoCodec} ${stats.resolution} • ${stats.audioCodec} • ${stats.container} • ${stats.bitrateMbps} • Sub: ${stats.subtitle}`;
                setVisible(elements.statsOverlay, true);
            } else {
                elements.statsOverlay.textContent = '';
                setVisible(elements.statsOverlay, false);
            }
        }
    });
}
