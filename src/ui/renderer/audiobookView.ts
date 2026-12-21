import { t } from '../../domain/i18n';
import type { AudiobookViewModel, ReceiverViewModel } from '../../domain/state';
import {
    setBackground,
    setClassFlag,
    setProgressValue,
    setText,
    setVisible,
    setWidthPercent
} from './domHelpers';
import type { RendererContext } from './types';

/**
 * Release audiobook cover/backdrop textures and clear sleep pill when leaving audiobook mode.
 * @param ctx - RendererContext.
 */
function resetAudiobookInactive(ctx: RendererContext): void {
    setBackground(
        ctx,
        'audiobookBackdropCss',
        ctx.elements.audiobookBackdrop,
        null
    );
    setBackground(ctx, 'audiobookCoverCss', ctx.elements.audiobookCover, null);
    setText(ctx, 'audiobookSleepPill', ctx.elements.audiobookSleepPill, '');
    setVisible(
        ctx,
        'audiobookSleepPillVisible',
        ctx.elements.audiobookSleepPill,
        false
    );
}

/**
 * Project audiobook header pills (audiobook label, speed, sleep timer) and chapter progress card.
 * @param ctx - RendererContext.
 * @param viewModel - Active ReceiverViewModel.
 * @param audiobook - Active AudiobookViewModel.
 */
function renderAudiobookPillsAndChapter(
    ctx: RendererContext,
    viewModel: ReceiverViewModel,
    audiobook: AudiobookViewModel
): void {
    setText(
        ctx,
        'audiobookPill',
        ctx.elements.audiobookPill,
        t('audiobookLabel', viewModel.locale)
    );

    const showSpeedPill =
        audiobook.speedLabel.length > 0 && audiobook.speedLabel !== '1x';

    setText(
        ctx,
        'audiobookSpeedPill',
        ctx.elements.audiobookSpeedPill,
        audiobook.speedLabel
    );
    setVisible(
        ctx,
        'audiobookSpeedPillVisible',
        ctx.elements.audiobookSpeedPill,
        showSpeedPill
    );

    const sleepLabel = viewModel.sleepTimerLabel ?? '';

    setText(
        ctx,
        'audiobookSleepPill',
        ctx.elements.audiobookSleepPill,
        sleepLabel
    );
    setVisible(
        ctx,
        'audiobookSleepPillVisible',
        ctx.elements.audiobookSleepPill,
        sleepLabel.length > 0
    );

    const chapterName = audiobook.chapterName ?? '';

    setVisible(
        ctx,
        'audiobookChapterCardVisible',
        ctx.elements.audiobookChapterCard,
        chapterName.length > 0
    );
    setText(
        ctx,
        'audiobookChapterName',
        ctx.elements.audiobookChapterName,
        chapterName
    );
    setWidthPercent(
        ctx,
        'audiobookChapterProgress',
        ctx.elements.audiobookChapterProgress,
        audiobook.chapterProgressPercent ?? 0
    );
}

/**
 * Project the Audiobook overlay (cover, pause/dim states, speed pill, chapter progress, remaining time).
 * @param ctx - RendererContext.
 * @param viewModel - Active ReceiverViewModel.
 */
export function renderAudiobook(
    ctx: RendererContext,
    viewModel: ReceiverViewModel
): void {
    const { audiobook } = viewModel;

    if (audiobook === null) {
        resetAudiobookInactive(ctx);

        return;
    }

    setBackground(
        ctx,
        'audiobookBackdropCss',
        ctx.elements.audiobookBackdrop,
        audiobook.coverUrl
    );
    setBackground(
        ctx,
        'audiobookCoverCss',
        ctx.elements.audiobookCover,
        audiobook.coverUrl
    );
    setClassFlag(
        ctx,
        'audiobookPaused',
        ctx.elements.audiobookContent,
        'is-paused',
        audiobook.isPaused
    );
    setClassFlag(
        ctx,
        'audiobookDimmed',
        ctx.elements.audiobookContent,
        'is-dimmed',
        audiobook.isDimmed
    );
    setVisible(
        ctx,
        'audiobookPauseBadgeVisible',
        ctx.elements.audiobookPauseBadge,
        audiobook.isPaused
    );
    renderAudiobookPillsAndChapter(ctx, viewModel, audiobook);
    setText(
        ctx,
        'audiobookTitle',
        ctx.elements.audiobookTitle,
        audiobook.title
    );
    setText(
        ctx,
        'audiobookAuthor',
        ctx.elements.audiobookAuthor,
        audiobook.author
    );
    setVisible(
        ctx,
        'audiobookBufferingVisible',
        ctx.elements.audiobookBufferingRow,
        audiobook.isBuffering
    );
    setText(
        ctx,
        'audiobookBufferingLabel',
        ctx.elements.audiobookBufferingLabel,
        t('bufferingAudio', viewModel.locale)
    );
    setText(
        ctx,
        'audiobookPosition',
        ctx.elements.audiobookPosition,
        audiobook.positionLabel
    );
    setProgressValue(
        ctx,
        'audiobookProgress',
        ctx.elements.audiobookProgress,
        audiobook.progressPercent
    );
    setText(
        ctx,
        'audiobookDuration',
        ctx.elements.audiobookDuration,
        audiobook.durationLabel
    );
    setText(
        ctx,
        'audiobookRemaining',
        ctx.elements.audiobookRemaining,
        audiobook.remainingLabel
    );
}
