import {
    probeDeviceCapabilities,
    type DeviceCapabilitiesSnapshot
} from '../cast/capabilityProbe';
import type { CastDeviceUiCapabilities, CastRuntimePort } from '../cast/types';
import type { BreadcrumbStorage } from '../domain/breadcrumbs';
import { getStreamByIndex, ticksToSeconds } from '../domain/mediaSource';
import {
    resolveBitrateCap,
    resolvePlaybackOverrides
} from '../domain/playbackPlan';
import type { AmbientFeedSource } from '../domain/preferences';
import type { CapabilityOverrides } from '../domain/recovery';
import { reduceReceiver } from '../domain/reducer';
import { buildResumeTeardownEffects } from '../domain/reducer/sessionCommands';
import { computePositionTicks } from '../domain/reporting';
import { areAuthContextsEqual } from '../domain/serverUrl';
import {
    createInitialState,
    type ReceiverEvent,
    type ReceiverState
} from '../domain/state';
import {
    resolveEffectiveSubtitleAppearance,
    resolveTextTrackStyle
} from '../domain/subtitles';
import { deriveViewModel } from '../domain/viewModel';
import {
    buildAuthorizationHeader,
    createJellyfinClient,
    isSameServerOrigin,
    type FetchFn,
    type JellyfinClient
} from '../jellyfin/client';
import type { MediaStream } from '../jellyfin/types';
import {
    createJellyfinWebSocket,
    type JellyfinWebSocketClient,
    type WebSocketFactory
} from '../jellyfin/websocket';
import {
    createCanvasSubtitleRenderer,
    type CanvasSubtitleRenderer
} from '../subtitles/canvasSubtitleRenderer';
import type { DomRenderer } from '../ui/renderer';
import {
    loadPersistedBreadcrumbs,
    resolveBreadcrumbStorage,
    savePersistedBreadcrumbs,
    type BreadcrumbStoragePair
} from './breadcrumbStorage';
import { bindCastRuntime } from './castBindings';
import { ReceiverEffectExecutor } from './effectExecutor';
import { createMediaEnricher, type MediaEnricher } from './mediaEnricher';
import { createOverlayResolver, type OverlayResolver } from './overlayResolver';
import {
    createBitrateResolver,
    type BitrateResolveParams,
    type BitrateResolver
} from './playbackResolver';
import {
    areTelemetryEqual,
    isAudioOrAudiobook,
    resolveActiveVttStyle,
    resolveSessionVideoAspectRatio,
    serializeVttStyleSignature,
    shouldSampleTelemetryForEvent
} from './receiverHelpers';
import {
    INITIAL_TRANSCODE_STALL_WATCHDOG_MS,
    ReceiverTimerManager,
    STALL_WATCHDOG_MS
} from './receiverTimers';
import { WsCommandRouter } from './wsCommandRouter';

export { INITIAL_TRANSCODE_STALL_WATCHDOG_MS, STALL_WATCHDOG_MS };

export interface ReceiverDependencies {
    readonly breadcrumbStorage?: BreadcrumbStorage | null;
    readonly cancelAnimationFrame?: (id: number) => void;
    readonly castRuntime: CastRuntimePort;
    readonly clientVersion: string;
    readonly createWebSocket?: WebSocketFactory;
    readonly fallbackBreadcrumbStorage?: BreadcrumbStorage | null;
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

/**
 * Cast receiver coordinator orchestrating the pure FSM reducer, FIFO event dispatch queue,
 * Jellyfin HTTP/WebSocket clients, timers, subtitle renderer, overlays, and DOM projection.
 */
export class ReceiverController {
    private apiClient: JellyfinClient | null = null;
    private readonly bitrateResolver: BitrateResolver;
    private readonly breadcrumbStorage: BreadcrumbStoragePair;
    private capabilities: DeviceCapabilitiesSnapshot;
    private readonly deps: ReceiverDependencies;
    private disposed = false;
    private readonly effectExecutor: ReceiverEffectExecutor;
    private readonly eventQueue: ReceiverEvent[] = [];
    private isDispatching = false;
    private readonly jellyfinWs: JellyfinWebSocketClient;
    private lastCastAppStatusText: string | null = null;
    private lastVttStyleSignature: string;
    private readonly mediaEnricher: MediaEnricher;
    private readonly nowMs: () => number;
    private readonly overlayResolver: OverlayResolver;
    private readonly reduce: typeof reduceReceiver;
    private shutdownDispatched = false;
    private state: ReceiverState;
    private readonly subtitleRenderer: CanvasSubtitleRenderer;
    private readonly timers: ReceiverTimerManager;
    private unbindCast: (() => void) | null = null;
    private readonly wsRouter: WsCommandRouter;

