import type { DeviceCapabilitiesSnapshot } from '../cast/capabilityProbe';
import {
    applyCapabilityOverrides,
    buildDeviceProfile
} from '../domain/deviceProfile';
import { ignorePromiseErrors, readNonEmptyString } from '../domain/guards';
import {
    buildStreamInfo,
    hasStreamPath,
    normalizeMediaSource,
    selectOptimalMediaSource
} from '../domain/mediaSource';
import { buildMediaLoadSpec } from '../domain/metadata';
import {
    EMPTY_CAPABILITY_OVERRIDES,
    type CapabilityOverrides
} from '../domain/recovery';
import type { PlayOptions, ReceiverEvent } from '../domain/state';
import {
    JellyfinHttpError,
    JellyfinTimeoutError,
    type JellyfinClient
} from '../jellyfin/client';
import type {
    DeviceProfile,
    JellyfinItem,
    MediaSourceInfo,
    PlaybackInfoRequest
} from '../jellyfin/types';

export const BITRATE_CACHE_TTL_MS = 600_000;
export const BITRATE_FAILURE_COOLDOWN_MS = 60_000;

export interface BitrateResolveParams {
    readonly allowRefresh?: boolean;
    readonly client: JellyfinClient | null;
    readonly maxBitrateOverride: number | null;
    readonly signal?: AbortSignal;
}

export interface BitrateResolver {
    readonly resolve: (params: BitrateResolveParams) => Promise<number>;
}

export interface PlaybackResolutionParams {
    readonly allowBitrateRefresh?: boolean;
    readonly allowOpenLiveStream?: boolean;
    readonly bitrateResolver: BitrateResolver;
    readonly capabilities: DeviceCapabilitiesSnapshot;
    readonly capabilityOverrides?: CapabilityOverrides;
    readonly client: JellyfinClient;
    readonly generation: number;
    readonly getCapabilityOverrides?: () => CapabilityOverrides;
    readonly getCurrentTimeSec: () => number;
    readonly getMaxBitrateOverride?: () => number | null;
    readonly isCurrentGeneration: () => boolean;
    readonly item: JellyfinItem;
    readonly maxBitrateOverride: number | null;
    readonly options: PlayOptions;
    readonly playbackRate?: number;
    readonly signal: AbortSignal;
    readonly skipItemLookup: boolean;
    readonly waitForPreferences?: (signal?: AbortSignal) => Promise<void>;
}

export interface FetchFailureClassification {
    readonly errorCode: string;
    readonly httpStatus?: number;
    readonly isConnectionError: boolean;
    readonly isTimeout?: boolean;
}

interface ResolvedInputs {
    readonly capabilityOverrides: CapabilityOverrides;
    readonly effectiveMaxBitrate: number;
    readonly fullItem: JellyfinItem;
}

interface LiveStreamOpenContext {
    readonly chosenSource: MediaSourceInfo;
    readonly deviceProfile: DeviceProfile;
    readonly effectiveMaxBitrate: number;
    readonly fullItem: JellyfinItem;
    readonly isStale: () => boolean;
    readonly params: PlaybackResolutionParams;
    readonly playSessionId: string;
    readonly resolvedItemId: string;
    readonly versions: readonly MediaSourceInfo[];
}

/**
 * Classify an async Jellyfin fetch failure into a structured PlaybackResolutionFailed payload.
 * @param error - Unknown caught error from a Jellyfin client request.
 * @param fallbackErrorCode - Error code used when the failure is not a request timeout.
 * @param defaultConnectionError - Fallback connection-error flag for unrecognized Error instances.
 * @returns Frozen FetchFailureClassification preserving timeout, HTTP status, and transport flags.
 */
export function classifyFetchFailure(
    error: unknown,
    fallbackErrorCode: string,
    defaultConnectionError: boolean
): FetchFailureClassification {
    if (error instanceof JellyfinTimeoutError) {
        return Object.freeze({
            errorCode: 'ConnectionTimedOut',
            isConnectionError: true,
            isTimeout: true
        });
    }

    if (error instanceof JellyfinHttpError) {
        return Object.freeze({
            errorCode: fallbackErrorCode,
            httpStatus: error.status,
            isConnectionError: false
        });
    }

    if (error instanceof TypeError) {
        return Object.freeze({
            errorCode: fallbackErrorCode,
            isConnectionError: true
        });
    }

    return Object.freeze({
        errorCode: fallbackErrorCode,
        isConnectionError: defaultConnectionError
    });
}

