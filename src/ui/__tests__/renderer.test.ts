// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { PlaybackStatsSummary } from '../../domain/formatting';
import type { DetailsViewModel, ReceiverViewModel } from '../../domain/state';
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
    audioCodec: 'AAC',
    bitrateMbps: '12.4 Mbps',
    container: 'MP4',
    playMethod: 'DirectStream',
    playSessionId: 'ps-1',
    resolution: '1920×1080',
    subtitle: 'English',
    videoCodec: 'H264'
};

const BASE_VM: ReceiverViewModel = {
    details: null,
    loading: null,
    mode: 'waiting',
    playerBackdropUrl: null,
    showPlayer: false,
    stats: null,
    upNext: null,
    waiting: { imageUrl: 'https://jf.local/bd.jpg', title: 'Backdrop Movie' }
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
 * Resolve the progress bar element in the test document or fail fast.
 * @returns Matched HTMLProgressElement.
 */
function getProgressBar(): HTMLProgressElement {
    const element =
        document.querySelector<HTMLProgressElement>('.itemProgressBar');

    if (!element) {
        throw new Error('Expected .itemProgressBar element');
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
        details: vm.details
            ? {
                  ...vm.details,
                  playedIndicator: { ...vm.details.playedIndicator },
                  progressBar: { ...vm.details.progressBar }
              }
            : null,
        loading: vm.loading ? { ...vm.loading } : null,
        mode: vm.mode,
        playerBackdropUrl: vm.playerBackdropUrl,
        showPlayer: vm.showPlayer,
        stats: vm.stats ? { ...vm.stats } : null,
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

    test('renders all four modes, details variants, stats overlay, and rejects unsafe URLs', () => {
        const renderer = createDomRenderer(document, true);
        const videoPlayer = getElement('#video-player');
        const waitingBackdrop = getElement('#waiting-container-backdrop');
        const loadingBackdrop = getElement('#loading-backdrop');
        const detailImage = getElement('.detailImage');
        const detailLogo = getElement('.detailLogo');
        const progressBar = getProgressBar();

        renderer.render(BASE_VM);
        expect(document.body.className).toBe('waiting');
        expect(waitingBackdrop.style.backgroundImage).toBe(
            'url("https://jf.local/bd.jpg")'
        );
        expect(getElement('#waiting-description').textContent).toBe(
            'Backdrop Movie'
        );
        expect(videoPlayer.style.getPropertyValue('--background-image')).toBe(
            ''
        );

        renderer.render({
            ...BASE_VM,
            loading: {
                backdropUrl: 'https://jf.local/load.jpg',
                subtitle: '2024 • 2h',
                title: 'Dune'
            },
            mode: 'loading',
            playerBackdropUrl: 'https://jf.local/load.jpg',
            showPlayer: true
        });
        expect(document.body.className).toBe('loading');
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
            mode: 'playback',
            playerBackdropUrl: 'javascript:alert(1)',
            showPlayer: true,
            stats: BASE_STATS
        });

        expect(document.body.className).toBe('playback');
        expect(waitingBackdrop.style.backgroundImage).toBe(
            'url("https://jf.local/det-bd.jpg")'
        );
        expect(detailImage.style.backgroundImage).toBe('');
        expect(detailLogo.style.backgroundImage).toBe('');
        expect(videoPlayer.style.getPropertyValue('--background-image')).toBe(
            ''
        );
        expect(getElement('#star-rating').classList.contains('d-none')).toBe(
            true
        );
        expect(
            getElement('#star-rating-value').classList.contains('d-none')
        ).toBe(true);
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
        expect(
            getElement('.detailImageProgressContainer').classList.contains(
                'd-none'
            )
        ).toBe(true);
        expect(progressBar.value).toBe(0);
        expect(getElement('#stats-overlay').classList.contains('d-none')).toBe(
            false
        );
        expect(getElement('#stats-overlay').textContent).toBe(
            'DirectStream • H264 1920×1080 • AAC • MP4 • 12.4 Mbps • Sub: English'
        );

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
        expect(getElement('#critic-rating').classList.contains('d-none')).toBe(
            true
        );
        expect(
            getElement('#critic-rating-value').classList.contains('d-none')
        ).toBe(true);
        expect(
            getElement('#played-indicator-ok').classList.contains('d-none')
        ).toBe(true);
        expect(
            getElement('#played-indicator-value').classList.contains('d-none')
        ).toBe(true);
        expect(getElement('#stats-overlay').textContent).toBe(
            'DirectStream • H264 1920×1080 • AAC • MP4 • 8.1 Mbps • Sub: Off'
        );

        renderer.render({
            ...BASE_VM,
            details: {
                ...BASE_DETAILS,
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
        const waitingDescription = getElement('#waiting-description');
        const loadingBackdrop = getElement('#loading-backdrop');
        const loadingTitle = getElement('#loading-title');
        const loadingSubtitle = getElement('#loading-subtitle');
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
        const progressBar = getProgressBar();
        const statsOverlay = getElement('#stats-overlay');

        const fullVm: ReceiverViewModel = {
            details: BASE_DETAILS,
            loading: {
                backdropUrl: 'https://jf.local/load.jpg',
                subtitle: '2024 • 2h 46m',
                title: 'Dune: Part Two'
            },
            mode: 'details',
            playerBackdropUrl: 'https://jf.local/player-bd.jpg',
            showPlayer: false,
            stats: BASE_STATS,
            upNext: null,
            waiting: {
                imageUrl: 'https://jf.local/wait.jpg',
                title: 'Waiting Title'
            }
        };

        renderer.render(fullVm);

        const bodyClassSpy = vi.spyOn(document.body, 'className', 'set');
        const setPropSpy = vi.spyOn(videoPlayer.style, 'setProperty');
        const removePropSpy = vi.spyOn(videoPlayer.style, 'removeProperty');
        const waitingBgSpy = vi.spyOn(waitingBackdrop.style, 'setProperty');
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
        const statsTextSpy = vi.spyOn(statsOverlay, 'textContent', 'set');
        const statsToggleSpy = vi.spyOn(statsOverlay.classList, 'toggle');

        const clearAllSpies = (): void => {
            bodyClassSpy.mockClear();
            setPropSpy.mockClear();
            removePropSpy.mockClear();
            waitingBgSpy.mockClear();
            waitingTextSpy.mockClear();
            loadingBgSpy.mockClear();
            loadingTitleSpy.mockClear();
            loadingSubtitleSpy.mockClear();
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
            statsTextSpy.mockClear();
            statsToggleSpy.mockClear();
        };

        renderer.render(cloneViewModel(fullVm));
        renderer.render(cloneViewModel(fullVm));

        expect(bodyClassSpy).not.toHaveBeenCalled();
        expect(setPropSpy).not.toHaveBeenCalled();
        expect(removePropSpy).not.toHaveBeenCalled();
        expect(waitingBgSpy).not.toHaveBeenCalled();
        expect(waitingTextSpy).not.toHaveBeenCalled();
        expect(loadingBgSpy).not.toHaveBeenCalled();
        expect(loadingTitleSpy).not.toHaveBeenCalled();
        expect(loadingSubtitleSpy).not.toHaveBeenCalled();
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
        expect(statsTextSpy).not.toHaveBeenCalled();
        expect(statsToggleSpy).not.toHaveBeenCalled();

        renderer.render({
            ...cloneViewModel(fullVm),
            stats: { ...BASE_STATS, bitrateMbps: '15.0 Mbps' }
        });
        expect(statsTextSpy).toHaveBeenCalledTimes(1);
        expect(statsToggleSpy).not.toHaveBeenCalled();
        expect(bodyClassSpy).not.toHaveBeenCalled();
        expect(setPropSpy).not.toHaveBeenCalled();
        expect(displayNameSpy).not.toHaveBeenCalled();
        clearAllSpies();

        renderer.render({
            ...cloneViewModel(fullVm),
            details: {
                ...BASE_DETAILS,
                playedIndicator: { count: 7, kind: 'count' },
                progressBar: { percentage: 80, visible: true }
            },
            stats: { ...BASE_STATS, bitrateMbps: '15.0 Mbps' }
        });
        expect(playedValueTextSpy).toHaveBeenCalledTimes(1);
        expect(playedValueToggleSpy).not.toHaveBeenCalled();
        expect(playedOkToggleSpy).not.toHaveBeenCalled();
        expect(progressValSpy).toHaveBeenCalledTimes(1);
        expect(progressToggleSpy).not.toHaveBeenCalled();
        expect(displayNameSpy).not.toHaveBeenCalled();
        expect(statsTextSpy).not.toHaveBeenCalled();
        clearAllSpies();

        renderer.render({
            ...cloneViewModel(fullVm),
            details: {
                ...BASE_DETAILS,
                playedIndicator: { count: 7, kind: 'count' },
                progressBar: { percentage: 80, visible: true }
            },
            playerBackdropUrl: null,
            stats: { ...BASE_STATS, bitrateMbps: '15.0 Mbps' }
        });
        expect(removePropSpy).toHaveBeenCalledTimes(1);
        expect(setPropSpy).not.toHaveBeenCalled();
        expect(bodyClassSpy).not.toHaveBeenCalled();
        clearAllSpies();

        renderer.render({
            ...cloneViewModel(fullVm),
            details: {
                ...BASE_DETAILS,
                playedIndicator: { count: 7, kind: 'count' },
                progressBar: { percentage: 80, visible: true }
            },
            mode: 'waiting',
            playerBackdropUrl: null,
            stats: { ...BASE_STATS, bitrateMbps: '15.0 Mbps' }
        });
        expect(bodyClassSpy).toHaveBeenCalledTimes(1);
        expect(waitingBgSpy).toHaveBeenCalledTimes(1);
        expect(waitingTextSpy).toHaveBeenCalledTimes(1);
        expect(removePropSpy).not.toHaveBeenCalled();
        expect(loadingTitleSpy).not.toHaveBeenCalled();
        clearAllSpies();

        renderer.render({
            ...cloneViewModel(fullVm),
            details: {
                ...BASE_DETAILS,
                playedIndicator: { count: 7, kind: 'count' },
                progressBar: { percentage: 80, visible: true }
            },
            loading: {
                backdropUrl: 'https://jf.local/load-2.jpg',
                subtitle: '2024 • 2h 46m',
                title: 'Dune: Part Two'
            },
            mode: 'waiting',
            playerBackdropUrl: null,
            stats: { ...BASE_STATS, bitrateMbps: '15.0 Mbps' }
        });
        expect(loadingBgSpy).toHaveBeenCalledTimes(1);
        expect(loadingTitleSpy).not.toHaveBeenCalled();
        expect(loadingSubtitleSpy).not.toHaveBeenCalled();
        expect(waitingBgSpy).not.toHaveBeenCalled();
        expect(waitingTextSpy).not.toHaveBeenCalled();
        clearAllSpies();

        renderer.render({
            ...cloneViewModel(fullVm),
            details: {
                ...BASE_DETAILS,
                communityRating: '9.1',
                criticRating: '96',
                genres: 'Sci-Fi',
                logoUrl: 'https://jf.local/logo-2.png',
                miscInfo: '2024 • 2h 46m',
                overview: 'Updated synopsis.',
                playedIndicator: { count: 7, kind: 'count' },
                posterUrl: 'https://jf.local/poster-2.jpg',
                progressBar: { percentage: 80, visible: true },
                title: 'Dune: Extended'
            },
            loading: {
                backdropUrl: 'https://jf.local/load-2.jpg',
                subtitle: 'Updated subtitle',
                title: 'Updated title'
            },
            mode: 'waiting',
            playerBackdropUrl: null,
            stats: { ...BASE_STATS, bitrateMbps: '15.0 Mbps' },
            waiting: {
                imageUrl: 'https://jf.local/wait.jpg',
                title: 'Waiting Title Updated'
            }
        });
        expect(waitingTextSpy).toHaveBeenCalledTimes(1);
        expect(waitingBgSpy).not.toHaveBeenCalled();
        expect(loadingTitleSpy).toHaveBeenCalledTimes(1);
        expect(loadingSubtitleSpy).toHaveBeenCalledTimes(1);
        expect(loadingBgSpy).not.toHaveBeenCalled();
        expect(posterBgSpy).toHaveBeenCalledTimes(1);
        expect(logoBgSpy).toHaveBeenCalledTimes(1);
        expect(displayNameSpy).toHaveBeenCalledTimes(1);
        expect(miscInfoSpy).toHaveBeenCalledTimes(1);
        expect(genresSpy).toHaveBeenCalledTimes(1);
        expect(overviewSpy).toHaveBeenCalledTimes(1);
        expect(starTextSpy).toHaveBeenCalledTimes(1);
        expect(starToggleSpy).not.toHaveBeenCalled();
        expect(criticTextSpy).toHaveBeenCalledTimes(1);
        expect(criticToggleSpy).not.toHaveBeenCalled();
        clearAllSpies();

        renderer.render({
            ...cloneViewModel(fullVm),
            details: {
                ...BASE_DETAILS,
                communityRating: '9.1',
                criticRating: '45',
                criticVerdict: 'rotten',
                genres: 'Sci-Fi',
                logoUrl: 'https://jf.local/logo-2.png',
                miscInfo: '2024 • 2h 46m',
                overview: 'Updated synopsis.',
                playedIndicator: { count: 7, kind: 'count' },
                posterUrl: 'https://jf.local/poster-2.jpg',
                progressBar: { percentage: 80, visible: true },
                title: 'Dune: Extended'
            },
            loading: {
                backdropUrl: 'https://jf.local/load-2.jpg',
                subtitle: 'Updated subtitle',
                title: 'Updated title'
            },
            mode: 'waiting',
            playerBackdropUrl: null,
            stats: { ...BASE_STATS, bitrateMbps: '15.0 Mbps' },
            waiting: {
                imageUrl: 'https://jf.local/wait.jpg',
                title: 'Waiting Title Updated'
            }
        });
        expect(criticToggleSpy).toHaveBeenCalledTimes(2);
        expect(criticTextSpy).toHaveBeenCalledTimes(1);
        expect(starToggleSpy).not.toHaveBeenCalled();
        expect(displayNameSpy).not.toHaveBeenCalled();
    });

    test('dispose clears DOM elements, stats overlay, and resets memoization cache for subsequent renders', () => {
        const renderer = createDomRenderer(document, true);
        const videoPlayer = getElement('#video-player');
        const waitingBackdrop = getElement('#waiting-container-backdrop');
        const detailImage = getElement('.detailImage');
        const detailLogo = getElement('.detailLogo');
        const loadingBackdrop = getElement('#loading-backdrop');
        const statsOverlay = getElement('#stats-overlay');
        const progressBar = getProgressBar();

        const vm: ReceiverViewModel = {
            details: BASE_DETAILS,
            loading: {
                backdropUrl: 'https://jf.local/load.jpg',
                subtitle: 'Subtitle',
                title: 'Loading Title'
            },
            mode: 'details',
            playerBackdropUrl: 'https://jf.local/player.jpg',
            showPlayer: false,
            stats: BASE_STATS,
            upNext: null,
            waiting: { imageUrl: 'https://jf.local/bd.jpg', title: 'Wait' }
        };

        renderer.render(vm);
        renderer.dispose();

        expect(document.body.className).toBe('waiting');
        expect(waitingBackdrop.style.backgroundImage).toBe('');
        expect(detailImage.style.backgroundImage).toBe('');
        expect(detailLogo.style.backgroundImage).toBe('');
        expect(loadingBackdrop.style.backgroundImage).toBe('');
        expect(videoPlayer.style.getPropertyValue('--background-image')).toBe(
            ''
        );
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
        expect(statsOverlay.classList.contains('d-none')).toBe(false);
        expect(statsOverlay.textContent).toContain('DirectStream');
        expect(getElement('.displayName').textContent).toBe('Dune: Part Two');
        expect(getElement('#critic-rating').classList.contains('fresh')).toBe(
            true
        );
        expect(progressBar.value).toBe(65);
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

        getElement('#stats-overlay').remove();
        expect(() => createDomRenderer(document, true)).toThrow(
            new ReferenceError('Missing required DOM element: #stats-overlay')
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
});
