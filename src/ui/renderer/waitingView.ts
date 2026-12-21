import type { CriticVerdict } from '../../domain/formatting';
import { t } from '../../domain/i18n';
import type {
    BrowseShelfItem,
    DetailsViewModel,
    ReceiverViewModel
} from '../../domain/state';
import {
    ASPECT_CLASSES,
    ASPECT_CLASS_MAP,
    EMPTY_STRING_LIST
} from './constants';
import {
    areStringListsEqual,
    clampPercent,
    setBackground,
    setClassFlag,
    setExclusive,
    setProgressValue,
    setText,
    setVisible
} from './domHelpers';
import { formatSafeCssUrl, sanitizeImageUrl } from './imageHelpers';
import type { RendererContext } from './types';

/**
 * Build a single Continue Watching browse shelf card button element safely without HTML parsing.
 * @param doc - Target Document.
 * @param entry - BrowseShelfItem descriptor.
 * @returns Configured `<button>` card element.
 */
function createBrowseCardElement(
    doc: Document,
    entry: BrowseShelfItem
): HTMLButtonElement {
    const card = doc.createElement('button');
    const media = doc.createElement('span');
    const meta = doc.createElement('span');
    const titleEl = doc.createElement('span');
    const safeImgUrl = sanitizeImageUrl(entry.imageUrl);

    card.type = 'button';
    card.className = 'browseCard';
    card.setAttribute('data-browse-item-id', entry.id);

    media.className = 'browseCardMedia';

    if (safeImgUrl.length > 0) {
        const img = doc.createElement('img');

        img.className = 'browseCardPoster';
        img.alt = entry.title;
        img.src = safeImgUrl;
        media.append(img);
    }

    if (entry.progressPct !== null && entry.progressPct > 0) {
        const track = doc.createElement('span');
        const fill = doc.createElement('span');

        track.className = 'browseCardProgressTrack';
        fill.className = 'browseCardProgressFill';
        fill.style.width = `${clampPercent(entry.progressPct)}%`;
        track.append(fill);
        media.append(track);
    }

    meta.className = 'browseCardMeta';
    titleEl.className = 'browseCardTitle';
    titleEl.textContent = entry.title;
    meta.append(titleEl);

    if (entry.subtitle.length > 0) {
        const subtitleEl = doc.createElement('span');

        subtitleEl.className = 'browseCardSubtitle';
        subtitleEl.textContent = entry.subtitle;
        meta.append(subtitleEl);
    }

    card.append(media, meta);

    return card;
}

/**
 * Project the Continue Watching horizontal poster shelf in waiting mode using safe DOM nodes.
 * @param ctx - RendererContext.
 * @param viewModel - Active ReceiverViewModel.
 */
function renderBrowseShelf(
    ctx: RendererContext,
    viewModel: ReceiverViewModel
): void {
    const items: readonly BrowseShelfItem[] =
        viewModel.mode === 'waiting' ? viewModel.browseShelf : [];
    const hasItems = items.length > 0;

    setClassFlag(
        ctx,
        'bodyHasBrowseShelf',
        ctx.doc.body,
        'has-browse-shelf',
        hasItems
    );
    setText(
        ctx,
        'browseShelfHeading',
        ctx.elements.browseShelfHeading,
        t('continueWatchingShelf', viewModel.locale)
    );

    const signature = hasItems
        ? items.map(
              (entry) =>
                  `${entry.id}\0${sanitizeImageUrl(entry.imageUrl)}\0${entry.progressPct ?? ''}\0${entry.title}\0${entry.subtitle}`
          )
        : EMPTY_STRING_LIST;

    if (!areStringListsEqual(ctx.cache.lists.get('browseShelf'), signature)) {
        ctx.elements.browseShelfItems.replaceChildren();

        for (const entry of items) {
            ctx.elements.browseShelfItems.append(
                createBrowseCardElement(ctx.doc, entry)
            );
        }

        ctx.cache.lists.set('browseShelf', signature);
    }

    setVisible(ctx, 'browseShelfVisible', ctx.elements.browseShelf, hasItems);
}

