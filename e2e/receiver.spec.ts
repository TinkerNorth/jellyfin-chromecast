import {
    createServer,
    type IncomingMessage,
    type Server,
    type ServerResponse
} from 'node:http';
import { readFileSync } from 'node:fs';
import { extname, join, resolve as resolvePath } from 'node:path';
import { expect, test } from '@playwright/test';

interface RecordedApiRequest {
    readonly body: unknown;
    readonly method: string;
    readonly url: string;
}

interface TestServerHandle {
    readonly apiBaseUrl: string;
    readonly close: () => Promise<void>;
    readonly receiverUrl: string;
    readonly requests: RecordedApiRequest[];
}

const DIST_DIR = resolvePath(process.cwd(), 'dist');

const MIME_TYPES: Record<string, string> = {
    '.css': 'text/css; charset=utf-8',
    '.html': 'text/html; charset=utf-8',
    '.ico': 'image/x-icon',
    '.js': 'application/javascript; charset=utf-8',
    '.png': 'image/png',
    '.svg': 'image/svg+xml'
};

const CAF_BROWSER_STUB = `
(() => {
    const playerListeners = new Map();
    const systemListeners = new Map();
    const customListeners = new Map();
    const interceptors = new Map();
    const sentMessages = [];
    const loadCalls = [];
    const stopCalls = [];
    let currentTimeSec = 0;
    let mediaInfo = null;
    let playerState = 'IDLE';
    let loadedTracks = [];
    let activeTrackIds = [];

    const emitPlayer = (type, payload = {}) => {
        const event = { type, ...payload };
        for (const fn of [...(playerListeners.get(type) ?? [])]) {
            fn(event);
        }
    };

    const textTracksManager = {
        getActiveIds: () => [...activeTrackIds],
        getTrackById: (id) => loadedTracks.find((t) => t.trackId === id),
        getTracks: () => [...loadedTracks],
        setActiveByIds: (ids) => {
            activeTrackIds = ids ? [...ids] : [];
        },
        setTextTrackStyle: () => {}
    };

    const playerManager = {
        addEventListener: (type, fn) => {
            const types = Array.isArray(type) ? type : [type];
            for (const t of types) {
                if (!playerListeners.has(t)) playerListeners.set(t, new Set());
                playerListeners.get(t).add(fn);
            }
        },
        getCurrentTimeSec: () => currentTimeSec,
        getMediaInformation: () => mediaInfo,
        getPlayerState: () => playerState,
        getTextTracksManager: () => textTracksManager,
        load: async (req) => {
            const hadMedia = mediaInfo !== null;
            const prevTime = currentTimeSec;
            loadCalls.push(req);
            if (hadMedia) {
                emitPlayer('ABORT');
                emitPlayer('MEDIA_FINISHED', {
                    currentMediaTime: prevTime,
                    endedReason: 'INTERRUPTED'
                });
            }
            mediaInfo = req.media ?? null;
            currentTimeSec = req.currentTime ?? 0;
            loadedTracks = req.media?.tracks ?? [];
            activeTrackIds = [];
            playerState = 'BUFFERING';
            emitPlayer('PLAYER_LOADING', { media: mediaInfo });
            emitPlayer('BUFFERING', { isBuffering: true });
            emitPlayer('PLAYER_LOAD_COMPLETE', { media: mediaInfo });
            if (req.autoplay !== false) {
                playerState = 'PLAYING';
                emitPlayer('PLAY', { currentMediaTime: currentTimeSec });
                emitPlayer('PLAYING', { currentMediaTime: currentTimeSec });
            }
        },
        pause: () => {
            playerState = 'PAUSED';
            emitPlayer('PAUSE', { currentMediaTime: currentTimeSec });
        },
        play: () => {
            playerState = 'PLAYING';
            emitPlayer('PLAY', { currentMediaTime: currentTimeSec });
            emitPlayer('PLAYING', { currentMediaTime: currentTimeSec });
        },
        removeEventListener: (type, fn) => {
            const types = Array.isArray(type) ? type : [type];
            for (const t of types) {
                playerListeners.get(t)?.delete(fn);
            }
        },
        seek: (time) => {
            currentTimeSec = time;
        },
        setMediaInformation: (info) => {
            mediaInfo = info;
        },
        setMessageInterceptor: (type, fn) => {
            if (fn === null) interceptors.delete(type);
            else interceptors.set(type, fn);
        },
        stop: () => {
            const t = currentTimeSec;
            stopCalls.push(t);
            playerState = 'IDLE';
            emitPlayer('MEDIA_FINISHED', {
                currentMediaTime: t,
                endedReason: 'STOPPED'
            });
        }
    };

    const context = {
        addCustomMessageListener: (ns, fn) => {
            if (!customListeners.has(ns)) customListeners.set(ns, new Set());
            customListeners.get(ns).add(fn);
        },
        addEventListener: (type, fn) => {
            const types = Array.isArray(type) ? type : [type];
            for (const t of types) {
                if (!systemListeners.has(t)) systemListeners.set(t, new Set());
                systemListeners.get(t).add(fn);
            }
        },
        canDisplayType: (mime, codec) =>
            mime === 'video/mp4' && (!codec || codec.startsWith('avc1')),
        getDeviceCapabilities: () => ({
            display_supported: true,
            is_hdr_supported: false
        }),
        getPlayerManager: () => playerManager,
        getSenders: () => [{ id: 'phone-sender', userAgent: 'JellyfinAndroid' }],
        removeCustomMessageListener: (ns, fn) => {
            customListeners.get(ns)?.delete(fn);
        },
        removeEventListener: (type, fn) => {
            systemListeners.get(type)?.delete(fn);
        },
        sendCustomMessage: (namespace, senderId, message) => {
            sentMessages.push({ message, namespace, senderId });
        },
        setLoggerLevel: () => {},
        start: () => {
            for (const fn of [...(systemListeners.get('ready') ?? [])]) {
                fn({ type: 'ready' });
            }
            return context;
        }
    };

    const controls = {
        assignButton: () => {},
        clearDefaultSlotAssignments: () => {}
    };

    class SimpleBox {}
    class Track {
        constructor(trackId, type) {
            this.trackId = trackId;
            this.type = type;
        }
    }
    class CastImage {
        constructor(url) {
            this.url = url;
        }
    }

    window.cast = {
        framework: {
            CastReceiverContext: { getInstance: () => context },
            CastReceiverOptions: SimpleBox,
            LoggerLevel: { DEBUG: 0, NONE: 1500 },
            PlaybackConfig: SimpleBox,
            ShakaVariant: { DEBUG: 'DEBUG', STANDARD: 'STANDARD' },
            events: {
                DetailedErrorCode: { MEDIA_DECODE: 102 },
                ErrorSeverity: { CRITICAL: 2, RECOVERABLE: 1 },
                EventType: {
                    ABORT: 'ABORT',
                    BUFFERING: 'BUFFERING',
                    ENDED: 'ENDED',
                    ERROR: 'ERROR',
                    MEDIA_FINISHED: 'MEDIA_FINISHED',
                    PAUSE: 'PAUSE',
                    PLAY: 'PLAY',
                    PLAYER_LOAD_COMPLETE: 'PLAYER_LOAD_COMPLETE',
                    PLAYER_LOADING: 'PLAYER_LOADING',
                    PLAYING: 'PLAYING',
                    TIME_UPDATE: 'TIME_UPDATE'
                },
                category: { CORE: ['PLAY', 'PAUSE', 'PLAYING', 'ENDED'] }
            },
            messages: {
                Command: {
                    ALL_BASIC_MEDIA: 12303,
                    EDIT_TRACKS: 4096,
                    QUEUE_NEXT: 64,
                    QUEUE_PREV: 128
                },
                GenericMediaMetadata: SimpleBox,
                HlsSegmentFormat: { FMP4: 'FMP4', TS: 'TS' },
                HlsVideoSegmentFormat: { FMP4: 'FMP4', MPEG2_TS: 'MPEG2_TS' },
                Image: CastImage,
                LoadRequestData: SimpleBox,
                MediaInformation: SimpleBox,
                MessageType: {
                    EDIT_TRACKS_INFO: 'EDIT_TRACKS_INFO',
                    LOAD: 'LOAD',
                    QUEUE_UPDATE: 'QUEUE_UPDATE',
                    SEEK: 'SEEK',
                    STOP: 'STOP'
                },
                MovieMediaMetadata: SimpleBox,
                MusicTrackMediaMetadata: SimpleBox,
                PhotoMediaMetadata: SimpleBox,
                PlayerState: {
                    BUFFERING: 'BUFFERING',
                    IDLE: 'IDLE',
                    PAUSED: 'PAUSED',
                    PLAYING: 'PLAYING'
                },
                StreamType: { BUFFERED: 'BUFFERED', LIVE: 'LIVE' },
                TextTrackEdgeType: { DROP_SHADOW: 'DROP_SHADOW', NONE: 'NONE' },
                TextTrackStyle: SimpleBox,
                TextTrackType: { SUBTITLES: 'SUBTITLES' },
                Track,
                TrackType: { TEXT: 'TEXT' },
                TvShowMediaMetadata: SimpleBox
            },
            system: {
                DeviceCapabilities: {
                    DISPLAY_SUPPORTED: 'display_supported',
                    IS_HDR_SUPPORTED: 'is_hdr_supported'
                },
                EventType: {
                    READY: 'ready',
                    SYSTEM_VOLUME_CHANGED: 'systemvolumechanged'
                }
            },
            ui: {
                Controls: { getInstance: () => controls },
                ControlsButton: {
                    SEEK_BACKWARD_15: 'SEEK_BACKWARD_15',
                    SEEK_FORWARD_15: 'SEEK_FORWARD_15'
                },
                ControlsSlot: {
                    SLOT_PRIMARY_1: 'SLOT_PRIMARY_1',
                    SLOT_PRIMARY_2: 'SLOT_PRIMARY_2'
                }
            }
        }
    };

    window.__testCast = {
        emitPlayer,
        getActiveTrackIds: () => textTracksManager.getActiveIds(),
        getLoadCalls: () => loadCalls,
        getSentMessages: () => sentMessages,
        getStopCalls: () => stopCalls,
        sendFromPhone: (data) => {
            for (const fn of [...(customListeners.get('urn:x-cast:com.connectsdk') ?? [])]) {
                fn({ data, senderId: 'phone-sender', type: 'message' });
            }
        },
        setCurrentTimeSec: (sec) => {
            currentTimeSec = sec;
        }
    };
})();
`;

