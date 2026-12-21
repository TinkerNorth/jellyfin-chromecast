import type { CastDeviceUiCapabilities } from '../domain/capabilities';
import type { ReceiverViewModel } from '../domain/state';
import { renderAudiobook } from './renderer/audiobookView';
import {
    DETAILS_BACKDROP_CLEAR_DELAY_MS,
    MUSIC_BACKDROP_CLEAR_DELAY_MS,
    MUSIC_COVER_CLEAR_DELAY_MS,
    PHOTO_LAYER_CLEAR_DELAY_MS,
    WAITING_BACKDROP_CLEAR_DELAY_MS
} from './renderer/constants';
import { disposeRendererContext } from './renderer/dispose';
import { createRenderCache, setVisibleWithCache } from './renderer/domHelpers';
import { resolveRendererElements } from './renderer/elements';
import {
    createBackgroundFader,
    createImageFader,
    createManagedLogoImage,
    createManagedPosterImage,
    formatSafeCssUrl,
    preloadImageWithAbort,
    sanitizeImageUrl
} from './renderer/imageHelpers';
import {
    renderBodyState,
    renderBootStage,
    renderLoading
} from './renderer/loadingView';
import { renderMusic } from './renderer/musicView';
import {
    renderGlobalTopOverlays,
    renderLiveTvBar,
    renderMediaBadgesAndUpNext,
    renderRebufferCapsule
} from './renderer/overlaysView';
import {
    renderPauseHud,
    renderTrickplayPreview
} from './renderer/pauseHudView';
import { renderPhoto } from './renderer/photoView';
import {
    renderErrorUi,
    renderStatsOverlay,
    renderSyncPlayLobby
} from './renderer/secondaryScreensView';
import type {
    DomRenderer,
    RenderCache,
    RendererContext,
    RendererElements,
    RendererFaders,
    RendererImages
} from './renderer/types';
import { renderDetails, renderWaiting } from './renderer/waitingView';

export type { DomRenderer };
export { formatSafeCssUrl, sanitizeImageUrl };

/**
 * Create the dual-layer crossfade controllers bound to resolved backdrop and artwork nodes.
 * @param elements - Resolved RendererElements.
 * @returns RendererFaders bundle.
 */
function createRendererFaders(elements: RendererElements): RendererFaders {
    return {
        detailsBackdrop: createBackgroundFader(
            [elements.detailsBackdropA, elements.detailsBackdropB],
            'backdropActive',
            DETAILS_BACKDROP_CLEAR_DELAY_MS
        ),
        musicBackdrop: createBackgroundFader(
            [elements.musicBackdrop, elements.musicBackdropAlt],
            'backdropActive',
            MUSIC_BACKDROP_CLEAR_DELAY_MS
        ),
        musicCover: createBackgroundFader(
            [elements.musicCover, elements.musicCoverAlt],
            'backdropActive',
            MUSIC_COVER_CLEAR_DELAY_MS
        ),
        photoBg: createBackgroundFader(
            [elements.photoBgA, elements.photoBgB],
            'photoActive',
            PHOTO_LAYER_CLEAR_DELAY_MS
        ),
        photoFg: createImageFader(
            [elements.photoFgA, elements.photoFgB],
            'photoActive',
            PHOTO_LAYER_CLEAR_DELAY_MS
        ),
        waitingBackdrop: createBackgroundFader(
            [elements.waitingBackdrop, elements.waitingBackdropAlt],
            'backdropActive',
            WAITING_BACKDROP_CLEAR_DELAY_MS
        )
    };
}

/**
 * Create managed logo and poster controllers bound directly to elements and cache (zero TDZ capture).
 * @param elements - Resolved RendererElements.
 * @param cache - Active RenderCache.
 * @returns RendererImages bundle.
 */
function createRendererImages(
    elements: RendererElements,
    cache: RenderCache
): RendererImages {
    return {
        liveTvLogo: createManagedLogoImage(elements.liveTvLogo, (): void => {
            setVisibleWithCache(
                cache,
                'liveTvLogoVisible',
                elements.liveTvLogo,
                false
            );
            setVisibleWithCache(
                cache,
                'liveTvLogoWrapVisible',
                elements.liveTvLogoWrap,
                false
            );
        }),
        loadingClearLogo: createManagedLogoImage(
            elements.loadingClearLogo,
            (): void => {
                setVisibleWithCache(
                    cache,
                    'loadingClearLogoVisible',
                    elements.loadingClearLogo,
                    false
                );
                setVisibleWithCache(
                    cache,
                    'loadingTitleVisible',
                    elements.loadingTitle,
                    true
                );
            }
        ),
        loadingPoster: createManagedPosterImage(
            elements.loadingPosterCard,
            elements.loadingPosterImg
        ),
        pauseLogo: createManagedLogoImage(elements.pauseLogo, (): void => {
            setVisibleWithCache(
                cache,
                'pauseLogoVisible',
                elements.pauseLogo,
                false
            );
        })
    };
}

/**
 * Stateful DOM projection engine implementing the receiver's view-model-to-DOM contract.
 */
class ReceiverDomRenderer implements DomRenderer {
    private readonly ctx: RendererContext;
    private displaySupported: boolean;

