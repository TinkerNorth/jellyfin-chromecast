import { readFileSync } from 'node:fs';
import {
    createServer,
    type IncomingMessage,
    type Server,
    type ServerResponse
} from 'node:http';
import { extname, join, resolve as resolvePath } from 'node:path';
import { expect, test } from '@playwright/test';

interface RecordedApiRequest {
    readonly authorization: string | undefined;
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

interface E2eBridge {
    readonly emitShutdown: () => void;
    readonly getActiveTrackIds: () => number[];
    readonly getLoadCalls: () => {
        readonly activeTrackIds?: number[];
        readonly media?: {
            readonly customData?: { readonly itemId?: string };
        };
    }[];
    readonly probeManifestAuth: (url: string) => string | null;
    readonly sendLegacy: (payload: Record<string, unknown>) => void;
}

declare global {
    interface Window {
        __testCast?: E2eBridge;
        __xss?: boolean;
    }
}

const DIST_DIR = resolvePath(process.cwd(), 'dist');

const MIME_TYPES: Readonly<Record<string, string>> = {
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
    let currentTimeSec = 0;
    let mediaInfo = null;
    let playerState = 'IDLE';
    let loadedTracks = [];
    let activeTrackIds = [];
    let startOptions = null;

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
                emitPlayer('MEDIA_FINISHED', {
                    currentMediaTime: prevTime,
                    endedReason: 'INTERRUPTED'
                });
            }
            mediaInfo = req.media ?? null;
            currentTimeSec = req.currentTime ?? 0;
            loadedTracks = req.media?.tracks ?? [];
            activeTrackIds = req.activeTrackIds ? [...req.activeTrackIds] : [];
            playerState = 'BUFFERING';
            emitPlayer('PLAYER_LOADING', { media: mediaInfo });
            emitPlayer('BUFFERING', { isBuffering: true });
            emitPlayer('PLAYER_LOAD_COMPLETE', { media: mediaInfo });
            if (req.autoplay !== false) {
                playerState = 'PLAYING';
                emitPlayer('PLAYING', { currentMediaTime: currentTimeSec });
            }
        },
        pause: () => {
            playerState = 'PAUSED';
            emitPlayer('PAUSE', { currentMediaTime: currentTimeSec });
        },
        play: () => {
            playerState = 'PLAYING';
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
        setMessageInterceptor: (type, fn) => {
            if (fn === null) interceptors.delete(type);
            else interceptors.set(type, fn);
        },
        stop: () => {
            const t = currentTimeSec;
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
        start: (options) => {
            startOptions = options ?? null;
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
            PlaybackConfig: SimpleBox,
            events: {
                ErrorSeverity: { CRITICAL: 2, RECOVERABLE: 1 },
                EventType: {
                    BUFFERING: 'BUFFERING',
                    ERROR: 'ERROR',
                    MEDIA_FINISHED: 'MEDIA_FINISHED',
                    PAUSE: 'PAUSE',
                    PLAYER_LOAD_COMPLETE: 'PLAYER_LOAD_COMPLETE',
                    PLAYER_LOADING: 'PLAYER_LOADING',
                    PLAYING: 'PLAYING',
                    TIME_UPDATE: 'TIME_UPDATE'
                }
            },
            messages: {
                Command: {
                    ALL_BASIC_MEDIA: 12303,
                    EDIT_TRACKS: 4096,
                    QUEUE_NEXT: 64,
                    QUEUE_PREV: 128,
                    STREAM_TRANSFER: 8192
                },
                GenericMediaMetadata: SimpleBox,
                HlsSegmentFormat: { FMP4: 'FMP4', TS: 'TS' },
                HlsVideoSegmentFormat: { FMP4: 'FMP4', MPEG2_TS: 'MPEG2_TS' },
                Image: CastImage,
                LoadRequestData: SimpleBox,
                MediaInformation: SimpleBox,
                MessageType: {
                    EDIT_TRACKS_INFO: 'EDIT_TRACKS_INFO',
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
                TextTrackEdgeType: {
                    DEPRESSED: 'DEPRESSED',
                    DROP_SHADOW: 'DROP_SHADOW',
                    NONE: 'NONE',
                    OUTLINE: 'OUTLINE',
                    RAISED: 'RAISED'
                },
                TextTrackStyle: SimpleBox,
                TextTrackType: { SUBTITLES: 'SUBTITLES' },
                TextTrackWindowType: { NONE: 'NONE' },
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
                    SHUTDOWN: 'shutdown',
                    SYSTEM_VOLUME_CHANGED: 'systemvolumechanged'
                }
            },
            ui: {
                Controls: { getInstance: () => controls },
                ControlsButton: {
                    QUEUE_NEXT: 'QUEUE_NEXT',
                    QUEUE_PREV: 'QUEUE_PREV',
                    SEEK_BACKWARD_30: 'SEEK_BACKWARD_30',
                    SEEK_FORWARD_30: 'SEEK_FORWARD_30'
                },
                ControlsSlot: {
                    SLOT_PRIMARY_1: 'slot-primary-1',
                    SLOT_PRIMARY_2: 'slot-primary-2',
                    SLOT_SECONDARY_1: 'slot-secondary-1',
                    SLOT_SECONDARY_2: 'slot-secondary-2'
                }
            }
        }
    };

    window.__testCast = {
        emitShutdown: () => {
            for (const fn of [...(systemListeners.get('shutdown') ?? [])]) {
                fn({ type: 'shutdown' });
            }
        },
        getActiveTrackIds: () => [...activeTrackIds],
        getLoadCalls: () => loadCalls,
        probeManifestAuth: (url) => {
            const req = { headers: {}, url };
            startOptions?.playbackConfig?.manifestRequestHandler?.(req);
            return req.headers.Authorization ?? null;
        },
        sendLegacy: (payload) => {
            const listeners = [
                ...(customListeners.get('urn:x-cast:com.connectsdk') ?? [])
            ];
            for (const fn of listeners) {
                fn({ data: payload, senderId: 'phone-sender', type: 'message' });
            }
        }
    };
})();
`;

/**
 * Read a request body as UTF-8 text.
 * @param req - Node HTTP IncomingMessage.
 * @returns Request body string.
 */
function readBody(req: IncomingMessage): Promise<string> {
    return new Promise((resolve) => {
        const chunks: Buffer[] = [];

        req.on('data', (chunk: Buffer) => {
            chunks.push(chunk);
        });
        req.on('end', () => {
            resolve(Buffer.concat(chunks).toString('utf8'));
        });
    });
}

/**
 * Send a JSON response on a Node ServerResponse.
 * @param res - Node ServerResponse.
 * @param payload - Serializable payload.
 */
function sendJson(res: ServerResponse, payload: unknown): void {
    res.writeHead(200, {
        'Access-Control-Allow-Origin': '*',
        'Content-Type': 'application/json'
    });
    res.end(JSON.stringify(payload));
}

/**
 * Start a local HTTP server serving compiled dist/ assets and mock Jellyfin API routes.
 * @param delayMovieAMs - Optional artificial delay on /Items/movie-a for race testing.
 * @returns Running TestServerHandle.
 */
async function startTestServer(delayMovieAMs = 0): Promise<TestServerHandle> {
    const requests: RecordedApiRequest[] = [];
    const server: Server = createServer((req, res) => {
        void (async (): Promise<void> => {
            const url = req.url ?? '/';
            const method = req.method ?? 'GET';

            if (method === 'OPTIONS') {
                res.writeHead(204, {
                    'Access-Control-Allow-Headers': '*',
                    'Access-Control-Allow-Methods': '*',
                    'Access-Control-Allow-Origin': '*'
                });
                res.end();

                return;
            }

            if (url === '/receiver/' || url === '/receiver') {
                const html = readFileSync(
                    join(DIST_DIR, 'index.html'),
                    'utf8'
                ).replace(
                    'https://www.gstatic.com/cast/sdk/libs/caf_receiver/v3/cast_receiver_framework.js',
                    '/caf-stub.js'
                );

                res.writeHead(200, {
                    'Content-Type': 'text/html; charset=utf-8'
                });
                res.end(html);

                return;
            }

            if (url === '/caf-stub.js') {
                res.writeHead(200, {
                    'Content-Type': 'application/javascript; charset=utf-8'
                });
                res.end(CAF_BROWSER_STUB);

                return;
            }

            if (url.startsWith('/receiver/')) {
                const relPath = url.slice('/receiver/'.length);
                const fullPath = join(DIST_DIR, relPath);
                const ext = extname(fullPath);

                try {
                    const bytes = readFileSync(fullPath);

                    res.writeHead(200, {
                        'Content-Type':
                            MIME_TYPES[ext] ?? 'application/octet-stream'
                    });
                    res.end(bytes);
                } catch {
                    res.writeHead(404);
                    res.end('Not found');
                }

                return;
            }

            const rawBody = await readBody(req);
            let parsedBody: unknown = null;

            if (rawBody) {
                try {
                    parsedBody = JSON.parse(rawBody);
                } catch {
                    parsedBody = rawBody;
                }
            }

            requests.push({
                authorization: req.headers.authorization,
                body: parsedBody,
                method,
                url
            });

            if (url.startsWith('/api/Items/movie-a/PlaybackInfo')) {
                sendJson(res, {
                    MediaSources: [
                        {
                            Bitrate: 12_000_000,
                            Container: 'mkv',
                            DefaultSubtitleStreamIndex: null,
                            Id: 'src-a',
                            MediaStreams: [
                                {
                                    Codec: 'h264',
                                    Height: 1080,
                                    Index: 0,
                                    Type: 'Video',
                                    Width: 1920
                                },
                                {
                                    DeliveryMethod: 'External',
                                    DeliveryUrl: '/api/subs/a.vtt',
                                    DisplayTitle: 'English',
                                    Index: 2,
                                    Language: 'eng',
                                    Type: 'Subtitle'
                                }
                            ],
                            RunTimeTicks: 36_000_000_000,
                            SupportsDirectPlay: false,
                            SupportsDirectStream: false,
                            SupportsTranscoding: true,
                            TranscodingContainer: 'mp4',
                            TranscodingSubProtocol: 'hls',
                            TranscodingUrl: '/api/videos/movie-a/main.m3u8'
                        }
                    ],
                    PlaySessionId: 'ps-e2e-a'
                });

                return;
            }

            if (url.startsWith('/api/Items/movie-b/PlaybackInfo')) {
                sendJson(res, {
                    MediaSources: [
                        {
                            Container: 'mp4',
                            DefaultSubtitleStreamIndex: null,
                            Id: 'src-b',
                            MediaStreams: [],
                            Protocol: 'Http',
                            RunTimeTicks: 42_000_000_000,
                            SupportsDirectPlay: true,
                            SupportsDirectStream: true,
                            SupportsTranscoding: true
                        }
                    ],
                    PlaySessionId: 'ps-e2e-b'
                });

                return;
            }

            if (url === '/api/Items/movie-a') {
                if (delayMovieAMs > 0) {
                    await new Promise((resolve) =>
                        setTimeout(resolve, delayMovieAMs)
                    );
                }

                sendJson(res, {
                    Id: 'movie-a',
                    MediaType: 'Video',
                    Name: 'Movie A',
                    RunTimeTicks: 36_000_000_000,
                    Type: 'Movie'
                });

                return;
            }

            if (url === '/api/Items/movie-b') {
                sendJson(res, {
                    Id: 'movie-b',
                    MediaType: 'Video',
                    Name: 'Movie B',
                    RunTimeTicks: 42_000_000_000,
                    Type: 'Movie'
                });

                return;
            }

            if (url === '/api/Items/xss-item') {
                sendJson(res, {
                    Id: 'xss-item',
                    Name: '<img src=x onerror="window.__xss=true">Safe Title',
                    Overview: '<script>window.__xss=true</script>Overview text',
                    Type: 'Movie'
                });

                return;
            }

            sendJson(res, { Items: [] });
        })();
    });

    await new Promise<void>((resolve) => {
        server.listen(0, '127.0.0.1', () => {
            resolve();
        });
    });

    const address = server.address();

    if (!address || typeof address === 'string') {
        throw new Error('Failed to bind E2E HTTP server');
    }

    const baseUrl = `http://127.0.0.1:${address.port}`;

    return {
        apiBaseUrl: `${baseUrl}/api`,
        close: (): Promise<void> =>
            new Promise((resolve) => {
                server.close(() => {
                    resolve();
                });
            }),
        receiverUrl: `${baseUrl}/receiver/`,
        requests
    };
}

