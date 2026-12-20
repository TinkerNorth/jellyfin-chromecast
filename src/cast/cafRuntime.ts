import type {
    MediaLoadSpec,
    MediaMetadataSpec,
    SessionTransferState
} from '../domain/metadata';
import { classifyServerAddress } from '../domain/networkDiagnostics';
import { parseReceiverPreferences } from '../domain/preferences';
import type { BusMessage, PlaybackTelemetry } from '../domain/state';
import type { SubtitleEdgeType, TextTrackStyleSpec } from '../domain/subtitles';
import type { JellyfinItem, RepeatMode } from '../jellyfin/types';
import type { RawDeviceCapabilities } from './capabilityProbe';
import type {
    CastAuthHeaderProvider,
    CastBufferProfile,
    CastCustomMessageEvent,
    CastDeviceUiCapabilities,
    CastInterceptorHandlers,
    CastPlayerEventCallbacks,
    CastQueueSyncItem,
    CastRuntimePort,
    CastSystemEventCallbacks,
    CastTextTrackInfo
} from './types';

const DEFAULT_AUTO_PAUSE_DURATION_SEC = 1;
const DEFAULT_AUTO_RESUME_DURATION_SEC = 5;
const DEFAULT_SEGMENT_RETRY_LIMIT = 3;
const HIGH_BITRATE_THRESHOLD_BPS = 15_000_000;
const MAX_PLAYBACK_RATE = 2;
const MEDIA_READY_STATE_CURRENT_DATA = 2;
const MIN_PLAYBACK_RATE = 0.5;
const NATIVE_PLAYING_FALLBACK_MS = 80;

interface ShakaBufferBounds {
    readonly bufferBehind: number;
    readonly bufferingGoal: number;
    readonly rebufferingGoal: number;
}

interface ShakaBufferProfileSpec {
    readonly highBitrate: ShakaBufferBounds;
    readonly standard: ShakaBufferBounds;
}

const SHAKA_BUFFER_PROFILES: Readonly<
    Record<CastBufferProfile, ShakaBufferProfileSpec>
> = Object.freeze({
    balanced: Object.freeze({
        highBitrate: Object.freeze({
            bufferBehind: 4,
            bufferingGoal: 8,
            rebufferingGoal: 2
        }),
        standard: Object.freeze({
            bufferBehind: 10,
            bufferingGoal: 20,
            rebufferingGoal: 2
        })
    }),
    fast: Object.freeze({
        highBitrate: Object.freeze({
            bufferBehind: 3,
            bufferingGoal: 6,
            rebufferingGoal: 1
        }),
        standard: Object.freeze({
            bufferBehind: 6,
            bufferingGoal: 12,
            rebufferingGoal: 1
        })
    }),
    stable: Object.freeze({
        highBitrate: Object.freeze({
            bufferBehind: 4,
            bufferingGoal: 10,
            rebufferingGoal: 3
        }),
        standard: Object.freeze({
            bufferBehind: 12,
            bufferingGoal: 24,
            rebufferingGoal: 3
        })
    })
});

type CastMetadataInstance =
    | framework.messages.AudiobookChapterMediaMetadata
    | framework.messages.GenericMediaMetadata
    | framework.messages.MovieMediaMetadata
    | framework.messages.MusicTrackMediaMetadata
    | framework.messages.PhotoMediaMetadata
    | framework.messages.TvShowMediaMetadata;

type PartialSessionStatePayload<
    T extends { sessionState: framework.messages.SessionState }
> = Omit<T, 'sessionState'> & {
    sessionState?: framework.messages.SessionState | null;
};

interface VideoFrameElement extends HTMLMediaElement {
    cancelVideoFrameCallback?: (handle: number) => void;
    requestVideoFrameCallback?: (callback: () => void) => number;
    readonly videoWidth?: number;
}

interface CastMediaPlayerElement extends HTMLElement {
    getMediaElement?: () => VideoFrameElement | null;
}

interface LoadStartMetadata {
    readonly isAudioOnly: boolean;
    readonly isLive: boolean;
}

/**
 * Check whether a media element still holds active or loaded outgoing media.
 * @param video - Target media element or null.
 * @returns True when readyState > 0, currentTime > 0, or playback is not paused.
 */
function hasActiveOutgoingMedia(video: VideoFrameElement | null): boolean {
    if (!video) {
        return false;
    }

    const readyState = readFiniteNumber(video.readyState) ?? 0;

    return (
        readyState > 0 ||
        (Number.isFinite(video.currentTime) && video.currentTime > 0) ||
        !video.paused
    );
}

/**
 * Check whether a resolved media element exposes DOM EventTarget listener methods.
 * @param element - Candidate media element or lightweight test stub.
 * @returns True when addEventListener and removeEventListener are callable functions.
 */
function hasDomEventListeners(
    element: VideoFrameElement | null
): element is VideoFrameElement {
    const raw: unknown = element;

    return (
        isRecord(raw) &&
        typeof raw['addEventListener'] === 'function' &&
        typeof raw['removeEventListener'] === 'function'
    );
}

/**
 * Check whether a media element has reached at least HAVE_CURRENT_DATA (readyState >= 2).
 * @param video - Target video or media element.
 * @param fallbackWhenUnavailable - Result when readyState is missing on lightweight test stubs.
 * @returns True when readyState >= 2 or unavailable with a true fallback.
 */
function hasVideoCurrentData(
    video: VideoFrameElement,
    fallbackWhenUnavailable: boolean
): boolean {
    const readyState = readFiniteNumber(video.readyState);

    return readyState === null
        ? fallbackWhenUnavailable
        : readyState >= MEDIA_READY_STATE_CURRENT_DATA;
}

/**
 * Check whether a DOM element is a directly playable HTMLMediaElement (e.g. pure `<video>`).
 * @param element - Candidate DOM node or test stub.
 * @returns True when the element is an HTMLMediaElement or video-like node.
 */
function isDirectMediaElement(element: unknown): element is VideoFrameElement {
    if (!isRecord(element)) {
        return false;
    }

    if (
        typeof HTMLMediaElement !== 'undefined' &&
        element instanceof HTMLMediaElement
    ) {
        return true;
    }

    return (
        typeof element['play'] === 'function' || element['tagName'] === 'VIDEO'
    );
}

/**
 * Locate the pure `<video id="video-player">` element or fall back to `<cast-media-player>`.
 * @returns VideoFrameElement or null when no media element is attached.
 */
function resolveCastMediaElement(): VideoFrameElement | null {
    if (typeof document === 'undefined') {
        return null;
    }

    const byId: unknown = document.getElementById('video-player');

    if (isDirectMediaElement(byId)) {
        return byId;
    }

    const playerEl =
        document.querySelector<CastMediaPlayerElement>('cast-media-player');

    return playerEl?.getMediaElement?.() ?? null;
}

/**
 * Convert a pure MediaMetadataSpec into a CAF MediaMetadata class instance.
 * @param spec - Pure metadata specification.
 * @returns CAF MediaMetadata instance.
 */
