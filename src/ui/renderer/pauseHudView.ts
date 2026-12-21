import type { PauseChapterMarker } from '../../domain/formatting';
import type { PauseHudViewModel, ReceiverViewModel } from '../../domain/state';
import { EMPTY_STRING_LIST } from './constants';
import {
    areStringListsEqual,
    clampPercent,
    setAttributeText,
    setClassFlag,
    setText,
    setVisible,
    setWidthPercent
} from './domHelpers';
import type { RendererContext } from './types';

/**
 * Render deduplicated chapter tick markers along the pause HUD progress track.
 * @param ctx - RendererContext.
 * @param chapters - Active PauseChapterMarker list (empty when none or Live TV).
 */
function renderPauseChapters(
    ctx: RendererContext,
    chapters: readonly PauseChapterMarker[]
): void {
    const hasChapters = chapters.length > 0;
    const signature = hasChapters
        ? chapters.map(
              (ch) =>
                  `${clampPercent(ch.positionPct)}\0${ch.isActive ? '1' : '0'}\0${ch.name}`
          )
        : EMPTY_STRING_LIST;

    if (!areStringListsEqual(ctx.cache.lists.get('pauseChapters'), signature)) {
        ctx.elements.pauseChapters.replaceChildren();

        for (const ch of chapters) {
            const tick = ctx.doc.createElement('span');

            tick.className = ch.isActive
                ? 'pauseChapterTick is-active'
                : 'pauseChapterTick';
            tick.style.left = `${clampPercent(ch.positionPct)}%`;

            if (ch.name.length > 0) {
                tick.title = ch.name;
            }

            ctx.elements.pauseChapters.append(tick);
        }

        ctx.cache.lists.set('pauseChapters', signature);
    }

    setVisible(
        ctx,
        'pauseChaptersVisible',
        ctx.elements.pauseChapters,
        hasChapters
    );
}

/**
 * Hide and clear Pause HUD elements, stop OLED dimmer orbit, and reset slider ARIA value when not paused.
 * @param ctx - RendererContext.
 */
function resetPauseHud(ctx: RendererContext): void {
    ctx.images.pauseLogo.setSource(null, '');
    setVisible(ctx, 'pauseLogoVisible', ctx.elements.pauseLogo, false);
    setVisible(ctx, 'pauseHudVisible', ctx.elements.pauseHud, false);
    setClassFlag(
        ctx,
        'pauseHudDimmed',
        ctx.elements.pauseHud,
        'is-dimmed',
        false
    );
    setClassFlag(
        ctx,
        'pauseDimmerOrbit',
        ctx.elements.pauseDimmerInner,
        'oled-orbit',
        false
    );
    setClassFlag(
        ctx,
        'pauseHudMinimal',
        ctx.elements.pauseHud,
        'is-minimal',
        false
    );
    setAttributeText(
        ctx,
        'pauseProgressAriaNow',
        ctx.elements.pauseProgressTrack,
        'aria-valuenow',
        '0'
    );
    renderPauseChapters(ctx, []);
    setText(ctx, 'pauseEndsAt', ctx.elements.pauseEndsAt, '');
    setVisible(ctx, 'pauseEndsAtVisible', ctx.elements.pauseEndsAt, false);
    setText(ctx, 'pauseRemaining', ctx.elements.pauseRemaining, '');
    setVisible(
        ctx,
        'pauseRemainingVisible',
        ctx.elements.pauseRemaining,
        false
    );
    setVisible(
        ctx,
        'pauseTimingRowVisible',
        ctx.elements.pauseTimingRow,
        false
    );
    setText(ctx, 'pauseSleepBadge', ctx.elements.pauseSleepBadge, '');
    setVisible(
        ctx,
        'pauseSleepBadgeVisible',
        ctx.elements.pauseSleepBadge,
        false
    );
    setText(ctx, 'pauseSubOffset', ctx.elements.pauseSubOffset, '');
    setVisible(
        ctx,
        'pauseSubOffsetVisible',
        ctx.elements.pauseSubOffset,
        false
    );
    setText(ctx, 'pauseTranscodeReason', ctx.elements.pauseTranscodeReason, '');
    setVisible(
        ctx,
        'pauseTranscodeReasonVisible',
        ctx.elements.pauseTranscodeReason,
        false
    );
}

/**
 * Project chapter, playback speed, sleep timer, subtitle sync offset, and transcode reason badges on Pause HUD.
 * @param ctx - RendererContext.
 * @param pauseHud - Active PauseHudViewModel.
 */
