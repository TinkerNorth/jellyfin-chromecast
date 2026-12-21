import { requireElement, requireTypedElement } from './domHelpers';
import type { RendererElements } from './types';

type AudioElementKeys =
    | 'audiobookAuthor'
    | 'audiobookBackdrop'
    | 'audiobookBufferingLabel'
    | 'audiobookBufferingRow'
    | 'audiobookChapterCard'
    | 'audiobookChapterName'
    | 'audiobookChapterProgress'
    | 'audiobookContent'
    | 'audiobookCover'
    | 'audiobookDuration'
    | 'audiobookPauseBadge'
    | 'audiobookPill'
    | 'audiobookPosition'
    | 'audiobookProgress'
    | 'audiobookRemaining'
    | 'audiobookSleepPill'
    | 'audiobookSpeedPill'
    | 'audiobookTitle'
    | 'musicAlbum'
    | 'musicArtist'
    | 'musicBackdrop'
    | 'musicBackdropAlt'
    | 'musicBadge'
    | 'musicBufferingLabel'
    | 'musicBufferingRow'
    | 'musicContent'
    | 'musicCover'
    | 'musicCoverAlt'
    | 'musicDuration'
    | 'musicLyricActive'
    | 'musicLyricNext'
    | 'musicLyricPrev'
    | 'musicLyrics'
    | 'musicPauseBadge'
    | 'musicPausedPill'
    | 'musicPosition'
    | 'musicProgress'
    | 'musicQueueHeading'
    | 'musicQueueList'
    | 'musicQueuePanel'
    | 'musicRepeatPill'
    | 'musicSleepPill'
    | 'musicTitle'
    | 'musicTrackCounter'
    | 'musicVisualizer'
    | 'musicYear';

type WaitingAndDetailsKeys =
    | 'bootStage'
    | 'bootStatus'
    | 'browseShelf'
    | 'browseShelfHeading'
    | 'browseShelfItems'
    | 'criticRating'
    | 'criticRatingValue'
    | 'detailContent'
    | 'detailImage'
    | 'detailLogo'
    | 'detailsBackdropA'
    | 'detailsBackdropB'
    | 'detailsSkeleton'
    | 'detailsSkeletonLabel'
    | 'detailTagline'
    | 'displayName'
    | 'genres'
    | 'miscInfo'
    | 'overview'
    | 'playedOk'
    | 'playedValue'
    | 'progressBar'
    | 'progressContainer'
    | 'starRating'
    | 'starRatingValue'
    | 'waitingBackdrop'
    | 'waitingBackdropAlt'
    | 'waitingClock'
    | 'waitingContainer'
    | 'waitingDate'
    | 'waitingDescription'
    | 'waitingLabel'
    | 'waitingMeta'
    | 'waitingReadyText';

type LoadingPhotoSyncKeys =
    | 'loadingBackdrop'
    | 'loadingBadges'
    | 'loadingClearLogo'
    | 'loadingMediaNoun'
    | 'loadingPosterCard'
    | 'loadingPosterImg'
    | 'loadingRecoveryNote'
    | 'loadingStatusLabel'
    | 'loadingSubtitle'
    | 'loadingTagline'
    | 'loadingTitle'
    | 'loadingTranscodeReason'
    | 'photoAlbum'
    | 'photoBgA'
    | 'photoBgB'
    | 'photoCaptionBar'
    | 'photoDate'
    | 'photoFgA'
    | 'photoFgB'
    | 'photoIndex'
    | 'photoStatePill'
    | 'photoTitle'
    | 'syncPlayBackdrop'
    | 'syncPlayEyebrow'
    | 'syncPlayGroupName'
    | 'syncPlayItemPreview'
    | 'syncPlayItemSubtitle'
    | 'syncPlayItemTitle'
    | 'syncPlayParticipants'
    | 'syncPlayStatus';

