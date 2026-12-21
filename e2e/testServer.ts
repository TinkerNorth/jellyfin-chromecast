import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
    createServer,
    type IncomingMessage,
    type Server,
    type ServerResponse
} from 'node:http';
import { extname, join } from 'node:path';
import type { Duplex } from 'node:stream';
import { CAF_BROWSER_STUB, DIST_DIR, isRecord } from './helpers';
import {
    buildMockArtworkSvg,
    buildMockSessionsPayload,
    MIME_TYPES,
    type MockUltraSessionState,
    resolveMockMediaFixture,
    SAMPLE_ASS_SUBTITLE,
    SAMPLE_VTT_SUBTITLE,
    type TestSessionsMode,
    TRANSPARENT_PIXEL_PNG,
    ULTRA_MOCK_TRACKS
} from './testFixtures';

export type { TestSessionsMode } from './testFixtures';

export interface RecordedApiRequest {
    readonly authorization: string | undefined;
    readonly body: unknown;
    readonly method: string;
    readonly url: string;
}

export interface RecordedPlaystateCommand {
    readonly command: string;
    readonly seekPositionTicks: number | null;
    readonly sessionId: string;
}

export interface RecordedSessionCommand {
    readonly body: unknown;
    readonly sessionId: string;
}

export interface TestServerHandle {
    readonly apiBaseUrl: string;
    readonly close: () => Promise<void>;
    readonly playstateCommands: RecordedPlaystateCommand[];
    readonly receiverUrl: string;
    readonly releaseDisplayPreferences: (
        overridePrefs?: Readonly<Record<string, string | null>>
    ) => void;
    readonly releaseMovieA: () => void;
    readonly requests: RecordedApiRequest[];
    readonly rotateResumeItems: () => void;
    readonly savedPreferences: unknown[];
    readonly savedServerConfigs: unknown[];
    readonly sendWsJson: (payload: unknown) => void;
    readonly sessionCommands: RecordedSessionCommand[];
    readonly setSessionsMode: (mode: TestSessionsMode) => void;
    readonly settingsUrl: string;
    readonly wsConnections: string[];
    readonly wsReceivedMessages: unknown[];
}

export interface TestServerOptions {
    readonly customPrefs?: Readonly<Record<string, string>>;
    readonly delayMovieAMs?: number;
    readonly delayMovieStage4Ms?: number;
    readonly holdDisplayPreferences?: boolean;
    readonly holdMovieA?: boolean;
    readonly sessionsMode?: TestSessionsMode;
}

const WS_MAGIC_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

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
 * Send a JSON response with an explicit HTTP status code and permissive CORS headers.
 * @param res - Node ServerResponse.
 * @param statusCode - HTTP status code.
 * @param payload - Serializable payload.
 */
function sendStatusJson(
    res: ServerResponse,
    statusCode: number,
    payload: unknown
): void {
    res.writeHead(statusCode, {
        'Access-Control-Allow-Origin': '*',
        'Content-Type': 'application/json'
    });
    res.end(JSON.stringify(payload));
}

/**
 * Send a JSON response on a Node ServerResponse.
 * @param res - Node ServerResponse.
 * @param payload - Serializable payload.
 */
function sendJson(res: ServerResponse, payload: unknown): void {
    sendStatusJson(res, 200, payload);
}

/**
 * Send a 204 No Content response with permissive CORS headers.
 * @param res - Node ServerResponse.
 */
function sendNoContent(res: ServerResponse): void {
    res.writeHead(204, {
        'Access-Control-Allow-Origin': '*'
    });
    res.end();
}

/**
 * Send a UTF-8 text response with permissive CORS headers.
 * @param res - Node ServerResponse.
 * @param contentType - MIME content type header value.
 * @param text - UTF-8 response body.
 */
function sendText(
    res: ServerResponse,
    contentType: string,
    text: string
): void {
    res.writeHead(200, {
        'Access-Control-Allow-Origin': '*',
        'Content-Type': contentType
    });
    res.end(text);
}

/**
 * Encode a UTF-8 string into an unmasked RFC 6455 server-to-client WebSocket text frame.
 * @param text - UTF-8 text payload to frame.
 * @returns Binary WebSocket frame buffer.
 */
function encodeWsTextFrame(text: string): Buffer {
    const payload = Buffer.from(text, 'utf8');
    const len = payload.length;

    if (len < 126) {
        return Buffer.concat([Buffer.from([0x81, len]), payload]);
    }

    const header = Buffer.alloc(4);

    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);

    return Buffer.concat([header, payload]);
}

