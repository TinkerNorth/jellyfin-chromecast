// @vitest-environment happy-dom

import { beforeEach, describe, expect, test } from 'vitest';
import type { ReceiverViewModel } from '../../domain/state';
import { mountReceiverDom } from '../../test/fakeCastRuntime';
import { createDomRenderer } from '../renderer';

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

describe('createDomRenderer', () => {
    beforeEach(() => {
        mountReceiverDom(document);
    });

    test('renders waiting, loading, details (fresh/rotten, played/count, progress), playback, and stats overlay', () => {
        const renderer = createDomRenderer(document, true);

        renderer.render(BASE_VM);
        expect(document.body.className).toBe('waiting');
        expect(
            document.getElementById('waiting-description')?.textContent
        ).toBe('Backdrop Movie');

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
        expect(document.getElementById('loading-title')?.textContent).toBe(
            'Dune'
        );

        renderer.render({
            ...BASE_VM,
            details: {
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
            },
            mode: 'details'
        });

        expect(document.body.className).toBe('details');
        expect(document.querySelector('.displayName')?.textContent).toBe(
            'Dune: Part Two'
        );
        expect(
            document
                .getElementById('critic-rating')
                ?.classList.contains('fresh')
        ).toBe(true);
        expect(
            document.getElementById('played-indicator-value')?.textContent
        ).toBe('4');

        renderer.render({
            ...BASE_VM,
            details: {
                backdropUrl: null,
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
            showPlayer: true,
            stats: {
                audioCodec: 'AAC',
                bitrateMbps: '12.4 Mbps',
                container: 'MP4',
                playMethod: 'DirectStream',
                playSessionId: 'ps-1',
                resolution: '1920×1080',
                subtitle: 'English',
                videoCodec: 'H264'
            }
        });

        expect(document.body.className).toBe('playback');
        expect(
            document
                .getElementById('stats-overlay')
                ?.classList.contains('d-none')
        ).toBe(false);
        expect(document.getElementById('stats-overlay')?.textContent).toContain(
            'DirectStream'
        );

        renderer.dispose();
        expect(document.body.className).toBe('waiting');
    });

    test('hides body on audio-only Cast devices and throws on missing required DOM nodes', () => {
        const audioRenderer = createDomRenderer(document, false);

        expect(document.body.style.display).toBe('none');
        audioRenderer.render({ ...BASE_VM, mode: 'playback' });
        expect(document.body.className).toBe('waiting');

        document.body.innerHTML = '';
        expect(() => createDomRenderer(document, true)).toThrow(ReferenceError);
    });

    test('preloadImage resolves on load, returns null on error or abort', async () => {
        const renderer = createDomRenderer(document, true);

        expect(await renderer.preloadImage(null)).toBeNull();

        const alreadyAborted = new AbortController();

        alreadyAborted.abort();
        expect(
            await renderer.preloadImage(
                'https://jf.local/x.jpg',
                alreadyAborted.signal
            )
        ).toBeNull();

        const liveController = new AbortController();
        const pending = renderer.preloadImage(
            'https://jf.local/slow.jpg',
            liveController.signal
        );

        liveController.abort();
        expect(await pending).toBeNull();
    });
});
