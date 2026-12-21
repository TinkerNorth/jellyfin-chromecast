import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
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

type TestSessionsMode = 'default' | 'mixed-fallback' | 'readonly-fallback';

interface RecordedPlaystateCommand {
    readonly command: string;
    readonly seekPositionTicks: number | null;
    readonly sessionId: string;
}

interface RecordedSessionCommand {
    readonly body: unknown;
    readonly sessionId: string;
}

interface TestServerHandle {
    readonly apiBaseUrl: string;
    readonly close: () => Promise<void>;
    readonly playstateCommands: RecordedPlaystateCommand[];
    readonly receiverUrl: string;
    readonly releaseDisplayPreferences: (
        overridePrefs?: Readonly<Record<string, string | null>>
    ) => void;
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

interface E2eQueueItem {
    readonly autoplay?: boolean;
    readonly itemId?: number;
    readonly media?: {
        readonly contentId?: string;
        readonly contentType?: string;
        readonly customData?: {
            readonly itemId?: string;
            readonly jellyfinQueuePlaceholder?: boolean;
        };
        readonly metadata?: {
            readonly title?: string;
        };
    };
}

interface E2eInsertedQueueItem {
    readonly autoplay?: boolean;
    readonly contentId?: string;
    readonly customData?: {
        readonly jellyfinQueuePlaceholder?: boolean;
    } | null;
    readonly hasOwnItemId: boolean;
    readonly itemId?: number;
}

interface E2eInsertedQueueBatch {
    readonly insertBefore?: number;
    readonly items: readonly E2eInsertedQueueItem[];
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
            readonly trackContentId?: string;
            readonly trackContentType?: string;
            readonly trackId?: number;
            readonly type?: string;
        }[];
    };
    readonly playbackRate?: number;
}

interface E2eShakaStreamingConfig {
    readonly bufferBehind?: number;
    readonly bufferingGoal?: number;
    readonly rebufferingGoal?: number;
}