    /**
     * Construct a ReceiverController wired to all injected ports and subsystems.
     * @param deps - Injected Cast runtime, DOM renderer, optional subtitle renderer, storage, clock, and fetch.
     */
    public constructor(deps: ReceiverDependencies) {
        this.deps = deps;
        this.nowMs = deps.nowMs ?? ((): number => Date.now());
        this.reduce = deps.reduce ?? reduceReceiver;
        this.breadcrumbStorage = resolveBreadcrumbStorage({
            ...(deps.fallbackBreadcrumbStorage !== undefined
                ? { fallback: deps.fallbackBreadcrumbStorage }
                : {}),
            ...(deps.breadcrumbStorage !== undefined
                ? { primary: deps.breadcrumbStorage }
                : {})
        });
        this.capabilities = probeDeviceCapabilities(
            deps.castRuntime.canDisplayType,
            deps.castRuntime.getRawDeviceCapabilities()
        );
        this.state = Object.freeze({
            ...createInitialState('starting'),
            breadcrumbs: loadPersistedBreadcrumbs(this.breadcrumbStorage)
        });
        this.lastVttStyleSignature = serializeVttStyleSignature(
            resolveActiveVttStyle(this.state)
        );
        this.subtitleRenderer = this.createSubtitleRenderer(deps);
        this.bitrateResolver = this.createHintingBitrateResolver();
        this.timers = new ReceiverTimerManager({
            dispatch: this.dispatch,
            getClient: this.ensureApiClient,
            getCurrentTimeSec: (): number =>
                this.deps.castRuntime.getCurrentTimeSec(),
            getState: this.getState,
            nowMs: this.nowMs,
            renderCurrent: this.renderCurrent
        });
        this.overlayResolver = this.createOverlayResolverInstance(deps);
        this.mediaEnricher = this.createMediaEnricherInstance(deps);
        this.wsRouter = new WsCommandRouter({
            castRuntime: deps.castRuntime,
            dispatch: this.dispatch,
            getState: this.getState,
            nowMs: this.nowMs
        });
        this.jellyfinWs = createJellyfinWebSocket({
            ...(deps.createWebSocket !== undefined
                ? { createWebSocket: deps.createWebSocket }
                : {}),
            handlers: this.wsRouter.buildHandlers()
        });
        this.effectExecutor = this.createEffectExecutorInstance(deps);
    }

    /**
     * Return the latest immutable ReceiverState snapshot.
     * @returns Current ReceiverState.
     */
    public readonly getState = (): ReceiverState => this.state;

    /**
     * Enqueue and drain ReceiverEvents in strict FIFO order so synchronous re-entrant dispatches
     * from side effects execute only after the active transition and effect pass finish cleanly.
     * @param event - ReceiverEvent to apply.
     */
    public readonly dispatch = (event: ReceiverEvent): void => {
        if (this.isDisposed()) {
            return;
        }

        this.eventQueue.push(event);

        if (this.isDispatching) {
            return;
        }

        this.isDispatching = true;

        try {
            while (!this.isDisposed()) {
                const nextEvent = this.eventQueue.shift();

                if (nextEvent === undefined) {
                    break;
                }

                this.processSingleEvent(nextEvent);
            }
        } finally {
            this.isDispatching = false;

            if (this.isDisposed()) {
                this.eventQueue.length = 0;
            }
        }
    };

