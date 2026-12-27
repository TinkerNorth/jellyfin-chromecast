import type { DeviceCapabilitiesSnapshot } from '../cast/capabilityProbe';
import type { CastRuntimePort } from '../cast/types';
import { buildDeviceProfile } from '../domain/deviceProfile';
import { isRecord, readNonEmptyString } from '../domain/guards';
import { resolvePlaybackOverrides } from '../domain/playbackPlan';
import type { CapabilityOverrides } from '../domain/recovery';
import { areAuthContextsEqual } from '../domain/serverUrl';
import type {
    ReceiverEffect,
    ReceiverEvent,
    ReceiverState
} from '../domain/state';
import type { JellyfinClient } from '../jellyfin/client';
import type { JellyfinItem } from '../jellyfin/types';
import type { DomRenderer } from '../ui/renderer';
import {
    resolveRequestedItemsWithMeta,
    resolveShuffleItems
} from './itemResolution';
import type { MediaEnricher } from './mediaEnricher';
import {
    classifyFetchFailure,
    isAbortError,
    resolvePlaybackForItem,
    type BitrateResolver
} from './playbackResolver';

const MAX_LOAD_ERROR_DETAIL_LENGTH = 120;

export interface AsyncEffectRunnerDeps {
    readonly bitrateResolver: BitrateResolver;
    readonly castRuntime: CastRuntimePort;
    readonly dispatch: (event: ReceiverEvent) => void;
    readonly getCapabilities: () => DeviceCapabilitiesSnapshot;
    readonly getEffectiveCapabilityOverrides: () => CapabilityOverrides;
    readonly getEffectiveMaxBitrateOverride: () => number | null;
    readonly getState: () => ReceiverState;
    readonly isDisposed: () => boolean;
    readonly mediaEnricher: MediaEnricher;
    readonly renderer: DomRenderer;
}

type ResolvePlayItemsEffect = Extract<
    ReceiverEffect,
    { readonly type: 'ResolvePlayItems' }
>;
type ResolveShuffleEffect = Extract<
    ReceiverEffect,
    { readonly type: 'ResolveShuffle' }
>;
type ResolveInstantMixEffect = Extract<
    ReceiverEffect,
    { readonly type: 'ResolveInstantMix' }
>;
type ResolvePlaybackEffect = Extract<
    ReceiverEffect,
    { readonly type: 'ResolvePlayback' }
>;
type LoadMediaOnPlayerEffect = Extract<
    ReceiverEffect,
    { readonly type: 'LoadMediaOnPlayer' }
>;

/**
 * Collapse whitespace and cap diagnostic error details for player load errors.
 * @param raw - Raw diagnostic detail string.
 * @returns Sanitized detail string.
 */
function sanitizeLoadErrorDetail(raw: string): string {
    return raw
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, MAX_LOAD_ERROR_DETAIL_LENGTH);
}

/**
 * Format a caught loadMedia rejection into a diagnostic detailedErrorCode preserving real error details.
 * @param error - Unknown error thrown or rejected by castRuntime.loadMedia.
 * @returns Diagnostic LOAD_FAILED string preserving error details when available.
 */
export function formatLoadMediaErrorCode(error: unknown): string {
    if (error instanceof Error) {
        const message = sanitizeLoadErrorDetail(error.message);

        if (message.length > 0) {
            return `LOAD_FAILED: ${message}`;
        }

        const name = sanitizeLoadErrorDetail(error.name);

        return name.length > 0 && name !== 'Error'
            ? `LOAD_FAILED: ${name}`
            : 'LOAD_FAILED';
    }

    if (typeof error === 'string') {
        const detail = sanitizeLoadErrorDetail(error);

        return detail.length > 0 ? `LOAD_FAILED: ${detail}` : 'LOAD_FAILED';
    }

    if (isRecord(error)) {
        const candidate =
            error['detailedErrorCode'] ??
            error['code'] ??
            error['reason'] ??
            error['message'];

        if (typeof candidate === 'number' && Number.isFinite(candidate)) {
            return `LOAD_FAILED: ${candidate}`;
        }

        if (typeof candidate === 'string') {
            const detail = sanitizeLoadErrorDetail(candidate);

            if (detail.length > 0) {
                return `LOAD_FAILED: ${detail}`;
            }
        }
    }

    return 'LOAD_FAILED';
}