test('compiled dist/ bundle keeps player visible across movie switch, uses auth headers, avoids external requests, and renders XSS-safe details', async ({
    page
}) => {
    const server = await startTestServer();
    const externalRequests: string[] = [];

    page.on('request', (req) => {
        if (!req.url().startsWith('http://127.0.0.1:')) {
            externalRequests.push(req.url());
        }
    });

    try {
        await page.goto(server.receiverUrl, { waitUntil: 'networkidle' });

        expect(externalRequests).toStrictEqual([]);

        const initialHit = await page.evaluate(() => {
            const topEl = document.elementFromPoint(640, 360);

            return { bodyClass: document.body.className, topId: topEl?.id };
        });

        expect(initialHit.bodyClass).toBe('waiting');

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
    } finally {
        await server.close();
    }
});

test('rapid PlayNow(A) followed by PlayNow(B) cancels A and loads only B with player visible', async ({
    page
}) => {
    const server = await startTestServer(250);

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
            () => (window.__testCast?.getLoadCalls().length ?? 0) === 1
        );
        await page.waitForTimeout(350);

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
    } finally {
        await server.close();
    }
});

test('scopes CAF auth headers strictly by origin+basePath, uses SVG spinner, and cleans up transcodes on Cast SHUTDOWN', async ({
    page
}) => {
    const server = await startTestServer();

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

        const checks = await page.evaluate((apiBaseUrl: string) => {
            const player = document.getElementById('video-player');
            const spinnerProp = player
                ? getComputedStyle(player).getPropertyValue('--spinner-image')
                : '';

            return {
                foreignAuth: window.__testCast?.probeManifestAuth(
                    'https://evil.example/api/videos/main.m3u8'
                ),
                prefixBypassAuth: window.__testCast?.probeManifestAuth(
                    `${apiBaseUrl}2/videos/main.m3u8`
                ),
                sameOriginAuth: window.__testCast?.probeManifestAuth(
                    `${apiBaseUrl}/videos/main.m3u8`
                ),
                spinnerProp
            };
        }, server.apiBaseUrl);

        expect(checks.sameOriginAuth).toContain('MediaBrowser ');
        expect(checks.prefixBypassAuth).toBeNull();
        expect(checks.foreignAuth).toBeNull();
        expect(checks.spinnerProp).toContain('image/svg+xml');

        await page.evaluate(() => {
            window.__testCast?.emitShutdown();
        });

        await page.waitForTimeout(100);

        expect(
            server.requests.some(
                (r) =>
                    r.method === 'POST' &&
                    r.url.includes('/Sessions/Playing/Stopped')
            )
        ).toBe(true);
        expect(
            server.requests.some(
                (r) =>
                    r.method === 'DELETE' &&
                    r.url.includes('/Videos/ActiveEncodings') &&
                    r.url.includes('playSessionId=ps-e2e-a')
            )
        ).toBe(true);
    } finally {
        await server.close();
    }
});