type PlaybackHudKeys =
    | 'liveTvBar'
    | 'liveTvChannelName'
    | 'liveTvChannelNumber'
    | 'liveTvLiveDot'
    | 'liveTvLivePill'
    | 'liveTvLogo'
    | 'liveTvLogoWrap'
    | 'liveTvProgramTitle'
    | 'liveTvProgressFill'
    | 'liveTvProgressRow'
    | 'liveTvTimeRange'
    | 'pauseChapter'
    | 'pauseChapters'
    | 'pauseDimClock'
    | 'pauseDimmerInner'
    | 'pauseDimTitle'
    | 'pauseDuration'
    | 'pauseEndsAt'
    | 'pauseHud'
    | 'pauseLogo'
    | 'pausePosition'
    | 'pauseProgressFill'
    | 'pauseProgressTrack'
    | 'pauseRateBadge'
    | 'pauseRemaining'
    | 'pauseSleepBadge'
    | 'pauseSubOffset'
    | 'pauseSubtitle'
    | 'pauseTimingRow'
    | 'pauseTitle'
    | 'pauseTranscodeReason'
    | 'rebufferBadge'
    | 'rebufferCapsule'
    | 'rebufferLabel'
    | 'rebufferScrim'
    | 'rebufferSublabel';

type OverlayAndErrorKeys =
    | 'errorBreadcrumbs'
    | 'errorCard'
    | 'errorCountdown'
    | 'errorGuidance'
    | 'errorHeadline'
    | 'errorItemChip'
    | 'errorLoaderRow'
    | 'errorScreen'
    | 'errorSteps'
    | 'errorTechFooter'
    | 'errorToast'
    | 'mediaBadges'
    | 'osdToast'
    | 'osdToastDetail'
    | 'osdToastDot'
    | 'osdToastLabel'
    | 'osdToastSleepIcon'
    | 'segmentToast'
    | 'statsBody'
    | 'statsBreadcrumbs'
    | 'statsOverlay'
    | 'statusChip'
    | 'statusChipText'
    | 'subtitleCanvas'
    | 'trickplayChapter'
    | 'trickplayFooter'
    | 'trickplayPreview'
    | 'trickplayTime'
    | 'upNextCountdown'
    | 'upNextOverlay'
    | 'upNextSubtitle'
    | 'upNextThumb'
    | 'upNextTitle'
    | 'wsReconnectLabel'
    | 'wsReconnectPill';

/**
 * Resolve music and audiobook overlay DOM elements.
 * @param doc - Target Document.
 * @returns Strongly typed audio overlay element subset.
 */
function resolveAudioElements(
    doc: Document
): Pick<RendererElements, AudioElementKeys> {
    return {
        audiobookAuthor: requireElement(doc, '#audiobook-author'),
        audiobookBackdrop: requireElement(doc, '#audiobook-backdrop'),
        audiobookBufferingLabel: requireElement(
            doc,
            '#audiobook-buffering-row .audioBufferingLabel'
        ),
        audiobookBufferingRow: requireElement(doc, '#audiobook-buffering-row'),
        audiobookChapterCard: requireElement(doc, '#audiobook-chapter-card'),
        audiobookChapterName: requireElement(doc, '#audiobook-chapter-name'),
        audiobookChapterProgress: requireElement(
            doc,
            '#audiobook-chapter-progress'
        ),
        audiobookContent: requireElement(doc, '.audiobookContent'),
        audiobookCover: requireElement(doc, '#audiobook-cover'),
        audiobookDuration: requireElement(doc, '#audiobook-duration'),
        audiobookPauseBadge: requireElement(doc, '#audiobook-pause-badge'),
        audiobookPill: requireElement(doc, '#audiobook-pill'),
        audiobookPosition: requireElement(doc, '#audiobook-position'),
        audiobookProgress: requireTypedElement(
            doc,
            '#audiobook-progress',
            HTMLProgressElement
        ),
        audiobookRemaining: requireElement(doc, '#audiobook-remaining'),
        audiobookSleepPill: requireElement(doc, '#audiobook-sleep-pill'),
        audiobookSpeedPill: requireElement(doc, '#audiobook-speed-pill'),
        audiobookTitle: requireElement(doc, '#audiobook-title'),
        musicAlbum: requireElement(doc, '#music-album'),
        musicArtist: requireElement(doc, '#music-artist'),
        musicBackdrop: requireElement(doc, '#music-backdrop'),
        musicBackdropAlt: requireElement(doc, '#music-backdrop-alt'),
        musicBadge: requireElement(doc, '#music-badge'),
        musicBufferingLabel: requireElement(doc, '#music-buffering-label'),
        musicBufferingRow: requireElement(doc, '#music-buffering-row'),
        musicContent: requireElement(doc, '.musicContent'),
        musicCover: requireElement(doc, '#music-cover'),
        musicCoverAlt: requireElement(doc, '#music-cover-alt'),
        musicDuration: requireElement(doc, '#music-duration'),
        musicLyricActive: requireElement(doc, '#music-lyric-active'),
        musicLyricNext: requireElement(doc, '#music-lyric-next'),
        musicLyricPrev: requireElement(doc, '#music-lyric-prev'),
        musicLyrics: requireElement(doc, '.musicLyrics'),
        musicPauseBadge: requireElement(doc, '#music-pause-badge'),
        musicPausedPill: requireElement(doc, '#music-paused-pill'),
        musicPosition: requireElement(doc, '#music-position'),
        musicProgress: requireTypedElement(
            doc,
            '#music-progress',
            HTMLProgressElement
        ),
        musicQueueHeading: requireElement(doc, '#music-queue-heading'),
        musicQueueList: requireElement(doc, '#music-queue-list'),
        musicQueuePanel: requireElement(doc, '#music-queue-panel'),
        musicRepeatPill: requireElement(doc, '#music-repeat-pill'),
        musicSleepPill: requireElement(doc, '#music-sleep-pill'),
        musicTitle: requireElement(doc, '#music-title'),
        musicTrackCounter: requireElement(doc, '#music-track-counter'),
        musicVisualizer: requireElement(doc, '#music-visualizer'),
        musicYear: requireElement(doc, '#music-year')
    };
}