/**
 * Attach an RFC 6455 WebSocket upgrade handler on /api/socket to a Node HTTP server.
 * @param server - Node HTTP Server instance.
 * @param wsConnections - Array recording upgraded WebSocket request URLs.
 * @param wsReceivedMessages - Array recording decoded client JSON payloads.
 * @param wsSockets - Active upgraded socket set tracked for clean teardown.
 */
function attachWebSocketHandler(
    server: Server,
    wsConnections: string[],
    wsReceivedMessages: unknown[],
    wsSockets: Set<Duplex>
): void {
    server.on('upgrade', (req: IncomingMessage, socket: Duplex) => {
        const url = req.url ?? '/';
        const pathname = url.split('?')[0] ?? url;
        const wsKey = req.headers['sec-websocket-key'];

        if (pathname !== '/api/socket' || typeof wsKey !== 'string') {
            socket.destroy();

            return;
        }

        const acceptKey = createHash('sha1')
            .update(`${wsKey}${WS_MAGIC_GUID}`)
            .digest('base64');

        socket.write(
            [
                'HTTP/1.1 101 Switching Protocols',
                'Upgrade: websocket',
                'Connection: Upgrade',
                `Sec-WebSocket-Accept: ${acceptKey}`,
                '',
                ''
            ].join('\r\n')
        );

        wsConnections.push(url);
        wsSockets.add(socket);

        let rxBuffer: Buffer = Buffer.alloc(0);

        socket.on('data', (chunk: Buffer) => {
            rxBuffer = Buffer.concat([rxBuffer, chunk]);

            while (rxBuffer.length >= 2) {
                const byte0 = rxBuffer[0] ?? 0;
                const byte1 = rxBuffer[1] ?? 0;
                const opcode = byte0 & 0x0f;
                const masked = (byte1 & 0x80) !== 0;
                let payloadLen = byte1 & 0x7f;
                let offset = 2;

                if (payloadLen === 126) {
                    if (rxBuffer.length < 4) {
                        break;
                    }

                    payloadLen = rxBuffer.readUInt16BE(2);
                    offset = 4;
                } else if (payloadLen === 127) {
                    if (rxBuffer.length < 10) {
                        break;
                    }

                    payloadLen = Number(rxBuffer.readBigUInt64BE(2));
                    offset = 10;
                }

                const maskLen = masked ? 4 : 0;
                const frameLen = offset + maskLen + payloadLen;

                if (rxBuffer.length < frameLen) {
                    break;
                }

                const payload = Buffer.alloc(payloadLen);

                if (masked) {
                    const mask = rxBuffer.subarray(offset, offset + 4);
                    const dataStart = offset + 4;

                    for (let i = 0; i < payloadLen; i += 1) {
                        const maskedByte = rxBuffer[dataStart + i] ?? 0;
                        const maskByte = mask[i % 4] ?? 0;

                        payload[i] = maskedByte ^ maskByte;
                    }
                } else {
                    rxBuffer.copy(payload, 0, offset, offset + payloadLen);
                }

                rxBuffer = rxBuffer.subarray(frameLen);

                if (opcode === 0x8) {
                    socket.write(Buffer.from([0x88, 0x00]));
                    socket.end();

                    return;
                }

                if (opcode === 0x9) {
                    const pongHeader = Buffer.from([0x8a, payload.length]);

                    socket.write(Buffer.concat([pongHeader, payload]));
                    continue;
                }

                if (opcode === 0x1) {
                    const text = payload.toString('utf8');

                    try {
                        wsReceivedMessages.push(JSON.parse(text));
                    } catch {
                        wsReceivedMessages.push(text);
                    }
                }
            }
        });

        socket.on('close', () => {
            wsSockets.delete(socket);
        });
        socket.on('error', () => {
            wsSockets.delete(socket);
        });
    });
}

/**
 * Update the simulated server-side sess-cast-ultra state when Live Remote playstate commands arrive.
 * @param sessionId - Target Jellyfin session ID.
 * @param command - Jellyfin Playstate command name.
 * @param ultraState - Mutable MockUltraSessionState to update.
 */
