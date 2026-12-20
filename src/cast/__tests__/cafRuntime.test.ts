import { afterEach, describe, expect, test, vi } from 'vitest';
import type {
    MediaLoadSpec,
    MediaMetadataSpec,
    SessionTransferState
} from '../../domain/metadata';
import { DEFAULT_RECEIVER_PREFERENCES } from '../../domain/preferences';
import type { BusMessage } from '../../domain/state';
import type {
    SubtitleEdgeType,
    TextTrackStyleSpec
} from '../../domain/subtitles';
import { createCafRuntime } from '../cafRuntime';
import type {
    CastCustomMessageEvent,
    CastInterceptorHandlers,
    CastPlayerEventCallbacks,
    CastQueueSyncItem,
    CastSystemEventCallbacks
} from '../types';

type MockListener = (event: unknown) => void;
type MockInterceptorFn = (request: unknown) => unknown;
type MockPlaybackInfoHandler = (
    loadRequestData: MockLoadRequestData,
    playbackConfig: MockPlaybackConfig
) => MockPlaybackConfig;

interface MockNetworkRequest {
    headers?: Record<string, string>;
    url?: string;
}

interface MockTrackEntry {
    isInband?: boolean;
    language?: string;
    name?: string;
    subtype?: string;
    trackContentId?: string;
    trackContentType?: string;
    trackId: number;
    type: string;
}

/**
 * In-memory stand-in for cast.framework.messages.Image.
 */
class MockImage {
    public readonly url: string;

    /**
     * Construct a MockImage.
     * @param url - Image URL.
     */
    constructor(url: string) {
        this.url = url;
    }
}

/**
 * In-memory stand-in for cast.framework.messages.AudiobookChapterMediaMetadata.
 */
class MockAudiobookChapterMediaMetadata {
    public bookTitle = '';
    public chapterNumber = 0;
    public chapterTitle = '';
    public images: MockImage[] = [];
    public readonly metadataKind = 'audiobook';
    public title = '';
}

/**
 * In-memory stand-in for cast.framework.messages.MovieMediaMetadata.
 */
class MockMovieMediaMetadata {
    public images: MockImage[] = [];
    public readonly metadataKind = 'movie';
    public releaseDate = '';
    public subtitle = '';
    public title = '';
}

/**
 * In-memory stand-in for cast.framework.messages.TvShowMediaMetadata.
 */
class MockTvShowMediaMetadata {
    public episode = 0;
    public images: MockImage[] = [];
    public readonly metadataKind = 'tvShow';
    public originalAirdate = '';
    public season = 0;
    public seriesTitle = '';
    public title = '';
}

/**
 * In-memory stand-in for cast.framework.messages.MusicTrackMediaMetadata.
 */
class MockMusicTrackMediaMetadata {
    public albumArtist = '';
    public albumName = '';
    public artist = '';
    public images: MockImage[] = [];
    public readonly metadataKind = 'music';
    public releaseDate = '';
    public title = '';
}

/**
 * In-memory stand-in for cast.framework.messages.PhotoMediaMetadata.
 */
class MockPhotoMediaMetadata {
    public images: MockImage[] = [];
    public readonly metadataKind = 'photo';
    public title = '';
}

/**
 * In-memory stand-in for cast.framework.messages.GenericMediaMetadata.
 */
class MockGenericMediaMetadata {
    public images: MockImage[] = [];
    public readonly metadataKind = 'generic';
    public releaseDate = '';
    public title = '';
}

/**
 * In-memory stand-in for cast.framework.messages.TextTrackStyle.
 */
class MockTextTrackStyle {
    public backgroundColor = '';
    public edgeColor = '';
    public edgeType = '';
    public fontFamily = '';
    public fontScale = 1;
    public foregroundColor = '';
    public windowColor = '';
    public windowType = '';
}

/**
 * In-memory stand-in for cast.framework.messages.Track.
 */
class MockTrack implements MockTrackEntry {
    public isInband?: boolean;
    public language?: string;
    public name?: string;
    public subtype?: string;
    public trackContentId?: string;
    public trackContentType?: string;
    public readonly trackId: number;
    public readonly type: string;

    /**
     * Construct a MockTrack.
     * @param trackId - Numeric track identifier.
     * @param type - TrackType value.
     */
    constructor(trackId: number, type: string) {
        this.trackId = trackId;
        this.type = type;
    }
}

/**
 * In-memory stand-in for cast.framework.messages.MediaInformation.
 */
class MockMediaInformation {
    public contentId = '';
    public contentType = '';
    public customData?: unknown;
    public duration?: number;
    public hlsSegmentFormat?: string;
    public hlsVideoSegmentFormat?: string;
    public metadata?:
        | MockAudiobookChapterMediaMetadata
        | MockGenericMediaMetadata
        | MockMovieMediaMetadata
        | MockMusicTrackMediaMetadata
        | MockPhotoMediaMetadata
        | MockTvShowMediaMetadata;
    public streamType = '';
    public tracks: MockTrack[] = [];
}

/**
 * In-memory stand-in for cast.framework.messages.LoadRequestData.
 */
class MockLoadRequestData {
    public activeTrackIds?: number[];
    public autoplay?: boolean;
    public currentTime?: number;
    public media?: MockMediaInformation;
    public playbackRate?: number;
}

/**
 * In-memory stand-in for cast.framework.messages.SetPlaybackRateRequestData.
 */
class MockSetPlaybackRateRequestData {
    public playbackRate?: number;
    public relativePlaybackRate?: number;
}

/**
 * In-memory stand-in for cast.framework.messages.QueueItem.
 */
class MockQueueItem {
    public itemId?: number;
    public media?: MockMediaInformation;

    /**
     * Construct a MockQueueItem.
     * @param itemId - Optional numeric queue item identifier.
     */
    constructor(itemId?: number) {
        this.itemId = itemId;
    }
}

/**
 * In-memory stand-in for cast.framework.PlaybackConfig.
 */
class MockPlaybackConfig {
    public autoPauseDuration?: number;
    public autoResumeDuration?: number;
    public captionsRequestHandler?: (requestInfo: MockNetworkRequest) => void;
    public enableSmoothLiveRefresh?: boolean;
    public initialBandwidth?: number;
    public manifestRequestHandler?: (requestInfo: MockNetworkRequest) => void;
    public segmentRequestHandler?: (requestInfo: MockNetworkRequest) => void;
    public segmentRequestRetryLimit?: number;
    public shakaConfig?: Readonly<Record<string, unknown>>;
}

/**
 * In-memory stand-in for cast.framework.CastReceiverOptions.
 */
class MockCastReceiverOptions {
    public disableIdleTimeout?: boolean;
    public mediaElement?: unknown;
    public playbackConfig?: MockPlaybackConfig;
    public skipMplLoad?: boolean;
    public supportedCommands?: number;
    public useShakaForHls?: boolean;
}

interface InsertedQueueBatch {
    readonly insertBefore?: number;
    readonly items: MockQueueItem[];
}

interface MockCafHarness {
    readonly assignedButtons: {
        readonly button: string;
        readonly slot: string;
    }[];
    readonly castGlobal: unknown;
    readonly clearedDefaultSlots: () => boolean;
    readonly customListeners: Map<string, Set<MockListener>>;
    readonly dispatchCustomMessage: (
        namespace: string,
        event: { readonly data: unknown; readonly senderId?: string }
    ) => void;
    readonly dispatchPlayerEvent: (type: string, event?: unknown) => void;
    readonly dispatchSystemEvent: (type: string, event?: unknown) => void;
    readonly getActiveAudioIdCalls: () => number[];
    readonly getActiveAudioLanguageCalls: () => string[];
    readonly getActiveTrackCalls: () => (number[] | null)[];
    readonly getAppliedStyles: () => MockTextTrackStyle[];
    readonly getInsertedQueueBatches: () => InsertedQueueBatch[];
    readonly getLoadedRequests: () => MockLoadRequestData[];
    readonly getLocalMediaRequests: () => unknown[];
    readonly getMediaPlaybackInfoHandler: () => MockPlaybackInfoHandler | null;
    readonly getRemovedQueueIdBatches: () => number[][];
    readonly getStartOptions: () => MockCastReceiverOptions | null;
    readonly interceptors: Map<string, MockInterceptorFn | null>;
    readonly mocks: {
        readonly canDisplayType: ReturnType<
            typeof vi.fn<
                (
                    mimeType: string,
                    codecs?: string,
                    width?: number,
                    height?: number,
                    framerate?: number
                ) => boolean
            >
        >;
        readonly load: ReturnType<
            typeof vi.fn<(request: MockLoadRequestData) => Promise<void>>
        >;
        readonly pause: ReturnType<typeof vi.fn<() => void>>;
        readonly play: ReturnType<typeof vi.fn<() => void>>;
        readonly seek: ReturnType<typeof vi.fn<(positionSec: number) => void>>;
        readonly sendCustomMessage: ReturnType<
            typeof vi.fn<
                (
                    namespace: string,
                    senderId: string | undefined,
                    message: unknown
                ) => void
            >
        >;
        readonly sendLocalMediaRequest: ReturnType<
            typeof vi.fn<(request: unknown) => void>
        >;
        readonly setApplicationState: ReturnType<
            typeof vi.fn<(statusText: string) => void>
        >;
        readonly stop: ReturnType<typeof vi.fn<() => void>>;
    };
    readonly playerListeners: Map<string, Set<MockListener>>;
    readonly setAudioManagerError: (err: Error | null) => void;
    readonly setAudioTracks: (tracks: readonly MockTrackEntry[]) => void;
    readonly setCurrentQueueItem: (
        item: { readonly itemId?: number } | null
    ) => void;
    readonly setCurrentTimeSec: (seconds: number) => void;
    readonly setDeviceCapabilities: (
        caps: Readonly<Record<string, boolean>> | null | undefined
    ) => void;
    readonly setExistingQueueItems: (
        items: readonly { readonly itemId?: number }[]
    ) => void;
    readonly setMediaInformation: (
        info: { readonly customData?: unknown } | null | undefined
    ) => void;
    readonly setPlaybackRateValue: (rate: number) => void;
    readonly setPlayerState: (state: string) => void;
    readonly setQueueManagerAvailable: (available: boolean) => void;
    readonly setSenders: (senders: readonly { readonly id: string }[]) => void;
    readonly setSendersProvider: (provider: (() => unknown) | null) => void;
    readonly setStatsProvider: (provider: () => unknown) => void;
    readonly setTextManagerError: (err: Error | null) => void;
    readonly setTracks: (tracks: readonly MockTrackEntry[]) => void;
    readonly systemListeners: Map<string, Set<MockListener>>;
}

/**
 * Create a strongly typed in-memory mock of global cast.framework and install it via vi.stubGlobal.
 * @returns MockCafHarness controlling all CAF events, interceptors, and assertions.
 */
