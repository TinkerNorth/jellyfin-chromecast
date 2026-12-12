export interface SentCustomMessage {
    readonly message: unknown;
    readonly namespace: string;
    readonly senderId: string | undefined;
}

export interface ControlSlotAssignment {
    readonly button: string;
    readonly slot: string;
}

export interface ReceiverDomFixture {
    readonly detailContent: HTMLElement;
    readonly detailImage: HTMLElement;
    readonly detailLogo: HTMLElement;
    readonly videoPlayer: HTMLElement;
    readonly waitingBackdrop: HTMLElement;
    readonly waitingContainer: HTMLElement;
    readonly waitingDescription: HTMLElement;
}

type Listener = (event: unknown) => void;
type MessageInterceptor = (request: unknown) => unknown;

/**
 * In-memory fake implementation of CAF TextTracksManager.
 */
export class FakeTextTracksManager {
    private activeIds: number[] = [];
    private style: framework.messages.TextTrackStyle | undefined;
    private tracks: framework.messages.Track[] = [];

    /**
     * Replace loaded text tracks.
     * @param tracks - Tracks to expose.
     */
    setTracks(tracks: readonly framework.messages.Track[]): void {
        this.tracks = [...tracks];
        this.activeIds = [];
    }

    /**
     * Add text tracks to the loaded list.
     * @param tracks - Tracks to append.
     */
    addTracks(tracks: framework.messages.Track[]): void {
        this.tracks = [...this.tracks, ...tracks];
    }

    /**
     * Return all loaded text tracks.
     * @returns Loaded tracks.
     */
    getTracks(): framework.messages.Track[] {
        return [...this.tracks];
    }

    /**
     * Find a text track by its trackId.
     * @param id - Track identifier.
     * @returns Matching track or undefined.
     */
    getTrackById(id: number): framework.messages.Track | undefined {
        return this.tracks.find((track) => track.trackId === id);
    }

    /**
     * Activate text tracks by trackId list.
     * @param ids - Active track ids, or null to disable all.
     */
    setActiveByIds(ids: number[] | null): void {
        this.activeIds = ids ? [...ids] : [];
    }

    /**
     * Return active text track ids.
     * @returns Active track ids.
     */
    getActiveIds(): number[] {
        return [...this.activeIds];
    }

    /**
     * Return active text tracks.
     * @returns Active tracks.
     */
    getActiveTracks(): framework.messages.Track[] {
        return this.tracks.filter((track) =>
            this.activeIds.includes(track.trackId)
        );
    }

    /**
     * Store the active text track style.
     * @param style - Style configuration.
     */
    setTextTrackStyle(style: framework.messages.TextTrackStyle): void {
        this.style = style;
    }

    /**
     * Return the stored text track style.
     * @returns Active style configuration.
     */
    getTextTracksStyle(): framework.messages.TextTrackStyle | undefined {
        return this.style;
    }
}

/**
 * In-memory fake implementation of CAF QueueManager.
 */
export class FakeQueueManager {
    private currentIndex = -1;
    private items: framework.messages.QueueItem[] = [];

    /**
     * Replace queue items and active index.
     * @param items - Queue items.
     * @param startIndex - Initial active index.
     */
    setItems(
        items: readonly framework.messages.QueueItem[],
        startIndex = 0
    ): void {
        this.items = [...items];
        this.currentIndex = items.length > 0 ? startIndex : -1;
    }

    /**
     * Return queue items.
     * @returns Queue item copy.
     */
    getItems(): framework.messages.QueueItem[] {
        return [...this.items];
    }

    /**
     * Return current queue item.
     * @returns Active queue item or null.
     */
    getCurrentItem(): framework.messages.QueueItem | null {
        if (this.currentIndex < 0 || this.currentIndex >= this.items.length) {
            return null;
        }

        return this.items[this.currentIndex];
    }

