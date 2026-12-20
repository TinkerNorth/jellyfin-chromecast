import {
    probeDeviceCapabilities,
    type DeviceCapabilitiesSnapshot
} from '../cast/capabilityProbe';
import {
    LEGACY_CONNECTSDK_NAMESPACE,
    TINKERNORTH_CUSTOM_NAMESPACE
} from '../cast/connectSdkAdapter';
import type {
    CastDeviceUiCapabilities,
    CastQueueSyncItem,
    CastRuntimePort
} from '../cast/types';
import {
    readPersistedBreadcrumbs,
    writePersistedBreadcrumbs
} from '../domain/breadcrumbs';
import { resolveDeliveredStream } from '../domain/deliveredStream';
import { buildDeviceProfile } from '../domain/deviceProfile';
import { shouldPrewarmHlsResume } from '../domain/hlsPrewarm';
import {
    getStreamByIndex,
    isAudiobookItem,
    secondsToTicks,
    ticksToSeconds
} from '../domain/mediaSource';
import { buildMediaMetadataSpec } from '../domain/metadata';
import {
    parseDeviceProfiles,
    type AmbientFeedSource,
    type ReceiverPreferences
} from '../domain/preferences';
import {
    mergeCapabilityOverrides,
    type CapabilityOverrides
} from '../domain/recovery';
import { reduceReceiver } from '../domain/reducer';
import {
    buildReportingParams,
    computePositionTicks
} from '../domain/reporting';
import {
    createInitialState,
    type OverlayTimerId,
    type PlaybackTelemetry,
    type PlayOptions,
    type ReceiverEffect,
    type ReceiverEvent,
    type ReceiverState,
    type SyncPlayGroupStatus
} from '../domain/state';
import {
    resolveClientSubtitleSpec,
    resolveEffectiveSubtitleAppearance,
    resolveTextTrackStyle,
    resolveVttRenderStyle,
    type VttRenderStyle
} from '../domain/subtitles';
import { deriveViewModel } from '../domain/viewModel';
import {
    buildAuthorizationHeader,
    createJellyfinClient,
    isSameServerOrigin,
    type FetchFn,
    type JellyfinClient
} from '../jellyfin/client';
import type {
    GeneralCommandData,
    JellyfinItem,
    MediaStream,
    PlayRequestData,
    PlaystateRequestData,
    RepeatMode,
    SyncPlayCommandData,
    SyncPlayGroupUpdateData
} from '../jellyfin/types';
import {
    createJellyfinWebSocket,
    type WebSocketFactory
} from '../jellyfin/websocket';
import {
    createCanvasSubtitleRenderer,
    type CanvasSubtitleRenderer
} from '../subtitles/canvasSubtitleRenderer';
import type { DomRenderer } from '../ui/renderer';
import { bindCastRuntime } from './castBindings';
import {
    resolveRequestedItemsWithMeta,
    resolveShuffleItems
} from './itemResolution';
import { createMediaEnricher } from './mediaEnricher';
import { createOverlayResolver } from './overlayResolver';
import {
    classifyFetchFailure,
    createBitrateResolver,
    isAbortError,
    resolvePlaybackForItem,
    type BitrateResolveParams,
    type BitrateResolver
} from './playbackResolver';

export const STALL_WATCHDOG_MS = 15_000;

export interface ReceiverDependencies {
    readonly cancelAnimationFrame?: (id: number) => void;
    readonly castRuntime: CastRuntimePort;
    readonly clientVersion: string;
    readonly createWebSocket?: WebSocketFactory;
    readonly fetchFn?: FetchFn;
    readonly nowMs?: () => number;
    readonly reduce?: typeof reduceReceiver;
    readonly registerFontFace?: (
        family: string,
        bytes: Uint8Array
    ) => Promise<(() => void) | undefined>;
    readonly renderer: DomRenderer;
    readonly requestAnimationFrame?: (cb: FrameRequestCallback) => number;
    readonly subtitleRenderer?: CanvasSubtitleRenderer;
}

export interface ReceiverController {
    readonly dispatch: (event: ReceiverEvent) => void;
    readonly dispose: () => void;
    readonly getState: () => ReceiverState;
    readonly shutdown: () => void;
    readonly start: () => void;
}

const ERROR_COUNTDOWN_TICK_MS = 1_000;
const MAX_SEND_STRING_LENGTH = 32_768;
const MAX_SYNC_PLAY_DELAY_MS = 10_000;
const PAUSED_PROGRESS_HEARTBEAT_MS = 60_000;
const SEEK_STEP_TICKS = secondsToTicks(30);
const SYNC_PLAY_PENDING_THRESHOLD_MS = 250;
const TRANSCODER_PING_MIN_GAP_MS = 5_000;

const TELEMETRY_KEYS: readonly (keyof PlaybackTelemetry)[] = Object.freeze([
    'decodedFrames',
    'droppedFrames',
    'estimatedBandwidthBps',
    'height',
    'stallsDetected',
    'streamBandwidthBps',
    'width'
]);

/**
 * Compare two optional PlaybackTelemetry snapshots by field value to skip redundant dispatches.
 * @param first - Existing telemetry sample or null.
 * @param second - Incoming telemetry sample or null.
 * @returns True when every telemetry field matches.
 */
function areTelemetryEqual(
    first: PlaybackTelemetry | null,
    second: PlaybackTelemetry | null
): boolean {
    if (first === second) {
        return true;
    }

    if (!first || !second) {
        return false;
    }

    return TELEMETRY_KEYS.every((key) => first[key] === second[key]);
}

/**
 * Narrow an unknown value to a non-array plain object record.
 * @param value - Candidate value.
 * @returns True when value is a non-null plain object.
 */
function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Validate an untrusted numeric field, returning a finite number or undefined.
 * @param value - Candidate numeric value.
 * @returns Finite number or undefined.
 */
function readFiniteNumber(value: unknown): number | undefined {
    return typeof value === 'number' && Number.isFinite(value)
        ? value
        : undefined;
}

/**
 * Validate an untrusted string field, returning a non-empty string or undefined.
 * @param value - Candidate string value.
 * @returns Non-empty string or undefined.
 */
function readNonEmptyString(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim().length > 0
        ? value
        : undefined;
}

/**
 * Parse a finite numeric argument (number or trimmed numeric string) from an untrusted Jellyfin GeneralCommand payload.
 * @param raw - Candidate numeric argument value.
 * @returns Finite number or undefined.
 */
function parseFiniteNumberArg(raw: unknown): number | undefined {
    if (typeof raw === 'number') {
        return Number.isFinite(raw) ? raw : undefined;
    }

    if (typeof raw !== 'string' || raw.trim() === '') {
        return undefined;
    }

    const parsed = Number(raw);

    return Number.isFinite(parsed) ? parsed : undefined;
}

/**
 * Parse an integer argument (integer number or numeric string) from an untrusted Jellyfin GeneralCommand payload.
 * @param raw - Candidate numeric argument value.
 * @returns Truncated finite integer or undefined.
 */
function parseIntegerArg(raw: unknown): number | undefined {
    if (typeof raw === 'number') {
        return Number.isInteger(raw) ? raw : undefined;
    }

    if (typeof raw !== 'string' || raw.trim() === '') {
        return undefined;
    }

    const parsed = Number(raw);

    return Number.isFinite(parsed) ? Math.trunc(parsed) : undefined;
}

/**
 * Parse a preview preferences patch from either a plain object record or a JSON string.
 * @param rawPatch - Candidate patch payload from PreviewPreferences or SendString.
 * @returns Sanitized partial ReceiverPreferences patch, or null when malformed.
 */
function parsePreviewPreferencesPatch(
    rawPatch: unknown
): Partial<ReceiverPreferences> | null {
    let candidate: unknown = rawPatch;

    if (typeof rawPatch === 'string') {
        if (rawPatch.length > MAX_SEND_STRING_LENGTH) {
            return null;
        }

        try {
            candidate = JSON.parse(rawPatch);
        } catch {
            return null;
        }
    }

    if (!isRecord(candidate)) {
        return null;
    }

    return (
        parseDeviceProfiles({ preview: candidate })['preview'] ??
        Object.freeze({})
    );
}

/**
 * Parse a Jellyfin SyncPlay group state string into a lowercase SyncPlayGroupStatus.
 * @param value - Untrusted State field from SyncPlayGroupUpdate.Data.
 * @returns Normalized SyncPlayGroupStatus or undefined when unrecognized.
 */
function parseSyncPlayGroupStatus(
    value: unknown
): SyncPlayGroupStatus | undefined {
    switch (value) {
        case 'Idle':
            return 'idle';
        case 'Paused':
            return 'paused';
        case 'Playing':
            return 'playing';
        case 'Waiting':
            return 'waiting';
        default:
            return undefined;
    }
}