    /**
     * Bind all Cast listeners, interceptors, and message adapters, start ambient clock, then start CAF.
     */
    public readonly start = (): void => {
        if (this.disposed || this.unbindCast !== null) {
            return;
        }

        const initialUiCaps = this.deps.castRuntime.getDeviceUiCapabilities?.();

        if (initialUiCaps !== undefined) {
            this.applyDeviceUiCapabilities(initialUiCaps);
        }

        this.renderCurrent();
        this.overlayResolver.startClock();
        this.unbindCast = bindCastRuntime({
            castRuntime: this.deps.castRuntime,
            clientVersion: this.deps.clientVersion,
            dispatch: this.dispatch,
            getState: this.getState,
            nowMs: this.nowMs,
            onDeviceUiCapabilities: this.applyDeviceUiCapabilities,
            onReady: (): void => {
                this.refreshCapabilities();
                this.overlayResolver.startClock();
                this.renderCurrent();
            },
            onShutdown: (): void => {
                this.shutdownDispatched = true;
                this.disposeInternal(true);
            }
        });
        this.deps.castRuntime.start();
    };

    /**
     * Dispatch ShutdownRequested once so active transcodes flush with keepalive, then dispose while preserving the shutdown curtain.
     */
    public readonly shutdown = (): void => {
        if (this.disposed || this.shutdownDispatched) {
            return;
        }

        this.shutdownDispatched = true;
        this.dispatch({
            currentMediaTimeSec: this.deps.castRuntime.getCurrentTimeSec(),
            type: 'ShutdownRequested'
        });
        this.disposeInternal(true);
    };

    /**
     * Tear down every listener, interceptor, timer, WebSocket, subtitle renderer, and AbortController cleanly and idempotently.
     */
    public readonly dispose = (): void => {
        this.disposeInternal(false);
    };

    /**
     * Read disposal state through a method boundary so re-entrant shutdown transitions remain visible to control flow.
     * @returns True once disposed.
     */
    private readonly isDisposed = (): boolean => this.disposed;

    /**
     * Create or return the injected CanvasSubtitleRenderer.
     * @param deps - Receiver dependencies.
     * @returns CanvasSubtitleRenderer instance.
     */
    private createSubtitleRenderer(
        deps: ReceiverDependencies
    ): CanvasSubtitleRenderer {
        if (deps.subtitleRenderer !== undefined) {
            return deps.subtitleRenderer;
        }

        return createCanvasSubtitleRenderer(deps.renderer.getSubtitleCanvas(), {
            ...(deps.cancelAnimationFrame !== undefined
                ? { cancelAnimationFrame: deps.cancelAnimationFrame }
                : {}),
            ...(deps.requestAnimationFrame !== undefined
                ? { requestAnimationFrame: deps.requestAnimationFrame }
                : {})
        });
    }

    /**
     * Wrap createBitrateResolver so measured bitrates automatically update CAF's streaming bandwidth hint.
     * @returns Frozen BitrateResolver.
     */
    private createHintingBitrateResolver(): BitrateResolver {
        const baseBitrateResolver = createBitrateResolver(
            (): number => this.capabilities.maxDefaultBitrate,
            this.nowMs
        );

        return Object.freeze({
            resolve: async (params: BitrateResolveParams): Promise<number> => {
                const bitrate = await baseBitrateResolver.resolve(params);

                if (!this.disposed) {
                    const activeCap = this.getEffectiveMaxBitrateOverride();
                    const hint =
                        activeCap !== null
                            ? Math.min(bitrate, activeCap)
                            : bitrate;

                    this.deps.castRuntime.setStreamingBandwidthHint(hint);
                }

                return bitrate;
            }
        });
    }

