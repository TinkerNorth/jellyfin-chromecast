import { expect, test } from '@playwright/test';
import {
    attachBrowserDiagnostics,
    expectComputedVisible,
    expectZeroBrowserErrors,
    expectZeroStoredAuthTokens,
    inspectSubtitleCanvasPixels,
    isRecord,
    readRecordArray,
    readStatsCard,
    waitForAnimationFrames
} from './helpers';
import { startTestServer } from './testServer';

test('v4.0.0 video intelligence: surround/subtitle capabilities, codec badges, intro auto-skip, canvas ASS subtitles, trickplay preview, and gapless up-next prefetch', async ({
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

        await page.waitForFunction(
            () => (window.__testCast?.getLoadCalls().length ?? 0) === 1
        );

        const ep1PlaybackReq = server.requests.find(
            (r) =>
                r.method === 'POST' &&
                r.url.startsWith('/api/Items/ep-1/PlaybackInfo')
        );
        const playbackBody = isRecord(ep1PlaybackReq?.body)
            ? ep1PlaybackReq.body
            : null;
        const deviceProfile =
            playbackBody !== null && isRecord(playbackBody['DeviceProfile'])
                ? playbackBody['DeviceProfile']
                : null;
        const transcodingProfiles =
            deviceProfile !== null
                ? readRecordArray(deviceProfile, 'TranscodingProfiles')
                : [];
        const subtitleProfiles =
            deviceProfile !== null
                ? readRecordArray(deviceProfile, 'SubtitleProfiles')
                : [];
        const hlsFmp4Profile = transcodingProfiles.find(
            (profile) =>
                profile['Type'] === 'Video' &&
                profile['Protocol'] === 'hls' &&
                profile['Container'] === 'mp4'
        );
        const hlsAudioCodec =
            typeof hlsFmp4Profile?.['AudioCodec'] === 'string'
                ? hlsFmp4Profile['AudioCodec']
                : '';

        expect(hlsAudioCodec.startsWith('eac3,ac3,aac')).toBe(true);
        expect(
            subtitleProfiles.some(
                (profile) =>
                    profile['Format'] === 'pgssub' &&
                    profile['Method'] === 'External'
            )
        ).toBe(true);
        expect(
            subtitleProfiles.some(
                (profile) =>
                    profile['Format'] === 'ass' &&
                    profile['Method'] === 'External'
            )
        ).toBe(true);

        const initialPlaybackView = await page.evaluate(() => {
            const badgesContainer = document.getElementById('media-badges');
            const badges = Array.from(
                document.querySelectorAll('#media-badges .mediaBadge')
            ).map((el) => el.textContent);
            const loadedTracks =
                window.__testCast?.getLoadCalls()[0]?.media?.tracks ?? [];

            return {
                badges,
                badgesVisible:
                    badgesContainer !== null &&
                    !badgesContainer.classList.contains('d-none'),
                loadedTracks,
                queueLength: window.__testCast?.getQueueItems().length ?? 0
            };
        });

        expect(initialPlaybackView.badgesVisible).toBe(true);
        expect(initialPlaybackView.badges).toContain('4K');
        expect(initialPlaybackView.badges).toContain('HDR10');
        expect(initialPlaybackView.badges).toContain('HEVC');
        expect(initialPlaybackView.badges).toContain('5.1 E-AC-3');
        expect(initialPlaybackView.badges).toContain('Direct Play');
        expect(initialPlaybackView.queueLength).toBe(2);
        expect(initialPlaybackView.loadedTracks).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    name: 'English (ASS)',
                    trackId: 3,
                    type: 'TEXT'
                }),
                expect.objectContaining({
                    name: 'English 5.1 E-AC-3',
                    trackId: 1,
                    type: 'AUDIO'
                })
            ])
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
        await expect
            .poll(() =>
                server.requests.some(
                    (r) =>
                        r.method === 'GET' &&
                        r.url.includes('/DisplayPreferences/usersettings')
                )
            )
            .toBe(true);

        await expect
            .poll(async () => {
                const seekCalls = await page.evaluate(() => {
                    const existing = window.__testCast?.getSeekCalls() ?? [];

                    if (!existing.includes(60)) {
                        window.__testCast?.emitTimeUpdate(15);
                    }

                    return window.__testCast?.getSeekCalls() ?? [];
                });

                return seekCalls.includes(60);
            })
            .toBe(true);

        const skipToast = await page.evaluate(() => {
            const toast = document.getElementById('segment-toast');

            return {
                text: toast?.textContent ?? '',
                visible: toast !== null && !toast.classList.contains('d-none')
            };
        });

        expect(skipToast.visible).toBe(true);
        expect(skipToast.text).toBe('Skipped Intro');
        await expectComputedVisible(page, '#segment-toast');

        await page.evaluate((apiBaseUrl: string) => {
            window.__testCast?.emitTimeUpdate(120);
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'SetSubtitleStreamIndex',
                options: { index: 3 },
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await expect
            .poll(() =>
                server.requests.some(
                    (r) =>
                        r.method === 'GET' && r.url.includes('/subs/ep-1.ass')
                )
            )
            .toBe(true);

        await expect
            .poll(async () =>
                page.evaluate(() => {
                    window.__testCast?.emitTimeUpdate(121);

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

        const afterAssSub = await page.evaluate(() => ({
            activeTracks: window.__testCast?.getActiveTrackIds() ?? [],
            loadCount: window.__testCast?.getLoadCalls().length ?? 0
        }));

        expect(afterAssSub.loadCount).toBe(1);
        expect(afterAssSub.activeTracks).toStrictEqual([]);

        await page.evaluate((apiBaseUrl: string) => {
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'Seek',
                options: { position: 150 },
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await expect(page.locator('#trickplay-preview')).not.toHaveClass(
            /d-none/
        );

        const trickplayReq = server.requests.find(
            (r) => r.method === 'GET' && r.url.includes('/Trickplay/')
        );

        expect(trickplayReq).toBeDefined();
        expect(trickplayReq?.url).toContain(
            '/Videos/ep-1/Trickplay/320/0.jpg?mediaSourceId=src-ep-1'
        );
        expect(trickplayReq?.url).not.toContain('api_key');
        expect(trickplayReq?.authorization).toMatch(/^MediaBrowser /);
        expect(trickplayReq?.authorization).toContain('Token="e2e-token"');

        const trickplayCheck = await page.evaluate(() => {
            const preview = document.getElementById('trickplay-preview');

            return {
                backgroundImage: preview?.style.backgroundImage ?? '',
                chapterLabel:
                    document.getElementById('trickplay-chapter')?.textContent ??
                    '',
                height: preview?.style.height ?? '',
                seekCalls: window.__testCast?.getSeekCalls() ?? [],
                timeLabel:
                    document.getElementById('trickplay-time')?.textContent ??
                    '',
                visible:
                    preview !== null && !preview.classList.contains('d-none'),
                width: preview?.style.width ?? ''
            };
        });

        expect(trickplayCheck.visible).toBe(true);
        expect(trickplayCheck.backgroundImage).toMatch(
            /^url\("blob:http:\/\/127\.0\.0\.1:/
        );
        expect(trickplayCheck.chapterLabel).toBe('Act One');
        expect(trickplayCheck.timeLabel).toBe('2:30');
        expect(trickplayCheck.width).toBe('320px');
        expect(trickplayCheck.height).toBe('180px');
        expect(trickplayCheck.seekCalls).toContain(150);
        await expectComputedVisible(page, '#trickplay-preview');

        const ep2PrefetchResponsePromise = page.waitForResponse(
            (res) =>
                res.request().method() === 'POST' &&
                res.url().includes('/api/Items/ep-2/PlaybackInfo') &&
                res.status() === 200
        );

        await page.evaluate(() => {
            window.__testCast?.emitTimeUpdate(340);
        });

        const upNextView = await page.evaluate(() => {
            const overlay = document.getElementById('up-next-overlay');

            return {
                countdown:
                    document.getElementById('up-next-countdown')?.textContent ??
                    '',
                subtitle:
                    document.getElementById('up-next-subtitle')?.textContent ??
                    '',
                title:
                    document.getElementById('up-next-title')?.textContent ?? '',
                visible:
                    overlay !== null && !overlay.classList.contains('d-none')
            };
        });

        expect(upNextView.visible).toBe(true);
        expect(upNextView.title).toContain('Into the Nebula');
        expect(upNextView.subtitle).toBe('Cosmic Frontier');
        expect(upNextView.countdown).toBe('Up Next in 20s');
        await expectComputedVisible(page, '#up-next-overlay');

        await ep2PrefetchResponsePromise;
        await waitForAnimationFrames(page, 2);

        const ep2PlaybackCountBeforeEnd = server.requests.filter(
            (r) =>
                r.method === 'POST' &&
                r.url.startsWith('/api/Items/ep-2/PlaybackInfo')
        ).length;

        await page.evaluate(() => {
            window.__testCast?.emitMediaFinished('END_OF_STREAM');
        });

        await page.waitForFunction(
            () => (window.__testCast?.getLoadCalls().length ?? 0) === 2
        );

        const afterGaplessAdvance = await page.evaluate(() => ({
            bodyClass: document.body.className,
            loadedId:
                window.__testCast?.getLoadCalls()[1]?.media?.customData?.itemId
        }));

        expect(afterGaplessAdvance.bodyClass).toBe('playback');
        expect(afterGaplessAdvance.loadedId).toBe('ep-2');
        expect(
            server.requests.filter(
                (r) =>
                    r.method === 'POST' &&
                    r.url.startsWith('/api/Items/ep-2/PlaybackInfo')
            ).length
        ).toBe(ep2PlaybackCountBeforeEnd);

        await expectZeroBrowserErrors(diagnostics);
    } finally {
        await server.close();
    }
});

test('v4.0.0 music now playing: FLAC badge, synchronized LRC lyrics, and TinkerNorth namespace telemetry stats', async ({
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
                        { Id: 'track-1', MediaType: 'Audio', Type: 'Audio' }
                    ]
                },
                receiverName: 'Living Room TV',
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await page.waitForFunction(
            () => (window.__testCast?.getLoadCalls().length ?? 0) === 1
        );

        await page.waitForFunction(
            () =>
                document.getElementById('music-lyric-active')?.textContent ===
                'First verse begins'
        );

        const initialMusicView = await page.evaluate(() => {
            const overlay = document.getElementById('music-overlay');
            const badge = document.getElementById('music-badge');

            return {
                album:
                    document.getElementById('music-album')?.textContent ?? '',
                artist:
                    document.getElementById('music-artist')?.textContent ?? '',
                badgeText: badge?.textContent ?? '',
                badgeVisible:
                    badge !== null && !badge.classList.contains('d-none'),
                bodyClass: document.body.className,
                duration:
                    document.getElementById('music-duration')?.textContent ??
                    '',
                overlayDisplay:
                    overlay !== null ? getComputedStyle(overlay).display : '',
                overlayPointerEvents:
                    overlay !== null
                        ? getComputedStyle(overlay).pointerEvents
                        : '',
                title: document.getElementById('music-title')?.textContent ?? ''
            };
        });

        expect(initialMusicView.bodyClass).toBe('music');
        expect(initialMusicView.overlayDisplay).toBe('block');
        expect(initialMusicView.overlayPointerEvents).toBe('none');
        expect(initialMusicView.title).toBe('Starlight Overture');
        expect(initialMusicView.artist).toBe('Nova Ensemble');
        expect(initialMusicView.album).toBe('Midnight Echoes');
        expect(initialMusicView.badgeVisible).toBe(true);
        expect(initialMusicView.badgeText).toContain('FLAC');
        expect(initialMusicView.badgeText).toContain('24-bit');
        expect(initialMusicView.badgeText).toContain('96 kHz');
        expect(initialMusicView.duration).toBe('04:00');

        await page.evaluate(() => {
            window.__testCast?.emitTimeUpdate(12);
        });

        const syncedLyrics = await page.evaluate(() => ({
            active:
                document.getElementById('music-lyric-active')?.textContent ??
                '',
            next:
                document.getElementById('music-lyric-next')?.textContent ?? '',
            position:
                document.getElementById('music-position')?.textContent ?? '',
            prev: document.getElementById('music-lyric-prev')?.textContent ?? ''
        }));

        expect(syncedLyrics.prev).toBe('First verse begins');
        expect(syncedLyrics.active).toBe('Chorus shines bright');
        expect(syncedLyrics.next).toBe('Bridge fades away');
        expect(syncedLyrics.position).toBe('00:12');

        await page.evaluate(() => {
            window.__testCast?.sendTinkerNorth({ command: 'ToggleStats' });
            window.__testCast?.emitTimeUpdate(12.5);
        });

        await page.waitForFunction(() => {
            const statsEl = document.getElementById('stats-overlay');

            if (statsEl === null || statsEl.classList.contains('d-none')) {
                return false;
            }

            const text = statsEl.textContent;

            return text.includes('35.0 Mbps') && text.includes('1 / 600');
        });

        const statsCard = await readStatsCard(page);

        expect(statsCard.visible).toBe(true);
        expect(statsCard.hasHeader).toBe(true);
        expect(statsCard.hasGrid).toBe(true);
        expect(statsCard.methodBadge).toBe('DirectPlay');
        expect(statsCard.rows['Audio']).toContain('FLAC');
        expect(statsCard.rows['Bitrate']).toContain('35.0 Mbps');
        expect(statsCard.rows['Dropped']).toBe('1 / 600');
        expect(statsCard.rows['Stalls']).toBe('0');
        expect(statsCard.rows['Subtitle']).toBe('Off');
        expect(statsCard.rows['TV Output']).toBe(
            '3840\u00d72160 • Dolby Vision • Surround'
        );
        await expectComputedVisible(page, '#top-left-stack');
        await expectComputedVisible(page, '#stats-overlay');

        await expectZeroBrowserErrors(diagnostics);
    } finally {
        await server.close();
    }
});

test('v4.4.0 lazy external WebVTT rendering on #subtitle-canvas, zero eager fetches for inactive tracks, HDR subtitle dimming, and receiver style overrides', async ({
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
                            Id: 'movie-vtt-hdr',
                            Name: 'HDR Multi-Sub Feature',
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

        const trackAudit = await page.evaluate(() => {
            const tracks =
                window.__testCast?.getLoadCalls()[0]?.media?.tracks ?? [];
            const textTracks = tracks.filter((track) => track.type === 'TEXT');

            return {
                activeTrackIds: window.__testCast?.getActiveTrackIds() ?? [],
                sideloadedTrackCount: textTracks.filter(
                    (track) => typeof track.trackContentId === 'string'
                ).length,
                textTrackCount: textTracks.length
            };
        });

        expect(trackAudit.textTrackCount).toBe(12);
        expect(trackAudit.sideloadedTrackCount).toBe(0);
        expect(trackAudit.activeTrackIds).toStrictEqual([]);

        const activeCanvasGate = await page.evaluate(() => {
            const canvas = document.getElementById('subtitle-canvas');

            return {
                canvasDisplay:
                    canvas !== null ? getComputedStyle(canvas).display : '',
                hasClientSubtitle: document.body.classList.contains(
                    'has-client-subtitle'
                )
            };
        });

        expect(activeCanvasGate.hasClientSubtitle).toBe(true);
        expect(activeCanvasGate.canvasDisplay).toBe('block');

        await expect
            .poll(async () => {
                await page.evaluate(() => {
                    window.__testCast?.emitTimeUpdate(10);
                });

                const metrics = await inspectSubtitleCanvasPixels(page);

                return metrics.opaquePixelCount;
            })
            .toBeGreaterThan(200);

        const vttRequestsAfterLoad = server.requests
            .filter((r) => r.method === 'GET' && r.url.endsWith('.vtt'))
            .map((r) => r.url);

        expect(vttRequestsAfterLoad).toStrictEqual([
            '/api/subs/vtt-multi-5.vtt'
        ]);

        const dimmedHdrMetrics = await inspectSubtitleCanvasPixels(page);

        expect(dimmedHdrMetrics.opaquePixelCount).toBeGreaterThan(200);
        expect(dimmedHdrMetrics.maxR).toBeGreaterThanOrEqual(165);
        expect(dimmedHdrMetrics.maxR).toBeLessThanOrEqual(200);

        await page.evaluate(() => {
            window.__testCast?.sendTinkerNorth({
                command: 'PreviewPreferences',
                options: { subtitleHdrDimming: false }
            });
        });

        await expect
            .poll(async () => (await inspectSubtitleCanvasPixels(page)).maxR)
            .toBeGreaterThanOrEqual(245);

        const undimmedWhiteMetrics = await inspectSubtitleCanvasPixels(page);

        await page.evaluate(() => {
            window.__testCast?.sendTinkerNorth({
                command: 'PreviewPreferences',
                options: {
                    subtitleBgOpacity: 75,
                    subtitleEdgeStyle: 'uniform',
                    subtitleFontSize: 'extralarge',
                    subtitleHdrDimming: false,
                    subtitleOverrideMode: 'override',
                    subtitleTextColor: '#FFE066'
                }
            });
        });

        await expect
            .poll(
                async () =>
                    (await inspectSubtitleCanvasPixels(page)).yellowPixelCount
            )
            .toBeGreaterThan(100);

        const overrideYellowMetrics = await inspectSubtitleCanvasPixels(page);

        expect(overrideYellowMetrics.maxR).toBeGreaterThanOrEqual(240);
        expect(overrideYellowMetrics.maxG).toBeGreaterThanOrEqual(205);
        expect(overrideYellowMetrics.darkBoxPixelCount).toBeGreaterThan(200);
        expect(overrideYellowMetrics.bboxHeight).toBeGreaterThan(
            undimmedWhiteMetrics.bboxHeight
        );

        await page.evaluate(() => {
            window.__testCast?.sendTinkerNorth({
                command: 'PreviewPreferences',
                options: { subtitleHdrDimming: true }
            });
        });

        await expect
            .poll(async () => (await inspectSubtitleCanvasPixels(page)).maxR)
            .toBeLessThanOrEqual(200);

        const dimmedYellowMetrics = await inspectSubtitleCanvasPixels(page);

        expect(dimmedYellowMetrics.yellowPixelCount).toBeGreaterThan(100);

        await page.evaluate((apiBaseUrl: string) => {
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'SetSubtitleStreamIndex',
                options: { index: 9 },
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await expect
            .poll(() =>
                server.requests
                    .filter((r) => r.method === 'GET' && r.url.endsWith('.vtt'))
                    .map((r) => r.url)
            )
            .toStrictEqual([
                '/api/subs/vtt-multi-5.vtt',
                '/api/subs/vtt-multi-9.vtt'
            ]);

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

        const disabledCanvasDisplay = await page.evaluate(() => {
            const canvas = document.getElementById('subtitle-canvas');

            return canvas !== null ? getComputedStyle(canvas).display : '';
        });

        expect(disabledCanvasDisplay).toBe('none');

        await expectZeroBrowserErrors(diagnostics);
    } finally {
        await server.close();
    }
});

test('v4.5.0 live subtitle sync offset (], WebSocket SendString, [, \\) shifts canvas WebVTT cues, pause badge, Nerd Stats, and persists crash-surviving localStorage breadcrumbs across reload', async ({
    page
}) => {
    const server = await startTestServer();
    const diagnostics = await attachBrowserDiagnostics(page);

    try {
        await page.goto(server.receiverUrl, { waitUntil: 'networkidle' });

        await page.keyboard.press(']');
        await expect(page.locator('#osd-toast')).toHaveClass(/d-none/);
        expect(
            await page.evaluate(() =>
                window.localStorage.getItem('tinkernorth:breadcrumbs:v1')
            )
        ).toBeNull();

        await page.evaluate((apiBaseUrl: string) => {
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
                document.body.classList.contains('playback') &&
                loadingOverlay !== null &&
                getComputedStyle(loadingOverlay).display === 'none'
            );
        });

        await expect.poll(() => server.wsConnections.length).toBeGreaterThan(0);

        await expect
            .poll(async () => {
                await page.evaluate(() => {
                    window.__testCast?.emitTimeUpdate(10);
                });

                const metrics = await inspectSubtitleCanvasPixels(page);

                return metrics.opaquePixelCount;
            })
            .toBeGreaterThan(200);

        await page.evaluate(() => {
            window.__testCast?.emitTimeUpdate(4.6);
        });
        await expect
            .poll(
                async () =>
                    (await inspectSubtitleCanvasPixels(page)).opaquePixelCount
            )
            .toBe(0);

        await page.keyboard.press(']');

        await expect(page.locator('#osd-toast')).not.toHaveClass(/d-none/);
        await expect(page.locator('#osd-toast-label')).toHaveText(
            'Subtitle sync: +0.5s'
        );
        await expect
            .poll(
                async () =>
                    (await inspectSubtitleCanvasPixels(page)).opaquePixelCount
            )
            .toBeGreaterThan(200);

        server.sendWsJson({
            Data: {
                Arguments: {
                    String: JSON.stringify({
                        deltaMs: 500,
                        tinkernorth: 'SetSubtitleOffset'
                    })
                },
                Name: 'SendString'
            },
            MessageType: 'GeneralCommand'
        });

        await expect(page.locator('#osd-toast-label')).toHaveText(
            'Subtitle sync: +1.0s'
        );

        await page.evaluate(() => {
            window.__testCast?.emitTimeUpdate(4.2);
        });
        await expect
            .poll(
                async () =>
                    (await inspectSubtitleCanvasPixels(page)).opaquePixelCount
            )
            .toBeGreaterThan(200);

        await page.keyboard.press('[');

        await expect(page.locator('#osd-toast-label')).toHaveText(
            'Subtitle sync: +0.5s'
        );
        await expect
            .poll(
                async () =>
                    (await inspectSubtitleCanvasPixels(page)).opaquePixelCount
            )
            .toBe(0);

        await page.evaluate(() => {
            window.__testCast?.emitTimeUpdate(4.6);
            window.__testCast?.emitPause();
        });

        await expect(page.locator('#pause-sub-offset')).not.toHaveClass(
            /d-none/
        );
        await expect(page.locator('#pause-sub-offset')).toHaveText(
            'Subtitle sync: +0.5s'
        );

        await page.keyboard.press('i');
        await expect(page.locator('#stats-overlay')).not.toHaveClass(/d-none/);

        const statsWithOffset = await readStatsCard(page);

        expect(statsWithOffset.visible).toBe(true);
        expect(statsWithOffset.rows['Subtitle Sync']).toBe('+0.5s');

        await page.keyboard.press('\\');

        await expect(page.locator('#osd-toast-label')).toHaveText(
            'Subtitle sync: 0.0s'
        );
        await expect(page.locator('#pause-sub-offset')).toHaveClass(/d-none/);
        await expect
            .poll(
                async () =>
                    (await inspectSubtitleCanvasPixels(page)).opaquePixelCount
            )
            .toBe(0);

        const statsAfterReset = await readStatsCard(page);

        expect(statsAfterReset.rows['Subtitle Sync']).toBeUndefined();

        const storedBreadcrumbsRaw = await page.evaluate(() =>
            window.localStorage.getItem('tinkernorth:breadcrumbs:v1')
        );

        expect(storedBreadcrumbsRaw).not.toBeNull();
        expect(storedBreadcrumbsRaw).not.toContain('HDR Multi-Sub Feature');

        const storedBreadcrumbs: unknown = JSON.parse(
            storedBreadcrumbsRaw ?? '[]'
        );

        expect(Array.isArray(storedBreadcrumbs)).toBe(true);
        expect(
            Array.isArray(storedBreadcrumbs) &&
                storedBreadcrumbs.some(
                    (entry) =>
                        isRecord(entry) &&
                        entry['kind'] === 'playback_ready' &&
                        entry['detail'] === 'DirectPlay'
                )
        ).toBe(true);
        expect(
            Array.isArray(storedBreadcrumbs) &&
                storedBreadcrumbs.some(
                    (entry) =>
                        isRecord(entry) &&
                        entry['kind'] === 'subtitle_sync' &&
                        entry['detail'] === '+1.0s'
                )
        ).toBe(true);

        await expectZeroStoredAuthTokens(page);
        expect(await diagnostics.getCspViolations()).toStrictEqual([]);

        await page.evaluate(() => {
            window.sessionStorage.clear();
        });
        await page.reload({ waitUntil: 'networkidle' });

        const postReloadStorage = await page.evaluate(() => ({
            localBreadcrumbs: window.localStorage.getItem(
                'tinkernorth:breadcrumbs:v1'
            ),
            sessionLength: window.sessionStorage.length
        }));

        expect(postReloadStorage.sessionLength).toBe(0);
        expect(postReloadStorage.localBreadcrumbs).not.toBeNull();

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
            () =>
                (window.__testCast?.getLoadCalls().length ?? 0) === 1 &&
                document.body.classList.contains('playback')
        );

        await page.keyboard.press(']');
        await expect(page.locator('#osd-toast')).toHaveClass(/d-none/);

        await page.keyboard.press('i');
        await expect(page.locator('#stats-overlay')).not.toHaveClass(/d-none/);
        await expect(page.locator('#stats-breadcrumbs')).not.toHaveClass(
            /d-none/
        );

        const persistedTrailTexts = await page.evaluate(() =>
            Array.from(
                document.querySelectorAll('#stats-breadcrumbs .breadcrumbItem')
            ).map((el) => el.textContent.trim())
        );

        expect(persistedTrailTexts.length).toBeGreaterThan(0);
        expect(
            persistedTrailTexts.some((line) =>
                line.includes('subtitle_sync: 0.0s')
            )
        ).toBe(true);
        expect(
            persistedTrailTexts.some((line) =>
                line.includes('playback_ready: DirectPlay')
            )
        ).toBe(true);
        expect(persistedTrailTexts.join('\n')).not.toContain(
            'HDR Multi-Sub Feature'
        );
        expect(persistedTrailTexts.join('\n')).not.toContain('Movie B');

        const postReloadBreadcrumbsRaw = await page.evaluate(
            () =>
                window.localStorage.getItem('tinkernorth:breadcrumbs:v1') ?? ''
        );

        expect(postReloadBreadcrumbsRaw).not.toContain('HDR Multi-Sub Feature');
        expect(postReloadBreadcrumbsRaw).not.toContain('Movie B');

        await expectZeroStoredAuthTokens(page);
        await expectZeroBrowserErrors(diagnostics);
    } finally {
        await server.close();
    }
});