    /**
     * Return current queue item index.
     * @returns Zero-based index or -1.
     */
    getCurrentItemIndex(): number {
        return this.currentIndex;
    }

    /**
     * Set active queue index.
     * @param index - New active index.
     */
    setCurrentItemIndex(index: number): void {
        this.currentIndex = index;
    }

    /**
     * Insert items into the queue.
     * @param items - Items to insert.
     * @param insertBefore - Optional itemId before which to insert.
     */
    insertItems(
        items: framework.messages.QueueItem[],
        insertBefore?: number
    ): void {
        if (insertBefore === undefined) {
            this.items = [...this.items, ...items];

            return;
        }

        const idx = this.items.findIndex(
            (item) => item.itemId === insertBefore
        );

        if (idx === -1) {
            this.items = [...this.items, ...items];

            return;
        }

        this.items = [
            ...this.items.slice(0, idx),
            ...items,
            ...this.items.slice(idx)
        ];
    }

    /**
     * Remove items from the queue by itemId.
     * @param itemIds - Item identifiers to remove.
     */
    removeItems(itemIds: number[]): void {
        const removeSet = new Set(itemIds);

        this.items = this.items.filter(
            (item) => item.itemId === undefined || !removeSet.has(item.itemId)
        );
    }

    /**
     * Update matching items in the queue.
     * @param items - Updated items.
     */
    updateItems(items: framework.messages.QueueItem[]): void {
        const updates = new Map(items.map((item) => [item.itemId, item]));

        this.items = this.items.map((item) => updates.get(item.itemId) ?? item);
    }
}

/**
 * In-memory fake implementation of CAF PlayerManager with manual event control.
 */
export class FakePlayerManager {
    readonly interceptors = new Map<string, MessageInterceptor>();
    readonly loadCalls: framework.messages.LoadRequestData[] = [];
    readonly pauseCalls: number[] = [];
    readonly playCalls: number[] = [];
    readonly queueManager = new FakeQueueManager();
    readonly seekCalls: number[] = [];
    readonly stopCalls: number[] = [];
    readonly textTracksManager = new FakeTextTracksManager();

    autoEmitOnLoad = false;
    autoEmitOnStop = false;

    private currentTimeSec = 0;
    private durationSec = Number.NaN;
    private readonly listeners = new Map<string, Set<Listener>>();
    private mediaInformation: framework.messages.MediaInformation | null = null;
    private playerState: framework.messages.PlayerState =
        'IDLE' as framework.messages.PlayerState;
    private supportedCommands = 0;

    /**
     * Register a listener for one or more CAF player event types.
     * @param eventType - Event type or array of types.
     * @param listener - Callback function.
     */
    addEventListener(eventType: string | string[], listener: Listener): void {
        const types = Array.isArray(eventType) ? eventType : [eventType];

        for (const type of types) {
            let bucket = this.listeners.get(type);

            if (!bucket) {
                bucket = new Set();
                this.listeners.set(type, bucket);
            }

            bucket.add(listener);
        }
    }

    /**
     * Unregister a listener for one or more CAF player event types.
     * @param eventType - Event type or array of types.
     * @param listener - Callback function.
     */
    removeEventListener(
        eventType: string | string[],
        listener: Listener
    ): void {
        const types = Array.isArray(eventType) ? eventType : [eventType];

        for (const type of types) {
            this.listeners.get(type)?.delete(listener);
        }
    }

    /**
     * Return total active listener count across all event types.
     * @param eventType - Optional specific event type.
     * @returns Listener count.
     */
    listenerCount(eventType?: string): number {
        if (eventType !== undefined) {
            return this.listeners.get(eventType)?.size ?? 0;
        }

        let total = 0;

        for (const bucket of this.listeners.values()) {
            total += bucket.size;
        }

        return total;
    }

