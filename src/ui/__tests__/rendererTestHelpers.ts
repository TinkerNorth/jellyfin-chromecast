import { readFileSync } from 'node:fs';
import { resolve as resolvePath } from 'node:path';
import type {
    AudiobookViewModel,
    LiveTvViewModel,
    PauseHudViewModel,
    PhotoViewModel,
    PlaybackStatsSummary
} from '../../domain/formatting';
import type { RecoveryErrorState } from '../../domain/recoveryErrors';
import type {
    BrowseShelfItem,
    DetailsViewModel,
    LoadingViewModel,
    MusicViewModel,
    OsdToastState,
    RebufferCapsuleViewModel,
    ReceiverViewModel,
    SyncPlayLobbyViewModel,
    UpNextViewModel
} from '../../domain/state';
import type { TrickplayTilePreview } from '../../domain/trickplay';

export const INDEX_HTML = readFileSync(
    resolvePath(import.meta.dirname, '../../index.html'),
    'utf8'
);

/**
 * Mount the production src/index.html body markup into Happy DOM safely without innerHTML.
 * @param doc - Target Document.
 */
export function mountIndexDom(doc: Document): void {
    const parsed = new DOMParser().parseFromString(INDEX_HTML, 'text/html');
    const nodes = Array.from(parsed.body.childNodes, (node) =>
        doc.importNode(node, true)
    );

    doc.body.className = 'boot';
    doc.body.dataset['loader'] = 'shimmer-nord';
    doc.body.dataset['theme'] = 'nord';
    doc.body.dataset['scale'] = 'standard';
    doc.body.removeAttribute('style');
    doc.body.replaceChildren(...nodes);
}

export const BASE_DETAILS: DetailsViewModel = {
    aspect: 'portrait',
    backdropUrl: 'https://jf.local/det-bd.jpg',
    communityRating: '8.7',
    criticRating: '94',
    criticVerdict: 'fresh',
    genres: 'Sci-Fi / Adventure',
    isLoading: false,
    logoUrl: 'https://jf.local/logo.png',
    miscInfo: '2024 • PG-13',
    overview: 'A mythic journey.',
    playedIndicator: { count: 4, kind: 'count' },
    posterUrl: 'https://jf.local/poster.jpg',
    progressBar: { percentage: 65, visible: true },
    tagline: 'Long live the fighters.',
    title: 'Dune: Part Two'
};

export const BASE_LOADING: LoadingViewModel = {
    aspect: 'portrait',
    backdropUrl: 'https://jf.local/load-bd.jpg',
    badges: ['4K', 'HDR10', 'HEVC', 'Direct Play'],
    isCinemaIntro: false,
    isLiveTv: false,
    logoUrl: 'https://jf.local/load-logo.png',
    mediaNoun: 'MOVIE',
    posterUrl: 'https://jf.local/load-poster.jpg',
    recoveryReason: null,
    statusLabel: 'Loading movie…',
    subtitle: '2024 • PG-13 • 2h 46m',
    tagline: 'Long live the fighters.',
    title: 'Dune: Part Two',
    transcodeReasonLabel: null
};

export const BASE_STATS: PlaybackStatsSummary = {
    audioCodec: 'EAC3',
    bitrateMbps: '12.4 Mbps',
    container: 'MP4',
    droppedFrames: '0 / 4800',
    hdrRange: 'HDR10',
    liveBitrateMbps: '18.2 Mbps',
    playMethod: 'DirectStream',
    playSessionId: 'ps-1',
    resolution: '3840×2160',
    stalls: '0',
    subtitle: 'English',
    tvOutput: '3840×2160 • HDR • Surround',
    videoCodec: 'HEVC'
};

export const BASE_MUSIC: MusicViewModel = {
    album: 'Random Access Memories',
    artist: 'Daft Punk',
    artworkUrl: 'https://jf.local/album.jpg',
    audioBadge: 'FLAC • 96 kHz • 24-bit',
    durationLabel: '6:09',
    isBuffering: false,
    isDimmed: false,
    isPaused: false,
    lyrics: {
        active: 'Give life back to music',
        next: 'Let the music in tonight',
        previous: 'Turn on the light',
        synced: true
    },
    positionLabel: '2:14',
    progressPercent: 36,
    repeatMode: 'RepeatNone',
    title: 'Give Life Back to Music',
    trackCounter: 'Track 1 of 13',
    upcomingTracks: [
        {
            artist: 'Daft Punk',
            artworkUrl: 'https://jf.local/album2.jpg',
            durationLabel: '5:21',
            title: 'The Game of Love'
        },
        {
            artist: 'Daft Punk',
            artworkUrl: null,
            durationLabel: '9:04',
            title: 'Giorgio by Moroder'
        }
    ],
    year: '2013'
};