    /**
     * Construct the OverlayResolver bound to receiver state and renderer preloader.
     * @param deps - Receiver dependencies.
     * @returns OverlayResolver instance.
     */
    private createOverlayResolverInstance(
        deps: ReceiverDependencies
    ): OverlayResolver {
        return createOverlayResolver({
            dispatch: this.dispatch,
            getAmbientFeedSource: (): AmbientFeedSource =>
                this.state.preferences.ambientFeedSource,
            getAmbientRotationMs: (): number =>
                this.state.preferences.ambientRotationSec * 1_000,
            getClient: this.ensureApiClient,
            getClock24h: (): boolean => this.state.preferences.ambientClock24h,
            getDisplaySupported: (): boolean =>
                this.capabilities.displaySupported,
            getLocale: (): string => this.state.locale,
            isDisposed: this.isDisposed,
            isIdle: (): boolean => this.state.phase === 'idle',
            nowMs: this.nowMs,
            onDetailsFailed: (itemId: string): void => {
                this.dispatch({ itemId, type: 'DetailsLoadFailed' });
            },
            preloadImage: deps.renderer.preloadImage,
            shouldRotateFanart: (): boolean =>
                this.state.preferences.showAmbientFanart &&
                this.state.overlayIntent === 'waiting',
            shouldUpdateClock: (): boolean =>
                this.state.phase === 'idle' ||
                this.state.phase === 'paused' ||
                isAudioOrAudiobook(this.state.session.item)
        });
    }

    /**
     * Construct the MediaEnricher bound to receiver state and subtitle renderer.
     * @param deps - Receiver dependencies.
     * @returns MediaEnricher instance.
     */
    private createMediaEnricherInstance(
        deps: ReceiverDependencies
    ): MediaEnricher {
        return createMediaEnricher({
            bitrateResolver: this.bitrateResolver,
            dispatch: this.dispatch,
            getCapabilities: (): DeviceCapabilitiesSnapshot =>
                this.capabilities,
            getCapabilityOverrides: (): CapabilityOverrides =>
                resolvePlaybackOverrides(this.state.preferences),
            getClient: this.ensureApiClient,
            getCurrentTimeSec: (): number =>
                this.deps.castRuntime.getCurrentTimeSec(),
            getEffectiveTimeSec: this.getSubtitleTimeSec,
            getMaxBitrateOverride: this.getEffectiveMaxBitrateOverride,
            isDisposed: this.isDisposed,
            ...(deps.registerFontFace !== undefined
                ? { registerFontFace: deps.registerFontFace }
                : {}),
            subtitleRenderer: this.subtitleRenderer
        });
    }

    /**
     * Construct the ReceiverEffectExecutor wired to all receiver subsystems.
     * @param deps - Receiver dependencies.
     * @returns ReceiverEffectExecutor instance.
     */
    private createEffectExecutorInstance(
        deps: ReceiverDependencies
    ): ReceiverEffectExecutor {
        return new ReceiverEffectExecutor({
            bitrateResolver: this.bitrateResolver,
            castRuntime: deps.castRuntime,
            clearSyncPlayTimer: this.wsRouter.clearSyncPlayTimer,
            dispatch: this.dispatch,
            ensureApiClient: this.ensureApiClient,
            getCapabilities: (): DeviceCapabilitiesSnapshot =>
                this.capabilities,
            getEffectiveCapabilityOverrides:
                this.getEffectiveCapabilityOverrides,
            getEffectiveMaxBitrateOverride: this.getEffectiveMaxBitrateOverride,
            getState: this.getState,
            getSubtitleTimeSec: this.getSubtitleTimeSec,
            isDisposed: this.isDisposed,
            jellyfinWs: this.jellyfinWs,
            mediaEnricher: this.mediaEnricher,
            overlayResolver: this.overlayResolver,
            renderer: deps.renderer,
            resolveActiveVttStyle,
            subtitleRenderer: this.subtitleRenderer,
            timers: this.timers,
            updateCastApplicationState: this.updateCastApplicationState
        });
    }

