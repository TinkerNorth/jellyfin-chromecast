import type { MediaLoadSpec, MediaMetadataSpec } from '../domain/metadata';
import type { BusMessage, PlaybackTelemetry } from '../domain/state';
import type { SubtitleEdgeType, TextTrackStyleSpec } from '../domain/subtitles';
import type { RawDeviceCapabilities } from './capabilityProbe';
import type {
    CastAuthHeaderProvider,
    CastCustomMessageEvent,
    CastInterceptorHandlers,
    CastPlayerEventCallbacks,
    CastQueueSyncItem,
    CastRuntimePort,
    CastSystemEventCallbacks
} from './types';

const DEFAULT_AUTO_PAUSE_DURATION_SEC = 1;
const DEFAULT_AUTO_RESUME_DURATION_SEC = 5;
const DEFAULT_SEGMENT_RETRY_LIMIT = 3;

type CastMetadataInstance =
    | framework.messages.GenericMediaMetadata
    | framework.messages.MovieMediaMetadata
    | framework.messages.MusicTrackMediaMetadata
    | framework.messages.PhotoMediaMetadata
    | framework.messages.TvShowMediaMetadata;

/**
 * Convert a pure MediaMetadataSpec into a CAF MediaMetadata class instance.
 * @param spec - Pure metadata specification.
 * @returns CAF MediaMetadata instance.
 */
