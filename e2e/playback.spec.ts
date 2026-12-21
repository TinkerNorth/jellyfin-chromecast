import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import {
    attachBrowserDiagnostics,
    DIST_DIR,
    expectComputedVisible,
    expectSteadyStatePlaybackGpuAudit,
    expectZeroBrowserErrors,
    maybeCaptureShot,
    readDocumentSecurityMeta,
    readStatsCard,
    waitForAnimationFrames
} from './helpers';
import { startTestServer } from './testServer';

test('compiled dist/ bundle keeps player visible across movie switch, uses auth headers, avoids external requests, and renders XSS-safe details', async ({
    page
}) => {
    const server = await startTestServer();
    const diagnostics = await attachBrowserDiagnostics(page);
    const externalRequests: string[] = [];

    page.on('request', (req) => {
        if (!req.url().startsWith('http://127.0.0.1:')) {
            externalRequests.push(req.url());
        }
    });

    try {
        await page.goto(server.receiverUrl, { waitUntil: 'networkidle' });

        expect(externalRequests).toStrictEqual([]);

        const securityMeta = await readDocumentSecurityMeta(page);

        expect(securityMeta.referrer).toBe('no-referrer');
        expect(securityMeta.csp).toContain("default-src 'self'");
        expect(securityMeta.csp).toContain(
            "img-src 'self' http: https: data: blob:"
        );
        expect(securityMeta.csp).toContain(
            "connect-src 'self' http: https: ws: wss: blob:"
        );
        expect(securityMeta.csp).toContain(
            "font-src 'self' data: blob: http: https:"
        );
        expect(securityMeta.csp).toContain("object-src 'none'");

        const headersContent = readFileSync(join(DIST_DIR, '_headers'), 'utf8');

        expect(headersContent).toContain('X-Frame-Options: DENY');
        expect(headersContent).toContain("frame-ancestors 'none'");

        const initialHit = await page.evaluate(() => {
            const topEl = document.elementFromPoint(640, 360);
            const brandedCenter = document.getElementById(
                'waiting-branded-center'
            );
            const brandedStyle =
                brandedCenter !== null ? getComputedStyle(brandedCenter) : null;

            return {
                bodyClass: document.body.className,
                brandedOpacity: brandedStyle?.opacity ?? '',
                brandedText: brandedCenter?.textContent ?? '',
                brandedVisibility: brandedStyle?.visibility ?? '',
                topId: topEl?.id
            };
        });

        expect(initialHit.bodyClass).toContain('waiting');
        expect(initialHit.bodyClass).toContain('is-branded-idle');
        expect(initialHit.brandedVisibility).toBe('visible');
        expect(initialHit.brandedText).toContain('Jellyfin');
        expect(initialHit.brandedText).toContain('TinkerNorth');
        expect(initialHit.brandedText).not.toContain('\u00d7');

        await page.evaluate((apiBaseUrl: string) => {
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'PlayNow',
                maxBitrate: 20_000_000,
                options: { items: [{ Id: 'movie-a', Type: 'Movie' }] },
                receiverName: null,
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await page.waitForFunction(
            () => (window.__testCast?.getLoadCalls().length ?? 0) === 1
        );

        const playingA = await page.evaluate(() => ({
            activeTracks: window.__testCast?.getActiveTrackIds() ?? [],
            bodyClass: document.body.className,
            topId: document.elementFromPoint(640, 360)?.id
        }));

        expect(playingA.bodyClass).toBe('playback');
        expect(playingA.topId).toBe('video-player');
        expect(playingA.activeTracks).toStrictEqual([]);

        await page.evaluate((apiBaseUrl: string) => {
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'SetSubtitleStreamIndex',
                options: { index: 2 },
                serverAddress: apiBaseUrl
            });
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'ToggleStats',
                options: {},
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        const afterSubAndStats = await page.evaluate(() => ({
            activeTracks: window.__testCast?.getActiveTrackIds() ?? [],
            statsText: document.getElementById('stats-overlay')?.textContent
        }));

        expect(afterSubAndStats.activeTracks).toStrictEqual([2]);
        expect(afterSubAndStats.statsText).toContain('Transcode');

        await page.evaluate((apiBaseUrl: string) => {
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'PlayNow',
                maxBitrate: 20_000_000,
                options: { items: [{ Id: 'movie-b', Type: 'Movie' }] },
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await page.waitForFunction(
            () => (window.__testCast?.getLoadCalls().length ?? 0) === 2
        );

        const playingB = await page.evaluate(() => ({
            bodyClass: document.body.className,
            loadedId:
                window.__testCast?.getLoadCalls()[1]?.media?.customData?.itemId,
            topId: document.elementFromPoint(640, 360)?.id
        }));

        expect(playingB.bodyClass).toBe('playback');
        expect(playingB.topId).toBe('video-player');
        expect(playingB.loadedId).toBe('movie-b');
        expect(
            server.requests.some(
                (r) =>
                    r.method === 'DELETE' &&
                    r.url.includes('/Videos/ActiveEncodings') &&
                    r.url.includes('playSessionId=ps-e2e-a')
            )
        ).toBe(true);
        expect(
            server.requests.every(
                (r) => r.authorization?.startsWith('MediaBrowser ') ?? false
            )
        ).toBe(true);

        await page.evaluate((apiBaseUrl: string) => {
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'Stop',
                options: {},
                serverAddress: apiBaseUrl
            });
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'DisplayContent',
                options: { ItemId: 'xss-item' },
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await page.waitForFunction(() => document.body.className === 'details');

        const detailsCheck = await page.evaluate(() => ({
            title: document.querySelector('.displayName')?.textContent ?? '',
            xssExecuted: window.__xss ?? false
        }));

        expect(detailsCheck.xssExecuted).toBe(false);
        expect(detailsCheck.title).toContain('Safe Title');

        await expectZeroBrowserErrors(diagnostics);
    } finally {
        await server.close();
    }
});

test('rapid PlayNow(A) followed by PlayNow(B) cancels A and loads only B with player visible', async ({
    page
}) => {
    const server = await startTestServer({ holdMovieA: true });
    const diagnostics = await attachBrowserDiagnostics(page);

    try {
        await page.goto(server.receiverUrl, { waitUntil: 'networkidle' });

        await page.evaluate((apiBaseUrl: string) => {
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'PlayNow',
                maxBitrate: 20_000_000,
                options: { items: [{ Id: 'movie-a', Type: 'Movie' }] },
                serverAddress: apiBaseUrl
            });
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'PlayNow',
                maxBitrate: 20_000_000,
                options: { items: [{ Id: 'movie-b', Type: 'Movie' }] },
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await page.waitForFunction(
            () =>
                (window.__testCast?.getLoadCalls().length ?? 0) === 1 &&
                document.body.className === 'playback'
        );

        server.releaseMovieA();
        await waitForAnimationFrames(page, 3);

        const result = await page.evaluate(() => ({
            bodyClass: document.body.className,
            loadCount: window.__testCast?.getLoadCalls().length ?? 0,
            loadedId:
                window.__testCast?.getLoadCalls()[0]?.media?.customData?.itemId,
            topId: document.elementFromPoint(640, 360)?.id
        }));

        expect(result.loadCount).toBe(1);
        expect(result.loadedId).toBe('movie-b');
        expect(result.bodyClass).toBe('playback');
        expect(result.topId).toBe('video-player');
        expect(
            server.requests.some((r) =>
                r.url.includes('/Items/movie-a/PlaybackInfo')
            )
        ).toBe(false);

        await expectZeroBrowserErrors(diagnostics);
    } finally {
        await server.close();
    }
});

test('scopes CAF auth headers strictly by origin+basePath, uses pure <video> without <cast-media-player>, and cleans up transcodes on Cast SHUTDOWN', async ({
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
                maxBitrate: 20_000_000,
                options: { items: [{ Id: 'movie-a', Type: 'Movie' }] },
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await page.waitForFunction(
            () => (window.__testCast?.getLoadCalls().length ?? 0) === 1
        );

        const checks = await page.evaluate(
            (apiBaseUrl: string) => ({
                applicationStates:
                    window.__testCast?.getApplicationStates() ?? [],
                castMediaPlayerCount:
                    document.querySelectorAll('cast-media-player').length,
                foreignAuth: window.__testCast?.probeManifestAuth(
                    'https://evil.example/api/videos/main.m3u8'
                ),
                prefixBypassAuth: window.__testCast?.probeManifestAuth(
                    `${apiBaseUrl}2/videos/main.m3u8`
                ),
                sameOriginAuth: window.__testCast?.probeManifestAuth(
                    `${apiBaseUrl}/videos/main.m3u8`
                ),
                startOptions: window.__testCast?.getStartOptionsInfo() ?? null
            }),
            server.apiBaseUrl
        );

        expect(checks.sameOriginAuth).toContain('MediaBrowser ');
        expect(checks.prefixBypassAuth).toBeNull();
        expect(checks.foreignAuth).toBeNull();
        expect(checks.castMediaPlayerCount).toBe(0);
        expect(checks.startOptions?.isVideoElement).toBe(true);
        expect(checks.startOptions?.mediaElementId).toBe('video-player');
        expect(checks.startOptions?.skipMplLoad).toBe(true);
        expect(checks.startOptions?.useShakaForHls).toBe(true);
        expect(checks.applicationStates).toContain(
            'Ready to cast • TinkerNorth'
        );
        expect(checks.applicationStates).toContain('Playing: Movie A');

        await page.evaluate(() => {
            window.__testCast?.emitShutdown();
        });

        await expect
            .poll(() =>
                server.requests.some(
                    (r) =>
                        r.method === 'POST' &&
                        r.url.includes('/Sessions/Playing/Stopped')
                )
            )
            .toBe(true);
        await expect
            .poll(() =>
                server.requests.some(
                    (r) =>
                        r.method === 'DELETE' &&
                        r.url.includes('/Videos/ActiveEncodings') &&
                        r.url.includes('playSessionId=ps-e2e-a')
                )
            )
            .toBe(true);

        await expectZeroBrowserErrors(diagnostics);
    } finally {
        await server.close();
    }
});

test('v4.0.3 transcode transparency: shows Source → Stream codec badges and 3-layer Source/Stream/TV Output stats without false HDR10 or 7.1 badges', async ({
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
                    items: [{ Id: 'movie-hdr-tx', Type: 'Movie' }]
                },
                receiverName: 'Family room TV',
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await page.waitForFunction(
            () => (window.__testCast?.getLoadCalls().length ?? 0) === 1
        );

        await page.evaluate(() => {
            window.__testCast?.sendTinkerNorth({ command: 'ToggleStats' });
        });

        const badges = await page.evaluate(() =>
            Array.from(
                document.querySelectorAll('#media-badges .mediaBadge')
            ).map((el) => el.textContent)
        );
        const statsCard = await readStatsCard(page);

        expect(badges).toStrictEqual([
            '4K',
            'HDR10 → SDR',
            'HEVC',
            '7.1 TrueHD → 2.0 AAC',
            'Transcode'
        ]);
        expect(badges).not.toContain('HDR10');
        expect(badges).not.toContain('7.1 TrueHD');
        expect(statsCard.visible).toBe(true);
        expect(statsCard.hasHeader).toBe(true);
        expect(statsCard.hasGrid).toBe(true);
        expect(statsCard.methodBadge).toBe(
            'Transcode (Audio codec, Bitrate limit)'
        );
        expect(statsCard.rows['Video']).toBe(
            'HEVC • HDR10 → SDR (Tone-mapped) • 3840×2160'
        );
        expect(statsCard.rows['Audio']).toBe(
            'TrueHD 7.1 → AAC 2.0 • MKV → MP4'
        );
        expect(statsCard.rows['Bitrate']).toBe(
            '65.4 → 40.0 Mbps (Live: 35.0 Mbps)'
        );
        expect(statsCard.rows['TV Output']).toBe(
            '3840×2160 • Dolby Vision • Surround'
        );
        expect(statsCard.rows['Dropped']).toBe('1 / 600');
        expect(statsCard.rows['Stalls']).toBe('0');
        expect(statsCard.rows['Subtitle']).toBe('Off');
        await expectComputedVisible(page, '#top-left-stack');
        await expectComputedVisible(page, '#stats-overlay');

        await expectZeroBrowserErrors(diagnostics);
    } finally {
        await server.close();
    }
});

test('fast-load first paint, Chrome 90 bundle scan, boot stages 1-3, dual-layer ambient crossfade, Stage 4 fast-raster CSS & instant zero-raster unmount, and Nord details', async ({
    page
}) => {
    const indexHtml = readFileSync(join(DIST_DIR, 'index.html'), 'utf8');
    const settingsHtml = readFileSync(join(DIST_DIR, 'settings.html'), 'utf8');
    const cafScriptTagRe =
        /<script\b(?=[^>]*\bdefer\b)(?=[^>]*\bsrc="https:\/\/www\.gstatic\.com\/cast\/sdk\/libs\/caf_receiver\/v3\/cast_receiver_framework\.js")[^>]*><\/script>/i;
    const inlineScriptBodyRe = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
    const inlineHandlerRe = /\bon(?:error|click)\s*=/i;

    expect(indexHtml).toMatch(cafScriptTagRe);

    for (const html of [indexHtml, settingsHtml]) {
        const inlineBodies = Array.from(html.matchAll(inlineScriptBodyRe))
            .map((match) => (match[1] ?? '').trim())
            .filter((body) => body.length > 0);

        expect(inlineBodies).toStrictEqual([]);
        expect(html).not.toMatch(inlineHandlerRe);
        expect(html).not.toContain('\u00d7');
    }

    const assetsDir = join(DIST_DIR, 'assets');
    const assetFiles = readdirSync(assetsDir)
        .filter((name) => name.endsWith('.js') || name.endsWith('.css'))
        .map((name) => join(assetsDir, name));

    expect(assetFiles.some((file) => file.endsWith('.js'))).toBe(true);
    expect(assetFiles.some((file) => file.endsWith('.css'))).toBe(true);

    const chrome90ForbiddenTokens: readonly string[] = [
        'Object.hasOwn',
        'structuredClone',
        '.findLast(',
        'cqw',
        'cqh',
        'container-type',
        'color-mix(',
        ':has('
    ];
    const bundleFiles = [
        join(DIST_DIR, 'index.html'),
        join(DIST_DIR, 'settings.html'),
        ...assetFiles
    ];

    for (const filePath of bundleFiles) {
        const content = readFileSync(filePath, 'utf8');

        for (const token of chrome90ForbiddenTokens) {
            expect(
                content.includes(token),
                `Chrome 90 incompatible token "${token}" found in ${filePath}`
            ).toBe(false);
        }
    }

    const server = await startTestServer({ delayMovieStage4Ms: 120 });
    const diagnostics = await attachBrowserDiagnostics(page);
    const cafScriptControl: { release: (() => void) | null } = {
        release: null
    };
    const cafScriptGate = new Promise<void>((resolve) => {
        cafScriptControl.release = resolve;
    });

    await page.addInitScript(() => {
        window.__holdCafReady = true;
    });
    await page.route('**/caf-stub.js', async (route) => {
        await cafScriptGate;
        await route.continue();
    });

    try {
        await page.goto(server.receiverUrl, { waitUntil: 'commit' });
        await page.waitForSelector('#boot-stage');

        const preSdkFirstPaint = await page.evaluate(() => {
            const bootStage = document.getElementById('boot-stage');
            const bootStatus = document.getElementById('boot-status');
            const lockups = document.querySelectorAll('.tn-lockup-centered');
            const lockupRect = lockups[0]?.getBoundingClientRect();

            return {
                bodyHasBoot: document.body.classList.contains('boot'),
                bootOpacity:
                    bootStage !== null
                        ? getComputedStyle(bootStage).opacity
                        : '',
                bootStatus: bootStatus?.textContent.trim() ?? '',
                bootStatusTop: bootStatus?.getBoundingClientRect().top ?? -1,
                hasCastStub: typeof window.__testCast !== 'undefined',
                loader: document.body.dataset['loader'] ?? '',
                lockupCount: lockups.length,
                lockupLeft: lockupRect?.left ?? -1,
                lockupTop: lockupRect?.top ?? -1
            };
        });

        expect(preSdkFirstPaint.hasCastStub).toBe(false);
        expect(preSdkFirstPaint.bodyHasBoot).toBe(true);
        expect(preSdkFirstPaint.loader).toBe('shimmer-nord');
        expect(preSdkFirstPaint.bootStatus).toBe('Starting up…');
        expect(preSdkFirstPaint.bootOpacity).toBe('1');
        expect(preSdkFirstPaint.lockupCount).toBe(1);

        cafScriptControl.release?.();
        await page.waitForFunction(
            () =>
                typeof window.__testCast !== 'undefined' &&
                document.readyState === 'complete'
        );

        const holdingBeforeReady = await page.evaluate(() => {
            const bootStage = document.getElementById('boot-stage');
            const bootLockup = document.querySelector(
                '#boot-stage .tn-lockup-centered'
            );
            const lockupRect = bootLockup?.getBoundingClientRect();
            const lockupAuraBg =
                bootLockup !== null
                    ? getComputedStyle(bootLockup, '::before').backgroundImage
                    : '';

            let backdropBlurCount = 0;
            let blurCount = 0;
            let fixedHidden = 0;

            for (const el of document.querySelectorAll('*')) {
                if (el.getClientRects().length === 0) {
                    continue;
                }

                const cs = getComputedStyle(el);

                if (cs.filter.includes('blur')) {
                    blurCount += 1;
                }

                if (cs.backdropFilter.includes('blur')) {
                    backdropBlurCount += 1;
                }

                if (
                    cs.position === 'fixed' &&
                    cs.visibility === 'hidden' &&
                    el.id !== 'boot-stage'
                ) {
                    fixedHidden += 1;
                }
            }

            return {
                backdropBlurCount,
                blurCount,
                bodyHasBoot: document.body.classList.contains('boot'),
                bootOpacity:
                    bootStage !== null
                        ? getComputedStyle(bootStage).opacity
                        : '',
                bootStatus:
                    document
                        .getElementById('boot-status')
                        ?.textContent.trim() ?? '',
                fixedHidden,
                loader: document.body.dataset['loader'] ?? '',
                lockupAuraBg,
                lockupLeft: lockupRect?.left ?? -1,
                lockupTop: lockupRect?.top ?? -1,
                runningAnims: document
                    .getAnimations()
                    .filter((anim) => anim.playState === 'running').length
            };
        });

        expect(holdingBeforeReady.bodyHasBoot).toBe(true);
        expect(holdingBeforeReady.loader).toBe('shimmer-nord');
        expect(holdingBeforeReady.bootStatus).toBe('Starting up…');
        expect(holdingBeforeReady.bootOpacity).toBe('1');
        expect(holdingBeforeReady.lockupAuraBg).toContain('radial-gradient(');
        expect(holdingBeforeReady.blurCount).toBe(0);
        expect(holdingBeforeReady.backdropBlurCount).toBe(0);
        expect(holdingBeforeReady.fixedHidden).toBe(0);
        expect(holdingBeforeReady.runningAnims).toBe(1);
        expect(
            Math.abs(holdingBeforeReady.lockupTop - preSdkFirstPaint.lockupTop)
        ).toBeLessThanOrEqual(0.5);
        expect(
            Math.abs(
                holdingBeforeReady.lockupLeft - preSdkFirstPaint.lockupLeft
            )
        ).toBeLessThanOrEqual(0.5);

        await maybeCaptureShot(page, '01-boot-stage1');

        await page.evaluate(() => {
            window.__testCast?.releaseReady();
        });

        await page.waitForFunction(() => {
            const center = document.getElementById('waiting-branded-center');
            const readyText = document.getElementById('waiting-ready-text');

            return (
                document.body.classList.contains('waiting') &&
                document.body.classList.contains('is-branded-idle') &&
                center !== null &&
                readyText !== null &&
                getComputedStyle(center).opacity === '1' &&
                getComputedStyle(readyText).opacity === '1'
            );
        });

        const brandedIdle = await page.evaluate(() => {
            const bootStage = document.getElementById('boot-stage');
            const cornerLockup = document.getElementById('corner-lockup');
            const lockups = document.querySelectorAll('.tn-lockup-centered');
            const lockupRect = lockups[0]?.getBoundingClientRect();
            const readyEl = document.getElementById('waiting-ready-text');

            return {
                bodyClasses: document.body.className,
                bootStageOpacity:
                    bootStage !== null
                        ? getComputedStyle(bootStage).opacity
                        : '',
                cornerDisplay:
                    cornerLockup !== null
                        ? getComputedStyle(cornerLockup).display
                        : '',
                lockupCount: lockups.length,
                lockupLeft: lockupRect?.left ?? -1,
                lockupTop: lockupRect?.top ?? -1,
                readyText: readyEl?.textContent.trim() ?? '',
                readyTextTop: readyEl?.getBoundingClientRect().top ?? -1
            };
        });

        expect(brandedIdle.bodyClasses).toContain('waiting');
        expect(brandedIdle.bodyClasses).toContain('is-branded-idle');
        expect(brandedIdle.bootStageOpacity).toBe('1');
        expect(brandedIdle.lockupCount).toBe(1);
        expect(brandedIdle.readyText).toBe('Ready to cast');
        expect(brandedIdle.cornerDisplay).toBe('none');
        expect(
            Math.abs(brandedIdle.lockupTop - holdingBeforeReady.lockupTop)
        ).toBeLessThanOrEqual(1);
        expect(
            Math.abs(brandedIdle.lockupLeft - holdingBeforeReady.lockupLeft)
        ).toBeLessThanOrEqual(1);
        expect(
            Math.abs(brandedIdle.readyTextTop - preSdkFirstPaint.bootStatusTop)
        ).toBeLessThanOrEqual(1);

        await maybeCaptureShot(page, '02-branded-idle');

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
            const backdropA = document.getElementById(
                'waiting-container-backdrop'
            );

            return (
                document.body.classList.contains('waiting') &&
                !document.body.classList.contains('is-branded-idle') &&
                backdropA !== null &&
                backdropA.classList.contains('backdropActive') &&
                Number(getComputedStyle(backdropA).opacity) > 0.98
            );
        });

        const ambientState = await page.evaluate(() => {
            const cornerLockup = document.getElementById('corner-lockup');

            return {
                backdropA:
                    document.getElementById('waiting-container-backdrop')?.style
                        .backgroundImage ?? '',
                clockText:
                    document
                        .getElementById('waiting-clock')
                        ?.textContent.trim() ?? '',
                cornerDisplay:
                    cornerLockup !== null
                        ? getComputedStyle(cornerLockup).display
                        : '',
                description:
                    document
                        .getElementById('waiting-description')
                        ?.textContent.trim() ?? '',
                label:
                    document
                        .getElementById('waiting-label')
                        ?.textContent.trim() ?? ''
            };
        });

        expect(ambientState.cornerDisplay).not.toBe('none');
        expect(ambientState.clockText.length).toBeGreaterThan(0);
        expect(ambientState.label).toBe('Continue Watching');
        expect(ambientState.description).toBe('Blade Runner 2049');
        expect(ambientState.backdropA).toContain('resume-movie');
        await expectComputedVisible(page, '#corner-anchor');
        await expectComputedVisible(page, '#corner-lockup', '0.88');
        await expectComputedVisible(page, '#top-left-stack');
        await expectComputedVisible(page, '#status-chip');

        await maybeCaptureShot(page, '03-ambient-screensaver');

        server.rotateResumeItems();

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
            const backdropB = document.getElementById('waiting-backdrop-alt');

            return backdropB?.classList.contains('backdropActive') ?? false;
        });

        const crossfadeLayers = await page.evaluate(() => {
            const backdropA = document.getElementById(
                'waiting-container-backdrop'
            );
            const backdropB = document.getElementById('waiting-backdrop-alt');

            return {
                activeA:
                    backdropA?.classList.contains('backdropActive') ?? false,
                activeB:
                    backdropB?.classList.contains('backdropActive') ?? false,
                bgA: backdropA?.style.backgroundImage ?? '',
                bgB: backdropB?.style.backgroundImage ?? ''
            };
        });

        expect(crossfadeLayers.activeA).toBe(false);
        expect(crossfadeLayers.activeB).toBe(true);
        expect(crossfadeLayers.bgA).toContain('resume-movie');
        expect(crossfadeLayers.bgB).toContain('ambient-2');

        await page.evaluate((apiBaseUrl: string) => {
            window.__testCast?.setHoldPlaying(true);
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'PlayNow',
                maxBitrate: 80_000_000,
                options: {
                    items: [
                        {
                            Id: 'movie-stage4',
                            Name: 'Interstellar',
                            Type: 'Movie'
                        }
                    ]
                },
                receiverName: 'Living Room TV',
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await page.waitForFunction(() =>
            document.body.classList.contains('loading')
        );

        const resolvingStage = await page.evaluate(() => ({
            bodyHasLoading: document.body.classList.contains('loading'),
            hasPosterCard:
                document.getElementById('loading-poster-card') !== null,
            statusLabel:
                document
                    .getElementById('loading-status-label')
                    ?.textContent.trim() ?? ''
        }));

        expect(resolvingStage.bodyHasLoading).toBe(true);
        expect(resolvingStage.hasPosterCard).toBe(true);
        expect(resolvingStage.statusLabel).toBe('Loading movie…');

        await page.waitForFunction(() => {
            const posterImg = document.getElementById('loading-poster-img');
            const loadingOverlay = document.getElementById('loading-overlay');

            return (
                (window.__testCast?.getLoadCalls().length ?? 0) === 1 &&
                window.__testCast?.getPlayerState() === 'BUFFERING' &&
                posterImg instanceof HTMLImageElement &&
                posterImg.classList.contains('is-loaded') &&
                posterImg.complete &&
                posterImg.naturalWidth > 0 &&
                loadingOverlay !== null &&
                getComputedStyle(loadingOverlay).opacity === '1'
            );
        });

        const bufferingStage4 = await page.evaluate(() => {
            const loadingOverlay = document.getElementById('loading-overlay');
            const loadingCanvasBg = document.querySelector('.loadingCanvasBg');
            const loadingBackdrop = document.getElementById('loading-backdrop');
            const loadingPosterCard = document.getElementById(
                'loading-poster-card'
            );
            const loadingPosterSkeleton = document.getElementById(
                'loading-poster-skeleton'
            );
            const loadingPosterImg =
                document.getElementById('loading-poster-img');
            const cornerLockup = document.getElementById('corner-lockup');
            const loadingStyle =
                loadingOverlay !== null
                    ? getComputedStyle(loadingOverlay)
                    : null;

            return {
                backdropBg: loadingBackdrop?.style.backgroundImage ?? '',
                backdropTransitionDuration:
                    loadingBackdrop !== null
                        ? getComputedStyle(loadingBackdrop).transitionDuration
                        : '',
                badges: Array.from(
                    document.querySelectorAll(
                        '#loading-badges .loadingBadgePill'
                    )
                ).map((el) => el.textContent.trim()),
                bodyHasLoading: document.body.classList.contains('loading'),
                canvasBgImage:
                    loadingCanvasBg !== null
                        ? getComputedStyle(loadingCanvasBg).backgroundImage
                        : '',
                cornerLockupBg:
                    cornerLockup !== null
                        ? getComputedStyle(cornerLockup).backgroundImage
                        : '',
                loadingAnimationName: loadingStyle?.animationName ?? '',
                loadingTransform: loadingStyle?.transform ?? '',
                loadingTransitionDuration:
                    loadingStyle?.transitionDuration ?? '',
                loadingWillChange: loadingStyle?.willChange ?? '',
                posterCardHasPoster:
                    loadingPosterCard?.classList.contains('has-poster') ??
                    false,
                posterImgTransitionDuration:
                    loadingPosterImg !== null
                        ? getComputedStyle(loadingPosterImg).transitionDuration
                        : '',
                posterSkeletonTransitionDuration:
                    loadingPosterSkeleton !== null
                        ? getComputedStyle(loadingPosterSkeleton)
                              .transitionDuration
                        : '',
                posterSrc: loadingPosterImg?.getAttribute('src') ?? null,
                statusLabel:
                    document
                        .getElementById('loading-status-label')
                        ?.textContent.trim() ?? '',
                title:
                    document
                        .getElementById('loading-title')
                        ?.textContent.trim() ?? ''
            };
        });

        expect(bufferingStage4.bodyHasLoading).toBe(true);
        expect(bufferingStage4.backdropBg).toContain('movie-stage4');
        expect(bufferingStage4.posterCardHasPoster).toBe(true);
        expect(bufferingStage4.posterSrc).toContain('movie-stage4');
        expect(bufferingStage4.loadingAnimationName).toBe('none');
        expect(bufferingStage4.loadingTransform).toBe('none');
        expect(bufferingStage4.loadingTransitionDuration).toBe('0s');
        expect(bufferingStage4.loadingWillChange).toBe('auto');
        expect(bufferingStage4.canvasBgImage).toContain('linear-gradient(');
        expect(bufferingStage4.canvasBgImage).not.toContain('radial-gradient(');
        expect(bufferingStage4.backdropTransitionDuration).toBe('0s');
        expect(bufferingStage4.posterSkeletonTransitionDuration).toBe('0s');
        expect(bufferingStage4.posterImgTransitionDuration).toBe('0s');
        expect(bufferingStage4.cornerLockupBg).toContain('linear-gradient(');
        expect(bufferingStage4.cornerLockupBg).not.toContain(
            'radial-gradient('
        );
        expect(bufferingStage4.statusLabel).toBe('Loading movie…');
        expect(bufferingStage4.title).toBe('Interstellar');
        expect(bufferingStage4.badges).toContain('4K');
        expect(bufferingStage4.badges).toContain('HDR10');
        await expectComputedVisible(page, '#corner-anchor');
        await expectComputedVisible(page, '#corner-lockup');

        await maybeCaptureShot(page, '04-stage4-loading-movie');

        await page.evaluate(() => {
            window.__testCast?.emitPlaying();
        });

        const instantUnmount = await page.evaluate(() => {
            const loadingOverlay = document.getElementById('loading-overlay');
            const loadingBackdrop = document.getElementById('loading-backdrop');
            const loadingPosterCard = document.getElementById(
                'loading-poster-card'
            );
            const loadingPosterImg =
                document.getElementById('loading-poster-img');
            const loadingClearLogo =
                document.getElementById('loading-clearlogo');
            const cornerLockup = document.getElementById('corner-lockup');
            const loadingStyle =
                loadingOverlay !== null
                    ? getComputedStyle(loadingOverlay)
                    : null;

            let backdropBlurCount = 0;
            let blurCount = 0;
            let fixedHidden = 0;

            for (const el of document.querySelectorAll('*')) {
                if (el.getClientRects().length === 0) {
                    continue;
                }

                const cs = getComputedStyle(el);

                if (cs.filter.includes('blur')) {
                    blurCount += 1;
                }

                if (cs.backdropFilter.includes('blur')) {
                    backdropBlurCount += 1;
                }

                if (cs.position === 'fixed' && cs.visibility === 'hidden') {
                    fixedHidden += 1;
                }
            }

            return {
                backdropBlurCount,
                backdropCleared:
                    (loadingBackdrop?.style.backgroundImage ?? '') === '',
                backdropPending:
                    loadingBackdrop?.classList.contains('is-pending') ?? false,
                blurCount,
                bodyHasLoading: document.body.classList.contains('loading'),
                bodyHasPlayback: document.body.classList.contains('playback'),
                clearLogoHidden:
                    loadingClearLogo?.classList.contains('d-none') ?? false,
                clearLogoSrc: loadingClearLogo?.getAttribute('src') ?? null,
                cornerDisplay:
                    cornerLockup !== null
                        ? getComputedStyle(cornerLockup).display
                        : '',
                fixedHidden,
                isDissolving:
                    loadingOverlay?.classList.contains('is-dissolving') ??
                    false,
                loadingAnimationName: loadingStyle?.animationName ?? '',
                loadingDisplay: loadingStyle?.display ?? '',
                loadingOpacity: loadingStyle?.opacity ?? '',
                loadingTransform: loadingStyle?.transform ?? '',
                loadingWillChange: loadingStyle?.willChange ?? '',
                posterCardHasPoster:
                    loadingPosterCard?.classList.contains('has-poster') ??
                    false,
                posterLoaded:
                    loadingPosterImg?.classList.contains('is-loaded') ?? false,
                posterSrc: loadingPosterImg?.getAttribute('src') ?? null,
                runningAnims: document
                    .getAnimations()
                    .filter((anim) => anim.playState === 'running').length
            };
        });

        expect(instantUnmount.bodyHasLoading).toBe(false);
        expect(instantUnmount.bodyHasPlayback).toBe(true);
        expect(instantUnmount.isDissolving).toBe(false);
        expect(instantUnmount.loadingDisplay).toBe('none');
        expect(instantUnmount.loadingOpacity).toBe('0');
        expect(instantUnmount.loadingAnimationName).toBe('none');
        expect(instantUnmount.loadingTransform).toBe('none');
        expect(instantUnmount.loadingWillChange).toBe('auto');
        expect(instantUnmount.backdropCleared).toBe(true);
        expect(instantUnmount.backdropPending).toBe(true);
        expect(instantUnmount.posterCardHasPoster).toBe(false);
        expect(instantUnmount.posterLoaded).toBe(false);
        expect(instantUnmount.posterSrc).toBeNull();
        expect(instantUnmount.clearLogoHidden).toBe(true);
        expect(instantUnmount.clearLogoSrc).toBeNull();
        expect(instantUnmount.runningAnims).toBe(0);
        expect(instantUnmount.blurCount).toBe(0);
        expect(instantUnmount.backdropBlurCount).toBe(0);
        expect(instantUnmount.fixedHidden).toBe(0);
        expect(instantUnmount.cornerDisplay).toBe('none');
        await expectSteadyStatePlaybackGpuAudit(page);

        await page.evaluate((apiBaseUrl: string) => {
            window.__testCast?.setHoldPlaying(false);
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'Stop',
                options: {},
                receiverName: 'Living Room TV',
                serverAddress: apiBaseUrl
            });
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'DisplayContent',
                options: { ItemId: 'details-movie' },
                receiverName: 'Living Room TV',
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await page.waitForFunction(() => {
            const detailContent = document.querySelector('.detailContent');
            const activeBackdrop = document.querySelector(
                '.detailsBackdrop.backdropActive'
            );

            return (
                document.body.classList.contains('details') &&
                detailContent !== null &&
                getComputedStyle(detailContent).opacity === '1' &&
                activeBackdrop !== null &&
                Number(getComputedStyle(activeBackdrop).opacity) > 0.98
            );
        });

        const detailsView = await page.evaluate(() => ({
            criticRating:
                document
                    .getElementById('critic-rating-value')
                    ?.textContent.trim() ?? '',
            starRating:
                document
                    .getElementById('star-rating-value')
                    ?.textContent.trim() ?? '',
            tagline:
                document.getElementById('detail-tagline')?.textContent.trim() ??
                '',
            title:
                document.querySelector('.displayName')?.textContent.trim() ?? ''
        }));

        expect(detailsView.title).toBe('Interstellar');
        expect(detailsView.starRating).toBe('8.7');
        expect(detailsView.criticRating).toBe('94');
        expect(detailsView.tagline).toContain('Mankind was born on Earth');
        await expectComputedVisible(page, '#corner-anchor');
        await expectComputedVisible(page, '#corner-lockup');

        await maybeCaptureShot(page, '05-details-movie');

        await expectZeroBrowserErrors(diagnostics);
    } finally {
        await server.close();
    }
});

test('v4.4.0 pure <video> CAF runtime, live Cast application status transitions, and adaptive Shaka buffer profiles', async ({
    page
}) => {
    const server = await startTestServer({
        customPrefs: { loaderStyle: 'ring-nord' }
    });
    const diagnostics = await attachBrowserDiagnostics(page);

    try {
        await page.goto(server.receiverUrl, { waitUntil: 'networkidle' });

        const initialCaf = await page.evaluate(() => ({
            applicationStates: window.__testCast?.getApplicationStates() ?? [],
            castMediaPlayerCount:
                document.querySelectorAll('cast-media-player').length,
            startOptions: window.__testCast?.getStartOptionsInfo() ?? null
        }));

        expect(initialCaf.castMediaPlayerCount).toBe(0);
        expect(initialCaf.startOptions?.isVideoElement).toBe(true);
        expect(initialCaf.startOptions?.mediaElementId).toBe('video-player');
        expect(initialCaf.startOptions?.skipMplLoad).toBe(true);
        expect(initialCaf.startOptions?.useShakaForHls).toBe(true);
        expect(initialCaf.startOptions?.shakaStreaming).toStrictEqual({
            bufferBehind: 10,
            bufferingGoal: 20,
            rebufferingGoal: 2
        });
        expect(initialCaf.applicationStates).toContain(
            'Ready to cast • TinkerNorth'
        );

        await page.evaluate((apiBaseUrl: string) => {
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'Identify',
                options: {},
                receiverName: 'Living Room TV',
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await page.waitForFunction(
            () => document.body.dataset['loader'] === 'ring-nord'
        );

        await page.evaluate(() => {
            window.__testCast?.sendTinkerNorth({
                command: 'PreviewPreferences',
                options: { bufferProfile: 'fast' }
            });
        });

        const fastProfile = await page.evaluate(
            () =>
                window.__testCast?.getStartOptionsInfo().shakaStreaming ?? null
        );

        expect(fastProfile).toStrictEqual({
            bufferBehind: 6,
            bufferingGoal: 12,
            rebufferingGoal: 1
        });

        await page.evaluate(() => {
            window.__testCast?.sendTinkerNorth({
                command: 'PreviewPreferences',
                options: { bufferProfile: 'stable' }
            });
        });

        const stableProfile = await page.evaluate(
            () =>
                window.__testCast?.getStartOptionsInfo().shakaStreaming ?? null
        );

        expect(stableProfile).toStrictEqual({
            bufferBehind: 12,
            bufferingGoal: 24,
            rebufferingGoal: 3
        });

        await page.evaluate((apiBaseUrl: string) => {
            window.__testCast?.setHoldPlaying(true);
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'PlayNow',
                maxBitrate: 40_000_000,
                options: {
                    items: [
                        {
                            Id: 'movie-stage4',
                            Name: 'Interstellar',
                            Type: 'Movie'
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

        const loadingStatusAndShaka = await page.evaluate(() => ({
            applicationStates: window.__testCast?.getApplicationStates() ?? [],
            resolvedShaka:
                window.__testCast?.getLastResolvedShakaStreaming() ?? null
        }));

        expect(loadingStatusAndShaka.applicationStates).toContain(
            'Loading: Interstellar'
        );
        expect(loadingStatusAndShaka.resolvedShaka).toStrictEqual({
            bufferBehind: 4,
            bufferingGoal: 10,
            rebufferingGoal: 3
        });

        await page.evaluate(() => {
            window.__testCast?.emitPlaying();
        });

        await page.waitForFunction(() =>
            (window.__testCast?.getApplicationStates() ?? []).includes(
                'Playing: Interstellar'
            )
        );

        await page.evaluate(() => {
            window.__testCast?.emitPause();
        });

        await page.waitForFunction(() =>
            (window.__testCast?.getApplicationStates() ?? []).includes(
                'Paused: Interstellar'
            )
        );

        await page.evaluate((apiBaseUrl: string) => {
            window.__testCast?.setHoldPlaying(false);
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
                (window.__testCast?.getLoadCalls().length ?? 0) === 2 &&
                document.body.classList.contains('music')
        );

        await page.evaluate(() => {
            window.__testCast?.emitPause();
        });

        const finalStatuses = await page.evaluate(
            () => window.__testCast?.getApplicationStates() ?? []
        );

        expect(finalStatuses).toContain('Ready to cast • TinkerNorth');
        expect(finalStatuses).toContain('Loading: Interstellar');
        expect(finalStatuses).toContain('Playing: Interstellar');
        expect(finalStatuses).toContain('Paused: Interstellar');
        expect(finalStatuses).toContain('Listening: Starlight Overture');
        expect(finalStatuses).toContain('Paused: Starlight Overture');

        await expectZeroBrowserErrors(diagnostics);
    } finally {
        await server.close();
    }
});
