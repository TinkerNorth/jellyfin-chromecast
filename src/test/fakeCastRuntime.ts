import type { RawDeviceCapabilities } from '../cast/capabilityProbe';
import type {
    CastAuthHeaderProvider,
    CastCustomMessageEvent,
    CastInterceptorHandlers,
    CastPlayerEventCallbacks,
    CastQueueSyncItem,
    CastRuntimePort,
    CastSystemEventCallbacks,
    PlaybackTelemetry
} from '../cast/types';
import type { MediaLoadSpec } from '../domain/metadata';
import type { BusMessage } from '../domain/state';
import type { TextTrackStyleSpec } from '../domain/subtitles';

export interface SentCustomMessage {
    readonly message: BusMessage;
    readonly namespace: string;
}

export interface AppliedTextTrackCall {
    readonly style: TextTrackStyleSpec;
    readonly trackIndex: number | null;
}

/**
 * Strongly typed in-memory implementation of CastRuntimePort for unit and integration tests.
 */
export class FakeCastRuntime implements CastRuntimePort {
    public readonly appliedTextTracks: AppliedTextTrackCall[] = [];
    public autoEmitOnLoad = false;
    public autoEmitOnStop = false;
    public autoResumeDurationSec = 5;
    public currentTimeSec = 0;
    public loadError: Error | null = null;
    public readonly loadSpecs: MediaLoadSpec[] = [];
    public readonly pauseCalls: number[] = [];
    public readonly playCalls: number[] = [];
    public primarySenderId: string | null = 'sender-1';
    public rawCaps: RawDeviceCapabilities = {
        displaySupported: true,
        dolbyAtmosSupported: false,
        dvSupported: false,
        hdrSupported: false,
        hiResAudioSupported: false
    };
    public readonly seekCalls: number[] = [];
    public readonly sentMessages: SentCustomMessage[] = [];
    public started = false;
    public readonly stopCalls: number[] = [];
    public syncedQueue: Readonly<{
        currentIndex: number;
        items: readonly CastQueueSyncItem[];
    }> | null = null;
    public telemetry: PlaybackTelemetry | null = null;

    private authProvider: CastAuthHeaderProvider | null = null;
    private readonly customListeners = new Map<
        string,
        Set<(event: CastCustomMessageEvent) => void>
    >();
    private interceptors: CastInterceptorHandlers | null = null;
    private loadedSpec: MediaLoadSpec | null = null;
    private readonly playerSubscribers = new Set<CastPlayerEventCallbacks>();
    private readonly systemSubscribers = new Set<CastSystemEventCallbacks>();

    /**
     * Return active custom message listener count across all namespaces.
     * @returns Listener count.
     */
    public customListenerCount(): number {
        let count = 0;

        for (const set of this.customListeners.values()) {
            count += set.size;
        }

        return count;
    }

    /**
     * Return active player subscriber count.
     * @returns Subscriber count.
     */
    public playerSubscriberCount(): number {
        return this.playerSubscribers.size;
    }

    /**
     * Return active system subscriber count.
     * @returns Subscriber count.
     */
    public systemSubscriberCount(): number {
        return this.systemSubscribers.size;
    }

    /**
     * Return true if CAF interceptors are currently registered.
     * @returns True when interceptors are installed.
     */
    public hasInterceptors(): boolean {
        return this.interceptors !== null;
    }

    /**
     * Return the active auth header provider for assertions.
     * @returns Active CastAuthHeaderProvider or null.
     */
    public getAuthHeaderProvider(): CastAuthHeaderProvider | null {
        return this.authProvider;
    }

    /**
     * Simulate receiving a custom message on a namespace.
     * @param namespace - Cast custom namespace.
     * @param data - Raw payload.
     * @param senderId - Sender identifier.
     */
    public receiveCustomMessage(
        namespace: string,
        data: unknown,
        senderId = 'phone-1'
    ): void {
        const listeners = [...(this.customListeners.get(namespace) ?? [])];

        for (const listener of listeners) {
            listener({ data, senderId });
        }
    }

    /**
     * Emit CAF READY system event.
     */
    public emitReady(): void {
        for (const sub of [...this.systemSubscribers]) {
            sub.onReady();
        }
    }

    /**
     * Emit CAF SHUTDOWN system event.
     */
    public emitShutdown(): void {
        for (const sub of [...this.systemSubscribers]) {
            sub.onShutdown();
        }
    }

    /**
     * Emit CAF SYSTEM_VOLUME_CHANGED event.
     * @param level - Volume level 0..1.
     * @param muted - Muted flag.
     */
    public emitVolumeChanged(level: number, muted: boolean): void {
        for (const sub of [...this.systemSubscribers]) {
            sub.onVolumeChanged(level, muted);
        }
    }

