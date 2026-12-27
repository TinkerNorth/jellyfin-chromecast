import { expect, test, type Page } from '@playwright/test';
import {
    attachBrowserDiagnostics,
    expectZeroBrowserErrors,
    extractVideoResolutionBounds,
    isRecord,
    readRecordArray,
    waitForAnimationFrames
} from './helpers';
import { startTestServer, type TestServerHandle } from './testServer';

const FIRST = { Id: 'ep-hevc-4k', Name: 'First', Type: 'Episode' };
const NEXT = { Id: 'ep-2', Name: 'Second', Type: 'Episode' };

/**
 * Boot the built receiver with a 4K30 HEVC and 1080p60 H.264 display.
 * @param page - Chromium page.
 * @param server - Isolated mock Jellyfin server.
 */
async function boot(page: Page, server: TestServerHandle): Promise<void> {
    await page.addInitScript(() => {
        window.__deviceCapsOverride = {
            is_dolby_atmos_supported: false,
            is_dv_supported: false,
            is_hdr_supported: false
        };
        window.__canDisplayTypeOverride = (
            mime,
            codec = '',
            width = 0,
            height = 0,
            fps = 0
        ): boolean => {
            if (mime === 'audio/mp4') {
                return ['flac', 'mp4a.40.2', 'opus'].includes(codec);
            }

            if (mime !== 'video/mp4' || width > 3840 || height > 2160) {
                return false;
            }

            if (codec.startsWith('avc1.')) {
                return (
                    Number.parseInt(codec.slice(-2), 16) <= 42 &&
                    width <= 1920 &&
                    height <= 1080
                );
            }

            if (codec.startsWith('hev1.')) {
                return (
                    Number(/\.L(\d+)\.B0/u.exec(codec)?.[1]) <= 153 &&
                    (fps <= 30 || (width <= 1920 && height <= 1080))
                );
            }

            return codec.length === 0;
        };
    });
    await page.goto(server.receiverUrl, { waitUntil: 'networkidle' });
}

/**
 * Deliver a legacy sender command over the CAF bridge.
 * @param page - Receiver page.
 * @param server - Mock server.
 * @param command - Sender command.
 * @param overrides - Command payload fields.
 */
async function send(
    page: Page,
    server: TestServerHandle,
    command: string,
    overrides: Readonly<Record<string, unknown>> = {}
): Promise<void> {
    await page.evaluate(
        (message) => {
            window.__testCast?.sendLegacy(message);
        },
        {
            accessToken: 'sender-a',
            command,
            options: {},
            receiverName: 'Living Room Ultra',
            serverAddress: server.apiBaseUrl,
            ...overrides
        }
    );
}

/**
 * Wait for the actual media load and playback state, including recovery loads.
 * @param page - Receiver page.
 * @param count - Expected load count.
 */
async function loaded(page: Page, count: number): Promise<void> {
    await page.waitForFunction(
        (n) =>
            window.__testCast?.getLoadCalls().length === n &&
            document.body.classList.contains('playback'),
        count
    );
}

/**
 * Extract only actual outgoing PlaybackInfo bodies for one queue item.
 * @param server - Mock server recording requests.
 * @param id - Requested episode.
 * @returns Validated negotiation request objects.
 */
function requests(
    server: TestServerHandle,
    id: string
): readonly Readonly<Record<string, unknown>>[] {
    return server.requests
        .filter(
            (r) =>
                r.method === 'POST' &&
                r.url.endsWith(`/Items/${id}/PlaybackInfo`)
        )
        .map((r) => r.body)
        .filter(isRecord);
}

/**
 * Assert resolution limits on every HEVC profile with dimensions.
 * @param request - Outgoing playback request.
 * @param width - Expected width cap, or null if HEVC must be absent.
 */
function checkHevc(request: unknown, width: number | null): void {
    if (!isRecord(request) || !isRecord(request['DeviceProfile'])) {
        throw new Error('Missing PlaybackInfo device profile');
    }

    const profile = request['DeviceProfile'];
    const bounds = extractVideoResolutionBounds(
        readRecordArray(profile, 'CodecProfiles'),
        'hevc'
    );
    const codecs = readRecordArray(profile, 'TranscodingProfiles')
        .filter((r) => r['Type'] === 'Video')
        .map((r) => r['VideoCodec']);

    expect(codecs).toContain('h264');
    expect(codecs.includes('hevc')).toBe(width !== null);
    expect([...new Set(bounds.map((b) => b.width))]).toStrictEqual(
        width === null ? [] : [width]
    );
}

