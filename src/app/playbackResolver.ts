import type { DeviceCapabilitiesSnapshot } from '../cast/capabilityProbe';
import {
    applyCapabilityOverrides,
    buildDeviceProfile
} from '../domain/deviceProfile';
import {
    buildStreamInfo,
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
import type { JellyfinItem, PlaybackInfoRequest } from '../jellyfin/types';

export const BITRATE_CACHE_TTL_MS = 600_000;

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
    if (!signal) {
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
 * Create a device-level adaptive bitrate resolver with 600s caching and probe deduplication.
 * Individual playback AbortSignals never abort the shared bitrate probe.
 * @param getMaxDefaultBitrate - Accessor returning the current hardware capability bitrate ceiling in bits per second.
 * @param nowMs - Clock function returning current epoch milliseconds.
 * @returns Immutable BitrateResolver handle.
 */
export function createBitrateResolver(
    getMaxDefaultBitrate: () => number,
    nowMs: () => number
): BitrateResolver {
    let cachedBitrate = 0;
    let cachedBitrateAtMs = 0;
    let cachedServerAddress = '';
    let pendingProbe: Promise<number> | null = null;
    let pendingServerAddress = '';
    let probeGeneration = 0;

    /**
     * Resolve effective streaming bitrate honoring sender override, idle-only refresh, server-scoped cache, and shared probe.
     * @param params - Client, optional override, refresh policy, and optional caller AbortSignal.
     * @returns Effective bitrate ceiling in bits per second.
     */
    async function resolve(params: BitrateResolveParams): Promise<number> {
        if (params.signal?.aborted) {
            throw createAbortError();
        }

        if (
            params.maxBitrateOverride != null &&
            params.maxBitrateOverride > 0
        ) {
            return params.maxBitrateOverride;
        }

        const maxDefaultBitrate = getMaxDefaultBitrate();
        const { client } = params;

        if (!client) {
            return maxDefaultBitrate;
        }

        const serverAddress = client.auth.serverAddress;
        const allowRefresh = params.allowRefresh ?? true;

        if (cachedBitrate > 0 && cachedServerAddress === serverAddress) {
            const cacheFresh =
                nowMs() - cachedBitrateAtMs < BITRATE_CACHE_TTL_MS;

            if (!allowRefresh || cacheFresh) {
                return Math.min(cachedBitrate, maxDefaultBitrate);
            }
        }

        if (pendingProbe === null || pendingServerAddress !== serverAddress) {
            const currentGeneration = probeGeneration + 1;

            probeGeneration = currentGeneration;
            pendingServerAddress = serverAddress;
            pendingProbe = (async (): Promise<number> => {
                try {
                    const measured = await client.detectBitrate(
                        undefined,
                        maxDefaultBitrate
                    );

                    if (probeGeneration === currentGeneration) {
                        cachedBitrate = measured;
                        cachedBitrateAtMs = nowMs();
                        cachedServerAddress = serverAddress;
                    }

                    return Math.min(measured, maxDefaultBitrate);
                } catch {
                    return maxDefaultBitrate;
                } finally {
                    if (probeGeneration === currentGeneration) {
                        pendingProbe = null;
                    }
                }
            })();
        }

        return raceWithAbort(pendingProbe, params.signal);
    }

    return Object.freeze({ resolve });
}

/**
 * Suppress unhandled promise rejections for background or concurrently started promises.
 * @param promise - Promise whose rejection should not surface as unhandled.
 */
async function suppressUnhandledRejection(
    promise: Promise<unknown>
): Promise<void> {
    try {
        await promise;
    } catch {
        return;
    }
}

/**
 * Resolve full item metadata, PlaybackInfo, and optional LiveStream for a queued item.
 * @param params - Playback resolution dependencies, options, and cancellation signal.
 * @returns Frozen PlaybackReady or PlaybackResolutionFailed event, or null when aborted/stale.
 */
export async function resolvePlaybackForItem(
    params: PlaybackResolutionParams
): Promise<ReceiverEvent | null> {
    if (!params.item.Id) {
        return null;
    }

    const isStale = (): boolean =>
        params.signal.aborted || !params.isCurrentGeneration();

    try {
        const hasInitialBitrateOverride =
            params.maxBitrateOverride != null && params.maxBitrateOverride > 0;
        const itemPromise = params.skipItemLookup
            ? Promise.resolve(params.item)
            : params.client.getItem(params.item.Id, params.signal);
        const bitratePromise = hasInitialBitrateOverride
            ? null
            : params.bitrateResolver.resolve({
                  allowRefresh: params.allowBitrateRefresh,
                  client: params.client,
                  maxBitrateOverride: null,
                  signal: params.signal
              });
        const prefsPromise = params.waitForPreferences
            ? params.waitForPreferences(params.signal)
            : Promise.resolve();

        void suppressUnhandledRejection(itemPromise);

        if (bitratePromise !== null) {
            void suppressUnhandledRejection(bitratePromise);
        }

        await prefsPromise;

        if (isStale()) {
            return null;
        }

        const resolvedOverrides = params.getCapabilityOverrides
            ? params.getCapabilityOverrides()
            : (params.capabilityOverrides ?? EMPTY_CAPABILITY_OVERRIDES);
        const resolvedMaxBitrateOverride = params.getMaxBitrateOverride
            ? params.getMaxBitrateOverride()
            : params.maxBitrateOverride;
        let effectiveMaxBitrate: number;
        let fullItem: JellyfinItem;

        if (
            resolvedMaxBitrateOverride != null &&
            resolvedMaxBitrateOverride > 0
        ) {
            fullItem = await itemPromise;
            effectiveMaxBitrate = resolvedMaxBitrateOverride;
        } else {
            const activeBitratePromise =
                bitratePromise ??
                params.bitrateResolver.resolve({
                    allowRefresh: params.allowBitrateRefresh,
                    client: params.client,
                    maxBitrateOverride: null,
                    signal: params.signal
                });

            [fullItem, effectiveMaxBitrate] = await Promise.all([
                itemPromise,
                activeBitratePromise
            ]);
        }

        if (isStale()) {
            return null;
        }

        const effectiveCapabilities = applyCapabilityOverrides(
            params.capabilities,
            resolvedOverrides
        );
        const deviceProfile = buildDeviceProfile(
            params.capabilities,
            effectiveMaxBitrate,
            resolvedOverrides
        );
        const playbackRequest: PlaybackInfoRequest = {
            ...(params.options.audioStreamIndex != null
                ? { AudioStreamIndex: params.options.audioStreamIndex }
                : {}),
            DeviceProfile: deviceProfile,
            ...(params.options.forceTranscode
                ? { EnableDirectPlay: false, EnableDirectStream: false }
                : {}),
            ...(params.options.liveStreamId
                ? { LiveStreamId: params.options.liveStreamId }
                : {}),
            MaxStreamingBitrate: effectiveMaxBitrate,
            ...(params.options.mediaSourceId
                ? { MediaSourceId: params.options.mediaSourceId }
                : {}),
            StartTimeTicks: params.options.startPositionTicks ?? 0,
            ...(params.options.subtitleStreamIndex != null
                ? { SubtitleStreamIndex: params.options.subtitleStreamIndex }
                : {})
        };

        const resolvedItemId = fullItem.Id ?? params.item.Id;
        const playbackInfo = await params.client.getPlaybackInfo(
            resolvedItemId,
            playbackRequest,
            params.signal
        );

        if (isStale()) {
            return null;
        }

        if (playbackInfo.ErrorCode) {
            return Object.freeze({
                errorCode: playbackInfo.ErrorCode,
                generation: params.generation,
                isConnectionError: false,
                type: 'PlaybackResolutionFailed'
            });
        }

        const chosenSource = selectOptimalMediaSource(
            playbackInfo.MediaSources ?? [],
            params.options.mediaSourceId
        );

        if (!chosenSource || !playbackInfo.PlaySessionId) {
            return Object.freeze({
                errorCode: 'NoCompatibleStream',
                generation: params.generation,
                isConnectionError: false,
                type: 'PlaybackResolutionFailed'
            });
        }

        let playableSource = chosenSource;

        if (chosenSource.RequiresOpening) {
            const liveRes = await params.client.openLiveStream(
                {
                    AudioStreamIndex: params.options.audioStreamIndex ?? null,
                    DeviceProfile: deviceProfile,
                    ItemId: resolvedItemId,
                    MaxStreamingBitrate: effectiveMaxBitrate,
                    OpenToken: chosenSource.OpenToken,
                    PlaySessionId: playbackInfo.PlaySessionId,
                    StartTimeTicks: params.options.startPositionTicks ?? 0,
                    SubtitleStreamIndex:
                        params.options.subtitleStreamIndex ?? null
                },
                params.signal
            );

            if (isStale()) {
                return null;
            }

            if (liveRes.MediaSource) {
                playableSource = normalizeMediaSource(liveRes.MediaSource);
            }
        }

        const streamInfo = buildStreamInfo(
            fullItem,
            playableSource,
            params.options.startPositionTicks ?? null,
            params.client.auth.serverAddress,
            params.client.auth.accessToken
        );
        const loadSpec = buildMediaLoadSpec(
            playbackInfo.PlaySessionId,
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