function buildCafMetadata(spec: MediaMetadataSpec): CastMetadataInstance {
    const { messages } = cast.framework;
    const images = spec.posterUrl ? [new messages.Image(spec.posterUrl)] : [];

    switch (spec.kind) {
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
 * Narrow an unknown value to a plain key-value record.
 * @param value - Candidate value.
 * @returns True if non-null object.
 */
function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
    return typeof value === 'object' && value !== null;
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
 * Build resilient Shaka streaming buffer and retry configuration for CAF playback.
 * @returns Read-only Shaka configuration record.
 */
function buildShakaConfig(): Readonly<Record<string, unknown>> {
    return {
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
    };
}

/**
 * Create the live browser Google Cast CAF v3 runtime adapter.
 * @returns CastRuntimePort backed by cast.framework.CastReceiverContext.
 */
export function createCafRuntime(): CastRuntimePort {
    const context = cast.framework.CastReceiverContext.getInstance();
    const playerManager = context.getPlayerManager();
    let activePlaybackConfig: framework.PlaybackConfig | null = null;
    let authProvider: CastAuthHeaderProvider | null = null;
    let pendingAutoResumeDurationSec = DEFAULT_AUTO_RESUME_DURATION_SEC;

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
        applyTextTrack: (
            trackIndex: number | null,
            styleSpec: TextTrackStyleSpec
        ): void => {
            const manager = playerManager.getTextTracksManager();

            if (trackIndex == null) {
                manager.setActiveByIds(null);

                return;
            }

            const exists = manager
                .getTracks()
                .some((track) => track.trackId === trackIndex);

            if (!exists) {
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
            style.windowType = cast.framework.messages.TextTrackWindowType.NONE;

            manager.setTextTrackStyle(style);
            manager.setActiveByIds([trackIndex]);
        },
        canDisplayType: (
            mimeType: string,
            codecs?: string,
            width?: number,
            height?: number
        ): boolean => context.canDisplayType(mimeType, codecs, width, height),
        getCurrentTimeSec: (): number => playerManager.getCurrentTimeSec(),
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
        getRawDeviceCapabilities: (): RawDeviceCapabilities => {
            const caps = context.getDeviceCapabilities();
            const {
                DISPLAY_SUPPORTED,
                HI_RES_AUDIO_SUPPORTED,
                IS_DOLBY_ATMOS_SUPPORTED,
                IS_DV_SUPPORTED,
                IS_HDR_SUPPORTED
            } = cast.framework.system.DeviceCapabilities;

            return Object.freeze({
                displaySupported: Boolean(caps?.[DISPLAY_SUPPORTED]),
                dolbyAtmosSupported: Boolean(caps?.[IS_DOLBY_ATMOS_SUPPORTED]),
                dvSupported: Boolean(caps?.[IS_DV_SUPPORTED]),
                hdrSupported: Boolean(caps?.[IS_HDR_SUPPORTED]),
                hiResAudioSupported: Boolean(caps?.[HI_RES_AUDIO_SUPPORTED])
            });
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
                register(MessageType.STOP, null);
                register(MessageType.QUEUE_UPDATE, null);
            };
        },
        loadMedia: async (spec: MediaLoadSpec): Promise<void> => {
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

            mediaInfo.tracks = spec.tracks.map((trackSpec) => {
                const track = new messages.Track(
                    trackSpec.trackId,
                    messages.TrackType.TEXT
                );

                track.subtype = messages.TextTrackType.SUBTITLES;
                track.name = trackSpec.name;
                track.trackContentId = trackSpec.contentId;
                track.trackContentType = trackSpec.contentType;
                track.language = trackSpec.language;

                return track;
            });

            const loadRequest = new messages.LoadRequestData();

            loadRequest.media = mediaInfo;
            loadRequest.autoplay = spec.autoplay;
            loadRequest.activeTrackIds = [...spec.activeTrackIds];

            if (spec.currentTime !== undefined) {
                loadRequest.currentTime = spec.currentTime;
            }

            await playerManager.load(loadRequest);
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
        start: (): void => {
            const { Command } = cast.framework.messages;
            const { Controls, ControlsButton, ControlsSlot } =
                cast.framework.ui;
            const playbackConfig = new cast.framework.PlaybackConfig();

            playbackConfig.autoPauseDuration = DEFAULT_AUTO_PAUSE_DURATION_SEC;
            playbackConfig.autoResumeDuration = pendingAutoResumeDurationSec;
            playbackConfig.segmentRequestRetryLimit =
                DEFAULT_SEGMENT_RETRY_LIMIT;
            playbackConfig.shakaConfig = buildShakaConfig();
            playbackConfig.manifestRequestHandler = applyAuthHeader;
            playbackConfig.segmentRequestHandler = applyAuthHeader;
            playbackConfig.captionsRequestHandler = applyAuthHeader;
            activePlaybackConfig = playbackConfig;

            const options = new cast.framework.CastReceiverOptions();

            options.disableIdleTimeout = false;
            options.playbackConfig = playbackConfig;
            options.supportedCommands =
                Command.ALL_BASIC_MEDIA |
                Command.QUEUE_NEXT |
                Command.QUEUE_PREV |
                Command.STREAM_TRANSFER |
                Command.EDIT_TRACKS;

            const controls = Controls.getInstance();

            controls.clearDefaultSlotAssignments();
            controls.assignButton(
                ControlsSlot.SLOT_SECONDARY_1,
                ControlsButton.QUEUE_PREV
            );
            controls.assignButton(
                ControlsSlot.SLOT_PRIMARY_1,
                ControlsButton.SEEK_BACKWARD_30
            );
            controls.assignButton(
                ControlsSlot.SLOT_PRIMARY_2,
                ControlsButton.SEEK_FORWARD_30
            );
            controls.assignButton(
                ControlsSlot.SLOT_SECONDARY_2,
                ControlsButton.QUEUE_NEXT
            );

            context.start(options);
        },
        stop: (): void => {
            playerManager.stop();
        },
        subscribePlayerEvents: (
            callbacks: CastPlayerEventCallbacks
        ): (() => void) => {
            const { ErrorSeverity, EventType } = cast.framework.events;
            const onBuffering = (): void => {
                callbacks.onBuffering();
            };
            const onPlaying = (): void => {
                callbacks.onPlaying(playerManager.getCurrentTimeSec());
            };
            const onPaused = (): void => {
                callbacks.onPaused(playerManager.getCurrentTimeSec());
            };
            const onTimeUpdate = (): void => {
                callbacks.onTimeUpdate(playerManager.getCurrentTimeSec());
            };
            const onLoadComplete = (): void => {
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

                callbacks.onError({
                    currentMediaTimeSec: playerManager.getCurrentTimeSec(),
                    detailedErrorCode: codeText,
                    recoverable: severity === ErrorSeverity.RECOVERABLE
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

                callbacks.onMediaFinished({
                    currentMediaTimeSec: mediaTime,
                    endedReason,
                    playSessionId: readPlaySessionId(
                        playerManager.getMediaInformation()
                    )
                });
            };

            playerManager.addEventListener(EventType.BUFFERING, onBuffering);
            playerManager.addEventListener(
                EventType.PLAYER_LOADING,
                onBuffering
            );
            playerManager.addEventListener(EventType.PLAYING, onPlaying);
            playerManager.addEventListener(EventType.PAUSE, onPaused);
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
                playerManager.removeEventListener(
                    EventType.BUFFERING,
                    onBuffering
                );
                playerManager.removeEventListener(
                    EventType.PLAYER_LOADING,
                    onBuffering
                );
                playerManager.removeEventListener(EventType.PLAYING, onPlaying);
                playerManager.removeEventListener(EventType.PAUSE, onPaused);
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
            context.addEventListener(EventType.SHUTDOWN, onShutdown);
            context.addEventListener(EventType.SYSTEM_VOLUME_CHANGED, onVolume);

            return (): void => {
                context.removeEventListener(EventType.READY, onReady);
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

            if (existingIds.length > 0) {
                queueManager.removeItems(existingIds);
            }

            if (items.length === 0) {
                return;
            }

            const safeStartIndex = Number.isFinite(currentIndex)
                ? Math.max(
                      0,
                      Math.min(Math.trunc(currentIndex), items.length - 1)
                  )
                : 0;
            const { messages } = cast.framework;
            const queueItems = items.slice(safeStartIndex).map((item) => {
                const mediaInfo = new messages.MediaInformation();

                mediaInfo.contentId = item.contentId;
                mediaInfo.contentType = item.contentType;
                mediaInfo.metadata = buildCafMetadata(item.metadata);

                const queueItem = new messages.QueueItem(item.itemId);

                queueItem.itemId = item.itemId;
                queueItem.media = mediaInfo;

                return queueItem;
            });

            queueManager.insertItems(queueItems);
        }
    });
}