for (const transition of [
    'NextTrack',
    'PlayNow',
    'autoplay',
    'prefetched autoplay'
]) {
    test(`HEVC recovery stays on the previous episode through ${transition}`, async ({
        page
    }) => {
        const server = await startTestServer({ customPrefs: {} });
        const diagnostics = await attachBrowserDiagnostics(page);

        try {
            await boot(page, server);
            await send(page, server, 'PlayNow', {
                maxBitrate: 40_000_000,
                options: { items: [FIRST, NEXT] }
            });
            await loaded(page, 1);
            checkHevc(requests(server, FIRST.Id)[0], 3840);
            await page.evaluate(() => window.__testCast?.emitError('905'));
            await loaded(page, 2);
            checkHevc(requests(server, FIRST.Id)[1], null);

            if (transition === 'prefetched autoplay') {
                const done = page.waitForResponse('**/Items/ep-2/PlaybackInfo');

                await page.evaluate(() =>
                    window.__testCast?.emitTimeUpdate(358)
                );
                await (await done).finished();
                await waitForAnimationFrames(page, 2);
            }

            if (transition === 'PlayNow') {
                await send(page, server, 'PlayNow', {
                    options: { items: [NEXT] }
                });
            } else if (transition === 'NextTrack') {
                await send(page, server, 'NextTrack');
            } else {
                await page.evaluate(() =>
                    window.__testCast?.emitMediaFinished('END_OF_STREAM')
                );
            }

            await loaded(page, 3);
            expect(requests(server, NEXT.Id)).toHaveLength(1);

            const actual = requests(server, NEXT.Id)[0];

            checkHevc(actual, 3840);
            await send(page, server, 'PlayNow', {
                options: { items: [NEXT] }
            });
            await loaded(page, 4);
            expect(requests(server, NEXT.Id)[1]).toStrictEqual(actual);
            await expectZeroBrowserErrors(diagnostics);
        } finally {
            await server.close();
        }
    });
}

for (const timing of ['in flight', 'complete']) {
    test(`Preference changes invalidate a prefetch that is ${timing}`, async ({
        page
    }) => {
        const server = await startTestServer({ customPrefs: {} });
        const diagnostics = await attachBrowserDiagnostics(page);

        try {
            await boot(page, server);
            await send(page, server, 'PlayNow', {
                maxBitrate: 40_000_000,
                options: { items: [FIRST, NEXT] }
            });
            await loaded(page, 1);

            const route = '**/Items/ep-2/PlaybackInfo';
            let release: (() => void) | undefined;
            const gate = new Promise<void>((resolve) => {
                release = resolve;
            });

            if (timing === 'in flight') {
                await page.route(
                    route,
                    async (r) => {
                        const response = await r.fetch();

                        await gate;
                        await r.fulfill({ response });
                    },
                    { times: 1 }
                );
            }

            const settled =
                timing === 'in flight'
                    ? page.waitForEvent('requestfailed', (request) =>
                          request.url().endsWith('/Items/ep-2/PlaybackInfo')
                      )
                    : page.waitForEvent('requestfinished', (request) =>
                          request.url().endsWith('/Items/ep-2/PlaybackInfo')
                      );

            await page.evaluate(() => window.__testCast?.emitTimeUpdate(358));
            await expect.poll(() => requests(server, NEXT.Id).length).toBe(1);

            if (timing === 'complete') {
                await settled;
            }

            checkHevc(requests(server, NEXT.Id)[0], 3840);
            await waitForAnimationFrames(page, 2);
            await page.evaluate(() =>
                window.__testCast?.sendTinkerNorth({
                    command: 'UpdatePreferences',
                    preferences: { maxResolutionCap: '1080p' }
                })
            );
            release?.();
            await settled;
            await page.evaluate(() =>
                window.__testCast?.emitMediaFinished('END_OF_STREAM')
            );
            await loaded(page, 2);
            expect(requests(server, NEXT.Id)).toHaveLength(2);
            checkHevc(requests(server, NEXT.Id)[1], 1920);
            await expectZeroBrowserErrors(diagnostics);
        } finally {
            await server.close();
        }
    });
}

