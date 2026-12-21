import { expect, test } from '@playwright/test';
import {
    attachBrowserDiagnostics,
    expectComputedVisible,
    expectSteadyStatePlaybackGpuAudit,
    expectZeroBrowserErrors,
    maybeCaptureShot,
    readStatsCard,
    waitForFiniteAnimations
} from './helpers';
import { startTestServer } from './testServer';

test('branded pause HUD, subtitle lift, mid-playback rebuffer, recovery capsule, OSD toasts, Live TV EPG, and Cinema Intros', async ({
    page
}) => {
    const server = await startTestServer({
        customPrefs: {
            autoSkipIntro: 'true',
            enableCinemaIntros: 'true',
            showCodecBadges: 'true',
            showOsdToasts: 'true',
            showUpNext: 'true'
        }
    });
    const diagnostics = await attachBrowserDiagnostics(page);

    try {
        await page.goto(server.receiverUrl, { waitUntil: 'networkidle' });

        await page.evaluate((apiBaseUrl: string) => {
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'PlayNow',
                maxBitrate: 40_000_000,
                options: {
                    items: [
                        {
                            Id: 'ep-1',
                            IndexNumber: 1,
                            MediaType: 'Video',
                            Name: 'Pilot Episode',
                            ParentIndexNumber: 1,
                            SeriesName: 'Cosmic Frontier',
                            Type: 'Episode'
                        }
                    ]
                },
                receiverName: 'Living Room TV',
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await page.waitForFunction(
            () => (window.__testCast?.getLoadCalls().length ?? 0) === 1
        );

        await page.evaluate((apiBaseUrl: string) => {
            window.__testCast?.emitTimeUpdate(125);
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'SetSubtitleStreamIndex',
                options: { index: 3 },
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await expect
            .poll(async () =>
                page.evaluate(() => {
                    window.__testCast?.emitTimeUpdate(125);

                    const canvas = document.getElementById('subtitle-canvas');

                    if (!(canvas instanceof HTMLCanvasElement)) {
                        return false;
                    }

                    const ctx = canvas.getContext('2d');

                    if (ctx === null) {
                        return false;
                    }

                    const { data } = ctx.getImageData(
                        0,
                        0,
                        canvas.width,
                        canvas.height
                    );

                    for (let i = 3; i < data.length; i += 4) {
                        if ((data[i] ?? 0) > 0) {
                            return true;
                        }
                    }

                    return false;
                })
            )
            .toBe(true);

        await page.evaluate(() => {
            window.__testCast?.emitPause();
        });

        await expectComputedVisible(page, '#pause-hud');
        await page.waitForFunction(() => {
            const subCanvas = document.getElementById('subtitle-canvas');

            return (
                document.body.classList.contains('is-paused') &&
                document.body.classList.contains('hud-bottom-active') &&
                subCanvas !== null &&
                getComputedStyle(subCanvas).transform !== 'none'
            );
        });
        await waitForFiniteAnimations(page);

        const pausedState = await page.evaluate(() => {
            const pauseHud = document.getElementById('pause-hud');
            const subCanvas = document.getElementById('subtitle-canvas');
            const cornerLockup = document.getElementById('corner-lockup');

            return {
                bodyHudBottomActive:
                    document.body.classList.contains('hud-bottom-active'),
                bodyIsPaused: document.body.classList.contains('is-paused'),
                chapter:
                    document
                        .getElementById('pause-chapter')
                        ?.textContent.trim() ?? '',
                cornerDisplay:
                    cornerLockup !== null
                        ? getComputedStyle(cornerLockup).display
                        : '',
                pauseVisible:
                    pauseHud !== null && !pauseHud.classList.contains('d-none'),
                subtitleTransform:
                    subCanvas !== null
                        ? getComputedStyle(subCanvas).transform
                        : '',
                title:
                    document
                        .getElementById('pause-title')
                        ?.textContent.trim() ?? ''
            };
        });

        expect(pausedState.bodyIsPaused).toBe(true);
        expect(pausedState.bodyHudBottomActive).toBe(true);
        expect(pausedState.pauseVisible).toBe(true);
        expect(pausedState.title).toContain('Pilot Episode');
        expect(pausedState.chapter).toBe('Act One');
        expect(pausedState.subtitleTransform).not.toBe('none');
        expect(pausedState.cornerDisplay).not.toBe('none');
        await expectComputedVisible(page, '#pause-hud');
        await expectComputedVisible(page, '#corner-anchor');
        await expectComputedVisible(page, '#corner-lockup');
        await expectComputedVisible(page, '#top-left-stack');
        await expectComputedVisible(page, '#status-chip');

        await maybeCaptureShot(page, '06-pause-hud');

        await page.evaluate(() => {
            window.__testCast?.emitPlaying();
        });

        const resumedState = await page.evaluate(() => {
            const pauseHud = document.getElementById('pause-hud');
            const cornerLockup = document.getElementById('corner-lockup');

            return {
                bodyHudBottomActive:
                    document.body.classList.contains('hud-bottom-active'),
                bodyIsPaused: document.body.classList.contains('is-paused'),
                cornerDisplay:
                    cornerLockup !== null
                        ? getComputedStyle(cornerLockup).display
                        : '',
                pauseHidden: pauseHud?.classList.contains('d-none') ?? false
            };
        });

        expect(resumedState.bodyIsPaused).toBe(false);
        expect(resumedState.bodyHudBottomActive).toBe(false);
        expect(resumedState.pauseHidden).toBe(true);
        expect(resumedState.cornerDisplay).toBe('none');

        await page.evaluate(() => {
            window.__testCast?.emitBuffering();
        });
        await expect(page.locator('#rebuffer-scrim')).not.toHaveClass(
            /\bd-none\b/
        );
        await expectComputedVisible(page, '#rebuffer-scrim');

        const rebufferState = await page.evaluate(() => {
            const scrim = document.getElementById('rebuffer-scrim');
            const shimmer = document.querySelector(
                '#rebuffer-loader .tn-loader-shimmer'
            );

            return {
                capsuleClass:
                    document.getElementById('rebuffer-capsule')?.className ??
                    '',
                label:
                    document
                        .getElementById('rebuffer-label')
                        ?.textContent.trim() ?? '',
                scrimVisible:
                    scrim !== null && !scrim.classList.contains('d-none'),
                shimmerDisplay:
                    shimmer !== null ? getComputedStyle(shimmer).display : ''
            };
        });

        expect(rebufferState.scrimVisible).toBe(true);
        expect(rebufferState.capsuleClass).toContain('capsule-frost');
        expect(rebufferState.label).toBe('Buffering…');
        expect(rebufferState.shimmerDisplay).toBe('block');
        await expectComputedVisible(page, '#rebuffer-scrim');

        await maybeCaptureShot(page, '07-rebuffer-capsule');

        await page.evaluate(() => {
            window.__testCast?.emitPlaying();
        });
        await expect(page.locator('#rebuffer-scrim')).toHaveClass(/d-none/);

        await page.evaluate(() => {
            window.__testCast?.setHoldPlaying(true);
            window.__testCast?.emitError('MEDIA_ERR_DECODE');
        });

        await page.waitForFunction(
            () =>
                (window.__testCast?.getLoadCalls().length ?? 0) === 2 &&
                document.body.classList.contains('playback')
        );

        const recoveryCapsule = await page.evaluate(() => {
            const scrim = document.getElementById('rebuffer-scrim');

            return {
                capsuleClass:
                    document.getElementById('rebuffer-capsule')?.className ??
                    '',
                label:
                    document
                        .getElementById('rebuffer-label')
                        ?.textContent.trim() ?? '',
                scrimVisible:
                    scrim !== null && !scrim.classList.contains('d-none'),
                sublabel:
                    document
                        .getElementById('rebuffer-sublabel')
                        ?.textContent.trim() ?? ''
            };
        });

        expect(recoveryCapsule.scrimVisible).toBe(true);
        expect(recoveryCapsule.capsuleClass).toContain('capsule-amber');
        expect(recoveryCapsule.label).toBe('Optimizing stream for this TV…');
        expect(recoveryCapsule.sublabel).toBe('Falling back to SDR video');
        await expectComputedVisible(page, '#rebuffer-scrim');

        await page.evaluate(() => {
            window.__testCast?.setHoldPlaying(false);
            window.__testCast?.emitPlaying();
        });

        await expect(page.locator('#osd-toast')).not.toHaveClass(/d-none/);
        await expect(page.locator('#osd-toast-label')).toHaveText(
            'Playback optimized for this TV'
        );
        await expectComputedVisible(page, '#top-center-stack');
        await expectComputedVisible(page, '#osd-toast');

        await page.evaluate(() => {
            window.__testCast?.sendTinkerNorth({
                command: 'SetPlaybackRate',
                rate: 1.5
            });
        });

        await expect(page.locator('#osd-toast')).not.toHaveClass(/d-none/);
        await expect(page.locator('#osd-toast-label')).toHaveText(
            'Playback Speed · 1.5x'
        );

        await page.evaluate((apiBaseUrl: string) => {
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'SetSubtitleStreamIndex',
                options: { index: -1 },
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await expect(page.locator('#osd-toast')).not.toHaveClass(/d-none/);
        await expect(page.locator('#osd-toast-label')).toHaveText(
            'Subtitles Off'
        );
        await expect(page.locator('#osd-toast')).toHaveClass(/d-none/, {
            timeout: 4_500
        });

        await page.evaluate((apiBaseUrl: string) => {
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'PlayNow',
                maxBitrate: 40_000_000,
                options: {
                    items: [
                        {
                            Id: 'live-tv-epg',
                            MediaType: 'Video',
                            Name: 'Nordic News HD',
                            Type: 'TvChannel'
                        }
                    ]
                },
                receiverName: 'Living Room TV',
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await page.waitForFunction(
            () => (window.__testCast?.getLoadCalls().length ?? 0) === 3
        );
        await expect(page.locator('#livetv-bar')).not.toHaveClass(/d-none/);
        await expect(page.locator('#livetv-channel-number')).toHaveText('4.1');
        await expect(page.locator('#livetv-channel-name')).toHaveText(
            'Nordic News HD'
        );
        await expect(page.locator('#livetv-program-title')).toHaveText(
            'Evening World Report'
        );
        await expect(page.locator('#livetv-live-pill')).toContainText('LIVE');
        await expectComputedVisible(page, '#livetv-bar');
        await expectComputedVisible(page, '#top-left-stack');
        await expectComputedVisible(page, '#status-chip');

        await page.evaluate((apiBaseUrl: string) => {
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'PlayNow',
                maxBitrate: 40_000_000,
                options: {
                    items: [
                        {
                            Id: 'movie-cinema',
                            Name: 'Dune: Part Two',
                            Type: 'Movie'
                        }
                    ]
                },
                receiverName: 'Living Room TV',
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await page.waitForFunction(
            () => (window.__testCast?.getLoadCalls().length ?? 0) === 4
        );
        await expect(page.locator('#status-chip')).not.toHaveClass(/d-none/);
        await expect(page.locator('#status-chip-text')).toHaveText(
            'Cinema Intro · Up next: Dune: Part Two'
        );
        await expectComputedVisible(page, '#top-left-stack');
        await expectComputedVisible(page, '#status-chip');

        await expectZeroBrowserErrors(diagnostics);
    } finally {
        await server.close();
    }
});

test('v4.4.0 enriched Pause HUD, all 4 TV themes & 3 UI scales with zero overflow at 720p/1080p', async ({
    page
}) => {
    const server = await startTestServer();
    const diagnostics = await attachBrowserDiagnostics(page);

    try {
        await page.goto(server.receiverUrl, { waitUntil: 'networkidle' });

        await page.evaluate((apiBaseUrl: string) => {
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'PlayNow',
                maxBitrate: 40_000_000,
                options: {
                    items: [
                        {
                            Id: 'ep-1',
                            IndexNumber: 1,
                            MediaType: 'Video',
                            Name: 'Pilot Episode',
                            ParentIndexNumber: 1,
                            SeriesName: 'Cosmic Frontier',
                            Type: 'Episode'
                        }
                    ]
                },
                receiverName: 'Living Room TV',
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await page.waitForFunction(
            () => (window.__testCast?.getLoadCalls().length ?? 0) === 1
        );

        await page.evaluate(() => {
            window.__testCast?.emitTimeUpdate(125);
            window.__testCast?.emitPause();
        });

        await page.waitForFunction(() =>
            document.body.classList.contains('is-paused')
        );

        const richPause = await page.evaluate(() => {
            const emblem = document.getElementById('pause-emblem');
            const emblemUse = emblem?.querySelector('use');
            const pauseHud = document.getElementById('pause-hud');
            const touchControls = document.getElementById('touch-controls');
            const ticks = Array.from(
                document.querySelectorAll('#pause-chapters .pauseChapterTick')
            );

            return {
                activeTickTitles: ticks
                    .filter((el) => el.classList.contains('is-active'))
                    .map((el) => el.getAttribute('title') ?? ''),
                castMediaPlayerCount:
                    document.querySelectorAll('cast-media-player').length,
                emblemDisplay:
                    emblem !== null ? getComputedStyle(emblem).display : '',
                emblemIconHref: emblemUse?.getAttribute('href') ?? '',
                endsAt:
                    document
                        .getElementById('pause-ends-at')
                        ?.textContent.trim() ?? '',
                isMinimal: pauseHud?.classList.contains('is-minimal') ?? false,
                remaining:
                    document
                        .getElementById('pause-remaining')
                        ?.textContent.trim() ?? '',
                tickCount: ticks.length,
                touchDisplay:
                    touchControls !== null
                        ? getComputedStyle(touchControls).display
                        : ''
            };
        });

        expect(richPause.castMediaPlayerCount).toBe(0);
        expect(richPause.emblemDisplay).toBe('flex');
        expect(richPause.emblemIconHref).toBe('#icon-pause');
        expect(richPause.tickCount).toBe(3);
        expect(richPause.activeTickTitles).toStrictEqual(['Act One']);
        expect(richPause.endsAt).toMatch(/^Ends at /);
        expect(richPause.remaining).toBe('-03:55');
        expect(richPause.isMinimal).toBe(false);
        expect(richPause.touchDisplay).toBe('none');

        await page.evaluate(() => {
            window.__testCast?.sendTinkerNorth({
                command: 'PreviewPreferences',
                options: { pauseHudStyle: 'minimal' }
            });
        });

        const minimalPause = await page.evaluate(() => {
            const emblem = document.getElementById('pause-emblem');
            const pauseHud = document.getElementById('pause-hud');
            const subtitle = document.getElementById('pause-subtitle');

            return {
                emblemDisplay:
                    emblem !== null ? getComputedStyle(emblem).display : '',
                isMinimal: pauseHud?.classList.contains('is-minimal') ?? false,
                subtitleDisplay:
                    subtitle !== null ? getComputedStyle(subtitle).display : ''
            };
        });

        expect(minimalPause.isMinimal).toBe(true);
        expect(minimalPause.emblemDisplay).toBe('none');
        expect(minimalPause.subtitleDisplay).toBe('none');

        await page.evaluate(() => {
            window.__testCast?.sendTinkerNorth({
                command: 'PreviewPreferences',
                options: { pauseHudStyle: 'rich' }
            });
        });

        const restoredRichEmblem = await page.evaluate(() => {
            const emblem = document.getElementById('pause-emblem');

            return {
                emblemDisplay:
                    emblem !== null ? getComputedStyle(emblem).display : '',
                isMinimal:
                    document
                        .getElementById('pause-hud')
                        ?.classList.contains('is-minimal') ?? true
            };
        });

        expect(restoredRichEmblem.isMinimal).toBe(false);
        expect(restoredRichEmblem.emblemDisplay).toBe('flex');

        const expectedThemeFrost: Readonly<Record<string, string>> = {
            cinema: '#ebcb8b',
            jellyfin: '#00a4dc',
            nord: '#88c0d0',
            oled: '#88c0d0'
        };
        const expectedThemeBg: Readonly<Record<string, string>> = {
            cinema: '#0d0b0a',
            jellyfin: '#101018',
            nord: '#0c1017',
            oled: '#000'
        };
        const viewports = [
            { height: 720, width: 1280 },
            { height: 1080, width: 1920 }
        ] as const;
        const sizesByViewport: number[][] = [];

        for (const viewport of viewports) {
            await page.setViewportSize(viewport);

            for (const theme of ['nord', 'jellyfin', 'cinema', 'oled']) {
                await page.evaluate((tvTheme: string) => {
                    window.__testCast?.sendTinkerNorth({
                        command: 'PreviewPreferences',
                        options: { tvTheme }
                    });
                }, theme);

                const themeMetrics = await page.evaluate(() => {
                    const bodyStyle = getComputedStyle(document.body);
                    const barRect = document
                        .querySelector('#pause-hud .pauseBottomBar')
                        ?.getBoundingClientRect();

                    return {
                        barLeft: barRect?.left ?? -1,
                        barRight: barRect?.right ?? 99_999,
                        bg0: bodyStyle.getPropertyValue('--tn-bg-0').trim(),
                        dataTheme: document.body.dataset['theme'] ?? '',
                        frost: bodyStyle.getPropertyValue('--tn-frost').trim(),
                        innerWidth: window.innerWidth,
                        scrollWidth: document.documentElement.scrollWidth
                    };
                });

                expect(themeMetrics.dataTheme).toBe(theme);
                expect(themeMetrics.frost).toBe(expectedThemeFrost[theme]);
                expect(themeMetrics.bg0).toBe(expectedThemeBg[theme]);
                expect(themeMetrics.scrollWidth).toBeLessThanOrEqual(
                    themeMetrics.innerWidth
                );
                expect(themeMetrics.barLeft).toBeGreaterThanOrEqual(-1);
                expect(themeMetrics.barRight).toBeLessThanOrEqual(
                    themeMetrics.innerWidth + 1
                );
            }

            const titleSizes: number[] = [];

            for (const [scale, expectedVar] of [
                ['compact', 0.88],
                ['standard', 1],
                ['large', 1.16]
            ] as const) {
                await page.evaluate((uiScale: string) => {
                    window.__testCast?.sendTinkerNorth({
                        command: 'PreviewPreferences',
                        options: { uiScale }
                    });
                }, scale);

                const scaleMetrics = await page.evaluate(() => {
                    const bodyStyle = getComputedStyle(document.body);
                    const titleEl = document.getElementById('pause-title');
                    const barRect = document
                        .querySelector('#pause-hud .pauseBottomBar')
                        ?.getBoundingClientRect();

                    return {
                        barLeft: barRect?.left ?? -1,
                        barRight: barRect?.right ?? 99_999,
                        dataScale: document.body.dataset['scale'] ?? '',
                        innerWidth: window.innerWidth,
                        scrollWidth: document.documentElement.scrollWidth,
                        titleFontPx:
                            titleEl !== null
                                ? Number.parseFloat(
                                      getComputedStyle(titleEl).fontSize
                                  )
                                : 0,
                        uiScaleNum: Number.parseFloat(
                            bodyStyle.getPropertyValue('--tn-ui-scale').trim()
                        )
                    };
                });

                expect(scaleMetrics.dataScale).toBe(scale);
                expect(scaleMetrics.uiScaleNum).toBeCloseTo(expectedVar, 2);
                expect(scaleMetrics.scrollWidth).toBeLessThanOrEqual(
                    scaleMetrics.innerWidth
                );
                expect(scaleMetrics.barLeft).toBeGreaterThanOrEqual(-1);
                expect(scaleMetrics.barRight).toBeLessThanOrEqual(
                    scaleMetrics.innerWidth + 1
                );
                titleSizes.push(scaleMetrics.titleFontPx);
            }

            sizesByViewport.push(titleSizes);
        }

        for (const titleSizes of sizesByViewport) {
            expect(titleSizes[0]).toBeLessThan(titleSizes[1] ?? 0);
            expect(titleSizes[1]).toBeLessThan(titleSizes[2] ?? 0);
        }

        await expectZeroBrowserErrors(diagnostics);
    } finally {
        await server.close();
    }
});

test('v4.4.0 D-pad and keyboard remote navigation on non-touch TV (Space, Enter, ArrowRight, ArrowLeft, c, i)', async ({
    page
}) => {
    const server = await startTestServer();
    const diagnostics = await attachBrowserDiagnostics(page);

    try {
        await page.goto(server.receiverUrl, { waitUntil: 'networkidle' });

        await page.evaluate((apiBaseUrl: string) => {
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'PlayNow',
                maxBitrate: 40_000_000,
                options: {
                    items: [
                        {
                            Id: 'ep-1',
                            IndexNumber: 1,
                            MediaType: 'Video',
                            Name: 'Pilot Episode',
                            ParentIndexNumber: 1,
                            SeriesName: 'Cosmic Frontier',
                            Type: 'Episode'
                        }
                    ]
                },
                receiverName: 'Living Room TV',
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await page.waitForFunction(
            () => (window.__testCast?.getLoadCalls().length ?? 0) === 1
        );

        await page.evaluate(() => {
            window.__testCast?.emitTimeUpdate(125);
            window.__testCast?.emitPause();
        });

        await page.waitForFunction(() =>
            document.body.classList.contains('is-paused')
        );

        const nonTouchDisplay = await page.evaluate(() => {
            const touch = document.getElementById('touch-controls');

            return touch !== null ? getComputedStyle(touch).display : '';
        });

        expect(nonTouchDisplay).toBe('none');

        await page.keyboard.press('Space');
        await expect
            .poll(() =>
                page.evaluate(() => window.__testCast?.getPlayerState() ?? '')
            )
            .toBe('PLAYING');

        await page.keyboard.press('Enter');
        await expect
            .poll(() =>
                page.evaluate(() => window.__testCast?.getPlayerState() ?? '')
            )
            .toBe('PAUSED');

        await page.keyboard.press('Space');
        await expect
            .poll(() =>
                page.evaluate(() => window.__testCast?.getPlayerState() ?? '')
            )
            .toBe('PLAYING');

        await page.keyboard.press('ArrowRight');
        await expect
            .poll(() =>
                page.evaluate(() => window.__testCast?.getSeekCalls() ?? [])
            )
            .toContain(155);

        await page.keyboard.press('ArrowLeft');
        await expect
            .poll(() =>
                page.evaluate(() => window.__testCast?.getSeekCalls() ?? [])
            )
            .toContain(125);

        await page.keyboard.press('c');
        await expect
            .poll(() =>
                server.requests.some(
                    (r) =>
                        r.method === 'GET' && r.url.includes('/subs/ep-1.ass')
                )
            )
            .toBe(true);
        await expect(page.locator('#osd-toast')).not.toHaveClass(/d-none/);

        await page.keyboard.press('c');
        await expect(page.locator('#osd-toast-label')).toHaveText(
            'Subtitles Off'
        );

        await page.keyboard.press('i');
        await expect(page.locator('#stats-overlay')).not.toHaveClass(/d-none/);

        await page.keyboard.press('i');
        await expect(page.locator('#stats-overlay')).toHaveClass(/d-none/);

        await expectZeroBrowserErrors(diagnostics);
    } finally {
        await server.close();
    }
});

test('v4.4.0 touch smart display transport controls on body.is-touch', async ({
    page
}) => {
    const server = await startTestServer();
    const diagnostics = await attachBrowserDiagnostics(page);

    await page.addInitScript(() => {
        window.__deviceCapsOverride = { touch_input_supported: true };
    });

    try {
        await page.goto(server.receiverUrl, { waitUntil: 'networkidle' });

        await expect(page.locator('body')).toHaveClass(/\bis-touch\b/);

        await page.evaluate((apiBaseUrl: string) => {
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'PlayNow',
                maxBitrate: 40_000_000,
                options: {
                    items: [
                        {
                            Id: 'ep-1',
                            IndexNumber: 1,
                            MediaType: 'Video',
                            Name: 'Pilot Episode',
                            ParentIndexNumber: 1,
                            SeriesName: 'Cosmic Frontier',
                            Type: 'Episode'
                        }
                    ]
                },
                receiverName: 'Kitchen Hub',
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await page.waitForFunction(
            () => (window.__testCast?.getLoadCalls().length ?? 0) === 1
        );

        const playingTouchDisplay = await page.evaluate(() => {
            const touch = document.getElementById('touch-controls');

            return touch !== null ? getComputedStyle(touch).display : '';
        });

        expect(playingTouchDisplay).toBe('none');

        await page.evaluate(() => {
            window.__testCast?.emitTimeUpdate(125);
            window.__testCast?.emitPause();
        });

        await page.waitForFunction(() => {
            const touch = document.getElementById('touch-controls');

            return (
                document.body.classList.contains('is-paused') &&
                touch !== null &&
                getComputedStyle(touch).display === 'flex'
            );
        });

        await page.click('#touch-captions');
        await expect
            .poll(() =>
                server.requests.some(
                    (r) =>
                        r.method === 'GET' && r.url.includes('/subs/ep-1.ass')
                )
            )
            .toBe(true);

        await page.click('#touch-sleep');
        await expect(page.locator('#pause-sleep-badge')).not.toHaveClass(
            /d-none/
        );
        await expect(page.locator('#pause-sleep-badge')).toHaveText(
            'Sleep in 15m'
        );

        await page.click('#touch-sleep');
        await expect(page.locator('#pause-sleep-badge')).toHaveText(
            'Sleep in 30m'
        );

        await page.click('#touch-play-pause');
        await expect
            .poll(() =>
                page.evaluate(() => window.__testCast?.getPlayerState() ?? '')
            )
            .toBe('PLAYING');

        const afterResumeTouch = await page.evaluate(() => {
            const pauseHud = document.getElementById('pause-hud');
            const touch = document.getElementById('touch-controls');

            return {
                pauseDisplay:
                    pauseHud !== null ? getComputedStyle(pauseHud).display : '',
                touchDisplay:
                    touch !== null ? getComputedStyle(touch).display : ''
            };
        });

        expect(afterResumeTouch.pauseDisplay).toBe('none');
        expect(afterResumeTouch.touchDisplay).toBe('none');

        await expectZeroBrowserErrors(diagnostics);
    } finally {
        await server.close();
    }
});

test('v4.4.0 sleep timer (minutes + end_of_item), music 7-bar EQ visualizer & large lyrics, Continue Watching #browse-shelf, diagnostic breadcrumbs, and strict Chromecast Ultra steady-state GPU audit', async ({
    page
}) => {
    const server = await startTestServer();
    const diagnostics = await attachBrowserDiagnostics(page);

    try {
        await page.goto(server.receiverUrl, { waitUntil: 'networkidle' });

        await page.evaluate((apiBaseUrl: string) => {
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'Identify',
                options: {},
                receiverName: 'Living Room TV',
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await page.waitForFunction(() => {
            const shelf = document.getElementById('browse-shelf');

            return (
                document.body.classList.contains('waiting') &&
                shelf !== null &&
                getComputedStyle(shelf).display === 'flex' &&
                shelf.querySelectorAll('[data-browse-item-id]').length >= 2
            );
        });

        const shelfCardIds = await page.evaluate(() =>
            Array.from(
                document.querySelectorAll('#browse-shelf [data-browse-item-id]')
            ).map((el) => el.getAttribute('data-browse-item-id') ?? '')
        );

        expect(shelfCardIds).toStrictEqual(['resume-movie', 'ambient-2']);
        await expect.poll(() => server.wsConnections.length).toBeGreaterThan(0);

        server.sendWsJson({
            Data: {
                Arguments: {
                    String: JSON.stringify({
                        patch: { ambientMinimalMode: true },
                        tinkernorth: 'PreviewPreferences'
                    })
                },
                Name: 'SendString'
            },
            MessageType: 'GeneralCommand'
        });

        await page.waitForFunction(() => {
            const shelf = document.getElementById('browse-shelf');

            return (
                document.body.classList.contains('is-ambient-minimal') &&
                shelf !== null &&
                getComputedStyle(shelf).display === 'none'
            );
        });

        server.sendWsJson({
            Data: {
                Arguments: {
                    String: JSON.stringify({
                        patch: { ambientMinimalMode: false },
                        tinkernorth: 'PreviewPreferences'
                    })
                },
                Name: 'SendString'
            },
            MessageType: 'GeneralCommand'
        });

        await page.waitForFunction(() => {
            const shelf = document.getElementById('browse-shelf');

            return (
                !document.body.classList.contains('is-ambient-minimal') &&
                shelf !== null &&
                getComputedStyle(shelf).display === 'flex'
            );
        });

        await page.click('#browse-shelf [data-browse-item-id="resume-movie"]');

        await page.waitForFunction(() => {
            const loadingOverlay = document.getElementById('loading-overlay');

            return (
                (window.__testCast?.getLoadCalls().length ?? 0) === 1 &&
                document.body.classList.contains('playback') &&
                loadingOverlay !== null &&
                getComputedStyle(loadingOverlay).display === 'none'
            );
        });

        const playedFromShelfId = await page.evaluate(
            () =>
                window.__testCast?.getLoadCalls()[0]?.media?.customData
                    ?.itemId ?? ''
        );

        expect(playedFromShelfId).toBe('resume-movie');
        await expectSteadyStatePlaybackGpuAudit(page);

        await page.evaluate((apiBaseUrl: string) => {
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'PlayNow',
                maxBitrate: 40_000_000,
                options: {
                    items: [
                        { Id: 'track-1', MediaType: 'Audio', Type: 'Audio' }
                    ]
                },
                receiverName: 'Living Room TV',
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await page.waitForFunction(
            () =>
                document.body.classList.contains('music') &&
                document.getElementById('music-lyric-active')?.textContent ===
                    'First verse begins'
        );

        const musicVizRunning = await page.evaluate(() => {
            const viz = document.getElementById('music-visualizer');
            const bars = Array.from(
                document.querySelectorAll('#music-visualizer .musicEqBar')
            );
            const activeLyric = document.getElementById('music-lyric-active');

            return {
                barCount: bars.length,
                barPlayStates: bars.map(
                    (bar) => getComputedStyle(bar).animationPlayState
                ),
                lyricFontPx:
                    activeLyric !== null
                        ? Number.parseFloat(
                              getComputedStyle(activeLyric).fontSize
                          )
                        : 0,
                vizDisplay: viz !== null ? getComputedStyle(viz).display : ''
            };
        });

        expect(musicVizRunning.vizDisplay).toBe('flex');
        expect(musicVizRunning.barCount).toBe(7);
        expect(
            musicVizRunning.barPlayStates.every((state) => state === 'running')
        ).toBe(true);

        await page.evaluate(() => {
            window.__testCast?.emitPause();
        });

        const musicVizPaused = await page.evaluate(() => {
            const viz = document.getElementById('music-visualizer');
            const bars = Array.from(
                document.querySelectorAll('#music-visualizer .musicEqBar')
            );

            return {
                barPlayStates: bars.map(
                    (bar) => getComputedStyle(bar).animationPlayState
                ),
                hasPausedClass: viz?.classList.contains('is-paused') ?? false
            };
        });

        expect(musicVizPaused.hasPausedClass).toBe(true);
        expect(
            musicVizPaused.barPlayStates.every((state) => state === 'paused')
        ).toBe(true);

        await page.evaluate(() => {
            window.__testCast?.emitPlaying();
            window.__testCast?.sendTinkerNorth({
                command: 'SetSleepTimer',
                minutes: 15,
                mode: 'minutes'
            });
            window.__testCast?.sendTinkerNorth({
                command: 'PreviewPreferences',
                options: { lyricsFontSize: 'large' }
            });
        });

        await expect(page.locator('#osd-toast')).not.toHaveClass(/d-none/);
        await expect(page.locator('#osd-toast')).toHaveAttribute(
            'data-kind',
            'sleep'
        );
        await expect(page.locator('#osd-toast-sleep-icon')).not.toHaveClass(
            /d-none/
        );
        await expect(page.locator('#osd-toast-label')).toHaveText(
            'Sleep in 15m'
        );
        await expect(page.locator('#music-sleep-pill')).not.toHaveClass(
            /d-none/
        );
        await expect(page.locator('#music-sleep-pill')).toHaveText(
            'Sleep in 15m'
        );

        const largeLyricsState = await page.evaluate(() => {
            const lyrics = document.querySelector('.musicLyrics');
            const activeLyric = document.getElementById('music-lyric-active');

            return {
                hasLargeClass:
                    lyrics?.classList.contains('is-large-lyrics') ?? false,
                lyricFontPx:
                    activeLyric !== null
                        ? Number.parseFloat(
                              getComputedStyle(activeLyric).fontSize
                          )
                        : 0
            };
        });

        expect(largeLyricsState.hasLargeClass).toBe(true);
        expect(largeLyricsState.lyricFontPx).toBeGreaterThan(
            musicVizRunning.lyricFontPx
        );

        await page.evaluate((apiBaseUrl: string) => {
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'PlayNow',
                maxBitrate: 40_000_000,
                options: {
                    items: [
                        {
                            Id: 'ep-1',
                            IndexNumber: 1,
                            MediaType: 'Video',
                            Name: 'Pilot Episode',
                            ParentIndexNumber: 1,
                            SeriesName: 'Cosmic Frontier',
                            Type: 'Episode'
                        },
                        {
                            Id: 'ep-2',
                            IndexNumber: 2,
                            MediaType: 'Video',
                            Name: 'Into the Nebula',
                            ParentIndexNumber: 1,
                            SeriesName: 'Cosmic Frontier',
                            Type: 'Episode'
                        }
                    ]
                },
                receiverName: 'Living Room TV',
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await page.waitForFunction(() => {
            const loadingOverlay = document.getElementById('loading-overlay');

            return (
                (window.__testCast?.getLoadCalls().length ?? 0) === 3 &&
                document.body.classList.contains('playback') &&
                loadingOverlay !== null &&
                getComputedStyle(loadingOverlay).display === 'none'
            );
        });

        await expectSteadyStatePlaybackGpuAudit(page);
        await expect.poll(() => server.wsConnections.length).toBeGreaterThan(0);

        server.sendWsJson({
            Data: {
                Arguments: {
                    String: JSON.stringify({
                        mode: 'end_of_item',
                        tinkernorth: 'SetSleepTimer'
                    })
                },
                Name: 'SendString'
            },
            MessageType: 'GeneralCommand'
        });

        await expect(page.locator('#osd-toast')).not.toHaveClass(/d-none/);
        await expect(page.locator('#osd-toast-label')).toHaveText(
            'Sleep after current'
        );

        await page.evaluate(() => {
            window.__testCast?.emitPause();
        });
        await expect(page.locator('#pause-sleep-badge')).not.toHaveClass(
            /d-none/
        );
        await expect(page.locator('#pause-sleep-badge')).toHaveText(
            'Sleep after current'
        );

        await page.evaluate(() => {
            window.__testCast?.emitPlaying();
            window.__testCast?.sendTinkerNorth({ command: 'ToggleStats' });
        });

        await expect(page.locator('#stats-overlay')).not.toHaveClass(/d-none/);
        await expect(page.locator('#stats-breadcrumbs')).not.toHaveClass(
            /d-none/
        );

        const statsBreadcrumbTexts = await page.evaluate(() =>
            Array.from(
                document.querySelectorAll('#stats-breadcrumbs .breadcrumbItem')
            ).map((el) => el.textContent.trim())
        );

        expect(statsBreadcrumbTexts.length).toBeGreaterThan(0);
        expect(
            statsBreadcrumbTexts.some((line) =>
                line.includes('sleep_timer: end_of_item')
            )
        ).toBe(true);

        await page.evaluate(() => {
            window.__testCast?.sendTinkerNorth({ command: 'ToggleStats' });
            window.__testCast?.emitMediaFinished('END_OF_STREAM');
        });

        await expect(page.locator('body')).toHaveClass(/\bwaiting\b/);
        await expect(page.locator('#osd-toast-label')).toHaveText(
            'Sleep timer finished'
        );

        const loadCountAfterSleepStop = await page.evaluate(
            () => window.__testCast?.getLoadCalls().length ?? 0
        );

        expect(loadCountAfterSleepStop).toBe(3);

        await page.evaluate((apiBaseUrl: string) => {
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'PlayNow',
                maxBitrate: 40_000_000,
                options: {
                    items: [{ Id: 'no-source-item', Type: 'Movie' }]
                },
                receiverName: 'Living Room TV',
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await expect(page.locator('body')).toHaveClass(/\berror\b/);
        await expect(page.locator('#error-breadcrumbs')).not.toHaveClass(
            /d-none/
        );

        const errorBreadcrumbTexts = await page.evaluate(() =>
            Array.from(
                document.querySelectorAll('#error-breadcrumbs .breadcrumbItem')
            ).map((el) => el.textContent.trim())
        );

        expect(errorBreadcrumbTexts.length).toBeGreaterThan(0);
        expect(
            errorBreadcrumbTexts.some((line) =>
                line.includes('resolve_failed:')
            )
        ).toBe(true);

        await expectZeroBrowserErrors(diagnostics);
    } finally {
        await server.close();
    }
});

test('v4.5.0 plain-English transcode reason chip (Stage 4 + Rich/Minimal Pause + Direct Play), custom accent color, ambient date, chapter stepping, and touch scrub', async ({
    page
}) => {
    const server = await startTestServer({
        customPrefs: {
            autoSkipIntro: 'false',
            showCodecBadges: 'true',
            showUpNext: 'true'
        }
    });
    const diagnostics = await attachBrowserDiagnostics(page);

    await page.addInitScript(() => {
        window.__deviceCapsOverride = { touch_input_supported: true };
    });

    try {
        await page.goto(server.receiverUrl, { waitUntil: 'networkidle' });

        await expect(page.locator('body')).toHaveClass(/\bwaiting\b/);
        await expect(page.locator('body')).toHaveClass(/\bis-touch\b/);
        await expect(page.locator('#waiting-date')).toHaveClass(/d-none/);

        await page.evaluate(() => {
            window.__testCast?.sendTinkerNorth({
                command: 'PreviewPreferences',
                options: {
                    customAccentHex: '#D08770',
                    showAmbientDate: true
                }
            });
        });

        const customAccentAndDate = await page.evaluate(() => {
            const waitingDate = document.getElementById('waiting-date');

            return {
                dateDisplay:
                    waitingDate !== null
                        ? getComputedStyle(waitingDate).display
                        : '',
                dateHidden: waitingDate?.classList.contains('d-none') ?? true,
                dateText: waitingDate?.textContent.trim() ?? '',
                inlineAccent: document.body.style
                    .getPropertyValue('--tn-accent')
                    .trim()
            };
        });

        expect(customAccentAndDate.inlineAccent).toBe('#D08770');
        expect(customAccentAndDate.dateHidden).toBe(false);
        expect(customAccentAndDate.dateDisplay).toBe('block');
        expect(customAccentAndDate.dateText.length).toBeGreaterThan(0);

        await page.evaluate(() => {
            window.__testCast?.sendTinkerNorth({
                command: 'PreviewPreferences',
                options: { customAccentHex: '' }
            });
        });

        const clearedAccent = await page.evaluate(() => ({
            computedAccent: getComputedStyle(document.body)
                .getPropertyValue('--tn-accent')
                .trim(),
            inlineAccent: document.body.style
                .getPropertyValue('--tn-accent')
                .trim()
        }));

        expect(clearedAccent.inlineAccent).toBe('');
        expect(clearedAccent.computedAccent).toBe('#88c0d0');

        await page.evaluate((apiBaseUrl: string) => {
            window.__testCast?.setHoldPlaying(true);
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'PlayNow',
                maxBitrate: 40_000_000,
                options: {
                    items: [
                        {
                            Id: 'movie-tx-reasons',
                            Name: 'Tone-Mapped Epic',
                            Type: 'Movie'
                        }
                    ]
                },
                receiverName: 'Kitchen Hub',
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await page.waitForFunction(
            () => (window.__testCast?.getLoadCalls().length ?? 0) === 1
        );

        const stage4TranscodeReason = await page.evaluate(() => {
            const chip = document.getElementById('loading-transcode-reason');

            return {
                bodyLoading: document.body.classList.contains('loading'),
                display: chip !== null ? getComputedStyle(chip).display : '',
                hidden: chip?.classList.contains('d-none') ?? true,
                text: chip?.textContent.trim() ?? ''
            };
        });

        expect(stage4TranscodeReason.bodyLoading).toBe(true);
        expect(stage4TranscodeReason.hidden).toBe(false);
        expect(stage4TranscodeReason.display).not.toBe('none');
        expect(stage4TranscodeReason.text).toContain('Tone-mapping HDR → SDR');
        expect(stage4TranscodeReason.text).toContain('Converting TrueHD → AAC');

        await page.evaluate(() => {
            window.__testCast?.setHoldPlaying(false);
            window.__testCast?.emitPlaying();
        });

        const afterTxReasonUnmount = await page.evaluate(() => {
            const loadingOverlay = document.getElementById('loading-overlay');
            const loadingBackdrop = document.getElementById('loading-backdrop');
            const chip = document.getElementById('loading-transcode-reason');
            const waitingDate = document.getElementById('waiting-date');

            return {
                backdropBg: loadingBackdrop?.style.backgroundImage ?? '',
                bodyHasPlayback: document.body.classList.contains('playback'),
                isDissolving:
                    loadingOverlay?.classList.contains('is-dissolving') ??
                    false,
                loadingDisplay:
                    loadingOverlay !== null
                        ? getComputedStyle(loadingOverlay).display
                        : '',
                transcodeReasonHidden:
                    chip?.classList.contains('d-none') ?? false,
                transcodeReasonText: chip?.textContent.trim() ?? '',
                waitingDateDisplay:
                    waitingDate !== null
                        ? getComputedStyle(waitingDate).display
                        : ''
            };
        });

        expect(afterTxReasonUnmount).toStrictEqual({
            backdropBg: '',
            bodyHasPlayback: true,
            isDissolving: false,
            loadingDisplay: 'none',
            transcodeReasonHidden: true,
            transcodeReasonText: '',
            waitingDateDisplay: 'none'
        });
        await expectSteadyStatePlaybackGpuAudit(page);

        await page.evaluate(() => {
            window.__testCast?.emitPause();
        });

        await page.waitForFunction(() =>
            document.body.classList.contains('is-paused')
        );

        const richPauseReason = await page.evaluate(() => {
            const chip = document.getElementById('pause-transcode-reason');

            return {
                display: chip !== null ? getComputedStyle(chip).display : '',
                hidden: chip?.classList.contains('d-none') ?? true,
                text: chip?.textContent.trim() ?? ''
            };
        });

        expect(richPauseReason.hidden).toBe(false);
        expect(richPauseReason.display).not.toBe('none');
        expect(richPauseReason.text).toContain('Tone-mapping HDR → SDR');
        expect(richPauseReason.text).toContain('Converting TrueHD → AAC');

        await page.evaluate(() => {
            window.__testCast?.sendTinkerNorth({
                command: 'PreviewPreferences',
                options: { pauseHudStyle: 'minimal' }
            });
        });

        const minimalPauseReasonDisplay = await page.evaluate(() => {
            const chip = document.getElementById('pause-transcode-reason');

            return chip !== null ? getComputedStyle(chip).display : '';
        });

        expect(minimalPauseReasonDisplay).toBe('none');

        await page.evaluate(() => {
            window.__testCast?.sendTinkerNorth({
                command: 'PreviewPreferences',
                options: { pauseHudStyle: 'rich' }
            });
        });

        await page.evaluate((apiBaseUrl: string) => {
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'PlayNow',
                maxBitrate: 40_000_000,
                options: {
                    items: [
                        {
                            Id: 'ep-1',
                            IndexNumber: 1,
                            MediaType: 'Video',
                            Name: 'Pilot Episode',
                            ParentIndexNumber: 1,
                            SeriesName: 'Cosmic Frontier',
                            Type: 'Episode'
                        }
                    ]
                },
                receiverName: 'Kitchen Hub',
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await page.waitForFunction(
            () =>
                (window.__testCast?.getLoadCalls().length ?? 0) === 2 &&
                document.body.classList.contains('playback')
        );

        await page.evaluate(() => {
            window.__testCast?.emitTimeUpdate(5);
            window.__testCast?.emitPause();
        });

        await page.waitForFunction(() =>
            document.body.classList.contains('is-paused')
        );

        const directPlayReason = await page.evaluate(() => {
            const chip = document.getElementById('pause-transcode-reason');

            return {
                display: chip !== null ? getComputedStyle(chip).display : '',
                hidden: chip?.classList.contains('d-none') ?? false,
                text: chip?.textContent.trim() ?? ''
            };
        });

        expect(directPlayReason.hidden).toBe(true);
        expect(directPlayReason.display).toBe('none');
        expect(directPlayReason.text).toBe('');

        await page.evaluate(() => {
            window.__testCast?.emitPlaying();
        });

        await page.keyboard.press('PageUp');
        await expect
            .poll(() =>
                page.evaluate(() => window.__testCast?.getSeekCalls() ?? [])
            )
            .toStrictEqual([10]);
        await expect(page.locator('#osd-toast')).not.toHaveClass(/d-none/);
        await expect(page.locator('#osd-toast-label')).toHaveText(
            'Opening Titles'
        );
        await expect(page.locator('#osd-toast-detail')).toHaveText('0:10');

        await page.keyboard.press('Shift+ArrowRight');
        await expect
            .poll(() =>
                page.evaluate(() => window.__testCast?.getSeekCalls() ?? [])
            )
            .toStrictEqual([10, 120]);
        await expect(page.locator('#osd-toast-label')).toHaveText('Act One');
        await expect(page.locator('#osd-toast-detail')).toHaveText('2:00');

        await page.evaluate(() => {
            window.__testCast?.emitPause();
        });

        await page.waitForFunction(() => {
            const touch = document.getElementById('touch-controls');

            return (
                document.body.classList.contains('is-paused') &&
                touch !== null &&
                getComputedStyle(touch).display === 'flex'
            );
        });

        await page.click('#touch-next-chapter');
        await expect
            .poll(() =>
                page.evaluate(() => window.__testCast?.getSeekCalls() ?? [])
            )
            .toStrictEqual([10, 120, 240]);
        await expect(page.locator('#osd-toast-label')).toHaveText(
            'Final Confrontation'
        );
        await expect(page.locator('#osd-toast-detail')).toHaveText('4:00');

        await page.click('#touch-prev-chapter');
        await expect
            .poll(() =>
                page.evaluate(() => window.__testCast?.getSeekCalls() ?? [])
            )
            .toStrictEqual([10, 120, 240, 120]);
        await expect(page.locator('#osd-toast-label')).toHaveText('Act One');
        await expect(page.locator('#osd-toast-detail')).toHaveText('2:00');

        const trackBox = await page
            .locator('#pause-progress-track')
            .boundingBox();

        expect(trackBox).not.toBeNull();

        if (trackBox !== null) {
            await page.mouse.click(
                trackBox.x + trackBox.width * 0.5,
                trackBox.y + trackBox.height / 2
            );
        }

        await expect
            .poll(() =>
                page.evaluate(
                    () => (window.__testCast?.getSeekCalls() ?? []).length
                )
            )
            .toBe(5);

        const scrubbedSec = await page.evaluate(() => {
            const seeks = window.__testCast?.getSeekCalls() ?? [];

            return seeks[seeks.length - 1] ?? -1;
        });

        expect(scrubbedSec).toBeGreaterThanOrEqual(176);
        expect(scrubbedSec).toBeLessThanOrEqual(184);

        await expectZeroBrowserErrors(diagnostics);
    } finally {
        await server.close();
    }
});

test('v4.7.0 localized TV telemetry card renders German (de) and French (fr) labels cleanly when receiver locale switches', async ({
    page
}) => {
    const server = await startTestServer();
    const diagnostics = await attachBrowserDiagnostics(page);

    try {
        await page.goto(server.receiverUrl, { waitUntil: 'networkidle' });

        await page.evaluate((apiBaseUrl: string) => {
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'PlayNow',
                locale: 'de',
                maxBitrate: 40_000_000,
                options: {
                    items: [{ Id: 'movie-vtt-hdr', Type: 'Movie' }]
                },
                receiverName: 'Living Room TV',
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await page.waitForFunction(
            () =>
                (window.__testCast?.getLoadCalls().length ?? 0) === 1 &&
                document.body.classList.contains('playback')
        );

        await page.keyboard.press('BracketRight');
        await expect(page.locator('#osd-toast-label')).toHaveText(
            'Untertitel-Sync: +0.5s'
        );

        await page.evaluate(() => {
            window.__testCast?.sendTinkerNorth({ command: 'ToggleStats' });
        });

        await expect(page.locator('#stats-overlay')).not.toHaveClass(
            /\bd-none\b/
        );

        const deCard = await readStatsCard(page);

        expect(deCard.visible).toBe(true);
        expect(deCard.hasHeader).toBe(true);
        expect(deCard.hasGrid).toBe(true);
        expect(deCard.title).toBe('Wiedergabe-Telemetrie');
        expect(deCard.rows['Video']).toContain('HEVC');
        expect(deCard.rows['Video']).toContain('HDR10');
        expect(deCard.rows['Audio']).toBeDefined();
        expect(deCard.rows['Bitrate']).toContain('(Live:');
        expect(deCard.rows['TV-Ausgabe']).toBeDefined();
        expect(deCard.rows['Verworfen']).toBeDefined();
        expect(deCard.rows['Aussetzer']).toBeDefined();
        expect(deCard.rows['Untertitel']).toBeDefined();
        expect(deCard.rows['Untertitel-Sync']).toBe('+0.5s');
        await expect(page.locator('#stats-breadcrumbs')).toContainText(
            'Letzte Ereignisse'
        );

        await page.evaluate((apiBaseUrl: string) => {
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'Identify',
                locale: 'fr',
                options: {},
                receiverName: 'Living Room TV',
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await expect
            .poll(async () => (await readStatsCard(page)).title)
            .toBe('Télémétrie de lecture');

        const frCard = await readStatsCard(page);

        expect(frCard.visible).toBe(true);
        expect(frCard.title).toBe('Télémétrie de lecture');
        expect(frCard.rows['Vidéo']).toContain('HEVC');
        expect(frCard.rows['Vidéo']).toContain('HDR10');
        expect(frCard.rows['Audio']).toBeDefined();
        expect(frCard.rows['Débit']).toContain('(Direct :');
        expect(frCard.rows['Sortie TV']).toBeDefined();
        expect(frCard.rows['Ignorées']).toBeDefined();
        expect(frCard.rows['Blocages']).toBeDefined();
        expect(frCard.rows['Sous-titres']).toBeDefined();
        expect(frCard.rows['Synchro sous-titres']).toBe('+0.5s');
        await expect(page.locator('#stats-breadcrumbs')).toContainText(
            'Événements récents'
        );

        await expectZeroBrowserErrors(diagnostics);
    } finally {
        await server.close();
    }
});