function buildCafMetadata(spec: MediaMetadataSpec): CastMetadataInstance {
    const { messages } = cast.framework;
    const images = spec.posterUrl ? [new messages.Image(spec.posterUrl)] : [];

    switch (spec.kind) {
        case 'audiobook': {
            const meta = new messages.AudiobookChapterMediaMetadata();

            meta.title = spec.title;
            meta.bookTitle = spec.bookTitle ?? '';
            meta.chapterTitle = spec.chapterTitle ?? '';
            meta.chapterNumber = spec.chapterNumber ?? 0;
            meta.images = images;

            return meta;
        }
        case 'movie': {
            const meta = new messages.MovieMediaMetadata();

            meta.title = spec.title;
            meta.subtitle = spec.subtitle ?? '';
            meta.releaseDate = spec.releaseDate ?? '';
            meta.images = images;

            return meta;
        }
        case 'tvShow': {
            const meta = new messages.TvShowMediaMetadata();

            meta.title = spec.title;
            meta.seriesTitle = spec.seriesTitle ?? '';
            meta.season = spec.season ?? 0;
            meta.episode = spec.episode ?? 0;
            meta.originalAirdate = spec.releaseDate ?? '';
            meta.images = images;

            return meta;
        }
        case 'music': {
            const meta = new messages.MusicTrackMediaMetadata();

            meta.title = spec.title;
            meta.artist = spec.artist ?? '';
            meta.albumArtist = spec.albumArtist ?? '';
            meta.albumName = spec.albumName ?? '';
            meta.releaseDate = spec.releaseDate ?? '';
            meta.images = images;

            return meta;
        }
        case 'photo': {
            const meta = new messages.PhotoMediaMetadata();

            meta.title = spec.title;
            meta.images = images;

            return meta;
        }
        case 'generic': {
            const meta = new messages.GenericMediaMetadata();

            meta.title = spec.title;
            meta.releaseDate = spec.releaseDate ?? '';
            meta.images = images;

            return meta;
        }
    }
}

/**
 * Build a CAF QueueItem from a pure CastQueueSyncItem descriptor.
 * @param item - Queue item specification.
 * @returns CAF QueueItem instance.
 */
function buildCafQueueItem(
    item: CastQueueSyncItem
): framework.messages.QueueItem {
    const { messages } = cast.framework;
    const mediaInfo = new messages.MediaInformation();

    mediaInfo.contentId = item.contentId;
    mediaInfo.contentType = item.contentType;
    mediaInfo.metadata = buildCafMetadata(item.metadata);

    const queueItem = new messages.QueueItem(item.itemId);

    queueItem.itemId = item.itemId;
    queueItem.media = mediaInfo;

    return queueItem;
}

/**
 * Map a SubtitleEdgeType string to CAF TextTrackEdgeType.
 * @param edgeType - Domain subtitle edge type.
 * @returns CAF TextTrackEdgeType enum value.
 */
function toCafEdgeType(
    edgeType: SubtitleEdgeType
): framework.messages.TextTrackEdgeType {
    const { TextTrackEdgeType } = cast.framework.messages;

    switch (edgeType) {
        case 'DEPRESSED':
            return TextTrackEdgeType.DEPRESSED;
        case 'DROP_SHADOW':
            return TextTrackEdgeType.DROP_SHADOW;
        case 'NONE':
            return TextTrackEdgeType.NONE;
        case 'OUTLINE':
            return TextTrackEdgeType.OUTLINE;
        case 'RAISED':
            return TextTrackEdgeType.RAISED;
    }
}

/**
 * Narrow an unknown value to a non-array plain key-value record.
 * @param value - Candidate value.
 * @returns True if non-null plain object.
 */
function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Normalize an RFC 5646 language tag to lowercase hyphenated form.
 * @param language - Candidate language tag.
 * @returns Normalized language tag or empty string.
 */
function normalizeLanguageTag(language: string | null | undefined): string {
    return language ? language.trim().toLowerCase().replace(/_/g, '-') : '';
}

/**
 * Match a track language tag against a normalized RFC 5646 target language prefix.
 * @param trackLanguage - Candidate track language tag.
 * @param targetLanguage - Normalized non-empty target language tag.
 * @returns True when the tags match exactly or by RFC 5646 prefix.
 */
function matchesLanguageTag(
    trackLanguage: string | undefined,
    targetLanguage: string
): boolean {
    const track = normalizeLanguageTag(trackLanguage);

    if (!track) {
        return false;
    }

    if (track === targetLanguage) {
        return true;
    }

    return (
        track.startsWith(`${targetLanguage}-`) ||
        targetLanguage.startsWith(`${track}-`)
    );
}

/**
 * Read a playSessionId string safely from CAF MediaInformation.customData.
 * @param mediaInfo - Active CAF MediaInformation, if any.
 * @returns playSessionId string or null.
 */
function readPlaySessionId(
    mediaInfo: framework.messages.MediaInformation | null | undefined
): string | null {
    const customData: unknown = mediaInfo?.customData;

    if (isRecord(customData)) {
        const value = customData['playSessionId'];

        if (typeof value === 'string' && value.length > 0) {
            return value;
        }
    }

    return null;
}

/**
 * Normalize an unknown stat field value to a finite number or null.
 * @param value - Candidate stat value.
 * @returns Finite number or null.
 */
