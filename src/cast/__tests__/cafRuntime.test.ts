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
import { installCafInterceptors } from '../cafInterceptors';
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
 * Stub HTMLMediaElement base class for instanceof checks in Node.
 */
class FakeHtmlMediaElement {
    public readonly paused = false;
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
    public constructor(url: string) {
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
    public constructor(trackId: number, type: string) {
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
    public autoplay?: boolean;
    public itemId?: number;
    public media?: MockMediaInformation;
    public readonly receivedArgs: readonly unknown[];

    /**
     * Construct a MockQueueItem.
     * @param args - Constructor arguments passed by the caller.
     */
    public constructor(...args: unknown[]) {
        this.receivedArgs = args;

        if (typeof args[0] === 'number') {
            this.itemId = args[0];
        }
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
    readonly setQueueItemsProvider: (provider: (() => unknown) | null) => void;
    readonly setQueueManagerAvailable: (available: boolean) => void;
    readonly setQueueManagerError: (err: Error | null) => void;
    readonly setSenders: (senders: readonly { readonly id: string }[]) => void;
    readonly setSendersProvider: (provider: (() => unknown) | null) => void;
    readonly setStatsProvider: (provider: () => unknown) => void;
    readonly setSystemVolumeProvider: (
        provider: (() => unknown) | undefined
    ) => void;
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
    let queueItemsProvider: (() => unknown) | null = null;
    let queueManagerAvailable = true;
    let queueManagerError: Error | null = null;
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

        if (bucket === undefined) {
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
            activeTrackCalls.push(ids !== null ? [...ids] : null);
        },
        setTextTrackStyle: (style: MockTextTrackStyle): void => {
            appliedStyles.push(style);
        }
    };

    const queueManager = {
        getCurrentItem: (): { readonly itemId?: number } | null =>
            currentQueueItem,
        getItems: (): unknown =>
            queueItemsProvider !== null
                ? queueItemsProvider()
                : [...existingQueueItems],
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
            if (audioManagerError !== null) {
                throw audioManagerError;
            }

            return audioTracksManager;
        },
        getCurrentTimeSec: (): number => currentTimeSec,
        getMediaInformation: ():
            { readonly customData?: unknown } | null | undefined => mediaInfo,
        getPlaybackRate: (): number => playbackRateValue,
        getPlayerState: (): string => playerStateValue,
        getQueueManager: (): typeof queueManager | null => {
            if (queueManagerError !== null) {
                throw queueManagerError;
            }

            return queueManagerAvailable ? queueManager : null;
        },
        getStats: (): unknown => statsProvider(),
        getTextTracksManager: (): typeof textTracksManager => {
            if (textManagerError !== null) {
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

    const context: {
        addCustomMessageListener: (
            namespace: string,
            listener: MockListener
        ) => void;
        addEventListener: (type: string, listener: MockListener) => void;
        canDisplayType: typeof canDisplayType;
        getDeviceCapabilities: () =>
            Readonly<Record<string, boolean>> | null | undefined;
        getPlayerManager: () => typeof playerManager;
        getSenders: () => unknown;
        getSystemVolume?: () => unknown;
        removeCustomMessageListener: (
            namespace: string,
            listener: MockListener
        ) => void;
        removeEventListener: (type: string, listener: MockListener) => void;
        sendCustomMessage: typeof sendCustomMessage;
        setApplicationState: typeof setApplicationState;
        start: (options: MockCastReceiverOptions) => void;
    } = {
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
            sendersProvider !== null ? sendersProvider() : senders,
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
                    LOAD: 'LOAD',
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
        setQueueItemsProvider: (provider): void => {
            queueItemsProvider = provider;
        },
        setQueueManagerAvailable: (available): void => {
            queueManagerAvailable = available;
        },
        setQueueManagerError: (err): void => {
            queueManagerError = err;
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
        setSystemVolumeProvider: (provider): void => {
            if (provider === undefined) {
                delete context.getSystemVolume;
            } else {
                context.getSystemVolume = (): unknown => provider();
            }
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

interface MockNativeVideoOptions {
    readonly currentTime?: number;
    readonly ended?: boolean;
    readonly paused?: boolean;
    readonly playbackRate?: number;
    readonly readyState?: number;
    readonly supportRvfc?: boolean;
}

interface MockNativeVideoHandle {
    readonly dispatch: (type: string) => void;
    readonly element: {
        readonly addEventListener: (type: string, listener: () => void) => void;
        currentTime: number;
        ended: boolean;
        paused: boolean;
        playbackRate?: number;
        readyState?: number;
        readonly removeEventListener: (
            type: string,
            listener: () => void
        ) => void;
        readonly requestVideoFrameCallback?: (listener: () => void) => number;
        readonly tagName: 'VIDEO';
    };
    readonly getListenerCount: (type: string) => number;
    readonly requestVideoFrameCallback: ReturnType<
        typeof vi.fn<(listener: () => void) => number>
    >;
}

/**
 * Create a lightweight DOM `<video id="video-player">` stub with EventTarget and optional rVFC spy.
 * @param options - Initial video element property overrides.
 * @returns MockNativeVideoHandle installed on global `document.getElementById('video-player')`.
 */
function installMockNativeVideo(
    options: MockNativeVideoOptions = {}
): MockNativeVideoHandle {
    const listeners = new Map<string, Set<() => void>>();
    const requestVideoFrameCallback = vi.fn<(listener: () => void) => number>(
        () => 1
    );

    const element: MockNativeVideoHandle['element'] = {
        addEventListener: (type: string, listener: () => void): void => {
            let bucket = listeners.get(type);

            if (bucket === undefined) {
                bucket = new Set();
                listeners.set(type, bucket);
            }

            bucket.add(listener);
        },
        ...(options.supportRvfc !== false ? { requestVideoFrameCallback } : {}),
        currentTime: options.currentTime ?? 0,
        ended: options.ended ?? false,
        paused: options.paused ?? false,
        ...(options.playbackRate !== undefined
            ? { playbackRate: options.playbackRate }
            : {}),
        ...(options.readyState !== undefined
            ? { readyState: options.readyState }
            : {}),
        removeEventListener: (type: string, listener: () => void): void => {
            listeners.get(type)?.delete(listener);
        },
        tagName: 'VIDEO'
    };

    vi.stubGlobal('document', {
        getElementById: (id: string): unknown =>
            id === 'video-player' ? element : null,
        querySelector: (): unknown => null
    });

    return {
        dispatch: (type: string): void => {
            for (const listener of [...(listeners.get(type) ?? [])]) {
                listener();
            }
        },
        element,
        getListenerCount: (type: string): number =>
            listeners.get(type)?.size ?? 0,
        requestVideoFrameCallback
    };
}

afterEach(() => {
    vi.useRealTimers();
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
            { trackId: 2, type: 'TEXT' },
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
        expect(
            env.getActiveTrackCalls()[env.getActiveTrackCalls().length - 1]
        ).toStrictEqual([101]);

        runtime.applyTextTrack(4, createStyleSpec('OUTLINE'), 'pt_BR');
        expect(
            env.getActiveTrackCalls()[env.getActiveTrackCalls().length - 1]
        ).toStrictEqual([103]);

        runtime.applyTextTrack(4, createStyleSpec('OUTLINE'), 'fr');
        expect(
            env.getActiveTrackCalls()[env.getActiveTrackCalls().length - 1]
        ).toStrictEqual([5]);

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
            { trackId: 13, type: 'AUDIO' }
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

    test('installs and cleans up all 9 CAF interceptors including placeholder LOAD cancellation, stream transfer, playback rate, and audio tracks', () => {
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
        const loadInterceptor = env.interceptors.get('LOAD');
        const seekInterceptor = env.interceptors.get('SEEK');
        const editTracksInterceptor = env.interceptors.get('EDIT_TRACKS_INFO');
        const editAudioInterceptor = env.interceptors.get('EDIT_AUDIO_TRACKS');
        const setRateInterceptor = env.interceptors.get('SET_PLAYBACK_RATE');
        const sessionStateInterceptor = env.interceptors.get('SESSION_STATE');
        const resumeSessionInterceptor = env.interceptors.get('RESUME_SESSION');
        const stopInterceptor = env.interceptors.get('STOP');
        const queueUpdateInterceptor = env.interceptors.get('QUEUE_UPDATE');

        expect(loadInterceptor).toBeTypeOf('function');
        expect(seekInterceptor).toBeTypeOf('function');
        expect(editTracksInterceptor).toBeTypeOf('function');
        expect(editAudioInterceptor).toBeTypeOf('function');
        expect(setRateInterceptor).toBeTypeOf('function');
        expect(sessionStateInterceptor).toBeTypeOf('function');
        expect(resumeSessionInterceptor).toBeTypeOf('function');
        expect(stopInterceptor).toBeTypeOf('function');
        expect(queueUpdateInterceptor).toBeTypeOf('function');

        const loadMissingMedia = { requestId: 10 };
        const loadNoCustomData = {
            media: { contentId: 'https://jf.example/a' }
        };
        const loadNonPlaceholder = {
            media: {
                contentId: 'https://jf.example/real.m3u8',
                customData: { jellyfinQueuePlaceholder: false }
            }
        };
        const loadPlaceholder = {
            media: {
                contentId: 'raw-jellyfin-uuid-2',
                customData: { jellyfinQueuePlaceholder: true }
            }
        };

        expect(loadInterceptor?.(loadMissingMedia)).toBe(loadMissingMedia);
        expect(loadInterceptor?.(loadNoCustomData)).toBe(loadNoCustomData);
        expect(loadInterceptor?.(loadNonPlaceholder)).toBe(loadNonPlaceholder);
        expect(env.getRemovedQueueIdBatches()).toHaveLength(0);

        env.setCurrentQueueItem({ itemId: 500 });
        env.setExistingQueueItems([
            { itemId: 500 },
            { itemId: 501 },
            { itemId: 502 }
        ]);
        expect(loadInterceptor?.(loadPlaceholder)).toBeNull();
        expect(env.getRemovedQueueIdBatches()).toStrictEqual([[501, 502]]);

        // Placeholder LOAD still returns null safely when QueueManager is unavailable or throws
        env.setQueueManagerAvailable(false);
        expect(loadInterceptor?.(loadPlaceholder)).toBeNull();
        env.setQueueManagerAvailable(true);
        env.setQueueManagerError(new Error('QueueManager unavailable'));
        expect(loadInterceptor?.(loadPlaceholder)).toBeNull();
        env.setQueueManagerError(null);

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

        expect(env.interceptors.get('LOAD')).toBeNull();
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

    test('handles CAF BUFFERING toggles, ignores zero-rate Shaka blips, and promotes ready <cast-media-player> video without rVFC', () => {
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

        // Without a DOM video element, isBuffering: true -> buffering and isBuffering: false while not paused/idle -> playing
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

        // Start a fresh media load transition before testing CAF LOADED_DATA / PLAYER_LOAD_COMPLETE paths
        env.dispatchPlayerEvent('PLAYER_LOADING');

        // Missing document, missing <cast-media-player>, missing getMediaElement, and missing readyState degrade safely
        env.dispatchPlayerEvent('LOADED_DATA');

        let queriedPlayer: unknown = null;

        vi.stubGlobal('document', {
            getElementById: (): unknown => null,
            querySelector: (): unknown => queriedPlayer
        });

        env.dispatchPlayerEvent('LOADED_DATA');

        queriedPlayer = {};
        env.dispatchPlayerEvent('LOADED_DATA');

        // Lightweight stub without readyState does not prematurely promote on LOADED_DATA,
        // but BUFFERING(false) treats missing readyState as available when actively playing
        const stubVideo = { ended: false, paused: false };

        queriedPlayer = {
            getMediaElement: (): typeof stubVideo => stubVideo
        };
        env.dispatchPlayerEvent('LOADED_DATA');
        expect(onPlaying).toHaveBeenCalledTimes(1);

        env.setPlayerState('BUFFERING');
        env.setCurrentTimeSec(1.5);
        env.dispatchPlayerEvent('BUFFERING', { isBuffering: false });
        expect(onPlaying).toHaveBeenCalledTimes(2);
        expect(onPlaying).toHaveBeenLastCalledWith(1.5);

        // <cast-media-player> video with readyState >= 2 and !paused promotes immediately on LOADED_DATA without calling rVFC
        const requestVideoFrameCallback = vi.fn();
        const readyVideo = {
            ended: false,
            paused: false,
            readyState: 3,
            requestVideoFrameCallback
        };

        queriedPlayer = {
            getMediaElement: (): typeof readyVideo => readyVideo
        };

        env.dispatchPlayerEvent('PLAYER_LOADING');
        env.setPlayerState('PLAYING');
        env.setCurrentTimeSec(0.04);
        env.dispatchPlayerEvent('LOADED_DATA');
        expect(requestVideoFrameCallback).not.toHaveBeenCalled();
        expect(onPlaying).toHaveBeenCalledTimes(3);
        expect(onPlaying).toHaveBeenLastCalledWith(0.04);

        // Once already notified playing, delayed CAF LOADED_DATA is a no-op
        env.dispatchPlayerEvent('LOADED_DATA');
        expect(onPlaying).toHaveBeenCalledTimes(3);

        // Paused or low-readyState video does not promote on PLAYER_LOAD_COMPLETE; ready video promotes immediately
        env.dispatchPlayerEvent('PLAYER_LOADING');
        readyVideo.paused = true;
        env.dispatchPlayerEvent('PLAYER_LOAD_COMPLETE');
        expect(onLoadComplete).toHaveBeenCalledTimes(1);
        expect(onPlaying).toHaveBeenCalledTimes(3);

        readyVideo.paused = false;
        readyVideo.readyState = 1;
        env.dispatchPlayerEvent('LOADED_DATA');
        expect(onPlaying).toHaveBeenCalledTimes(3);

        readyVideo.readyState = 2;
        env.setPlayerState('PAUSED');
        env.dispatchPlayerEvent('PLAYER_LOAD_COMPLETE');
        expect(onLoadComplete).toHaveBeenCalledTimes(2);
        expect(onPlaying).toHaveBeenCalledTimes(4);
        expect(requestVideoFrameCallback).not.toHaveBeenCalled();

        unsubscribe();
    });

    test('suppresses premature CAF BUFFERING(false) during initial seek and startup until <video> reaches readyState >= 2 and !paused, then promotes immediately on native timeupdate/loadeddata/canplay/playing', async () => {
        const env = installMockCaf();
        const runtime = createCafRuntime();
        const video = installMockNativeVideo({
            currentTime: 900,
            paused: true,
            readyState: 1
        });
        const onBuffering = vi.fn();
        const onLoadComplete = vi.fn();
        const onPlaying = vi.fn();

        const unsubscribe = runtime.subscribePlayerEvents({
            onBuffering,
            onError: vi.fn(),
            onLoadComplete,
            onMediaFinished: vi.fn(),
            onPaused: vi.fn(),
            onPlaying,
            onTimeUpdate: vi.fn()
        });

        // Simulate Chrome 90 CastOS initial seek: CAF Zk timer and Shaka fire BUFFERING(false) while readyState === 1 & paused === true
        env.setPlayerState('PLAYING');
        env.setCurrentTimeSec(900);
        env.dispatchPlayerEvent('BUFFERING', { isBuffering: false });
        expect(onPlaying).not.toHaveBeenCalled();

        // Even if video unpauses while still at HAVE_METADATA (readyState === 1), BUFFERING(false) and native events stay suppressed
        video.element.paused = false;
        env.dispatchPlayerEvent('BUFFERING', { isBuffering: false });
        video.dispatch('timeupdate');
        video.dispatch('loadeddata');
        video.dispatch('canplay');
        video.dispatch('playing');
        expect(onPlaying).not.toHaveBeenCalled();

        // Even if readyState >= 2 while video.ended === true, BUFFERING(false) and native events stay suppressed
        video.element.readyState = 4;
        video.element.ended = true;
        env.dispatchPlayerEvent('BUFFERING', { isBuffering: false });
        video.dispatch('timeupdate');
        expect(onPlaying).not.toHaveBeenCalled();

        // Moment <video> reaches readyState >= 2 && !paused && !ended, first native timeupdate promotes immediately (0 ms, no rVFC!)
        video.element.ended = false;
        video.element.readyState = 2;
        video.element.currentTime = 900.04;
        env.setPlayerState('IDLE');
        env.setCurrentTimeSec(0);
        video.dispatch('timeupdate');

        expect(onPlaying).toHaveBeenCalledTimes(1);
        expect(onPlaying).toHaveBeenLastCalledWith(900.04);
        expect(video.requestVideoFrameCallback).not.toHaveBeenCalled();

        // Subsequent native loadeddata/canplay/playing/timeupdate and delayed CAF LOADED_DATA/PLAYER_LOAD_COMPLETE/PLAYING are deduplicated
        env.setPlayerState('PLAYING');
        env.setCurrentTimeSec(901.2);
        video.dispatch('loadeddata');
        video.dispatch('canplay');
        video.dispatch('playing');
        video.dispatch('timeupdate');
        env.dispatchPlayerEvent('LOADED_DATA');
        env.dispatchPlayerEvent('PLAYER_LOAD_COMPLETE');
        env.dispatchPlayerEvent('PLAYING');

        expect(onPlaying).toHaveBeenCalledTimes(1);
        expect(onLoadComplete).toHaveBeenCalledTimes(1);

        // Native canplay promotes immediately on a new load after emptied clears the teardown barrier
        await runtime.loadMedia(createLoadSpec());
        video.dispatch('emptied');
        video.element.readyState = 3;
        video.element.currentTime = 0.08;
        env.setCurrentTimeSec(0);
        video.dispatch('canplay');

        expect(onPlaying).toHaveBeenCalledTimes(2);
        expect(onPlaying).toHaveBeenLastCalledWith(0.08);

        // Native loadeddata promotes immediately on a new load after loadstart clears the teardown barrier
        await runtime.loadMedia(createLoadSpec());
        video.dispatch('loadstart');
        video.element.readyState = 2;
        video.element.currentTime = 0.12;
        video.dispatch('loadeddata');

        expect(onPlaying).toHaveBeenCalledTimes(3);
        expect(onPlaying).toHaveBeenLastCalledWith(0.12);

        // Native playing promotes immediately on a new load after loadstart clears the teardown barrier (including audio-only streams)
        await runtime.loadMedia(
            createLoadSpec({
                contentType: 'AUDIO/FLAC',
                streamType: 'BUFFERED'
            })
        );
        video.dispatch('loadstart');
        video.element.readyState = 4;
        video.element.currentTime = Number.NaN;
        video.dispatch('playing');

        expect(onPlaying).toHaveBeenCalledTimes(4);
        expect(onPlaying).toHaveBeenLastCalledWith(0);
        expect(video.requestVideoFrameCallback).not.toHaveBeenCalled();

        unsubscribe();
    });

    test('handles mid-playback rebuffering, mid-playback seek recovery, pause/resume, and unsubscribes all 7 native listeners', () => {
        const env = installMockCaf();
        const runtime = createCafRuntime();
        const video = installMockNativeVideo({
            currentTime: 10,
            paused: false,
            readyState: 4
        });
        const onBuffering = vi.fn();
        const onPaused = vi.fn();
        const onPlaying = vi.fn();
        const onTimeUpdate = vi.fn();

        const unsubscribe = runtime.subscribePlayerEvents({
            onBuffering,
            onError: vi.fn(),
            onLoadComplete: vi.fn(),
            onMediaFinished: vi.fn(),
            onPaused,
            onPlaying,
            onTimeUpdate
        });

        // Initial reveal on native timeupdate
        env.setPlayerState('PLAYING');
        env.setCurrentTimeSec(10);
        video.dispatch('timeupdate');
        expect(onPlaying).toHaveBeenCalledTimes(1);
        expect(onPlaying).toHaveBeenLastCalledWith(10);

        // Mid-playback Buffering(true) keeps awaitingFirstFrame false so native events while Shaka holds playbackRate = 0 do not break out early
        env.setPlayerState('BUFFERING');
        env.dispatchPlayerEvent('BUFFERING', { isBuffering: true });
        expect(onBuffering).toHaveBeenCalledTimes(1);

        video.element.readyState = 2;
        video.dispatch('timeupdate');
        video.dispatch('canplay');
        video.dispatch('playing');
        expect(onPlaying).toHaveBeenCalledTimes(1);

        // Genuine mid-playback rebuffer recovery: CAF BUFFERING(false) with readyState === 4 and !paused resumes immediately
        video.element.readyState = 4;
        env.setCurrentTimeSec(12.5);
        env.dispatchPlayerEvent('BUFFERING', { isBuffering: false });
        expect(onPlaying).toHaveBeenCalledTimes(2);
        expect(onPlaying).toHaveBeenLastCalledWith(12.5);

        // Mid-playback in-place seek where Shaka fires premature BUFFERING(false) at readyState === 1:
        // stays buffered until <video> reaches readyState >= 2 and fires native canplay/timeupdate (even if CAF suppresses PLAYING)
        env.setPlayerState('BUFFERING');
        env.dispatchPlayerEvent('BUFFERING', { isBuffering: true });
        expect(onBuffering).toHaveBeenCalledTimes(2);

        video.element.readyState = 1;
        env.setPlayerState('PLAYING');
        env.dispatchPlayerEvent('BUFFERING', { isBuffering: false });
        expect(onPlaying).toHaveBeenCalledTimes(2);

        video.element.readyState = 4;
        video.element.currentTime = 300;
        env.setCurrentTimeSec(300);
        video.dispatch('canplay');
        expect(onPlaying).toHaveBeenCalledTimes(3);
        expect(onPlaying).toHaveBeenLastCalledWith(300);

        // Pause -> Resume resets notifiedPlaying and falls back to DOM currentTime when CAF time is 0
        env.setPlayerState('PAUSED');
        env.setCurrentTimeSec(0);
        video.element.paused = true;
        video.element.currentTime = 304.25;
        env.dispatchPlayerEvent('PAUSE');
        expect(onPaused).toHaveBeenCalledWith(304.25);

        video.element.paused = false;
        video.element.currentTime = 304.3;
        env.setPlayerState('PLAYING');
        env.dispatchPlayerEvent('PLAYING');
        expect(onPlaying).toHaveBeenCalledTimes(4);
        expect(onPlaying).toHaveBeenLastCalledWith(304.3);

        // All 7 native listeners are attached and cleanly removed on unsubscribe()
        expect(video.getListenerCount('emptied')).toBe(1);
        expect(video.getListenerCount('loadstart')).toBe(1);
        expect(video.getListenerCount('loadeddata')).toBe(1);
        expect(video.getListenerCount('canplay')).toBe(1);
        expect(video.getListenerCount('ratechange')).toBe(1);
        expect(video.getListenerCount('playing')).toBe(1);
        expect(video.getListenerCount('timeupdate')).toBe(1);

        unsubscribe();

        expect(video.getListenerCount('emptied')).toBe(0);
        expect(video.getListenerCount('loadstart')).toBe(0);
        expect(video.getListenerCount('loadeddata')).toBe(0);
        expect(video.getListenerCount('canplay')).toBe(0);
        expect(video.getListenerCount('ratechange')).toBe(0);
        expect(video.getListenerCount('playing')).toBe(0);
        expect(video.getListenerCount('timeupdate')).toBe(0);

        video.dispatch('playing');
        video.dispatch('canplay');
        video.dispatch('loadeddata');
        video.dispatch('ratechange');
        video.dispatch('timeupdate');
        expect(onPlaying).toHaveBeenCalledTimes(4);
        expect(onTimeUpdate).not.toHaveBeenCalled();

        // Media element stub exposing addEventListener without removeEventListener degrades safely
        const addOnlyVideo = {
            addEventListener: vi.fn(),
            tagName: 'VIDEO'
        };

        vi.stubGlobal('document', {
            getElementById: (id: string): unknown =>
                id === 'video-player' ? addOnlyVideo : null,
            querySelector: (): unknown => null
        });

        const unsubAddOnly = runtime.subscribePlayerEvents({
            onBuffering: vi.fn(),
            onError: vi.fn(),
            onLoadComplete: vi.fn(),
            onMediaFinished: vi.fn(),
            onPaused: vi.fn(),
            onPlaying: vi.fn(),
            onTimeUpdate: vi.fn()
        });

        expect(addOnlyVideo.addEventListener).not.toHaveBeenCalled();
        unsubAddOnly();
    });

    test('enforces stale teardown barrier across hot switches, blocks outgoing BUFFERING(false), preserves state on recoverable errors, cleans up stop/load rejection, and guards live DVR timestamps', async () => {
        const env = installMockCaf();
        const runtime = createCafRuntime();
        const video = installMockNativeVideo({
            currentTime: 0,
            paused: true,
            readyState: 0
        });
        const onError = vi.fn();
        const onPaused = vi.fn();
        const onPlaying = vi.fn();

        const unsubscribe = runtime.subscribePlayerEvents({
            onBuffering: vi.fn(),
            onError,
            onLoadComplete: vi.fn(),
            onMediaFinished: vi.fn(),
            onPaused,
            onPlaying,
            onTimeUpdate: vi.fn()
        });

        // 1. Cold start from idle <video> (readyState: 0, currentTime: 0, paused: true) does NOT arm teardown barrier
        env.setPlayerState('IDLE');
        env.setCurrentTimeSec(0);
        await runtime.loadMedia(createLoadSpec());

        // Recoverable CAF ERROR mid-startup MUST NOT disarm awaitingFirstFrame
        env.dispatchPlayerEvent('ERROR', {
            detailedErrorCode: 104,
            severity: 1
        });
        expect(onError).toHaveBeenLastCalledWith({
            currentMediaTimeSec: 0,
            detailedErrorCode: '104',
            recoverable: true
        });

        video.element.readyState = 3;
        video.element.paused = false;
        video.element.currentTime = 0.04;
        video.dispatch('playing');
        expect(onPlaying).toHaveBeenCalledTimes(1);
        expect(onPlaying).toHaveBeenLastCalledWith(0.04);

        // Recoverable CAF ERROR mid-playback MUST NOT re-arm awaitingFirstFrame
        env.dispatchPlayerEvent('ERROR', {
            detailedErrorCode: 105,
            severity: 1
        });
        env.dispatchPlayerEvent('PLAYING');
        expect(onPlaying).toHaveBeenCalledTimes(1);

        // 2. Hot switch from active playing Movie A (readyState: 4, paused: false, currentTime: 600) to Movie B blocks stale Movie A events, outgoing BUFFERING(false), & domTime
        // Even when playerManager.load() synchronously emits CAF MEDIA_FINISHED('INTERRUPTED') for outgoing Movie A!
        video.element.readyState = 4;
        video.element.paused = false;
        video.element.currentTime = 600;
        env.setPlayerState('PLAYING');
        env.setCurrentTimeSec(0);
        env.mocks.load.mockImplementationOnce(() => {
            env.dispatchPlayerEvent('MEDIA_FINISHED', {
                currentMediaTime: 600,
                endedReason: 'INTERRUPTED'
            });

            return Promise.resolve();
        });
        await runtime.loadMedia(createLoadSpec());

        // Subsequent PLAYER_LOADING while awaitingMediaReset is already true keeps barrier armed
        env.dispatchPlayerEvent('PLAYER_LOADING');
        video.dispatch('timeupdate');
        video.dispatch('loadeddata');
        video.dispatch('canplay');
        video.dispatch('playing');
        env.dispatchPlayerEvent('BUFFERING', { isBuffering: false });
        expect(onPlaying).toHaveBeenCalledTimes(1);

        // readBestCurrentTimeSec skips Movie A's stale domTime (600s) while awaitingMediaReset is true
        env.dispatchPlayerEvent('PAUSE');
        expect(onPaused).toHaveBeenLastCalledWith(0);

        // Even if CAF PLAYING arrives before emptied/loadstart, stale domTime (600s) is skipped and barrier clears cleanly
        env.dispatchPlayerEvent('PLAYING');
        expect(onPlaying).toHaveBeenCalledTimes(2);
        expect(onPlaying).toHaveBeenLastCalledWith(0);

        // CAF-initiated PLAYER_LOADING while outgoing video is active also arms awaitingMediaReset without loadMedia()
        video.element.readyState = 4;
        video.element.paused = false;
        video.element.currentTime = 605;
        env.dispatchPlayerEvent('PLAYER_LOADING');
        video.dispatch('timeupdate');
        env.dispatchPlayerEvent('BUFFERING', { isBuffering: false });
        expect(onPlaying).toHaveBeenCalledTimes(2);
        video.dispatch('emptied');
        video.element.currentTime = 0.2;
        video.dispatch('timeupdate');
        expect(onPlaying).toHaveBeenCalledTimes(3);
        expect(onPlaying).toHaveBeenLastCalledWith(0.2);

        // Check each independent condition of hasActiveOutgoingMedia:
        // (a) undefined readyState + NaN currentTime + paused: true -> no barrier
        delete video.element.readyState;
        video.element.currentTime = Number.NaN;
        video.element.paused = true;
        await runtime.loadMedia(createLoadSpec());
        video.element.readyState = 3;
        video.element.paused = false;
        video.element.currentTime = 1.1;
        video.dispatch('timeupdate');
        expect(onPlaying).toHaveBeenCalledTimes(4);
        expect(onPlaying).toHaveBeenLastCalledWith(1.1);

        // (b) readyState: 1 with currentTime: 0, paused: true -> arms barrier; CAF PLAYER_LOAD_COMPLETE clears it & promotes ready video
        video.element.readyState = 1;
        video.element.currentTime = 0;
        video.element.paused = true;
        await runtime.loadMedia(createLoadSpec());
        video.element.readyState = 3;
        video.element.paused = false;
        video.element.currentTime = 2.2;
        video.dispatch('timeupdate');
        expect(onPlaying).toHaveBeenCalledTimes(4);
        env.dispatchPlayerEvent('PLAYER_LOAD_COMPLETE');
        expect(onPlaying).toHaveBeenCalledTimes(5);
        expect(onPlaying).toHaveBeenLastCalledWith(2.2);

        // (c) readyState: 0 with currentTime: 12, paused: true -> arms barrier; CAF LOADED_DATA clears it & promotes ready video
        video.element.readyState = 0;
        video.element.currentTime = 12;
        video.element.paused = true;
        await runtime.loadMedia(createLoadSpec());
        video.element.readyState = 3;
        video.element.paused = false;
        video.dispatch('timeupdate');
        expect(onPlaying).toHaveBeenCalledTimes(5);
        env.dispatchPlayerEvent('LOADED_DATA');
        expect(onPlaying).toHaveBeenCalledTimes(6);
        expect(onPlaying).toHaveBeenLastCalledWith(12);

        // (d) readyState: 0, currentTime: 0, paused: false -> arms barrier; native loadstart clears it
        video.element.readyState = 0;
        video.element.currentTime = 0;
        video.element.paused = false;
        await runtime.loadMedia(createLoadSpec());
        video.element.readyState = 3;
        video.element.currentTime = 3.3;
        video.dispatch('timeupdate');
        expect(onPlaying).toHaveBeenCalledTimes(6);
        video.dispatch('loadstart');
        video.dispatch('timeupdate');
        expect(onPlaying).toHaveBeenCalledTimes(7);
        expect(onPlaying).toHaveBeenLastCalledWith(3.3);

        // 3. stop() disarms awaitingFirstFrame so stray native events cannot resurrect playback
        video.element.readyState = 0;
        video.element.currentTime = 0;
        video.element.paused = true;
        await runtime.loadMedia(createLoadSpec());
        runtime.stop();
        video.element.readyState = 4;
        video.element.paused = false;
        video.element.currentTime = 5;
        video.dispatch('playing');
        video.dispatch('timeupdate');
        expect(onPlaying).toHaveBeenCalledTimes(7);

        // 4. loadMedia() rejection triggers stopHooks, disarms awaitingFirstFrame & awaitingMediaReset, and rethrows
        video.element.readyState = 4;
        video.element.paused = false;
        video.element.currentTime = 50;
        env.mocks.load.mockRejectedValueOnce(new Error('CAF load rejected'));
        await expect(runtime.loadMedia(createLoadSpec())).rejects.toThrow(
            'CAF load rejected'
        );
        video.dispatch('timeupdate');
        expect(onPlaying).toHaveBeenCalledTimes(7);

        // 5. Non-recoverable CAF ERROR disarms awaitingFirstFrame
        video.element.readyState = 0;
        video.element.currentTime = 0;
        video.element.paused = true;
        await runtime.loadMedia(createLoadSpec());
        env.dispatchPlayerEvent('ERROR', {
            detailedErrorCode: 901,
            severity: 2
        });
        video.element.readyState = 3;
        video.element.paused = false;
        video.element.currentTime = 0.5;
        video.dispatch('playing');
        video.dispatch('timeupdate');
        expect(onPlaying).toHaveBeenCalledTimes(7);

        // 6. LIVE MediaLoadSpec promotes immediately at 0 ms while skipping raw Shaka live DVR domTime (3600s) when cafTime === 0
        video.element.readyState = 0;
        video.element.currentTime = 0;
        video.element.paused = true;
        await runtime.loadMedia(
            createLoadSpec({
                contentType: 'application/x-mpegurl',
                streamType: 'LIVE'
            })
        );
        video.element.readyState = 3;
        video.element.paused = false;
        video.element.currentTime = 3600;
        env.setCurrentTimeSec(0);
        video.dispatch('timeupdate');
        expect(onPlaying).toHaveBeenCalledTimes(8);
        expect(onPlaying).toHaveBeenLastCalledWith(0);

        unsubscribe();
    });

    test('blocks Shaka playbackRate=0 holds, promotes via native ratechange, disarms awaitingFirstFrame across pause while preserving native resume, and guards CAF TIME_UPDATE', async () => {
        const env = installMockCaf();
        const runtime = createCafRuntime();
        const video = installMockNativeVideo({
            currentTime: 0,
            paused: true,
            playbackRate: 1,
            readyState: 0
        });
        const onBuffering = vi.fn();
        const onPaused = vi.fn();
        const onPlaying = vi.fn();
        const onTimeUpdate = vi.fn();

        const unsubscribe = runtime.subscribePlayerEvents({
            onBuffering,
            onError: vi.fn(),
            onLoadComplete: vi.fn(),
            onMediaFinished: vi.fn(),
            onPaused,
            onPlaying,
            onTimeUpdate
        });

        // 1. Initial load: CAF TIME_UPDATE suppressed while rs=0/rs=1, while awaitingFirstFrame && paused, and while playbackRate===0
        await runtime.loadMedia(createLoadSpec());
        env.setCurrentTimeSec(0);
        env.dispatchPlayerEvent('TIME_UPDATE');
        expect(onTimeUpdate).not.toHaveBeenCalled();

        video.element.readyState = 1;
        env.setCurrentTimeSec(900);
        env.dispatchPlayerEvent('TIME_UPDATE');
        expect(onTimeUpdate).not.toHaveBeenCalled();

        // readyState=4 while still awaitingFirstFrame and paused=true -> TIME_UPDATE stays blocked
        video.element.readyState = 4;
        video.element.paused = true;
        video.element.playbackRate = 1;
        env.dispatchPlayerEvent('TIME_UPDATE');
        expect(onTimeUpdate).not.toHaveBeenCalled();

        // Shaka holds playbackRate=0 during startup buffering even with paused=false and readyState=4
        video.element.paused = false;
        video.element.playbackRate = 0;
        env.setPlayerState('PLAYING');
        env.dispatchPlayerEvent('BUFFERING', { isBuffering: false });
        video.dispatch('playing');
        video.dispatch('canplay');
        video.dispatch('loadeddata');
        video.dispatch('timeupdate');
        video.dispatch('ratechange');
        env.dispatchPlayerEvent('TIME_UPDATE');
        expect(onPlaying).not.toHaveBeenCalled();
        expect(onTimeUpdate).not.toHaveBeenCalled();

        // Instant Shaka restores playbackRate=1, native ratechange promotes at 0 ms!
        video.element.playbackRate = 1;
        video.element.currentTime = 900.08;
        env.setCurrentTimeSec(900.08);
        video.dispatch('ratechange');
        expect(onPlaying).toHaveBeenCalledTimes(1);
        expect(onPlaying).toHaveBeenLastCalledWith(900.08);

        // Normal active playback TIME_UPDATE passes through cleanly
        env.setCurrentTimeSec(901.5);
        env.dispatchPlayerEvent('TIME_UPDATE');
        expect(onTimeUpdate).toHaveBeenCalledTimes(1);
        expect(onTimeUpdate).toHaveBeenLastCalledWith(901.5);

        // 2. Mid-playback Shaka rebuffer (rs=4, paused=false, playbackRate=0):
        // CAF TIME_UPDATE and premature BUFFERING(false) are suppressed; restoring playbackRate=1 via ratechange promotes at 0 ms!
        env.setPlayerState('BUFFERING');
        env.dispatchPlayerEvent('BUFFERING', { isBuffering: true });
        expect(onBuffering).toHaveBeenCalledTimes(1);

        video.element.playbackRate = 0;
        env.setCurrentTimeSec(902);
        env.dispatchPlayerEvent('TIME_UPDATE');
        expect(onTimeUpdate).toHaveBeenCalledTimes(1);

        // CAF Zk 500ms timer emits BUFFERING(false) while Shaka still holds playbackRate=0 -> suppressed & arms awaitingFirstFrame
        env.setPlayerState('PLAYING');
        env.dispatchPlayerEvent('BUFFERING', { isBuffering: false });
        expect(onPlaying).toHaveBeenCalledTimes(1);

        // Native ratechange once Shaka restores playbackRate=1 promotes immediately at 0 ms
        video.element.playbackRate = 1;
        env.setCurrentTimeSec(902.2);
        video.dispatch('ratechange');
        expect(onPlaying).toHaveBeenCalledTimes(2);
        expect(onPlaying).toHaveBeenLastCalledWith(902.2);

        // 3. Stale awaitingFirstFrame from pre-pause suppressed BUFFERING(false) MUST NOT leak across PAUSE boundary,
        // while native 'playing' accelerates genuine pause-to-resume even while CAF still reports PAUSED!
        env.setPlayerState('BUFFERING');
        env.dispatchPlayerEvent('BUFFERING', { isBuffering: true });
        video.element.readyState = 1;
        env.setPlayerState('PLAYING');
        env.dispatchPlayerEvent('BUFFERING', { isBuffering: false });
        expect(onPlaying).toHaveBeenCalledTimes(2);

        // User pauses before recovery finishes -> onPaused disarms awaitingFirstFrame & arms awaitingResume
        env.setPlayerState('PAUSED');
        video.element.paused = true;
        video.element.readyState = 4;
        video.element.playbackRate = 1;
        env.setCurrentTimeSec(905);
        env.dispatchPlayerEvent('PAUSE');
        expect(onPaused).toHaveBeenCalledWith(905);

        // Paused seek AFTER first frame (awaitingFirstFrame===false, rs>=2, playbackRate===1) passes CAF TIME_UPDATE!
        env.setCurrentTimeSec(950);
        env.dispatchPlayerEvent('TIME_UPDATE');
        expect(onTimeUpdate).toHaveBeenCalledTimes(2);
        expect(onTimeUpdate).toHaveBeenLastCalledWith(950);

        // While paused, native playing/timeupdate/canplay/ratechange do NOT promote
        video.dispatch('playing');
        video.dispatch('timeupdate');
        video.dispatch('canplay');
        video.dispatch('ratechange');
        expect(onPlaying).toHaveBeenCalledTimes(2);

        // Even if unpaused while readyState < 2 or playbackRate === 0, native events stay blocked;
        // non-playing native events (timeupdate/canplay/loadeddata/ratechange) stay blocked because awaitingFirstFrame was disarmed in onPaused!
        video.element.paused = false;
        video.element.readyState = 4;
        video.element.playbackRate = 1;
        video.dispatch('timeupdate');
        video.dispatch('canplay');
        video.dispatch('loadeddata');
        video.dispatch('ratechange');
        expect(onPlaying).toHaveBeenCalledTimes(2);

        // Native 'playing' while playbackRate===0 or readyState<2 is blocked
        video.element.playbackRate = 0;
        video.dispatch('playing');
        video.element.playbackRate = 1;
        video.element.readyState = 1;
        video.dispatch('playing');
        expect(onPlaying).toHaveBeenCalledTimes(2);

        // Genuine pause-to-resume: native 'playing' with paused=false, playbackRate>0, readyState>=2 promotes immediately while CAF still reports PAUSED!
        video.element.readyState = 4;
        video.element.currentTime = 950.1;
        env.setCurrentTimeSec(0);
        video.dispatch('playing');
        expect(onPlaying).toHaveBeenCalledTimes(3);
        expect(onPlaying).toHaveBeenLastCalledWith(950.1);

        // 4. Hot-switch teardown barrier suppresses CAF TIME_UPDATE until emptied/loadstart clears awaitingMediaReset
        video.element.currentTime = 960;
        await runtime.loadMedia(createLoadSpec());
        env.setCurrentTimeSec(960);
        env.dispatchPlayerEvent('TIME_UPDATE');
        expect(onTimeUpdate).toHaveBeenCalledTimes(2);

        video.dispatch('emptied');
        video.element.readyState = 4;
        video.element.paused = false;
        video.element.playbackRate = 1;
        video.element.currentTime = 0.25;
        env.setCurrentTimeSec(0.25);
        video.dispatch('playing');
        expect(onPlaying).toHaveBeenCalledTimes(4);

        env.setCurrentTimeSec(0.5);
        env.dispatchPlayerEvent('TIME_UPDATE');
        expect(onTimeUpdate).toHaveBeenCalledTimes(3);
        expect(onTimeUpdate).toHaveBeenLastCalledWith(0.5);

        unsubscribe();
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

    test('syncs initial Cast system volume on READY safely after callbacks.onReady()', () => {
        const env = installMockCaf();
        const runtime = createCafRuntime();
        const trace: string[] = [];
        const onReady = vi.fn(() => {
            trace.push('onReady');
        });
        const onVolumeChanged = vi.fn((level: number, muted: boolean) => {
            trace.push(`volume:${level}:${muted}`);
        });

        const unsubscribe = runtime.subscribeSystemEvents({
            onReady,
            onShutdown: vi.fn(),
            onVolumeChanged
        });

        // 1. Valid initial volume (e.g. Chromecast Ultra at 46% unmuted) fires after onReady()
        env.setSystemVolumeProvider(() => ({ level: 0.46, muted: false }));
        env.dispatchSystemEvent('ready');
        expect(trace).toStrictEqual(['onReady', 'volume:0.46:false']);

        // 2. Muted zero volume and out-of-range finite levels clamp cleanly to [0, 1]
        env.setSystemVolumeProvider(() => ({ level: 0, muted: true }));
        env.dispatchSystemEvent('ready');
        expect(onVolumeChanged).toHaveBeenLastCalledWith(0, true);

        env.setSystemVolumeProvider(() => ({ level: 1.5, muted: false }));
        env.dispatchSystemEvent('ready');
        expect(onVolumeChanged).toHaveBeenLastCalledWith(1, false);

        env.setSystemVolumeProvider(() => ({ level: -0.25, muted: true }));
        env.dispatchSystemEvent('ready');
        expect(onVolumeChanged).toHaveBeenLastCalledWith(0, true);

        expect(onVolumeChanged).toHaveBeenCalledTimes(4);

        // 3. Missing getSystemVolume, throwing getter, and invalid payloads never call onVolumeChanged
        env.setSystemVolumeProvider(undefined);
        env.dispatchSystemEvent('ready');

        env.setSystemVolumeProvider(() => {
            throw new Error('System volume unavailable');
        });
        env.dispatchSystemEvent('ready');

        const invalidVolumes: readonly unknown[] = [
            null,
            undefined,
            '0.5',
            { level: Number.NaN, muted: false },
            { level: Number.POSITIVE_INFINITY, muted: false },
            { level: '0.46', muted: false },
            { level: 0.46, muted: 'false' }
        ];

        for (const payload of invalidVolumes) {
            env.setSystemVolumeProvider(() => payload);
            env.dispatchSystemEvent('ready');
        }

        expect(onVolumeChanged).toHaveBeenCalledTimes(4);
        unsubscribe();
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

    test('synchronizes Cast QueueManager preserving current item, defers when idle until load/loadComplete, marks placeholders autoplay=false, and clears placeholders on stop/non-recoverable error', async () => {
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
            {},
            { itemId: 500 },
            { itemId: 12 }
        ]);
        runtime.syncQueue(syncItems, 1);

        expect(env.getRemovedQueueIdBatches()).toStrictEqual([[11, 12]]);
        expect(env.getInsertedQueueBatches()).toHaveLength(2);
        expect(env.getInsertedQueueBatches()[0]?.insertBefore).toBe(500);
        expect(env.getInsertedQueueBatches()[0]?.items).toHaveLength(1);
        expect(
            env.getInsertedQueueBatches()[0]?.items[0]?.itemId
        ).toBeUndefined();
        expect(env.getInsertedQueueBatches()[0]?.items[0]?.autoplay).toBe(
            false
        );
        expect(
            env.getInsertedQueueBatches()[0]?.items[0]?.media?.customData
        ).toStrictEqual({ jellyfinQueuePlaceholder: true });
        expect(
            env.getInsertedQueueBatches()[0]?.items[0]?.media?.contentId
        ).toBe('https://jf.example/Videos/1/stream.mp4');
        expect(
            env.getInsertedQueueBatches()[0]?.items[0]?.media?.metadata
        ).toBeInstanceOf(MockMovieMediaMetadata);
        expect(env.getInsertedQueueBatches()[1]?.insertBefore).toBeUndefined();
        expect(env.getInsertedQueueBatches()[1]?.items).toHaveLength(1);
        expect(
            env.getInsertedQueueBatches()[1]?.items[0]?.itemId
        ).toBeUndefined();
        expect(env.getInsertedQueueBatches()[1]?.items[0]?.autoplay).toBe(
            false
        );
        expect(
            env.getInsertedQueueBatches()[1]?.items[0]?.media?.customData
        ).toStrictEqual({ jellyfinQueuePlaceholder: true });
        expect(
            env.getInsertedQueueBatches()[1]?.items[0]?.media?.contentId
        ).toBe('https://jf.example/Audio/3/stream.mp3');
        expect(
            env.getInsertedQueueBatches()[1]?.items[0]?.media?.metadata
        ).toBeInstanceOf(MockMusicTrackMediaMetadata);

        env.setExistingQueueItems([{ itemId: 500 }]);
        runtime.syncQueue(syncItems, -5);
        expect(env.getRemovedQueueIdBatches()).toHaveLength(1);
        expect(env.getInsertedQueueBatches()).toHaveLength(3);
        expect(env.getInsertedQueueBatches()[2]?.insertBefore).toBeUndefined();
        expect(
            env
                .getInsertedQueueBatches()[2]
                ?.items.map((item) => item.media?.contentId)
        ).toStrictEqual([
            'https://jf.example/Videos/2/stream.mp4',
            'https://jf.example/Audio/3/stream.mp3'
        ]);

        runtime.syncQueue(syncItems, 99);
        expect(env.getInsertedQueueBatches()).toHaveLength(4);
        expect(env.getInsertedQueueBatches()[3]?.insertBefore).toBe(500);
        expect(
            env
                .getInsertedQueueBatches()[3]
                ?.items.map((item) => item.media?.contentId)
        ).toStrictEqual([
            'https://jf.example/Videos/1/stream.mp4',
            'https://jf.example/Videos/2/stream.mp4'
        ]);
        expect(
            env.getInsertedQueueBatches()[3]?.items[1]?.media?.metadata
        ).toBeInstanceOf(MockTvShowMediaMetadata);

        runtime.syncQueue(syncItems.slice(0, 1), Number.NaN);
        expect(env.getInsertedQueueBatches()).toHaveLength(4);

        // When idle (no active currentItemId), syncQueue MUST defer instead of inserting raw-UUID items
        env.setCurrentQueueItem(null);
        env.setExistingQueueItems([]);
        runtime.syncQueue(syncItems, 1);
        expect(env.getInsertedQueueBatches()).toHaveLength(4);

        // Flush deferred queue automatically once playerManager.load() resolves with currentItemId
        env.mocks.load.mockImplementationOnce((request) => {
            env.getLoadedRequests().push(request);
            env.setCurrentQueueItem({ itemId: 777 });
            env.setExistingQueueItems([{ itemId: 777 }]);

            return Promise.resolve();
        });
        await runtime.loadMedia(createLoadSpec());
        expect(env.getInsertedQueueBatches()).toHaveLength(6);
        expect(env.getInsertedQueueBatches()[4]?.insertBefore).toBe(777);
        expect(
            env
                .getInsertedQueueBatches()[4]
                ?.items.map((item) => item.media?.contentId)
        ).toStrictEqual(['https://jf.example/Videos/1/stream.mp4']);
        expect(env.getInsertedQueueBatches()[5]?.insertBefore).toBeUndefined();
        expect(
            env
                .getInsertedQueueBatches()[5]
                ?.items.map((item) => item.media?.contentId)
        ).toStrictEqual(['https://jf.example/Audio/3/stream.mp3']);

        // Subsequent PLAYER_LOAD_COMPLETE is a no-op once already flushed
        const errorTrace: string[] = [];
        const onError = vi.fn(() => {
            errorTrace.push(
                `onError:removed=${env.getRemovedQueueIdBatches().length}`
            );
        });
        const unsubscribe = runtime.subscribePlayerEvents({
            onBuffering: vi.fn(),
            onError,
            onLoadComplete: vi.fn(),
            onMediaFinished: vi.fn(),
            onPaused: vi.fn(),
            onPlaying: vi.fn(),
            onTimeUpdate: vi.fn()
        });

        env.dispatchPlayerEvent('PLAYER_LOAD_COMPLETE');
        expect(env.getInsertedQueueBatches()).toHaveLength(6);

        // If loadMedia resolves before CAF populates currentItemId, PLAYER_LOAD_COMPLETE flushes pendingQueueSync
        env.setCurrentQueueItem(null);
        runtime.syncQueue(syncItems, 1);
        await runtime.loadMedia(createLoadSpec());
        expect(env.getInsertedQueueBatches()).toHaveLength(6);

        env.setCurrentQueueItem({ itemId: 888 });
        env.setExistingQueueItems([{ itemId: 888 }]);
        env.dispatchPlayerEvent('PLAYER_LOAD_COMPLETE');
        expect(env.getInsertedQueueBatches()).toHaveLength(8);
        expect(env.getInsertedQueueBatches()[6]?.insertBefore).toBe(888);
        expect(env.getInsertedQueueBatches()[7]?.insertBefore).toBeUndefined();

        // Non-recoverable ERROR clears pendingQueueSync and non-current placeholders BEFORE invoking callbacks.onError
        env.setCurrentQueueItem(null);
        runtime.syncQueue(syncItems, 1);
        env.setCurrentQueueItem({ itemId: 888 });
        env.setExistingQueueItems([
            { itemId: 887 },
            { itemId: 888 },
            { itemId: 889 }
        ]);
        // Recoverable error preserves placeholders and pendingQueueSync
        env.dispatchPlayerEvent('ERROR', {
            detailedErrorCode: 104,
            severity: 1
        });
        expect(env.getRemovedQueueIdBatches()).toHaveLength(1);

        env.dispatchPlayerEvent('ERROR', {
            detailedErrorCode: 905,
            severity: 2
        });
        expect(env.getRemovedQueueIdBatches()).toStrictEqual([
            [11, 12],
            [887, 889]
        ]);
        expect(errorTrace).toStrictEqual([
            'onError:removed=1',
            'onError:removed=2'
        ]);

        // Pending sync was cancelled by non-recoverable error so PLAYER_LOAD_COMPLETE does not resurrect it
        env.dispatchPlayerEvent('PLAYER_LOAD_COMPLETE');
        expect(env.getInsertedQueueBatches()).toHaveLength(8);

        // stop() cancels pendingQueueSync and removes ALL queue items (including current)
        env.setCurrentQueueItem(null);
        runtime.syncQueue(syncItems, 1);
        env.setCurrentQueueItem({ itemId: 888 });
        env.setExistingQueueItems([{ itemId: 888 }, { itemId: 890 }]);
        runtime.stop();
        expect(env.getRemovedQueueIdBatches()).toStrictEqual([
            [11, 12],
            [887, 889],
            [888, 890]
        ]);
        env.dispatchPlayerEvent('PLAYER_LOAD_COMPLETE');
        expect(env.getInsertedQueueBatches()).toHaveLength(8);

        // Clearing queue with empty items removes existing items and cancels any pending sync
        env.setCurrentQueueItem(null);
        runtime.syncQueue(syncItems, 1);
        env.setExistingQueueItems([{ itemId: 101 }, { itemId: 102 }]);
        runtime.syncQueue([], 0);
        expect(env.getRemovedQueueIdBatches()).toStrictEqual([
            [11, 12],
            [887, 889],
            [888, 890],
            [101, 102]
        ]);
        env.setCurrentQueueItem({ itemId: 900 });
        env.dispatchPlayerEvent('PLAYER_LOAD_COMPLETE');
        expect(env.getInsertedQueueBatches()).toHaveLength(8);

        env.setExistingQueueItems([]);
        runtime.syncQueue([], 0);
        expect(env.getRemovedQueueIdBatches()).toHaveLength(4);

        unsubscribe();

        // Regression test: inserted QueueItems must NEVER carry itemId so CAF InsertQueueItems assigns IDs
        // without failing with INVALID_REQUEST INVALID_PARAMS ("Item contains an itemId at index: 0")
        const matchingCurrentIdItems: readonly CastQueueSyncItem[] = [
            {
                contentId: 'https://jf.example/Videos/1/stream.mp4',
                contentType: 'video/mp4',
                itemId: 1,
                metadata: {
                    kind: 'movie',
                    posterUrl: null,
                    title: 'First'
                }
            },
            {
                contentId: 'https://jf.example/Videos/2/stream.mp4',
                contentType: 'video/mp4',
                itemId: 2,
                metadata: {
                    kind: 'movie',
                    posterUrl: null,
                    title: 'Second'
                }
            },
            {
                contentId: 'https://jf.example/Videos/3/stream.mp4',
                contentType: 'video/mp4',
                itemId: 3,
                metadata: {
                    kind: 'movie',
                    posterUrl: null,
                    title: 'Third'
                }
            }
        ];

        env.setCurrentQueueItem({ itemId: 1 });
        env.setExistingQueueItems([{ itemId: 1 }]);
        runtime.syncQueue(matchingCurrentIdItems, 1);

        const batches = env.getInsertedQueueBatches();
        const prevBatch = batches[batches.length - 2];
        const nextBatch = batches[batches.length - 1];

        expect(prevBatch?.insertBefore).toBe(1);
        expect(prevBatch?.items).toHaveLength(1);
        expect(prevBatch?.items[0]?.media?.contentId).toBe(
            'https://jf.example/Videos/1/stream.mp4'
        );
        expect(nextBatch?.insertBefore).toBeUndefined();
        expect(nextBatch?.items).toHaveLength(1);
        expect(nextBatch?.items[0]?.media?.contentId).toBe(
            'https://jf.example/Videos/3/stream.mp4'
        );

        for (const batch of env.getInsertedQueueBatches()) {
            for (const inserted of batch.items) {
                expect(inserted.receivedArgs).toStrictEqual([]);
                expect(inserted.itemId).toBeUndefined();
                expect(inserted.autoplay).toBe(false);
                expect(inserted.media?.customData).toStrictEqual({
                    jellyfinQueuePlaceholder: true
                });
            }
        }
    });

    test('defers queue sync while loadMedia is in-flight, isolates rapid load races, cleans up standalone load failures, and catches QueueManager errors safely', async () => {
        /**
         * Create a manually controlled deferred promise for deterministic async load-race tests.
         * @returns Deferred promise handle with resolve and reject triggers.
         */
        function createDeferred(): {
            readonly promise: Promise<void>;
            readonly reject: (error: Error) => void;
            readonly resolve: () => void;
        } {
            let rejectFn: (error: Error) => void = (): void => undefined;
            let resolveFn: () => void = (): void => undefined;
            const promise = new Promise<void>((resolve, reject) => {
                resolveFn = resolve;
                rejectFn = reject;
            });

            return {
                promise,
                reject: (error: Error): void => {
                    rejectFn(error);
                },
                resolve: (): void => {
                    resolveFn();
                }
            };
        }

        const env = installMockCaf();
        const runtime = createCafRuntime();
        const video = installMockNativeVideo({
            currentTime: 42,
            paused: false,
            readyState: 4
        });
        const onLoadComplete = vi.fn();
        const onPlaying = vi.fn();
        const unsubscribe = runtime.subscribePlayerEvents({
            onBuffering: vi.fn(),
            onError: vi.fn(),
            onLoadComplete,
            onMediaFinished: vi.fn(),
            onPaused: vi.fn(),
            onPlaying,
            onTimeUpdate: vi.fn()
        });

        const queueA: readonly CastQueueSyncItem[] = [
            {
                contentId: 'https://jf.example/Videos/a1/stream.mp4',
                contentType: 'video/mp4',
                itemId: 1,
                metadata: { kind: 'movie', posterUrl: null, title: 'A1' }
            },
            {
                contentId: 'https://jf.example/Videos/a2/stream.mp4',
                contentType: 'video/mp4',
                itemId: 2,
                metadata: { kind: 'movie', posterUrl: null, title: 'A2' }
            }
        ];
        const queueB: readonly CastQueueSyncItem[] = [
            {
                contentId: 'https://jf.example/Videos/b1/stream.mp4',
                contentType: 'video/mp4',
                itemId: 1,
                metadata: { kind: 'movie', posterUrl: null, title: 'B1' }
            },
            {
                contentId: 'https://jf.example/Videos/b2/stream.mp4',
                contentType: 'video/mp4',
                itemId: 2,
                metadata: { kind: 'movie', posterUrl: null, title: 'B2' }
            },
            {
                contentId: 'https://jf.example/Videos/b3/stream.mp4',
                contentType: 'video/mp4',
                itemId: 3,
                metadata: { kind: 'movie', posterUrl: null, title: 'B3' }
            }
        ];

        // 1. syncQueue() while loadMedia() is in-flight with a stale outgoing currentItemId defers instead of mutating outgoing queue
        env.setCurrentQueueItem({ itemId: 100 });
        env.setExistingQueueItems([{ itemId: 99 }, { itemId: 100 }]);

        const firstLoadDeferred = createDeferred();

        env.mocks.load.mockImplementationOnce((request) => {
            env.getLoadedRequests().push(request);

            return firstLoadDeferred.promise;
        });

        const firstLoadPromise = runtime.loadMedia(createLoadSpec());

        // Outgoing currentItemId (100) is still present in CAF, but loadInFlight must force deferral
        runtime.syncQueue(queueA, 0);
        expect(env.getRemovedQueueIdBatches()).toHaveLength(0);
        expect(env.getInsertedQueueBatches()).toHaveLength(0);

        // PLAYER_LOAD_COMPLETE arriving while loadInFlight is true must NOT flush onto stale outgoing item 100
        env.dispatchPlayerEvent('PLAYER_LOAD_COMPLETE');
        expect(env.getRemovedQueueIdBatches()).toHaveLength(0);
        expect(env.getInsertedQueueBatches()).toHaveLength(0);
        expect(onLoadComplete).toHaveBeenCalledTimes(1);

        // Once loadMedia() resolves with the new itemId (200), deferred queueA flushes cleanly onto 200
        env.setCurrentQueueItem({ itemId: 200 });
        env.setExistingQueueItems([{ itemId: 200 }]);
        firstLoadDeferred.resolve();
        await firstLoadPromise;

        expect(env.getInsertedQueueBatches()).toHaveLength(1);
        expect(env.getInsertedQueueBatches()[0]?.insertBefore).toBeUndefined();
        expect(
            env
                .getInsertedQueueBatches()[0]
                ?.items.map((item) => item.media?.contentId)
        ).toStrictEqual(['https://jf.example/Videos/a2/stream.mp4']);

        // 2. syncQueue([], 0) while loadMedia() is in-flight clears pendingQueueSync WITHOUT mutating the outgoing queue
        const emptyClearDeferred = createDeferred();

        env.mocks.load.mockImplementationOnce((request) => {
            env.getLoadedRequests().push(request);

            return emptyClearDeferred.promise;
        });
        env.setCurrentQueueItem({ itemId: 200 });
        env.setExistingQueueItems([{ itemId: 200 }, { itemId: 201 }]);

        const emptyClearLoadPromise = runtime.loadMedia(createLoadSpec());

        runtime.syncQueue(queueA, 0);
        runtime.syncQueue([], 0);
        expect(env.getRemovedQueueIdBatches()).toHaveLength(0);
        expect(env.getInsertedQueueBatches()).toHaveLength(1);

        env.setCurrentQueueItem({ itemId: 250 });
        env.setExistingQueueItems([{ itemId: 250 }]);
        emptyClearDeferred.resolve();
        await emptyClearLoadPromise;
        expect(env.getRemovedQueueIdBatches()).toHaveLength(0);
        expect(env.getInsertedQueueBatches()).toHaveLength(1);

        // 3. Rapid loadMedia(A) -> loadMedia(B): stale A rejecting after B starts MUST NOT clobber B's awaitingFirstFrame/awaitingMediaReset, placeholders, or pendingQueueSync
        video.element.readyState = 4;
        video.element.paused = false;
        video.element.currentTime = 120;
        env.setCurrentQueueItem({ itemId: 250 });
        env.setExistingQueueItems([{ itemId: 250 }, { itemId: 251 }]);

        const loadADeferred = createDeferred();
        const loadBDeferred = createDeferred();

        env.mocks.load.mockImplementationOnce((request) => {
            env.getLoadedRequests().push(request);

            return loadADeferred.promise;
        });
        env.mocks.load.mockImplementationOnce((request) => {
            env.getLoadedRequests().push(request);

            return loadBDeferred.promise;
        });

        const loadAPromise = runtime.loadMedia(createLoadSpec());
        const loadBPromise = runtime.loadMedia(createLoadSpec());

        runtime.syncQueue(queueB, 1);

        // Reject stale A after B has started
        loadADeferred.reject(new Error('Stale A aborted'));
        await expect(loadAPromise).rejects.toThrow('Stale A aborted');

        // Stale A rejection must NOT remove placeholders or disarm B's awaitingMediaReset/awaitingFirstFrame
        expect(env.getRemovedQueueIdBatches()).toHaveLength(0);
        expect(env.getInsertedQueueBatches()).toHaveLength(1);

        // Stale outgoing native playing event before loadstart is STILL blocked because B's awaitingMediaReset survived A's rejection
        const playingCountBeforeB = onPlaying.mock.calls.length;

        video.dispatch('playing');
        expect(onPlaying).toHaveBeenCalledTimes(playingCountBeforeB);

        // B's new media resets and plays -> B's awaitingFirstFrame survived A's rejection and promotes immediately
        video.dispatch('loadstart');
        video.element.readyState = 3;
        video.element.currentTime = 0.2;
        video.element.paused = false;
        video.dispatch('playing');
        expect(onPlaying).toHaveBeenCalledTimes(playingCountBeforeB + 1);

        // Resolving B flushes B's preserved pendingQueueSync onto B's itemId (300)
        env.setCurrentQueueItem({ itemId: 300 });
        env.setExistingQueueItems([{ itemId: 300 }]);
        loadBDeferred.resolve();
        await loadBPromise;

        expect(env.getInsertedQueueBatches()).toHaveLength(3);
        expect(env.getInsertedQueueBatches()[1]?.insertBefore).toBe(300);
        expect(
            env
                .getInsertedQueueBatches()[1]
                ?.items.map((item) => item.media?.contentId)
        ).toStrictEqual(['https://jf.example/Videos/b1/stream.mp4']);
        expect(env.getInsertedQueueBatches()[2]?.insertBefore).toBeUndefined();
        expect(
            env
                .getInsertedQueueBatches()[2]
                ?.items.map((item) => item.media?.contentId)
        ).toStrictEqual(['https://jf.example/Videos/b3/stream.mp4']);

        // 4. Rapid loadMedia(A) -> loadMedia(B): stale A resolving after B starts MUST NOT clear loadInFlight or flush B's pendingQueueSync prematurely
        const staleADeferred = createDeferred();
        const freshBDeferred = createDeferred();

        env.mocks.load.mockImplementationOnce((request) => {
            env.getLoadedRequests().push(request);

            return staleADeferred.promise;
        });
        env.mocks.load.mockImplementationOnce((request) => {
            env.getLoadedRequests().push(request);

            return freshBDeferred.promise;
        });

        env.setCurrentQueueItem({ itemId: 300 });
        env.setExistingQueueItems([{ itemId: 300 }]);

        const staleAPromise = runtime.loadMedia(createLoadSpec());
        const freshBPromise = runtime.loadMedia(createLoadSpec());

        runtime.syncQueue(queueA, 0);

        // Stale A resolves while B is still in flight -> must NOT flush queueA onto stale 300
        staleADeferred.resolve();
        await staleAPromise;
        expect(env.getInsertedQueueBatches()).toHaveLength(3);

        // Fresh B resolves with itemId 400 -> now queueA flushes onto 400
        env.setCurrentQueueItem({ itemId: 400 });
        env.setExistingQueueItems([{ itemId: 400 }]);
        freshBDeferred.resolve();
        await freshBPromise;
        expect(env.getInsertedQueueBatches()).toHaveLength(4);
        expect(
            env
                .getInsertedQueueBatches()[3]
                ?.items.map((item) => item.media?.contentId)
        ).toStrictEqual(['https://jf.example/Videos/a2/stream.mp4']);

        // 5. Standalone loadMedia() rejection clears pendingQueueSync AND non-current placeholders so nothing leaks to a future load
        const standaloneDeferred = createDeferred();

        env.mocks.load.mockImplementationOnce((request) => {
            env.getLoadedRequests().push(request);

            return standaloneDeferred.promise;
        });
        env.setCurrentQueueItem({ itemId: 400 });
        env.setExistingQueueItems([
            { itemId: 399 },
            { itemId: 400 },
            { itemId: 401 }
        ]);

        const standalonePromise = runtime.loadMedia(createLoadSpec());

        runtime.syncQueue(queueB, 1);
        standaloneDeferred.reject(new Error('Standalone CAF load failure'));
        await expect(standalonePromise).rejects.toThrow(
            'Standalone CAF load failure'
        );

        expect(env.getRemovedQueueIdBatches()).toStrictEqual([[399, 401]]);

        // Future loadMedia() resolving must NOT inherit the rejected load's pendingQueueSync
        env.setCurrentQueueItem({ itemId: 500 });
        env.setExistingQueueItems([{ itemId: 500 }]);
        await runtime.loadMedia(createLoadSpec());
        expect(env.getInsertedQueueBatches()).toHaveLength(4);

        // 6. stop() invalidates an in-flight loadMedia() so late settlement never flushes stale queues
        const stoppedLoadDeferred = createDeferred();

        env.mocks.load.mockImplementationOnce((request) => {
            env.getLoadedRequests().push(request);

            return stoppedLoadDeferred.promise;
        });
        env.setCurrentQueueItem({ itemId: 500 });
        env.setExistingQueueItems([{ itemId: 500 }, { itemId: 501 }]);

        const stoppedLoadPromise = runtime.loadMedia(createLoadSpec());

        runtime.syncQueue(queueA, 0);
        runtime.stop();
        expect(env.getRemovedQueueIdBatches()).toStrictEqual([
            [399, 401],
            [500, 501]
        ]);

        env.setCurrentQueueItem({ itemId: 550 });
        env.setExistingQueueItems([{ itemId: 550 }]);
        stoppedLoadDeferred.resolve();
        await stoppedLoadPromise;
        expect(env.getInsertedQueueBatches()).toHaveLength(4);

        // 7. QueueManager throwing or returning non-array / non-record getItems() NEVER throws out of syncQueue(), rejects loadMedia(), or aborts onLoadComplete
        env.setQueueItemsProvider(() => null);
        env.setCurrentQueueItem({ itemId: 600 });
        expect(() => {
            runtime.syncQueue(queueA, 0);
        }).not.toThrow();
        expect(env.getInsertedQueueBatches()).toHaveLength(5);

        env.setQueueItemsProvider(() => [
            null,
            { itemId: undefined },
            { itemId: 599 },
            { itemId: 600 }
        ]);
        runtime.syncQueue(queueA, 0);

        const removedBatches = env.getRemovedQueueIdBatches();

        expect(removedBatches[removedBatches.length - 1]).toStrictEqual([599]);
        env.setQueueItemsProvider(null);

        env.setQueueManagerError(new Error('QueueManager crashed'));
        expect(() => {
            runtime.syncQueue(queueA, 0);
        }).not.toThrow();

        // Defer a sync while in-flight, then make QueueManager throw during loadMedia() flush -> loadMedia() still resolves cleanly
        const throwingFlushDeferred = createDeferred();

        env.mocks.load.mockImplementationOnce((request) => {
            env.getLoadedRequests().push(request);

            return throwingFlushDeferred.promise;
        });
        env.setQueueManagerError(null);

        const throwingFlushPromise = runtime.loadMedia(createLoadSpec());

        runtime.syncQueue(queueA, 0);
        env.setQueueManagerError(new Error('QueueManager threw on flush'));
        throwingFlushDeferred.resolve();
        await expect(throwingFlushPromise).resolves.toBeUndefined();

        // PLAYER_LOAD_COMPLETE when QueueManager throws inside flushPendingQueueSync still promotes video playback AND invokes callbacks.onLoadComplete
        const loadCompleteCountBefore = onLoadComplete.mock.calls.length;
        const playingCountBeforeErrorFlush = onPlaying.mock.calls.length;

        video.element.readyState = 4;
        video.element.paused = false;
        video.element.currentTime = 1.5;
        env.dispatchPlayerEvent('PLAYER_LOAD_COMPLETE');

        expect(onPlaying).toHaveBeenCalledTimes(
            playingCountBeforeErrorFlush + 1
        );
        expect(onLoadComplete).toHaveBeenCalledTimes(
            loadCompleteCountBefore + 1
        );

        env.setQueueManagerError(null);
        unsubscribe();
    });

    test('binds native <video> listeners lazily on start, loadMedia, and PLAYER_LOADING, rebinds on element replacement, and cleans up on unsubscribe', async () => {
        const env = installMockCaf();
        const runtime = createCafRuntime();
        const onBuffering = vi.fn();
        const onPlaying = vi.fn();

        const createTrackedVideo = (): {
            readonly dispatch: (type: string) => void;
            readonly element: {
                readonly addEventListener: (
                    type: string,
                    listener: () => void
                ) => void;
                currentTime: number;
                ended: boolean;
                paused: boolean;
                playbackRate: number;
                readyState: number;
                readonly removeEventListener: (
                    type: string,
                    listener: () => void
                ) => void;
                readonly tagName: string;
            };
            readonly listenerCount: () => number;
        } => {
            const listeners = new Map<string, Set<() => void>>();

            return {
                dispatch: (type: string): void => {
                    for (const fn of [...(listeners.get(type) ?? [])]) {
                        fn();
                    }
                },
                element: {
                    addEventListener: (
                        type: string,
                        listener: () => void
                    ): void => {
                        let bucket = listeners.get(type);

                        if (bucket === undefined) {
                            bucket = new Set();
                            listeners.set(type, bucket);
                        }

                        bucket.add(listener);
                    },
                    currentTime: 0,
                    ended: false,
                    paused: false,
                    playbackRate: 1,
                    readyState: 4,
                    removeEventListener: (
                        type: string,
                        listener: () => void
                    ): void => {
                        listeners.get(type)?.delete(listener);
                    },
                    tagName: 'VIDEO'
                },
                listenerCount: (): number => {
                    let total = 0;

                    for (const bucket of listeners.values()) {
                        total += bucket.size;
                    }

                    return total;
                }
            };
        };

        let activeMediaElement: unknown = null;

        vi.stubGlobal('document', {
            getElementById: (): unknown => null,
            querySelector: (selector: string): unknown =>
                selector === 'cast-media-player'
                    ? { getMediaElement: (): unknown => activeMediaElement }
                    : null
        });

        // Subscribe BEFORE context.start() while <cast-media-player> has no <video> yet
        const unsubscribe = runtime.subscribePlayerEvents({
            onBuffering,
            onError: vi.fn(),
            onLoadComplete: vi.fn(),
            onMediaFinished: vi.fn(),
            onPaused: vi.fn(),
            onPlaying,
            onTimeUpdate: vi.fn()
        });

        // <cast-media-player> attaches videoA lazily right before start()
        const videoA = createTrackedVideo();

        activeMediaElement = videoA.element;
        runtime.start();
        expect(videoA.listenerCount()).toBe(7);

        videoA.element.currentTime = 2.5;
        videoA.dispatch('canplay');
        expect(onPlaying).toHaveBeenCalledTimes(1);
        expect(onPlaying).toHaveBeenLastCalledWith(2.5);

        // Replace videoA with videoB lazily before loadMedia() -> detaches videoA, binds videoB
        const videoB = createTrackedVideo();

        videoB.element.readyState = 4;
        videoB.element.currentTime = 5;
        activeMediaElement = videoB.element;
        await runtime.loadMedia(createLoadSpec());

        expect(videoA.listenerCount()).toBe(0);
        expect(videoB.listenerCount()).toBe(7);

        // Fire native reset + playing on videoB to prove live promotion after lazy rebind
        videoB.dispatch('emptied');
        videoB.dispatch('playing');
        expect(onPlaying).toHaveBeenCalledTimes(2);
        expect(onPlaying).toHaveBeenLastCalledWith(5);

        // Replace videoB with videoC lazily before PLAYER_LOADING -> rebinds on PLAYER_LOADING too
        const videoC = createTrackedVideo();

        activeMediaElement = videoC.element;
        env.dispatchPlayerEvent('PLAYER_LOADING');

        expect(videoB.listenerCount()).toBe(0);
        expect(videoC.listenerCount()).toBe(7);
        expect(onBuffering).toHaveBeenCalledTimes(1);

        // Replacing with a non-EventTarget stub detaches videoC cleanly without throwing
        activeMediaElement = { tagName: 'VIDEO' };
        env.dispatchPlayerEvent('PLAYER_LOADING');
        expect(videoC.listenerCount()).toBe(0);

        // Rebind to videoC, then unsubscribe -> all 7 listeners removed and start() does not rebind
        activeMediaElement = videoC.element;
        runtime.start();
        expect(videoC.listenerCount()).toBe(7);

        unsubscribe();
        expect(videoC.listenerCount()).toBe(0);

        runtime.start();
        expect(videoC.listenerCount()).toBe(0);
    });

    test('guards getPrimarySenderId against CAF errors or malformed sender lists and guards installCafInterceptors on invalid hosts', () => {
        const env = installMockCaf();
        const runtime = createCafRuntime();

        env.setSendersProvider(() => {
            throw new Error('CAF senders unavailable');
        });
        expect(runtime.getPrimarySenderId()).toBeNull();

        env.setSendersProvider(() => 'not-an-array');
        expect(runtime.getPrimarySenderId()).toBeNull();

        env.setSendersProvider(() => [{ id: 123 }]);
        expect(runtime.getPrimarySenderId()).toBeNull();

        const noopCleanup = installCafInterceptors(
            {
                clearQueuePlaceholders: vi.fn(),
                isHandlingLocalRateRequest: () => false,
                playerManager: {},
                readNormalizedPlaybackRate: () => 1
            },
            {
                onEditTracksInfo: () => false,
                onQueueJump: () => false,
                onSeek: () => false,
                onStop: vi.fn()
            }
        );

        expect(() => {
            noopCleanup();
        }).not.toThrow();
    });
});
