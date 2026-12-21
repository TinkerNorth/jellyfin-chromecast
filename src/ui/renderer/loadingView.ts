import { t, type SupportedLocale } from '../../domain/i18n';
import type { LoadingViewModel, ReceiverViewModel } from '../../domain/state';
import {
    ASPECT_CLASSES,
    ASPECT_CLASS_MAP,
    BODY_MODE_CLASSES
} from './constants';
import {
    applyCustomAccentHex,
    areStringListsEqual,
    isAccentBadge,
    setBackground,
    setClassFlag,
    setExclusive,
    setText,
    setVisible
} from './domHelpers';
import type { RendererContext } from './types';

/**
 * Project body mode, loader style, theme, UI scale, and modifier classes without clobbering device capability classes.
 * @param ctx - RendererContext.
 * @param viewModel - Active ReceiverViewModel.
 * @param isBrandedIdle - True when waiting mode displays the branded idle canvas.
 * @param hudBottomActive - True when any bottom playback HUD is active to lift subtitles.
 */
export function renderBodyState(
    ctx: RendererContext,
    viewModel: ReceiverViewModel,
    isBrandedIdle: boolean,
    hudBottomActive: boolean
): void {
    const { body } = ctx.doc;

    setExclusive(ctx, 'bodyMode', body, BODY_MODE_CLASSES, viewModel.mode);

    if (ctx.cache.strings.get('loaderStyle') !== viewModel.loaderStyle) {
        body.dataset['loader'] = viewModel.loaderStyle;
        ctx.cache.strings.set('loaderStyle', viewModel.loaderStyle);
    }

    if (ctx.cache.strings.get('tvTheme') !== viewModel.tvTheme) {
        body.dataset['theme'] = viewModel.tvTheme;
        ctx.cache.strings.set('tvTheme', viewModel.tvTheme);
    }

    if (ctx.cache.strings.get('uiScale') !== viewModel.uiScale) {
        body.dataset['scale'] = viewModel.uiScale;
        ctx.cache.strings.set('uiScale', viewModel.uiScale);
    }

    applyCustomAccentHex(ctx, viewModel.customAccentHex);

    setClassFlag(
        ctx,
        'bodyAmbientMinimal',
        body,
        'is-ambient-minimal',
        viewModel.ambientMinimalMode
    );
    setClassFlag(
        ctx,
        'bodyBrandedIdle',
        body,
        'is-branded-idle',
        isBrandedIdle
    );
    setClassFlag(
        ctx,
        'bodyPaused',
        body,
        'is-paused',
        viewModel.mode === 'playback' && viewModel.pauseHud !== null
    );
    setClassFlag(
        ctx,
        'bodyDimmed',
        body,
        'is-dimmed',
        viewModel.mode === 'playback' && viewModel.pauseHud?.isDimmed === true
    );
    setClassFlag(
        ctx,
        'bodyPhotoCaption',
        body,
        'is-photo-caption',
        viewModel.mode === 'photo' && viewModel.photo?.captionVisible === true
    );
    setClassFlag(
        ctx,
        'bodyHudBottomActive',
        body,
        'hud-bottom-active',
        hudBottomActive
    );
    setClassFlag(
        ctx,
        'bodyHasClientSubtitle',
        body,
        'has-client-subtitle',
        viewModel.hasClientSubtitle
    );
    setClassFlag(
        ctx,
        'bodyShuttingDown',
        body,
        'is-shutting-down',
        viewModel.isShuttingDown
    );
}

/**
 * Project Stage 1-3 boot stage visibility, status text, and branded-idle ready label.
 * Hides `#boot-stage` during ambient fanart waiting and all non-boot modes so hidden auras never composite.
 * @param ctx - RendererContext.
 * @param viewModel - Active ReceiverViewModel.
 * @param isBrandedIdle - True when waiting mode displays the branded idle canvas.
 */
export function renderBootStage(
    ctx: RendererContext,
    viewModel: ReceiverViewModel,
    isBrandedIdle: boolean
): void {
    const showBootStage = viewModel.mode === 'boot' || isBrandedIdle;

    setVisible(ctx, 'bootStageVisible', ctx.elements.bootStage, showBootStage);

    if (viewModel.boot !== null) {
        setText(
            ctx,
            'bootStatus',
            ctx.elements.bootStatus,
            viewModel.boot.statusLabel
        );
    }

    setText(
        ctx,
        'waitingReadyText',
        ctx.elements.waitingReadyText,
        t('readyToCast', viewModel.locale)
    );
}

/**
 * Release Stage 4 backdrop, poster, and ClearLogo textures so no high-res images stay resident during playback.
 * @param ctx - RendererContext.
 */
function clearLoadingStageAssets(ctx: RendererContext): void {
    setBackground(
        ctx,
        'loadingBackdropCss',
        ctx.elements.loadingBackdrop,
        null
    );
    setClassFlag(
        ctx,
        'loadingBackdropPending',
        ctx.elements.loadingBackdrop,
        'is-pending',
        true
    );
    ctx.images.loadingPoster.setSource(null, '');
    ctx.images.loadingClearLogo.setSource(null, '');
    setVisible(
        ctx,
        'loadingClearLogoVisible',
        ctx.elements.loadingClearLogo,
        false
    );
    setText(
        ctx,
        'loadingTranscodeReason',
        ctx.elements.loadingTranscodeReason,
        ''
    );
    setVisible(
        ctx,
        'loadingTranscodeReasonVisible',
        ctx.elements.loadingTranscodeReason,
        false
    );
}

