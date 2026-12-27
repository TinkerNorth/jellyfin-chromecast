import type { DeviceCapabilitiesSnapshot } from '../cast/capabilityProbe';
import {
    LEGACY_CONNECTSDK_NAMESPACE,
    TINKERNORTH_CUSTOM_NAMESPACE
} from '../cast/connectSdkAdapter';
import type { CastQueueSyncItem, CastRuntimePort } from '../cast/types';
import { ignorePromiseErrors } from '../domain/guards';
import { getStreamByIndex } from '../domain/mediaSource';
import { buildMediaMetadataSpec } from '../domain/metadata';
import type { CapabilityOverrides } from '../domain/recovery';
import type {
    ReceiverEffect,
    ReceiverEvent,
    ReceiverState
} from '../domain/state';
import {
    resolveEffectiveSubtitleAppearance,
    resolveTextTrackStyle,
    type VttRenderStyle
} from '../domain/subtitles';
import type { JellyfinClient } from '../jellyfin/client';
import type { JellyfinWebSocketClient } from '../jellyfin/websocket';
import type { CanvasSubtitleRenderer } from '../subtitles/canvasSubtitleRenderer';
import type { DomRenderer } from '../ui/renderer';
import {
    AsyncEffectRunners,
    formatLoadMediaErrorCode
} from './asyncEffectRunners';
import type { MediaEnricher } from './mediaEnricher';
import type { OverlayResolver } from './overlayResolver';
import type { BitrateResolver } from './playbackResolver';
import type { ReceiverTimerManager } from './receiverTimers';

export { formatLoadMediaErrorCode };

type EnrichmentEffect = Extract<
    ReceiverEffect,
    {
        readonly type:
            | 'ClearClientSubtitle'
            | 'ClearFontAttachments'
            | 'ClearTrickplayCache'
            | 'FetchBrowseItems'
            | 'FetchLyrics'
            | 'FetchMediaSegments'
            | 'FetchPreferences'
            | 'FetchTrickplayTile'
            | 'LoadClientSubtitle'
            | 'LoadFontAttachments';
    }
>;

type OverlayAndTimerEffect = Extract<
    ReceiverEffect,
    {
        readonly type:
            | 'CancelOverlayTimer'
            | 'CancelSleepTimer'
            | 'PrefetchNextItem'
            | 'PrefetchPhoto'
            | 'ScheduleOverlayTimer'
            | 'ScheduleSleepTimer'
            | 'SetApplicationState'
            | 'StartBackdropRotation'
            | 'StopBackdropRotation';
    }
>;

type PlayerControlEffect = Extract<
    ReceiverEffect,
    {
        readonly type:
            | 'ApplyAudioTrack'
            | 'ApplyBufferProfile'
            | 'ApplyTextTrack'
            | 'LoadMediaOnPlayer'
            | 'PlayerPause'
            | 'PlayerPlay'
            | 'PlayerSeek'
            | 'PlayerStop'
            | 'SetAutoResumeDuration'
            | 'SetPlayerPlaybackRate';
    }
>;

type AsyncResolutionEffect = Extract<
    ReceiverEffect,
    {
        readonly type:
            | 'ConnectWebSocket'
            | 'DisconnectWebSocket'
            | 'ReportCapabilities'
            | 'ResolveDetails'
            | 'ResolveInstantMix'
            | 'ResolvePlayback'
            | 'ResolvePlayItems'
            | 'ResolveShuffle';
    }
>;

type ReportingAndQueueEffect = Exclude<
    ReceiverEffect,
    | AsyncResolutionEffect
    | EnrichmentEffect
    | OverlayAndTimerEffect
    | PlayerControlEffect
>;

const ENRICHMENT_EFFECT_TYPES: Readonly<
    Record<EnrichmentEffect['type'], true>
> = Object.freeze({
    ClearClientSubtitle: true,
    ClearFontAttachments: true,
    ClearTrickplayCache: true,
    FetchBrowseItems: true,
    FetchLyrics: true,
    FetchMediaSegments: true,
    FetchPreferences: true,
    FetchTrickplayTile: true,
    LoadClientSubtitle: true,
    LoadFontAttachments: true
});

const OVERLAY_AND_TIMER_EFFECT_TYPES: Readonly<
    Record<OverlayAndTimerEffect['type'], true>
> = Object.freeze({
    CancelOverlayTimer: true,
    CancelSleepTimer: true,
    PrefetchNextItem: true,
    PrefetchPhoto: true,
    ScheduleOverlayTimer: true,
    ScheduleSleepTimer: true,
    SetApplicationState: true,
    StartBackdropRotation: true,
    StopBackdropRotation: true
});