    /**
     * Bind the renderer to a Document and initial video display capability state.
     * @param doc - Target browser or test Document.
     * @param initialDisplaySupported - Initial video display capability flag.
     */
    public constructor(doc: Document, initialDisplaySupported: boolean) {
        this.displaySupported = initialDisplaySupported;

        if (!this.displaySupported) {
            doc.body.style.display = 'none';
        }

        const cache = createRenderCache();
        const elements = resolveRendererElements(doc);
        const faders = createRendererFaders(elements);
        const images = createRendererImages(elements, cache);

        this.ctx = {
            cache,
            doc,
            elements,
            faders,
            images
        };
    }

    /**
     * Cancel timers, detach image listeners, clear diff cache, and reset DOM state.
     * @param preserveShutdownCurtain - When true, leave the shutdown curtain intact.
     */
    public readonly dispose = (preserveShutdownCurtain = false): void => {
        disposeRendererContext(this.ctx, preserveShutdownCurtain);
    };

    /**
     * Return the `#subtitle-canvas` element for client-side subtitle rendering.
     * @returns Bound HTMLCanvasElement.
     */
    public readonly getSubtitleCanvas = (): HTMLCanvasElement =>
        this.ctx.elements.subtitleCanvas;

    /**
     * Preload and off-thread decode a sanitized image URL when video display is supported.
     * @param url - Raw image URL or null.
     * @param signal - Optional AbortSignal.
     * @returns Promise resolving to sanitized URL or null.
     */
    public readonly preloadImage = (
        url: string | null,
        signal?: AbortSignal
    ): Promise<string | null> => {
        if (!this.displaySupported) {
            return Promise.resolve(null);
        }

        return preloadImageWithAbort(this.ctx.doc, url, signal);
    };

    /**
     * Project a complete ReceiverViewModel snapshot onto the receiver DOM with zero-thrash diffing.
     * @param viewModel - Next immutable ReceiverViewModel.
     */
    public readonly render = (viewModel: ReceiverViewModel): void => {
        if (!this.displaySupported) {
            return;
        }

        const waitingBackdropCss = viewModel.showAmbientFanart
            ? formatSafeCssUrl(viewModel.waiting.imageUrl)
            : '';
        const isBrandedIdle =
            viewModel.mode === 'waiting' && waitingBackdropCss.length === 0;
        const trickplayCss =
            viewModel.trickplay !== null
                ? formatSafeCssUrl(viewModel.trickplay.url, true)
                : '';
        const segmentToastText = viewModel.segmentToast ?? '';
        const hudBottomActive =
            viewModel.mode === 'playback' &&
            (viewModel.pauseHud !== null ||
                viewModel.liveTv !== null ||
                trickplayCss.length > 0 ||
                segmentToastText.length > 0 ||
                viewModel.upNext !== null);

        renderBodyState(this.ctx, viewModel, isBrandedIdle, hudBottomActive);
        renderBootStage(this.ctx, viewModel, isBrandedIdle);
        renderWaiting(this.ctx, viewModel, waitingBackdropCss, isBrandedIdle);
        renderLoading(this.ctx, viewModel);
        renderDetails(this.ctx, viewModel);
        renderMusic(this.ctx, viewModel);
        renderAudiobook(this.ctx, viewModel);
        renderPhoto(this.ctx, viewModel);
        renderSyncPlayLobby(this.ctx, viewModel);
        renderErrorUi(this.ctx, viewModel);
        renderPauseHud(this.ctx, viewModel);
        renderLiveTvBar(this.ctx, viewModel);
        renderRebufferCapsule(this.ctx, viewModel);
        renderGlobalTopOverlays(this.ctx, viewModel, isBrandedIdle);
        renderMediaBadgesAndUpNext(this.ctx, viewModel, segmentToastText);
        renderTrickplayPreview(this.ctx, viewModel, trickplayCss);
        renderStatsOverlay(this.ctx, viewModel);
    };

    /**
     * Toggle Cast device form-factor body capability classes (`is-lite`, `is-touch`, `is-dpad`).
     * @param caps - Resolved CastDeviceUiCapabilities.
     */
    public readonly setDeviceUiCapabilities = (
        caps: CastDeviceUiCapabilities
    ): void => {
        const { classList } = this.ctx.doc.body;

        classList.toggle('is-lite', caps.castLiteOnly);
        classList.toggle('is-touch', caps.touchInputSupported);
        classList.toggle('is-dpad', caps.dpadInputSupported);
    };

    /**
     * Enable or disable DOM rendering when switching between TV display and audio-only headless mode.
     * @param supported - True when display output is available.
     */
    public readonly setDisplaySupported = (supported: boolean): void => {
        this.displaySupported = supported;
        this.ctx.doc.body.style.display = supported ? '' : 'none';
    };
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
    const renderer = new ReceiverDomRenderer(doc, initialDisplaySupported);

    return Object.freeze({
        dispose: renderer.dispose,
        getSubtitleCanvas: renderer.getSubtitleCanvas,
        preloadImage: renderer.preloadImage,
        render: renderer.render,
        setDeviceUiCapabilities: renderer.setDeviceUiCapabilities,
        setDisplaySupported: renderer.setDisplaySupported
    });
}
