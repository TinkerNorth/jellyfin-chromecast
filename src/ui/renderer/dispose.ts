import {
    ASPECT_CLASSES,
    DEVICE_CAPABILITY_CLASSES,
    ERROR_ACCENT_CLASSES,
    OSD_ACCENT_CLASSES,
    REBUFFER_ACCENT_CLASSES,
    STATUS_CHIP_CLASSES
} from './constants';
import {
    clearCustomAccentProperties,
    setElementVisible,
    setExclusiveClass
} from './domHelpers';
import type { RendererContext, RendererElements } from './types';

/**
 * Reset body mode/theme/scale/accent while preserving device capability classes (`is-lite`, `is-touch`, `is-dpad`),
 * and clear boot, waiting, and browse shelf DOM state.
 * @param doc - Target Document.
 * @param elements - Resolved RendererElements.
 */
function resetBodyAndWaitingDom(
    doc: Document,
    elements: RendererElements
): void {
    const preservedCapabilities = DEVICE_CAPABILITY_CLASSES.filter((cls) =>
        doc.body.classList.contains(cls)
    );

    doc.body.className = ['waiting', ...preservedCapabilities].join(' ');
    doc.body.dataset['loader'] = 'shimmer-nord';
    doc.body.dataset['theme'] = 'nord';
    doc.body.dataset['scale'] = 'standard';
    clearCustomAccentProperties(doc.body);

    setElementVisible(elements.bootStage, false);
    elements.bootStatus.textContent = '';

    setElementVisible(elements.waitingContainer, false);
    elements.waitingMeta.classList.remove('oled-orbit');
    elements.waitingReadyText.textContent = '';
    elements.waitingClock.textContent = '';
    elements.waitingDate.textContent = '';
    setElementVisible(elements.waitingDate, false);
    elements.waitingLabel.textContent = '';
    setElementVisible(elements.waitingLabel, false);
    elements.waitingDescription.textContent = '';
    elements.browseShelfHeading.textContent = '';
    elements.browseShelfItems.replaceChildren();
    setElementVisible(elements.browseShelf, false);
}

/**
 * Reset Stage 4 loading overlay and Details screen DOM nodes.
 * @param elements - Resolved RendererElements.
 */
function resetLoadingAndDetailsDom(elements: RendererElements): void {
    elements.loadingBackdrop.style.backgroundImage = '';
    elements.loadingBackdrop.classList.remove('is-pending');
    setExclusiveClass(
        elements.loadingPosterCard,
        ASPECT_CLASSES,
        'aspect-portrait'
    );
    elements.loadingPosterCard.classList.remove('has-poster');
    elements.loadingMediaNoun.textContent = '';
    elements.loadingPosterImg.removeAttribute('src');
    elements.loadingPosterImg.alt = '';
    elements.loadingPosterImg.classList.remove('is-loaded');
    elements.loadingBadges.replaceChildren();
    setElementVisible(elements.loadingBadges, false);
    elements.loadingClearLogo.removeAttribute('src');
    elements.loadingClearLogo.alt = '';
    setElementVisible(elements.loadingClearLogo, false);
    elements.loadingTitle.textContent = '';
    setElementVisible(elements.loadingTitle, true);
    elements.loadingSubtitle.textContent = '';
    elements.loadingTagline.textContent = '';
    setElementVisible(elements.loadingTagline, false);
    elements.loadingStatusLabel.textContent = '';
    elements.loadingRecoveryNote.textContent = '';
    setElementVisible(elements.loadingRecoveryNote, false);
    elements.loadingTranscodeReason.textContent = '';
    setElementVisible(elements.loadingTranscodeReason, false);

    elements.detailContent.classList.remove('is-skeleton', 'is-refreshing');
    setElementVisible(elements.detailsSkeleton, false);
    elements.detailsSkeletonLabel.textContent = '';
    setExclusiveClass(elements.detailImage, ASPECT_CLASSES, 'aspect-portrait');
    elements.detailImage.style.backgroundImage = '';
    elements.detailLogo.style.backgroundImage = '';
    setElementVisible(elements.detailLogo, false);
    elements.displayName.textContent = '';
    elements.miscInfo.textContent = '';
    elements.genres.textContent = '';
    elements.detailTagline.textContent = '';
    setElementVisible(elements.detailTagline, false);
    elements.overview.textContent = '';
    elements.starRatingValue.textContent = '';
    setElementVisible(elements.starRating, false);
    setElementVisible(elements.starRatingValue, false);
    elements.criticRating.classList.remove('fresh', 'rotten');
    elements.criticRatingValue.textContent = '';
    setElementVisible(elements.criticRating, false);
    setElementVisible(elements.criticRatingValue, false);
    elements.playedValue.textContent = '';
    setElementVisible(elements.playedOk, false);
    setElementVisible(elements.playedValue, false);
    setElementVisible(elements.progressContainer, false);
    elements.progressBar.value = 0;
}