/**
 * Create a standardized AbortError instance for cancelled async operations.
 * @returns Error with name set to AbortError.
 */
export function createAbortError(): Error {
    const error = new Error('Aborted');

    error.name = 'AbortError';

    return error;
}

/**
 * Check whether an error originated from an AbortController cancellation.
 * @param error - Unknown caught error.
 * @returns True when the error represents an abort cancellation.
 */
export function isAbortError(error: unknown): boolean {
    return (
        error instanceof Error &&
        (error.name === 'AbortError' || error.message === 'Aborted')
    );
}

/**
 * Race a shared non-abortable promise against an individual caller's AbortSignal.
 * Detaches the abort listener once either settles so no listeners leak.
 * @param promise - Shared promise to await.
 * @param signal - Optional caller-specific AbortSignal.
 * @returns Resolved value of the shared promise unless aborted first.
 */
export async function raceWithAbort<T>(
    promise: Promise<T>,
    signal?: AbortSignal
): Promise<T> {
    if (signal === undefined) {
        return promise;
    }

    if (signal.aborted) {
        throw createAbortError();
    }

    const listeners: (() => void)[] = [];
    const abortPromise = new Promise<never>((_resolve, reject) => {
        const onAbort = (): void => {
            reject(createAbortError());
        };

        signal.addEventListener('abort', onAbort, { once: true });
        listeners.push(onAbort);
    });

    try {
        return await Promise.race([promise, abortPromise]);
    } finally {
        for (const listener of listeners) {
            signal.removeEventListener('abort', listener);
        }
    }
}

/**
 * Device-level adaptive bitrate resolver with 600s positive caching, 60s negative cooldown on failed probes,
 * server-scoped invalidation, and shared probe deduplication.
 */
export class AdaptiveBitrateResolver implements BitrateResolver {
    private cachedBitrate = 0;
    private cachedBitrateAtMs = 0;
    private cachedServerAddress = '';
    private failedProbeAtMs = 0;
    private failedServerAddress = '';
    private readonly getMaxDefaultBitrate: () => number;
    private readonly nowMs: () => number;
    private pendingProbe: Promise<number> | null = null;
    private pendingServerAddress = '';
    private probeGeneration = 0;

    /**
     * Construct an AdaptiveBitrateResolver.
     * @param getMaxDefaultBitrate - Accessor returning current hardware capability bitrate ceiling in bps.
     * @param nowMs - Clock function returning current epoch milliseconds.
     */
    public constructor(
        getMaxDefaultBitrate: () => number,
        nowMs: () => number
    ) {
        this.getMaxDefaultBitrate = getMaxDefaultBitrate;
        this.nowMs = nowMs;
    }

    /**
     * Resolve effective streaming bitrate honoring sender override, idle-only refresh,
     * server-scoped positive cache, failed-probe cooldown, and shared probe deduplication.
     * @param params - Client, optional override, refresh policy, and optional caller AbortSignal.
     * @returns Effective bitrate ceiling in bits per second.
     */
    public readonly resolve = async (
        params: BitrateResolveParams
    ): Promise<number> => {
        if (params.signal?.aborted === true) {
            throw createAbortError();
        }

        if (
            params.maxBitrateOverride !== null &&
            params.maxBitrateOverride > 0
        ) {
            return params.maxBitrateOverride;
        }

        const maxDefaultBitrate = this.getMaxDefaultBitrate();
        const { client } = params;

        if (client === null) {
            return maxDefaultBitrate;
        }

        const serverAddress = client.auth.serverAddress;
        const allowRefresh = params.allowRefresh ?? true;
        const cached = this.tryReadCachedBitrate(
            serverAddress,
            allowRefresh,
            maxDefaultBitrate
        );

        if (cached !== null) {
            return cached;
        }

        if (this.isInFailureCooldown(serverAddress)) {
            return maxDefaultBitrate;
        }

        const probePromise = this.ensureProbe(
            client,
            serverAddress,
            maxDefaultBitrate
        );

        return raceWithAbort(probePromise, params.signal);
    };

