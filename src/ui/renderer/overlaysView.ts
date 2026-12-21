import { t } from '../../domain/i18n';
import type { OsdToastState, ReceiverViewModel } from '../../domain/state';
import {
    OSD_ACCENT_CLASSES,
    OSD_ACCENT_CLASS_MAP,
    REBUFFER_ACCENT_CLASSES,
    REBUFFER_ACCENT_CLASS_MAP,
    STATUS_CHIP_CLASSES,
    STATUS_CHIP_CLASS_MAP
} from './constants';
import {
    areStringListsEqual,
    isAccentBadge,
    setBackground,
    setExclusive,
    setText,
    setVisible,
    setWidthPercent
} from './domHelpers';
import type { RendererContext, StatusChipSpec } from './types';

/**
 * Resolve the top-left status chip specification for the current view model.
 * @param viewModel - Active ReceiverViewModel.
 * @param isBrandedIdle - True when waiting mode is showing branded idle rather than ambient fanart.
 * @returns StatusChipSpec or null when no status chip should be shown.
 */
function resolveStatusChip(
    viewModel: ReceiverViewModel,
    isBrandedIdle: boolean
): StatusChipSpec | null {
    if (viewModel.mode === 'waiting' && !isBrandedIdle) {
        return {
            accent: viewModel.connectedSenderCount > 0 ? 'green' : 'frost',
            text: t('readyToCast', viewModel.locale)
        };
    }

    if (
        viewModel.mode !== 'playback' ||
        viewModel.pauseHud?.isDimmed === true
    ) {
        return null;
    }

    if (
        viewModel.cinemaIntroBanner !== null &&
        viewModel.cinemaIntroBanner.length > 0
    ) {
        return {
            accent: 'violet',
            text: viewModel.cinemaIntroBanner
        };
    }

    if (viewModel.isMuted) {
        return {
            accent: 'amber',
            text: t('mutedBadge', viewModel.locale)
        };
    }

    if (viewModel.pauseHud?.isSyncPlay === true) {
        return {
            accent: 'violet',
            text: t('syncPlayActive', viewModel.locale)
        };
    }

    if (viewModel.pauseHud !== null) {
        return {
            accent: 'frost',
            text: t('pausedBadge', viewModel.locale)
        };
    }

    if (viewModel.liveTv !== null) {
        return {
            accent: 'red',
            text: t('liveBadge', viewModel.locale)
        };
    }

    return null;
}

/**
 * Project the Live TV EPG channel & program progress bar.
 * @param ctx - RendererContext.
 * @param viewModel - Active ReceiverViewModel.
 */
export function renderLiveTvBar(
    ctx: RendererContext,
    viewModel: ReceiverViewModel
): void {
    const { liveTv } = viewModel;

    if (liveTv === null) {
        ctx.images.liveTvLogo.setSource(null, '');
        setVisible(ctx, 'liveTvLogoVisible', ctx.elements.liveTvLogo, false);
        setVisible(
            ctx,
            'liveTvLogoWrapVisible',
            ctx.elements.liveTvLogoWrap,
            false
        );
        setVisible(ctx, 'liveTvBarVisible', ctx.elements.liveTvBar, false);

        return;
    }

    setVisible(ctx, 'liveTvBarVisible', ctx.elements.liveTvBar, true);

    const hasLogo = ctx.images.liveTvLogo.setSource(
        liveTv.channelLogoUrl,
        liveTv.channelName
    );

    setVisible(ctx, 'liveTvLogoVisible', ctx.elements.liveTvLogo, hasLogo);
    setVisible(
        ctx,
        'liveTvLogoWrapVisible',
        ctx.elements.liveTvLogoWrap,
        hasLogo
    );

    const liveLabel = t('liveBadge', viewModel.locale);

    if (ctx.cache.strings.get('liveTvLivePill') !== liveLabel) {
        ctx.elements.liveTvLivePill.replaceChildren(
            ctx.elements.liveTvLiveDot,
            ctx.doc.createTextNode(liveLabel)
        );
        ctx.cache.strings.set('liveTvLivePill', liveLabel);
    }

    setVisible(
        ctx,
        'liveTvLivePillVisible',
        ctx.elements.liveTvLivePill,
        liveTv.isLive
    );

    const channelNumber = liveTv.channelNumber ?? '';

    setText(
        ctx,
        'liveTvChannelNumber',
        ctx.elements.liveTvChannelNumber,
        channelNumber
    );
    setVisible(
        ctx,
        'liveTvChannelNumberVisible',
        ctx.elements.liveTvChannelNumber,
        channelNumber.length > 0
    );
    setText(
        ctx,
        'liveTvChannelName',
        ctx.elements.liveTvChannelName,
        liveTv.channelName
    );
    setText(
        ctx,
        'liveTvProgramTitle',
        ctx.elements.liveTvProgramTitle,
        liveTv.programTitle
    );

    const showProgressRow =
        liveTv.programProgressPercent !== null ||
        liveTv.programTimeRange.length > 0;

    setVisible(
        ctx,
        'liveTvProgressRowVisible',
        ctx.elements.liveTvProgressRow,
        showProgressRow
    );
    setText(
        ctx,
        'liveTvTimeRange',
        ctx.elements.liveTvTimeRange,
        liveTv.programTimeRange
    );
    setWidthPercent(
        ctx,
        'liveTvProgressFill',
        ctx.elements.liveTvProgressFill,
        liveTv.programProgressPercent ?? 0
    );
}