/**
 * Resolve boot, waiting, browse shelf, and details screen DOM elements.
 * @param doc - Target Document.
 * @returns Strongly typed waiting and details element subset.
 */
function resolveWaitingAndDetailsElements(
    doc: Document
): Pick<RendererElements, WaitingAndDetailsKeys> {
    return {
        bootStage: requireElement(doc, '#boot-stage'),
        bootStatus: requireElement(doc, '#boot-status'),
        browseShelf: requireElement(doc, '#browse-shelf'),
        browseShelfHeading: requireElement(doc, '#browse-shelf-heading'),
        browseShelfItems: requireElement(doc, '#browse-shelf-items'),
        criticRating: requireElement(doc, '#critic-rating'),
        criticRatingValue: requireElement(doc, '#critic-rating-value'),
        detailContent: requireElement(doc, '.detailContent'),
        detailImage: requireElement(doc, '.detailImage'),
        detailLogo: requireElement(doc, '.detailLogo'),
        detailsBackdropA: requireElement(doc, '#details-backdrop-a'),
        detailsBackdropB: requireElement(doc, '#details-backdrop-b'),
        detailsSkeleton: requireElement(doc, '#details-skeleton'),
        detailsSkeletonLabel: requireElement(
            doc,
            '#details-skeleton .detailsSkeletonLabel'
        ),
        detailTagline: requireElement(doc, '#detail-tagline'),
        displayName: requireElement(doc, '.displayName'),
        genres: requireElement(doc, '.genres'),
        miscInfo: requireElement(doc, '#miscInfo'),
        overview: requireElement(doc, '.overview'),
        playedOk: requireElement(doc, '#played-indicator-ok'),
        playedValue: requireElement(doc, '#played-indicator-value'),
        progressBar: requireTypedElement(
            doc,
            '.itemProgressBar',
            HTMLProgressElement
        ),
        progressContainer: requireElement(doc, '.detailImageProgressContainer'),
        starRating: requireElement(doc, '#star-rating'),
        starRatingValue: requireElement(doc, '#star-rating-value'),
        waitingBackdrop: requireElement(doc, '#waiting-container-backdrop'),
        waitingBackdropAlt: requireElement(doc, '#waiting-backdrop-alt'),
        waitingClock: requireElement(doc, '#waiting-clock'),
        waitingContainer: requireElement(doc, '#waiting-container'),
        waitingDate: requireElement(doc, '#waiting-date'),
        waitingDescription: requireElement(doc, '#waiting-description'),
        waitingLabel: requireElement(doc, '#waiting-label'),
        waitingMeta: requireElement(doc, '#waiting-meta'),
        waitingReadyText: requireElement(doc, '#waiting-ready-text')
    };
}

/**
 * Resolve Stage 4 loading, photo viewer, and SyncPlay lobby DOM elements.
 * @param doc - Target Document.
 * @returns Strongly typed loading, photo, and SyncPlay element subset.
 */