    /**
     * Ensure an authenticated JellyfinClient matching state.auth by value is active,
     * preserving existing clients and backdrop pools across structurally identical auth payloads.
     * @returns Active JellyfinClient or null when unauthenticated.
     */
    private readonly ensureApiClient = (): JellyfinClient | null => {
        if (this.state.auth === null) {
            return null;
        }

        if (
            this.apiClient !== null &&
            areAuthContextsEqual(this.apiClient.auth, this.state.auth)
        ) {
            return this.apiClient;
        }

        const currentAuth = this.state.auth;
        const header = buildAuthorizationHeader(currentAuth);

        this.apiClient = createJellyfinClient(
            currentAuth,
            this.deps.fetchFn,
            this.nowMs
        );
        this.deps.castRuntime.setAuthHeaderProvider({
            getAuthorizationHeader: (requestUrl: string): string | null =>
                isSameServerOrigin(currentAuth.serverAddress, requestUrl)
                    ? header
                    : null
        });

        return this.apiClient;
    };

    /**
     * Compute the effective client subtitle render timestamp in seconds with live subtitleOffsetMs applied.
     * @returns Non-negative subtitle render timestamp in seconds.
     */
    private readonly getSubtitleTimeSec = (): number => {
        const effectiveTimeSec = ticksToSeconds(
            computePositionTicks(
                this.state.session,
                this.deps.castRuntime.getCurrentTimeSec()
            )
        );

        return Math.max(
            0,
            effectiveTimeSec + this.state.subtitleOffsetMs / 1_000
        );
    };

    /**
     * Return the active MediaSource's MediaStreams list, or an empty array when unavailable.
     * @returns Active MediaStream entries.
     */
    private getSessionMediaStreams(): readonly MediaStream[] {
        return this.state.session.mediaSource?.MediaStreams ?? [];
    }

    /**
     * Derive effective DeviceProfile capability overrides from active recovery downgrades and user preferences.
     * @returns Frozen effective CapabilityOverrides.
     */
    private readonly getEffectiveCapabilityOverrides =
        (): CapabilityOverrides =>
            resolvePlaybackOverrides(
                this.state.preferences,
                this.state.recovery.overrides
            );

    /**
     * Resolve the tightest active sender or saved bitrate ceiling.
     * @returns Bitrate cap in bits per second, or null when uncapped.
     */
    private readonly getEffectiveMaxBitrateOverride = (): number | null =>
        resolveBitrateCap(
            this.state.maxBitrateOverride,
            this.state.preferences.maxBitrateCap
        );

    /**
     * Forward Cast device UI input capabilities to the DOM renderer when supported.
     * @param uiCaps - Device input/UI capabilities snapshot.
     */
    private readonly applyDeviceUiCapabilities = (
        uiCaps: CastDeviceUiCapabilities
    ): void => {
        this.deps.renderer.setDeviceUiCapabilities?.(uiCaps);
    };

    /**
     * Forward deduplicated Cast application status text updates to connected senders.
     * @param statusText - Human-readable Cast application status text.
     */
    private readonly updateCastApplicationState = (
        statusText: string
    ): void => {
        if (statusText === this.lastCastAppStatusText) {
            return;
        }

        this.lastCastAppStatusText = statusText;
        this.deps.castRuntime.setApplicationState?.(statusText);
    };

    /**
     * Render the current ReceiverState using the latest wall-clock timestamp.
     */
    private readonly renderCurrent = (): void => {
        const viewModel = deriveViewModel(this.state, this.nowMs());

        this.deps.renderer.render(viewModel);
        this.updateCastApplicationState(viewModel.castAppStatusText);
    };

    /**
     * Re-probe CAF device capabilities after EventType.READY once HDMI EDID has settled.
     */
    private refreshCapabilities(): void {
        this.capabilities = probeDeviceCapabilities(
            this.deps.castRuntime.canDisplayType,
            this.deps.castRuntime.getRawDeviceCapabilities()
        );
        this.deps.renderer.setDisplaySupported(
            this.capabilities.displaySupported
        );
    }