    /**
     * Check whether a fresh or active-stream cached bitrate can satisfy the request immediately.
     * @param serverAddress - Active Jellyfin server URL.
     * @param allowRefresh - True when idle refreshes after TTL expiry are permitted.
     * @param maxDefaultBitrate - Current hardware capability ceiling.
     * @returns Cached bitrate clamped to ceiling, or null when a probe is required.
     */
    private tryReadCachedBitrate(
        serverAddress: string,
        allowRefresh: boolean,
        maxDefaultBitrate: number
    ): number | null {
        if (
            this.cachedBitrate <= 0 ||
            this.cachedServerAddress !== serverAddress
        ) {
            return null;
        }

        const cacheFresh =
            this.nowMs() - this.cachedBitrateAtMs < BITRATE_CACHE_TTL_MS;

        if (!allowRefresh || cacheFresh) {
            return Math.min(this.cachedBitrate, maxDefaultBitrate);
        }

        return null;
    }

    /**
     * Check whether a recent failed BitrateTest probe for this server is still within negative-cache cooldown.
     * @param serverAddress - Active Jellyfin server URL.
     * @returns True when re-probing should be suppressed during cooldown.
     */
    private isInFailureCooldown(serverAddress: string): boolean {
        return (
            this.failedServerAddress === serverAddress &&
            this.failedProbeAtMs > 0 &&
            this.nowMs() - this.failedProbeAtMs < BITRATE_FAILURE_COOLDOWN_MS
        );
    }

    /**
     * Start or reuse the single shared in-flight BitrateTest probe for a server.
     * @param client - Active JellyfinClient.
     * @param serverAddress - Active Jellyfin server URL.
     * @param maxDefaultBitrate - Hardware bitrate ceiling in bps.
     * @returns Shared probe promise resolving to effective bitrate.
     */
    private ensureProbe(
        client: JellyfinClient,
        serverAddress: string,
        maxDefaultBitrate: number
    ): Promise<number> {
        if (
            this.pendingProbe !== null &&
            this.pendingServerAddress === serverAddress
        ) {
            return this.pendingProbe;
        }

        const currentGeneration = this.probeGeneration + 1;

        this.probeGeneration = currentGeneration;
        this.pendingServerAddress = serverAddress;

        const probeTask = this.runSharedProbe(
            client,
            serverAddress,
            maxDefaultBitrate,
            currentGeneration
        );

        this.pendingProbe = probeTask;

        return probeTask;
    }

    /**
     * Execute the shared BitrateTest request, updating positive cache on success or negative cooldown on failure.
     * @param client - Active JellyfinClient.
     * @param serverAddress - Target Jellyfin server URL.
     * @param maxDefaultBitrate - Hardware bitrate ceiling in bps.
     * @param currentGeneration - Monotonic probe generation guard.
     * @returns Effective bitrate clamped to maxDefaultBitrate.
     */
    private async runSharedProbe(
        client: JellyfinClient,
        serverAddress: string,
        maxDefaultBitrate: number,
        currentGeneration: number
    ): Promise<number> {
        try {
            let measured: number;

            try {
                measured = await client.detectBitrate(
                    undefined,
                    maxDefaultBitrate
                );
            } catch {
                if (this.probeGeneration === currentGeneration) {
                    this.failedProbeAtMs = this.nowMs();
                    this.failedServerAddress = serverAddress;
                }

                return maxDefaultBitrate;
            }

            if (this.probeGeneration === currentGeneration) {
                this.cachedBitrate = measured;
                this.cachedBitrateAtMs = this.nowMs();
                this.cachedServerAddress = serverAddress;
                this.failedProbeAtMs = 0;
                this.failedServerAddress = '';
            }

            return Math.min(measured, maxDefaultBitrate);
        } finally {
            if (this.probeGeneration === currentGeneration) {
                this.pendingProbe = null;
            }
        }
    }
}

