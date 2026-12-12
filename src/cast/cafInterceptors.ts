import {
    TICKS_PER_SECOND,
    type PlaybackSession
} from '../playback/playbackSession';
import { resolveSubtitleSwitchAction } from '../playback/subtitleSwitch';
import { getStreamByIndex } from '../helpers';

export interface CafInterceptorCallbacks {
    readonly getSession: () => PlaybackSession;
    readonly onPlayNext: () => boolean;
    readonly onPlayPrevious: () => boolean;
    readonly onServerSeek: (
        session: PlaybackSession,
        positionTicks: number
    ) => Promise<void>;
    readonly onStopRequested: () => void;
    readonly onSubtitleSelected: (
        session: PlaybackSession,
        index: number
    ) => void;
}

/**
 * Register a CAF message interceptor that may return the request data or null to suppress handling.
 * @param playerManager - CAF PlayerManager instance.
 * @param type - CAF MessageType.
 * @param handler - Interceptor callback returning request data or null.
 */
function setNullableInterceptor<
    TRequest extends framework.messages.RequestData
>(
    playerManager: framework.PlayerManager,
    type: framework.messages.MessageType,
    handler: (request: TRequest) => TRequest | null
): void {
    playerManager.setMessageInterceptor(
        type,
        handler as unknown as (
            data: framework.messages.RequestData
        ) => framework.messages.RequestData
    );
}

/**
 * Register CAF v3 PlayerManager message interceptors for native Cast controls.
 * @param playerManager - CAF PlayerManager instance.
 * @param callbacks - Injected receiver action callbacks.
 * @returns Cleanup function that clears registered interceptors.
 */
export function installCafInterceptors(
    playerManager: framework.PlayerManager,
    callbacks: CafInterceptorCallbacks
): () => void {
    const { MessageType } = cast.framework.messages;

    setNullableInterceptor<framework.messages.SeekRequestData>(
        playerManager,
        MessageType.SEEK,
        (seekRequestData) => {
            const session = callbacks.getSession();

            if (!session.itemId || session.canClientSeek) {
                return seekRequestData;
            }

            if (seekRequestData.currentTime !== undefined) {
                const targetTicks = Math.round(
                    seekRequestData.currentTime * TICKS_PER_SECOND
                );

                void callbacks.onServerSeek(session, targetTicks);
            }

            return null;
        }
    );

    setNullableInterceptor<framework.messages.EditTracksInfoRequestData>(
        playerManager,
        MessageType.EDIT_TRACKS_INFO,
        (requestData) => {
            const session = callbacks.getSession();

            if (!session.itemId) {
                return requestData;
            }

            const activeTrackIds = requestData.activeTrackIds ?? [];
            const targetIndex =
                activeTrackIds.length > 0 ? activeTrackIds[0] : -1;
            const mediaStreams = session.mediaSource?.MediaStreams ?? [];
            const currentStream =
                session.subtitleStreamIndex != null
                    ? getStreamByIndex(
                          mediaStreams,
                          'Subtitle',
                          session.subtitleStreamIndex
                      )
                    : undefined;
            const targetStream =
                targetIndex !== -1
                    ? getStreamByIndex(mediaStreams, 'Subtitle', targetIndex)
                    : undefined;
            const action = resolveSubtitleSwitchAction(
                currentStream,
                targetIndex,
                targetStream
            );

            callbacks.onSubtitleSelected(session, targetIndex);

            if (action.kind === 'reload-stream') {
                return null;
            }

            return requestData;
        }
    );

    setNullableInterceptor<framework.messages.RequestData>(
        playerManager,
        MessageType.STOP,
        (requestData) => {
            callbacks.onStopRequested();

            return requestData;
        }
    );

    setNullableInterceptor<framework.messages.QueueUpdateRequestData>(
        playerManager,
        MessageType.QUEUE_UPDATE,
        (requestData) => {
            const jump = requestData.jump ?? 0;

            if (jump > 0) {
                callbacks.onPlayNext();

                return null;
            }

            if (jump < 0) {
                callbacks.onPlayPrevious();

                return null;
            }

            return requestData;
        }
    );

    return (): void => {
        playerManager.setMessageInterceptor(MessageType.SEEK, null);
        playerManager.setMessageInterceptor(MessageType.EDIT_TRACKS_INFO, null);
        playerManager.setMessageInterceptor(MessageType.STOP, null);
        playerManager.setMessageInterceptor(MessageType.QUEUE_UPDATE, null);
    };
}