/**
 * Project the mid-playback translucent rebuffer / stream-optimization / SyncPlay resync capsule.
 * @param ctx - RendererContext.
 * @param viewModel - Active ReceiverViewModel.
 */
export function renderRebufferCapsule(
    ctx: RendererContext,
    viewModel: ReceiverViewModel
): void {
    const capsule = viewModel.rebufferCapsule;

    if (capsule === null) {
        setVisible(
            ctx,
            'rebufferScrimVisible',
            ctx.elements.rebufferScrim,
            false
        );

        return;
    }

    setVisible(ctx, 'rebufferScrimVisible', ctx.elements.rebufferScrim, true);
    setExclusive(
        ctx,
        'rebufferAccent',
        ctx.elements.rebufferCapsule,
        REBUFFER_ACCENT_CLASSES,
        REBUFFER_ACCENT_CLASS_MAP[capsule.accent]
    );

    const badgeText = capsule.badge ?? '';

    setText(ctx, 'rebufferBadge', ctx.elements.rebufferBadge, badgeText);
    setVisible(
        ctx,
        'rebufferBadgeVisible',
        ctx.elements.rebufferBadge,
        badgeText.length > 0
    );
    setText(ctx, 'rebufferLabel', ctx.elements.rebufferLabel, capsule.label);

    const sublabelText = capsule.sublabel ?? '';

    setText(
        ctx,
        'rebufferSublabel',
        ctx.elements.rebufferSublabel,
        sublabelText
    );
    setVisible(
        ctx,
        'rebufferSublabelVisible',
        ctx.elements.rebufferSublabel,
        sublabelText.length > 0
    );
}

/**
 * Project the top-center single-slot OSD confirmation toast.
 * @param ctx - RendererContext.
 * @param osdToast - Active OsdToastState or null.
 */
function renderOsdToast(
    ctx: RendererContext,
    osdToast: OsdToastState | null
): void {
    if (osdToast === null) {
        if (ctx.cache.strings.get('osdToastKind') !== '') {
            delete ctx.elements.osdToast.dataset['kind'];
            ctx.cache.strings.set('osdToastKind', '');
        }

        setVisible(ctx, 'osdToastVisible', ctx.elements.osdToast, false);

        return;
    }

    const detailText = osdToast.detail ?? '';
    const isSleepToast = osdToast.kind === 'sleep';

    setExclusive(
        ctx,
        'osdToastAccent',
        ctx.elements.osdToast,
        OSD_ACCENT_CLASSES,
        OSD_ACCENT_CLASS_MAP[osdToast.accent]
    );

    if (ctx.cache.strings.get('osdToastKind') !== osdToast.kind) {
        ctx.elements.osdToast.dataset['kind'] = osdToast.kind;
        ctx.cache.strings.set('osdToastKind', osdToast.kind);
    }

    setVisible(
        ctx,
        'osdToastDotVisible',
        ctx.elements.osdToastDot,
        !isSleepToast
    );
    setVisible(
        ctx,
        'osdToastSleepIconVisible',
        ctx.elements.osdToastSleepIcon,
        isSleepToast
    );
    setText(ctx, 'osdToastLabel', ctx.elements.osdToastLabel, osdToast.label);
    setText(ctx, 'osdToastDetail', ctx.elements.osdToastDetail, detailText);
    setVisible(
        ctx,
        'osdToastDetailVisible',
        ctx.elements.osdToastDetail,
        detailText.length > 0
    );
    setVisible(ctx, 'osdToastVisible', ctx.elements.osdToast, true);
}