test('Named TV settings supersede anonymous settings and both sender and saved ceilings apply', async ({
    page
}) => {
    const server = await startTestServer({
        customPrefs: {
            deviceProfiles: JSON.stringify({
                'living room ultra': { maxResolutionCap: '4k' }
            }),
            maxBitrateCap: '12000000',
            maxResolutionCap: '1080p'
        }
    });
    const diagnostics = await attachBrowserDiagnostics(page);

    try {
        await boot(page, server);

        const anonymous = page.waitForResponse(
            (r) =>
                r.url().includes('/DisplayPreferences/') &&
                r.request().method() === 'GET'
        );

        await send(page, server, 'Identify', { receiverName: null });
        await (await anonymous).finished();
        await waitForAnimationFrames(page, 2);

        const options = { items: [FIRST] };

        await send(page, server, 'PlayNow', {
            maxBitrate: 80_000_000,
            options
        });
        await loaded(page, 1);

        const first = requests(server, FIRST.Id)[0];

        checkHevc(first, 3840);
        expect(first).toMatchObject({
            DeviceProfile: { MaxStreamingBitrate: 12_000_000 },
            MaxStreamingBitrate: 12_000_000
        });
        await send(page, server, 'PlayNow', { maxBitrate: 4_000_000, options });
        await loaded(page, 2);
        expect(requests(server, FIRST.Id)[1]).toMatchObject({
            MaxStreamingBitrate: 4_000_000
        });

        const stopped = page.waitForResponse('**/Sessions/Playing/Stopped');

        await send(page, server, 'Stop');
        await stopped;
        await send(page, server, 'PlayNow', {
            accessToken: 'sender-b',
            options
        });
        await loaded(page, 3);
        expect(requests(server, FIRST.Id)[2]).toStrictEqual(first);
        await expectZeroBrowserErrors(diagnostics);
    } finally {
        await server.close();
    }
});

test('Network retry preserves the entire pending downgrade and resume request', async ({
    page
}) => {
    const server = await startTestServer();
    const diagnostics = await attachBrowserDiagnostics(page);

    try {
        await boot(page, server);
        await send(page, server, 'PlayNow', {
            maxBitrate: 40_000_000,
            options: { items: [FIRST] }
        });
        await loaded(page, 1);

        let failed: unknown;

        await page.route(
            '**/Items/ep-hevc-4k/PlaybackInfo',
            async (route) => {
                failed = route.request().postDataJSON();
                await route.abort('failed');
            },
            { times: 1 }
        );
        await page.evaluate(() => {
            window.__testCast?.emitTimeUpdate(43);
            window.__testCast?.emitError('905');
        });
        await loaded(page, 2);
        checkHevc(failed, null);
        expect(failed).toMatchObject({
            MediaSourceId: 'src-ep-hevc-4k',
            StartTimeTicks: 430_000_000
        });
        expect(requests(server, FIRST.Id)[1]).toStrictEqual(failed);
        expect(diagnostics.pageErrors).toStrictEqual([]);
        expect(await diagnostics.getCspViolations()).toStrictEqual([]);
        expect(
            diagnostics.consoleErrors.filter(
                (message) => !message.includes('net::ERR_FAILED')
            )
        ).toStrictEqual([]);
    } finally {
        await server.close();
    }
});

test('A late decoder error cannot replace the new selection during item lookup', async ({
    page
}) => {
    const server = await startTestServer();
    const diagnostics = await attachBrowserDiagnostics(page);

    try {
        await boot(page, server);
        await send(page, server, 'PlayNow', {
            maxBitrate: 40_000_000,
            options: { items: [FIRST] }
        });
        await loaded(page, 1);
        await page.route(
            '**/Items/ep-2',
            async (route) => {
                await page.evaluate(() => window.__testCast?.emitError('905'));
                await route.continue();
            },
            { times: 1 }
        );
        await send(page, server, 'PlayNow', { options: { items: [NEXT] } });
        await loaded(page, 2);
        expect(requests(server, FIRST.Id)).toHaveLength(1);
        checkHevc(requests(server, NEXT.Id)[0], 3840);
        await expectZeroBrowserErrors(diagnostics);
    } finally {
        await server.close();
    }
});