    /**
     * Emit CAF TIME_UPDATE event.
     * @param timeSec - Current media time in seconds.
     */
    public emitTimeUpdate(timeSec: number): void {
        this.currentTimeSec = timeSec;

        for (const sub of [...this.playerSubscribers]) {
            sub.onTimeUpdate(timeSec);
        }
    }

    /**
     * Emit CAF PLAYING event.
     * @param timeSec - Current media time in seconds.
     */
    public emitPlaying(timeSec = this.currentTimeSec): void {
        this.currentTimeSec = timeSec;

        for (const sub of [...this.playerSubscribers]) {
            sub.onPlaying(timeSec);
        }
    }

    /**
     * Emit CAF PAUSE event.
     * @param timeSec - Current media time in seconds.
     */
    public emitPaused(timeSec = this.currentTimeSec): void {
        this.currentTimeSec = timeSec;

        for (const sub of [...this.playerSubscribers]) {
            sub.onPaused(timeSec);
        }
    }

    /**
     * Emit CAF BUFFERING event.
     */
    public emitBuffering(): void {
        for (const sub of [...this.playerSubscribers]) {
            sub.onBuffering();
        }
    }

    /**
     * Emit CAF ERROR event.
     * @param recoverable - True for recoverable error severity.
     * @param detailedErrorCode - Optional detailed error code.
     */
    public emitError(recoverable: boolean, detailedErrorCode?: string): void {
        for (const sub of [...this.playerSubscribers]) {
            sub.onError({
                currentMediaTimeSec: this.currentTimeSec,
                detailedErrorCode,
                recoverable
            });
        }
    }

    /**
     * Emit CAF MEDIA_FINISHED event.
     * @param endedReason - Reason string (END_OF_STREAM, INTERRUPTED, STOPPED).
     * @param timeSec - Media time at completion.
     * @param playSessionId - Optional PlaySessionId attached to finished media.
     */
    public emitMediaFinished(
        endedReason: string,
        timeSec = this.currentTimeSec,
        playSessionId = this.loadedSpec?.customData.playSessionId ?? null
    ): void {
        for (const sub of [...this.playerSubscribers]) {
            sub.onMediaFinished({
                currentMediaTimeSec: timeSec,
                endedReason,
                playSessionId
            });
        }
    }

    /**
     * Invoke the registered SEEK interceptor.
     * @param timeSec - Requested seek time in seconds.
     * @returns True if intercepted (suppressed).
     */
    public triggerSeekInterceptor(timeSec: number): boolean {
        return this.interceptors?.onSeek(timeSec) ?? false;
    }

    /**
     * Invoke the registered EDIT_TRACKS_INFO interceptor.
     * @param activeTrackIds - Requested active track IDs.
     * @returns True if intercepted (suppressed).
     */
    public triggerEditTracksInterceptor(
        activeTrackIds: readonly number[]
    ): boolean {
        return this.interceptors?.onEditTracksInfo(activeTrackIds) ?? false;
    }

    /**
     * Invoke the registered QUEUE_UPDATE jump interceptor.
     * @param jump - Relative queue offset.
     * @returns True if intercepted (suppressed).
     */
    public triggerQueueJumpInterceptor(jump: number): boolean {
        return this.interceptors?.onQueueJump(jump) ?? false;
    }

    /**
     * Invoke the registered STOP interceptor.
     */
    public triggerStopInterceptor(): void {
        this.interceptors?.onStop();
    }

    /**
     * Register a custom message listener.
     * @param namespace - Cast namespace.
     * @param listener - Callback handler.
     * @returns Cleanup function.
     */
    public addCustomMessageListener(
        namespace: string,
        listener: (event: CastCustomMessageEvent) => void
    ): () => void {
        let bucket = this.customListeners.get(namespace);

        if (!bucket) {
            bucket = new Set();
            this.customListeners.set(namespace, bucket);
        }

        bucket.add(listener);

        return (): void => {
            this.customListeners.get(namespace)?.delete(listener);
        };
    }

    /**
     * Record a text track activation/style change.
     * @param trackIndex - Track ID or null.
     * @param style - Text track style spec.
     */
    public applyTextTrack(
        trackIndex: number | null,
        style: TextTrackStyleSpec
    ): void {
        this.appliedTextTracks.push({ style, trackIndex });
    }

