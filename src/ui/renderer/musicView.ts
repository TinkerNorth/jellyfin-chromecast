import type { QueuePreviewItem } from '../../domain/formatting';
import { t } from '../../domain/i18n';
import type { MusicViewModel, ReceiverViewModel } from '../../domain/state';
import {
    areStringListsEqual,
    setClassFlag,
    setProgressValue,
    setText,
    setVisible
} from './domHelpers';
import { formatSafeCssUrl } from './imageHelpers';
import type { RendererContext } from './types';

/**
 * Release music artwork faders and hide visualizer/sleep indicators when leaving music mode.
 * @param ctx - RendererContext.
 */
function resetMusicInactive(ctx: RendererContext): void {
    ctx.faders.musicBackdrop.clear();
    ctx.faders.musicCover.clear();
    setVisible(
        ctx,
        'musicVisualizerVisible',
        ctx.elements.musicVisualizer,
        false
    );
    setClassFlag(
        ctx,
        'musicVisualizerHidden',
        ctx.elements.musicVisualizer,
        'is-hidden',
        true
    );
    setClassFlag(
        ctx,
        'musicVisualizerPaused',
        ctx.elements.musicVisualizer,
        'is-paused',
        false
    );
    setText(ctx, 'musicSleepPill', ctx.elements.musicSleepPill, '');
    setVisible(
        ctx,
        'musicSleepPillVisible',
        ctx.elements.musicSleepPill,
        false
    );
}

/**
 * Render the music queue preview rows safely with createElement and textContent.
 * @param ctx - RendererContext.
 * @param tracks - Upcoming QueuePreviewItem entries.
 */
function renderMusicQueueRows(
    ctx: RendererContext,
    tracks: readonly QueuePreviewItem[]
): void {
    const signature = tracks.map(
        (track) =>
            `${track.title}\0${track.artist}\0${track.durationLabel}\0${formatSafeCssUrl(track.artworkUrl)}`
    );

    if (areStringListsEqual(ctx.cache.lists.get('musicQueue'), signature)) {
        return;
    }

    ctx.elements.musicQueueList.replaceChildren();

    for (const track of tracks) {
        const row = ctx.doc.createElement('div');
        const thumb = ctx.doc.createElement('div');
        const meta = ctx.doc.createElement('div');
        const titleEl = ctx.doc.createElement('div');
        const artistEl = ctx.doc.createElement('div');
        const durationEl = ctx.doc.createElement('span');
        const thumbCss = formatSafeCssUrl(track.artworkUrl);

        row.className = 'musicQueueRow';
        thumb.className = 'musicQueueThumb';

        if (thumbCss.length > 0) {
            thumb.style.backgroundImage = thumbCss;
        }

        meta.className = 'musicQueueMeta';
        titleEl.className = 'musicQueueTitle';
        titleEl.textContent = track.title;
        artistEl.className = 'musicQueueArtist';
        artistEl.textContent = track.artist;
        durationEl.className = 'musicQueueDuration';
        durationEl.textContent = track.durationLabel;

        meta.append(titleEl, artistEl);
        row.append(thumb, meta, durationEl);
        ctx.elements.musicQueueList.append(row);
    }

    ctx.cache.lists.set('musicQueue', signature);
}

/**
 * Project music playback pills, equalizer visualizer state, and metadata text fields.
 * @param ctx - RendererContext.
 * @param viewModel - Active ReceiverViewModel.
 * @param music - Active MusicViewModel.
 */
function renderMusicMetaAndPills(
    ctx: RendererContext,
    viewModel: ReceiverViewModel,
    music: MusicViewModel
): void {
    const showVisualizer = viewModel.showMusicVisualizer;
    const sleepLabel = viewModel.sleepTimerLabel ?? '';
    const trackCounter = music.trackCounter ?? '';
    const repeatText =
        music.repeatMode === 'RepeatOne'
            ? t('repeatOne', viewModel.locale)
            : music.repeatMode === 'RepeatAll'
              ? t('repeatAll', viewModel.locale)
              : '';

    setVisible(
        ctx,
        'musicPauseBadgeVisible',
        ctx.elements.musicPauseBadge,
        music.isPaused
    );
    setVisible(
        ctx,
        'musicVisualizerVisible',
        ctx.elements.musicVisualizer,
        showVisualizer
    );
    setClassFlag(
        ctx,
        'musicVisualizerHidden',
        ctx.elements.musicVisualizer,
        'is-hidden',
        !showVisualizer
    );
    setClassFlag(
        ctx,
        'musicVisualizerPaused',
        ctx.elements.musicVisualizer,
        'is-paused',
        music.isPaused
    );
    setText(ctx, 'musicSleepPill', ctx.elements.musicSleepPill, sleepLabel);
    setVisible(
        ctx,
        'musicSleepPillVisible',
        ctx.elements.musicSleepPill,
        sleepLabel.length > 0
    );
    setText(
        ctx,
        'musicTrackCounter',
        ctx.elements.musicTrackCounter,
        trackCounter
    );
    setVisible(
        ctx,
        'musicTrackCounterVisible',
        ctx.elements.musicTrackCounter,
        trackCounter.length > 0
    );
    setText(ctx, 'musicRepeatPill', ctx.elements.musicRepeatPill, repeatText);
    setVisible(
        ctx,
        'musicRepeatPillVisible',
        ctx.elements.musicRepeatPill,
        repeatText.length > 0
    );
    setText(
        ctx,
        'musicPausedPill',
        ctx.elements.musicPausedPill,
        t('pausedBadge', viewModel.locale)
    );
    setVisible(
        ctx,
        'musicPausedPillVisible',
        ctx.elements.musicPausedPill,
        music.isPaused
    );
    setText(ctx, 'musicTitle', ctx.elements.musicTitle, music.title);
    setText(ctx, 'musicArtist', ctx.elements.musicArtist, music.artist);
    setText(ctx, 'musicAlbum', ctx.elements.musicAlbum, music.album);
    setText(ctx, 'musicYear', ctx.elements.musicYear, music.year);
    setVisible(
        ctx,
        'musicYearVisible',
        ctx.elements.musicYear,
        music.year.length > 0
    );
    setText(ctx, 'musicBadge', ctx.elements.musicBadge, music.audioBadge);
    setVisible(
        ctx,
        'musicBadgeVisible',
        ctx.elements.musicBadge,
        music.audioBadge.length > 0
    );
}