    /**
     * Process a single ReceiverEvent through reduce -> render -> side-effect execution -> post-effect hooks.
     * @param event - ReceiverEvent dequeued from the FIFO dispatch queue.
     */
    private processSingleEvent(event: ReceiverEvent): void {
        const prevState = this.state;
        const currentNowMs = this.nowMs();
        const result = this.reduce(prevState, event, currentNowMs);

        if (
            prevState.auth !== null &&
            prevState.auth.serverAddress !== result.state.auth?.serverAddress
        ) {
            this.wsRouter.clearSyncPlayTimer();
            this.effectExecutor.cancelActiveLoad();
            this.effectExecutor.cancelQueueResolutions();
            this.effectExecutor.cancelPhotoPrefetch();
            this.mediaEnricher.cancelPlaybackEnrichments();

            for (const effect of buildResumeTeardownEffects(prevState)) {
                this.effectExecutor.execute(effect);
            }
        }

        this.state = result.state;

        if (prevState.prefetchRevision !== this.state.prefetchRevision) {
            this.mediaEnricher.cancelPrefetch();
        }

        this.syncPreRenderTimers(prevState, event);
        this.samplePlaybackTelemetry(event, currentNowMs);

        const nextState = this.state;

        if (nextState.breadcrumbs !== prevState.breadcrumbs) {
            savePersistedBreadcrumbs(
                nextState.breadcrumbs,
                this.breadcrumbStorage
            );
        }

        const viewModel = deriveViewModel(nextState, currentNowMs);

        this.deps.renderer.render(viewModel);
        this.updateCastApplicationState(viewModel.castAppStatusText);

        if (viewModel.errorCountdownSec !== null) {
            this.timers.startErrorCountdownTimer();
        } else {
            this.timers.clearErrorCountdownTimer();
        }

        this.syncSubtitlePresentation(prevState, nextState);
        this.syncSessionLifecycle(prevState, nextState);

        for (const effect of result.effects) {
            this.effectExecutor.execute(effect);
        }

        this.syncPostEffectState(prevState, nextState, event);
    }

    /**
     * Synchronize SyncPlay/photo cancellation and stall watchdog timers before rendering.
     * @param prevState - Pre-transition ReceiverState.
     * @param event - Incoming ReceiverEvent.
     */
    private syncPreRenderTimers(
        prevState: ReceiverState,
        event: ReceiverEvent
    ): void {
        if (event.type === 'StopRequested') {
            this.wsRouter.clearSyncPlayTimer();
            this.effectExecutor.cancelPhotoPrefetch();
        } else if (event.type === 'PlayRequested') {
            this.effectExecutor.cancelPhotoPrefetch();
        }

        if (this.state.phase !== 'buffering') {
            this.timers.clearStallWatchdog();
        } else if (
            event.type === 'PlayerTimeUpdate' &&
            event.currentMediaTimeSec > prevState.currentMediaTimeSec
        ) {
            this.timers.clearStallWatchdog();
        } else if (
            event.type === 'PlayerBuffering' ||
            event.type === 'PlaybackStalled'
        ) {
            this.timers.armStallWatchdog();
        }
    }

    /**
     * Sample live playback telemetry when relevant and fold changed samples into state.
     * @param event - Incoming ReceiverEvent.
     * @param currentNowMs - Active transition timestamp in milliseconds.
     */
    private samplePlaybackTelemetry(
        event: ReceiverEvent,
        currentNowMs: number
    ): void {
        if (!shouldSampleTelemetryForEvent(event, this.state)) {
            return;
        }

        const telemetry = this.deps.castRuntime.getPlaybackTelemetry();

        if (!areTelemetryEqual(this.state.telemetry, telemetry)) {
            this.state = this.reduce(
                this.state,
                {
                    telemetry,
                    type: 'TelemetryUpdated'
                },
                currentNowMs
            ).state;
        }
    }