    /**
     * Report baseline H.264/HEVC MP4 support.
     * @param mimeType - Container MIME type.
     * @param codecs - Optional codec string.
     * @param width - Optional width.
     * @param height - Optional height.
     * @returns True if supported.
     */
    public canDisplayType(
        mimeType: string,
        codecs?: string,
        width = 0,
        height = 0
    ): boolean {
        if (width > 1920 || height > 1080) {
            return false;
        }

        if (mimeType === 'video/mp4') {
            return !codecs || codecs.startsWith('avc1');
        }

        return false;
    }

    /**
     * Return simulated playback time in seconds.
     * @returns Current time in seconds.
     */
    public getCurrentTimeSec(): number {
        return this.currentTimeSec;
    }

    /**
     * Return configured mock PlaybackTelemetry.
     * @returns Telemetry snapshot or null.
     */
    public getPlaybackTelemetry(): PlaybackTelemetry | null {
        return this.telemetry;
    }

    /**
     * Return primary sender ID.
     * @returns Sender ID or null.
     */
    public getPrimarySenderId(): string | null {
        return this.primarySenderId;
    }

    /**
     * Return simulated raw Cast device capabilities.
     * @returns RawDeviceCapabilities.
     */
    public getRawDeviceCapabilities(): RawDeviceCapabilities {
        return this.rawCaps;
    }

    /**
     * Install native CAF interceptor handlers.
     * @param handlers - Interceptor callbacks.
     * @returns Cleanup function.
     */
    public installInterceptors(handlers: CastInterceptorHandlers): () => void {
        this.interceptors = handlers;

        return (): void => {
            this.interceptors = null;
        };
    }

    /**
     * Simulate CAF playerManager.load().
     * @param spec - MediaLoadSpec to load.
     * @returns Promise resolving after load completes.
     */
    public loadMedia(spec: MediaLoadSpec): Promise<void> {
        if (this.loadError) {
            return Promise.reject(this.loadError);
        }

        const hadPrevious = this.loadedSpec !== null;
        const prevSessionId = this.loadedSpec?.customData.playSessionId ?? null;
        const prevTime = this.currentTimeSec;

        this.loadSpecs.push(spec);

        if (this.autoEmitOnLoad && hadPrevious) {
            this.emitMediaFinished('INTERRUPTED', prevTime, prevSessionId);
        }

        this.loadedSpec = spec;
        this.currentTimeSec = spec.currentTime ?? 0;

        if (this.autoEmitOnLoad) {
            for (const sub of [...this.playerSubscribers]) {
                sub.onLoadComplete();
            }

            if (spec.autoplay) {
                this.emitPlaying(this.currentTimeSec);
            }
        }

        return Promise.resolve();
    }

    /**
     * Record a pause() call.
     */
    public pause(): void {
        this.pauseCalls.push(this.currentTimeSec);
        this.emitPaused(this.currentTimeSec);
    }

    /**
     * Record a play() call.
     */
    public play(): void {
        this.playCalls.push(this.currentTimeSec);
        this.emitPlaying(this.currentTimeSec);
    }

    /**
     * Record a seek() call.
     * @param positionSec - Target time in seconds.
     */
    public seek(positionSec: number): void {
        this.seekCalls.push(positionSec);
        this.currentTimeSec = positionSec;
    }

    /**
     * Record an outgoing custom bus message.
     * @param namespace - Cast namespace.
     * @param message - Outgoing BusMessage.
     */
    public sendCustomMessage(namespace: string, message: BusMessage): void {
        this.sentMessages.push(Object.freeze({ message, namespace }));
    }

    /**
     * Store the auth header provider.
     * @param provider - CastAuthHeaderProvider or null.
     */
    public setAuthHeaderProvider(
        provider: CastAuthHeaderProvider | null
    ): void {
        this.authProvider = provider;
    }

    /**
     * Record configured CAF autoResumeDuration.
     * @param seconds - Auto-resume buffer duration in seconds.
     */
    public setAutoResumeDuration(seconds: number): void {
        this.autoResumeDurationSec = seconds;
    }

    /**
     * Mark runtime started.
     */
    public start(): void {
        this.started = true;
    }

    /**
     * Record stop() and optionally emit MEDIA_FINISHED(STOPPED).
     */
    public stop(): void {
        this.stopCalls.push(this.currentTimeSec);

        if (this.autoEmitOnStop) {
            this.emitMediaFinished('STOPPED', this.currentTimeSec);
        }
    }

    /**
     * Subscribe to CAF player lifecycle callbacks.
     * @param callbacks - Event callbacks.
     * @returns Unsubscribe function.
     */
    public subscribePlayerEvents(
        callbacks: CastPlayerEventCallbacks
    ): () => void {
        this.playerSubscribers.add(callbacks);

        return (): void => {
            this.playerSubscribers.delete(callbacks);
        };
    }