/**
 * Project shared ambient clock/date, ambient waiting container/backdrops, OLED orbit state, and browse shelf.
 * Hides `#waiting-container` during branded idle and non-waiting modes, and disables `#waiting-meta`'s
 * `.oled-orbit` animation when hidden or in ambient minimal mode.
 * @param ctx - RendererContext.
 * @param viewModel - Active ReceiverViewModel.
 * @param waitingBackdropCss - Sanitized CSS backdrop url for waiting mode.
 * @param isBrandedIdle - True when waiting mode displays the branded idle canvas.
 */
export function renderWaiting(
    ctx: RendererContext,
    viewModel: ReceiverViewModel,
    waitingBackdropCss: string,
    isBrandedIdle: boolean
): void {
    setText(
        ctx,
        'waitingClock',
        ctx.elements.waitingClock,
        viewModel.ambientClock
    );

    const isClockMode =
        viewModel.mode === 'waiting' ||
        viewModel.mode === 'music' ||
        viewModel.mode === 'audiobook';
    const ambientDateText =
        isClockMode && viewModel.ambientClock.length > 0
            ? (viewModel.ambientDate ?? '')
            : '';

    setText(ctx, 'waitingDate', ctx.elements.waitingDate, ambientDateText);
    setVisible(
        ctx,
        'waitingDateVisible',
        ctx.elements.waitingDate,
        ambientDateText.length > 0
    );

    const showWaitingContainer = viewModel.mode === 'waiting' && !isBrandedIdle;

    setVisible(
        ctx,
        'waitingContainerVisible',
        ctx.elements.waitingContainer,
        showWaitingContainer
    );
    setClassFlag(
        ctx,
        'waitingMetaOrbit',
        ctx.elements.waitingMeta,
        'oled-orbit',
        showWaitingContainer && !viewModel.ambientMinimalMode
    );

    if (viewModel.mode === 'waiting') {
        ctx.faders.waitingBackdrop.setValue(waitingBackdropCss);
        setText(
            ctx,
            'waitingLabel',
            ctx.elements.waitingLabel,
            viewModel.waiting.label
        );
        setVisible(
            ctx,
            'waitingLabelVisible',
            ctx.elements.waitingLabel,
            viewModel.waiting.label.length > 0
        );
        setText(
            ctx,
            'waitingDescription',
            ctx.elements.waitingDescription,
            viewModel.waiting.title
        );
    } else {
        ctx.faders.waitingBackdrop.clear();
    }

    renderBrowseShelf(ctx, viewModel);
}

/**
 * Project community star rating and Rotten Tomatoes critic verdict indicators on the Details screen.
 * @param ctx - RendererContext.
 * @param details - Active DetailsViewModel.
 */
function renderDetailsRatings(
    ctx: RendererContext,
    details: DetailsViewModel
): void {
    const hasCommunityRating = details.communityRating !== null;

    if (details.communityRating !== null) {
        setText(
            ctx,
            'starRating',
            ctx.elements.starRatingValue,
            details.communityRating
        );
    }

    setVisible(
        ctx,
        'starRatingVisible',
        ctx.elements.starRating,
        hasCommunityRating
    );
    setVisible(
        ctx,
        'starRatingValueVisible',
        ctx.elements.starRatingValue,
        hasCommunityRating
    );

    let criticVerdict: CriticVerdict = null;

    if (details.criticVerdict !== null && details.criticRating !== null) {
        criticVerdict = details.criticVerdict;
        setText(
            ctx,
            'criticRating',
            ctx.elements.criticRatingValue,
            details.criticRating
        );
    }

    const hasCriticRating = criticVerdict !== null;

    setClassFlag(
        ctx,
        'criticFresh',
        ctx.elements.criticRating,
        'fresh',
        criticVerdict === 'fresh'
    );
    setClassFlag(
        ctx,
        'criticRotten',
        ctx.elements.criticRating,
        'rotten',
        criticVerdict === 'rotten'
    );
    setVisible(
        ctx,
        'criticRatingVisible',
        ctx.elements.criticRating,
        hasCriticRating
    );
    setVisible(
        ctx,
        'criticRatingValueVisible',
        ctx.elements.criticRatingValue,
        hasCriticRating
    );
}

/**
 * Project played checkmark, unplayed count badge, and progress bar on the Details screen poster.
 * @param ctx - RendererContext.
 * @param details - Active DetailsViewModel.
 */