/**
 * Extract non-empty trimmed participant display names from an untrusted SyncPlay Participants array.
 * @param value - Untrusted Participants field from SyncPlayGroupUpdate.Data.
 * @returns Frozen array of participant names, or undefined when value is not an array.
 */
function parseSyncPlayParticipants(
    value: unknown
): readonly string[] | undefined {
    if (!Array.isArray(value)) {
        return undefined;
    }

    return Object.freeze(
        value
            .filter((entry): entry is string => typeof entry === 'string')
            .map((entry) => entry.trim())
            .filter((entry) => entry.length > 0)
    );
}

/**
 * Map a scheduled SyncPlayCommandType to a SyncPlayCommandPending action label.
 * @param command - Incoming SyncPlayCommandType.
 * @returns Pending action ('pause' | 'seek' | 'unpause'), or null when no resync capsule applies.
 */
function resolveSyncPlayPendingAction(
    command: SyncPlayCommandData['Command']
): 'pause' | 'seek' | 'unpause' | null {
    switch (command) {
        case 'Pause':
            return 'pause';
        case 'Seek':
            return 'seek';
        case 'Unpause':
            return 'unpause';
        default:
            return null;
    }
}

/**
 * Determine whether a Jellyfin item renders on an audio-first screen (Music or Audiobook) that shows the ambient clock.
 * @param item - Candidate Jellyfin item.
 * @returns True when the item is an audiobook or audio track.
 */
function isAudioOrAudiobook(item: JellyfinItem | null | undefined): boolean {
    return isAudiobookItem(item) || item?.MediaType?.toLowerCase() === 'audio';
}

/**
 * Resolve the active video aspect ratio (width / height) for subtitle viewport anchoring, or null when idle or audio-only.
 * @param state - Current ReceiverState.
 * @returns Positive finite aspect ratio or null.
 */
function resolveSessionVideoAspectRatio(state: ReceiverState): number | null {
    if (
        state.phase === 'idle' ||
        state.session.item?.MediaType?.toLowerCase() === 'audio'
    ) {
        return null;
    }

    const videoStream = state.session.mediaSource?.MediaStreams?.find(
        (stream) => stream.Type === 'Video'
    );
    const width = readFiniteNumber(videoStream?.Width);
    const height = readFiniteNumber(videoStream?.Height);

    return width !== undefined &&
        height !== undefined &&
        width > 0 &&
        height > 0
        ? width / height
        : null;
}

/**
 * Resolve the active canvas WebVTT render style from sender appearance, receiver overrides, and delivered HDR range.
 * @param currentState - Current ReceiverState.
 * @returns Frozen VttRenderStyle for CanvasSubtitleRenderer.
 */
function resolveActiveVttStyle(currentState: ReceiverState): VttRenderStyle {
    const effectiveAppearance = resolveEffectiveSubtitleAppearance(
        currentState.subtitleAppearance,
        currentState.preferences
    );
    const isHdr =
        resolveDeliveredStream(currentState.session, currentState.telemetry)
            ?.isHdrDelivered ?? false;

    return resolveVttRenderStyle(effectiveAppearance, {
        hdrDimming: currentState.preferences.subtitleHdrDimming,
        isHdr,
        verticalOffsetPct: currentState.preferences.subtitleVerticalOffset
    });
}

/**
 * Serialize a VttRenderStyle into a deterministic comparison signature to avoid redundant redraws.
 * @param style - Active VttRenderStyle.
 * @returns Deterministic comparison key string.
 */
function serializeVttStyleSignature(style: VttRenderStyle): string {
    return `${style.foregroundColor}|${style.backgroundColor}|${style.edgeColor}|${style.edgeType}|${style.fontFamily}|${style.fontScale}|${style.verticalOffsetPct}`;
}

/**
 * Execute an async side effect without propagating network errors to unhandled rejections.
 * @param task - Async operation to run safely.
 */
async function ignoreErrors(task: Promise<void>): Promise<void> {
    try {
        await task;
    } catch {
        return;
    }
}

/**
 * Create a dependency-injected Cast receiver coordinator backed by the pure FSM reducer.
 * @param deps - Injected Cast runtime, DOM renderer, optional subtitle renderer, WebSocket/rAF/font hooks, version, clock, and fetch.
 * @returns Frozen ReceiverController handle with deterministic shutdown() and dispose().
 */