/**
 * Build class/text tuples for Stage 4 loading badge pills.
 * @param loading - Active LoadingViewModel.
 * @param locale - Active SupportedLocale.
 * @returns Ordered list of `[className, label]` tuples.
 */
function buildLoadingBadgePills(
    loading: LoadingViewModel,
    locale: SupportedLocale
): readonly (readonly [string, string])[] {
    const pills: (readonly [string, string])[] = [];

    if (loading.isLiveTv) {
        pills.push(['loadingBadgePill is-live', t('liveBadge', locale)]);
    }

    if (loading.isCinemaIntro) {
        pills.push(['loadingBadgePill is-intro', loading.mediaNoun]);
    }

    for (const badge of loading.badges) {
        pills.push([
            isAccentBadge(badge)
                ? 'loadingBadgePill is-accent'
                : 'loadingBadgePill',
            badge
        ]);
    }

    return pills;
}

/**
 * Diff and render Stage 4 loading badge pills into `#loading-badges`.
 * @param ctx - RendererContext.
 * @param loading - Active LoadingViewModel.
 * @param locale - Active SupportedLocale.
 */
function renderLoadingBadges(
    ctx: RendererContext,
    loading: LoadingViewModel,
    locale: SupportedLocale
): void {
    const pills = buildLoadingBadgePills(loading, locale);
    const pillSignature = pills.map(([cls, text]) => `${cls}\0${text}`);

    if (
        !areStringListsEqual(
            ctx.cache.lists.get('loadingBadges'),
            pillSignature
        )
    ) {
        ctx.elements.loadingBadges.replaceChildren();

        for (const [cls, text] of pills) {
            const pill = ctx.doc.createElement('span');

            pill.className = cls;
            pill.textContent = text;
            ctx.elements.loadingBadges.append(pill);
        }

        ctx.cache.lists.set('loadingBadges', pillSignature);
    }

    setVisible(
        ctx,
        'loadingBadgesVisible',
        ctx.elements.loadingBadges,
        pills.length > 0
    );
}

/**
 * Project Stage 4 loading status text, recovery notice, and transcode reason chip.
 * @param ctx - RendererContext.
 * @param loading - Active LoadingViewModel.
 */
function renderLoadingStatusAndNotes(
    ctx: RendererContext,
    loading: LoadingViewModel
): void {
    setText(
        ctx,
        'loadingStatusLabel',
        ctx.elements.loadingStatusLabel,
        loading.statusLabel
    );

    const recoveryNote = loading.recoveryReason ?? '';

    setText(
        ctx,
        'loadingRecoveryNote',
        ctx.elements.loadingRecoveryNote,
        recoveryNote
    );
    setVisible(
        ctx,
        'loadingRecoveryNoteVisible',
        ctx.elements.loadingRecoveryNote,
        recoveryNote.length > 0
    );

    const transcodeReason = loading.transcodeReasonLabel ?? '';

    setText(
        ctx,
        'loadingTranscodeReason',
        ctx.elements.loadingTranscodeReason,
        transcodeReason
    );
    setVisible(
        ctx,
        'loadingTranscodeReasonVisible',
        ctx.elements.loadingTranscodeReason,
        transcodeReason.length > 0
    );
}

/**
 * Project the Stage 4 loading overlay (backdrop, aspect-adaptive poster card, badges, clearlogo, status).
 * Immediately clears backdrop, poster, ClearLogo, and transcode reason assets on unmount so zero stale
 * textures persist during playback or idle modes.
 * @param ctx - RendererContext.
 * @param viewModel - Active ReceiverViewModel.
 */
export function renderLoading(
    ctx: RendererContext,
    viewModel: ReceiverViewModel
): void {
    const { loading } = viewModel;

    if (loading === null) {
        clearLoadingStageAssets(ctx);

        return;
    }

    const backdropCss = setBackground(
        ctx,
        'loadingBackdropCss',
        ctx.elements.loadingBackdrop,
        loading.backdropUrl
    );

    setClassFlag(
        ctx,
        'loadingBackdropPending',
        ctx.elements.loadingBackdrop,
        'is-pending',
        backdropCss.length === 0
    );
    setExclusive(
        ctx,
        'loadingAspect',
        ctx.elements.loadingPosterCard,
        ASPECT_CLASSES,
        ASPECT_CLASS_MAP[loading.aspect]
    );
    setText(
        ctx,
        'loadingMediaNoun',
        ctx.elements.loadingMediaNoun,
        loading.mediaNoun
    );
    ctx.images.loadingPoster.setSource(loading.posterUrl, loading.title);
    renderLoadingBadges(ctx, loading, viewModel.locale);

    const hasLogo = ctx.images.loadingClearLogo.setSource(
        loading.logoUrl,
        loading.title
    );

    setVisible(
        ctx,
        'loadingClearLogoVisible',
        ctx.elements.loadingClearLogo,
        hasLogo
    );
    setText(ctx, 'loadingTitle', ctx.elements.loadingTitle, loading.title);
    setVisible(
        ctx,
        'loadingTitleVisible',
        ctx.elements.loadingTitle,
        !hasLogo || (loading.aspect === 'wide' && loading.title.length > 0)
    );
    setText(
        ctx,
        'loadingSubtitle',
        ctx.elements.loadingSubtitle,
        loading.subtitle
    );
    setText(
        ctx,
        'loadingTagline',
        ctx.elements.loadingTagline,
        loading.tagline
    );
    setVisible(
        ctx,
        'loadingTaglineVisible',
        ctx.elements.loadingTagline,
        loading.tagline.length > 0
    );
    renderLoadingStatusAndNotes(ctx, loading);
}