function renderDetailsPlayedAndProgress(
    ctx: RendererContext,
    details: DetailsViewModel
): void {
    switch (details.playedIndicator.kind) {
        case 'played':
            setVisible(ctx, 'playedOkVisible', ctx.elements.playedOk, true);
            setVisible(
                ctx,
                'playedValueVisible',
                ctx.elements.playedValue,
                false
            );
            break;
        case 'count':
            setText(
                ctx,
                'playedCountText',
                ctx.elements.playedValue,
                details.playedIndicator.count.toString()
            );
            setVisible(ctx, 'playedOkVisible', ctx.elements.playedOk, false);
            setVisible(
                ctx,
                'playedValueVisible',
                ctx.elements.playedValue,
                true
            );
            break;
        case 'hidden':
            setVisible(ctx, 'playedOkVisible', ctx.elements.playedOk, false);
            setVisible(
                ctx,
                'playedValueVisible',
                ctx.elements.playedValue,
                false
            );
            break;
    }

    setVisible(
        ctx,
        'progressVisible',
        ctx.elements.progressContainer,
        details.progressBar.visible
    );
    setProgressValue(
        ctx,
        'detailProgress',
        ctx.elements.progressBar,
        details.progressBar.percentage
    );
}

/**
 * Project the Details screen (dual-layer backdrop, skeleton/refresh states, poster card, ratings, metadata).
 * @param ctx - RendererContext.
 * @param viewModel - Active ReceiverViewModel.
 */
export function renderDetails(
    ctx: RendererContext,
    viewModel: ReceiverViewModel
): void {
    const { details } = viewModel;
    const isSkeleton = viewModel.detailsLoading && details === null;
    const isRefreshing =
        details !== null &&
        (viewModel.detailsLoading || details.isLoading === true);

    setClassFlag(
        ctx,
        'detailsSkeletonMode',
        ctx.elements.detailContent,
        'is-skeleton',
        isSkeleton
    );
    setClassFlag(
        ctx,
        'detailsRefreshingMode',
        ctx.elements.detailContent,
        'is-refreshing',
        isRefreshing
    );
    setVisible(
        ctx,
        'detailsSkeletonVisible',
        ctx.elements.detailsSkeleton,
        isSkeleton
    );
    setText(
        ctx,
        'detailsSkeletonLabel',
        ctx.elements.detailsSkeletonLabel,
        t('loadingDetails', viewModel.locale)
    );

    if (viewModel.mode === 'details' && details !== null) {
        ctx.faders.detailsBackdrop.setValue(
            formatSafeCssUrl(details.backdropUrl)
        );
    } else {
        ctx.faders.detailsBackdrop.clear();
        setBackground(ctx, 'detailPosterCss', ctx.elements.detailImage, null);
        setBackground(ctx, 'detailLogoCss', ctx.elements.detailLogo, null);
        setVisible(ctx, 'detailLogoVisible', ctx.elements.detailLogo, false);
    }

    if (details === null) {
        return;
    }

    setExclusive(
        ctx,
        'detailAspect',
        ctx.elements.detailImage,
        ASPECT_CLASSES,
        ASPECT_CLASS_MAP[details.aspect]
    );

    if (viewModel.mode === 'details') {
        setBackground(
            ctx,
            'detailPosterCss',
            ctx.elements.detailImage,
            details.posterUrl
        );

        const logoCss = setBackground(
            ctx,
            'detailLogoCss',
            ctx.elements.detailLogo,
            details.logoUrl
        );

        setVisible(
            ctx,
            'detailLogoVisible',
            ctx.elements.detailLogo,
            logoCss.length > 0
        );
    }

    setText(ctx, 'displayName', ctx.elements.displayName, details.title);
    setText(ctx, 'miscInfo', ctx.elements.miscInfo, details.miscInfo);
    setText(ctx, 'genres', ctx.elements.genres, details.genres);
    setText(ctx, 'detailTagline', ctx.elements.detailTagline, details.tagline);
    setVisible(
        ctx,
        'detailTaglineVisible',
        ctx.elements.detailTagline,
        details.tagline.length > 0
    );
    setText(ctx, 'overview', ctx.elements.overview, details.overview);
    renderDetailsRatings(ctx, details);
    renderDetailsPlayedAndProgress(ctx, details);
}