export const BASE_AUDIOBOOK: AudiobookViewModel = {
    author: 'Frank Herbert',
    chapterName: 'Chapter 3: Arrakis',
    chapterProgressPercent: 45,
    coverUrl: 'https://jf.local/book-cover.jpg',
    durationLabel: '21:02:15',
    isBuffering: false,
    isDimmed: false,
    isPaused: false,
    positionLabel: '3:14:00',
    progressPercent: 15,
    remainingLabel: '17h 48m remaining',
    speedLabel: '1.25x',
    title: 'Dune'
};

export const BASE_PHOTO: PhotoViewModel = {
    album: 'Alps 2025',
    captionVisible: true,
    dateTaken: '14 Jul 2025',
    imageUrl: 'https://jf.local/photo-1.jpg',
    indexLabel: '1 / 12',
    isPaused: false,
    kenBurns: true,
    nextImageUrl: 'https://jf.local/photo-2.jpg',
    title: 'Sunrise over Matterhorn'
};

export const BASE_PAUSE_HUD: PauseHudViewModel = {
    chapterName: 'Chapter 4: The Desert',
    chapters: [
        { isActive: false, name: 'Prologue', positionPct: 10 },
        { isActive: true, name: 'Chapter 4: The Desert', positionPct: 25 },
        { isActive: false, name: '', positionPct: 75 }
    ],
    cinemaIntroLabel: null,
    durationLabel: '2:46:00',
    endsAtLabel: 'Ends at 11:42 PM',
    isDimmed: false,
    isLive: false,
    isSyncPlay: false,
    logoUrl: 'https://jf.local/pause-logo.png',
    playbackRateLabel: '1.5x',
    positionLabel: '42:10',
    progressPercent: 25,
    remainingLabel: '-2:03:50',
    sleepTimerLabel: null,
    style: 'rich',
    subtitle: '2024 • PG-13',
    subtitleOffsetLabel: null,
    title: 'Dune: Part Two',
    transcodeReasonLabel: null
};

export const BASE_BROWSE_SHELF: readonly BrowseShelfItem[] = [
    {
        id: 'item-1',
        imageUrl: 'https://jf.local/shelf-1.jpg',
        item: { Id: 'item-1', Name: 'Dune: Part Two', Type: 'Movie' },
        progressPct: 45,
        subtitle: '2024 • PG-13',
        title: 'Dune: Part Two'
    },
    {
        id: 'item-2',
        imageUrl: null,
        item: { Id: 'item-2', Name: 'Andor', Type: 'Episode' },
        progressPct: null,
        subtitle: '',
        title: 'S1:E2: <script>alert(1)</script>'
    }
];

export const BASE_LIVE_TV: LiveTvViewModel = {
    channelLogoUrl: 'https://jf.local/ch-logo.png',
    channelName: 'Discovery HD',
    channelNumber: '42',
    isLive: true,
    programProgressPercent: 60,
    programTimeRange: '20:00 – 21:00',
    programTitle: 'Planet Earth III'
};

export const BASE_REBUFFER: RebufferCapsuleViewModel = {
    accent: 'frost',
    badge: null,
    label: 'Buffering…',
    sublabel: null
};

export const BASE_SYNCPLAY_LOBBY: SyncPlayLobbyViewModel = {
    backdropUrl: 'https://jf.local/sp-bd.jpg',
    groupName: 'Friday Movie Night',
    itemSubtitle: '2024 • 2h 46m',
    itemTitle: 'Dune: Part Two',
    participants: ['Alice', 'Bob'],
    statusLabel: 'Waiting for watch party…'
};

