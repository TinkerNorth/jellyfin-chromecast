import { expect, test } from '@playwright/test';
import {
    attachBrowserDiagnostics,
    expectSteadyStatePlaybackGpuAudit,
    expectZeroBrowserErrors,
    extractVideoResolutionBounds,
    isRecord,
    readRecordArray,
    waitForAnimationFrames
} from './helpers';
import { startTestServer } from './testServer';

test('v4.5.5 native <video id="video-player"> first-frame reveal instantaneously unmounts Stage 4 while CAF stays IDLE, releases textures immediately, and deduplicates delayed CAF PLAYING', async ({
    page
}) => {
    const server = await startTestServer();
    const diagnostics = await attachBrowserDiagnostics(page);

    try {
        await page.clock.install();
        await page.goto(server.receiverUrl, { waitUntil: 'networkidle' });

        await page.evaluate((apiBaseUrl: string) => {
            window.__testCast?.setHoldIdleOnLoad(true);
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

        await page.waitForFunction(() => {
            const loadingOverlay = document.getElementById('loading-overlay');

            return (
                (window.__testCast?.getLoadCalls().length ?? 0) === 1 &&
                window.__testCast?.getPlayerState() === 'IDLE' &&
                document.body.classList.contains('loading') &&
                loadingOverlay !== null &&
                getComputedStyle(loadingOverlay).opacity === '1'
            );
        });

        const preRevealLoading = await page.evaluate(() => {
            const loadingOverlay = document.getElementById('loading-overlay');
            const loadingBackdrop = document.getElementById('loading-backdrop');
            const cs =
                loadingOverlay !== null
                    ? getComputedStyle(loadingOverlay)
                    : null;

            return {
                animationName: cs?.animationName ?? '',
                backdropBg: loadingBackdrop?.style.backgroundImage ?? '',
                isDissolving:
                    loadingOverlay?.classList.contains('is-dissolving') ??
                    false,
                transform: cs?.transform ?? '',
                willChange: cs?.willChange ?? ''
            };
        });

        expect(preRevealLoading.animationName).toBe('none');
        expect(preRevealLoading.backdropBg).toContain('movie-stage4');
        expect(preRevealLoading.isDissolving).toBe(false);
        expect(preRevealLoading.transform).toBe('none');
        expect(preRevealLoading.willChange).toBe('auto');

        expect(
            server.requests.filter(
                (r) => r.method === 'POST' && r.url === '/api/Sessions/Playing'
            )
        ).toHaveLength(0);
        expect(
            server.requests.filter(
                (r) =>
                    r.method === 'POST' &&
                    r.url === '/api/Sessions/Playing/Progress'
            )
        ).toHaveLength(0);

        const reveal = await page.evaluate(() => {
            const video = document.getElementById('video-player');
            const loadingOverlay = document.getElementById('loading-overlay');
            const loadingBackdrop = document.getElementById('loading-backdrop');
            const loadingPosterImg =
                document.getElementById('loading-poster-img');
            const loadingClearLogo =
                document.getElementById('loading-clearlogo');

            if (
                !(video instanceof HTMLVideoElement) ||
                loadingOverlay === null ||
                loadingBackdrop === null ||
                loadingPosterImg === null ||
                loadingClearLogo === null
            ) {
                throw new Error('Missing video or loading overlay elements');
            }

            let rvfcCalls = 0;

            Object.defineProperty(video, 'requestVideoFrameCallback', {
                configurable: true,
                value: (): number => {
                    rvfcCalls += 1;

                    return rvfcCalls;
                }
            });
            Object.defineProperty(video, 'readyState', {
                configurable: true,
                value: 3
            });
            Object.defineProperty(video, 'paused', {
                configurable: true,
                value: false
            });
            Object.defineProperty(video, 'ended', {
                configurable: true,
                value: false
            });
            Object.defineProperty(video, 'videoWidth', {
                configurable: true,
                value: 1920
            });
            Object.defineProperty(video, 'currentTime', {
                configurable: true,
                value: 0.04,
                writable: true
            });

            const dispatchedAt = performance.now();

            video.dispatchEvent(new Event('playing'));

            const unmountedAt = performance.now();
            const cs = getComputedStyle(loadingOverlay);

            let backdropBlurCount = 0;
            let blurCount = 0;

            for (const el of document.querySelectorAll('*')) {
                if (el.getClientRects().length === 0) {
                    continue;
                }

                const elStyle = getComputedStyle(el);

                if (elStyle.filter.includes('blur')) {
                    blurCount += 1;
                }

                if (elStyle.backdropFilter.includes('blur')) {
                    backdropBlurCount += 1;
                }
            }

            return {
                animationName: cs.animationName,
                backdropBg: loadingBackdrop.style.backgroundImage,
                backdropBlurCount,
                backdropPending:
                    loadingBackdrop.classList.contains('is-pending'),
                blurCount,
                bodyHasLoading: document.body.classList.contains('loading'),
                bodyHasPlayback: document.body.classList.contains('playback'),
                cafPlayerState: window.__testCast?.getPlayerState() ?? '',
                clearLogoHidden: loadingClearLogo.classList.contains('d-none'),
                clearLogoSrc: loadingClearLogo.getAttribute('src'),
                contain: cs.contain,
                display: cs.display,
                elapsedMs: unmountedAt - dispatchedAt,
                isDissolving:
                    loadingOverlay.classList.contains('is-dissolving'),
                posterLoaded: loadingPosterImg.classList.contains('is-loaded'),
                posterSrc: loadingPosterImg.getAttribute('src'),
                runningAnims: document
                    .getAnimations()
                    .filter((anim) => anim.playState === 'running').length,
                rvfcCalls,
                transform: cs.transform,
                willChange: cs.willChange
            };
        });

        expect(reveal.bodyHasLoading).toBe(false);
        expect(reveal.bodyHasPlayback).toBe(true);
        expect(reveal.isDissolving).toBe(false);
        expect(reveal.cafPlayerState).toBe('IDLE');
        expect(reveal.display).toBe('none');
        expect(reveal.animationName).toBe('none');
        expect(reveal.willChange).toBe('auto');
        expect(reveal.transform).toBe('none');
        expect(reveal.backdropBg).toBe('');
        expect(reveal.backdropPending).toBe(true);
        expect(reveal.posterLoaded).toBe(false);
        expect(reveal.posterSrc).toBeNull();
        expect(reveal.clearLogoHidden).toBe(true);
        expect(reveal.clearLogoSrc).toBeNull();
        expect(reveal.rvfcCalls).toBe(0);
        expect(reveal.contain).toBe('content');
        expect(reveal.runningAnims).toBe(0);
        expect(reveal.blurCount).toBe(0);
        expect(reveal.backdropBlurCount).toBe(0);
        expect(reveal.elapsedMs).toBeLessThan(250);

        await expect
            .poll(
                () =>
                    server.requests.filter(
                        (r) =>
                            r.method === 'POST' &&
                            r.url === '/api/Sessions/Playing'
                    ).length
            )
            .toBe(1);

        const startReport = server.requests.find(
            (r) => r.method === 'POST' && r.url === '/api/Sessions/Playing'
        );
        const startBody = isRecord(startReport?.body) ? startReport.body : null;

        expect(startBody?.['ItemId']).toBe('movie-stage4');
        expect(startBody?.['PositionTicks']).toBe(400_000);
        expect(
            server.requests.filter(
                (r) =>
                    r.method === 'POST' &&
                    r.url === '/api/Sessions/Playing/Progress'
            )
        ).toHaveLength(0);

        await page.clock.fastForward(500);

        await page.evaluate(() => {
            window.__testCast?.emitPlaying();
            window.__testCast?.emitTimeUpdate(0.5);
        });
        await page.clock.runFor(100);

        expect(
            await page.evaluate(() => window.__testCast?.getPlayerState() ?? '')
        ).toBe('PLAYING');
        expect(
            server.requests.filter(
                (r) => r.method === 'POST' && r.url === '/api/Sessions/Playing'
            )
        ).toHaveLength(1);
        expect(
            server.requests.filter(
                (r) =>
                    r.method === 'POST' &&
                    r.url === '/api/Sessions/Playing/Progress'
            )
        ).toHaveLength(0);

        await expectSteadyStatePlaybackGpuAudit(page);
        await expectZeroBrowserErrors(diagnostics);
    } finally {
        await server.close();
    }
});

test('v4.5.3 parallel cold-start overlaps DisplayPreferences with getItem and BitrateTest, then applies freshly loaded disableHevc and bitrate overrides to PlaybackInfo', async ({
    page
}) => {
    const server = await startTestServer({ holdDisplayPreferences: true });
    const diagnostics = await attachBrowserDiagnostics(page);

    try {
        await page.addInitScript(() => {
            window.__deviceCapsOverride = { is_hdr_supported: true };
            window.__enableHevcCapability = true;
        });

        await page.goto(server.receiverUrl, { waitUntil: 'networkidle' });

        const bitrateResponsePromise = page.waitForResponse(
            (res) =>
                res.request().method() === 'GET' &&
                res.url().includes('/api/Playback/BitrateTest?') &&
                res.status() === 200
        );
        const itemResponsePromise = page.waitForResponse(
            (res) =>
                res.request().method() === 'GET' &&
                res.url().endsWith('/api/Items/movie-stage4') &&
                res.status() === 200
        );

        await page.evaluate((apiBaseUrl: string) => {
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'PlayNow',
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

        await expect
            .poll(() => ({
                bitrateTestArrived: server.requests.some(
                    (r) =>
                        r.method === 'GET' &&
                        r.url.startsWith('/api/Playback/BitrateTest?')
                ),
                displayPrefsArrived: server.requests.some(
                    (r) =>
                        r.method === 'GET' &&
                        r.url.startsWith(
                            '/api/DisplayPreferences/usersettings?'
                        )
                ),
                getItemArrived: server.requests.some(
                    (r) =>
                        r.method === 'GET' &&
                        r.url === '/api/Items/movie-stage4'
                )
            }))
            .toStrictEqual({
                bitrateTestArrived: true,
                displayPrefsArrived: true,
                getItemArrived: true
            });

        await Promise.all([bitrateResponsePromise, itemResponsePromise]);
        await waitForAnimationFrames(page, 3);

        expect(
            server.requests.filter((r) => r.url.includes('/PlaybackInfo'))
        ).toHaveLength(0);

        server.releaseDisplayPreferences({
            disableHevc: 'true',
            maxBitrateCap: '12000000'
        });

        await page.waitForFunction(
            () =>
                (window.__testCast?.getLoadCalls().length ?? 0) === 1 &&
                document.body.classList.contains('playback')
        );

        const firstPlaybackReq = server.requests.find(
            (r) =>
                r.method === 'POST' &&
                r.url === '/api/Items/movie-stage4/PlaybackInfo'
        );
        const firstBody = isRecord(firstPlaybackReq?.body)
            ? firstPlaybackReq.body
            : null;
        const firstProfile =
            firstBody !== null && isRecord(firstBody['DeviceProfile'])
                ? firstBody['DeviceProfile']
                : null;
        const firstCodecProfiles =
            firstProfile !== null
                ? readRecordArray(firstProfile, 'CodecProfiles')
                : [];
        const firstDirectPlayProfiles =
            firstProfile !== null
                ? readRecordArray(firstProfile, 'DirectPlayProfiles')
                : [];
        const firstTranscodingProfiles =
            firstProfile !== null
                ? readRecordArray(firstProfile, 'TranscodingProfiles')
                : [];

        expect(firstBody?.['MaxStreamingBitrate']).toBe(12_000_000);
        expect(
            firstCodecProfiles.some(
                (cp) => cp['Type'] === 'Video' && cp['Codec'] === 'hevc'
            )
        ).toBe(false);
        expect(
            firstCodecProfiles.some(
                (cp) => cp['Type'] === 'Video' && cp['Codec'] === 'h264'
            )
        ).toBe(true);
        expect(
            firstDirectPlayProfiles.some(
                (dp) =>
                    dp['Type'] === 'Video' &&
                    typeof dp['VideoCodec'] === 'string' &&
                    dp['VideoCodec'].includes('hevc')
            )
        ).toBe(false);
        expect(
            firstTranscodingProfiles.some(
                (tp) =>
                    tp['Type'] === 'Video' &&
                    typeof tp['VideoCodec'] === 'string' &&
                    tp['VideoCodec'].includes('hevc')
            )
        ).toBe(false);

        await page.evaluate((apiBaseUrl: string) => {
            window.__testCast?.sendTinkerNorth({
                command: 'PreviewPreferences',
                options: { disableHevc: false, maxBitrateCap: null }
            });
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'PlayNow',
                options: {
                    items: [{ Id: 'movie-b', Name: 'Movie B', Type: 'Movie' }]
                },
                receiverName: 'Living Room TV',
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await page.waitForFunction(
            () => (window.__testCast?.getLoadCalls().length ?? 0) === 2
        );

        const secondPlaybackReq = server.requests.find(
            (r) =>
                r.method === 'POST' &&
                r.url === '/api/Items/movie-b/PlaybackInfo'
        );
        const secondBody = isRecord(secondPlaybackReq?.body)
            ? secondPlaybackReq.body
            : null;
        const secondProfile =
            secondBody !== null && isRecord(secondBody['DeviceProfile'])
                ? secondBody['DeviceProfile']
                : null;
        const secondCodecProfiles =
            secondProfile !== null
                ? readRecordArray(secondProfile, 'CodecProfiles')
                : [];

        expect(
            secondCodecProfiles.some(
                (cp) => cp['Type'] === 'Video' && cp['Codec'] === 'hevc'
            )
        ).toBe(true);
        expect(secondBody?.['MaxStreamingBitrate']).toBeGreaterThan(12_000_000);

        await expectZeroBrowserErrors(diagnostics);
    } finally {
        await server.close();
    }
});

test('v4.5.3 hot-switch teardown barrier suppresses outgoing native video events until emptied and pause-to-resume accelerates while CAF is still PAUSED', async ({
    page
}) => {
    const server = await startTestServer();
    const diagnostics = await attachBrowserDiagnostics(page);

    try {
        await page.goto(server.receiverUrl, { waitUntil: 'networkidle' });

        // Start Movie A actively playing (CAF PLAYING + <video> populated at 600 s)
        await page.evaluate((apiBaseUrl: string) => {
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
            () =>
                (window.__testCast?.getLoadCalls().length ?? 0) === 1 &&
                document.body.classList.contains('playback')
        );

        await expect
            .poll(
                () =>
                    server.requests.filter(
                        (r) =>
                            r.method === 'POST' &&
                            r.url === '/api/Sessions/Playing'
                    ).length
            )
            .toBe(1);

        // Hot-switch from active playing Movie A (readyState: 4, paused: false, currentTime: 600) to Movie B with CAF holding IDLE
        await page.evaluate((apiBaseUrl: string) => {
            const video = document.getElementById('video-player');

            if (!(video instanceof HTMLVideoElement)) {
                throw new Error('Missing #video-player');
            }

            Object.defineProperty(video, 'readyState', {
                configurable: true,
                value: 4,
                writable: true
            });
            Object.defineProperty(video, 'paused', {
                configurable: true,
                value: false,
                writable: true
            });
            Object.defineProperty(video, 'ended', {
                configurable: true,
                value: false,
                writable: true
            });
            Object.defineProperty(video, 'videoWidth', {
                configurable: true,
                value: 1920,
                writable: true
            });
            Object.defineProperty(video, 'currentTime', {
                configurable: true,
                value: 600,
                writable: true
            });

            window.__testCast?.setHoldIdleOnLoad(true);
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'PlayNow',
                maxBitrate: 40_000_000,
                options: {
                    items: [{ Id: 'movie-b', Name: 'Movie B', Type: 'Movie' }]
                },
                receiverName: 'Living Room TV',
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await page.waitForFunction(
            () =>
                (window.__testCast?.getLoadCalls().length ?? 0) === 2 &&
                document.body.classList.contains('loading')
        );

        // Dispatch stale Movie A native events BEFORE emptied/loadstart -> MUST remain blocked in loading!
        await page.evaluate(() => {
            const video = document.getElementById('video-player');

            if (!(video instanceof HTMLVideoElement)) {
                throw new Error('Missing #video-player');
            }

            video.dispatchEvent(new Event('timeupdate'));
            video.dispatchEvent(new Event('loadeddata'));
            video.dispatchEvent(new Event('playing'));
        });
        await waitForAnimationFrames(page, 3);

        expect(
            await page.evaluate(() => ({
                bodyHasLoading: document.body.classList.contains('loading'),
                bodyHasPlayback: document.body.classList.contains('playback')
            }))
        ).toStrictEqual({
            bodyHasLoading: true,
            bodyHasPlayback: false
        });
        expect(
            server.requests.filter(
                (r) =>
                    r.method === 'POST' &&
                    r.url === '/api/Sessions/Playing' &&
                    isRecord(r.body) &&
                    r.body['ItemId'] === 'movie-b'
            )
        ).toHaveLength(0);

        // Now Movie A detaches (emptied) and Movie B decodes Frame #1 (currentTime: 0.05) -> Stage 4 reveals cleanly!
        await page.evaluate(() => {
            const video = document.getElementById('video-player');

            if (!(video instanceof HTMLVideoElement)) {
                throw new Error('Missing #video-player');
            }

            video.dispatchEvent(new Event('emptied'));
            video.currentTime = 0.05;
            video.dispatchEvent(new Event('playing'));
        });

        await page.waitForFunction(() =>
            document.body.classList.contains('playback')
        );

        await expect
            .poll(
                () =>
                    server.requests.filter(
                        (r) =>
                            r.method === 'POST' &&
                            r.url === '/api/Sessions/Playing' &&
                            isRecord(r.body) &&
                            r.body['ItemId'] === 'movie-b'
                    ).length
            )
            .toBe(1);

        const movieBStart = server.requests.find(
            (r) =>
                r.method === 'POST' &&
                r.url === '/api/Sessions/Playing' &&
                isRecord(r.body) &&
                r.body['ItemId'] === 'movie-b'
        );
        const movieBBody = isRecord(movieBStart?.body)
            ? movieBStart.body
            : null;

        expect(movieBBody?.['PositionTicks']).toBe(500_000);

        // Pause playback (CAF PAUSED + video.paused = true), then resume via native playing while CAF is STILL PAUSED (listener FIFO order!)
        await page.evaluate(() => {
            const video = document.getElementById('video-player');

            if (!(video instanceof HTMLVideoElement)) {
                throw new Error('Missing #video-player');
            }

            Object.defineProperty(video, 'paused', {
                configurable: true,
                value: true,
                writable: true
            });
            window.__testCast?.emitPause();
        });

        await page.waitForFunction(
            () =>
                window.__testCast?.getPlayerState() === 'PAUSED' &&
                document
                    .getElementById('pause-hud')
                    ?.classList.contains('d-none') === false
        );

        await page.evaluate(() => {
            const video = document.getElementById('video-player');

            if (!(video instanceof HTMLVideoElement)) {
                throw new Error('Missing #video-player');
            }

            Object.defineProperty(video, 'paused', {
                configurable: true,
                value: false,
                writable: true
            });
            video.currentTime = 12.5;
            video.dispatchEvent(new Event('playing'));
        });

        // Pause HUD clears immediately via native resume acceleration even while CAF still reports PAUSED
        await page.waitForFunction(
            () =>
                window.__testCast?.getPlayerState() === 'PAUSED' &&
                document
                    .getElementById('pause-hud')
                    ?.classList.contains('d-none') === true
        );

        await expectZeroBrowserErrors(diagnostics);
    } finally {
        await server.close();
    }
});

test('Chromecast Ultra playback reveal & compositor: ignores premature BUFFERING(false), promotes via native timeupdate/canplay without requestVideoFrameCallback, gates #subtitle-canvas display, omits QueueItem.itemId, and suppresses immediate post-start Progress spam', async ({
    page
}) => {
    const server = await startTestServer();
    const diagnostics = await attachBrowserDiagnostics(page);

    try {
        await page.clock.install();
        await page.goto(server.receiverUrl, { waitUntil: 'networkidle' });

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
                        },
                        {
                            Id: 'ep-1',
                            Name: 'Pilot Episode',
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
                (window.__testCast?.getLoadCalls().length ?? 0) === 1 &&
                window.__testCast?.getPlayerState() === 'BUFFERING' &&
                document.body.classList.contains('loading') &&
                loadingOverlay !== null &&
                getComputedStyle(loadingOverlay).opacity === '1'
            );
        });

        // Simulate Chrome 90 CastOS (<video> without requestVideoFrameCallback) stalled at readyState=1, paused=true
        await page.evaluate(() => {
            const video = document.getElementById('video-player');

            if (!(video instanceof HTMLVideoElement)) {
                throw new Error('Missing #video-player');
            }

            Object.defineProperty(video, 'requestVideoFrameCallback', {
                configurable: true,
                value: undefined
            });
            Object.defineProperty(video, 'readyState', {
                configurable: true,
                value: 1,
                writable: true
            });
            Object.defineProperty(video, 'paused', {
                configurable: true,
                value: true,
                writable: true
            });
            Object.defineProperty(video, 'ended', {
                configurable: true,
                value: false,
                writable: true
            });
            Object.defineProperty(video, 'currentTime', {
                configurable: true,
                value: 0,
                writable: true
            });

            // Premature CAF BUFFERING(false) while readyState=1 and paused=true MUST be ignored
            window.__testCast?.emitBufferingEnded();
        });

        await page.clock.runFor(100);

        const afterPrematureBuffering = await page.evaluate(() => {
            const loadingOverlay = document.getElementById('loading-overlay');
            const cs =
                loadingOverlay !== null
                    ? getComputedStyle(loadingOverlay)
                    : null;

            return {
                animationName: cs?.animationName ?? '',
                bodyHasLoading: document.body.classList.contains('loading'),
                bodyHasPlayback: document.body.classList.contains('playback'),
                isDissolving:
                    loadingOverlay?.classList.contains('is-dissolving') ??
                    false,
                opacity: cs?.opacity ?? '',
                transform: cs?.transform ?? '',
                willChange: cs?.willChange ?? ''
            };
        });

        expect(afterPrematureBuffering.bodyHasLoading).toBe(true);
        expect(afterPrematureBuffering.bodyHasPlayback).toBe(false);
        expect(afterPrematureBuffering.isDissolving).toBe(false);
        expect(afterPrematureBuffering.opacity).toBe('1');
        expect(afterPrematureBuffering.animationName).toBe('none');
        expect(afterPrematureBuffering.transform).toBe('none');
        expect(afterPrematureBuffering.willChange).toBe('auto');
        expect(
            server.requests.filter(
                (r) => r.method === 'POST' && r.url === '/api/Sessions/Playing'
            )
        ).toHaveLength(0);

        // Guard boundary checks: readyState=1 + paused=false AND readyState=4 + paused=true must also stay blocked
        await page.evaluate(() => {
            const video = document.getElementById('video-player');

            if (!(video instanceof HTMLVideoElement)) {
                throw new Error('Missing #video-player');
            }

            Object.defineProperty(video, 'readyState', {
                configurable: true,
                value: 1,
                writable: true
            });
            Object.defineProperty(video, 'paused', {
                configurable: true,
                value: false,
                writable: true
            });
            window.__testCast?.emitBufferingEnded();
            video.dispatchEvent(new Event('timeupdate'));

            Object.defineProperty(video, 'readyState', {
                configurable: true,
                value: 4,
                writable: true
            });
            Object.defineProperty(video, 'paused', {
                configurable: true,
                value: true,
                writable: true
            });
            window.__testCast?.emitBufferingEnded();
            video.dispatchEvent(new Event('canplay'));
        });

        await page.clock.runFor(80);

        expect(
            await page.evaluate(() => ({
                bodyHasLoading: document.body.classList.contains('loading'),
                bodyHasPlayback: document.body.classList.contains('playback')
            }))
        ).toStrictEqual({
            bodyHasLoading: true,
            bodyHasPlayback: false
        });
        expect(
            server.requests.filter(
                (r) => r.method === 'POST' && r.url === '/api/Sessions/Playing'
            )
        ).toHaveLength(0);

        // Native timeupdate once readyState >= 2 and paused === false immediately unmounts Stage 4 (display: none, zero dissolve timer, immediate texture release)
        const timeupdateUnmount = await page.evaluate(() => {
            const video = document.getElementById('video-player');
            const loadingOverlay = document.getElementById('loading-overlay');
            const loadingBackdrop = document.getElementById('loading-backdrop');
            const loadingPosterImg =
                document.getElementById('loading-poster-img');
            const loadingClearLogo =
                document.getElementById('loading-clearlogo');

            if (
                !(video instanceof HTMLVideoElement) ||
                loadingOverlay === null ||
                loadingBackdrop === null ||
                loadingPosterImg === null ||
                loadingClearLogo === null
            ) {
                throw new Error('Missing video or loading overlay elements');
            }

            Object.defineProperty(video, 'readyState', {
                configurable: true,
                value: 2,
                writable: true
            });
            Object.defineProperty(video, 'paused', {
                configurable: true,
                value: false,
                writable: true
            });
            video.currentTime = 0.08;

            const dispatchedAt = performance.now();

            video.dispatchEvent(new Event('timeupdate'));

            const unmountedAt = performance.now();
            const cs = getComputedStyle(loadingOverlay);

            let backdropBlurCount = 0;
            let blurCount = 0;

            for (const el of document.querySelectorAll('*')) {
                if (el.getClientRects().length === 0) {
                    continue;
                }

                const elStyle = getComputedStyle(el);

                if (elStyle.filter.includes('blur')) {
                    blurCount += 1;
                }

                if (elStyle.backdropFilter.includes('blur')) {
                    backdropBlurCount += 1;
                }
            }

            return {
                animationName: cs.animationName,
                backdropBg: loadingBackdrop.style.backgroundImage,
                backdropBlurCount,
                backdropPending:
                    loadingBackdrop.classList.contains('is-pending'),
                blurCount,
                bodyHasLoading: document.body.classList.contains('loading'),
                bodyHasPlayback: document.body.classList.contains('playback'),
                clearLogoHidden: loadingClearLogo.classList.contains('d-none'),
                clearLogoSrc: loadingClearLogo.getAttribute('src'),
                display: cs.display,
                elapsedMs: unmountedAt - dispatchedAt,
                hasRvfc:
                    typeof Reflect.get(video, 'requestVideoFrameCallback') ===
                    'function',
                isDissolving:
                    loadingOverlay.classList.contains('is-dissolving'),
                posterLoaded: loadingPosterImg.classList.contains('is-loaded'),
                posterSrc: loadingPosterImg.getAttribute('src'),
                runningAnims: document
                    .getAnimations()
                    .filter((anim) => anim.playState === 'running').length,
                transform: cs.transform,
                willChange: cs.willChange
            };
        });

        expect(timeupdateUnmount.hasRvfc).toBe(false);
        expect(timeupdateUnmount.bodyHasLoading).toBe(false);
        expect(timeupdateUnmount.bodyHasPlayback).toBe(true);
        expect(timeupdateUnmount.isDissolving).toBe(false);
        expect(timeupdateUnmount.display).toBe('none');
        expect(timeupdateUnmount.animationName).toBe('none');
        expect(timeupdateUnmount.willChange).toBe('auto');
        expect(timeupdateUnmount.transform).toBe('none');
        expect(timeupdateUnmount.backdropBg).toBe('');
        expect(timeupdateUnmount.backdropPending).toBe(true);
        expect(timeupdateUnmount.posterLoaded).toBe(false);
        expect(timeupdateUnmount.posterSrc).toBeNull();
        expect(timeupdateUnmount.clearLogoHidden).toBe(true);
        expect(timeupdateUnmount.clearLogoSrc).toBeNull();
        expect(timeupdateUnmount.runningAnims).toBe(0);
        expect(timeupdateUnmount.blurCount).toBe(0);
        expect(timeupdateUnmount.backdropBlurCount).toBe(0);
        expect(timeupdateUnmount.elapsedMs).toBeLessThan(250);

        await expect
            .poll(
                () =>
                    server.requests.filter(
                        (r) =>
                            r.method === 'POST' &&
                            r.url === '/api/Sessions/Playing'
                    ).length
            )
            .toBe(1);

        const movieStartReq = server.requests.find(
            (r) => r.method === 'POST' && r.url === '/api/Sessions/Playing'
        );
        const movieStartBody = isRecord(movieStartReq?.body)
            ? movieStartReq.body
            : null;

        expect(movieStartBody?.['ItemId']).toBe('movie-stage4');
        expect(movieStartBody?.['PositionTicks']).toBe(800_000);

        // Immediate post-start TIME_UPDATE ticks (< 5 s after ReportStart) must NOT spam POST /Sessions/Playing/Progress
        await page.evaluate(() => {
            window.__testCast?.emitTimeUpdate(0.5);
        });
        await page.clock.runFor(80);
        await page.evaluate(() => {
            window.__testCast?.emitTimeUpdate(1.25);
        });
        await page.clock.runFor(80);
        await page.evaluate(() => {
            window.__testCast?.emitTimeUpdate(2.0);
        });
        await page.clock.runFor(100);

        expect(
            server.requests.filter(
                (r) => r.method === 'POST' && r.url === '/api/Sessions/Playing'
            )
        ).toHaveLength(1);
        expect(
            server.requests.filter(
                (r) =>
                    r.method === 'POST' &&
                    r.url === '/api/Sessions/Playing/Progress'
            )
        ).toHaveLength(0);

        // During normal video playback without client subtitles, #subtitle-canvas MUST be display: none
        const noSubCanvasState = await page.evaluate(() => {
            const canvas = document.getElementById('subtitle-canvas');

            return {
                bodyHasPlayback: document.body.classList.contains('playback'),
                canvasDisplay:
                    canvas !== null ? getComputedStyle(canvas).display : '',
                hasClientSubtitle: document.body.classList.contains(
                    'has-client-subtitle'
                )
            };
        });

        expect(noSubCanvasState).toStrictEqual({
            bodyHasPlayback: true,
            canvasDisplay: 'none',
            hasClientSubtitle: false
        });
        await expectSteadyStatePlaybackGpuAudit(page);

        // Mid-playback rebuffer: BUFFERING(false) resumes immediately when readyState=4 and paused=false
        await page.evaluate(() => {
            const video = document.getElementById('video-player');

            if (!(video instanceof HTMLVideoElement)) {
                throw new Error('Missing #video-player');
            }

            Object.defineProperty(video, 'readyState', {
                configurable: true,
                value: 4,
                writable: true
            });
            Object.defineProperty(video, 'paused', {
                configurable: true,
                value: false,
                writable: true
            });
            window.__testCast?.emitBuffering();
        });

        await page.waitForFunction(
            () =>
                document
                    .getElementById('rebuffer-scrim')
                    ?.classList.contains('d-none') === false
        );

        await page.evaluate(() => {
            window.__testCast?.emitBufferingEnded();
        });

        await page.waitForFunction(() => {
            const scrim = document.getElementById('rebuffer-scrim');

            return (
                scrim !== null &&
                scrim.classList.contains('d-none') &&
                getComputedStyle(scrim).display === 'none'
            );
        });

        // Switch to external WebVTT item (movie-vtt-hdr) and promote via native canplay without requestVideoFrameCallback
        await page.evaluate((apiBaseUrl: string) => {
            const video = document.getElementById('video-player');

            if (!(video instanceof HTMLVideoElement)) {
                throw new Error('Missing #video-player');
            }

            Object.defineProperty(video, 'readyState', {
                configurable: true,
                value: 0,
                writable: true
            });
            Object.defineProperty(video, 'paused', {
                configurable: true,
                value: true,
                writable: true
            });
            video.currentTime = 0;
            window.__testCast?.setHoldPlaying(true);
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'PlayNow',
                maxBitrate: 40_000_000,
                options: {
                    items: [
                        {
                            Id: 'movie-vtt-hdr',
                            Name: 'HDR Multi-Sub Feature',
                            Type: 'Movie'
                        },
                        {
                            Id: 'movie-b',
                            Name: 'Movie B',
                            Type: 'Movie'
                        }
                    ]
                },
                receiverName: 'Living Room TV',
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await page.waitForFunction(
            () =>
                (window.__testCast?.getLoadCalls().length ?? 0) === 2 &&
                document.body.classList.contains('loading')
        );

        const canplayUnmount = await page.evaluate(() => {
            const video = document.getElementById('video-player');
            const loadingOverlay = document.getElementById('loading-overlay');
            const loadingBackdrop = document.getElementById('loading-backdrop');

            if (
                !(video instanceof HTMLVideoElement) ||
                loadingOverlay === null ||
                loadingBackdrop === null
            ) {
                throw new Error('Missing #video-player or Stage 4 elements');
            }

            Object.defineProperty(video, 'readyState', {
                configurable: true,
                value: 3,
                writable: true
            });
            Object.defineProperty(video, 'paused', {
                configurable: true,
                value: false,
                writable: true
            });
            video.currentTime = 0.06;
            video.dispatchEvent(new Event('canplay'));

            const cs = getComputedStyle(loadingOverlay);

            return {
                animationName: cs.animationName,
                backdropBg: loadingBackdrop.style.backgroundImage,
                bodyHasPlayback: document.body.classList.contains('playback'),
                display: cs.display,
                isDissolving: loadingOverlay.classList.contains('is-dissolving')
            };
        });

        expect(canplayUnmount).toStrictEqual({
            animationName: 'none',
            backdropBg: '',
            bodyHasPlayback: true,
            display: 'none',
            isDissolving: false
        });

        // External WebVTT client subtitle activates body.has-client-subtitle and display: block on #subtitle-canvas
        const vttCanvasState = await page.evaluate(() => {
            const canvas = document.getElementById('subtitle-canvas');

            return {
                bodyHasPlayback: document.body.classList.contains('playback'),
                canvasDisplay:
                    canvas !== null ? getComputedStyle(canvas).display : '',
                hasClientSubtitle: document.body.classList.contains(
                    'has-client-subtitle'
                )
            };
        });

        expect(vttCanvasState).toStrictEqual({
            bodyHasPlayback: true,
            canvasDisplay: 'block',
            hasClientSubtitle: true
        });

        // Disabling client subtitle unmounts #subtitle-canvas back to display: none
        await page.evaluate((apiBaseUrl: string) => {
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'SetSubtitleStreamIndex',
                options: { index: -1 },
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await page.waitForFunction(
            () => !document.body.classList.contains('has-client-subtitle')
        );

        expect(
            await page.evaluate(() => {
                const canvas = document.getElementById('subtitle-canvas');

                return canvas !== null ? getComputedStyle(canvas).display : '';
            })
        ).toBe('none');

        // Switch to external ASS item (ep-1), promote via native loadeddata, and toggle ASS canvas visibility
        await page.evaluate((apiBaseUrl: string) => {
            const video = document.getElementById('video-player');

            if (!(video instanceof HTMLVideoElement)) {
                throw new Error('Missing #video-player');
            }

            Object.defineProperty(video, 'readyState', {
                configurable: true,
                value: 0,
                writable: true
            });
            Object.defineProperty(video, 'paused', {
                configurable: true,
                value: true,
                writable: true
            });
            video.currentTime = 0;
            window.__testCast?.setHoldPlaying(true);
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'PlayNow',
                maxBitrate: 40_000_000,
                options: {
                    items: [
                        {
                            Id: 'ep-1',
                            Name: 'Pilot Episode',
                            Type: 'Episode'
                        }
                    ]
                },
                receiverName: 'Living Room TV',
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await page.waitForFunction(
            () =>
                (window.__testCast?.getLoadCalls().length ?? 0) === 3 &&
                document.body.classList.contains('loading')
        );

        await page.evaluate(() => {
            const video = document.getElementById('video-player');

            if (!(video instanceof HTMLVideoElement)) {
                throw new Error('Missing #video-player');
            }

            Object.defineProperty(video, 'readyState', {
                configurable: true,
                value: 2,
                writable: true
            });
            Object.defineProperty(video, 'paused', {
                configurable: true,
                value: false,
                writable: true
            });
            video.currentTime = 0.05;
            video.dispatchEvent(new Event('loadeddata'));
        });

        await page.waitForFunction(() =>
            document.body.classList.contains('playback')
        );

        expect(
            await page.evaluate(() => {
                const canvas = document.getElementById('subtitle-canvas');

                return {
                    canvasDisplay:
                        canvas !== null ? getComputedStyle(canvas).display : '',
                    hasClientSubtitle: document.body.classList.contains(
                        'has-client-subtitle'
                    )
                };
            })
        ).toStrictEqual({
            canvasDisplay: 'none',
            hasClientSubtitle: false
        });

        await page.evaluate((apiBaseUrl: string) => {
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'SetSubtitleStreamIndex',
                options: { index: 3 },
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await page.waitForFunction(() =>
            document.body.classList.contains('has-client-subtitle')
        );

        expect(
            await page.evaluate(() => {
                const canvas = document.getElementById('subtitle-canvas');

                return canvas !== null ? getComputedStyle(canvas).display : '';
            })
        ).toBe('block');

        // Queue sync mutation with active currentItemId + earlier initial syncs must NEVER pass QueueItem.itemId
        await page.evaluate((apiBaseUrl: string) => {
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'PlayLast',
                options: { items: [{ Id: 'ep-2', Type: 'Episode' }] },
                receiverName: 'Living Room TV',
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await page.waitForFunction(
            () => (window.__testCast?.getQueueItems().length ?? 0) === 2
        );

        const queueInsertAudit = await page.evaluate(
            () => window.__testCast?.getInsertedQueueBatches() ?? []
        );

        expect(queueInsertAudit.length).toBeGreaterThanOrEqual(3);

        for (const batch of queueInsertAudit) {
            expect(batch.items.length).toBeGreaterThan(0);

            for (const item of batch.items) {
                expect(item.hasOwnItemId).toBe(false);
                expect(item.itemId).toBeUndefined();
            }
        }

        await expectZeroBrowserErrors(diagnostics);
    } finally {
        await server.close();
    }
});

test('v4.5.6 Chromecast Ultra hardening: ITU H.264 L4.2 <=1080p cap vs HEVC 4K, initial Cast volume sync without boot OSD, CAF QueueManager placeholder safety & LOAD interceptor, non-recoverable error cleanup, and 30s cold-start transcode watchdog without pre-first-frame seek nudge', async ({
    page
}) => {
    const server = await startTestServer();
    const diagnostics = await attachBrowserDiagnostics(page);

    try {
        await page.clock.install();
        await page.addInitScript(() => {
            window.__deviceCapsOverride = { is_hdr_supported: true };
            window.__systemVolumeOverride = { level: 0.46, muted: false };
            window.__canDisplayTypeOverride = (
                mime: string,
                codec?: string,
                width?: number,
                height?: number
            ): boolean => {
                if (mime === 'audio/mp4') {
                    return codec === 'ec-3' || codec === 'ac-3';
                }

                if (mime !== 'video/mp4') {
                    return false;
                }

                if (codec === undefined || codec.length === 0) {
                    return true;
                }

                const avcMatch = /^avc1\.[0-9a-f]{4}([0-9a-f]{2})$/i.exec(
                    codec
                );

                if (avcMatch?.[1] !== undefined && avcMatch[1].length > 0) {
                    const level = Number.parseInt(avcMatch[1], 16);

                    if (level > 42) {
                        return false;
                    }

                    // Reproduce Chrome 90 CastOS false-positive: accepts 3840x2160 on H.264 Level 4.2
                    return (
                        (width === undefined || width <= 3840) &&
                        (height === undefined || height <= 2160)
                    );
                }

                const hevcMatch = /^hev1\.\d+\.\d+\.L(\d+)\.B0$/i.exec(codec);

                if (hevcMatch?.[1] !== undefined && hevcMatch[1].length > 0) {
                    const level = Number.parseInt(hevcMatch[1], 10);

                    if (level > 153) {
                        return false;
                    }

                    return (
                        (width === undefined || width <= 3840) &&
                        (height === undefined || height <= 2160)
                    );
                }

                return false;
            };
        });

        await page.goto(server.receiverUrl, { waitUntil: 'networkidle' });

        // Verify mock faithfully reproduces Chrome 90 CastOS's H.264 L4.2 4K false-positive and initial boot has ZERO volume OSD toast
        const bootSnapshot = await page.evaluate(() => {
            const osdToast = document.getElementById('osd-toast');
            const ctx = window.__canDisplayTypeOverride;

            return {
                h264L42False4k:
                    ctx !== undefined
                        ? ctx('video/mp4', 'avc1.64002a', 3840, 2160)
                        : false,
                h264L51Supported:
                    ctx !== undefined ? ctx('video/mp4', 'avc1.640033') : true,
                hevcL514kSupported:
                    ctx !== undefined
                        ? ctx('video/mp4', 'hev1.1.6.L153.B0', 3840, 2160)
                        : false,
                osdHidden: osdToast?.classList.contains('d-none') ?? false,
                osdText: osdToast?.textContent.trim() ?? ''
            };
        });

        expect(bootSnapshot).toStrictEqual({
            h264L42False4k: true,
            h264L51Supported: false,
            hevcL514kSupported: true,
            osdHidden: true,
            osdText: ''
        });

        // Start a multi-episode queue starting on 4K SDR HEVC episode + 1080p next episode
        await page.evaluate((apiBaseUrl: string) => {
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'PlayNow',
                maxBitrate: 40_000_000,
                options: {
                    items: [
                        {
                            Id: 'ep-hevc-4k',
                            Name: 'Ultra 4K Episode',
                            Type: 'Episode'
                        },
                        {
                            Id: 'ep-2',
                            Name: 'Second Episode',
                            Type: 'Episode'
                        }
                    ]
                },
                receiverName: 'Living Room Ultra',
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await page.waitForFunction(
            () =>
                (window.__testCast?.getLoadCalls().length ?? 0) === 1 &&
                document.body.classList.contains('playback')
        );

        await expect
            .poll(
                () =>
                    server.requests.filter(
                        (r) =>
                            r.method === 'POST' &&
                            r.url === '/api/Sessions/Playing'
                    ).length
            )
            .toBe(1);

        // 1. Initial Cast system volume sync: very first POST /Sessions/Playing reports VolumeLevel 46 and IsMuted false
        const firstPlayingReq = server.requests.find(
            (r) => r.method === 'POST' && r.url === '/api/Sessions/Playing'
        );
        const firstPlayingBody = isRecord(firstPlayingReq?.body)
            ? firstPlayingReq.body
            : null;

        expect(firstPlayingBody?.['ItemId']).toBe('ep-hevc-4k');
        expect(firstPlayingBody?.['VolumeLevel']).toBe(46);
        expect(firstPlayingBody?.['IsMuted']).toBe(false);

        // 2. ITU H.264/HEVC level-to-resolution cap in initial PlaybackInfo DeviceProfile
        const initialPlaybackReqs = server.requests.filter(
            (r) =>
                r.method === 'POST' &&
                r.url === '/api/Items/ep-hevc-4k/PlaybackInfo'
        );

        expect(initialPlaybackReqs).toHaveLength(1);

        const firstPbBody = isRecord(initialPlaybackReqs[0]?.body)
            ? initialPlaybackReqs[0].body
            : null;
        const firstDeviceProfile =
            firstPbBody !== null && isRecord(firstPbBody['DeviceProfile'])
                ? firstPbBody['DeviceProfile']
                : null;
        const firstCodecProfiles =
            firstDeviceProfile !== null
                ? readRecordArray(firstDeviceProfile, 'CodecProfiles')
                : [];
        const firstTranscodingProfiles =
            firstDeviceProfile !== null
                ? readRecordArray(firstDeviceProfile, 'TranscodingProfiles')
                : [];
        const h264HlsProfiles = [
            { Container: 'mp4', Protocol: 'hls', VideoCodec: 'h264' },
            { Container: 'ts', Protocol: 'hls', VideoCodec: 'h264' }
        ];
        const initialHevcBounds = extractVideoResolutionBounds(
            firstCodecProfiles,
            'hevc'
        );
        const initialH264Bounds = extractVideoResolutionBounds(
            firstCodecProfiles,
            'h264'
        );

        expect(
            firstTranscodingProfiles.filter((tp) => tp['Type'] === 'Video')
        ).toMatchObject([
            { Container: 'mp4', Protocol: 'hls', VideoCodec: 'hevc' },
            ...h264HlsProfiles
        ]);
        expect(initialHevcBounds.length).toBeGreaterThan(0);

        for (const bound of initialHevcBounds) {
            expect(bound.width).toBe(3840);
            expect(bound.height).toBe(2160);
            expect(bound.maxLevel).toBe(153);
        }

        expect(initialH264Bounds.length).toBeGreaterThan(0);

        for (const bound of initialH264Bounds) {
            expect(bound.maxLevel).toBe(42);
            expect(bound.height).toBeLessThanOrEqual(1080);
            expect(
                Math.ceil(bound.width / 16) * Math.ceil(bound.height / 16) * 256
            ).toBeLessThanOrEqual(2_228_224);
            expect(bound.width).toBe(1998);
        }

        // 3. CAF QueueManager holds active loaded item (itemId: 1) + non-duplicate placeholder nextItem
        const syncedQueue = await page.evaluate(
            () => window.__testCast?.getQueueItems() ?? []
        );

        expect(syncedQueue).toHaveLength(2);
        expect(syncedQueue[0]?.itemId).toBe(1);
        expect(syncedQueue[0]?.media?.customData?.itemId).toBe('ep-hevc-4k');
        expect(
            syncedQueue[0]?.media?.customData?.jellyfinQueuePlaceholder
        ).toBeUndefined();
        expect(syncedQueue[1]?.itemId).toBe(2);
        expect(syncedQueue[1]?.autoplay).toBe(false);
        expect(syncedQueue[1]?.media?.contentId).toBe('ep-2');
        expect(syncedQueue[1]?.media?.customData).toStrictEqual({
            jellyfinQueuePlaceholder: true
        });

        // 4. CAF MessageType.LOAD interceptor rejects placeholder items, clears placeholders, and records ZERO player_error breadcrumbs
        const loadInterceptorCheck = await page.evaluate(() => {
            const placeholderResult = window.__testCast?.invokeLoadInterceptor({
                media: {
                    contentId: 'ep-2',
                    customData: { jellyfinQueuePlaceholder: true }
                }
            });
            const queueAfterPlaceholderLoad =
                window.__testCast?.getQueueItems() ?? [];
            const realRequest = {
                media: {
                    contentId: 'http://127.0.0.1/Videos/movie-b/stream.mp4',
                    customData: { itemId: 'movie-b' }
                }
            };
            const realResult =
                window.__testCast?.invokeLoadInterceptor(realRequest);
            const rawBreadcrumbs =
                window.localStorage.getItem('tinkernorth:breadcrumbs:v1') ?? '';

            return {
                placeholderResult,
                queueAfterPlaceholderLoad,
                rawBreadcrumbs,
                realPassThrough: realResult === realRequest
            };
        });

        expect(loadInterceptorCheck.placeholderResult).toBeNull();
        expect(loadInterceptorCheck.queueAfterPlaceholderLoad).toHaveLength(1);
        expect(loadInterceptorCheck.queueAfterPlaceholderLoad[0]?.itemId).toBe(
            1
        );
        expect(loadInterceptorCheck.realPassThrough).toBe(true);
        expect(loadInterceptorCheck.rawBreadcrumbs).not.toContain(
            'player_error'
        );

        // Re-populate queue placeholders via PlayLast so non-recoverable error cleanup is actively exercised
        await page.evaluate((apiBaseUrl: string) => {
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'PlayLast',
                options: { items: [{ Id: 'movie-b', Type: 'Movie' }] },
                receiverName: 'Living Room Ultra',
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await page.waitForFunction(
            () => (window.__testCast?.getQueueItems().length ?? 0) === 3
        );

        // 5. Non-recoverable error synchronously clears non-current placeholders before recovery retry,
        // and H.264 fallback (disableHevc: true) keeps strict <= 1080p H.264 cap
        const errorCleanupSnapshot = await page.evaluate(() => {
            const queueBefore = window.__testCast?.getQueueItems() ?? [];
            const placeholderIds = queueBefore
                .filter((entry) => entry.itemId !== 1)
                .map((entry) => entry.itemId);

            window.__testCast?.emitError('905');

            const queueImmediatelyAfter =
                window.__testCast?.getQueueItems() ?? [];
            const removedBatches =
                window.__testCast?.getRemovedQueueIdBatches() ?? [];

            return {
                lastRemovedBatch:
                    removedBatches.length > 0
                        ? (removedBatches[removedBatches.length - 1] ?? [])
                        : [],
                placeholderIds,
                queueImmediatelyAfter
            };
        });

        expect(errorCleanupSnapshot.placeholderIds).toHaveLength(2);
        expect(errorCleanupSnapshot.lastRemovedBatch).toStrictEqual(
            errorCleanupSnapshot.placeholderIds
        );
        expect(errorCleanupSnapshot.queueImmediatelyAfter).toHaveLength(1);
        expect(errorCleanupSnapshot.queueImmediatelyAfter[0]?.itemId).toBe(1);

        // Wait for H.264 fallback retry (Load #2) to arrive
        await page.waitForFunction(
            () =>
                (window.__testCast?.getLoadCalls().length ?? 0) === 2 &&
                document.body.classList.contains('playback')
        );

        const retryPlaybackReqs = server.requests.filter(
            (r) =>
                r.method === 'POST' &&
                r.url === '/api/Items/ep-hevc-4k/PlaybackInfo'
        );

        expect(retryPlaybackReqs).toHaveLength(2);

        const retryPbBody = isRecord(retryPlaybackReqs[1]?.body)
            ? retryPlaybackReqs[1].body
            : null;
        const retryDeviceProfile =
            retryPbBody !== null && isRecord(retryPbBody['DeviceProfile'])
                ? retryPbBody['DeviceProfile']
                : null;
        const retryCodecProfiles =
            retryDeviceProfile !== null
                ? readRecordArray(retryDeviceProfile, 'CodecProfiles')
                : [];
        const retryDirectPlayProfiles =
            retryDeviceProfile !== null
                ? readRecordArray(retryDeviceProfile, 'DirectPlayProfiles')
                : [];
        const retryTranscodingProfiles =
            retryDeviceProfile !== null
                ? readRecordArray(retryDeviceProfile, 'TranscodingProfiles')
                : [];
        const retryH264Bounds = extractVideoResolutionBounds(
            retryCodecProfiles,
            'h264'
        );

        expect(
            retryCodecProfiles.some(
                (cp) => cp['Type'] === 'Video' && cp['Codec'] === 'hevc'
            )
        ).toBe(false);
        expect(
            retryDirectPlayProfiles.some(
                (dp) =>
                    dp['Type'] === 'Video' &&
                    typeof dp['VideoCodec'] === 'string' &&
                    dp['VideoCodec'].includes('hevc')
            )
        ).toBe(false);
        expect(
            retryTranscodingProfiles.filter((tp) => tp['Type'] === 'Video')
        ).toMatchObject(h264HlsProfiles);
        expect(retryH264Bounds.length).toBeGreaterThan(0);

        for (const bound of retryH264Bounds) {
            expect(bound.maxLevel).toBe(42);
            expect(bound.height).toBeLessThanOrEqual(1080);
            expect(
                Math.ceil(bound.width / 16) * Math.ceil(bound.height / 16) * 256
            ).toBeLessThanOrEqual(2_228_224);
            expect(bound.width).toBe(1998);
        }

        // 6. Cold-start Transcode stall watchdog uses 30s grace (does NOT fire at 20s)
        // and skips +0.1s PlayerSeek stall nudge before first frame is rendered
        await page.evaluate((apiBaseUrl: string) => {
            window.__testCast?.setHoldPlaying(true);
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'PlayNow',
                maxBitrate: 40_000_000,
                options: {
                    items: [
                        {
                            Id: 'movie-hdr-tx',
                            Name: 'Cold-Start Transcode Feature',
                            Type: 'Movie'
                        }
                    ]
                },
                receiverName: 'Living Room Ultra',
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await page.waitForFunction(
            () =>
                (window.__testCast?.getLoadCalls().length ?? 0) === 3 &&
                document.body.classList.contains('loading')
        );

        await page.clock.fastForward(20_000);

        const at20s = await page.evaluate(() => ({
            bodyHasError: document.body.classList.contains('error'),
            bodyHasLoading: document.body.classList.contains('loading'),
            loadCount: window.__testCast?.getLoadCalls().length ?? 0,
            seekCalls: window.__testCast?.getSeekCalls() ?? []
        }));

        expect(at20s).toStrictEqual({
            bodyHasError: false,
            bodyHasLoading: true,
            loadCount: 3,
            seekCalls: []
        });

        await page.clock.fastForward(11_000);

        await page.waitForFunction(
            () => (window.__testCast?.getLoadCalls().length ?? 0) === 4
        );

        const postStallState = await page.evaluate(() => ({
            loadCount: window.__testCast?.getLoadCalls().length ?? 0,
            seekCalls: window.__testCast?.getSeekCalls() ?? []
        }));

        expect(postStallState).toStrictEqual({
            loadCount: 4,
            seekCalls: []
        });

        await expectZeroBrowserErrors(diagnostics);
    } finally {
        await server.close();
    }
});
