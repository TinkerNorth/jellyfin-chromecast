import type {
    CastDeviceUiCapabilities,
    RawDeviceCapabilities
} from '../domain/capabilities';
import {
    isRecord,
    matchesLanguageTag,
    normalizeLanguageTag,
    readFiniteNumber,
    readNonEmptyString
} from '../domain/guards';
import type { MediaLoadSpec } from '../domain/metadata';
import type { BusMessage, PlaybackTelemetry } from '../domain/state';
import type { TextTrackStyleSpec } from '../domain/subtitles';
import { installCafInterceptors } from './cafInterceptors';
import {
    buildCafLoadRequest,
    buildCafTextTrackStyle,
    buildShakaConfig,
    parseSystemVolume,
    resolveEstimatedBitrateBps,
    type SystemVolumeSnapshot
} from './cafMetadata';
import {
    CafPlayerEventBridge,
    resolveCastMediaElement,
    type LoadStartMetadata
} from './cafPlayerEvents';
import { CafQueueSyncController } from './cafQueueSync';
import { tryCafCall, tryCafRead } from './cafSdkBoundary';
import type {
    CastAuthHeaderProvider,
    CastBufferProfile,
    CastCustomMessageEvent,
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
const MIN_PLAYBACK_RATE = 0.5;

type CastReceiverContextWithVolume = framework.CastReceiverContext & {
    readonly getSystemVolume?: () => unknown;
};

/**
 * Normalize an unknown numeric value to a finite number or null.
 * @param value - Unknown telemetry stat value.
 * @returns Finite number or null.
 */
function readNullableFiniteNumber(value: unknown): number | null {
    return readFiniteNumber(value) ?? null;
}

/**
 * Live Google Cast CAF v3 runtime adapter implementing CastRuntimePort.
 */
export class CafRuntimeAdapter implements CastRuntimePort {
    private activeBufferProfile: CastBufferProfile = 'balanced';
    private activeLoadId = 0;
    private activePlaybackConfig: framework.PlaybackConfig | null = null;
    private authProvider: CastAuthHeaderProvider | null = null;
    private readonly context: framework.CastReceiverContext;
    private handlingLocalRateRequest = false;
    private readonly loadStartHooks = new Set<
        (meta: LoadStartMetadata) => void
    >();
    private pendingAutoResumeDurationSec = DEFAULT_AUTO_RESUME_DURATION_SEC;
    private readonly playerEventBridges = new Set<CafPlayerEventBridge>();
    private readonly playerManager: framework.PlayerManager;
    private readonly queueSync: CafQueueSyncController;
    private readonly stopHooks = new Set<() => void>();
    private streamingBandwidthHintBps: number | null = null;

    /**
     * Construct a CafRuntimeAdapter bound to the active CastReceiverContext singleton.
     * @param context - Active CAF CastReceiverContext instance.
     */
    public constructor(context: framework.CastReceiverContext) {
        this.context = context;
        this.playerManager = context.getPlayerManager();
        this.queueSync = new CafQueueSyncController(this.playerManager);
    }

    /**
     * Register a custom message listener on a Cast namespace.
     * @param namespace - Cast custom message namespace.
     * @param listener - Callback receiving normalized CastCustomMessageEvent payloads.
     * @returns Cleanup callback removing the listener.
     */
    public readonly addCustomMessageListener = (
        namespace: string,
        listener: (event: CastCustomMessageEvent) => void
    ): (() => void) => {
        const handler = (event: framework.system.Message): void => {
            listener({
                data: event.data,
                senderId: event.senderId
            });
        };

        this.context.addCustomMessageListener(namespace, handler);

        return (): void => {
            this.context.removeCustomMessageListener(namespace, handler);
        };
    };

    /**
     * Activate an audio track in place by numeric ID or RFC 5646 language fallback.
     * @param trackId - Target CAF audio track ID.
     * @param language - Optional fallback language tag.
     * @returns True when an audio track was activated.
     */
    public readonly applyAudioTrack = (
        trackId: number,
        language?: string
    ): boolean => {
        const managerResult = tryCafRead(() =>
            this.playerManager.getAudioTracksManager()
        );

        if (!managerResult.ok) {
            return false;
        }

        const manager = managerResult.value;
        const existingResult = tryCafRead((): unknown =>
            manager.getTrackById(trackId)
        );

        if (!existingResult.ok) {
            return false;
        }

        if (
            existingResult.value !== null &&
            existingResult.value !== undefined
        ) {
            return tryCafCall(() => {
                manager.setActiveById(trackId);
            });
        }

        const trimmedLanguage = language?.trim();

        if (trimmedLanguage === undefined || trimmedLanguage.length === 0) {
            return false;
        }

        const languageTracksResult = tryCafRead(() =>
            manager.getTracksByLanguage(trimmedLanguage)
        );

        if (
            !languageTracksResult.ok ||
            languageTracksResult.value.length === 0
        ) {
            return false;
        }

        return tryCafCall(() => {
            manager.setActiveByLanguage(trimmedLanguage);
        });
    };

    /**
     * Apply or disable a CAF text track and update TextTrackStyle.
     * @param trackIndex - Target CAF track ID, or null to disable captions.
     * @param styleSpec - Pure subtitle styling specification.
     * @param language - Optional language tag fallback for HLS in-band matching.
     */
    public readonly applyTextTrack = (
        trackIndex: number | null,
        styleSpec: TextTrackStyleSpec,
        language?: string | null
    ): void => {
        const managerResult = tryCafRead(() =>
            this.playerManager.getTextTracksManager()
        );

        if (!managerResult.ok) {
            return;
        }

        const manager = managerResult.value;

        if (trackIndex === null) {
            tryCafCall(() => {
                manager.setActiveByIds(null);
            });

            return;
        }

        const tracksResult = tryCafRead(() => manager.getTracks());

        if (!tracksResult.ok) {
            return;
        }

        const resolvedTrackId = this.resolveTextTrackId(
            tracksResult.value,
            trackIndex,
            language
        );

        if (resolvedTrackId === undefined) {
            return;
        }

        const style = buildCafTextTrackStyle(styleSpec);

        if (
            !tryCafCall(() => {
                manager.setTextTrackStyle(style);
            })
        ) {
            return;
        }

        tryCafCall(() => {
            manager.setActiveByIds([resolvedTrackId]);
        });
    };

    /**
     * Query CAF media display capability support.
     * @param mimeType - Container MIME type.
     * @param codecs - Optional RFC 6381 codec string.
     * @param width - Optional pixel width.
     * @param height - Optional pixel height.
     * @param framerate - Optional framerate.
     * @returns True when the device supports the media configuration.
     */
    public readonly canDisplayType = (
        mimeType: string,
        codecs?: string,
        width?: number,
        height?: number,
        framerate?: number
    ): boolean =>
        this.context.canDisplayType(mimeType, codecs, width, height, framerate);

    /**
     * Locate a matching in-place CAF audio track ID across multi-audio tracks.
     * @param audioStreamIndex - Jellyfin audio stream index.
     * @param language - Optional RFC 5646 language tag.
     * @returns Matching CAF audio track ID or undefined.
     */
    public readonly findInPlaceAudioTrackId = (
        audioStreamIndex: number,
        language?: string | null
    ): number | undefined => {
        const tracksResult = tryCafRead(() =>
            this.playerManager.getAudioTracksManager().getTracks()
        );

        if (!tracksResult.ok || tracksResult.value.length <= 1) {
            return undefined;
        }

        const tracks = tracksResult.value;
        const exactMatch = tracks.find(
            (track) => track.trackId === audioStreamIndex
        );

        if (exactMatch !== undefined) {
            return exactMatch.trackId;
        }

        const normalizedLanguage = normalizeLanguageTag(language);

        if (normalizedLanguage.length === 0) {
            return undefined;
        }

        const exactLanguageMatches = tracks.filter(
            (track) =>
                normalizeLanguageTag(track.language) === normalizedLanguage
        );
        const [exactFirst, exactSecond] = exactLanguageMatches;

        if (exactFirst !== undefined && exactSecond === undefined) {
            return exactFirst.trackId;
        }

        const languageMatches = tracks.filter((track) =>
            matchesLanguageTag(track.language, normalizedLanguage)
        );
        const [firstMatch, secondMatch] = languageMatches;

        return firstMatch !== undefined && secondMatch === undefined
            ? firstMatch.trackId
            : undefined;
    };

    /**
     * Read the number of currently connected Cast senders safely.
     * @returns Non-negative connected sender count.
     */
    public readonly getConnectedSenderCount = (): number =>
        this.readConnectedSenderCount();

    /**
     * Read the active CAF playback position in seconds.
     * @returns Current media time in seconds.
     */
    public readonly getCurrentTimeSec = (): number =>
        this.playerManager.getCurrentTimeSec();

    /**
     * Read Cast UI input/device capability flags.
     * @returns Frozen CastDeviceUiCapabilities snapshot.
     */
    public readonly getDeviceUiCapabilities = (): CastDeviceUiCapabilities => {
        const caps = this.readRawDeviceCapabilities();

        return Object.freeze({
            castLiteOnly: Boolean(caps.castLiteOnly),
            dpadInputSupported: Boolean(caps.dpadInputSupported),
            touchInputSupported: Boolean(caps.touchInputSupported)
        });
    };

    /**
     * Read the active CAF player playback rate with a safe fallback to 1x.
     * @returns Positive finite playback rate.
     */
    public readonly getPlaybackRate = (): number =>
        this.readNormalizedPlaybackRate();

    /**
     * Read normalized playback telemetry statistics from CAF PlayerManager.
     * @returns Frozen PlaybackTelemetry snapshot, or null when unavailable.
     */
    public readonly getPlaybackTelemetry = (): PlaybackTelemetry | null => {
        const statsResult = tryCafRead((): unknown =>
            this.playerManager.getStats()
        );

        if (!statsResult.ok || !isRecord(statsResult.value)) {
            return null;
        }

        const rawStats = statsResult.value;

        return Object.freeze({
            decodedFrames: readNullableFiniteNumber(rawStats['decodedFrames']),
            droppedFrames: readNullableFiniteNumber(rawStats['droppedFrames']),
            estimatedBandwidthBps: readNullableFiniteNumber(
                rawStats['estimatedBandwidth']
            ),
            height: readNullableFiniteNumber(rawStats['height']),
            stallsDetected: readNullableFiniteNumber(
                rawStats['stallsDetected']
            ),
            streamBandwidthBps: readNullableFiniteNumber(
                rawStats['streamBandwidth']
            ),
            width: readNullableFiniteNumber(rawStats['width'])
        });
    };

    /**
     * Read the first connected Cast sender's ID safely without throwing on CAF errors.
     * @returns Primary sender ID or null.
     */
    public readonly getPrimarySenderId = (): string | null => {
        const senders = this.readConnectedSenders();

        if (senders === null) {
            return null;
        }

        const first: unknown = senders[0];

        return isRecord(first) && typeof first['id'] === 'string'
            ? first['id']
            : null;
    };

    /**
     * Read raw CAF DeviceCapabilities flags.
     * @returns Frozen RawDeviceCapabilities snapshot.
     */
    public readonly getRawDeviceCapabilities = (): RawDeviceCapabilities =>
        this.readRawDeviceCapabilities();

    /**
     * List currently loaded CAF text tracks.
     * @returns Frozen array of CastTextTrackInfo records.
     */
    public readonly getTextTracks = (): readonly CastTextTrackInfo[] => {
        const tracksResult = tryCafRead(() =>
            this.playerManager.getTextTracksManager().getTracks()
        );

        if (!tracksResult.ok) {
            return Object.freeze([]);
        }

        return Object.freeze(
            tracksResult.value.map((track) =>
                Object.freeze({
                    ...(track.language !== undefined
                        ? { language: track.language }
                        : {}),
                    trackId: track.trackId
                })
            )
        );
    };

    /**
     * Install native CAF PlayerManager message interceptors.
     * @param handlers - Domain interceptor callbacks.
     * @returns Cleanup function removing installed interceptors.
     */
    public readonly installInterceptors = (
        handlers: CastInterceptorHandlers
    ): (() => void) =>
        installCafInterceptors(
            {
                clearQueuePlaceholders: (removeCurrent): void => {
                    this.queueSync.clearPlaceholders(removeCurrent);
                },
                isHandlingLocalRateRequest: (): boolean =>
                    this.handlingLocalRateRequest,
                playerManager: this.playerManager,
                readNormalizedPlaybackRate: (): number =>
                    this.readNormalizedPlaybackRate()
            },
            handlers
        );

    /**
     * Load a MediaLoadSpec into CAF PlayerManager and flush deferred queue synchronization.
     * @param spec - Pure MediaLoadSpec to play.
     * @returns Promise resolving once playerManager.load completes.
     */
    public readonly loadMedia = async (spec: MediaLoadSpec): Promise<void> => {
        const loadId = ++this.activeLoadId;

        this.queueSync.setLoadInFlight(true);
        this.refreshAllVideoListeners();

        const loadMeta: LoadStartMetadata = {
            isLive: spec.streamType === 'LIVE'
        };

        for (const onLoadStart of this.loadStartHooks) {
            onLoadStart(loadMeta);
        }

        const loadRequest = buildCafLoadRequest(spec);

        try {
            await this.playerManager.load(loadRequest);
        } catch (error) {
            if (loadId === this.activeLoadId) {
                this.queueSync.setLoadInFlight(false);
                this.queueSync.clearPending();
                this.queueSync.clearPlaceholders(false);

                for (const onStop of this.stopHooks) {
                    onStop();
                }
            }

            throw error;
        }

        if (loadId === this.activeLoadId) {
            this.queueSync.setLoadInFlight(false);
            this.queueSync.flushPending();
        }
    };

    /**
     * Pause CAF media playback.
     */
    public readonly pause = (): void => {
        this.playerManager.pause();
    };

    /**
     * Resume CAF media playback.
     */
    public readonly play = (): void => {
        this.playerManager.play();
    };

    /**
     * Seek CAF media playback to a position in seconds.
     * @param positionSec - Target playback position in seconds.
     */
    public readonly seek = (positionSec: number): void => {
        this.playerManager.seek(positionSec);
    };

    /**
     * Broadcast a custom BusMessage to all connected Cast senders.
     * @param namespace - Cast custom namespace.
     * @param message - Outgoing BusMessage payload.
     */
    public readonly sendCustomMessage = (
        namespace: string,
        message: BusMessage
    ): void => {
        this.context.sendCustomMessage(namespace, undefined, message);
    };

    /**
     * Update the Cast application status text displayed on sender devices.
     * @param statusText - Human-readable status text.
     */
    public readonly setApplicationState = (statusText: string): void => {
        const trimmed = statusText.trim();

        if (trimmed.length === 0) {
            return;
        }

        tryCafCall(() => {
            this.context.setApplicationState(trimmed);
        });
    };

    /**
     * Configure the Authorization header provider for outgoing CAF media requests.
     * @param provider - CastAuthHeaderProvider or null to clear.
     */
    public readonly setAuthHeaderProvider = (
        provider: CastAuthHeaderProvider | null
    ): void => {
        this.authProvider = provider;
    };

    /**
     * Update CAF PlaybackConfig autoResumeDuration in seconds.
     * @param seconds - Positive finite auto-resume duration in seconds.
     */
    public readonly setAutoResumeDuration = (seconds: number): void => {
        if (!Number.isFinite(seconds) || seconds <= 0) {
            return;
        }

        this.pendingAutoResumeDurationSec = seconds;

        if (this.activePlaybackConfig !== null) {
            this.activePlaybackConfig.autoResumeDuration = seconds;
        }
    };

    /**
     * Update the adaptive Shaka streaming buffer profile preset.
     * @param profile - Selected CastBufferProfile preset.
     */
    public readonly setBufferProfile = (profile: CastBufferProfile): void => {
        this.activeBufferProfile = profile;

        if (this.activePlaybackConfig !== null) {
            this.activePlaybackConfig.shakaConfig = buildShakaConfig(
                false,
                this.pendingAutoResumeDurationSec,
                this.streamingBandwidthHintBps,
                this.activeBufferProfile
            );
        }
    };

    /**
     * Dispatch a clamped local SetPlaybackRateRequestData through CAF PlayerManager.
     * @param rate - Target playback speed multiplier.
     */
    public readonly setPlaybackRate = (rate: number): void => {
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
        this.handlingLocalRateRequest = true;

        try {
            this.playerManager.sendLocalMediaRequest(request);
        } finally {
            this.handlingLocalRateRequest = false;
        }
    };

    /**
     * Update the initial streaming bandwidth hint in bits per second.
     * @param bitrateBps - Positive finite bandwidth hint in bps.
     */
    public readonly setStreamingBandwidthHint = (bitrateBps: number): void => {
        if (!Number.isFinite(bitrateBps) || bitrateBps <= 0) {
            return;
        }

        this.streamingBandwidthHintBps = bitrateBps;

        if (this.activePlaybackConfig !== null) {
            this.activePlaybackConfig.initialBandwidth = bitrateBps;
        }
    };

    /**
     * Configure CAF PlaybackConfig and CastReceiverOptions, start the receiver, and bind lazy video listeners.
     */
    public readonly start = (): void => {
        const { Command } = cast.framework.messages;
        const playbackConfig = this.createInitialPlaybackConfig();

        this.activePlaybackConfig = playbackConfig;
        this.installMediaPlaybackInfoHandler();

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

        if (mediaEl !== null) {
            options.mediaElement = mediaEl;
        }

        this.context.start(options);
        this.refreshAllVideoListeners();
    };

    /**
     * Stop active CAF playback and clear pending queue synchronization state.
     */
    public readonly stop = (): void => {
        this.activeLoadId += 1;
        this.queueSync.setLoadInFlight(false);
        this.queueSync.clearPending();
        this.queueSync.clearPlaceholders(true);

        for (const onStop of this.stopHooks) {
            onStop();
        }

        this.playerManager.stop();
    };

    /**
     * Subscribe to CAF player and native `<video>` lifecycle callbacks.
     * @param callbacks - Domain player event callbacks.
     * @returns Unsubscribe cleanup callback.
     */
    public readonly subscribePlayerEvents = (
        callbacks: CastPlayerEventCallbacks
    ): (() => void) => {
        const bridge = new CafPlayerEventBridge({
            callbacks,
            clearQueuePlaceholders: (removeCurrent): void => {
                this.queueSync.clearPlaceholders(removeCurrent);
            },
            clearQueueSyncPending: (): void => {
                this.queueSync.clearPending();
            },
            flushPendingQueueSync: (): void => {
                this.queueSync.flushPending();
            },
            playerManager: this.playerManager
        });

        this.playerEventBridges.add(bridge);
        this.loadStartHooks.add(bridge.onLoadStart);
        this.stopHooks.add(bridge.disarmPlaybackTransitionState);
        bridge.subscribe();

        return (): void => {
            this.playerEventBridges.delete(bridge);
            this.loadStartHooks.delete(bridge.onLoadStart);
            this.stopHooks.delete(bridge.disarmPlaybackTransitionState);
            bridge.unsubscribe();
        };
    };

    /**
     * Subscribe to CAF system lifecycle, sender connectivity, and volume events.
     * @param callbacks - Domain system event callbacks.
     * @returns Unsubscribe cleanup callback.
     */
    public readonly subscribeSystemEvents = (
        callbacks: CastSystemEventCallbacks
    ): (() => void) => {
        const { EventType } = cast.framework.system;
        const onReady = (): void => {
            callbacks.onReady();

            const initialVolume = this.readInitialSystemVolume();

            if (initialVolume !== null) {
                callbacks.onVolumeChanged(
                    initialVolume.level,
                    initialVolume.muted
                );
            }
        };
        const onSenderConnected = (): void => {
            callbacks.onSenderConnected?.(this.readConnectedSenderCount());
        };
        const onSenderDisconnected = (): void => {
            callbacks.onSenderDisconnected?.(this.readConnectedSenderCount());
        };
        const onShutdown = (): void => {
            callbacks.onShutdown();
        };
        const onVolume = (event: framework.system.Event): void => {
            const record: unknown = event;
            const volume = isRecord(record)
                ? parseSystemVolume(record['data'])
                : null;

            if (volume !== null) {
                callbacks.onVolumeChanged(volume.level, volume.muted);
            }
        };

        this.context.addEventListener(EventType.READY, onReady);
        this.context.addEventListener(
            EventType.SENDER_CONNECTED,
            onSenderConnected
        );
        this.context.addEventListener(
            EventType.SENDER_DISCONNECTED,
            onSenderDisconnected
        );
        this.context.addEventListener(EventType.SHUTDOWN, onShutdown);
        this.context.addEventListener(
            EventType.SYSTEM_VOLUME_CHANGED,
            onVolume
        );

        return (): void => {
            this.context.removeEventListener(EventType.READY, onReady);
            this.context.removeEventListener(
                EventType.SENDER_CONNECTED,
                onSenderConnected
            );
            this.context.removeEventListener(
                EventType.SENDER_DISCONNECTED,
                onSenderDisconnected
            );
            this.context.removeEventListener(EventType.SHUTDOWN, onShutdown);
            this.context.removeEventListener(
                EventType.SYSTEM_VOLUME_CHANGED,
                onVolume
            );
        };
    };

    /**
     * Synchronize surrounding placeholder queue items around the active CAF queue item.
     * @param items - Ordered queue items to reflect around the active item.
     * @param currentIndex - Zero-based index of the currently playing item.
     */
    public readonly syncQueue = (
        items: readonly CastQueueSyncItem[],
        currentIndex: number
    ): void => {
        this.queueSync.applyQueueSync(items, currentIndex);
    };

    /**
     * Trigger ensureVideoListeners() across all active player event bridges.
     */
    private refreshAllVideoListeners(): void {
        for (const bridge of this.playerEventBridges) {
            bridge.ensureVideoListeners();
        }
    }

    /**
     * Create the baseline CAF PlaybackConfig with Shaka settings and auth request hooks.
     * @returns Configured CAF PlaybackConfig instance.
     */
    private createInitialPlaybackConfig(): framework.PlaybackConfig {
        const playbackConfig = new cast.framework.PlaybackConfig();

        playbackConfig.autoPauseDuration = DEFAULT_AUTO_PAUSE_DURATION_SEC;
        playbackConfig.autoResumeDuration = this.pendingAutoResumeDurationSec;
        playbackConfig.enableSmoothLiveRefresh = true;
        playbackConfig.segmentRequestRetryLimit = DEFAULT_SEGMENT_RETRY_LIMIT;

        if (this.streamingBandwidthHintBps !== null) {
            playbackConfig.initialBandwidth = this.streamingBandwidthHintBps;
        }

        playbackConfig.shakaConfig = buildShakaConfig(
            false,
            this.pendingAutoResumeDurationSec,
            this.streamingBandwidthHintBps,
            this.activeBufferProfile
        );
        playbackConfig.manifestRequestHandler = this.applyAuthHeader;
        playbackConfig.segmentRequestHandler = this.applyAuthHeader;
        playbackConfig.captionsRequestHandler = this.applyAuthHeader;

        return playbackConfig;
    }

    /**
     * Register the per-load MediaPlaybackInfoHandler adjusting Shaka buffer bounds by stream bitrate.
     */
    private installMediaPlaybackInfoHandler(): void {
        this.playerManager.setMediaPlaybackInfoHandler(
            (
                loadRequestData: framework.messages.LoadRequestData,
                config: framework.PlaybackConfig
            ): framework.PlaybackConfig => {
                const estimatedBitrateBps = resolveEstimatedBitrateBps(
                    loadRequestData,
                    this.streamingBandwidthHintBps
                );
                const isHighBitrate =
                    estimatedBitrateBps >= HIGH_BITRATE_THRESHOLD_BPS;
                const nextConfig = Object.assign(
                    new cast.framework.PlaybackConfig(),
                    config,
                    {
                        autoResumeDuration: this.pendingAutoResumeDurationSec,
                        enableSmoothLiveRefresh: true,
                        shakaConfig: buildShakaConfig(
                            isHighBitrate,
                            this.pendingAutoResumeDurationSec,
                            this.streamingBandwidthHintBps,
                            this.activeBufferProfile
                        )
                    }
                );

                if (this.streamingBandwidthHintBps !== null) {
                    nextConfig.initialBandwidth =
                        this.streamingBandwidthHintBps;
                }

                return nextConfig;
            }
        );
    }

    /**
     * Resolve a matching CAF text track ID by direct ID or HLS in-band / language fallback.
     * @param availableTracks - CAF text tracks reported by TextTracksManager.
     * @param trackIndex - Requested Jellyfin/CAF track ID.
     * @param language - Optional language tag fallback.
     * @returns Matching track ID or undefined.
     */
    private resolveTextTrackId(
        availableTracks: readonly framework.messages.Track[],
        trackIndex: number,
        language?: string | null
    ): number | undefined {
        const directMatch = availableTracks.find(
            (track) => track.trackId === trackIndex
        );

        if (directMatch !== undefined) {
            return directMatch.trackId;
        }

        const normalizedLanguage = normalizeLanguageTag(language);

        if (normalizedLanguage.length === 0) {
            return undefined;
        }

        const inbandMatch = availableTracks.find(
            (track) =>
                Boolean(track.isInband) &&
                matchesLanguageTag(track.language, normalizedLanguage)
        );
        const fallbackMatch =
            inbandMatch ??
            availableTracks.find((track) =>
                matchesLanguageTag(track.language, normalizedLanguage)
            );

        return fallbackMatch?.trackId;
    }

    /**
     * Safely read the Cast device's initial system volume snapshot once CAF is ready.
     * @returns Normalized SystemVolumeSnapshot or null when unavailable.
     */
    private readInitialSystemVolume(): SystemVolumeSnapshot | null {
        const volContext: CastReceiverContextWithVolume = this.context;

        if (typeof volContext.getSystemVolume !== 'function') {
            return null;
        }

        const readVolume = volContext.getSystemVolume;
        const volumeResult = tryCafRead(() => readVolume.call(volContext));

        return volumeResult.ok ? parseSystemVolume(volumeResult.value) : null;
    }

    /**
     * Read the connected Cast sender list safely without throwing on CAF errors.
     * @returns Sender array or null when unavailable or throwing.
     */
    private readConnectedSenders(): readonly unknown[] | null {
        const sendersResult = tryCafRead((): unknown =>
            this.context.getSenders()
        );

        return sendersResult.ok && Array.isArray(sendersResult.value)
            ? sendersResult.value
            : null;
    }

    /**
     * Read the number of currently connected Cast senders safely.
     * @returns Non-negative connected sender count.
     */
    private readConnectedSenderCount(): number {
        return this.readConnectedSenders()?.length ?? 0;
    }

    /**
     * Read all CAF DeviceCapabilities flags into a frozen RawDeviceCapabilities snapshot.
     * @returns Frozen RawDeviceCapabilities.
     */
    private readRawDeviceCapabilities(): RawDeviceCapabilities {
        const caps = this.context.getDeviceCapabilities();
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
    private readNormalizedPlaybackRate(): number {
        const rate = this.playerManager.getPlaybackRate();

        return Number.isFinite(rate) && rate > 0 ? rate : 1;
    }

    /**
     * Attach Jellyfin Authorization headers to outgoing CAF media requests when configured.
     * @param requestInfo - CAF NetworkRequestInfo.
     */
    private readonly applyAuthHeader = (
        requestInfo: framework.NetworkRequestInfo
    ): void => {
        const url = readNonEmptyString(requestInfo.url);

        if (this.authProvider === null || url === undefined) {
            return;
        }

        const header = this.authProvider.getAuthorizationHeader(url);

        if (header !== null && header.length > 0) {
            requestInfo.headers = {
                ...requestInfo.headers,
                Authorization: header
            };
        }
    };
}

/**
 * Create the live browser Google Cast CAF v3 runtime adapter.
 * @returns CastRuntimePort backed by cast.framework.CastReceiverContext.
 */
export function createCafRuntime(): CastRuntimePort {
    return new CafRuntimeAdapter(
        cast.framework.CastReceiverContext.getInstance()
    );
}
