import { isRecord, readFiniteNumber } from '../domain/guards';
import { readPlaySessionId } from './cafMetadata';
import type { CastPlayerEventCallbacks } from './types';

const MEDIA_READY_STATE_CURRENT_DATA = 2;

interface CastMediaPlayerElement extends HTMLElement {
    readonly getMediaElement?: () => HTMLMediaElement | null;
}

export interface LoadStartMetadata {
    readonly isLive: boolean;
}

export interface CafPlayerEventBridgeDeps {
    readonly callbacks: CastPlayerEventCallbacks;
    readonly clearQueuePlaceholders: (removeCurrent: boolean) => void;
    readonly clearQueueSyncPending: () => void;
    readonly flushPendingQueueSync: () => void;
    readonly playerManager: framework.PlayerManager;
}

/**
 * Check whether a media element still holds active or loaded outgoing media.
 * @param video - Target media element or null.
 * @returns True when readyState > 0, currentTime > 0, or playback is not paused.
 */
function hasActiveOutgoingMedia(video: HTMLMediaElement | null): boolean {
    if (video === null) {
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
    element: HTMLMediaElement | null
): element is HTMLMediaElement {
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
    video: HTMLMediaElement,
    fallbackWhenUnavailable: boolean
): boolean {
    const readyState = readFiniteNumber(video.readyState);

    return readyState === undefined
        ? fallbackWhenUnavailable
        : readyState >= MEDIA_READY_STATE_CURRENT_DATA;
}

/**
 * Check whether a DOM element is a directly playable HTMLMediaElement (e.g. pure `<video>`).
 * @param element - Candidate DOM node or test stub.
 * @returns True when the element is an HTMLMediaElement or video-like node.
 */
function isDirectMediaElement(element: unknown): element is HTMLMediaElement {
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
 * @returns HTMLMediaElement or null when no media element is attached.
 */
export function resolveCastMediaElement(): HTMLMediaElement | null {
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
 * Check whether a video element is actively playing (unpaused, not ended, non-zero playback rate).
 * @param video - Target media element.
 * @returns True when the element is playing forward.
 */
function isVideoActivelyPlaying(video: HTMLMediaElement): boolean {
    const playbackRate = readFiniteNumber(video.playbackRate);

    return (
        !video.paused &&
        !video.ended &&
        (playbackRate === undefined || playbackRate > 0)
    );
}

/**
 * Bridges CAF PlayerManager events and dynamically attached native `<video>` element listeners
 * into typed CastPlayerEventCallbacks, safely handling lazy `<video>` creation and replacement.
 */
export class CafPlayerEventBridge {
    private activeLoadIsLive = false;
    private attachedVideo: HTMLMediaElement | null = null;
    private awaitingFirstFrame = true;
    private awaitingMediaReset = false;
    private awaitingResume = false;
    private readonly callbacks: CastPlayerEventCallbacks;
    private readonly clearQueuePlaceholders: (removeCurrent: boolean) => void;
    private readonly clearQueueSyncPending: () => void;
    private detachNativeListeners: (() => void) | null = null;
    private readonly flushPendingQueueSync: () => void;
    private notifiedPlaying = false;
    private readonly playerManager: framework.PlayerManager;

    /**
     * Construct a CafPlayerEventBridge bound to CAF PlayerManager and domain callbacks.
     * @param deps - Bridge dependencies and callbacks.
     */
    public constructor(deps: CafPlayerEventBridgeDeps) {
        this.callbacks = deps.callbacks;
        this.clearQueuePlaceholders = deps.clearQueuePlaceholders;
        this.clearQueueSyncPending = deps.clearQueueSyncPending;
        this.flushPendingQueueSync = deps.flushPendingQueueSync;
        this.playerManager = deps.playerManager;
    }

    /**
     * Bind all CAF PlayerManager listeners and attempt initial native `<video>` listener attachment.
     */
    public subscribe(): void {
        const { EventType } = cast.framework.events;

        this.ensureVideoListeners();
        this.playerManager.addEventListener(
            EventType.BUFFERING,
            this.onBuffering
        );
        this.playerManager.addEventListener(
            EventType.PLAYER_LOADING,
            this.onPlayerLoading
        );
        this.playerManager.addEventListener(
            EventType.LOADED_DATA,
            this.onLoadedData
        );
        this.playerManager.addEventListener(EventType.PLAYING, this.onPlaying);
        this.playerManager.addEventListener(EventType.PAUSE, this.onPaused);
        this.playerManager.addEventListener(
            EventType.RATE_CHANGE,
            this.onRateChange
        );
        this.playerManager.addEventListener(
            EventType.TIME_UPDATE,
            this.onTimeUpdate
        );
        this.playerManager.addEventListener(
            EventType.PLAYER_LOAD_COMPLETE,
            this.onLoadComplete
        );
        this.playerManager.addEventListener(EventType.ERROR, this.onError);
        this.playerManager.addEventListener(
            EventType.MEDIA_FINISHED,
            this.onMediaFinished
        );
    }

    /**
     * Detach all CAF PlayerManager and native `<video>` listeners.
     */
    public unsubscribe(): void {
        const { EventType } = cast.framework.events;

        this.detachVideoListeners();
        this.playerManager.removeEventListener(
            EventType.BUFFERING,
            this.onBuffering
        );
        this.playerManager.removeEventListener(
            EventType.PLAYER_LOADING,
            this.onPlayerLoading
        );
        this.playerManager.removeEventListener(
            EventType.LOADED_DATA,
            this.onLoadedData
        );
        this.playerManager.removeEventListener(
            EventType.PLAYING,
            this.onPlaying
        );
        this.playerManager.removeEventListener(EventType.PAUSE, this.onPaused);
        this.playerManager.removeEventListener(
            EventType.RATE_CHANGE,
            this.onRateChange
        );
        this.playerManager.removeEventListener(
            EventType.TIME_UPDATE,
            this.onTimeUpdate
        );
        this.playerManager.removeEventListener(
            EventType.PLAYER_LOAD_COMPLETE,
            this.onLoadComplete
        );
        this.playerManager.removeEventListener(EventType.ERROR, this.onError);
        this.playerManager.removeEventListener(
            EventType.MEDIA_FINISHED,
            this.onMediaFinished
        );
    }

    /**
     * Ensure native `<video>` listeners are attached to the current live media element,
     * rebinding cleanly if `<cast-media-player>` attached or replaced its `<video>` lazily.
     */
    public ensureVideoListeners(): void {
        const liveVideo = resolveCastMediaElement();

        if (liveVideo === this.attachedVideo) {
            return;
        }

        this.detachVideoListeners();

        if (!hasDomEventListeners(liveVideo)) {
            return;
        }

        const onNativeMediaReset = (): void => {
            this.awaitingMediaReset = false;
        };
        const onNativePlaybackReady = (): void => {
            this.tryPromotePlayback(liveVideo);
        };
        const onNativePlaying = (): void => {
            if (
                !this.awaitingMediaReset &&
                (this.awaitingFirstFrame || this.awaitingResume) &&
                isVideoActivelyPlaying(liveVideo) &&
                hasVideoCurrentData(liveVideo, true)
            ) {
                this.emitPlayingOnce(liveVideo);
            }
        };

        liveVideo.addEventListener('emptied', onNativeMediaReset);
        liveVideo.addEventListener('loadstart', onNativeMediaReset);
        liveVideo.addEventListener('loadeddata', onNativePlaybackReady);
        liveVideo.addEventListener('canplay', onNativePlaybackReady);
        liveVideo.addEventListener('ratechange', onNativePlaybackReady);
        liveVideo.addEventListener('playing', onNativePlaying);
        liveVideo.addEventListener('timeupdate', onNativePlaybackReady);

        this.attachedVideo = liveVideo;
        this.detachNativeListeners = (): void => {
            liveVideo.removeEventListener('emptied', onNativeMediaReset);
            liveVideo.removeEventListener('loadstart', onNativeMediaReset);
            liveVideo.removeEventListener('loadeddata', onNativePlaybackReady);
            liveVideo.removeEventListener('canplay', onNativePlaybackReady);
            liveVideo.removeEventListener('ratechange', onNativePlaybackReady);
            liveVideo.removeEventListener('playing', onNativePlaying);
            liveVideo.removeEventListener('timeupdate', onNativePlaybackReady);
        };
    }

    /**
     * Prepare transition state and refresh video listeners when a new loadMedia() begins.
     * @param meta - LoadStartMetadata describing live vs buffered stream type.
     */
    public readonly onLoadStart = (meta: LoadStartMetadata): void => {
        this.ensureVideoListeners();
        this.activeLoadIsLive = meta.isLive;
        this.awaitingFirstFrame = true;
        this.awaitingMediaReset = hasActiveOutgoingMedia(
            resolveCastMediaElement()
        );
        this.awaitingResume = false;
        this.notifiedPlaying = false;
    };

    /**
     * Reset playback transition tracking flags after stop, fatal error, or terminal completion.
     */
    public readonly disarmPlaybackTransitionState = (): void => {
        this.activeLoadIsLive = false;
        this.awaitingFirstFrame = false;
        this.awaitingMediaReset = false;
        this.awaitingResume = false;
        this.notifiedPlaying = false;
    };

    /**
     * Detach active native `<video>` event listeners if bound.
     */
    private detachVideoListeners(): void {
        if (this.detachNativeListeners !== null) {
            this.detachNativeListeners();
            this.detachNativeListeners = null;
        }

        this.attachedVideo = null;
    }

    /**
     * Read the most accurate current media time in seconds across CAF and the native `<video>` element.
     * @param video - Resolved media element or null.
     * @returns Non-negative media time in seconds.
     */
    private readBestCurrentTimeSec(video: HTMLMediaElement | null): number {
        const cafTime = this.playerManager.getCurrentTimeSec();

        if (cafTime > 0) {
            return cafTime;
        }

        if (this.awaitingMediaReset || this.activeLoadIsLive) {
            return 0;
        }

        return video !== null &&
            Number.isFinite(video.currentTime) &&
            video.currentTime > 0
            ? video.currentTime
            : 0;
    }

    /**
     * Check whether CAF reports PAUSED or IDLE player state.
     * @returns True when CAF is paused or idle.
     */
    private isPlayerPausedOrIdle(): boolean {
        const playerState = this.playerManager.getPlayerState();

        return playerState === 'PAUSED' || playerState === 'IDLE';
    }

    /**
     * Emit onPlaying at most once per playback transition.
     * @param video - Active media element or null.
     */
    private emitPlayingOnce(video: HTMLMediaElement | null): void {
        this.awaitingFirstFrame = false;
        this.awaitingResume = false;

        if (this.notifiedPlaying) {
            return;
        }

        const currentTimeSec = this.readBestCurrentTimeSec(video);

        this.awaitingMediaReset = false;
        this.notifiedPlaying = true;
        this.callbacks.onPlaying(currentTimeSec);
    }

    /**
     * Promote playback to playing state when the video element has decoded current data.
     * @param video - Active media element or null.
     */
    private tryPromotePlayback(video: HTMLMediaElement | null): void {
        if (
            video === null ||
            this.awaitingMediaReset ||
            !this.awaitingFirstFrame ||
            !isVideoActivelyPlaying(video) ||
            !hasVideoCurrentData(video, false)
        ) {
            return;
        }

        this.emitPlayingOnce(video);
    }

    private readonly onPlayerLoading = (): void => {
        this.ensureVideoListeners();
        this.awaitingFirstFrame = true;
        this.awaitingResume = false;
        this.notifiedPlaying = false;

        if (
            !this.awaitingMediaReset &&
            hasActiveOutgoingMedia(resolveCastMediaElement())
        ) {
            this.awaitingMediaReset = true;
        }

        this.callbacks.onBuffering();
    };

    private readonly onBuffering = (event: framework.events.Event): void => {
        const record: unknown = event;
        const isBuffering =
            isRecord(record) && typeof record['isBuffering'] === 'boolean'
                ? record['isBuffering']
                : true;

        if (isBuffering) {
            if (this.playerManager.getPlayerState() !== 'PAUSED') {
                this.awaitingResume = false;
                this.notifiedPlaying = false;
                this.callbacks.onBuffering();
            }

            return;
        }

        if (this.awaitingMediaReset || this.isPlayerPausedOrIdle()) {
            return;
        }

        const video = resolveCastMediaElement();

        if (
            video === null ||
            (isVideoActivelyPlaying(video) && hasVideoCurrentData(video, true))
        ) {
            this.emitPlayingOnce(video);

            return;
        }

        this.awaitingFirstFrame = true;
    };

    private readonly onLoadedData = (): void => {
        this.awaitingMediaReset = false;
        this.tryPromotePlayback(resolveCastMediaElement());
    };

    private readonly onPlaying = (): void => {
        this.emitPlayingOnce(resolveCastMediaElement());
    };

    private readonly onPaused = (): void => {
        this.awaitingFirstFrame = false;
        this.awaitingResume = true;
        this.notifiedPlaying = false;
        this.callbacks.onPaused(
            this.readBestCurrentTimeSec(resolveCastMediaElement())
        );
    };

    private readonly onRateChange = (): void => {
        const rawRate = this.playerManager.getPlaybackRate();

        if (!Number.isFinite(rawRate) || rawRate <= 0) {
            return;
        }

        this.callbacks.onRateChange?.(
            rawRate,
            this.playerManager.getCurrentTimeSec()
        );
    };

    private readonly onTimeUpdate = (): void => {
        if (this.awaitingMediaReset) {
            return;
        }

        const video = resolveCastMediaElement();

        if (
            video !== null &&
            (!hasVideoCurrentData(video, true) ||
                readFiniteNumber(video.playbackRate) === 0 ||
                (this.awaitingFirstFrame && !isVideoActivelyPlaying(video)))
        ) {
            return;
        }

        this.callbacks.onTimeUpdate(this.playerManager.getCurrentTimeSec());
    };

    private readonly onLoadComplete = (): void => {
        this.awaitingMediaReset = false;
        this.flushPendingQueueSync();
        this.tryPromotePlayback(resolveCastMediaElement());
        this.callbacks.onLoadComplete();
    };

    private readonly onError = (event: framework.events.Event): void => {
        const { ErrorSeverity } = cast.framework.events;
        const record: unknown = event;
        const detailedCode = isRecord(record)
            ? (record['detailedErrorCode'] ?? record['reason'])
            : undefined;
        const codeText =
            typeof detailedCode === 'number' || typeof detailedCode === 'string'
                ? `${detailedCode}`
                : 'PlaybackError';
        const severity = isRecord(record) ? record['severity'] : undefined;
        const recoverable = severity === ErrorSeverity.RECOVERABLE;

        if (!recoverable) {
            this.clearQueueSyncPending();
            this.clearQueuePlaceholders(false);
            this.disarmPlaybackTransitionState();
        }

        this.callbacks.onError({
            currentMediaTimeSec: this.playerManager.getCurrentTimeSec(),
            detailedErrorCode: codeText,
            recoverable
        });
    };

    private readonly onMediaFinished = (
        event: framework.events.Event
    ): void => {
        const record: unknown = event;
        const mediaTime =
            isRecord(record) && typeof record['currentMediaTime'] === 'number'
                ? record['currentMediaTime']
                : this.playerManager.getCurrentTimeSec();
        const endedReason =
            isRecord(record) && typeof record['endedReason'] === 'string'
                ? record['endedReason']
                : 'STOPPED';

        if (endedReason !== 'INTERRUPTED') {
            this.disarmPlaybackTransitionState();
        }

        this.callbacks.onMediaFinished({
            currentMediaTimeSec: mediaTime,
            endedReason,
            playSessionId: readPlaySessionId(
                this.playerManager.getMediaInformation()
            )
        });
    };
}
