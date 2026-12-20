// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { PlaybackStatsSummary } from '../../domain/formatting';
import type {
    DetailsViewModel,
    MusicViewModel,
    ReceiverViewModel,
    UpNextViewModel
} from '../../domain/state';
import type { TrickplayTilePreview } from '../../domain/trickplay';
import { mountReceiverDom } from '../../test/fakeCastRuntime';
import { createDomRenderer, formatSafeCssUrl } from '../renderer';

const BASE_DETAILS: DetailsViewModel = {
    backdropUrl: 'https://jf.local/det-bd.jpg',
    communityRating: '8.7',
    criticRating: '94',
    criticVerdict: 'fresh',
    genres: 'Sci-Fi / Adventure',
    logoUrl: 'https://jf.local/logo.png',
    miscInfo: '2024 • PG-13',
    overview: 'A mythic journey.',
    playedIndicator: { count: 4, kind: 'count' },
    posterUrl: 'https://jf.local/poster.jpg',
    progressBar: { percentage: 65, visible: true },
    title: 'Dune: Part Two'
};

const BASE_STATS: PlaybackStatsSummary = {
    audioCodec: 'EAC3',
    bitrateMbps: '12.4 Mbps',
    container: 'MP4',
    droppedFrames: '2 / 4800',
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
    lyrics: {
        active: 'Give life back to music',
        next: 'Let the music in tonight',
        previous: 'Turn on the light',
        synced: true
    },
    positionLabel: '2:14',
    progressPercent: 36,
    title: 'Give Life Back to Music'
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
    details: null,
    errorBanner: null,
    loading: null,
    locale: 'en',
    mediaBadges: [],
    mode: 'waiting',
    music: null,
    playerBackdropUrl: null,
    segmentToast: null,
    stats: null,
    trickplay: null,
    trickplayChapterName: null,
    upNext: null,
    waiting: {
        imageUrl: 'https://jf.local/bd.jpg',
        label: 'Continue Watching',
        title: 'Backdrop Movie'
    }
};

/**
 * Resolve an HTMLElement in the test document or fail fast.
 * @param selector - CSS selector to match.
 * @returns Matched HTMLElement.
 */
function getElement(selector: string): HTMLElement {
    const element = document.querySelector<HTMLElement>(selector);

    if (!element) {
        throw new Error(`Expected element matching ${selector}`);
    }

    return element;
}

/**
 * Resolve a progress bar element in the test document or fail fast.
 * @param selector - CSS selector for the HTMLProgressElement.
 * @returns Matched HTMLProgressElement.
 */
function getProgressElement(selector: string): HTMLProgressElement {
    const element = document.querySelector<HTMLProgressElement>(selector);

    if (!element) {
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
        details: vm.details
            ? {
                  ...vm.details,
                  playedIndicator: { ...vm.details.playedIndicator },
                  progressBar: { ...vm.details.progressBar }
              }
            : null,
        errorBanner: vm.errorBanner,
        loading: vm.loading ? { ...vm.loading } : null,
        locale: vm.locale,
        mediaBadges: [...vm.mediaBadges],
        mode: vm.mode,
        music: vm.music
            ? {
                  ...vm.music,
                  lyrics: vm.music.lyrics ? { ...vm.music.lyrics } : null
              }
            : null,
        playerBackdropUrl: vm.playerBackdropUrl,
        segmentToast: vm.segmentToast,
        stats: vm.stats ? { ...vm.stats } : null,
        trickplay: vm.trickplay ? { ...vm.trickplay } : null,
        trickplayChapterName: vm.trickplayChapterName,
        upNext: vm.upNext ? { ...vm.upNext } : null,
        waiting: { ...vm.waiting }
    };
}