const PLAYER_CONTROL_EFFECT_TYPES: Readonly<
    Record<PlayerControlEffect['type'], true>
> = Object.freeze({
    ApplyAudioTrack: true,
    ApplyBufferProfile: true,
    ApplyTextTrack: true,
    LoadMediaOnPlayer: true,
    PlayerPause: true,
    PlayerPlay: true,
    PlayerSeek: true,
    PlayerStop: true,
    SetAutoResumeDuration: true,
    SetPlayerPlaybackRate: true
});

const ASYNC_RESOLUTION_EFFECT_TYPES: Readonly<
    Record<AsyncResolutionEffect['type'], true>
> = Object.freeze({
    ConnectWebSocket: true,
    DisconnectWebSocket: true,
    ReportCapabilities: true,
    ResolveDetails: true,
    ResolveInstantMix: true,
    ResolvePlayback: true,
    ResolvePlayItems: true,
    ResolveShuffle: true
});

export interface EffectExecutorDeps {
    readonly bitrateResolver: BitrateResolver;
    readonly castRuntime: CastRuntimePort;
    readonly clearSyncPlayTimer: () => void;
    readonly dispatch: (event: ReceiverEvent) => void;
    readonly ensureApiClient: () => JellyfinClient | null;
    readonly getCapabilities: () => DeviceCapabilitiesSnapshot;
    readonly getEffectiveCapabilityOverrides: () => CapabilityOverrides;
    readonly getEffectiveMaxBitrateOverride: () => number | null;
    readonly getState: () => ReceiverState;
    readonly getSubtitleTimeSec: () => number;
    readonly isDisposed: () => boolean;
    readonly jellyfinWs: JellyfinWebSocketClient;
    readonly mediaEnricher: MediaEnricher;
    readonly overlayResolver: OverlayResolver;
    readonly renderer: DomRenderer;
    readonly resolveActiveVttStyle: (state: ReceiverState) => VttRenderStyle;
    readonly subtitleRenderer: CanvasSubtitleRenderer;
    readonly timers: ReceiverTimerManager;
    readonly updateCastApplicationState: (statusText: string) => void;
}

/**
 * Type guard identifying enrichment effects.
 * @param effect - ReceiverEffect to inspect.
 * @returns True when effect belongs to EnrichmentEffect.
 */
function isEnrichmentEffect(
    effect: ReceiverEffect
): effect is EnrichmentEffect {
    return Object.prototype.hasOwnProperty.call(
        ENRICHMENT_EFFECT_TYPES,
        effect.type
    );
}

/**
 * Type guard identifying overlay and timer effects.
 * @param effect - ReceiverEffect to inspect.
 * @returns True when effect belongs to OverlayAndTimerEffect.
 */
function isOverlayAndTimerEffect(
    effect: ReceiverEffect
): effect is OverlayAndTimerEffect {
    return Object.prototype.hasOwnProperty.call(
        OVERLAY_AND_TIMER_EFFECT_TYPES,
        effect.type
    );
}

/**
 * Type guard identifying player control effects.
 * @param effect - ReceiverEffect to inspect.
 * @returns True when effect belongs to PlayerControlEffect.
 */
function isPlayerControlEffect(
    effect: ReceiverEffect
): effect is PlayerControlEffect {
    return Object.prototype.hasOwnProperty.call(
        PLAYER_CONTROL_EFFECT_TYPES,
        effect.type
    );
}

/**
 * Type guard identifying async resolution and WebSocket effects.
 * @param effect - ReceiverEffect to inspect.
 * @returns True when effect belongs to AsyncResolutionEffect.
 */
function isAsyncResolutionEffect(
    effect: ReceiverEffect
): effect is AsyncResolutionEffect {
    return Object.prototype.hasOwnProperty.call(
        ASYNC_RESOLUTION_EFFECT_TYPES,
        effect.type
    );
}

/**
 * Exhaustive side-effect executor for all ReceiverEffect commands emitted by the pure FSM reducer.
 * Delegates abortable async Jellyfin and player runners to AsyncEffectRunners.
 */
export class ReceiverEffectExecutor {
    private readonly deps: EffectExecutorDeps;
    private readonly runners: AsyncEffectRunners;