interface E2eStartOptionsInfo {
    readonly isVideoElement: boolean;
    readonly mediaElementId: string | null;
    readonly shakaStreaming: E2eShakaStreamingConfig | null;
    readonly skipMplLoad: boolean | null;
    readonly useShakaForHls: boolean | null;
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

interface TestServerOptions {
    readonly customPrefs?: Readonly<Record<string, string>>;
    readonly delayMovieAMs?: number;
    readonly delayMovieStage4Ms?: number;
    readonly holdDisplayPreferences?: boolean;
    readonly sessionsMode?: TestSessionsMode;
}

interface ParsedStatsCard {
    readonly hasGrid: boolean;
    readonly hasHeader: boolean;
    readonly methodBadge: string;
    readonly rows: Readonly<Record<string, string>>;
    readonly title: string;
    readonly visible: boolean;
}

interface E2eBridge {
    readonly emitBuffering: () => void;
    readonly emitBufferingEnded: () => void;
    readonly emitBufferingWhilePaused: () => void;
    readonly emitError: (detailedErrorCode: string) => void;
    readonly emitMediaFinished: (endedReason: string) => void;
    readonly emitPause: () => void;
    readonly emitPlaying: () => void;
    readonly emitShutdown: () => void;
    readonly emitTimeUpdate: (sec: number) => void;
    readonly getActiveTrackIds: () => number[];
    readonly getApplicationStates: () => string[];
    readonly getInsertedQueueBatches: () => E2eInsertedQueueBatch[];
    readonly getLastResolvedShakaStreaming: () => E2eShakaStreamingConfig | null;
    readonly getLoadCalls: () => E2eLoadCall[];
    readonly getPlaybackRate: () => number;
    readonly getPlayerState: () => string;
    readonly getQueueItems: () => E2eQueueItem[];
    readonly getRemovedQueueIdBatches: () => (readonly number[])[];
    readonly getSeekCalls: () => number[];
    readonly getStartOptionsInfo: () => E2eStartOptionsInfo;
    readonly invokeLoadInterceptor: (request: unknown) => unknown;
    readonly invokeResumeSession: (state: unknown) => unknown;
    readonly invokeStoreSession: () => E2eTransferSnapshot | null;
    readonly probeManifestAuth: (url: string) => string | null;
    readonly releaseReady: () => void;
    readonly sendLegacy: (payload: Record<string, unknown>) => void;
    readonly sendTinkerNorth: (payload: Record<string, unknown>) => void;
    readonly setHoldIdleOnLoad: (hold: boolean) => void;
    readonly setHoldPlaying: (hold: boolean) => void;
}

declare global {
    interface Window {
        __canDisplayTypeOverride?: (
            mime: string,
            codec?: string,
            width?: number,
            height?: number,
            framerate?: number
        ) => boolean;
        __cspViolations?: CspViolationEntry[];
        __deviceCapsOverride?: Readonly<Record<string, boolean>>;
        __enableHevcCapability?: boolean;
        __holdCafReady?: boolean;
        __systemVolumeOverride?: {
            readonly level: number;
            readonly muted: boolean;
        } | null;
        __testCast?: E2eBridge;
        __xss?: boolean;
    }
}

const APP_VERSION: string = ((): string => {
    const parsed: unknown = JSON.parse(
        readFileSync(resolvePath(process.cwd(), 'package.json'), 'utf8')
    );

    if (
        typeof parsed === 'object' &&
        parsed !== null &&
        !Array.isArray(parsed) &&
        typeof (parsed as Readonly<Record<string, unknown>>)['version'] ===
            'string'
    ) {
        return (parsed as Readonly<Record<string, string>>)['version'] ?? '';
    }

    return '0.0.0';
})();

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

const SAMPLE_VTT_SUBTITLE = [
    'WEBVTT',
    '',
    '00:00:05.000 --> 00:00:35.000',
    'Lazy WebVTT subtitle rendered on canvas'
].join('\n');

const CAF_BROWSER_STUB = `
(() => {
    const applicationStates = [];
    const playerListeners = new Map();
    const systemListeners = new Map();
    const customListeners = new Map();
    const interceptors = new Map();
    const sentMessages = [];
    const loadCalls = [];
    const seekCalls = [];
    const insertedQueueBatches = [];
    const removedQueueIdBatches = [];
    let queueItems = [];
    let currentQueueItemId = null;
    let nextQueueItemId = 1;
    let currentPlaybackRate = 1;
    let currentTimeSec = 0;
    let lastResolvedPlaybackConfig = null;
    let mediaInfo = null;
    let mediaPlaybackInfoHandler = null;
    let playerState = 'IDLE';
    let loadedAudioTracks = [];
    let loadedTracks = [];
    let activeAudioTrackId = null;
    let activeTrackIds = [];
    let holdIdleOnLoad = false;
    let holdPlaying = false;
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
            if (
                playerState === 'IDLE' ||
                !mediaInfo ||
                typeof currentQueueItemId !== 'number'
            ) {
                return null;
            }
            return (
                queueItems.find(
                    (entry) => entry.itemId === currentQueueItemId
                ) ?? null
            );
        },
        getItems: () => [...queueItems],
        insertItems: (items, insertBefore) => {
            if (!Array.isArray(items) || items.length === 0) {
                return;
            }
            const incomingSnapshot = items.map((entry) => ({
                autoplay: entry?.autoplay,
                contentId: entry?.media?.contentId,
                customData: entry?.media?.customData ?? null,
                hasOwnItemId: entry ? entry.itemId !== undefined : false,
                itemId: entry?.itemId
            }));
            insertedQueueBatches.push({
                insertBefore,
                items: incomingSnapshot
            });
            const invalidIdx = items.findIndex(
                (entry) => entry && entry.itemId !== undefined
            );
            if (invalidIdx >= 0) {
                console.error(
                    'INVALID_PARAMS: Item contains an itemId at index: ' +
                        invalidIdx
                );
                return;
            }
            const assigned = items.map((entry) => {
                const assignedId = nextQueueItemId;
                nextQueueItemId += 1;
                return {
                    autoplay: entry.autoplay,
                    itemId: assignedId,
                    media: entry.media ?? null
                };
            });
            if (typeof insertBefore === 'number') {
                const idx = queueItems.findIndex(
                    (entry) => entry.itemId === insertBefore
                );
                if (idx >= 0) {
                    queueItems.splice(idx, 0, ...assigned);
                    return;
                }
            }
            queueItems.push(...assigned);
        },
        removeItems: (itemIds) => {
            const ids = Array.isArray(itemIds) ? [...itemIds] : [];
            if (ids.length > 0) {
                removedQueueIdBatches.push(ids);
            }
            const toRemove = new Set(ids);
            queueItems = queueItems.filter((item) => !toRemove.has(item.itemId));
            if (
                typeof currentQueueItemId === 'number' &&
                toRemove.has(currentQueueItemId)
            ) {
                currentQueueItemId = null;
            }
        }
    };

    const syncMockVideoState = (readyState, paused) => {
        const el = startOptions?.mediaElement;
        if (!el) return;
        Object.defineProperty(el, 'readyState', {
            configurable: true,
            value: readyState,
            writable: true
        });
        Object.defineProperty(el, 'paused', {
            configurable: true,
            value: paused,
            writable: true
        });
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
                lastResolvedPlaybackConfig = mediaPlaybackInfoHandler(
                    req,
                    startOptions.playbackConfig
                );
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
            if (holdIdleOnLoad) {
                playerState = 'IDLE';
                currentQueueItemId = null;
                queueItems = [];
                return;
            }
            syncMockVideoState(0, true);
            playerState = 'BUFFERING';
            currentQueueItemId = nextQueueItemId;
            nextQueueItemId += 1;
            queueItems = mediaInfo
                ? [
                      {
                          autoplay: req.autoplay !== false,
                          itemId: currentQueueItemId,
                          media: mediaInfo
                      }
                  ]
                : [];
            emitPlayer('PLAYER_LOADING', { media: mediaInfo });
            emitPlayer('BUFFERING', { isBuffering: true });
            emitPlayer('PLAYER_LOAD_COMPLETE', { media: mediaInfo });
            if (req.autoplay !== false && !holdPlaying) {
                syncMockVideoState(4, false);
                playerState = 'PLAYING';
                emitPlayer('PLAYING', { currentMediaTime: currentTimeSec });
            }
        },
        pause: () => {
            playerState = 'PAUSED';
            emitPlayer('PAUSE', { currentMediaTime: currentTimeSec });
        },
        play: () => {
            const el = startOptions?.mediaElement;
            if (el && el.readyState < 2) {
                syncMockVideoState(4, false);
            }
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
            syncMockVideoState(0, true);
            playerState = 'IDLE';
            currentQueueItemId = null;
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
        canDisplayType: (mime, codec, width, height, framerate) => {
            if (typeof window.__canDisplayTypeOverride === 'function') {
                return Boolean(
                    window.__canDisplayTypeOverride(
                        mime,
                        codec,
                        width,
                        height,
                        framerate
                    )
                );
            }
            return (
                (mime === 'video/mp4' &&
                    (!codec ||
                        codec.startsWith('avc1') ||
                        (Boolean(window.__enableHevcCapability) &&
                            codec.startsWith('hev1')))) ||
                (mime === 'audio/mp4' && (codec === 'ec-3' || codec === 'ac-3'))
            );
        },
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
            touch_input_supported: false,
            ...(window.__deviceCapsOverride ?? {})
        }),
        getPlayerManager: () => playerManager,
        getSenders: () => [{ id: 'phone-sender', userAgent: 'JellyfinAndroid' }],
        getSystemVolume: () =>
            window.__systemVolumeOverride !== undefined
                ? window.__systemVolumeOverride
                : { level: 1, muted: false },
        removeCustomMessageListener: (ns, fn) => {
            customListeners.get(ns)?.delete(fn);
        },
        removeEventListener: (type, fn) => {
            systemListeners.get(type)?.delete(fn);
        },
        sendCustomMessage: (namespace, senderId, message) => {
            sentMessages.push({ message, namespace, senderId });
        },
        setApplicationState: (status) => {
            applicationStates.push(String(status));
        },
        start: (options) => {
            startOptions = options ?? null;
            if (!window.__holdCafReady) {
                for (const fn of [...(systemListeners.get('ready') ?? [])]) {
                    fn({ type: 'ready' });
                }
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
                    LOADED_DATA: 'LOADED_DATA',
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
                    LOAD: 'LOAD',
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
                    SENDER_CONNECTED: 'senderconnected',
                    SENDER_DISCONNECTED: 'senderdisconnected',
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
        emitBuffering: () => {
            playerState = 'BUFFERING';
            emitPlayer('BUFFERING', { isBuffering: true });
        },
        emitBufferingEnded: () => {
            emitPlayer('BUFFERING', { isBuffering: false });
        },
        emitBufferingWhilePaused: () => {
            emitPlayer('BUFFERING', { isBuffering: true });
        },
        emitError: (detailedErrorCode) => {
            emitPlayer('ERROR', {
                currentMediaTime: currentTimeSec,
                detailedErrorCode,
                severity: 2
            });
        },
        emitMediaFinished: (endedReason) => {
            syncMockVideoState(0, true);
            playerState = 'IDLE';
            emitPlayer('MEDIA_FINISHED', {
                currentMediaTime: currentTimeSec,
                endedReason
            });
        },
        emitPause: () => {
            playerState = 'PAUSED';
            emitPlayer('PAUSE', { currentMediaTime: currentTimeSec });
        },
        emitPlaying: () => {
            const el = startOptions?.mediaElement;
            if (el && el.readyState < 2) {
                syncMockVideoState(4, false);
            }
            playerState = 'PLAYING';
            emitPlayer('PLAYING', { currentMediaTime: currentTimeSec });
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
        getApplicationStates: () => [...applicationStates],
        getInsertedQueueBatches: () => [...insertedQueueBatches],
        getLastResolvedShakaStreaming: () => {
            const streaming =
                lastResolvedPlaybackConfig?.shakaConfig?.streaming;
            return streaming
                ? {
                      bufferBehind: streaming.bufferBehind,
                      bufferingGoal: streaming.bufferingGoal,
                      rebufferingGoal: streaming.rebufferingGoal
                  }
                : null;
        },
        getLoadCalls: () => loadCalls,
        getPlaybackRate: () => currentPlaybackRate,
        getPlayerState: () => playerState,
        getQueueItems: () => [...queueItems],
        getRemovedQueueIdBatches: () =>
            removedQueueIdBatches.map((batch) => [...batch]),
        getSeekCalls: () => [...seekCalls],
        getStartOptionsInfo: () => {
            const streaming =
                startOptions?.playbackConfig?.shakaConfig?.streaming;
            return {
                isVideoElement:
                    startOptions?.mediaElement instanceof HTMLVideoElement,
                mediaElementId: startOptions?.mediaElement?.id ?? null,
                shakaStreaming: streaming
                    ? {
                          bufferBehind: streaming.bufferBehind,
                          bufferingGoal: streaming.bufferingGoal,
                          rebufferingGoal: streaming.rebufferingGoal
                      }
                    : null,
                skipMplLoad: startOptions?.skipMplLoad ?? null,
                useShakaForHls: startOptions?.useShakaForHls ?? null
            };
        },
        invokeLoadInterceptor: (request) => {
            const interceptor = interceptors.get('LOAD');
            return interceptor ? interceptor(request) : request;
        },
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
        releaseReady: () => {
            for (const fn of [...(systemListeners.get('ready') ?? [])]) {
                fn({ type: 'ready' });
            }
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
        },
        setHoldIdleOnLoad: (hold) => {
            holdIdleOnLoad = Boolean(hold);
        },
        setHoldPlaying: (hold) => {
            holdPlaying = Boolean(hold);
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
 * Assert that a target element is rendered visibly with expected computed opacity and visibility.
 * Uses Playwright auto-retrying poll so short CSS entrance animations settle deterministically.
 * @param page - Playwright Page instance.
 * @param selector - CSS selector of the element to inspect.
 * @param expectedOpacity - Expected computed opacity string (defaults to '1').
 */
async function expectComputedVisible(
    page: Page,
    selector: string,
    expectedOpacity = '1'
): Promise<void> {
    await expect
        .poll(async () =>
            page.evaluate((sel: string) => {
                const el = document.querySelector(sel);

                if (!el) {
                    return null;
                }

                const style = getComputedStyle(el);

                return {
                    isDisplayed: style.display !== 'none',
                    opacity: style.opacity,
                    visibility: style.visibility
                };
            }, selector)
        )
        .toStrictEqual({
            isDisplayed: true,
            opacity: expectedOpacity,
            visibility: 'visible'
        });
}

/**
 * Capture a visual verification screenshot when E2E_SHOTS_DIR is configured; no-op in standard CI runs.
 * @param page - Playwright Page instance.
 * @param name - Base filename without extension.
 * @param fullPage - Whether to capture full scrollable document height.
 */
async function maybeCaptureShot(
    page: Page,
    name: string,
    fullPage = false
): Promise<void> {
    const shotsDir = process.env['E2E_SHOTS_DIR']?.trim();

    if (!shotsDir) {
        return;
    }

    mkdirSync(shotsDir, { recursive: true });
    await page.screenshot({
        fullPage,
        path: join(shotsDir, `${name}.png`)
    });
}

interface SubtitleCanvasPixelMetrics {
    readonly bboxHeight: number;
    readonly darkBoxPixelCount: number;
    readonly maxB: number;
    readonly maxG: number;
    readonly maxR: number;
    readonly opaquePixelCount: number;
    readonly yellowPixelCount: number;
}

/**
 * Inspect rendered RGBA pixel metrics on #subtitle-canvas in real Chromium.
 * @param page - Playwright Page instance.
 * @returns Aggregated opaque pixel counts, peak RGB channels, yellow/backdrop counts, and bounding height.
 */
function inspectSubtitleCanvasPixels(
    page: Page
): Promise<SubtitleCanvasPixelMetrics> {
    return page.evaluate(() => {
        const canvas = document.getElementById('subtitle-canvas');

        if (!(canvas instanceof HTMLCanvasElement)) {
            return {
                bboxHeight: 0,
                darkBoxPixelCount: 0,
                maxB: 0,
                maxG: 0,
                maxR: 0,
                opaquePixelCount: 0,
                yellowPixelCount: 0
            };
        }

        const ctx = canvas.getContext('2d');

        if (!ctx) {
            return {
                bboxHeight: 0,
                darkBoxPixelCount: 0,
                maxB: 0,
                maxG: 0,
                maxR: 0,
                opaquePixelCount: 0,
                yellowPixelCount: 0
            };
        }

        const { data, height, width } = ctx.getImageData(
            0,
            0,
            canvas.width,
            canvas.height
        );
        let darkBoxPixelCount = 0;
        let maxB = 0;
        let maxG = 0;
        let maxR = 0;
        let maxY = -1;
        let minY = height;
        let opaquePixelCount = 0;
        let yellowPixelCount = 0;

        for (let y = 0; y < height; y += 1) {
            for (let x = 0; x < width; x += 1) {
                const idx = (y * width + x) * 4;
                const r = data[idx] ?? 0;
                const g = data[idx + 1] ?? 0;
                const b = data[idx + 2] ?? 0;
                const a = data[idx + 3] ?? 0;

                if (a > 0) {
                    if (y < minY) {
                        minY = y;
                    }

                    if (y > maxY) {
                        maxY = y;
                    }
                }

                if (a === 255) {
                    opaquePixelCount += 1;

                    if (r > maxR) {
                        maxR = r;
                    }

                    if (g > maxG) {
                        maxG = g;
                    }

                    if (b > maxB) {
                        maxB = b;
                    }

                    if (r >= 165 && g >= 140 && r - b >= 50) {
                        yellowPixelCount += 1;
                    }
                } else if (
                    r <= 10 &&
                    g <= 10 &&
                    b <= 10 &&
                    a >= 160 &&
                    a <= 220
                ) {
                    darkBoxPixelCount += 1;
                }
            }
        }

        return {
            bboxHeight: maxY >= minY ? maxY - minY + 1 : 0,
            darkBoxPixelCount,
            maxB,
            maxG,
            maxR,
            opaquePixelCount,
            yellowPixelCount
        };
    });
}

/**
 * Audit steady-state video playback against strict Chromecast Ultra 512 MB RAM & GPU budgets.
 * Verifies zero running animations, zero blur/backdrop-filter, zero <cast-media-player> elements,
 * and display: none across every inactive screen and overlay.
 * @param page - Playwright Page instance in steady-state body.playback.
 */
async function expectSteadyStatePlaybackGpuAudit(page: Page): Promise<void> {
    const audit = await page.evaluate(() => {
        const inactiveSelectors = [
            '#boot-stage',
            '#waiting-container',
            '#waiting-container-backdrop',
            '#waiting-backdrop-alt',
            '#loading-overlay',
            '#music-overlay',
            '#audiobook-overlay',
            '#photo-stage',
            '#syncplay-lobby',
            '#error-screen',
            '.detailContent',
            '#details-backdrop-a',
            '#details-backdrop-b',
            '#pause-hud',
            '#browse-shelf',
            '#music-visualizer',
            '#touch-controls',
            '#livetv-bar',
            '#rebuffer-scrim',
            '#waiting-date',
            ...(document.body.classList.contains('has-client-subtitle')
                ? []
                : ['#subtitle-canvas'])
        ];
        const nonHiddenInactive: Record<string, string> = {};

        for (const selector of inactiveSelectors) {
            const el = document.querySelector(selector);

            if (!el) {
                nonHiddenInactive[selector] = 'MISSING';
                continue;
            }

            const display = getComputedStyle(el).display;

            if (display !== 'none') {
                nonHiddenInactive[selector] = display;
            }
        }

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
            blurCount,
            bodyHasPlayback: document.body.classList.contains('playback'),
            castMediaPlayerCount:
                document.querySelectorAll('cast-media-player').length,
            fixedHidden,
            nonHiddenInactive,
            runningAnims: document
                .getAnimations()
                .filter((anim) => anim.playState === 'running').length
        };
    });

    expect(audit.bodyHasPlayback).toBe(true);
    expect(audit.castMediaPlayerCount).toBe(0);
    expect(audit.runningAnims).toBe(0);
    expect(audit.blurCount).toBe(0);
    expect(audit.backdropBlurCount).toBe(0);
    expect(audit.fixedHidden).toBe(0);
    expect(audit.nonHiddenInactive).toStrictEqual({});
}

/**
 * Assert that neither localStorage nor sessionStorage contains any auth tokens or secrets.
 * @param page - Playwright Page instance.
 */
async function expectZeroStoredAuthTokens(page: Page): Promise<void> {
    const entries = await page.evaluate(() => {
        const collect = (storage: Storage): Record<string, string> => {
            const out: Record<string, string> = {};

            for (let i = 0; i < storage.length; i += 1) {
                const key = storage.key(i);

                if (key !== null) {
                    out[key] = storage.getItem(key) ?? '';
                }
            }

            return out;
        };

        return {
            local: collect(window.localStorage),
            session: collect(window.sessionStorage)
        };
    });
    const combined = JSON.stringify(entries);

    expect(combined).not.toContain('settings-tok');
    expect(combined).not.toContain('e2e-token');
    expect(combined).not.toContain('token-qc-e2e');
    expect(combined).not.toContain('s3cr3t');

    for (const key of [
        ...Object.keys(entries.local),
        ...Object.keys(entries.session)
    ]) {
        expect(key).not.toMatch(/token|auth|session|password/i);
    }
}

/**
 * Parse the structured Nord Telemetry Nerd Card DOM from #stats-overlay.
 * @param page - Playwright Page instance.
 * @returns Parsed header, method badge, and label/value telemetry rows.
 */
function readStatsCard(page: Page): Promise<ParsedStatsCard> {
    return page.evaluate(() => {
        const container = document.getElementById('stats-overlay');
        const header = container?.querySelector('.statsHeader') ?? null;
        const titleEl = container?.querySelector('.statsTitle') ?? null;
        const badgeEl = container?.querySelector('.statsMethodBadge') ?? null;
        const grid = container?.querySelector('.statsGrid') ?? null;
        const labels = Array.from(
            container?.querySelectorAll('.statsLabel') ?? []
        );
        const values = Array.from(
            container?.querySelectorAll('.statsValue') ?? []
        );
        const rows: Record<string, string> = {};

        for (let i = 0; i < Math.min(labels.length, values.length); i += 1) {
            const label = labels[i]?.textContent.trim() ?? '';
            const value = values[i]?.textContent.trim() ?? '';

            if (label) {
                rows[label] = value;
            }
        }

        return {
            hasGrid: grid !== null,
            hasHeader: header !== null,
            methodBadge: badgeEl?.textContent.trim() ?? '',
            rows,
            title: titleEl?.textContent.trim() ?? '',
            visible:
                container !== null && !container.classList.contains('d-none')
        };
    });
}

/**
 * Generate a lightweight Nord-styled SVG artwork image for mock Jellyfin /Images/ responses.
 * @param pathname - Requested image pathname.
 * @returns Crisp SVG markup with explicit dimensions.
 */
function buildMockArtworkSvg(pathname: string): string {
    if (pathname.includes('/photo-1/')) {
        return [
            '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1200" viewBox="0 0 900 1200">',
            '<defs>',
            '<linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">',
            '<stop offset="0%" stop-color="#0d1522"/>',
            '<stop offset="48%" stop-color="#1d3549"/>',
            '<stop offset="100%" stop-color="#111926"/>',
            '</linearGradient>',
            '<linearGradient id="aurora" x1="0" y1="0" x2="1" y2="1">',
            '<stop offset="0%" stop-color="#a3be8c" stop-opacity="0.72"/>',
            '<stop offset="50%" stop-color="#88c0d0" stop-opacity="0.68"/>',
            '<stop offset="100%" stop-color="#b48ead" stop-opacity="0.55"/>',
            '</linearGradient>',
            '</defs>',
            '<rect width="900" height="1200" fill="url(#sky)"/>',
            '<path d="M0 440 Q260 220 460 360 T900 280 L900 540 Q640 620 420 490 T0 610 Z" fill="url(#aurora)"/>',
            '<polygon points="0,1200 240,680 480,960 690,620 900,1200" fill="#182231"/>',
            '<polygon points="120,1200 410,740 720,1200" fill="#233044"/>',
            '<circle cx="710" cy="210" r="46" fill="#eceff4" opacity="0.82"/>',
            '</svg>'
        ].join('');
    }

    if (pathname.includes('/photo-2/')) {
        return [
            '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900" viewBox="0 0 1600 900">',
            '<defs><linearGradient id="sunrise" x1="0" y1="0" x2="1" y2="1">',
            '<stop offset="0%" stop-color="#2e3440"/>',
            '<stop offset="52%" stop-color="#5e81ac"/>',
            '<stop offset="100%" stop-color="#ebcb8b"/>',
            '</linearGradient></defs>',
            '<rect width="1600" height="900" fill="url(#sunrise)"/>',
            '<polygon points="0,900 440,480 860,720 1240,420 1600,900" fill="#1b2230"/>',
            '</svg>'
        ].join('');
    }

    if (pathname.includes('/Images/Backdrop')) {
        const isAlt =
            pathname.includes('ambient-2') || pathname.includes('details');
        const c1 = isAlt ? '#1a2335' : '#141c2c';
        const c2 = isAlt ? '#3b4e6b' : '#2b4560';
        const glow = isAlt ? '#b48ead' : '#88c0d0';

        return [
            '<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">',
            '<defs>',
            '<linearGradient id="bd" x1="0" y1="0" x2="1" y2="1">',
            `<stop offset="0%" stop-color="${c1}"/>`,
            `<stop offset="55%" stop-color="${c2}"/>`,
            '<stop offset="100%" stop-color="#0d121b"/>',
            '</linearGradient>',
            '<radialGradient id="orb" cx="72%" cy="32%" r="48%">',
            `<stop offset="0%" stop-color="${glow}" stop-opacity="0.45"/>`,
            '<stop offset="100%" stop-color="#0d121b" stop-opacity="0"/>',
            '</radialGradient>',
            '</defs>',
            '<rect width="1280" height="720" fill="url(#bd)"/>',
            '<rect width="1280" height="720" fill="url(#orb)"/>',
            '<polygon points="0,720 360,410 720,560 1020,340 1280,720" fill="#101723" opacity="0.72"/>',
            '</svg>'
        ].join('');
    }

    if (
        pathname.includes('album') ||
        pathname.includes('track') ||
        pathname.includes('audiobook')
    ) {
        const isBook = pathname.includes('audiobook');
        const startColor = isBook ? '#2b3446' : '#1e2c3e';
        const accentColor = isBook ? '#ebcb8b' : '#88c0d0';

        return [
            '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600" viewBox="0 0 600 600">',
            '<defs><linearGradient id="sq" x1="0" y1="0" x2="1" y2="1">',
            `<stop offset="0%" stop-color="${startColor}"/>`,
            `<stop offset="100%" stop-color="#131924"/>`,
            '</linearGradient></defs>',
            '<rect width="600" height="600" fill="url(#sq)"/>',
            `<circle cx="300" cy="270" r="145" fill="none" stroke="${accentColor}" stroke-width="14" opacity="0.78"/>`,
            `<circle cx="300" cy="270" r="64" fill="${accentColor}" opacity="0.24"/>`,
            `<rect x="110" y="470" width="380" height="16" rx="8" fill="${accentColor}" opacity="0.52"/>`,
            '</svg>'
        ].join('');
    }

    return [
        '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900" viewBox="0 0 600 900">',
        '<defs><linearGradient id="poster" x1="0" y1="0" x2="1" y2="1">',
        '<stop offset="0%" stop-color="#1d2b40"/>',
        '<stop offset="50%" stop-color="#2e4563"/>',
        '<stop offset="100%" stop-color="#121824"/>',
        '</linearGradient></defs>',
        '<rect width="600" height="900" fill="url(#poster)"/>',
        '<circle cx="300" cy="340" r="135" fill="#88c0d0" opacity="0.22"/>',
        '<circle cx="300" cy="340" r="88" fill="#8fbcbb" opacity="0.34"/>',
        '<polygon points="0,900 220,560 410,690 600,480 600,900" fill="#0f1520" opacity="0.82"/>',
        '</svg>'
    ].join('');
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
 * @param options - Optional delays, session mode, and initial custom DisplayPreferences overrides.
 * @returns Running TestServerHandle.
 */
async function startTestServer(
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
    let resumeItemsReversed = false;
    const displayPreferencesGate = options.holdDisplayPreferences
        ? new Promise<void>((resolve) => {
              releaseDisplayPreferencesGate = resolve;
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
                    'Content-Type': 'image/svg+xml; charset=utf-8'
                });
                res.end(buildMockArtworkSvg(pathname));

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
                await displayPreferencesGate;
                sendJson(res, {
                    CustomPrefs: currentCustomPrefs,
                    Id: 'usersettings'
                });

                return;
            }

            if (method === 'GET' && pathname === '/api/Playback/BitrateTest') {
                res.writeHead(200, {
                    'Access-Control-Allow-Origin': '*',
                    'Content-Type': 'application/octet-stream'
                });
                res.end(Buffer.alloc(1024));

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
                const sampleMediaStreams = [
                    {
                        Codec: 'eac3',
                        DisplayTitle: 'English 5.1 E-AC-3',
                        Index: 1,
                        IsDefault: true,
                        Language: 'eng',
                        Type: 'Audio'
                    },
                    {
                        Codec: 'aac',
                        DisplayTitle: 'Japanese 2.0 AAC',
                        Index: 4,
                        IsDefault: false,
                        Language: 'jpn',
                        Type: 'Audio'
                    },
                    {
                        Codec: 'vtt',
                        DisplayTitle: 'English (VTT)',
                        Index: 2,
                        IsDefault: true,
                        Language: 'eng',
                        Type: 'Subtitle'
                    },
                    {
                        Codec: 'vtt',
                        DisplayTitle: 'Deutsch (VTT)',
                        Index: 3,
                        IsDefault: false,
                        Language: 'deu',
                        Type: 'Subtitle'
                    }
                ];

                if (
                    currentSessionsMode === 'readonly-fallback' ||
                    currentSessionsMode === 'mixed-fallback'
                ) {
                    const controllableUltraEntry = {
                        ApplicationVersion: '4.5.1',
                        Client: 'Chromecast',
                        DeviceId: 'TGl2aW5nIFJvb20gVWx0cmE=',
                        DeviceName: 'Living Room Ultra',
                        Id: 'sess-cast-ultra',
                        NowPlayingItem: {
                            MediaStreams: sampleMediaStreams,
                            Name: 'Interstellar',
                            RunTimeTicks: 3_600_000_000,
                            Type: 'Movie'
                        },
                        PlayState: {
                            AudioStreamIndex: 1,
                            IsPaused: false,
                            PlayMethod: 'Transcode',
                            PositionTicks: 600_000_000,
                            SubtitleStreamIndex: 2
                        },
                        SupportsRemoteControl: true,
                        TranscodingInfo: {
                            TranscodeReasons: ['VideoRangeTypeNotSupported']
                        },
                        UserId: 'u-1',
                        UserName: 'alice'
                    };

                    if (controllableByUserId) {
                        sendJson(
                            res,
                            currentSessionsMode === 'mixed-fallback'
                                ? [controllableUltraEntry]
                                : []
                        );

                        return;
                    }

                    const fallbackEntries: Record<string, unknown>[] = [
                        {
                            ApplicationVersion: '4.5.1',
                            Client: 'Chromecast',
                            DeviceId: 'other-user-cast-ro',
                            DeviceName: 'Guest Room TV',
                            Id: 'sess-other-user-ro',
                            NowPlayingItem: {
                                Name: 'Private Film',
                                RunTimeTicks: 54_000_000_000,
                                Type: 'Movie'
                            },
                            PlayState: {
                                IsPaused: false,
                                PlayMethod: 'DirectPlay',
                                PositionTicks: 1_200_000_000
                            },
                            SupportsRemoteControl: false,
                            UserId: 'u-other',
                            UserName: 'bob'
                        },
                        {
                            ApplicationVersion: '4.5.1',
                            Client: 'Chromecast',
                            DeviceId: 'other-user-cast-ctrl',
                            DeviceName: 'Bedroom TV',
                            Id: 'sess-other-user-ctrl',
                            SupportsRemoteControl: true,
                            UserId: 'u-other',
                            UserName: 'bob'
                        },
                        {
                            Client: 'Jellyfin Web',
                            DeviceId: 'web-browser-u1',
                            DeviceName: 'Desktop Browser',
                            Id: 'sess-web-u1',
                            SupportsRemoteControl: true,
                            UserId: 'u-1',
                            UserName: 'alice'
                        },
                        {
                            ApplicationVersion: '4.5.1',
                            Client: 'Chromecast',
                            DeviceId: 'RGVuIENocm9tZWNhc3Q=',
                            DeviceName: 'Den Chromecast',
                            Id: 'sess-own-ro',
                            NowPlayingItem: {
                                MediaStreams: sampleMediaStreams,
                                Name: 'Blade Runner 2049',
                                RunTimeTicks: 98_400_000_000,
                                Type: 'Movie'
                            },
                            PlayState: {
                                AudioStreamIndex: 1,
                                IsPaused: false,
                                PlayMethod: 'Transcode',
                                PositionTicks: 11_955_430_000,
                                SubtitleStreamIndex: 2
                            },
                            SupportsRemoteControl: false,
                            TranscodingInfo: {
                                TranscodeReasons: [
                                    'VideoRangeTypeNotSupported',
                                    'AudioCodecNotSupported'
                                ]
                            },
                            UserId: 'U1',
                            UserName: 'alice'
                        }
                    ];

                    if (currentSessionsMode === 'mixed-fallback') {
                        fallbackEntries.push(controllableUltraEntry);
                    }

                    sendJson(res, fallbackEntries);

                    return;
                }

                sendJson(res, [
                    {
                        Client: 'Chromecast',
                        DeviceId: 'TGl2aW5nIFJvb20gVWx0cmE=',
                        DeviceName: 'Living Room Ultra',
                        Id: 'sess-cast-ultra',
                        NowPlayingItem: {
                            MediaStreams: sampleMediaStreams,
                            Name: 'Interstellar',
                            RunTimeTicks: 3_600_000_000,
                            Type: 'Movie'
                        },
                        PlayState: {
                            AudioStreamIndex: 1,
                            IsPaused: false,
                            PlayMethod: 'Transcode',
                            PositionTicks: 600_000_000,
                            SubtitleStreamIndex: 2
                        },
                        SupportsRemoteControl: true,
                        TranscodingInfo: {
                            TranscodeReasons: ['VideoRangeTypeNotSupported']
                        },
                        UserName: 'alice'
                    },
                    {
                        Client: 'Jellyfin Web',
                        DeviceId: 'web-browser-1',
                        DeviceName: 'Chrome Desktop',
                        Id: 'sess-web-ignored',
                        SupportsRemoteControl: true,
                        UserName: 'alice'
                    }
                ]);

                return;
            }

            const playstateCmdMatch =
                /^\/api\/Sessions\/([^/]+)\/Playing\/([^/]+)$/.exec(pathname);

            if (
                method === 'POST' &&
                playstateCmdMatch?.[1] &&
                playstateCmdMatch[2]
            ) {
                const parsedUrl = new URL(url, 'http://127.0.0.1');
                const rawTicks =
                    parsedUrl.searchParams.get('seekPositionTicks');
                const parsedTicks =
                    rawTicks !== null && rawTicks.trim().length > 0
                        ? Number(rawTicks)
                        : Number.NaN;

                playstateCommands.push({
                    command: decodeURIComponent(playstateCmdMatch[2]),
                    seekPositionTicks: Number.isFinite(parsedTicks)
                        ? parsedTicks
                        : null,
                    sessionId: decodeURIComponent(playstateCmdMatch[1])
                });
                sendNoContent(res);

                return;
            }

            const sessionCmdMatch = /^\/api\/Sessions\/([^/]+)\/Command$/.exec(
                pathname
            );

            if (method === 'POST' && sessionCmdMatch?.[1]) {
                sessionCommands.push({
                    body: parsedBody,
                    sessionId: decodeURIComponent(sessionCmdMatch[1])
                });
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

            if (
                method === 'GET' &&
                pathname === '/api/Audio/track-nolyrics-1/Lyrics'
            ) {
                sendJson(res, { Lyrics: [] });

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

            if (pathname === '/api/Items/resume-movie/PlaybackInfo') {
                sendJson(res, {
                    MediaSources: [
                        {
                            Bitrate: 18_000_000,
                            Container: 'mp4',
                            DefaultAudioStreamIndex: 1,
                            DefaultSubtitleStreamIndex: null,
                            Id: 'src-resume-movie',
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
                                    DisplayTitle: 'English 5.1 E-AC-3',
                                    Index: 1,
                                    Language: 'eng',
                                    Type: 'Audio'
                                }
                            ],
                            Protocol: 'Http',
                            RunTimeTicks: 98_400_000_000,
                            SupportsDirectPlay: true,
                            SupportsDirectStream: true,
                            SupportsTranscoding: true
                        }
                    ],
                    PlaySessionId: 'ps-e2e-resume-movie'
                });

                return;
            }

            if (pathname === '/api/Items/resume-movie') {
                sendJson(res, {
                    BackdropImageTags: ['resume-bd-tag'],
                    Id: 'resume-movie',
                    ImageTags: { Primary: 'resume-poster' },
                    MediaType: 'Video',
                    Name: 'Blade Runner 2049',
                    ProductionYear: 2017,
                    RunTimeTicks: 98_400_000_000,
                    Type: 'Movie',
                    UserData: { PlayedPercentage: 42 }
                });

                return;
            }

            if (pathname === '/api/Items/movie-vtt-hdr/PlaybackInfo') {
                const languages: readonly (readonly [string, string])[] = [
                    ['spa', 'Spanish (VTT)'],
                    ['fra', 'French (VTT)'],
                    ['deu', 'German (VTT)'],
                    ['eng', 'English (VTT)'],
                    ['jpn', 'Japanese (VTT)'],
                    ['kor', 'Korean (VTT)'],
                    ['por', 'Portuguese (VTT)'],
                    ['ita', 'Italian (VTT)'],
                    ['rus', 'Russian (VTT)'],
                    ['ara', 'Arabic (VTT)'],
                    ['zho', 'Chinese (VTT)'],
                    ['hin', 'Hindi (VTT)']
                ];
                const subtitleStreams = languages.map(
                    ([language, displayTitle], offset) => {
                        const index = offset + 2;

                        return {
                            Codec: 'vtt',
                            DeliveryMethod: 'External',
                            DeliveryUrl: `/subs/vtt-multi-${index}.vtt`,
                            DisplayTitle: displayTitle,
                            Index: index,
                            Language: language,
                            Type: 'Subtitle'
                        };
                    }
                );

                sendJson(res, {
                    MediaSources: [
                        {
                            Bitrate: 32_000_000,
                            Container: 'mp4',
                            DefaultAudioStreamIndex: 1,
                            DefaultSubtitleStreamIndex: 5,
                            Id: 'src-vtt-hdr',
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
                                ...subtitleStreams
                            ],
                            Protocol: 'Http',
                            RunTimeTicks: 72_000_000_000,
                            SupportsDirectPlay: true,
                            SupportsDirectStream: true,
                            SupportsTranscoding: true
                        }
                    ],
                    PlaySessionId: 'ps-e2e-vtt-hdr'
                });

                return;
            }

            if (pathname === '/api/Items/movie-vtt-hdr') {
                sendJson(res, {
                    BackdropImageTags: ['vtt-hdr-bd'],
                    Id: 'movie-vtt-hdr',
                    ImageTags: { Primary: 'vtt-hdr-poster' },
                    MediaType: 'Video',
                    Name: 'HDR Multi-Sub Feature',
                    ProductionYear: 2025,
                    RunTimeTicks: 72_000_000_000,
                    Type: 'Movie'
                });

                return;
            }

            if (pathname === '/api/Items/no-source-item/PlaybackInfo') {
                sendJson(res, {
                    MediaSources: [],
                    PlaySessionId: 'ps-e2e-empty'
                });

                return;
            }

            if (pathname === '/api/Items/no-source-item') {
                sendJson(res, {
                    Id: 'no-source-item',
                    MediaType: 'Video',
                    Name: 'Unplayable Test Film',
                    Type: 'Movie'
                });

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

            if (pathname === '/api/Items/ep-hevc-4k/PlaybackInfo') {
                const reqProfile =
                    isRecord(parsedBody) &&
                    isRecord(parsedBody['DeviceProfile'])
                        ? parsedBody['DeviceProfile']
                        : null;
                const reqCodecProfiles = reqProfile
                    ? readRecordArray(reqProfile, 'CodecProfiles')
                    : [];
                const allowsHevc = reqCodecProfiles.some(
                    (cp) => cp['Type'] === 'Video' && cp['Codec'] === 'hevc'
                );

                if (allowsHevc) {
                    sendJson(res, {
                        MediaSources: [
                            {
                                Bitrate: 22_000_000,
                                Container: 'mp4',
                                DefaultAudioStreamIndex: 1,
                                DefaultSubtitleStreamIndex: null,
                                Id: 'src-ep-hevc-4k',
                                MediaStreams: [
                                    {
                                        Codec: 'hevc',
                                        Height: 2160,
                                        Index: 0,
                                        Type: 'Video',
                                        VideoRange: 'SDR',
                                        VideoRangeType: 'SDR',
                                        Width: 3840
                                    },
                                    {
                                        Channels: 2,
                                        Codec: 'aac',
                                        DisplayTitle: 'English 2.0 AAC',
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
                        PlaySessionId: 'ps-e2e-ep-hevc-4k-direct'
                    });

                    return;
                }

                sendJson(res, {
                    MediaSources: [
                        {
                            Bitrate: 22_000_000,
                            Container: 'mkv',
                            DefaultAudioStreamIndex: 1,
                            DefaultSubtitleStreamIndex: null,
                            Id: 'src-ep-hevc-4k',
                            MediaStreams: [
                                {
                                    Codec: 'hevc',
                                    Height: 2160,
                                    Index: 0,
                                    Type: 'Video',
                                    VideoRange: 'SDR',
                                    VideoRangeType: 'SDR',
                                    Width: 3840
                                },
                                {
                                    Channels: 2,
                                    Codec: 'aac',
                                    DisplayTitle: 'English 2.0 AAC',
                                    Index: 1,
                                    Language: 'eng',
                                    Type: 'Audio'
                                }
                            ],
                            Protocol: 'Http',
                            RunTimeTicks: 3_600_000_000,
                            SupportsDirectPlay: false,
                            SupportsDirectStream: false,
                            SupportsTranscoding: true,
                            TranscodingContainer: 'mp4',
                            TranscodingSubProtocol: 'hls',
                            TranscodingUrl:
                                '/api/videos/ep-hevc-4k/main.m3u8?VideoCodec=h264&AudioCodec=aac&MaxWidth=1920&MaxHeight=1080&SegmentContainer=mp4&TranscodeReasons=VideoCodecNotSupported'
                        }
                    ],
                    PlaySessionId: 'ps-e2e-ep-hevc-4k-h264-tx'
                });

                return;
            }

            if (pathname === '/api/Items/ep-hevc-4k') {
                sendJson(res, {
                    BackdropImageTags: ['ep-hevc-4k-bd'],
                    Id: 'ep-hevc-4k',
                    ImageTags: { Primary: 'ep-hevc-4k-primary' },
                    IndexNumber: 1,
                    MediaType: 'Video',
                    Name: 'Ultra 4K Episode',
                    ParentIndexNumber: 1,
                    RunTimeTicks: 3_600_000_000,
                    SeriesId: 'series-ultra',
                    SeriesName: 'Chromecast Ultra Odyssey',
                    Type: 'Episode'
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

            if (pathname === '/api/Items/movie-stage4/PlaybackInfo') {
                sendJson(res, {
                    MediaSources: [
                        {
                            Bitrate: 42_000_000,
                            Container: 'mp4',
                            DefaultAudioStreamIndex: 1,
                            DefaultSubtitleStreamIndex: null,
                            Id: 'src-stage4',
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
                                }
                            ],
                            Protocol: 'Http',
                            RunTimeTicks: 101_400_000_000,
                            SupportsDirectPlay: true,
                            SupportsDirectStream: true,
                            SupportsTranscoding: true
                        }
                    ],
                    PlaySessionId: 'ps-e2e-stage4'
                });

                return;
            }

            if (pathname === '/api/Items/movie-stage4') {
                if (delayMovieStage4Ms > 0) {
                    await new Promise((resolve) =>
                        setTimeout(resolve, delayMovieStage4Ms)
                    );
                }

                sendJson(res, {
                    BackdropImageTags: ['stage4-bd'],
                    Id: 'movie-stage4',
                    ImageTags: { Primary: 'stage4-poster' },
                    MediaType: 'Video',
                    Name: 'Interstellar',
                    OfficialRating: 'PG-13',
                    ProductionYear: 2014,
                    RunTimeTicks: 101_400_000_000,
                    Taglines: [
                        'Mankind was born on Earth. It was never meant to die here.'
                    ],
                    Type: 'Movie'
                });

                return;
            }

            if (pathname === '/api/Items/details-movie') {
                sendJson(res, {
                    BackdropImageTags: ['details-bd'],
                    CommunityRating: 8.7,
                    CriticRating: 94,
                    Genres: ['Sci-Fi', 'Adventure', 'Drama'],
                    Id: 'details-movie',
                    ImageTags: { Primary: 'details-poster' },
                    MediaType: 'Video',
                    Name: 'Interstellar',
                    OfficialRating: 'PG-13',
                    Overview:
                        'A team of explorers travel through a wormhole in space in an attempt to ensure humanity survives beyond a dying Earth.',
                    ProductionYear: 2014,
                    RunTimeTicks: 101_400_000_000,
                    Taglines: [
                        'Mankind was born on Earth. It was never meant to die here.'
                    ],
                    Type: 'Movie',
                    UserData: { PlayedPercentage: 45 }
                });

                return;
            }

            if (pathname === '/api/Items/live-tv-epg/PlaybackInfo') {
                sendJson(res, {
                    MediaSources: [
                        {
                            Container: 'ts',
                            Id: 'src-live-epg',
                            IsInfiniteStream: true,
                            MediaStreams: [
                                {
                                    Codec: 'h264',
                                    Height: 1080,
                                    Index: 0,
                                    Type: 'Video',
                                    Width: 1920
                                },
                                {
                                    Channels: 2,
                                    Codec: 'aac',
                                    Index: 1,
                                    Language: 'eng',
                                    Type: 'Audio'
                                }
                            ],
                            Protocol: 'Http',
                            SupportsDirectPlay: true,
                            SupportsDirectStream: true,
                            SupportsTranscoding: true
                        }
                    ],
                    PlaySessionId: 'ps-e2e-live-epg'
                });

                return;
            }

            if (pathname === '/api/Items/live-tv-epg') {
                const now = Date.now();

                sendJson(res, {
                    ChannelName: 'Nordic News HD',
                    ChannelNumber: '4.1',
                    CurrentProgram: {
                        EndDate: new Date(now + 30 * 60_000).toISOString(),
                        Name: 'Evening World Report',
                        PremiereDate: new Date(now - 30 * 60_000).toISOString()
                    },
                    Id: 'live-tv-epg',
                    ImageTags: { Primary: 'livetv-logo' },
                    MediaType: 'Video',
                    Name: 'Nordic News HD',
                    Type: 'TvChannel'
                });

                return;
            }

            if (
                method === 'GET' &&
                pathname === '/api/Items/movie-cinema/Intros'
            ) {
                sendJson(res, {
                    Items: [
                        {
                            Id: 'cinema-intro-1',
                            MediaType: 'Video',
                            Name: 'TinkerNorth Theater Intro',
                            RunTimeTicks: 180_000_000,
                            Type: 'Video'
                        }
                    ]
                });

                return;
            }

            if (pathname === '/api/Items/cinema-intro-1/PlaybackInfo') {
                sendJson(res, {
                    MediaSources: [
                        {
                            Container: 'mp4',
                            Id: 'src-cinema-intro-1',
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
                            RunTimeTicks: 180_000_000,
                            SupportsDirectPlay: true,
                            SupportsDirectStream: true,
                            SupportsTranscoding: true
                        }
                    ],
                    PlaySessionId: 'ps-e2e-cinema-intro-1'
                });

                return;
            }

            if (pathname === '/api/Items/cinema-intro-1') {
                sendJson(res, {
                    Id: 'cinema-intro-1',
                    MediaType: 'Video',
                    Name: 'TinkerNorth Theater Intro',
                    RunTimeTicks: 180_000_000,
                    Type: 'Video'
                });

                return;
            }

            if (pathname === '/api/Items/movie-cinema/PlaybackInfo') {
                sendJson(res, {
                    MediaSources: [
                        {
                            Container: 'mp4',
                            Id: 'src-movie-cinema',
                            MediaStreams: [],
                            Protocol: 'Http',
                            RunTimeTicks: 99_600_000_000,
                            SupportsDirectPlay: true,
                            SupportsDirectStream: true,
                            SupportsTranscoding: true
                        }
                    ],
                    PlaySessionId: 'ps-e2e-movie-cinema'
                });

                return;
            }

            if (pathname === '/api/Items/movie-cinema') {
                sendJson(res, {
                    Id: 'movie-cinema',
                    MediaType: 'Video',
                    Name: 'Dune: Part Two',
                    RunTimeTicks: 99_600_000_000,
                    Type: 'Movie'
                });

                return;
            }

            if (pathname === '/api/Items/track-nolyrics-1/PlaybackInfo') {
                sendJson(res, {
                    MediaSources: [
                        {
                            Bitrate: 3_100_000,
                            Container: 'flac',
                            DefaultAudioStreamIndex: 0,
                            Id: 'src-track-nl-1',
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
                            RunTimeTicks: 2_650_000_000,
                            SupportsDirectPlay: true,
                            SupportsDirectStream: true,
                            SupportsTranscoding: true
                        }
                    ],
                    PlaySessionId: 'ps-e2e-track-nl-1'
                });

                return;
            }

            if (pathname === '/api/Items/track-nolyrics-1') {
                sendJson(res, {
                    Album: 'Polar Drift',
                    AlbumArtist: 'Fjord Collective',
                    AlbumId: 'album-polar',
                    AlbumPrimaryImageTag: 'album-polar-tag',
                    Artists: ['Fjord Collective'],
                    Id: 'track-nolyrics-1',
                    ImageTags: { Primary: 'track-nl1-tag' },
                    MediaType: 'Audio',
                    Name: 'Aurora Nocturne',
                    ProductionYear: 2025,
                    RunTimeTicks: 2_650_000_000,
                    Type: 'Audio'
                });

                return;
            }

            if (pathname === '/api/Items/audiobook-1/PlaybackInfo') {
                sendJson(res, {
                    MediaSources: [
                        {
                            Bitrate: 128_000,
                            Container: 'm4b',
                            DefaultAudioStreamIndex: 0,
                            Id: 'src-audiobook-1',
                            MediaStreams: [
                                {
                                    Channels: 2,
                                    Codec: 'aac',
                                    Index: 0,
                                    SampleRate: 44_100,
                                    Type: 'Audio'
                                }
                            ],
                            Protocol: 'Http',
                            RunTimeTicks: 579_600_000_000,
                            SupportsDirectPlay: true,
                            SupportsDirectStream: true,
                            SupportsTranscoding: true
                        }
                    ],
                    PlaySessionId: 'ps-e2e-audiobook-1'
                });

                return;
            }

            if (pathname === '/api/Items/audiobook-1') {
                sendJson(res, {
                    AlbumArtist: 'Andy Weir',
                    Artists: ['Andy Weir'],
                    Chapters: [
                        { Name: 'Chapter 1: Awakening', StartPositionTicks: 0 },
                        {
                            Name: 'Chapter 2: The Lab',
                            StartPositionTicks: 36_000_000_000
                        },
                        {
                            Name: 'Chapter 3: Rocky',
                            StartPositionTicks: 72_000_000_000
                        }
                    ],
                    Id: 'audiobook-1',
                    ImageTags: { Primary: 'audiobook1-cover' },
                    MediaType: 'Audio',
                    Name: 'Project Hail Mary',
                    RunTimeTicks: 579_600_000_000,
                    Type: 'AudioBook'
                });

                return;
            }

            if (pathname === '/api/Items/photo-1/PlaybackInfo') {
                sendJson(res, {
                    MediaSources: [
                        {
                            Container: 'jpg',
                            Id: 'src-photo-1',
                            MediaStreams: [],
                            Protocol: 'Http',
                            SupportsDirectPlay: true,
                            SupportsDirectStream: true,
                            SupportsTranscoding: false
                        }
                    ],
                    PlaySessionId: 'ps-e2e-photo-1'
                });

                return;
            }

            if (pathname === '/api/Items/photo-2/PlaybackInfo') {
                sendJson(res, {
                    MediaSources: [
                        {
                            Container: 'jpg',
                            Id: 'src-photo-2',
                            MediaStreams: [],
                            Protocol: 'Http',
                            SupportsDirectPlay: true,
                            SupportsDirectStream: true,
                            SupportsTranscoding: false
                        }
                    ],
                    PlaySessionId: 'ps-e2e-photo-2'
                });

                return;
            }

            if (pathname === '/api/Items/photo-1') {
                sendJson(res, {
                    Album: 'Arctic Expedition',
                    Id: 'photo-1',
                    ImageTags: { Primary: 'photo-1-tag' },
                    MediaType: 'Photo',
                    Name: 'Northern Lights over Tromsø',
                    PremiereDate: '2025-02-14T22:00:00Z',
                    Type: 'Photo'
                });

                return;
            }

            if (pathname === '/api/Items/photo-2') {
                sendJson(res, {
                    Album: 'Arctic Expedition',
                    Id: 'photo-2',
                    ImageTags: { Primary: 'photo-2-tag' },
                    MediaType: 'Photo',
                    Name: 'Fjord Sunrise',
                    PremiereDate: '2025-02-15T08:30:00Z',
                    Type: 'Photo'
                });

                return;
            }

            if (pathname === '/api/Items/movie-tx-reasons/PlaybackInfo') {
                sendJson(res, {
                    MediaSources: [
                        {
                            Bitrate: 48_000_000,
                            Container: 'mkv',
                            DefaultAudioStreamIndex: 1,
                            DefaultSubtitleStreamIndex: null,
                            Id: 'src-tx-reasons',
                            MediaStreams: [
                                {
                                    BitRate: 44_000_000,
                                    Codec: 'hevc',
                                    Height: 2160,
                                    Index: 0,
                                    Type: 'Video',
                                    VideoRange: 'HDR',
                                    VideoRangeType: 'HDR10',
                                    Width: 3840
                                },
                                {
                                    BitRate: 3_800_000,
                                    Channels: 8,
                                    Codec: 'truehd',
                                    DisplayTitle: 'English TrueHD 7.1',
                                    Index: 1,
                                    Language: 'eng',
                                    Type: 'Audio'
                                }
                            ],
                            RunTimeTicks: 72_000_000_000,
                            SupportsDirectPlay: false,
                            SupportsDirectStream: false,
                            SupportsTranscoding: true,
                            TranscodingContainer: 'mp4',
                            TranscodingSubProtocol: 'hls',
                            TranscodingUrl:
                                '/api/videos/movie-tx-reasons/main.m3u8?VideoCodec=hevc,h264&AudioCodec=aac&VideoBitrate=25000000&AudioBitrate=384000&MaxWidth=3840&MaxHeight=2160&SegmentContainer=mp4&hevc-rangetype=SDR&aac-audiochannels=2&TranscodeReasons=VideoRangeTypeNotSupported,AudioCodecNotSupported'
                        }
                    ],
                    PlaySessionId: 'ps-e2e-tx-reasons'
                });

                return;
            }

            if (pathname === '/api/Items/movie-tx-reasons') {
                sendJson(res, {
                    BackdropImageTags: ['tx-reasons-bd'],
                    Id: 'movie-tx-reasons',
                    ImageTags: { Primary: 'tx-reasons-poster' },
                    MediaType: 'Video',
                    Name: 'Tone-Mapped Epic',
                    OfficialRating: 'PG-13',
                    ProductionYear: 2025,
                    RunTimeTicks: 72_000_000_000,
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
                releaseDisplayPreferencesGate?.();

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
            if (overridePrefs) {
                currentCustomPrefs = overridePrefs;
            }

            releaseDisplayPreferencesGate?.();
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
            const brandedStyle = brandedCenter
                ? getComputedStyle(brandedCenter)
                : null;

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
    const server = await startTestServer({ delayMovieAMs: 250 });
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
    let releaseCafScript: (() => void) | null = null;
    const cafScriptGate = new Promise<void>((resolve) => {
        releaseCafScript = resolve;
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
                bootOpacity: bootStage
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

        const unblockCafScript = releaseCafScript as (() => void) | null;

        unblockCafScript?.();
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
            const lockupAuraBg = bootLockup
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
                bootOpacity: bootStage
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
                bootStageOpacity: bootStage
                    ? getComputedStyle(bootStage).opacity
                    : '',
                cornerDisplay: cornerLockup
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
                cornerDisplay: cornerLockup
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
            const loadingStyle = loadingOverlay
                ? getComputedStyle(loadingOverlay)
                : null;

            return {
                backdropBg: loadingBackdrop?.style.backgroundImage ?? '',
                backdropTransitionDuration: loadingBackdrop
                    ? getComputedStyle(loadingBackdrop).transitionDuration
                    : '',
                badges: Array.from(
                    document.querySelectorAll(
                        '#loading-badges .loadingBadgePill'
                    )
                ).map((el) => el.textContent.trim()),
                bodyHasLoading: document.body.classList.contains('loading'),
                canvasBgImage: loadingCanvasBg
                    ? getComputedStyle(loadingCanvasBg).backgroundImage
                    : '',
                cornerLockupBg: cornerLockup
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
                posterImgTransitionDuration: loadingPosterImg
                    ? getComputedStyle(loadingPosterImg).transitionDuration
                    : '',
                posterSkeletonTransitionDuration: loadingPosterSkeleton
                    ? getComputedStyle(loadingPosterSkeleton).transitionDuration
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
            const loadingStyle = loadingOverlay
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
                cornerDisplay: cornerLockup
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

        await page.evaluate(() => {
            window.__testCast?.emitPause();
        });

        await page.waitForFunction(
            () =>
                document.body.classList.contains('is-paused') &&
                document.body.classList.contains('hud-bottom-active')
        );
        await page.waitForTimeout(280);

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
                cornerDisplay: cornerLockup
                    ? getComputedStyle(cornerLockup).display
                    : '',
                pauseVisible:
                    pauseHud !== null && !pauseHud.classList.contains('d-none'),
                subtitleTransform: subCanvas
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
                cornerDisplay: cornerLockup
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
        await page.waitForTimeout(380);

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
                shimmerDisplay: shimmer ? getComputedStyle(shimmer).display : ''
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
                lyricsDisplay: lyrics ? getComputedStyle(lyrics).display : '',
                lyricsHidden: lyrics?.classList.contains('d-none') ?? false,
                queueTitles,
                vignetteBg: vignette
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
                vignetteBg: vignette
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
                scrimBg: scrim ? getComputedStyle(scrim).backgroundImage : '',
                shimmerDisplay: shimmer
                    ? getComputedStyle(shimmer).display
                    : '',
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

test('Nord companion settings: theme toggle, live 6-loader picker, preference persistence, and receiver loader propagation', async ({
    page
}) => {
    const server = await startTestServer({ customPrefs: {} });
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

        expect(securityMeta.csp).toContain("style-src 'self'");

        const headerState = await page.evaluate(() => ({
            bodyText: document.body.textContent,
            lockupText:
                document.querySelector('.brandLockup')?.textContent ?? ''
        }));

        expect(headerState.lockupText).toContain('Jellyfin');
        expect(headerState.lockupText).toContain('TinkerNorth');
        expect(headerState.bodyText).not.toContain('\u00d7');

        await page.click('#theme-mode-dark');

        const darkTheme = await page.evaluate(() => ({
            bgTop: getComputedStyle(document.documentElement)
                .getPropertyValue('--bg-top')
                .trim(),
            color: getComputedStyle(document.body).color,
            dataTheme: document.documentElement.dataset['theme'] ?? null
        }));

        expect(darkTheme.dataTheme).toBe('dark');
        expect(darkTheme.bgTop).toBe('#151a24');

        await page.click('#theme-mode-light');

        const lightTheme = await page.evaluate(() => ({
            bgTop: getComputedStyle(document.documentElement)
                .getPropertyValue('--bg-top')
                .trim(),
            color: getComputedStyle(document.body).color,
            dataTheme: document.documentElement.dataset['theme'] ?? null
        }));

        expect(lightTheme.dataTheme).toBe('light');
        expect(lightTheme.bgTop).toBe('#eceff4');
        expect(lightTheme.color).not.toBe(darkTheme.color);

        await page.click('#theme-mode-system');

        const systemThemeAttr = await page.evaluate(() =>
            document.documentElement.getAttribute('data-theme')
        );

        expect(systemThemeAttr).toBeNull();

        await page.click('#theme-mode-dark');
        await page.fill('#server-url', server.apiBaseUrl);
        await page.fill('#username', 'alice');
        await page.fill('#password', 's3cr3t');
        await page.click('#connect-button');

        await expect(page.locator('#preferences-section')).toBeVisible();
        await expect(page.locator('#pref-loader-shimmer-nord')).toBeChecked();
        await expect(page.locator('.loaderCard')).toHaveCount(6);

        await maybeCaptureShot(page, '13-settings-dark', true);

        await page.click('#theme-mode-light');
        await expect(page.locator('html')).toHaveAttribute(
            'data-theme',
            'light'
        );
        await page.waitForTimeout(250);
        await maybeCaptureShot(page, '14-settings-light', true);

        await page.click('#theme-mode-dark');
        await page.click('label[for="pref-loader-pulse-tn"]');
        await expect(page.locator('#pref-loader-pulse-tn')).toBeChecked();
        await page.check('#pref-enable-cinema-intros');
        await page.uncheck('#pref-show-ambient-fanart');
        await page.uncheck('#pref-show-osd-toasts');
        await page.selectOption('#pref-pause-dim-delay', '300');
        await page.selectOption('#pref-photo-slideshow-sec', '12');
        await page.uncheck('#pref-photo-ken-burns');
        await page.click('#save-button');

        await expect(page.locator('#status-banner')).toContainText(
            'Preferences saved to Jellyfin and temporary session signed out.'
        );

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

        expect(savedCustomPrefs?.['loaderStyle']).toBe('pulse-tn');
        expect(savedCustomPrefs?.['enableCinemaIntros']).toBe('true');
        expect(savedCustomPrefs?.['showAmbientFanart']).toBe('false');
        expect(savedCustomPrefs?.['showOsdToasts']).toBe('false');
        expect(savedCustomPrefs?.['pauseDimDelaySec']).toBe('300');
        expect(savedCustomPrefs?.['photoSlideshowSec']).toBe('12');
        expect(savedCustomPrefs?.['photoKenBurns']).toBe('false');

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

        await page.waitForFunction(
            () => document.body.dataset['loader'] === 'pulse-tn'
        );

        const appliedLoader = await page.evaluate(() => {
            const pulse = document.querySelector(
                '#boot-loader .tn-loader-pulse'
            );
            const shimmer = document.querySelector(
                '#boot-loader .tn-loader-shimmer'
            );

            return {
                loader: document.body.dataset['loader'] ?? '',
                pulseDisplay: pulse ? getComputedStyle(pulse).display : '',
                shimmerDisplay: shimmer ? getComputedStyle(shimmer).display : ''
            };
        });

        expect(appliedLoader.loader).toBe('pulse-tn');
        expect(appliedLoader.pulseDisplay).toBe('flex');
        expect(appliedLoader.shimmerDisplay).toBe('none');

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
                canvasDisplay: canvas ? getComputedStyle(canvas).display : '',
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

            return canvas ? getComputedStyle(canvas).display : '';
        });

        expect(disabledCanvasDisplay).toBe('none');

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
                emblemDisplay: emblem ? getComputedStyle(emblem).display : '',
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
                touchDisplay: touchControls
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
                emblemDisplay: emblem ? getComputedStyle(emblem).display : '',
                isMinimal: pauseHud?.classList.contains('is-minimal') ?? false,
                subtitleDisplay: subtitle
                    ? getComputedStyle(subtitle).display
                    : ''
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
                emblemDisplay: emblem ? getComputedStyle(emblem).display : '',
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
                        titleFontPx: titleEl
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

            return touch ? getComputedStyle(touch).display : '';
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

            return touch ? getComputedStyle(touch).display : '';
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
                pauseDisplay: pauseHud
                    ? getComputedStyle(pauseHud).display
                    : '',
                touchDisplay: touch ? getComputedStyle(touch).display : ''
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
                lyricFontPx: activeLyric
                    ? Number.parseFloat(getComputedStyle(activeLyric).fontSize)
                    : 0,
                vizDisplay: viz ? getComputedStyle(viz).display : ''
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
                lyricFontPx: activeLyric
                    ? Number.parseFloat(getComputedStyle(activeLyric).fontSize)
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

test('v4.4.0 companion /settings.html: per-device profile save + auto-logout with zero stored tokens, and opt-in Live TV Remote discovery, command pushes, and clean disconnect', async ({
    page
}) => {
    const server = await startTestServer({ customPrefs: {} });
    const diagnostics = await attachBrowserDiagnostics(page);

    try {
        await page.goto(server.settingsUrl, { waitUntil: 'networkidle' });

        await expect(page.locator('#live-remote-toggle')).not.toBeChecked();
        await expect(page.locator('#live-remote-card')).toBeHidden();

        await page.fill('#server-url', server.apiBaseUrl);
        await page.fill('#username', 'alice');
        await page.fill('#password', 's3cr3t');
        await page.click('#connect-button');

        await expect(page.locator('#preferences-section')).toBeVisible();
        await expect(page.locator('#live-remote-card')).toBeHidden();
        await expectZeroStoredAuthTokens(page);

        await expect(page.locator('#pref-tv-theme-nord')).toBeChecked();
        await expect(page.locator('#pref-ui-scale')).toHaveValue('standard');
        await expect(page.locator('#pref-pause-hud-style')).toHaveValue('rich');
        await expect(page.locator('#pref-buffer-profile')).toHaveValue(
            'balanced'
        );
        await expect(page.locator('#pref-max-resolution-cap')).toHaveValue(
            'auto'
        );
        await expect(page.locator('#pref-subtitle-override-mode')).toHaveValue(
            'follow'
        );
        await expect(page.locator('#pref-subtitle-text-color')).toBeDisabled();
        await expect(page.locator('#pref-subtitle-hdr-dimming')).toBeChecked();
        await expect(page.locator('#pref-show-music-visualizer')).toBeChecked();
        await expect(page.locator('#pref-lyrics-font-size')).toHaveValue(
            'normal'
        );
        await expect(page.locator('#pref-ambient-feed-source')).toHaveValue(
            'resume'
        );
        await expect(page.locator('#pref-ambient-rotation-sec')).toHaveValue(
            '30'
        );
        await expect(
            page.locator('#pref-ambient-minimal-mode')
        ).not.toBeChecked();

        await page.click('label[for="pref-tv-theme-cinema"]');
        await page.selectOption('#pref-ui-scale', 'large');
        await page.selectOption('#pref-buffer-profile', 'fast');
        await page.selectOption('#pref-pause-hud-style', 'minimal');
        await page.selectOption('#pref-subtitle-override-mode', 'override');
        await expect(page.locator('#pref-subtitle-text-color')).toBeEnabled();
        await page.selectOption('#pref-subtitle-text-color', '#FFE066');
        await page.selectOption('#pref-lyrics-font-size', 'large');

        await page.fill('#profile-name-input', 'Living Room Ultra');
        await page.click('#profile-add-btn');
        await expect(page.locator('#profile-select')).toHaveValue(
            'living room ultra'
        );

        await page.click('label[for="pref-tv-theme-oled"]');
        await page.selectOption('#pref-max-resolution-cap', '1080p');
        await page.selectOption('#pref-buffer-profile', 'stable');
        await page.check('#pref-force-stereo-downmix');
        await page.click('#save-button');

        await expect(page.locator('#status-banner')).toContainText(
            'Preferences saved to Jellyfin and temporary session signed out.'
        );
        await expect(page.locator('#preferences-section')).toBeHidden();
        await expectZeroStoredAuthTokens(page);

        const firstSaveReq = server.requests.find(
            (r) =>
                r.method === 'POST' &&
                r.url.startsWith(
                    '/api/DisplayPreferences/usersettings?client=tinkernorth-cast'
                )
        );
        const firstSaveBody = isRecord(firstSaveReq?.body)
            ? firstSaveReq.body
            : null;
        const savedCustomPrefs =
            firstSaveBody && isRecord(firstSaveBody['CustomPrefs'])
                ? firstSaveBody['CustomPrefs']
                : null;

        expect(savedCustomPrefs?.['tvTheme']).toBe('cinema');
        expect(savedCustomPrefs?.['uiScale']).toBe('large');
        expect(savedCustomPrefs?.['bufferProfile']).toBe('fast');
        expect(savedCustomPrefs?.['pauseHudStyle']).toBe('minimal');
        expect(savedCustomPrefs?.['subtitleOverrideMode']).toBe('override');
        expect(savedCustomPrefs?.['subtitleTextColor']).toBe('#FFE066');
        expect(savedCustomPrefs?.['lyricsFontSize']).toBe('large');

        const rawProfiles =
            typeof savedCustomPrefs?.['deviceProfiles'] === 'string'
                ? savedCustomPrefs['deviceProfiles']
                : '';

        expect(rawProfiles.length).toBeGreaterThan(0);

        const parsedProfiles: unknown = JSON.parse(rawProfiles);

        expect(parsedProfiles).toStrictEqual({
            'living room ultra': {
                bufferProfile: 'stable',
                forceStereoDownmix: true,
                maxResolutionCap: '1080p',
                tvTheme: 'oled'
            }
        });

        const logoutCountAfterDefaultSave = server.requests.filter(
            (r) => r.method === 'POST' && r.url === '/api/Sessions/Logout'
        ).length;

        expect(logoutCountAfterDefaultSave).toBe(1);

        await page.check('#live-remote-toggle');
        await page.fill('#password', 's3cr3t');
        await page.click('#connect-button');

        await expect(page.locator('#live-remote-card')).toBeVisible();
        await expect(page.locator('#preferences-section')).toBeVisible();
        await expectZeroStoredAuthTokens(page);

        expect(
            server.requests.some(
                (r) =>
                    r.method === 'GET' &&
                    r.url ===
                        '/api/Sessions?activeWithinSeconds=960&controllableByUserId=u-1'
            )
        ).toBe(true);

        const remoteOptions = await page.evaluate(() =>
            Array.from(
                document.querySelectorAll('#remote-session-select option')
            ).map((opt) => ({
                text: opt.textContent.trim(),
                value: (opt as HTMLOptionElement).value
            }))
        );

        expect(remoteOptions).toHaveLength(1);
        expect(remoteOptions[0]?.value).toBe('sess-cast-ultra');
        expect(remoteOptions[0]?.text).toContain('Living Room Ultra');

        await page.click('label[for="pref-tv-theme-jellyfin"]');
        await page.selectOption('#pref-ui-scale', 'compact');
        await page.click('#remote-preview-btn');

        await expect.poll(() => server.sessionCommands.length).toBe(1);
        await expect(page.locator('#remote-stats-btn')).toBeEnabled();

        const previewCmd = server.sessionCommands[0];
        const previewBody = isRecord(previewCmd?.body) ? previewCmd.body : null;
        const previewArgs =
            previewBody && isRecord(previewBody['Arguments'])
                ? previewBody['Arguments']
                : null;
        const previewEnvelope: unknown =
            typeof previewArgs?.['String'] === 'string'
                ? JSON.parse(previewArgs['String'])
                : null;
        const previewPatch =
            isRecord(previewEnvelope) && isRecord(previewEnvelope['patch'])
                ? previewEnvelope['patch']
                : null;

        expect(previewCmd?.sessionId).toBe('sess-cast-ultra');
        expect(previewBody?.['Name']).toBe('SendString');
        expect(
            isRecord(previewEnvelope) ? previewEnvelope['tinkernorth'] : null
        ).toBe('PreviewPreferences');
        expect(previewPatch?.['tvTheme']).toBe('jellyfin');
        expect(previewPatch?.['uiScale']).toBe('compact');

        await page.click('#remote-stats-btn');
        await expect.poll(() => server.sessionCommands.length).toBe(2);
        await expect(page.locator('#remote-sleep-apply-btn')).toBeEnabled();
        expect(server.sessionCommands[1]).toStrictEqual({
            body: { Arguments: {}, Name: 'ToggleStats' },
            sessionId: 'sess-cast-ultra'
        });

        await page.selectOption('#remote-sleep-select', '30');
        await page.click('#remote-sleep-apply-btn');
        await expect.poll(() => server.sessionCommands.length).toBe(3);
        await expect(page.locator('#remote-sleep-apply-btn')).toBeEnabled();

        const sleep30Cmd = server.sessionCommands[2];
        const sleep30Body = isRecord(sleep30Cmd?.body) ? sleep30Cmd.body : null;
        const sleep30Args =
            sleep30Body && isRecord(sleep30Body['Arguments'])
                ? sleep30Body['Arguments']
                : null;
        const sleep30Envelope: unknown =
            typeof sleep30Args?.['String'] === 'string'
                ? JSON.parse(sleep30Args['String'])
                : null;

        expect(sleep30Cmd?.sessionId).toBe('sess-cast-ultra');
        expect(sleep30Body?.['Name']).toBe('SendString');
        expect(sleep30Envelope).toStrictEqual({
            minutes: 30,
            mode: 'minutes',
            tinkernorth: 'SetSleepTimer'
        });

        await page.selectOption('#remote-sleep-select', 'end_of_item');
        await page.click('#remote-sleep-apply-btn');
        await expect.poll(() => server.sessionCommands.length).toBe(4);
        await expect(page.locator('#remote-reload-btn')).toBeEnabled();

        const sleepEndCmd = server.sessionCommands[3];
        const sleepEndBody = isRecord(sleepEndCmd?.body)
            ? sleepEndCmd.body
            : null;
        const sleepEndArgs =
            sleepEndBody && isRecord(sleepEndBody['Arguments'])
                ? sleepEndBody['Arguments']
                : null;
        const sleepEndEnvelope: unknown =
            typeof sleepEndArgs?.['String'] === 'string'
                ? JSON.parse(sleepEndArgs['String'])
                : null;

        expect(sleepEndCmd?.sessionId).toBe('sess-cast-ultra');
        expect(sleepEndBody?.['Name']).toBe('SendString');
        expect(sleepEndEnvelope).toStrictEqual({
            mode: 'end_of_item',
            tinkernorth: 'SetSleepTimer'
        });

        await page.click('#remote-reload-btn');
        await expect.poll(() => server.sessionCommands.length).toBe(5);
        await expect(page.locator('#remote-disconnect-btn')).toBeEnabled();

        const reloadCmd = server.sessionCommands[4];
        const reloadBody = isRecord(reloadCmd?.body) ? reloadCmd.body : null;
        const reloadArgs =
            reloadBody && isRecord(reloadBody['Arguments'])
                ? reloadBody['Arguments']
                : null;
        const reloadEnvelope: unknown =
            typeof reloadArgs?.['String'] === 'string'
                ? JSON.parse(reloadArgs['String'])
                : null;

        expect(reloadCmd?.sessionId).toBe('sess-cast-ultra');
        expect(reloadBody?.['Name']).toBe('SendString');
        expect(reloadEnvelope).toStrictEqual({
            tinkernorth: 'ReloadPreferences'
        });

        await expectZeroStoredAuthTokens(page);

        await page.click('#remote-disconnect-btn');
        await expect(page.locator('#live-remote-card')).toBeHidden();
        await expect(page.locator('#preferences-section')).toBeHidden();
        await expectZeroStoredAuthTokens(page);

        const logoutCountAfterDisconnect = server.requests.filter(
            (r) => r.method === 'POST' && r.url === '/api/Sessions/Logout'
        ).length;

        expect(logoutCountAfterDisconnect).toBe(2);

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

        await page.waitForTimeout(380);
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
                scrimDisplay: scrim ? getComputedStyle(scrim).display : '',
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
                scrimDisplay: scrim ? getComputedStyle(scrim).display : '',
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

        await page.waitForTimeout(380);

        const pausedBufferingIgnored = await page.evaluate(() => {
            const pauseHud = document.getElementById('pause-hud');
            const scrim = document.getElementById('rebuffer-scrim');

            return {
                pauseVisible:
                    pauseHud !== null && !pauseHud.classList.contains('d-none'),
                scrimDisplay: scrim ? getComputedStyle(scrim).display : '',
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
                dateDisplay: waitingDate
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
                display: chip ? getComputedStyle(chip).display : '',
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
                loadingDisplay: loadingOverlay
                    ? getComputedStyle(loadingOverlay).display
                    : '',
                transcodeReasonHidden:
                    chip?.classList.contains('d-none') ?? false,
                transcodeReasonText: chip?.textContent.trim() ?? '',
                waitingDateDisplay: waitingDate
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
                display: chip ? getComputedStyle(chip).display : '',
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

            return chip ? getComputedStyle(chip).display : '';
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
                display: chip ? getComputedStyle(chip).display : '',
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

        if (trackBox) {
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

test('v4.5.0 companion /settings.html: controllableByUserId scoping, Live TV Remote transport/seek/tracks/sub-sync/revert-preview, custom accent swatch & ambient date persistence, and live de/es/fr/en i18n switcher', async ({
    page
}) => {
    const server = await startTestServer({ customPrefs: {} });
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
        await expectZeroStoredAuthTokens(page);

        await page.selectOption('#settings-locale-select', 'de');
        await expect(page.locator('html')).toHaveAttribute('lang', 'de');
        await expect(page.locator('h1')).toHaveText(
            'Cast-Receiver-Einstellungen'
        );
        await expect(page.locator('#connect-heading')).toHaveText(
            'Mit Jellyfin verbinden'
        );
        await expect(page.locator('#live-remote-heading')).toHaveText(
            'Live-TV-Fernbedienung & Vorschau'
        );
        await expect(page.locator('#preferences-heading')).toHaveText(
            'Receiver-Einstellungen'
        );
        expect(
            await page.evaluate(() =>
                window.localStorage.getItem('tinkernorth-settings-locale')
            )
        ).toBe('de');

        await page.selectOption('#settings-locale-select', 'es');
        await expect(page.locator('html')).toHaveAttribute('lang', 'es');
        await expect(page.locator('h1')).toHaveText(
            'Ajustes del receptor Cast'
        );
        await expect(page.locator('#connect-heading')).toHaveText(
            'Conectar con Jellyfin'
        );
        await expect(page.locator('#live-remote-heading')).toHaveText(
            'Control remoto y vista previa en vivo'
        );
        await expect(page.locator('#preferences-heading')).toHaveText(
            'Preferencias del receptor'
        );
        expect(
            await page.evaluate(() =>
                window.localStorage.getItem('tinkernorth-settings-locale')
            )
        ).toBe('es');

        await page.selectOption('#settings-locale-select', 'fr');
        await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
        await expect(page.locator('h1')).toHaveText(
            'Réglages du récepteur Cast'
        );
        await expect(page.locator('#connect-heading')).toHaveText(
            'Connexion à Jellyfin'
        );
        await expect(page.locator('#live-remote-heading')).toHaveText(
            'Télécommande TV et aperçu en direct'
        );
        await expect(page.locator('#preferences-heading')).toHaveText(
            'Préférences du récepteur'
        );
        expect(
            await page.evaluate(() =>
                window.localStorage.getItem('tinkernorth-settings-locale')
            )
        ).toBe('fr');

        expect(await diagnostics.getCspViolations()).toStrictEqual([]);
        await page.reload({ waitUntil: 'networkidle' });

        await expect(page.locator('#settings-locale-select')).toHaveValue('fr');
        await expect(page.locator('h1')).toHaveText(
            'Réglages du récepteur Cast'
        );

        await page.selectOption('#settings-locale-select', 'en');
        await expect(page.locator('html')).toHaveAttribute('lang', 'en');
        await expect(page.locator('h1')).toHaveText('Cast Receiver Settings');
        await expect(page.locator('#connect-heading')).toHaveText(
            'Connect to Jellyfin'
        );
        await expect(page.locator('#live-remote-heading')).toHaveText(
            'Live TV Remote & Preview Deck'
        );
        await expect(page.locator('#preferences-heading')).toHaveText(
            'Receiver Preferences'
        );
        expect(
            await page.evaluate(() =>
                window.localStorage.getItem('tinkernorth-settings-locale')
            )
        ).toBe('en');

        await page.fill('#server-url', server.apiBaseUrl);
        await page.fill('#username', 'alice');
        await page.fill('#password', 's3cr3t');
        await page.check('#live-remote-toggle');
        await page.click('#connect-button');

        await expect(page.locator('#live-remote-card')).toBeVisible();
        await expect(page.locator('#preferences-section')).toBeVisible();
        await expectZeroStoredAuthTokens(page);

        expect(
            server.requests.some(
                (r) =>
                    r.method === 'GET' &&
                    r.url ===
                        '/api/Sessions?activeWithinSeconds=960&controllableByUserId=u-1'
            )
        ).toBe(true);

        await expect(page.locator('#remote-session-info')).toContainText(
            'Transcode: VideoRangeTypeNotSupported'
        );
        await expect(page.locator('#remote-audio-select')).toHaveValue('1');
        await expect(page.locator('#remote-subtitle-select')).toHaveValue('2');

        await page.click('#remote-play-pause-btn');
        await expect.poll(() => server.playstateCommands.length).toBe(1);
        await expect(page.locator('#remote-stop-btn')).toBeEnabled();
        expect(server.playstateCommands[0]).toStrictEqual({
            command: 'PlayPause',
            seekPositionTicks: null,
            sessionId: 'sess-cast-ultra'
        });

        await page.click('#remote-stop-btn');
        await expect.poll(() => server.playstateCommands.length).toBe(2);
        await expect(page.locator('#remote-prev-btn')).toBeEnabled();
        expect(server.playstateCommands[1]).toStrictEqual({
            command: 'Stop',
            seekPositionTicks: null,
            sessionId: 'sess-cast-ultra'
        });

        await page.click('#remote-prev-btn');
        await expect.poll(() => server.playstateCommands.length).toBe(3);
        await expect(page.locator('#remote-next-btn')).toBeEnabled();
        expect(server.playstateCommands[2]).toStrictEqual({
            command: 'PreviousTrack',
            seekPositionTicks: null,
            sessionId: 'sess-cast-ultra'
        });

        await page.click('#remote-next-btn');
        await expect.poll(() => server.playstateCommands.length).toBe(4);
        await expect(page.locator('#remote-back-btn')).toBeEnabled();
        expect(server.playstateCommands[3]).toStrictEqual({
            command: 'NextTrack',
            seekPositionTicks: null,
            sessionId: 'sess-cast-ultra'
        });

        await page.click('#remote-back-btn');
        await expect.poll(() => server.playstateCommands.length).toBe(5);
        await expect(page.locator('#remote-fwd-btn')).toBeEnabled();
        expect(server.playstateCommands[4]).toStrictEqual({
            command: 'Rewind',
            seekPositionTicks: null,
            sessionId: 'sess-cast-ultra'
        });

        await page.click('#remote-fwd-btn');
        await expect.poll(() => server.playstateCommands.length).toBe(6);
        await expect(page.locator('#remote-audio-select')).toBeEnabled();
        expect(server.playstateCommands[5]).toStrictEqual({
            command: 'FastForward',
            seekPositionTicks: null,
            sessionId: 'sess-cast-ultra'
        });

        await page.selectOption('#remote-audio-select', '4');
        await expect.poll(() => server.sessionCommands.length).toBe(1);
        await expect(page.locator('#remote-subtitle-select')).toBeEnabled();
        expect(server.sessionCommands[0]).toStrictEqual({
            body: { Arguments: { Index: '4' }, Name: 'SetAudioStreamIndex' },
            sessionId: 'sess-cast-ultra'
        });
        await expect(page.locator('#remote-audio-select')).toHaveValue('4');

        await page.selectOption('#remote-subtitle-select', '3');
        await expect.poll(() => server.sessionCommands.length).toBe(2);
        await expect(page.locator('#remote-subtitle-select')).toBeEnabled();
        expect(server.sessionCommands[1]).toStrictEqual({
            body: {
                Arguments: { Index: '3' },
                Name: 'SetSubtitleStreamIndex'
            },
            sessionId: 'sess-cast-ultra'
        });
        await expect(page.locator('#remote-subtitle-select')).toHaveValue('3');

        await page.selectOption('#remote-subtitle-select', '-1');
        await expect.poll(() => server.sessionCommands.length).toBe(3);
        await expect(page.locator('#remote-sub-offset-fwd-btn')).toBeEnabled();
        expect(server.sessionCommands[2]).toStrictEqual({
            body: {
                Arguments: { Index: '-1' },
                Name: 'SetSubtitleStreamIndex'
            },
            sessionId: 'sess-cast-ultra'
        });

        await page.click('#remote-sub-offset-fwd-btn');
        await expect.poll(() => server.sessionCommands.length).toBe(4);
        await expect(
            page.locator('#remote-sub-offset-reset-btn')
        ).toBeEnabled();

        const subFwdCmd = server.sessionCommands[3];
        const subFwdBody = isRecord(subFwdCmd?.body) ? subFwdCmd.body : null;
        const subFwdArgs =
            subFwdBody && isRecord(subFwdBody['Arguments'])
                ? subFwdBody['Arguments']
                : null;
        const subFwdEnvelope: unknown =
            typeof subFwdArgs?.['String'] === 'string'
                ? JSON.parse(subFwdArgs['String'])
                : null;

        expect(subFwdCmd?.sessionId).toBe('sess-cast-ultra');
        expect(subFwdBody?.['Name']).toBe('SendString');
        expect(subFwdEnvelope).toStrictEqual({
            deltaMs: 500,
            tinkernorth: 'SetSubtitleOffset'
        });

        await page.click('#remote-sub-offset-reset-btn');
        await expect.poll(() => server.sessionCommands.length).toBe(5);
        await expect(page.locator('#remote-preview-btn')).toBeEnabled();

        const subResetCmd = server.sessionCommands[4];
        const subResetBody = isRecord(subResetCmd?.body)
            ? subResetCmd.body
            : null;
        const subResetArgs =
            subResetBody && isRecord(subResetBody['Arguments'])
                ? subResetBody['Arguments']
                : null;
        const subResetEnvelope: unknown =
            typeof subResetArgs?.['String'] === 'string'
                ? JSON.parse(subResetArgs['String'])
                : null;

        expect(subResetCmd?.sessionId).toBe('sess-cast-ultra');
        expect(subResetBody?.['Name']).toBe('SendString');
        expect(subResetEnvelope).toStrictEqual({
            offsetMs: 0,
            tinkernorth: 'SetSubtitleOffset'
        });

        await page.click('label[for="pref-tv-theme-cinema"]');
        await page.click('#pref-accent-swatch-aurora-amber');
        await expect(page.locator('#pref-custom-accent-hex')).toHaveValue(
            '#D08770'
        );
        await expect(
            page.locator('#pref-accent-swatch-aurora-amber')
        ).toHaveAttribute('aria-pressed', 'true');
        await page.check('#pref-show-ambient-date');

        await page.click('#remote-preview-btn');
        await expect.poll(() => server.sessionCommands.length).toBe(6);
        await expect(page.locator('#remote-revert-preview-btn')).toBeEnabled();

        const previewCmd = server.sessionCommands[5];
        const previewBody = isRecord(previewCmd?.body) ? previewCmd.body : null;
        const previewArgs =
            previewBody && isRecord(previewBody['Arguments'])
                ? previewBody['Arguments']
                : null;
        const previewEnvelope: unknown =
            typeof previewArgs?.['String'] === 'string'
                ? JSON.parse(previewArgs['String'])
                : null;
        const previewPatch =
            isRecord(previewEnvelope) && isRecord(previewEnvelope['patch'])
                ? previewEnvelope['patch']
                : null;

        expect(previewPatch?.['customAccentHex']).toBe('#D08770');
        expect(previewPatch?.['showAmbientDate']).toBe(true);
        expect(previewPatch?.['tvTheme']).toBe('cinema');

        await page.click('#remote-revert-preview-btn');
        await expect.poll(() => server.sessionCommands.length).toBe(7);
        await expect(page.locator('#save-button')).toBeEnabled();

        await expect(page.locator('#pref-tv-theme-nord')).toBeChecked();
        await expect(page.locator('#pref-custom-accent-hex')).toHaveValue('');
        await expect(
            page.locator('#pref-accent-swatch-default')
        ).toHaveAttribute('aria-pressed', 'true');
        await expect(
            page.locator('#pref-accent-swatch-aurora-amber')
        ).toHaveAttribute('aria-pressed', 'false');
        await expect(page.locator('#pref-show-ambient-date')).not.toBeChecked();

        const revertCmd = server.sessionCommands[6];
        const revertBody = isRecord(revertCmd?.body) ? revertCmd.body : null;
        const revertArgs =
            revertBody && isRecord(revertBody['Arguments'])
                ? revertBody['Arguments']
                : null;
        const revertEnvelope: unknown =
            typeof revertArgs?.['String'] === 'string'
                ? JSON.parse(revertArgs['String'])
                : null;

        expect(revertCmd?.sessionId).toBe('sess-cast-ultra');
        expect(revertBody?.['Name']).toBe('SendString');
        expect(revertEnvelope).toStrictEqual({
            tinkernorth: 'ReloadPreferences'
        });

        await page.click('#pref-accent-swatch-aurora-amber');
        await page.check('#pref-show-ambient-date');
        await page.click('#save-button');

        await expect(page.locator('#status-banner')).toContainText(
            'Preferences saved to Jellyfin and pushed live to Living Room Ultra.'
        );
        await expect.poll(() => server.sessionCommands.length).toBe(8);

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

        expect(savedCustomPrefs?.['customAccentHex']).toBe('#D08770');
        expect(savedCustomPrefs?.['showAmbientDate']).toBe('true');

        await expectZeroStoredAuthTokens(page);

        await page.click('#remote-disconnect-btn');
        await expect(page.locator('#live-remote-card')).toBeHidden();
        await expect(page.locator('#preferences-section')).toBeHidden();

        await page.uncheck('#live-remote-toggle');
        await page.fill('#password', 's3cr3t');
        await page.click('#connect-button');

        await expect(page.locator('#preferences-section')).toBeVisible();
        await expect(page.locator('#pref-custom-accent-hex')).toHaveValue(
            '#D08770'
        );
        await expect(
            page.locator('#pref-accent-swatch-aurora-amber')
        ).toHaveAttribute('aria-pressed', 'true');
        await expect(page.locator('#pref-show-ambient-date')).toBeChecked();

        await expectZeroStoredAuthTokens(page);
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

test('v4.5.1 companion /settings.html read-only Chromecast session fallback under strict CSP, disabled remote controls with working Save, and switching to a controllable session', async ({
    page
}) => {
    const server = await startTestServer({
        customPrefs: {},
        sessionsMode: 'readonly-fallback'
    });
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
        expect(securityMeta.csp).toContain("style-src 'self'");

        await page.fill('#server-url', server.apiBaseUrl);
        await page.fill('#username', 'alice');
        await page.fill('#password', 's3cr3t');
        await page.check('#live-remote-toggle');
        await page.click('#connect-button');

        await expect(page.locator('#live-remote-card')).toBeVisible();
        await expect(page.locator('#preferences-section')).toBeVisible();
        await expectZeroStoredAuthTokens(page);

        const sessionRequestUrls = server.requests
            .filter(
                (r) => r.method === 'GET' && r.url.startsWith('/api/Sessions?')
            )
            .map((r) => r.url);

        expect(sessionRequestUrls).toStrictEqual([
            '/api/Sessions?activeWithinSeconds=960&controllableByUserId=u-1',
            '/api/Sessions?activeWithinSeconds=960'
        ]);

        const initialOptions = await page.evaluate(() => {
            const select = document.getElementById('remote-session-select');

            if (!(select instanceof HTMLSelectElement)) {
                return [];
            }

            return Array.from(select.options).map((option) => ({
                text: option.textContent.trim(),
                value: option.value
            }));
        });

        expect(initialOptions).toStrictEqual([
            {
                text: 'Den Chromecast (v4.5.1) — Read-only',
                value: 'sess-own-ro'
            }
        ]);

        await expect(page.locator('#remote-session-info')).toHaveText(
            'Den Chromecast · v4.5.1 · Playing: Blade Runner 2049 [Transcode: VideoRangeTypeNotSupported, AudioCodecNotSupported]'
        );

        const readOnlyNotice = page.locator('#remote-readonly-notice');

        await expect(readOnlyNotice).toBeVisible();
        await expect(readOnlyNotice).not.toHaveClass(/\bd-none\b/);
        await expect(readOnlyNotice).toContainText('Read-only live status');
        await expect(readOnlyNotice).toContainText('Authorization');
        await expect(readOnlyNotice).toContainText('/socket');
        await expect(readOnlyNotice).toContainText('Save to Jellyfin');

        const remoteControlSelectors = [
            '#remote-prev-btn',
            '#remote-back-btn',
            '#remote-play-pause-btn',
            '#remote-stop-btn',
            '#remote-fwd-btn',
            '#remote-next-btn',
            '#remote-audio-select',
            '#remote-subtitle-select',
            '#remote-sub-offset-back-btn',
            '#remote-sub-offset-reset-btn',
            '#remote-sub-offset-fwd-btn',
            '#remote-preview-btn',
            '#remote-revert-preview-btn',
            '#remote-reload-btn',
            '#remote-stats-btn',
            '#remote-sleep-select',
            '#remote-sleep-apply-btn'
        ];

        for (const selector of remoteControlSelectors) {
            await expect(page.locator(selector)).toBeDisabled();
        }

        await expect(page.locator('#remote-session-select')).toBeEnabled();
        await expect(page.locator('#remote-refresh-btn')).toBeEnabled();
        await expect(page.locator('#remote-create-profile-btn')).toBeEnabled();
        await expect(page.locator('#save-button')).toBeEnabled();

        await page.click('#pref-accent-swatch-aurora-amber');
        await page.check('#pref-show-ambient-date');
        await page.click('#save-button');

        await expect(page.locator('#status-banner')).toHaveText(
            'Preferences saved to Jellyfin.'
        );
        expect(server.savedPreferences).toHaveLength(1);
        expect(server.sessionCommands).toStrictEqual([]);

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

        expect(savedCustomPrefs?.['customAccentHex']).toBe('#D08770');
        expect(savedCustomPrefs?.['showAmbientDate']).toBe('true');

        server.setSessionsMode('mixed-fallback');
        await page.click('#remote-refresh-btn');

        await expect
            .poll(() =>
                page.evaluate(() => {
                    const select = document.getElementById(
                        'remote-session-select'
                    );

                    if (!(select instanceof HTMLSelectElement)) {
                        return [];
                    }

                    return Array.from(select.options).map((option) => ({
                        text: option.textContent.trim(),
                        value: option.value
                    }));
                })
            )
            .toStrictEqual([
                {
                    text: 'Living Room Ultra (v4.5.1)',
                    value: 'sess-cast-ultra'
                },
                {
                    text: 'Den Chromecast (v4.5.1) — Read-only',
                    value: 'sess-own-ro'
                }
            ]);

        await expect(page.locator('#remote-session-select')).toHaveValue(
            'sess-own-ro'
        );
        await expect(readOnlyNotice).toBeVisible();

        await page.selectOption('#remote-session-select', 'sess-cast-ultra');

        await expect(readOnlyNotice).toBeHidden();
        await expect(readOnlyNotice).toHaveClass(/\bd-none\b/);
        await expect(page.locator('#remote-session-info')).toHaveText(
            'Living Room Ultra · v4.5.1 · Playing: Interstellar [Transcode: VideoRangeTypeNotSupported]'
        );

        for (const selector of remoteControlSelectors) {
            await expect(page.locator(selector)).toBeEnabled();
        }

        await page.click('#remote-play-pause-btn');
        await expect.poll(() => server.playstateCommands.length).toBe(1);
        expect(server.playstateCommands[0]).toStrictEqual({
            command: 'PlayPause',
            seekPositionTicks: null,
            sessionId: 'sess-cast-ultra'
        });

        await page.selectOption('#remote-session-select', 'sess-own-ro');

        await expect(readOnlyNotice).toBeVisible();

        for (const selector of remoteControlSelectors) {
            await expect(page.locator(selector)).toBeDisabled();
        }

        await expectZeroStoredAuthTokens(page);
        await expectZeroBrowserErrors(diagnostics);
    } finally {
        await server.close();
    }
});

test('v4.5.5 native <video id="video-player"> first-frame reveal instantaneously unmounts Stage 4 while CAF stays IDLE, releases textures immediately, and deduplicates delayed CAF PLAYING', async ({
    page
}) => {
    const server = await startTestServer();
    const diagnostics = await attachBrowserDiagnostics(page);

    try {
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
            const cs = loadingOverlay ? getComputedStyle(loadingOverlay) : null;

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
                !loadingOverlay ||
                !loadingBackdrop ||
                !loadingPosterImg ||
                !loadingClearLogo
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

        await page.waitForTimeout(500);

        await page.evaluate(() => {
            window.__testCast?.emitPlaying();
            window.__testCast?.emitTimeUpdate(0.5);
        });
        await page.waitForTimeout(100);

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

        await page.waitForTimeout(50);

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
            firstBody && isRecord(firstBody['DeviceProfile'])
                ? firstBody['DeviceProfile']
                : null;
        const firstCodecProfiles = firstProfile
            ? readRecordArray(firstProfile, 'CodecProfiles')
            : [];
        const firstDirectPlayProfiles = firstProfile
            ? readRecordArray(firstProfile, 'DirectPlayProfiles')
            : [];
        const firstTranscodingProfiles = firstProfile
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
            secondBody && isRecord(secondBody['DeviceProfile'])
                ? secondBody['DeviceProfile']
                : null;
        const secondCodecProfiles = secondProfile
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
        await page.waitForTimeout(160);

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

        await page.waitForTimeout(100);

        const afterPrematureBuffering = await page.evaluate(() => {
            const loadingOverlay = document.getElementById('loading-overlay');
            const cs = loadingOverlay ? getComputedStyle(loadingOverlay) : null;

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

        await page.waitForTimeout(80);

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
                !loadingOverlay ||
                !loadingBackdrop ||
                !loadingPosterImg ||
                !loadingClearLogo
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
        await page.waitForTimeout(80);
        await page.evaluate(() => {
            window.__testCast?.emitTimeUpdate(1.25);
        });
        await page.waitForTimeout(80);
        await page.evaluate(() => {
            window.__testCast?.emitTimeUpdate(2.0);
        });
        await page.waitForTimeout(100);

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
                canvasDisplay: canvas ? getComputedStyle(canvas).display : '',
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
                !loadingOverlay ||
                !loadingBackdrop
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
                canvasDisplay: canvas ? getComputedStyle(canvas).display : '',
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

                return canvas ? getComputedStyle(canvas).display : '';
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
                    canvasDisplay: canvas
                        ? getComputedStyle(canvas).display
                        : '',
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

                return canvas ? getComputedStyle(canvas).display : '';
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

interface VideoCodecResolutionBounds {
    readonly height: number;
    readonly maxLevel: number | null;
    readonly width: number;
}

/**
 * Extract Width, Height, and VideoLevel LessThanEqual bounds from DeviceProfile Video CodecProfiles for a codec.
 * @param codecProfiles - DeviceProfile CodecProfiles array.
 * @param codec - Video codec identifier (e.g. 'h264', 'hevc').
 * @returns List of constrained resolution bounds advertised for the codec.
 */
function extractVideoResolutionBounds(
    codecProfiles: readonly Readonly<Record<string, unknown>>[],
    codec: string
): readonly VideoCodecResolutionBounds[] {
    const bounds: VideoCodecResolutionBounds[] = [];

    for (const profile of codecProfiles) {
        if (profile['Type'] !== 'Video' || profile['Codec'] !== codec) {
            continue;
        }

        const conditions = readRecordArray(profile, 'Conditions');
        let height: number | null = null;
        let maxLevel: number | null = null;
        let width: number | null = null;

        for (const cond of conditions) {
            if (cond['Condition'] !== 'LessThanEqual') {
                continue;
            }

            const value = Number(cond['Value']);

            if (!Number.isFinite(value)) {
                continue;
            }

            if (cond['Property'] === 'Width') {
                width = value;
            } else if (cond['Property'] === 'Height') {
                height = value;
            } else if (cond['Property'] === 'VideoLevel') {
                maxLevel = value;
            }
        }

        if (width !== null && height !== null) {
            bounds.push({ height, maxLevel, width });
        }
    }

    return bounds;
}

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

                if (!codec) {
                    return true;
                }

                const avcMatch = /^avc1\.[0-9a-f]{4}([0-9a-f]{2})$/i.exec(
                    codec
                );

                if (avcMatch?.[1]) {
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

                if (hevcMatch?.[1]) {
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
                h264L42False4k: ctx
                    ? ctx('video/mp4', 'avc1.64002a', 3840, 2160)
                    : false,
                h264L51Supported: ctx ? ctx('video/mp4', 'avc1.640033') : true,
                hevcL514kSupported: ctx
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
            firstPbBody && isRecord(firstPbBody['DeviceProfile'])
                ? firstPbBody['DeviceProfile']
                : null;
        const firstCodecProfiles = firstDeviceProfile
            ? readRecordArray(firstDeviceProfile, 'CodecProfiles')
            : [];
        const initialHevcBounds = extractVideoResolutionBounds(
            firstCodecProfiles,
            'hevc'
        );
        const initialH264Bounds = extractVideoResolutionBounds(
            firstCodecProfiles,
            'h264'
        );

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
                lastRemovedBatch: removedBatches.at(-1) ?? [],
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
            retryPbBody && isRecord(retryPbBody['DeviceProfile'])
                ? retryPbBody['DeviceProfile']
                : null;
        const retryCodecProfiles = retryDeviceProfile
            ? readRecordArray(retryDeviceProfile, 'CodecProfiles')
            : [];
        const retryDirectPlayProfiles = retryDeviceProfile
            ? readRecordArray(retryDeviceProfile, 'DirectPlayProfiles')
            : [];
        const retryTranscodingProfiles = retryDeviceProfile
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
            retryTranscodingProfiles.some(
                (tp) =>
                    tp['Type'] === 'Video' &&
                    typeof tp['VideoCodec'] === 'string' &&
                    tp['VideoCodec'].includes('hevc')
            )
        ).toBe(false);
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