function renderPauseHudBadges(
    ctx: RendererContext,
    pauseHud: PauseHudViewModel
): void {
    const chapterName = pauseHud.chapterName ?? '';

    setText(ctx, 'pauseChapter', ctx.elements.pauseChapter, chapterName);
    setVisible(
        ctx,
        'pauseChapterVisible',
        ctx.elements.pauseChapter,
        chapterName.length > 0
    );

    const rateLabel = pauseHud.playbackRateLabel ?? '';

    setText(ctx, 'pauseRateBadge', ctx.elements.pauseRateBadge, rateLabel);
    setVisible(
        ctx,
        'pauseRateBadgeVisible',
        ctx.elements.pauseRateBadge,
        rateLabel.length > 0
    );

    const sleepLabel = pauseHud.sleepTimerLabel ?? '';

    setText(ctx, 'pauseSleepBadge', ctx.elements.pauseSleepBadge, sleepLabel);
    setVisible(
        ctx,
        'pauseSleepBadgeVisible',
        ctx.elements.pauseSleepBadge,
        sleepLabel.length > 0
    );

    const subOffsetLabel = pauseHud.subtitleOffsetLabel ?? '';

    setText(ctx, 'pauseSubOffset', ctx.elements.pauseSubOffset, subOffsetLabel);
    setVisible(
        ctx,
        'pauseSubOffsetVisible',
        ctx.elements.pauseSubOffset,
        subOffsetLabel.length > 0
    );

    const transcodeReason = pauseHud.transcodeReasonLabel ?? '';

    setText(
        ctx,
        'pauseTranscodeReason',
        ctx.elements.pauseTranscodeReason,
        transcodeReason
    );
    setVisible(
        ctx,
        'pauseTranscodeReasonVisible',
        ctx.elements.pauseTranscodeReason,
        transcodeReason.length > 0
    );
}

/**
 * Project Pause HUD timeline progress bar, slider ARIA value, chapter ticks, and ends-at/remaining footer.
 * @param ctx - RendererContext.
 * @param pauseHud - Active PauseHudViewModel.
 */
function renderPauseHudProgress(
    ctx: RendererContext,
    pauseHud: PauseHudViewModel
): void {
    const clampedPct = clampPercent(pauseHud.progressPercent);

    setText(
        ctx,
        'pausePosition',
        ctx.elements.pausePosition,
        pauseHud.positionLabel
    );
    setVisible(
        ctx,
        'pauseProgressTrackVisible',
        ctx.elements.pauseProgressTrack,
        !pauseHud.isLive
    );
    setAttributeText(
        ctx,
        'pauseProgressAriaNow',
        ctx.elements.pauseProgressTrack,
        'aria-valuenow',
        String(Math.round(pauseHud.isLive ? 0 : clampedPct))
    );
    setWidthPercent(
        ctx,
        'pauseProgressFill',
        ctx.elements.pauseProgressFill,
        clampedPct
    );
    renderPauseChapters(ctx, pauseHud.isLive ? [] : pauseHud.chapters);
    setText(
        ctx,
        'pauseDuration',
        ctx.elements.pauseDuration,
        pauseHud.durationLabel
    );

    const hasEndsAt = pauseHud.endsAtLabel.length > 0;
    const hasRemaining = pauseHud.remainingLabel.length > 0;

    setText(ctx, 'pauseEndsAt', ctx.elements.pauseEndsAt, pauseHud.endsAtLabel);
    setVisible(ctx, 'pauseEndsAtVisible', ctx.elements.pauseEndsAt, hasEndsAt);
    setText(
        ctx,
        'pauseRemaining',
        ctx.elements.pauseRemaining,
        pauseHud.remainingLabel
    );
    setVisible(
        ctx,
        'pauseRemainingVisible',
        ctx.elements.pauseRemaining,
        hasRemaining
    );
    setVisible(
        ctx,
        'pauseTimingRowVisible',
        ctx.elements.pauseTimingRow,
        hasEndsAt || hasRemaining
    );
}

/**
 * Project the branded video Pause HUD & OLED dimmer overlay.
 * Enables `.oled-orbit` on `.pauseDimmerInner` only while actively dimmed so hidden dimmer DOM burns zero cycles.
 * @param ctx - RendererContext.
 * @param viewModel - Active ReceiverViewModel.
 */
export function renderPauseHud(
    ctx: RendererContext,
    viewModel: ReceiverViewModel
): void {
    const { pauseHud } = viewModel;

    if (pauseHud === null) {
        resetPauseHud(ctx);

        return;
    }

    setVisible(ctx, 'pauseHudVisible', ctx.elements.pauseHud, true);
    setClassFlag(
        ctx,
        'pauseHudDimmed',
        ctx.elements.pauseHud,
        'is-dimmed',
        pauseHud.isDimmed
    );
    setClassFlag(
        ctx,
        'pauseDimmerOrbit',
        ctx.elements.pauseDimmerInner,
        'oled-orbit',
        pauseHud.isDimmed
    );
    setClassFlag(
        ctx,
        'pauseHudMinimal',
        ctx.elements.pauseHud,
        'is-minimal',
        pauseHud.style === 'minimal'
    );

    const hasLogo = ctx.images.pauseLogo.setSource(
        pauseHud.logoUrl,
        pauseHud.title
    );

    setVisible(ctx, 'pauseLogoVisible', ctx.elements.pauseLogo, hasLogo);
    setText(ctx, 'pauseTitle', ctx.elements.pauseTitle, pauseHud.title);
    setText(
        ctx,
        'pauseSubtitle',
        ctx.elements.pauseSubtitle,
        pauseHud.subtitle
    );
    renderPauseHudBadges(ctx, pauseHud);
    renderPauseHudProgress(ctx, pauseHud);
    setText(ctx, 'pauseDimTitle', ctx.elements.pauseDimTitle, pauseHud.title);
    setText(
        ctx,
        'pauseDimClock',
        ctx.elements.pauseDimClock,
        viewModel.ambientClock
    );
}