function applyUltraPlaystateMutation(
    sessionId: string,
    command: string,
    ultraState: MockUltraSessionState
): void {
    if (sessionId !== 'sess-cast-ultra') {
        return;
    }

    if (command === 'PlayPause') {
        ultraState.isPaused = !ultraState.isPaused;
    } else if (command === 'NextTrack') {
        ultraState.trackIndex =
            (ultraState.trackIndex + 1) % ULTRA_MOCK_TRACKS.length;
        ultraState.isPaused = false;
    } else if (command === 'PreviousTrack') {
        ultraState.trackIndex =
            (ultraState.trackIndex - 1 + ULTRA_MOCK_TRACKS.length) %
            ULTRA_MOCK_TRACKS.length;
        ultraState.isPaused = false;
    }
}

/**
 * Update the simulated server-side sess-cast-ultra state when track-switch session commands arrive.
 * @param sessionId - Target Jellyfin session ID.
 * @param parsedBody - Parsed GeneralCommand JSON payload.
 * @param ultraState - Mutable MockUltraSessionState to update.
 */
function applyUltraSessionCommandMutation(
    sessionId: string,
    parsedBody: unknown,
    ultraState: MockUltraSessionState
): void {
    if (sessionId !== 'sess-cast-ultra' || !isRecord(parsedBody)) {
        return;
    }

    const args = isRecord(parsedBody['Arguments'])
        ? parsedBody['Arguments']
        : null;
    const rawIndex = args !== null ? Number(args['Index']) : Number.NaN;

    if (!Number.isInteger(rawIndex)) {
        return;
    }

    if (parsedBody['Name'] === 'SetAudioStreamIndex') {
        ultraState.audioStreamIndex = rawIndex;
    } else if (parsedBody['Name'] === 'SetSubtitleStreamIndex') {
        ultraState.subtitleStreamIndex = rawIndex;
    }
}

/**
 * Serve compiled dist/ static files, CAF browser stub, and mock artwork images.
 * @param method - HTTP method.
 * @param pathname - Request pathname.
 * @param res - Node ServerResponse.
 * @returns True when the route was handled.
 */
function tryHandleStaticOrArtworkRoute(
    method: string,
    pathname: string,
    res: ServerResponse
): boolean {
    if (pathname === '/receiver/' || pathname === '/receiver') {
        const html = readFileSync(join(DIST_DIR, 'index.html'), 'utf8').replace(
            'https://www.gstatic.com/cast/sdk/libs/caf_receiver/v3/cast_receiver_framework.js',
            '/caf-stub.js'
        );

        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(html);

        return true;
    }

    if (pathname === '/receiver/settings.html') {
        const html = readFileSync(join(DIST_DIR, 'settings.html'), 'utf8');

        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(html);

        return true;
    }

    if (pathname === '/caf-stub.js') {
        res.writeHead(200, {
            'Content-Type': 'application/javascript; charset=utf-8'
        });
        res.end(CAF_BROWSER_STUB);

        return true;
    }

    if (pathname.startsWith('/receiver/')) {
        const relPath = pathname.slice('/receiver/'.length);
        const fullPath = join(DIST_DIR, relPath);
        const ext = extname(fullPath);

        try {
            const bytes = readFileSync(fullPath);

            res.writeHead(200, {
                'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream'
            });
            res.end(bytes);
        } catch {
            res.writeHead(404);
            res.end('Not found');
        }

        return true;
    }

    if (method === 'GET' && pathname.includes('/Images/')) {
        res.writeHead(200, {
            'Access-Control-Allow-Origin': '*',
            'Content-Type': 'image/svg+xml; charset=utf-8'
        });
        res.end(buildMockArtworkSvg(pathname));

        return true;
    }

    return false;
}

/**
 * Start a local HTTP server serving compiled dist/ assets and mock Jellyfin API routes.
 * @param options - Optional delays, gates, session mode, and initial custom DisplayPreferences overrides.
 * @returns Running TestServerHandle.
 */