/**
 * Reset music, audiobook, and photo slideshow DOM nodes.
 * @param elements - Resolved RendererElements.
 */
function resetAudioAndPhotoDom(elements: RendererElements): void {
    elements.musicContent.classList.remove(
        'is-paused',
        'is-dimmed',
        'is-centered'
    );
    setElementVisible(elements.musicPauseBadge, false);
    elements.musicTrackCounter.textContent = '';
    setElementVisible(elements.musicTrackCounter, false);
    elements.musicRepeatPill.textContent = '';
    setElementVisible(elements.musicRepeatPill, false);
    elements.musicSleepPill.textContent = '';
    setElementVisible(elements.musicSleepPill, false);
    elements.musicPausedPill.textContent = '';
    setElementVisible(elements.musicPausedPill, false);
    setElementVisible(elements.musicVisualizer, false);
    elements.musicVisualizer.classList.add('is-hidden');
    elements.musicVisualizer.classList.remove('is-paused');
    elements.musicTitle.textContent = '';
    elements.musicArtist.textContent = '';
    elements.musicAlbum.textContent = '';
    elements.musicYear.textContent = '';
    setElementVisible(elements.musicYear, false);
    elements.musicBadge.textContent = '';
    setElementVisible(elements.musicBadge, false);
    setElementVisible(elements.musicBufferingRow, false);
    elements.musicBufferingLabel.textContent = '';
    elements.musicPosition.textContent = '';
    elements.musicProgress.value = 0;
    elements.musicDuration.textContent = '';
    setElementVisible(elements.musicLyrics, true);
    elements.musicLyrics.classList.remove('is-large-lyrics');
    elements.musicLyricPrev.textContent = '';
    elements.musicLyricActive.textContent = '';
    elements.musicLyricActive.classList.remove(
        'lyric-enter',
        'lyric-enter-alt'
    );
    elements.musicLyricNext.textContent = '';
    setElementVisible(elements.musicQueuePanel, false);
    elements.musicQueueHeading.textContent = '';
    elements.musicQueueList.replaceChildren();

    elements.audiobookBackdrop.style.backgroundImage = '';
    elements.audiobookContent.classList.remove('is-paused', 'is-dimmed');
    elements.audiobookCover.style.backgroundImage = '';
    setElementVisible(elements.audiobookPauseBadge, false);
    elements.audiobookPill.textContent = '';
    elements.audiobookSpeedPill.textContent = '';
    setElementVisible(elements.audiobookSpeedPill, false);
    elements.audiobookSleepPill.textContent = '';
    setElementVisible(elements.audiobookSleepPill, false);
    elements.audiobookTitle.textContent = '';
    elements.audiobookAuthor.textContent = '';
    setElementVisible(elements.audiobookChapterCard, false);
    elements.audiobookChapterName.textContent = '';
    elements.audiobookChapterProgress.style.width = '';
    setElementVisible(elements.audiobookBufferingRow, false);
    elements.audiobookBufferingLabel.textContent = '';
    elements.audiobookPosition.textContent = '';
    elements.audiobookProgress.value = 0;
    elements.audiobookDuration.textContent = '';
    elements.audiobookRemaining.textContent = '';

    setElementVisible(elements.photoCaptionBar, false);
    elements.photoTitle.textContent = '';
    elements.photoAlbum.textContent = '';
    elements.photoDate.textContent = '';
    elements.photoIndex.textContent = '';
    elements.photoStatePill.textContent = '';
    setElementVisible(elements.photoStatePill, false);
}

/**
 * Reset SyncPlay lobby and structured recovery error screen DOM nodes.
 * @param elements - Resolved RendererElements.
 */
