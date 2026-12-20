import type { CriticVerdict, PlaybackStatsSummary } from '../domain/formatting';
import { t } from '../domain/i18n';
import type { ReceiverViewModel } from '../domain/state';

export interface DomRenderer {
    readonly dispose: () => void;
    readonly getSubtitleCanvas: () => HTMLCanvasElement;
    readonly preloadImage: (
        url: string | null,
        signal?: AbortSignal
    ) => Promise<string | null>;
    readonly render: (viewModel: ReceiverViewModel) => void;
    readonly setDisplaySupported: (supported: boolean) => void;
}

interface RenderCache {
    criticRating: string | undefined;
    criticVerdict: CriticVerdict | undefined;
    criticVisible: boolean | undefined;
    detailLogoCss: string | undefined;
    detailPosterCss: string | undefined;
    displayName: string | undefined;
    errorToast: string | undefined;
    errorToastVisible: boolean | undefined;
    genres: string | undefined;
    loadingBackdropCss: string | undefined;
    loadingSubtitle: string | undefined;
    loadingTitle: string | undefined;
    mediaBadges: readonly string[] | undefined;
    mediaBadgesVisible: boolean | undefined;
    miscInfo: string | undefined;
    mode: ReceiverViewModel['mode'] | undefined;
    musicAlbum: string | undefined;
    musicArtist: string | undefined;
    musicBackdropCss: string | undefined;
    musicBadge: string | undefined;
    musicBadgeVisible: boolean | undefined;
    musicCoverCss: string | undefined;
    musicDuration: string | undefined;
    musicLyricActive: string | undefined;
    musicLyricNext: string | undefined;
    musicLyricPrev: string | undefined;
    musicPosition: string | undefined;
    musicProgress: number | undefined;
    musicTitle: string | undefined;
    overview: string | undefined;
    playedCountText: string | undefined;
    playedOkVisible: boolean | undefined;
    playedValueVisible: boolean | undefined;
    playerBackdropCss: string | undefined;
    progressPercentage: number | undefined;
    progressVisible: boolean | undefined;
    segmentToast: string | undefined;
    segmentToastVisible: boolean | undefined;
    starRating: string | undefined;
    starVisible: boolean | undefined;
    statsText: string | undefined;
    statsVisible: boolean | undefined;
    trickplayBgCss: string | undefined;
    trickplayChapterName: string | undefined;
    trickplayHeight: string | undefined;
    trickplayPosition: string | undefined;
    trickplayVisible: boolean | undefined;
    trickplayWidth: string | undefined;
    upNextCountdown: string | undefined;
    upNextSubtitle: string | undefined;
    upNextThumbCss: string | undefined;
    upNextTitle: string | undefined;
    upNextVisible: boolean | undefined;
    waitingActiveLayer: 0 | 1 | undefined;
    waitingBackdropCss: string | undefined;
    waitingClock: string | undefined;
    waitingDescription: string | undefined;
    waitingLabel: string | undefined;
    waitingLabelVisible: boolean | undefined;
}

type BackgroundCacheKey =
    | 'detailLogoCss'
    | 'detailPosterCss'
    | 'loadingBackdropCss'
    | 'musicBackdropCss'
    | 'musicCoverCss'
    | 'upNextThumbCss';

type TextCacheKey =
    | 'criticRating'
    | 'displayName'
    | 'errorToast'
    | 'genres'
    | 'loadingSubtitle'
    | 'loadingTitle'
    | 'miscInfo'
    | 'musicAlbum'
    | 'musicArtist'
    | 'musicBadge'
    | 'musicDuration'
    | 'musicLyricActive'
    | 'musicLyricNext'
    | 'musicLyricPrev'
    | 'musicPosition'
    | 'musicTitle'
    | 'overview'
    | 'playedCountText'
    | 'segmentToast'
    | 'starRating'
    | 'statsText'
    | 'trickplayChapterName'
    | 'upNextCountdown'
    | 'upNextSubtitle'
    | 'upNextTitle'
    | 'waitingClock'
    | 'waitingDescription'
    | 'waitingLabel';