    /**
     * Dispatch a CAF player event to registered listeners.
     * @param eventType - Event type key.
     * @param event - Event payload object.
     * @returns Promise resolving after all async listeners settle.
     */
    async emit(
        eventType: string,
        event: Record<string, unknown> = {}
    ): Promise<void> {
        const payload = { type: eventType, ...event };
        const handlers = [...(this.listeners.get(eventType) ?? [])];

        await Promise.all(
            handlers.map((handler) => Promise.resolve(handler(payload)))
        );
    }

    /**
     * Register a CAF message interceptor.
     * @param type - CAF MessageType key.
     * @param interceptor - Interceptor handler or null to clear.
     */
    setMessageInterceptor(
        type: string,
        interceptor: MessageInterceptor | null
    ): void {
        if (interceptor === null) {
            this.interceptors.delete(type);
        } else {
            this.interceptors.set(type, interceptor);
        }
    }

    /**
     * Invoke a registered message interceptor directly.
     * @param type - CAF MessageType key.
     * @param requestData - Request payload.
     * @returns Resolved interceptor result.
     */
    async invokeInterceptor<TRequest, TResult = TRequest>(
        type: string,
        requestData: TRequest
    ): Promise<TResult> {
        const interceptor = this.interceptors.get(type);

        if (!interceptor) {
            return requestData as unknown as TResult;
        }

        return (await interceptor(requestData)) as TResult;
    }

    /**
     * Load a media request onto the fake player.
     * @param loadRequest - CAF LoadRequestData.
     * @returns Promise resolving when load initiates.
     */
    async load(loadRequest: framework.messages.LoadRequestData): Promise<void> {
        const hadMedia = this.mediaInformation !== null;
        const previousTime = this.currentTimeSec;

        this.loadCalls.push(loadRequest);

        if (this.autoEmitOnLoad && hadMedia) {
            await this.emit('MEDIA_FINISHED', {
                currentMediaTime: previousTime,
                endedReason: 'INTERRUPTED'
            });
        }

        this.mediaInformation = loadRequest.media ?? null;
        this.currentTimeSec = loadRequest.currentTime ?? 0;
        this.durationSec = loadRequest.media?.duration ?? Number.NaN;
        this.textTracksManager.setTracks(loadRequest.media?.tracks ?? []);
        this.playerState = 'BUFFERING' as framework.messages.PlayerState;

        if (this.autoEmitOnLoad) {
            await this.emit('PLAYER_LOAD_COMPLETE', {
                media: this.mediaInformation
            });

            if (loadRequest.autoplay !== false) {
                this.playerState = 'PLAYING' as framework.messages.PlayerState;
                await this.emit('PLAY', {
                    currentMediaTime: this.currentTimeSec
                });
                await this.emit('PLAYING', {
                    currentMediaTime: this.currentTimeSec
                });
            }
        }
    }

    /**
     * Transition player to PLAYING state.
     */
    play(): void {
        this.playCalls.push(this.currentTimeSec);
        this.playerState = 'PLAYING' as framework.messages.PlayerState;
    }

    /**
     * Transition player to PAUSED state.
     */
    pause(): void {
        this.pauseCalls.push(this.currentTimeSec);
        this.playerState = 'PAUSED' as framework.messages.PlayerState;
    }

    /**
     * Transition player to IDLE state and optionally emit STOPPED.
     */
    stop(): void {
        const stopTime = this.currentTimeSec;

        this.stopCalls.push(stopTime);
        this.playerState = 'IDLE' as framework.messages.PlayerState;

        if (this.autoEmitOnStop) {
            void this.emit('MEDIA_FINISHED', {
                currentMediaTime: stopTime,
                endedReason: 'STOPPED'
            });
        }
    }

    /**
     * Seek to a new time in seconds.
     * @param timeSec - Target time in seconds.
     */
    seek(timeSec: number): void {
        this.seekCalls.push(timeSec);
        this.currentTimeSec = timeSec;
    }

