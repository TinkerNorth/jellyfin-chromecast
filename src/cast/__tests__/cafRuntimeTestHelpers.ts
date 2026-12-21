import { vi } from 'vitest';
import type {
    MediaLoadSpec,
    SessionTransferState
} from '../../domain/metadata';
import { DEFAULT_RECEIVER_PREFERENCES } from '../../domain/preferences';
import type {
    SubtitleEdgeType,
    TextTrackStyleSpec
} from '../../domain/subtitles';

export type MockListener = (event: unknown) => void;
export type MockInterceptorFn = (request: unknown) => unknown;
export type MockPlaybackInfoHandler = (
    loadRequestData: MockLoadRequestData,
    playbackConfig: MockPlaybackConfig
) => MockPlaybackConfig;

export interface MockNetworkRequest {
    headers?: Record<string, string>;
    url?: string;
}

export interface MockTrackEntry {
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
export class FakeHtmlMediaElement {
    public readonly paused = false;
}

/**
 * In-memory stand-in for cast.framework.messages.Image.
 */
export class MockImage {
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
export class MockAudiobookChapterMediaMetadata {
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
export class MockMovieMediaMetadata {
    public images: MockImage[] = [];
    public readonly metadataKind = 'movie';
    public releaseDate = '';
    public subtitle = '';
    public title = '';
}

/**
 * In-memory stand-in for cast.framework.messages.TvShowMediaMetadata.
 */
export class MockTvShowMediaMetadata {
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
export class MockMusicTrackMediaMetadata {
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
export class MockPhotoMediaMetadata {
    public images: MockImage[] = [];
    public readonly metadataKind = 'photo';
    public title = '';
}

/**
 * In-memory stand-in for cast.framework.messages.GenericMediaMetadata.
 */
export class MockGenericMediaMetadata {
    public images: MockImage[] = [];
    public readonly metadataKind = 'generic';
    public releaseDate = '';
    public title = '';
}

/**
 * In-memory stand-in for cast.framework.messages.TextTrackStyle.
 */
export class MockTextTrackStyle {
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
export class MockTrack implements MockTrackEntry {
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
export class MockMediaInformation {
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
export class MockLoadRequestData {
    public activeTrackIds?: number[];
    public autoplay?: boolean;
    public currentTime?: number;
    public media?: MockMediaInformation;
    public playbackRate?: number;
}

/**
 * In-memory stand-in for cast.framework.messages.SetPlaybackRateRequestData.
 */
export class MockSetPlaybackRateRequestData {
    public playbackRate?: number;
    public relativePlaybackRate?: number;
}

/**
 * In-memory stand-in for cast.framework.messages.QueueItem.
 */
export class MockQueueItem {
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
export class MockPlaybackConfig {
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
export class MockCastReceiverOptions {
    public disableIdleTimeout?: boolean;
    public mediaElement?: unknown;
    public playbackConfig?: MockPlaybackConfig;
    public skipMplLoad?: boolean;
    public supportedCommands?: number;
    public useShakaForHls?: boolean;
}

export interface InsertedQueueBatch {
    readonly insertBefore?: number;
    readonly items: MockQueueItem[];
}

export interface MockCafHarness {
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
    readonly setAudioTrackOpError: (
        op:
            | 'getTrackById'
            | 'getTracksByLanguage'
            | 'setActiveById'
            | 'setActiveByLanguage'
            | null,
        err: Error | null
    ) => void;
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
    readonly setQueueOpError: (
        op:
            | 'getCurrentItem'
            | 'getItems'
            | 'insertAfter'
            | 'insertBefore'
            | 'removeItems'
            | null,
        err: Error | null
    ) => void;
    readonly setSenders: (senders: readonly { readonly id: string }[]) => void;
    readonly setSendersProvider: (provider: (() => unknown) | null) => void;
    readonly setStatsProvider: (provider: () => unknown) => void;
    readonly setSystemVolumeProvider: (
        provider: (() => unknown) | undefined
    ) => void;
    readonly setTextManagerError: (err: Error | null) => void;
    readonly setTextTrackOpError: (
        op: 'getTracks' | 'setActiveByIds' | 'setTextTrackStyle' | null,
        err: Error | null
    ) => void;
    readonly setTracks: (tracks: readonly MockTrackEntry[]) => void;
    readonly systemListeners: Map<string, Set<MockListener>>;
}

/**
 * Create a strongly typed in-memory mock of global cast.framework and install it via vi.stubGlobal.
 * @returns MockCafHarness controlling all CAF events, interceptors, and assertions.
 */
export function installMockCaf(): MockCafHarness {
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
    let audioTrackOpError: Readonly<{
        err: Error;
        op:
            | 'getTrackById'
            | 'getTracksByLanguage'
            | 'setActiveById'
            | 'setActiveByLanguage';
    }> | null = null;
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
    let queueOpError: Readonly<{
        err: Error;
        op:
            | 'getCurrentItem'
            | 'getItems'
            | 'insertAfter'
            | 'insertBefore'
            | 'removeItems';
    }> | null = null;
    let senders: readonly { readonly id: string }[] = [];
    let sendersProvider: (() => unknown) | null = null;
    let startOptions: MockCastReceiverOptions | null = null;
    let statsProvider: () => unknown = () => ({});
    let textManagerError: Error | null = null;
    let textTrackOpError: Readonly<{
        err: Error;
        op: 'getTracks' | 'setActiveByIds' | 'setTextTrackStyle';
    }> | null = null;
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
        getTrackById: (id: number): MockTrackEntry | undefined => {
            if (audioTrackOpError?.op === 'getTrackById') {
                throw audioTrackOpError.err;
            }

            return audioTracks.find((entry) => entry.trackId === id);
        },
        getTracks: (): readonly MockTrackEntry[] => [...audioTracks],
        getTracksByLanguage: (language: string): MockTrackEntry[] => {
            if (audioTrackOpError?.op === 'getTracksByLanguage') {
                throw audioTrackOpError.err;
            }

            return audioTracks.filter(
                (entry) =>
                    entry.language?.toLowerCase() === language.toLowerCase()
            );
        },
        setActiveById: (id: number): void => {
            if (audioTrackOpError?.op === 'setActiveById') {
                throw audioTrackOpError.err;
            }

            activeAudioIdCalls.push(id);
        },
        setActiveByLanguage: (language: string): void => {
            if (audioTrackOpError?.op === 'setActiveByLanguage') {
                throw audioTrackOpError.err;
            }

            activeAudioLanguageCalls.push(language);
        }
    };