export function createReceiver(deps: ReceiverDependencies): ReceiverController {
    const nowMs = deps.nowMs ?? ((): number => Date.now());
    const reduce = deps.reduce ?? reduceReceiver;
    let capabilities: DeviceCapabilitiesSnapshot = probeDeviceCapabilities(
        deps.castRuntime.canDisplayType,
        deps.castRuntime.getRawDeviceCapabilities()
    );
    const baseBitrateResolver = createBitrateResolver(
        (): number => capabilities.maxDefaultBitrate,
        nowMs
    );
    const subtitleRenderer =
        deps.subtitleRenderer ??
        createCanvasSubtitleRenderer(deps.renderer.getSubtitleCanvas(), {
            cancelAnimationFrame: deps.cancelAnimationFrame,
            requestAnimationFrame: deps.requestAnimationFrame
        });

    const overlayTimers = new Map<
        OverlayTimerId,
        ReturnType<typeof setTimeout>
    >();
    let activeLoadAbort: AbortController | null = null;
    let apiClient: JellyfinClient | null = null;
    let disposed = false;
    let errorCountdownTimer: ReturnType<typeof setInterval> | null = null;
    let lastCastAppStatusText: string | null = null;
    let lastTranscoderCheckInMs = 0;
    let pausedProgressTimer: ReturnType<typeof setInterval> | null = null;
    let photoPrefetchController: AbortController | null = null;
    let prewarmingLoadGeneration: number | null = null;
    let shutdownDispatched = false;
    let sleepTimerHandle: ReturnType<typeof setTimeout> | null = null;
    let stallWatchdogTimer: ReturnType<typeof setTimeout> | null = null;
    let state: ReceiverState = Object.freeze({
        ...createInitialState('starting'),
        breadcrumbs: readPersistedBreadcrumbs()
    });
    let lastVttStyleSignature = serializeVttStyleSignature(
        resolveActiveVttStyle(state)
    );
    let syncPlayTimer: ReturnType<typeof setTimeout> | null = null;
    let transcoderPingTimer: ReturnType<typeof setInterval> | null = null;
    let unbindCast: (() => void) | null = null;

    const bitrateResolver: BitrateResolver = Object.freeze({
        resolve: async (params: BitrateResolveParams): Promise<number> => {
            const bitrate = await baseBitrateResolver.resolve(params);

            if (!disposed) {
                deps.castRuntime.setStreamingBandwidthHint(bitrate);
            }

            return bitrate;
        }
    });

    /**
     * Compute the effective playback timestamp in seconds including server-side seek offsets.
     * @returns Effective media playback position in seconds.
     */
    function getEffectiveTimeSec(): number {
        return ticksToSeconds(
            computePositionTicks(
                state.session,
                deps.castRuntime.getCurrentTimeSec()
            )
        );
    }

    /**
     * Compute the effective client subtitle render timestamp in seconds with live subtitleOffsetMs applied.
     * @returns Non-negative subtitle render timestamp in seconds.
     */
    function getSubtitleTimeSec(): number {
        return Math.max(
            0,
            getEffectiveTimeSec() + state.subtitleOffsetMs / 1_000
        );
    }

    /**
     * Return the active MediaSource's MediaStreams list, or an empty array when unavailable.
     * @returns Active MediaStream entries.
     */
    function getSessionMediaStreams(): readonly MediaStream[] {
        return state.session.mediaSource?.MediaStreams ?? [];
    }

    /**
     * Derive effective DeviceProfile capability overrides from active recovery downgrades and user preferences.
     * @returns Frozen effective CapabilityOverrides.
     */
    function getEffectiveCapabilityOverrides(): CapabilityOverrides {
        const prefs = state.preferences;

        return mergeCapabilityOverrides(state.recovery.overrides, {
            disableDolbyVision: prefs.disableDolbyVision,
            disableHevc: prefs.disableHevc,
            enableAssSubtitles:
                prefs.enableClientSubtitles && prefs.enableAssSubtitles,
            enableClientSubtitles: prefs.enableClientSubtitles,
            enableHdr: prefs.enableHdr,
            enablePgsSubtitles:
                prefs.enableClientSubtitles && prefs.enablePgsSubtitles,
            enableSurroundSound: prefs.enableSurroundSound,
            forceStereoDownmix: prefs.forceStereoDownmix,
            maxResolutionCap: prefs.maxResolutionCap
        });
    }

    /**
     * Resolve effective max bitrate override, prioritizing sender override over user DisplayPreferences cap.
     * @returns Bitrate cap in bits per second, or null when uncapped.
     */
    function getEffectiveMaxBitrateOverride(): number | null {
        return state.maxBitrateOverride ?? state.preferences.maxBitrateCap;
    }

    /**
     * Forward Cast device UI input capabilities to the DOM renderer when supported.
     * @param uiCaps - Device input/UI capabilities snapshot.
     */
    function applyDeviceUiCapabilities(uiCaps: CastDeviceUiCapabilities): void {
        deps.renderer.setDeviceUiCapabilities?.(uiCaps);
    }

    /**
     * Cancel and remove a single scheduled overlay timer by identifier.
     * @param timerId - OverlayTimerId to cancel.
     */
    function cancelOverlayTimer(timerId: OverlayTimerId): void {
        const existing = overlayTimers.get(timerId);

        if (existing !== undefined) {
            clearTimeout(existing);
            overlayTimers.delete(timerId);
        }
    }

    /**
     * Cancel and remove every active overlay timer during disposal or shutdown.
     */
    function clearAllOverlayTimers(): void {
        for (const timer of overlayTimers.values()) {
            clearTimeout(timer);
        }

        overlayTimers.clear();
    }

    /**
     * Schedule (or replace) a one-shot overlay timer dispatching its corresponding lifecycle event when it fires.
     * @param timerId - OverlayTimerId identifying the timer slot.
     * @param delayMs - Delay in milliseconds before firing.
     */
    function scheduleOverlayTimer(
        timerId: OverlayTimerId,
        delayMs: number
    ): void {
        cancelOverlayTimer(timerId);

        const safeDelayMs = Math.max(0, delayMs);
        const handle = setTimeout(() => {
            overlayTimers.delete(timerId);

            switch (timerId) {
                case 'error_return':
                    dispatch({ type: 'ErrorScreenExpired' });
                    break;
                case 'network_retry':
                    dispatch({ type: 'NetworkRetryTriggered' });
                    break;
                case 'photo_slide':
                    dispatch({ type: 'PhotoAdvanceRequested' });
                    break;
                default:
                    dispatch({ type: 'OverlayTimerExpired' });
                    break;
            }
        }, safeDelayMs);

        overlayTimers.set(timerId, handle);
    }

    /**
     * Clear any armed sleep timer timeout handle.
     */
    function clearSleepTimer(): void {
        if (sleepTimerHandle !== null) {
            clearTimeout(sleepTimerHandle);
            sleepTimerHandle = null;
        }
    }

    /**
     * Schedule a one-shot sleep timer dispatching SleepTimerExpired when elapsed.
     * @param delayMs - Delay in milliseconds before stopping playback.
     */
    function scheduleSleepTimer(delayMs: number): void {
        clearSleepTimer();

        const safeDelayMs = Math.max(0, delayMs);

        sleepTimerHandle = setTimeout(() => {
            sleepTimerHandle = null;
            dispatch({ type: 'SleepTimerExpired' });
        }, safeDelayMs);
    }

    /**
     * Forward deduplicated Cast application status text updates to connected senders.
     * @param statusText - Human-readable Cast application status text.
     */
    function updateCastApplicationState(statusText: string): void {
        if (statusText === lastCastAppStatusText) {
            return;
        }

        lastCastAppStatusText = statusText;
        deps.castRuntime.setApplicationState?.(statusText);
    }

    /**
     * Render the current ReceiverState using the latest wall-clock timestamp.
     */
    function renderCurrent(): void {
        const viewModel = deriveViewModel(state, nowMs());

        deps.renderer.render(viewModel);
        updateCastApplicationState(viewModel.castAppStatusText);
    }

    /**
     * Stop the 1-second live error-screen countdown ticker when active.
     */
    function clearErrorCountdownTimer(): void {
        if (errorCountdownTimer !== null) {
            clearInterval(errorCountdownTimer);
            errorCountdownTimer = null;
        }
    }

    /**
     * Start an idempotent 1-second live countdown render ticker while a recovery error deadline is active.
     */
    function startErrorCountdownTimer(): void {
        if (errorCountdownTimer !== null) {
            return;
        }

        errorCountdownTimer = setInterval(() => {
            renderCurrent();
        }, ERROR_COUNTDOWN_TICK_MS);
    }

    /**
     * Abort and clear any in-flight photo image preload.
     */
    function cancelPhotoPrefetch(): void {
        photoPrefetchController?.abort();
        photoPrefetchController = null;
    }

    /**
     * Preload a photo URL with AbortSignal cancellation, dispatching PhotoLoaded on success or PlaybackResolutionFailed on load failure for the active loading photo.
     * @param url - Photo image URL to preload.
     * @param expectedItemId - Active loading photo item ID, or null for silent background next-slide prefetch.
     */
    function prefetchPhotoUrl(
        url: string,
        expectedItemId: string | null
    ): void {
        cancelPhotoPrefetch();

        const controller = new AbortController();

        photoPrefetchController = controller;

        void (async (): Promise<void> => {
            let loadedUrl: string | null;

            try {
                loadedUrl = await deps.renderer.preloadImage(
                    url,
                    controller.signal
                );
            } catch {
                loadedUrl = null;
            }

            if (photoPrefetchController === controller) {
                photoPrefetchController = null;
            }

            if (
                disposed ||
                controller.signal.aborted ||
                expectedItemId === null
            ) {
                return;
            }

            if (
                state.phase !== 'loading' ||
                state.session.itemId !== expectedItemId
            ) {
                return;
            }

            if (loadedUrl !== null) {
                dispatch({
                    itemId: expectedItemId,
                    type: 'PhotoLoaded'
                });

                return;
            }

            dispatch({
                errorCode: 'PhotoLoadFailed',
                generation: state.loadGeneration,
                httpStatus: 404,
                isConnectionError: false,
                type: 'PlaybackResolutionFailed'
            });
        })();
    }

    /**
     * Re-probe CAF device capabilities after EventType.READY once HDMI EDID has settled.
     */
    function refreshCapabilities(): void {
        capabilities = probeDeviceCapabilities(
            deps.castRuntime.canDisplayType,
            deps.castRuntime.getRawDeviceCapabilities()
        );
        deps.renderer.setDisplaySupported(capabilities.displaySupported);
    }

    const overlayResolver = createOverlayResolver({
        dispatch: (event): void => {
            dispatch(event);
        },
        getAmbientFeedSource: (): AmbientFeedSource =>
            state.preferences.ambientFeedSource,
        getAmbientRotationMs: (): number =>
            state.preferences.ambientRotationSec * 1_000,
        getClient: (): JellyfinClient | null => ensureApiClient(),
        getClock24h: (): boolean => state.preferences.ambientClock24h,
        getDisplaySupported: (): boolean => capabilities.displaySupported,
        getLocale: (): string => state.locale,
        isDisposed: (): boolean => disposed,
        isIdle: (): boolean => state.phase === 'idle',
        nowMs,
        onDetailsFailed: (itemId: string): void => {
            dispatch({ itemId, type: 'DetailsLoadFailed' });
        },
        preloadImage: deps.renderer.preloadImage,
        shouldRotateFanart: (): boolean =>
            state.preferences.showAmbientFanart &&
            state.overlayIntent === 'waiting',
        shouldUpdateClock: (): boolean =>
            state.phase === 'idle' ||
            state.phase === 'paused' ||
            isAudioOrAudiobook(state.session.item)
    });

    const mediaEnricher = createMediaEnricher({
        bitrateResolver,
        dispatch: (event): void => {
            dispatch(event);
        },
        getCapabilities: (): DeviceCapabilitiesSnapshot => capabilities,
        getCapabilityOverrides: (): CapabilityOverrides =>
            getEffectiveCapabilityOverrides(),
        getClient: (): JellyfinClient | null => ensureApiClient(),
        getCurrentTimeSec: (): number => deps.castRuntime.getCurrentTimeSec(),
        getEffectiveTimeSec: getSubtitleTimeSec,
        getMaxBitrateOverride: (): number | null =>
            getEffectiveMaxBitrateOverride(),
        isDisposed: (): boolean => disposed,
        registerFontFace: deps.registerFontFace,
        subtitleRenderer
    });

    /**
     * Clear any pending scheduled SyncPlay command timer.
     */
    function clearSyncPlayTimer(): void {
        if (syncPlayTimer !== null) {
            clearTimeout(syncPlayTimer);
            syncPlayTimer = null;
        }
    }

    /**
     * Dispatch a Jellyfin WebSocket Playstate remote-control command.
     * @param data - Incoming PlaystateRequestData payload.
     */
    function handleWebSocketPlaystate(data: PlaystateRequestData): void {
        switch (data.Command) {
            case 'Stop':
                dispatch({ fromNativeCaf: false, type: 'StopRequested' });
                break;
            case 'Pause':
                dispatch({ type: 'PauseRequested' });
                break;
            case 'Unpause':
                dispatch({ type: 'UnpauseRequested' });
                break;
            case 'PlayPause':
                dispatch({ type: 'PlayPauseRequested' });
                break;
            case 'NextTrack':
                dispatch({ type: 'NextTrackRequested' });
                break;
            case 'PreviousTrack':
                dispatch({ type: 'PreviousTrackRequested' });
                break;
            case 'Seek':
                if (
                    typeof data.SeekPositionTicks === 'number' &&
                    Number.isFinite(data.SeekPositionTicks)
                ) {
                    dispatch({
                        currentMediaTimeSec:
                            deps.castRuntime.getCurrentTimeSec(),
                        positionTicks: Math.max(0, data.SeekPositionTicks),
                        type: 'SeekRequested'
                    });
                }

                break;
            case 'Rewind': {
                const currentMediaTimeSec =
                    deps.castRuntime.getCurrentTimeSec();
                const currentTicks = computePositionTicks(
                    state.session,
                    currentMediaTimeSec
                );

                dispatch({
                    currentMediaTimeSec,
                    positionTicks: Math.max(0, currentTicks - SEEK_STEP_TICKS),
                    type: 'SeekRequested'
                });
                break;
            }
            case 'FastForward': {
                const currentMediaTimeSec =
                    deps.castRuntime.getCurrentTimeSec();
                const currentTicks = computePositionTicks(
                    state.session,
                    currentMediaTimeSec
                );

                dispatch({
                    currentMediaTimeSec,
                    positionTicks: currentTicks + SEEK_STEP_TICKS,
                    type: 'SeekRequested'
                });
                break;
            }
            default:
                break;
        }
    }

    /**
     * Dispatch a Jellyfin WebSocket Play remote-control command.
     * @param data - Incoming PlayRequestData payload.
     */
    function handleWebSocketPlay(data: PlayRequestData): void {
        const rawItemIds: unknown = data.ItemIds;
        const items = Array.isArray(rawItemIds)
            ? rawItemIds
                  .filter(
                      (entry): entry is string =>
                          typeof entry === 'string' && entry.trim().length > 0
                  )
                  .map((Id) => Object.freeze({ Id }))
            : [];
        const [firstItem] = items;

        if (!firstItem) {
            return;
        }

        const audioStreamIndex = readFiniteNumber(data.AudioStreamIndex);
        const mediaSourceId = readNonEmptyString(data.MediaSourceId);
        const startIndex = readFiniteNumber(data.StartIndex);
        const startPositionTicks = readFiniteNumber(data.StartPositionTicks);
        const subtitleStreamIndex = readFiniteNumber(data.SubtitleStreamIndex);

        const options: PlayOptions = Object.freeze({
            ...(audioStreamIndex !== undefined ? { audioStreamIndex } : {}),
            items: Object.freeze(items),
            ...(mediaSourceId !== undefined ? { mediaSourceId } : {}),
            ...(startIndex !== undefined ? { startIndex } : {}),
            ...(startPositionTicks !== undefined ? { startPositionTicks } : {}),
            ...(subtitleStreamIndex !== undefined
                ? { subtitleStreamIndex }
                : {})
        });

        switch (data.PlayCommand) {
            case 'PlayNow':
            case 'PlayNext':
            case 'PlayLast':
                dispatch({
                    mode: data.PlayCommand,
                    options,
                    type: 'PlayRequested'
                });
                break;
            case 'PlayShuffle':
                dispatch({
                    item: firstItem,
                    options,
                    type: 'ShuffleRequested'
                });
                break;
            case 'PlayInstantMix':
                dispatch({
                    item: firstItem,
                    options,
                    type: 'InstantMixRequested'
                });
                break;
            default:
                break;
        }
    }

    /**
     * Validate and dispatch a sleep timer update from either direct GeneralCommand or SendString tunneling.
     * @param rawMode - Candidate sleep timer mode ('off' | 'minutes' | 'end_of_item').
     * @param rawMinutes - Optional numeric or numeric-string duration in minutes.
     */
    function dispatchSleepTimerCommand(
        rawMode: unknown,
        rawMinutes: unknown
    ): void {
        if (
            rawMode === 'end_of_item' ||
            rawMode === 'minutes' ||
            rawMode === 'off'
        ) {
            const minutes = parseIntegerArg(rawMinutes);

            dispatch({
                ...(minutes !== undefined ? { minutes } : {}),
                mode: rawMode,
                type: 'SleepTimerRequested'
            });
        }
    }

    /**
     * Validate and dispatch a subtitle timing offset update from either direct GeneralCommand or SendString tunneling.
     * @param rawOffsetMs - Optional absolute subtitle offset in milliseconds (number or numeric string).
     * @param rawDeltaMs - Optional relative subtitle offset delta in milliseconds (number or numeric string).
     */
    function dispatchSubtitleOffsetCommand(
        rawOffsetMs: unknown,
        rawDeltaMs: unknown
    ): void {
        const deltaMs = parseFiniteNumberArg(rawDeltaMs);
        const offsetMs = parseFiniteNumberArg(rawOffsetMs);

        if (deltaMs === undefined && offsetMs === undefined) {
            return;
        }

        dispatch({
            ...(deltaMs !== undefined ? { deltaMs } : {}),
            ...(offsetMs !== undefined ? { offsetMs } : {}),
            type: 'SetSubtitleOffsetRequested'
        });
    }

    /**
     * Validate and dispatch a preferences preview patch from either direct GeneralCommand or SendString tunneling.
     * @param rawPatch - Candidate JSON string or plain object preferences patch.
     */
    function dispatchPreviewPreferencesCommand(rawPatch: unknown): void {
        const patch = parsePreviewPreferencesPatch(rawPatch);

        if (patch !== null) {
            dispatch({
                patch,
                type: 'PreviewPreferencesRequested'
            });
        }
    }

    /**
     * Dispatch a Jellyfin WebSocket GeneralCommand remote-control action.
     * @param data - Incoming GeneralCommandData payload.
     */
    function handleWebSocketGeneralCommand(data: GeneralCommandData): void {
        const rawArgs: unknown = data.Arguments;
        const args = isRecord(rawArgs) ? rawArgs : undefined;

        switch (data.Name) {
            case 'SetAudioStreamIndex': {
                const index = parseIntegerArg(args?.['Index']);

                if (index !== undefined) {
                    const audioStream = getStreamByIndex(
                        getSessionMediaStreams(),
                        'Audio',
                        index
                    );
                    const inPlaceTrackId =
                        state.session.playMethod !== 'Transcode'
                            ? deps.castRuntime.findInPlaceAudioTrackId(
                                  index,
                                  audioStream?.Language
                              )
                            : undefined;

                    dispatch({
                        currentMediaTimeSec:
                            deps.castRuntime.getCurrentTimeSec(),
                        index,
                        ...(inPlaceTrackId !== undefined
                            ? { inPlaceTrackId }
                            : {}),
                        type: 'SetAudioStreamIndexRequested'
                    });
                }

                break;
            }
            case 'SetSubtitleStreamIndex': {
                const index = parseIntegerArg(args?.['Index']);

                if (index !== undefined) {
                    dispatch({
                        currentMediaTimeSec:
                            deps.castRuntime.getCurrentTimeSec(),
                        index,
                        type: 'SetSubtitleStreamIndexRequested'
                    });
                }

                break;
            }
            case 'SetRepeatMode': {
                const rawMode = args?.['RepeatMode'];
                const repeatMode: RepeatMode =
                    rawMode === 'RepeatAll' || rawMode === 'RepeatOne'
                        ? rawMode
                        : 'RepeatNone';

                dispatch({
                    currentMediaTimeSec: deps.castRuntime.getCurrentTimeSec(),
                    repeatMode,
                    type: 'SetRepeatModeRequested'
                });
                break;
            }
            case 'SetShuffleQueue':
                dispatch({ type: 'ShuffleQueueRequested' });
                break;
            case 'ReloadPreferences':
                dispatch({ type: 'ReloadPreferencesRequested' });
                break;
            case 'ToggleStats':
                dispatch({ type: 'ToggleStatsRequested' });
                break;
            case 'SetSleepTimer':
                dispatchSleepTimerCommand(args?.['mode'], args?.['minutes']);
                break;
            case 'SetSubtitleOffset':
                dispatchSubtitleOffsetCommand(
                    args?.['offsetMs'],
                    args?.['deltaMs']
                );
                break;
            case 'PreviewPreferences':
                dispatchPreviewPreferencesCommand(args?.['patch']);
                break;
            case 'SendString': {
                const rawString = args?.['String'];

                if (
                    typeof rawString !== 'string' ||
                    rawString.length === 0 ||
                    rawString.length > MAX_SEND_STRING_LENGTH
                ) {
                    break;
                }

                let parsed: unknown;

                try {
                    parsed = JSON.parse(rawString);
                } catch {
                    break;
                }

                if (!isRecord(parsed)) {
                    break;
                }

                const tinkerNorthCommand = parsed['tinkernorth'];

                if (typeof tinkerNorthCommand !== 'string') {
                    break;
                }

                switch (tinkerNorthCommand) {
                    case 'ReloadPreferences':
                        dispatch({ type: 'ReloadPreferencesRequested' });
                        break;
                    case 'PreviewPreferences':
                        dispatchPreviewPreferencesCommand(parsed['patch']);
                        break;
                    case 'SetSleepTimer':
                        dispatchSleepTimerCommand(
                            parsed['mode'],
                            parsed['minutes']
                        );
                        break;
                    case 'SetSubtitleOffset':
                        dispatchSubtitleOffsetCommand(
                            parsed['offsetMs'],
                            parsed['deltaMs']
                        );
                        break;
                    default:
                        break;
                }

                break;
            }
            default:
                break;
        }
    }

    /**
     * Execute a parsed SyncPlay command immediately against the receiver FSM.
     * @param data - Incoming SyncPlayCommandData payload.
     */
    function executeSyncPlayCommand(data: SyncPlayCommandData): void {
        const rawPositionTicks = readFiniteNumber(data.PositionTicks);
        const positionTicks =
            rawPositionTicks !== undefined
                ? Math.max(0, rawPositionTicks)
                : null;

        switch (data.Command) {
            case 'Pause':
                dispatch({ type: 'PauseRequested' });
                break;
            case 'Unpause':
                if (positionTicks !== null) {
                    dispatch({
                        currentMediaTimeSec:
                            deps.castRuntime.getCurrentTimeSec(),
                        positionTicks,
                        type: 'SeekRequested'
                    });
                }

                dispatch({ type: 'UnpauseRequested' });
                break;
            case 'Stop':
                dispatch({ fromNativeCaf: false, type: 'StopRequested' });
                break;
            case 'Seek':
                if (positionTicks !== null) {
                    dispatch({
                        currentMediaTimeSec:
                            deps.castRuntime.getCurrentTimeSec(),
                        positionTicks,
                        type: 'SeekRequested'
                    });
                }

                break;
            default:
                break;
        }
    }

    /**
     * Schedule or immediately execute a SyncPlay playback directive honoring its When timestamp.
     * @param data - Incoming SyncPlayCommandData payload.
     */
    function handleWebSocketSyncPlayCommand(data: SyncPlayCommandData): void {
        clearSyncPlayTimer();

        const rawWhen: unknown = data.When;
        const whenMs =
            typeof rawWhen === 'string' ? Date.parse(rawWhen) : Number.NaN;
        const currentNowMs = nowMs();
        const rawDelayMs = Number.isFinite(whenMs) ? whenMs - currentNowMs : 0;

        if (rawDelayMs > 0) {
            const delayMs = Math.min(MAX_SYNC_PLAY_DELAY_MS, rawDelayMs);

            if (delayMs > SYNC_PLAY_PENDING_THRESHOLD_MS) {
                const pendingAction = resolveSyncPlayPendingAction(
                    data.Command
                );

                if (pendingAction !== null) {
                    dispatch({
                        action: pendingAction,
                        type: 'SyncPlayCommandPending',
                        untilMs: currentNowMs + delayMs
                    });
                }
            }

            syncPlayTimer = setTimeout(() => {
                syncPlayTimer = null;
                executeSyncPlayCommand(data);
            }, delayMs);

            return;
        }

        executeSyncPlayCommand(data);
    }

    /**
     * Track SyncPlay group membership and state updates broadcast over the Jellyfin WebSocket.
     * @param data - Incoming SyncPlayGroupUpdateData payload.
     */
    function handleWebSocketSyncPlayGroupUpdate(
        data: SyncPlayGroupUpdateData
    ): void {
        if (data.Type === 'GroupLeft' || data.Type === 'NotInGroup') {
            dispatch({
                groupId: null,
                type: 'SyncPlayStateChanged'
            });

            return;
        }

        const rawGroupId: unknown = data.GroupId;
        const incomingGroupId =
            typeof rawGroupId === 'string' && rawGroupId.length > 0
                ? rawGroupId
                : null;
        const payload = isRecord(data.Data) ? data.Data : undefined;
        const groupName = readNonEmptyString(payload?.['GroupName']);
        const groupState = parseSyncPlayGroupStatus(payload?.['State']);
        const participants = parseSyncPlayParticipants(
            payload?.['Participants']
        );
        const targetGroupId =
            data.Type === 'GroupJoined'
                ? incomingGroupId
                : data.Type === 'StateUpdate'
                  ? (incomingGroupId ?? state.syncPlayGroupId)
                  : null;

        if (targetGroupId === null) {
            return;
        }

        dispatch({
            groupId: targetGroupId,
            ...(groupName !== undefined ? { groupName } : {}),
            ...(groupState !== undefined ? { groupState } : {}),
            ...(participants !== undefined ? { participants } : {}),
            type: 'SyncPlayStateChanged'
        });
    }

    const jellyfinWs = createJellyfinWebSocket({
        createWebSocket: deps.createWebSocket,
        handlers: {
            onGeneralCommand: handleWebSocketGeneralCommand,
            onPlay: handleWebSocketPlay,
            onPlaystate: handleWebSocketPlaystate,
            onStatusChange: (status, attempt): void => {
                dispatch({
                    attempt,
                    status,
                    type: 'WebSocketStatusChanged'
                });
            },
            onSyncPlayCommand: handleWebSocketSyncPlayCommand,
            onSyncPlayGroupUpdate: handleWebSocketSyncPlayGroupUpdate
        }
    });

    /**
     * Cancel and replace the active media-load AbortController.
     * @returns Fresh AbortSignal for the new load generation.
     */
    function resetLoadAbort(): AbortSignal {
        activeLoadAbort?.abort();
        activeLoadAbort = new AbortController();

        return activeLoadAbort.signal;
    }

    /**
     * Clear any armed buffering stall watchdog timeout.
     */
    function clearStallWatchdog(): void {
        if (stallWatchdogTimer !== null) {
            clearTimeout(stallWatchdogTimer);
            stallWatchdogTimer = null;
        }
    }

    /**
     * Arm a one-shot stall watchdog timeout when none is currently pending.
     */
    function armStallWatchdog(): void {
        if (stallWatchdogTimer !== null) {
            return;
        }

        stallWatchdogTimer = setTimeout(() => {
            stallWatchdogTimer = null;
            dispatch({
                currentMediaTimeSec: deps.castRuntime.getCurrentTimeSec(),
                type: 'PlaybackStalled'
            });
        }, STALL_WATCHDOG_MS);
    }

    /**
     * Stop the periodic paused-session progress heartbeat timer.
     */
    function stopPausedProgressTimer(): void {
        if (pausedProgressTimer !== null) {
            clearInterval(pausedProgressTimer);
            pausedProgressTimer = null;
        }
    }

    /**
     * Start a 60-second paused progress heartbeat so Jellyfin SessionManager keeps paused sessions active past its 5-minute sweep.
     */
    function startPausedProgressTimer(): void {
        if (pausedProgressTimer !== null) {
            return;
        }

        pausedProgressTimer = setInterval(() => {
            withApiClient((client) => {
                const params = buildReportingParams(
                    state.session,
                    state.currentMediaTimeSec,
                    true,
                    state.volume,
                    state.repeatMode
                );

                lastTranscoderCheckInMs = nowMs();
                void ignoreErrors(client.reportPlaybackProgress(params));
            });
        }, PAUSED_PROGRESS_HEARTBEAT_MS);
    }

    /**
     * Stop the transcoder keepalive ping interval timer.
     */
    function stopTranscoderPingTimer(): void {
        if (transcoderPingTimer !== null) {
            clearInterval(transcoderPingTimer);
            transcoderPingTimer = null;
        }
    }

    /**
     * Ensure an authenticated JellyfinClient matching state.auth is active.
     * Enforces strict origin and base-path matching for Cast auth header injection.
     * @returns Active JellyfinClient or null when unauthenticated.
     */
    function ensureApiClient(): JellyfinClient | null {
        if (!state.auth) {
            return null;
        }

        if (apiClient?.auth === state.auth) {
            return apiClient;
        }

        const currentAuth = state.auth;
        const header = buildAuthorizationHeader(currentAuth);

        apiClient = createJellyfinClient(currentAuth, deps.fetchFn, nowMs);
        deps.castRuntime.setAuthHeaderProvider({
            getAuthorizationHeader: (requestUrl: string): string | null =>
                isSameServerOrigin(currentAuth.serverAddress, requestUrl)
                    ? header
                    : null
        });

        return apiClient;
    }

    /**
     * Start periodic transcoder keepalive pings for active/paused transcodes.
     * @param playSessionId - Active Jellyfin PlaySessionId.
     */
    function startTranscoderPing(playSessionId: string): void {
        stopTranscoderPingTimer();
        lastTranscoderCheckInMs = nowMs();

        transcoderPingTimer = setInterval(() => {
            const client = ensureApiClient();

            if (
                !client ||
                nowMs() - lastTranscoderCheckInMs < TRANSCODER_PING_MIN_GAP_MS
            ) {
                return;
            }

            lastTranscoderCheckInMs = nowMs();
            void ignoreErrors(client.pingPlaybackSession(playSessionId));
        }, TRANSCODER_PING_MIN_GAP_MS);
    }

    /**
     * Invoke a callback with the active JellyfinClient when authenticated.
     * @param run - Side-effect callback requiring an authenticated client.
     */
    function withApiClient(run: (client: JellyfinClient) => void): void {
        const client = ensureApiClient();

        if (client) {
            run(client);
        }
    }

    /**
     * Execute a single side effect produced by the pure FSM reducer.
     * @param effect - ReceiverEffect to execute.
     */
    function executeEffect(effect: ReceiverEffect): void {
        switch (effect.type) {
            case 'ApplyBufferProfile':
                deps.castRuntime.setBufferProfile?.(effect.profile);
                break;
            case 'CancelSleepTimer':
                clearSleepTimer();
                break;
            case 'FetchBrowseItems':
                void overlayResolver.fetchBrowseItems(effect.feedSource);
                break;
            case 'FetchPreferences':
                void mediaEnricher.fetchPreferences();
                break;
            case 'FetchTrickplayTile':
                void mediaEnricher.fetchTrickplayTile(effect.url);
                break;
            case 'FetchMediaSegments':
                void mediaEnricher.fetchMediaSegments(effect.itemId);
                break;
            case 'FetchLyrics':
                void mediaEnricher.fetchLyrics(effect.itemId);
                break;
            case 'PrefetchNextItem':
                void mediaEnricher.prefetchNextItem(effect.item);
                break;
            case 'PrefetchPhoto':
                prefetchPhotoUrl(
                    effect.url,
                    state.phase === 'loading' ? state.session.itemId : null
                );
                break;
            case 'ScheduleOverlayTimer':
                scheduleOverlayTimer(effect.timerId, effect.delayMs);
                break;
            case 'CancelOverlayTimer':
                cancelOverlayTimer(effect.timerId);
                break;
            case 'ScheduleSleepTimer':
                scheduleSleepTimer(effect.delayMs);
                break;
            case 'SetApplicationState':
                updateCastApplicationState(effect.statusText);
                break;
            case 'LoadClientSubtitle':
                if (state.phase === 'playing') {
                    subtitleRenderer.startAnimationLoop?.(getSubtitleTimeSec);
                }

                void mediaEnricher.loadClientSubtitle(
                    effect.format,
                    effect.url,
                    resolveActiveVttStyle(state)
                );
                break;
            case 'ClearClientSubtitle':
                mediaEnricher.clearClientSubtitle();
                break;
            case 'LoadFontAttachments':
                void mediaEnricher.loadFontAttachments(
                    effect.itemId,
                    effect.mediaSourceId,
                    effect.attachments
                );
                break;
            case 'ClearFontAttachments':
                mediaEnricher.clearFontAttachments();
                break;
            case 'ClearTrickplayCache':
                mediaEnricher.clearTrickplayCache();
                break;
            case 'ConnectWebSocket':
                jellyfinWs.connect(effect.auth);
                break;
            case 'DisconnectWebSocket':
                clearSyncPlayTimer();
                jellyfinWs.disconnect();
                break;
            case 'SetAutoResumeDuration':
                deps.castRuntime.setAutoResumeDuration(effect.seconds);
                break;
            case 'SetPlayerPlaybackRate':
                deps.castRuntime.setPlaybackRate(effect.playbackRate);
                break;
            case 'ApplyAudioTrack':
                deps.castRuntime.applyAudioTrack(
                    effect.trackId,
                    effect.language
                );
                break;
            case 'SyncCastQueue': {
                const serverAddress = state.auth?.serverAddress ?? '';
                const syncItems: readonly CastQueueSyncItem[] =
                    effect.items.map((item, index) =>
                        Object.freeze({
                            contentId: item.Id ?? `queue-${index + 1}`,
                            contentType:
                                item.MediaType?.toLowerCase() === 'audio'
                                    ? 'audio/mp4'
                                    : 'video/mp4',
                            itemId: index + 1,
                            metadata: buildMediaMetadataSpec(
                                item,
                                serverAddress
                            )
                        })
                    );

                deps.castRuntime.syncQueue(syncItems, effect.currentIndex);
                break;
            }
            case 'ReportCapabilities': {
                withApiClient((client) => {
                    if (state.bootStage !== 'ready') {
                        dispatch({
                            stage: 'contacting_jellyfin',
                            type: 'BootStageChanged'
                        });
                    }

                    void (async (): Promise<void> => {
                        try {
                            const bitrate = await bitrateResolver.resolve({
                                allowRefresh: state.session.itemId === null,
                                client,
                                maxBitrateOverride:
                                    getEffectiveMaxBitrateOverride()
                            });

                            if (disposed) {
                                return;
                            }

                            const deviceProfile = buildDeviceProfile(
                                capabilities,
                                bitrate,
                                getEffectiveCapabilityOverrides()
                            );

                            await client.postFullCapabilities({
                                DeviceProfile: deviceProfile,
                                PlayableMediaTypes: ['Audio', 'Photo', 'Video'],
                                SupportedCommands: [
                                    'SendString',
                                    'ToggleStats',
                                    'SetAudioStreamIndex',
                                    'SetSubtitleStreamIndex',
                                    'SetRepeatMode',
                                    'SetShuffleQueue'
                                ],
                                SupportsMediaControl: true,
                                SupportsPersistentIdentifier: false
                            });
                        } catch {
                            return;
                        } finally {
                            if (!disposed && state.bootStage !== 'ready') {
                                dispatch({
                                    stage: 'ready',
                                    type: 'BootStageChanged'
                                });
                            }
                        }
                    })();
                });
                break;
            }
            case 'ResolvePlayItems': {
                withApiClient((client) => {
                    const playNow = effect.mode === 'PlayNow';
                    const signal = playNow ? resetLoadAbort() : undefined;

                    void (async (): Promise<void> => {
                        try {
                            const { cinemaIntroCount, items } =
                                await resolveRequestedItemsWithMeta(
                                    client,
                                    effect.options.items,
                                    playNow,
                                    signal,
                                    state.preferences.enableCinemaIntros
                                );

                            if (signal?.aborted || disposed) {
                                return;
                            }

                            if (playNow) {
                                dispatch({
                                    cinemaIntroCount,
                                    generation: effect.generation,
                                    items,
                                    options: effect.options,
                                    type: 'PlayItemsResolved'
                                });
                            } else if (effect.mode === 'PlayNext') {
                                dispatch({
                                    items,
                                    type: 'QueueItemsInsertedNext'
                                });
                            } else {
                                dispatch({
                                    items,
                                    type: 'QueueItemsAppended'
                                });
                            }
                        } catch (error) {
                            if (isAbortError(error) || disposed) {
                                return;
                            }

                            if (playNow) {
                                dispatch({
                                    ...classifyFetchFailure(
                                        error,
                                        'ItemResolutionFailed',
                                        false
                                    ),
                                    generation: effect.generation,
                                    type: 'PlaybackResolutionFailed'
                                });
                            }
                        }
                    })();
                });
                break;
            }
            case 'ResolveShuffle': {
                withApiClient((client) => {
                    const signal = resetLoadAbort();

                    void (async (): Promise<void> => {
                        try {
                            const seedItem =
                                !effect.item.Type && effect.item.Id
                                    ? await client.getItem(
                                          effect.item.Id,
                                          signal
                                      )
                                    : effect.item;
                            const items = await resolveShuffleItems(
                                client,
                                seedItem,
                                signal
                            );

                            if (signal.aborted || disposed) {
                                return;
                            }

                            dispatch({
                                generation: effect.generation,
                                items,
                                options: effect.options,
                                type: 'PlayItemsResolved'
                            });
                        } catch (error) {
                            if (!isAbortError(error) && !disposed) {
                                dispatch({
                                    ...classifyFetchFailure(
                                        error,
                                        'ShuffleFailed',
                                        false
                                    ),
                                    generation: effect.generation,
                                    type: 'PlaybackResolutionFailed'
                                });
                            }
                        }
                    })();
                });
                break;
            }
            case 'ResolveInstantMix': {
                withApiClient((client) => {
                    const signal = resetLoadAbort();

                    void (async (): Promise<void> => {
                        try {
                            const seedItem =
                                !effect.item.Type && effect.item.Id
                                    ? await client.getItem(
                                          effect.item.Id,
                                          signal
                                      )
                                    : effect.item;
                            const result = await client.getInstantMix(
                                seedItem,
                                signal
                            );

                            if (signal.aborted || disposed) {
                                return;
                            }

                            dispatch({
                                generation: effect.generation,
                                items: result.Items ?? [],
                                options: effect.options,
                                type: 'PlayItemsResolved'
                            });
                        } catch (error) {
                            if (!isAbortError(error) && !disposed) {
                                dispatch({
                                    ...classifyFetchFailure(
                                        error,
                                        'InstantMixFailed',
                                        false
                                    ),
                                    generation: effect.generation,
                                    type: 'PlaybackResolutionFailed'
                                });
                            }
                        }
                    })();
                });
                break;
            }
            case 'ResolvePlayback': {
                if (!state.session.isChangingStream) {
                    mediaEnricher.cancelPlaybackEnrichments();
                }

                withApiClient((client) => {
                    const signal = resetLoadAbort();

                    void (async (): Promise<void> => {
                        try {
                            await mediaEnricher.waitForPreferences(signal);
                        } catch {
                            return;
                        }

                        const resolvedEvent = await resolvePlaybackForItem({
                            allowBitrateRefresh: state.session.itemId === null,
                            bitrateResolver,
                            capabilities,
                            capabilityOverrides:
                                getEffectiveCapabilityOverrides(),
                            client,
                            generation: effect.generation,
                            getCurrentTimeSec: (): number =>
                                deps.castRuntime.getCurrentTimeSec(),
                            isCurrentGeneration: (): boolean =>
                                !disposed &&
                                state.loadGeneration === effect.generation,
                            item: effect.item,
                            maxBitrateOverride:
                                getEffectiveMaxBitrateOverride(),
                            options: effect.options,
                            playbackRate: state.playbackRate,
                            signal,
                            skipItemLookup: effect.skipItemLookup
                        });

                        if (resolvedEvent && !disposed) {
                            dispatch(resolvedEvent);
                        }
                    })();
                });
                break;
            }
            case 'ResolveDetails': {
                void overlayResolver.resolveDetails(effect.itemId);
                break;
            }
            case 'LoadMediaOnPlayer': {
                const prewarmStartSec = effect.loadSpec.currentTime;

                prewarmingLoadGeneration = null;

                void (async (): Promise<void> => {
                    if (
                        prewarmStartSec !== undefined &&
                        shouldPrewarmHlsResume(effect.loadSpec)
                    ) {
                        const client = ensureApiClient();

                        if (client) {
                            const loadSignal = resetLoadAbort();

                            prewarmingLoadGeneration = effect.generation;

                            try {
                                deps.castRuntime.stop();
                                await client.prewarmHlsResume(
                                    effect.loadSpec.contentId,
                                    prewarmStartSec,
                                    loadSignal
                                );
                            } finally {
                                if (
                                    prewarmingLoadGeneration ===
                                    effect.generation
                                ) {
                                    prewarmingLoadGeneration = null;
                                }
                            }

                            if (
                                disposed ||
                                loadSignal.aborted ||
                                state.loadGeneration !== effect.generation
                            ) {
                                return;
                            }
                        }
                    }

                    try {
                        await deps.castRuntime.loadMedia(effect.loadSpec);
                    } catch {
                        if (
                            !disposed &&
                            state.loadGeneration === effect.generation
                        ) {
                            dispatch({
                                currentMediaTimeSec: 0,
                                detailedErrorCode: 'LOAD_FAILED',
                                recoverable: false,
                                type: 'PlayerError'
                            });
                        }
                    }
                })();
                break;
            }
            case 'PlayerPlay':
                deps.castRuntime.play();
                break;
            case 'PlayerPause':
                deps.castRuntime.pause();
                break;
            case 'PlayerStop':
                activeLoadAbort?.abort();
                activeLoadAbort = null;
                mediaEnricher.cancelPlaybackEnrichments();
                deps.castRuntime.stop();
                prewarmingLoadGeneration = null;
                break;
            case 'PlayerSeek':
                deps.castRuntime.seek(effect.positionSec);
                break;
            case 'ApplyTextTrack': {
                const targetStream =
                    effect.trackIndex != null
                        ? getStreamByIndex(
                              getSessionMediaStreams(),
                              'Subtitle',
                              effect.trackIndex
                          )
                        : undefined;

                deps.castRuntime.applyTextTrack(
                    effect.trackIndex,
                    resolveTextTrackStyle(
                        resolveEffectiveSubtitleAppearance(
                            effect.appearance,
                            state.preferences
                        )
                    ),
                    targetStream?.Language
                );
                break;
            }
            case 'ReportStart':
                deps.castRuntime.sendCustomMessage(
                    LEGACY_CONNECTSDK_NAMESPACE,
                    { data: effect.senderData, type: 'playbackstart' }
                );
                lastTranscoderCheckInMs = nowMs();
                withApiClient((client) => {
                    void ignoreErrors(
                        client.reportPlaybackStart(effect.params)
                    );
                });
                break;
            case 'ReportProgress':
                deps.castRuntime.sendCustomMessage(
                    LEGACY_CONNECTSDK_NAMESPACE,
                    { data: effect.senderData, type: effect.broadcastType }
                );

                if (effect.reportToServer) {
                    withApiClient((client) => {
                        lastTranscoderCheckInMs = nowMs();
                        void ignoreErrors(
                            client.reportPlaybackProgress(effect.params)
                        );
                    });
                }

                break;
            case 'ReportStopped':
                deps.castRuntime.sendCustomMessage(
                    LEGACY_CONNECTSDK_NAMESPACE,
                    { data: effect.senderData, type: 'playbackstop' }
                );
                withApiClient((client) => {
                    void ignoreErrors(
                        client.reportPlaybackStopped(
                            effect.params,
                            undefined,
                            effect.keepalive
                        )
                    );
                });
                break;
            case 'StopActiveEncodings':
                withApiClient((client) => {
                    void ignoreErrors(
                        client.stopActiveEncodings(
                            effect.playSessionId,
                            undefined,
                            effect.keepalive
                        )
                    );
                });
                break;
            case 'CloseLiveStream':
                withApiClient((client) => {
                    void ignoreErrors(
                        client.closeLiveStream(
                            effect.liveStreamId,
                            undefined,
                            effect.keepalive
                        )
                    );
                });
                break;
            case 'BroadcastBus':
                deps.castRuntime.sendCustomMessage(
                    effect.message.type === 'preferenceschange'
                        ? TINKERNORTH_CUSTOM_NAMESPACE
                        : LEGACY_CONNECTSDK_NAMESPACE,
                    effect.message
                );
                break;
            case 'StartBackdropRotation':
                overlayResolver.startWaitingBackdropRotation();
                break;
            case 'StopBackdropRotation':
                overlayResolver.stopBackdropRotation();
                break;
            case 'StartTranscoderPing':
                startTranscoderPing(effect.playSessionId);
                break;
            case 'StopTranscoderPing':
                stopTranscoderPingTimer();
                break;
        }
    }

    /**
     * Dispatch an event through the pure FSM reducer, sync timers, project UI, and run effects.
     * @param event - ReceiverEvent to apply.
     */
    function dispatch(event: ReceiverEvent): void {
        if (disposed) {
            return;
        }

        const prevState = state;
        const currentNowMs = nowMs();
        const result = reduce(state, event, currentNowMs);

        state = result.state;

        if (event.type === 'StopRequested') {
            clearSyncPlayTimer();
            cancelPhotoPrefetch();
        } else if (event.type === 'PlayRequested') {
            cancelPhotoPrefetch();
        }

        if (state.phase !== 'buffering') {
            clearStallWatchdog();
        } else if (
            event.type === 'PlayerTimeUpdate' &&
            event.currentMediaTimeSec > prevState.currentMediaTimeSec
        ) {
            clearStallWatchdog();
        } else if (
            event.type === 'PlayerBuffering' ||
            event.type === 'PlaybackStalled'
        ) {
            armStallWatchdog();
        }

        const shouldSampleTelemetry =
            (event.type === 'PlayerTimeUpdate' && state.statsVisible) ||
            (state.session.itemId !== null &&
                ((event.type === 'ToggleStatsRequested' &&
                    state.statsVisible) ||
                    event.type === 'PlayerPlaying' ||
                    event.type === 'PlayerPaused'));

        if (shouldSampleTelemetry) {
            const telemetry = deps.castRuntime.getPlaybackTelemetry();

            if (!areTelemetryEqual(state.telemetry, telemetry)) {
                state = reduce(
                    state,
                    {
                        telemetry,
                        type: 'TelemetryUpdated'
                    },
                    currentNowMs
                ).state;
            }
        }

        const nextState = state;

        if (nextState.breadcrumbs !== prevState.breadcrumbs) {
            writePersistedBreadcrumbs(nextState.breadcrumbs);
        }

        const viewModel = deriveViewModel(nextState, currentNowMs);

        deps.renderer.render(viewModel);
        updateCastApplicationState(viewModel.castAppStatusText);

        if (viewModel.errorCountdownSec !== null) {
            startErrorCountdownTimer();
        } else {
            clearErrorCountdownTimer();
        }

        const prevVerticalPosition =
            prevState.subtitleAppearance?.verticalPosition ?? null;
        const nextVerticalPosition =
            nextState.subtitleAppearance?.verticalPosition ?? null;

        if (prevVerticalPosition !== nextVerticalPosition) {
            subtitleRenderer.setVerticalPosition?.(nextVerticalPosition);
        }

        const nextVttStyle = resolveActiveVttStyle(nextState);
        const nextVttStyleSignature = serializeVttStyleSignature(nextVttStyle);

        if (nextVttStyleSignature !== lastVttStyleSignature) {
            lastVttStyleSignature = nextVttStyleSignature;
            subtitleRenderer.setVttStyle?.(nextVttStyle);

            const activeSubIdx = nextState.session.subtitleStreamIndex;
            const serverAddress = nextState.auth?.serverAddress ?? '';

            if (activeSubIdx !== null && activeSubIdx >= 0) {
                const activeSubStream = getStreamByIndex(
                    getSessionMediaStreams(),
                    'Subtitle',
                    activeSubIdx
                );
                const effectiveOverrides = getEffectiveCapabilityOverrides();
                const isClientRendered =
                    resolveClientSubtitleSpec(activeSubStream, serverAddress, {
                        allowAss: !effectiveOverrides.disableAssSubtitles,
                        allowPgs: !effectiveOverrides.disablePgsSubtitles,
                        allowVtt: !effectiveOverrides.disableClientSubtitles
                    }) !== null;

                if (
                    !isClientRendered &&
                    activeSubStream?.DeliveryMethod !== 'Encode'
                ) {
                    const effectiveAppearance =
                        resolveEffectiveSubtitleAppearance(
                            nextState.subtitleAppearance,
                            nextState.preferences
                        );

                    deps.castRuntime.applyTextTrack(
                        activeSubIdx,
                        resolveTextTrackStyle(effectiveAppearance),
                        activeSubStream?.Language
                    );
                }
            }
        }

        const prevVideoAspectRatio = resolveSessionVideoAspectRatio(prevState);
        const nextVideoAspectRatio = resolveSessionVideoAspectRatio(nextState);

        if (prevVideoAspectRatio !== nextVideoAspectRatio) {
            subtitleRenderer.setVideoAspectRatio?.(nextVideoAspectRatio);
        }

        if (prevState.phase !== 'playing' && nextState.phase === 'playing') {
            subtitleRenderer.startAnimationLoop?.(getSubtitleTimeSec);
        } else if (
            prevState.phase === 'playing' &&
            nextState.phase !== 'playing'
        ) {
            subtitleRenderer.stopAnimationLoop?.();
        }

        if (
            nextState.phase === 'paused' &&
            nextState.session.itemId !== null &&
            !nextState.session.isChangingStream
        ) {
            startPausedProgressTimer();
        } else {
            stopPausedProgressTimer();
        }

        if (
            prevState.session.itemId !== null &&
            prevState.session.itemId !== nextState.session.itemId
        ) {
            mediaEnricher.cancelPlaybackEnrichments();
        }

        for (const effect of result.effects) {
            executeEffect(effect);
        }

        if (
            event.type === 'PlayerTimeUpdate' ||
            nextState.subtitleOffsetMs !== prevState.subtitleOffsetMs
        ) {
            subtitleRenderer.renderAtTime(getSubtitleTimeSec());
        }

        if (prevState.phase !== 'idle' && nextState.phase === 'idle') {
            activeLoadAbort?.abort();
            activeLoadAbort = null;
            mediaEnricher.cancelPlaybackEnrichments();
            overlayResolver.refreshClock();
        }

        if (
            (prevState.phase !== 'paused' && nextState.phase === 'paused') ||
            (event.type === 'PlayerPlaying' &&
                isAudioOrAudiobook(nextState.session.item)) ||
            (!isAudioOrAudiobook(prevState.session.item) &&
                isAudioOrAudiobook(nextState.session.item)) ||
            prevState.locale !== nextState.locale
        ) {
            overlayResolver.refreshClock();
        }

        if (
            event.type === 'PreferencesLoaded' ||
            event.type === 'UpdatePreferencesRequested' ||
            event.type === 'PreviewPreferencesRequested'
        ) {
            if (
                prevState.preferences.ambientClock24h !==
                nextState.preferences.ambientClock24h
            ) {
                overlayResolver.refreshClock();
            }

            const fanartToggled =
                prevState.preferences.showAmbientFanart !==
                nextState.preferences.showAmbientFanart;
            const ambientFeedChanged =
                prevState.preferences.ambientFeedSource !==
                nextState.preferences.ambientFeedSource;
            const ambientRotationChanged =
                prevState.preferences.ambientRotationSec !==
                nextState.preferences.ambientRotationSec;

            if (fanartToggled || ambientFeedChanged || ambientRotationChanged) {
                if (nextState.preferences.showAmbientFanart) {
                    if (
                        nextState.phase === 'idle' &&
                        nextState.overlayIntent === 'waiting'
                    ) {
                        overlayResolver.startWaitingBackdropRotation();
                    }
                } else {
                    overlayResolver.stopBackdropRotation();
                }
            }
        }
    }

    /**
     * Bind all Cast listeners, interceptors, and message adapters, start ambient clock, then start CAF.
     */
    function start(): void {
        if (disposed || unbindCast !== null) {
            return;
        }

        const initialUiCaps = deps.castRuntime.getDeviceUiCapabilities?.();

        if (initialUiCaps) {
            applyDeviceUiCapabilities(initialUiCaps);
        }

        renderCurrent();
        overlayResolver.startClock();
        unbindCast = bindCastRuntime({
            castRuntime: deps.castRuntime,
            clientVersion: deps.clientVersion,
            dispatch,
            getState: (): ReceiverState => state,
            isPlayerEventSuppressed: (): boolean =>
                prewarmingLoadGeneration !== null,
            nowMs,
            onDeviceUiCapabilities: applyDeviceUiCapabilities,
            onReady: (): void => {
                refreshCapabilities();
                overlayResolver.startClock();
                renderCurrent();
            },
            onShutdown: (): void => {
                shutdownDispatched = true;
                disposeInternal(true);
            }
        });
        deps.castRuntime.start();
    }

    /**
     * Dispatch ShutdownRequested once so active transcodes flush with keepalive, then dispose while preserving the shutdown curtain.
     */
    function shutdown(): void {
        if (disposed || shutdownDispatched) {
            return;
        }

        shutdownDispatched = true;
        dispatch({
            currentMediaTimeSec: deps.castRuntime.getCurrentTimeSec(),
            type: 'ShutdownRequested'
        });
        disposeInternal(true);
    }

    /**
     * Tear down every listener, interceptor, timer, WebSocket, subtitle renderer, and AbortController cleanly and idempotently.
     * @param preserveShutdownCurtain - True during shutdown to preserve the body.is-shutting-down fade-to-black curtain.
     */
    function disposeInternal(preserveShutdownCurtain: boolean): void {
        if (disposed) {
            return;
        }

        disposed = true;
        prewarmingLoadGeneration = null;
        activeLoadAbort?.abort();
        activeLoadAbort = null;
        cancelPhotoPrefetch();
        clearAllOverlayTimers();
        clearErrorCountdownTimer();
        clearSleepTimer();
        clearStallWatchdog();
        clearSyncPlayTimer();
        jellyfinWs.dispose();
        subtitleRenderer.stopAnimationLoop?.();
        subtitleRenderer.setVideoAspectRatio?.(null);
        mediaEnricher.dispose();
        overlayResolver.stopAll();
        stopPausedProgressTimer();
        stopTranscoderPingTimer();
        deps.castRuntime.setAuthHeaderProvider(null);

        if (unbindCast !== null) {
            unbindCast();
            unbindCast = null;
        }

        deps.renderer.dispose(preserveShutdownCurtain);
    }

    /**
     * Tear down every listener, interceptor, timer, WebSocket, subtitle renderer, and AbortController cleanly and idempotently.
     */
    function dispose(): void {
        disposeInternal(false);
    }

    return Object.freeze({
        dispatch,
        dispose,
        getState: (): ReceiverState => state,
        shutdown,
        start
    });
}
