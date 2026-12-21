export interface E2eTrackInfo {
    readonly language?: string;
    readonly name?: string;
    readonly trackContentId?: string;
    readonly trackContentType?: string;
    readonly trackId?: number;
    readonly type?: string;
}

export interface E2eMediaInformation {
    readonly contentId?: string;
    readonly contentType?: string;
    readonly customData?: {
        readonly itemId?: string;
        readonly jellyfinQueuePlaceholder?: boolean;
    };
    readonly metadata?: {
        readonly title?: string;
    };
    readonly streamType?: string;
    readonly tracks?: readonly E2eTrackInfo[];
}

export interface E2eQueueItem {
    readonly autoplay?: boolean;
    readonly itemId?: number;
    readonly media?: E2eMediaInformation | null;
}

export interface E2eInsertedQueueItem {
    readonly autoplay?: boolean;
    readonly contentId?: string;
    readonly customData?: {
        readonly jellyfinQueuePlaceholder?: boolean;
    } | null;
    readonly hasOwnItemId: boolean;
    readonly itemId?: number;
}

export interface E2eInsertedQueueBatch {
    readonly insertBefore?: number;
    readonly items: readonly E2eInsertedQueueItem[];
}

export interface E2eLoadCall {
    readonly activeTrackIds?: number[];
    readonly autoplay?: boolean;
    readonly currentTime?: number;
    readonly media?: E2eMediaInformation;
    readonly playbackRate?: number;
}

export interface E2eShakaStreamingConfig {
    readonly bufferBehind?: number;
    readonly bufferingGoal?: number;
    readonly rebufferingGoal?: number;
}

export interface E2eStartOptionsInfo {
    readonly isVideoElement: boolean;
    readonly mediaElementId: string | null;
    readonly shakaStreaming: E2eShakaStreamingConfig | null;
    readonly skipMplLoad: boolean | null;
    readonly useShakaForHls: boolean | null;
}