function resetSyncPlayAndErrorDom(elements: RendererElements): void {
    elements.syncPlayBackdrop.style.backgroundImage = '';
    elements.syncPlayEyebrow.textContent = '';
    elements.syncPlayGroupName.textContent = '';
    elements.syncPlayParticipants.replaceChildren();
    setElementVisible(elements.syncPlayParticipants, false);
    setElementVisible(elements.syncPlayItemPreview, false);
    elements.syncPlayItemTitle.textContent = '';
    elements.syncPlayItemSubtitle.textContent = '';
    elements.syncPlayStatus.textContent = '';

    setExclusiveClass(elements.errorScreen, ERROR_ACCENT_CLASSES, 'err-fatal');
    setExclusiveClass(elements.errorCard, ERROR_ACCENT_CLASSES, 'err-fatal');
    elements.errorItemChip.textContent = '';
    setElementVisible(elements.errorItemChip, false);
    elements.errorHeadline.textContent = '';
    elements.errorGuidance.textContent = '';
    elements.errorSteps.replaceChildren();
    setElementVisible(elements.errorSteps, false);
    setElementVisible(elements.errorLoaderRow, false);
    elements.errorCountdown.textContent = '';
    elements.errorBreadcrumbs.replaceChildren();
    setElementVisible(elements.errorBreadcrumbs, false);
    elements.errorTechFooter.textContent = '';
    setElementVisible(elements.errorTechFooter, false);
}

/**
 * Reset Pause HUD, OLED dimmer, Live TV EPG bar, and rebuffer capsule DOM nodes.
 * @param doc - Target Document.
 * @param elements - Resolved RendererElements.
 */
function resetPauseAndLiveTvDom(
    doc: Document,
    elements: RendererElements
): void {
    setElementVisible(elements.pauseHud, false);
    elements.pauseHud.classList.remove('is-dimmed', 'is-minimal');
    elements.pauseDimmerInner.classList.remove('oled-orbit');
    elements.pauseLogo.removeAttribute('src');
    elements.pauseLogo.alt = '';
    setElementVisible(elements.pauseLogo, false);
    elements.pauseTitle.textContent = '';
    elements.pauseSubtitle.textContent = '';
    elements.pauseChapter.textContent = '';
    setElementVisible(elements.pauseChapter, false);
    elements.pauseRateBadge.textContent = '';
    setElementVisible(elements.pauseRateBadge, false);
    elements.pauseSleepBadge.textContent = '';
    setElementVisible(elements.pauseSleepBadge, false);
    elements.pauseSubOffset.textContent = '';
    setElementVisible(elements.pauseSubOffset, false);
    elements.pauseTranscodeReason.textContent = '';
    setElementVisible(elements.pauseTranscodeReason, false);
    elements.pausePosition.textContent = '';
    setElementVisible(elements.pauseProgressTrack, true);
    elements.pauseProgressTrack.setAttribute('aria-valuenow', '0');
    elements.pauseProgressFill.style.width = '';
    elements.pauseChapters.replaceChildren();
    setElementVisible(elements.pauseChapters, false);
    elements.pauseDuration.textContent = '';
    elements.pauseEndsAt.textContent = '';
    setElementVisible(elements.pauseEndsAt, false);
    elements.pauseRemaining.textContent = '';
    setElementVisible(elements.pauseRemaining, false);
    setElementVisible(elements.pauseTimingRow, false);
    elements.pauseDimTitle.textContent = '';
    elements.pauseDimClock.textContent = '';

    setElementVisible(elements.liveTvBar, false);
    elements.liveTvLogo.removeAttribute('src');
    elements.liveTvLogo.alt = '';
    setElementVisible(elements.liveTvLogo, false);
    setElementVisible(elements.liveTvLogoWrap, false);
    elements.liveTvLivePill.replaceChildren(
        elements.liveTvLiveDot,
        doc.createTextNode('')
    );
    setElementVisible(elements.liveTvLivePill, true);
    elements.liveTvChannelNumber.textContent = '';
    setElementVisible(elements.liveTvChannelNumber, false);
    elements.liveTvChannelName.textContent = '';
    elements.liveTvProgramTitle.textContent = '';
    setElementVisible(elements.liveTvProgressRow, false);
    elements.liveTvTimeRange.textContent = '';
    elements.liveTvProgressFill.style.width = '';

    setElementVisible(elements.rebufferScrim, false);
    setExclusiveClass(
        elements.rebufferCapsule,
        REBUFFER_ACCENT_CLASSES,
        'capsule-frost'
    );
    elements.rebufferBadge.textContent = '';
    setElementVisible(elements.rebufferBadge, false);
    elements.rebufferLabel.textContent = '';
    elements.rebufferSublabel.textContent = '';
    setElementVisible(elements.rebufferSublabel, false);
}

