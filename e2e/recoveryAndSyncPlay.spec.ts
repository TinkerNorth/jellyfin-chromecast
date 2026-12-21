import { expect, test } from '@playwright/test';
import {
    APP_VERSION,
    attachBrowserDiagnostics,
    expectComputedVisible,
    expectSteadyStatePlaybackGpuAudit,
    expectZeroBrowserErrors,
    isRecord,
    maybeCaptureShot
} from './helpers';
import { startTestServer } from './testServer';

test('TV error screen surfaces structured Polar Night diagnostics for HTTP 401, localhost, and local hostnames', async ({
    page
}) => {
    const server = await startTestServer();
    const diagnostics = await attachBrowserDiagnostics(page);

    await page.route('http://jellyfin.local:8096/**', async (route) => {
        await route.abort('namenotresolved');
    });

    try {
        await page.goto(server.receiverUrl, { waitUntil: 'networkidle' });

        await page.evaluate((apiBaseUrl: string) => {
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'PlayNow',
                maxBitrate: 20_000_000,
                options: { items: [{ Id: 'auth-fail-item', Type: 'Movie' }] },
                receiverName: 'Living Room TV',
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await expect(page.locator('body')).toHaveClass(/\berror\b/);
        await expect(page.locator('#error-screen')).toHaveClass(/\berr-auth\b/);
        await expect(page.locator('#error-headline')).toHaveText(
            'Your Jellyfin sign-in expired'
        );
        await expect(page.locator('#error-guidance')).toHaveText(
            'Disconnect and tap Cast again to sign back in'
        );
        await expect(page.locator('#error-steps')).not.toHaveClass(/d-none/);
        await expect(page.locator('#error-steps li')).toHaveCount(2);
        await expect(page.locator('#error-tech-footer')).toContainText(
            'HTTP 401'
        );
        await expect(page.locator('#error-breadcrumbs')).not.toHaveClass(
            /d-none/
        );
        await expect(page.locator('#error-breadcrumbs')).toContainText(
            'resolve_failed: HTTP 401'
        );

        await page.waitForFunction(() => {
            const screen = document.getElementById('error-screen');

            return screen !== null && getComputedStyle(screen).opacity === '1';
        });
        await expectComputedVisible(page, '#corner-anchor');
        await expectComputedVisible(page, '#corner-lockup');
        await maybeCaptureShot(page, '12-error-auth');

        await page.evaluate(() => {
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'PlayNow',
                maxBitrate: 20_000_000,
                options: { items: [{ Id: 'movie-a', Type: 'Movie' }] },
                receiverName: 'Living Room TV',
                serverAddress: 'http://localhost:1'
            });
        });

        await expect(page.locator('body')).toHaveClass(/\berror\b/);
        await expect(page.locator('#error-screen')).toHaveClass(
            /\berr-network\b/
        );
        await expect(page.locator('#error-headline')).toHaveText(
            'Having trouble reaching Jellyfin'
        );
        await expect(page.locator('#error-guidance')).toContainText(
            "Chromecast can't reach localhost."
        );
        await expect(page.locator('#error-steps')).toHaveClass(/d-none/);
        await expect(page.locator('#error-tech-footer')).toContainText(
            'localhost'
        );

        await page.evaluate(() => {
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'PlayNow',
                maxBitrate: 20_000_000,
                options: { items: [{ Id: 'movie-a', Type: 'Movie' }] },
                receiverName: 'Living Room TV',
                serverAddress: 'http://jellyfin.local:8096'
            });
        });

        await expect(page.locator('body')).toHaveClass(/\berror\b/);
        await expect(page.locator('#error-screen')).toHaveClass(
            /\berr-network\b/
        );
        await expect(page.locator('#error-headline')).toHaveText(
            'Having trouble reaching Jellyfin'
        );
        await expect(page.locator('#error-guidance')).toContainText(
            "Chromecast can't look up local hostnames."
        );
        await expect(page.locator('#error-tech-footer')).toContainText(
            'jellyfin.local'
        );

        expect(await diagnostics.getCspViolations()).toStrictEqual([]);
        expect(diagnostics.pageErrors).toStrictEqual([]);
    } finally {
        await server.close();
    }
});

