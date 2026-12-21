import { afterEach, describe, expect, test, vi } from 'vitest';
import type { SessionTransferState } from '../../domain/metadata';
import { installCafInterceptors } from '../cafInterceptors';
import { createCafRuntime } from '../cafRuntime';
import type { CastInterceptorHandlers } from '../types';
import {
    createTransferState,
    installMockCaf,
    resetCafTestMocks
} from './cafRuntimeTestHelpers';

afterEach(() => {
    resetCafTestMocks();
});

describe('createCafRuntime — CAF interceptors and host guards', () => {
    test('installs and cleans up all 9 CAF interceptors including placeholder LOAD cancellation, stream transfer, playback rate, and audio tracks', () => {
        const env = installMockCaf();
        const runtime = createCafRuntime();

        const onEditAudioTracks = vi.fn<(language?: string) => boolean>();
        const onEditTracksInfo = vi.fn<(ids: readonly number[]) => boolean>();
        const onQueueJump = vi.fn<(jump: number) => boolean>();
        const onResumeSession =
            vi.fn<(transferState: SessionTransferState) => boolean>();
        const onSeek = vi.fn<(timeSec: number) => boolean>();
        const onSetPlaybackRate = vi.fn<(rate: number) => boolean>();
        const onStop = vi.fn<() => void>();
        const onStoreSession = vi.fn<() => SessionTransferState | null>();
        const handlers: CastInterceptorHandlers = {
            onEditAudioTracks,
            onEditTracksInfo,
            onQueueJump,
            onResumeSession,
            onSeek,
            onSetPlaybackRate,
            onStop,
            onStoreSession
        };

        const cleanup = runtime.installInterceptors(handlers);
        const loadInterceptor = env.interceptors.get('LOAD');
        const seekInterceptor = env.interceptors.get('SEEK');
        const editTracksInterceptor = env.interceptors.get('EDIT_TRACKS_INFO');
        const editAudioInterceptor = env.interceptors.get('EDIT_AUDIO_TRACKS');
        const setRateInterceptor = env.interceptors.get('SET_PLAYBACK_RATE');
        const sessionStateInterceptor = env.interceptors.get('SESSION_STATE');
        const resumeSessionInterceptor = env.interceptors.get('RESUME_SESSION');
        const stopInterceptor = env.interceptors.get('STOP');
        const queueUpdateInterceptor = env.interceptors.get('QUEUE_UPDATE');

        expect(loadInterceptor).toBeTypeOf('function');
        expect(seekInterceptor).toBeTypeOf('function');
        expect(editTracksInterceptor).toBeTypeOf('function');
        expect(editAudioInterceptor).toBeTypeOf('function');
        expect(setRateInterceptor).toBeTypeOf('function');
        expect(sessionStateInterceptor).toBeTypeOf('function');
        expect(resumeSessionInterceptor).toBeTypeOf('function');
        expect(stopInterceptor).toBeTypeOf('function');
        expect(queueUpdateInterceptor).toBeTypeOf('function');

        const loadMissingMedia = { requestId: 10 };
        const loadNoCustomData = {
            media: { contentId: 'https://jf.example/a' }
        };
        const loadNonPlaceholder = {
            media: {
                contentId: 'https://jf.example/real.m3u8',
                customData: { jellyfinQueuePlaceholder: false }
            }
        };
        const loadPlaceholder = {
            media: {
                contentId: 'raw-jellyfin-uuid-2',
                customData: { jellyfinQueuePlaceholder: true }
            }
        };

        expect(loadInterceptor?.(loadMissingMedia)).toBe(loadMissingMedia);
        expect(loadInterceptor?.(loadNoCustomData)).toBe(loadNoCustomData);
        expect(loadInterceptor?.(loadNonPlaceholder)).toBe(loadNonPlaceholder);
        expect(env.getRemovedQueueIdBatches()).toHaveLength(0);

        env.setCurrentQueueItem({ itemId: 500 });
        env.setExistingQueueItems([
            { itemId: 500 },
            { itemId: 501 },
            { itemId: 502 }
        ]);
        expect(loadInterceptor?.(loadPlaceholder)).toBeNull();
        expect(env.getRemovedQueueIdBatches()).toStrictEqual([[501, 502]]);

        // Placeholder LOAD still returns null safely when QueueManager is unavailable or throws
        env.setQueueManagerAvailable(false);
        expect(loadInterceptor?.(loadPlaceholder)).toBeNull();
        env.setQueueManagerAvailable(true);
        env.setQueueManagerError(new Error('QueueManager unavailable'));
        expect(loadInterceptor?.(loadPlaceholder)).toBeNull();
        env.setQueueManagerError(null);

        const seekNoTime = { requestId: 1 };

        expect(seekInterceptor?.(seekNoTime)).toBe(seekNoTime);
        expect(onSeek).not.toHaveBeenCalled();

        onSeek.mockReturnValueOnce(true).mockReturnValueOnce(false);

        const seekIntercepted = { currentTime: 120 };
        const seekPassThrough = { currentTime: 0 };

        expect(seekInterceptor?.(seekIntercepted)).toBeNull();
        expect(seekInterceptor?.(seekPassThrough)).toBe(seekPassThrough);
        expect(onSeek).toHaveBeenNthCalledWith(1, 120);
        expect(onSeek).toHaveBeenNthCalledWith(2, 0);

        onEditTracksInfo
            .mockReturnValueOnce(true)
            .mockReturnValueOnce(false)
            .mockReturnValueOnce(true);

        const editMissing = { requestId: 2 };
        const editEmpty = { activeTrackIds: [] };
        const editSelected = { activeTrackIds: [4, 7] };

        expect(editTracksInterceptor?.(editMissing)).toBeNull();
        expect(editTracksInterceptor?.(editEmpty)).toBe(editEmpty);
        expect(editTracksInterceptor?.(editSelected)).toBeNull();
        expect(onEditTracksInfo).toHaveBeenNthCalledWith(1, []);
        expect(onEditTracksInfo).toHaveBeenNthCalledWith(2, []);
        expect(onEditTracksInfo).toHaveBeenNthCalledWith(3, [4, 7]);

        onEditAudioTracks.mockReturnValueOnce(true).mockReturnValueOnce(false);

        const audioReqEn = { language: 'en' };
        const audioReqDefault = { requestId: 9 };

        expect(editAudioInterceptor?.(audioReqEn)).toBeNull();
        expect(editAudioInterceptor?.(audioReqDefault)).toBe(audioReqDefault);
        expect(onEditAudioTracks).toHaveBeenNthCalledWith(1, 'en');
        expect(onEditAudioTracks).toHaveBeenNthCalledWith(2, undefined);

        env.setPlaybackRateValue(1.25);
        onSetPlaybackRate
            .mockReturnValueOnce(true)
            .mockReturnValueOnce(false)
            .mockReturnValueOnce(true);

        const rateExplicit = { playbackRate: 1.5 };
        const rateRelativePass = { relativePlaybackRate: 1.2 };
        const rateRelativeHandled = {
            playbackRate: 0,
            relativePlaybackRate: 2
        };
        const rateInvalid = { playbackRate: -1, relativePlaybackRate: 0 };

        expect(setRateInterceptor?.(rateExplicit)).toBeNull();
        expect(setRateInterceptor?.(rateRelativePass)).toBe(rateRelativePass);
        expect(setRateInterceptor?.(rateRelativeHandled)).toBeNull();
        expect(setRateInterceptor?.(rateInvalid)).toBe(rateInvalid);
        expect(onSetPlaybackRate).toHaveBeenNthCalledWith(1, 1.5);
        expect(onSetPlaybackRate).toHaveBeenNthCalledWith(2, 1.5);
        expect(onSetPlaybackRate).toHaveBeenNthCalledWith(3, 2.5);

        const transferState = createTransferState();

        onStoreSession
            .mockReturnValueOnce(null)
            .mockReturnValueOnce(transferState)
            .mockReturnValueOnce(transferState)
            .mockReturnValueOnce(transferState);

        const storeNullRes = { sessionState: {} };
        const storeFreshRes: { sessionState: { customData?: unknown } } = {
            sessionState: {}
        };
        const storeMergeRes: { sessionState: { customData?: unknown } } = {
            sessionState: { customData: { existing: 'keep' } }
        };
        const storeMissingStateRes = {};

        expect(sessionStateInterceptor?.(storeNullRes)).toBe(storeNullRes);
        expect(storeNullRes.sessionState).toStrictEqual({});

        expect(sessionStateInterceptor?.(storeFreshRes)).toBe(storeFreshRes);
        expect(storeFreshRes.sessionState.customData).toStrictEqual({
            jellyfinTransfer: transferState
        });

        expect(sessionStateInterceptor?.(storeMergeRes)).toBe(storeMergeRes);
        expect(storeMergeRes.sessionState.customData).toStrictEqual({
            existing: 'keep',
            jellyfinTransfer: transferState
        });

        expect(sessionStateInterceptor?.(storeMissingStateRes)).toBe(
            storeMissingStateRes
        );

        const invalidResumePayloads: readonly unknown[] = [
            {},
            { sessionState: null },
            { sessionState: {} },
            { sessionState: { customData: [] } },
            { sessionState: { customData: { jellyfinTransfer: null } } },
            {
                sessionState: {
                    customData: {
                        jellyfinTransfer: {
                            auth: null,
                            preferences: {},
                            queueItems: []
                        }
                    }
                }
            },
            {
                sessionState: {
                    customData: {
                        jellyfinTransfer: {
                            auth: transferState.auth,
                            preferences: {},
                            queueItems: 'not-array'
                        }
                    }
                }
            },
            {
                sessionState: {
                    customData: {
                        jellyfinTransfer: {
                            auth: transferState.auth,
                            preferences: [],
                            queueItems: []
                        }
                    }
                }
            },
            {
                sessionState: {
                    customData: {
                        jellyfinTransfer: {
                            ...transferState,
                            auth: { ...transferState.auth, accessToken: '' }
                        }
                    }
                }
            },
            {
                sessionState: {
                    customData: {
                        jellyfinTransfer: {
                            ...transferState,
                            auth: { ...transferState.auth, clientVersion: '' }
                        }
                    }
                }
            },
            {
                sessionState: {
                    customData: {
                        jellyfinTransfer: {
                            ...transferState,
                            auth: { ...transferState.auth, deviceId: '' }
                        }
                    }
                }
            },
            {
                sessionState: {
                    customData: {
                        jellyfinTransfer: {
                            ...transferState,
                            auth: { ...transferState.auth, deviceName: '' }
                        }
                    }
                }
            },
            {
                sessionState: {
                    customData: {
                        jellyfinTransfer: {
                            ...transferState,
                            auth: { ...transferState.auth, serverAddress: '' }
                        }
                    }
                }
            },
            {
                sessionState: {
                    customData: {
                        jellyfinTransfer: {
                            ...transferState,
                            auth: {
                                ...transferState.auth,
                                serverAddress: 'javascript:alert(1)'
                            }
                        }
                    }
                }
            },
            {
                sessionState: {
                    customData: {
                        jellyfinTransfer: {
                            ...transferState,
                            auth: {
                                ...transferState.auth,
                                serverAddress: 'data:text/plain,x'
                            }
                        }
                    }
                }
            },
            {
                sessionState: {
                    customData: {
                        jellyfinTransfer: {
                            ...transferState,
                            auth: {
                                ...transferState.auth,
                                serverAddress: 'file:///etc/passwd'
                            }
                        }
                    }
                }
            },
            {
                sessionState: {
                    customData: {
                        jellyfinTransfer: {
                            ...transferState,
                            auth: {
                                ...transferState.auth,
                                serverAddress: 'not-a-valid-url'
                            }
                        }
                    }
                }
            },
            {
                sessionState: {
                    customData: {
                        jellyfinTransfer: {
                            ...transferState,
                            currentIndex: Number.NaN
                        }
                    }
                }
            },
            {
                sessionState: {
                    customData: {
                        jellyfinTransfer: {
                            ...transferState,
                            playbackRate: 0
                        }
                    }
                }
            },
            {
                sessionState: {
                    customData: {
                        jellyfinTransfer: {
                            ...transferState,
                            playbackRate: Number.NaN
                        }
                    }
                }
            },
            {
                sessionState: {
                    customData: {
                        jellyfinTransfer: {
                            ...transferState,
                            repeatMode: 'InvalidMode'
                        }
                    }
                }
            },
            {
                sessionState: {
                    customData: {
                        jellyfinTransfer: {
                            ...transferState,
                            startPositionTicks: -10
                        }
                    }
                }
            },
            {
                sessionState: {
                    customData: {
                        jellyfinTransfer: {
                            ...transferState,
                            startPositionTicks: Number.POSITIVE_INFINITY
                        }
                    }
                }
            }
        ];

        for (const payload of invalidResumePayloads) {
            expect(resumeSessionInterceptor?.(payload)).toBe(payload);
        }

        expect(onResumeSession).not.toHaveBeenCalled();

        onResumeSession
            .mockReturnValueOnce(true)
            .mockReturnValueOnce(false)
            .mockReturnValueOnce(true);

        const validResumeHandled = {
            sessionState: {
                customData: {
                    jellyfinTransfer: {
                        ...transferState,
                        queueItems: [{ Id: 'item-a' }, null, 'bad', [1]],
                        repeatMode: 'RepeatNone'
                    }
                }
            }
        };
        const validResumePassThrough = {
            sessionState: {
                customData: {
                    jellyfinTransfer: {
                        ...transferState,
                        repeatMode: 'RepeatOne'
                    }
                }
            }
        };
        const validResumeAll = {
            sessionState: {
                customData: {
                    jellyfinTransfer: transferState
                }
            }
        };

        expect(resumeSessionInterceptor?.(validResumeHandled)).toBeNull();
        expect(resumeSessionInterceptor?.(validResumePassThrough)).toBe(
            validResumePassThrough
        );
        expect(resumeSessionInterceptor?.(validResumeAll)).toBeNull();
        expect(onResumeSession).toHaveBeenNthCalledWith(1, {
            ...transferState,
            queueItems: [{ Id: 'item-a' }],
            repeatMode: 'RepeatNone'
        });

        const stopReq = { requestId: 3 };

        expect(stopInterceptor?.(stopReq)).toBe(stopReq);
        expect(onStop).toHaveBeenCalledTimes(1);

        const queueNoJump = { requestId: 4 };
        const queueZeroJump = { jump: 0 };

        expect(queueUpdateInterceptor?.(queueNoJump)).toBe(queueNoJump);
        expect(queueUpdateInterceptor?.(queueZeroJump)).toBe(queueZeroJump);
        expect(onQueueJump).not.toHaveBeenCalled();

        onQueueJump
            .mockReturnValueOnce(true)
            .mockReturnValueOnce(false)
            .mockReturnValueOnce(true);

        const queueNext = { jump: 1 };
        const queuePrev = { jump: -1 };
        const queueSkipTwo = { jump: 2 };

        expect(queueUpdateInterceptor?.(queueNext)).toBeNull();
        expect(queueUpdateInterceptor?.(queuePrev)).toBe(queuePrev);
        expect(queueUpdateInterceptor?.(queueSkipTwo)).toBeNull();
        expect(onQueueJump).toHaveBeenNthCalledWith(1, 1);
        expect(onQueueJump).toHaveBeenNthCalledWith(2, -1);
        expect(onQueueJump).toHaveBeenNthCalledWith(3, 2);

        cleanup();

        expect(env.interceptors.get('LOAD')).toBeNull();
        expect(env.interceptors.get('SEEK')).toBeNull();
        expect(env.interceptors.get('EDIT_TRACKS_INFO')).toBeNull();
        expect(env.interceptors.get('EDIT_AUDIO_TRACKS')).toBeNull();
        expect(env.interceptors.get('SET_PLAYBACK_RATE')).toBeNull();
        expect(env.interceptors.get('SESSION_STATE')).toBeNull();
        expect(env.interceptors.get('RESUME_SESSION')).toBeNull();
        expect(env.interceptors.get('STOP')).toBeNull();
        expect(env.interceptors.get('QUEUE_UPDATE')).toBeNull();

        const minimalCleanup = runtime.installInterceptors({
            onEditTracksInfo: () => false,
            onQueueJump: () => false,
            onSeek: () => false,
            onStop: vi.fn()
        });
        const passAudio = { language: 'es' };
        const passRate = { playbackRate: 1.5 };
        const passStore = { sessionState: {} };
        const passResume = {
            sessionState: { customData: { jellyfinTransfer: transferState } }
        };

        expect(env.interceptors.get('EDIT_AUDIO_TRACKS')?.(passAudio)).toBe(
            passAudio
        );
        expect(env.interceptors.get('SET_PLAYBACK_RATE')?.(passRate)).toBe(
            passRate
        );
        expect(env.interceptors.get('SESSION_STATE')?.(passStore)).toBe(
            passStore
        );
        expect(env.interceptors.get('RESUME_SESSION')?.(passResume)).toBe(
            passResume
        );

        minimalCleanup();
    });

    test('guards getPrimarySenderId against CAF errors or malformed sender lists and guards installCafInterceptors on invalid hosts', () => {
        const env = installMockCaf();
        const runtime = createCafRuntime();

        env.setSendersProvider(() => {
            throw new Error('CAF senders unavailable');
        });
        expect(runtime.getPrimarySenderId()).toBeNull();

        env.setSendersProvider(() => 'not-an-array');
        expect(runtime.getPrimarySenderId()).toBeNull();

        env.setSendersProvider(() => [{ id: 123 }]);
        expect(runtime.getPrimarySenderId()).toBeNull();

        const noopCleanup = installCafInterceptors(
            {
                clearQueuePlaceholders: vi.fn(),
                isHandlingLocalRateRequest: () => false,
                playerManager: {},
                readNormalizedPlaybackRate: () => 1
            },
            {
                onEditTracksInfo: () => false,
                onQueueJump: () => false,
                onSeek: () => false,
                onStop: vi.fn()
            }
        );

        expect(() => {
            noopCleanup();
        }).not.toThrow();
    });
});
