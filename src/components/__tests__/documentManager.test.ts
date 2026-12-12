// @vitest-environment happy-dom

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { BaseItemDto } from '@jellyfin/sdk/lib/generated-client';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
    installCastTestHarness,
    mountReceiverDom,
    type CastTestHarness
} from '../../test/castTestHarness';
import { AppStatus } from '../../types/appStatus';
import { DocumentManager } from '../documentManager';
import { JellyfinApi } from '../jellyfinApi';

describe('DocumentManager safety, overlays, and CSS invariants', () => {
    let harness: CastTestHarness;
    const originalImage = globalThis.Image;
    const originalRaf = globalThis.requestAnimationFrame;

    beforeEach(() => {
        harness = installCastTestHarness();
        mountReceiverDom();
        window.playerManager =
            harness.playerManager as unknown as framework.PlayerManager;
        JellyfinApi.setServerInfo('token-1', 'https://jellyfin.example');

        globalThis.requestAnimationFrame = (
            frameHandler: FrameRequestCallback
        ): number => {
            frameHandler(0);

            return 1;
        };
    });

    afterEach(() => {
        DocumentManager.clearBackdropInterval();
        globalThis.Image = originalImage;
        globalThis.requestAnimationFrame = originalRaf;
    });

    test('jellyfin.css never hides #video-player with display: none', () => {
        const css = readFileSync(
            resolve(import.meta.dirname, '../../css/jellyfin.css'),
            'utf8'
        );

        expect(css).not.toMatch(/\.waiting\s*>\s*#video-player/);
        expect(css).not.toMatch(/\.details\s*>\s*#video-player/);
        expect(css).toMatch(/#video-player\s*\{[^}]*z-index:\s*0/);
    });

    test('showItem escapes HTML via textContent and renders progress bar for partially played items', async () => {
        class ImmediateLoadImage {
            private listeners = new Map<string, (() => void)[]>();

            addEventListener(type: string, handler: () => void): void {
                const list = this.listeners.get(type) ?? [];

                list.push(handler);
                this.listeners.set(type, list);
            }

            set src(_value: string) {
                for (const handler of this.listeners.get('load') ?? []) {
                    handler();
                }
            }
        }

        // @ts-expect-error Replacing Image with deterministic test stub.
        globalThis.Image = ImmediateLoadImage;

        const item: BaseItemDto = {
            CommunityRating: 8.4,
            CriticRating: 92,
            Genres: ['<script>alert(1)</script>', 'Sci-Fi'],
            Id: 'movie-xss',
            ImageTags: { Primary: 'tag-p' },
            IsFolder: false,
            Name: '<img src=x onerror=alert(1)>',
            Overview: '<b>Bold</b> overview',
            ProductionYear: 2024,
            RunTimeTicks: 72000000000,
            Type: 'Movie',
            UserData: {
                PlayedPercentage: 42
            }
        };

        await DocumentManager.showItem(item);

        expect(document.body.className).toBe(AppStatus.Details);
        expect(document.querySelector('.displayName')?.textContent).toBe(
            '<img src=x onerror=alert(1)>'
        );
        expect(document.querySelector('.displayName img')).toBeNull();
        expect(document.querySelector('.genres script')).toBeNull();
        expect(document.querySelector('.overview b')).toBeNull();

        const progressContainer = document.querySelector(
            '.detailImageProgressContainer'
        );
        const progressBar =
            document.querySelector<HTMLProgressElement>('.itemProgressBar');

        expect(progressContainer?.classList.contains('d-none')).toBe(false);
        expect(progressBar?.value).toBe(42);
    });

    test('showItem still renders details cleanly when image preloads fail', async () => {
        class FailingImage {
            private listeners = new Map<string, (() => void)[]>();

            addEventListener(type: string, handler: () => void): void {
                const list = this.listeners.get(type) ?? [];

                list.push(handler);
                this.listeners.set(type, list);
            }

            set src(_value: string) {
                for (const handler of this.listeners.get('error') ?? []) {
                    handler();
                }
            }
        }

        // @ts-expect-error Replacing Image with deterministic failure stub.
        globalThis.Image = FailingImage;

        const item: BaseItemDto = {
            BackdropImageTags: ['bad-backdrop'],
            Id: 'movie-404',
            ImageTags: { Logo: 'bad-logo', Primary: 'bad-primary' },
            Name: 'Fallback Movie',
            Type: 'Movie'
        };

        await expect(DocumentManager.showItem(item)).resolves.toBeUndefined();

        expect(document.body.className).toBe(AppStatus.Details);
        expect(document.querySelector('.displayName')?.textContent).toBe(
            'Fallback Movie'
        );
    });

    test('setOverlayIntent refuses to reveal overlays while player is playing or loading', () => {
        const playingState = DocumentManager.setOverlayIntent(
            'waiting',
            cast.framework.messages.PlayerState.PLAYING,
            false
        );

        expect(playingState.mode).toBe('playback');
        expect(document.body.className).toBe(AppStatus.Playback);

        const loadingState = DocumentManager.setOverlayIntent(
            'details',
            cast.framework.messages.PlayerState.IDLE,
            true
        );

        expect(loadingState.mode).toBe('playback');
        expect(document.body.className).toBe(AppStatus.Playback);

        const idleState = DocumentManager.setOverlayIntent(
            'details',
            cast.framework.messages.PlayerState.IDLE,
            false
        );

        expect(idleState.mode).toBe('details');
        expect(document.body.className).toBe(AppStatus.Details);

        vi.restoreAllMocks();
    });
});