/**
 * Read the full UTF-8 body from an incoming HTTP request.
 * @param req - Node HTTP request stream.
 * @returns Parsed JSON object or raw string.
 */
function readRequestBody(req: IncomingMessage): Promise<unknown> {
    return new Promise((resolve) => {
        const chunks: Buffer[] = [];

        req.on('data', (chunk: Buffer) => {
            chunks.push(chunk);
        });
        req.on('end', () => {
            const raw = Buffer.concat(chunks).toString('utf8');

            if (!raw) {
                resolve(null);

                return;
            }

            try {
                resolve(JSON.parse(raw));
            } catch {
                resolve(raw);
            }
        });
    });
}

/**
 * Start a local HTTP server serving both the built dist/ receiver and a mock Jellyfin API.
 * @returns Server handle with URLs, recorded requests, and close function.
 */
async function startTestServer(): Promise<TestServerHandle> {
    const requests: RecordedApiRequest[] = [];

    const items: Record<string, Record<string, unknown>> = {
        'movie-a': {
            Id: 'movie-a',
            MediaType: 'Video',
            Name: 'Movie A',
            RunTimeTicks: 72000000000,
            Type: 'Movie'
        },
        'movie-b': {
            Id: 'movie-b',
            MediaType: 'Video',
            Name: 'Movie B',
            RunTimeTicks: 54000000000,
            Type: 'Movie'
        },
        'movie-xss': {
            Genres: ['Sci-Fi'],
            Id: 'movie-xss',
            IsFolder: false,
            MediaType: 'Video',
            Name: '<img src=x onerror="window.__xss=true">',
            Overview: 'Safe text overview',
            ProductionYear: 2025,
            RunTimeTicks: 54000000000,
            Type: 'Movie',
            UserData: { PlayedPercentage: 42 }
        }
    };

    const server: Server = createServer(
        (req: IncomingMessage, res: ServerResponse) => {
            void (async (): Promise<void> => {
                const urlPath = (req.url ?? '/').split('?')[0];

                res.setHeader('Access-Control-Allow-Origin', '*');
                res.setHeader(
                    'Access-Control-Allow-Methods',
                    'GET, POST, DELETE, OPTIONS'
                );
                res.setHeader(
                    'Access-Control-Allow-Headers',
                    'Content-Type, Authorization, X-Emby-Authorization'
                );

                if (req.method === 'OPTIONS') {
                    res.statusCode = 204;
                    res.end();

                    return;
                }

                if (urlPath.startsWith('/receiver/')) {
                    const relativePath =
                        urlPath === '/receiver/'
                            ? 'index.html'
                            : urlPath.slice('/receiver/'.length);
                    const filePath = join(DIST_DIR, relativePath);

                    try {
                        const content = readFileSync(filePath);
                        const mime =
                            MIME_TYPES[extname(filePath)] ??
                            'application/octet-stream';

                        res.setHeader('Content-Type', mime);
                        res.end(content);
                    } catch {
                        res.statusCode = 404;
                        res.end('Not Found');
                    }

                    return;
                }

                const body = await readRequestBody(req);

                requests.push(
                    Object.freeze({
                        body,
                        method: req.method ?? 'GET',
                        url: req.url ?? '/'
                    })
                );

                res.setHeader('Content-Type', 'application/json');

                const itemMatch = /^\/Items\/([^/]+)$/.exec(urlPath);

                if (itemMatch && items[itemMatch[1]]) {
                    res.end(JSON.stringify(items[itemMatch[1]]));

                    return;
                }

                const playbackInfoMatch =
                    /^\/Items\/([^/]+)\/PlaybackInfo$/.exec(urlPath);

                if (playbackInfoMatch) {
                    const itemId = playbackInfoMatch[1];

                    res.end(
                        JSON.stringify({
                            MediaSources: [
                                {
                                    Container: 'mp4',
                                    DefaultSubtitleStreamIndex: null,
                                    Id: `${itemId}-src`,
                                    MediaStreams: [
                                        {
                                            DeliveryMethod: 'External',
                                            DeliveryUrl: '/subs/en.vtt',
                                            DisplayTitle: 'English',
                                            Index: 0,
                                            Language: 'eng',
                                            Type: 'Subtitle'
                                        }
                                    ],
                                    RunTimeTicks: 54000000000,
                                    SupportsDirectPlay: false,
                                    SupportsDirectStream: true,
                                    SupportsTranscoding: true
                                }
                            ],
                            PlaySessionId: `session-${itemId}`
                        })
                    );

                    return;
                }

                if (urlPath === '/Items') {
                    res.end(JSON.stringify({ Items: [], TotalRecordCount: 0 }));

                    return;
                }

                res.end(JSON.stringify({}));
            })();
        }
    );

    await new Promise<void>((resolve) => {
        server.listen(0, '127.0.0.1', () => {
            resolve();
        });
    });

    const address = server.address();

    if (!address || typeof address === 'string') {
        throw new Error('Failed to bind local test server');
    }

    const origin = `http://127.0.0.1:${address.port}`;

    return Object.freeze({
        apiBaseUrl: origin,
        close: (): Promise<void> =>
            new Promise((resolve) => {
                server.close(() => {
                    resolve();
                });
            }),
        receiverUrl: `${origin}/receiver/`,
        requests
    });
}