    /**
     * Synchronize client subtitle styling, live CAF text-track appearance, aspect ratio, and rAF loop.
     * @param prevState - Pre-transition ReceiverState.
     * @param nextState - Post-transition ReceiverState.
     */
    private syncSubtitlePresentation(
        prevState: ReceiverState,
        nextState: ReceiverState
    ): void {
        const prevVerticalPosition =
            prevState.subtitleAppearance?.verticalPosition ?? null;
        const nextVerticalPosition =
            nextState.subtitleAppearance?.verticalPosition ?? null;

        if (prevVerticalPosition !== nextVerticalPosition) {
            this.subtitleRenderer.setVerticalPosition?.(nextVerticalPosition);
        }

        const nextVttStyle = resolveActiveVttStyle(nextState);
        const nextVttStyleSignature = serializeVttStyleSignature(nextVttStyle);

        if (nextVttStyleSignature !== this.lastVttStyleSignature) {
            this.lastVttStyleSignature = nextVttStyleSignature;
            this.subtitleRenderer.setVttStyle?.(nextVttStyle);
            this.reapplyLiveCafTextTrackStyle(nextState);
        }

        const prevVideoAspectRatio = resolveSessionVideoAspectRatio(prevState);
        const nextVideoAspectRatio = resolveSessionVideoAspectRatio(nextState);

        if (prevVideoAspectRatio !== nextVideoAspectRatio) {
            this.subtitleRenderer.setVideoAspectRatio?.(nextVideoAspectRatio);
        }

        this.syncSubtitleAnimationLoop(prevState, nextState);
    }

    /**
     * Start or stop the client subtitle rAF loop when entering or leaving playing phase.
     * @param prevState - Pre-transition ReceiverState.
     * @param nextState - Post-transition ReceiverState.
     */
    private syncSubtitleAnimationLoop(
        prevState: ReceiverState,
        nextState: ReceiverState
    ): void {
        if (prevState.phase !== 'playing' && nextState.phase === 'playing') {
            this.subtitleRenderer.startAnimationLoop?.(this.getSubtitleTimeSec);
        } else if (
            prevState.phase === 'playing' &&
            nextState.phase !== 'playing'
        ) {
            this.subtitleRenderer.stopAnimationLoop?.();
        }
    }

    /**
     * Re-apply active CAF TextTrackStyle immediately when subtitle appearance or preferences change mid-playback.
     * @param nextState - Updated ReceiverState.
     */
    private reapplyLiveCafTextTrackStyle(nextState: ReceiverState): void {
        const activeSubIdx = nextState.session.subtitleStreamIndex;

        if (
            activeSubIdx === null ||
            activeSubIdx < 0 ||
            nextState.session.hasActiveClientSubtitle
        ) {
            return;
        }

        const activeSubStream = getStreamByIndex(
            this.getSessionMediaStreams(),
            'Subtitle',
            activeSubIdx
        );

        if (activeSubStream?.DeliveryMethod === 'Encode') {
            return;
        }

        const effectiveAppearance = resolveEffectiveSubtitleAppearance(
            nextState.subtitleAppearance,
            nextState.preferences
        );

        this.deps.castRuntime.applyTextTrack(
            activeSubIdx,
            resolveTextTrackStyle(effectiveAppearance),
            activeSubStream?.Language
        );
    }

    /**
     * Synchronize paused progress heartbeat and cancel playback enrichments on item change.
     * @param prevState - Pre-transition ReceiverState.
     * @param nextState - Post-transition ReceiverState.
     */
    private syncSessionLifecycle(
        prevState: ReceiverState,
        nextState: ReceiverState
    ): void {
        if (
            nextState.phase === 'paused' &&
            nextState.session.itemId !== null &&
            !nextState.session.isChangingStream
        ) {
            this.timers.startPausedProgressTimer();
        } else {
            this.timers.stopPausedProgressTimer();
        }

        if (
            prevState.session.itemId !== null &&
            prevState.session.itemId !== nextState.session.itemId
        ) {
            this.mediaEnricher.cancelPlaybackEnrichments();
        }
    }