    /**
     * Update simulated playback time in seconds.
     * @param timeSec - Media position in seconds.
     */
    setCurrentTimeSec(timeSec: number): void {
        this.currentTimeSec = timeSec;
    }

    /**
     * Return simulated playback time in seconds.
     * @returns Current time in seconds.
     */
    getCurrentTimeSec(): number {
        return this.currentTimeSec;
    }

    /**
     * Return simulated duration in seconds.
     * @returns Duration in seconds.
     */
    getDurationSec(): number {
        return this.durationSec;
    }

    /**
     * Return current CAF PlayerState.
     * @returns Current PlayerState.
     */
    getPlayerState(): framework.messages.PlayerState {
        return this.playerState;
    }

    /**
     * Override simulated CAF PlayerState.
     * @param state - Target PlayerState.
     */
    setPlayerState(state: framework.messages.PlayerState): void {
        this.playerState = state;
    }

    /**
     * Return active MediaInformation.
     * @returns Active MediaInformation or null.
     */
    getMediaInformation(): framework.messages.MediaInformation | null {
        return this.mediaInformation;
    }

    /**
     * Set active MediaInformation.
     * @param mediaInfo - New MediaInformation.
     */
    setMediaInformation(
        mediaInfo: framework.messages.MediaInformation | null
    ): void {
        this.mediaInformation = mediaInfo;

        if (mediaInfo?.tracks) {
            this.textTracksManager.setTracks(mediaInfo.tracks);
        }
    }

    /**
     * Return the fake TextTracksManager.
     * @returns TextTracksManager instance.
     */
    getTextTracksManager(): FakeTextTracksManager {
        return this.textTracksManager;
    }

    /**
     * Return the fake QueueManager.
     * @returns QueueManager instance.
     */
    getQueueManager(): FakeQueueManager {
        return this.queueManager;
    }

    /**
     * Store supported media command bitmask.
     * @param commands - Command bitmask.
     */
    setSupportedMediaCommands(commands: number): void {
        this.supportedCommands = commands;
    }

    /**
     * Return supported media command bitmask.
     * @returns Command bitmask.
     */
    getSupportedMediaCommands(): number {
        return this.supportedCommands;
    }

    /**
     * No-op broadcastStatus stub.
     */
    broadcastStatus(): void {
        return;
    }
}

/**
 * In-memory fake implementation of CAF ui.Controls.
 */
export class FakeControls {
    cleared = false;
    readonly assignments: ControlSlotAssignment[] = [];

    /**
     * Clear assigned control slots.
     */
    clearDefaultSlotAssignments(): void {
        this.cleared = true;
        this.assignments.length = 0;
    }

    /**
     * Record a control button assignment.
     * @param slot - ControlsSlot key.
     * @param button - ControlsButton key.
     */
    assignButton(slot: string, button: string): void {
        this.assignments.push({ button, slot });
    }
}

/**
 * In-memory fake implementation of CAF CastReceiverContext.
 */
export class FakeCastReceiverContext {
    readonly playerManager = new FakePlayerManager();
    readonly sentMessages: SentCustomMessage[] = [];

    loggerLevel: number | undefined;
    senders: framework.system.Sender[] = [
        { id: 'sender-1', userAgent: 'JellyfinTest' }
    ];
    startedOptions: framework.CastReceiverOptions | undefined;

    private readonly customListeners = new Map<string, Set<Listener>>();
    private deviceCapabilities: Record<string, boolean> = {
        display_supported: true,
        is_hdr_supported: false
    };
    private started = false;
    private readonly systemListeners = new Map<string, Set<Listener>>();

    /**
     * Return whether start() was invoked.
     * @returns True if started.
     */
    isStarted(): boolean {
        return this.started;
    }

    /**
     * Start the fake receiver context.
     * @param options - CastReceiverOptions passed to start().
     * @returns Self for chaining.
     */
    start(options?: framework.CastReceiverOptions): this {
        this.started = true;
        this.startedOptions = options;

        return this;
    }