describe('formatSafeCssUrl', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    test('accepts http and https URLs and trims surrounding whitespace', () => {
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

    test('permits blob: object URLs only when allowBlob is true while still blocking unsafe schemes', () => {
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

    test('encodes special characters and escapes backslashes so CSS url("...") cannot be broken', () => {
        const tricky =
            'https://jf.local/path with spaces/img.jpg?tag="injected"&dir=a\\b#frag"\\end';
        const formatted = formatSafeCssUrl(tricky);

        expect(formatted).toBe(
            'url("https://jf.local/path%20with%20spaces/img.jpg?tag=%22injected%22&dir=a\\\\b#frag%22\\\\end")'
        );
        expect(formatted.startsWith('url("')).toBe(true);
        expect(formatted.endsWith('")')).toBe(true);
    });

    test('escapes raw double quotes if URL serialization ever retains them', () => {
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
        mountReceiverDom(document);
    });

    afterEach(() => {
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

    test('crossfades dual-layer ambient backdrops and updates ambient clock and label cleanly', () => {
        const renderer = createDomRenderer(document, true);
        const layer0 = getElement('#waiting-container-backdrop');
        const layer1 = getElement('#waiting-backdrop-alt');
        const clock = getElement('#waiting-clock');
        const label = getElement('#waiting-label');
        const desc = getElement('#waiting-description');

        renderer.render({
            ...BASE_VM,
            ambientClock: '08:05',
            waiting: { imageUrl: null, label: '', title: '' }
        });
        expect(layer0.style.backgroundImage).toBe('');
        expect(layer1.style.backgroundImage).toBe('');
        expect(layer0.classList.contains('backdropActive')).toBe(false);
        expect(layer1.classList.contains('backdropActive')).toBe(false);
        expect(clock.textContent).toBe('08:05');
        expect(label.classList.contains('d-none')).toBe(true);
        expect(desc.textContent).toBe('');

        renderer.render({
            ...BASE_VM,
            ambientClock: '08:05',
            waiting: { imageUrl: null, label: '', title: '' }
        });
        expect(layer0.classList.contains('backdropActive')).toBe(false);

        renderer.render({
            ...BASE_VM,
            ambientClock: '08:06',
            waiting: {
                imageUrl: 'https://jf.local/bd-1.jpg',
                label: 'Continue Watching',
                title: 'First Show'
            }
        });
        expect(layer0.style.backgroundImage).toBe(
            'url("https://jf.local/bd-1.jpg")'
        );
        expect(layer0.classList.contains('backdropActive')).toBe(true);
        expect(layer1.classList.contains('backdropActive')).toBe(false);
        expect(clock.textContent).toBe('08:06');
        expect(label.textContent).toBe('Continue Watching');
        expect(label.classList.contains('d-none')).toBe(false);
        expect(desc.textContent).toBe('First Show');

        renderer.render({
            ...BASE_VM,
            ambientClock: '08:07',
            waiting: {
                imageUrl: 'https://jf.local/bd-2.jpg',
                label: 'Recently Added',
                title: 'Second Movie'
            }
        });
        expect(layer1.style.backgroundImage).toBe(
            'url("https://jf.local/bd-2.jpg")'
        );
        expect(layer0.style.backgroundImage).toBe('');
        expect(layer1.classList.contains('backdropActive')).toBe(true);
        expect(layer0.classList.contains('backdropActive')).toBe(false);

        renderer.render({
            ...BASE_VM,
            ambientClock: '08:08',
            waiting: {
                imageUrl: 'https://jf.local/bd-3.jpg',
                label: '',
                title: 'Third Movie'
            }
        });
        expect(layer0.style.backgroundImage).toBe(
            'url("https://jf.local/bd-3.jpg")'
        );
        expect(layer1.style.backgroundImage).toBe('');
        expect(layer0.classList.contains('backdropActive')).toBe(true);
        expect(layer1.classList.contains('backdropActive')).toBe(false);
        expect(label.classList.contains('d-none')).toBe(true);

        renderer.render({
            ...BASE_VM,
            waiting: {
                imageUrl: 'javascript:alert(1)',
                label: '',
                title: ''
            }
        });
        expect(layer0.style.backgroundImage).toBe('');
        expect(layer1.style.backgroundImage).toBe('');
        expect(layer0.classList.contains('backdropActive')).toBe(false);
        expect(layer1.classList.contains('backdropActive')).toBe(false);
    });

    test('renders loading, details, playback, and music modes with overlays, badges, trickplay, up-next, and multi-line stats', () => {
        const renderer = createDomRenderer(document, true);
        const videoPlayer = getElement('#video-player');
        const waitingBackdrop = getElement('#waiting-container-backdrop');
        const waitingBackdropAlt = getElement('#waiting-backdrop-alt');
        const loadingBackdrop = getElement('#loading-backdrop');
        const detailImage = getElement('.detailImage');
        const detailLogo = getElement('.detailLogo');
        const progressBar = getProgressElement('.itemProgressBar');
        const musicProgress = getProgressElement('#music-progress');

        renderer.render({
            ...BASE_VM,
            waiting: {
                imageUrl: 'https://jf.local/bd-a.jpg',
                label: '',
                title: 'A'
            }
        });
        renderer.render({
            ...BASE_VM,
            waiting: {
                imageUrl: 'https://jf.local/det-bd.jpg',
                label: '',
                title: 'B'
            }
        });
        expect(waitingBackdropAlt.classList.contains('backdropActive')).toBe(
            true
        );

        renderer.render({
            ...BASE_VM,
            loading: {
                backdropUrl: 'https://jf.local/load.jpg',
                subtitle: '2024 • 2h',
                title: 'Dune'
            },
            mode: 'loading',
            playerBackdropUrl: 'https://jf.local/load.jpg'
        });
        expect(document.body.className).toBe('loading');
        expect(waitingBackdrop.style.backgroundImage).toBe('');
        expect(waitingBackdropAlt.style.backgroundImage).toBe('');
        expect(loadingBackdrop.style.backgroundImage).toBe(
            'url("https://jf.local/load.jpg")'
        );
        expect(getElement('#loading-title').textContent).toBe('Dune');
        expect(getElement('#loading-subtitle').textContent).toBe('2024 • 2h');
        expect(videoPlayer.style.getPropertyValue('--background-image')).toBe(
            'url("https://jf.local/load.jpg")'
        );

        renderer.render({
            ...BASE_VM,
            details: BASE_DETAILS,
            mode: 'details',
            playerBackdropUrl: null
        });
        expect(document.body.className).toBe('details');
        expect(videoPlayer.style.getPropertyValue('--background-image')).toBe(
            ''
        );
        expect(waitingBackdrop.style.backgroundImage).toBe(
            'url("https://jf.local/det-bd.jpg")'
        );
        expect(waitingBackdrop.classList.contains('backdropActive')).toBe(true);
        expect(waitingBackdropAlt.classList.contains('backdropActive')).toBe(
            false
        );
        expect(detailImage.style.backgroundImage).toBe(
            'url("https://jf.local/poster.jpg")'
        );
        expect(detailLogo.style.backgroundImage).toBe(
            'url("https://jf.local/logo.png")'
        );
        expect(getElement('.displayName').textContent).toBe('Dune: Part Two');
        expect(getElement('#miscInfo').textContent).toBe('2024 • PG-13');
        expect(getElement('.genres').textContent).toBe('Sci-Fi / Adventure');
        expect(getElement('.overview').textContent).toBe('A mythic journey.');
        expect(getElement('#star-rating-value').textContent).toBe('8.7');
        expect(getElement('#star-rating').classList.contains('d-none')).toBe(
            false
        );
        expect(
            getElement('#star-rating-value').classList.contains('d-none')
        ).toBe(false);
        expect(getElement('#critic-rating').classList.contains('fresh')).toBe(
            true
        );
        expect(getElement('#critic-rating').classList.contains('rotten')).toBe(
            false
        );
        expect(getElement('#critic-rating-value').textContent).toBe('94');
        expect(
            getElement('#played-indicator-ok').classList.contains('d-none')
        ).toBe(true);
        expect(
            getElement('#played-indicator-value').classList.contains('d-none')
        ).toBe(false);
        expect(getElement('#played-indicator-value').textContent).toBe('4');
        expect(
            getElement('.detailImageProgressContainer').classList.contains(
                'd-none'
            )
        ).toBe(false);
        expect(progressBar.value).toBe(65);

        renderer.render({
            ...BASE_VM,
            details: {
                ...BASE_DETAILS,
                backdropUrl: 'https://jf.local/ignored-during-playback.jpg',
                communityRating: null,
                criticRating: '42',
                criticVerdict: 'rotten',
                genres: '',
                logoUrl: null,
                miscInfo: '',
                overview: '',
                playedIndicator: { kind: 'played' },
                posterUrl: null,
                progressBar: { percentage: 0, visible: false },
                title: 'Old Movie'
            },
            errorBanner: 'Transcode retry failed',
            mediaBadges: ['4K', 'HDR10', '<img src=x onerror=alert(1)>'],
            mode: 'playback',
            playerBackdropUrl: 'javascript:alert(1)',
            segmentToast: 'Skipped Intro',
            stats: BASE_STATS,
            trickplay: BASE_TRICKPLAY,
            trickplayChapterName: 'Chapter 1: Arrakis',
            upNext: BASE_UP_NEXT
        });

        expect(document.body.className).toBe('playback');
        expect(waitingBackdrop.style.backgroundImage).toBe('');
        expect(waitingBackdropAlt.style.backgroundImage).toBe('');
        expect(detailImage.style.backgroundImage).toBe('');
        expect(detailLogo.style.backgroundImage).toBe('');
        expect(videoPlayer.style.getPropertyValue('--background-image')).toBe(
            ''
        );
        expect(getElement('#star-rating').classList.contains('d-none')).toBe(
            true
        );
        expect(getElement('#critic-rating').classList.contains('fresh')).toBe(
            false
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
        expect(progressBar.value).toBe(0);

        const mediaBadges = getElement('#media-badges');

        expect(mediaBadges.classList.contains('d-none')).toBe(false);
        expect(mediaBadges.children).toHaveLength(3);
        expect(mediaBadges.querySelectorAll('img')).toHaveLength(0);
        expect(mediaBadges.children[0]?.textContent).toBe('4K');
        expect(mediaBadges.children[1]?.textContent).toBe('HDR10');
        expect(mediaBadges.children[2]?.textContent).toBe(
            '<img src=x onerror=alert(1)>'
        );

        expect(getElement('#segment-toast').classList.contains('d-none')).toBe(
            false
        );
        expect(getElement('#segment-toast').textContent).toBe('Skipped Intro');
        expect(getElement('#error-toast').classList.contains('d-none')).toBe(
            false
        );
        expect(getElement('#error-toast').textContent).toBe(
            'Transcode retry failed'
        );

        const trickplay = getElement('#trickplay-preview');

        expect(trickplay.classList.contains('d-none')).toBe(false);
        expect(trickplay.style.backgroundImage).toBe(
            'url("https://jf.local/Videos/1/Trickplay/320/0.jpg")'
        );
        expect(trickplay.style.backgroundPosition).toBe('-320px -180px');
        expect(trickplay.style.width).toBe('320px');
        expect(trickplay.style.height).toBe('180px');
        expect(trickplay.textContent).toBe('Chapter 1: Arrakis');

        expect(
            getElement('#up-next-overlay').classList.contains('d-none')
        ).toBe(false);
        expect(getElement('#up-next-thumb').style.backgroundImage).toBe(
            'url("https://jf.local/ep2.jpg")'
        );
        expect(getElement('#up-next-countdown').textContent).toBe(
            'Up Next in 15s'
        );
        expect(getElement('#up-next-title').textContent).toBe('Andor');
        expect(getElement('#up-next-subtitle').textContent).toBe(
            'S1:E2 • The Next Chapter'
        );

        expect(getElement('#stats-overlay').classList.contains('d-none')).toBe(
            false
        );
        expect(getElement('#stats-overlay').textContent).toBe(
            [
                'Play Method: DirectStream',
                'Video: HEVC • HDR10 • 3840×2160',
                'Audio: EAC3 • MP4',
                'Bitrate: 12.4 Mbps (Live: 18.2 Mbps)',
                'TV Output: 3840×2160 • HDR • Surround',
                'Frames: Dropped 2 / 4800 • Stalls 0',
                'Subtitle: English'
            ].join('\n')
        );

        renderer.render({
            ...BASE_VM,
            mode: 'music',
            music: BASE_MUSIC,
            trickplay: {
                ...BASE_TRICKPLAY,
                url: 'javascript:alert(1)'
            }
        });
        expect(document.body.className).toBe('music');
        expect(getElement('#music-backdrop').style.backgroundImage).toBe(
            'url("https://jf.local/album.jpg")'
        );
        expect(getElement('#music-cover').style.backgroundImage).toBe(
            'url("https://jf.local/album.jpg")'
        );
        expect(getElement('#music-title').textContent).toBe(
            'Give Life Back to Music'
        );
        expect(getElement('#music-artist').textContent).toBe('Daft Punk');
        expect(getElement('#music-album').textContent).toBe(
            'Random Access Memories'
        );
        expect(getElement('#music-badge').classList.contains('d-none')).toBe(
            false
        );
        expect(getElement('#music-badge').textContent).toBe(
            'FLAC • 96 kHz • 24-bit'
        );
        expect(getElement('#music-position').textContent).toBe('2:14');
        expect(getElement('#music-duration').textContent).toBe('6:09');
        expect(musicProgress.value).toBe(36);
        expect(getElement('#music-lyric-prev').textContent).toBe(
            'Turn on the light'
        );
        expect(getElement('#music-lyric-active').textContent).toBe(
            'Give life back to music'
        );
        expect(getElement('#music-lyric-next').textContent).toBe(
            'Let the music in tonight'
        );
        expect(trickplay.classList.contains('d-none')).toBe(true);
        expect(trickplay.style.backgroundImage).toBe('');
        expect(trickplay.textContent).toBe('');
        expect(
            getElement('#up-next-overlay').classList.contains('d-none')
        ).toBe(true);
        expect(mediaBadges.classList.contains('d-none')).toBe(true);
        expect(mediaBadges.children).toHaveLength(0);

        renderer.render({
            ...BASE_VM,
            mode: 'music',
            music: {
                ...BASE_MUSIC,
                artworkUrl: null,
                audioBadge: '',
                lyrics: null,
                progressPercent: Number.NaN
            }
        });
        expect(getElement('#music-backdrop').style.backgroundImage).toBe('');
        expect(getElement('#music-cover').style.backgroundImage).toBe('');
        expect(getElement('#music-badge').classList.contains('d-none')).toBe(
            true
        );
        expect(musicProgress.value).toBe(0);
        expect(getElement('#music-lyric-prev').textContent).toBe('');
        expect(getElement('#music-lyric-active').textContent).toBe('');
        expect(getElement('#music-lyric-next').textContent).toBe('');

        renderer.render({
            ...BASE_VM,
            details: {
                ...BASE_DETAILS,
                backdropUrl: 'data:image/png;base64,AAAA',
                criticRating: null,
                criticVerdict: null,
                playedIndicator: { kind: 'hidden' }
            },
            mode: 'details',
            stats: {
                ...BASE_STATS,
                bitrateMbps: '8.1 Mbps',
                subtitle: 'Off'
            }
        });
        expect(waitingBackdrop.style.backgroundImage).toBe('');
        expect(waitingBackdrop.classList.contains('backdropActive')).toBe(
            false
        );
        expect(getElement('#critic-rating').classList.contains('d-none')).toBe(
            true
        );
        expect(
            getElement('#played-indicator-ok').classList.contains('d-none')
        ).toBe(true);
        expect(
            getElement('#played-indicator-value').classList.contains('d-none')
        ).toBe(true);
        expect(getElement('#stats-overlay').textContent).toContain(
            'Bitrate: 8.1 Mbps (Live: 18.2 Mbps)'
        );

        renderer.render({
            ...BASE_VM,
            details: {
                ...BASE_DETAILS,
                backdropUrl: null,
                criticRating: null,
                criticVerdict: 'fresh'
            },
            mode: 'details',
            stats: null
        });
        expect(getElement('#critic-rating').classList.contains('d-none')).toBe(
            true
        );
        expect(getElement('#stats-overlay').textContent).toBe('');
        expect(getElement('#stats-overlay').classList.contains('d-none')).toBe(
            true
        );
    });

    test('performs zero redundant DOM writes on repeated renders and updates only changed fields', () => {
        const renderer = createDomRenderer(document, true);
        const videoPlayer = getElement('#video-player');
        const waitingBackdrop = getElement('#waiting-container-backdrop');
        const waitingBackdropAlt = getElement('#waiting-backdrop-alt');
        const waitingClock = getElement('#waiting-clock');
        const waitingLabel = getElement('#waiting-label');
        const waitingDescription = getElement('#waiting-description');
        const loadingBackdrop = getElement('#loading-backdrop');
        const loadingTitle = getElement('#loading-title');
        const loadingSubtitle = getElement('#loading-subtitle');
        const musicBackdrop = getElement('#music-backdrop');
        const musicCover = getElement('#music-cover');
        const musicTitle = getElement('#music-title');
        const musicProgress = getProgressElement('#music-progress');
        const musicLyricActive = getElement('#music-lyric-active');
        const detailImage = getElement('.detailImage');
        const detailLogo = getElement('.detailLogo');
        const displayName = getElement('.displayName');
        const miscInfo = getElement('#miscInfo');
        const genres = getElement('.genres');
        const overview = getElement('.overview');
        const criticRating = getElement('#critic-rating');
        const criticRatingValue = getElement('#critic-rating-value');
        const starRating = getElement('#star-rating');
        const starRatingValue = getElement('#star-rating-value');
        const playedOk = getElement('#played-indicator-ok');
        const playedValue = getElement('#played-indicator-value');
        const progressContainer = getElement('.detailImageProgressContainer');
        const progressBar = getProgressElement('.itemProgressBar');
        const mediaBadges = getElement('#media-badges');
        const segmentToast = getElement('#segment-toast');
        const errorToast = getElement('#error-toast');
        const trickplayPreview = getElement('#trickplay-preview');
        const upNextOverlay = getElement('#up-next-overlay');
        const upNextCountdown = getElement('#up-next-countdown');
        const statsOverlay = getElement('#stats-overlay');

        const fullVm: ReceiverViewModel = {
            ambientClock: '22:10',
            details: BASE_DETAILS,
            errorBanner: 'Buffering slowly',
            loading: {
                backdropUrl: 'https://jf.local/load.jpg',
                subtitle: '2024 • 2h 46m',
                title: 'Dune: Part Two'
            },
            locale: 'en',
            mediaBadges: ['4K', 'HDR10'],
            mode: 'details',
            music: BASE_MUSIC,
            playerBackdropUrl: 'https://jf.local/player-bd.jpg',
            segmentToast: 'Skipped Intro',
            stats: BASE_STATS,
            trickplay: BASE_TRICKPLAY,
            trickplayChapterName: 'Prologue',
            upNext: BASE_UP_NEXT,
            waiting: {
                imageUrl: 'https://jf.local/wait.jpg',
                label: 'Continue Watching',
                title: 'Waiting Title'
            }
        };

        renderer.render(fullVm);

        const bodyClassSpy = vi.spyOn(document.body, 'className', 'set');
        const setPropSpy = vi.spyOn(videoPlayer.style, 'setProperty');
        const removePropSpy = vi.spyOn(videoPlayer.style, 'removeProperty');
        const waitingBgSpy = vi.spyOn(waitingBackdrop.style, 'setProperty');
        const waitingAltBgSpy = vi.spyOn(
            waitingBackdropAlt.style,
            'setProperty'
        );
        const waitingClockSpy = vi.spyOn(waitingClock, 'textContent', 'set');
        const waitingLabelSpy = vi.spyOn(waitingLabel, 'textContent', 'set');
        const waitingTextSpy = vi.spyOn(
            waitingDescription,
            'textContent',
            'set'
        );
        const loadingBgSpy = vi.spyOn(loadingBackdrop.style, 'setProperty');
        const loadingTitleSpy = vi.spyOn(loadingTitle, 'textContent', 'set');
        const loadingSubtitleSpy = vi.spyOn(
            loadingSubtitle,
            'textContent',
            'set'
        );
        const musicBgSpy = vi.spyOn(musicBackdrop.style, 'setProperty');
        const musicCoverSpy = vi.spyOn(musicCover.style, 'setProperty');
        const musicTitleSpy = vi.spyOn(musicTitle, 'textContent', 'set');
        const musicProgressSpy = vi.spyOn(musicProgress, 'value', 'set');
        const musicLyricSpy = vi.spyOn(musicLyricActive, 'textContent', 'set');
        const posterBgSpy = vi.spyOn(detailImage.style, 'setProperty');
        const logoBgSpy = vi.spyOn(detailLogo.style, 'setProperty');
        const displayNameSpy = vi.spyOn(displayName, 'textContent', 'set');
        const miscInfoSpy = vi.spyOn(miscInfo, 'textContent', 'set');
        const genresSpy = vi.spyOn(genres, 'textContent', 'set');
        const overviewSpy = vi.spyOn(overview, 'textContent', 'set');
        const criticToggleSpy = vi.spyOn(criticRating.classList, 'toggle');
        const criticTextSpy = vi.spyOn(criticRatingValue, 'textContent', 'set');
        const starToggleSpy = vi.spyOn(starRating.classList, 'toggle');
        const starTextSpy = vi.spyOn(starRatingValue, 'textContent', 'set');
        const playedOkToggleSpy = vi.spyOn(playedOk.classList, 'toggle');
        const playedValueToggleSpy = vi.spyOn(playedValue.classList, 'toggle');
        const playedValueTextSpy = vi.spyOn(playedValue, 'textContent', 'set');
        const progressToggleSpy = vi.spyOn(
            progressContainer.classList,
            'toggle'
        );
        const progressValSpy = vi.spyOn(progressBar, 'value', 'set');
        const badgesReplaceSpy = vi.spyOn(mediaBadges, 'replaceChildren');
        const segmentTextSpy = vi.spyOn(segmentToast, 'textContent', 'set');
        const errorTextSpy = vi.spyOn(errorToast, 'textContent', 'set');
        const trickplayStyleSpy = vi.spyOn(
            trickplayPreview.style,
            'setProperty'
        );
        const trickplayTextSpy = vi.spyOn(
            trickplayPreview,
            'textContent',
            'set'
        );
        const upNextToggleSpy = vi.spyOn(upNextOverlay.classList, 'toggle');
        const upNextCountdownSpy = vi.spyOn(
            upNextCountdown,
            'textContent',
            'set'
        );
        const statsTextSpy = vi.spyOn(statsOverlay, 'textContent', 'set');
        const statsToggleSpy = vi.spyOn(statsOverlay.classList, 'toggle');

        const clearAllSpies = (): void => {
            bodyClassSpy.mockClear();
            setPropSpy.mockClear();
            removePropSpy.mockClear();
            waitingBgSpy.mockClear();
            waitingAltBgSpy.mockClear();
            waitingClockSpy.mockClear();
            waitingLabelSpy.mockClear();
            waitingTextSpy.mockClear();
            loadingBgSpy.mockClear();
            loadingTitleSpy.mockClear();
            loadingSubtitleSpy.mockClear();
            musicBgSpy.mockClear();
            musicCoverSpy.mockClear();
            musicTitleSpy.mockClear();
            musicProgressSpy.mockClear();
            musicLyricSpy.mockClear();
            posterBgSpy.mockClear();
            logoBgSpy.mockClear();
            displayNameSpy.mockClear();
            miscInfoSpy.mockClear();
            genresSpy.mockClear();
            overviewSpy.mockClear();
            criticToggleSpy.mockClear();
            criticTextSpy.mockClear();
            starToggleSpy.mockClear();
            starTextSpy.mockClear();
            playedOkToggleSpy.mockClear();
            playedValueToggleSpy.mockClear();
            playedValueTextSpy.mockClear();
            progressToggleSpy.mockClear();
            progressValSpy.mockClear();
            badgesReplaceSpy.mockClear();
            segmentTextSpy.mockClear();
            errorTextSpy.mockClear();
            trickplayStyleSpy.mockClear();
            trickplayTextSpy.mockClear();
            upNextToggleSpy.mockClear();
            upNextCountdownSpy.mockClear();
            statsTextSpy.mockClear();
            statsToggleSpy.mockClear();
        };

        renderer.render(cloneViewModel(fullVm));
        renderer.render(cloneViewModel(fullVm));

        expect(bodyClassSpy).not.toHaveBeenCalled();
        expect(setPropSpy).not.toHaveBeenCalled();
        expect(removePropSpy).not.toHaveBeenCalled();
        expect(waitingBgSpy).not.toHaveBeenCalled();
        expect(waitingAltBgSpy).not.toHaveBeenCalled();
        expect(waitingClockSpy).not.toHaveBeenCalled();
        expect(waitingLabelSpy).not.toHaveBeenCalled();
        expect(waitingTextSpy).not.toHaveBeenCalled();
        expect(loadingBgSpy).not.toHaveBeenCalled();
        expect(loadingTitleSpy).not.toHaveBeenCalled();
        expect(loadingSubtitleSpy).not.toHaveBeenCalled();
        expect(musicBgSpy).not.toHaveBeenCalled();
        expect(musicCoverSpy).not.toHaveBeenCalled();
        expect(musicTitleSpy).not.toHaveBeenCalled();
        expect(musicProgressSpy).not.toHaveBeenCalled();
        expect(musicLyricSpy).not.toHaveBeenCalled();
        expect(posterBgSpy).not.toHaveBeenCalled();
        expect(logoBgSpy).not.toHaveBeenCalled();
        expect(displayNameSpy).not.toHaveBeenCalled();
        expect(miscInfoSpy).not.toHaveBeenCalled();
        expect(genresSpy).not.toHaveBeenCalled();
        expect(overviewSpy).not.toHaveBeenCalled();
        expect(criticToggleSpy).not.toHaveBeenCalled();
        expect(criticTextSpy).not.toHaveBeenCalled();
        expect(starToggleSpy).not.toHaveBeenCalled();
        expect(starTextSpy).not.toHaveBeenCalled();
        expect(playedOkToggleSpy).not.toHaveBeenCalled();
        expect(playedValueToggleSpy).not.toHaveBeenCalled();
        expect(playedValueTextSpy).not.toHaveBeenCalled();
        expect(progressToggleSpy).not.toHaveBeenCalled();
        expect(progressValSpy).not.toHaveBeenCalled();
        expect(badgesReplaceSpy).not.toHaveBeenCalled();
        expect(segmentTextSpy).not.toHaveBeenCalled();
        expect(errorTextSpy).not.toHaveBeenCalled();
        expect(trickplayStyleSpy).not.toHaveBeenCalled();
        expect(trickplayTextSpy).not.toHaveBeenCalled();
        expect(upNextToggleSpy).not.toHaveBeenCalled();
        expect(upNextCountdownSpy).not.toHaveBeenCalled();
        expect(statsTextSpy).not.toHaveBeenCalled();
        expect(statsToggleSpy).not.toHaveBeenCalled();

        renderer.render({
            ...cloneViewModel(fullVm),
            mediaBadges: ['4K', 'DV'],
            music: { ...BASE_MUSIC, progressPercent: 145 },
            stats: { ...BASE_STATS, liveBitrateMbps: '22.0 Mbps' },
            trickplay: { ...BASE_TRICKPLAY, offsetX: 640 },
            trickplayChapterName: 'Act II',
            upNext: { ...BASE_UP_NEXT, countdownSec: 14 }
        });
        expect(badgesReplaceSpy).toHaveBeenCalledTimes(1);
        expect(musicProgressSpy).toHaveBeenCalledTimes(1);
        expect(musicProgress.value).toBe(100);
        expect(musicTitleSpy).not.toHaveBeenCalled();
        expect(statsTextSpy).toHaveBeenCalledTimes(1);
        expect(statsToggleSpy).not.toHaveBeenCalled();
        expect(trickplayStyleSpy).toHaveBeenCalledTimes(1);
        expect(trickplayTextSpy).toHaveBeenCalledTimes(1);
        expect(trickplayPreview.textContent).toBe('Act II');
        expect(upNextCountdownSpy).toHaveBeenCalledTimes(1);
        expect(upNextToggleSpy).not.toHaveBeenCalled();
        expect(bodyClassSpy).not.toHaveBeenCalled();
        clearAllSpies();

        renderer.render({
            ...cloneViewModel(fullVm),
            mediaBadges: ['4K', 'DV'],
            mode: 'waiting',
            music: { ...BASE_MUSIC, progressPercent: 145 },
            playerBackdropUrl: null,
            stats: { ...BASE_STATS, liveBitrateMbps: '22.0 Mbps' },
            trickplay: {
                ...BASE_TRICKPLAY,
                height: 240,
                offsetX: 640,
                width: 426
            },
            trickplayChapterName: 'Act II',
            upNext: { ...BASE_UP_NEXT, countdownSec: 14 }
        });
        expect(bodyClassSpy).toHaveBeenCalledTimes(1);
        expect(waitingAltBgSpy).toHaveBeenCalledTimes(1);
        expect(waitingClockSpy).toHaveBeenCalledTimes(1);
        expect(waitingLabelSpy).toHaveBeenCalledTimes(1);
        expect(waitingTextSpy).toHaveBeenCalledTimes(1);
        expect(removePropSpy).toHaveBeenCalledTimes(1);
        expect(trickplayStyleSpy).toHaveBeenCalledTimes(2);
        expect(trickplayTextSpy).not.toHaveBeenCalled();
        expect(badgesReplaceSpy).not.toHaveBeenCalled();
        clearAllSpies();

        renderer.render({
            ...cloneViewModel(fullVm),
            details: {
                ...BASE_DETAILS,
                criticRating: '45',
                criticVerdict: 'rotten',
                playedIndicator: { count: 7, kind: 'count' },
                progressBar: { percentage: 80, visible: true }
            },
            errorBanner: 'Connection lost',
            mediaBadges: ['4K', 'DV'],
            mode: 'waiting',
            music: { ...BASE_MUSIC, progressPercent: -5 },
            playerBackdropUrl: null,
            segmentToast: 'Skipped Recap',
            stats: { ...BASE_STATS, liveBitrateMbps: '22.0 Mbps' },
            trickplay: {
                ...BASE_TRICKPLAY,
                height: 240,
                offsetX: 640,
                width: 426
            },
            trickplayChapterName: 'Act II',
            upNext: { ...BASE_UP_NEXT, countdownSec: 14 }
        });
        expect(criticToggleSpy).toHaveBeenCalledTimes(2);
        expect(criticTextSpy).toHaveBeenCalledTimes(1);
        expect(playedValueTextSpy).toHaveBeenCalledTimes(1);
        expect(progressValSpy).toHaveBeenCalledTimes(1);
        expect(segmentTextSpy).toHaveBeenCalledTimes(1);
        expect(errorTextSpy).toHaveBeenCalledTimes(1);
        expect(musicProgressSpy).toHaveBeenCalledTimes(1);
        expect(musicProgress.value).toBe(0);
        expect(waitingAltBgSpy).not.toHaveBeenCalled();
        expect(waitingClockSpy).not.toHaveBeenCalled();
    });

    test('dispose clears every DOM element and overlay and resets memoization cache for subsequent renders', () => {
        const renderer = createDomRenderer(document, true);
        const videoPlayer = getElement('#video-player');
        const waitingBackdrop = getElement('#waiting-container-backdrop');
        const waitingBackdropAlt = getElement('#waiting-backdrop-alt');
        const detailImage = getElement('.detailImage');
        const detailLogo = getElement('.detailLogo');
        const loadingBackdrop = getElement('#loading-backdrop');
        const statsOverlay = getElement('#stats-overlay');
        const progressBar = getProgressElement('.itemProgressBar');
        const musicProgress = getProgressElement('#music-progress');

        const vm: ReceiverViewModel = {
            ambientClock: '23:59',
            details: BASE_DETAILS,
            errorBanner: 'Playback error',
            loading: {
                backdropUrl: 'https://jf.local/load.jpg',
                subtitle: 'Subtitle',
                title: 'Loading Title'
            },
            locale: 'en',
            mediaBadges: ['4K', 'Atmos'],
            mode: 'details',
            music: BASE_MUSIC,
            playerBackdropUrl: 'https://jf.local/player.jpg',
            segmentToast: 'Skipped Intro',
            stats: BASE_STATS,
            trickplay: BASE_TRICKPLAY,
            trickplayChapterName: 'Opening',
            upNext: BASE_UP_NEXT,
            waiting: {
                imageUrl: 'https://jf.local/bd.jpg',
                label: 'Up Next',
                title: 'Wait'
            }
        };

        renderer.render(vm);
        renderer.dispose();

        expect(document.body.className).toBe('waiting');
        expect(waitingBackdrop.style.backgroundImage).toBe('');
        expect(waitingBackdropAlt.style.backgroundImage).toBe('');
        expect(waitingBackdrop.classList.contains('backdropActive')).toBe(
            false
        );
        expect(waitingBackdropAlt.classList.contains('backdropActive')).toBe(
            false
        );
        expect(getElement('#waiting-clock').textContent).toBe('');
        expect(getElement('#waiting-label').classList.contains('d-none')).toBe(
            true
        );
        expect(detailImage.style.backgroundImage).toBe('');
        expect(detailLogo.style.backgroundImage).toBe('');
        expect(loadingBackdrop.style.backgroundImage).toBe('');
        expect(videoPlayer.style.getPropertyValue('--background-image')).toBe(
            ''
        );
        expect(getElement('#music-backdrop').style.backgroundImage).toBe('');
        expect(getElement('#music-cover').style.backgroundImage).toBe('');
        expect(getElement('#music-title').textContent).toBe('');
        expect(getElement('#music-badge').classList.contains('d-none')).toBe(
            true
        );
        expect(musicProgress.value).toBe(0);
        expect(getElement('#media-badges').children).toHaveLength(0);
        expect(getElement('#media-badges').classList.contains('d-none')).toBe(
            true
        );
        expect(getElement('#segment-toast').classList.contains('d-none')).toBe(
            true
        );
        expect(getElement('#error-toast').classList.contains('d-none')).toBe(
            true
        );
        expect(
            getElement('#trickplay-preview').classList.contains('d-none')
        ).toBe(true);
        expect(getElement('#trickplay-preview').textContent).toBe('');
        expect(
            getElement('#up-next-overlay').classList.contains('d-none')
        ).toBe(true);
        expect(statsOverlay.textContent).toBe('');
        expect(statsOverlay.classList.contains('d-none')).toBe(true);
        expect(getElement('.displayName').textContent).toBe('');
        expect(getElement('#critic-rating').classList.contains('fresh')).toBe(
            false
        );
        expect(progressBar.value).toBe(0);

        renderer.render(vm);
        expect(document.body.className).toBe('details');
        expect(waitingBackdrop.style.backgroundImage).toBe(
            'url("https://jf.local/det-bd.jpg")'
        );
        expect(detailImage.style.backgroundImage).toBe(
            'url("https://jf.local/poster.jpg")'
        );
        expect(detailLogo.style.backgroundImage).toBe(
            'url("https://jf.local/logo.png")'
        );
        expect(loadingBackdrop.style.backgroundImage).toBe(
            'url("https://jf.local/load.jpg")'
        );
        expect(videoPlayer.style.getPropertyValue('--background-image')).toBe(
            'url("https://jf.local/player.jpg")'
        );
        expect(getElement('#media-badges').children).toHaveLength(2);
        expect(getElement('#segment-toast').textContent).toBe('Skipped Intro');
        expect(getElement('#error-toast').textContent).toBe('Playback error');
        expect(
            getElement('#trickplay-preview').classList.contains('d-none')
        ).toBe(false);
        expect(getElement('#trickplay-preview').textContent).toBe('Opening');
        expect(
            getElement('#up-next-overlay').classList.contains('d-none')
        ).toBe(false);
        expect(statsOverlay.classList.contains('d-none')).toBe(false);
        expect(statsOverlay.textContent).toContain('DirectStream');
        expect(getElement('.displayName').textContent).toBe('Dune: Part Two');
        expect(getElement('#critic-rating').classList.contains('fresh')).toBe(
            true
        );
        expect(progressBar.value).toBe(65);
        expect(musicProgress.value).toBe(36);
    });

    test('hides body on audio-only Cast devices and throws ReferenceError with missing selector', () => {
        const audioRenderer = createDomRenderer(document, false);

        expect(document.body.style.display).toBe('none');
        audioRenderer.render({
            ...BASE_VM,
            mode: 'playback',
            playerBackdropUrl: 'https://jf.local/x.jpg',
            stats: BASE_STATS
        });
        expect(document.body.className).toBe('waiting');
        expect(getElement('#stats-overlay').classList.contains('d-none')).toBe(
            true
        );

        audioRenderer.setDisplaySupported(true);
        expect(document.body.style.display).toBe('');
        audioRenderer.render({
            ...BASE_VM,
            mode: 'playback',
            playerBackdropUrl: 'https://jf.local/x.jpg',
            stats: BASE_STATS
        });
        expect(document.body.className).toBe('playback');
        expect(getElement('#stats-overlay').classList.contains('d-none')).toBe(
            false
        );

        audioRenderer.setDisplaySupported(false);
        expect(document.body.style.display).toBe('none');

        getElement('#stats-overlay').remove();
        expect(() => createDomRenderer(document, true)).toThrow(
            new ReferenceError('Missing required DOM element: #stats-overlay')
        );

        mountReceiverDom(document);
        getElement('#subtitle-canvas').remove();
        expect(() => createDomRenderer(document, true)).toThrow(
            new ReferenceError('Missing required DOM element: #subtitle-canvas')
        );

        document.body.innerHTML = '';
        expect(() => createDomRenderer(document, true)).toThrow(ReferenceError);
    });

    test('preloadImage handles null, empty, pre-aborted, load, error, live abort, and duplicate events cleanly', async () => {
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
        const loadedImg = createdImages.at(-1);

        expect(loadedImg).toBeDefined();
        expect(loadedImg?.getAttribute('src')).toBe(
            'https://jf.local/loaded.jpg'
        );
        loadedImg?.dispatchEvent(new Event('load'));
        loadedImg?.dispatchEvent(new Event('error'));
        loadController.abort();
        expect(await loadPromise).toBe('https://jf.local/loaded.jpg');
        expect(removeListenerSpy).toHaveBeenCalledWith(
            'abort',
            expect.any(Function)
        );

        const noSignalPromise = renderer.preloadImage(
            'https://jf.local/no-signal.jpg'
        );
        const noSignalImg = createdImages.at(-1);

        noSignalImg?.dispatchEvent(new Event('load'));
        expect(await noSignalPromise).toBe('https://jf.local/no-signal.jpg');

        const errorPromise = renderer.preloadImage(
            'https://jf.local/broken.jpg'
        );
        const errorImg = createdImages.at(-1);

        errorImg?.dispatchEvent(new Event('error'));
        errorImg?.dispatchEvent(new Event('load'));
        expect(await errorPromise).toBeNull();

        const liveController = new AbortController();
        const abortPromise = renderer.preloadImage(
            'https://jf.local/slow.jpg',
            liveController.signal
        );
        const abortedImg = createdImages.at(-1);

        liveController.abort();
        expect(abortedImg?.getAttribute('src')).toBe('');
        abortedImg?.dispatchEvent(new Event('error'));
        expect(await abortPromise).toBeNull();
    });

    test('renders blob: URLs exclusively for #trickplay-preview and blocks blob: URLs on backdrops and artwork', () => {
        const renderer = createDomRenderer(document, true);

        renderer.render({
            ...BASE_VM,
            mode: 'playback',
            playerBackdropUrl: 'blob:https://jf.local/blocked-backdrop',
            trickplay: {
                ...BASE_TRICKPLAY,
                url: 'blob:https://jf.local/tile-0'
            },
            upNext: {
                ...BASE_UP_NEXT,
                artworkUrl: 'blob:https://jf.local/blocked-thumb'
            }
        });

        const trickplay = getElement('#trickplay-preview');

        expect(trickplay.classList.contains('d-none')).toBe(false);
        expect(trickplay.style.backgroundImage).toBe(
            'url("blob:https://jf.local/tile-0")'
        );
        expect(
            getElement('#video-player').style.getPropertyValue(
                '--background-image'
            )
        ).toBe('');
        expect(getElement('#up-next-thumb').style.backgroundImage).toBe('');
    });

    test('releases both waiting backdrop GPU textures when leaving waiting mode and restores cleanly upon return', () => {
        const renderer = createDomRenderer(document, true);
        const layer0 = getElement('#waiting-container-backdrop');
        const layer1 = getElement('#waiting-backdrop-alt');

        renderer.render({
            ...BASE_VM,
            waiting: {
                imageUrl: 'https://jf.local/ambient-1.jpg',
                label: 'Continue Watching',
                title: 'Show One'
            }
        });
        expect(layer0.style.backgroundImage).toBe(
            'url("https://jf.local/ambient-1.jpg")'
        );
        expect(layer1.style.backgroundImage).toBe('');

        renderer.render({
            ...BASE_VM,
            waiting: {
                imageUrl: 'https://jf.local/ambient-2.jpg',
                label: 'Continue Watching',
                title: 'Show Two'
            }
        });
        expect(layer0.style.backgroundImage).toBe('');
        expect(layer1.style.backgroundImage).toBe(
            'url("https://jf.local/ambient-2.jpg")'
        );

        renderer.render({
            ...BASE_VM,
            mode: 'playback'
        });
        expect(layer0.style.backgroundImage).toBe('');
        expect(layer1.style.backgroundImage).toBe('');
        expect(layer0.classList.contains('backdropActive')).toBe(false);
        expect(layer1.classList.contains('backdropActive')).toBe(false);

        renderer.render({
            ...BASE_VM,
            waiting: {
                imageUrl: 'https://jf.local/ambient-2.jpg',
                label: 'Continue Watching',
                title: 'Show Two'
            }
        });
        expect(layer0.style.backgroundImage).toBe(
            'url("https://jf.local/ambient-2.jpg")'
        );
        expect(layer0.classList.contains('backdropActive')).toBe(true);
        expect(layer1.style.backgroundImage).toBe('');

        renderer.render({
            ...BASE_VM,
            details: null,
            mode: 'details'
        });
        expect(layer0.style.backgroundImage).toBe('');
        expect(layer1.style.backgroundImage).toBe('');

        renderer.render({
            ...BASE_VM,
            waiting: {
                imageUrl: 'https://jf.local/ambient-3.jpg',
                label: '',
                title: 'Show Three'
            }
        });
        renderer.render({
            ...BASE_VM,
            waiting: {
                imageUrl: 'https://jf.local/ambient-4.jpg',
                label: '',
                title: 'Show Four'
            }
        });
        expect(layer1.style.backgroundImage).toBe(
            'url("https://jf.local/ambient-4.jpg")'
        );

        renderer.render({
            ...BASE_VM,
            details: BASE_DETAILS,
            mode: 'details'
        });
        expect(layer0.style.backgroundImage).toBe(
            'url("https://jf.local/det-bd.jpg")'
        );
        expect(layer1.style.backgroundImage).toBe('');
        expect(layer1.classList.contains('backdropActive')).toBe(false);
    });

    test('renders and clears trickplayChapterName on #trickplay-preview across chapter changes and hiding', () => {
        const renderer = createDomRenderer(document, true);
        const trickplay = getElement('#trickplay-preview');

        renderer.render({
            ...BASE_VM,
            mode: 'playback',
            trickplay: BASE_TRICKPLAY,
            trickplayChapterName: 'Chapter 1: Intro'
        });
        expect(trickplay.textContent).toBe('Chapter 1: Intro');

        renderer.render({
            ...BASE_VM,
            mode: 'playback',
            trickplay: BASE_TRICKPLAY,
            trickplayChapterName: null
        });
        expect(trickplay.textContent).toBe('');

        renderer.render({
            ...BASE_VM,
            mode: 'playback',
            trickplay: BASE_TRICKPLAY,
            trickplayChapterName: 'Chapter 2: The Sandworm'
        });
        expect(trickplay.textContent).toBe('Chapter 2: The Sandworm');

        renderer.render({
            ...BASE_VM,
            mode: 'playback',
            trickplay: null,
            trickplayChapterName: 'Chapter 2: The Sandworm'
        });
        expect(trickplay.classList.contains('d-none')).toBe(true);
        expect(trickplay.textContent).toBe('');
    });

    test('renders localized Up Next countdown strings across supported locales', () => {
        const renderer = createDomRenderer(document, true);
        const countdown = getElement('#up-next-countdown');
        const upNext: UpNextViewModel = {
            ...BASE_UP_NEXT,
            countdownSec: 12
        };

        renderer.render({
            ...BASE_VM,
            locale: 'en',
            mode: 'playback',
            upNext
        });
        expect(countdown.textContent).toBe('Up Next in 12s');

        renderer.render({
            ...BASE_VM,
            locale: 'fr',
            mode: 'playback',
            upNext
        });
        expect(countdown.textContent).toBe('À suivre dans 12s');

        renderer.render({
            ...BASE_VM,
            locale: 'de',
            mode: 'playback',
            upNext
        });
        expect(countdown.textContent).toBe('Als Nächstes in 12s');

        renderer.render({
            ...BASE_VM,
            locale: 'es',
            mode: 'playback',
            upNext
        });
        expect(countdown.textContent).toBe('A continuación en 12s');
    });
});