export const BASE_ERROR: RecoveryErrorState = {
    autoReturnAtMs: 1_060_000,
    guidance: 'Check that your Jellyfin server is online.',
    headline: 'Having trouble reaching Jellyfin',
    itemTitle: 'Dune: Part Two',
    kind: 'network',
    maxRetries: 3,
    nextRetryAtMs: 1_015_000,
    retryAttempt: 1,
    steps: ['Open Jellyfin on your phone', 'Verify server connectivity'],
    techCode: 'jf.local · ConnectionError'
};

export const BASE_OSD: OsdToastState = {
    accent: 'frost',
    detail: 'English (SRT)',
    expiresAtMs: 50_000,
    kind: 'subtitle',
    label: 'Subtitles'
};

export const BASE_TRICKPLAY: TrickplayTilePreview = {
    height: 180,
    offsetX: 320,
    offsetY: 180,
    tileIndex: 0,
    timestampSec: 120,
    url: 'https://jf.local/Videos/1/Trickplay/320/0.jpg',
    width: 320
};

export const BASE_UP_NEXT: UpNextViewModel = {
    artworkUrl: 'https://jf.local/ep2.jpg',
    countdownSec: 15,
    subtitle: 'S1:E2 • The Next Chapter',
    title: 'Andor'
};

export const BASE_VM: ReceiverViewModel = {
    ambientClock: '21:45',
    ambientDate: null,
    ambientMinimalMode: false,
    audiobook: null,
    boot: null,
    breadcrumbs: [],
    browseShelf: [],
    castAppStatusText: 'Ready to cast • TinkerNorth',
    cinemaIntroBanner: null,
    connectedSenderCount: 1,
    customAccentHex: '',
    details: null,
    detailsLoading: false,
    errorCountdownSec: null,
    hasClientSubtitle: false,
    isMuted: false,
    isShuttingDown: false,
    liveTv: null,
    loaderStyle: 'shimmer-nord',
    loading: null,
    locale: 'en',
    lyricsFontSize: 'normal',
    mediaBadges: [],
    mode: 'waiting',
    music: null,
    osdToast: null,
    pauseHud: null,
    photo: null,
    rebufferCapsule: null,
    recoveryError: null,
    segmentToast: null,
    showAmbientFanart: true,
    showMusicVisualizer: true,
    sleepTimerLabel: null,
    stats: null,
    subtitleOffsetMs: 0,
    syncPlayLobby: null,
    trickplay: null,
    trickplayChapterName: null,
    trickplayTimeLabel: null,
    tvTheme: 'nord',
    uiScale: 'standard',
    upNext: null,
    waiting: {
        imageUrl: 'https://jf.local/bd.jpg',
        label: 'Continue Watching',
        title: 'Backdrop Movie'
    },
    wsReconnecting: false
};

/**
 * Resolve an HTMLElement in the test document or fail fast.
 * @param selector - CSS selector to match.
 * @returns Matched HTMLElement.
 */
export function getElement(selector: string): HTMLElement {
    const element = document.querySelector<HTMLElement>(selector);

    if (element === null) {
        throw new Error(`Expected element matching ${selector}`);
    }

    return element;
}

/**
 * Narrow an optional Element to HTMLElement or throw.
 * @param node - Candidate Element or undefined.
 * @returns Narrowed HTMLElement.
 */
export function requireHtmlElement(node: Element | undefined): HTMLElement {
    if (!(node instanceof HTMLElement)) {
        throw new Error('Expected HTMLElement node');
    }

    return node;
}

/**
 * Narrow an optional Element to HTMLButtonElement or throw.
 * @param node - Candidate Element or undefined.
 * @returns Narrowed HTMLButtonElement.
 */
export function requireButtonElement(
    node: Element | undefined
): HTMLButtonElement {
    if (!(node instanceof HTMLButtonElement)) {
        throw new Error('Expected HTMLButtonElement node');
    }

    return node;
}

/**
 * Resolve an HTMLImageElement in the test document or fail fast.
 * @param selector - CSS selector for the HTMLImageElement.
 * @returns Matched HTMLImageElement.
 */
export function getImageElement(selector: string): HTMLImageElement {
    const element = document.querySelector(selector);

    if (!(element instanceof HTMLImageElement)) {
        throw new Error(`Expected image element matching ${selector}`);
    }

    return element;
}

/**
 * Resolve a progress bar element in the test document or fail fast.
 * @param selector - CSS selector for the HTMLProgressElement.
 * @returns Matched HTMLProgressElement.
 */