/**
 * Coordinates abortable async Jellyfin and player side effects (capabilities reporting,
 * PlayNow/PlayNext/PlayLast item resolution, Shuffle, InstantMix, PlaybackInfo, photo preload,
 * and CAF loadMedia) with strict AbortSignal and session-generation fencing.
 */
export class AsyncEffectRunners {
    private activeLoadAbort: AbortController | null = null;
    private capabilitiesAbort: AbortController | null = null;
    private capabilitiesGeneration = 0;
    private readonly deps: AsyncEffectRunnerDeps;
    private photoPrefetchController: AbortController | null = null;
    private readonly queueResolutionAborts = new Set<AbortController>();

    /**
     * Construct an AsyncEffectRunners instance.
     * @param deps - Injected runtime ports, resolvers, and state accessors.
     */
    public constructor(deps: AsyncEffectRunnerDeps) {
        this.deps = deps;
    }

    /**
     * Cancel any in-flight media load / PlayNow / Shuffle / InstantMix fetch.
     */
    public readonly cancelActiveLoad = (): void => {
        this.activeLoadAbort?.abort();
        this.activeLoadAbort = null;
    };

    /**
     * Cancel all in-flight PlayNext / PlayLast background queue item resolutions.
     */
    public readonly cancelQueueResolutions = (): void => {
        for (const controller of this.queueResolutionAborts) {
            controller.abort();
        }

        this.queueResolutionAborts.clear();
    };

    /**
     * Cancel any in-flight photo image preload.
     */
    public readonly cancelPhotoPrefetch = (): void => {
        this.photoPrefetchController?.abort();
        this.photoPrefetchController = null;
    };

    /**
     * Abort every in-flight async runner during disposal or shutdown.
     */
    public readonly dispose = (): void => {
        this.cancelActiveLoad();
        this.cancelQueueResolutions();
        this.cancelPhotoPrefetch();
        this.capabilitiesAbort?.abort();
        this.capabilitiesAbort = null;
    };

    /**
     * Preload a photo URL with AbortSignal cancellation, dispatching PhotoLoaded or PlaybackResolutionFailed for active loading photos.
     * @param url - Photo image URL to preload.
     * @param expectedItemId - Active loading photo item ID, or null for silent background prefetch.
     */
    public readonly prefetchPhotoUrl = (
        url: string,
        expectedItemId: string | null
    ): void => {
        this.cancelPhotoPrefetch();

        const controller = new AbortController();

        this.photoPrefetchController = controller;

        void this.runPhotoPrefetch(controller, url, expectedItemId);
    };

    /**
     * Load media on CAF PlayerManager, preserving real error diagnostics on rejection.
     * @param effect - LoadMediaOnPlayer effect payload.
     */
    public readonly runLoadMediaOnPlayer = async (
        effect: LoadMediaOnPlayerEffect
    ): Promise<void> => {
        try {
            await this.deps.castRuntime.loadMedia(effect.loadSpec);
        } catch (error) {
            if (
                !this.deps.isDisposed() &&
                this.deps.getState().loadGeneration === effect.generation
            ) {
                this.deps.dispatch({
                    currentMediaTimeSec: 0,
                    detailedErrorCode: formatLoadMediaErrorCode(error),
                    recoverable: false,
                    type: 'PlayerError'
                });
            }
        }
    };

