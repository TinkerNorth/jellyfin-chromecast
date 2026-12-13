import {
    LEGACY_CONNECTSDK_NAMESPACE,
    parseLegacyMessage,
    TINKERNORTH_CUSTOM_NAMESPACE,
    translateLegacyMessage,
    translateTinkerNorthMessage
} from '../cast/connectSdkAdapter';
import type { CastRuntimePort } from '../cast/types';
import { getStreamByIndex, secondsToTicks } from '../domain/mediaSource';
import type { ReceiverEvent, ReceiverState } from '../domain/state';
import { resolveSubtitleSwitchAction } from '../domain/subtitles';

export interface CastBindingsDependencies {
    readonly castRuntime: CastRuntimePort;
    readonly clientVersion: string;
    readonly dispatch: (event: ReceiverEvent) => void;
    readonly getState: () => ReceiverState;
    readonly nowMs: () => number;
    readonly onReady: () => void;
    readonly onShutdown: () => void;
}

/**
 * Bind all Cast system events, player events, CAF interceptors, and ConnectSDK messages.
 * @param deps - Cast runtime port, state accessor, event dispatcher, and lifecycle hooks.
 * @returns Idempotent unbind function removing all listeners and interceptors in LIFO order.
 */
export function bindCastRuntime(deps: CastBindingsDependencies): () => void {
    const cleanups: (() => void)[] = [];
    let unbound = false;

    /**
     * Unsubscribe every registered Cast listener and interceptor once.
     */
    const unbind = (): void => {
        if (unbound) {
            return;
        }

        unbound = true;

        for (const cleanup of [...cleanups].reverse()) {
            cleanup();
        }

        cleanups.length = 0;
    };

    cleanups.push(
        deps.castRuntime.subscribeSystemEvents({
            onReady: (): void => {
                deps.onReady();
            },
            onShutdown: (): void => {
                deps.dispatch({
                    currentMediaTimeSec: deps.castRuntime.getCurrentTimeSec(),
                    type: 'ShutdownRequested'
                });
                unbind();
                deps.onShutdown();
            },
            onVolumeChanged: (level: number, muted: boolean): void => {
                deps.dispatch({
                    currentMediaTimeSec: deps.castRuntime.getCurrentTimeSec(),
                    level,
                    muted,
                    type: 'SystemVolumeChanged'
                });
            }
        }),
        deps.castRuntime.subscribePlayerEvents({
            onBuffering: (): void => {
                deps.dispatch({ type: 'PlayerBuffering' });
            },
            onError: (payload): void => {
                deps.dispatch({ ...payload, type: 'PlayerError' });
            },
            onLoadComplete: (): void => {
                deps.dispatch({ type: 'PlayerLoadComplete' });
            },
            onMediaFinished: (payload): void => {
                deps.dispatch({ ...payload, type: 'MediaFinished' });
            },
            onPaused: (currentMediaTimeSec): void => {
                deps.dispatch({ currentMediaTimeSec, type: 'PlayerPaused' });
            },
            onPlaying: (currentMediaTimeSec): void => {
                deps.dispatch({ currentMediaTimeSec, type: 'PlayerPlaying' });
            },
            onTimeUpdate: (currentMediaTimeSec): void => {
                deps.dispatch({
                    currentMediaTimeSec,
                    type: 'PlayerTimeUpdate'
                });
            }
        }),
        deps.castRuntime.installInterceptors({
            onEditTracksInfo: (activeTrackIds): boolean => {
                const state = deps.getState();

                if (!state.session.itemId) {
                    return false;
                }

                const [firstTrackId] = activeTrackIds;
                const targetIndex = firstTrackId ?? -1;
                const mediaStreams =
                    state.session.mediaSource?.MediaStreams ?? [];
                const currentStream =
                    state.session.subtitleStreamIndex != null
                        ? getStreamByIndex(
                              mediaStreams,
                              'Subtitle',
                              state.session.subtitleStreamIndex
                          )
                        : undefined;
                const targetStream =
                    targetIndex !== -1
                        ? getStreamByIndex(
                              mediaStreams,
                              'Subtitle',
                              targetIndex
                          )
                        : undefined;
                const action = resolveSubtitleSwitchAction(
                    currentStream,
                    targetIndex,
                    targetStream,
                    state.auth?.serverAddress ?? ''
                );

                deps.dispatch({
                    currentMediaTimeSec: deps.castRuntime.getCurrentTimeSec(),
                    index: targetIndex,
                    type: 'SetSubtitleStreamIndexRequested'
                });

                return (
                    action.kind === 'reload-stream' ||
                    action.kind === 'apply-client'
                );
            },
            onQueueJump: (jump): boolean => {
                if (jump > 0) {
                    deps.dispatch({ type: 'NextTrackRequested' });

                    return true;
                }

                if (jump < 0) {
                    deps.dispatch({ type: 'PreviousTrackRequested' });

                    return true;
                }

                return false;
            },
            onSeek: (currentTimeSec): boolean => {
                const state = deps.getState();

                if (!state.session.itemId || state.session.canClientSeek) {
                    return false;
                }

                deps.dispatch({
                    currentMediaTimeSec: deps.castRuntime.getCurrentTimeSec(),
                    positionTicks: secondsToTicks(currentTimeSec),
                    type: 'SeekRequested'
                });

                return true;
            },
            onStop: (): void => {
                deps.dispatch({ fromNativeCaf: true, type: 'StopRequested' });
            }
        }),
        deps.castRuntime.addCustomMessageListener(
            LEGACY_CONNECTSDK_NAMESPACE,
            (messageEvent): void => {
                const parsed = parseLegacyMessage(messageEvent.data);

                if (!parsed) {
                    deps.castRuntime.sendCustomMessage(
                        LEGACY_CONNECTSDK_NAMESPACE,
                        {
                            message: 'Invalid JSON message payload from sender',
                            type: 'error'
                        }
                    );

                    return;
                }

                const fallbackId =
                    deps.castRuntime.getPrimarySenderId() ??
                    messageEvent.senderId ??
                    String(deps.nowMs());
                const translated = translateLegacyMessage(
                    parsed,
                    fallbackId,
                    deps.clientVersion,
                    deps.castRuntime.getCurrentTimeSec()
                );

                if (translated.kind === 'error') {
                    deps.castRuntime.sendCustomMessage(
                        LEGACY_CONNECTSDK_NAMESPACE,
                        {
                            message: translated.error,
                            type: 'error'
                        }
                    );

                    return;
                }

                for (const event of translated.events) {
                    deps.dispatch(event);
                }
            }
        ),
        deps.castRuntime.addCustomMessageListener(
            TINKERNORTH_CUSTOM_NAMESPACE,
            (messageEvent): void => {
                const translated = translateTinkerNorthMessage(
                    messageEvent.data,
                    deps.castRuntime.getCurrentTimeSec()
                );

                if (translated.kind === 'error') {
                    deps.castRuntime.sendCustomMessage(
                        TINKERNORTH_CUSTOM_NAMESPACE,
                        {
                            message: translated.error,
                            type: 'error'
                        }
                    );

                    return;
                }

                for (const event of translated.events) {
                    deps.dispatch(event);
                }
            }
        )
    );

    return unbind;
}