/**
 * Create a device-level adaptive bitrate resolver with 600s caching, 60s failure cooldown, and probe deduplication.
 * Individual playback AbortSignals never abort the shared bitrate probe.
 * @param getMaxDefaultBitrate - Accessor returning the current hardware capability bitrate ceiling in bits per second.
 * @param nowMs - Clock function returning current epoch milliseconds.
 * @returns Frozen BitrateResolver handle.
 */
export function createBitrateResolver(
    getMaxDefaultBitrate: () => number,
    nowMs: () => number
): BitrateResolver {
    const controller = new AdaptiveBitrateResolver(getMaxDefaultBitrate, nowMs);

    return Object.freeze({
        resolve: controller.resolve
    });
}

/**
 * Build a BitrateResolveParams object respecting exactOptionalPropertyTypes.
 * @param params - Playback resolution parameters.
 * @returns BitrateResolveParams for BitrateResolver.resolve.
 */
function buildBitrateResolveParams(
    params: PlaybackResolutionParams
): BitrateResolveParams {
    return {
        ...(params.allowBitrateRefresh !== undefined
            ? { allowRefresh: params.allowBitrateRefresh }
            : {}),
        client: params.client,
        maxBitrateOverride: null,
        signal: params.signal
    };
}

/**
 * Resolve item metadata, DisplayPreferences overrides, and effective streaming bitrate in parallel.
 * @param params - Playback resolution parameters.
 * @param itemId - Non-empty Jellyfin item identifier.
 * @param isStale - Freshness predicate checking abort and generation match.
 * @returns Resolved item, overrides, and effective bitrate, or null when aborted/stale.
 */
async function resolveItemAndBitrate(
    params: PlaybackResolutionParams,
    itemId: string,
    isStale: () => boolean
): Promise<ResolvedInputs | null> {
    const hasInitialBitrateOverride =
        params.maxBitrateOverride !== null && params.maxBitrateOverride > 0;
    const itemPromise = params.skipItemLookup
        ? Promise.resolve(params.item)
        : params.client.getItem(itemId, params.signal);
    const bitratePromise = hasInitialBitrateOverride
        ? null
        : params.bitrateResolver.resolve(buildBitrateResolveParams(params));
    const prefsPromise =
        params.waitForPreferences !== undefined
            ? params.waitForPreferences(params.signal)
            : Promise.resolve();

    void ignorePromiseErrors(itemPromise);

    if (bitratePromise !== null) {
        void ignorePromiseErrors(bitratePromise);
    }

    await prefsPromise;

    if (isStale()) {
        return null;
    }

    const capabilityOverrides =
        params.getCapabilityOverrides !== undefined
            ? params.getCapabilityOverrides()
            : (params.capabilityOverrides ?? EMPTY_CAPABILITY_OVERRIDES);
    const resolvedMaxBitrateOverride =
        params.getMaxBitrateOverride !== undefined
            ? params.getMaxBitrateOverride()
            : params.maxBitrateOverride;

    let effectiveMaxBitrate: number;
    let fullItem: JellyfinItem;

    if (resolvedMaxBitrateOverride !== null && resolvedMaxBitrateOverride > 0) {
        fullItem = await itemPromise;
        effectiveMaxBitrate = resolvedMaxBitrateOverride;
    } else {
        const activeBitratePromise =
            bitratePromise ??
            params.bitrateResolver.resolve(buildBitrateResolveParams(params));

        [fullItem, effectiveMaxBitrate] = await Promise.all([
            itemPromise,
            activeBitratePromise
        ]);
    }

    if (isStale()) {
        return null;
    }

    return { capabilityOverrides, effectiveMaxBitrate, fullItem };
}

/**
 * Build a Jellyfin PlaybackInfoRequest adhering strictly to exactOptionalPropertyTypes.
 * @param options - Requested PlayOptions.
 * @param deviceProfile - Negotiated DeviceProfile.
 * @param effectiveMaxBitrate - Effective streaming bitrate ceiling in bps.
 * @returns PlaybackInfoRequest payload.
 */