    /**
     * Report full client capabilities to Jellyfin with AbortSignal cancellation and generation fencing
     * so superseded Authenticate calls cannot corrupt bootStage or leak requests.
     * @param client - Authenticated JellyfinClient.
     */
    public readonly runReportCapabilities = (client: JellyfinClient): void => {
        if (this.deps.getState().bootStage !== 'ready') {
            this.deps.dispatch({
                stage: 'contacting_jellyfin',
                type: 'BootStageChanged'
            });
        }

        this.capabilitiesAbort?.abort();

        const controller = new AbortController();

        this.capabilitiesAbort = controller;
        this.capabilitiesGeneration += 1;

        const generation = this.capabilitiesGeneration;

        void this.executeCapabilitiesReport(client, controller, generation);
    };

    /**
     * Resolve PlayNow, PlayNext, or PlayLast item requests with AbortSignal cancellation and session-generation fencing.
     * @param client - Authenticated JellyfinClient.
     * @param effect - ResolvePlayItems effect payload.
     */
    public readonly runResolvePlayItems = async (
        client: JellyfinClient,
        effect: ResolvePlayItemsEffect
    ): Promise<void> => {
        if (effect.mode === 'PlayNow') {
            await this.runResolvePlayNowItems(client, effect);

            return;
        }

        await this.runResolveQueueItems(client, effect);
    };

    /**
     * Resolve Shuffle items for a seed item with load-abort cancellation.
     * @param client - Authenticated JellyfinClient.
     * @param effect - ResolveShuffle effect payload.
     */
    public readonly runResolveShuffle = async (
        client: JellyfinClient,
        effect: ResolveShuffleEffect
    ): Promise<void> => {
        const signal = this.resetLoadAbort();

        try {
            const seedId = readNonEmptyString(effect.item.Id);
            const seedType = readNonEmptyString(effect.item.Type);
            const seedItem =
                seedType === undefined && seedId !== undefined
                    ? await client.getItem(seedId, signal)
                    : effect.item;
            const items = await resolveShuffleItems(client, seedItem, signal);

            if (signal.aborted || this.deps.isDisposed()) {
                return;
            }

            this.deps.dispatch({
                generation: effect.generation,
                items,
                options: effect.options,
                type: 'PlayItemsResolved'
            });
        } catch (error) {
            if (
                !isAbortError(error) &&
                !signal.aborted &&
                !this.deps.isDisposed()
            ) {
                this.deps.dispatch({
                    ...classifyFetchFailure(error, 'ShuffleFailed', false),
                    generation: effect.generation,
                    type: 'PlaybackResolutionFailed'
                });
            }
        }
    };

    /**
     * Resolve InstantMix items for a seed item with load-abort cancellation.
     * @param client - Authenticated JellyfinClient.
     * @param effect - ResolveInstantMix effect payload.
     */
    public readonly runResolveInstantMix = async (
        client: JellyfinClient,
        effect: ResolveInstantMixEffect
    ): Promise<void> => {
        const signal = this.resetLoadAbort();

        try {
            const seedId = readNonEmptyString(effect.item.Id);
            const seedType = readNonEmptyString(effect.item.Type);
            const seedItem =
                seedType === undefined && seedId !== undefined
                    ? await client.getItem(seedId, signal)
                    : effect.item;
            const result = await client.getInstantMix(seedItem, signal);

            if (signal.aborted || this.deps.isDisposed()) {
                return;
            }

            this.deps.dispatch({
                generation: effect.generation,
                items: result.Items ?? [],
                options: effect.options,
                type: 'PlayItemsResolved'
            });
        } catch (error) {
            if (
                !isAbortError(error) &&
                !signal.aborted &&
                !this.deps.isDisposed()
            ) {
                this.deps.dispatch({
                    ...classifyFetchFailure(error, 'InstantMixFailed', false),
                    generation: effect.generation,
                    type: 'PlaybackResolutionFailed'
                });
            }
        }
    };