test('best-in-class casting: live WebSocket KeepAlive and remote Playstate, playback rate, NextChapter, Outro credits skip, PlayNext ordering, STREAM_TRANSFER, and Live TV cleanup', async ({
    page
}) => {
    const server = await startTestServer();
    const diagnostics = await attachBrowserDiagnostics(page);

    try {
        await page.route(
            'https://ajax.googleapis.com/ajax/libs/shaka-player/**',
            async (route) => {
                await route.fulfill({
                    body: 'document.documentElement.dataset.shakaLoaded = "yes";',
                    contentType: 'application/javascript; charset=utf-8',
                    status: 200
                });
            }
        );
        await page.goto(server.receiverUrl, { waitUntil: 'networkidle' });

        const shakaCspAllowed = await page.evaluate(
            () =>
                new Promise<boolean>((resolve) => {
                    const script = document.createElement('script');

                    script.src =
                        'https://ajax.googleapis.com/ajax/libs/shaka-player/4.15.0/shaka-player.compiled.js';
                    script.onload = (): void => {
                        resolve(
                            document.documentElement.dataset['shakaLoaded'] ===
                                'yes'
                        );
                    };
                    script.onerror = (): void => {
                        resolve(false);
                    };
                    document.head.appendChild(script);
                })
        );

        expect(shakaCspAllowed).toBe(true);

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

        await expect
            .poll(() =>
                server.requests.some(
                    (r) =>
                        r.method === 'GET' &&
                        r.url.includes('/MediaSegments/ep-1')
                )
            )
            .toBe(true);

        await expect.poll(() => server.wsConnections.length).toBe(1);
        expect(server.wsConnections[0]).toContain('/api/socket?');
        expect(server.wsConnections[0]).toContain('ApiKey=e2e-token');

        server.sendWsJson({ Data: 60, MessageType: 'ForceKeepAlive' });

        await expect
            .poll(() =>
                server.wsReceivedMessages.some(
                    (msg) => isRecord(msg) && msg['MessageType'] === 'KeepAlive'
                )
            )
            .toBe(true);

        server.sendWsJson({
            Data: { Command: 'Pause' },
            MessageType: 'Playstate'
        });

        await expect
            .poll(() =>
                page.evaluate(() => window.__testCast?.getPlayerState() ?? '')
            )
            .toBe('PAUSED');

        server.sendWsJson({
            Data: { Command: 'Unpause' },
            MessageType: 'Playstate'
        });

        await expect
            .poll(() =>
                page.evaluate(() => window.__testCast?.getPlayerState() ?? '')
            )
            .toBe('PLAYING');

        await page.evaluate(() => {
            window.__testCast?.sendTinkerNorth({
                command: 'SetPlaybackRate',
                rate: 1.5
            });
        });

        const updatedRate = await page.evaluate(
            () => window.__testCast?.getPlaybackRate() ?? 0
        );

        expect(updatedRate).toBe(1.5);

        await page.evaluate(() => {
            window.__testCast?.emitTimeUpdate(150);
            window.__testCast?.sendTinkerNorth({ command: 'NextChapter' });
        });

        const chapterSeekCalls = await page.evaluate(
            () => window.__testCast?.getSeekCalls() ?? []
        );

        expect(chapterSeekCalls).toContain(240);

        await page.evaluate(() => {
            window.__testCast?.emitTimeUpdate(340);
            window.__testCast?.sendTinkerNorth({ command: 'SkipSegment' });
        });

        const outroSkipResult = await page.evaluate(() => {
            const toast = document.getElementById('segment-toast');

            return {
                seekCalls: window.__testCast?.getSeekCalls() ?? [],
                toastText: toast?.textContent ?? '',
                toastVisible:
                    toast !== null && !toast.classList.contains('d-none')
            };
        });

        expect(outroSkipResult.seekCalls).toContain(359.5);
        expect(outroSkipResult.toastVisible).toBe(true);
        expect(outroSkipResult.toastText).toBe('Skipping credits');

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

        await page.evaluate((apiBaseUrl: string) => {
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'PlayNext',
                options: { items: [{ Id: 'movie-a', Type: 'Movie' }] },
                receiverName: 'Living Room TV',
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await page.waitForFunction(
            () => (window.__testCast?.getQueueItems().length ?? 0) === 3
        );

        const queueOrder = await page.evaluate(() =>
            (window.__testCast?.getQueueItems() ?? []).map(
                (item) =>
                    item.media?.customData?.itemId ??
                    item.media?.contentId ??
                    ''
            )
        );

        expect(queueOrder).toStrictEqual(['ep-1', 'movie-a', 'ep-2']);

        const insertedBatches = await page.evaluate(
            () => window.__testCast?.getInsertedQueueBatches() ?? []
        );

        expect(insertedBatches.length).toBeGreaterThanOrEqual(2);

        for (const batch of insertedBatches) {
            for (const item of batch.items) {
                expect(item.hasOwnItemId).toBe(false);
                expect(item.itemId).toBeUndefined();
            }
        }

        const transferSnapshot = await page.evaluate(() => {
            window.__testCast?.emitTimeUpdate(180);

            return window.__testCast?.invokeStoreSession() ?? null;
        });

        expect(transferSnapshot).not.toBeNull();
        expect(transferSnapshot?.auth?.accessToken).toBe('e2e-token');
        expect(transferSnapshot?.auth?.serverAddress).toBe(server.apiBaseUrl);
        expect(transferSnapshot?.currentIndex).toBe(0);
        expect(transferSnapshot?.playbackRate).toBe(1.5);
        expect(transferSnapshot?.startPositionTicks).toBe(1_800_000_000);
        expect(
            (transferSnapshot?.queueItems ?? []).map((item) => item.Id)
        ).toStrictEqual(['ep-1', 'movie-a', 'ep-2']);

        await page.evaluate((apiBaseUrl: string) => {
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'NextTrack',
                options: {},
                receiverName: 'Living Room TV',
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await page.waitForFunction(
            () => (window.__testCast?.getLoadCalls().length ?? 0) === 2
        );

        const playNextLoad = await page.evaluate(() => {
            const call = window.__testCast?.getLoadCalls()[1];

            return {
                itemId: call?.media?.customData?.itemId ?? '',
                playbackRate: call?.playbackRate ?? 1
            };
        });

        expect(playNextLoad.itemId).toBe('movie-a');
        expect(playNextLoad.playbackRate).toBe(1.5);

        await page.evaluate((apiBaseUrl: string) => {
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'NextTrack',
                options: {},
                receiverName: 'Living Room TV',
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await page.waitForFunction(
            () => (window.__testCast?.getLoadCalls().length ?? 0) === 3
        );

        const afterMovieALoadId = await page.evaluate(
            () =>
                window.__testCast?.getLoadCalls()[2]?.media?.customData
                    ?.itemId ?? ''
        );

        expect(afterMovieALoadId).toBe('ep-2');

        await page.evaluate((apiBaseUrl: string) => {
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'Stop',
                options: {},
                receiverName: 'Living Room TV',
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await page.waitForFunction(() =>
            document.body.classList.contains('waiting')
        );

        const resumeOutcome = await page.evaluate((snapshot) => {
            return window.__testCast?.invokeResumeSession(snapshot);
        }, transferSnapshot);

        expect(resumeOutcome).toBeNull();

        await page.waitForFunction(
            () => (window.__testCast?.getLoadCalls().length ?? 0) === 4
        );

        const resumedLoad = await page.evaluate(() => {
            const call = window.__testCast?.getLoadCalls()[3];

            return {
                currentTime: call?.currentTime ?? 0,
                itemId: call?.media?.customData?.itemId ?? '',
                playbackRate: call?.playbackRate ?? 1,
                playerRate: window.__testCast?.getPlaybackRate() ?? 0
            };
        });

        expect(resumedLoad.itemId).toBe('ep-1');
        expect(resumedLoad.currentTime).toBe(180);
        expect(resumedLoad.playbackRate).toBe(1.5);
        expect(resumedLoad.playerRate).toBe(1.5);

        await page.evaluate((apiBaseUrl: string) => {
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'PlayNow',
                maxBitrate: 40_000_000,
                options: {
                    items: [
                        {
                            Id: 'live-tv-1',
                            MediaType: 'Video',
                            Name: 'News 24 Live',
                            Type: 'TvChannel'
                        }
                    ]
                },
                receiverName: 'Living Room TV',
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await page.waitForFunction(
            () => (window.__testCast?.getLoadCalls().length ?? 0) === 5
        );

        const liveLoad = await page.evaluate(() => {
            const call = window.__testCast?.getLoadCalls()[4];

            return {
                itemId: call?.media?.customData?.itemId ?? '',
                streamType: call?.media?.streamType ?? ''
            };
        });

        expect(liveLoad.itemId).toBe('live-tv-1');
        expect(liveLoad.streamType).toBe('LIVE');
        expect(
            server.requests.some(
                (r) => r.method === 'POST' && r.url === '/api/LiveStreams/Open'
            )
        ).toBe(true);

        await page.evaluate((apiBaseUrl: string) => {
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'Stop',
                options: {},
                receiverName: 'Living Room TV',
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await expect
            .poll(() =>
                server.requests.some(
                    (r) =>
                        r.method === 'POST' &&
                        r.url === '/api/LiveStreams/Close?liveStreamId=ls-e2e-1'
                )
            )
            .toBe(true);

        await expectZeroBrowserErrors(diagnostics);
    } finally {
        await server.close();
    }
});

test('music queue preview without lyrics, audiobook mode, photo slideshow without video loadMedia, and SyncPlay lobby/resync', async ({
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
                            Album: 'Polar Drift',
                            AlbumId: 'album-polar',
                            AlbumPrimaryImageTag: 'album-polar-tag',
                            Artists: ['Fjord Collective'],
                            Id: 'track-nolyrics-1',
                            MediaType: 'Audio',
                            Name: 'Aurora Nocturne',
                            RunTimeTicks: 2_650_000_000,
                            Type: 'Audio'
                        },
                        {
                            Album: 'Polar Drift',
                            AlbumId: 'album-polar',
                            AlbumPrimaryImageTag: 'album-polar-tag',
                            Artists: ['Fjord Collective'],
                            Id: 'track-nolyrics-2',
                            MediaType: 'Audio',
                            Name: 'Glacier Echo',
                            RunTimeTicks: 2_180_000_000,
                            Type: 'Audio'
                        },
                        {
                            Album: 'Polar Drift',
                            AlbumId: 'album-polar',
                            AlbumPrimaryImageTag: 'album-polar-tag',
                            Artists: ['Nordic Horizon'],
                            Id: 'track-nolyrics-3',
                            MediaType: 'Audio',
                            Name: 'Midnight Solstice',
                            RunTimeTicks: 2_940_000_000,
                            Type: 'Audio'
                        }
                    ]
                },
                receiverName: 'Living Room TV',
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await page.waitForFunction(() => {
            const overlay = document.getElementById('music-overlay');
            const queuePanel = document.getElementById('music-queue-panel');

            return (
                document.body.classList.contains('music') &&
                (window.__testCast?.getLoadCalls().length ?? 0) === 1 &&
                overlay !== null &&
                getComputedStyle(overlay).opacity === '1' &&
                queuePanel !== null &&
                !queuePanel.classList.contains('d-none')
            );
        });

        await page.evaluate(() => {
            window.__testCast?.emitTimeUpdate(54);
        });

        const musicQueueState = await page.evaluate(() => {
            const lyrics = document.querySelector('.musicLyrics');
            const vignette = document.querySelector(
                '#music-overlay .musicVignette'
            );
            const queueTitles = Array.from(
                document.querySelectorAll('#music-queue-list .musicQueueTitle')
            ).map((el) => el.textContent.trim());

            return {
                lyricsDisplay:
                    lyrics !== null ? getComputedStyle(lyrics).display : '',
                lyricsHidden: lyrics?.classList.contains('d-none') ?? false,
                queueTitles,
                vignetteBg:
                    vignette !== null
                        ? getComputedStyle(vignette).backgroundImage
                        : ''
            };
        });

        expect(musicQueueState.lyricsHidden).toBe(true);
        expect(musicQueueState.lyricsDisplay).toBe('none');
        expect(musicQueueState.queueTitles).toStrictEqual([
            'Glacier Echo',
            'Midnight Solstice'
        ]);
        expect(musicQueueState.vignetteBg).toContain('linear-gradient(');
        expect(musicQueueState.vignetteBg).not.toContain('radial-gradient(');
        await expectComputedVisible(page, '#corner-anchor');
        await expectComputedVisible(page, '#corner-lockup');

        await maybeCaptureShot(page, '08-music-queue');

        await page.evaluate((apiBaseUrl: string) => {
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'PlayNow',
                maxBitrate: 40_000_000,
                options: {
                    items: [
                        {
                            Id: 'audiobook-1',
                            MediaType: 'Audio',
                            Name: 'Project Hail Mary',
                            Type: 'AudioBook'
                        }
                    ]
                },
                receiverName: 'Living Room TV',
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await page.waitForFunction(() => {
            const overlay = document.getElementById('audiobook-overlay');

            return (
                document.body.classList.contains('audiobook') &&
                (window.__testCast?.getLoadCalls().length ?? 0) === 2 &&
                overlay !== null &&
                getComputedStyle(overlay).opacity === '1'
            );
        });

        await page.evaluate(() => {
            window.__testCast?.sendTinkerNorth({
                command: 'SetPlaybackRate',
                rate: 1.25
            });
            window.__testCast?.emitTimeUpdate(4_500);
        });

        const audiobookState = await page.evaluate(() => {
            const vignette = document.querySelector(
                '#audiobook-overlay .musicVignette'
            );

            return {
                author:
                    document
                        .getElementById('audiobook-author')
                        ?.textContent.trim() ?? '',
                chapterName:
                    document
                        .getElementById('audiobook-chapter-name')
                        ?.textContent.trim() ?? '',
                remaining:
                    document
                        .getElementById('audiobook-remaining')
                        ?.textContent.trim() ?? '',
                speedPill:
                    document
                        .getElementById('audiobook-speed-pill')
                        ?.textContent.trim() ?? '',
                title:
                    document
                        .getElementById('audiobook-title')
                        ?.textContent.trim() ?? '',
                vignetteBg:
                    vignette !== null
                        ? getComputedStyle(vignette).backgroundImage
                        : ''
            };
        });

        expect(audiobookState.title).toBe('Project Hail Mary');
        expect(audiobookState.author).toBe('Andy Weir');
        expect(audiobookState.chapterName).toBe('Chapter 2: The Lab');
        expect(audiobookState.speedPill).toBe('1.25x');
        expect(audiobookState.remaining).toContain('remaining');
        expect(audiobookState.vignetteBg).toContain('linear-gradient(');
        expect(audiobookState.vignetteBg).not.toContain('radial-gradient(');
        await expectComputedVisible(page, '#corner-anchor');
        await expectComputedVisible(page, '#corner-lockup');
        await expectComputedVisible(page, '#top-center-stack');
        await expectComputedVisible(page, '#osd-toast');

        await maybeCaptureShot(page, '09-audiobook');

        const loadCountBeforePhoto = await page.evaluate(
            () => window.__testCast?.getLoadCalls().length ?? 0
        );

        await page.evaluate((apiBaseUrl: string) => {
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'PlayNow',
                maxBitrate: 40_000_000,
                options: {
                    items: [
                        {
                            Id: 'photo-1',
                            MediaType: 'Photo',
                            Name: 'Northern Lights over Tromsø',
                            Type: 'Photo'
                        },
                        {
                            Id: 'photo-2',
                            MediaType: 'Photo',
                            Name: 'Fjord Sunrise',
                            Type: 'Photo'
                        }
                    ]
                },
                receiverName: 'Living Room TV',
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await page.waitForFunction(() => {
            const stage = document.getElementById('photo-stage');
            const fgA = document.getElementById('photo-fg-a');
            const fgB = document.getElementById('photo-fg-b');
            const activeFg =
                fgA instanceof HTMLImageElement &&
                fgA.classList.contains('photoActive')
                    ? fgA
                    : fgB instanceof HTMLImageElement &&
                        fgB.classList.contains('photoActive')
                      ? fgB
                      : null;

            return (
                document.body.classList.contains('photo') &&
                stage !== null &&
                getComputedStyle(stage).opacity === '1' &&
                activeFg !== null &&
                activeFg.complete &&
                activeFg.naturalWidth > 0 &&
                Number(getComputedStyle(activeFg).opacity) > 0.98
            );
        });

        const photoState = await page.evaluate(() => ({
            captionVisible: !(
                document
                    .getElementById('photo-caption-bar')
                    ?.classList.contains('d-none') ?? true
            ),
            indexLabel:
                document.getElementById('photo-index')?.textContent.trim() ??
                '',
            loadCountAfterPhoto: window.__testCast?.getLoadCalls().length ?? 0,
            title:
                document.getElementById('photo-title')?.textContent.trim() ?? ''
        }));

        expect(photoState.loadCountAfterPhoto).toBe(loadCountBeforePhoto);
        expect(photoState.captionVisible).toBe(true);
        expect(photoState.title).toBe('Northern Lights over Tromsø');
        expect(photoState.indexLabel).toBe('1 / 2');
        await expectComputedVisible(page, '#corner-anchor');
        await expectComputedVisible(page, '#corner-lockup');

        await maybeCaptureShot(page, '10-photo-viewer');

        await page.evaluate((apiBaseUrl: string) => {
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'Stop',
                options: {},
                receiverName: 'Living Room TV',
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await page.waitForFunction(() =>
            document.body.classList.contains('waiting')
        );
        await expect.poll(() => server.wsConnections.length).toBeGreaterThan(0);

        server.sendWsJson({
            Data: {
                Data: {
                    GroupName: 'Friday Sci-Fi Night',
                    Participants: ['Alice', 'Bob', 'Living Room TV'],
                    State: 'Waiting'
                },
                GroupId: 'sp-group-1',
                Type: 'GroupJoined'
            },
            MessageType: 'SyncPlayGroupUpdate'
        });

        await page.waitForFunction(() => {
            const lobby = document.getElementById('syncplay-lobby');

            return (
                document.body.classList.contains('syncplay_lobby') &&
                lobby !== null &&
                getComputedStyle(lobby).opacity === '1'
            );
        });

        const syncPlayLobby = await page.evaluate(() => {
            const shimmer = document.querySelector(
                '#syncplay-loader .tn-loader-shimmer'
            );
            const scrim = document.querySelector(
                '#syncplay-lobby .syncPlayScrim'
            );

            return {
                groupName:
                    document
                        .getElementById('syncplay-group-name')
                        ?.textContent.trim() ?? '',
                participants: Array.from(
                    document.querySelectorAll(
                        '#syncplay-participants .syncPlayParticipant'
                    )
                ).map((el) => el.textContent.trim()),
                scrimBg:
                    scrim !== null
                        ? getComputedStyle(scrim).backgroundImage
                        : '',
                shimmerDisplay:
                    shimmer !== null ? getComputedStyle(shimmer).display : '',
                status:
                    document
                        .getElementById('syncplay-status')
                        ?.textContent.trim() ?? ''
            };
        });

        expect(syncPlayLobby.groupName).toBe('Friday Sci-Fi Night');
        expect(syncPlayLobby.participants).toStrictEqual([
            'Alice',
            'Bob',
            'Living Room TV'
        ]);
        expect(syncPlayLobby.status).toBe('Waiting for watch party…');
        expect(syncPlayLobby.shimmerDisplay).toBe('block');
        expect(syncPlayLobby.scrimBg).toContain('linear-gradient(');
        expect(syncPlayLobby.scrimBg).not.toContain('radial-gradient(');
        await expectComputedVisible(page, '#corner-anchor');
        await expectComputedVisible(page, '#corner-lockup');

        await maybeCaptureShot(page, '11-syncplay-lobby');

        await page.evaluate((apiBaseUrl: string) => {
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'PlayNow',
                maxBitrate: 40_000_000,
                options: { items: [{ Id: 'movie-b', Type: 'Movie' }] },
                receiverName: 'Living Room TV',
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await page.waitForFunction(
            (expectedLoadCount: number) =>
                document.body.classList.contains('playback') &&
                (window.__testCast?.getLoadCalls().length ?? 0) ===
                    expectedLoadCount,
            loadCountBeforePhoto + 1
        );

        server.sendWsJson({
            Data: {
                Command: 'Unpause',
                PositionTicks: 600_000_000,
                When: new Date(Date.now() + 3_000).toISOString()
            },
            MessageType: 'SyncPlayCommand'
        });

        await expect(page.locator('#rebuffer-scrim')).not.toHaveClass(/d-none/);
        await expect(page.locator('#rebuffer-capsule')).toHaveClass(
            /capsule-violet/
        );
        await expect(page.locator('#rebuffer-badge')).toHaveText('SYNCPLAY');
        await expect(page.locator('#rebuffer-label')).toHaveText(
            'Syncing with watch party…'
        );
        await expectComputedVisible(page, '#rebuffer-scrim');

        await expectZeroBrowserErrors(diagnostics);
    } finally {
        await server.close();
    }
});

test('v4.4.0 live Chromecast Ultra permanent-buffering regression: mid-playback TIME_UPDATE clears stuck rebuffer scrim without PLAYING event and ignores buffering while paused', async ({
    page
}) => {
    const server = await startTestServer();
    const diagnostics = await attachBrowserDiagnostics(page);

    try {
        await page.clock.install();
        await page.goto(server.receiverUrl, { waitUntil: 'networkidle' });

        await page.evaluate((apiBaseUrl: string) => {
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'PlayNow',
                maxBitrate: 40_000_000,
                options: { items: [{ Id: 'movie-b', Type: 'Movie' }] },
                receiverName: 'Living Room Ultra',
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await page.waitForFunction(() => {
            const loadingOverlay = document.getElementById('loading-overlay');

            return (
                (window.__testCast?.getLoadCalls().length ?? 0) === 1 &&
                document.body.classList.contains('playback') &&
                loadingOverlay !== null &&
                getComputedStyle(loadingOverlay).display === 'none'
            );
        });

        await page.evaluate(() => {
            window.__testCast?.emitTimeUpdate(10);
            window.__testCast?.emitBuffering();
        });

        await page.clock.fastForward(380);
        await expect(page.locator('#rebuffer-scrim')).not.toHaveClass(
            /\bd-none\b/
        );
        await page.evaluate(() => {
            window.__testCast?.emitTimeUpdate(10);
        });

        const stuckBufferingState = await page.evaluate(() => {
            const scrim = document.getElementById('rebuffer-scrim');

            return {
                label:
                    document
                        .getElementById('rebuffer-label')
                        ?.textContent.trim() ?? '',
                scrimDisplay:
                    scrim !== null ? getComputedStyle(scrim).display : '',
                scrimVisible:
                    scrim !== null && !scrim.classList.contains('d-none')
            };
        });

        expect(stuckBufferingState.scrimVisible).toBe(true);
        expect(stuckBufferingState.scrimDisplay).toBe('flex');
        expect(stuckBufferingState.label).toBe('Buffering…');

        await page.evaluate(() => {
            window.__testCast?.emitTimeUpdate(10.5);
        });

        const recoveredState = await page.evaluate(() => {
            const scrim = document.getElementById('rebuffer-scrim');

            return {
                scrimDisplay:
                    scrim !== null ? getComputedStyle(scrim).display : '',
                scrimHidden: scrim?.classList.contains('d-none') ?? false
            };
        });

        expect(recoveredState.scrimHidden).toBe(true);
        expect(recoveredState.scrimDisplay).toBe('none');
        await expectSteadyStatePlaybackGpuAudit(page);

        await page.evaluate(() => {
            window.__testCast?.emitPause();
            window.__testCast?.emitBufferingWhilePaused();
        });

        await page.clock.fastForward(500);

        const pausedBufferingIgnored = await page.evaluate(() => {
            const pauseHud = document.getElementById('pause-hud');
            const scrim = document.getElementById('rebuffer-scrim');

            return {
                pauseVisible:
                    pauseHud !== null && !pauseHud.classList.contains('d-none'),
                scrimDisplay:
                    scrim !== null ? getComputedStyle(scrim).display : '',
                scrimHidden: scrim?.classList.contains('d-none') ?? false
            };
        });

        expect(pausedBufferingIgnored.pauseVisible).toBe(true);
        expect(pausedBufferingIgnored.scrimHidden).toBe(true);
        expect(pausedBufferingIgnored.scrimDisplay).toBe('none');

        await expectZeroBrowserErrors(diagnostics);
    } finally {
        await server.close();
    }
});

test('v4.5.1 WebSocket identity query parameters send percent-encoded ApiKey, deviceId, client=Chromecast, device=Google%20Cast (never +), and app version', async ({
    page
}) => {
    const server = await startTestServer();
    const diagnostics = await attachBrowserDiagnostics(page);

    try {
        await page.goto(server.receiverUrl, { waitUntil: 'networkidle' });

        await page.evaluate((apiBaseUrl: string) => {
            window.__testCast?.sendLegacy({
                accessToken: 'e2e+tok/en=1',
                command: 'PlayNow',
                maxBitrate: 40_000_000,
                options: { items: [{ Id: 'movie-b', Type: 'Movie' }] },
                receiverName: null,
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await page.waitForFunction(
            () =>
                (window.__testCast?.getLoadCalls().length ?? 0) === 1 &&
                document.body.classList.contains('playback')
        );
        await expect.poll(() => server.wsConnections.length).toBe(1);

        const defaultWsUrl = server.wsConnections[0] ?? '';
        const encodedVersion = encodeURIComponent(APP_VERSION);

        expect(defaultWsUrl).toBe(
            `/api/socket?ApiKey=e2e%2Btok%2Fen%3D1&deviceId=phone-sender&client=Chromecast&device=Google%20Cast&version=${encodedVersion}`
        );
        expect(defaultWsUrl).not.toContain('+');

        await page.evaluate((apiBaseUrl: string) => {
            window.__testCast?.sendLegacy({
                accessToken: 'e2e+tok/en=2',
                command: 'PlayNow',
                maxBitrate: 40_000_000,
                options: { items: [{ Id: 'movie-b', Type: 'Movie' }] },
                receiverName: "Emir's TV (4K)!",
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await expect.poll(() => server.wsConnections.length).toBe(2);

        const namedWsUrl = server.wsConnections[1] ?? '';

        expect(namedWsUrl).toBe(
            `/api/socket?ApiKey=e2e%2Btok%2Fen%3D2&deviceId=RW1pcidzIFRWICg0Sykh&client=Chromecast&device=Emir%27s%20TV%20%284K%29%21&version=${encodedVersion}`
        );
        expect(namedWsUrl).not.toContain('+');

        const rawQueryPairs = (namedWsUrl.split('?')[1] ?? '').split('&');

        for (const pair of rawQueryPairs) {
            expect(pair.split('=')[1] ?? '').toMatch(/^[A-Za-z0-9._~%-]+$/);
        }

        server.sendWsJson({ Data: 60, MessageType: 'ForceKeepAlive' });

        await expect
            .poll(() =>
                server.wsReceivedMessages.some(
                    (msg) => isRecord(msg) && msg['MessageType'] === 'KeepAlive'
                )
            )
            .toBe(true);

        await expectZeroBrowserErrors(diagnostics);
    } finally {
        await server.close();
    }
});
