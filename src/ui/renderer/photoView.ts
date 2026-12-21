import { t } from '../../domain/i18n';
import type { ReceiverViewModel } from '../../domain/state';
import { setText, setVisible } from './domHelpers';
import { formatSafeCssUrl, sanitizeImageUrl } from './imageHelpers';
import type { RendererContext } from './types';

/**
 * Project the Photo Viewer & Slideshow (dual-layer blurred bg + foreground imgs, Ken Burns, caption bar).
 * @param ctx - RendererContext.
 * @param viewModel - Active ReceiverViewModel.
 */
export function renderPhoto(
    ctx: RendererContext,
    viewModel: ReceiverViewModel
): void {
    const { photo } = viewModel;

    if (photo === null) {
        ctx.faders.photoBg.clear();
        ctx.faders.photoFg.clear();

        return;
    }

    const safeUrl = sanitizeImageUrl(photo.imageUrl);

    ctx.faders.photoBg.setValue(formatSafeCssUrl(safeUrl));
    ctx.faders.photoFg.setValue(safeUrl);

    const activeFg = ctx.faders.photoFg.getActiveLayer();

    if (activeFg !== null) {
        const hasKenBurns = activeFg.classList.contains('ken-burns');

        if (hasKenBurns !== photo.kenBurns) {
            activeFg.classList.toggle('ken-burns', photo.kenBurns);
        }
    }

    setVisible(
        ctx,
        'photoCaptionVisible',
        ctx.elements.photoCaptionBar,
        photo.captionVisible
    );
    setText(ctx, 'photoTitle', ctx.elements.photoTitle, photo.title);
    setText(ctx, 'photoAlbum', ctx.elements.photoAlbum, photo.album);
    setText(ctx, 'photoDate', ctx.elements.photoDate, photo.dateTaken);
    setText(ctx, 'photoIndex', ctx.elements.photoIndex, photo.indexLabel);

    const statePillText = photo.isPaused
        ? t('pausedBadge', viewModel.locale)
        : '';

    setText(ctx, 'photoStatePill', ctx.elements.photoStatePill, statePillText);
    setVisible(
        ctx,
        'photoStatePillVisible',
        ctx.elements.photoStatePill,
        photo.isPaused
    );
}