test('compiled dist/ bundle keeps video player visible on screen across movie switching, subtitles, and details', async ({
    page
}) => {
    const server = await startTestServer();
    const pageErrors: string[] = [];

    page.on('pageerror', (err) => {
        pageErrors.push(err.message);
    });

    await page.route(
        '**/cast/sdk/libs/caf_receiver/v3/cast_receiver_framework.js',
        (route) =>
            route.fulfill({
                body: CAF_BROWSER_STUB,
                contentType: 'application/javascript'
            })
    );
    await page.route('https://fonts.googleapis.com/**', (route) =>
        route.fulfill({ body: '', contentType: 'text/css' })
    );

    try {
        await page.goto(server.receiverUrl, { waitUntil: 'networkidle' });

        const initialHit = await page.evaluate(() => {
            const topEl = document.elementFromPoint(640, 360);
            const player = document.getElementById('video-player');

            return {
                bodyClass: document.body.className,
                playerDisplay: player ? getComputedStyle(player).display : null,
                topId: topEl?.id ?? topEl?.className ?? null
            };
        });

        expect(initialHit.bodyClass).toBe('waiting');
        expect(initialHit.playerDisplay).not.toBe('none');
        expect(initialHit.topId).toBe('waiting-container');

        await page.evaluate((apiBaseUrl: string) => {
            const testCast = (
                window as unknown as {
                    __testCast: {
                        sendFromPhone: (data: unknown) => void;
                    };
                }
            ).__testCast;

            testCast.sendFromPhone({
                accessToken: 'e2e-token',
                command: 'Identify',
                options: {},
                receiverName: null,
                serverAddress: apiBaseUrl
            });

            testCast.sendFromPhone({
                accessToken: 'e2e-token',
                command: 'PlayNow',
                maxBitrate: 20000000,
                options: {
                    items: [
                        { Id: 'movie-a', MediaType: 'Video', Type: 'Movie' }
                    ]
                },
                receiverName: null,
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await expect
            .poll(async () =>
                page.evaluate(() => {
                    const testCast = (
                        window as unknown as {
                            __testCast: {
                                getLoadCalls: () => unknown[];
                            };
                        }
                    ).__testCast;

                    return {
                        loadCount: testCast.getLoadCalls().length,
                        topId: document.elementFromPoint(640, 360)?.id ?? null
                    };
                })
            )
            .toStrictEqual({ loadCount: 1, topId: 'video-player' });

        await page.evaluate((apiBaseUrl: string) => {
            const testCast = (
                window as unknown as {
                    __testCast: {
                        emitPlayer: (
                            type: string,
                            payload?: Record<string, unknown>
                        ) => void;
                        sendFromPhone: (data: unknown) => void;
                        setCurrentTimeSec: (sec: number) => void;
                    };
                }
            ).__testCast;

            testCast.setCurrentTimeSec(180);
            testCast.sendFromPhone({
                accessToken: 'e2e-token',
                command: 'PlayNow',
                maxBitrate: 20000000,
                options: {
                    items: [
                        { Id: 'movie-b', MediaType: 'Video', Type: 'Movie' }
                    ]
                },
                serverAddress: apiBaseUrl
            });
            testCast.emitPlayer('MEDIA_FINISHED', {
                currentMediaTime: 180,
                endedReason: 'STOPPED'
            });
        }, server.apiBaseUrl);

        await expect
            .poll(async () =>
                page.evaluate(() => {
                    const testCast = (
                        window as unknown as {
                            __testCast: {
                                getLoadCalls: () => unknown[];
                            };
                        }
                    ).__testCast;

                    return testCast.getLoadCalls().length;
                })
            )
            .toBe(2);

        const afterSwitch = await page.evaluate(() => {
            const testCast = (
                window as unknown as {
                    __testCast: {
                        getStopCalls: () => unknown[];
                    };
                }
            ).__testCast;
            const waiting = document.getElementById('waiting-container');
            const player = document.getElementById('video-player');

            return {
                bodyClass: document.body.className,
                playerDisplay: player ? getComputedStyle(player).display : null,
                stopCalls: testCast.getStopCalls().length,
                topElementId: document.elementFromPoint(640, 360)?.id ?? null,
                waitingDisplay: waiting
                    ? getComputedStyle(waiting).display
                    : null
            };
        });

        expect(afterSwitch.bodyClass).toBe('playback');
        expect(afterSwitch.stopCalls).toBe(0);
        expect(afterSwitch.topElementId).toBe('video-player');
        expect(afterSwitch.playerDisplay).not.toBe('none');
        expect(afterSwitch.waitingDisplay).toBe('none');

        const stoppedMovieA = server.requests.find(
            (r) =>
                r.url.includes('/Sessions/Playing/Stopped') &&
                (r.body as { ItemId?: string } | null)?.ItemId === 'movie-a'
        );

        expect(stoppedMovieA).toBeDefined();

        await page.evaluate((apiBaseUrl: string) => {
            const testCast = (
                window as unknown as {
                    __testCast: {
                        sendFromPhone: (data: unknown) => void;
                    };
                }
            ).__testCast;

            testCast.sendFromPhone({
                accessToken: 'e2e-token',
                command: 'SetSubtitleStreamIndex',
                options: { index: 0 },
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        const activeTracks = await page.evaluate(() => {
            const testCast = (
                window as unknown as {
                    __testCast: {
                        getActiveTrackIds: () => number[];
                    };
                }
            ).__testCast;

            return testCast.getActiveTrackIds();
        });

        expect(activeTracks).toStrictEqual([0]);

        await page.evaluate((apiBaseUrl: string) => {
            const testCast = (
                window as unknown as {
                    __testCast: {
                        sendFromPhone: (data: unknown) => void;
                    };
                }
            ).__testCast;

            testCast.sendFromPhone({
                accessToken: 'e2e-token',
                command: 'Stop',
                options: {},
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await expect
            .poll(async () =>
                page.evaluate(() => document.elementFromPoint(640, 360)?.id)
            )
            .toBe('waiting-container');

        await page.evaluate((apiBaseUrl: string) => {
            const testCast = (
                window as unknown as {
                    __testCast: {
                        sendFromPhone: (data: unknown) => void;
                    };
                }
            ).__testCast;

            testCast.sendFromPhone({
                accessToken: 'e2e-token',
                command: 'DisplayContent',
                options: { ItemId: 'movie-xss' },
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await expect
            .poll(async () => page.evaluate(() => document.body.className))
            .toBe('details');

        const detailsCheck = await page.evaluate(() => ({
            displayName:
                document.querySelector('.displayName')?.textContent ?? null,
            progressHidden:
                document
                    .querySelector('.detailImageProgressContainer')
                    ?.classList.contains('d-none') ?? true,
            progressValue:
                document.querySelector<HTMLProgressElement>('.itemProgressBar')
                    ?.value ?? 0,
            xssTriggered:
                (window as unknown as { __xss?: boolean }).__xss ?? false
        }));

        expect(detailsCheck.displayName).toBe(
            '<img src=x onerror="window.__xss=true">'
        );
        expect(detailsCheck.xssTriggered).toBe(false);
        expect(detailsCheck.progressHidden).toBe(false);
        expect(detailsCheck.progressValue).toBe(42);
        expect(pageErrors).toStrictEqual([]);
    } finally {
        await server.close();
    }
});

test('rapid PlayNow(A) followed by PlayNow(B) cancels A and only loads B with player visible', async ({
    page
}) => {
    const server = await startTestServer();
    const pageErrors: string[] = [];

    page.on('pageerror', (err) => {
        pageErrors.push(err.message);
    });

    await page.route(
        '**/cast/sdk/libs/caf_receiver/v3/cast_receiver_framework.js',
        (route) =>
            route.fulfill({
                body: CAF_BROWSER_STUB,
                contentType: 'application/javascript'
            })
    );
    await page.route('https://fonts.googleapis.com/**', (route) =>
        route.fulfill({ body: '', contentType: 'text/css' })
    );

    try {
        await page.goto(server.receiverUrl, { waitUntil: 'networkidle' });

        await page.evaluate((apiBaseUrl: string) => {
            const testCast = (
                window as unknown as {
                    __testCast: {
                        sendFromPhone: (data: unknown) => void;
                    };
                }
            ).__testCast;

            testCast.sendFromPhone({
                accessToken: 'e2e-token',
                command: 'Identify',
                options: {},
                receiverName: null,
                serverAddress: apiBaseUrl
            });

            testCast.sendFromPhone({
                accessToken: 'e2e-token',
                command: 'PlayNow',
                maxBitrate: 20000000,
                options: {
                    items: [
                        { Id: 'movie-a', MediaType: 'Video', Type: 'Movie' }
                    ]
                },
                receiverName: null,
                serverAddress: apiBaseUrl
            });
            testCast.sendFromPhone({
                accessToken: 'e2e-token',
                command: 'PlayNow',
                maxBitrate: 20000000,
                options: {
                    items: [
                        { Id: 'movie-b', MediaType: 'Video', Type: 'Movie' }
                    ]
                },
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await expect
            .poll(async () =>
                page.evaluate(() => {
                    const testCast = (
                        window as unknown as {
                            __testCast: {
                                getLoadCalls: () => {
                                    media?: {
                                        customData?: { itemId?: string };
                                    };
                                }[];
                            };
                        }
                    ).__testCast;
                    const calls = testCast.getLoadCalls();

                    return {
                        itemIds: calls.map(
                            (c) => c.media?.customData?.itemId ?? null
                        ),
                        topId: document.elementFromPoint(640, 360)?.id ?? null
                    };
                })
            )
            .toStrictEqual({
                itemIds: ['movie-b'],
                topId: 'video-player'
            });

        expect(pageErrors).toStrictEqual([]);
    } finally {
        await server.close();
    }
});