export function getProgressElement(selector: string): HTMLProgressElement {
    const element = document.querySelector(selector);

    if (!(element instanceof HTMLProgressElement)) {
        throw new Error(`Expected progress element matching ${selector}`);
    }

    return element;
}

/**
 * Clone a ReceiverViewModel with fresh nested object identities to simulate deriveViewModel ticks.
 * @param vm - Source view model.
 * @returns Deeply cloned ReceiverViewModel.
 */
export function cloneViewModel(vm: ReceiverViewModel): ReceiverViewModel {
    return {
        ambientClock: vm.ambientClock,
        ambientDate: vm.ambientDate,
        ambientMinimalMode: vm.ambientMinimalMode,
        audiobook: vm.audiobook !== null ? { ...vm.audiobook } : null,
        boot: vm.boot !== null ? { ...vm.boot } : null,
        breadcrumbs: [...vm.breadcrumbs],
        browseShelf: vm.browseShelf.map((entry) => ({ ...entry })),
        castAppStatusText: vm.castAppStatusText,
        cinemaIntroBanner: vm.cinemaIntroBanner,
        connectedSenderCount: vm.connectedSenderCount,
        customAccentHex: vm.customAccentHex,
        details:
            vm.details !== null
                ? {
                      ...vm.details,
                      playedIndicator: { ...vm.details.playedIndicator },
                      progressBar: { ...vm.details.progressBar }
                  }
                : null,
        detailsLoading: vm.detailsLoading,
        errorCountdownSec: vm.errorCountdownSec,
        hasClientSubtitle: vm.hasClientSubtitle,
        isMuted: vm.isMuted,
        isShuttingDown: vm.isShuttingDown,
        liveTv: vm.liveTv !== null ? { ...vm.liveTv } : null,
        loaderStyle: vm.loaderStyle,
        loading:
            vm.loading !== null
                ? { ...vm.loading, badges: [...vm.loading.badges] }
                : null,
        locale: vm.locale,
        lyricsFontSize: vm.lyricsFontSize,
        mediaBadges: [...vm.mediaBadges],
        mode: vm.mode,
        music:
            vm.music !== null
                ? {
                      ...vm.music,
                      lyrics:
                          vm.music.lyrics !== null
                              ? { ...vm.music.lyrics }
                              : null,
                      upcomingTracks: vm.music.upcomingTracks.map((track) => ({
                          ...track
                      }))
                  }
                : null,
        osdToast: vm.osdToast !== null ? { ...vm.osdToast } : null,
        pauseHud:
            vm.pauseHud !== null
                ? {
                      ...vm.pauseHud,
                      chapters: vm.pauseHud.chapters.map((ch) => ({ ...ch }))
                  }
                : null,
        photo: vm.photo !== null ? { ...vm.photo } : null,
        rebufferCapsule:
            vm.rebufferCapsule !== null ? { ...vm.rebufferCapsule } : null,
        recoveryError:
            vm.recoveryError !== null
                ? {
                      ...vm.recoveryError,
                      ...(vm.recoveryError.steps !== undefined
                          ? { steps: [...vm.recoveryError.steps] }
                          : {})
                  }
                : null,
        segmentToast: vm.segmentToast,
        showAmbientFanart: vm.showAmbientFanart,
        showMusicVisualizer: vm.showMusicVisualizer,
        sleepTimerLabel: vm.sleepTimerLabel,
        stats: vm.stats !== null ? { ...vm.stats } : null,
        subtitleOffsetMs: vm.subtitleOffsetMs,
        syncPlayLobby:
            vm.syncPlayLobby !== null
                ? {
                      ...vm.syncPlayLobby,
                      participants: [...vm.syncPlayLobby.participants]
                  }
                : null,
        trickplay: vm.trickplay !== null ? { ...vm.trickplay } : null,
        trickplayChapterName: vm.trickplayChapterName,
        trickplayTimeLabel: vm.trickplayTimeLabel,
        tvTheme: vm.tvTheme,
        uiScale: vm.uiScale,
        upNext: vm.upNext !== null ? { ...vm.upNext } : null,
        waiting: { ...vm.waiting },
        wsReconnecting: vm.wsReconnecting
    };
}