function buildPlaybackInfoRequest(
    options: PlayOptions,
    deviceProfile: DeviceProfile,
    effectiveMaxBitrate: number
): PlaybackInfoRequest {
    const liveStreamId = readNonEmptyString(options.liveStreamId);
    const mediaSourceId = readNonEmptyString(options.mediaSourceId);

    return {
        ...(options.audioStreamIndex !== undefined
            ? { AudioStreamIndex: options.audioStreamIndex }
            : {}),
        DeviceProfile: deviceProfile,
        ...(options.forceTranscode === true
            ? { EnableDirectPlay: false, EnableDirectStream: false }
            : {}),
        ...(liveStreamId !== undefined ? { LiveStreamId: liveStreamId } : {}),
        MaxStreamingBitrate: effectiveMaxBitrate,
        ...(mediaSourceId !== undefined
            ? { MediaSourceId: mediaSourceId }
            : {}),
        StartTimeTicks: options.startPositionTicks ?? 0,
        ...(options.subtitleStreamIndex !== undefined
            ? { SubtitleStreamIndex: options.subtitleStreamIndex }
            : {})
    };
}

/**
 * Open a Jellyfin LiveStream only for active loads, releasing stale or unusable tuner handles.
 * If the opened stream has no path, try a playable alternate without allocating another tuner.
 * @param context - LiveStream opening context and cancellation guard.
 * @returns Playable source, NoCompatibleStream if unusable, or null when stale or disallowed.
 */
async function openLiveStreamIfRequired(
    context: LiveStreamOpenContext
): Promise<MediaSourceInfo | 'NoCompatibleStream' | null> {
    const {
        chosenSource,
        deviceProfile,
        effectiveMaxBitrate,
        isStale,
        params,
        playSessionId,
        resolvedItemId
    } = context;

    if (chosenSource.RequiresOpening !== true) {
        return chosenSource;
    }

    if (params.allowOpenLiveStream === false) {
        return null;
    }

    const liveRes = await params.client.openLiveStream(
        {
            AudioStreamIndex: params.options.audioStreamIndex ?? null,
            DeviceProfile: deviceProfile,
            ItemId: resolvedItemId,
            MaxStreamingBitrate: effectiveMaxBitrate,
            ...(chosenSource.OpenToken !== undefined
                ? { OpenToken: chosenSource.OpenToken }
                : {}),
            PlaySessionId: playSessionId,
            StartTimeTicks: params.options.startPositionTicks ?? 0,
            SubtitleStreamIndex: params.options.subtitleStreamIndex ?? null
        },
        params.signal
    );
    const stale = isStale();
    const opened =
        liveRes.MediaSource !== null && liveRes.MediaSource !== undefined
            ? normalizeMediaSource(liveRes.MediaSource)
            : chosenSource;

    if (!stale && hasStreamPath(opened, context.fullItem)) {
        return opened;
    }

    const openedLiveStreamId = readNonEmptyString(
        liveRes.MediaSource?.LiveStreamId
    );

    if (openedLiveStreamId !== undefined) {
        void ignorePromiseErrors(
            params.client.closeLiveStream(openedLiveStreamId)
        );
    }

    if (stale) {
        return null;
    }

    return (
        selectOptimalMediaSource(
            context.versions.filter(
                (source) => source.RequiresOpening !== true
            ),
            params.options.mediaSourceId,
            context.fullItem
        ) ?? 'NoCompatibleStream'
    );
}

/**
 * Construct a frozen PlaybackResolutionFailed event for non-connection Jellyfin errors.
 * @param generation - Load generation tag.
 * @param errorCode - Jellyfin or domain error code string.
 * @returns Frozen PlaybackResolutionFailed ReceiverEvent.
 */
function createResolutionFailureEvent(
    generation: number,
    errorCode: string
): ReceiverEvent {
    return Object.freeze({
        errorCode,
        generation,
        isConnectionError: false,
        type: 'PlaybackResolutionFailed'
    });
}

/**
 * Construct a frozen PlaybackReady event from resolved playback metadata and stream specifications.
 * @param params - Playback resolution parameters.
 * @param playSessionId - Active Jellyfin PlaySessionId.
 * @param fullItem - Resolved full JellyfinItem.
 * @param playableSource - Selected and opened MediaSourceInfo.
 * @param effectiveCapabilities - Hardware capabilities with overrides applied.
 * @returns Frozen PlaybackReady ReceiverEvent.
 */