/**
 * Update the active synced lyric line and restart its roll-up keyframe via alternating classes
 * without triggering a forced synchronous layout reflow.
 * @param ctx - RendererContext.
 * @param activeLyric - Next active lyric text (empty string when absent).
 */
function updateActiveLyric(ctx: RendererContext, activeLyric: string): void {
    if (ctx.cache.strings.get('musicLyricActive') === activeLyric) {
        return;
    }

    const activeEl = ctx.elements.musicLyricActive;

    activeEl.textContent = activeLyric;
    ctx.cache.strings.set('musicLyricActive', activeLyric);

    if (activeLyric.length === 0) {
        activeEl.classList.remove('lyric-enter', 'lyric-enter-alt');
        ctx.cache.booleans.set('musicLyricUseAlt', false);

        return;
    }

    const useAlt = ctx.cache.booleans.get('musicLyricUseAlt') === true;

    activeEl.classList.remove(useAlt ? 'lyric-enter' : 'lyric-enter-alt');
    activeEl.classList.add(useAlt ? 'lyric-enter-alt' : 'lyric-enter');
    ctx.cache.booleans.set('musicLyricUseAlt', !useAlt);
}

/**
 * Project synced lyrics lines and upcoming track queue panel for music playback.
 * @param ctx - RendererContext.
 * @param viewModel - Active ReceiverViewModel.
 * @param music - Active MusicViewModel.
 * @param hasLyrics - True when synced lyrics are active.
 * @param showQueue - True when the upcoming tracks panel should be shown.
 */
function renderMusicLyricsAndQueue(
    ctx: RendererContext,
    viewModel: ReceiverViewModel,
    music: MusicViewModel,
    hasLyrics: boolean,
    showQueue: boolean
): void {
    setVisible(ctx, 'musicLyricsVisible', ctx.elements.musicLyrics, hasLyrics);
    setClassFlag(
        ctx,
        'musicLyricsLarge',
        ctx.elements.musicLyrics,
        'is-large-lyrics',
        viewModel.lyricsFontSize === 'large'
    );
    setText(
        ctx,
        'musicLyricPrev',
        ctx.elements.musicLyricPrev,
        music.lyrics?.previous ?? ''
    );
    updateActiveLyric(ctx, music.lyrics?.active ?? '');
    setText(
        ctx,
        'musicLyricNext',
        ctx.elements.musicLyricNext,
        music.lyrics?.next ?? ''
    );
    setVisible(
        ctx,
        'musicQueuePanelVisible',
        ctx.elements.musicQueuePanel,
        showQueue
    );
    setText(
        ctx,
        'musicQueueHeading',
        ctx.elements.musicQueueHeading,
        t('upNextQueueLabel', viewModel.locale)
    );

    if (showQueue) {
        renderMusicQueueRows(ctx, music.upcomingTracks);
    }
}

/**
 * Project the Music overlay (dual-layer crossfaded artwork, metadata pills, lyrics roll, queue preview).
 * @param ctx - RendererContext.
 * @param viewModel - Active ReceiverViewModel.
 */
export function renderMusic(
    ctx: RendererContext,
    viewModel: ReceiverViewModel
): void {
    const { music } = viewModel;

    if (music === null) {
        resetMusicInactive(ctx);

        return;
    }

    const artworkCss = formatSafeCssUrl(music.artworkUrl);

    ctx.faders.musicBackdrop.setValue(artworkCss);
    ctx.faders.musicCover.setValue(artworkCss);

    const hasLyrics = music.lyrics !== null;
    const showQueue = !hasLyrics && music.upcomingTracks.length > 0;

    setClassFlag(
        ctx,
        'musicPaused',
        ctx.elements.musicContent,
        'is-paused',
        music.isPaused
    );
    setClassFlag(
        ctx,
        'musicDimmed',
        ctx.elements.musicContent,
        'is-dimmed',
        music.isDimmed
    );
    setClassFlag(
        ctx,
        'musicCentered',
        ctx.elements.musicContent,
        'is-centered',
        !hasLyrics && !showQueue
    );
    renderMusicMetaAndPills(ctx, viewModel, music);
    setVisible(
        ctx,
        'musicBufferingVisible',
        ctx.elements.musicBufferingRow,
        music.isBuffering
    );
    setText(
        ctx,
        'musicBufferingLabel',
        ctx.elements.musicBufferingLabel,
        t('bufferingAudio', viewModel.locale)
    );
    setText(
        ctx,
        'musicPosition',
        ctx.elements.musicPosition,
        music.positionLabel
    );
    setProgressValue(
        ctx,
        'musicProgress',
        ctx.elements.musicProgress,
        music.progressPercent
    );
    setText(
        ctx,
        'musicDuration',
        ctx.elements.musicDuration,
        music.durationLabel
    );
    renderMusicLyricsAndQueue(ctx, viewModel, music, hasLyrics, showQueue);
}