export interface E2eTransferSnapshot {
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

export interface E2eBridge {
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

interface StubNetworkRequest {
    readonly headers: Record<string, string>;
    readonly url: string;
}

interface StubShakaStreaming {
    readonly bufferBehind?: number;
    readonly bufferingGoal?: number;
    readonly rebufferingGoal?: number;
}

interface StubShakaConfig {
    readonly streaming?: StubShakaStreaming;
}

interface StubPlaybackConfig {
    readonly manifestRequestHandler?: (request: StubNetworkRequest) => void;
    readonly shakaConfig?: StubShakaConfig;
}

interface StubStartOptions {
    readonly mediaElement?: HTMLMediaElement | null;
    readonly playbackConfig?: StubPlaybackConfig;
    readonly skipMplLoad?: boolean;
    readonly useShakaForHls?: boolean;
}

interface StubSessionCustomData {
    jellyfinTransfer?: E2eTransferSnapshot;
}

interface StubSessionState {
    customData?: StubSessionCustomData;
}

interface StubSentMessage {
    readonly message: unknown;
    readonly namespace: string;
    readonly senderId: string;
}

interface StubCustomMessageEvent {
    readonly data: Record<string, unknown>;
    readonly senderId: string;
    readonly type: 'message';
}

interface StubPlayerEvent {
    readonly currentMediaTime?: number;
    readonly detailedErrorCode?: string;
    readonly endedReason?: string;
    readonly isBuffering?: boolean;
    readonly media?: E2eMediaInformation | null;
    readonly playbackRate?: number;
    readonly severity?: number;
    readonly type: string;
}

interface StubSystemEvent {
    readonly type: string;
}

type StubPlayerListener = (event: StubPlayerEvent) => void;
type StubSystemListener = (event: StubSystemEvent) => void;
type StubCustomListener = (event: StubCustomMessageEvent) => void;
type StubInterceptor = (request: unknown) => unknown;
type StubMediaPlaybackInfoHandler = (
    loadRequest: E2eLoadCall,
    playbackConfig: StubPlaybackConfig
) => StubPlaybackConfig;

interface StubPlayerStats {
    readonly decodedFrames: number;
    readonly droppedFrames: number;
    readonly estimatedBandwidth: number;
    readonly height: number;
    readonly stallsDetected: number;
    readonly streamBandwidth: number;
    readonly width: number;
}

interface StubAudioTracksManager {
    readonly getActiveId: () => number | null;
    readonly getTrackById: (id: number) => E2eTrackInfo | null;
    readonly getTracks: () => E2eTrackInfo[];
    readonly getTracksByLanguage: (lang: string) => E2eTrackInfo[];
    readonly setActiveById: (id: number | null) => void;
    readonly setActiveByLanguage: (lang: string) => void;
}

interface StubTextTracksManager {
    readonly getActiveIds: () => number[];
    readonly getTrackById: (id: number) => E2eTrackInfo | undefined;
    readonly getTracks: () => E2eTrackInfo[];
    readonly setActiveByIds: (
        ids: readonly number[] | null | undefined
    ) => void;
    readonly setTextTrackStyle: (style: unknown) => void;
}

interface StubQueueManager {
    readonly getCurrentItem: () => E2eQueueItem | null;
    readonly getItems: () => E2eQueueItem[];
    readonly insertItems: (
        items: (QueueItem | null | undefined)[] | undefined,
        insertBefore?: number
    ) => void;
    readonly removeItems: (itemIds: number[] | undefined) => void;
}

interface StubPlayerManager {
    readonly addEventListener: (
        type: string | string[],
        fn: StubPlayerListener
    ) => void;
    readonly getAudioTracksManager: () => StubAudioTracksManager;
    readonly getCurrentTimeSec: () => number;
    readonly getMediaInformation: () => E2eMediaInformation | null;
    readonly getPlaybackRate: () => number;
    readonly getPlayerState: () => string;
    readonly getQueueManager: () => StubQueueManager;
    readonly getStats: () => StubPlayerStats;
    readonly getTextTracksManager: () => StubTextTracksManager;
    readonly load: (req: E2eLoadCall) => Promise<void>;
    readonly pause: () => void;
    readonly play: () => void;
    readonly removeEventListener: (
        type: string | string[],
        fn: StubPlayerListener
    ) => void;
    readonly seek: (time: number) => void;
    readonly sendLocalMediaRequest: (req: unknown) => void;
    readonly setMediaPlaybackInfoHandler: (
        fn: StubMediaPlaybackInfoHandler | null
    ) => void;
    readonly setMessageInterceptor: (
        type: string,
        fn: StubInterceptor | null
    ) => void;
    readonly stop: () => void;
}

interface StubSystemVolume {
    readonly level: number;
    readonly muted: boolean;
}

interface StubSenderInfo {
    readonly id: string;
    readonly userAgent: string;
}

interface StubCastContext {
    readonly addCustomMessageListener: (
        ns: string,
        fn: StubCustomListener
    ) => void;
    readonly addEventListener: (
        type: string | string[],
        fn: StubSystemListener
    ) => void;
    readonly canDisplayType: (
        mime: string,
        codec?: string,
        width?: number,
        height?: number,
        framerate?: number
    ) => boolean;
    readonly getDeviceCapabilities: () => Readonly<Record<string, boolean>>;
    readonly getPlayerManager: () => StubPlayerManager;
    readonly getSenders: () => readonly StubSenderInfo[];
    readonly getSystemVolume: () => StubSystemVolume | null;
    readonly removeCustomMessageListener: (
        ns: string,
        fn: StubCustomListener
    ) => void;
    readonly removeEventListener: (
        type: string | string[],
        fn: StubSystemListener
    ) => void;
    readonly sendCustomMessage: (
        namespace: string,
        senderId: string,
        message: unknown
    ) => void;
    readonly setApplicationState: (status: unknown) => void;
    readonly start: (options?: StubStartOptions | null) => StubCastContext;
}

interface StubControls {
    readonly assignButton: (slot: string, button: string) => void;
    readonly clearDefaultSlotAssignments: () => void;
}

interface StubCastFramework {
    readonly CastReceiverContext: {
        readonly getInstance: () => StubCastContext;
    };
    readonly CastReceiverOptions: typeof SimpleBox;
    readonly events: {
        readonly ErrorSeverity: {
            readonly CRITICAL: number;
            readonly RECOVERABLE: number;
        };
        readonly EventType: Readonly<Record<string, string>>;
    };
    readonly messages: {
        readonly AudiobookChapterMediaMetadata: typeof SimpleBox;
        readonly Command: Readonly<Record<string, number>>;
        readonly GenericMediaMetadata: typeof SimpleBox;
        readonly HlsSegmentFormat: Readonly<Record<string, string>>;
        readonly HlsVideoSegmentFormat: Readonly<Record<string, string>>;
        readonly Image: typeof CastImage;
        readonly LoadRequestData: typeof SimpleBox;
        readonly MediaInformation: typeof SimpleBox;
        readonly MessageType: Readonly<Record<string, string>>;
        readonly MovieMediaMetadata: typeof SimpleBox;
        readonly MusicTrackMediaMetadata: typeof SimpleBox;
        readonly PhotoMediaMetadata: typeof SimpleBox;
        readonly PlayerState: Readonly<Record<string, string>>;
        readonly QueueItem: typeof QueueItem;
        readonly SetPlaybackRateRequestData: typeof SetPlaybackRateRequestData;
        readonly StoreSessionResponseData: typeof StoreSessionResponseData;
        readonly StreamType: Readonly<Record<string, string>>;
        readonly TextTrackEdgeType: Readonly<Record<string, string>>;
        readonly TextTrackStyle: typeof SimpleBox;
        readonly TextTrackType: Readonly<Record<string, string>>;
        readonly TextTrackWindowType: Readonly<Record<string, string>>;
        readonly Track: typeof Track;
        readonly TrackType: Readonly<Record<string, string>>;
        readonly TvShowMediaMetadata: typeof SimpleBox;
    };
    readonly PlaybackConfig: typeof SimpleBox;
    readonly system: {
        readonly DeviceCapabilities: Readonly<Record<string, string>>;
        readonly EventType: Readonly<Record<string, string>>;
    };
    readonly ui: {
        readonly Controls: {
            readonly getInstance: () => StubControls;
        };
        readonly ControlsButton: Readonly<Record<string, string>>;
        readonly ControlsSlot: Readonly<Record<string, string>>;
    };
}

export interface CafStubGlobal {
    readonly framework: StubCastFramework;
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
        __deviceCapsOverride?: Readonly<Record<string, boolean>>;
        __enableHevcCapability?: boolean;
        __holdCafReady?: boolean;
        __systemVolumeOverride?: StubSystemVolume | null;
        __testCast?: E2eBridge;
        cast?: CafStubGlobal;
    }
}

/**
 * Generic mutable container class used for CAF options, configs, and metadata DTOs.
 */
class SimpleBox {
    [key: string]: unknown;