    /**
     * Stop the fake receiver context.
     */
    stop(): void {
        this.started = false;
    }

    /**
     * Return the fake PlayerManager.
     * @returns PlayerManager instance.
     */
    getPlayerManager(): FakePlayerManager {
        return this.playerManager;
    }

    /**
     * Configure fake device capabilities.
     * @param capabilities - Key/value capability map.
     */
    setDeviceCapabilities(capabilities: Record<string, boolean>): void {
        this.deviceCapabilities = { ...capabilities };
    }

    /**
     * Return fake device capabilities.
     * @returns Capability map.
     */
    getDeviceCapabilities(): Record<string, boolean> {
        return { ...this.deviceCapabilities };
    }

    /**
     * Report H.264/AAC baseline media display support.
     * @param mimeType - Container MIME type.
     * @param codecs - Optional codec string.
     * @returns True if supported.
     */
    canDisplayType(mimeType: string, codecs?: string): boolean {
        if (mimeType === 'video/mp4') {
            return !codecs || codecs.startsWith('avc1');
        }

        return false;
    }

    /**
     * Return connected senders.
     * @returns Connected sender list.
     */
    getSenders(): framework.system.Sender[] {
        return [...this.senders];
    }

    /**
     * Record logger level.
     * @param level - LoggerLevel value.
     */
    setLoggerLevel(level: number): void {
        this.loggerLevel = level;
    }

    /**
     * Register a custom namespace listener.
     * @param namespace - Cast custom namespace.
     * @param listener - Callback handler.
     */
    addCustomMessageListener(namespace: string, listener: Listener): void {
        let bucket = this.customListeners.get(namespace);

        if (!bucket) {
            bucket = new Set();
            this.customListeners.set(namespace, bucket);
        }

        bucket.add(listener);
    }

    /**
     * Remove a custom namespace listener.
     * @param namespace - Cast custom namespace.
     * @param listener - Callback handler.
     */
    removeCustomMessageListener(namespace: string, listener: Listener): void {
        this.customListeners.get(namespace)?.delete(listener);
    }

    /**
     * Return custom listener count for a namespace.
     * @param namespace - Cast custom namespace.
     * @returns Listener count.
     */
    customListenerCount(namespace: string): number {
        return this.customListeners.get(namespace)?.size ?? 0;
    }

    /**
     * Simulate receiving a custom message from a sender.
     * @param namespace - Cast custom namespace.
     * @param senderId - Sender identifier.
     * @param data - Message object or JSON string.
     */
    receiveCustomMessage(
        namespace: string,
        senderId: string,
        data: unknown
    ): void {
        const handlers = [...(this.customListeners.get(namespace) ?? [])];

        for (const handler of handlers) {
            handler({ data, senderId, type: 'message' });
        }
    }

    /**
     * Record an outgoing custom message.
     * @param namespace - Cast custom namespace.
     * @param senderId - Target sender or undefined for broadcast.
     * @param message - Outgoing payload.
     */
    sendCustomMessage(
        namespace: string,
        senderId: string | undefined,
        message: unknown
    ): void {
        this.sentMessages.push(Object.freeze({ message, namespace, senderId }));
    }

    /**
     * Register a CAF system event listener.
     * @param type - System EventType or array of types.
     * @param listener - Callback handler.
     */
    addEventListener(type: string | string[], listener: Listener): void {
        const types = Array.isArray(type) ? type : [type];

        for (const eventType of types) {
            let bucket = this.systemListeners.get(eventType);

            if (!bucket) {
                bucket = new Set();
                this.systemListeners.set(eventType, bucket);
            }

            bucket.add(listener);
        }
    }

    /**
     * Unregister a CAF system event listener.
     * @param type - System EventType.
     * @param listener - Callback handler.
     */
    removeEventListener(type: string, listener: Listener): void {
        this.systemListeners.get(type)?.delete(listener);
    }

