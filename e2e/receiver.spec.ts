import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
    createServer,
    type IncomingMessage,
    type Server,
    type ServerResponse
} from 'node:http';
import { extname, join, resolve as resolvePath } from 'node:path';
import type { Duplex } from 'node:stream';
import { expect, type Page, test } from '@playwright/test';

interface CspViolationEntry {
    readonly blockedURI: string;
    readonly effectiveDirective: string;
    readonly violatedDirective: string;
}

interface BrowserDiagnosticsHandle {
    readonly consoleErrors: readonly string[];
    readonly getCspViolations: () => Promise<readonly CspViolationEntry[]>;
    readonly pageErrors: readonly string[];
}

interface DocumentSecurityMeta {
    readonly csp: string;
    readonly referrer: string;
}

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
    readonly savedPreferences: unknown[];
    readonly savedServerConfigs: unknown[];
    readonly sendWsJson: (payload: unknown) => void;
    readonly settingsUrl: string;
    readonly wsConnections: string[];
    readonly wsReceivedMessages: unknown[];
}

interface E2eQueueItem {
    readonly itemId?: number;
    readonly media?: {
        readonly contentId?: string;
        readonly contentType?: string;
        readonly metadata?: {
            readonly title?: string;
        };
    };
}

interface E2eLoadCall {
    readonly activeTrackIds?: number[];
    readonly currentTime?: number;
    readonly media?: {
        readonly customData?: { readonly itemId?: string };
        readonly streamType?: string;
        readonly tracks?: readonly {
            readonly language?: string;
            readonly name?: string;
            readonly trackId?: number;
            readonly type?: string;
        }[];
    };
    readonly playbackRate?: number;
}

interface E2eTransferSnapshot {
    readonly auth?: {
        readonly accessToken?: string;
        readonly clientVersion?: string;
        readonly deviceId?: string;
        readonly deviceName?: string;
        readonly serverAddress?: string;
    };
    readonly currentIndex?: number;
    readonly playbackRate?: number;
    readonly preferences?: Readonly<Record<string, unknown>>;
    readonly queueItems?: readonly { readonly Id?: string }[];
    readonly repeatMode?: string;
    readonly startPositionTicks?: number;
}

interface E2eBridge {
    readonly emitMediaFinished: (endedReason: string) => void;
    readonly emitShutdown: () => void;
    readonly emitTimeUpdate: (sec: number) => void;
    readonly getActiveTrackIds: () => number[];
    readonly getLoadCalls: () => E2eLoadCall[];
    readonly getPlaybackRate: () => number;
    readonly getPlayerState: () => string;
    readonly getQueueItems: () => E2eQueueItem[];
    readonly getSeekCalls: () => number[];
    readonly invokeResumeSession: (state: unknown) => unknown;
    readonly invokeStoreSession: () => E2eTransferSnapshot | null;
    readonly probeManifestAuth: (url: string) => string | null;
    readonly sendLegacy: (payload: Record<string, unknown>) => void;
    readonly sendTinkerNorth: (payload: Record<string, unknown>) => void;
}