    /**
     * Resolve full playback info for a queued item and dispatch PlaybackReady or PlaybackResolutionFailed.
     * @param client - Authenticated JellyfinClient.
     * @param effect - ResolvePlayback effect payload.
     */
    public readonly runResolvePlayback = async (
        client: JellyfinClient,
        effect: ResolvePlaybackEffect
    ): Promise<void> => {
        const signal = this.resetLoadAbort();
        const state = this.deps.getState();
        const resolvedEvent = await resolvePlaybackForItem({
            allowBitrateRefresh: state.session.itemId === null,
            bitrateResolver: this.deps.bitrateResolver,
            capabilities: this.deps.getCapabilities(),
            client,
            generation: effect.generation,
            getCapabilityOverrides: this.deps.getEffectiveCapabilityOverrides,
            getCurrentTimeSec: (): number =>
                this.deps.castRuntime.getCurrentTimeSec(),
            getMaxBitrateOverride: this.deps.getEffectiveMaxBitrateOverride,
            isCurrentGeneration: (): boolean =>
                !this.deps.isDisposed() &&
                this.deps.getState().loadGeneration === effect.generation,
            item: effect.item,
            maxBitrateOverride: this.deps.getEffectiveMaxBitrateOverride(),
            options: effect.options,
            playbackRate: state.playbackRate,
            signal,
            skipItemLookup: effect.skipItemLookup,
            waitForPreferences: (sig): Promise<void> =>
                this.deps.mediaEnricher.waitForPreferences(sig)
        });

        if (resolvedEvent !== null && !this.deps.isDisposed()) {
            this.deps.dispatch(resolvedEvent);
        }
    };

    /**
     * Cancel and replace the active media-load AbortController.
     * @returns Fresh AbortSignal for the new load generation.
     */
    private resetLoadAbort(): AbortSignal {
        this.activeLoadAbort?.abort();
        this.activeLoadAbort = new AbortController();

        return this.activeLoadAbort.signal;
    }

    /**
     * Resolve a PlayNow item request with active-load abort and generation fencing.
     * @param client - Authenticated JellyfinClient.
     * @param effect - ResolvePlayItems effect payload with PlayNow mode.
     */
    private async runResolvePlayNowItems(
        client: JellyfinClient,
        effect: ResolvePlayItemsEffect
    ): Promise<void> {
        const signal = this.resetLoadAbort();
        const enableCinemaIntros =
            this.deps.getState().preferences.enableCinemaIntros;

        try {
            const { cinemaIntroCount, items } =
                await resolveRequestedItemsWithMeta(
                    client,
                    effect.options.items,
                    true,
                    signal,
                    enableCinemaIntros
                );

            if (
                signal.aborted ||
                this.deps.isDisposed() ||
                this.deps.getState().loadGeneration !== effect.generation
            ) {
                return;
            }

            this.deps.dispatch({
                cinemaIntroCount,
                generation: effect.generation,
                items,
                options: effect.options,
                type: 'PlayItemsResolved'
            });
        } catch (error) {
            if (
                isAbortError(error) ||
                signal.aborted ||
                this.deps.isDisposed()
            ) {
                return;
            }

            this.deps.dispatch({
                ...classifyFetchFailure(error, 'ItemResolutionFailed', false),
                generation: effect.generation,
                type: 'PlaybackResolutionFailed'
            });
        }
    }