    /**
     * Return registered system listener count.
     * @param type - Optional specific system event type.
     * @returns Listener count.
     */
    systemListenerCount(type?: string): number {
        if (type !== undefined) {
            return this.systemListeners.get(type)?.size ?? 0;
        }

        let total = 0;

        for (const bucket of this.systemListeners.values()) {
            total += bucket.size;
        }

        return total;
    }

    /**
     * Dispatch a CAF system event.
     * @param type - System EventType key.
     * @param event - Event payload.
     */
    emitSystemEvent(type: string, event: Record<string, unknown> = {}): void {
        const payload = { type, ...event };
        const handlers = [...(this.systemListeners.get(type) ?? [])];

        for (const handler of handlers) {
            handler(payload);
        }
    }
}

export interface CastTestHarness {
    readonly context: FakeCastReceiverContext;
    readonly controls: FakeControls;
    readonly playerManager: FakePlayerManager;
}

/**
 * Install a complete global CAF v3 mock onto globalThis.cast.
 * @returns Strongly typed references to fake context, player, and controls.
 */
export function installCastTestHarness(): CastTestHarness {
    const context = new FakeCastReceiverContext();
    const controls = new FakeControls();

    class FakeMediaInformation {
        contentId = '';
        contentType = '';
        contentUrl?: string;
        customData?: Record<string, unknown>;
        duration?: number;
        hlsSegmentFormat?: string;
        hlsVideoSegmentFormat?: string;
        metadata?: unknown;
        streamType?: string;
        tracks?: framework.messages.Track[];
    }

    class FakeLoadRequestData {
        activeTrackIds?: number[];
        autoplay?: boolean;
        currentTime?: number;
        customData?: Record<string, unknown>;
        media?: framework.messages.MediaInformation;
        queueData?: framework.messages.QueueData;
    }

    class FakeQueueItem {
        activeTrackIds?: number[];
        autoplay?: boolean;
        customData?: Record<string, unknown>;
        itemId?: number;
        media?: framework.messages.MediaInformation;
        startTime?: number;

        constructor(itemId?: number) {
            this.itemId = itemId;
        }
    }

    class FakeQueueData {
        items?: framework.messages.QueueItem[];
        repeatMode?: string;
        startIndex?: number;
        startTime?: number;
    }

    class FakeTrack {
        language?: string;
        name?: string;
        subtype?: string;
        trackContentId?: string;
        trackContentType?: string;
        trackId: number;
        type: string;

        constructor(trackId: number, type: string) {
            this.trackId = trackId;
            this.type = type;
        }
    }

    class FakeTextTrackStyle {
        backgroundColor?: string;
        edgeColor?: string;
        edgeType?: string;
        fontFamily?: string;
        fontScale?: number;
        foregroundColor?: string;
    }

    class FakeImage {
        url: string;

        constructor(url: string) {
            this.url = url;
        }
    }

    class FakeMetadata {
        images?: FakeImage[];
        title?: string;
    }

    class FakeCastReceiverOptions {
        disableIdleTimeout?: boolean;
        playbackConfig?: unknown;
        queue?: unknown;
        shakaVariant?: string;
        supportedCommands?: number;
        useShakaForHls?: boolean;
    }

    class FakePlaybackConfig {
        autoResumeDuration?: number;
    }

    class FakeQueueBase {
        initialize(
            requestData: framework.messages.LoadRequestData
        ): framework.messages.QueueData | null {
            return requestData.queueData ?? null;
        }
    }

    class FakeErrorData {
        detailedErrorCode?: number;
        reason?: string;
        type: string;

        constructor(type: string) {
            this.type = type;
        }
    }

    const mockCast = {
        framework: {
            CastReceiverContext: {
                getInstance: (): FakeCastReceiverContext => context
            },
            CastReceiverOptions: FakeCastReceiverOptions,
            events: {
                category: {
                    CORE: ['PLAY', 'PAUSE', 'PLAYING', 'ENDED']
                },
                DetailedErrorCode: {
                    GENERIC: 999,
                    HLS_MANIFEST_PLAYLIST: 412,
                    LOAD_FAILED: 905,
                    MEDIA_DECODE: 102,
                    MEDIA_NETWORK: 103,
                    MEDIA_SRC_NOT_SUPPORTED: 104,
                    MEDIA_UNKNOWN: 100,
                    SOURCE_BUFFER_FAILURE: 110
                },
                ErrorSeverity: {
                    CRITICAL: 2,
                    RECOVERABLE: 1
                },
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
                }
            },
            LoggerLevel: {
                DEBUG: 0,
                ERROR: 1000,
                INFO: 800,
                NONE: 1500,
                VERBOSE: 500,
                WARNING: 900
            },
            messages: {
                Command: {
                    ALL_BASIC_MEDIA: 12303,
                    EDIT_TRACKS: 4096,
                    PAUSE: 1,
                    QUEUE_NEXT: 64,
                    QUEUE_PREV: 128,
                    SEEK: 2
                },
                ErrorData: FakeErrorData,
                ErrorReason: {
                    APP_ERROR: 'APP_ERROR',
                    GENERIC_LOAD_ERROR: 'GENERIC_LOAD_ERROR',
                    INVALID_COMMAND: 'INVALID_COMMAND',
                    INVALID_PARAMS: 'INVALID_PARAMS'
                },
                ErrorType: {
                    INVALID_REQUEST: 'INVALID_REQUEST',
                    LOAD_CANCELLED: 'LOAD_CANCELLED',
                    LOAD_FAILED: 'LOAD_FAILED'
                },
                GenericMediaMetadata: FakeMetadata,
                HlsSegmentFormat: {
                    FMP4: 'FMP4',
                    TS: 'TS'
                },
                HlsVideoSegmentFormat: {
                    FMP4: 'FMP4',
                    MPEG2_TS: 'MPEG2_TS'
                },
                Image: FakeImage,
                LoadRequestData: FakeLoadRequestData,
                MediaInformation: FakeMediaInformation,
                MessageType: {
                    EDIT_TRACKS_INFO: 'EDIT_TRACKS_INFO',
                    LOAD: 'LOAD',
                    QUEUE_INSERT: 'QUEUE_INSERT',
                    QUEUE_LOAD: 'QUEUE_LOAD',
                    QUEUE_UPDATE: 'QUEUE_UPDATE',
                    SEEK: 'SEEK',
                    STOP: 'STOP'
                },
                MovieMediaMetadata: FakeMetadata,
                MusicTrackMediaMetadata: FakeMetadata,
                PhotoMediaMetadata: FakeMetadata,
                PlayerState: {
                    BUFFERING: 'BUFFERING',
                    IDLE: 'IDLE',
                    PAUSED: 'PAUSED',
                    PLAYING: 'PLAYING'
                },
                QueueData: FakeQueueData,
                QueueItem: FakeQueueItem,
                RepeatMode: {
                    ALL: 'REPEAT_ALL',
                    OFF: 'REPEAT_OFF',
                    SINGLE: 'REPEAT_SINGLE'
                },
                StreamType: {
                    BUFFERED: 'BUFFERED',
                    LIVE: 'LIVE'
                },
                TextTrackEdgeType: {
                    DROP_SHADOW: 'DROP_SHADOW',
                    NONE: 'NONE',
                    OUTLINE: 'OUTLINE'
                },
                TextTrackStyle: FakeTextTrackStyle,
                TextTrackType: {
                    SUBTITLES: 'SUBTITLES'
                },
                Track: FakeTrack,
                TrackType: {
                    TEXT: 'TEXT'
                },
                TvShowMediaMetadata: FakeMetadata
            },
            PlaybackConfig: FakePlaybackConfig,
            QueueBase: FakeQueueBase,
            ShakaVariant: {
                DEBUG: 'DEBUG',
                STANDARD: 'STANDARD'
            },
            system: {
                DeviceCapabilities: {
                    DISPLAY_SUPPORTED: 'display_supported',
                    IS_HDR_SUPPORTED: 'is_hdr_supported'
                },
                EventType: {
                    READY: 'ready',
                    SENDER_CONNECTED: 'senderconnected',
                    SENDER_DISCONNECTED: 'senderdisconnected',
                    SYSTEM_VOLUME_CHANGED: 'systemvolumechanged'
                }
            },
            ui: {
                Controls: {
                    getInstance: (): FakeControls => controls
                },
                ControlsButton: {
                    CAPTIONS: 'CAPTIONS',
                    QUEUE_NEXT: 'QUEUE_NEXT',
                    QUEUE_PREV: 'QUEUE_PREV',
                    SEEK_BACKWARD_15: 'SEEK_BACKWARD_15',
                    SEEK_FORWARD_15: 'SEEK_FORWARD_15'
                },
                ControlsSlot: {
                    SLOT_PRIMARY_1: 'SLOT_PRIMARY_1',
                    SLOT_PRIMARY_2: 'SLOT_PRIMARY_2',
                    SLOT_SECONDARY_1: 'SLOT_SECONDARY_1',
                    SLOT_SECONDARY_2: 'SLOT_SECONDARY_2'
                }
            }
        }
    };

    // @ts-expect-error Installing a test CAF runtime mock on globalThis.
    globalThis.cast = mockCast;

    return Object.freeze({
        context,
        controls,
        playerManager: context.playerManager
    });
}