type VisibilityCacheKey =
    | 'errorToastVisible'
    | 'mediaBadgesVisible'
    | 'musicBadgeVisible'
    | 'playedOkVisible'
    | 'playedValueVisible'
    | 'progressVisible'
    | 'segmentToastVisible'
    | 'statsVisible'
    | 'trickplayVisible'
    | 'upNextVisible'
    | 'waitingLabelVisible';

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
        errorToast: undefined,
        errorToastVisible: undefined,
        genres: undefined,
        loadingBackdropCss: undefined,
        loadingSubtitle: undefined,
        loadingTitle: undefined,
        mediaBadges: undefined,
        mediaBadgesVisible: undefined,
        miscInfo: undefined,
        mode: undefined,
        musicAlbum: undefined,
        musicArtist: undefined,
        musicBackdropCss: undefined,
        musicBadge: undefined,
        musicBadgeVisible: undefined,
        musicCoverCss: undefined,
        musicDuration: undefined,
        musicLyricActive: undefined,
        musicLyricNext: undefined,
        musicLyricPrev: undefined,
        musicPosition: undefined,
        musicProgress: undefined,
        musicTitle: undefined,
        overview: undefined,
        playedCountText: undefined,
        playedOkVisible: undefined,
        playedValueVisible: undefined,
        playerBackdropCss: undefined,
        progressPercentage: undefined,
        progressVisible: undefined,
        segmentToast: undefined,
        segmentToastVisible: undefined,
        starRating: undefined,
        starVisible: undefined,
        statsText: undefined,
        statsVisible: undefined,
        trickplayBgCss: undefined,
        trickplayChapterName: undefined,
        trickplayHeight: undefined,
        trickplayPosition: undefined,
        trickplayVisible: undefined,
        trickplayWidth: undefined,
        upNextCountdown: undefined,
        upNextSubtitle: undefined,
        upNextThumbCss: undefined,
        upNextTitle: undefined,
        upNextVisible: undefined,
        waitingActiveLayer: undefined,
        waitingBackdropCss: undefined,
        waitingClock: undefined,
        waitingDescription: undefined,
        waitingLabel: undefined,
        waitingLabelVisible: undefined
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
 * Resolve a required HTMLElement matching a concrete DOM constructor or throw.
 * @param doc - Target Document.
 * @param selector - CSS selector string.
 * @param ctor - Expected HTMLElement subclass constructor.
 * @returns Matched element instance.
 */
function requireTypedElement<T extends HTMLElement>(
    doc: Document,
    selector: string,
    ctor: abstract new (...args: never[]) => T
): T {
    const element = doc.querySelector(selector);

    if (!(element instanceof ctor)) {
        throw new ReferenceError(`Missing required DOM element: ${selector}`);
    }

    return element;
}

const SAFE_BLOB_URL_RE = /^blob:(?:https?:\/\/|null\/|nodedata:[0-9a-f-]+$)/i;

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

    const allowedProtocol =
        parsed.protocol === 'http:' ||
        parsed.protocol === 'https:' ||
        (allowBlob &&
            parsed.protocol === 'blob:' &&
            SAFE_BLOB_URL_RE.test(parsed.href));

    if (!allowedProtocol) {
        return '';
    }

    const escaped = parsed.href.replaceAll('\\', '\\\\').replaceAll('"', '\\"');

    return `url("${escaped}")`;
}

/**
 * Compare two readonly string lists for exact element-by-element equality.
 * @param previous - Previously rendered string list or undefined.
 * @param next - Incoming string list.
 * @returns True when both lists have the exact same length and items.
 */
function areStringListsEqual(
    previous: readonly string[] | undefined,
    next: readonly string[]
): boolean {
    if (previous?.length !== next.length) {
        return false;
    }

    for (let i = 0; i < previous.length; i += 1) {
        if (previous[i] !== next[i]) {
            return false;
        }
    }

    return true;
}

