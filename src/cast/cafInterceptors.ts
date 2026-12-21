import { isRecord } from '../domain/guards';
import {
    isQueuePlaceholderMedia,
    parseSessionTransferState
} from './cafMetadata';
import type { CastInterceptorHandlers } from './types';

interface CafInterceptorMap {
    readonly EDIT_AUDIO_TRACKS: framework.messages.EditAudioTracksRequestData;
    readonly EDIT_TRACKS_INFO: framework.messages.EditTracksInfoRequestData;
    readonly LOAD: framework.messages.LoadRequestData;
    readonly QUEUE_UPDATE: framework.messages.QueueUpdateRequestData;
    readonly RESUME_SESSION: framework.messages.ResumeSessionRequestData;
    readonly SEEK: framework.messages.SeekRequestData;
    readonly SESSION_STATE: framework.messages.StoreSessionResponseData;
    readonly SET_PLAYBACK_RATE: framework.messages.SetPlaybackRateRequestData;
    readonly STOP: framework.messages.RequestData;
}

interface CafInterceptorHost {
    readonly setMessageInterceptor: <K extends keyof CafInterceptorMap>(
        type: K,
        interceptor:
            | ((request: CafInterceptorMap[K]) => CafInterceptorMap[K] | null)
            | null
    ) => void;
}

interface MutableSessionStateLike {
    customData?: unknown;
}

export interface CafInterceptorDeps {
    readonly clearQueuePlaceholders: (removeCurrent: boolean) => void;
    readonly isHandlingLocalRateRequest: () => boolean;
    readonly playerManager: unknown;
    readonly readNormalizedPlaybackRate: () => number;
}

/**
 * Narrow an unknown CAF PlayerManager candidate to a typed CafInterceptorHost.
 * @param value - Candidate CAF PlayerManager instance.
 * @returns True when value exposes a callable setMessageInterceptor method.
 */
function isCafInterceptorHost(value: unknown): value is CafInterceptorHost {
    return (
        isRecord(value) && typeof value['setMessageInterceptor'] === 'function'
    );
}

/**
 * Narrow an unknown CAF SessionState object to a mutable record supporting customData.
 * @param value - Untrusted sessionState field.
 * @returns True when value is a non-null, non-array object.
 */