function resolveLoadingPhotoSyncElements(
    doc: Document
): Pick<RendererElements, LoadingPhotoSyncKeys> {
    return {
        loadingBackdrop: requireElement(doc, '#loading-backdrop'),
        loadingBadges: requireElement(doc, '#loading-badges'),
        loadingClearLogo: requireTypedElement(
            doc,
            '#loading-clearlogo',
            HTMLImageElement
        ),
        loadingMediaNoun: requireElement(doc, '#loading-media-noun'),
        loadingPosterCard: requireElement(doc, '#loading-poster-card'),
        loadingPosterImg: requireTypedElement(
            doc,
            '#loading-poster-img',
            HTMLImageElement
        ),
        loadingRecoveryNote: requireElement(doc, '#loading-recovery-note'),
        loadingStatusLabel: requireElement(doc, '#loading-status-label'),
        loadingSubtitle: requireElement(doc, '#loading-subtitle'),
        loadingTagline: requireElement(doc, '#loading-tagline'),
        loadingTitle: requireElement(doc, '#loading-title'),
        loadingTranscodeReason: requireElement(
            doc,
            '#loading-transcode-reason'
        ),
        photoAlbum: requireElement(doc, '#photo-album'),
        photoBgA: requireElement(doc, '#photo-bg-a'),
        photoBgB: requireElement(doc, '#photo-bg-b'),
        photoCaptionBar: requireElement(doc, '#photo-caption-bar'),
        photoDate: requireElement(doc, '#photo-date'),
        photoFgA: requireTypedElement(doc, '#photo-fg-a', HTMLImageElement),
        photoFgB: requireTypedElement(doc, '#photo-fg-b', HTMLImageElement),
        photoIndex: requireElement(doc, '#photo-index'),
        photoStatePill: requireElement(doc, '#photo-state-pill'),
        photoTitle: requireElement(doc, '#photo-title'),
        syncPlayBackdrop: requireElement(doc, '#syncplay-backdrop'),
        syncPlayEyebrow: requireElement(doc, '#syncplay-eyebrow'),
        syncPlayGroupName: requireElement(doc, '#syncplay-group-name'),
        syncPlayItemPreview: requireElement(doc, '#syncplay-item-preview'),
        syncPlayItemSubtitle: requireElement(doc, '#syncplay-item-subtitle'),
        syncPlayItemTitle: requireElement(doc, '#syncplay-item-title'),
        syncPlayParticipants: requireElement(doc, '#syncplay-participants'),
        syncPlayStatus: requireElement(doc, '#syncplay-status')
    };
}

/**
 * Resolve Pause HUD, Live TV EPG bar, and mid-playback rebuffer capsule DOM elements.
 * @param doc - Target Document.
 * @returns Strongly typed playback HUD element subset.
 */
function resolvePlaybackHudElements(
    doc: Document
): Pick<RendererElements, PlaybackHudKeys> {
    return {
        liveTvBar: requireElement(doc, '#livetv-bar'),
        liveTvChannelName: requireElement(doc, '#livetv-channel-name'),
        liveTvChannelNumber: requireElement(doc, '#livetv-channel-number'),
        liveTvLiveDot: requireElement(doc, '#livetv-live-pill .liveDot'),
        liveTvLivePill: requireElement(doc, '#livetv-live-pill'),
        liveTvLogo: requireTypedElement(doc, '#livetv-logo', HTMLImageElement),
        liveTvLogoWrap: requireElement(doc, '.liveTvLogoWrap'),
        liveTvProgramTitle: requireElement(doc, '#livetv-program-title'),
        liveTvProgressFill: requireElement(doc, '#livetv-progress-fill'),
        liveTvProgressRow: requireElement(doc, '.liveTvProgressRow'),
        liveTvTimeRange: requireElement(doc, '#livetv-time-range'),
        pauseChapter: requireElement(doc, '#pause-chapter'),
        pauseChapters: requireElement(doc, '#pause-chapters'),
        pauseDimClock: requireElement(doc, '#pause-dim-clock'),
        pauseDimmerInner: requireElement(doc, '.pauseDimmerInner'),
        pauseDimTitle: requireElement(doc, '#pause-dim-title'),
        pauseDuration: requireElement(doc, '#pause-duration'),
        pauseEndsAt: requireElement(doc, '#pause-ends-at'),
        pauseHud: requireElement(doc, '#pause-hud'),
        pauseLogo: requireTypedElement(doc, '#pause-logo', HTMLImageElement),
        pausePosition: requireElement(doc, '#pause-position'),
        pauseProgressFill: requireElement(doc, '#pause-progress-fill'),
        pauseProgressTrack: requireElement(doc, '#pause-progress-track'),
        pauseRateBadge: requireElement(doc, '#pause-rate-badge'),
        pauseRemaining: requireElement(doc, '#pause-remaining'),
        pauseSleepBadge: requireElement(doc, '#pause-sleep-badge'),
        pauseSubOffset: requireElement(doc, '#pause-sub-offset'),
        pauseSubtitle: requireElement(doc, '#pause-subtitle'),
        pauseTimingRow: requireElement(doc, '#pause-timing-row'),
        pauseTitle: requireElement(doc, '#pause-title'),
        pauseTranscodeReason: requireElement(doc, '#pause-transcode-reason'),
        rebufferBadge: requireElement(doc, '#rebuffer-badge'),
        rebufferCapsule: requireElement(doc, '#rebuffer-capsule'),
        rebufferLabel: requireElement(doc, '#rebuffer-label'),
        rebufferScrim: requireElement(doc, '#rebuffer-scrim'),
        rebufferSublabel: requireElement(doc, '#rebuffer-sublabel')
    };
}