function buildPlaybackReadyEvent(
    params: PlaybackResolutionParams,
    playSessionId: string,
    fullItem: JellyfinItem,
    playableSource: MediaSourceInfo,
    effectiveCapabilities: DeviceCapabilitiesSnapshot
): ReceiverEvent {
    const streamInfo = buildStreamInfo(
        fullItem,
        playableSource,
        params.options.startPositionTicks ?? null,
        params.client.auth.serverAddress,
        params.client.auth.accessToken
    );
    const loadSpec = buildMediaLoadSpec(
        playSessionId,
        fullItem,
        streamInfo,
        params.client.auth.serverAddress,
        {
            displaySupported: effectiveCapabilities.displaySupported,
            dvSupported: effectiveCapabilities.dvSupported,
            hdrSupported: effectiveCapabilities.hdrSupported,
            surroundSupported: effectiveCapabilities.surroundSupported
        },
        params.playbackRate
    );

    return Object.freeze({
        currentMediaTimeSec: params.getCurrentTimeSec(),
        generation: params.generation,
        item: fullItem,
        loadSpec,
        mediaSource: playableSource,
        type: 'PlaybackReady'
    });
}

/**
 * Resolve full item metadata, PlaybackInfo, and optional LiveStream for a queued item.
 * @param params - Playback resolution dependencies, options, and cancellation signal.
 * @returns Frozen PlaybackReady or PlaybackResolutionFailed event, or null when aborted/stale.
 */
export async function resolvePlaybackForItem(
    params: PlaybackResolutionParams
): Promise<ReceiverEvent | null> {
    const itemId = readNonEmptyString(params.item.Id);

    if (itemId === undefined) {
        return null;
    }

    const isStale = (): boolean =>
        params.signal.aborted || !params.isCurrentGeneration();

    try {
        const inputs = await resolveItemAndBitrate(params, itemId, isStale);

        if (inputs === null) {
            return null;
        }

        const { capabilityOverrides, effectiveMaxBitrate, fullItem } = inputs;
        const effectiveCapabilities = applyCapabilityOverrides(
            params.capabilities,
            capabilityOverrides
        );
        const deviceProfile = buildDeviceProfile(
            params.capabilities,
            effectiveMaxBitrate,
            capabilityOverrides
        );
        const playbackRequest = buildPlaybackInfoRequest(
            params.options,
            deviceProfile,
            effectiveMaxBitrate
        );
        const resolvedItemId = readNonEmptyString(fullItem.Id) ?? itemId;
        const playbackInfo = await params.client.getPlaybackInfo(
            resolvedItemId,
            playbackRequest,
            params.signal
        );

        if (isStale()) {
            return null;
        }

        const errorCode = readNonEmptyString(playbackInfo.ErrorCode);

        if (errorCode !== undefined) {
            return createResolutionFailureEvent(params.generation, errorCode);
        }

        const versions = playbackInfo.MediaSources ?? [];
        const chosenSource = selectOptimalMediaSource(
            versions,
            params.options.mediaSourceId,
            fullItem
        );
        const playSessionId = readNonEmptyString(playbackInfo.PlaySessionId);

        if (chosenSource === null || playSessionId === undefined) {
            return createResolutionFailureEvent(
                params.generation,
                'NoCompatibleStream'
            );
        }

        const playableSource = await openLiveStreamIfRequired({
            chosenSource,
            deviceProfile,
            effectiveMaxBitrate,
            fullItem,
            isStale,
            params,
            playSessionId,
            resolvedItemId,
            versions
        });

        if (playableSource === null) {
            return null;
        }

        if (playableSource === 'NoCompatibleStream') {
            return createResolutionFailureEvent(
                params.generation,
                playableSource
            );
        }

        return buildPlaybackReadyEvent(
            params,
            playSessionId,
            fullItem,
            playableSource,
            effectiveCapabilities
        );
    } catch (error) {
        if (isAbortError(error) || isStale()) {
            return null;
        }

        const failure = classifyFetchFailure(error, 'ConnectionFailed', true);

        return Object.freeze({
            ...failure,
            generation: params.generation,
            type: 'PlaybackResolutionFailed'
        });
    }
}