    /**
     * Construct a ReceiverEffectExecutor.
     * @param deps - Runtime dependencies required to execute FSM side effects.
     */
    public constructor(deps: EffectExecutorDeps) {
        this.deps = deps;
        this.runners = new AsyncEffectRunners({
            bitrateResolver: deps.bitrateResolver,
            castRuntime: deps.castRuntime,
            dispatch: deps.dispatch,
            getCapabilities: deps.getCapabilities,
            getEffectiveCapabilityOverrides:
                deps.getEffectiveCapabilityOverrides,
            getEffectiveMaxBitrateOverride: deps.getEffectiveMaxBitrateOverride,
            getState: deps.getState,
            isDisposed: deps.isDisposed,
            mediaEnricher: deps.mediaEnricher,
            renderer: deps.renderer
        });
    }

    /**
     * Cancel any in-flight media load / PlayNow / Shuffle / InstantMix fetch.
     */
    public readonly cancelActiveLoad = (): void => {
        this.runners.cancelActiveLoad();
    };

    /**
     * Cancel all in-flight PlayNext / PlayLast background queue item resolutions.
     */
    public readonly cancelQueueResolutions = (): void => {
        this.runners.cancelQueueResolutions();
    };

    /**
     * Cancel any in-flight photo image preload.
     */
    public readonly cancelPhotoPrefetch = (): void => {
        this.runners.cancelPhotoPrefetch();
    };

    /**
     * Abort every in-flight side effect during disposal or shutdown.
     */
    public readonly dispose = (): void => {
        this.runners.dispose();
    };

    /**
     * Execute a single ReceiverEffect exhaustively across partitioned domain handlers.
     * @param effect - ReceiverEffect produced by the FSM reducer.
     */
    public readonly execute = (effect: ReceiverEffect): void => {
        if (isEnrichmentEffect(effect)) {
            this.executeEnrichmentEffect(effect);

            return;
        }

        if (isOverlayAndTimerEffect(effect)) {
            this.executeOverlayAndTimerEffect(effect);

            return;
        }

        if (isPlayerControlEffect(effect)) {
            this.executePlayerControlEffect(effect);

            return;
        }

        if (isAsyncResolutionEffect(effect)) {
            this.executeAsyncResolutionEffect(effect);

            return;
        }

        this.executeReportingAndQueueEffect(effect);
    };

    /**
     * Execute enrichment-related side effects exhaustively.
     * @param effect - EnrichmentEffect variant.
     */
    private executeEnrichmentEffect(effect: EnrichmentEffect): void {
        switch (effect.type) {
            case 'FetchBrowseItems':
                void this.deps.overlayResolver.fetchBrowseItems(
                    effect.feedSource
                );
                break;
            case 'FetchPreferences':
                void this.deps.mediaEnricher.fetchPreferences();
                break;
            case 'FetchTrickplayTile':
                void this.deps.mediaEnricher.fetchTrickplayTile(effect.url);
                break;
            case 'FetchMediaSegments':
                void this.deps.mediaEnricher.fetchMediaSegments(effect.itemId);
                break;
            case 'FetchLyrics':
                void this.deps.mediaEnricher.fetchLyrics(effect.itemId);
                break;
            case 'LoadClientSubtitle': {
                const state = this.deps.getState();

                if (state.phase === 'playing') {
                    this.deps.subtitleRenderer.startAnimationLoop?.(
                        this.deps.getSubtitleTimeSec
                    );
                }

                void this.deps.mediaEnricher.loadClientSubtitle(
                    effect.format,
                    effect.url,
                    this.deps.resolveActiveVttStyle(state)
                );
                break;
            }
            case 'ClearClientSubtitle':
                this.deps.mediaEnricher.clearClientSubtitle();
                break;
            case 'LoadFontAttachments':
                void this.deps.mediaEnricher.loadFontAttachments(
                    effect.itemId,
                    effect.mediaSourceId,
                    effect.attachments
                );
                break;
            case 'ClearFontAttachments':
                this.deps.mediaEnricher.clearFontAttachments();
                break;
            case 'ClearTrickplayCache':
                this.deps.mediaEnricher.clearTrickplayCache();
                break;
        }
    }

