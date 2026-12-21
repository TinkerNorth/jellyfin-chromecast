// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { LOADER_STYLE_IDS } from '../../domain/preferences';
import {
    createDomRenderer,
    formatSafeCssUrl,
    sanitizeImageUrl
} from '../renderer';
import {
    BASE_AUDIOBOOK,
    BASE_BROWSE_SHELF,
    BASE_DETAILS,
    BASE_ERROR,
    BASE_LOADING,
    BASE_MUSIC,
    BASE_PAUSE_HUD,
    BASE_PHOTO,
    BASE_STATS,
    BASE_SYNCPLAY_LOBBY,
    BASE_VM,
    getElement,
    getImageElement,
    getProgressElement,
    INDEX_HTML,
    mountIndexDom,
    requireButtonElement
} from './rendererTestHelpers';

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

describe('createDomRenderer — modes, media screens, and lifecycle', () => {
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

    test('renders structured Error screen for all 4 kinds, countdown variants, and XSS-safe steps without dead #error-toast', () => {
        const renderer = createDomRenderer(document, true);
        const errorScreen = getElement('#error-screen');
        const errorCard = getElement('#error-card');
        const steps = getElement('#error-steps');
        const loaderRow = getElement('#error-loader-row');
        const countdown = getElement('#error-countdown');

        expect(document.querySelector('#error-toast')).toBeNull();

        renderer.render({
            ...BASE_VM,
            errorCountdownSec: 15,
            mode: 'error',
            recoveryError: {
                ...BASE_ERROR,
                steps: ['Step 1', '<script>evil()</script>']
            }
        });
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
});