declare global {
    interface Window {
        __cspViolations?: CspViolationEntry[];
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

const TRANSPARENT_PIXEL_PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
    'base64'
);

const SAMPLE_ASS_SUBTITLE = [
    '[Script Info]',
    'Title: Episode 1 Subtitles',
    'ScriptType: v4.00+',
    'PlayResX: 1920',
    'PlayResY: 1080',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    'Style: Default,Arial,72,&H00FFFFFF,&H000000FF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,4,2,2,40,40,60,1',
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    'Dialogue: 0,0:01:50.00,0:02:15.00,Default,,0,0,0,,Hello from client-rendered ASS!'
].join('\n');

const CAF_BROWSER_STUB = `
(() => {
    const playerListeners = new Map();
    const systemListeners = new Map();
    const customListeners = new Map();
    const interceptors = new Map();
    const sentMessages = [];
    const loadCalls = [];
    const seekCalls = [];
    let queueItems = [];
    let currentPlaybackRate = 1;
    let currentTimeSec = 0;
    let mediaInfo = null;
    let mediaPlaybackInfoHandler = null;
    let playerState = 'IDLE';
    let loadedAudioTracks = [];
    let loadedTracks = [];
    let activeAudioTrackId = null;
    let activeTrackIds = [];
    let startOptions = null;

    class SimpleBox {}
    class SetPlaybackRateRequestData {}
    class StoreSessionResponseData {
        constructor(sessionState = {}) {
            this.sessionState = sessionState;
        }
    }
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
    class QueueItem {
        constructor(itemId) {
            this.itemId = itemId;
            this.media = null;
        }
    }

    const emitPlayer = (type, payload = {}) => {
        const event = { type, ...payload };
        for (const fn of [...(playerListeners.get(type) ?? [])]) {
            fn(event);
        }
    };

    const audioTracksManager = {
        getActiveId: () => activeAudioTrackId,
        getTrackById: (id) =>
            loadedAudioTracks.find((t) => t.trackId === id) ?? null,
        getTracks: () => [...loadedAudioTracks],
        getTracksByLanguage: (lang) =>
            loadedAudioTracks.filter((t) => t.language === lang),
        setActiveById: (id) => {
            activeAudioTrackId = id;
        },
        setActiveByLanguage: (lang) => {
            const match = loadedAudioTracks.find((t) => t.language === lang);
            if (match) {
                activeAudioTrackId = match.trackId;
            }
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

    const queueManager = {
        getCurrentItem: () => {
            if (playerState === 'IDLE' || !mediaInfo) {
                return null;
            }
            const activeItemId = mediaInfo.customData?.itemId;
            return (
                queueItems.find(
                    (entry) => entry.media?.contentId === activeItemId
                ) ?? null
            );
        },
        getItems: () => [...queueItems],
        insertItems: (items, insertBefore) => {
            if (!Array.isArray(items) || items.length === 0) {
                return;
            }
            if (typeof insertBefore === 'number') {
                const idx = queueItems.findIndex(
                    (entry) => entry.itemId === insertBefore
                );
                if (idx >= 0) {
                    queueItems.splice(idx, 0, ...items);
                    return;
                }
            }
            queueItems.push(...items);
        },
        removeItems: (itemIds) => {
            const toRemove = new Set(itemIds ?? []);
            queueItems = queueItems.filter((item) => !toRemove.has(item.itemId));
        }
    };

    const playerManager = {
        addEventListener: (type, fn) => {
            const types = Array.isArray(type) ? type : [type];
            for (const t of types) {
                if (!playerListeners.has(t)) playerListeners.set(t, new Set());
                playerListeners.get(t).add(fn);
            }
        },
        getAudioTracksManager: () => audioTracksManager,
        getCurrentTimeSec: () => currentTimeSec,
        getMediaInformation: () => mediaInfo,
        getPlaybackRate: () => currentPlaybackRate,
        getPlayerState: () => playerState,
        getQueueManager: () => queueManager,
        getStats: () => ({
            decodedFrames: 600,
            droppedFrames: 1,
            estimatedBandwidth: 35_000_000,
            height: 2160,
            stallsDetected: 0,
            streamBandwidth: 20_000_000,
            width: 3840
        }),
        getTextTracksManager: () => textTracksManager,
        load: async (req) => {
            const hadMedia = mediaInfo !== null && playerState !== 'IDLE';
            const prevTime = currentTimeSec;
            if (mediaPlaybackInfoHandler && startOptions?.playbackConfig) {
                mediaPlaybackInfoHandler(req, startOptions.playbackConfig);
            }
            loadCalls.push(req);
            if (hadMedia) {
                emitPlayer('MEDIA_FINISHED', {
                    currentMediaTime: prevTime,
                    endedReason: 'INTERRUPTED'
                });
            }
            mediaInfo = req.media ?? null;
            currentTimeSec = req.currentTime ?? 0;
            currentPlaybackRate =
                typeof req.playbackRate === 'number' &&
                Number.isFinite(req.playbackRate) &&
                req.playbackRate > 0
                    ? req.playbackRate
                    : 1;
            const allTracks = req.media?.tracks ?? [];
            loadedTracks = allTracks.filter((t) => t.type === 'TEXT');
            loadedAudioTracks = allTracks.filter((t) => t.type === 'AUDIO');
            activeAudioTrackId = loadedAudioTracks[0]?.trackId ?? null;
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
            seekCalls.push(time);
            currentTimeSec = time;
        },
        sendLocalMediaRequest: (req) => {
            if (
                req instanceof SetPlaybackRateRequestData &&
                typeof req.playbackRate === 'number' &&
                Number.isFinite(req.playbackRate) &&
                req.playbackRate > 0
            ) {
                currentPlaybackRate = req.playbackRate;
                emitPlayer('RATE_CHANGE', {
                    currentMediaTime: currentTimeSec,
                    playbackRate: currentPlaybackRate
                });
            }
        },
        setMediaPlaybackInfoHandler: (fn) => {
            mediaPlaybackInfoHandler = fn;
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
            (mime === 'video/mp4' && (!codec || codec.startsWith('avc1'))) ||
            (mime === 'audio/mp4' && (codec === 'ec-3' || codec === 'ac-3')),
        getDeviceCapabilities: () => ({
            cast_lite_only: false,
            display_supported: true,
            dpad_input_supported: false,
            hi_res_audio_supported: true,
            is_dolby_atmos_supported: true,
            is_dv_supported: true,
            is_group: false,
            is_hdr_supported: false,
            sleep_timer_overlay_supported: false,
            touch_input_supported: false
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
                    RATE_CHANGE: 'RATE_CHANGE',
                    TIME_UPDATE: 'TIME_UPDATE'
                }
            },
            messages: {
                AudiobookChapterMediaMetadata: SimpleBox,
                Command: {
                    ALL_BASIC_MEDIA: 12303,
                    EDIT_TRACKS: 4096,
                    PLAYBACK_RATE: 8192,
                    QUEUE_NEXT: 64,
                    QUEUE_PREV: 128,
                    STREAM_TRANSFER: 262144
                },
                GenericMediaMetadata: SimpleBox,
                HlsSegmentFormat: { FMP4: 'FMP4', TS: 'TS' },
                HlsVideoSegmentFormat: { FMP4: 'FMP4', MPEG2_TS: 'MPEG2_TS' },
                Image: CastImage,
                LoadRequestData: SimpleBox,
                MediaInformation: SimpleBox,
                MessageType: {
                    EDIT_AUDIO_TRACKS: 'EDIT_AUDIO_TRACKS',
                    EDIT_TRACKS_INFO: 'EDIT_TRACKS_INFO',
                    QUEUE_UPDATE: 'QUEUE_UPDATE',
                    RESUME_SESSION: 'RESUME_SESSION',
                    SEEK: 'SEEK',
                    SESSION_STATE: 'SESSION_STATE',
                    SET_PLAYBACK_RATE: 'SET_PLAYBACK_RATE',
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
                QueueItem,
                SetPlaybackRateRequestData,
                StoreSessionResponseData,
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
                TrackType: { AUDIO: 'AUDIO', TEXT: 'TEXT' },
                TvShowMediaMetadata: SimpleBox
            },
            system: {
                DeviceCapabilities: {
                    CAST_LITE_ONLY: 'cast_lite_only',
                    DISPLAY_SUPPORTED: 'display_supported',
                    DPAD_INPUT_SUPPORTED: 'dpad_input_supported',
                    HI_RES_AUDIO_SUPPORTED: 'hi_res_audio_supported',
                    IS_DOLBY_ATMOS_SUPPORTED: 'is_dolby_atmos_supported',
                    IS_DV_SUPPORTED: 'is_dv_supported',
                    IS_GROUP: 'is_group',
                    IS_HDR_SUPPORTED: 'is_hdr_supported',
                    SLEEP_TIMER_OVERLAY_SUPPORTED: 'sleep_timer_overlay_supported',
                    TOUCH_INPUT_SUPPORTED: 'touch_input_supported'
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
                    CAPTIONS: 'captions',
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
        emitMediaFinished: (endedReason) => {
            playerState = 'IDLE';
            emitPlayer('MEDIA_FINISHED', {
                currentMediaTime: currentTimeSec,
                endedReason
            });
        },
        emitShutdown: () => {
            for (const fn of [...(systemListeners.get('shutdown') ?? [])]) {
                fn({ type: 'shutdown' });
            }
        },
        emitTimeUpdate: (sec) => {
            currentTimeSec = sec;
            emitPlayer('TIME_UPDATE', { currentMediaTime: currentTimeSec });
        },
        getActiveTrackIds: () => [...activeTrackIds],
        getLoadCalls: () => loadCalls,
        getPlaybackRate: () => currentPlaybackRate,
        getPlayerState: () => playerState,
        getQueueItems: () => [...queueItems],
        getSeekCalls: () => [...seekCalls],
        invokeResumeSession: (state) => {
            const interceptor = interceptors.get('RESUME_SESSION');
            const sessionState =
                state && typeof state === 'object' && 'customData' in state
                    ? state
                    : { customData: { jellyfinTransfer: state } };
            const request = { sessionState };
            return interceptor ? interceptor(request) : request;
        },
        invokeStoreSession: () => {
            const interceptor = interceptors.get('SESSION_STATE');
            const response = new StoreSessionResponseData({ customData: {} });
            const result = interceptor ? interceptor(response) : response;
            return result?.sessionState?.customData?.jellyfinTransfer ?? null;
        },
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
        },
        sendTinkerNorth: (payload) => {
            const listeners = [
                ...(customListeners.get('urn:x-cast:com.tinkernorth.jellyfin') ?? [])
            ];
            for (const fn of listeners) {
                fn({ data: payload, senderId: 'phone-sender', type: 'message' });
            }
        }
    };
})();
`;

/**
 * Narrow an unknown value to a plain object record.
 * @param value - Candidate value to test.
 * @returns True when value is a non-null, non-array object.
 */
function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Extract an array of plain records from a named property on a parent record.
 * @param parent - Parent record to inspect.
 * @param key - Property key expected to hold an array.
 * @returns Filtered list of plain record entries.
 */
function readRecordArray(
    parent: Readonly<Record<string, unknown>>,
    key: string
): readonly Readonly<Record<string, unknown>>[] {
    const raw = parent[key];

    if (!Array.isArray(raw)) {
        return [];
    }

    return raw.filter((entry): entry is Readonly<Record<string, unknown>> =>
        isRecord(entry)
    );
}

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
 * Attach real-Chromium listeners capturing CSP violations, uncaught page errors, and console errors.
 * @param page - Playwright Page instance before initial navigation.
 * @returns Handle providing recorded errors and an async CSP violation reader.
 */
async function attachBrowserDiagnostics(
    page: Page
): Promise<BrowserDiagnosticsHandle> {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];

    await page.addInitScript(() => {
        const violations: CspViolationEntry[] = [];

        window.__cspViolations = violations;
        document.addEventListener(
            'securitypolicyviolation',
            (event) => {
                violations.push({
                    blockedURI: event.blockedURI,
                    effectiveDirective: event.effectiveDirective,
                    violatedDirective: event.violatedDirective
                });
            },
            true
        );
    });

    page.on('pageerror', (error) => {
        pageErrors.push(error.message);
    });
    page.on('console', (message) => {
        if (message.type() === 'error') {
            consoleErrors.push(message.text());
        }
    });

    return {
        consoleErrors,
        getCspViolations: (): Promise<readonly CspViolationEntry[]> =>
            page.evaluate(() => window.__cspViolations ?? []),
        pageErrors
    };
}