    /**
     * Execute overlay, timer, prefetch, and ambient rotation side effects exhaustively.
     * @param effect - OverlayAndTimerEffect variant.
     */
    private executeOverlayAndTimerEffect(effect: OverlayAndTimerEffect): void {
        switch (effect.type) {
            case 'CancelOverlayTimer':
                this.deps.timers.cancelOverlayTimer(effect.timerId);
                break;
            case 'CancelSleepTimer':
                this.deps.timers.clearSleepTimer();
                break;
            case 'PrefetchNextItem':
                void this.deps.mediaEnricher.prefetchNextItem(
                    effect.item,
                    effect.revision,
                    this.deps.getState().playbackRate
                );
                break;
            case 'PrefetchPhoto': {
                const state = this.deps.getState();

                this.runners.prefetchPhotoUrl(
                    effect.url,
                    state.phase === 'loading' ? state.session.itemId : null
                );
                break;
            }
            case 'ScheduleOverlayTimer':
                this.deps.timers.scheduleOverlayTimer(
                    effect.timerId,
                    effect.delayMs
                );
                break;
            case 'ScheduleSleepTimer':
                this.deps.timers.scheduleSleepTimer(effect.delayMs);
                break;
            case 'SetApplicationState':
                this.deps.updateCastApplicationState(effect.statusText);
                break;
            case 'StartBackdropRotation':
                this.deps.overlayResolver.startWaitingBackdropRotation();
                break;
            case 'StopBackdropRotation':
                this.deps.overlayResolver.stopBackdropRotation();
                break;
        }
    }

    /**
     * Execute Cast player control and track styling side effects exhaustively.
     * @param effect - PlayerControlEffect variant.
     */
    private executePlayerControlEffect(effect: PlayerControlEffect): void {
        switch (effect.type) {
            case 'ApplyAudioTrack':
                this.deps.castRuntime.applyAudioTrack(
                    effect.trackId,
                    effect.language
                );
                break;
            case 'ApplyBufferProfile':
                this.deps.castRuntime.setBufferProfile?.(effect.profile);
                break;
            case 'ApplyTextTrack':
                this.applyTextTrackEffect(effect);
                break;
            case 'LoadMediaOnPlayer':
                void this.runners.runLoadMediaOnPlayer(effect);
                break;
            case 'PlayerPause':
                this.deps.castRuntime.pause();
                break;
            case 'PlayerPlay':
                this.deps.castRuntime.play();
                break;
            case 'PlayerSeek':
                this.deps.castRuntime.seek(effect.positionSec);
                break;
            case 'PlayerStop':
                this.runners.cancelActiveLoad();
                this.runners.cancelQueueResolutions();
                this.deps.mediaEnricher.cancelPlaybackEnrichments();
                this.deps.castRuntime.stop();
                break;
            case 'SetAutoResumeDuration':
                this.deps.castRuntime.setAutoResumeDuration(effect.seconds);
                break;
            case 'SetPlayerPlaybackRate':
                this.deps.castRuntime.setPlaybackRate(effect.playbackRate);
                break;
        }
    }

    /**
     * Execute async Jellyfin resolution, capabilities reporting, and WebSocket lifecycle effects exhaustively.
     * @param effect - AsyncResolutionEffect variant.
     */
    private executeAsyncResolutionEffect(effect: AsyncResolutionEffect): void {
        switch (effect.type) {
            case 'ConnectWebSocket':
                this.deps.jellyfinWs.connect(effect.auth);
                break;
            case 'DisconnectWebSocket':
                this.deps.clearSyncPlayTimer();
                this.deps.jellyfinWs.disconnect();
                break;
            case 'ReportCapabilities':
                this.withApiClient((client) => {
                    this.runners.runReportCapabilities(client);
                });
                break;
            case 'ResolveDetails':
                void this.deps.overlayResolver.resolveDetails(effect.itemId);
                break;
            case 'ResolveInstantMix':
                this.withApiClient((client) => {
                    void this.runners.runResolveInstantMix(client, effect);
                });
                break;
            case 'ResolvePlayback':
                if (!this.deps.getState().session.isChangingStream) {
                    this.deps.mediaEnricher.cancelPlaybackEnrichments();
                }

                this.withApiClient((client) => {
                    void this.runners.runResolvePlayback(client, effect);
                });
                break;
            case 'ResolvePlayItems':
                this.withApiClient((client) => {
                    void this.runners.runResolvePlayItems(client, effect);
                });
                break;
            case 'ResolveShuffle':
                this.withApiClient((client) => {
                    void this.runners.runResolveShuffle(client, effect);
                });
                break;
        }
    }