    /**
     * Subscribe to CAF system lifecycle callbacks.
     * @param callbacks - System callbacks.
     * @returns Unsubscribe function.
     */
    public subscribeSystemEvents(
        callbacks: CastSystemEventCallbacks
    ): () => void {
        this.systemSubscribers.add(callbacks);

        return (): void => {
            this.systemSubscribers.delete(callbacks);
        };
    }

    /**
     * Record queue synchronization into CAF QueueManager.
     * @param items - Queue items to mirror.
     * @param currentIndex - Active item index.
     */
    public syncQueue(
        items: readonly CastQueueSyncItem[],
        currentIndex: number
    ): void {
        this.syncedQueue = Object.freeze({ currentIndex, items: [...items] });
    }
}

/**
 * Mount the receiver's DOM markup into a Happy DOM Document.
 * @param doc - Target Document.
 */
export function mountReceiverDom(doc: Document): void {
    doc.body.className = 'waiting';
    doc.body.style.display = '';
    doc.body.innerHTML = `
        <div id="waiting-container-backdrop"></div>
        <div id="waiting-backdrop-alt"></div>
        <div id="waiting-container">
            <div id="waiting-clock" class="waitingClock"></div>
            <div class="waitingContent">Ready to cast</div>
            <div class="waitingMeta">
                <div id="waiting-label" class="waitingLabel d-none"></div>
                <div id="waiting-description" class="waitingDescription"></div>
            </div>
        </div>
        <div id="loading-overlay">
            <div id="loading-backdrop"></div>
            <div class="loadingContent">
                <div class="loadingSpinner"></div>
                <div class="loadingMeta">
                    <div id="loading-title" class="loadingTitle"></div>
                    <div id="loading-subtitle" class="loadingSubtitle"></div>
                </div>
            </div>
        </div>
        <cast-media-player id="video-player"></cast-media-player>
        <canvas id="subtitle-canvas" width="1920" height="1080"></canvas>
        <div id="music-overlay">
            <div id="music-backdrop"></div>
            <div class="musicContent">
                <div id="music-cover" class="musicCover"></div>
                <div class="musicInfo">
                    <div id="music-title" class="musicTitle"></div>
                    <div id="music-artist" class="musicArtist"></div>
                    <div id="music-album" class="musicAlbum"></div>
                    <div id="music-badge" class="musicBadge d-none"></div>
                    <div class="musicProgressRow">
                        <span id="music-position"></span>
                        <progress id="music-progress" max="100" value="0"></progress>
                        <span id="music-duration"></span>
                    </div>
                    <div class="musicLyrics">
                        <div id="music-lyric-prev" class="lyricLine lyricPrev"></div>
                        <div id="music-lyric-active" class="lyricLine lyricActive"></div>
                        <div id="music-lyric-next" class="lyricLine lyricNext"></div>
                    </div>
                </div>
            </div>
        </div>
        <div class="detailContent">
            <div class="detailImage">
                <div id="played-indicator-ok" class="playedIndicator d-none"></div>
                <div id="played-indicator-value" class="playedIndicator d-none"></div>
                <div class="detailImageProgressContainer d-none">
                    <progress class="itemProgressBar" max="100"></progress>
                </div>
            </div>
            <div class="detailInfo">
                <p class="displayNameContainer">
                    <span class="displayName"></span><span id="miscInfo"></span>
                </p>
                <div class="detailRating">
                    <div id="star-rating" class="starRating d-none"></div>
                    <div id="star-rating-value" class="starRatingValue d-none"></div>
                    <div id="critic-rating" class="rottentomatoesicon d-none"></div>
                    <div id="critic-rating-value" class="criticRating d-none"></div>
                </div>
                <p class="genres"></p>
                <p class="overview"></p>
            </div>
        </div>
        <div class="detailLogo"></div>
        <div id="media-badges" class="mediaBadges d-none"></div>
        <div id="segment-toast" class="segmentToast d-none"></div>
        <div id="error-toast" class="errorToast d-none"></div>
        <div id="trickplay-preview" class="trickplayPreview d-none"></div>
        <div id="up-next-overlay" class="upNextOverlay d-none">
            <div id="up-next-thumb" class="upNextThumb"></div>
            <div class="upNextMeta">
                <div id="up-next-countdown" class="upNextCountdown"></div>
                <div id="up-next-title" class="upNextTitle"></div>
                <div id="up-next-subtitle" class="upNextSubtitle"></div>
            </div>
        </div>
        <div id="stats-overlay" class="statsOverlay d-none"></div>
    `;
}