/**
 * Hide and clear inline Trickplay tile sprite preview state.
 * @param ctx - RendererContext.
 */
function clearTrickplayPreview(ctx: RendererContext): void {
    if (ctx.cache.strings.get('trickplayBg') !== '') {
        ctx.elements.trickplayPreview.style.backgroundImage = '';
        ctx.cache.strings.set('trickplayBg', '');
    }

    if (ctx.cache.strings.get('trickplayPos') !== '') {
        ctx.elements.trickplayPreview.style.backgroundPosition = '';
        ctx.cache.strings.set('trickplayPos', '');
    }

    if (ctx.cache.strings.get('trickplayWidth') !== '') {
        ctx.elements.trickplayPreview.style.width = '';
        ctx.cache.strings.set('trickplayWidth', '');
    }

    if (ctx.cache.strings.get('trickplayHeight') !== '') {
        ctx.elements.trickplayPreview.style.height = '';
        ctx.cache.strings.set('trickplayHeight', '');
    }

    setText(ctx, 'trickplayTime', ctx.elements.trickplayTime, '');
    setVisible(ctx, 'trickplayTimeVisible', ctx.elements.trickplayTime, false);
    setText(ctx, 'trickplayChapter', ctx.elements.trickplayChapter, '');
    setVisible(
        ctx,
        'trickplayChapterVisible',
        ctx.elements.trickplayChapter,
        false
    );
    setVisible(
        ctx,
        'trickplayFooterVisible',
        ctx.elements.trickplayFooter,
        false
    );
    setVisible(ctx, 'trickplayVisible', ctx.elements.trickplayPreview, false);
}

/**
 * Project the Trickplay seek thumbnail preview card with sprite offset, timestamp, and chapter footer.
 * @param ctx - RendererContext.
 * @param viewModel - Active ReceiverViewModel.
 * @param trickplayCss - Sanitized CSS url("...") for the active trickplay tile (or empty string).
 */
export function renderTrickplayPreview(
    ctx: RendererContext,
    viewModel: ReceiverViewModel,
    trickplayCss: string
): void {
    const { trickplay } = viewModel;

    if (trickplay === null || trickplayCss.length === 0) {
        clearTrickplayPreview(ctx);

        return;
    }

    const position = `${-trickplay.offsetX}px ${-trickplay.offsetY}px`;
    const width = `${trickplay.width}px`;
    const height = `${trickplay.height}px`;
    const timeText = viewModel.trickplayTimeLabel ?? '';
    const chapterText = viewModel.trickplayChapterName ?? '';

    if (ctx.cache.strings.get('trickplayBg') !== trickplayCss) {
        ctx.elements.trickplayPreview.style.backgroundImage = trickplayCss;
        ctx.cache.strings.set('trickplayBg', trickplayCss);
    }

    if (ctx.cache.strings.get('trickplayPos') !== position) {
        ctx.elements.trickplayPreview.style.backgroundPosition = position;
        ctx.cache.strings.set('trickplayPos', position);
    }

    if (ctx.cache.strings.get('trickplayWidth') !== width) {
        ctx.elements.trickplayPreview.style.width = width;
        ctx.cache.strings.set('trickplayWidth', width);
    }

    if (ctx.cache.strings.get('trickplayHeight') !== height) {
        ctx.elements.trickplayPreview.style.height = height;
        ctx.cache.strings.set('trickplayHeight', height);
    }

    setText(ctx, 'trickplayTime', ctx.elements.trickplayTime, timeText);
    setVisible(
        ctx,
        'trickplayTimeVisible',
        ctx.elements.trickplayTime,
        timeText.length > 0
    );
    setText(
        ctx,
        'trickplayChapter',
        ctx.elements.trickplayChapter,
        chapterText
    );
    setVisible(
        ctx,
        'trickplayChapterVisible',
        ctx.elements.trickplayChapter,
        chapterText.length > 0
    );
    setVisible(
        ctx,
        'trickplayFooterVisible',
        ctx.elements.trickplayFooter,
        timeText.length > 0 || chapterText.length > 0
    );
    setVisible(ctx, 'trickplayVisible', ctx.elements.trickplayPreview, true);
}