/**
 * Format multi-line playback telemetry diagnostics for the stats overlay.
 * @param stats - Active PlaybackStatsSummary.
 * @returns Multi-line formatted telemetry string.
 */
function formatStatsOverlay(stats: PlaybackStatsSummary): string {
    return [
        `Play Method: ${stats.playMethod}`,
        `Video: ${stats.videoCodec} • ${stats.hdrRange} • ${stats.resolution}`,
        `Audio: ${stats.audioCodec} • ${stats.container}`,
        `Bitrate: ${stats.bitrateMbps} (Live: ${stats.liveBitrateMbps})`,
        `TV Output: ${stats.tvOutput}`,
        `Frames: Dropped ${stats.droppedFrames} • Stalls ${stats.stalls}`,
        `Subtitle: ${stats.subtitle}`
    ].join('\n');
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
 * @param initialDisplaySupported - Initial video display capability flag (updated on CAF READY).
 * @returns Frozen DomRenderer handle.
 */
export function createDomRenderer(
    doc: Document,
    initialDisplaySupported: boolean
): DomRenderer {
    let displaySupported = initialDisplaySupported;

    if (!displaySupported) {
        doc.body.style.display = 'none';
    }

    const elements = {
        criticRating: requireElement(doc, '#critic-rating'),
        criticRatingValue: requireElement(doc, '#critic-rating-value'),
        detailImage: requireElement(doc, '.detailImage'),
        detailLogo: requireElement(doc, '.detailLogo'),
        displayName: requireElement(doc, '.displayName'),
        errorToast: requireElement(doc, '#error-toast'),
        genres: requireElement(doc, '.genres'),
        loadingBackdrop: requireElement(doc, '#loading-backdrop'),
        loadingSubtitle: requireElement(doc, '#loading-subtitle'),
        loadingTitle: requireElement(doc, '#loading-title'),
        mediaBadges: requireElement(doc, '#media-badges'),
        miscInfo: requireElement(doc, '#miscInfo'),
        musicAlbum: requireElement(doc, '#music-album'),
        musicArtist: requireElement(doc, '#music-artist'),
        musicBackdrop: requireElement(doc, '#music-backdrop'),
        musicBadge: requireElement(doc, '#music-badge'),
        musicCover: requireElement(doc, '#music-cover'),
        musicDuration: requireElement(doc, '#music-duration'),
        musicLyricActive: requireElement(doc, '#music-lyric-active'),
        musicLyricNext: requireElement(doc, '#music-lyric-next'),
        musicLyricPrev: requireElement(doc, '#music-lyric-prev'),
        musicPosition: requireElement(doc, '#music-position'),
        musicProgress: requireTypedElement(
            doc,
            '#music-progress',
            HTMLProgressElement
        ),
        musicTitle: requireElement(doc, '#music-title'),
        overview: requireElement(doc, '.overview'),
        playedOk: requireElement(doc, '#played-indicator-ok'),
        playedValue: requireElement(doc, '#played-indicator-value'),
        progressBar: requireTypedElement(
            doc,
            '.itemProgressBar',
            HTMLProgressElement
        ),
        progressContainer: requireElement(doc, '.detailImageProgressContainer'),
        segmentToast: requireElement(doc, '#segment-toast'),
        starRating: requireElement(doc, '#star-rating'),
        starRatingValue: requireElement(doc, '#star-rating-value'),
        statsOverlay: requireElement(doc, '#stats-overlay'),
        subtitleCanvas: requireTypedElement(
            doc,
            '#subtitle-canvas',
            HTMLCanvasElement
        ),
        trickplayPreview: requireElement(doc, '#trickplay-preview'),
        upNextCountdown: requireElement(doc, '#up-next-countdown'),
        upNextOverlay: requireElement(doc, '#up-next-overlay'),
        upNextSubtitle: requireElement(doc, '#up-next-subtitle'),
        upNextThumb: requireElement(doc, '#up-next-thumb'),
        upNextTitle: requireElement(doc, '#up-next-title'),
        videoPlayer: requireElement(doc, '#video-player'),
        waitingBackdrop: requireElement(doc, '#waiting-container-backdrop'),
        waitingBackdropAlt: requireElement(doc, '#waiting-backdrop-alt'),
        waitingClock: requireElement(doc, '#waiting-clock'),
        waitingDescription: requireElement(doc, '#waiting-description'),
        waitingLabel: requireElement(doc, '#waiting-label')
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
            element.style.backgroundImage = cssUrl;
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

    const clearWaitingBackdrops = (): void => {
        if (
            cache.waitingBackdropCss !== '' ||
            cache.waitingActiveLayer !== undefined
        ) {
            elements.waitingBackdrop.style.backgroundImage = '';
            elements.waitingBackdropAlt.style.backgroundImage = '';
            elements.waitingBackdrop.classList.remove('backdropActive');
            elements.waitingBackdropAlt.classList.remove('backdropActive');
            cache.waitingActiveLayer = undefined;
            cache.waitingBackdropCss = '';
        }
    };

    const renderWaitingBackdrop = (url: string | null): void => {
        const cssUrl = formatSafeCssUrl(url);

        if (!cssUrl) {
            clearWaitingBackdrops();

            return;
        }

        if (cache.waitingBackdropCss === cssUrl) {
            return;
        }

        const nextLayer: 0 | 1 = cache.waitingActiveLayer === 0 ? 1 : 0;
        const incoming =
            nextLayer === 0
                ? elements.waitingBackdrop
                : elements.waitingBackdropAlt;
        const outgoing =
            nextLayer === 0
                ? elements.waitingBackdropAlt
                : elements.waitingBackdrop;

        incoming.style.backgroundImage = cssUrl;
        incoming.classList.add('backdropActive');
        outgoing.classList.remove('backdropActive');
        outgoing.style.backgroundImage = '';
        cache.waitingActiveLayer = nextLayer;
        cache.waitingBackdropCss = cssUrl;
    };

    const renderDetailsBackdrop = (url: string | null): void => {
        const cssUrl = formatSafeCssUrl(url);

        if (!cssUrl) {
            clearWaitingBackdrops();

            return;
        }

        if (
            cache.waitingActiveLayer !== 0 ||
            cache.waitingBackdropCss !== cssUrl
        ) {
            elements.waitingBackdrop.style.backgroundImage = cssUrl;
            elements.waitingBackdropAlt.style.backgroundImage = '';
            elements.waitingBackdrop.classList.add('backdropActive');
            elements.waitingBackdropAlt.classList.remove('backdropActive');
            cache.waitingActiveLayer = 0;
            cache.waitingBackdropCss = cssUrl;
        }
    };

    const applyTrickplayStyle = (
        bgCss: string,
        position: string,
        width: string,
        height: string
    ): void => {
        if (cache.trickplayBgCss !== bgCss) {
            elements.trickplayPreview.style.backgroundImage = bgCss;
            cache.trickplayBgCss = bgCss;
        }

        if (cache.trickplayPosition !== position) {
            elements.trickplayPreview.style.backgroundPosition = position;
            cache.trickplayPosition = position;
        }

        if (cache.trickplayWidth !== width) {
            elements.trickplayPreview.style.width = width;
            cache.trickplayWidth = width;
        }

        if (cache.trickplayHeight !== height) {
            elements.trickplayPreview.style.height = height;
            cache.trickplayHeight = height;
        }
    };

    return Object.freeze({
        dispose: (): void => {
            doc.body.className = 'waiting';
            elements.waitingBackdrop.style.backgroundImage = '';
            elements.waitingBackdropAlt.style.backgroundImage = '';
            elements.waitingBackdrop.classList.remove('backdropActive');
            elements.waitingBackdropAlt.classList.remove('backdropActive');
            elements.waitingClock.textContent = '';
            elements.waitingLabel.textContent = '';
            setVisible(elements.waitingLabel, false);
            elements.waitingDescription.textContent = '';
            elements.loadingBackdrop.style.backgroundImage = '';
            elements.loadingTitle.textContent = '';
            elements.loadingSubtitle.textContent = '';
            elements.videoPlayer.style.removeProperty('--background-image');
            elements.musicBackdrop.style.backgroundImage = '';
            elements.musicCover.style.backgroundImage = '';
            elements.musicTitle.textContent = '';
            elements.musicArtist.textContent = '';
            elements.musicAlbum.textContent = '';
            elements.musicBadge.textContent = '';
            setVisible(elements.musicBadge, false);
            elements.musicPosition.textContent = '';
            elements.musicDuration.textContent = '';
            elements.musicProgress.value = 0;
            elements.musicLyricPrev.textContent = '';
            elements.musicLyricActive.textContent = '';
            elements.musicLyricNext.textContent = '';
            elements.detailImage.style.backgroundImage = '';
            elements.detailLogo.style.backgroundImage = '';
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
            elements.mediaBadges.replaceChildren();
            setVisible(elements.mediaBadges, false);
            elements.segmentToast.textContent = '';
            setVisible(elements.segmentToast, false);
            elements.errorToast.textContent = '';
            setVisible(elements.errorToast, false);
            elements.trickplayPreview.textContent = '';
            elements.trickplayPreview.style.backgroundImage = '';
            elements.trickplayPreview.style.backgroundPosition = '';
            elements.trickplayPreview.style.width = '';
            elements.trickplayPreview.style.height = '';
            setVisible(elements.trickplayPreview, false);
            elements.upNextThumb.style.backgroundImage = '';
            elements.upNextCountdown.textContent = '';
            elements.upNextTitle.textContent = '';
            elements.upNextSubtitle.textContent = '';
            setVisible(elements.upNextOverlay, false);
            elements.statsOverlay.textContent = '';
            setVisible(elements.statsOverlay, false);
            cache = createRenderCache();
        },
        getSubtitleCanvas: (): HTMLCanvasElement => elements.subtitleCanvas,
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
                renderWaitingBackdrop(viewModel.waiting.imageUrl);
                setText(
                    'waitingClock',
                    elements.waitingClock,
                    viewModel.ambientClock
                );
                setText(
                    'waitingLabel',
                    elements.waitingLabel,
                    viewModel.waiting.label
                );
                setVisibility(
                    'waitingLabelVisible',
                    elements.waitingLabel,
                    viewModel.waiting.label.length > 0
                );
                setText(
                    'waitingDescription',
                    elements.waitingDescription,
                    viewModel.waiting.title
                );
            } else if (viewModel.mode !== 'details' || !viewModel.details) {
                clearWaitingBackdrops();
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

            if (viewModel.music) {
                const { music } = viewModel;
                const clampedProgress = Number.isFinite(music.progressPercent)
                    ? Math.max(0, Math.min(100, music.progressPercent))
                    : 0;

                setBackground(
                    'musicBackdropCss',
                    elements.musicBackdrop,
                    music.artworkUrl
                );
                setBackground(
                    'musicCoverCss',
                    elements.musicCover,
                    music.artworkUrl
                );
                setText('musicTitle', elements.musicTitle, music.title);
                setText('musicArtist', elements.musicArtist, music.artist);
                setText('musicAlbum', elements.musicAlbum, music.album);
                setText('musicBadge', elements.musicBadge, music.audioBadge);
                setVisibility(
                    'musicBadgeVisible',
                    elements.musicBadge,
                    music.audioBadge.length > 0
                );
                setText(
                    'musicPosition',
                    elements.musicPosition,
                    music.positionLabel
                );
                setText(
                    'musicDuration',
                    elements.musicDuration,
                    music.durationLabel
                );

                if (cache.musicProgress !== clampedProgress) {
                    elements.musicProgress.value = clampedProgress;
                    cache.musicProgress = clampedProgress;
                }

                setText(
                    'musicLyricPrev',
                    elements.musicLyricPrev,
                    music.lyrics?.previous ?? ''
                );
                setText(
                    'musicLyricActive',
                    elements.musicLyricActive,
                    music.lyrics?.active ?? ''
                );
                setText(
                    'musicLyricNext',
                    elements.musicLyricNext,
                    music.lyrics?.next ?? ''
                );
            }

            if (viewModel.details) {
                const { details } = viewModel;

                if (viewModel.mode === 'details') {
                    renderDetailsBackdrop(details.backdropUrl);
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

            if (
                !areStringListsEqual(cache.mediaBadges, viewModel.mediaBadges)
            ) {
                elements.mediaBadges.replaceChildren();

                for (const badge of viewModel.mediaBadges) {
                    const pill = doc.createElement('span');

                    pill.className = 'mediaBadge';
                    pill.textContent = badge;
                    elements.mediaBadges.append(pill);
                }

                cache.mediaBadges = [...viewModel.mediaBadges];
                setVisibility(
                    'mediaBadgesVisible',
                    elements.mediaBadges,
                    viewModel.mediaBadges.length > 0
                );
            }

            const segmentToastText = viewModel.segmentToast ?? '';

            setText('segmentToast', elements.segmentToast, segmentToastText);
            setVisibility(
                'segmentToastVisible',
                elements.segmentToast,
                segmentToastText.length > 0
            );

            const errorToastText = viewModel.errorBanner ?? '';

            setText('errorToast', elements.errorToast, errorToastText);
            setVisibility(
                'errorToastVisible',
                elements.errorToast,
                errorToastText.length > 0
            );

            const { trickplay } = viewModel;
            const trickplayCss = trickplay
                ? formatSafeCssUrl(trickplay.url, true)
                : '';

            if (trickplay && trickplayCss) {
                applyTrickplayStyle(
                    trickplayCss,
                    `${-trickplay.offsetX}px ${-trickplay.offsetY}px`,
                    `${trickplay.width}px`,
                    `${trickplay.height}px`
                );
                setText(
                    'trickplayChapterName',
                    elements.trickplayPreview,
                    viewModel.trickplayChapterName ?? ''
                );
                setVisibility(
                    'trickplayVisible',
                    elements.trickplayPreview,
                    true
                );
            } else {
                applyTrickplayStyle('', '', '', '');
                setText('trickplayChapterName', elements.trickplayPreview, '');
                setVisibility(
                    'trickplayVisible',
                    elements.trickplayPreview,
                    false
                );
            }

            if (viewModel.upNext) {
                const { upNext } = viewModel;

                setBackground(
                    'upNextThumbCss',
                    elements.upNextThumb,
                    upNext.artworkUrl
                );
                setText(
                    'upNextCountdown',
                    elements.upNextCountdown,
                    t('upNextIn', viewModel.locale, {
                        seconds: upNext.countdownSec
                    })
                );
                setText('upNextTitle', elements.upNextTitle, upNext.title);
                setText(
                    'upNextSubtitle',
                    elements.upNextSubtitle,
                    upNext.subtitle
                );
                setVisibility('upNextVisible', elements.upNextOverlay, true);
            } else {
                setBackground('upNextThumbCss', elements.upNextThumb, null);
                setText('upNextCountdown', elements.upNextCountdown, '');
                setText('upNextTitle', elements.upNextTitle, '');
                setText('upNextSubtitle', elements.upNextSubtitle, '');
                setVisibility('upNextVisible', elements.upNextOverlay, false);
            }

            if (viewModel.stats) {
                setText(
                    'statsText',
                    elements.statsOverlay,
                    formatStatsOverlay(viewModel.stats)
                );
                setVisibility('statsVisible', elements.statsOverlay, true);
            } else {
                setText('statsText', elements.statsOverlay, '');
                setVisibility('statsVisible', elements.statsOverlay, false);
            }
        },
        setDisplaySupported: (supported: boolean): void => {
            displaySupported = supported;
            doc.body.style.display = supported ? '' : 'none';
        }
    });
}
