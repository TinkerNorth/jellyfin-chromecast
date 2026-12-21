// @vitest-environment happy-dom

import { readFileSync } from 'node:fs';
import { resolve as resolvePath } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type {
    AudiobookViewModel,
    LiveTvViewModel,
    PauseHudViewModel,
    PhotoViewModel,
    PlaybackStatsSummary
} from '../../domain/formatting';
import {
    LOADER_STYLE_IDS,
    TV_THEME_IDS,
    UI_SCALE_IDS
} from '../../domain/preferences';
import type { RecoveryErrorState } from '../../domain/recoveryErrors';
import type {
    BrowseShelfItem,
    DetailsViewModel,
    LoadingViewModel,
    MusicViewModel,
    OsdToastAccent,
    OsdToastState,
    RebufferCapsuleViewModel,
    ReceiverViewModel,
    SyncPlayLobbyViewModel,
    UpNextViewModel
} from '../../domain/state';
import type { TrickplayTilePreview } from '../../domain/trickplay';
import {
    createDomRenderer,
    formatSafeCssUrl,
    sanitizeImageUrl
} from '../renderer';

const INDEX_HTML = readFileSync(
    resolvePath(import.meta.dirname, '../../index.html'),
    'utf8'
);

/**
 * Mount the production src/index.html body markup into Happy DOM safely without innerHTML.
 * @param doc - Target Document.
 */