/**
 * Assert that a happy-path page recorded zero CSP violations, zero uncaught page errors, and zero console errors.
 * @param diagnostics - Active BrowserDiagnosticsHandle for the Playwright page.
 */
async function expectZeroBrowserErrors(
    diagnostics: BrowserDiagnosticsHandle
): Promise<void> {
    expect(await diagnostics.getCspViolations()).toStrictEqual([]);
    expect(diagnostics.pageErrors).toStrictEqual([]);
    expect(diagnostics.consoleErrors).toStrictEqual([]);
}

/**
 * Read the served referrer policy and Content-Security-Policy meta tag contents from the live document.
 * @param page - Playwright Page instance after navigation.
 * @returns Served CSP and referrer meta attribute values.
 */
function readDocumentSecurityMeta(page: Page): Promise<DocumentSecurityMeta> {
    return page.evaluate(() => ({
        csp:
            document
                .querySelector('meta[http-equiv="Content-Security-Policy"]')
                ?.getAttribute('content') ?? '',
        referrer:
            document
                .querySelector('meta[name="referrer"]')
                ?.getAttribute('content') ?? ''
    }));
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

const WS_MAGIC_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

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
 * Start a local HTTP server serving compiled dist/ assets and mock Jellyfin API routes.
 * @param delayMovieAMs - Optional artificial delay on /Items/movie-a for race testing.
 * @returns Running TestServerHandle.
 */
async function startTestServer(delayMovieAMs = 0): Promise<TestServerHandle> {
    const requests: RecordedApiRequest[] = [];
    const savedPreferences: unknown[] = [];
    const savedServerConfigs: unknown[] = [];
    const wsConnections: string[] = [];
    const wsReceivedMessages: unknown[] = [];
    const wsSockets = new Set<Duplex>();
    let quickConnectPolls = 0;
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

            if (pathname === '/receiver/' || pathname === '/receiver') {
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

            if (pathname === '/receiver/settings.html') {
                const html = readFileSync(
                    join(DIST_DIR, 'settings.html'),
                    'utf8'
                );

                res.writeHead(200, {
                    'Content-Type': 'text/html; charset=utf-8'
                });
                res.end(html);

                return;
            }

            if (pathname === '/caf-stub.js') {
                res.writeHead(200, {
                    'Content-Type': 'application/javascript; charset=utf-8'
                });
                res.end(CAF_BROWSER_STUB);

                return;
            }

            if (pathname.startsWith('/receiver/')) {
                const relPath = pathname.slice('/receiver/'.length);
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

            if (method === 'GET' && pathname.includes('/Images/')) {
                res.writeHead(200, {
                    'Access-Control-Allow-Origin': '*',
                    'Content-Type': 'image/png'
                });
                res.end(TRANSPARENT_PIXEL_PNG);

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

            if (
                method === 'GET' &&
                pathname === '/api/DisplayPreferences/usersettings'
            ) {
                sendJson(res, {
                    CustomPrefs: {
                        autoSkipIntro: 'true',
                        showCodecBadges: 'true',
                        showUpNext: 'true'
                    },
                    Id: 'usersettings'
                });

                return;
            }

            if (
                method === 'POST' &&
                pathname === '/api/DisplayPreferences/usersettings'
            ) {
                savedPreferences.push(parsedBody);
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

            if (method === 'GET' && pathname === '/api/MediaSegments/ep-1') {
                sendJson(res, {
                    Items: [
                        {
                            EndTicks: 600_000_000,
                            Id: 'seg-intro',
                            StartTicks: 100_000_000,
                            Type: 'Intro'
                        },
                        {
                            EndTicks: 3_600_000_000,
                            Id: 'seg-outro',
                            StartTicks: 3_300_000_000,
                            Type: 'Outro'
                        }
                    ]
                });

                return;
            }

            if (method === 'GET' && pathname === '/api/Audio/track-1/Lyrics') {
                sendJson(res, {
                    Lyrics: [
                        { Start: 0, Text: 'First verse begins' },
                        { Start: 100_000_000, Text: 'Chorus shines bright' },
                        { Start: 200_000_000, Text: 'Bridge fades away' }
                    ]
                });

                return;
            }

            if (method === 'GET' && pathname === '/api/UserItems/Resume') {
                sendJson(res, {
                    Items: [
                        {
                            BackdropImageTags: ['resume-bd-tag'],
                            Id: 'resume-movie',
                            MediaType: 'Video',
                            Name: 'Resume Feature',
                            Type: 'Movie',
                            UserData: { PlayedPercentage: 42 }
                        }
                    ],
                    TotalRecordCount: 1
                });

                return;
            }

            if (method === 'GET' && pathname === '/api/subs/ep-1.ass') {
                sendText(res, 'text/x-ssa; charset=utf-8', SAMPLE_ASS_SUBTITLE);

                return;
            }

            if (pathname === '/api/Items/movie-a/PlaybackInfo') {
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

            if (pathname === '/api/Items/movie-b/PlaybackInfo') {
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

            if (pathname === '/api/Items/ep-1/PlaybackInfo') {
                sendJson(res, {
                    MediaSources: [
                        {
                            Bitrate: 24_000_000,
                            Container: 'mp4',
                            DefaultAudioStreamIndex: 1,
                            DefaultSubtitleStreamIndex: null,
                            Id: 'src-ep-1',
                            MediaStreams: [
                                {
                                    Codec: 'hevc',
                                    Height: 2160,
                                    Index: 0,
                                    Type: 'Video',
                                    VideoRange: 'HDR',
                                    VideoRangeType: 'HDR10',
                                    Width: 3840
                                },
                                {
                                    Channels: 6,
                                    Codec: 'eac3',
                                    DisplayTitle: 'English 5.1 E-AC-3',
                                    Index: 1,
                                    Language: 'eng',
                                    Type: 'Audio'
                                },
                                {
                                    Codec: 'ass',
                                    DeliveryMethod: 'External',
                                    DeliveryUrl: '/subs/ep-1.ass',
                                    DisplayTitle: 'English (ASS)',
                                    Index: 3,
                                    Language: 'eng',
                                    Type: 'Subtitle'
                                }
                            ],
                            Protocol: 'Http',
                            RunTimeTicks: 3_600_000_000,
                            SupportsDirectPlay: true,
                            SupportsDirectStream: true,
                            SupportsTranscoding: true
                        }
                    ],
                    PlaySessionId: 'ps-e2e-ep-1'
                });

                return;
            }

            if (pathname === '/api/Items/ep-2/PlaybackInfo') {
                sendJson(res, {
                    MediaSources: [
                        {
                            Bitrate: 18_000_000,
                            Container: 'mp4',
                            DefaultAudioStreamIndex: 1,
                            DefaultSubtitleStreamIndex: null,
                            Id: 'src-ep-2',
                            MediaStreams: [
                                {
                                    Codec: 'h264',
                                    Height: 1080,
                                    Index: 0,
                                    Type: 'Video',
                                    Width: 1920
                                },
                                {
                                    Channels: 6,
                                    Codec: 'eac3',
                                    Index: 1,
                                    Language: 'eng',
                                    Type: 'Audio'
                                }
                            ],
                            Protocol: 'Http',
                            RunTimeTicks: 3_600_000_000,
                            SupportsDirectPlay: true,
                            SupportsDirectStream: true,
                            SupportsTranscoding: true
                        }
                    ],
                    PlaySessionId: 'ps-e2e-ep-2'
                });

                return;
            }

            if (pathname === '/api/Items/track-1/PlaybackInfo') {
                sendJson(res, {
                    MediaSources: [
                        {
                            Bitrate: 3_200_000,
                            Container: 'flac',
                            DefaultAudioStreamIndex: 0,
                            Id: 'src-track-1',
                            MediaStreams: [
                                {
                                    BitDepth: 24,
                                    Channels: 2,
                                    Codec: 'flac',
                                    Index: 0,
                                    SampleRate: 96_000,
                                    Type: 'Audio'
                                }
                            ],
                            Protocol: 'Http',
                            RunTimeTicks: 2_400_000_000,
                            SupportsDirectPlay: true,
                            SupportsDirectStream: true,
                            SupportsTranscoding: true
                        }
                    ],
                    PlaySessionId: 'ps-e2e-track-1'
                });

                return;
            }

            if (pathname === '/api/Items/movie-hdr-tx/PlaybackInfo') {
                sendJson(res, {
                    MediaSources: [
                        {
                            Bitrate: 65_426_973,
                            Container: 'mkv',
                            DefaultAudioStreamIndex: 1,
                            DefaultSubtitleStreamIndex: null,
                            Id: 'src-hdr-tx',
                            MediaStreams: [
                                {
                                    BitRate: 60_524_721,
                                    Codec: 'hevc',
                                    Height: 2160,
                                    Index: 0,
                                    Type: 'Video',
                                    VideoRange: 'HDR',
                                    VideoRangeType: 'HDR10',
                                    Width: 3840
                                },
                                {
                                    BitRate: 4_288_624,
                                    Channels: 8,
                                    Codec: 'truehd',
                                    DisplayTitle: 'English TrueHD 7.1',
                                    Index: 1,
                                    Language: 'eng',
                                    Type: 'Audio'
                                }
                            ],
                            RunTimeTicks: 51_491_200_000,
                            SupportsDirectPlay: false,
                            SupportsDirectStream: false,
                            SupportsTranscoding: true,
                            TranscodingContainer: 'mp4',
                            TranscodingSubProtocol: 'hls',
                            TranscodingUrl:
                                '/api/videos/movie-hdr-tx/main.m3u8?VideoCodec=hevc,h264&AudioCodec=aac,opus,flac&VideoBitrate=35711376&AudioBitrate=4288624&MaxWidth=3840&MaxHeight=2160&SegmentContainer=mp4&hevc-rangetype=SDR&aac-audiochannels=2&TranscodeReasons=AudioCodecNotSupported,ContainerBitrateExceedsLimit'
                        }
                    ],
                    PlaySessionId: 'ps-e2e-hdr-tx'
                });

                return;
            }

            if (pathname === '/api/Items/movie-a') {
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

            if (pathname === '/api/Items/movie-b') {
                sendJson(res, {
                    Id: 'movie-b',
                    MediaType: 'Video',
                    Name: 'Movie B',
                    RunTimeTicks: 42_000_000_000,
                    Type: 'Movie'
                });

                return;
            }

            if (pathname === '/api/Items/ep-1') {
                sendJson(res, {
                    BackdropImageTags: ['ep1-bd'],
                    Chapters: [
                        { Name: 'Cold Open', StartPositionTicks: 0 },
                        {
                            Name: 'Opening Titles',
                            StartPositionTicks: 100_000_000
                        },
                        { Name: 'Act One', StartPositionTicks: 1_200_000_000 },
                        {
                            Name: 'Final Confrontation',
                            StartPositionTicks: 2_400_000_000
                        }
                    ],
                    Id: 'ep-1',
                    ImageTags: { Primary: 'ep1-primary' },
                    IndexNumber: 1,
                    MediaType: 'Video',
                    Name: 'Pilot Episode',
                    ParentIndexNumber: 1,
                    RunTimeTicks: 3_600_000_000,
                    SeriesId: 'series-1',
                    SeriesName: 'Cosmic Frontier',
                    Trickplay: {
                        'src-ep-1': {
                            '320': {
                                Height: 180,
                                Interval: 10_000,
                                ThumbnailCount: 36,
                                TileHeight: 10,
                                TileWidth: 10,
                                Width: 320
                            }
                        }
                    },
                    Type: 'Episode'
                });

                return;
            }

            if (pathname === '/api/Items/live-tv-1/PlaybackInfo') {
                sendJson(res, {
                    MediaSources: [
                        {
                            Container: 'ts',
                            Id: 'src-live-1',
                            IsInfiniteStream: true,
                            MediaStreams: [
                                {
                                    Codec: 'h264',
                                    Height: 1080,
                                    Index: 0,
                                    Type: 'Video',
                                    Width: 1920
                                }
                            ],
                            OpenToken: 'token-open-e2e-1',
                            Protocol: 'Http',
                            RequiresOpening: true,
                            SupportsDirectPlay: false,
                            SupportsDirectStream: false,
                            SupportsTranscoding: true
                        }
                    ],
                    PlaySessionId: 'ps-e2e-live-1'
                });

                return;
            }

            if (pathname === '/api/Items/live-tv-1') {
                sendJson(res, {
                    Id: 'live-tv-1',
                    MediaType: 'Video',
                    Name: 'News 24 Live',
                    Type: 'TvChannel'
                });

                return;
            }

            if (method === 'POST' && pathname === '/api/LiveStreams/Open') {
                sendJson(res, {
                    MediaSource: {
                        Container: 'ts',
                        Id: 'src-live-1',
                        IsInfiniteStream: true,
                        LiveStreamId: 'ls-e2e-1',
                        MediaStreams: [
                            {
                                Codec: 'h264',
                                Height: 1080,
                                Index: 0,
                                Type: 'Video',
                                Width: 1920
                            }
                        ],
                        Protocol: 'Http',
                        RequiresClosing: true,
                        SupportsDirectPlay: false,
                        SupportsDirectStream: false,
                        SupportsTranscoding: true,
                        TranscodingContainer: 'mp4',
                        TranscodingSubProtocol: 'hls',
                        TranscodingUrl: '/api/videos/live-tv-1/live.m3u8'
                    }
                });

                return;
            }

            if (method === 'POST' && pathname === '/api/LiveStreams/Close') {
                sendNoContent(res);

                return;
            }

            if (pathname === '/api/Items/ep-2') {
                sendJson(res, {
                    BackdropImageTags: ['ep2-bd'],
                    Id: 'ep-2',
                    ImageTags: { Primary: 'ep2-primary' },
                    IndexNumber: 2,
                    MediaType: 'Video',
                    Name: 'Into the Nebula',
                    ParentIndexNumber: 1,
                    RunTimeTicks: 3_600_000_000,
                    SeriesId: 'series-1',
                    SeriesName: 'Cosmic Frontier',
                    Type: 'Episode'
                });

                return;
            }

            if (pathname === '/api/Items/track-1') {
                sendJson(res, {
                    Album: 'Midnight Echoes',
                    AlbumArtist: 'Nova Ensemble',
                    AlbumId: 'album-1',
                    AlbumPrimaryImageTag: 'album1-tag',
                    Artists: ['Nova Ensemble'],
                    Id: 'track-1',
                    ImageTags: { Primary: 'track1-tag' },
                    MediaType: 'Audio',
                    Name: 'Starlight Overture',
                    RunTimeTicks: 2_400_000_000,
                    Type: 'Audio'
                });

                return;
            }

            if (pathname === '/api/Items/movie-hdr-tx') {
                sendJson(res, {
                    Id: 'movie-hdr-tx',
                    MediaType: 'Video',
                    Name: 'HDR Transcode Feature',
                    RunTimeTicks: 51_491_200_000,
                    Type: 'Movie'
                });

                return;
            }

            if (pathname === '/api/Items/xss-item') {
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

    if (!address || typeof address === 'string') {
        throw new Error('Failed to bind E2E HTTP server');
    }

    const baseUrl = `http://127.0.0.1:${address.port}`;

    return {
        apiBaseUrl: `${baseUrl}/api`,
        close: (): Promise<void> =>
            new Promise((resolve) => {
                for (const wsSocket of wsSockets) {
                    wsSocket.destroy();
                }

                wsSockets.clear();
                server.close(() => {
                    resolve();
                });
                server.closeAllConnections();
            }),
        receiverUrl: `${baseUrl}/receiver/`,
        requests,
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
        settingsUrl: `${baseUrl}/receiver/settings.html`,
        wsConnections,
        wsReceivedMessages
    };
}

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

        await expectZeroBrowserErrors(diagnostics);
    } finally {
        await server.close();
    }
});

test('rapid PlayNow(A) followed by PlayNow(B) cancels A and loads only B with player visible', async ({
    page
}) => {
    const server = await startTestServer(250);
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

        await expectZeroBrowserErrors(diagnostics);
    } finally {
        await server.close();
    }
});

test('scopes CAF auth headers strictly by origin+basePath, uses SVG spinner, and cleans up transcodes on Cast SHUTDOWN', async ({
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

        await expectZeroBrowserErrors(diagnostics);
    } finally {
        await server.close();
    }
});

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
            playbackBody && isRecord(playbackBody['DeviceProfile'])
                ? playbackBody['DeviceProfile']
                : null;
        const transcodingProfiles = deviceProfile
            ? readRecordArray(deviceProfile, 'TranscodingProfiles')
            : [];
        const subtitleProfiles = deviceProfile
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

                    if (!ctx) {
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
                chapterLabel: preview?.textContent ?? '',
                height: preview?.style.height ?? '',
                seekCalls: window.__testCast?.getSeekCalls() ?? [],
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
        expect(trickplayCheck.width).toBe('320px');
        expect(trickplayCheck.height).toBe('180px');
        expect(trickplayCheck.seekCalls).toContain(150);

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

        await expect
            .poll(() =>
                server.requests.some(
                    (r) =>
                        r.method === 'POST' &&
                        r.url.startsWith('/api/Items/ep-2/PlaybackInfo')
                )
            )
            .toBe(true);

        await page.waitForTimeout(150);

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
                overlayDisplay: overlay
                    ? getComputedStyle(overlay).display
                    : '',
                overlayPointerEvents: overlay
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

            if (!statsEl || statsEl.classList.contains('d-none')) {
                return false;
            }

            const text = statsEl.textContent;

            return text.includes('35.0 Mbps') && text.includes('1 / 600');
        });

        const statsText = await page.evaluate(
            () => document.getElementById('stats-overlay')?.textContent ?? ''
        );

        expect(statsText.split('\n').length).toBeGreaterThanOrEqual(6);
        expect(statsText).toContain('Play Method: DirectPlay');
        expect(statsText).toContain('Audio: FLAC');
        expect(statsText).toContain('35.0 Mbps');
        expect(statsText).toContain('Dropped 1 / 600');
        expect(statsText).toContain('Stalls 0');
        expect(statsText).toContain('3840\u00d72160');

        await expectZeroBrowserErrors(diagnostics);
    } finally {
        await server.close();
    }
});

test('v4.0.0 hosted settings companion page authenticates, loads preferences, persists updated CustomPrefs, and logs out cleanly', async ({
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
        await page.goto(server.settingsUrl, { waitUntil: 'networkidle' });

        expect(externalRequests).toStrictEqual([]);

        const securityMeta = await readDocumentSecurityMeta(page);

        expect(securityMeta.referrer).toBe('no-referrer');
        expect(securityMeta.csp).toContain("default-src 'none'");
        expect(securityMeta.csp).toContain("script-src 'self'");
        expect(securityMeta.csp).toContain("object-src 'none'");

        await expect(page.locator('#preferences-section')).toBeHidden();

        await page.click('#connect-button');
        await expect(page.locator('#status-banner')).toHaveAttribute(
            'role',
            'alert'
        );
        await expect(page.locator('#status-banner')).toHaveAttribute(
            'aria-live',
            'assertive'
        );

        await page.fill('#server-url', server.apiBaseUrl);
        await page.fill('#username', 'alice');
        await page.fill('#password', 's3cr3t');
        await page.click('#connect-button');

        await expect(page.locator('#preferences-section')).toBeVisible();
        await expect(page.locator('#preferences-heading')).toBeFocused();
        await expect(page.locator('#status-banner')).toHaveAttribute(
            'role',
            'status'
        );
        await expect(page.locator('#server-setup-section')).toBeVisible();
        await expect(page.locator('#server-setup-status')).toContainText(
            'not registered on this server yet'
        );

        await page.click('#install-receiver-button');

        await expect(page.locator('#server-setup-status')).toContainText(
            'installed and set as the default receiver'
        );
        await expect(page.locator('#install-receiver-button')).toBeHidden();
        await expect(page.locator('#remove-receiver-button')).toBeVisible();
        expect(server.savedServerConfigs).toHaveLength(1);

        const savedConfig = isRecord(server.savedServerConfigs[0])
            ? server.savedServerConfigs[0]
            : null;
        const savedCastApps = savedConfig
            ? readRecordArray(savedConfig, 'CastReceiverApplications')
            : [];

        expect(savedCastApps).toStrictEqual([
            { Id: 'B6A716E6', Name: 'TinkerNorth' },
            { Id: 'F007D354', Name: 'Stable' }
        ]);

        await expect(page.locator('#pref-auto-skip-intro')).toBeChecked();
        await expect(page.locator('#pref-show-codec-badges')).toBeChecked();
        await expect(page.locator('#pref-show-up-next')).toBeChecked();

        await page.uncheck('#pref-auto-skip-intro');
        await page.selectOption('#pref-max-bitrate', 'custom');
        await expect(page.locator('#custom-bitrate-row')).toBeVisible();
        await page.fill('#pref-max-bitrate-custom', '25');
        await page.click('#save-button');

        await expect(page.locator('#status-banner')).toContainText(
            'Preferences saved to Jellyfin and temporary session signed out.'
        );
        await expect(page.locator('#preferences-section')).toBeHidden();
        await expect(page.locator('#server-setup-section')).toBeHidden();
        await expect(page.locator('#password')).toHaveValue('');

        const saveReq = server.requests.find(
            (r) =>
                r.method === 'POST' &&
                r.url.startsWith(
                    '/api/DisplayPreferences/usersettings?client=tinkernorth-cast'
                )
        );
        const saveBody = isRecord(saveReq?.body) ? saveReq.body : null;
        const savedCustomPrefs =
            saveBody && isRecord(saveBody['CustomPrefs'])
                ? saveBody['CustomPrefs']
                : null;
        const logoutReq = server.requests.find(
            (r) => r.method === 'POST' && r.url === '/api/Sessions/Logout'
        );

        expect(saveReq).toBeDefined();
        expect(server.savedPreferences).toHaveLength(1);
        expect(savedCustomPrefs?.['autoSkipIntro']).toBe('false');
        expect(savedCustomPrefs?.['maxBitrateCap']).toBe('25000000');
        expect(savedCustomPrefs?.['showCodecBadges']).toBe('true');
        expect(savedCustomPrefs?.['showUpNext']).toBe('true');
        expect(logoutReq).toBeDefined();
        expect(logoutReq?.authorization).toContain('Token="settings-tok"');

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

        const view = await page.evaluate(() => ({
            badges: Array.from(
                document.querySelectorAll('#media-badges .mediaBadge')
            ).map((el) => el.textContent),
            statsText:
                document.getElementById('stats-overlay')?.textContent ?? ''
        }));

        expect(view.badges).toStrictEqual([
            '4K',
            'HDR10 → SDR',
            'HEVC',
            '7.1 TrueHD → 2.0 AAC',
            'Transcode'
        ]);
        expect(view.badges).not.toContain('HDR10');
        expect(view.badges).not.toContain('7.1 TrueHD');
        expect(view.statsText).toContain(
            'Play Method: Transcode (Audio codec, Bitrate limit)'
        );
        expect(view.statsText).toContain(
            'Video: HEVC • HDR10 → SDR (Tone-mapped) • 3840×2160'
        );
        expect(view.statsText).toContain(
            'Audio: TrueHD 7.1 → AAC 2.0 • MKV → MP4'
        );
        expect(view.statsText).toContain(
            'Bitrate: 65.4 → 40.0 Mbps (Live: 35.0 Mbps)'
        );
        expect(view.statsText).toContain('TV Output: 3840×2160 •');

        await expectZeroBrowserErrors(diagnostics);
    } finally {
        await server.close();
    }
});

test('TV error toast surfaces actionable diagnostics for HTTP 401, localhost, and local hostnames', async ({
    page
}) => {
    const server = await startTestServer();
    const diagnostics = await attachBrowserDiagnostics(page);

    await page.route('http://jellyfin.local:8096/**', async (route) => {
        await route.abort('namenotresolved');
    });

    try {
        await page.goto(server.receiverUrl, { waitUntil: 'networkidle' });

        const errorToast = page.locator('#error-toast');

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

        await expect(errorToast).toHaveText(
            'Jellyfin rejected authentication (HTTP 401). Reconnect in your Jellyfin app.'
        );
        await expect(errorToast).not.toHaveClass(/d-none/);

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

        await expect(errorToast).toHaveText(
            'Cannot reach localhost from Chromecast. Connect using your server LAN IP or domain.'
        );
        await expect(errorToast).not.toHaveClass(/d-none/);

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

        await expect(errorToast).toHaveText(
            'Cannot resolve local hostname from Chromecast (uses Google DNS 8.8.8.8). Use a LAN IP or public domain.'
        );
        await expect(errorToast).not.toHaveClass(/d-none/);

        expect(await diagnostics.getCspViolations()).toStrictEqual([]);
        expect(diagnostics.pageErrors).toStrictEqual([]);
    } finally {
        await server.close();
    }
});

test('hosted settings companion page runs Cast reachability pre-check, completes Quick Connect approval, saves preferences, and auto-logs out', async ({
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
        await page.goto(server.settingsUrl, { waitUntil: 'networkidle' });

        expect(externalRequests).toStrictEqual([]);

        const securityMeta = await readDocumentSecurityMeta(page);

        expect(securityMeta.referrer).toBe('no-referrer');
        expect(securityMeta.csp).toContain("default-src 'none'");
        expect(securityMeta.csp).toContain("script-src 'self'");
        expect(securityMeta.csp).toContain("object-src 'none'");

        await page.fill('#server-url', server.apiBaseUrl);
        await page.click('#check-reachability-button');

        const reachabilityResults = page.locator('#reachability-results');

        await expect(reachabilityResults).toBeVisible();
        await expect(reachabilityResults).toContainText(
            'E2E Home Server 10.10.7'
        );

        const publicInfoReq = server.requests.find(
            (r) => r.method === 'GET' && r.url === '/api/System/Info/Public'
        );

        expect(publicInfoReq).toBeDefined();
        expect(publicInfoReq?.authorization).toBeUndefined();

        await page.click('#auth-mode-quickconnect');
        await page.click('#connect-button');

        await expect(page.locator('#quickconnect-code-box')).toBeVisible();
        await expect(page.locator('#quickconnect-code')).toHaveText('842917');
        await expect(page.locator('#quickconnect-status')).toHaveAttribute(
            'aria-live',
            'polite'
        );
        await expect(page.locator('#quickconnect-code')).toBeFocused();

        await expect(page.locator('#preferences-section')).toBeVisible({
            timeout: 15_000
        });
        await expect(page.locator('#preferences-heading')).toBeFocused();
        await expect(page.locator('#connection-summary')).toContainText(
            'Connected as Alex'
        );
        await expect(page.locator('#quickconnect-code-box')).toBeHidden();
        await expect(page.locator('#server-setup-section')).toBeHidden();

        const initReq = server.requests.find(
            (r) => r.method === 'POST' && r.url === '/api/QuickConnect/Initiate'
        );
        const pollReqs = server.requests.filter(
            (r) =>
                r.method === 'GET' &&
                r.url === '/api/QuickConnect/Connect?secret=qc-secret-e2e'
        );
        const authQcReq = server.requests.find(
            (r) =>
                r.method === 'POST' &&
                r.url === '/api/Users/AuthenticateWithQuickConnect'
        );

        expect(initReq?.authorization).toMatch(/^MediaBrowser /);
        expect(initReq?.authorization).toContain('DeviceId=');
        expect(pollReqs).toHaveLength(2);
        expect(authQcReq?.authorization).toMatch(/^MediaBrowser /);
        expect(authQcReq?.authorization).toContain('DeviceId=');
        expect(authQcReq?.body).toStrictEqual({ Secret: 'qc-secret-e2e' });

        await expect(page.locator('#pref-show-up-next')).toBeChecked();
        await page.uncheck('#pref-show-up-next');
        await page.click('#save-button');

        await expect(page.locator('#status-banner')).toContainText(
            'Preferences saved to Jellyfin and temporary session signed out.'
        );
        await expect(page.locator('#preferences-section')).toBeHidden();

        const saveReq = server.requests.find(
            (r) =>
                r.method === 'POST' &&
                r.url.startsWith(
                    '/api/DisplayPreferences/usersettings?client=tinkernorth-cast'
                )
        );
        const saveBody = isRecord(saveReq?.body) ? saveReq.body : null;
        const savedCustomPrefs =
            saveBody && isRecord(saveBody['CustomPrefs'])
                ? saveBody['CustomPrefs']
                : null;
        const logoutReq = server.requests.find(
            (r) => r.method === 'POST' && r.url === '/api/Sessions/Logout'
        );

        expect(saveReq).toBeDefined();
        expect(server.savedPreferences).toHaveLength(1);
        expect(savedCustomPrefs?.['showUpNext']).toBe('false');
        expect(logoutReq).toBeDefined();
        expect(logoutReq?.authorization).toContain('Token="token-qc-e2e"');
        expect(externalRequests).toStrictEqual([]);

        await expectZeroBrowserErrors(diagnostics);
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
        expect(outroSkipResult.toastText).toBe('Skipped Credits');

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
                (item) => item.media?.contentId ?? ''
            )
        );

        expect(queueOrder).toStrictEqual(['ep-1', 'movie-a', 'ep-2']);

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

        await page.waitForFunction(() => document.body.className === 'waiting');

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