    /**
     * Run post-effect subtitle redraws, idle cleanup, clock refreshes, and ambient preference updates.
     * @param prevState - Pre-transition ReceiverState.
     * @param nextState - Post-transition ReceiverState.
     * @param event - Processed ReceiverEvent.
     */
    private syncPostEffectState(
        prevState: ReceiverState,
        nextState: ReceiverState,
        event: ReceiverEvent
    ): void {
        if (
            event.type === 'PlayerTimeUpdate' ||
            nextState.subtitleOffsetMs !== prevState.subtitleOffsetMs
        ) {
            this.subtitleRenderer.renderAtTime(this.getSubtitleTimeSec());
        }

        if (prevState.phase !== 'idle' && nextState.phase === 'idle') {
            this.effectExecutor.cancelActiveLoad();
            this.effectExecutor.cancelQueueResolutions();
            this.mediaEnricher.cancelPlaybackEnrichments();
            this.overlayResolver.refreshClock();
        }

        if (
            (prevState.phase !== 'paused' && nextState.phase === 'paused') ||
            (event.type === 'PlayerPlaying' &&
                isAudioOrAudiobook(nextState.session.item)) ||
            (!isAudioOrAudiobook(prevState.session.item) &&
                isAudioOrAudiobook(nextState.session.item)) ||
            prevState.locale !== nextState.locale
        ) {
            this.overlayResolver.refreshClock();
        }

        if (
            event.type === 'PreferencesLoaded' ||
            event.type === 'UpdatePreferencesRequested' ||
            event.type === 'PreviewPreferencesRequested'
        ) {
            this.syncAmbientPreferences(prevState, nextState);
        }
    }

    /**
     * Refresh ambient clock and waiting-backdrop rotation when display preferences change live.
     * @param prevState - Pre-transition ReceiverState.
     * @param nextState - Post-transition ReceiverState.
     */
    private syncAmbientPreferences(
        prevState: ReceiverState,
        nextState: ReceiverState
    ): void {
        if (
            prevState.preferences.ambientClock24h !==
            nextState.preferences.ambientClock24h
        ) {
            this.overlayResolver.refreshClock();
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

        if (!fanartToggled && !ambientFeedChanged && !ambientRotationChanged) {
            return;
        }

        if (nextState.preferences.showAmbientFanart) {
            if (
                nextState.phase === 'idle' &&
                nextState.overlayIntent === 'waiting'
            ) {
                this.overlayResolver.startWaitingBackdropRotation();
            }
        } else {
            this.overlayResolver.stopBackdropRotation();
        }
    }

    /**
     * Tear down every listener, interceptor, timer, WebSocket, subtitle renderer, and AbortController cleanly and idempotently.
     * @param preserveShutdownCurtain - True during shutdown to preserve the body.is-shutting-down fade-to-black curtain.
     */
    private disposeInternal(preserveShutdownCurtain: boolean): void {
        if (this.disposed) {
            return;
        }

        this.disposed = true;
        this.eventQueue.length = 0;
        this.effectExecutor.dispose();
        this.timers.dispose();
        this.wsRouter.clearSyncPlayTimer();
        this.jellyfinWs.dispose();
        this.subtitleRenderer.stopAnimationLoop?.();
        this.subtitleRenderer.setVideoAspectRatio?.(null);
        this.mediaEnricher.dispose();
        this.overlayResolver.stopAll();
        this.deps.castRuntime.setAuthHeaderProvider(null);

        if (this.unbindCast !== null) {
            this.unbindCast();
            this.unbindCast = null;
        }

        this.deps.renderer.dispose(preserveShutdownCurtain);
    }
}

/**
 * Create a dependency-injected Cast receiver coordinator backed by the pure FSM reducer.
 * @param deps - Injected Cast runtime, DOM renderer, optional subtitle renderer, WebSocket/rAF/font/storage hooks, version, clock, and fetch.
 * @returns ReceiverController instance with deterministic shutdown() and dispose().
 */
export function createReceiver(deps: ReceiverDependencies): ReceiverController {
    return new ReceiverController(deps);
}