    /**
     * Identify this container in diagnostic string coercions.
     * @returns Container description string.
     */
    public toString(): string {
        return '[object SimpleBox]';
    }
}

/**
 * Stand-in for cast.framework.messages.SetPlaybackRateRequestData.
 */
class SetPlaybackRateRequestData {
    public playbackRate?: number;
}

/**
 * Stand-in for cast.framework.messages.StoreSessionResponseData.
 */
class StoreSessionResponseData {
    public sessionState: StubSessionState;

    /**
     * Construct a CAF StoreSessionResponseData stand-in.
     * @param sessionState - Initial session state payload.
     */
    public constructor(sessionState: StubSessionState = {}) {
        this.sessionState = sessionState;
    }
}

/**
 * Stand-in for cast.framework.messages.Track.
 */
class Track {
    public language?: string;
    public name?: string;
    public subtype?: string;
    public trackContentId?: string;
    public trackContentType?: string;
    public readonly trackId: number;
    public readonly type: string;

    /**
     * Construct a CAF Track stand-in.
     * @param trackId - Numeric track identifier.
     * @param type - TrackType string ('AUDIO' or 'TEXT').
     */
    public constructor(trackId: number, type: string) {
        this.trackId = trackId;
        this.type = type;
    }
}

/**
 * Stand-in for cast.framework.messages.Image.
 */
class CastImage {
    public readonly url: string;

    /**
     * Construct a CAF Image stand-in.
     * @param url - Artwork URL.
     */
    public constructor(url: string) {
        this.url = url;
    }
}

/**
 * Stand-in for cast.framework.messages.QueueItem.
 */
class QueueItem {
    public autoplay?: boolean;
    public itemId?: number;
    public media: E2eMediaInformation | null;