/**
 * Project the top-left status chip, top-center OSD toast, and WebSocket reconnect pill.
 * @param ctx - RendererContext.
 * @param viewModel - Active ReceiverViewModel.
 * @param isBrandedIdle - True when waiting mode shows branded idle.
 */
export function renderGlobalTopOverlays(
    ctx: RendererContext,
    viewModel: ReceiverViewModel,
    isBrandedIdle: boolean
): void {
    const chip = resolveStatusChip(viewModel, isBrandedIdle);

    if (chip !== null) {
        setExclusive(
            ctx,
            'statusChipAccent',
            ctx.elements.statusChip,
            STATUS_CHIP_CLASSES,
            STATUS_CHIP_CLASS_MAP[chip.accent]
        );
        setText(ctx, 'statusChipText', ctx.elements.statusChipText, chip.text);
        setVisible(ctx, 'statusChipVisible', ctx.elements.statusChip, true);
    } else {
        setVisible(ctx, 'statusChipVisible', ctx.elements.statusChip, false);
    }

    renderOsdToast(ctx, viewModel.osdToast);
    setText(
        ctx,
        'wsReconnectLabel',
        ctx.elements.wsReconnectLabel,
        t('reconnectingJellyfin', viewModel.locale)
    );
    setVisible(
        ctx,
        'wsReconnectPillVisible',
        ctx.elements.wsReconnectPill,
        viewModel.wsReconnecting
    );
}

/**
 * Project media codec badges, segment skip toast, and Up Next countdown card.
 * @param ctx - RendererContext.
 * @param viewModel - Active ReceiverViewModel.
 * @param segmentToastText - Active segment toast message (or empty string).
 */
export function renderMediaBadgesAndUpNext(
    ctx: RendererContext,
    viewModel: ReceiverViewModel,
    segmentToastText: string
): void {
    if (
        !areStringListsEqual(
            ctx.cache.lists.get('mediaBadges'),
            viewModel.mediaBadges
        )
    ) {
        ctx.elements.mediaBadges.replaceChildren();

        for (const badge of viewModel.mediaBadges) {
            const pill = ctx.doc.createElement('span');

            pill.className = isAccentBadge(badge)
                ? 'mediaBadge is-accent'
                : 'mediaBadge';
            pill.textContent = badge;
            ctx.elements.mediaBadges.append(pill);
        }

        ctx.cache.lists.set('mediaBadges', [...viewModel.mediaBadges]);
    }

    setVisible(
        ctx,
        'mediaBadgesVisible',
        ctx.elements.mediaBadges,
        viewModel.mediaBadges.length > 0
    );
    setText(ctx, 'segmentToast', ctx.elements.segmentToast, segmentToastText);
    setVisible(
        ctx,
        'segmentToastVisible',
        ctx.elements.segmentToast,
        segmentToastText.length > 0
    );

    const { upNext } = viewModel;

    if (upNext !== null) {
        setBackground(
            ctx,
            'upNextThumbCss',
            ctx.elements.upNextThumb,
            upNext.artworkUrl
        );
        setText(
            ctx,
            'upNextCountdown',
            ctx.elements.upNextCountdown,
            t('upNextIn', viewModel.locale, { seconds: upNext.countdownSec })
        );
        setText(ctx, 'upNextTitle', ctx.elements.upNextTitle, upNext.title);
        setText(
            ctx,
            'upNextSubtitle',
            ctx.elements.upNextSubtitle,
            upNext.subtitle
        );
        setVisible(ctx, 'upNextVisible', ctx.elements.upNextOverlay, true);

        return;
    }

    setBackground(ctx, 'upNextThumbCss', ctx.elements.upNextThumb, null);
    setText(ctx, 'upNextCountdown', ctx.elements.upNextCountdown, '');
    setText(ctx, 'upNextTitle', ctx.elements.upNextTitle, '');
    setText(ctx, 'upNextSubtitle', ctx.elements.upNextSubtitle, '');
    setVisible(ctx, 'upNextVisible', ctx.elements.upNextOverlay, false);
}