/**
 * Mount the receiver HTML markup from src/index.html into document.body.
 * @returns References to key receiver DOM elements.
 */
export function mountReceiverDom(): ReceiverDomFixture {
    document.body.className = '';
    document.body.style.display = '';
    document.body.innerHTML = `
        <div id="waiting-container-backdrop"></div>
        <div id="waiting-container">
            <div class="waitingContent">
                <img class="logo" src="img/logo.svg" />
                Ready to cast
            </div>
            <div id="waiting-description" class="waitingDescription"></div>
        </div>
        <cast-media-player id="video-player" crossorigin="anonymous" preload="auto"></cast-media-player>
        <div class="detailContent">
            <div class="detailImage">
                <div id="played-indicator-ok" class="playedIndicator"></div>
                <div id="played-indicator-value" class="playedIndicator d-none"></div>
                <div class="detailImageProgressContainer">
                    <progress class="itemProgressBar" max="100"></progress>
                </div>
            </div>
            <div class="detailInfo">
                <p class="displayNameContainer">
                    <span class="displayName"></span><span id="miscInfo"></span>
                </p>
                <div class="detailRating">
                    <div id="star-rating" class="starRating"></div>
                    <div id="star-rating-value" class="starRatingValue"></div>
                    <div id="critic-rating" class="rottentomatoesicon"></div>
                    <div id="critic-rating-value" class="criticRating"></div>
                </div>
                <p class="genres"></p>
                <p class="overview"></p>
            </div>
        </div>
        <div class="detailLogo"></div>
    `;

    const requireElement = (selector: string): HTMLElement => {
        const element = document.querySelector<HTMLElement>(selector);

        if (!element) {
            throw new Error(`Missing test DOM element: ${selector}`);
        }

        return element;
    };

    const videoPlayer = requireElement('#video-player');

    window.mediaElement = videoPlayer;

    return Object.freeze({
        detailContent: requireElement('.detailContent'),
        detailImage: requireElement('.detailImage'),
        detailLogo: requireElement('.detailLogo'),
        videoPlayer,
        waitingBackdrop: requireElement('#waiting-container-backdrop'),
        waitingContainer: requireElement('#waiting-container'),
        waitingDescription: requireElement('#waiting-description')
    });
}