function mountIndexDom(doc: Document): void {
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

const BASE_DETAILS: DetailsViewModel = {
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

const BASE_LOADING: LoadingViewModel = {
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

const BASE_STATS: PlaybackStatsSummary = {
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

const BASE_MUSIC: MusicViewModel = {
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

const BASE_AUDIOBOOK: AudiobookViewModel = {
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

const BASE_PHOTO: PhotoViewModel = {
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

const BASE_PAUSE_HUD: PauseHudViewModel = {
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

const BASE_BROWSE_SHELF: readonly BrowseShelfItem[] = [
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

const BASE_LIVE_TV: LiveTvViewModel = {
    channelLogoUrl: 'https://jf.local/ch-logo.png',
    channelName: 'Discovery HD',
    channelNumber: '42',
    isLive: true,
    programProgressPercent: 60,
    programTimeRange: '20:00 – 21:00',
    programTitle: 'Planet Earth III'
};

const BASE_REBUFFER: RebufferCapsuleViewModel = {
    accent: 'frost',
    badge: null,
    label: 'Buffering…',
    sublabel: null
};

const BASE_SYNCPLAY_LOBBY: SyncPlayLobbyViewModel = {
    backdropUrl: 'https://jf.local/sp-bd.jpg',
    groupName: 'Friday Movie Night',
    itemSubtitle: '2024 • 2h 46m',
    itemTitle: 'Dune: Part Two',
    participants: ['Alice', 'Bob'],
    statusLabel: 'Waiting for watch party…'
};

const BASE_ERROR: RecoveryErrorState = {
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

const BASE_OSD: OsdToastState = {
    accent: 'frost',
    detail: 'English (SRT)',
    expiresAtMs: 50_000,
    kind: 'subtitle',
    label: 'Subtitles'
};

const BASE_TRICKPLAY: TrickplayTilePreview = {
    height: 180,
    offsetX: 320,
    offsetY: 180,
    tileIndex: 0,
    timestampSec: 120,
    url: 'https://jf.local/Videos/1/Trickplay/320/0.jpg',
    width: 320
};

const BASE_UP_NEXT: UpNextViewModel = {
    artworkUrl: 'https://jf.local/ep2.jpg',
    countdownSec: 15,
    subtitle: 'S1:E2 • The Next Chapter',
    title: 'Andor'
};

const BASE_VM: ReceiverViewModel = {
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
    errorBanner: null,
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
function getElement(selector: string): HTMLElement {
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
function requireHtmlElement(node: Element | undefined): HTMLElement {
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
function requireButtonElement(node: Element | undefined): HTMLButtonElement {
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
function getImageElement(selector: string): HTMLImageElement {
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
function getProgressElement(selector: string): HTMLProgressElement {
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
function cloneViewModel(vm: ReceiverViewModel): ReceiverViewModel {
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
        errorBanner: vm.errorBanner,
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

describe('sanitizeImageUrl and formatSafeCssUrl', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    test('accepts http and https URLs and trims surrounding whitespace', () => {
        expect(sanitizeImageUrl('https://jf.local/Items/1/Backdrop.jpg')).toBe(
            'https://jf.local/Items/1/Backdrop.jpg'
        );
        expect(formatSafeCssUrl('https://jf.local/Items/1/Backdrop.jpg')).toBe(
            'url("https://jf.local/Items/1/Backdrop.jpg")'
        );
        expect(
            formatSafeCssUrl(
                '  http://192.168.1.5:8096/Items/42/Images/Primary?tag=abc  '
            )
        ).toBe(
            'url("http://192.168.1.5:8096/Items/42/Images/Primary?tag=abc")'
        );
    });

    test('rejects null, empty, whitespace-only, malformed, and non-http(s) URLs', () => {
        expect(sanitizeImageUrl(null)).toBe('');
        expect(formatSafeCssUrl(null)).toBe('');
        expect(formatSafeCssUrl('')).toBe('');
        expect(formatSafeCssUrl('   \t\n  ')).toBe('');
        expect(formatSafeCssUrl('not a valid url')).toBe('');
        expect(formatSafeCssUrl('http://[::1')).toBe('');
        expect(formatSafeCssUrl('javascript:alert(1)')).toBe('');
        expect(formatSafeCssUrl('JAVASCRIPT:alert(1)')).toBe('');
        expect(formatSafeCssUrl('data:image/svg+xml,<svg/>')).toBe('');
        expect(formatSafeCssUrl('file:///etc/passwd')).toBe('');
        expect(formatSafeCssUrl('ftp://jf.local/poster.jpg')).toBe('');
        expect(formatSafeCssUrl('blob:https://jf.local/tile-0')).toBe('');
        expect(formatSafeCssUrl('blob:null/tile-0')).toBe('');
    });

    test('permits blob: object URLs only when allowBlob is true while blocking unsafe schemes', () => {
        expect(formatSafeCssUrl('blob:https://jf.local/tile-0', true)).toBe(
            'url("blob:https://jf.local/tile-0")'
        );
        expect(
            formatSafeCssUrl('blob:http://192.168.1.5:8096/tile-0', true)
        ).toBe('url("blob:http://192.168.1.5:8096/tile-0")');
        expect(formatSafeCssUrl('blob:null/tile-1', true)).toBe(
            'url("blob:null/tile-1")'
        );
        expect(
            formatSafeCssUrl(
                'blob:nodedata:cba750b0-3817-4b7a-b3ee-e6647b0e0b97',
                true
            )
        ).toBe('url("blob:nodedata:cba750b0-3817-4b7a-b3ee-e6647b0e0b97")');
        expect(formatSafeCssUrl('blob:javascript:alert(1)', true)).toBe('');
        expect(formatSafeCssUrl('blob:data:text/html,<svg/>', true)).toBe('');
        expect(formatSafeCssUrl('javascript:alert(1)', true)).toBe('');
        expect(formatSafeCssUrl('data:image/jpeg;base64,AAAA', true)).toBe('');
        expect(formatSafeCssUrl('file:///etc/passwd', true)).toBe('');
    });

    test('encodes special characters and escapes backslashes and quotes in CSS url("...")', () => {
        const tricky =
            'https://jf.local/path with spaces/img.jpg?tag="injected"&dir=a\\b#frag"\\end';
        const formatted = formatSafeCssUrl(tricky);

        expect(formatted).toBe(
            'url("https://jf.local/path%20with%20spaces/img.jpg?tag=%22injected%22&dir=a\\\\b#frag%22\\\\end")'
        );

        const RealUrl = globalThis.URL;
        const patchedUrl = new RealUrl('https://jf.local/a');

        Object.defineProperty(patchedUrl, 'href', {
            value: 'https://jf.local/a"b\\c'
        });

        /**
         * Return a patched URL instance retaining an unescaped quote and backslash.
         * @returns Patched URL object.
         */
        function PatchedUrl(): URL {
            return patchedUrl;
        }

        vi.spyOn(globalThis, 'URL').mockImplementationOnce(PatchedUrl);

        expect(formatSafeCssUrl('https://jf.local/a')).toBe(
            'url("https://jf.local/a\\"b\\\\c")'
        );
    });
});

describe('createDomRenderer', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(1_000_000);
        mountIndexDom(document);
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    test('exposes the subtitle canvas element directly for CanvasSubtitleRenderer binding', () => {
        const renderer = createDomRenderer(document, true);
        const canvas = renderer.getSubtitleCanvas();

        expect(canvas).toBe(document.querySelector('#subtitle-canvas'));
        expect(canvas.tagName).toBe('CANVAS');
        expect(canvas.width).toBe(1920);
        expect(canvas.height).toBe(1080);
    });

    test('switches all 10 mode classes, all 6 loader styles, modifier classes, and device capability classes cleanly', () => {
        const renderer = createDomRenderer(document, true);

        renderer.setDeviceUiCapabilities?.({
            castLiteOnly: true,
            dpadInputSupported: true,
            touchInputSupported: true
        });
        expect(document.body.classList.contains('is-lite')).toBe(true);
        expect(document.body.classList.contains('is-touch')).toBe(true);
        expect(document.body.classList.contains('is-dpad')).toBe(true);

        for (const loaderStyle of LOADER_STYLE_IDS) {
            renderer.render({
                ...BASE_VM,
                boot: { stage: 'checking_tv', statusLabel: 'Checking TV…' },
                loaderStyle,
                mode: 'boot'
            });
            expect(document.body.dataset['loader']).toBe(loaderStyle);
            expect(document.body.classList.contains('boot')).toBe(true);
            expect(document.body.classList.contains('is-lite')).toBe(true);
            expect(document.body.classList.contains('is-touch')).toBe(true);
            expect(document.body.classList.contains('is-dpad')).toBe(true);
            expect(getElement('#boot-status').textContent).toBe('Checking TV…');
        }

        renderer.render({
            ...BASE_VM,
            isShuttingDown: true,
            mode: 'waiting',
            showAmbientFanart: false
        });
        expect(document.body.classList.contains('waiting')).toBe(true);
        expect(document.body.classList.contains('boot')).toBe(false);
        expect(document.body.classList.contains('is-branded-idle')).toBe(true);
        expect(document.body.classList.contains('is-shutting-down')).toBe(true);

        renderer.render({
            ...BASE_VM,
            hasClientSubtitle: false,
            isShuttingDown: false,
            mode: 'playback',
            pauseHud: { ...BASE_PAUSE_HUD, isDimmed: true }
        });
        expect(document.body.classList.contains('playback')).toBe(true);
        expect(document.body.classList.contains('waiting')).toBe(false);
        expect(document.body.classList.contains('is-branded-idle')).toBe(false);
        expect(document.body.classList.contains('is-paused')).toBe(true);
        expect(document.body.classList.contains('is-dimmed')).toBe(true);
        expect(document.body.classList.contains('hud-bottom-active')).toBe(
            true
        );
        expect(document.body.classList.contains('has-client-subtitle')).toBe(
            false
        );
        expect(document.body.classList.contains('is-shutting-down')).toBe(
            false
        );

        renderer.render({
            ...BASE_VM,
            hasClientSubtitle: true,
            mode: 'playback'
        });
        expect(document.body.classList.contains('playback')).toBe(true);
        expect(document.body.classList.contains('has-client-subtitle')).toBe(
            true
        );

        renderer.render({
            ...BASE_VM,
            hasClientSubtitle: false,
            mode: 'photo',
            photo: { ...BASE_PHOTO, captionVisible: true }
        });
        expect(document.body.classList.contains('photo')).toBe(true);
        expect(document.body.classList.contains('is-paused')).toBe(false);
        expect(document.body.classList.contains('is-dimmed')).toBe(false);
        expect(document.body.classList.contains('is-photo-caption')).toBe(true);
        expect(document.body.classList.contains('hud-bottom-active')).toBe(
            false
        );
        expect(document.body.classList.contains('has-client-subtitle')).toBe(
            false
        );

        renderer.setDeviceUiCapabilities?.({
            castLiteOnly: false,
            dpadInputSupported: false,
            touchInputSupported: false
        });
        expect(document.body.classList.contains('is-lite')).toBe(false);
        expect(document.body.classList.contains('is-touch')).toBe(false);
        expect(document.body.classList.contains('is-dpad')).toBe(false);
    });

    test('crossfades waiting ambient backdrops without dip-to-black and clears outgoing after 1300ms', () => {
        const renderer = createDomRenderer(document, true);
        const layer0 = getElement('#waiting-container-backdrop');
        const layer1 = getElement('#waiting-backdrop-alt');
        const readyText = getElement('#waiting-ready-text');
        const clock = getElement('#waiting-clock');
        const label = getElement('#waiting-label');
        const desc = getElement('#waiting-description');
        const statusChip = getElement('#status-chip');
        const statusChipText = getElement('#status-chip-text');

        renderer.render({
            ...BASE_VM,
            ambientClock: '08:05',
            locale: 'fr',
            waiting: { imageUrl: null, label: '', title: '' }
        });
        expect(document.body.classList.contains('is-branded-idle')).toBe(true);
        expect(layer0.style.backgroundImage).toBe('');
        expect(layer1.style.backgroundImage).toBe('');
        expect(readyText.textContent).toBe('Prêt à diffuser');
        expect(clock.textContent).toBe('08:05');
        expect(label.classList.contains('d-none')).toBe(true);
        expect(statusChip.classList.contains('d-none')).toBe(true);

        renderer.render({
            ...BASE_VM,
            ambientClock: '08:06',
            connectedSenderCount: 1,
            locale: 'en',
            waiting: {
                imageUrl: 'https://jf.local/bd-1.jpg',
                label: 'Continue Watching',
                title: 'First Show'
            }
        });
        expect(document.body.classList.contains('is-branded-idle')).toBe(false);
        expect(layer0.style.backgroundImage).toBe(
            'url("https://jf.local/bd-1.jpg")'
        );
        expect(layer0.classList.contains('backdropActive')).toBe(true);
        expect(layer1.classList.contains('backdropActive')).toBe(false);
        expect(label.textContent).toBe('Continue Watching');
        expect(label.classList.contains('d-none')).toBe(false);
        expect(desc.textContent).toBe('First Show');
        expect(statusChip.classList.contains('d-none')).toBe(false);
        expect(statusChip.classList.contains('chip-green')).toBe(true);
        expect(statusChipText.textContent).toBe('Ready to cast');

        renderer.render({
            ...BASE_VM,
            connectedSenderCount: 0,
            waiting: {
                imageUrl: 'https://jf.local/bd-2.jpg',
                label: 'Recently Added',
                title: 'Second Movie'
            }
        });
        expect(statusChip.classList.contains('chip-frost')).toBe(true);
        expect(layer1.style.backgroundImage).toBe(
            'url("https://jf.local/bd-2.jpg")'
        );
        expect(layer1.classList.contains('backdropActive')).toBe(true);
        expect(layer0.classList.contains('backdropActive')).toBe(false);
        expect(layer0.style.backgroundImage).toBe(
            'url("https://jf.local/bd-1.jpg")'
        );

        vi.advanceTimersByTime(1299);
        expect(layer0.style.backgroundImage).toBe(
            'url("https://jf.local/bd-1.jpg")'
        );

        vi.advanceTimersByTime(1);
        expect(layer0.style.backgroundImage).toBe('');

        renderer.render({
            ...BASE_VM,
            waiting: {
                imageUrl: 'https://jf.local/bd-3.jpg',
                label: '',
                title: 'Third Movie'
            }
        });
        expect(layer0.style.backgroundImage).toBe(
            'url("https://jf.local/bd-3.jpg")'
        );
        expect(layer1.style.backgroundImage).toBe(
            'url("https://jf.local/bd-2.jpg")'
        );

        renderer.render({
            ...BASE_VM,
            waiting: {
                imageUrl: 'https://jf.local/bd-4.jpg',
                label: '',
                title: 'Fourth Movie'
            }
        });
        expect(layer1.style.backgroundImage).toBe(
            'url("https://jf.local/bd-4.jpg")'
        );
        expect(layer0.style.backgroundImage).toBe(
            'url("https://jf.local/bd-3.jpg")'
        );

        vi.advanceTimersByTime(1300);
        expect(layer0.style.backgroundImage).toBe('');
        expect(layer1.style.backgroundImage).toBe(
            'url("https://jf.local/bd-4.jpg")'
        );

        renderer.render({
            ...BASE_VM,
            waiting: {
                imageUrl: 'javascript:alert(1)',
                label: '',
                title: ''
            }
        });
        expect(document.body.classList.contains('is-branded-idle')).toBe(true);
        expect(layer0.style.backgroundImage).toBe('');
        expect(layer1.style.backgroundImage).toBe('');
    });

    test('renders Stage 4 loading overlay with poster aspects, badges, ClearLogo rules, tagline, and recovery note', () => {
        const renderer = createDomRenderer(document, true);
        const backdrop = getElement('#loading-backdrop');
        const posterCard = getElement('#loading-poster-card');
        const posterImg = getImageElement('#loading-poster-img');
        const badges = getElement('#loading-badges');
        const clearLogo = getImageElement('#loading-clearlogo');
        const title = getElement('#loading-title');
        const tagline = getElement('#loading-tagline');
        const recoveryNote = getElement('#loading-recovery-note');

        renderer.render({
            ...BASE_VM,
            loading: BASE_LOADING,
            mode: 'loading'
        });
        expect(backdrop.style.backgroundImage).toBe(
            'url("https://jf.local/load-bd.jpg")'
        );
        expect(backdrop.classList.contains('is-pending')).toBe(false);
        expect(posterCard.classList.contains('aspect-portrait')).toBe(true);
        expect(posterCard.classList.contains('has-poster')).toBe(false);
        expect(getElement('#loading-media-noun').textContent).toBe('MOVIE');
        expect(posterImg.getAttribute('src')).toBe(
            'https://jf.local/load-poster.jpg'
        );
        expect(posterImg.classList.contains('is-loaded')).toBe(false);

        posterImg.dispatchEvent(new Event('load'));
        expect(posterCard.classList.contains('has-poster')).toBe(true);
        expect(posterImg.classList.contains('is-loaded')).toBe(true);

        renderer.render({
            ...BASE_VM,
            loading: {
                ...BASE_LOADING,
                title: 'Dune: Part Two (IMAX)'
            },
            mode: 'loading'
        });
        expect(posterImg.alt).toBe('Dune: Part Two (IMAX)');
        expect(clearLogo.alt).toBe('Dune: Part Two (IMAX)');
        expect(posterCard.classList.contains('has-poster')).toBe(true);
        expect(posterImg.classList.contains('is-loaded')).toBe(true);

        renderer.render({
            ...BASE_VM,
            loading: BASE_LOADING,
            mode: 'loading'
        });
        expect(badges.classList.contains('d-none')).toBe(false);
        expect(badges.children).toHaveLength(4);
        expect(badges.children[0]?.className).toBe(
            'loadingBadgePill is-accent'
        );
        expect(badges.children[1]?.className).toBe(
            'loadingBadgePill is-accent'
        );
        expect(badges.children[2]?.className).toBe('loadingBadgePill');
        expect(clearLogo.classList.contains('d-none')).toBe(false);
        expect(clearLogo.getAttribute('src')).toBe(
            'https://jf.local/load-logo.png'
        );
        expect(clearLogo.alt).toBe('Dune: Part Two');
        expect(title.classList.contains('d-none')).toBe(true);

        clearLogo.dispatchEvent(new Event('error'));
        expect(clearLogo.classList.contains('d-none')).toBe(true);
        expect(title.classList.contains('d-none')).toBe(false);

        renderer.render({
            ...BASE_VM,
            loading: {
                ...BASE_LOADING,
                statusLabel: 'Buffering…'
            },
            mode: 'loading'
        });
        expect(clearLogo.classList.contains('d-none')).toBe(true);
        expect(title.classList.contains('d-none')).toBe(false);

        renderer.render({
            ...BASE_VM,
            loading: {
                ...BASE_LOADING,
                logoUrl: 'https://jf.local/load-logo-v2.png',
                posterUrl: 'https://jf.local/load-poster-broken.jpg'
            },
            mode: 'loading'
        });
        expect(clearLogo.classList.contains('d-none')).toBe(false);
        expect(title.classList.contains('d-none')).toBe(true);
        expect(posterCard.classList.contains('has-poster')).toBe(false);
        expect(posterImg.classList.contains('is-loaded')).toBe(false);

        posterImg.dispatchEvent(new Event('error'));
        expect(posterCard.classList.contains('has-poster')).toBe(false);
        expect(posterImg.classList.contains('is-loaded')).toBe(false);

        Object.defineProperty(posterImg, 'complete', {
            configurable: true,
            value: true
        });
        Object.defineProperty(posterImg, 'naturalWidth', {
            configurable: true,
            value: 600
        });
        renderer.render({
            ...BASE_VM,
            loading: {
                ...BASE_LOADING,
                posterUrl: 'https://jf.local/load-poster-cached.jpg'
            },
            mode: 'loading'
        });
        expect(posterCard.classList.contains('has-poster')).toBe(true);
        expect(posterImg.classList.contains('is-loaded')).toBe(true);

        Object.defineProperty(posterImg, 'complete', {
            configurable: true,
            value: false
        });
        Object.defineProperty(posterImg, 'naturalWidth', {
            configurable: true,
            value: 0
        });
        expect(getElement('#loading-subtitle').textContent).toBe(
            '2024 • PG-13 • 2h 46m'
        );
        expect(tagline.classList.contains('d-none')).toBe(false);
        expect(tagline.textContent).toBe('Long live the fighters.');
        expect(getElement('#loading-status-label').textContent).toBe(
            'Loading movie…'
        );
        expect(recoveryNote.classList.contains('d-none')).toBe(true);

        renderer.render({
            ...BASE_VM,
            loading: {
                ...BASE_LOADING,
                aspect: 'wide',
                backdropUrl: null,
                badges: ['HDR10+', 'Atmos', 'FLAC'],
                isCinemaIntro: true,
                isLiveTv: true,
                mediaNoun: 'CINEMA INTRO',
                posterUrl: null,
                recoveryReason: 'Switched to H.264 stream',
                tagline: '',
                title: 'S1:E2: The Child'
            },
            locale: 'es',
            mode: 'loading'
        });
        expect(backdrop.style.backgroundImage).toBe('');
        expect(backdrop.classList.contains('is-pending')).toBe(true);
        expect(posterCard.classList.contains('aspect-wide')).toBe(true);
        expect(posterCard.classList.contains('aspect-portrait')).toBe(false);
        expect(posterCard.classList.contains('has-poster')).toBe(false);
        expect(posterImg.getAttribute('src')).toBeNull();
        expect(posterImg.classList.contains('is-loaded')).toBe(false);
        expect(badges.children).toHaveLength(5);
        expect(badges.children[0]?.className).toBe('loadingBadgePill is-live');
        expect(badges.children[0]?.textContent).toBe('EN VIVO');
        expect(badges.children[1]?.className).toBe('loadingBadgePill is-intro');
        expect(badges.children[1]?.textContent).toBe('CINEMA INTRO');
        expect(badges.children[2]?.className).toBe(
            'loadingBadgePill is-accent'
        );
        expect(badges.children[3]?.className).toBe(
            'loadingBadgePill is-accent'
        );
        expect(badges.children[4]?.className).toBe(
            'loadingBadgePill is-accent'
        );
        expect(clearLogo.classList.contains('d-none')).toBe(false);
        expect(title.classList.contains('d-none')).toBe(false);
        expect(title.textContent).toBe('S1:E2: The Child');
        expect(tagline.classList.contains('d-none')).toBe(true);
        expect(recoveryNote.classList.contains('d-none')).toBe(false);
        expect(recoveryNote.textContent).toBe('Switched to H.264 stream');

        renderer.render({
            ...BASE_VM,
            loading: {
                ...BASE_LOADING,
                aspect: 'square',
                badges: [],
                isCinemaIntro: false,
                isLiveTv: false,
                logoUrl: null,
                title: 'Track Title'
            },
            mode: 'loading'
        });
        expect(posterCard.classList.contains('aspect-square')).toBe(true);
        expect(badges.classList.contains('d-none')).toBe(true);
        expect(clearLogo.classList.contains('d-none')).toBe(true);
        expect(title.classList.contains('d-none')).toBe(false);

        const loadingOverlay = getElement('#loading-overlay');
        const transcodeReason = getElement('#loading-transcode-reason');

        renderer.render({
            ...BASE_VM,
            loading: {
                ...BASE_LOADING,
                aspect: 'wide',
                logoUrl: 'https://jf.local/show-logo.png',
                title: '',
                transcodeReasonLabel: 'Tone-mapping HDR → SDR'
            },
            mode: 'loading'
        });
        posterImg.dispatchEvent(new Event('load'));
        expect(title.classList.contains('d-none')).toBe(true);
        expect(backdrop.style.backgroundImage).toContain('load-bd.jpg');
        expect(backdrop.classList.contains('is-pending')).toBe(false);
        expect(posterImg.getAttribute('src')).toBe(
            'https://jf.local/load-poster.jpg'
        );
        expect(posterImg.classList.contains('is-loaded')).toBe(true);
        expect(clearLogo.getAttribute('src')).toBe(
            'https://jf.local/show-logo.png'
        );
        expect(clearLogo.classList.contains('d-none')).toBe(false);
        expect(transcodeReason.textContent).toBe('Tone-mapping HDR → SDR');
        expect(transcodeReason.classList.contains('d-none')).toBe(false);

        // Instant zero-raster unmount on loading -> playback (no dissolve class, no timers)
        renderer.render({
            ...BASE_VM,
            loading: null,
            mode: 'playback'
        });
        expect(document.body.classList.contains('playback')).toBe(true);
        expect(document.body.classList.contains('loading')).toBe(false);
        expect(loadingOverlay.classList.contains('is-dissolving')).toBe(false);
        expect(backdrop.style.backgroundImage).toBe('');
        expect(backdrop.classList.contains('is-pending')).toBe(true);
        expect(posterImg.getAttribute('src')).toBeNull();
        expect(posterImg.classList.contains('is-loaded')).toBe(false);
        expect(posterCard.classList.contains('has-poster')).toBe(false);
        expect(clearLogo.getAttribute('src')).toBeNull();
        expect(clearLogo.classList.contains('d-none')).toBe(true);
        expect(transcodeReason.textContent).toBe('');
        expect(transcodeReason.classList.contains('d-none')).toBe(true);

        // Subsequent playback renders remain clean and idempotent
        renderer.render({
            ...BASE_VM,
            loading: null,
            mode: 'playback'
        });
        expect(loadingOverlay.classList.contains('is-dissolving')).toBe(false);
        expect(backdrop.style.backgroundImage).toBe('');
        expect(backdrop.classList.contains('is-pending')).toBe(true);
        expect(posterImg.getAttribute('src')).toBeNull();
        expect(posterImg.classList.contains('is-loaded')).toBe(false);
        expect(clearLogo.getAttribute('src')).toBeNull();
        expect(clearLogo.classList.contains('d-none')).toBe(true);
        expect(transcodeReason.textContent).toBe('');
        expect(transcodeReason.classList.contains('d-none')).toBe(true);

        // Instant unmount and texture cleanup on loading -> waiting as well
        renderer.render({
            ...BASE_VM,
            loading: {
                ...BASE_LOADING,
                transcodeReasonLabel: 'Converting TrueHD → AAC'
            },
            mode: 'loading'
        });
        expect(backdrop.style.backgroundImage).toContain('load-bd.jpg');
        expect(backdrop.classList.contains('is-pending')).toBe(false);
        expect(posterImg.getAttribute('src')).toBe(
            'https://jf.local/load-poster.jpg'
        );
        expect(clearLogo.getAttribute('src')).toBe(
            'https://jf.local/load-logo.png'
        );
        expect(transcodeReason.textContent).toBe('Converting TrueHD → AAC');

        renderer.render({
            ...BASE_VM,
            loading: null,
            mode: 'waiting'
        });
        expect(document.body.classList.contains('waiting')).toBe(true);
        expect(loadingOverlay.classList.contains('is-dissolving')).toBe(false);
        expect(backdrop.style.backgroundImage).toBe('');
        expect(backdrop.classList.contains('is-pending')).toBe(true);
        expect(posterImg.getAttribute('src')).toBeNull();
        expect(posterImg.classList.contains('is-loaded')).toBe(false);
        expect(clearLogo.getAttribute('src')).toBeNull();
        expect(clearLogo.classList.contains('d-none')).toBe(true);
        expect(transcodeReason.textContent).toBe('');
        expect(transcodeReason.classList.contains('d-none')).toBe(true);
    });

    test('renders Details screen skeleton, refreshing state, dual-layer backdrops (550ms), aspects, ratings, and indicators', () => {
        const renderer = createDomRenderer(document, true);
        const detailContent = getElement('.detailContent');
        const skeleton = getElement('#details-skeleton');
        const backdropA = getElement('#details-backdrop-a');
        const backdropB = getElement('#details-backdrop-b');
        const detailImage = getElement('.detailImage');
        const detailLogo = getElement('.detailLogo');
        const detailTagline = getElement('#detail-tagline');
        const progressBar = getProgressElement('.itemProgressBar');

        renderer.render({
            ...BASE_VM,
            details: null,
            detailsLoading: true,
            locale: 'de',
            mode: 'details'
        });
        expect(detailContent.classList.contains('is-skeleton')).toBe(true);
        expect(detailContent.classList.contains('is-refreshing')).toBe(false);
        expect(skeleton.classList.contains('d-none')).toBe(false);
        expect(
            getElement('#details-skeleton .detailsSkeletonLabel').textContent
        ).toBe('Details werden geladen…');
        expect(backdropA.style.backgroundImage).toBe('');

        renderer.render({
            ...BASE_VM,
            details: BASE_DETAILS,
            detailsLoading: false,
            mode: 'details'
        });
        expect(detailContent.classList.contains('is-skeleton')).toBe(false);
        expect(detailContent.classList.contains('is-refreshing')).toBe(false);
        expect(skeleton.classList.contains('d-none')).toBe(true);
        expect(backdropA.style.backgroundImage).toBe(
            'url("https://jf.local/det-bd.jpg")'
        );
        expect(backdropA.classList.contains('backdropActive')).toBe(true);
        expect(detailImage.classList.contains('aspect-portrait')).toBe(true);
        expect(detailImage.style.backgroundImage).toBe(
            'url("https://jf.local/poster.jpg")'
        );
        expect(detailLogo.classList.contains('d-none')).toBe(false);
        expect(detailLogo.style.backgroundImage).toBe(
            'url("https://jf.local/logo.png")'
        );
        expect(detailTagline.classList.contains('d-none')).toBe(false);
        expect(detailTagline.textContent).toBe('Long live the fighters.');
        expect(getElement('.displayName').textContent).toBe('Dune: Part Two');
        expect(getElement('#star-rating-value').textContent).toBe('8.7');
        expect(getElement('#critic-rating').classList.contains('fresh')).toBe(
            true
        );
        expect(getElement('#played-indicator-value').textContent).toBe('4');
        expect(progressBar.value).toBe(65);

        renderer.render({
            ...BASE_VM,
            details: {
                ...BASE_DETAILS,
                aspect: 'wide',
                backdropUrl: 'https://jf.local/det-bd-2.jpg',
                communityRating: null,
                criticRating: '42',
                criticVerdict: 'rotten',
                isLoading: true,
                logoUrl: null,
                playedIndicator: { kind: 'played' },
                progressBar: { percentage: 0, visible: false },
                tagline: ''
            },
            mode: 'details'
        });
        expect(detailContent.classList.contains('is-refreshing')).toBe(true);
        expect(backdropB.style.backgroundImage).toBe(
            'url("https://jf.local/det-bd-2.jpg")'
        );
        expect(backdropB.classList.contains('backdropActive')).toBe(true);
        expect(backdropA.classList.contains('backdropActive')).toBe(false);
        expect(backdropA.style.backgroundImage).toBe(
            'url("https://jf.local/det-bd.jpg")'
        );

        vi.advanceTimersByTime(550);
        expect(backdropA.style.backgroundImage).toBe('');

        expect(detailImage.classList.contains('aspect-wide')).toBe(true);
        expect(detailLogo.classList.contains('d-none')).toBe(true);
        expect(detailTagline.classList.contains('d-none')).toBe(true);
        expect(getElement('#star-rating').classList.contains('d-none')).toBe(
            true
        );
        expect(getElement('#critic-rating').classList.contains('rotten')).toBe(
            true
        );
        expect(
            getElement('#played-indicator-ok').classList.contains('d-none')
        ).toBe(false);
        expect(
            getElement('#played-indicator-value').classList.contains('d-none')
        ).toBe(true);

        renderer.render({
            ...BASE_VM,
            details: {
                ...BASE_DETAILS,
                aspect: 'square',
                criticRating: null,
                criticVerdict: null,
                isLoading: false,
                playedIndicator: { kind: 'hidden' }
            },
            detailsLoading: true,
            mode: 'playback'
        });
        expect(detailContent.classList.contains('is-refreshing')).toBe(true);
        expect(backdropA.style.backgroundImage).toBe('');
        expect(backdropB.style.backgroundImage).toBe('');
        expect(detailImage.style.backgroundImage).toBe('');
        expect(detailLogo.style.backgroundImage).toBe('');
        expect(detailLogo.classList.contains('d-none')).toBe(true);
        expect(getElement('#critic-rating').classList.contains('d-none')).toBe(
            true
        );
        expect(
            getElement('#played-indicator-ok').classList.contains('d-none')
        ).toBe(true);
        expect(
            getElement('#played-indicator-value').classList.contains('d-none')
        ).toBe(true);

        // Re-entering details mode restores detailImage and detailLogo cleanly
        renderer.render({
            ...BASE_VM,
            details: BASE_DETAILS,
            detailsLoading: false,
            mode: 'details'
        });
        expect(detailImage.style.backgroundImage).toBe(
            'url("https://jf.local/poster.jpg")'
        );
        expect(detailLogo.style.backgroundImage).toBe(
            'url("https://jf.local/logo.png")'
        );
        expect(detailLogo.classList.contains('d-none')).toBe(false);
    });

    test('renders playback Pause HUD, Live TV EPG bar, Rebuffer Capsule, Status Chip priority, and subtitle lift', () => {
        const renderer = createDomRenderer(document, true);
        const pauseHud = getElement('#pause-hud');
        const pauseLogo = getImageElement('#pause-logo');
        const liveTvBar = getElement('#livetv-bar');
        const liveTvLogo = getImageElement('#livetv-logo');
        const liveTvLogoWrap = getElement('.liveTvLogoWrap');
        const liveTvProgressRow = getElement('.liveTvProgressRow');
        const liveTvLivePill = getElement('#livetv-live-pill');
        const rebufferScrim = getElement('#rebuffer-scrim');
        const rebufferCapsule = getElement('#rebuffer-capsule');
        const statusChip = getElement('#status-chip');
        const statusChipText = getElement('#status-chip-text');

        renderer.render({
            ...BASE_VM,
            ambientClock: '22:15',
            cinemaIntroBanner: 'Cinema Intro · Up next: Dune',
            isMuted: true,
            liveTv: BASE_LIVE_TV,
            mode: 'playback',
            pauseHud: BASE_PAUSE_HUD,
            rebufferCapsule: BASE_REBUFFER
        });

        expect(
            getElement('#video-player').style.getPropertyValue(
                '--background-image'
            )
        ).toBe('');

        expect(pauseHud.classList.contains('d-none')).toBe(false);
        expect(pauseHud.classList.contains('is-dimmed')).toBe(false);
        expect(pauseLogo.classList.contains('d-none')).toBe(false);
        expect(pauseLogo.getAttribute('src')).toBe(
            'https://jf.local/pause-logo.png'
        );
        expect(getElement('#pause-title').textContent).toBe('Dune: Part Two');
        expect(getElement('#pause-subtitle').textContent).toBe('2024 • PG-13');
        expect(getElement('#pause-chapter').classList.contains('d-none')).toBe(
            false
        );
        expect(getElement('#pause-chapter').textContent).toBe(
            'Chapter 4: The Desert'
        );
        expect(
            getElement('#pause-rate-badge').classList.contains('d-none')
        ).toBe(false);
        expect(getElement('#pause-rate-badge').textContent).toBe('1.5x');
        expect(getElement('#pause-position').textContent).toBe('42:10');
        expect(getElement('#pause-progress-fill').style.width).toBe('25%');
        expect(getElement('#pause-duration').textContent).toBe('2:46:00');
        expect(getElement('#pause-dim-title').textContent).toBe(
            'Dune: Part Two'
        );
        expect(getElement('#pause-dim-clock').textContent).toBe('22:15');

        expect(liveTvBar.classList.contains('d-none')).toBe(false);
        expect(liveTvLogo.classList.contains('d-none')).toBe(false);
        expect(liveTvLogoWrap.classList.contains('d-none')).toBe(false);
        expect(liveTvProgressRow.classList.contains('d-none')).toBe(false);
        expect(liveTvLogo.getAttribute('src')).toBe(
            'https://jf.local/ch-logo.png'
        );
        expect(liveTvLivePill.querySelector('.liveDot')).not.toBeNull();
        expect(liveTvLivePill.textContent).toBe('LIVE');
        expect(
            getElement('#livetv-channel-number').classList.contains('d-none')
        ).toBe(false);
        expect(getElement('#livetv-channel-number').textContent).toBe('42');
        expect(getElement('#livetv-channel-name').textContent).toBe(
            'Discovery HD'
        );
        expect(getElement('#livetv-program-title').textContent).toBe(
            'Planet Earth III'
        );
        expect(getElement('#livetv-time-range').textContent).toBe(
            '20:00 – 21:00'
        );
        expect(getElement('#livetv-progress-fill').style.width).toBe('60%');

        expect(rebufferScrim.classList.contains('d-none')).toBe(false);
        expect(rebufferCapsule.classList.contains('capsule-frost')).toBe(true);
        expect(getElement('#rebuffer-badge').classList.contains('d-none')).toBe(
            true
        );
        expect(getElement('#rebuffer-label').textContent).toBe('Buffering…');
        expect(
            getElement('#rebuffer-sublabel').classList.contains('d-none')
        ).toBe(true);

        expect(statusChip.classList.contains('d-none')).toBe(false);
        expect(statusChip.classList.contains('chip-violet')).toBe(true);
        expect(statusChipText.textContent).toBe('Cinema Intro · Up next: Dune');

        pauseLogo.dispatchEvent(new Event('error'));
        expect(pauseLogo.classList.contains('d-none')).toBe(true);

        liveTvLogo.dispatchEvent(new Event('error'));
        expect(liveTvLogo.classList.contains('d-none')).toBe(true);
        expect(liveTvLogoWrap.classList.contains('d-none')).toBe(true);

        renderer.render({
            ...BASE_VM,
            cinemaIntroBanner: null,
            isMuted: true,
            liveTv: {
                ...BASE_LIVE_TV,
                channelLogoUrl: null,
                channelNumber: null,
                isLive: false,
                programProgressPercent: null,
                programTimeRange: ''
            },
            locale: 'fr',
            mode: 'playback',
            pauseHud: {
                ...BASE_PAUSE_HUD,
                chapterName: null,
                isDimmed: true,
                isLive: true,
                isSyncPlay: true,
                logoUrl: null,
                playbackRateLabel: null
            },
            rebufferCapsule: {
                accent: 'violet',
                badge: 'SYNCPLAY',
                label: 'Syncing…',
                sublabel: 'Waiting for host'
            }
        });
        expect(statusChip.classList.contains('d-none')).toBe(true);
        expect(pauseHud.classList.contains('is-dimmed')).toBe(true);
        expect(pauseLogo.classList.contains('d-none')).toBe(true);
        expect(getElement('#pause-chapter').classList.contains('d-none')).toBe(
            true
        );
        expect(
            getElement('#pause-rate-badge').classList.contains('d-none')
        ).toBe(true);
        expect(
            getElement('#pause-progress-track').classList.contains('d-none')
        ).toBe(true);
        expect(liveTvLogo.classList.contains('d-none')).toBe(true);
        expect(liveTvLogoWrap.classList.contains('d-none')).toBe(true);
        expect(liveTvProgressRow.classList.contains('d-none')).toBe(true);
        expect(liveTvLivePill.classList.contains('d-none')).toBe(true);
        expect(liveTvLivePill.textContent).toBe('DIRECT');
        expect(
            getElement('#livetv-channel-number').classList.contains('d-none')
        ).toBe(true);
        expect(getElement('#livetv-progress-fill').style.width).toBe('0%');
        expect(rebufferCapsule.classList.contains('capsule-violet')).toBe(true);
        expect(getElement('#rebuffer-badge').classList.contains('d-none')).toBe(
            false
        );
        expect(getElement('#rebuffer-badge').textContent).toBe('SYNCPLAY');
        expect(
            getElement('#rebuffer-sublabel').classList.contains('d-none')
        ).toBe(false);
        expect(getElement('#rebuffer-sublabel').textContent).toBe(
            'Waiting for host'
        );

        renderer.render({
            ...BASE_VM,
            cinemaIntroBanner: null,
            isMuted: true,
            liveTv: {
                ...BASE_LIVE_TV,
                channelLogoUrl: 'https://jf.local/ch-logo-2.png',
                programProgressPercent: null,
                programTimeRange: '21:00 – 22:00'
            },
            locale: 'fr',
            mode: 'playback',
            pauseHud: {
                ...BASE_PAUSE_HUD,
                isDimmed: false
            }
        });
        expect(statusChip.classList.contains('d-none')).toBe(false);
        expect(statusChip.classList.contains('chip-amber')).toBe(true);
        expect(statusChipText.textContent).toBe('Muet');
        expect(liveTvLogoWrap.classList.contains('d-none')).toBe(false);
        expect(liveTvProgressRow.classList.contains('d-none')).toBe(false);

        renderer.render({
            ...BASE_VM,
            isMuted: false,
            mode: 'playback',
            pauseHud: { ...BASE_PAUSE_HUD, isSyncPlay: true },
            rebufferCapsule: {
                accent: 'amber',
                badge: null,
                label: 'Optimizing stream…',
                sublabel: 'H.264 fallback'
            }
        });
        expect(statusChip.classList.contains('chip-violet')).toBe(true);
        expect(statusChipText.textContent).toBe('SyncPlay Active');
        expect(rebufferCapsule.classList.contains('capsule-amber')).toBe(true);

        renderer.render({
            ...BASE_VM,
            mode: 'playback',
            pauseHud: BASE_PAUSE_HUD
        });
        expect(statusChip.classList.contains('chip-frost')).toBe(true);
        expect(statusChipText.textContent).toBe('Paused');

        renderer.render({
            ...BASE_VM,
            liveTv: BASE_LIVE_TV,
            mode: 'playback',
            pauseHud: null
        });
        expect(statusChip.classList.contains('chip-red')).toBe(true);
        expect(statusChipText.textContent).toBe('LIVE');
        expect(document.body.classList.contains('hud-bottom-active')).toBe(
            true
        );

        renderer.render({
            ...BASE_VM,
            mode: 'playback',
            segmentToast: 'Skipped Intro'
        });
        expect(statusChip.classList.contains('d-none')).toBe(true);
        expect(document.body.classList.contains('hud-bottom-active')).toBe(
            true
        );

        renderer.render({
            ...BASE_VM,
            mode: 'playback',
            trickplay: BASE_TRICKPLAY
        });
        expect(document.body.classList.contains('hud-bottom-active')).toBe(
            true
        );

        renderer.render({
            ...BASE_VM,
            mode: 'playback',
            upNext: BASE_UP_NEXT
        });
        expect(document.body.classList.contains('hud-bottom-active')).toBe(
            true
        );

        renderer.render({
            ...BASE_VM,
            mode: 'playback'
        });
        expect(document.body.classList.contains('hud-bottom-active')).toBe(
            false
        );
        expect(pauseHud.classList.contains('d-none')).toBe(true);
        expect(liveTvBar.classList.contains('d-none')).toBe(true);
        expect(rebufferScrim.classList.contains('d-none')).toBe(true);
    });

    test('renders Music overlay with dual-layer crossfade (650ms/450ms), lyric roll, repeat pills, and XSS-safe queue preview', () => {
        const renderer = createDomRenderer(document, true);
        const bg0 = getElement('#music-backdrop');
        const bg1 = getElement('#music-backdrop-alt');
        const cover0 = getElement('#music-cover');
        const cover1 = getElement('#music-cover-alt');
        const musicContent = getElement('.musicContent');
        const activeLyric = getElement('#music-lyric-active');
        const musicLyrics = getElement('.musicLyrics');
        const queuePanel = getElement('#music-queue-panel');
        const queueList = getElement('#music-queue-list');
        const progress = getProgressElement('#music-progress');

        renderer.render({
            ...BASE_VM,
            ambientClock: '23:10',
            mode: 'music',
            music: { ...BASE_MUSIC, repeatMode: 'RepeatOne' }
        });
        expect(getElement('#waiting-clock').textContent).toBe('23:10');
        expect(bg0.style.backgroundImage).toBe(
            'url("https://jf.local/album.jpg")'
        );
        expect(cover0.style.backgroundImage).toBe(
            'url("https://jf.local/album.jpg")'
        );
        expect(musicContent.classList.contains('is-centered')).toBe(false);
        expect(getElement('#music-track-counter').textContent).toBe(
            'Track 1 of 13'
        );
        expect(getElement('#music-repeat-pill').textContent).toBe('Repeat One');
        expect(getElement('#music-year').textContent).toBe('2013');
        expect(getElement('#music-badge').textContent).toBe(
            'FLAC • 96 kHz • 24-bit'
        );
        expect(progress.value).toBe(36);
        expect(musicLyrics.classList.contains('d-none')).toBe(false);
        expect(activeLyric.textContent).toBe('Give life back to music');
        expect(activeLyric.classList.contains('lyric-enter')).toBe(true);
        expect(queuePanel.classList.contains('d-none')).toBe(true);

        const offsetWidthSpy = vi.spyOn(activeLyric, 'offsetWidth', 'get');
        const removeSpy = vi.spyOn(activeLyric.classList, 'remove');

        renderer.render({
            ...BASE_VM,
            mode: 'music',
            music: {
                ...BASE_MUSIC,
                artworkUrl: 'https://jf.local/album-next.jpg',
                isBuffering: true,
                isDimmed: true,
                isPaused: true,
                lyrics: {
                    active: 'Let the music in tonight',
                    next: 'Turn on the radio',
                    previous: 'Give life back to music',
                    synced: true
                },
                repeatMode: 'RepeatAll'
            }
        });
        expect(offsetWidthSpy).not.toHaveBeenCalled();
        expect(removeSpy).toHaveBeenCalledWith('lyric-enter');
        expect(activeLyric.classList.contains('lyric-enter')).toBe(false);
        expect(activeLyric.classList.contains('lyric-enter-alt')).toBe(true);

        renderer.render({
            ...BASE_VM,
            mode: 'music',
            music: {
                ...BASE_MUSIC,
                artworkUrl: 'https://jf.local/album-next.jpg',
                isBuffering: true,
                isDimmed: true,
                isPaused: true,
                lyrics: {
                    active: 'Turn on the radio',
                    next: '',
                    previous: 'Let the music in tonight',
                    synced: true
                },
                repeatMode: 'RepeatAll'
            }
        });
        expect(offsetWidthSpy).not.toHaveBeenCalled();
        expect(activeLyric.classList.contains('lyric-enter')).toBe(true);
        expect(activeLyric.classList.contains('lyric-enter-alt')).toBe(false);
        expect(musicContent.classList.contains('is-paused')).toBe(true);
        expect(musicContent.classList.contains('is-dimmed')).toBe(true);
        expect(
            getElement('#music-pause-badge').classList.contains('d-none')
        ).toBe(false);
        expect(
            getElement('#music-paused-pill').classList.contains('d-none')
        ).toBe(false);
        expect(
            getElement('#music-buffering-row').classList.contains('d-none')
        ).toBe(false);
        expect(getElement('#music-repeat-pill').textContent).toBe('Repeat All');

        expect(bg1.style.backgroundImage).toBe(
            'url("https://jf.local/album-next.jpg")'
        );
        expect(bg0.style.backgroundImage).toBe(
            'url("https://jf.local/album.jpg")'
        );
        expect(cover1.style.backgroundImage).toBe(
            'url("https://jf.local/album-next.jpg")'
        );
        expect(cover0.style.backgroundImage).toBe(
            'url("https://jf.local/album.jpg")'
        );

        vi.advanceTimersByTime(450);
        expect(cover0.style.backgroundImage).toBe('');
        expect(bg0.style.backgroundImage).toBe(
            'url("https://jf.local/album.jpg")'
        );

        vi.advanceTimersByTime(200);
        expect(bg0.style.backgroundImage).toBe('');

        renderer.render({
            ...BASE_VM,
            mode: 'music',
            music: {
                ...BASE_MUSIC,
                lyrics: null,
                progressPercent: Number.NaN,
                repeatMode: 'RepeatNone',
                trackCounter: null,
                upcomingTracks: [
                    {
                        artist: '<b>Artist</b>',
                        artworkUrl: 'https://jf.local/q1.jpg',
                        durationLabel: '4:10',
                        title: '<script>xss()</script>'
                    },
                    {
                        artist: 'No Art',
                        artworkUrl: null,
                        durationLabel: '3:00',
                        title: 'Plain Track'
                    }
                ],
                year: ''
            }
        });
        expect(progress.value).toBe(0);
        expect(musicLyrics.classList.contains('d-none')).toBe(true);
        expect(activeLyric.classList.contains('lyric-enter')).toBe(false);
        expect(activeLyric.classList.contains('lyric-enter-alt')).toBe(false);
        expect(queuePanel.classList.contains('d-none')).toBe(false);
        expect(queueList.children).toHaveLength(2);
        expect(queueList.querySelectorAll('script')).toHaveLength(0);
        expect(queueList.querySelector('.musicQueueTitle')?.textContent).toBe(
            '<script>xss()</script>'
        );
        expect(
            queueList.querySelector<HTMLElement>('.musicQueueThumb')?.style
                .backgroundImage
        ).toBe('url("https://jf.local/q1.jpg")');
        expect(
            getElement('#music-repeat-pill').classList.contains('d-none')
        ).toBe(true);
        expect(
            getElement('#music-track-counter').classList.contains('d-none')
        ).toBe(true);
        expect(getElement('#music-year').classList.contains('d-none')).toBe(
            true
        );

        renderer.render({
            ...BASE_VM,
            mode: 'music',
            music: {
                ...BASE_MUSIC,
                audioBadge: '',
                lyrics: null,
                upcomingTracks: []
            }
        });
        expect(musicContent.classList.contains('is-centered')).toBe(true);
        expect(queuePanel.classList.contains('d-none')).toBe(true);
        expect(getElement('#music-badge').classList.contains('d-none')).toBe(
            true
        );

        renderer.render({
            ...BASE_VM,
            mode: 'waiting',
            music: null
        });
        expect(bg0.style.backgroundImage).toBe('');
        expect(bg1.style.backgroundImage).toBe('');
        expect(cover0.style.backgroundImage).toBe('');
        expect(cover1.style.backgroundImage).toBe('');
    });

    test('renders Audiobook overlay including chapter progress, speed pill rules, pause/dim/buffering, and leave cleanup', () => {
        const renderer = createDomRenderer(document, true);
        const content = getElement('.audiobookContent');
        const speedPill = getElement('#audiobook-speed-pill');
        const chapterCard = getElement('#audiobook-chapter-card');
        const chapterFill = getElement('#audiobook-chapter-progress');
        const progress = getProgressElement('#audiobook-progress');

        renderer.render({
            ...BASE_VM,
            audiobook: BASE_AUDIOBOOK,
            locale: 'de',
            mode: 'audiobook'
        });
        expect(getElement('#audiobook-backdrop').style.backgroundImage).toBe(
            'url("https://jf.local/book-cover.jpg")'
        );
        expect(getElement('#audiobook-cover').style.backgroundImage).toBe(
            'url("https://jf.local/book-cover.jpg")'
        );
        expect(getElement('#audiobook-pill').textContent).toBe('Hörbuch');
        expect(speedPill.classList.contains('d-none')).toBe(false);
        expect(speedPill.textContent).toBe('1.25x');
        expect(getElement('#audiobook-title').textContent).toBe('Dune');
        expect(getElement('#audiobook-author').textContent).toBe(
            'Frank Herbert'
        );
        expect(chapterCard.classList.contains('d-none')).toBe(false);
        expect(getElement('#audiobook-chapter-name').textContent).toBe(
            'Chapter 3: Arrakis'
        );
        expect(chapterFill.style.width).toBe('45%');
        expect(progress.value).toBe(15);
        expect(getElement('#audiobook-remaining').textContent).toBe(
            '17h 48m remaining'
        );

        renderer.render({
            ...BASE_VM,
            audiobook: {
                ...BASE_AUDIOBOOK,
                chapterName: null,
                chapterProgressPercent: null,
                isBuffering: true,
                isDimmed: true,
                isPaused: true,
                speedLabel: '1x'
            },
            mode: 'audiobook'
        });
        expect(content.classList.contains('is-paused')).toBe(true);
        expect(content.classList.contains('is-dimmed')).toBe(true);
        expect(
            getElement('#audiobook-pause-badge').classList.contains('d-none')
        ).toBe(false);
        expect(
            getElement('#audiobook-buffering-row').classList.contains('d-none')
        ).toBe(false);
        expect(speedPill.classList.contains('d-none')).toBe(true);
        expect(chapterCard.classList.contains('d-none')).toBe(true);
        expect(chapterFill.style.width).toBe('0%');

        renderer.render({
            ...BASE_VM,
            audiobook: null,
            mode: 'waiting'
        });
        expect(getElement('#audiobook-backdrop').style.backgroundImage).toBe(
            ''
        );
        expect(getElement('#audiobook-cover').style.backgroundImage).toBe('');
    });

    test('renders Photo Viewer dual-layer crossfade (950ms), Ken Burns on active foreground img, and caption bar', () => {
        const renderer = createDomRenderer(document, true);
        const bgA = getElement('#photo-bg-a');
        const bgB = getElement('#photo-bg-b');
        const fgA = getImageElement('#photo-fg-a');
        const fgB = getImageElement('#photo-fg-b');
        const captionBar = getElement('#photo-caption-bar');
        const statePill = getElement('#photo-state-pill');

        renderer.render({
            ...BASE_VM,
            mode: 'photo',
            photo: BASE_PHOTO
        });
        expect(bgA.style.backgroundImage).toBe(
            'url("https://jf.local/photo-1.jpg")'
        );
        expect(bgA.classList.contains('photoActive')).toBe(true);
        expect(fgA.getAttribute('src')).toBe('https://jf.local/photo-1.jpg');
        expect(fgA.classList.contains('photoActive')).toBe(true);
        expect(fgA.classList.contains('ken-burns')).toBe(true);
        expect(fgB.classList.contains('ken-burns')).toBe(false);
        expect(captionBar.classList.contains('d-none')).toBe(false);
        expect(getElement('#photo-title').textContent).toBe(
            'Sunrise over Matterhorn'
        );
        expect(getElement('#photo-album').textContent).toBe('Alps 2025');
        expect(getElement('#photo-date').textContent).toBe('14 Jul 2025');
        expect(getElement('#photo-index').textContent).toBe('1 / 12');
        expect(statePill.classList.contains('d-none')).toBe(true);

        renderer.render({
            ...BASE_VM,
            mode: 'photo',
            photo: {
                ...BASE_PHOTO,
                captionVisible: false,
                imageUrl: 'https://jf.local/photo-2.jpg',
                indexLabel: '2 / 12',
                isPaused: true,
                kenBurns: true
            }
        });
        expect(bgB.style.backgroundImage).toBe(
            'url("https://jf.local/photo-2.jpg")'
        );
        expect(bgB.classList.contains('photoActive')).toBe(true);
        expect(bgA.style.backgroundImage).toBe(
            'url("https://jf.local/photo-1.jpg")'
        );
        expect(fgB.getAttribute('src')).toBe('https://jf.local/photo-2.jpg');
        expect(fgB.classList.contains('photoActive')).toBe(true);
        expect(fgB.classList.contains('ken-burns')).toBe(true);
        expect(fgA.classList.contains('ken-burns')).toBe(true);
        expect(fgA.getAttribute('src')).toBe('https://jf.local/photo-1.jpg');
        expect(captionBar.classList.contains('d-none')).toBe(true);
        expect(statePill.classList.contains('d-none')).toBe(false);
        expect(statePill.textContent).toBe('Paused');

        vi.advanceTimersByTime(950);
        expect(bgA.style.backgroundImage).toBe('');
        expect(fgA.getAttribute('src')).toBeNull();
        expect(fgA.classList.contains('ken-burns')).toBe(false);

        renderer.render({
            ...BASE_VM,
            mode: 'photo',
            photo: {
                ...BASE_PHOTO,
                imageUrl: 'https://jf.local/photo-3.jpg',
                indexLabel: '3 / 12',
                kenBurns: true
            }
        });
        expect(fgA.getAttribute('src')).toBe('https://jf.local/photo-3.jpg');
        expect(fgA.classList.contains('ken-burns')).toBe(true);
        expect(fgB.classList.contains('ken-burns')).toBe(true);

        vi.advanceTimersByTime(950);
        expect(fgB.getAttribute('src')).toBeNull();
        expect(fgB.classList.contains('ken-burns')).toBe(false);

        renderer.render({
            ...BASE_VM,
            mode: 'photo',
            photo: {
                ...BASE_PHOTO,
                imageUrl: 'https://jf.local/photo-3.jpg',
                kenBurns: false
            }
        });
        expect(fgA.classList.contains('ken-burns')).toBe(false);

        renderer.render({
            ...BASE_VM,
            mode: 'photo',
            photo: {
                ...BASE_PHOTO,
                imageUrl: 'https://jf.local/photo-3.jpg',
                kenBurns: false
            }
        });
        expect(fgA.classList.contains('ken-burns')).toBe(false);

        renderer.render({
            ...BASE_VM,
            mode: 'photo',
            photo: {
                ...BASE_PHOTO,
                imageUrl: 'javascript:alert(1)',
                kenBurns: true
            }
        });
        expect(bgA.style.backgroundImage).toBe('');
        expect(bgB.style.backgroundImage).toBe('');
        expect(fgA.getAttribute('src')).toBeNull();
        expect(fgB.getAttribute('src')).toBeNull();
        expect(fgA.classList.contains('ken-burns')).toBe(false);
        expect(fgB.classList.contains('ken-burns')).toBe(false);

        renderer.render({
            ...BASE_VM,
            mode: 'waiting',
            photo: null
        });
        expect(bgA.style.backgroundImage).toBe('');
        expect(bgB.style.backgroundImage).toBe('');
        expect(fgA.getAttribute('src')).toBeNull();
        expect(fgB.getAttribute('src')).toBeNull();
    });

    test('renders SyncPlay Watch Party lobby with XSS-safe participant chips and optional item preview', () => {
        const renderer = createDomRenderer(document, true);
        const participants = getElement('#syncplay-participants');
        const preview = getElement('#syncplay-item-preview');

        renderer.render({
            ...BASE_VM,
            mode: 'syncplay_lobby',
            syncPlayLobby: {
                ...BASE_SYNCPLAY_LOBBY,
                participants: ['Alice', '<img src=x onerror=alert(1)>']
            }
        });
        expect(getElement('#syncplay-backdrop').style.backgroundImage).toBe(
            'url("https://jf.local/sp-bd.jpg")'
        );
        expect(getElement('#syncplay-eyebrow').textContent).toBe(
            'SyncPlay · Watch Party'
        );
        expect(getElement('#syncplay-group-name').textContent).toBe(
            'Friday Movie Night'
        );
        expect(participants.classList.contains('d-none')).toBe(false);
        expect(participants.children).toHaveLength(2);
        expect(participants.querySelectorAll('img')).toHaveLength(0);
        expect(participants.children[1]?.textContent).toBe(
            '<img src=x onerror=alert(1)>'
        );
        expect(preview.classList.contains('d-none')).toBe(false);
        expect(getElement('#syncplay-item-title').textContent).toBe(
            'Dune: Part Two'
        );
        expect(getElement('#syncplay-item-subtitle').textContent).toBe(
            '2024 • 2h 46m'
        );
        expect(getElement('#syncplay-status').textContent).toBe(
            'Waiting for watch party…'
        );

        renderer.render({
            ...BASE_VM,
            mode: 'syncplay_lobby',
            syncPlayLobby: {
                ...BASE_SYNCPLAY_LOBBY,
                itemTitle: null,
                participants: []
            }
        });
        expect(participants.classList.contains('d-none')).toBe(true);
        expect(preview.classList.contains('d-none')).toBe(true);

        renderer.render({
            ...BASE_VM,
            mode: 'waiting',
            syncPlayLobby: null
        });
        expect(getElement('#syncplay-backdrop').style.backgroundImage).toBe('');
    });

    test('renders structured Error screen for all 4 kinds, countdown variants, XSS-safe steps, and suppresses #error-toast in error mode', () => {
        const renderer = createDomRenderer(document, true);
        const errorScreen = getElement('#error-screen');
        const errorCard = getElement('#error-card');
        const steps = getElement('#error-steps');
        const loaderRow = getElement('#error-loader-row');
        const countdown = getElement('#error-countdown');
        const errorToast = getElement('#error-toast');

        renderer.render({
            ...BASE_VM,
            errorBanner: 'Should stay hidden in error mode',
            errorCountdownSec: 15,
            mode: 'error',
            recoveryError: {
                ...BASE_ERROR,
                steps: ['Step 1', '<script>evil()</script>']
            }
        });
        expect(errorToast.classList.contains('d-none')).toBe(true);
        expect(errorScreen.classList.contains('err-network')).toBe(true);
        expect(errorScreen.classList.contains('err-fatal')).toBe(false);
        expect(errorCard.classList.contains('err-network')).toBe(true);
        expect(
            getElement('#error-item-chip').classList.contains('d-none')
        ).toBe(false);
        expect(getElement('#error-item-chip').textContent).toBe(
            'Dune: Part Two'
        );
        expect(getElement('#error-headline').textContent).toBe(
            'Having trouble reaching Jellyfin'
        );
        expect(steps.classList.contains('d-none')).toBe(false);
        expect(steps.children).toHaveLength(2);
        expect(steps.querySelectorAll('script')).toHaveLength(0);
        expect(steps.children[1]?.textContent).toBe('<script>evil()</script>');
        expect(loaderRow.classList.contains('d-none')).toBe(false);
        expect(countdown.textContent).toBe(
            'Retrying automatically in 15s… (Attempt 1 of 3)'
        );
        expect(
            getElement('#error-tech-footer').classList.contains('d-none')
        ).toBe(false);
        expect(getElement('#error-tech-footer').textContent).toBe(
            'jf.local · ConnectionError'
        );

        renderer.render({
            ...BASE_VM,
            errorCountdownSec: 5,
            mode: 'error',
            recoveryError: {
                guidance: 'Sign in again.',
                headline: 'Sign-in expired',
                kind: 'auth',
                nextRetryAtMs: 1_005_000,
                retryAttempt: 1,
                techCode: ''
            }
        });
        expect(errorScreen.classList.contains('err-auth')).toBe(true);
        expect(errorCard.classList.contains('err-auth')).toBe(true);
        expect(
            getElement('#error-item-chip').classList.contains('d-none')
        ).toBe(true);
        expect(steps.classList.contains('d-none')).toBe(true);
        expect(loaderRow.classList.contains('d-none')).toBe(true);
        expect(
            getElement('#error-tech-footer').classList.contains('d-none')
        ).toBe(true);

        renderer.render({
            ...BASE_VM,
            errorCountdownSec: 5,
            mode: 'error',
            recoveryError: {
                guidance: 'Sign in again.',
                headline: 'Sign-in expired',
                kind: 'auth',
                nextRetryAtMs: 1_005_000,
                techCode: ''
            }
        });
        expect(loaderRow.classList.contains('d-none')).toBe(true);

        renderer.render({
            ...BASE_VM,
            errorCountdownSec: 8,
            mode: 'error',
            recoveryError: {
                guidance: 'Item missing.',
                headline: 'Not available',
                kind: 'not_found',
                skipNextAtMs: 1_008_000,
                techCode: 'HTTP 404'
            }
        });
        expect(errorScreen.classList.contains('err-not-found')).toBe(true);
        expect(loaderRow.classList.contains('d-none')).toBe(false);
        expect(countdown.textContent).toBe('Skipping to next item in 8s…');

        renderer.render({
            ...BASE_VM,
            errorCountdownSec: 30,
            mode: 'error',
            recoveryError: {
                autoReturnAtMs: 1_030_000,
                guidance: 'Fatal error.',
                headline: 'Playback failed',
                kind: 'fatal',
                techCode: 'MediaError'
            }
        });
        expect(errorScreen.classList.contains('err-fatal')).toBe(true);
        expect(loaderRow.classList.contains('d-none')).toBe(false);
        expect(countdown.textContent).toBe(
            'Returning to ambient screen in 30s'
        );

        renderer.render({
            ...BASE_VM,
            errorCountdownSec: null,
            mode: 'error',
            recoveryError: {
                autoReturnAtMs: 1_030_000,
                guidance: 'No timer.',
                headline: 'Fatal error',
                kind: 'fatal',
                techCode: 'ERR'
            }
        });
        expect(loaderRow.classList.contains('d-none')).toBe(true);

        renderer.render({
            ...BASE_VM,
            errorBanner: 'Legacy banner warning',
            mode: 'playback',
            recoveryError: null
        });
        expect(errorToast.classList.contains('d-none')).toBe(false);
        expect(errorToast.textContent).toBe('Legacy banner warning');
    });

    test('renders OSD toasts (all 5 accents), WebSocket reconnect pill, media badges, trickplay footer, Up Next locales, and Nord Telemetry Nerd Card', () => {
        const renderer = createDomRenderer(document, true);
        const osd = getElement('#osd-toast');
        const wsPill = getElement('#ws-reconnect-pill');
        const mediaBadges = getElement('#media-badges');
        const trickplay = getElement('#trickplay-preview');
        const trickplayFooter = getElement('#trickplay-footer');
        const trickplayTime = getElement('#trickplay-time');
        const trickplayChapter = getElement('#trickplay-chapter');
        const statsOverlay = getElement('#stats-overlay');

        const accents: readonly OsdToastAccent[] = [
            'frost',
            'amber',
            'green',
            'violet',
            'red'
        ];

        for (const accent of accents) {
            const osdToast: OsdToastState =
                accent === 'red'
                    ? {
                          accent,
                          expiresAtMs: BASE_OSD.expiresAtMs,
                          kind: BASE_OSD.kind,
                          label: BASE_OSD.label
                      }
                    : {
                          ...BASE_OSD,
                          accent
                      };

            renderer.render({
                ...BASE_VM,
                osdToast
            });
            expect(osd.classList.contains('d-none')).toBe(false);
            expect(osd.classList.contains(`osd-${accent}`)).toBe(true);
            expect(
                getElement('#osd-toast-detail').classList.contains('d-none')
            ).toBe(accent === 'red');
        }

        renderer.render({
            ...BASE_VM,
            locale: 'de',
            mediaBadges: ['4K', 'HDR10', 'HEVC', '<img src=x>'],
            mode: 'playback',
            osdToast: null,
            stats: BASE_STATS,
            trickplay: {
                ...BASE_TRICKPLAY,
                url: 'blob:https://jf.local/tile-0'
            },
            trickplayChapterName: 'Chapter 1: Arrakis',
            trickplayTimeLabel: '2:00',
            upNext: {
                ...BASE_UP_NEXT,
                artworkUrl: 'blob:https://jf.local/bad'
            },
            wsReconnecting: true
        });
        expect(osd.classList.contains('d-none')).toBe(true);
        expect(wsPill.classList.contains('d-none')).toBe(false);
        expect(getElement('#ws-reconnect-label').textContent).toBe(
            'Verbindung zu Jellyfin wird wiederhergestellt…'
        );

        expect(mediaBadges.classList.contains('d-none')).toBe(false);
        expect(mediaBadges.children).toHaveLength(4);
        expect(mediaBadges.children[0]?.className).toBe('mediaBadge is-accent');
        expect(mediaBadges.children[1]?.className).toBe('mediaBadge is-accent');
        expect(mediaBadges.children[2]?.className).toBe('mediaBadge');
        expect(mediaBadges.querySelectorAll('img')).toHaveLength(0);

        expect(trickplay.classList.contains('d-none')).toBe(false);
        expect(trickplay.style.backgroundImage).toBe(
            'url("blob:https://jf.local/tile-0")'
        );
        expect(trickplay.style.backgroundPosition).toBe('-320px -180px');
        expect(trickplay.style.width).toBe('320px');
        expect(trickplay.style.height).toBe('180px');
        expect(trickplayFooter.classList.contains('d-none')).toBe(false);
        expect(trickplayTime.textContent).toBe('2:00');
        expect(trickplayChapter.textContent).toBe('Chapter 1: Arrakis');

        expect(getElement('#up-next-thumb').style.backgroundImage).toBe('');
        expect(getElement('#up-next-countdown').textContent).toBe(
            'Als Nächstes in 15s'
        );

        expect(statsOverlay.classList.contains('d-none')).toBe(false);
        expect(statsOverlay.querySelector('.statsMethodBadge')?.className).toBe(
            'statsMethodBadge statsMethodDirect'
        );
        expect(statsOverlay.querySelector('.statsWarn')).toBeNull();
        expect(statsOverlay.querySelector('.statsDanger')).toBeNull();

        renderer.render({
            ...BASE_VM,
            locale: 'fr',
            mediaBadges: ['4K', 'DV', 'HEVC', '<img src=x>'],
            mode: 'playback',
            stats: {
                ...BASE_STATS,
                droppedFrames: '5 / 4800',
                playMethod: 'Transcode (Video codec)',
                stalls: '1'
            },
            trickplay: {
                ...BASE_TRICKPLAY,
                height: 240,
                offsetX: 640,
                width: 426
            },
            trickplayChapterName: null,
            trickplayTimeLabel: '4:00',
            upNext: BASE_UP_NEXT,
            wsReconnecting: false
        });
        expect(mediaBadges.children[1]?.textContent).toBe('DV');
        expect(mediaBadges.children[1]?.className).toBe('mediaBadge is-accent');
        expect(wsPill.classList.contains('d-none')).toBe(true);
        expect(trickplay.style.backgroundPosition).toBe('-640px -180px');
        expect(trickplay.style.width).toBe('426px');
        expect(trickplay.style.height).toBe('240px');
        expect(trickplayFooter.classList.contains('d-none')).toBe(false);
        expect(trickplayTime.classList.contains('d-none')).toBe(false);
        expect(trickplayChapter.classList.contains('d-none')).toBe(true);

        renderer.render({
            ...BASE_VM,
            locale: 'fr',
            mode: 'playback',
            stats: {
                ...BASE_STATS,
                droppedFrames: '5 / 4800',
                playMethod: 'Transcode (Video codec)',
                stalls: '1'
            },
            trickplay: BASE_TRICKPLAY,
            trickplayChapterName: null,
            trickplayTimeLabel: null,
            upNext: BASE_UP_NEXT,
            wsReconnecting: false
        });
        expect(trickplayFooter.classList.contains('d-none')).toBe(true);
        expect(getElement('#up-next-countdown').textContent).toBe(
            'À suivre dans 15s'
        );
        expect(statsOverlay.querySelector('.statsMethodBadge')?.className).toBe(
            'statsMethodBadge statsMethodTranscode'
        );
        expect(statsOverlay.querySelectorAll('.statsWarn')).toHaveLength(2);

        renderer.render({
            ...BASE_VM,
            locale: 'es',
            mode: 'playback',
            stats: {
                ...BASE_STATS,
                droppedFrames: '42 / 4800',
                playMethod: 'Unknown',
                stalls: '4'
            },
            trickplay: { ...BASE_TRICKPLAY, url: 'javascript:alert(1)' },
            upNext: BASE_UP_NEXT
        });
        expect(trickplay.classList.contains('d-none')).toBe(true);
        expect(getElement('#up-next-countdown').textContent).toBe(
            'A continuación en 15s'
        );
        expect(statsOverlay.querySelector('.statsMethodBadge')?.className).toBe(
            'statsMethodBadge'
        );
        expect(statsOverlay.querySelectorAll('.statsDanger')).toHaveLength(2);

        renderer.render({
            ...BASE_VM,
            mode: 'playback',
            stats: {
                ...BASE_STATS,
                droppedFrames: 'N/A',
                stalls: 'N/A'
            }
        });
        expect(statsOverlay.querySelector('.statsWarn')).toBeNull();
        expect(statsOverlay.querySelector('.statsDanger')).toBeNull();

        renderer.render({
            ...BASE_VM,
            mode: 'playback',
            stats: null
        });
        expect(statsOverlay.classList.contains('d-none')).toBe(true);
        expect(getElement('#stats-body').children).toHaveLength(0);
        expect(
            getElement('#stats-breadcrumbs').classList.contains('d-none')
        ).toBe(true);
    });

    test('mounts pure <video id="video-player"> without <cast-media-player> and exposes touch transport controls', () => {
        const videoPlayer = document.getElementById('video-player');

        expect(videoPlayer?.tagName).toBe('VIDEO');
        expect(videoPlayer?.classList.contains('videoPlayer')).toBe(true);
        expect(videoPlayer?.hasAttribute('playsinline')).toBe(true);
        expect(document.querySelector('cast-media-player')).toBeNull();
        expect(INDEX_HTML).not.toContain('<cast-media-player');

        const touchIds = [
            'touch-prev',
            'touch-prev-chapter',
            'touch-back',
            'touch-play-pause',
            'touch-fwd',
            'touch-next-chapter',
            'touch-next',
            'touch-captions',
            'touch-sleep'
        ];

        for (const id of touchIds) {
            const btn = document.getElementById(id);

            expect(btn?.tagName).toBe('BUTTON');
            expect(btn?.classList.contains('touchControlBtn')).toBe(true);
            expect(btn?.getAttribute('aria-label')).toBeTruthy();
            expect(btn?.querySelector('svg')).not.toBeNull();
        }

        expect(
            document
                .getElementById('touch-prev-chapter')
                ?.getAttribute('aria-label')
        ).toBe('Previous chapter');
        expect(
            document
                .getElementById('touch-next-chapter')
                ?.getAttribute('aria-label')
        ).toBe('Next chapter');
    });

    test('renders plain-English transcode reason chips in Stage 4 loading and Pause HUD and resets on dispose', () => {
        const renderer = createDomRenderer(document, true);
        const loadingChip = getElement('#loading-transcode-reason');
        const pauseChip = getElement('#pause-transcode-reason');

        expect(loadingChip.getAttribute('dir')).toBe('auto');
        expect(pauseChip.getAttribute('dir')).toBe('auto');
        expect(loadingChip.classList.contains('transcodeReasonChip')).toBe(
            true
        );
        expect(pauseChip.classList.contains('transcodeReasonChip')).toBe(true);

        renderer.render({
            ...BASE_VM,
            loading: {
                ...BASE_LOADING,
                transcodeReasonLabel: 'Transcoding audio: DTS → AAC'
            },
            mode: 'loading'
        });
        expect(loadingChip.classList.contains('d-none')).toBe(false);
        expect(loadingChip.textContent).toBe('Transcoding audio: DTS → AAC');

        renderer.render({
            ...BASE_VM,
            loading: {
                ...BASE_LOADING,
                transcodeReasonLabel: null
            },
            mode: 'loading'
        });
        expect(loadingChip.classList.contains('d-none')).toBe(true);
        expect(loadingChip.textContent).toBe('');

        renderer.render({
            ...BASE_VM,
            loading: {
                ...BASE_LOADING,
                transcodeReasonLabel: 'Remuxing container to HLS'
            },
            mode: 'loading'
        });
        expect(loadingChip.classList.contains('d-none')).toBe(false);

        renderer.render({
            ...BASE_VM,
            loading: null,
            mode: 'waiting'
        });
        expect(loadingChip.classList.contains('d-none')).toBe(true);
        expect(loadingChip.textContent).toBe('');

        renderer.render({
            ...BASE_VM,
            mode: 'playback',
            pauseHud: {
                ...BASE_PAUSE_HUD,
                transcodeReasonLabel: 'Transcoding video: unsupported codec'
            }
        });
        expect(pauseChip.classList.contains('d-none')).toBe(false);
        expect(pauseChip.textContent).toBe(
            'Transcoding video: unsupported codec'
        );

        renderer.render({
            ...BASE_VM,
            mode: 'playback',
            pauseHud: {
                ...BASE_PAUSE_HUD,
                transcodeReasonLabel: null
            }
        });
        expect(pauseChip.classList.contains('d-none')).toBe(true);
        expect(pauseChip.textContent).toBe('');

        renderer.render({
            ...BASE_VM,
            loading: {
                ...BASE_LOADING,
                transcodeReasonLabel: 'Transcoding audio'
            },
            mode: 'playback',
            pauseHud: {
                ...BASE_PAUSE_HUD,
                transcodeReasonLabel: 'Transcoding audio'
            }
        });
        expect(pauseChip.classList.contains('d-none')).toBe(false);

        renderer.render({
            ...BASE_VM,
            mode: 'playback',
            pauseHud: null
        });
        expect(pauseChip.classList.contains('d-none')).toBe(true);

        renderer.render({
            ...BASE_VM,
            loading: {
                ...BASE_LOADING,
                transcodeReasonLabel: 'Transcoding audio'
            },
            mode: 'loading',
            pauseHud: {
                ...BASE_PAUSE_HUD,
                transcodeReasonLabel: 'Transcoding audio'
            }
        });
        renderer.dispose();
        expect(loadingChip.classList.contains('d-none')).toBe(true);
        expect(loadingChip.textContent).toBe('');
        expect(pauseChip.classList.contains('d-none')).toBe(true);
        expect(pauseChip.textContent).toBe('');
    });

    test('renders live subtitle sync offset badge in Pause HUD and Subtitle Sync row in Nerd Stats', () => {
        const renderer = createDomRenderer(document, true);
        const subOffset = getElement('#pause-sub-offset');
        const statsBody = getElement('#stats-body');

        expect(subOffset.getAttribute('dir')).toBe('auto');
        expect(subOffset.classList.contains('pauseMetaBadge')).toBe(true);

        renderer.render({
            ...BASE_VM,
            mode: 'playback',
            pauseHud: {
                ...BASE_PAUSE_HUD,
                subtitleOffsetLabel: 'Subtitles +0.5s'
            },
            stats: {
                ...BASE_STATS,
                subtitleSync: '+0.5s'
            }
        });
        expect(subOffset.classList.contains('d-none')).toBe(false);
        expect(subOffset.textContent).toBe('Subtitles +0.5s');

        const getStatsRows = (): [string, string][] => {
            const labels = Array.from(
                statsBody.querySelectorAll('.statsLabel')
            );
            const values = Array.from(
                statsBody.querySelectorAll('.statsValue')
            );

            return labels.map((label, idx) => [
                label.textContent,
                values[idx]?.textContent ?? ''
            ]);
        };

        expect(getStatsRows()).toContainEqual(['Subtitle Sync', '+0.5s']);

        renderer.render({
            ...BASE_VM,
            mode: 'playback',
            pauseHud: {
                ...BASE_PAUSE_HUD,
                subtitleOffsetLabel: 'Subtitles -1.2s'
            },
            stats: {
                ...BASE_STATS,
                subtitleSync: '-1.2s'
            }
        });
        expect(subOffset.textContent).toBe('Subtitles -1.2s');
        expect(getStatsRows()).toContainEqual(['Subtitle Sync', '-1.2s']);

        renderer.render({
            ...BASE_VM,
            mode: 'playback',
            pauseHud: {
                ...BASE_PAUSE_HUD,
                subtitleOffsetLabel: null
            },
            stats: {
                ...BASE_STATS
            }
        });
        expect(subOffset.classList.contains('d-none')).toBe(true);
        expect(subOffset.textContent).toBe('');
        expect(
            getStatsRows().some(([label]) => label === 'Subtitle Sync')
        ).toBe(false);

        renderer.render({
            ...BASE_VM,
            mode: 'playback',
            pauseHud: {
                ...BASE_PAUSE_HUD,
                subtitleOffsetLabel: 'Subtitles +0.2s'
            }
        });
        expect(subOffset.classList.contains('d-none')).toBe(false);

        renderer.dispose();
        expect(subOffset.classList.contains('d-none')).toBe(true);
        expect(subOffset.textContent).toBe('');
    });

    test('renders ambient date beneath ambient clock only when non-null in clock modes and resets on dispose', () => {
        const renderer = createDomRenderer(document, true);
        const waitingDate = getElement('#waiting-date');

        expect(waitingDate.getAttribute('dir')).toBe('auto');
        expect(waitingDate.classList.contains('waitingDate')).toBe(true);
        expect(waitingDate.parentElement?.id).toBe('waiting-clock-wrap');

        renderer.render({
            ...BASE_VM,
            ambientClock: '21:45',
            ambientDate: 'Sun, Dec 20',
            mode: 'waiting'
        });
        expect(waitingDate.classList.contains('d-none')).toBe(false);
        expect(waitingDate.textContent).toBe('Sun, Dec 20');

        renderer.render({
            ...BASE_VM,
            ambientClock: '21:46',
            ambientDate: 'Sun, Dec 20',
            mode: 'music',
            music: BASE_MUSIC
        });
        expect(waitingDate.classList.contains('d-none')).toBe(false);
        expect(waitingDate.textContent).toBe('Sun, Dec 20');

        renderer.render({
            ...BASE_VM,
            ambientClock: '21:47',
            ambientDate: 'Sun, Dec 20',
            audiobook: BASE_AUDIOBOOK,
            mode: 'audiobook'
        });
        expect(waitingDate.classList.contains('d-none')).toBe(false);
        expect(waitingDate.textContent).toBe('Sun, Dec 20');

        renderer.render({
            ...BASE_VM,
            ambientClock: '21:47',
            ambientDate: 'Sun, Dec 20',
            mode: 'playback'
        });
        expect(waitingDate.classList.contains('d-none')).toBe(true);
        expect(waitingDate.textContent).toBe('');

        renderer.render({
            ...BASE_VM,
            ambientClock: '',
            ambientDate: 'Sun, Dec 20',
            mode: 'waiting'
        });
        expect(waitingDate.classList.contains('d-none')).toBe(true);
        expect(waitingDate.textContent).toBe('');

        renderer.render({
            ...BASE_VM,
            ambientClock: '21:48',
            ambientDate: null,
            mode: 'waiting'
        });
        expect(waitingDate.classList.contains('d-none')).toBe(true);

        renderer.render({
            ...BASE_VM,
            ambientClock: '21:48',
            ambientDate: 'Sun, Dec 20',
            mode: 'waiting'
        });
        expect(waitingDate.classList.contains('d-none')).toBe(false);

        renderer.dispose();
        expect(waitingDate.classList.contains('d-none')).toBe(true);
        expect(waitingDate.textContent).toBe('');
    });

    test('validates, deduplicates, applies, clears, and disposes customAccentHex cleanly', () => {
        const renderer = createDomRenderer(document, true);
        const setPropSpy = vi.spyOn(document.body.style, 'setProperty');
        const removePropSpy = vi.spyOn(document.body.style, 'removeProperty');

        renderer.render({
            ...BASE_VM,
            customAccentHex: ''
        });
        expect(setPropSpy).not.toHaveBeenCalled();
        expect(removePropSpy).not.toHaveBeenCalled();
        expect(document.body.style.getPropertyValue('--tn-accent')).toBe('');
        expect(document.body.style.getPropertyValue('--tn-frost')).toBe('');

        renderer.render({
            ...BASE_VM,
            customAccentHex: '  #d08770  '
        });
        expect(document.body.style.getPropertyValue('--tn-accent')).toBe(
            '#D08770'
        );
        expect(document.body.style.getPropertyValue('--tn-frost')).toBe(
            '#D08770'
        );
        expect(document.body.style.getPropertyValue('--tn-frost-hi')).toBe(
            '#D08770'
        );
        expect(document.body.style.getPropertyValue('--tn-progress-end')).toBe(
            '#D08770'
        );
        expect(
            document.body.style.getPropertyValue('--tn-progress-start')
        ).toBe('rgb(150 97 81)');
        expect(document.body.style.getPropertyValue('--tn-border')).toBe(
            'rgb(208 135 112 / 32%)'
        );
        expect(document.body.style.getPropertyValue('--tn-border-strong')).toBe(
            'rgb(208 135 112 / 58%)'
        );
        expect(document.body.style.getPropertyValue('--tn-accent-glow')).toBe(
            'rgb(208 135 112 / 45%)'
        );

        setPropSpy.mockClear();
        removePropSpy.mockClear();

        renderer.render({
            ...BASE_VM,
            customAccentHex: '#D08770'
        });
        expect(setPropSpy).not.toHaveBeenCalled();
        expect(removePropSpy).not.toHaveBeenCalled();

        renderer.render({
            ...BASE_VM,
            customAccentHex: 'not-a-hex; background: red'
        });
        expect(document.body.style.getPropertyValue('--tn-accent')).toBe('');
        expect(document.body.style.getPropertyValue('--tn-frost')).toBe('');
        expect(document.body.style.getPropertyValue('--tn-border')).toBe('');
        expect(document.body.style.getPropertyValue('--tn-border-strong')).toBe(
            ''
        );
        expect(document.body.style.getPropertyValue('--tn-accent-glow')).toBe(
            ''
        );
        expect(
            document.body.style.getPropertyValue('--tn-progress-start')
        ).toBe('');
        expect(document.body.style.getPropertyValue('--tn-progress-end')).toBe(
            ''
        );

        renderer.render({
            ...BASE_VM,
            customAccentHex: '#A3BE8C',
            tvTheme: 'jellyfin'
        });
        expect(document.body.dataset['theme']).toBe('jellyfin');
        expect(document.body.style.getPropertyValue('--tn-accent')).toBe(
            '#A3BE8C'
        );

        renderer.render({
            ...BASE_VM,
            customAccentHex: '',
            tvTheme: 'jellyfin'
        });
        expect(document.body.dataset['theme']).toBe('jellyfin');
        expect(document.body.style.getPropertyValue('--tn-accent')).toBe('');
        expect(document.body.style.getPropertyValue('--tn-frost')).toBe('');

        renderer.render({
            ...BASE_VM,
            customAccentHex: '#B48EAD'
        });
        expect(document.body.style.getPropertyValue('--tn-accent')).toBe(
            '#B48EAD'
        );

        renderer.dispose(true);
        expect(document.body.style.getPropertyValue('--tn-accent')).toBe(
            '#B48EAD'
        );

        renderer.dispose(false);
        expect(document.body.style.getPropertyValue('--tn-accent')).toBe('');
        expect(document.body.style.getPropertyValue('--tn-frost')).toBe('');
    });

    test('syncs all 4 TV themes, 3 UI scales, and ambient minimal mode with deduplication and dispose reset', () => {
        const renderer = createDomRenderer(document, true);

        for (const tvTheme of TV_THEME_IDS) {
            renderer.render({
                ...BASE_VM,
                tvTheme
            });
            expect(document.body.dataset['theme']).toBe(tvTheme);
        }

        for (const uiScale of UI_SCALE_IDS) {
            renderer.render({
                ...BASE_VM,
                uiScale
            });
            expect(document.body.dataset['scale']).toBe(uiScale);
        }

        renderer.render({
            ...BASE_VM,
            ambientMinimalMode: true,
            mode: 'waiting'
        });
        expect(document.body.classList.contains('is-ambient-minimal')).toBe(
            true
        );

        renderer.render({
            ...BASE_VM,
            ambientMinimalMode: false,
            mode: 'waiting'
        });
        expect(document.body.classList.contains('is-ambient-minimal')).toBe(
            false
        );

        renderer.dispose();
        expect(document.body.dataset['theme']).toBe('nord');
        expect(document.body.dataset['scale']).toBe('standard');
        expect(document.body.classList.contains('is-ambient-minimal')).toBe(
            false
        );
    });

    test('renders enriched Pause HUD: emblem, Rich vs Minimal style, chapter ticks, ends-at/remaining, and sleep badge', () => {
        const renderer = createDomRenderer(document, true);
        const pauseHud = getElement('#pause-hud');
        const pauseChapters = getElement('#pause-chapters');
        const pauseEndsAt = getElement('#pause-ends-at');
        const pauseRemaining = getElement('#pause-remaining');
        const pauseTimingRow = getElement('#pause-timing-row');
        const pauseSleepBadge = getElement('#pause-sleep-badge');

        expect(document.getElementById('pause-emblem')).not.toBeNull();

        renderer.render({
            ...BASE_VM,
            mode: 'playback',
            pauseHud: {
                ...BASE_PAUSE_HUD,
                sleepTimerLabel: 'Sleep in 30m',
                style: 'rich'
            }
        });
        expect(pauseHud.classList.contains('is-minimal')).toBe(false);
        expect(pauseChapters.classList.contains('d-none')).toBe(false);
        expect(pauseChapters.children).toHaveLength(3);
        expect(pauseChapters.children[0]?.className).toBe('pauseChapterTick');
        expect(requireHtmlElement(pauseChapters.children[0]).style.left).toBe(
            '10%'
        );
        expect(requireHtmlElement(pauseChapters.children[0]).title).toBe(
            'Prologue'
        );
        expect(pauseChapters.children[1]?.className).toBe(
            'pauseChapterTick is-active'
        );
        expect(requireHtmlElement(pauseChapters.children[2]).title).toBe('');
        expect(pauseEndsAt.classList.contains('d-none')).toBe(false);
        expect(pauseEndsAt.textContent).toBe('Ends at 11:42 PM');
        expect(pauseRemaining.classList.contains('d-none')).toBe(false);
        expect(pauseRemaining.textContent).toBe('-2:03:50');
        expect(pauseTimingRow.classList.contains('d-none')).toBe(false);
        expect(pauseSleepBadge.classList.contains('d-none')).toBe(false);
        expect(pauseSleepBadge.textContent).toBe('Sleep in 30m');

        renderer.render({
            ...BASE_VM,
            mode: 'playback',
            pauseHud: {
                ...BASE_PAUSE_HUD,
                endsAtLabel: '',
                remainingLabel: '-08:14',
                sleepTimerLabel: null,
                style: 'minimal'
            }
        });
        expect(pauseHud.classList.contains('is-minimal')).toBe(true);
        expect(pauseEndsAt.classList.contains('d-none')).toBe(true);
        expect(pauseRemaining.classList.contains('d-none')).toBe(false);
        expect(pauseTimingRow.classList.contains('d-none')).toBe(false);
        expect(pauseSleepBadge.classList.contains('d-none')).toBe(true);

        renderer.render({
            ...BASE_VM,
            mode: 'playback',
            pauseHud: {
                ...BASE_PAUSE_HUD,
                endsAtLabel: '',
                isLive: true,
                remainingLabel: ''
            }
        });
        expect(pauseChapters.classList.contains('d-none')).toBe(true);
        expect(pauseChapters.children).toHaveLength(0);
        expect(pauseTimingRow.classList.contains('d-none')).toBe(true);

        renderer.render({
            ...BASE_VM,
            mode: 'playback',
            pauseHud: null
        });
        expect(pauseHud.classList.contains('is-minimal')).toBe(false);
        expect(pauseChapters.classList.contains('d-none')).toBe(true);
        expect(pauseTimingRow.classList.contains('d-none')).toBe(true);
        expect(pauseSleepBadge.classList.contains('d-none')).toBe(true);
    });

    test('renders music 7-bar visualizer, large lyrics toggle, and music/audiobook sleep timer pills', () => {
        const renderer = createDomRenderer(document, true);
        const visualizer = getElement('#music-visualizer');
        const musicLyrics = getElement('.musicLyrics');
        const musicSleep = getElement('#music-sleep-pill');
        const bookSleep = getElement('#audiobook-sleep-pill');

        expect(visualizer.querySelectorAll('.musicEqBar')).toHaveLength(7);

        renderer.render({
            ...BASE_VM,
            lyricsFontSize: 'large',
            mode: 'music',
            music: BASE_MUSIC,
            showMusicVisualizer: true,
            sleepTimerLabel: 'Sleep in 15m'
        });
        expect(visualizer.classList.contains('d-none')).toBe(false);
        expect(visualizer.classList.contains('is-hidden')).toBe(false);
        expect(visualizer.classList.contains('is-paused')).toBe(false);
        expect(musicLyrics.classList.contains('is-large-lyrics')).toBe(true);
        expect(musicSleep.classList.contains('d-none')).toBe(false);
        expect(musicSleep.textContent).toBe('Sleep in 15m');

        renderer.render({
            ...BASE_VM,
            lyricsFontSize: 'normal',
            mode: 'music',
            music: { ...BASE_MUSIC, isPaused: true },
            showMusicVisualizer: false,
            sleepTimerLabel: null
        });
        expect(visualizer.classList.contains('d-none')).toBe(true);
        expect(visualizer.classList.contains('is-hidden')).toBe(true);
        expect(visualizer.classList.contains('is-paused')).toBe(true);
        expect(musicLyrics.classList.contains('is-large-lyrics')).toBe(false);
        expect(musicSleep.classList.contains('d-none')).toBe(true);

        renderer.render({
            ...BASE_VM,
            audiobook: BASE_AUDIOBOOK,
            mode: 'audiobook',
            music: null,
            sleepTimerLabel: 'Sleep after current'
        });
        expect(visualizer.classList.contains('d-none')).toBe(true);
        expect(visualizer.classList.contains('is-hidden')).toBe(true);
        expect(visualizer.classList.contains('is-paused')).toBe(false);
        expect(musicSleep.classList.contains('d-none')).toBe(true);
        expect(bookSleep.classList.contains('d-none')).toBe(false);
        expect(bookSleep.textContent).toBe('Sleep after current');

        renderer.render({
            ...BASE_VM,
            audiobook: BASE_AUDIOBOOK,
            mode: 'audiobook',
            sleepTimerLabel: null
        });
        expect(bookSleep.classList.contains('d-none')).toBe(true);

        renderer.render({
            ...BASE_VM,
            audiobook: null,
            mode: 'playback'
        });
        expect(bookSleep.classList.contains('d-none')).toBe(true);
    });

    test('renders Continue Watching poster shelf only in waiting mode with XSS-safe cards and deduplication', () => {
        const renderer = createDomRenderer(document, true);
        const shelf = getElement('#browse-shelf');
        const heading = getElement('#browse-shelf-heading');
        const itemsEl = getElement('#browse-shelf-items');

        renderer.render({
            ...BASE_VM,
            browseShelf: BASE_BROWSE_SHELF,
            locale: 'de',
            mode: 'waiting'
        });
        expect(shelf.classList.contains('d-none')).toBe(false);
        expect(document.body.classList.contains('has-browse-shelf')).toBe(true);
        expect(heading.textContent).toBe('Weiterschauen');
        expect(itemsEl.children).toHaveLength(2);
        expect(itemsEl.querySelectorAll('script')).toHaveLength(0);

        const firstCard = requireButtonElement(itemsEl.children[0]);
        const secondCard = requireButtonElement(itemsEl.children[1]);

        expect(firstCard.tagName).toBe('BUTTON');
        expect(firstCard.type).toBe('button');
        expect(firstCard.getAttribute('data-browse-item-id')).toBe('item-1');
        expect(
            firstCard
                .querySelector<HTMLImageElement>('img')
                ?.getAttribute('src')
        ).toBe('https://jf.local/shelf-1.jpg');
        expect(
            firstCard.querySelector<HTMLElement>('.browseCardProgressFill')
                ?.style.width
        ).toBe('45%');
        expect(firstCard.querySelector('.browseCardTitle')?.textContent).toBe(
            'Dune: Part Two'
        );
        expect(
            firstCard.querySelector('.browseCardSubtitle')?.textContent
        ).toBe('2024 • PG-13');

        expect(secondCard.getAttribute('data-browse-item-id')).toBe('item-2');
        expect(secondCard.querySelector('img')).toBeNull();
        expect(secondCard.querySelector('.browseCardProgressTrack')).toBeNull();
        expect(secondCard.querySelector('.browseCardTitle')?.textContent).toBe(
            'S1:E2: <script>alert(1)</script>'
        );
        expect(secondCard.querySelector('.browseCardSubtitle')).toBeNull();

        renderer.render({
            ...BASE_VM,
            browseShelf: [
                {
                    id: 'item-3',
                    imageUrl: 'javascript:alert(1)',
                    item: { Id: 'item-3', Name: 'Unsafe', Type: 'Movie' },
                    progressPct: 0,
                    subtitle: '',
                    title: 'Unsafe Poster'
                }
            ],
            mode: 'waiting'
        });
        expect(itemsEl.children).toHaveLength(1);
        expect(itemsEl.querySelector('img')).toBeNull();
        expect(itemsEl.querySelector('.browseCardProgressTrack')).toBeNull();

        // Outside waiting mode, shelf hides and clears poster DOM
        renderer.render({
            ...BASE_VM,
            browseShelf: BASE_BROWSE_SHELF,
            mode: 'playback'
        });
        expect(shelf.classList.contains('d-none')).toBe(true);
        expect(document.body.classList.contains('has-browse-shelf')).toBe(
            false
        );
        expect(itemsEl.children).toHaveLength(0);
    });

    test('renders diagnostics breadcrumbs in stats and error overlays and renders sleep OSD toast cleanly', () => {
        const renderer = createDomRenderer(document, true);
        const statsBreadcrumbs = getElement('#stats-breadcrumbs');
        const errorBreadcrumbs = getElement('#error-breadcrumbs');
        const osd = getElement('#osd-toast');
        const osdDot = getElement('#osd-toast-dot');
        const osdSleepIcon = getElement('#osd-toast-sleep-icon');

        renderer.render({
            ...BASE_VM,
            breadcrumbs: ['12:00:01 play', '12:00:03 <img src=x>'],
            locale: 'fr',
            mode: 'playback',
            osdToast: {
                accent: 'violet',
                detail: '30m',
                expiresAtMs: 50_000,
                kind: 'sleep',
                label: 'Sleep in 30m'
            },
            stats: BASE_STATS
        });
        expect(statsBreadcrumbs.classList.contains('d-none')).toBe(false);
        expect(
            statsBreadcrumbs.querySelector('.breadcrumbsHeading')?.textContent
        ).toBe('Événements récents');
        expect(
            statsBreadcrumbs.querySelectorAll('.breadcrumbItem')
        ).toHaveLength(2);
        expect(statsBreadcrumbs.querySelectorAll('img')).toHaveLength(0);
        expect(
            statsBreadcrumbs.querySelectorAll('.breadcrumbItem')[1]?.textContent
        ).toBe('12:00:03 <img src=x>');

        expect(osd.dataset['kind']).toBe('sleep');
        expect(osdDot.classList.contains('d-none')).toBe(true);
        expect(osdSleepIcon.classList.contains('d-none')).toBe(false);

        renderer.render({
            ...BASE_VM,
            breadcrumbs: [],
            mode: 'playback',
            osdToast: BASE_OSD,
            stats: BASE_STATS
        });
        expect(statsBreadcrumbs.classList.contains('d-none')).toBe(true);
        expect(statsBreadcrumbs.children).toHaveLength(0);
        expect(osd.dataset['kind']).toBe('subtitle');
        expect(osdDot.classList.contains('d-none')).toBe(false);
        expect(osdSleepIcon.classList.contains('d-none')).toBe(true);

        renderer.render({
            ...BASE_VM,
            breadcrumbs: ['12:01:00 network_retry'],
            mode: 'error',
            osdToast: null,
            recoveryError: BASE_ERROR
        });
        expect(osd.dataset['kind']).toBeUndefined();
        expect(errorBreadcrumbs.classList.contains('d-none')).toBe(false);
        expect(
            errorBreadcrumbs.querySelectorAll('.breadcrumbItem')
        ).toHaveLength(1);

        renderer.render({
            ...BASE_VM,
            breadcrumbs: [],
            mode: 'error',
            recoveryError: BASE_ERROR
        });
        expect(errorBreadcrumbs.classList.contains('d-none')).toBe(true);
        expect(errorBreadcrumbs.children).toHaveLength(0);
    });

    test('performs zero redundant DOM writes on repeated renders with cloned identical view models', () => {
        const renderer = createDomRenderer(document, true);
        const fullVm: ReceiverViewModel = {
            ...BASE_VM,
            ambientDate: 'Sun, Dec 20',
            ambientMinimalMode: true,
            audiobook: BASE_AUDIOBOOK,
            boot: { stage: 'starting', statusLabel: 'Starting up…' },
            breadcrumbs: ['12:00:00 ready', '12:00:01 play'],
            browseShelf: BASE_BROWSE_SHELF,
            customAccentHex: '#D08770',
            details: BASE_DETAILS,
            errorBanner: 'Buffering slowly',
            hasClientSubtitle: true,
            liveTv: BASE_LIVE_TV,
            loading: {
                ...BASE_LOADING,
                transcodeReasonLabel: 'Transcoding audio: DTS → AAC'
            },
            lyricsFontSize: 'large',
            mediaBadges: ['4K', 'HDR10'],
            mode: 'details',
            music: { ...BASE_MUSIC, lyrics: null },
            osdToast: BASE_OSD,
            pauseHud: {
                ...BASE_PAUSE_HUD,
                sleepTimerLabel: 'Sleep in 15m',
                subtitleOffsetLabel: 'Subtitles +0.5s',
                transcodeReasonLabel: 'Transcoding audio: DTS → AAC'
            },
            photo: BASE_PHOTO,
            rebufferCapsule: BASE_REBUFFER,
            segmentToast: 'Skipped Intro',
            sleepTimerLabel: 'Sleep in 15m',
            stats: {
                ...BASE_STATS,
                subtitleSync: '+0.5s'
            },
            subtitleOffsetMs: 500,
            syncPlayLobby: BASE_SYNCPLAY_LOBBY,
            trickplay: BASE_TRICKPLAY,
            trickplayChapterName: 'Prologue',
            trickplayTimeLabel: '2:00',
            tvTheme: 'oled',
            uiScale: 'large',
            upNext: BASE_UP_NEXT,
            wsReconnecting: true
        };

        renderer.render(fullVm);

        const bodyToggleSpy = vi.spyOn(document.body.classList, 'toggle');
        const bodyStyleSetSpy = vi.spyOn(document.body.style, 'setProperty');
        const bodyStyleRemoveSpy = vi.spyOn(
            document.body.style,
            'removeProperty'
        );
        const videoSetPropSpy = vi.spyOn(
            getElement('#video-player').style,
            'setProperty'
        );
        const mediaBadgesSpy = vi.spyOn(
            getElement('#media-badges'),
            'replaceChildren'
        );
        const musicQueueSpy = vi.spyOn(
            getElement('#music-queue-list'),
            'replaceChildren'
        );
        const participantsSpy = vi.spyOn(
            getElement('#syncplay-participants'),
            'replaceChildren'
        );
        const statsSpy = vi.spyOn(getElement('#stats-body'), 'replaceChildren');
        const statsBreadcrumbsSpy = vi.spyOn(
            getElement('#stats-breadcrumbs'),
            'replaceChildren'
        );
        const pauseChaptersSpy = vi.spyOn(
            getElement('#pause-chapters'),
            'replaceChildren'
        );
        const loadingBadgesSpy = vi.spyOn(
            getElement('#loading-badges'),
            'replaceChildren'
        );
        const liveTvPillSpy = vi.spyOn(
            getElement('#livetv-live-pill'),
            'replaceChildren'
        );
        const trickplayBgSpy = vi.spyOn(
            getElement('#trickplay-preview').style,
            'setProperty'
        );
        const pauseTitleSpy = vi.spyOn(
            getElement('#pause-title'),
            'textContent',
            'set'
        );
        const photoTitleSpy = vi.spyOn(
            getElement('#photo-title'),
            'textContent',
            'set'
        );

        renderer.render(cloneViewModel(fullVm));
        renderer.render(cloneViewModel(fullVm));

        expect(bodyToggleSpy).not.toHaveBeenCalled();
        expect(bodyStyleSetSpy).not.toHaveBeenCalled();
        expect(bodyStyleRemoveSpy).not.toHaveBeenCalled();
        expect(videoSetPropSpy).not.toHaveBeenCalled();
        expect(mediaBadgesSpy).not.toHaveBeenCalled();
        expect(musicQueueSpy).not.toHaveBeenCalled();
        expect(participantsSpy).not.toHaveBeenCalled();
        expect(statsSpy).not.toHaveBeenCalled();
        expect(statsBreadcrumbsSpy).not.toHaveBeenCalled();
        expect(pauseChaptersSpy).not.toHaveBeenCalled();
        expect(loadingBadgesSpy).not.toHaveBeenCalled();
        expect(liveTvPillSpy).not.toHaveBeenCalled();
        expect(trickplayBgSpy).not.toHaveBeenCalled();
        expect(pauseTitleSpy).not.toHaveBeenCalled();
        expect(photoTitleSpy).not.toHaveBeenCalled();

        renderer.render({
            ...cloneViewModel(fullVm),
            browseShelf: BASE_BROWSE_SHELF,
            mode: 'waiting'
        });

        const browseShelfSpy = vi.spyOn(
            getElement('#browse-shelf-items'),
            'replaceChildren'
        );

        renderer.render({
            ...cloneViewModel(fullVm),
            browseShelf: BASE_BROWSE_SHELF,
            mode: 'waiting'
        });
        expect(browseShelfSpy).not.toHaveBeenCalled();

        renderer.render({
            ...cloneViewModel(fullVm),
            mode: 'error',
            recoveryError: BASE_ERROR
        });

        const errorStepsSpy = vi.spyOn(
            getElement('#error-steps'),
            'replaceChildren'
        );
        const errorBreadcrumbsSpy = vi.spyOn(
            getElement('#error-breadcrumbs'),
            'replaceChildren'
        );

        renderer.render({
            ...cloneViewModel(fullVm),
            mode: 'error',
            recoveryError: BASE_ERROR
        });
        expect(errorStepsSpy).not.toHaveBeenCalled();
        expect(errorBreadcrumbsSpy).not.toHaveBeenCalled();
    });

    test('dispose clears all DOM state, cancels pending crossfade cleanup timers, and resets cache', () => {
        const renderer = createDomRenderer(document, true);
        const waitingA = getElement('#waiting-container-backdrop');
        const waitingB = getElement('#waiting-backdrop-alt');

        renderer.render({
            ...BASE_VM,
            waiting: {
                imageUrl: 'https://jf.local/w1.jpg',
                label: 'Label',
                title: 'First'
            }
        });
        renderer.render({
            ...BASE_VM,
            waiting: {
                imageUrl: 'https://jf.local/w2.jpg',
                label: 'Label',
                title: 'Second'
            }
        });
        expect(waitingA.style.backgroundImage).toBe(
            'url("https://jf.local/w1.jpg")'
        );

        renderer.render({
            ...BASE_VM,
            audiobook: BASE_AUDIOBOOK,
            details: BASE_DETAILS,
            hasClientSubtitle: true,
            liveTv: BASE_LIVE_TV,
            loaderStyle: 'dual-swap',
            loading: BASE_LOADING,
            mediaBadges: ['4K'],
            mode: 'playback',
            music: BASE_MUSIC,
            osdToast: BASE_OSD,
            pauseHud: BASE_PAUSE_HUD,
            photo: BASE_PHOTO,
            rebufferCapsule: BASE_REBUFFER,
            segmentToast: 'Skipped Intro',
            stats: BASE_STATS,
            syncPlayLobby: BASE_SYNCPLAY_LOBBY,
            trickplay: BASE_TRICKPLAY,
            trickplayChapterName: 'Opening',
            trickplayTimeLabel: '2:00',
            upNext: BASE_UP_NEXT,
            wsReconnecting: true
        });

        renderer.dispose();

        expect(document.body.className).toBe('waiting');
        expect(document.body.classList.contains('has-client-subtitle')).toBe(
            false
        );
        expect(document.body.dataset['loader']).toBe('shimmer-nord');
        expect(waitingA.style.backgroundImage).toBe('');
        expect(waitingB.style.backgroundImage).toBe('');
        expect(
            getElement('#video-player').style.getPropertyValue(
                '--background-image'
            )
        ).toBe('');
        expect(getElement('#pause-hud').classList.contains('d-none')).toBe(
            true
        );
        expect(getElement('#livetv-bar').classList.contains('d-none')).toBe(
            true
        );
        expect(getElement('#rebuffer-scrim').classList.contains('d-none')).toBe(
            true
        );
        expect(getElement('#osd-toast').classList.contains('d-none')).toBe(
            true
        );
        expect(
            getElement('#ws-reconnect-pill').classList.contains('d-none')
        ).toBe(true);
        expect(getElement('#stats-overlay').classList.contains('d-none')).toBe(
            true
        );
        expect(
            getElement('#trickplay-preview').classList.contains('d-none')
        ).toBe(true);
        expect(
            getElement('#up-next-overlay').classList.contains('d-none')
        ).toBe(true);
        expect(
            getElement('#livetv-live-pill').querySelector('.liveDot')
        ).not.toBeNull();

        renderer.render({
            ...BASE_VM,
            waiting: {
                imageUrl: 'https://jf.local/w-after-dispose.jpg',
                label: 'Restored',
                title: 'After Dispose'
            }
        });
        vi.advanceTimersByTime(5000);
        expect(waitingA.style.backgroundImage).toBe(
            'url("https://jf.local/w-after-dispose.jpg")'
        );
        expect(getElement('#waiting-label').textContent).toBe('Restored');

        renderer.render({
            ...BASE_VM,
            mode: 'photo',
            photo: BASE_PHOTO
        });
        renderer.render({
            ...BASE_VM,
            isShuttingDown: true,
            liveTv: BASE_LIVE_TV,
            loading: BASE_LOADING,
            mode: 'photo',
            pauseHud: BASE_PAUSE_HUD,
            photo: {
                ...BASE_PHOTO,
                imageUrl: 'https://jf.local/photo-2.jpg'
            }
        });
        expect(document.body.classList.contains('photo')).toBe(true);
        expect(document.body.classList.contains('is-shutting-down')).toBe(true);
        expect(getImageElement('#photo-fg-a').getAttribute('src')).toBe(
            'https://jf.local/photo-1.jpg'
        );

        renderer.dispose(true);

        expect(document.body.classList.contains('photo')).toBe(true);
        expect(document.body.classList.contains('is-shutting-down')).toBe(true);
        expect(document.body.className).not.toBe('waiting');

        const posterCard = getElement('#loading-poster-card');
        const posterImg = getImageElement('#loading-poster-img');
        const clearLogo = getImageElement('#loading-clearlogo');
        const pauseLogo = getImageElement('#pause-logo');
        const liveTvLogo = getImageElement('#livetv-logo');

        posterImg.dispatchEvent(new Event('load'));
        clearLogo.dispatchEvent(new Event('error'));
        pauseLogo.dispatchEvent(new Event('error'));
        liveTvLogo.dispatchEvent(new Event('error'));
        expect(posterCard.classList.contains('has-poster')).toBe(false);
        expect(posterImg.classList.contains('is-loaded')).toBe(false);
        expect(clearLogo.classList.contains('d-none')).toBe(false);
        expect(pauseLogo.classList.contains('d-none')).toBe(false);
        expect(liveTvLogo.classList.contains('d-none')).toBe(false);

        vi.advanceTimersByTime(5000);
        expect(document.body.classList.contains('is-shutting-down')).toBe(true);
        expect(getImageElement('#photo-fg-a').getAttribute('src')).toBe(
            'https://jf.local/photo-1.jpg'
        );

        renderer.dispose(false);
        expect(document.body.className).toBe('waiting');
        expect(document.body.classList.contains('is-shutting-down')).toBe(
            false
        );
        expect(getImageElement('#photo-fg-a').getAttribute('src')).toBeNull();
    });

    test('supports headless audio-only mode (skipping render and preloadImage) and throws ReferenceError when required DOM is missing', async () => {
        const audioRenderer = createDomRenderer(document, false);

        expect(document.body.style.display).toBe('none');
        expect(
            await audioRenderer.preloadImage('https://jf.local/headless.jpg')
        ).toBeNull();

        audioRenderer.render({
            ...BASE_VM,
            mode: 'playback',
            stats: BASE_STATS
        });
        expect(document.body.className).toBe('boot');
        expect(getElement('#stats-overlay').classList.contains('d-none')).toBe(
            true
        );

        audioRenderer.setDisplaySupported(true);
        expect(document.body.style.display).toBe('');
        audioRenderer.render({
            ...BASE_VM,
            mode: 'playback',
            stats: BASE_STATS
        });
        expect(document.body.classList.contains('playback')).toBe(true);
        expect(getElement('#stats-overlay').classList.contains('d-none')).toBe(
            false
        );

        audioRenderer.setDisplaySupported(false);
        expect(document.body.style.display).toBe('none');

        getElement('#stats-overlay').remove();
        expect(() => createDomRenderer(document, true)).toThrow(
            new ReferenceError('Missing required DOM element: #stats-body')
        );

        mountIndexDom(document);
        getElement('#subtitle-canvas').remove();
        expect(() => createDomRenderer(document, true)).toThrow(
            new ReferenceError('Missing required DOM element: #subtitle-canvas')
        );
    });

    test('preloadImage validates URLs, supports AbortSignal, and awaits decode() gracefully across resolve/reject/missing decode', async () => {
        const renderer = createDomRenderer(document, true);
        const createdImages: HTMLImageElement[] = [];

        vi.spyOn(document, 'createElement').mockImplementation(
            (tagName: string): HTMLElement => {
                const element = document.createElementNS(
                    'http://www.w3.org/1999/xhtml',
                    tagName
                );

                if (element instanceof HTMLImageElement) {
                    createdImages.push(element);
                }

                return element;
            }
        );

        expect(await renderer.preloadImage(null)).toBeNull();
        expect(await renderer.preloadImage('')).toBeNull();
        expect(await renderer.preloadImage('javascript:alert(1)')).toBeNull();

        const alreadyAborted = new AbortController();

        alreadyAborted.abort();
        expect(
            await renderer.preloadImage(
                'https://jf.local/pre-aborted.jpg',
                alreadyAborted.signal
            )
        ).toBeNull();
        expect(createdImages).toHaveLength(0);

        const loadController = new AbortController();
        const removeListenerSpy = vi.spyOn(
            loadController.signal,
            'removeEventListener'
        );
        const loadPromise = renderer.preloadImage(
            'https://jf.local/loaded.jpg',
            loadController.signal
        );
        const loadedImg = createdImages[createdImages.length - 1];
        const decodeSpy = vi.fn(() => Promise.resolve());

        if (loadedImg === undefined) {
            throw new Error('Expected created image');
        }

        Object.defineProperty(loadedImg, 'decode', {
            configurable: true,
            value: decodeSpy
        });
        loadedImg.dispatchEvent(new Event('load'));
        loadedImg.dispatchEvent(new Event('error'));
        expect(await loadPromise).toBe('https://jf.local/loaded.jpg');
        expect(decodeSpy).toHaveBeenCalledTimes(1);
        expect(removeListenerSpy).toHaveBeenCalledWith(
            'abort',
            expect.any(Function)
        );

        const rejectDecodePromise = renderer.preloadImage(
            'https://jf.local/decode-fail.jpg'
        );
        const rejectImg = createdImages[createdImages.length - 1];

        if (rejectImg === undefined) {
            throw new Error('Expected created image');
        }

        Object.defineProperty(rejectImg, 'decode', {
            configurable: true,
            value: vi.fn(() => Promise.reject(new Error('decode unsupported')))
        });
        rejectImg.dispatchEvent(new Event('load'));
        expect(await rejectDecodePromise).toBe(
            'https://jf.local/decode-fail.jpg'
        );

        const noDecodePromise = renderer.preloadImage(
            'https://jf.local/no-decode.jpg'
        );
        const noDecodeImg = createdImages[createdImages.length - 1];

        if (noDecodeImg === undefined) {
            throw new Error('Expected created image');
        }

        Object.defineProperty(noDecodeImg, 'decode', {
            configurable: true,
            value: undefined
        });
        noDecodeImg.dispatchEvent(new Event('load'));
        expect(await noDecodePromise).toBe('https://jf.local/no-decode.jpg');

        const errorPromise = renderer.preloadImage(
            'https://jf.local/broken.jpg'
        );
        const errorImg = createdImages[createdImages.length - 1];

        errorImg?.dispatchEvent(new Event('error'));
        errorImg?.dispatchEvent(new Event('load'));
        expect(await errorPromise).toBeNull();

        const liveController = new AbortController();
        const abortPromise = renderer.preloadImage(
            'https://jf.local/slow.jpg',
            liveController.signal
        );
        const abortedImg = createdImages[createdImages.length - 1];

        liveController.abort();
        expect(abortedImg?.getAttribute('src')).toBe('');
        abortedImg?.dispatchEvent(new Event('error'));
        expect(await abortPromise).toBeNull();

        const midDecodeController = new AbortController();
        const deferred: { resolve?: () => void } = {};
        const midDecodePromise = renderer.preloadImage(
            'https://jf.local/mid-decode.jpg',
            midDecodeController.signal
        );
        const midDecodeImg = createdImages[createdImages.length - 1];

        if (midDecodeImg === undefined) {
            throw new Error('Expected created image');
        }

        Object.defineProperty(midDecodeImg, 'decode', {
            configurable: true,
            value: (): Promise<void> =>
                new Promise<void>((resolve) => {
                    deferred.resolve = resolve;
                })
        });
        midDecodeImg.dispatchEvent(new Event('load'));
        midDecodeController.abort();
        expect(await midDecodePromise).toBeNull();
        deferred.resolve?.();
        await Promise.resolve();
    });

    test('stops hidden OLED orbit animations, hides inactive boot/waiting containers, preserves capability classes on dispose, and maintains pause slider ARIA', () => {
        const renderer = createDomRenderer(document, true);
        const bootStage = getElement('#boot-stage');
        const waitingContainer = getElement('#waiting-container');
        const waitingMeta = getElement('#waiting-meta');
        const pauseDimmerInner = getElement('.pauseDimmerInner');
        const pauseTrack = getElement('#pause-progress-track');

        expect(pauseTrack.getAttribute('role')).toBe('slider');
        expect(pauseTrack.getAttribute('aria-valuemin')).toBe('0');
        expect(pauseTrack.getAttribute('aria-valuemax')).toBe('100');
        expect(pauseTrack.getAttribute('aria-valuenow')).toBe('0');

        // Boot mode: #boot-stage visible, #waiting-container hidden, hidden OLED orbits off
        renderer.render({
            ...BASE_VM,
            boot: { stage: 'starting', statusLabel: 'Starting up…' },
            mode: 'boot'
        });
        expect(bootStage.classList.contains('d-none')).toBe(false);
        expect(waitingContainer.classList.contains('d-none')).toBe(true);
        expect(waitingMeta.classList.contains('oled-orbit')).toBe(false);
        expect(pauseDimmerInner.classList.contains('oled-orbit')).toBe(false);

        // Branded idle waiting: #boot-stage visible, #waiting-container hidden, waitingMeta orbit off
        renderer.render({
            ...BASE_VM,
            mode: 'waiting',
            showAmbientFanart: false
        });
        expect(bootStage.classList.contains('d-none')).toBe(false);
        expect(waitingContainer.classList.contains('d-none')).toBe(true);
        expect(waitingMeta.classList.contains('oled-orbit')).toBe(false);

        // Ambient fanart waiting: #boot-stage hidden, #waiting-container visible, waitingMeta orbit active
        renderer.render({
            ...BASE_VM,
            ambientMinimalMode: false,
            mode: 'waiting',
            showAmbientFanart: true
        });
        expect(bootStage.classList.contains('d-none')).toBe(true);
        expect(waitingContainer.classList.contains('d-none')).toBe(false);
        expect(waitingMeta.classList.contains('oled-orbit')).toBe(true);

        // Ambient minimal mode stops #waiting-meta oled-orbit while keeping container visible
        renderer.render({
            ...BASE_VM,
            ambientMinimalMode: true,
            mode: 'waiting',
            showAmbientFanart: true
        });
        expect(bootStage.classList.contains('d-none')).toBe(true);
        expect(waitingContainer.classList.contains('d-none')).toBe(false);
        expect(waitingMeta.classList.contains('oled-orbit')).toBe(false);

        // Playback paused (not dimmed): both boot/waiting hidden, dimmer orbit off, slider aria-valuenow synced
        renderer.render({
            ...BASE_VM,
            mode: 'playback',
            pauseHud: {
                ...BASE_PAUSE_HUD,
                isDimmed: false,
                progressPercent: 42.4
            }
        });
        expect(bootStage.classList.contains('d-none')).toBe(true);
        expect(waitingContainer.classList.contains('d-none')).toBe(true);
        expect(waitingMeta.classList.contains('oled-orbit')).toBe(false);
        expect(pauseDimmerInner.classList.contains('oled-orbit')).toBe(false);
        expect(pauseTrack.getAttribute('aria-valuenow')).toBe('42');

        const ariaSpy = vi.spyOn(pauseTrack, 'setAttribute');

        renderer.render({
            ...BASE_VM,
            mode: 'playback',
            pauseHud: {
                ...BASE_PAUSE_HUD,
                isDimmed: false,
                progressPercent: 42.4
            }
        });
        expect(ariaSpy).not.toHaveBeenCalled();

        // Pause dimmer engaged: .pauseDimmerInner activates oled-orbit
        renderer.render({
            ...BASE_VM,
            mode: 'playback',
            pauseHud: {
                ...BASE_PAUSE_HUD,
                isDimmed: true,
                progressPercent: 42.4
            }
        });
        expect(pauseDimmerInner.classList.contains('oled-orbit')).toBe(true);

        // Live TV pause resets slider aria-valuenow to 0
        renderer.render({
            ...BASE_VM,
            mode: 'playback',
            pauseHud: {
                ...BASE_PAUSE_HUD,
                isDimmed: false,
                isLive: true,
                progressPercent: 75
            }
        });
        expect(pauseDimmerInner.classList.contains('oled-orbit')).toBe(false);
        expect(pauseTrack.getAttribute('aria-valuenow')).toBe('0');

        // Capability classes survive dispose(false) while playback/mode classes are cleared
        renderer.setDeviceUiCapabilities?.({
            castLiteOnly: true,
            dpadInputSupported: true,
            touchInputSupported: true
        });
        renderer.render({
            ...BASE_VM,
            hasClientSubtitle: true,
            mode: 'playback',
            pauseHud: {
                ...BASE_PAUSE_HUD,
                isDimmed: true,
                progressPercent: 60
            }
        });
        expect(pauseTrack.getAttribute('aria-valuenow')).toBe('60');
        expect(pauseDimmerInner.classList.contains('oled-orbit')).toBe(true);

        renderer.dispose(false);
        expect(document.body.classList.contains('waiting')).toBe(true);
        expect(document.body.classList.contains('playback')).toBe(false);
        expect(document.body.classList.contains('is-paused')).toBe(false);
        expect(document.body.classList.contains('is-dimmed')).toBe(false);
        expect(document.body.classList.contains('has-client-subtitle')).toBe(
            false
        );
        expect(document.body.classList.contains('is-lite')).toBe(true);
        expect(document.body.classList.contains('is-touch')).toBe(true);
        expect(document.body.classList.contains('is-dpad')).toBe(true);
        expect(bootStage.classList.contains('d-none')).toBe(true);
        expect(waitingContainer.classList.contains('d-none')).toBe(true);
        expect(waitingMeta.classList.contains('oled-orbit')).toBe(false);
        expect(pauseDimmerInner.classList.contains('oled-orbit')).toBe(false);
        expect(pauseTrack.getAttribute('aria-valuenow')).toBe('0');
    });
});