export async function startTestServer(
    options: TestServerOptions = {}
): Promise<TestServerHandle> {
    const delayMovieAMs = options.delayMovieAMs ?? 0;
    const delayMovieStage4Ms = options.delayMovieStage4Ms ?? 0;
    const playstateCommands: RecordedPlaystateCommand[] = [];
    const requests: RecordedApiRequest[] = [];
    const savedPreferences: unknown[] = [];
    const savedServerConfigs: unknown[] = [];
    const sessionCommands: RecordedSessionCommand[] = [];
    const wsConnections: string[] = [];
    const wsReceivedMessages: unknown[] = [];
    const wsSockets = new Set<Duplex>();
    const ultraSessionState: MockUltraSessionState = {
        audioStreamIndex: 1,
        isPaused: false,
        subtitleStreamIndex: 2,
        trackIndex: 0
    };
    let currentCustomPrefs: Readonly<Record<string, string | null>> =
        options.customPrefs ?? {
            autoSkipIntro: 'true',
            showCodecBadges: 'true',
            showUpNext: 'true'
        };
    let currentSessionsMode: TestSessionsMode =
        options.sessionsMode ?? 'default';
    let quickConnectPolls = 0;
    let releaseDisplayPreferencesGate: (() => void) | null = null;
    let releaseMovieAGate: (() => void) | null = null;
    let resumeItemsReversed = false;
    const displayPreferencesGate =
        options.holdDisplayPreferences === true
            ? new Promise<void>((resolve) => {
                  releaseDisplayPreferencesGate = resolve;
              })
            : Promise.resolve();
    const movieAGate =
        options.holdMovieA === true
            ? new Promise<void>((resolve) => {
                  releaseMovieAGate = resolve;
              })
            : Promise.resolve();
    const server: Server = createServer((req, res) => {
        void (async (): Promise<void> => {
            const url = req.url ?? '/';
            const pathname = url.split('?')[0] ?? url;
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

            if (tryHandleStaticOrArtworkRoute(method, pathname, res)) {
                return;
            }

            if (method === 'GET' && pathname.includes('/Trickplay/')) {
                requests.push({
                    authorization: req.headers.authorization,
                    body: null,
                    method,
                    url
                });
                res.writeHead(200, {
                    'Access-Control-Allow-Origin': '*',
                    'Content-Type': 'image/png'
                });
                res.end(TRANSPARENT_PIXEL_PNG);

                return;
            }

            const rawBody = await readBody(req);
            let parsedBody: unknown = null;

            if (rawBody.length > 0) {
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

            if (
                method === 'GET' &&
                pathname === '/api/DisplayPreferences/usersettings'
            ) {
                await displayPreferencesGate;
                sendJson(res, {
                    CustomPrefs: currentCustomPrefs,
                    Id: 'usersettings'
                });

                return;
            }

            if (method === 'GET' && pathname === '/api/Playback/BitrateTest') {
                const parsedUrl = new URL(url, 'http://127.0.0.1');
                const requestedSize = Number(
                    parsedUrl.searchParams.get('size') ?? '500000'
                );
                const payloadSize =
                    Number.isFinite(requestedSize) && requestedSize > 0
                        ? Math.min(Math.trunc(requestedSize), 10_000_000)
                        : 500_000;

                res.writeHead(200, {
                    'Access-Control-Allow-Origin': '*',
                    'Content-Type': 'application/octet-stream'
                });
                res.end(Buffer.alloc(payloadSize));

                return;
            }

            if (
                method === 'POST' &&
                pathname === '/api/DisplayPreferences/usersettings'
            ) {
                savedPreferences.push(parsedBody);

                if (
                    isRecord(parsedBody) &&
                    isRecord(parsedBody['CustomPrefs'])
                ) {
                    const nextPrefs: Record<string, string | null> = {};

                    for (const [key, value] of Object.entries(
                        parsedBody['CustomPrefs']
                    )) {
                        if (typeof value === 'string' || value === null) {
                            nextPrefs[key] = value;
                        }
                    }

                    currentCustomPrefs = nextPrefs;
                }

                sendNoContent(res);

                return;
            }

            if (method === 'GET' && pathname === '/api/System/Info/Public') {
                sendJson(res, {
                    Id: 'srv-e2e',
                    LocalAddress: 'http://127.0.0.1:8096',
                    ProductName: 'Jellyfin Server',
                    ServerName: 'E2E Home Server',
                    Version: '10.10.7'
                });

                return;
            }

            if (method === 'GET' && pathname === '/api/QuickConnect/Enabled') {
                sendJson(res, true);

                return;
            }

            if (
                method === 'POST' &&
                pathname === '/api/QuickConnect/Initiate'
            ) {
                const auth = req.headers.authorization ?? '';

                if (
                    !auth.startsWith('MediaBrowser ') ||
                    !auth.includes('DeviceId=')
                ) {
                    sendStatusJson(res, 401, {
                        error: 'Missing DeviceId authorization'
                    });

                    return;
                }

                sendJson(res, {
                    Authenticated: false,
                    Code: '842917',
                    Secret: 'qc-secret-e2e'
                });

                return;
            }

            if (method === 'GET' && pathname === '/api/QuickConnect/Connect') {
                const parsedUrl = new URL(url, 'http://127.0.0.1');

                if (parsedUrl.searchParams.get('secret') !== 'qc-secret-e2e') {
                    sendStatusJson(res, 404, {
                        error: 'Unknown Quick Connect secret'
                    });

                    return;
                }

                quickConnectPolls += 1;
                sendJson(res, {
                    Authenticated: quickConnectPolls >= 2,
                    Code: '842917',
                    Secret: 'qc-secret-e2e'
                });

                return;
            }

            if (
                method === 'POST' &&
                pathname === '/api/Users/AuthenticateWithQuickConnect'
            ) {
                const auth = req.headers.authorization ?? '';
                const secret =
                    isRecord(parsedBody) &&
                    typeof parsedBody['Secret'] === 'string'
                        ? parsedBody['Secret']
                        : '';

                if (
                    !auth.startsWith('MediaBrowser ') ||
                    !auth.includes('DeviceId=') ||
                    secret !== 'qc-secret-e2e'
                ) {
                    sendStatusJson(res, 400, {
                        error: 'Invalid Quick Connect authentication request'
                    });

                    return;
                }

                sendJson(res, {
                    AccessToken: 'token-qc-e2e',
                    User: {
                        Id: 'u-qc',
                        Name: 'Alex',
                        Policy: { IsAdministrator: false }
                    }
                });

                return;
            }

            if (method === 'GET' && pathname === '/api/Items/auth-fail-item') {
                sendStatusJson(res, 401, { error: 'Unauthorized' });

                return;
            }

            if (
                method === 'POST' &&
                pathname === '/api/Users/AuthenticateByName'
            ) {
                sendJson(res, {
                    AccessToken: 'settings-tok',
                    User: { Id: 'u-1', Policy: { IsAdministrator: true } }
                });

                return;
            }

            if (method === 'GET' && pathname === '/api/System/Configuration') {
                sendJson(res, {
                    CastReceiverApplications: [
                        { Id: 'F007D354', Name: 'Stable' }
                    ],
                    ServerName: 'Test Jellyfin'
                });

                return;
            }

            if (method === 'POST' && pathname === '/api/System/Configuration') {
                savedServerConfigs.push(parsedBody);
                sendNoContent(res);

                return;
            }

            if (method === 'POST' && pathname === '/api/Sessions/Logout') {
                sendNoContent(res);

                return;
            }

            if (method === 'GET' && pathname === '/api/Sessions') {
                const parsedUrl = new URL(url, 'http://127.0.0.1');
                const controllableByUserId = parsedUrl.searchParams.get(
                    'controllableByUserId'
                );

                sendJson(
                    res,
                    buildMockSessionsPayload(
                        currentSessionsMode,
                        controllableByUserId,
                        ultraSessionState
                    )
                );

                return;
            }

            const playstateCmdMatch =
                /^\/api\/Sessions\/([^/]+)\/Playing\/([^/]+)$/.exec(pathname);

            if (
                method === 'POST' &&
                playstateCmdMatch?.[1] !== undefined &&
                playstateCmdMatch[1].length > 0 &&
                playstateCmdMatch[2] !== undefined &&
                playstateCmdMatch[2].length > 0
            ) {
                const parsedUrl = new URL(url, 'http://127.0.0.1');
                const rawTicks =
                    parsedUrl.searchParams.get('seekPositionTicks');
                const parsedTicks =
                    rawTicks !== null && rawTicks.trim().length > 0
                        ? Number(rawTicks)
                        : Number.NaN;
                const command = decodeURIComponent(playstateCmdMatch[2]);
                const sessionId = decodeURIComponent(playstateCmdMatch[1]);

                applyUltraPlaystateMutation(
                    sessionId,
                    command,
                    ultraSessionState
                );
                playstateCommands.push({
                    command,
                    seekPositionTicks: Number.isFinite(parsedTicks)
                        ? parsedTicks
                        : null,
                    sessionId
                });
                sendNoContent(res);

                return;
            }

            const sessionCmdMatch = /^\/api\/Sessions\/([^/]+)\/Command$/.exec(
                pathname
            );

            if (
                method === 'POST' &&
                sessionCmdMatch?.[1] !== undefined &&
                sessionCmdMatch[1].length > 0
            ) {
                const sessionId = decodeURIComponent(sessionCmdMatch[1]);

                applyUltraSessionCommandMutation(
                    sessionId,
                    parsedBody,
                    ultraSessionState
                );
                sessionCommands.push({
                    body: parsedBody,
                    sessionId
                });
                sendNoContent(res);

                return;
            }

            if (method === 'GET' && pathname === '/api/UserItems/Resume') {
                const ambientItems = [
                    {
                        BackdropImageTags: ['resume-bd-tag'],
                        Id: 'resume-movie',
                        MediaType: 'Video',
                        Name: 'Blade Runner 2049',
                        Type: 'Movie',
                        UserData: { PlayedPercentage: 42 }
                    },
                    {
                        BackdropImageTags: ['ambient-bd-2'],
                        Id: 'ambient-2',
                        MediaType: 'Video',
                        Name: 'Arrival',
                        Type: 'Movie',
                        UserData: { PlayedPercentage: 18 }
                    }
                ];
                const orderedItems = resumeItemsReversed
                    ? [...ambientItems].reverse()
                    : ambientItems;

                sendJson(res, {
                    Items: orderedItems,
                    TotalRecordCount: orderedItems.length
                });

                return;
            }

            if (method === 'GET' && pathname === '/api/subs/ep-1.ass') {
                sendText(res, 'text/x-ssa; charset=utf-8', SAMPLE_ASS_SUBTITLE);

                return;
            }

            if (
                method === 'GET' &&
                /^\/api\/subs\/vtt-multi-\d+\.vtt$/.test(pathname)
            ) {
                sendText(res, 'text/vtt; charset=utf-8', SAMPLE_VTT_SUBTITLE);

                return;
            }

            if (method === 'POST' && pathname === '/api/LiveStreams/Close') {
                sendNoContent(res);

                return;
            }

            if (pathname === '/api/Items/movie-a') {
                await movieAGate;

                if (delayMovieAMs > 0) {
                    await new Promise((resolve) =>
                        setTimeout(resolve, delayMovieAMs)
                    );
                }
            }

            if (
                pathname === '/api/Items/movie-stage4' &&
                delayMovieStage4Ms > 0
            ) {
                await new Promise((resolve) =>
                    setTimeout(resolve, delayMovieStage4Ms)
                );
            }

            const fixturePayload = resolveMockMediaFixture(
                method,
                pathname,
                parsedBody
            );

            if (fixturePayload !== undefined) {
                sendJson(res, fixturePayload);

                return;
            }

            sendJson(res, { Items: [] });
        })();
    });

    attachWebSocketHandler(
        server,
        wsConnections,
        wsReceivedMessages,
        wsSockets
    );

    await new Promise<void>((resolve) => {
        server.listen(0, '127.0.0.1', () => {
            resolve();
        });
    });

    const address = server.address();

    if (address === null || typeof address === 'string') {
        throw new Error('Failed to bind E2E HTTP server');
    }

    const baseUrl = `http://127.0.0.1:${address.port}`;

    return {
        apiBaseUrl: `${baseUrl}/api`,
        close: (): Promise<void> =>
            new Promise((resolve) => {
                releaseDisplayPreferencesGate?.();
                releaseMovieAGate?.();

                for (const wsSocket of wsSockets) {
                    wsSocket.destroy();
                }

                wsSockets.clear();
                server.close(() => {
                    resolve();
                });
                server.closeAllConnections();
            }),
        playstateCommands,
        receiverUrl: `${baseUrl}/receiver/`,
        releaseDisplayPreferences: (
            overridePrefs?: Readonly<Record<string, string | null>>
        ): void => {
            if (overridePrefs !== undefined) {
                currentCustomPrefs = overridePrefs;
            }

            releaseDisplayPreferencesGate?.();
        },
        releaseMovieA: (): void => {
            releaseMovieAGate?.();
        },
        requests,
        rotateResumeItems: (): void => {
            resumeItemsReversed = !resumeItemsReversed;
        },
        savedPreferences,
        savedServerConfigs,
        sendWsJson: (payload: unknown): void => {
            const frame = encodeWsTextFrame(JSON.stringify(payload));

            for (const wsSocket of wsSockets) {
                if (!wsSocket.destroyed) {
                    wsSocket.write(frame);
                }
            }
        },
        sessionCommands,
        setSessionsMode: (mode: TestSessionsMode): void => {
            currentSessionsMode = mode;
        },
        settingsUrl: `${baseUrl}/receiver/settings.html`,
        wsConnections,
        wsReceivedMessages
    };
}