/**
 * Reset global top overlays, media badges, toasts, Trickplay, Up Next, and telemetry stats DOM nodes.
 * @param elements - Resolved RendererElements.
 */
function resetOverlaysAndStatsDom(elements: RendererElements): void {
    setElementVisible(elements.statusChip, false);
    setExclusiveClass(elements.statusChip, STATUS_CHIP_CLASSES, 'chip-frost');
    elements.statusChipText.textContent = '';

    setElementVisible(elements.osdToast, false);
    setExclusiveClass(elements.osdToast, OSD_ACCENT_CLASSES, 'osd-frost');
    delete elements.osdToast.dataset['kind'];
    setElementVisible(elements.osdToastDot, true);
    setElementVisible(elements.osdToastSleepIcon, false);
    elements.osdToastLabel.textContent = '';
    elements.osdToastDetail.textContent = '';
    setElementVisible(elements.osdToastDetail, false);

    setElementVisible(elements.wsReconnectPill, false);
    elements.wsReconnectLabel.textContent = '';

    elements.mediaBadges.replaceChildren();
    setElementVisible(elements.mediaBadges, false);
    elements.segmentToast.textContent = '';
    setElementVisible(elements.segmentToast, false);
    elements.errorToast.textContent = '';
    setElementVisible(elements.errorToast, false);

    elements.trickplayPreview.style.backgroundImage = '';
    elements.trickplayPreview.style.backgroundPosition = '';
    elements.trickplayPreview.style.width = '';
    elements.trickplayPreview.style.height = '';
    setElementVisible(elements.trickplayPreview, false);
    setElementVisible(elements.trickplayFooter, false);
    elements.trickplayTime.textContent = '';
    setElementVisible(elements.trickplayTime, false);
    elements.trickplayChapter.textContent = '';
    setElementVisible(elements.trickplayChapter, false);

    elements.upNextThumb.style.backgroundImage = '';
    elements.upNextCountdown.textContent = '';
    elements.upNextTitle.textContent = '';
    elements.upNextSubtitle.textContent = '';
    setElementVisible(elements.upNextOverlay, false);

    elements.statsBody.replaceChildren();
    elements.statsBreadcrumbs.replaceChildren();
    setElementVisible(elements.statsBreadcrumbs, false);
    setElementVisible(elements.statsOverlay, false);
}

/**
 * Cancel all active crossfade timers, detach image listeners, wipe the diff cache,
 * and reset every managed DOM node unless preserving the shutdown fade-to-black curtain.
 * @param ctx - RendererContext to dispose.
 * @param preserveShutdownCurtain - When true, keep the shutdown curtain and current DOM intact.
 */
export function disposeRendererContext(
    ctx: RendererContext,
    preserveShutdownCurtain: boolean
): void {
    const { doc, elements, faders, images } = ctx;

    faders.waitingBackdrop.dispose(preserveShutdownCurtain);
    faders.detailsBackdrop.dispose(preserveShutdownCurtain);
    faders.musicBackdrop.dispose(preserveShutdownCurtain);
    faders.musicCover.dispose(preserveShutdownCurtain);
    faders.photoBg.dispose(preserveShutdownCurtain);
    faders.photoFg.dispose(preserveShutdownCurtain);

    images.loadingPoster.reset();
    images.loadingClearLogo.reset();
    images.pauseLogo.reset();
    images.liveTvLogo.reset();

    ctx.cache.booleans.clear();
    ctx.cache.lists.clear();
    ctx.cache.numbers.clear();
    ctx.cache.strings.clear();

    if (preserveShutdownCurtain) {
        return;
    }

    resetBodyAndWaitingDom(doc, elements);
    resetLoadingAndDetailsDom(elements);
    resetAudioAndPhotoDom(elements);
    resetSyncPlayAndErrorDom(elements);
    resetPauseAndLiveTvDom(doc, elements);
    resetOverlaysAndStatsDom(elements);
}