    /**
     * Construct a CAF QueueItem stand-in.
     * @param itemId - Optional CAF-assigned queue item identifier.
     */
    public constructor(itemId?: number) {
        if (itemId !== undefined) {
            this.itemId = itemId;
        }

        this.media = null;
    }
}

/**
 * Narrow an unknown value to a plain object record.
 * @param value - Candidate value to inspect.
 * @returns True when value is a non-null, non-array object.
 */
function isStubRecord(
    value: unknown
): value is Readonly<Record<string, unknown>> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Check whether an unknown value conforms to E2eTransferSnapshot without stripping extra properties.
 * @param value - Candidate transfer snapshot object.
 * @returns True when value matches the E2eTransferSnapshot shape.
 */
function isTransferSnapshot(value: unknown): value is E2eTransferSnapshot {
    if (!isStubRecord(value)) {
        return false;
    }

    const auth = value['auth'];
    const currentIndex = value['currentIndex'];
    const playbackRate = value['playbackRate'];
    const preferences = value['preferences'];
    const queueItems = value['queueItems'];
    const repeatMode = value['repeatMode'];
    const startPositionTicks = value['startPositionTicks'];

    return (
        (auth === undefined || isStubRecord(auth)) &&
        (currentIndex === undefined || typeof currentIndex === 'number') &&
        (playbackRate === undefined || typeof playbackRate === 'number') &&
        (preferences === undefined || isStubRecord(preferences)) &&
        (queueItems === undefined || Array.isArray(queueItems)) &&
        (repeatMode === undefined || typeof repeatMode === 'string') &&
        (startPositionTicks === undefined ||
            typeof startPositionTicks === 'number')
    );
}

/**
 * Extract an E2eTransferSnapshot from a SESSION_STATE interceptor result.
 * @param result - Value returned by the SESSION_STATE interceptor.
 * @returns Extracted transfer snapshot, or null when absent.
 */
function extractTransferSnapshot(result: unknown): E2eTransferSnapshot | null {
    if (result instanceof StoreSessionResponseData) {
        return result.sessionState.customData?.jellyfinTransfer ?? null;
    }

    if (!isStubRecord(result)) {
        return null;
    }

    const sessionState = result['sessionState'];

    if (!isStubRecord(sessionState)) {
        return null;
    }

    const customData = sessionState['customData'];

    if (!isStubRecord(customData)) {
        return null;
    }

    const transfer = customData['jellyfinTransfer'];

    return isTransferSnapshot(transfer) ? transfer : null;
}

/**
 * Clone a Shaka streaming config snapshot when present.
 * @param streaming - Optional Shaka streaming config object.
 * @returns Cloned streaming config, or null when unset.
 */
function toShakaStreamingConfig(
    streaming: StubShakaStreaming | undefined
): E2eShakaStreamingConfig | null {
    if (streaming === undefined) {
        return null;
    }

    return {
        ...(streaming.bufferBehind !== undefined
            ? { bufferBehind: streaming.bufferBehind }
            : {}),
        ...(streaming.bufferingGoal !== undefined
            ? { bufferingGoal: streaming.bufferingGoal }
            : {}),
        ...(streaming.rebufferingGoal !== undefined
            ? { rebufferingGoal: streaming.rebufferingGoal }
            : {})
    };
}

/**
 * Install the typed CAF v3 browser runtime stub and window.__testCast E2E bridge.
 */
function installCafBrowserStub(): void {
    const applicationStates: string[] = [];
    const playerListeners = new Map<string, Set<StubPlayerListener>>();
    const systemListeners = new Map<string, Set<StubSystemListener>>();
    const customListeners = new Map<string, Set<StubCustomListener>>();
    const interceptors = new Map<string, StubInterceptor>();
    const sentMessages: StubSentMessage[] = [];
    const loadCalls: E2eLoadCall[] = [];
    const seekCalls: number[] = [];
    const insertedQueueBatches: E2eInsertedQueueBatch[] = [];
    const removedQueueIdBatches: (readonly number[])[] = [];
    const assignedButtons = new Map<string, string>();
    const textTrackStyles: unknown[] = [];
    let queueItems: E2eQueueItem[] = [];
    let currentQueueItemId: number | null = null;
    let nextQueueItemId = 1;
    let currentPlaybackRate = 1;
    let currentTimeSec = 0;
    let lastResolvedPlaybackConfig: StubPlaybackConfig | null = null;
    let mediaInfo: E2eMediaInformation | null = null;
    let mediaPlaybackInfoHandler: StubMediaPlaybackInfoHandler | null = null;
    let playerState = 'IDLE';
    let loadedAudioTracks: E2eTrackInfo[] = [];
    let loadedTracks: E2eTrackInfo[] = [];
    let activeAudioTrackId: number | null = null;
    let activeTrackIds: number[] = [];
    let holdIdleOnLoad = false;
    let holdPlaying = false;
    let startOptions: StubStartOptions | null = null;

    const emitPlayer = (
        type: string,
        payload: Omit<StubPlayerEvent, 'type'> = {}
    ): void => {
        const event: StubPlayerEvent = { ...payload, type };

        for (const fn of [...(playerListeners.get(type) ?? [])]) {
            fn(event);
        }
    };

    const audioTracksManager: StubAudioTracksManager = {
        getActiveId: (): number | null => activeAudioTrackId,
        getTrackById: (id: number): E2eTrackInfo | null =>
            loadedAudioTracks.find((t) => t.trackId === id) ?? null,
        getTracks: (): E2eTrackInfo[] => [...loadedAudioTracks],
        getTracksByLanguage: (lang: string): E2eTrackInfo[] =>
            loadedAudioTracks.filter((t) => t.language === lang),
        setActiveById: (id: number | null): void => {
            activeAudioTrackId = id;
        },
        setActiveByLanguage: (lang: string): void => {
            const match = loadedAudioTracks.find((t) => t.language === lang);

            if (match?.trackId !== undefined) {
                activeAudioTrackId = match.trackId;
            }
        }
    };

    const textTracksManager: StubTextTracksManager = {
        getActiveIds: (): number[] => [...activeTrackIds],
        getTrackById: (id: number): E2eTrackInfo | undefined =>
            loadedTracks.find((t) => t.trackId === id),
        getTracks: (): E2eTrackInfo[] => [...loadedTracks],
        setActiveByIds: (ids: readonly number[] | null | undefined): void => {
            activeTrackIds = ids !== undefined && ids !== null ? [...ids] : [];
        },
        setTextTrackStyle: (style: unknown): void => {
            textTrackStyles.push(style);
        }
    };

    const queueManager: StubQueueManager = {
        getCurrentItem: (): E2eQueueItem | null => {
            if (
                playerState === 'IDLE' ||
                mediaInfo === null ||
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
        getItems: (): E2eQueueItem[] => [...queueItems],
        insertItems: (
            items: (QueueItem | null | undefined)[] | undefined,
            insertBefore?: number
        ): void => {
            if (!Array.isArray(items) || items.length === 0) {
                return;
            }

            const incomingSnapshot: E2eInsertedQueueItem[] = items.map(
                (entry) => ({
                    ...(entry?.autoplay !== undefined
                        ? { autoplay: entry.autoplay }
                        : {}),
                    ...(entry?.media?.contentId !== undefined
                        ? { contentId: entry.media.contentId }
                        : {}),
                    customData: entry?.media?.customData ?? null,
                    hasOwnItemId: entry?.itemId !== undefined,
                    ...(entry?.itemId !== undefined
                        ? { itemId: entry.itemId }
                        : {})
                })
            );

            insertedQueueBatches.push({
                ...(insertBefore !== undefined ? { insertBefore } : {}),
                items: incomingSnapshot
            });

            const invalidIdx = items.findIndex(
                (entry) => entry?.itemId !== undefined
            );

            if (invalidIdx >= 0) {
                reportError(
                    new Error(
                        `INVALID_PARAMS: Item contains an itemId at index: ${invalidIdx}`
                    )
                );

                return;
            }

            const assigned: E2eQueueItem[] = items.map((entry) => {
                const assignedId = nextQueueItemId;

                nextQueueItemId += 1;

                return {
                    ...(entry?.autoplay !== undefined
                        ? { autoplay: entry.autoplay }
                        : {}),
                    itemId: assignedId,
                    media: entry?.media ?? null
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
        removeItems: (itemIds: number[] | undefined): void => {
            const ids = Array.isArray(itemIds) ? [...itemIds] : [];

            if (ids.length > 0) {
                removedQueueIdBatches.push(ids);
            }

            const toRemove = new Set(ids);

            queueItems = queueItems.filter(
                (item) =>
                    item.itemId === undefined || !toRemove.has(item.itemId)
            );

            if (
                typeof currentQueueItemId === 'number' &&
                toRemove.has(currentQueueItemId)
            ) {
                currentQueueItemId = null;
            }
        }
    };

    const syncMockVideoState = (readyState: number, paused: boolean): void => {
        const el = startOptions?.mediaElement;

        if (el === undefined || el === null) {
            return;
        }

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

    const playerManager: StubPlayerManager = {
        addEventListener: (
            type: string | string[],
            fn: StubPlayerListener
        ): void => {
            const types = Array.isArray(type) ? type : [type];

            for (const t of types) {
                let listeners = playerListeners.get(t);

                if (listeners === undefined) {
                    listeners = new Set();
                    playerListeners.set(t, listeners);
                }

                listeners.add(fn);
            }
        },
        getAudioTracksManager: (): StubAudioTracksManager => audioTracksManager,
        getCurrentTimeSec: (): number => currentTimeSec,
        getMediaInformation: (): E2eMediaInformation | null => mediaInfo,
        getPlaybackRate: (): number => currentPlaybackRate,
        getPlayerState: (): string => playerState,
        getQueueManager: (): StubQueueManager => queueManager,
        getStats: (): StubPlayerStats => ({
            decodedFrames: 600,
            droppedFrames: 1,
            estimatedBandwidth: 35_000_000,
            height: 2160,
            stallsDetected: 0,
            streamBandwidth: 20_000_000,
            width: 3840
        }),
        getTextTracksManager: (): StubTextTracksManager => textTracksManager,
        load: (req: E2eLoadCall): Promise<void> => {
            const hadMedia = mediaInfo !== null && playerState !== 'IDLE';
            const prevTime = currentTimeSec;

            if (
                mediaPlaybackInfoHandler !== null &&
                startOptions?.playbackConfig !== undefined
            ) {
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
            activeTrackIds =
                req.activeTrackIds !== undefined ? [...req.activeTrackIds] : [];

            if (holdIdleOnLoad) {
                playerState = 'IDLE';
                currentQueueItemId = null;
                queueItems = [];

                return Promise.resolve();
            }

            syncMockVideoState(0, true);
            playerState = 'BUFFERING';
            currentQueueItemId = nextQueueItemId;
            nextQueueItemId += 1;
            queueItems =
                mediaInfo !== null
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

            return Promise.resolve();
        },
        pause: (): void => {
            playerState = 'PAUSED';
            emitPlayer('PAUSE', { currentMediaTime: currentTimeSec });
        },
        play: (): void => {
            const el = startOptions?.mediaElement;

            if (el !== undefined && el !== null && el.readyState < 2) {
                syncMockVideoState(4, false);
            }

            playerState = 'PLAYING';
            emitPlayer('PLAYING', { currentMediaTime: currentTimeSec });
        },
        removeEventListener: (
            type: string | string[],
            fn: StubPlayerListener
        ): void => {
            const types = Array.isArray(type) ? type : [type];

            for (const t of types) {
                playerListeners.get(t)?.delete(fn);
            }
        },
        seek: (time: number): void => {
            seekCalls.push(time);
            currentTimeSec = time;
        },
        sendLocalMediaRequest: (req: unknown): void => {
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
        setMediaPlaybackInfoHandler: (
            fn: StubMediaPlaybackInfoHandler | null
        ): void => {
            mediaPlaybackInfoHandler = fn;
        },
        setMessageInterceptor: (
            type: string,
            fn: StubInterceptor | null
        ): void => {
            if (fn === null) {
                interceptors.delete(type);
            } else {
                interceptors.set(type, fn);
            }
        },
        stop: (): void => {
            const stoppedAt = currentTimeSec;

            syncMockVideoState(0, true);
            playerState = 'IDLE';
            currentQueueItemId = null;
            emitPlayer('MEDIA_FINISHED', {
                currentMediaTime: stoppedAt,
                endedReason: 'STOPPED'
            });
        }
    };

    const context: StubCastContext = {
        addCustomMessageListener: (
            ns: string,
            fn: StubCustomListener
        ): void => {
            let listeners = customListeners.get(ns);

            if (listeners === undefined) {
                listeners = new Set();
                customListeners.set(ns, listeners);
            }

            listeners.add(fn);
        },
        addEventListener: (
            type: string | string[],
            fn: StubSystemListener
        ): void => {
            const types = Array.isArray(type) ? type : [type];

            for (const t of types) {
                let listeners = systemListeners.get(t);

                if (listeners === undefined) {
                    listeners = new Set();
                    systemListeners.set(t, listeners);
                }

                listeners.add(fn);
            }
        },
        canDisplayType: (
            mime: string,
            codec?: string,
            width?: number,
            height?: number,
            framerate?: number
        ): boolean => {
            if (typeof window.__canDisplayTypeOverride === 'function') {
                return window.__canDisplayTypeOverride(
                    mime,
                    codec,
                    width,
                    height,
                    framerate
                );
            }

            return (
                (mime === 'video/mp4' &&
                    (codec === undefined ||
                        codec.length === 0 ||
                        codec.startsWith('avc1') ||
                        (window.__enableHevcCapability === true &&
                            codec.startsWith('hev1')))) ||
                (mime === 'audio/mp4' && (codec === 'ec-3' || codec === 'ac-3'))
            );
        },
        getDeviceCapabilities: (): Readonly<Record<string, boolean>> => ({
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
        getPlayerManager: (): StubPlayerManager => playerManager,
        getSenders: (): readonly StubSenderInfo[] => [
            { id: 'phone-sender', userAgent: 'JellyfinAndroid' }
        ],
        getSystemVolume: (): StubSystemVolume | null =>
            window.__systemVolumeOverride !== undefined
                ? window.__systemVolumeOverride
                : { level: 1, muted: false },
        removeCustomMessageListener: (
            ns: string,
            fn: StubCustomListener
        ): void => {
            customListeners.get(ns)?.delete(fn);
        },
        removeEventListener: (
            type: string | string[],
            fn: StubSystemListener
        ): void => {
            const types = Array.isArray(type) ? type : [type];

            for (const t of types) {
                systemListeners.get(t)?.delete(fn);
            }
        },
        sendCustomMessage: (
            namespace: string,
            senderId: string,
            message: unknown
        ): void => {
            sentMessages.push({ message, namespace, senderId });
        },
        setApplicationState: (status: unknown): void => {
            applicationStates.push(String(status));
        },
        start: (options?: StubStartOptions | null): StubCastContext => {
            startOptions = options ?? null;

            if (window.__holdCafReady !== true) {
                for (const fn of [...(systemListeners.get('ready') ?? [])]) {
                    fn({ type: 'ready' });
                }
            }

            return context;
        }
    };

    const controls: StubControls = {
        assignButton: (slot: string, button: string): void => {
            assignedButtons.set(slot, button);
        },
        clearDefaultSlotAssignments: (): void => {
            assignedButtons.clear();
        }
    };

    window.cast = {
        framework: {
            CastReceiverContext: {
                getInstance: (): StubCastContext => context
            },
            CastReceiverOptions: SimpleBox,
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
            PlaybackConfig: SimpleBox,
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
                    SLEEP_TIMER_OVERLAY_SUPPORTED:
                        'sleep_timer_overlay_supported',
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
                Controls: { getInstance: (): StubControls => controls },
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
        emitBuffering: (): void => {
            playerState = 'BUFFERING';
            emitPlayer('BUFFERING', { isBuffering: true });
        },
        emitBufferingEnded: (): void => {
            emitPlayer('BUFFERING', { isBuffering: false });
        },
        emitBufferingWhilePaused: (): void => {
            emitPlayer('BUFFERING', { isBuffering: true });
        },
        emitError: (detailedErrorCode: string): void => {
            emitPlayer('ERROR', {
                currentMediaTime: currentTimeSec,
                detailedErrorCode,
                severity: 2
            });
        },
        emitMediaFinished: (endedReason: string): void => {
            syncMockVideoState(0, true);
            playerState = 'IDLE';
            emitPlayer('MEDIA_FINISHED', {
                currentMediaTime: currentTimeSec,
                endedReason
            });
        },
        emitPause: (): void => {
            playerState = 'PAUSED';
            emitPlayer('PAUSE', { currentMediaTime: currentTimeSec });
        },
        emitPlaying: (): void => {
            const el = startOptions?.mediaElement;

            if (el !== undefined && el !== null && el.readyState < 2) {
                syncMockVideoState(4, false);
            }

            playerState = 'PLAYING';
            emitPlayer('PLAYING', { currentMediaTime: currentTimeSec });
        },
        emitShutdown: (): void => {
            for (const fn of [...(systemListeners.get('shutdown') ?? [])]) {
                fn({ type: 'shutdown' });
            }
        },
        emitTimeUpdate: (sec: number): void => {
            currentTimeSec = sec;
            emitPlayer('TIME_UPDATE', { currentMediaTime: currentTimeSec });
        },
        getActiveTrackIds: (): number[] => [...activeTrackIds],
        getApplicationStates: (): string[] => [...applicationStates],
        getInsertedQueueBatches: (): E2eInsertedQueueBatch[] => [
            ...insertedQueueBatches
        ],
        getLastResolvedShakaStreaming: (): E2eShakaStreamingConfig | null =>
            toShakaStreamingConfig(
                lastResolvedPlaybackConfig?.shakaConfig?.streaming
            ),
        getLoadCalls: (): E2eLoadCall[] => loadCalls,
        getPlaybackRate: (): number => currentPlaybackRate,
        getPlayerState: (): string => playerState,
        getQueueItems: (): E2eQueueItem[] => [...queueItems],
        getRemovedQueueIdBatches: (): (readonly number[])[] =>
            removedQueueIdBatches.map((batch) => [...batch]),
        getSeekCalls: (): number[] => [...seekCalls],
        getStartOptionsInfo: (): E2eStartOptionsInfo => ({
            isVideoElement:
                startOptions?.mediaElement instanceof HTMLVideoElement,
            mediaElementId: startOptions?.mediaElement?.id ?? null,
            shakaStreaming: toShakaStreamingConfig(
                startOptions?.playbackConfig?.shakaConfig?.streaming
            ),
            skipMplLoad: startOptions?.skipMplLoad ?? null,
            useShakaForHls: startOptions?.useShakaForHls ?? null
        }),
        invokeLoadInterceptor: (request: unknown): unknown => {
            const interceptor = interceptors.get('LOAD');

            return interceptor !== undefined ? interceptor(request) : request;
        },
        invokeResumeSession: (state: unknown): unknown => {
            const interceptor = interceptors.get('RESUME_SESSION');
            const sessionState =
                isStubRecord(state) && 'customData' in state
                    ? state
                    : { customData: { jellyfinTransfer: state } };
            const request = { sessionState };

            return interceptor !== undefined ? interceptor(request) : request;
        },
        invokeStoreSession: (): E2eTransferSnapshot | null => {
            const interceptor = interceptors.get('SESSION_STATE');
            const response = new StoreSessionResponseData({ customData: {} });
            const result =
                interceptor !== undefined ? interceptor(response) : response;

            return extractTransferSnapshot(result);
        },
        probeManifestAuth: (url: string): string | null => {
            const req: StubNetworkRequest = { headers: {}, url };

            startOptions?.playbackConfig?.manifestRequestHandler?.(req);

            return req.headers['Authorization'] ?? null;
        },
        releaseReady: (): void => {
            for (const fn of [...(systemListeners.get('ready') ?? [])]) {
                fn({ type: 'ready' });
            }
        },
        sendLegacy: (payload: Record<string, unknown>): void => {
            const listeners = [
                ...(customListeners.get('urn:x-cast:com.connectsdk') ?? [])
            ];

            for (const fn of listeners) {
                fn({
                    data: payload,
                    senderId: 'phone-sender',
                    type: 'message'
                });
            }
        },
        sendTinkerNorth: (payload: Record<string, unknown>): void => {
            const listeners = [
                ...(customListeners.get(
                    'urn:x-cast:com.tinkernorth.jellyfin'
                ) ?? [])
            ];

            for (const fn of listeners) {
                fn({
                    data: payload,
                    senderId: 'phone-sender',
                    type: 'message'
                });
            }
        },
        setHoldIdleOnLoad: (hold: boolean): void => {
            holdIdleOnLoad = hold;
        },
        setHoldPlaying: (hold: boolean): void => {
            holdPlaying = hold;
        }
    };
}

installCafBrowserStub();