/**
 * Resolve error screen, telemetry card, OSD, Trickplay, Up Next, and subtitle canvas DOM elements.
 * @param doc - Target Document.
 * @returns Strongly typed overlay and error element subset.
 */
function resolveOverlayAndErrorElements(
    doc: Document
): Pick<RendererElements, OverlayAndErrorKeys> {
    return {
        errorBreadcrumbs: requireElement(doc, '#error-breadcrumbs'),
        errorCard: requireElement(doc, '#error-card'),
        errorCountdown: requireElement(doc, '#error-countdown'),
        errorGuidance: requireElement(doc, '#error-guidance'),
        errorHeadline: requireElement(doc, '#error-headline'),
        errorItemChip: requireElement(doc, '#error-item-chip'),
        errorLoaderRow: requireElement(doc, '#error-loader-row'),
        errorScreen: requireElement(doc, '#error-screen'),
        errorSteps: requireElement(doc, '#error-steps'),
        errorTechFooter: requireElement(doc, '#error-tech-footer'),
        errorToast: requireElement(doc, '#error-toast'),
        mediaBadges: requireElement(doc, '#media-badges'),
        osdToast: requireElement(doc, '#osd-toast'),
        osdToastDetail: requireElement(doc, '#osd-toast-detail'),
        osdToastDot: requireElement(doc, '#osd-toast-dot'),
        osdToastLabel: requireElement(doc, '#osd-toast-label'),
        osdToastSleepIcon: requireElement(doc, '#osd-toast-sleep-icon'),
        segmentToast: requireElement(doc, '#segment-toast'),
        statsBody: requireElement(doc, '#stats-body'),
        statsBreadcrumbs: requireElement(doc, '#stats-breadcrumbs'),
        statsOverlay: requireElement(doc, '#stats-overlay'),
        statusChip: requireElement(doc, '#status-chip'),
        statusChipText: requireElement(doc, '#status-chip-text'),
        subtitleCanvas: requireTypedElement(
            doc,
            '#subtitle-canvas',
            HTMLCanvasElement
        ),
        trickplayChapter: requireElement(doc, '#trickplay-chapter'),
        trickplayFooter: requireElement(doc, '#trickplay-footer'),
        trickplayPreview: requireElement(doc, '#trickplay-preview'),
        trickplayTime: requireElement(doc, '#trickplay-time'),
        upNextCountdown: requireElement(doc, '#up-next-countdown'),
        upNextOverlay: requireElement(doc, '#up-next-overlay'),
        upNextSubtitle: requireElement(doc, '#up-next-subtitle'),
        upNextThumb: requireElement(doc, '#up-next-thumb'),
        upNextTitle: requireElement(doc, '#up-next-title'),
        wsReconnectLabel: requireElement(doc, '#ws-reconnect-label'),
        wsReconnectPill: requireElement(doc, '#ws-reconnect-pill')
    };
}

/**
 * Resolve every required DOM element handle from a Document.
 * @param doc - Target Document.
 * @returns Strongly typed RendererElements map.
 */
export function resolveRendererElements(doc: Document): RendererElements {
    return {
        ...resolveAudioElements(doc),
        ...resolveWaitingAndDetailsElements(doc),
        ...resolveLoadingPhotoSyncElements(doc),
        ...resolvePlaybackHudElements(doc),
        ...resolveOverlayAndErrorElements(doc)
    };
}