    /**
     * Execute playback reporting, keepalive ping, LiveStream closing, bus broadcast, and Cast queue sync effects exhaustively.
     * @param effect - ReportingAndQueueEffect variant.
     */
    private executeReportingAndQueueEffect(
        effect: ReportingAndQueueEffect
    ): void {
        switch (effect.type) {
            case 'BroadcastBus':
                this.deps.castRuntime.sendCustomMessage(
                    effect.message.type === 'preferenceschange'
                        ? TINKERNORTH_CUSTOM_NAMESPACE
                        : LEGACY_CONNECTSDK_NAMESPACE,
                    effect.message
                );
                break;
            case 'CloseLiveStream':
                this.withApiClient((client) => {
                    void ignorePromiseErrors(
                        client.closeLiveStream(
                            effect.liveStreamId,
                            undefined,
                            effect.keepalive
                        )
                    );
                });
                break;
            case 'ReportProgress':
                this.deps.castRuntime.sendCustomMessage(
                    LEGACY_CONNECTSDK_NAMESPACE,
                    { data: effect.senderData, type: effect.broadcastType }
                );

                if (effect.reportToServer) {
                    this.withApiClient((client) => {
                        this.deps.timers.markTranscoderCheckIn();
                        void ignorePromiseErrors(
                            client.reportPlaybackProgress(effect.params)
                        );
                    });
                }

                break;
            case 'ReportStart':
                this.deps.castRuntime.sendCustomMessage(
                    LEGACY_CONNECTSDK_NAMESPACE,
                    { data: effect.senderData, type: 'playbackstart' }
                );
                this.deps.timers.markTranscoderCheckIn();
                this.withApiClient((client) => {
                    void ignorePromiseErrors(
                        client.reportPlaybackStart(effect.params)
                    );
                });
                break;
            case 'ReportStopped':
                this.deps.castRuntime.sendCustomMessage(
                    LEGACY_CONNECTSDK_NAMESPACE,
                    { data: effect.senderData, type: 'playbackstop' }
                );
                this.withApiClient((client) => {
                    void ignorePromiseErrors(
                        client.reportPlaybackStopped(
                            effect.params,
                            undefined,
                            effect.keepalive
                        )
                    );
                });
                break;
            case 'StartTranscoderPing':
                this.deps.timers.startTranscoderPing(effect.playSessionId);
                break;
            case 'StopActiveEncodings':
                this.withApiClient((client) => {
                    void ignorePromiseErrors(
                        client.stopActiveEncodings(
                            effect.playSessionId,
                            undefined,
                            effect.keepalive
                        )
                    );
                });
                break;
            case 'StopTranscoderPing':
                this.deps.timers.stopTranscoderPingTimer();
                break;
            case 'SyncCastQueue':
                this.syncCastQueueEffect(effect);
                break;
        }
    }

    /**
     * Invoke a callback with the active JellyfinClient when authenticated.
     * @param run - Callback requiring an authenticated client.
     */
    private withApiClient(run: (client: JellyfinClient) => void): void {
        const client = this.deps.ensureApiClient();

        if (client !== null) {
            run(client);
        }
    }

    /**
     * Apply a CAF text track selection and styling update.
     * @param effect - ApplyTextTrack effect payload.
     */
    private applyTextTrackEffect(
        effect: Extract<
            PlayerControlEffect,
            { readonly type: 'ApplyTextTrack' }
        >
    ): void {
        const state = this.deps.getState();
        const mediaStreams = state.session.mediaSource?.MediaStreams ?? [];
        const targetStream =
            effect.trackIndex !== null
                ? getStreamByIndex(mediaStreams, 'Subtitle', effect.trackIndex)
                : undefined;

        this.deps.castRuntime.applyTextTrack(
            effect.trackIndex,
            resolveTextTrackStyle(
                resolveEffectiveSubtitleAppearance(
                    effect.appearance,
                    state.preferences
                )
            ),
            targetStream?.Language
        );
    }

    /**
     * Synchronize surrounding queue items into CAF QueueManager.
     * @param effect - SyncCastQueue effect payload.
     */
    private syncCastQueueEffect(
        effect: Extract<
            ReportingAndQueueEffect,
            { readonly type: 'SyncCastQueue' }
        >
    ): void {
        const serverAddress = this.deps.getState().auth?.serverAddress ?? '';
        const syncItems: readonly CastQueueSyncItem[] = effect.items.map(
            (item, index) =>
                Object.freeze({
                    contentId: item.Id ?? `queue-${index + 1}`,
                    contentType:
                        item.MediaType?.toLowerCase() === 'audio'
                            ? 'audio/mp4'
                            : 'video/mp4',
                    metadata: buildMediaMetadataSpec(item, serverAddress)
                })
        );

        this.deps.castRuntime.syncQueue(syncItems, effect.currentIndex);
    }
}