function readFiniteNumber(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * Read a non-empty string property from an untrusted record.
 * @param record - Object record.
 * @param key - Property name.
 * @returns Non-empty string or null.
 */
function readNonEmptyString(
    record: Readonly<Record<string, unknown>>,
    key: string
): string | null {
    const value = record[key];

    return typeof value === 'string' && value.length > 0 ? value : null;
}

/**
 * Validate a RepeatMode string from transferred session state.
 * @param value - Candidate RepeatMode value.
 * @returns Valid RepeatMode or null.
 */
function parseTransferRepeatMode(value: unknown): RepeatMode | null {
    if (
        value === 'RepeatAll' ||
        value === 'RepeatNone' ||
        value === 'RepeatOne'
    ) {
        return value;
    }

    return null;
}

/**
 * Validate and freeze a Jellyfin SessionTransferState record from CAF Stream Transfer customData.
 * @param value - Untrusted jellyfinTransfer payload.
 * @returns Frozen SessionTransferState or null when invalid.
 */
function parseSessionTransferState(
    value: unknown
): SessionTransferState | null {
    if (!isRecord(value)) {
        return null;
    }

    const rawAuth = value['auth'];
    const rawQueueItems = value['queueItems'];
    const rawPreferences = value['preferences'];

    if (
        !isRecord(rawAuth) ||
        !Array.isArray(rawQueueItems) ||
        !isRecord(rawPreferences)
    ) {
        return null;
    }

    const accessToken = readNonEmptyString(rawAuth, 'accessToken');
    const clientVersion = readNonEmptyString(rawAuth, 'clientVersion');
    const deviceId = readNonEmptyString(rawAuth, 'deviceId');
    const deviceName = readNonEmptyString(rawAuth, 'deviceName');
    const serverAddress = readNonEmptyString(rawAuth, 'serverAddress');
    const currentIndex = readFiniteNumber(value['currentIndex']);
    const playbackRate = readFiniteNumber(value['playbackRate']);
    const repeatMode = parseTransferRepeatMode(value['repeatMode']);
    const startPositionTicks = readFiniteNumber(value['startPositionTicks']);

    if (
        !accessToken ||
        !clientVersion ||
        !deviceId ||
        !deviceName ||
        !serverAddress ||
        !classifyServerAddress(serverAddress).isValid ||
        currentIndex === null ||
        playbackRate === null ||
        playbackRate <= 0 ||
        repeatMode === null ||
        startPositionTicks === null ||
        startPositionTicks < 0
    ) {
        return null;
    }

    const queueItems: JellyfinItem[] = rawQueueItems.filter(
        (entry): entry is JellyfinItem => isRecord(entry)
    );

    return Object.freeze({
        auth: Object.freeze({
            accessToken,
            clientVersion,
            deviceId,
            deviceName,
            serverAddress
        }),
        currentIndex: Math.trunc(currentIndex),
        playbackRate,
        preferences: parseReceiverPreferences(rawPreferences),
        queueItems: Object.freeze(queueItems),
        repeatMode,
        startPositionTicks: Math.round(startPositionTicks)
    });
}

/**
 * Estimate incoming stream bitrate in bps from LoadRequestData metadata, HLS URL query, or measured bandwidth hint.
 * @param loadRequestData - Incoming CAF LoadRequestData.
 * @param bandwidthHintBps - Measured BitrateTest hint in bps, if available.
 * @returns Estimated stream bitrate in bits per second.
 */
function resolveEstimatedBitrateBps(
    loadRequestData: Readonly<{
        media?: Readonly<{
            contentId?: string;
            customData?: unknown;
        }> | null;
    }>,
    bandwidthHintBps: number | null
): number {
    const customData: unknown = loadRequestData.media?.customData;

    if (isRecord(customData)) {
        const explicitBitrate = readFiniteNumber(customData['bitrate']);

        if (explicitBitrate !== null && explicitBitrate > 0) {
            return explicitBitrate;
        }
    }

    const match = /[?&]VideoBitrate=(\d+)/i.exec(
        loadRequestData.media?.contentId ?? ''
    );

    if (match?.[1]) {
        const parsed = Number(match[1]);

        if (parsed > 0) {
            return parsed;
        }
    }

    return bandwidthHintBps ?? 0;
}

/**
 * Build resilient adaptive Shaka streaming buffer, retry, and ABR configuration for CAF playback.
 * @param highBitrate - True for high-bitrate 4K/HD streams (>= 15 Mbps) requiring tighter MSE memory bounds.
 * @param autoResumeDurationSec - Active auto-resume threshold in seconds.
 * @param bandwidthHintBps - Positive measured bandwidth estimate in bps, or null.
 * @param bufferProfile - Active Shaka buffer profile ('fast', 'balanced', or 'stable').
 * @returns Read-only Shaka configuration record.
 */
function buildShakaConfig(
    highBitrate: boolean,
    autoResumeDurationSec: number,
    bandwidthHintBps: number | null,
    bufferProfile: CastBufferProfile
): Readonly<Record<string, unknown>> {
    const profileSpec = SHAKA_BUFFER_PROFILES[bufferProfile];
    const bounds = highBitrate ? profileSpec.highBitrate : profileSpec.standard;
    const streaming = {
        bufferBehind: bounds.bufferBehind,
        bufferingGoal: Math.max(bounds.bufferingGoal, autoResumeDurationSec),
        rebufferingGoal: bounds.rebufferingGoal,
        retryParameters: {
            backoffFactor: 2,
            baseDelay: 500,
            fuzzFactor: 0.3,
            maxAttempts: 4,
            timeout: 15_000
        },
        stallEnabled: true,
        stallThreshold: 1
    };

    if (bandwidthHintBps !== null) {
        return {
            abr: {
                defaultBandwidthEstimate: bandwidthHintBps
            },
            streaming
        };
    }

    return { streaming };
}

/**
 * Create the live browser Google Cast CAF v3 runtime adapter.
 * @returns CastRuntimePort backed by cast.framework.CastReceiverContext.
 */
export function createCafRuntime(): CastRuntimePort {
    const context = cast.framework.CastReceiverContext.getInstance();
    const loadStartHooks = new Set<(meta: LoadStartMetadata) => void>();
    const playerManager = context.getPlayerManager();
    const stopHooks = new Set<() => void>();
    let activeBufferProfile: CastBufferProfile = 'balanced';
    let activePlaybackConfig: framework.PlaybackConfig | null = null;
    let authProvider: CastAuthHeaderProvider | null = null;
    let handlingLocalRateRequest = false;
    let pendingAutoResumeDurationSec = DEFAULT_AUTO_RESUME_DURATION_SEC;
    let streamingBandwidthHintBps: number | null = null;

    /**
     * Read the number of currently connected Cast senders safely.
     * @returns Non-negative connected sender count.
     */
    function readConnectedSenderCount(): number {
        try {
            const senders: unknown = context.getSenders();

            return Array.isArray(senders) ? senders.length : 0;
        } catch {
            return 0;
        }
    }

    /**
     * Read all CAF DeviceCapabilities flags into a frozen RawDeviceCapabilities snapshot.
     * @returns Frozen RawDeviceCapabilities.
     */
    function readRawDeviceCapabilities(): RawDeviceCapabilities {
        const caps = context.getDeviceCapabilities();
        const {
            CAST_LITE_ONLY,
            DISPLAY_SUPPORTED,
            DPAD_INPUT_SUPPORTED,
            HI_RES_AUDIO_SUPPORTED,
            IS_DOLBY_ATMOS_SUPPORTED,
            IS_DV_SUPPORTED,
            IS_GROUP,
            IS_HDR_SUPPORTED,
            SLEEP_TIMER_OVERLAY_SUPPORTED,
            TOUCH_INPUT_SUPPORTED
        } = cast.framework.system.DeviceCapabilities;

        return Object.freeze({
            castLiteOnly: Boolean(caps?.[CAST_LITE_ONLY]),
            displaySupported: Boolean(caps?.[DISPLAY_SUPPORTED]),
            dolbyAtmosSupported: Boolean(caps?.[IS_DOLBY_ATMOS_SUPPORTED]),
            dpadInputSupported: Boolean(caps?.[DPAD_INPUT_SUPPORTED]),
            dvSupported: Boolean(caps?.[IS_DV_SUPPORTED]),
            hdrSupported: Boolean(caps?.[IS_HDR_SUPPORTED]),
            hiResAudioSupported: Boolean(caps?.[HI_RES_AUDIO_SUPPORTED]),
            isGroup: Boolean(caps?.[IS_GROUP]),
            sleepTimerOverlaySupported: Boolean(
                caps?.[SLEEP_TIMER_OVERLAY_SUPPORTED]
            ),
            touchInputSupported: Boolean(caps?.[TOUCH_INPUT_SUPPORTED])
        });
    }

    /**
     * Read the active CAF player playback rate with a safe fallback to 1x.
     * @returns Positive finite playback rate.
     */
    function readNormalizedPlaybackRate(): number {
        const rate = playerManager.getPlaybackRate();

        return Number.isFinite(rate) && rate > 0 ? rate : 1;
    }

    /**
     * Attach Jellyfin Authorization headers to outgoing CAF media requests when configured.
     * @param requestInfo - CAF NetworkRequestInfo.
     */
    function applyAuthHeader(requestInfo: framework.NetworkRequestInfo): void {
        if (!authProvider || !requestInfo.url) {
            return;
        }

        const header = authProvider.getAuthorizationHeader(requestInfo.url);

        if (header) {
            requestInfo.headers = {
                ...requestInfo.headers,
                Authorization: header
            };
        }
    }

    return Object.freeze({
        addCustomMessageListener: (
            namespace: string,
            listener: (event: CastCustomMessageEvent) => void
        ): (() => void) => {
            const handler = (event: framework.system.Message): void => {
                listener({
                    data: event.data,
                    senderId: event.senderId
                });
            };

            context.addCustomMessageListener(namespace, handler);

            return (): void => {
                context.removeCustomMessageListener(namespace, handler);
            };
        },
        applyAudioTrack: (trackId: number, language?: string): boolean => {
            try {
                const manager = playerManager.getAudioTracksManager();

                if (manager.getTrackById(trackId)) {
                    manager.setActiveById(trackId);

                    return true;
                }

                const trimmedLanguage = language?.trim();

                if (
                    trimmedLanguage &&
                    manager.getTracksByLanguage(trimmedLanguage).length > 0
                ) {
                    manager.setActiveByLanguage(trimmedLanguage);

                    return true;
                }

                return false;
            } catch {
                return false;
            }
        },
        applyTextTrack: (
            trackIndex: number | null,
            styleSpec: TextTrackStyleSpec,
            language?: string | null
        ): void => {
            try {
                const manager = playerManager.getTextTracksManager();

                if (trackIndex == null) {
                    manager.setActiveByIds(null);

                    return;
                }

                const availableTracks = manager.getTracks();
                let resolvedTrackId: number | undefined = availableTracks.find(
                    (track) => track.trackId === trackIndex
                )?.trackId;

                if (resolvedTrackId === undefined) {
                    const normalizedLanguage = normalizeLanguageTag(language);

                    if (normalizedLanguage) {
                        const inbandMatch = availableTracks.find(
                            (track) =>
                                Boolean(track.isInband) &&
                                matchesLanguageTag(
                                    track.language,
                                    normalizedLanguage
                                )
                        );
                        const fallbackMatch =
                            inbandMatch ??
                            availableTracks.find((track) =>
                                matchesLanguageTag(
                                    track.language,
                                    normalizedLanguage
                                )
                            );

                        resolvedTrackId = fallbackMatch?.trackId;
                    }
                }

                if (resolvedTrackId === undefined) {
                    return;
                }

                const style = new cast.framework.messages.TextTrackStyle();

                style.backgroundColor = styleSpec.backgroundColor;
                style.edgeColor = styleSpec.edgeColor;
                style.edgeType = toCafEdgeType(styleSpec.edgeType);
                style.fontFamily = styleSpec.fontFamily;
                style.fontScale = styleSpec.fontScale;
                style.foregroundColor = styleSpec.foregroundColor;
                style.windowColor = styleSpec.windowColor;
                style.windowType =
                    cast.framework.messages.TextTrackWindowType.NONE;

                manager.setTextTrackStyle(style);
                manager.setActiveByIds([resolvedTrackId]);
            } catch {
                return;
            }
        },
        canDisplayType: (
            mimeType: string,
            codecs?: string,
            width?: number,
            height?: number,
            framerate?: number
        ): boolean =>
            context.canDisplayType(mimeType, codecs, width, height, framerate),
        findInPlaceAudioTrackId: (
            audioStreamIndex: number,
            language?: string | null
        ): number | undefined => {
            try {
                const tracks = playerManager
                    .getAudioTracksManager()
                    .getTracks();

                if (tracks.length <= 1) {
                    return undefined;
                }

                const exactMatch = tracks.find(
                    (track) => track.trackId === audioStreamIndex
                );

                if (exactMatch) {
                    return exactMatch.trackId;
                }

                const normalizedLanguage = normalizeLanguageTag(language);

                if (!normalizedLanguage) {
                    return undefined;
                }

                const languageMatches = tracks.filter((track) =>
                    matchesLanguageTag(track.language, normalizedLanguage)
                );
                const [firstMatch, secondMatch] = languageMatches;

                return firstMatch && !secondMatch
                    ? firstMatch.trackId
                    : undefined;
            } catch {
                return undefined;
            }
        },
        getConnectedSenderCount: (): number => readConnectedSenderCount(),
        getCurrentTimeSec: (): number => playerManager.getCurrentTimeSec(),
        getDeviceUiCapabilities: (): CastDeviceUiCapabilities => {
            const caps = readRawDeviceCapabilities();

            return Object.freeze({
                castLiteOnly: Boolean(caps.castLiteOnly),
                dpadInputSupported: Boolean(caps.dpadInputSupported),
                touchInputSupported: Boolean(caps.touchInputSupported)
            });
        },
        getPlaybackRate: (): number => readNormalizedPlaybackRate(),
        getPlaybackTelemetry: (): PlaybackTelemetry | null => {
            try {
                const rawStats: unknown = playerManager.getStats();

                if (!isRecord(rawStats)) {
                    return null;
                }

                return Object.freeze({
                    decodedFrames: readFiniteNumber(rawStats['decodedFrames']),
                    droppedFrames: readFiniteNumber(rawStats['droppedFrames']),
                    estimatedBandwidthBps: readFiniteNumber(
                        rawStats['estimatedBandwidth']
                    ),
                    height: readFiniteNumber(rawStats['height']),
                    stallsDetected: readFiniteNumber(
                        rawStats['stallsDetected']
                    ),
                    streamBandwidthBps: readFiniteNumber(
                        rawStats['streamBandwidth']
                    ),
                    width: readFiniteNumber(rawStats['width'])
                });
            } catch {
                return null;
            }
        },
        getPrimarySenderId: (): string | null => {
            const senders = context.getSenders();

            return senders[0]?.id ?? null;
        },
        getRawDeviceCapabilities: (): RawDeviceCapabilities =>
            readRawDeviceCapabilities(),
        getTextTracks: (): readonly CastTextTrackInfo[] => {
            try {
                return Object.freeze(
                    playerManager
                        .getTextTracksManager()
                        .getTracks()
                        .map((track) =>
                            Object.freeze({
                                ...(track.language !== undefined
                                    ? { language: track.language }
                                    : {}),
                                trackId: track.trackId
                            })
                        )
                );
            } catch {
                return Object.freeze([]);
            }
        },
        installInterceptors: (
            handlers: CastInterceptorHandlers
        ): (() => void) => {
            const { MessageType } = cast.framework.messages;
            const register = <TRequest>(
                type: framework.messages.MessageType,
                fn: ((request: TRequest) => TRequest | null) | null
            ): void => {
                Reflect.apply(
                    playerManager.setMessageInterceptor.bind(playerManager),
                    playerManager,
                    [type, fn]
                );
            };

            register<framework.messages.SeekRequestData>(
                MessageType.SEEK,
                (request) => {
                    if (
                        request.currentTime !== undefined &&
                        handlers.onSeek(request.currentTime)
                    ) {
                        return null;
                    }

                    return request;
                }
            );

            register<framework.messages.EditTracksInfoRequestData>(
                MessageType.EDIT_TRACKS_INFO,
                (request) => {
                    const ids = request.activeTrackIds ?? [];

                    if (handlers.onEditTracksInfo(ids)) {
                        return null;
                    }

                    return request;
                }
            );

            register<framework.messages.EditAudioTracksRequestData>(
                MessageType.EDIT_AUDIO_TRACKS,
                (request) => {
                    if (handlers.onEditAudioTracks?.(request.language)) {
                        return null;
                    }

                    return request;
                }
            );

            register<framework.messages.SetPlaybackRateRequestData>(
                MessageType.SET_PLAYBACK_RATE,
                (request) => {
                    if (handlingLocalRateRequest) {
                        return request;
                    }

                    let targetRate: number | undefined;

                    if (
                        typeof request.playbackRate === 'number' &&
                        Number.isFinite(request.playbackRate) &&
                        request.playbackRate > 0
                    ) {
                        targetRate = request.playbackRate;
                    } else if (
                        typeof request.relativePlaybackRate === 'number' &&
                        Number.isFinite(request.relativePlaybackRate) &&
                        request.relativePlaybackRate > 0
                    ) {
                        targetRate =
                            readNormalizedPlaybackRate() *
                            request.relativePlaybackRate;
                    }

                    if (
                        targetRate !== undefined &&
                        handlers.onSetPlaybackRate?.(targetRate)
                    ) {
                        return null;
                    }

                    return request;
                }
            );

            register<
                PartialSessionStatePayload<framework.messages.StoreSessionResponseData>
            >(MessageType.SESSION_STATE, (response) => {
                const transferState = handlers.onStoreSession?.();

                if (transferState && response.sessionState) {
                    const existingCustomData: unknown =
                        response.sessionState.customData;

                    response.sessionState.customData = {
                        ...(isRecord(existingCustomData)
                            ? existingCustomData
                            : {}),
                        jellyfinTransfer: transferState
                    };
                }

                return response;
            });

            register<
                PartialSessionStatePayload<framework.messages.ResumeSessionRequestData>
            >(MessageType.RESUME_SESSION, (request) => {
                const customData: unknown = request.sessionState?.customData;

                if (isRecord(customData)) {
                    const transferState = parseSessionTransferState(
                        customData['jellyfinTransfer']
                    );

                    if (
                        transferState &&
                        handlers.onResumeSession?.(transferState)
                    ) {
                        return null;
                    }
                }

                return request;
            });

            register<framework.messages.RequestData>(
                MessageType.STOP,
                (request) => {
                    handlers.onStop();

                    return request;
                }
            );

            register<framework.messages.QueueUpdateRequestData>(
                MessageType.QUEUE_UPDATE,
                (request) => {
                    const jump = request.jump ?? 0;

                    if (jump !== 0 && handlers.onQueueJump(jump)) {
                        return null;
                    }

                    return request;
                }
            );

            return (): void => {
                register(MessageType.SEEK, null);
                register(MessageType.EDIT_TRACKS_INFO, null);
                register(MessageType.EDIT_AUDIO_TRACKS, null);
                register(MessageType.SET_PLAYBACK_RATE, null);
                register(MessageType.SESSION_STATE, null);
                register(MessageType.RESUME_SESSION, null);
                register(MessageType.STOP, null);
                register(MessageType.QUEUE_UPDATE, null);
            };
        },
        loadMedia: async (spec: MediaLoadSpec): Promise<void> => {
            const loadMeta: LoadStartMetadata = {
                isAudioOnly: spec.contentType
                    .toLowerCase()
                    .startsWith('audio/'),
                isLive: spec.streamType === 'LIVE'
            };

            for (const onLoadStart of loadStartHooks) {
                onLoadStart(loadMeta);
            }

            const { messages } = cast.framework;
            const mediaInfo = new messages.MediaInformation();

            mediaInfo.contentId = spec.contentId;
            mediaInfo.contentType = spec.contentType;
            mediaInfo.streamType =
                spec.streamType === 'LIVE'
                    ? messages.StreamType.LIVE
                    : messages.StreamType.BUFFERED;
            mediaInfo.metadata = buildCafMetadata(spec.metadata);
            mediaInfo.customData = { ...spec.customData };

            if (spec.duration !== undefined) {
                mediaInfo.duration = spec.duration;
            }

            if (spec.hlsSegmentFormat === 'FMP4') {
                mediaInfo.hlsSegmentFormat = messages.HlsSegmentFormat.FMP4;
                mediaInfo.hlsVideoSegmentFormat =
                    messages.HlsVideoSegmentFormat.FMP4;
            } else if (spec.hlsSegmentFormat === 'TS') {
                mediaInfo.hlsSegmentFormat = messages.HlsSegmentFormat.TS;
                mediaInfo.hlsVideoSegmentFormat =
                    messages.HlsVideoSegmentFormat.MPEG2_TS;
            }

            const subtitleTracks: framework.messages.Track[] = [];

            for (const trackSpec of spec.tracks) {
                if (trackSpec.isHlsInband) {
                    continue;
                }

                const track = new messages.Track(
                    trackSpec.trackId,
                    messages.TrackType.TEXT
                );

                track.subtype = messages.TextTrackType.SUBTITLES;
                track.name = trackSpec.name;
                track.language = trackSpec.language;

                if (!trackSpec.isClientRendered) {
                    track.trackContentId = trackSpec.contentId;
                    track.trackContentType = trackSpec.contentType;
                }

                subtitleTracks.push(track);
            }

            const audioTracks =
                spec.customData.playMethod !== 'Transcode'
                    ? (spec.audioTracks ?? []).map((audioSpec) => {
                          const track = new messages.Track(
                              audioSpec.trackId,
                              messages.TrackType.AUDIO
                          );

                          track.name = audioSpec.name;
                          track.language = audioSpec.language;

                          return track;
                      })
                    : [];

            mediaInfo.tracks = [...subtitleTracks, ...audioTracks];

            const loadRequest = new messages.LoadRequestData();

            loadRequest.media = mediaInfo;
            loadRequest.autoplay = spec.autoplay;
            loadRequest.activeTrackIds = [...spec.activeTrackIds];

            if (spec.currentTime !== undefined) {
                loadRequest.currentTime = spec.currentTime;
            }

            if (spec.playbackRate !== undefined && spec.playbackRate !== 1) {
                loadRequest.playbackRate = spec.playbackRate;
            }

            try {
                await playerManager.load(loadRequest);
            } catch (error) {
                for (const onStop of stopHooks) {
                    onStop();
                }

                throw error;
            }
        },
        pause: (): void => {
            playerManager.pause();
        },
        play: (): void => {
            playerManager.play();
        },
        seek: (positionSec: number): void => {
            playerManager.seek(positionSec);
        },
        sendCustomMessage: (namespace: string, message: BusMessage): void => {
            context.sendCustomMessage(namespace, undefined, message);
        },
        setApplicationState: (statusText: string): void => {
            const trimmed = statusText.trim();

            if (!trimmed) {
                return;
            }

            try {
                context.setApplicationState(trimmed);
            } catch {
                return;
            }
        },
        setAuthHeaderProvider: (
            provider: CastAuthHeaderProvider | null
        ): void => {
            authProvider = provider;
        },
        setAutoResumeDuration: (seconds: number): void => {
            if (!Number.isFinite(seconds) || seconds <= 0) {
                return;
            }

            pendingAutoResumeDurationSec = seconds;

            if (activePlaybackConfig) {
                activePlaybackConfig.autoResumeDuration = seconds;
            }
        },
        setBufferProfile: (profile: CastBufferProfile): void => {
            activeBufferProfile = profile;

            if (activePlaybackConfig) {
                activePlaybackConfig.shakaConfig = buildShakaConfig(
                    false,
                    pendingAutoResumeDurationSec,
                    streamingBandwidthHintBps,
                    activeBufferProfile
                );
            }
        },
        setPlaybackRate: (rate: number): void => {
            if (!Number.isFinite(rate) || rate <= 0) {
                return;
            }

            const clamped = Math.min(
                MAX_PLAYBACK_RATE,
                Math.max(MIN_PLAYBACK_RATE, rate)
            );
            const request =
                new cast.framework.messages.SetPlaybackRateRequestData();

            request.playbackRate = clamped;
            handlingLocalRateRequest = true;

            try {
                playerManager.sendLocalMediaRequest(request);
            } finally {
                handlingLocalRateRequest = false;
            }
        },
        setStreamingBandwidthHint: (bitrateBps: number): void => {
            if (!Number.isFinite(bitrateBps) || bitrateBps <= 0) {
                return;
            }

            streamingBandwidthHintBps = bitrateBps;

            if (activePlaybackConfig) {
                activePlaybackConfig.initialBandwidth = bitrateBps;
            }
        },
        start: (): void => {
            const { Command } = cast.framework.messages;
            const playbackConfig = new cast.framework.PlaybackConfig();

            playbackConfig.autoPauseDuration = DEFAULT_AUTO_PAUSE_DURATION_SEC;
            playbackConfig.autoResumeDuration = pendingAutoResumeDurationSec;
            playbackConfig.enableSmoothLiveRefresh = true;
            playbackConfig.segmentRequestRetryLimit =
                DEFAULT_SEGMENT_RETRY_LIMIT;

            if (streamingBandwidthHintBps !== null) {
                playbackConfig.initialBandwidth = streamingBandwidthHintBps;
            }

            playbackConfig.shakaConfig = buildShakaConfig(
                false,
                pendingAutoResumeDurationSec,
                streamingBandwidthHintBps,
                activeBufferProfile
            );
            playbackConfig.manifestRequestHandler = applyAuthHeader;
            playbackConfig.segmentRequestHandler = applyAuthHeader;
            playbackConfig.captionsRequestHandler = applyAuthHeader;
            activePlaybackConfig = playbackConfig;

            playerManager.setMediaPlaybackInfoHandler(
                (
                    loadRequestData: framework.messages.LoadRequestData,
                    config: framework.PlaybackConfig
                ): framework.PlaybackConfig => {
                    const estimatedBitrateBps = resolveEstimatedBitrateBps(
                        loadRequestData,
                        streamingBandwidthHintBps
                    );
                    const isHighBitrate =
                        estimatedBitrateBps >= HIGH_BITRATE_THRESHOLD_BPS;
                    const nextConfig = Object.assign(
                        new cast.framework.PlaybackConfig(),
                        config,
                        {
                            autoResumeDuration: pendingAutoResumeDurationSec,
                            enableSmoothLiveRefresh: true,
                            shakaConfig: buildShakaConfig(
                                isHighBitrate,
                                pendingAutoResumeDurationSec,
                                streamingBandwidthHintBps,
                                activeBufferProfile
                            )
                        }
                    );

                    if (streamingBandwidthHintBps !== null) {
                        nextConfig.initialBandwidth = streamingBandwidthHintBps;
                    }

                    return nextConfig;
                }
            );

            const options = new cast.framework.CastReceiverOptions();

            options.disableIdleTimeout = false;
            options.playbackConfig = playbackConfig;
            options.skipMplLoad = true;
            options.supportedCommands =
                Command.ALL_BASIC_MEDIA |
                Command.QUEUE_NEXT |
                Command.QUEUE_PREV |
                Command.STREAM_TRANSFER |
                Command.EDIT_TRACKS |
                Command.PLAYBACK_RATE;
            options.useShakaForHls = true;

            const mediaEl = resolveCastMediaElement();

            if (mediaEl) {
                options.mediaElement = mediaEl;
            }

            context.start(options);
        },
        stop: (): void => {
            for (const onStop of stopHooks) {
                onStop();
            }

            playerManager.stop();
        },
        subscribePlayerEvents: (
            callbacks: CastPlayerEventCallbacks
        ): (() => void) => {
            const { ErrorSeverity, EventType } = cast.framework.events;
            const resolvedVideo = resolveCastMediaElement();
            let activeLoadIsAudioOnly = false;
            let activeLoadIsLive = false;
            let awaitingFirstFrame = true;
            let awaitingMediaReset = false;
            let notifiedPlaying = false;
            let pendingFallbackTimer: ReturnType<typeof setTimeout> | null =
                null;
            let pendingFrameElement: VideoFrameElement | null = null;
            let pendingFrameHandle: number | null = null;

            const cancelPendingFirstFrame = (): void => {
                if (
                    pendingFrameElement !== null &&
                    pendingFrameHandle !== null
                ) {
                    pendingFrameElement.cancelVideoFrameCallback?.(
                        pendingFrameHandle
                    );
                }

                if (pendingFallbackTimer !== null) {
                    clearTimeout(pendingFallbackTimer);
                }

                pendingFallbackTimer = null;
                pendingFrameElement = null;
                pendingFrameHandle = null;
            };
            const disarmPlaybackTransitionState = (): void => {
                activeLoadIsAudioOnly = false;
                activeLoadIsLive = false;
                awaitingFirstFrame = false;
                awaitingMediaReset = false;
                notifiedPlaying = false;
                cancelPendingFirstFrame();
            };
            const onLoadStart = (meta: LoadStartMetadata): void => {
                activeLoadIsAudioOnly = meta.isAudioOnly;
                activeLoadIsLive = meta.isLive;
                awaitingFirstFrame = true;
                awaitingMediaReset = hasActiveOutgoingMedia(resolvedVideo);
                notifiedPlaying = false;
                cancelPendingFirstFrame();
            };
            const readBestCurrentTimeSec = (
                video: VideoFrameElement | null
            ): number => {
                const cafTime = playerManager.getCurrentTimeSec();

                if (cafTime > 0) {
                    return cafTime;
                }

                if (awaitingMediaReset || activeLoadIsLive) {
                    return 0;
                }

                return video !== null &&
                    Number.isFinite(video.currentTime) &&
                    video.currentTime > 0
                    ? video.currentTime
                    : 0;
            };
            const isPlayerPausedOrIdle = (): boolean => {
                const playerState = playerManager.getPlayerState();

                return playerState === 'PAUSED' || playerState === 'IDLE';
            };
            const isVideoActivelyPlaying = (
                video: VideoFrameElement
            ): boolean => !video.paused && !video.ended;
            const emitPlayingOnce = (video: VideoFrameElement | null): void => {
                cancelPendingFirstFrame();
                awaitingFirstFrame = false;

                if (notifiedPlaying) {
                    return;
                }

                const currentTimeSec = readBestCurrentTimeSec(video);

                awaitingMediaReset = false;
                notifiedPlaying = true;
                callbacks.onPlaying(currentTimeSec);
            };
            const armFirstVideoFrame = (
                videoOverride: VideoFrameElement | null,
                armFallbackTimer: boolean
            ): void => {
                if (notifiedPlaying) {
                    return;
                }

                if (
                    !armFallbackTimer &&
                    (pendingFrameHandle !== null ||
                        pendingFallbackTimer !== null)
                ) {
                    return;
                }

                cancelPendingFirstFrame();

                const video = videoOverride ?? resolveCastMediaElement();

                if (!video) {
                    return;
                }

                if (armFallbackTimer) {
                    const isAudioOnlyTrack =
                        activeLoadIsAudioOnly ||
                        ((video.videoWidth ?? 0) === 0 &&
                            !activeLoadIsLive &&
                            hasVideoCurrentData(video, false));

                    if (
                        isAudioOnlyTrack ||
                        (!video.requestVideoFrameCallback &&
                            hasVideoCurrentData(video, true))
                    ) {
                        emitPlayingOnce(video);

                        return;
                    }
                }

                if (video.requestVideoFrameCallback) {
                    pendingFrameElement = video;
                    pendingFrameHandle = video.requestVideoFrameCallback(() => {
                        pendingFrameElement = null;
                        pendingFrameHandle = null;

                        if (isVideoActivelyPlaying(video)) {
                            emitPlayingOnce(video);
                        }
                    });
                }

                if (armFallbackTimer) {
                    pendingFallbackTimer = setTimeout(() => {
                        pendingFallbackTimer = null;

                        if (
                            isVideoActivelyPlaying(video) &&
                            hasVideoCurrentData(video, true)
                        ) {
                            emitPlayingOnce(video);
                        }
                    }, NATIVE_PLAYING_FALLBACK_MS);
                }
            };
            const onPlayerLoading = (): void => {
                awaitingFirstFrame = true;
                notifiedPlaying = false;

                if (
                    !awaitingMediaReset &&
                    hasActiveOutgoingMedia(resolvedVideo)
                ) {
                    awaitingMediaReset = true;
                }

                cancelPendingFirstFrame();
                callbacks.onBuffering();
            };
            const onBuffering = (event: framework.events.Event): void => {
                const record: unknown = event;
                const isBuffering =
                    isRecord(record) &&
                    typeof record['isBuffering'] === 'boolean'
                        ? record['isBuffering']
                        : true;

                if (isBuffering) {
                    if (playerManager.getPlayerState() !== 'PAUSED') {
                        notifiedPlaying = false;
                        cancelPendingFirstFrame();
                        callbacks.onBuffering();
                    }

                    return;
                }

                if (!isPlayerPausedOrIdle()) {
                    emitPlayingOnce(resolveCastMediaElement());
                }
            };
            const onLoadedData = (): void => {
                awaitingMediaReset = false;
                armFirstVideoFrame(null, false);
            };
            const onPlaying = (): void => {
                emitPlayingOnce(resolveCastMediaElement());
            };
            const onPaused = (): void => {
                notifiedPlaying = false;
                cancelPendingFirstFrame();
                callbacks.onPaused(
                    readBestCurrentTimeSec(resolveCastMediaElement())
                );
            };
            const onRateChange = (): void => {
                const rawRate = playerManager.getPlaybackRate();

                if (!Number.isFinite(rawRate) || rawRate <= 0) {
                    return;
                }

                callbacks.onRateChange?.(
                    rawRate,
                    playerManager.getCurrentTimeSec()
                );
            };
            const onTimeUpdate = (): void => {
                callbacks.onTimeUpdate(playerManager.getCurrentTimeSec());
            };
            const onLoadComplete = (): void => {
                awaitingMediaReset = false;
                armFirstVideoFrame(null, false);
                callbacks.onLoadComplete();
            };
            const onError = (event: framework.events.Event): void => {
                const record: unknown = event;
                const detailedCode = isRecord(record)
                    ? (record['detailedErrorCode'] ?? record['reason'])
                    : undefined;
                const codeText =
                    typeof detailedCode === 'number' ||
                    typeof detailedCode === 'string'
                        ? `${detailedCode}`
                        : 'PlaybackError';
                const severity = isRecord(record)
                    ? record['severity']
                    : undefined;
                const recoverable = severity === ErrorSeverity.RECOVERABLE;

                if (!recoverable) {
                    disarmPlaybackTransitionState();
                }

                callbacks.onError({
                    currentMediaTimeSec: playerManager.getCurrentTimeSec(),
                    detailedErrorCode: codeText,
                    recoverable
                });
            };
            const onMediaFinished = (event: framework.events.Event): void => {
                const record: unknown = event;
                const mediaTime =
                    isRecord(record) &&
                    typeof record['currentMediaTime'] === 'number'
                        ? record['currentMediaTime']
                        : playerManager.getCurrentTimeSec();
                const endedReason =
                    isRecord(record) &&
                    typeof record['endedReason'] === 'string'
                        ? record['endedReason']
                        : 'STOPPED';

                if (endedReason !== 'INTERRUPTED') {
                    disarmPlaybackTransitionState();
                }

                callbacks.onMediaFinished({
                    currentMediaTimeSec: mediaTime,
                    endedReason,
                    playSessionId: readPlaySessionId(
                        playerManager.getMediaInformation()
                    )
                });
            };
            let detachNativeListeners: (() => void) | null = null;

            if (hasDomEventListeners(resolvedVideo)) {
                const onNativeMediaReset = (): void => {
                    awaitingMediaReset = false;
                };
                const onNativeLoadedData = (): void => {
                    if (awaitingMediaReset) {
                        return;
                    }

                    armFirstVideoFrame(resolvedVideo, false);
                };
                const onNativePlaying = (): void => {
                    if (
                        !awaitingMediaReset &&
                        isVideoActivelyPlaying(resolvedVideo)
                    ) {
                        armFirstVideoFrame(resolvedVideo, true);
                    }
                };
                const onNativeTimeUpdate = (): void => {
                    if (
                        !awaitingMediaReset &&
                        awaitingFirstFrame &&
                        isVideoActivelyPlaying(resolvedVideo) &&
                        hasVideoCurrentData(resolvedVideo, false) &&
                        Number.isFinite(resolvedVideo.currentTime) &&
                        resolvedVideo.currentTime > 0
                    ) {
                        callbacks.onTimeUpdate(
                            readBestCurrentTimeSec(resolvedVideo)
                        );
                    }
                };

                resolvedVideo.addEventListener('emptied', onNativeMediaReset);
                resolvedVideo.addEventListener('loadstart', onNativeMediaReset);
                resolvedVideo.addEventListener(
                    'loadeddata',
                    onNativeLoadedData
                );
                resolvedVideo.addEventListener('playing', onNativePlaying);
                resolvedVideo.addEventListener(
                    'timeupdate',
                    onNativeTimeUpdate
                );

                detachNativeListeners = (): void => {
                    resolvedVideo.removeEventListener(
                        'emptied',
                        onNativeMediaReset
                    );
                    resolvedVideo.removeEventListener(
                        'loadstart',
                        onNativeMediaReset
                    );
                    resolvedVideo.removeEventListener(
                        'loadeddata',
                        onNativeLoadedData
                    );
                    resolvedVideo.removeEventListener(
                        'playing',
                        onNativePlaying
                    );
                    resolvedVideo.removeEventListener(
                        'timeupdate',
                        onNativeTimeUpdate
                    );
                };
            }

            loadStartHooks.add(onLoadStart);
            stopHooks.add(disarmPlaybackTransitionState);
            playerManager.addEventListener(EventType.BUFFERING, onBuffering);
            playerManager.addEventListener(
                EventType.PLAYER_LOADING,
                onPlayerLoading
            );
            playerManager.addEventListener(EventType.LOADED_DATA, onLoadedData);
            playerManager.addEventListener(EventType.PLAYING, onPlaying);
            playerManager.addEventListener(EventType.PAUSE, onPaused);
            playerManager.addEventListener(EventType.RATE_CHANGE, onRateChange);
            playerManager.addEventListener(EventType.TIME_UPDATE, onTimeUpdate);
            playerManager.addEventListener(
                EventType.PLAYER_LOAD_COMPLETE,
                onLoadComplete
            );
            playerManager.addEventListener(EventType.ERROR, onError);
            playerManager.addEventListener(
                EventType.MEDIA_FINISHED,
                onMediaFinished
            );

            return (): void => {
                loadStartHooks.delete(onLoadStart);
                stopHooks.delete(disarmPlaybackTransitionState);
                detachNativeListeners?.();
                cancelPendingFirstFrame();
                playerManager.removeEventListener(
                    EventType.BUFFERING,
                    onBuffering
                );
                playerManager.removeEventListener(
                    EventType.PLAYER_LOADING,
                    onPlayerLoading
                );
                playerManager.removeEventListener(
                    EventType.LOADED_DATA,
                    onLoadedData
                );
                playerManager.removeEventListener(EventType.PLAYING, onPlaying);
                playerManager.removeEventListener(EventType.PAUSE, onPaused);
                playerManager.removeEventListener(
                    EventType.RATE_CHANGE,
                    onRateChange
                );
                playerManager.removeEventListener(
                    EventType.TIME_UPDATE,
                    onTimeUpdate
                );
                playerManager.removeEventListener(
                    EventType.PLAYER_LOAD_COMPLETE,
                    onLoadComplete
                );
                playerManager.removeEventListener(EventType.ERROR, onError);
                playerManager.removeEventListener(
                    EventType.MEDIA_FINISHED,
                    onMediaFinished
                );
            };
        },
        subscribeSystemEvents: (
            callbacks: CastSystemEventCallbacks
        ): (() => void) => {
            const { EventType } = cast.framework.system;
            const onReady = (): void => {
                callbacks.onReady();
            };
            const onSenderConnected = (): void => {
                callbacks.onSenderConnected?.(readConnectedSenderCount());
            };
            const onSenderDisconnected = (): void => {
                callbacks.onSenderDisconnected?.(readConnectedSenderCount());
            };
            const onShutdown = (): void => {
                callbacks.onShutdown();
            };
            const onVolume = (event: framework.system.Event): void => {
                const record: unknown = event;
                const volumeData =
                    isRecord(record) && isRecord(record['data'])
                        ? record['data']
                        : null;

                if (
                    volumeData &&
                    typeof volumeData['level'] === 'number' &&
                    typeof volumeData['muted'] === 'boolean'
                ) {
                    callbacks.onVolumeChanged(
                        volumeData['level'],
                        volumeData['muted']
                    );
                }
            };

            context.addEventListener(EventType.READY, onReady);
            context.addEventListener(
                EventType.SENDER_CONNECTED,
                onSenderConnected
            );
            context.addEventListener(
                EventType.SENDER_DISCONNECTED,
                onSenderDisconnected
            );
            context.addEventListener(EventType.SHUTDOWN, onShutdown);
            context.addEventListener(EventType.SYSTEM_VOLUME_CHANGED, onVolume);

            return (): void => {
                context.removeEventListener(EventType.READY, onReady);
                context.removeEventListener(
                    EventType.SENDER_CONNECTED,
                    onSenderConnected
                );
                context.removeEventListener(
                    EventType.SENDER_DISCONNECTED,
                    onSenderDisconnected
                );
                context.removeEventListener(EventType.SHUTDOWN, onShutdown);
                context.removeEventListener(
                    EventType.SYSTEM_VOLUME_CHANGED,
                    onVolume
                );
            };
        },
        syncQueue: (
            items: readonly CastQueueSyncItem[],
            currentIndex: number
        ): void => {
            const queueManager = playerManager.getQueueManager();

            if (!queueManager) {
                return;
            }

            const existingIds = queueManager
                .getItems()
                .map((entry) => entry.itemId)
                .filter((id): id is number => typeof id === 'number');

            if (items.length === 0) {
                if (existingIds.length > 0) {
                    queueManager.removeItems(existingIds);
                }

                return;
            }

            const safeStartIndex = Number.isFinite(currentIndex)
                ? Math.max(
                      0,
                      Math.min(Math.trunc(currentIndex), items.length - 1)
                  )
                : 0;
            const currentItemId = queueManager.getCurrentItem()?.itemId;

            if (typeof currentItemId === 'number') {
                const removableIds = existingIds.filter(
                    (id) => id !== currentItemId
                );

                if (removableIds.length > 0) {
                    queueManager.removeItems(removableIds);
                }

                const usedIds = new Set<number>([currentItemId]);
                let nextFallbackId = 1;
                const allocateQueueItem = (
                    item: CastQueueSyncItem
                ): framework.messages.QueueItem => {
                    let resolvedId = item.itemId;

                    if (usedIds.has(resolvedId)) {
                        while (usedIds.has(nextFallbackId)) {
                            nextFallbackId += 1;
                        }

                        resolvedId = nextFallbackId;
                        nextFallbackId += 1;
                    }

                    usedIds.add(resolvedId);

                    return buildCafQueueItem(
                        resolvedId === item.itemId
                            ? item
                            : { ...item, itemId: resolvedId }
                    );
                };

                const prevItems = items
                    .slice(0, safeStartIndex)
                    .map(allocateQueueItem);
                const nextItems = items
                    .slice(safeStartIndex + 1)
                    .map(allocateQueueItem);

                if (prevItems.length > 0) {
                    queueManager.insertItems(prevItems, currentItemId);
                }

                if (nextItems.length > 0) {
                    queueManager.insertItems(nextItems);
                }

                return;
            }

            if (existingIds.length > 0) {
                queueManager.removeItems(existingIds);
            }

            queueManager.insertItems(items.map(buildCafQueueItem));
        }
    });
}