    const textTracksManager = {
        getTracks: (): readonly MockTrackEntry[] => {
            if (textTrackOpError?.op === 'getTracks') {
                throw textTrackOpError.err;
            }

            return [...tracks];
        },
        setActiveByIds: (ids: number[] | null): void => {
            if (textTrackOpError?.op === 'setActiveByIds') {
                throw textTrackOpError.err;
            }

            activeTrackCalls.push(ids !== null ? [...ids] : null);
        },
        setTextTrackStyle: (style: MockTextTrackStyle): void => {
            if (textTrackOpError?.op === 'setTextTrackStyle') {
                throw textTrackOpError.err;
            }

            appliedStyles.push(style);
        }
    };

    const queueManager = {
        getCurrentItem: (): { readonly itemId?: number } | null => {
            if (queueOpError?.op === 'getCurrentItem') {
                throw queueOpError.err;
            }

            return currentQueueItem;
        },
        getItems: (): unknown => {
            if (queueOpError?.op === 'getItems') {
                throw queueOpError.err;
            }

            return queueItemsProvider !== null
                ? queueItemsProvider()
                : [...existingQueueItems];
        },
        insertItems: (items: MockQueueItem[], insertBefore?: number): void => {
            if (
                insertBefore !== undefined &&
                queueOpError?.op === 'insertBefore'
            ) {
                throw queueOpError.err;
            }

            if (
                insertBefore === undefined &&
                queueOpError?.op === 'insertAfter'
            ) {
                throw queueOpError.err;
            }

            insertedQueueBatches.push({
                ...(insertBefore !== undefined ? { insertBefore } : {}),
                items: [...items]
            });
        },
        removeItems: (itemIds: number[]): void => {
            if (queueOpError?.op === 'removeItems') {
                throw queueOpError.err;
            }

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
        setAudioTrackOpError: (op, err): void => {
            audioTrackOpError =
                op !== null && err !== null ? { err, op } : null;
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
        setQueueOpError: (op, err): void => {
            queueOpError = op !== null && err !== null ? { err, op } : null;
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
        setTextTrackOpError: (op, err): void => {
            textTrackOpError = op !== null && err !== null ? { err, op } : null;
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
export function createLoadSpec(
    overrides: Partial<MediaLoadSpec> = {}
): MediaLoadSpec {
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
export function createStyleSpec(
    edgeType: SubtitleEdgeType
): TextTrackStyleSpec {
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
export function createTransferState(): SessionTransferState {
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

export interface MockNativeVideoOptions {
    readonly currentTime?: number;
    readonly ended?: boolean;
    readonly paused?: boolean;
    readonly playbackRate?: number;
    readonly readyState?: number;
    readonly supportRvfc?: boolean;
}

export interface MockNativeVideoHandle {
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
export function installMockNativeVideo(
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

/**
 * Reset fake timers, global stubs, and Vitest mocks between CAF runtime test cases.
 */
export function resetCafTestMocks(): void {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
}