    /**
     * Resolve a PlayNext or PlayLast item request with dedicated AbortController and session-generation fencing.
     * @param client - Authenticated JellyfinClient.
     * @param effect - ResolvePlayItems effect payload with PlayNext or PlayLast mode.
     */
    private async runResolveQueueItems(
        client: JellyfinClient,
        effect: ResolvePlayItemsEffect
    ): Promise<void> {
        const initialState = this.deps.getState();
        const startedActive = initialState.phase !== 'idle';
        const expectedAuth = client.auth;
        const controller = new AbortController();

        this.queueResolutionAborts.add(controller);

        const { signal } = controller;

        let items: readonly JellyfinItem[];

        try {
            items = (
                await resolveRequestedItemsWithMeta(
                    client,
                    effect.options.items,
                    false,
                    signal,
                    initialState.preferences.enableCinemaIntros
                )
            ).items;
        } catch {
            return;
        } finally {
            this.queueResolutionAborts.delete(controller);
        }

        if (signal.aborted || this.deps.isDisposed()) {
            return;
        }

        const currentState = this.deps.getState();

        if (
            currentState.loadGeneration !== effect.generation ||
            !areAuthContextsEqual(currentState.auth, expectedAuth) ||
            (startedActive && currentState.phase === 'idle')
        ) {
            return;
        }

        this.deps.dispatch({
            items,
            type:
                effect.mode === 'PlayNext'
                    ? 'QueueItemsInsertedNext'
                    : 'QueueItemsAppended'
        });
    }

    /**
     * Async implementation of Jellyfin capability reporting with strict abort and generation guards.
     * @param client - Authenticated JellyfinClient.
     * @param controller - Dedicated AbortController for this capability report.
     * @param generation - Monotonic capability report generation.
     */
    private async executeCapabilitiesReport(
        client: JellyfinClient,
        controller: AbortController,
        generation: number
    ): Promise<void> {
        const { signal } = controller;
        const isCurrent = (): boolean =>
            !signal.aborted &&
            !this.deps.isDisposed() &&
            this.capabilitiesGeneration === generation;

        try {
            let bitrate: number;

            try {
                bitrate = await this.deps.bitrateResolver.resolve({
                    allowRefresh: this.deps.getState().session.itemId === null,
                    client,
                    maxBitrateOverride:
                        this.deps.getEffectiveMaxBitrateOverride(),
                    signal
                });
            } catch {
                return;
            }

            if (!isCurrent()) {
                return;
            }

            const deviceProfile = buildDeviceProfile(
                this.deps.getCapabilities(),
                bitrate,
                resolvePlaybackOverrides(this.deps.getState().preferences)
            );

            try {
                await client.postFullCapabilities(
                    {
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
                    },
                    signal
                );
            } catch {
                return;
            }
        } finally {
            if (this.capabilitiesAbort === controller) {
                this.capabilitiesAbort = null;
            }

            if (isCurrent() && this.deps.getState().bootStage !== 'ready') {
                this.deps.dispatch({
                    stage: 'ready',
                    type: 'BootStageChanged'
                });
            }
        }
    }

    /**
     * Execute an async photo preload and dispatch the resulting FSM transition when still active.
     * @param controller - Dedicated AbortController for this photo preload.
     * @param url - Photo URL to preload.
     * @param expectedItemId - Expected loading photo item ID or null for background prefetch.
     */
    private async runPhotoPrefetch(
        controller: AbortController,
        url: string,
        expectedItemId: string | null
    ): Promise<void> {
        let loadedUrl: string | null;

        try {
            loadedUrl = await this.deps.renderer.preloadImage(
                url,
                controller.signal
            );
        } catch {
            loadedUrl = null;
        }

        if (this.photoPrefetchController === controller) {
            this.photoPrefetchController = null;
        }

        if (
            this.deps.isDisposed() ||
            controller.signal.aborted ||
            expectedItemId === null
        ) {
            return;
        }

        const state = this.deps.getState();

        if (
            state.phase !== 'loading' ||
            state.session.itemId !== expectedItemId
        ) {
            return;
        }

        if (loadedUrl !== null) {
            this.deps.dispatch({
                itemId: expectedItemId,
                type: 'PhotoLoaded'
            });

            return;
        }

        this.deps.dispatch({
            errorCode: 'PhotoLoadFailed',
            generation: state.loadGeneration,
            httpStatus: 404,
            isConnectionError: false,
            type: 'PlaybackResolutionFailed'
        });
    }
}