function isMutableSessionState(
    value: unknown
): value is MutableSessionStateLike {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Resolve the requested target playback rate from absolute or relative CAF request fields.
 * @param request - Incoming CAF SetPlaybackRateRequestData.
 * @param readNormalizedPlaybackRate - Reader for the current player rate.
 * @returns Positive finite target playback rate, or undefined when invalid.
 */
function resolveRequestedPlaybackRate(
    request: framework.messages.SetPlaybackRateRequestData,
    readNormalizedPlaybackRate: () => number
): number | undefined {
    if (
        typeof request.playbackRate === 'number' &&
        Number.isFinite(request.playbackRate) &&
        request.playbackRate > 0
    ) {
        return request.playbackRate;
    }

    if (
        typeof request.relativePlaybackRate === 'number' &&
        Number.isFinite(request.relativePlaybackRate) &&
        request.relativePlaybackRate > 0
    ) {
        return readNormalizedPlaybackRate() * request.relativePlaybackRate;
    }

    return undefined;
}

/**
 * Register CAF Stream Transfer SESSION_STATE and RESUME_SESSION interceptors.
 * @param host - Typed CAF interceptor host.
 * @param handlers - Domain interceptor callbacks.
 */
function installSessionTransferInterceptors(
    host: CafInterceptorHost,
    handlers: CastInterceptorHandlers
): void {
    const { MessageType } = cast.framework.messages;

    host.setMessageInterceptor(MessageType.SESSION_STATE, (response) => {
        const transferState = handlers.onStoreSession?.();
        const rawSessionState: unknown = response.sessionState;

        if (
            transferState !== undefined &&
            transferState !== null &&
            isMutableSessionState(rawSessionState)
        ) {
            const existingCustomData: unknown = rawSessionState.customData;

            rawSessionState.customData = {
                ...(isRecord(existingCustomData) ? existingCustomData : {}),
                jellyfinTransfer: transferState
            };
        }

        return response;
    });

    host.setMessageInterceptor(MessageType.RESUME_SESSION, (request) => {
        const rawSessionState: unknown = request.sessionState;
        const customData: unknown = isRecord(rawSessionState)
            ? rawSessionState['customData']
            : undefined;

        if (isRecord(customData)) {
            const transferState = parseSessionTransferState(
                customData['jellyfinTransfer']
            );

            if (
                transferState !== null &&
                handlers.onResumeSession?.(transferState) === true
            ) {
                return null;
            }
        }

        return request;
    });
}

/**
 * Register CAF track, rate, stop, and queue interceptors.
 * @param host - Typed CAF interceptor host.
 * @param deps - Runtime helper dependencies.
 * @param handlers - Domain interceptor callbacks.
 */
function installMediaControlInterceptors(
    host: CafInterceptorHost,
    deps: CafInterceptorDeps,
    handlers: CastInterceptorHandlers
): void {
    const { MessageType } = cast.framework.messages;

    host.setMessageInterceptor(MessageType.EDIT_TRACKS_INFO, (request) => {
        const ids = request.activeTrackIds ?? [];

        return handlers.onEditTracksInfo(ids) ? null : request;
    });

    host.setMessageInterceptor(MessageType.EDIT_AUDIO_TRACKS, (request) =>
        handlers.onEditAudioTracks?.(request.language) === true ? null : request
    );

    host.setMessageInterceptor(MessageType.SET_PLAYBACK_RATE, (request) => {
        if (deps.isHandlingLocalRateRequest()) {
            return request;
        }

        const targetRate = resolveRequestedPlaybackRate(
            request,
            deps.readNormalizedPlaybackRate
        );

        return targetRate !== undefined &&
            handlers.onSetPlaybackRate?.(targetRate) === true
            ? null
            : request;
    });

    host.setMessageInterceptor(MessageType.STOP, (request) => {
        handlers.onStop();

        return request;
    });

    host.setMessageInterceptor(MessageType.QUEUE_UPDATE, (request) => {
        const jump = request.jump ?? 0;

        return jump !== 0 && handlers.onQueueJump(jump) ? null : request;
    });
}

/**
 * Install all native CAF PlayerManager message interceptors using typed direct invocation.
 * @param deps - Runtime dependencies bound to the CAF PlayerManager.
 * @param handlers - Domain interceptor callbacks.
 * @returns Cleanup callback clearing every installed CAF interceptor.
 */
export function installCafInterceptors(
    deps: CafInterceptorDeps,
    handlers: CastInterceptorHandlers
): () => void {
    const rawPlayerManager: unknown = deps.playerManager;

    if (!isCafInterceptorHost(rawPlayerManager)) {
        return (): void => undefined;
    }

    const host = rawPlayerManager;
    const { MessageType } = cast.framework.messages;

    host.setMessageInterceptor(MessageType.LOAD, (request) => {
        if (isQueuePlaceholderMedia(request.media)) {
            deps.clearQueuePlaceholders(false);

            return null;
        }

        return request;
    });

    host.setMessageInterceptor(MessageType.SEEK, (request) =>
        request.currentTime !== undefined &&
        handlers.onSeek(request.currentTime)
            ? null
            : request
    );

    installMediaControlInterceptors(host, deps, handlers);
    installSessionTransferInterceptors(host, handlers);

    return (): void => {
        host.setMessageInterceptor(MessageType.LOAD, null);
        host.setMessageInterceptor(MessageType.SEEK, null);
        host.setMessageInterceptor(MessageType.EDIT_TRACKS_INFO, null);
        host.setMessageInterceptor(MessageType.EDIT_AUDIO_TRACKS, null);
        host.setMessageInterceptor(MessageType.SET_PLAYBACK_RATE, null);
        host.setMessageInterceptor(MessageType.SESSION_STATE, null);
        host.setMessageInterceptor(MessageType.RESUME_SESSION, null);
        host.setMessageInterceptor(MessageType.STOP, null);
        host.setMessageInterceptor(MessageType.QUEUE_UPDATE, null);
    };
}