function installMockCaf(): MockCafHarness {
    const customListeners = new Map<string, Set<MockListener>>();
    const playerListeners = new Map<string, Set<MockListener>>();
    const systemListeners = new Map<string, Set<MockListener>>();
    const interceptors = new Map<string, MockInterceptorFn | null>();
    const assignedButtons: {
        readonly button: string;
        readonly slot: string;
    }[] = [];
    const activeAudioIdCalls: number[] = [];
    const activeAudioLanguageCalls: string[] = [];
    const activeTrackCalls: (number[] | null)[] = [];
    const appliedStyles: MockTextTrackStyle[] = [];
    const insertedQueueBatches: InsertedQueueBatch[] = [];
    const loadedRequests: MockLoadRequestData[] = [];
    const localMediaRequests: unknown[] = [];
    const removedQueueIdBatches: number[][] = [];

    let audioManagerError: Error | null = null;
    let audioTracks: readonly MockTrackEntry[] = [];
    let clearedSlots = false;
    let currentQueueItem: { readonly itemId?: number } | null = null;
    let currentTimeSec = 0;
    let deviceCaps: Readonly<Record<string, boolean>> | null | undefined = {
        cast_lite_only: false,
        display_supported: true,
        dpad_input_supported: false,
        hi_res_audio_supported: false,
        is_dolby_atmos_supported: false,
        is_dv_supported: false,
        is_group: false,
        is_hdr_supported: false,
        sleep_timer_overlay_supported: false,
        touch_input_supported: false
    };
    let existingQueueItems: readonly { readonly itemId?: number }[] = [];
    let mediaInfo: { readonly customData?: unknown } | null | undefined = null;
    let playbackInfoHandler: MockPlaybackInfoHandler | null = null;
    let playbackRateValue = 1;
    let playerStateValue = 'PLAYING';
    let queueManagerAvailable = true;
    let senders: readonly { readonly id: string }[] = [];
    let sendersProvider: (() => unknown) | null = null;
    let startOptions: MockCastReceiverOptions | null = null;
    let statsProvider: () => unknown = () => ({});
    let textManagerError: Error | null = null;
    let tracks: readonly MockTrackEntry[] = [];

    const canDisplayType = vi.fn<
        (
            mimeType: string,
            codecs?: string,
            width?: number,
            height?: number,
            framerate?: number
        ) => boolean
    >(() => true);
    const load = vi.fn<(request: MockLoadRequestData) => Promise<void>>(
        (request) => {
            loadedRequests.push(request);

            return Promise.resolve();
        }
    );
    const pause = vi.fn<() => void>();
    const play = vi.fn<() => void>();
    const seek = vi.fn<(positionSec: number) => void>();
    const sendCustomMessage =
        vi.fn<
            (
                namespace: string,
                senderId: string | undefined,
                message: unknown
            ) => void
        >();
    const sendLocalMediaRequest = vi.fn<(request: unknown) => void>(
        (request) => {
            localMediaRequests.push(request);
        }
    );
    const setApplicationState = vi.fn<(statusText: string) => void>();
    const stop = vi.fn<() => void>();

    /**
     * Add a listener into a keyed listener map.
     * @param registry - Target listener map.
     * @param key - Event or namespace key.
     * @param listener - Handler function.
     */
    function addListener(
        registry: Map<string, Set<MockListener>>,
        key: string,
        listener: MockListener
    ): void {
        let bucket = registry.get(key);

        if (!bucket) {
            bucket = new Set();
            registry.set(key, bucket);
        }

        bucket.add(listener);
    }

    /**
     * Remove a listener from a keyed listener map.
     * @param registry - Target listener map.
     * @param key - Event or namespace key.
     * @param listener - Handler function.
     */
    function removeListener(
        registry: Map<string, Set<MockListener>>,
        key: string,
        listener: MockListener
    ): void {
        registry.get(key)?.delete(listener);
    }

    const audioTracksManager = {
        getTrackById: (id: number): MockTrackEntry | undefined =>
            audioTracks.find((entry) => entry.trackId === id),
        getTracks: (): readonly MockTrackEntry[] => [...audioTracks],
        getTracksByLanguage: (language: string): MockTrackEntry[] =>
            audioTracks.filter(
                (entry) =>
                    entry.language?.toLowerCase() === language.toLowerCase()
            ),
        setActiveById: (id: number): void => {
            activeAudioIdCalls.push(id);
        },
        setActiveByLanguage: (language: string): void => {
            activeAudioLanguageCalls.push(language);
        }
    };

    const textTracksManager = {
        getTracks: (): readonly MockTrackEntry[] => [...tracks],
        setActiveByIds: (ids: number[] | null): void => {
            activeTrackCalls.push(ids ? [...ids] : null);
        },
        setTextTrackStyle: (style: MockTextTrackStyle): void => {
            appliedStyles.push(style);
        }
    };

    const queueManager = {
        getCurrentItem: (): { readonly itemId?: number } | null =>
            currentQueueItem,
        getItems: (): readonly { readonly itemId?: number }[] => [
            ...existingQueueItems
        ],
        insertItems: (items: MockQueueItem[], insertBefore?: number): void => {
            insertedQueueBatches.push({
                ...(insertBefore !== undefined ? { insertBefore } : {}),
                items: [...items]
            });
        },
        removeItems: (itemIds: number[]): void => {
            removedQueueIdBatches.push([...itemIds]);
            existingQueueItems = existingQueueItems.filter(
                (entry) =>
                    entry.itemId === undefined ||
                    !itemIds.includes(entry.itemId)
            );
        }
    };

    const playerManager = {
        addEventListener: (type: string, listener: MockListener): void => {
            addListener(playerListeners, type, listener);
        },
        getAudioTracksManager: (): typeof audioTracksManager => {
            if (audioManagerError) {
                throw audioManagerError;
            }

            return audioTracksManager;
        },
        getCurrentTimeSec: (): number => currentTimeSec,
        getMediaInformation: ():
            { readonly customData?: unknown } | null | undefined => mediaInfo,
        getPlaybackRate: (): number => playbackRateValue,
        getPlayerState: (): string => playerStateValue,
        getQueueManager: (): typeof queueManager | null =>
            queueManagerAvailable ? queueManager : null,
        getStats: (): unknown => statsProvider(),
        getTextTracksManager: (): typeof textTracksManager => {
            if (textManagerError) {
                throw textManagerError;
            }

            return textTracksManager;
        },
        load,
        pause,
        play,
        removeEventListener: (type: string, listener: MockListener): void => {
            removeListener(playerListeners, type, listener);
        },
        seek,
        sendLocalMediaRequest,
        setMediaPlaybackInfoHandler: (
            handler: MockPlaybackInfoHandler
        ): void => {
            playbackInfoHandler = handler;
        },
        setMessageInterceptor: (
            type: string,
            fn: MockInterceptorFn | null
        ): void => {
            interceptors.set(type, fn);
        },
        stop
    };

    const context = {
        addCustomMessageListener: (
            namespace: string,
            listener: MockListener
        ): void => {
            addListener(customListeners, namespace, listener);
        },
        addEventListener: (type: string, listener: MockListener): void => {
            addListener(systemListeners, type, listener);
        },
        canDisplayType,
        getDeviceCapabilities: ():
            Readonly<Record<string, boolean>> | null | undefined => deviceCaps,
        getPlayerManager: (): typeof playerManager => playerManager,
        getSenders: (): unknown =>
            sendersProvider ? sendersProvider() : senders,
        removeCustomMessageListener: (
            namespace: string,
            listener: MockListener
        ): void => {
            removeListener(customListeners, namespace, listener);
        },
        removeEventListener: (type: string, listener: MockListener): void => {
            removeListener(systemListeners, type, listener);
        },
        sendCustomMessage,
        setApplicationState,
        start: (options: MockCastReceiverOptions): void => {
            startOptions = options;
        }
    };

    const controls = {
        assignButton: (slot: string, button: string): void => {
            assignedButtons.push({ button, slot });
        },
        clearDefaultSlotAssignments: (): void => {
            clearedSlots = true;
        }
    };

    const castGlobal = {
        framework: {
            CastReceiverContext: {
                getInstance: (): typeof context => context
            },
            CastReceiverOptions: MockCastReceiverOptions,
            events: {
                ErrorSeverity: {
                    CRITICAL: 2,
                    RECOVERABLE: 1,
                    UNKNOWN: 0
                },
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
                AudiobookChapterMediaMetadata:
                    MockAudiobookChapterMediaMetadata,
                Command: {
                    ALL_BASIC_MEDIA: 12303,
                    EDIT_TRACKS: 4096,
                    PLAYBACK_RATE: 8192,
                    QUEUE_NEXT: 64,
                    QUEUE_PREV: 128,
                    STREAM_TRANSFER: 262144
                },
                GenericMediaMetadata: MockGenericMediaMetadata,
                HlsSegmentFormat: {
                    FMP4: 'fmp4',
                    TS: 'ts'
                },
                HlsVideoSegmentFormat: {
                    FMP4: 'fmp4',
                    MPEG2_TS: 'mpeg2_ts'
                },
                Image: MockImage,
                LoadRequestData: MockLoadRequestData,
                MediaInformation: MockMediaInformation,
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
                MovieMediaMetadata: MockMovieMediaMetadata,
                MusicTrackMediaMetadata: MockMusicTrackMediaMetadata,
                PhotoMediaMetadata: MockPhotoMediaMetadata,
                QueueItem: MockQueueItem,
                SetPlaybackRateRequestData: MockSetPlaybackRateRequestData,
                StreamType: {
                    BUFFERED: 'BUFFERED',
                    LIVE: 'LIVE'
                },
                TextTrackEdgeType: {
                    DEPRESSED: 'DEPRESSED',
                    DROP_SHADOW: 'DROP_SHADOW',
                    NONE: 'NONE',
                    OUTLINE: 'OUTLINE',
                    RAISED: 'RAISED'
                },
                TextTrackStyle: MockTextTrackStyle,
                TextTrackType: {
                    SUBTITLES: 'SUBTITLES'
                },
                TextTrackWindowType: {
                    NONE: 'NONE'
                },
                Track: MockTrack,
                TrackType: {
                    AUDIO: 'AUDIO',
                    TEXT: 'TEXT'
                },
                TvShowMediaMetadata: MockTvShowMediaMetadata
            },
            PlaybackConfig: MockPlaybackConfig,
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
                Controls: {
                    getInstance: (): typeof controls => controls
                },
                ControlsButton: {
                    CAPTIONS: 'captions',
                    QUEUE_NEXT: 'queue-next',
                    QUEUE_PREV: 'queue-prev',
                    SEEK_BACKWARD_30: 'seek-backward-30',
                    SEEK_FORWARD_30: 'seek-forward-30'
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

    vi.stubGlobal('cast', castGlobal);

    return {
        assignedButtons,
        castGlobal,
        clearedDefaultSlots: (): boolean => clearedSlots,
        customListeners,
        dispatchCustomMessage: (namespace, event): void => {
            for (const listener of [
                ...(customListeners.get(namespace) ?? [])
            ]) {
                listener(event);
            }
        },
        dispatchPlayerEvent: (type, event = {}): void => {
            for (const listener of [...(playerListeners.get(type) ?? [])]) {
                listener(event);
            }
        },
        dispatchSystemEvent: (type, event = {}): void => {
            for (const listener of [...(systemListeners.get(type) ?? [])]) {
                listener(event);
            }
        },
        getActiveAudioIdCalls: (): number[] => activeAudioIdCalls,
        getActiveAudioLanguageCalls: (): string[] => activeAudioLanguageCalls,
        getActiveTrackCalls: (): (number[] | null)[] => activeTrackCalls,
        getAppliedStyles: (): MockTextTrackStyle[] => appliedStyles,
        getInsertedQueueBatches: (): InsertedQueueBatch[] =>
            insertedQueueBatches,
        getLoadedRequests: (): MockLoadRequestData[] => loadedRequests,
        getLocalMediaRequests: (): unknown[] => localMediaRequests,
        getMediaPlaybackInfoHandler: (): MockPlaybackInfoHandler | null =>
            playbackInfoHandler,
        getRemovedQueueIdBatches: (): number[][] => removedQueueIdBatches,
        getStartOptions: (): MockCastReceiverOptions | null => startOptions,
        interceptors,
        mocks: {
            canDisplayType,
            load,
            pause,
            play,
            seek,
            sendCustomMessage,
            sendLocalMediaRequest,
            setApplicationState,
            stop
        },
        playerListeners,
        setAudioManagerError: (err): void => {
            audioManagerError = err;
        },
        setAudioTracks: (next): void => {
            audioTracks = next;
        },
        setCurrentQueueItem: (item): void => {
            currentQueueItem = item;
        },
        setCurrentTimeSec: (seconds): void => {
            currentTimeSec = seconds;
        },
        setDeviceCapabilities: (caps): void => {
            deviceCaps = caps;
        },
        setExistingQueueItems: (items): void => {
            existingQueueItems = items;
        },
        setMediaInformation: (info): void => {
            mediaInfo = info;
        },
        setPlaybackRateValue: (rate): void => {
            playbackRateValue = rate;
        },
        setPlayerState: (state): void => {
            playerStateValue = state;
        },
        setQueueManagerAvailable: (available): void => {
            queueManagerAvailable = available;
        },
        setSenders: (next): void => {
            senders = next;
            sendersProvider = null;
        },
        setSendersProvider: (provider): void => {
            sendersProvider = provider;
        },
        setStatsProvider: (provider): void => {
            statsProvider = provider;
        },
        setTextManagerError: (err): void => {
            textManagerError = err;
        },
        setTracks: (next): void => {
            tracks = next;
        },
        systemListeners
    };
}

/**
 * Create a baseline MediaLoadSpec fixture with optional overrides.
 * @param overrides - Partial MediaLoadSpec overrides.
 * @returns Complete MediaLoadSpec.
 */
function createLoadSpec(overrides: Partial<MediaLoadSpec> = {}): MediaLoadSpec {
    return {
        activeTrackIds: [],
        autoplay: true,
        contentId: 'https://jf.example/Videos/1/stream.mp4',
        contentType: 'video/mp4',
        customData: {
            audioStreamIndex: 1,
            canClientSeek: true,
            itemId: 'item-1',
            liveStreamId: null,
            mediaSourceId: 'src-1',
            playMethod: 'DirectPlay',
            playSessionId: 'ps-1',
            runtimeTicks: 600_000_000,
            startPositionTicks: 0,
            subtitleStreamIndex: null
        },
        hlsSegmentFormat: null,
        metadata: {
            kind: 'generic',
            posterUrl: null,
            title: 'Sample'
        },
        streamType: 'BUFFERED',
        tracks: [],
        ...overrides
    };
}

/**
 * Create a TextTrackStyleSpec with the given edge type.
 * @param edgeType - Subtitle edge type.
 * @returns Frozen TextTrackStyleSpec.
 */
function createStyleSpec(edgeType: SubtitleEdgeType): TextTrackStyleSpec {
    return Object.freeze({
        backgroundColor: '#00000080',
        edgeColor: '#111111FF',
        edgeType,
        fontFamily: 'sans-serif',
        fontScale: 1.2,
        foregroundColor: '#FFFFFFFF',
        windowColor: '#00000000',
        windowType: 'NONE'
    });
}

/**
 * Create a valid SessionTransferState fixture for Stream Transfer tests.
 * @returns Frozen SessionTransferState.
 */
function createTransferState(): SessionTransferState {
    return Object.freeze({
        auth: Object.freeze({
            accessToken: 'tok-transfer',
            clientVersion: '4.2.0',
            deviceId: 'dev-1',
            deviceName: 'Living Room TV',
            serverAddress: 'https://jf.example'
        }),
        currentIndex: 1,
        playbackRate: 1.25,
        preferences: DEFAULT_RECEIVER_PREFERENCES,
        queueItems: Object.freeze([{ Id: 'item-a' }, { Id: 'item-b' }]),
        repeatMode: 'RepeatAll',
        startPositionTicks: 900_000_000
    });
}

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('createCafRuntime', () => {
    test('configures PlaybackConfig, pure video options, supportedCommands, and auth header injection on start()', () => {
        const env = installMockCaf();
        const runtime = createCafRuntime();

        runtime.start();

        const options = env.getStartOptions();

        expect(options).not.toBeNull();
        expect(options?.disableIdleTimeout).toBe(false);
        expect(options?.mediaElement).toBeUndefined();
        expect(options?.skipMplLoad).toBe(true);
        expect(options?.useShakaForHls).toBe(true);
        expect(options?.supportedCommands).toBe(
            12303 | 64 | 128 | 262144 | 4096 | 8192
        );
        expect(options?.playbackConfig?.autoPauseDuration).toBe(1);
        expect(options?.playbackConfig?.autoResumeDuration).toBe(5);
        expect(options?.playbackConfig?.enableSmoothLiveRefresh).toBe(true);
        expect(options?.playbackConfig?.initialBandwidth).toBeUndefined();
        expect(options?.playbackConfig?.segmentRequestRetryLimit).toBe(3);
        expect(options?.playbackConfig?.shakaConfig).toStrictEqual({
            streaming: {
                bufferBehind: 10,
                bufferingGoal: 20,
                rebufferingGoal: 2,
                retryParameters: {
                    backoffFactor: 2,
                    baseDelay: 500,
                    fuzzFactor: 0.3,
                    maxAttempts: 4,
                    timeout: 15_000
                },
                stallEnabled: true,
                stallThreshold: 1
            }
        });
        expect(env.clearedDefaultSlots()).toBe(false);
        expect(env.assignedButtons).toStrictEqual([]);

        const manifestHandler = options?.playbackConfig?.manifestRequestHandler;
        const segmentHandler = options?.playbackConfig?.segmentRequestHandler;
        const captionsHandler = options?.playbackConfig?.captionsRequestHandler;

        expect(manifestHandler).toBeDefined();
        expect(segmentHandler).toBeDefined();
        expect(captionsHandler).toBeDefined();

        const noProviderReq: MockNetworkRequest = {
            headers: { 'X-Keep': '1' },
            url: 'https://jf.example/master.m3u8'
        };

        manifestHandler?.(noProviderReq);
        expect(noProviderReq.headers).toStrictEqual({ 'X-Keep': '1' });

        const getAuthorizationHeader = vi.fn((url: string): string | null =>
            url.startsWith('https://jf.example/')
                ? 'MediaBrowser Token="tok-1"'
                : null
        );

        runtime.setAuthHeaderProvider({ getAuthorizationHeader });

        const missingUrlReq: MockNetworkRequest = { headers: { 'X-A': '1' } };

        segmentHandler?.(missingUrlReq);
        expect(getAuthorizationHeader).not.toHaveBeenCalled();
        expect(missingUrlReq.headers).toStrictEqual({ 'X-A': '1' });

        const foreignReq: MockNetworkRequest = {
            headers: { 'X-Existing': 'yes' },
            url: 'https://cdn.other.example/sub.vtt'
        };

        captionsHandler?.(foreignReq);
        expect(foreignReq.headers).toStrictEqual({ 'X-Existing': 'yes' });

        const matchingWithHeaders: MockNetworkRequest = {
            headers: { Range: 'bytes=0-100' },
            url: 'https://jf.example/Videos/1/seg0.m4s'
        };

        segmentHandler?.(matchingWithHeaders);
        expect(matchingWithHeaders.headers).toStrictEqual({
            Authorization: 'MediaBrowser Token="tok-1"',
            Range: 'bytes=0-100'
        });

        const matchingNoHeaders: MockNetworkRequest = {
            url: 'https://jf.example/Videos/1/sub.vtt'
        };

        captionsHandler?.(matchingNoHeaders);
        expect(matchingNoHeaders.headers).toStrictEqual({
            Authorization: 'MediaBrowser Token="tok-1"'
        });

        runtime.setAuthHeaderProvider(null);

        const afterClearReq: MockNetworkRequest = {
            url: 'https://jf.example/master.m3u8'
        };

        manifestHandler?.(afterClearReq);
        expect(afterClearReq.headers).toBeUndefined();
    });

    test('attaches pure <video id="video-player"> via options.mediaElement and falls back to <cast-media-player>', () => {
        const env = installMockCaf();
        const runtime = createCafRuntime();

        /**
         * Stub HTMLMediaElement base class for instanceof checks in Node.
         */
        class FakeHtmlMediaElement {
            public readonly paused = false;
        }

        vi.stubGlobal('HTMLMediaElement', FakeHtmlMediaElement);

        const realVideo = new FakeHtmlMediaElement();
        let byIdResult: unknown = realVideo;
        let queryResult: unknown = null;

        vi.stubGlobal('document', {
            getElementById: (id: string): unknown =>
                id === 'video-player' ? byIdResult : null,
            querySelector: (): unknown => queryResult
        });

        runtime.start();
        expect(env.getStartOptions()?.mediaElement).toBe(realVideo);

        // Non-HTMLMediaElement stub with play() method
        const playStubVideo = { play: vi.fn() };

        byIdResult = playStubVideo;
        runtime.start();
        expect(env.getStartOptions()?.mediaElement).toBe(playStubVideo);

        // Non-HTMLMediaElement stub with tagName === 'VIDEO'
        const tagVideo = { tagName: 'VIDEO' };

        byIdResult = tagVideo;
        runtime.start();
        expect(env.getStartOptions()?.mediaElement).toBe(tagVideo);

        // Non-video element with id="video-player" (e.g. legacy <cast-media-player>) falls back
        const innerVideo = { tagName: 'VIDEO' };

        byIdResult = { tagName: 'CAST-MEDIA-PLAYER' };
        queryResult = { getMediaElement: (): unknown => innerVideo };
        runtime.start();
        expect(env.getStartOptions()?.mediaElement).toBe(innerVideo);

        // Missing both #video-player and <cast-media-player> leaves mediaElement unset
        byIdResult = null;
        queryResult = null;
        runtime.start();
        expect(env.getStartOptions()?.mediaElement).toBeUndefined();
    });

    test('updates CAF application state safely and ignores empty strings or CAF errors', () => {
        const env = installMockCaf();
        const runtime = createCafRuntime();

        runtime.setApplicationState?.('');
        runtime.setApplicationState?.('   ');
        expect(env.mocks.setApplicationState).not.toHaveBeenCalled();

        runtime.setApplicationState?.('  Playing Dune: Part Two  ');
        expect(env.mocks.setApplicationState).toHaveBeenCalledTimes(1);
        expect(env.mocks.setApplicationState).toHaveBeenCalledWith(
            'Playing Dune: Part Two'
        );

        env.mocks.setApplicationState.mockImplementationOnce(() => {
            throw new Error('Context unavailable');
        });
        expect(() => {
            runtime.setApplicationState?.('Ready to cast');
        }).not.toThrow();
    });

    test('applies fast, balanced, and stable buffer profiles before and after start() across standard and high-bitrate loads', () => {
        const env = installMockCaf();
        const runtime = createCafRuntime();

        const makeLoadReq = (bitrate: number): MockLoadRequestData => {
            const media = new MockMediaInformation();

            media.contentId = 'https://jf.example/Videos/1/stream.mp4';
            media.customData = { bitrate };

            const req = new MockLoadRequestData();

            req.media = media;

            return req;
        };

        // Calling setBufferProfile before start() configures initial PlaybackConfig.shakaConfig
        runtime.setBufferProfile?.('fast');
        runtime.start();

        expect(
            env.getStartOptions()?.playbackConfig?.shakaConfig
        ).toMatchObject({
            streaming: {
                bufferBehind: 6,
                bufferingGoal: 12,
                rebufferingGoal: 1
            }
        });

        const handler = env.getMediaPlaybackInfoHandler();

        expect(
            handler?.(makeLoadReq(20_000_000), new MockPlaybackConfig())
                .shakaConfig
        ).toMatchObject({
            streaming: {
                bufferBehind: 3,
                bufferingGoal: 6,
                rebufferingGoal: 1
            }
        });

        // Respects Math.max(profileGoal, autoResumeDurationSec)
        runtime.setAutoResumeDuration(15);
        expect(
            handler?.(makeLoadReq(20_000_000), new MockPlaybackConfig())
                .shakaConfig
        ).toMatchObject({
            streaming: {
                bufferBehind: 3,
                bufferingGoal: 15,
                rebufferingGoal: 1
            }
        });

        // Switch to 'stable' after start() updates activePlaybackConfig.shakaConfig and future loads
        runtime.setAutoResumeDuration(5);
        runtime.setBufferProfile?.('stable');

        expect(
            env.getStartOptions()?.playbackConfig?.shakaConfig
        ).toMatchObject({
            streaming: {
                bufferBehind: 12,
                bufferingGoal: 24,
                rebufferingGoal: 3
            }
        });
        expect(
            handler?.(makeLoadReq(25_000_000), new MockPlaybackConfig())
                .shakaConfig
        ).toMatchObject({
            streaming: {
                bufferBehind: 4,
                bufferingGoal: 10,
                rebufferingGoal: 3
            }
        });

        // Switch back to 'balanced' after start()
        runtime.setBufferProfile?.('balanced');
        expect(
            env.getStartOptions()?.playbackConfig?.shakaConfig
        ).toMatchObject({
            streaming: {
                bufferBehind: 10,
                bufferingGoal: 20,
                rebufferingGoal: 2
            }
        });
        expect(
            handler?.(makeLoadReq(25_000_000), new MockPlaybackConfig())
                .shakaConfig
        ).toMatchObject({
            streaming: {
                bufferBehind: 4,
                bufferingGoal: 8,
                rebufferingGoal: 2
            }
        });
    });

    test('sizes Shaka buffer and bandwidth dynamically per load without legacy CAF Controls slots', () => {
        const env = installMockCaf();
        const runtime = createCafRuntime();

        env.setDeviceCapabilities({
            display_supported: true,
            touch_input_supported: true
        });
        runtime.setStreamingBandwidthHint(0);
        runtime.setStreamingBandwidthHint(-5_000_000);
        runtime.setStreamingBandwidthHint(Number.NaN);
        runtime.setStreamingBandwidthHint(Number.POSITIVE_INFINITY);
        runtime.setStreamingBandwidthHint(12_000_000);
        runtime.setAutoResumeDuration(2);
        runtime.start();

        expect(env.clearedDefaultSlots()).toBe(false);
        expect(env.assignedButtons).toStrictEqual([]);
        expect(env.getStartOptions()?.playbackConfig?.initialBandwidth).toBe(
            12_000_000
        );
        expect(
            env.getStartOptions()?.playbackConfig?.shakaConfig
        ).toMatchObject({
            abr: { defaultBandwidthEstimate: 12_000_000 },
            streaming: { bufferBehind: 10, bufferingGoal: 20 }
        });

        const handler = env.getMediaPlaybackInfoHandler();

        expect(handler).toBeTypeOf('function');

        const makeLoadReq = (
            contentId: string,
            customData?: unknown
        ): MockLoadRequestData => {
            const media = new MockMediaInformation();

            media.contentId = contentId;
            media.customData = customData;

            const req = new MockLoadRequestData();

            req.media = media;

            return req;
        };

        const sharedConfig = new MockPlaybackConfig();
        const originalShaka = { streaming: { bufferBehind: 99 } };
        const originalManifestHandler = vi.fn();

        sharedConfig.manifestRequestHandler = originalManifestHandler;
        sharedConfig.shakaConfig = originalShaka;

        const explicitHighConfig = handler?.(
            makeLoadReq('https://jf.example/Videos/1/stream.mp4', {
                bitrate: 45_000_000
            }),
            sharedConfig
        );

        expect(explicitHighConfig).not.toBe(sharedConfig);
        expect(explicitHighConfig).toBeInstanceOf(MockPlaybackConfig);
        expect(explicitHighConfig?.manifestRequestHandler).toBe(
            originalManifestHandler
        );
        expect(sharedConfig.shakaConfig).toBe(originalShaka);
        expect(sharedConfig.autoResumeDuration).toBeUndefined();
        expect(explicitHighConfig?.autoResumeDuration).toBe(2);
        expect(explicitHighConfig?.enableSmoothLiveRefresh).toBe(true);
        expect(explicitHighConfig?.initialBandwidth).toBe(12_000_000);
        expect(explicitHighConfig?.shakaConfig).toMatchObject({
            abr: { defaultBandwidthEstimate: 12_000_000 },
            streaming: { bufferBehind: 4, bufferingGoal: 8 }
        });

        const missingMediaConfig = handler?.(
            new MockLoadRequestData(),
            new MockPlaybackConfig()
        );

        expect(missingMediaConfig?.initialBandwidth).toBe(12_000_000);
        expect(missingMediaConfig?.shakaConfig).toMatchObject({
            streaming: { bufferBehind: 10, bufferingGoal: 20 }
        });

        const hlsMid4kConfig = handler?.(
            makeLoadReq(
                'https://jf.example/videos/1/main.m3u8?VideoCodec=hevc&VideoBitrate=23049771',
                { bitrate: 0 }
            ),
            new MockPlaybackConfig()
        );

        expect(hlsMid4kConfig?.shakaConfig).toMatchObject({
            streaming: { bufferBehind: 4, bufferingGoal: 8 }
        });

        const hlsHighConfig = handler?.(
            makeLoadReq(
                'https://jf.example/videos/1/main.m3u8?VideoCodec=hevc&VideoBitrate=35711376',
                { bitrate: 0 }
            ),
            new MockPlaybackConfig()
        );

        expect(hlsHighConfig?.shakaConfig).toMatchObject({
            streaming: { bufferBehind: 4, bufferingGoal: 8 }
        });

        const hlsLowConfig = handler?.(
            makeLoadReq(
                'https://jf.example/videos/1/main.m3u8?VideoBitrate=12000000',
                'not-a-record'
            ),
            new MockPlaybackConfig()
        );

        expect(hlsLowConfig?.shakaConfig).toMatchObject({
            streaming: { bufferBehind: 10, bufferingGoal: 20 }
        });

        runtime.setStreamingBandwidthHint(40_000_000);
        runtime.setStreamingBandwidthHint(-1);
        expect(env.getStartOptions()?.playbackConfig?.initialBandwidth).toBe(
            40_000_000
        );

        const hintHighConfig = handler?.(
            makeLoadReq(
                'https://jf.example/videos/1/main.m3u8?VideoBitrate=0',
                undefined
            ),
            new MockPlaybackConfig()
        );

        expect(hintHighConfig?.initialBandwidth).toBe(40_000_000);
        expect(hintHighConfig?.shakaConfig).toMatchObject({
            abr: { defaultBandwidthEstimate: 40_000_000 },
            streaming: { bufferBehind: 4, bufferingGoal: 8 }
        });

        const envNoHint = installMockCaf();
        const runtimeNoHint = createCafRuntime();

        runtimeNoHint.start();

        const noHintHandler = envNoHint.getMediaPlaybackInfoHandler();
        const noHintConfig = noHintHandler?.(
            makeLoadReq('https://jf.example/Videos/1/stream.mp4'),
            new MockPlaybackConfig()
        );

        expect(noHintConfig?.initialBandwidth).toBeUndefined();
        expect(noHintConfig?.shakaConfig).toStrictEqual({
            streaming: {
                bufferBehind: 10,
                bufferingGoal: 20,
                rebufferingGoal: 2,
                retryParameters: {
                    backoffFactor: 2,
                    baseDelay: 500,
                    fuzzFactor: 0.3,
                    maxAttempts: 4,
                    timeout: 15_000
                },
                stallEnabled: true,
                stallThreshold: 1
            }
        });
    });

    test('builds CAF MediaMetadata for all 6 kinds with full and minimal fields', async () => {
        const env = installMockCaf();
        const runtime = createCafRuntime();

        const metadataCases: readonly MediaMetadataSpec[] = [
            {
                bookTitle: 'Dune',
                chapterNumber: 4,
                chapterTitle: 'The Spice',
                kind: 'audiobook',
                posterUrl: 'https://jf.example/img/book.jpg',
                title: 'Chapter 4'
            },
            {
                kind: 'audiobook',
                posterUrl: null,
                title: 'Minimal Audiobook'
            },
            {
                kind: 'movie',
                posterUrl: 'https://jf.example/img/movie.jpg',
                releaseDate: '2024-05-01',
                subtitle: 'PG-13',
                title: 'Full Movie'
            },
            {
                kind: 'movie',
                posterUrl: null,
                title: 'Minimal Movie'
            },
            {
                episode: 7,
                kind: 'tvShow',
                posterUrl: 'https://jf.example/img/ep.jpg',
                releaseDate: '2023-10-12',
                season: 2,
                seriesTitle: 'Great Show',
                title: 'Full Episode'
            },
            {
                kind: 'tvShow',
                posterUrl: null,
                title: 'Minimal Episode'
            },
            {
                albumArtist: 'Band AA',
                albumName: 'Greatest Hits',
                artist: 'Singer A',
                kind: 'music',
                posterUrl: 'https://jf.example/img/album.jpg',
                releaseDate: '2021-03-14',
                title: 'Full Track'
            },
            {
                kind: 'music',
                posterUrl: null,
                title: 'Minimal Track'
            },
            {
                kind: 'photo',
                posterUrl: 'https://jf.example/img/photo.jpg',
                title: 'Full Photo'
            },
            {
                kind: 'photo',
                posterUrl: null,
                title: 'Minimal Photo'
            },
            {
                kind: 'generic',
                posterUrl: 'https://jf.example/img/gen.jpg',
                releaseDate: '2020-01-01',
                title: 'Full Generic'
            },
            {
                kind: 'generic',
                posterUrl: null,
                title: 'Minimal Generic'
            }
        ];

        for (const metadata of metadataCases) {
            await runtime.loadMedia(createLoadSpec({ metadata }));
        }

        const requests = env.getLoadedRequests();

        expect(requests).toHaveLength(metadataCases.length);

        const audiobookFull = requests[0]?.media?.metadata;

        expect(audiobookFull).toBeInstanceOf(MockAudiobookChapterMediaMetadata);
        expect(audiobookFull).toMatchObject({
            bookTitle: 'Dune',
            chapterNumber: 4,
            chapterTitle: 'The Spice',
            images: [{ url: 'https://jf.example/img/book.jpg' }],
            title: 'Chapter 4'
        });

        const audiobookMin = requests[1]?.media?.metadata;

        expect(audiobookMin).toBeInstanceOf(MockAudiobookChapterMediaMetadata);
        expect(audiobookMin).toMatchObject({
            bookTitle: '',
            chapterNumber: 0,
            chapterTitle: '',
            images: [],
            title: 'Minimal Audiobook'
        });

        const movieFull = requests[2]?.media?.metadata;

        expect(movieFull).toBeInstanceOf(MockMovieMediaMetadata);
        expect(movieFull).toMatchObject({
            images: [{ url: 'https://jf.example/img/movie.jpg' }],
            releaseDate: '2024-05-01',
            subtitle: 'PG-13',
            title: 'Full Movie'
        });

        const movieMin = requests[3]?.media?.metadata;

        expect(movieMin).toBeInstanceOf(MockMovieMediaMetadata);
        expect(movieMin).toMatchObject({
            images: [],
            releaseDate: '',
            subtitle: '',
            title: 'Minimal Movie'
        });

        const tvFull = requests[4]?.media?.metadata;

        expect(tvFull).toBeInstanceOf(MockTvShowMediaMetadata);
        expect(tvFull).toMatchObject({
            episode: 7,
            images: [{ url: 'https://jf.example/img/ep.jpg' }],
            originalAirdate: '2023-10-12',
            season: 2,
            seriesTitle: 'Great Show',
            title: 'Full Episode'
        });

        const tvMin = requests[5]?.media?.metadata;

        expect(tvMin).toBeInstanceOf(MockTvShowMediaMetadata);
        expect(tvMin).toMatchObject({
            episode: 0,
            images: [],
            originalAirdate: '',
            season: 0,
            seriesTitle: '',
            title: 'Minimal Episode'
        });

        const musicFull = requests[6]?.media?.metadata;

        expect(musicFull).toBeInstanceOf(MockMusicTrackMediaMetadata);
        expect(musicFull).toMatchObject({
            albumArtist: 'Band AA',
            albumName: 'Greatest Hits',
            artist: 'Singer A',
            images: [{ url: 'https://jf.example/img/album.jpg' }],
            releaseDate: '2021-03-14',
            title: 'Full Track'
        });

        const musicMin = requests[7]?.media?.metadata;

        expect(musicMin).toBeInstanceOf(MockMusicTrackMediaMetadata);
        expect(musicMin).toMatchObject({
            albumArtist: '',
            albumName: '',
            artist: '',
            images: [],
            releaseDate: '',
            title: 'Minimal Track'
        });

        const photoFull = requests[8]?.media?.metadata;

        expect(photoFull).toBeInstanceOf(MockPhotoMediaMetadata);
        expect(photoFull).toMatchObject({
            images: [{ url: 'https://jf.example/img/photo.jpg' }],
            title: 'Full Photo'
        });

        const photoMin = requests[9]?.media?.metadata;

        expect(photoMin).toBeInstanceOf(MockPhotoMediaMetadata);
        expect(photoMin).toMatchObject({
            images: [],
            title: 'Minimal Photo'
        });

        const genericFull = requests[10]?.media?.metadata;

        expect(genericFull).toBeInstanceOf(MockGenericMediaMetadata);
        expect(genericFull).toMatchObject({
            images: [{ url: 'https://jf.example/img/gen.jpg' }],
            releaseDate: '2020-01-01',
            title: 'Full Generic'
        });

        const genericMin = requests[11]?.media?.metadata;

        expect(genericMin).toBeInstanceOf(MockGenericMediaMetadata);
        expect(genericMin).toMatchObject({
            images: [],
            releaseDate: '',
            title: 'Minimal Generic'
        });
    });

    test('loads media across LIVE/BUFFERED streams, FMP4/TS/null HLS formats, subtitle/audio tracks, playbackRate, duration, and currentTime', async () => {
        const env = installMockCaf();
        const runtime = createCafRuntime();

        await runtime.loadMedia(
            createLoadSpec({
                activeTrackIds: [3],
                audioTracks: [
                    { language: 'en', name: 'English 5.1', trackId: 1 },
                    { language: 'fr', name: 'French Stereo', trackId: 2 }
                ],
                autoplay: true,
                contentId: 'https://jf.example/hls/master.m3u8',
                contentType: 'application/x-mpegurl',
                currentTime: 42.5,
                duration: 3600,
                hlsSegmentFormat: 'FMP4',
                playbackRate: 1.5,
                streamType: 'BUFFERED',
                tracks: [
                    {
                        contentId: 'https://jf.example/subs/3.vtt',
                        contentType: 'text/vtt',
                        language: 'en',
                        name: 'English',
                        trackId: 3
                    },
                    {
                        contentId: '',
                        contentType: 'text/vtt',
                        isHlsInband: true,
                        language: 'es',
                        name: 'Spanish HLS',
                        trackId: 4
                    },
                    {
                        contentId: '',
                        contentType: 'text/vtt',
                        isClientRendered: true,
                        language: 'ja',
                        name: 'Japanese ASS',
                        trackId: 5
                    }
                ]
            })
        );

        await runtime.loadMedia(
            createLoadSpec({
                activeTrackIds: [],
                autoplay: false,
                contentId: 'https://jf.example/live/stream.m3u8',
                contentType: 'application/x-mpegurl',
                hlsSegmentFormat: 'TS',
                playbackRate: 1,
                streamType: 'LIVE',
                tracks: []
            })
        );

        await runtime.loadMedia(
            createLoadSpec({
                hlsSegmentFormat: null,
                streamType: 'BUFFERED'
            })
        );

        await runtime.loadMedia(
            createLoadSpec({
                audioTracks: [
                    { language: 'en', name: 'English 5.1', trackId: 1 },
                    { language: 'ja', name: 'Japanese 5.1', trackId: 2 }
                ],
                customData: {
                    ...createLoadSpec().customData,
                    playMethod: 'Transcode'
                },
                hlsSegmentFormat: 'FMP4',
                streamType: 'BUFFERED'
            })
        );

        const [fmp4Req, tsLiveReq, plainReq, transcodeReq] =
            env.getLoadedRequests();

        expect(fmp4Req?.autoplay).toBe(true);
        expect(fmp4Req?.activeTrackIds).toStrictEqual([3]);
        expect(fmp4Req?.currentTime).toBe(42.5);
        expect(fmp4Req?.playbackRate).toBe(1.5);
        expect(fmp4Req?.media?.streamType).toBe('BUFFERED');
        expect(fmp4Req?.media?.duration).toBe(3600);
        expect(fmp4Req?.media?.hlsSegmentFormat).toBe('fmp4');
        expect(fmp4Req?.media?.hlsVideoSegmentFormat).toBe('fmp4');
        expect(fmp4Req?.media?.tracks).toHaveLength(4);
        expect(fmp4Req?.media?.tracks[0]).toMatchObject({
            language: 'en',
            name: 'English',
            subtype: 'SUBTITLES',
            trackContentId: 'https://jf.example/subs/3.vtt',
            trackContentType: 'text/vtt',
            trackId: 3,
            type: 'TEXT'
        });
        expect(fmp4Req?.media?.tracks[1]).toMatchObject({
            language: 'ja',
            name: 'Japanese ASS',
            subtype: 'SUBTITLES',
            trackId: 5,
            type: 'TEXT'
        });
        expect(fmp4Req?.media?.tracks[1]?.trackContentId).toBeUndefined();
        expect(fmp4Req?.media?.tracks[1]?.trackContentType).toBeUndefined();
        expect(fmp4Req?.media?.tracks[2]).toMatchObject({
            language: 'en',
            name: 'English 5.1',
            trackId: 1,
            type: 'AUDIO'
        });
        expect(fmp4Req?.media?.tracks[3]).toMatchObject({
            language: 'fr',
            name: 'French Stereo',
            trackId: 2,
            type: 'AUDIO'
        });

        expect(tsLiveReq?.autoplay).toBe(false);
        expect(tsLiveReq?.activeTrackIds).toStrictEqual([]);
        expect(tsLiveReq?.currentTime).toBeUndefined();
        expect(tsLiveReq?.playbackRate).toBeUndefined();
        expect(tsLiveReq?.media?.duration).toBeUndefined();
        expect(tsLiveReq?.media?.streamType).toBe('LIVE');
        expect(tsLiveReq?.media?.hlsSegmentFormat).toBe('ts');
        expect(tsLiveReq?.media?.hlsVideoSegmentFormat).toBe('mpeg2_ts');

        expect(plainReq?.playbackRate).toBeUndefined();
        expect(plainReq?.media?.hlsSegmentFormat).toBeUndefined();
        expect(plainReq?.media?.hlsVideoSegmentFormat).toBeUndefined();
        expect(plainReq?.media?.customData).toMatchObject({
            itemId: 'item-1',
            playSessionId: 'ps-1'
        });

        expect(transcodeReq?.media?.tracks).toStrictEqual([]);
    });

    test('applies text tracks for null, unknown track IDs, HLS in-band language matching, and all 5 SubtitleEdgeType values', () => {
        const env = installMockCaf();
        const runtime = createCafRuntime();

        env.setTracks([
            { language: undefined, trackId: 2, type: 'TEXT' },
            { language: 'fr-CA', trackId: 5, type: 'TEXT' },
            { isInband: true, language: 'en-US', trackId: 101, type: 'TEXT' },
            { language: 'en', trackId: 102, type: 'TEXT' },
            { isInband: true, language: 'pt', trackId: 103, type: 'TEXT' }
        ]);

        const listedTracks = runtime.getTextTracks?.();

        expect(listedTracks).toStrictEqual([
            { trackId: 2 },
            { language: 'fr-CA', trackId: 5 },
            { language: 'en-US', trackId: 101 },
            { language: 'en', trackId: 102 },
            { language: 'pt', trackId: 103 }
        ]);
        expect(Object.isFrozen(listedTracks)).toBe(true);

        runtime.applyTextTrack(null, createStyleSpec('NONE'));
        expect(env.getActiveTrackCalls()).toStrictEqual([null]);
        expect(env.getAppliedStyles()).toHaveLength(0);

        runtime.applyTextTrack(99, createStyleSpec('OUTLINE'));
        runtime.applyTextTrack(99, createStyleSpec('OUTLINE'), 'de');
        expect(env.getActiveTrackCalls()).toStrictEqual([null]);
        expect(env.getAppliedStyles()).toHaveLength(0);

        runtime.applyTextTrack(4, createStyleSpec('OUTLINE'), 'en');
        expect(env.getActiveTrackCalls().at(-1)).toStrictEqual([101]);

        runtime.applyTextTrack(4, createStyleSpec('OUTLINE'), 'pt_BR');
        expect(env.getActiveTrackCalls().at(-1)).toStrictEqual([103]);

        runtime.applyTextTrack(4, createStyleSpec('OUTLINE'), 'fr');
        expect(env.getActiveTrackCalls().at(-1)).toStrictEqual([5]);

        const edgeTypes: readonly SubtitleEdgeType[] = [
            'DEPRESSED',
            'DROP_SHADOW',
            'NONE',
            'OUTLINE',
            'RAISED'
        ];

        for (const edgeType of edgeTypes) {
            runtime.applyTextTrack(5, createStyleSpec(edgeType));
        }

        const styles = env.getAppliedStyles();

        expect(styles).toHaveLength(8);
        expect(styles.slice(3).map((style) => style.edgeType)).toStrictEqual([
            'DEPRESSED',
            'DROP_SHADOW',
            'NONE',
            'OUTLINE',
            'RAISED'
        ]);
        expect(styles[3]).toMatchObject({
            backgroundColor: '#00000080',
            edgeColor: '#111111FF',
            edgeType: 'DEPRESSED',
            fontFamily: 'sans-serif',
            fontScale: 1.2,
            foregroundColor: '#FFFFFFFF',
            windowColor: '#00000000',
            windowType: 'NONE'
        });

        env.setTextManagerError(new Error('TextTracksManager unavailable'));
        expect(runtime.getTextTracks?.()).toStrictEqual([]);
        expect(() => {
            runtime.applyTextTrack(5, createStyleSpec('OUTLINE'), 'en');
        }).not.toThrow();
        expect(() => {
            runtime.applyTextTrack(null, createStyleSpec('NONE'));
        }).not.toThrow();
    });

    test('finds and applies in-place audio tracks across exact ID, unique language prefix, ambiguity, and CAF errors', () => {
        const env = installMockCaf();
        const runtime = createCafRuntime();

        env.setAudioTracks([{ language: 'en', trackId: 1, type: 'AUDIO' }]);
        expect(runtime.findInPlaceAudioTrackId(1, 'en')).toBeUndefined();

        env.setAudioTracks([
            { language: 'en-US', trackId: 10, type: 'AUDIO' },
            { language: 'en-GB', trackId: 11, type: 'AUDIO' },
            { language: 'fr', trackId: 12, type: 'AUDIO' },
            { language: undefined, trackId: 13, type: 'AUDIO' }
        ]);

        expect(runtime.findInPlaceAudioTrackId(10, 'en')).toBe(10);
        expect(runtime.findInPlaceAudioTrackId(99, null)).toBeUndefined();
        expect(runtime.findInPlaceAudioTrackId(99, 'en')).toBeUndefined();
        expect(runtime.findInPlaceAudioTrackId(99, 'de')).toBeUndefined();
        expect(runtime.findInPlaceAudioTrackId(99, 'fr-CA')).toBe(12);
        expect(runtime.findInPlaceAudioTrackId(99, 'en-GB')).toBe(11);

        expect(runtime.applyAudioTrack(12)).toBe(true);
        expect(env.getActiveAudioIdCalls()).toStrictEqual([12]);

        expect(runtime.applyAudioTrack(999, ' fr ')).toBe(true);
        expect(env.getActiveAudioLanguageCalls()).toStrictEqual(['fr']);

        expect(runtime.applyAudioTrack(999, '   ')).toBe(false);
        expect(runtime.applyAudioTrack(999, 'ja')).toBe(false);
        expect(runtime.applyAudioTrack(999)).toBe(false);

        env.setAudioManagerError(new Error('AudioTracksManager unavailable'));
        expect(runtime.applyAudioTrack(10, 'en')).toBe(false);
        expect(runtime.findInPlaceAudioTrackId(10, 'en')).toBeUndefined();
    });

    test('reads normalized playbackRate and sends clamped local SetPlaybackRateRequestData', () => {
        const env = installMockCaf();
        const runtime = createCafRuntime();

        env.setPlaybackRateValue(1.75);
        expect(runtime.getPlaybackRate()).toBe(1.75);

        env.setPlaybackRateValue(0);
        expect(runtime.getPlaybackRate()).toBe(1);

        env.setPlaybackRateValue(-2);
        expect(runtime.getPlaybackRate()).toBe(1);

        env.setPlaybackRateValue(Number.NaN);
        expect(runtime.getPlaybackRate()).toBe(1);

        runtime.setPlaybackRate(0);
        runtime.setPlaybackRate(-1);
        runtime.setPlaybackRate(Number.NaN);
        runtime.setPlaybackRate(Number.POSITIVE_INFINITY);
        expect(env.getLocalMediaRequests()).toHaveLength(0);

        runtime.setPlaybackRate(0.1);
        runtime.setPlaybackRate(1.5);
        runtime.setPlaybackRate(8);

        const sent = env.getLocalMediaRequests();

        expect(sent).toHaveLength(3);
        expect(sent[0]).toBeInstanceOf(MockSetPlaybackRateRequestData);
        expect(sent[0]).toMatchObject({ playbackRate: 0.5 });
        expect(sent[1]).toMatchObject({ playbackRate: 1.5 });
        expect(sent[2]).toMatchObject({ playbackRate: 2 });

        // Regression test: sendLocalMediaRequest re-entering SET_PLAYBACK_RATE must NEVER recurse
        const onSetPlaybackRate = vi.fn((rate: number): boolean => {
            runtime.setPlaybackRate(rate);

            return false;
        });

        runtime.installInterceptors({
            onEditTracksInfo: () => false,
            onQueueJump: () => false,
            onSeek: () => false,
            onSetPlaybackRate,
            onStop: vi.fn()
        });

        env.mocks.sendLocalMediaRequest.mockImplementation((request) => {
            env.interceptors.get('SET_PLAYBACK_RATE')?.(request);
        });

        runtime.setPlaybackRate(1.75);
        expect(onSetPlaybackRate).not.toHaveBeenCalled();

        // Resets guard in finally even if sendLocalMediaRequest throws
        env.mocks.sendLocalMediaRequest.mockImplementationOnce(() => {
            throw new Error('CAF local request failure');
        });
        expect(() => {
            runtime.setPlaybackRate(2);
        }).toThrow('CAF local request failure');

        // External sender SET_PLAYBACK_RATE still invokes handler without recursion
        const externalReq = { playbackRate: 1.25 };

        expect(env.interceptors.get('SET_PLAYBACK_RATE')?.(externalReq)).toBe(
            externalReq
        );
        expect(onSetPlaybackRate).toHaveBeenCalledTimes(1);
        expect(onSetPlaybackRate).toHaveBeenCalledWith(1.25);
    });

    test('installs and cleans up all 8 CAF interceptors including stream transfer, playback rate, and audio tracks', () => {
        const env = installMockCaf();
        const runtime = createCafRuntime();

        const onEditAudioTracks = vi.fn<(language?: string) => boolean>();
        const onEditTracksInfo = vi.fn<(ids: readonly number[]) => boolean>();
        const onQueueJump = vi.fn<(jump: number) => boolean>();
        const onResumeSession =
            vi.fn<(transferState: SessionTransferState) => boolean>();
        const onSeek = vi.fn<(timeSec: number) => boolean>();
        const onSetPlaybackRate = vi.fn<(rate: number) => boolean>();
        const onStop = vi.fn<() => void>();
        const onStoreSession = vi.fn<() => SessionTransferState | null>();
        const handlers: CastInterceptorHandlers = {
            onEditAudioTracks,
            onEditTracksInfo,
            onQueueJump,
            onResumeSession,
            onSeek,
            onSetPlaybackRate,
            onStop,
            onStoreSession
        };

        const cleanup = runtime.installInterceptors(handlers);
        const seekInterceptor = env.interceptors.get('SEEK');
        const editTracksInterceptor = env.interceptors.get('EDIT_TRACKS_INFO');
        const editAudioInterceptor = env.interceptors.get('EDIT_AUDIO_TRACKS');
        const setRateInterceptor = env.interceptors.get('SET_PLAYBACK_RATE');
        const sessionStateInterceptor = env.interceptors.get('SESSION_STATE');
        const resumeSessionInterceptor = env.interceptors.get('RESUME_SESSION');
        const stopInterceptor = env.interceptors.get('STOP');
        const queueUpdateInterceptor = env.interceptors.get('QUEUE_UPDATE');

        expect(seekInterceptor).toBeTypeOf('function');
        expect(editTracksInterceptor).toBeTypeOf('function');
        expect(editAudioInterceptor).toBeTypeOf('function');
        expect(setRateInterceptor).toBeTypeOf('function');
        expect(sessionStateInterceptor).toBeTypeOf('function');
        expect(resumeSessionInterceptor).toBeTypeOf('function');
        expect(stopInterceptor).toBeTypeOf('function');
        expect(queueUpdateInterceptor).toBeTypeOf('function');

        const seekNoTime = { requestId: 1 };

        expect(seekInterceptor?.(seekNoTime)).toBe(seekNoTime);
        expect(onSeek).not.toHaveBeenCalled();

        onSeek.mockReturnValueOnce(true).mockReturnValueOnce(false);

        const seekIntercepted = { currentTime: 120 };
        const seekPassThrough = { currentTime: 0 };

        expect(seekInterceptor?.(seekIntercepted)).toBeNull();
        expect(seekInterceptor?.(seekPassThrough)).toBe(seekPassThrough);
        expect(onSeek).toHaveBeenNthCalledWith(1, 120);
        expect(onSeek).toHaveBeenNthCalledWith(2, 0);

        onEditTracksInfo
            .mockReturnValueOnce(true)
            .mockReturnValueOnce(false)
            .mockReturnValueOnce(true);

        const editMissing = { requestId: 2 };
        const editEmpty = { activeTrackIds: [] };
        const editSelected = { activeTrackIds: [4, 7] };

        expect(editTracksInterceptor?.(editMissing)).toBeNull();
        expect(editTracksInterceptor?.(editEmpty)).toBe(editEmpty);
        expect(editTracksInterceptor?.(editSelected)).toBeNull();
        expect(onEditTracksInfo).toHaveBeenNthCalledWith(1, []);
        expect(onEditTracksInfo).toHaveBeenNthCalledWith(2, []);
        expect(onEditTracksInfo).toHaveBeenNthCalledWith(3, [4, 7]);

        onEditAudioTracks.mockReturnValueOnce(true).mockReturnValueOnce(false);

        const audioReqEn = { language: 'en' };
        const audioReqDefault = { requestId: 9 };

        expect(editAudioInterceptor?.(audioReqEn)).toBeNull();
        expect(editAudioInterceptor?.(audioReqDefault)).toBe(audioReqDefault);
        expect(onEditAudioTracks).toHaveBeenNthCalledWith(1, 'en');
        expect(onEditAudioTracks).toHaveBeenNthCalledWith(2, undefined);

        env.setPlaybackRateValue(1.25);
        onSetPlaybackRate
            .mockReturnValueOnce(true)
            .mockReturnValueOnce(false)
            .mockReturnValueOnce(true);

        const rateExplicit = { playbackRate: 1.5 };
        const rateRelativePass = { relativePlaybackRate: 1.2 };
        const rateRelativeHandled = {
            playbackRate: 0,
            relativePlaybackRate: 2
        };
        const rateInvalid = { playbackRate: -1, relativePlaybackRate: 0 };

        expect(setRateInterceptor?.(rateExplicit)).toBeNull();
        expect(setRateInterceptor?.(rateRelativePass)).toBe(rateRelativePass);
        expect(setRateInterceptor?.(rateRelativeHandled)).toBeNull();
        expect(setRateInterceptor?.(rateInvalid)).toBe(rateInvalid);
        expect(onSetPlaybackRate).toHaveBeenNthCalledWith(1, 1.5);
        expect(onSetPlaybackRate).toHaveBeenNthCalledWith(2, 1.5);
        expect(onSetPlaybackRate).toHaveBeenNthCalledWith(3, 2.5);

        const transferState = createTransferState();

        onStoreSession
            .mockReturnValueOnce(null)
            .mockReturnValueOnce(transferState)
            .mockReturnValueOnce(transferState)
            .mockReturnValueOnce(transferState);

        const storeNullRes = { sessionState: {} };
        const storeFreshRes: { sessionState: { customData?: unknown } } = {
            sessionState: {}
        };
        const storeMergeRes: { sessionState: { customData?: unknown } } = {
            sessionState: { customData: { existing: 'keep' } }
        };
        const storeMissingStateRes = {};

        expect(sessionStateInterceptor?.(storeNullRes)).toBe(storeNullRes);
        expect(storeNullRes.sessionState).toStrictEqual({});

        expect(sessionStateInterceptor?.(storeFreshRes)).toBe(storeFreshRes);
        expect(storeFreshRes.sessionState.customData).toStrictEqual({
            jellyfinTransfer: transferState
        });

        expect(sessionStateInterceptor?.(storeMergeRes)).toBe(storeMergeRes);
        expect(storeMergeRes.sessionState.customData).toStrictEqual({
            existing: 'keep',
            jellyfinTransfer: transferState
        });

        expect(sessionStateInterceptor?.(storeMissingStateRes)).toBe(
            storeMissingStateRes
        );

        const invalidResumePayloads: readonly unknown[] = [
            {},
            { sessionState: null },
            { sessionState: {} },
            { sessionState: { customData: [] } },
            { sessionState: { customData: { jellyfinTransfer: null } } },
            {
                sessionState: {
                    customData: {
                        jellyfinTransfer: {
                            auth: null,
                            preferences: {},
                            queueItems: []
                        }
                    }
                }
            },
            {
                sessionState: {
                    customData: {
                        jellyfinTransfer: {
                            auth: transferState.auth,
                            preferences: {},
                            queueItems: 'not-array'
                        }
                    }
                }
            },
            {
                sessionState: {
                    customData: {
                        jellyfinTransfer: {
                            auth: transferState.auth,
                            preferences: [],
                            queueItems: []
                        }
                    }
                }
            },
            {
                sessionState: {
                    customData: {
                        jellyfinTransfer: {
                            ...transferState,
                            auth: { ...transferState.auth, accessToken: '' }
                        }
                    }
                }
            },
            {
                sessionState: {
                    customData: {
                        jellyfinTransfer: {
                            ...transferState,
                            auth: { ...transferState.auth, clientVersion: '' }
                        }
                    }
                }
            },
            {
                sessionState: {
                    customData: {
                        jellyfinTransfer: {
                            ...transferState,
                            auth: { ...transferState.auth, deviceId: '' }
                        }
                    }
                }
            },
            {
                sessionState: {
                    customData: {
                        jellyfinTransfer: {
                            ...transferState,
                            auth: { ...transferState.auth, deviceName: '' }
                        }
                    }
                }
            },
            {
                sessionState: {
                    customData: {
                        jellyfinTransfer: {
                            ...transferState,
                            auth: { ...transferState.auth, serverAddress: '' }
                        }
                    }
                }
            },
            {
                sessionState: {
                    customData: {
                        jellyfinTransfer: {
                            ...transferState,
                            auth: {
                                ...transferState.auth,
                                serverAddress: 'javascript:alert(1)'
                            }
                        }
                    }
                }
            },
            {
                sessionState: {
                    customData: {
                        jellyfinTransfer: {
                            ...transferState,
                            auth: {
                                ...transferState.auth,
                                serverAddress: 'data:text/plain,x'
                            }
                        }
                    }
                }
            },
            {
                sessionState: {
                    customData: {
                        jellyfinTransfer: {
                            ...transferState,
                            auth: {
                                ...transferState.auth,
                                serverAddress: 'file:///etc/passwd'
                            }
                        }
                    }
                }
            },
            {
                sessionState: {
                    customData: {
                        jellyfinTransfer: {
                            ...transferState,
                            auth: {
                                ...transferState.auth,
                                serverAddress: 'not-a-valid-url'
                            }
                        }
                    }
                }
            },
            {
                sessionState: {
                    customData: {
                        jellyfinTransfer: {
                            ...transferState,
                            currentIndex: Number.NaN
                        }
                    }
                }
            },
            {
                sessionState: {
                    customData: {
                        jellyfinTransfer: {
                            ...transferState,
                            playbackRate: 0
                        }
                    }
                }
            },
            {
                sessionState: {
                    customData: {
                        jellyfinTransfer: {
                            ...transferState,
                            playbackRate: Number.NaN
                        }
                    }
                }
            },
            {
                sessionState: {
                    customData: {
                        jellyfinTransfer: {
                            ...transferState,
                            repeatMode: 'InvalidMode'
                        }
                    }
                }
            },
            {
                sessionState: {
                    customData: {
                        jellyfinTransfer: {
                            ...transferState,
                            startPositionTicks: -10
                        }
                    }
                }
            },
            {
                sessionState: {
                    customData: {
                        jellyfinTransfer: {
                            ...transferState,
                            startPositionTicks: Number.POSITIVE_INFINITY
                        }
                    }
                }
            }
        ];

        for (const payload of invalidResumePayloads) {
            expect(resumeSessionInterceptor?.(payload)).toBe(payload);
        }

        expect(onResumeSession).not.toHaveBeenCalled();

        onResumeSession
            .mockReturnValueOnce(true)
            .mockReturnValueOnce(false)
            .mockReturnValueOnce(true);

        const validResumeHandled = {
            sessionState: {
                customData: {
                    jellyfinTransfer: {
                        ...transferState,
                        queueItems: [{ Id: 'item-a' }, null, 'bad', [1]],
                        repeatMode: 'RepeatNone'
                    }
                }
            }
        };
        const validResumePassThrough = {
            sessionState: {
                customData: {
                    jellyfinTransfer: {
                        ...transferState,
                        repeatMode: 'RepeatOne'
                    }
                }
            }
        };
        const validResumeAll = {
            sessionState: {
                customData: {
                    jellyfinTransfer: transferState
                }
            }
        };

        expect(resumeSessionInterceptor?.(validResumeHandled)).toBeNull();
        expect(resumeSessionInterceptor?.(validResumePassThrough)).toBe(
            validResumePassThrough
        );
        expect(resumeSessionInterceptor?.(validResumeAll)).toBeNull();
        expect(onResumeSession).toHaveBeenNthCalledWith(1, {
            ...transferState,
            queueItems: [{ Id: 'item-a' }],
            repeatMode: 'RepeatNone'
        });

        const stopReq = { requestId: 3 };

        expect(stopInterceptor?.(stopReq)).toBe(stopReq);
        expect(onStop).toHaveBeenCalledTimes(1);

        const queueNoJump = { requestId: 4 };
        const queueZeroJump = { jump: 0 };

        expect(queueUpdateInterceptor?.(queueNoJump)).toBe(queueNoJump);
        expect(queueUpdateInterceptor?.(queueZeroJump)).toBe(queueZeroJump);
        expect(onQueueJump).not.toHaveBeenCalled();

        onQueueJump
            .mockReturnValueOnce(true)
            .mockReturnValueOnce(false)
            .mockReturnValueOnce(true);

        const queueNext = { jump: 1 };
        const queuePrev = { jump: -1 };
        const queueSkipTwo = { jump: 2 };

        expect(queueUpdateInterceptor?.(queueNext)).toBeNull();
        expect(queueUpdateInterceptor?.(queuePrev)).toBe(queuePrev);
        expect(queueUpdateInterceptor?.(queueSkipTwo)).toBeNull();
        expect(onQueueJump).toHaveBeenNthCalledWith(1, 1);
        expect(onQueueJump).toHaveBeenNthCalledWith(2, -1);
        expect(onQueueJump).toHaveBeenNthCalledWith(3, 2);

        cleanup();

        expect(env.interceptors.get('SEEK')).toBeNull();
        expect(env.interceptors.get('EDIT_TRACKS_INFO')).toBeNull();
        expect(env.interceptors.get('EDIT_AUDIO_TRACKS')).toBeNull();
        expect(env.interceptors.get('SET_PLAYBACK_RATE')).toBeNull();
        expect(env.interceptors.get('SESSION_STATE')).toBeNull();
        expect(env.interceptors.get('RESUME_SESSION')).toBeNull();
        expect(env.interceptors.get('STOP')).toBeNull();
        expect(env.interceptors.get('QUEUE_UPDATE')).toBeNull();

        const minimalCleanup = runtime.installInterceptors({
            onEditTracksInfo: () => false,
            onQueueJump: () => false,
            onSeek: () => false,
            onStop: vi.fn()
        });
        const passAudio = { language: 'es' };
        const passRate = { playbackRate: 1.5 };
        const passStore = { sessionState: {} };
        const passResume = {
            sessionState: { customData: { jellyfinTransfer: transferState } }
        };

        expect(env.interceptors.get('EDIT_AUDIO_TRACKS')?.(passAudio)).toBe(
            passAudio
        );
        expect(env.interceptors.get('SET_PLAYBACK_RATE')?.(passRate)).toBe(
            passRate
        );
        expect(env.interceptors.get('SESSION_STATE')?.(passStore)).toBe(
            passStore
        );
        expect(env.interceptors.get('RESUME_SESSION')?.(passResume)).toBe(
            passResume
        );

        minimalCleanup();
    });

    test('subscribes to all 9 CAF player events including RATE_CHANGE, normalizes error/finished payloads, and unsubscribes cleanly', () => {
        const env = installMockCaf();
        const runtime = createCafRuntime();

        const onRateChange = vi.fn();
        const callbacks: CastPlayerEventCallbacks = {
            onBuffering: vi.fn(),
            onError: vi.fn(),
            onLoadComplete: vi.fn(),
            onMediaFinished: vi.fn(),
            onPaused: vi.fn(),
            onPlaying: vi.fn(),
            onRateChange,
            onTimeUpdate: vi.fn()
        };

        const unsubscribe = runtime.subscribePlayerEvents(callbacks);

        env.setCurrentTimeSec(15.5);
        env.setPlaybackRateValue(1.5);
        env.dispatchPlayerEvent('BUFFERING');
        env.dispatchPlayerEvent('PLAYER_LOADING');
        env.dispatchPlayerEvent('PLAYING');
        env.dispatchPlayerEvent('PAUSE');
        env.dispatchPlayerEvent('RATE_CHANGE');
        env.dispatchPlayerEvent('TIME_UPDATE');
        env.dispatchPlayerEvent('PLAYER_LOAD_COMPLETE');

        expect(callbacks.onBuffering).toHaveBeenCalledTimes(2);
        expect(callbacks.onPlaying).toHaveBeenCalledWith(15.5);
        expect(callbacks.onPaused).toHaveBeenCalledWith(15.5);
        expect(onRateChange).toHaveBeenCalledWith(1.5, 15.5);
        expect(callbacks.onTimeUpdate).toHaveBeenCalledWith(15.5);
        expect(callbacks.onLoadComplete).toHaveBeenCalledTimes(1);

        env.setCurrentTimeSec(22);
        env.dispatchPlayerEvent('ERROR', {
            detailedErrorCode: 904,
            severity: 1
        });
        env.dispatchPlayerEvent('ERROR', {
            reason: 'MEDIA_ERR_DECODE',
            severity: 2
        });
        env.dispatchPlayerEvent('ERROR', {
            detailedErrorCode: null,
            reason: { unexpected: true }
        });
        env.dispatchPlayerEvent('ERROR', null);

        expect(callbacks.onError).toHaveBeenNthCalledWith(1, {
            currentMediaTimeSec: 22,
            detailedErrorCode: '904',
            recoverable: true
        });
        expect(callbacks.onError).toHaveBeenNthCalledWith(2, {
            currentMediaTimeSec: 22,
            detailedErrorCode: 'MEDIA_ERR_DECODE',
            recoverable: false
        });
        expect(callbacks.onError).toHaveBeenNthCalledWith(3, {
            currentMediaTimeSec: 22,
            detailedErrorCode: 'PlaybackError',
            recoverable: false
        });
        expect(callbacks.onError).toHaveBeenNthCalledWith(4, {
            currentMediaTimeSec: 22,
            detailedErrorCode: 'PlaybackError',
            recoverable: false
        });

        env.setCurrentTimeSec(88);
        env.setMediaInformation({ customData: { playSessionId: 'ps-99' } });
        env.dispatchPlayerEvent('MEDIA_FINISHED', {
            currentMediaTime: 120.25,
            endedReason: 'END_OF_STREAM'
        });

        env.setMediaInformation({ customData: { playSessionId: '' } });
        env.dispatchPlayerEvent('MEDIA_FINISHED', {
            currentMediaTime: 'bad',
            endedReason: 404
        });

        env.setMediaInformation({ customData: 'not-a-record' });
        env.dispatchPlayerEvent('MEDIA_FINISHED', null);

        env.setMediaInformation(null);
        env.dispatchPlayerEvent('MEDIA_FINISHED', {});

        expect(callbacks.onMediaFinished).toHaveBeenNthCalledWith(1, {
            currentMediaTimeSec: 120.25,
            endedReason: 'END_OF_STREAM',
            playSessionId: 'ps-99'
        });
        expect(callbacks.onMediaFinished).toHaveBeenNthCalledWith(2, {
            currentMediaTimeSec: 88,
            endedReason: 'STOPPED',
            playSessionId: null
        });
        expect(callbacks.onMediaFinished).toHaveBeenNthCalledWith(3, {
            currentMediaTimeSec: 88,
            endedReason: 'STOPPED',
            playSessionId: null
        });
        expect(callbacks.onMediaFinished).toHaveBeenNthCalledWith(4, {
            currentMediaTimeSec: 88,
            endedReason: 'STOPPED',
            playSessionId: null
        });

        unsubscribe();

        for (const eventType of [
            'BUFFERING',
            'PLAYER_LOADING',
            'LOADED_DATA',
            'PLAYING',
            'PAUSE',
            'RATE_CHANGE',
            'TIME_UPDATE',
            'PLAYER_LOAD_COMPLETE',
            'ERROR',
            'MEDIA_FINISHED'
        ]) {
            expect(env.playerListeners.get(eventType)?.size ?? 0).toBe(0);
        }

        env.dispatchPlayerEvent('PLAYING');
        expect(callbacks.onPlaying).toHaveBeenCalledTimes(1);

        const unsubWithoutRate = runtime.subscribePlayerEvents({
            onBuffering: vi.fn(),
            onError: vi.fn(),
            onLoadComplete: vi.fn(),
            onMediaFinished: vi.fn(),
            onPaused: vi.fn(),
            onPlaying: vi.fn(),
            onTimeUpdate: vi.fn()
        });

        env.dispatchPlayerEvent('RATE_CHANGE');
        unsubWithoutRate();
    });

    test('handles CAF BUFFERING isBuffering toggles, ignores zero-rate Shaka buffering blips, and syncs first decoded frame via requestVideoFrameCallback', () => {
        const env = installMockCaf();
        const runtime = createCafRuntime();
        const onBuffering = vi.fn();
        const onLoadComplete = vi.fn();
        const onPlaying = vi.fn();
        const onRateChange = vi.fn();

        const unsubscribe = runtime.subscribePlayerEvents({
            onBuffering,
            onError: vi.fn(),
            onLoadComplete,
            onMediaFinished: vi.fn(),
            onPaused: vi.fn(),
            onPlaying,
            onRateChange,
            onTimeUpdate: vi.fn()
        });

        env.setCurrentTimeSec(1.25);

        // isBuffering: true -> buffering; isBuffering: false while not paused/idle -> playing
        env.setPlayerState('BUFFERING');
        env.dispatchPlayerEvent('BUFFERING', { isBuffering: true });
        expect(onBuffering).toHaveBeenCalledTimes(1);
        expect(onPlaying).toHaveBeenCalledTimes(0);

        env.dispatchPlayerEvent('BUFFERING', { isBuffering: false });
        expect(onPlaying).toHaveBeenCalledTimes(1);
        expect(onPlaying).toHaveBeenLastCalledWith(1.25);

        // isBuffering: false while PAUSED or IDLE does not spuriously emit onPlaying
        // and isBuffering: true while PAUSED does not hijack paused state into buffering
        env.setPlayerState('PAUSED');
        env.dispatchPlayerEvent('BUFFERING', { isBuffering: true });
        expect(onBuffering).toHaveBeenCalledTimes(1);
        env.dispatchPlayerEvent('BUFFERING', { isBuffering: false });
        env.setPlayerState('IDLE');
        env.dispatchPlayerEvent('BUFFERING', { isBuffering: false });
        expect(onPlaying).toHaveBeenCalledTimes(1);

        // Shaka's internal playbackRate = 0 / NaN buffering pause is ignored on RATE_CHANGE
        env.setPlaybackRateValue(0);
        env.dispatchPlayerEvent('RATE_CHANGE');
        env.setPlaybackRateValue(Number.NaN);
        env.dispatchPlayerEvent('RATE_CHANGE');
        expect(onRateChange).not.toHaveBeenCalled();

        // Missing document, missing <cast-media-player>, missing getMediaElement, and missing rVFC degrade safely
        env.dispatchPlayerEvent('LOADED_DATA');

        let queriedPlayer: unknown = null;

        vi.stubGlobal('document', {
            getElementById: (): unknown => null,
            querySelector: (): unknown => queriedPlayer
        });

        env.dispatchPlayerEvent('LOADED_DATA');

        queriedPlayer = {};
        env.dispatchPlayerEvent('LOADED_DATA');

        queriedPlayer = {
            getMediaElement: (): { paused: boolean } => ({ paused: false })
        };
        env.dispatchPlayerEvent('LOADED_DATA');

        // <cast-media-player> with requestVideoFrameCallback fires onPlaying on Frame #1 vsync
        let nextFrameId = 10;
        const frameQueue: (() => void)[] = [];
        const cancelVideoFrameCallback = vi.fn<(id: number) => void>(() => {
            frameQueue.length = 0;
        });
        const requestVideoFrameCallback = vi.fn<
            (listener: () => void) => number
        >((listener) => {
            frameQueue.push(listener);
            nextFrameId += 1;

            return nextFrameId;
        });
        const videoWithRvfc = {
            cancelVideoFrameCallback,
            paused: false,
            requestVideoFrameCallback
        };

        queriedPlayer = {
            getMediaElement: (): typeof videoWithRvfc => videoWithRvfc
        };

        env.setPlayerState('PLAYING');
        env.setCurrentTimeSec(0.04);
        env.dispatchPlayerEvent('LOADED_DATA');
        expect(requestVideoFrameCallback).toHaveBeenCalledTimes(1);
        frameQueue.pop()?.();
        expect(onPlaying).toHaveBeenCalledTimes(2);
        expect(onPlaying).toHaveBeenLastCalledWith(0.04);

        // When video is paused or CAF is PAUSED/IDLE when rVFC fires, ignore it
        videoWithRvfc.paused = true;
        env.dispatchPlayerEvent('PLAYER_LOAD_COMPLETE');
        expect(onLoadComplete).toHaveBeenCalledTimes(1);
        frameQueue.pop()?.();
        expect(onPlaying).toHaveBeenCalledTimes(2);

        videoWithRvfc.paused = false;
        env.setPlayerState('PAUSED');
        env.dispatchPlayerEvent('LOADED_DATA');
        frameQueue.pop()?.();
        expect(onPlaying).toHaveBeenCalledTimes(2);

        // Re-arming or receiving PLAYING / unsubscribe cancels the prior pending rVFC handle
        env.setPlayerState('PLAYING');
        env.dispatchPlayerEvent('LOADED_DATA');

        const firstHandle = nextFrameId;

        env.dispatchPlayerEvent('PLAYER_LOAD_COMPLETE');

        expect(cancelVideoFrameCallback).toHaveBeenCalledWith(firstHandle);

        const secondHandle = nextFrameId;

        env.dispatchPlayerEvent('PLAYING');

        expect(cancelVideoFrameCallback).toHaveBeenCalledWith(secondHandle);

        env.dispatchPlayerEvent('LOADED_DATA');

        const thirdHandle = nextFrameId;

        unsubscribe();

        expect(cancelVideoFrameCallback).toHaveBeenCalledWith(thirdHandle);
    });

    test('subscribes to READY, SENDER_CONNECTED, SENDER_DISCONNECTED, SHUTDOWN, and SYSTEM_VOLUME_CHANGED system events and unsubscribes all 5', () => {
        const env = installMockCaf();
        const runtime = createCafRuntime();

        const onSenderConnected = vi.fn();
        const onSenderDisconnected = vi.fn();
        const callbacks: CastSystemEventCallbacks = {
            onReady: vi.fn(),
            onSenderConnected,
            onSenderDisconnected,
            onShutdown: vi.fn(),
            onVolumeChanged: vi.fn()
        };

        const unsubscribe = runtime.subscribeSystemEvents(callbacks);

        env.dispatchSystemEvent('ready');
        env.setSenders([{ id: 'sender-1' }]);
        env.dispatchSystemEvent('senderconnected');
        env.setSenders([{ id: 'sender-1' }, { id: 'sender-2' }]);
        env.dispatchSystemEvent('senderconnected');
        env.setSenders([{ id: 'sender-1' }]);
        env.dispatchSystemEvent('senderdisconnected');
        env.setSenders([]);
        env.dispatchSystemEvent('senderdisconnected');
        env.dispatchSystemEvent('shutdown');
        env.dispatchSystemEvent('systemvolumechanged', {
            data: { level: 0.65, muted: true }
        });

        env.dispatchSystemEvent('systemvolumechanged', null);
        env.dispatchSystemEvent('systemvolumechanged', { data: null });
        env.dispatchSystemEvent('systemvolumechanged', {
            data: { level: 'loud', muted: false }
        });
        env.dispatchSystemEvent('systemvolumechanged', {
            data: { level: 0.5, muted: 'yes' }
        });

        expect(callbacks.onReady).toHaveBeenCalledTimes(1);
        expect(onSenderConnected).toHaveBeenNthCalledWith(1, 1);
        expect(onSenderConnected).toHaveBeenNthCalledWith(2, 2);
        expect(onSenderDisconnected).toHaveBeenNthCalledWith(1, 1);
        expect(onSenderDisconnected).toHaveBeenNthCalledWith(2, 0);
        expect(callbacks.onShutdown).toHaveBeenCalledTimes(1);
        expect(callbacks.onVolumeChanged).toHaveBeenCalledTimes(1);
        expect(callbacks.onVolumeChanged).toHaveBeenCalledWith(0.65, true);

        unsubscribe();

        expect(env.systemListeners.get('ready')?.size ?? 0).toBe(0);
        expect(env.systemListeners.get('senderconnected')?.size ?? 0).toBe(0);
        expect(env.systemListeners.get('senderdisconnected')?.size ?? 0).toBe(
            0
        );
        expect(env.systemListeners.get('shutdown')?.size ?? 0).toBe(0);
        expect(env.systemListeners.get('systemvolumechanged')?.size ?? 0).toBe(
            0
        );

        env.dispatchSystemEvent('ready');
        env.dispatchSystemEvent('senderconnected');
        env.dispatchSystemEvent('senderdisconnected');
        env.dispatchSystemEvent('shutdown');
        env.dispatchSystemEvent('systemvolumechanged', {
            data: { level: 0.2, muted: false }
        });

        expect(callbacks.onReady).toHaveBeenCalledTimes(1);
        expect(onSenderConnected).toHaveBeenCalledTimes(2);
        expect(onSenderDisconnected).toHaveBeenCalledTimes(2);
        expect(callbacks.onShutdown).toHaveBeenCalledTimes(1);
        expect(callbacks.onVolumeChanged).toHaveBeenCalledTimes(1);

        const unsubMinimal = runtime.subscribeSystemEvents({
            onReady: vi.fn(),
            onShutdown: vi.fn(),
            onVolumeChanged: vi.fn()
        });

        env.setSenders([{ id: 'sender-a' }]);
        expect(() => {
            env.dispatchSystemEvent('senderconnected');
            env.dispatchSystemEvent('senderdisconnected');
        }).not.toThrow();
        unsubMinimal();
    });

    test('reports connected sender count and device UI capabilities safely across edge cases', () => {
        const env = installMockCaf();
        const runtime = createCafRuntime();

        expect(runtime.getConnectedSenderCount).toBeTypeOf('function');
        expect(runtime.getDeviceUiCapabilities).toBeTypeOf('function');

        env.setSenders([]);
        expect(runtime.getConnectedSenderCount?.()).toBe(0);

        env.setSenders([{ id: 'sender-1' }, { id: 'sender-2' }]);
        expect(runtime.getConnectedSenderCount?.()).toBe(2);

        env.setSendersProvider(() => null);
        expect(runtime.getConnectedSenderCount?.()).toBe(0);

        env.setSendersProvider(() => undefined);
        expect(runtime.getConnectedSenderCount?.()).toBe(0);

        env.setSendersProvider(() => {
            throw new Error('CAF context not ready');
        });
        expect(runtime.getConnectedSenderCount?.()).toBe(0);

        env.setDeviceCapabilities({
            cast_lite_only: true,
            dpad_input_supported: true,
            touch_input_supported: true
        });

        const allEnabled = runtime.getDeviceUiCapabilities?.();

        expect(allEnabled).toStrictEqual({
            castLiteOnly: true,
            dpadInputSupported: true,
            touchInputSupported: true
        });
        expect(Object.isFrozen(allEnabled)).toBe(true);

        env.setDeviceCapabilities({
            dpad_input_supported: true
        });
        expect(runtime.getDeviceUiCapabilities?.()).toStrictEqual({
            castLiteOnly: false,
            dpadInputSupported: true,
            touchInputSupported: false
        });

        env.setDeviceCapabilities(null);
        expect(runtime.getDeviceUiCapabilities?.()).toStrictEqual({
            castLiteOnly: false,
            dpadInputSupported: false,
            touchInputSupported: false
        });

        env.setDeviceCapabilities(undefined);
        expect(runtime.getDeviceUiCapabilities?.()).toStrictEqual({
            castLiteOnly: false,
            dpadInputSupported: false,
            touchInputSupported: false
        });
    });

    test('forwards custom messages, senders, all 10 device capabilities, 5-param display checks, and player commands', () => {
        const env = installMockCaf();
        const runtime = createCafRuntime();

        const received: CastCustomMessageEvent[] = [];
        const unsubscribe = runtime.addCustomMessageListener(
            'urn:x-cast:com.connectsdk',
            (event) => {
                received.push(event);
            }
        );

        env.dispatchCustomMessage('urn:x-cast:com.connectsdk', {
            data: { command: 'Identify' },
            senderId: 'sender-a'
        });
        env.dispatchCustomMessage('urn:x-cast:com.connectsdk', {
            data: '{"command":"Stop"}'
        });

        expect(received).toStrictEqual([
            { data: { command: 'Identify' }, senderId: 'sender-a' },
            { data: '{"command":"Stop"}', senderId: undefined }
        ]);

        unsubscribe();
        env.dispatchCustomMessage('urn:x-cast:com.connectsdk', {
            data: { command: 'Ignored' },
            senderId: 'sender-b'
        });
        expect(received).toHaveLength(2);

        const outgoing: BusMessage = { message: 'ok', type: 'error' };

        runtime.sendCustomMessage('urn:x-cast:com.connectsdk', outgoing);
        expect(env.mocks.sendCustomMessage).toHaveBeenCalledWith(
            'urn:x-cast:com.connectsdk',
            undefined,
            outgoing
        );

        env.setSenders([]);
        expect(runtime.getPrimarySenderId()).toBeNull();
        env.setSenders([{ id: 'sender-first' }, { id: 'sender-second' }]);
        expect(runtime.getPrimarySenderId()).toBe('sender-first');

        env.setDeviceCapabilities({
            cast_lite_only: true,
            display_supported: true,
            dpad_input_supported: true,
            hi_res_audio_supported: true,
            is_dolby_atmos_supported: true,
            is_dv_supported: true,
            is_group: true,
            is_hdr_supported: true,
            sleep_timer_overlay_supported: true,
            touch_input_supported: true
        });
        expect(runtime.getRawDeviceCapabilities()).toStrictEqual({
            castLiteOnly: true,
            displaySupported: true,
            dolbyAtmosSupported: true,
            dpadInputSupported: true,
            dvSupported: true,
            hdrSupported: true,
            hiResAudioSupported: true,
            isGroup: true,
            sleepTimerOverlaySupported: true,
            touchInputSupported: true
        });

        env.setDeviceCapabilities({
            display_supported: true,
            hi_res_audio_supported: false,
            is_dolby_atmos_supported: true,
            is_dv_supported: false,
            is_hdr_supported: true
        });
        expect(runtime.getRawDeviceCapabilities()).toStrictEqual({
            castLiteOnly: false,
            displaySupported: true,
            dolbyAtmosSupported: true,
            dpadInputSupported: false,
            dvSupported: false,
            hdrSupported: true,
            hiResAudioSupported: false,
            isGroup: false,
            sleepTimerOverlaySupported: false,
            touchInputSupported: false
        });

        env.setDeviceCapabilities(null);
        expect(runtime.getRawDeviceCapabilities()).toStrictEqual({
            castLiteOnly: false,
            displaySupported: false,
            dolbyAtmosSupported: false,
            dpadInputSupported: false,
            dvSupported: false,
            hdrSupported: false,
            hiResAudioSupported: false,
            isGroup: false,
            sleepTimerOverlaySupported: false,
            touchInputSupported: false
        });

        env.setDeviceCapabilities(undefined);
        expect(runtime.getRawDeviceCapabilities()).toStrictEqual({
            castLiteOnly: false,
            displaySupported: false,
            dolbyAtmosSupported: false,
            dpadInputSupported: false,
            dvSupported: false,
            hdrSupported: false,
            hiResAudioSupported: false,
            isGroup: false,
            sleepTimerOverlaySupported: false,
            touchInputSupported: false
        });

        env.mocks.canDisplayType
            .mockReturnValueOnce(true)
            .mockReturnValueOnce(false);
        expect(
            runtime.canDisplayType('video/mp4', 'avc1.640029', 1920, 1080, 60)
        ).toBe(true);
        expect(runtime.canDisplayType('video/webm', 'av01.0.04M.08')).toBe(
            false
        );
        expect(env.mocks.canDisplayType).toHaveBeenNthCalledWith(
            1,
            'video/mp4',
            'avc1.640029',
            1920,
            1080,
            60
        );
        expect(env.mocks.canDisplayType).toHaveBeenNthCalledWith(
            2,
            'video/webm',
            'av01.0.04M.08',
            undefined,
            undefined,
            undefined
        );

        env.setCurrentTimeSec(305.5);
        expect(runtime.getCurrentTimeSec()).toBe(305.5);

        runtime.play();
        runtime.pause();
        runtime.seek(180);
        runtime.stop();

        expect(env.mocks.play).toHaveBeenCalledTimes(1);
        expect(env.mocks.pause).toHaveBeenCalledTimes(1);
        expect(env.mocks.seek).toHaveBeenCalledWith(180);
        expect(env.mocks.stop).toHaveBeenCalledTimes(1);
    });

    test('dynamically updates PlaybackConfig.autoResumeDuration before and after start() while ignoring invalid values', () => {
        const env = installMockCaf();
        const runtime = createCafRuntime();

        runtime.setAutoResumeDuration(2);
        runtime.setAutoResumeDuration(0);
        runtime.setAutoResumeDuration(-4);
        runtime.setAutoResumeDuration(Number.NaN);
        runtime.setAutoResumeDuration(Number.POSITIVE_INFINITY);

        runtime.start();
        expect(env.getStartOptions()?.playbackConfig?.autoResumeDuration).toBe(
            2
        );

        runtime.setAutoResumeDuration(5);
        expect(env.getStartOptions()?.playbackConfig?.autoResumeDuration).toBe(
            5
        );

        runtime.setAutoResumeDuration(2);
        expect(env.getStartOptions()?.playbackConfig?.autoResumeDuration).toBe(
            2
        );

        runtime.setAutoResumeDuration(0);
        runtime.setAutoResumeDuration(-1);
        runtime.setAutoResumeDuration(Number.NaN);
        expect(env.getStartOptions()?.playbackConfig?.autoResumeDuration).toBe(
            2
        );
    });

    test('normalizes CAF playerManager.getStats() telemetry and returns null when unavailable or throwing', () => {
        const env = installMockCaf();
        const runtime = createCafRuntime();

        env.setStatsProvider(() => ({
            decodedFrames: 1200,
            droppedFrames: 0,
            estimatedBandwidth: 25_000_000,
            height: 2160,
            stallsDetected: 1,
            streamBandwidth: 18_500_000,
            width: 3840
        }));

        const full = runtime.getPlaybackTelemetry();

        expect(full).toStrictEqual({
            decodedFrames: 1200,
            droppedFrames: 0,
            estimatedBandwidthBps: 25_000_000,
            height: 2160,
            stallsDetected: 1,
            streamBandwidthBps: 18_500_000,
            width: 3840
        });
        expect(Object.isFrozen(full)).toBe(true);

        env.setStatsProvider(() => ({
            decodedFrames: Number.NaN,
            droppedFrames: Number.POSITIVE_INFINITY,
            estimatedBandwidth: 'fast',
            height: undefined,
            stallsDetected: null,
            streamBandwidth: Number.NEGATIVE_INFINITY,
            width: 1920
        }));
        expect(runtime.getPlaybackTelemetry()).toStrictEqual({
            decodedFrames: null,
            droppedFrames: null,
            estimatedBandwidthBps: null,
            height: null,
            stallsDetected: null,
            streamBandwidthBps: null,
            width: 1920
        });

        env.setStatsProvider(() => null);
        expect(runtime.getPlaybackTelemetry()).toBeNull();

        env.setStatsProvider(() => undefined);
        expect(runtime.getPlaybackTelemetry()).toBeNull();

        env.setStatsProvider(() => 'not-stats');
        expect(runtime.getPlaybackTelemetry()).toBeNull();

        env.setStatsProvider(() => {
            throw new Error('Stats unavailable before load');
        });
        expect(runtime.getPlaybackTelemetry()).toBeNull();
    });

    test('synchronizes Cast QueueManager preserving current item for QUEUE_PREV and full order when idle', () => {
        const env = installMockCaf();
        const runtime = createCafRuntime();

        const syncItems: readonly CastQueueSyncItem[] = [
            {
                contentId: 'https://jf.example/Videos/1/stream.mp4',
                contentType: 'video/mp4',
                itemId: 101,
                metadata: {
                    kind: 'movie',
                    posterUrl: 'https://jf.example/img/1.jpg',
                    releaseDate: '2024-01-01',
                    subtitle: 'PG-13',
                    title: 'Movie One'
                }
            },
            {
                contentId: 'https://jf.example/Videos/2/stream.mp4',
                contentType: 'video/mp4',
                itemId: 102,
                metadata: {
                    episode: 3,
                    kind: 'tvShow',
                    posterUrl: null,
                    season: 1,
                    seriesTitle: 'Show A',
                    title: 'Episode Three'
                }
            },
            {
                contentId: 'https://jf.example/Audio/3/stream.mp3',
                contentType: 'audio/mpeg',
                itemId: 103,
                metadata: {
                    artist: 'Artist Z',
                    kind: 'music',
                    posterUrl: null,
                    title: 'Track Three'
                }
            }
        ];

        env.setQueueManagerAvailable(false);
        runtime.syncQueue(syncItems, 0);
        expect(env.getRemovedQueueIdBatches()).toHaveLength(0);
        expect(env.getInsertedQueueBatches()).toHaveLength(0);

        env.setQueueManagerAvailable(true);
        env.setCurrentQueueItem({ itemId: 500 });
        env.setExistingQueueItems([
            { itemId: 11 },
            { itemId: undefined },
            { itemId: 500 },
            { itemId: 12 }
        ]);
        runtime.syncQueue(syncItems, 1);

        expect(env.getRemovedQueueIdBatches()).toStrictEqual([[11, 12]]);
        expect(env.getInsertedQueueBatches()).toHaveLength(2);
        expect(env.getInsertedQueueBatches()[0]?.insertBefore).toBe(500);
        expect(env.getInsertedQueueBatches()[0]?.items).toHaveLength(1);
        expect(env.getInsertedQueueBatches()[0]?.items[0]?.itemId).toBe(101);
        expect(
            env.getInsertedQueueBatches()[0]?.items[0]?.media?.metadata
        ).toBeInstanceOf(MockMovieMediaMetadata);
        expect(env.getInsertedQueueBatches()[1]?.insertBefore).toBeUndefined();
        expect(env.getInsertedQueueBatches()[1]?.items).toHaveLength(1);
        expect(env.getInsertedQueueBatches()[1]?.items[0]?.itemId).toBe(103);
        expect(
            env.getInsertedQueueBatches()[1]?.items[0]?.media?.metadata
        ).toBeInstanceOf(MockMusicTrackMediaMetadata);

        env.setExistingQueueItems([{ itemId: 500 }]);
        runtime.syncQueue(syncItems, -5);
        expect(env.getRemovedQueueIdBatches()).toHaveLength(1);
        expect(env.getInsertedQueueBatches()).toHaveLength(3);
        expect(env.getInsertedQueueBatches()[2]?.insertBefore).toBeUndefined();
        expect(
            env.getInsertedQueueBatches()[2]?.items.map((item) => item.itemId)
        ).toStrictEqual([102, 103]);

        runtime.syncQueue(syncItems, 99);
        expect(env.getInsertedQueueBatches()).toHaveLength(4);
        expect(env.getInsertedQueueBatches()[3]?.insertBefore).toBe(500);
        expect(
            env.getInsertedQueueBatches()[3]?.items.map((item) => item.itemId)
        ).toStrictEqual([101, 102]);

        runtime.syncQueue(syncItems.slice(0, 1), Number.NaN);
        expect(env.getInsertedQueueBatches()).toHaveLength(4);

        env.setCurrentQueueItem(null);
        env.setExistingQueueItems([{ itemId: 101 }, { itemId: 102 }]);
        runtime.syncQueue(syncItems, 1);
        expect(env.getRemovedQueueIdBatches()).toStrictEqual([
            [11, 12],
            [101, 102]
        ]);
        expect(env.getInsertedQueueBatches()).toHaveLength(5);
        expect(env.getInsertedQueueBatches()[4]?.insertBefore).toBeUndefined();
        expect(
            env.getInsertedQueueBatches()[4]?.items.map((item) => item.itemId)
        ).toStrictEqual([101, 102, 103]);
        expect(env.getInsertedQueueBatches()[4]?.items[0]).toBeInstanceOf(
            MockQueueItem
        );
        expect(
            env.getInsertedQueueBatches()[4]?.items[1]?.media?.metadata
        ).toBeInstanceOf(MockTvShowMediaMetadata);

        env.setExistingQueueItems([]);
        runtime.syncQueue(syncItems, 0);
        expect(env.getRemovedQueueIdBatches()).toHaveLength(2);
        expect(env.getInsertedQueueBatches()).toHaveLength(6);

        env.setExistingQueueItems([{ itemId: 101 }, { itemId: 102 }]);
        runtime.syncQueue([], 0);
        expect(env.getRemovedQueueIdBatches()).toStrictEqual([
            [11, 12],
            [101, 102],
            [101, 102]
        ]);
        expect(env.getInsertedQueueBatches()).toHaveLength(6);

        env.setExistingQueueItems([]);
        runtime.syncQueue([], 0);
        expect(env.getRemovedQueueIdBatches()).toHaveLength(3);

        // Regression test: inserted queue items must never collide with CAF's active currentItemId
        const collidingFirst: CastQueueSyncItem = {
            contentId: 'https://jf.example/Videos/1/stream.mp4',
            contentType: 'video/mp4',
            itemId: 1,
            metadata: {
                kind: 'movie',
                posterUrl: null,
                title: 'First'
            }
        };
        const collidingSecond: CastQueueSyncItem = {
            contentId: 'https://jf.example/Videos/2/stream.mp4',
            contentType: 'video/mp4',
            itemId: 2,
            metadata: {
                kind: 'movie',
                posterUrl: null,
                title: 'Second'
            }
        };
        const collidingThird: CastQueueSyncItem = {
            contentId: 'https://jf.example/Videos/3/stream.mp4',
            contentType: 'video/mp4',
            itemId: 3,
            metadata: {
                kind: 'movie',
                posterUrl: null,
                title: 'Third'
            }
        };
        const collidingItems: readonly CastQueueSyncItem[] = [
            collidingFirst,
            collidingSecond,
            collidingThird
        ];

        env.setCurrentQueueItem({ itemId: 1 });
        env.setExistingQueueItems([{ itemId: 1 }]);
        runtime.syncQueue(collidingItems, 1);

        const prevCollisionBatch = env.getInsertedQueueBatches().at(-2);
        const nextCollisionBatch = env.getInsertedQueueBatches().at(-1);

        expect(prevCollisionBatch?.insertBefore).toBe(1);
        expect(prevCollisionBatch?.items[0]?.itemId).not.toBe(1);
        expect(prevCollisionBatch?.items[0]?.itemId).toBe(2);
        expect(nextCollisionBatch?.insertBefore).toBeUndefined();
        expect(nextCollisionBatch?.items[0]?.itemId).toBe(3);

        // Multi-collision allocation skips already-used IDs across prevItems
        const reorderedCollidingItems: readonly CastQueueSyncItem[] = [
            collidingSecond,
            collidingFirst,
            collidingThird
        ];

        env.setCurrentQueueItem({ itemId: 1 });
        env.setExistingQueueItems([{ itemId: 1 }]);
        runtime.syncQueue(reorderedCollidingItems, 2);

        const multiCollisionBatch = env.getInsertedQueueBatches().at(-1);

        expect(multiCollisionBatch?.insertBefore).toBe(1);
        expect(
            multiCollisionBatch?.items.map((item) => item.itemId)
        ).toStrictEqual([2, 3]);
    });
});
