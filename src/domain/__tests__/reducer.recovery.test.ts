import { describe, expect, test } from 'vitest';
import type { MediaSourceInfo } from '../jellyfinTypes';
import { buildStreamInfo } from '../mediaSource';
import { buildMediaLoadSpec } from '../metadata';
import { reduceReceiver } from '../reducer';
import { createInitialState, type ReceiverState } from '../state';
import {
    AUTH,
    CANCEL_ERROR_TIMERS,
    CANCEL_PLAYBACK_TIMERS,
    completeReload,
    DIRECT_SOURCE,
    MOVIE_A,
    MOVIE_B,
    playingState,
    TRANSCODE_SOURCE
} from './reducerTestHelpers';

describe('reduceReceiver FSM — error recovery, stalls & network retries', () => {
    test('performs one-shot forced transcode fallback on fatal DirectPlay error, then reports playbackerror on second error', () => {
        const active = playingState(MOVIE_A, DIRECT_SOURCE, 'ps-direct');
        const recoverable = reduceReceiver(
            active,
            { currentMediaTimeSec: 15, recoverable: true, type: 'PlayerError' },
            2_000
        );

        expect(recoverable.effects).toStrictEqual([]);

        const fallback = reduceReceiver(
            active,
            {
                currentMediaTimeSec: 15,
                detailedErrorCode: '905',
                recoverable: false,
                type: 'PlayerError'
            },
            2_100
        );

        expect(fallback.state.phase).toBe('resolving');
        expect(fallback.state.session.hasFallenBackToTranscode).toBe(true);
        expect(
            fallback.effects.find((e) => e.type === 'ResolvePlayback')
        ).toMatchObject({
            options: { forceTranscode: true, startPositionTicks: 150_000_000 }
        });

        const txStream = buildStreamInfo(
            MOVIE_A,
            TRANSCODE_SOURCE,
            150_000_000,
            AUTH.serverAddress,
            AUTH.accessToken
        );
        const readyTx = reduceReceiver(
            fallback.state,
            {
                currentMediaTimeSec: 15,
                generation: fallback.state.loadGeneration,
                item: MOVIE_A,
                loadSpec: buildMediaLoadSpec(
                    'ps-fallback',
                    MOVIE_A,
                    txStream,
                    AUTH.serverAddress
                ),
                mediaSource: TRANSCODE_SOURCE,
                type: 'PlaybackReady'
            },
            2_200
        );

        const secondError = reduceReceiver(
            readyTx.state,
            {
                currentMediaTimeSec: 15,
                detailedErrorCode: 'MEDIA_ERR',
                recoverable: false,
                type: 'PlayerError'
            },
            2_300
        );

        expect(secondError.state.phase).toBe('idle');
        expect(
            secondError.effects.some(
                (e) =>
                    e.type === 'StopActiveEncodings' &&
                    e.playSessionId === 'ps-fallback'
            )
        ).toBe(true);
        expect(
            secondError.effects.some(
                (e) =>
                    e.type === 'BroadcastBus' &&
                    e.message.type === 'playbackerror' &&
                    e.message.message === 'MEDIA_ERR'
            )
        ).toBe(true);
    });

    test('formats actionable recoveryError and BroadcastBus payloads on PlaybackResolutionFailed', () => {
        const loopbackAuth = reduceReceiver(
            createInitialState(),
            {
                auth: {
                    ...AUTH,
                    serverAddress: 'http://localhost:8096'
                },
                type: 'Authenticate'
            },
            1_000
        ).state;
        const loopbackPlay = reduceReceiver(
            loopbackAuth,
            {
                mode: 'PlayNow',
                options: { items: [MOVIE_A] },
                type: 'PlayRequested'
            },
            1_100
        ).state;
        const loopbackFail = reduceReceiver(
            loopbackPlay,
            {
                errorCode: 'ConnectionFailed',
                generation: loopbackPlay.loadGeneration,
                isConnectionError: true,
                type: 'PlaybackResolutionFailed'
            },
            1_200
        );

        expect(loopbackFail.state.recoveryError?.kind).toBe('network');
        expect(loopbackFail.effects).toStrictEqual([
            ...CANCEL_ERROR_TIMERS,
            ...CANCEL_PLAYBACK_TIMERS,
            { type: 'StopTranscoderPing' },
            { type: 'ClearClientSubtitle' },
            { type: 'ClearFontAttachments' },
            { type: 'ClearTrickplayCache' },
            {
                message: {
                    message:
                        'Cannot reach localhost from Chromecast. Connect using your server LAN IP or domain.',
                    type: 'connectionerror'
                },
                type: 'BroadcastBus'
            },
            {
                delayMs: 3_000,
                timerId: 'network_retry',
                type: 'ScheduleOverlayTimer'
            }
        ]);

        const timeoutFail = reduceReceiver(
            {
                ...loopbackPlay,
                auth: AUTH
            },
            {
                errorCode: 'ConnectionTimedOut',
                generation: loopbackPlay.loadGeneration,
                isConnectionError: true,
                isTimeout: true,
                type: 'PlaybackResolutionFailed'
            },
            1_300
        );

        expect(timeoutFail.state.recoveryError?.kind).toBe('network');
        expect(timeoutFail.effects).toStrictEqual([
            ...CANCEL_ERROR_TIMERS,
            ...CANCEL_PLAYBACK_TIMERS,
            { type: 'StopTranscoderPing' },
            { type: 'ClearClientSubtitle' },
            { type: 'ClearFontAttachments' },
            { type: 'ClearTrickplayCache' },
            {
                message: {
                    message:
                        'Timed out connecting to Jellyfin. Verify the server is reachable from your Chromecast.',
                    type: 'connectionerror'
                },
                type: 'BroadcastBus'
            },
            {
                delayMs: 3_000,
                timerId: 'network_retry',
                type: 'ScheduleOverlayTimer'
            }
        ]);

        const httpAuthFail = reduceReceiver(
            {
                ...loopbackPlay,
                auth: AUTH
            },
            {
                errorCode: 'ConnectionFailed',
                generation: loopbackPlay.loadGeneration,
                httpStatus: 401,
                isConnectionError: false,
                type: 'PlaybackResolutionFailed'
            },
            1_400
        );

        expect(httpAuthFail.state.recoveryError?.kind).toBe('auth');
        expect(httpAuthFail.state.recoveryError?.techCode).toContain(
            'HTTP 401'
        );
        expect(httpAuthFail.effects).toStrictEqual([
            ...CANCEL_ERROR_TIMERS,
            ...CANCEL_PLAYBACK_TIMERS,
            { type: 'StopTranscoderPing' },
            { type: 'ClearClientSubtitle' },
            { type: 'ClearFontAttachments' },
            { type: 'ClearTrickplayCache' },
            {
                message: {
                    message: 'ConnectionFailed',
                    type: 'playbackerror'
                },
                type: 'BroadcastBus'
            },
            {
                delayMs: 60_000,
                timerId: 'error_return',
                type: 'ScheduleOverlayTimer'
            }
        ]);

        const codeFail = reduceReceiver(
            {
                ...loopbackPlay,
                auth: null
            },
            {
                errorCode: 'NoCompatibleStream',
                generation: loopbackPlay.loadGeneration,
                isConnectionError: false,
                type: 'PlaybackResolutionFailed'
            },
            1_500
        );

        expect(codeFail.state.recoveryError?.kind).toBe('not_found');
        expect(codeFail.state.recoveryError?.techCode).toBe(
            'NoCompatibleStream'
        );
        expect(codeFail.effects).toStrictEqual([
            ...CANCEL_ERROR_TIMERS,
            ...CANCEL_PLAYBACK_TIMERS,
            { type: 'StopTranscoderPing' },
            { type: 'ClearClientSubtitle' },
            { type: 'ClearFontAttachments' },
            { type: 'ClearTrickplayCache' },
            {
                message: {
                    message: 'NoCompatibleStream',
                    type: 'playbackerror'
                },
                type: 'BroadcastBus'
            },
            {
                delayMs: 60_000,
                timerId: 'error_return',
                type: 'ScheduleOverlayTimer'
            }
        ]);

        const activeTxReload = reduceReceiver(
            playingState(MOVIE_A, TRANSCODE_SOURCE, 'ps-tx-fail'),
            {
                currentMediaTimeSec: 45,
                index: 2,
                type: 'SetAudioStreamIndexRequested'
            },
            1_600
        ).state;
        const activeTxFail = reduceReceiver(
            {
                ...activeTxReload,
                segmentToast: Object.freeze({
                    expiresAtMs: 5_000,
                    label: 'Skipped Intro'
                }),
                trickplayBlobUrl: 'blob:https://jellyfin.example/tile-0',
                trickplayPreview: Object.freeze({
                    height: 180,
                    offsetX: 0,
                    offsetY: 0,
                    tileIndex: 0,
                    timestampSec: 45,
                    url: 'https://jellyfin.example/Videos/movie-a/Trickplay/320/0.jpg',
                    width: 320
                }),
                trickplayVisibleUntilMs: 5_000,
                upNextCountdownSec: 12
            },
            {
                errorCode: 'LoadFailed',
                generation: activeTxReload.loadGeneration,
                isConnectionError: false,
                type: 'PlaybackResolutionFailed'
            },
            1_700
        );

        expect(activeTxFail.state.phase).toBe('idle');
        expect(activeTxFail.state.loadGeneration).toBe(
            activeTxReload.loadGeneration + 1
        );
        expect(activeTxFail.state.recoveryError?.kind).toBe('fatal');
        expect(activeTxFail.state.recoveryError?.techCode).toBe('LoadFailed');
        expect(activeTxFail.state.trickplayBlobUrl).toBeNull();
        expect(activeTxFail.state.trickplayPreview).toBeNull();
        expect(activeTxFail.state.trickplayVisibleUntilMs).toBe(0);
        expect(activeTxFail.state.segmentToast).toBeNull();
        expect(activeTxFail.state.upNextCountdownSec).toBeNull();
        expect(activeTxFail.effects).toStrictEqual([
            ...CANCEL_ERROR_TIMERS,
            ...CANCEL_PLAYBACK_TIMERS,
            { type: 'StopTranscoderPing' },
            { type: 'ClearClientSubtitle' },
            { type: 'ClearFontAttachments' },
            { type: 'ClearTrickplayCache' },
            { playSessionId: 'ps-tx-fail', type: 'StopActiveEncodings' },
            {
                message: {
                    message: 'LoadFailed',
                    type: 'playbackerror'
                },
                type: 'BroadcastBus'
            },
            {
                delayMs: 60_000,
                timerId: 'error_return',
                type: 'ScheduleOverlayTimer'
            }
        ]);

        const txNoSessionReload = reduceReceiver(
            playingState(MOVIE_A, TRANSCODE_SOURCE, ''),
            {
                currentMediaTimeSec: 10,
                index: 1,
                type: 'SetAudioStreamIndexRequested'
            },
            1_800
        ).state;
        const txNoSessionFail = reduceReceiver(
            txNoSessionReload,
            {
                errorCode: 'LoadFailed',
                generation: txNoSessionReload.loadGeneration,
                isConnectionError: false,
                type: 'PlaybackResolutionFailed'
            },
            1_900
        );

        expect(txNoSessionFail.effects).toStrictEqual([
            ...CANCEL_ERROR_TIMERS,
            ...CANCEL_PLAYBACK_TIMERS,
            { type: 'StopTranscoderPing' },
            { type: 'ClearClientSubtitle' },
            { type: 'ClearFontAttachments' },
            { type: 'ClearTrickplayCache' },
            {
                message: {
                    message: 'LoadFailed',
                    type: 'playbackerror'
                },
                type: 'BroadcastBus'
            },
            {
                delayMs: 60_000,
                timerId: 'error_return',
                type: 'ScheduleOverlayTimer'
            }
        ]);
    });

    test('walks full surgical PlayerError recovery and PlaybackStalled nudge-then-recover sequence', () => {
        expect(
            reduceReceiver(
                createInitialState(),
                { currentMediaTimeSec: 5, type: 'PlaybackStalled' },
                1_000
            ).effects
        ).toStrictEqual([]);

        const flagshipSource: MediaSourceInfo = {
            Container: 'mkv',
            DefaultAudioStreamIndex: 1,
            Id: 'src-4k-hdr',
            MediaStreams: [
                {
                    Codec: 'hevc',
                    Height: 2160,
                    Index: 0,
                    Type: 'Video',
                    VideoRangeType: 'DOVIWithHDR10',
                    Width: 3840
                },
                {
                    Channels: 6,
                    Codec: 'eac3',
                    Index: 1,
                    Type: 'Audio'
                }
            ],
            Protocol: 'Http',
            RunTimeTicks: 36_000_000_000,
            SupportsDirectPlay: true,
            SupportsDirectStream: true,
            SupportsTranscoding: true
        };

        const state = playingState(MOVIE_A, flagshipSource, 'ps-4k');

        const stallNudge = reduceReceiver(
            state,
            { currentMediaTimeSec: 42, type: 'PlaybackStalled' },
            2_000
        );

        expect(stallNudge.state.recovery.stallNudgeUsed).toBe(true);
        expect(stallNudge.effects).toStrictEqual([
            { positionSec: 42.1, type: 'PlayerSeek' }
        ]);

        const audioErr = reduceReceiver(
            stallNudge.state,
            {
                currentMediaTimeSec: 42,
                detailedErrorCode: '301',
                recoverable: false,
                type: 'PlayerError'
            },
            2_100
        );

        expect(audioErr.state.phase).toBe('resolving');
        expect(audioErr.state.recovery.overrides.disableSurround).toBe(true);
        expect(
            audioErr.effects.find((e) => e.type === 'ResolvePlayback')
        ).toMatchObject({
            options: { startPositionTicks: 420_000_000 }
        });

        const readyAfterAudio = reduceReceiver(
            audioErr.state,
            {
                currentMediaTimeSec: 42,
                generation: audioErr.state.loadGeneration,
                item: MOVIE_A,
                loadSpec: buildMediaLoadSpec(
                    'ps-4k-2',
                    MOVIE_A,
                    buildStreamInfo(
                        MOVIE_A,
                        flagshipSource,
                        420_000_000,
                        AUTH.serverAddress,
                        AUTH.accessToken
                    ),
                    AUTH.serverAddress
                ),
                mediaSource: flagshipSource,
                type: 'PlaybackReady'
            },
            2_200
        ).state;

        expect(readyAfterAudio.recovery.overrides.disableSurround).toBe(true);
        expect(readyAfterAudio.recovery.stallNudgeUsed).toBe(true);

        const secondStall = reduceReceiver(
            readyAfterAudio,
            { currentMediaTimeSec: 43, type: 'PlaybackStalled' },
            2_300
        );

        expect(secondStall.state.phase).toBe('resolving');
        expect(secondStall.state.recovery.overrides.disableDolbyVision).toBe(
            true
        );
        expect(secondStall.state.recovery.overrides.disableHdr).toBe(false);

        const hdrFallback = reduceReceiver(
            completeReload(secondStall.state, flagshipSource),
            {
                currentMediaTimeSec: 43,
                detailedErrorCode: '905',
                recoverable: false,
                type: 'PlayerError'
            },
            2_350
        );

        expect(hdrFallback.state.recovery.overrides.disableHdr).toBe(true);

        const hevcFallback = reduceReceiver(
            completeReload(hdrFallback.state, flagshipSource),
            {
                currentMediaTimeSec: 43,
                detailedErrorCode: '905',
                recoverable: false,
                type: 'PlayerError'
            },
            2_400
        );

        expect(hevcFallback.state.recovery.overrides.disableHevc).toBe(true);
        expect(hevcFallback.state.recovery.overrides.disableAv1).toBe(true);

        const forceTx = reduceReceiver(
            completeReload(hevcFallback.state, flagshipSource),
            {
                currentMediaTimeSec: 43,
                detailedErrorCode: '905',
                recoverable: false,
                type: 'PlayerError'
            },
            2_500
        );

        expect(forceTx.state.recovery.usedForceTranscode).toBe(true);
        expect(
            forceTx.effects.find((e) => e.type === 'ResolvePlayback')
        ).toMatchObject({
            options: { forceTranscode: true }
        });

        const exhausted = reduceReceiver(
            completeReload(forceTx.state, flagshipSource),
            {
                currentMediaTimeSec: 43,
                detailedErrorCode: '905',
                recoverable: false,
                type: 'PlayerError'
            },
            2_600
        );

        expect(exhausted.state.phase).toBe('idle');
        expect(exhausted.state.recoveryError?.kind).toBe('fatal');
        expect(exhausted.state.recoveryError?.techCode).toBe('905');
        expect(exhausted.effects).toContainEqual({
            type: 'ClearClientSubtitle'
        });
        expect(exhausted.effects).toContainEqual({
            type: 'ClearTrickplayCache'
        });

        const hdrRangeAv1Source: MediaSourceInfo = {
            Container: 'mp4',
            Id: 'src-av1',
            MediaStreams: [{ Codec: 'av1', Type: 'Video', VideoRange: 'HDR' }],
            Protocol: 'Http',
            SupportsDirectPlay: true
        };
        const av1State = playingState(MOVIE_B, hdrRangeAv1Source, 'ps-av1');
        const av1Err = reduceReceiver(
            av1State,
            {
                currentMediaTimeSec: 10,
                detailedErrorCode: '905',
                recoverable: false,
                type: 'PlayerError'
            },
            3_000
        );

        expect(av1Err.state.recovery.overrides.disableHdr).toBe(true);

        const h265Source: MediaSourceInfo = {
            Container: 'mp4',
            Id: 'src-h265',
            MediaStreams: [{ Codec: 'h265', Type: 'Video' }],
            Protocol: 'Http',
            SupportsDirectPlay: true
        };
        const h265Err = reduceReceiver(
            playingState(MOVIE_B, h265Source, 'ps-h265'),
            {
                currentMediaTimeSec: 10,
                detailedErrorCode: '905',
                recoverable: false,
                type: 'PlayerError'
            },
            3_100
        );

        expect(h265Err.state.recovery.overrides.disableHevc).toBe(true);

        const sdrStereoTranscode: MediaSourceInfo = {
            Bitrate: 65_426_973,
            Container: 'mkv',
            DefaultAudioStreamIndex: 1,
            Id: 'src-grinch-sdr',
            MediaStreams: [
                {
                    BitRate: 60_524_721,
                    Codec: 'hevc',
                    Height: 2160,
                    Index: 0,
                    Type: 'Video',
                    VideoRangeType: 'HDR10',
                    Width: 3840
                },
                {
                    BitRate: 4_288_624,
                    Channels: 8,
                    Codec: 'truehd',
                    Index: 1,
                    Type: 'Audio'
                }
            ],
            SupportsDirectPlay: false,
            SupportsDirectStream: false,
            SupportsTranscoding: true,
            TranscodingContainer: 'mp4',
            TranscodingSubProtocol: 'hls',
            TranscodingUrl:
                '/videos/movie-a/main.m3u8?VideoCodec=hevc,h264&AudioCodec=aac&VideoBitrate=35711376&AudioBitrate=4288624&hevc-rangetype=SDR&aac-audiochannels=2&TranscodeReasons=AudioCodecNotSupported,ContainerBitrateExceedsLimit'
        };
        const alreadySdrStereo = playingState(
            MOVIE_A,
            sdrStereoTranscode,
            'ps-sdr-stereo'
        );

        const sdrStereoAudioErr = reduceReceiver(
            alreadySdrStereo,
            {
                currentMediaTimeSec: 20,
                detailedErrorCode: '301',
                recoverable: false,
                type: 'PlayerError'
            },
            3_200
        );

        expect(sdrStereoAudioErr.state.recovery.overrides.disableSurround).toBe(
            false
        );
        expect(sdrStereoAudioErr.state.recovery.overrides.disableHdr).toBe(
            false
        );
        expect(sdrStereoAudioErr.state.recovery.overrides.disableHevc).toBe(
            true
        );

        const h264SdrStereo: MediaSourceInfo = {
            ...sdrStereoTranscode,
            TranscodingUrl:
                '/videos/movie-a/main.m3u8?VideoCodec=h264&AudioCodec=aac&aac-audiochannels=2&TranscodeReasons=VideoCodecNotSupported,AudioCodecNotSupported'
        };
        const alreadyH264Sdr = playingState(
            MOVIE_A,
            h264SdrStereo,
            'ps-h264-sdr'
        );
        const exhaustedImmediately = reduceReceiver(
            alreadyH264Sdr,
            {
                currentMediaTimeSec: 25,
                detailedErrorCode: '905',
                recoverable: false,
                type: 'PlayerError'
            },
            3_300
        );

        expect(exhaustedImmediately.state.phase).toBe('idle');
        expect(exhaustedImmediately.state.recoveryError?.kind).toBe('fatal');
        expect(exhaustedImmediately.state.recoveryError?.techCode).toBe('905');

        const itemWithoutMediaSourceErr = reduceReceiver(
            {
                ...alreadyH264Sdr,
                session: {
                    ...alreadyH264Sdr.session,
                    mediaSource: null
                }
            },
            {
                currentMediaTimeSec: 12,
                detailedErrorCode: '905',
                recoverable: false,
                type: 'PlayerError'
            },
            3_400
        );

        expect(itemWithoutMediaSourceErr.state.phase).toBe('idle');
        expect(itemWithoutMediaSourceErr.state.recoveryError?.kind).toBe(
            'fatal'
        );
        expect(itemWithoutMediaSourceErr.state.recoveryError?.techCode).toBe(
            '905'
        );
    });

    test('handles MKV font attachments, ClientSubtitleLoadFailed recovery, locale auth, SyncPlay, and STREAM_TRANSFER ResumeSessionRequested', () => {
        const fontAttachments = [
            {
                Codec: 'ttf',
                DeliveryUrl: '/Videos/movie-a/src-ass/Attachments/0',
                FileName: 'OpenSans.ttf',
                Index: 0,
                MimeType: 'application/x-truetype-font'
            }
        ];
        const assWithFontsSource: MediaSourceInfo = {
            Container: 'mkv',
            DefaultSubtitleStreamIndex: 6,
            Id: 'src-ass',
            MediaAttachments: fontAttachments,
            MediaStreams: [
                {
                    Codec: 'ass',
                    DeliveryMethod: 'External',
                    DeliveryUrl: '/subs/jp.ass',
                    Index: 6,
                    Type: 'Subtitle'
                },
                {
                    Codec: 'pgssub',
                    DeliveryMethod: 'External',
                    DeliveryUrl: '/subs/en.sup',
                    Index: 5,
                    Type: 'Subtitle'
                }
            ],
            Protocol: 'Http',
            SupportsDirectPlay: true
        };

        const authedLocale = reduceReceiver(
            createInitialState(),
            {
                auth: AUTH,
                locale: 'fr-CA',
                type: 'Authenticate'
            },
            1_000
        );

        expect(authedLocale.state.locale).toBe('fr');
        expect(authedLocale.effects).toContainEqual({
            auth: AUTH,
            type: 'ConnectWebSocket'
        });

        const readyAss = reduceReceiver(
            {
                ...authedLocale.state,
                loadGeneration: 1
            },
            {
                currentMediaTimeSec: 0,
                generation: 1,
                item: MOVIE_A,
                loadSpec: buildMediaLoadSpec(
                    'ps-ass',
                    MOVIE_A,
                    buildStreamInfo(
                        MOVIE_A,
                        assWithFontsSource,
                        0,
                        AUTH.serverAddress,
                        AUTH.accessToken
                    ),
                    AUTH.serverAddress
                ),
                mediaSource: assWithFontsSource,
                type: 'PlaybackReady'
            },
            1_100
        );

        expect(readyAss.effects).toContainEqual({
            attachments: fontAttachments,
            itemId: 'movie-a',
            mediaSourceId: 'src-ass',
            type: 'LoadFontAttachments'
        });

        const switchToPgs = reduceReceiver(
            readyAss.state,
            {
                currentMediaTimeSec: 10,
                index: 5,
                type: 'SetSubtitleStreamIndexRequested'
            },
            1_200
        );

        expect(switchToPgs.effects).toContainEqual({
            type: 'ClearFontAttachments'
        });

        const switchBackToAss = reduceReceiver(
            switchToPgs.state,
            {
                currentMediaTimeSec: 12,
                index: 6,
                type: 'SetSubtitleStreamIndexRequested'
            },
            1_300
        );

        expect(switchBackToAss.effects).toContainEqual({
            attachments: fontAttachments,
            itemId: 'movie-a',
            mediaSourceId: 'src-ass',
            type: 'LoadFontAttachments'
        });

        expect(
            reduceReceiver(
                createInitialState(),
                { currentMediaTimeSec: 0, type: 'ClientSubtitleLoadFailed' },
                1_350
            ).effects
        ).toStrictEqual([]);

        const subFailedRecovery = reduceReceiver(
            switchBackToAss.state,
            { currentMediaTimeSec: 15, type: 'ClientSubtitleLoadFailed' },
            1_400
        );

        expect(subFailedRecovery.state.phase).toBe('resolving');
        expect(
            subFailedRecovery.state.recovery.overrides.disableClientSubtitles
        ).toBe(true);
        expect(
            subFailedRecovery.state.recovery.overrides.disableDolbyVision
        ).toBe(false);
        expect(subFailedRecovery.state.recovery.overrides.disableHdr).toBe(
            false
        );
        expect(subFailedRecovery.effects[0]).toStrictEqual({
            type: 'ClearClientSubtitle'
        });
        expect(subFailedRecovery.effects[1]).toStrictEqual({
            type: 'ClearFontAttachments'
        });
        expect(subFailedRecovery.effects[2]).toStrictEqual({
            type: 'StopBackdropRotation'
        });
        expect(subFailedRecovery.effects[3]).toMatchObject({
            options: { startPositionTicks: 150_000_000 },
            type: 'ResolvePlayback'
        });

        const unauthNoStreamsSubFail = reduceReceiver(
            {
                ...switchBackToAss.state,
                auth: null,
                session: {
                    ...switchBackToAss.state.session,
                    hasActiveClientSubtitle: false,
                    mediaSource: null,
                    subtitleStreamIndex: 6
                }
            },
            { currentMediaTimeSec: 15, type: 'ClientSubtitleLoadFailed' },
            1_410
        );

        expect(unauthNoStreamsSubFail.state.phase).toBe('loading');
        expect(unauthNoStreamsSubFail.state.recovery.usedForceTranscode).toBe(
            false
        );
        expect(unauthNoStreamsSubFail.effects).toStrictEqual([
            { type: 'ClearClientSubtitle' },
            { type: 'ClearFontAttachments' }
        ]);

        const unauthPlayerError = reduceReceiver(
            {
                ...switchBackToAss.state,
                auth: null,
                session: {
                    ...switchBackToAss.state.session,
                    hasActiveClientSubtitle: false,
                    mediaSource: null,
                    subtitleStreamIndex: 6
                }
            },
            {
                currentMediaTimeSec: 15,
                detailedErrorCode: '905',
                recoverable: false,
                type: 'PlayerError'
            },
            1_415
        );

        expect(unauthPlayerError.state.recovery.usedForceTranscode).toBe(true);

        const syncJoined = reduceReceiver(
            switchBackToAss.state,
            { groupId: 'sync-group-1', type: 'SyncPlayStateChanged' },
            1_500
        );

        expect(syncJoined.state.syncPlay.groupId).toBe('sync-group-1');

        const syncLeft = reduceReceiver(
            syncJoined.state,
            { groupId: null, type: 'SyncPlayStateChanged' },
            1_510
        );

        expect(syncLeft.state.syncPlay.groupId).toBeNull();

        const resumed = reduceReceiver(
            createInitialState(),
            {
                transferState: {
                    auth: AUTH,
                    currentIndex: 1,
                    playbackRate: 1.5,
                    preferences: {
                        ...createInitialState().preferences,
                        showStatsOverlay: true
                    },
                    queueItems: [MOVIE_A, MOVIE_B],
                    repeatMode: 'RepeatAll',
                    startPositionTicks: 900_000_000
                },
                type: 'ResumeSessionRequested'
            },
            2_000
        );

        expect(resumed.state.auth).toBe(AUTH);
        expect(resumed.state.phase).toBe('resolving');
        expect(resumed.state.playbackRate).toBe(1.5);
        expect(resumed.state.repeatMode).toBe('RepeatAll');
        expect(resumed.state.statsVisible).toBe(true);
        expect(resumed.state.queue.currentIndex).toBe(1);
        expect(resumed.effects).toStrictEqual([
            ...CANCEL_ERROR_TIMERS,
            { profile: 'balanced', type: 'ApplyBufferProfile' },
            { auth: AUTH, type: 'ConnectWebSocket' },
            {
                type: 'ReportCapabilities'
            },
            {
                currentIndex: 1,
                items: [MOVIE_A, MOVIE_B],
                type: 'SyncCastQueue'
            },
            { type: 'StopBackdropRotation' },
            {
                generation: 1,
                item: MOVIE_B,
                options: {
                    items: [MOVIE_A, MOVIE_B],
                    startIndex: 1,
                    startPositionTicks: 900_000_000
                },
                skipItemLookup: false,
                type: 'ResolvePlayback'
            }
        ]);

        const resumedEmpty = reduceReceiver(
            createInitialState(),
            {
                transferState: {
                    auth: AUTH,
                    currentIndex: 0,
                    playbackRate: 1,
                    preferences: createInitialState().preferences,
                    queueItems: [],
                    repeatMode: 'RepeatNone',
                    startPositionTicks: -10
                },
                type: 'ResumeSessionRequested'
            },
            2_100
        );

        expect(resumedEmpty.state.phase).toBe('idle');
        expect(resumedEmpty.effects).toStrictEqual([
            ...CANCEL_ERROR_TIMERS,
            { profile: 'balanced', type: 'ApplyBufferProfile' },
            { auth: AUTH, type: 'ConnectWebSocket' },
            {
                type: 'ReportCapabilities'
            },
            {
                currentIndex: -1,
                items: [],
                type: 'SyncCastQueue'
            }
        ]);
    });

    test('never downgrades DV/HDR/HEVC or kills playback on ClientSubtitleLoadFailed and escalates non-seekable PlaybackStalled directly', () => {
        const dvAssSource: MediaSourceInfo = {
            Container: 'mkv',
            DefaultSubtitleStreamIndex: 6,
            Id: 'src-dv-ass',
            MediaStreams: [
                {
                    Codec: 'hevc',
                    Height: 2160,
                    Index: 0,
                    Type: 'Video',
                    VideoRangeType: 'DOVIWithHDR10',
                    Width: 3840
                },
                {
                    Codec: 'ass',
                    DeliveryMethod: 'External',
                    DeliveryUrl: '/subs/jp.ass',
                    Index: 6,
                    Type: 'Subtitle'
                }
            ],
            Protocol: 'Http',
            SupportsDirectPlay: true
        };
        const dvPlaying = playingState(MOVIE_A, dvAssSource, 'ps-dv-ass');

        const firstSubFail = reduceReceiver(
            dvPlaying,
            { currentMediaTimeSec: 20, type: 'ClientSubtitleLoadFailed' },
            1_000
        );

        expect(firstSubFail.state.phase).toBe('resolving');
        expect(
            firstSubFail.state.recovery.overrides.disableClientSubtitles
        ).toBe(true);
        expect(firstSubFail.state.recovery.overrides.disableDolbyVision).toBe(
            false
        );

        const reloadedWithSubDisabled = reduceReceiver(
            firstSubFail.state,
            {
                currentMediaTimeSec: 20,
                generation: firstSubFail.state.loadGeneration,
                item: MOVIE_A,
                loadSpec: buildMediaLoadSpec(
                    'ps-dv-sub-reload',
                    MOVIE_A,
                    buildStreamInfo(
                        MOVIE_A,
                        dvAssSource,
                        200_000_000,
                        AUTH.serverAddress,
                        AUTH.accessToken
                    ),
                    AUTH.serverAddress
                ),
                mediaSource: dvAssSource,
                type: 'PlaybackReady'
            },
            1_050
        ).state;
        const resumedWithSubDisabled = reduceReceiver(
            reloadedWithSubDisabled,
            { currentMediaTimeSec: 20, type: 'PlayerPlaying' },
            1_100
        ).state;
        const secondSubFail = reduceReceiver(
            resumedWithSubDisabled,
            { currentMediaTimeSec: 22, type: 'ClientSubtitleLoadFailed' },
            1_200
        );

        expect(secondSubFail.state).toBe(resumedWithSubDisabled);
        expect(secondSubFail.state.phase).toBe('playing');
        expect(secondSubFail.state.recovery.overrides.disableDolbyVision).toBe(
            false
        );
        expect(secondSubFail.state.recovery.overrides.disableHdr).toBe(false);
        expect(secondSubFail.state.recovery.overrides.disableHevc).toBe(false);
        expect(secondSubFail.state.recovery.usedForceTranscode).toBe(false);
        expect(secondSubFail.effects).toStrictEqual([
            { type: 'ClearClientSubtitle' },
            { type: 'ClearFontAttachments' }
        ]);

        const nullItemSubFail = reduceReceiver(
            {
                ...dvPlaying,
                session: {
                    ...dvPlaying.session,
                    item: null
                }
            },
            { currentMediaTimeSec: 25, type: 'ClientSubtitleLoadFailed' },
            1_300
        );

        expect(nullItemSubFail.state.phase).toBe('playing');
        expect(nullItemSubFail.effects).toStrictEqual([
            { type: 'ClearClientSubtitle' },
            { type: 'ClearFontAttachments' }
        ]);

        const progStallSource: MediaSourceInfo = {
            Container: 'mkv',
            Id: 'src-prog-stall',
            MediaStreams: [
                {
                    Codec: 'hevc',
                    Height: 2160,
                    Index: 0,
                    Type: 'Video',
                    VideoRangeType: 'HDR10',
                    Width: 3840
                }
            ],
            RunTimeTicks: 3_600_000_000,
            SupportsDirectPlay: false,
            SupportsDirectStream: false,
            SupportsTranscoding: true,
            TranscodingContainer: 'mp4',
            TranscodingSubProtocol: 'http',
            TranscodingUrl: '/videos/movie-a/stream.mp4'
        };
        const progPlaying = playingState(MOVIE_A, progStallSource, 'ps-pstall');
        const firstProgStall = reduceReceiver(
            progPlaying,
            { currentMediaTimeSec: 30, type: 'PlaybackStalled' },
            2_000
        );

        expect(firstProgStall.state.recovery.stallNudgeUsed).toBe(false);
        expect(firstProgStall.state.phase).toBe('resolving');
        expect(firstProgStall.state.recovery.overrides.disableHdr).toBe(true);
        expect(
            firstProgStall.effects.some((e) => e.type === 'PlayerSeek')
        ).toBe(false);
        expect(
            firstProgStall.effects.some((e) => e.type === 'ResolvePlayback')
        ).toBe(true);
    });

    test('walks 4-step network retry backoff, 404/NoCompatibleStream auto-skip, ErrorScreenExpired, and OverlayTimerExpired while paused', () => {
        const authed = reduceReceiver(
            createInitialState(),
            { auth: AUTH, type: 'Authenticate' },
            1_000
        ).state;
        const playReq = reduceReceiver(
            authed,
            {
                mode: 'PlayNow',
                options: { items: [MOVIE_A, MOVIE_B] },
                type: 'PlayRequested'
            },
            1_100
        ).state;
        const resolved = reduceReceiver(
            playReq,
            {
                generation: playReq.loadGeneration,
                items: [MOVIE_A, MOVIE_B],
                options: { items: [MOVIE_A, MOVIE_B] },
                type: 'PlayItemsResolved'
            },
            1_200
        ).state;

        expect(
            reduceReceiver(resolved, { type: 'NetworkRetryTriggered' }, 1_210)
                .state
        ).toBe(resolved);

        const expectedDelays = [3_000, 6_000, 12_000, 20_000];
        let state = resolved;
        let clock = 2_000;

        for (let i = 0; i < expectedDelays.length; i += 1) {
            const delay = expectedDelays[i] ?? 0;
            const fail = reduceReceiver(
                state,
                {
                    errorCode: 'ConnectionFailed',
                    generation: state.loadGeneration,
                    isConnectionError: true,
                    type: 'PlaybackResolutionFailed'
                },
                clock
            );

            expect(fail.state.networkRetryAttempt).toBe(i + 1);
            expect(fail.state.recoveryError?.kind).toBe('network');
            expect(fail.state.recoveryError?.retryAttempt).toBe(i + 1);
            expect(fail.state.recoveryError?.maxRetries).toBe(4);
            expect(fail.state.recoveryError?.nextRetryAtMs).toBe(clock + delay);
            expect(fail.effects).toContainEqual({
                delayMs: delay,
                timerId: 'network_retry',
                type: 'ScheduleOverlayTimer'
            });

            clock += delay;

            const retried = reduceReceiver(
                fail.state,
                { type: 'NetworkRetryTriggered' },
                clock
            );

            expect(retried.state.phase).toBe('resolving');
            expect(retried.state.recoveryError).toBeNull();
            expect(retried.state.networkRetryAttempt).toBe(i + 1);
            expect(retried.effects).toContainEqual({
                type: 'StopBackdropRotation'
            });
            expect(
                retried.effects.find((e) => e.type === 'ResolvePlayback')
            ).toMatchObject({
                generation: retried.state.loadGeneration,
                item: MOVIE_A
            });
            state = retried.state;
        }

        const exhaustedNet = reduceReceiver(
            state,
            {
                errorCode: 'ConnectionTimedOut',
                generation: state.loadGeneration,
                isConnectionError: false,
                isTimeout: true,
                type: 'PlaybackResolutionFailed'
            },
            clock + 100
        );

        expect(exhaustedNet.state.networkRetryAttempt).toBe(0);
        expect(exhaustedNet.state.pendingItem).toBeNull();
        expect(exhaustedNet.state.recoveryError?.kind).toBe('network');
        expect(exhaustedNet.state.recoveryError?.nextRetryAtMs).toBeUndefined();
        expect(exhaustedNet.state.recoveryError?.autoReturnAtMs).toBe(
            clock + 100 + 60_000
        );
        expect(exhaustedNet.effects).toContainEqual({
            delayMs: 60_000,
            timerId: 'error_return',
            type: 'ScheduleOverlayTimer'
        });

        const netRetryNoItem = reduceReceiver(
            exhaustedNet.state,
            { type: 'NetworkRetryTriggered' },
            clock + 200
        );

        expect(netRetryNoItem.state.recoveryError).toBeNull();
        expect(netRetryNoItem.effects).toStrictEqual([]);

        const netRetryFromSession = reduceReceiver(
            {
                ...exhaustedNet.state,
                session: {
                    ...exhaustedNet.state.session,
                    item: MOVIE_B
                }
            },
            { type: 'NetworkRetryTriggered' },
            clock + 250
        );

        expect(netRetryFromSession.state.phase).toBe('resolving');
        expect(netRetryFromSession.state.pendingItem).toBe(MOVIE_B);

        const netFailNoPending = reduceReceiver(
            {
                ...resolved,
                pendingItem: null
            },
            {
                errorCode: 'Timeout',
                generation: resolved.loadGeneration,
                isConnectionError: false,
                isTimeout: true,
                type: 'PlaybackResolutionFailed'
            },
            clock + 300
        );

        expect(netFailNoPending.effects).toContainEqual({
            delayMs: 60_000,
            timerId: 'error_return',
            type: 'ScheduleOverlayTimer'
        });

        const notFoundWithNext = reduceReceiver(
            resolved,
            {
                errorCode: 'NotFound',
                generation: resolved.loadGeneration,
                httpStatus: 404,
                isConnectionError: false,
                type: 'PlaybackResolutionFailed'
            },
            50_000
        );

        expect(notFoundWithNext.state.recoveryError?.kind).toBe('not_found');
        expect(notFoundWithNext.state.recoveryError?.nextItemTitle).toBe(
            'Movie B'
        );
        expect(notFoundWithNext.state.recoveryError?.skipNextAtMs).toBe(55_000);
        expect(notFoundWithNext.effects).toContainEqual({
            delayMs: 5_000,
            timerId: 'skip_next',
            type: 'ScheduleOverlayTimer'
        });

        const beforeSkip = reduceReceiver(
            notFoundWithNext.state,
            { type: 'OverlayTimerExpired' },
            54_999
        );

        expect(beforeSkip.state).toBe(notFoundWithNext.state);

        const autoSkipped = reduceReceiver(
            notFoundWithNext.state,
            { type: 'OverlayTimerExpired' },
            55_000
        );

        expect(autoSkipped.state.phase).toBe('resolving');
        expect(autoSkipped.state.recoveryError).toBeNull();
        expect(autoSkipped.state.queue.currentIndex).toBe(1);
        expect(
            autoSkipped.effects.find((e) => e.type === 'ResolvePlayback')
        ).toMatchObject({ item: MOVIE_B });

        const skipWhenQueueCleared = reduceReceiver(
            {
                ...notFoundWithNext.state,
                queue: { currentIndex: -1, items: [] }
            },
            { type: 'OverlayTimerExpired' },
            55_000
        );

        expect(skipWhenQueueCleared.state.recoveryError).toBeNull();
        expect(skipWhenQueueCleared.effects).toStrictEqual([
            { type: 'StartBackdropRotation' }
        ]);

        const noSourceRepeatOne = reduceReceiver(
            {
                ...resolved,
                repeatMode: 'RepeatOne'
            },
            {
                errorCode: 'NO_PLAYABLE_SOURCE',
                generation: resolved.loadGeneration,
                isConnectionError: false,
                type: 'PlaybackResolutionFailed'
            },
            56_000
        );

        expect(
            noSourceRepeatOne.state.recoveryError?.skipNextAtMs
        ).toBeUndefined();
        expect(noSourceRepeatOne.effects).toContainEqual({
            delayMs: 60_000,
            timerId: 'error_return',
            type: 'ScheduleOverlayTimer'
        });

        const expiredAuthed = reduceReceiver(
            noSourceRepeatOne.state,
            { type: 'ErrorScreenExpired' },
            116_000
        );

        expect(expiredAuthed.state.recoveryError).toBeNull();
        expect(expiredAuthed.effects).toStrictEqual([
            { type: 'StartBackdropRotation' }
        ]);

        const expiredNoop = reduceReceiver(
            expiredAuthed.state,
            { type: 'ErrorScreenExpired' },
            116_100
        );

        expect(expiredNoop.state).toBe(expiredAuthed.state);
        expect(expiredNoop.effects).toStrictEqual([]);

        const expiredUnauthErrorOnly = reduceReceiver(
            {
                ...createInitialState(),
                recoveryError: Object.freeze({
                    guidance: 'Retry casting.',
                    headline: 'Something went wrong',
                    kind: 'fatal',
                    techCode: 'StaleError'
                })
            },
            { type: 'ErrorScreenExpired' },
            116_200
        );

        expect(expiredUnauthErrorOnly.state.recoveryError).toBeNull();
        expect(expiredUnauthErrorOnly.effects).toStrictEqual([]);

        const activePlaying = playingState(MOVIE_A, DIRECT_SOURCE, 'ps-exp');
        const ignoredRecoveryError = Object.freeze({
            guidance: 'Ignored while playing',
            headline: 'Ignored',
            kind: 'fatal' as const,
            techCode: 'Ignored'
        });

        expect(
            reduceReceiver(
                { ...activePlaying, recoveryError: ignoredRecoveryError },
                { type: 'ErrorScreenExpired' },
                116_300
            ).state.recoveryError
        ).toBe(ignoredRecoveryError);

        const pausedWithOverlays: ReceiverState = {
            ...activePlaying,
            osdToast: Object.freeze({
                accent: 'frost',
                expiresAtMs: 120_000,
                kind: 'volume',
                label: 'Volume 50%'
            }),
            phase: 'paused',
            photoCaptionVisibleUntilMs: 121_000,
            segmentToast: Object.freeze({
                expiresAtMs: 122_000,
                label: 'Skipped Intro'
            }),
            syncPlay: Object.freeze({
                ...activePlaying.syncPlay,
                pendingSyncUntilMs: 123_000
            }),
            trickplayBlobUrl: 'blob:tile',
            trickplayPreview: Object.freeze({
                height: 180,
                offsetX: 0,
                offsetY: 0,
                tileIndex: 0,
                timestampSec: 10,
                url: 'https://jf/tile.jpg',
                width: 320
            }),
            trickplayVisibleUntilMs: 124_000
        };

        const tickBeforeAny = reduceReceiver(
            pausedWithOverlays,
            { type: 'OverlayTimerExpired' },
            119_500
        );

        expect(tickBeforeAny.state).toBe(pausedWithOverlays);

        const tickOsd = reduceReceiver(
            pausedWithOverlays,
            { type: 'OverlayTimerExpired' },
            120_000
        );

        expect(tickOsd.state.osdToast).toBeNull();
        expect(tickOsd.state.photoCaptionVisibleUntilMs).toBe(121_000);

        const tickCaption = reduceReceiver(
            tickOsd.state,
            { type: 'OverlayTimerExpired' },
            121_000
        );

        expect(tickCaption.state.photoCaptionVisibleUntilMs).toBe(0);
        expect(tickCaption.state.segmentToast).not.toBeNull();

        const tickSeg = reduceReceiver(
            tickCaption.state,
            { type: 'OverlayTimerExpired' },
            122_000
        );

        expect(tickSeg.state.segmentToast).toBeNull();
        expect(tickSeg.state.syncPlay.pendingSyncUntilMs).toBe(123_000);

        const tickSync = reduceReceiver(
            tickSeg.state,
            { type: 'OverlayTimerExpired' },
            123_000
        );

        expect(tickSync.state.syncPlay.pendingSyncUntilMs).toBeNull();
        expect(tickSync.state.trickplayPreview).not.toBeNull();

        const tickTrickplay = reduceReceiver(
            tickSync.state,
            { type: 'OverlayTimerExpired' },
            124_000
        );

        expect(tickTrickplay.state.trickplayPreview).toBeNull();
        expect(tickTrickplay.state.trickplayBlobUrl).toBeNull();
        expect(tickTrickplay.state.trickplayVisibleUntilMs).toBe(0);
    });

    test('preserves pendingPlayOptions across network retries and guards stale DetailsLoaded after IdentifyRequested', () => {
        const authed = reduceReceiver(
            createInitialState(),
            { auth: AUTH, type: 'Authenticate' },
            1_000
        ).state;
        const richOptions = {
            audioStreamIndex: 2,
            items: [MOVIE_A, MOVIE_B],
            mediaSourceId: 'src-direct',
            startPositionTicks: 900_000_000,
            subtitleStreamIndex: 4
        };
        const playReq = reduceReceiver(
            authed,
            {
                mode: 'PlayNow',
                options: richOptions,
                type: 'PlayRequested'
            },
            1_100
        );

        expect(playReq.state.pendingPlayOptions).toBe(richOptions);

        const itemsResolved = reduceReceiver(
            playReq.state,
            {
                generation: playReq.state.loadGeneration,
                items: [MOVIE_A, MOVIE_B],
                options: richOptions,
                type: 'PlayItemsResolved'
            },
            1_150
        );

        expect(itemsResolved.state.pendingPlayOptions).toStrictEqual(
            richOptions
        );

        const netFail1 = reduceReceiver(
            itemsResolved.state,
            {
                errorCode: 'ConnectionFailed',
                generation: itemsResolved.state.loadGeneration,
                isConnectionError: true,
                type: 'PlaybackResolutionFailed'
            },
            1_200
        );

        expect(netFail1.state.pendingPlayOptions).toStrictEqual(richOptions);

        const retry1 = reduceReceiver(
            netFail1.state,
            { type: 'NetworkRetryTriggered' },
            4_200
        );

        expect(retry1.state.pendingPlayOptions).toStrictEqual(richOptions);
        expect(
            retry1.effects.find((e) => e.type === 'ResolvePlayback')
        ).toMatchObject({
            item: MOVIE_A,
            options: richOptions
        });

        const netFail2 = reduceReceiver(
            retry1.state,
            {
                errorCode: 'ConnectionTimedOut',
                generation: retry1.state.loadGeneration,
                isConnectionError: true,
                isTimeout: true,
                type: 'PlaybackResolutionFailed'
            },
            4_300
        );

        expect(netFail2.state.pendingPlayOptions).toStrictEqual(richOptions);

        const stoppedFromRetry = reduceReceiver(
            netFail2.state,
            { fromNativeCaf: false, type: 'StopRequested' },
            4_400
        );

        expect(stoppedFromRetry.state.pendingPlayOptions).toBeNull();
        expect(stoppedFromRetry.effects).toContainEqual({
            timerId: 'network_retry',
            type: 'CancelOverlayTimer'
        });

        const expiredFromRetry = reduceReceiver(
            netFail2.state,
            { type: 'ErrorScreenExpired' },
            4_500
        );

        expect(expiredFromRetry.state.pendingPlayOptions).toBeNull();

        const shutdownFromRetry = reduceReceiver(
            netFail2.state,
            { currentMediaTimeSec: 0, type: 'ShutdownRequested' },
            4_600
        );

        expect(shutdownFromRetry.state.pendingPlayOptions).toBeNull();

        const readyFromRetry = reduceReceiver(
            retry1.state,
            {
                currentMediaTimeSec: 0,
                generation: retry1.state.loadGeneration,
                item: MOVIE_A,
                loadSpec: buildMediaLoadSpec(
                    'ps-retry-ok',
                    MOVIE_A,
                    buildStreamInfo(
                        MOVIE_A,
                        DIRECT_SOURCE,
                        900_000_000,
                        AUTH.serverAddress,
                        AUTH.accessToken
                    ),
                    AUTH.serverAddress
                ),
                mediaSource: DIRECT_SOURCE,
                type: 'PlaybackReady'
            },
            4_700
        );

        expect(readyFromRetry.state.pendingPlayOptions).toBeNull();

        const retryFallbackOptions = reduceReceiver(
            {
                ...netFail1.state,
                pendingPlayOptions: null
            },
            { type: 'NetworkRetryTriggered' },
            4_800
        );

        expect(
            retryFallbackOptions.effects.find(
                (e) => e.type === 'ResolvePlayback'
            )
        ).toMatchObject({
            item: MOVIE_A,
            options: { items: [MOVIE_A] }
        });

        const detailsReq = reduceReceiver(
            authed,
            { itemId: 'movie-a', type: 'DisplayContentRequested' },
            5_000
        );

        expect(detailsReq.state.overlayIntent).toBe('details');

        const cancelledByIdentify = reduceReceiver(
            detailsReq.state,
            { currentMediaTimeSec: 0, type: 'IdentifyRequested' },
            5_100
        );

        expect(cancelledByIdentify.state.overlayIntent).toBe('waiting');

        const staleDetailsLoaded = reduceReceiver(
            cancelledByIdentify.state,
            {
                details: {
                    backdropUrl: null,
                    item: MOVIE_A,
                    logoUrl: null,
                    posterUrl: null
                },
                type: 'DetailsLoaded'
            },
            5_200
        );

        expect(staleDetailsLoaded.state).toBe(cancelledByIdentify.state);
        expect(staleDetailsLoaded.state.overlayIntent).toBe('waiting');
        expect(staleDetailsLoaded.state.details).toBeNull();
        expect(staleDetailsLoaded.effects).toStrictEqual([]);
    });

    test('skips +0.1s stall seek nudge before hasRenderedFirstFrame and preserves post-first-frame nudge-then-recover sequence', () => {
        const transcodeHls4kSource: MediaSourceInfo = {
            Container: 'mkv',
            Id: 'src-4k-hls-tx',
            MediaStreams: [
                {
                    Codec: 'hevc',
                    Height: 2160,
                    Index: 0,
                    Type: 'Video',
                    VideoRangeType: 'DOVIWithHDR10',
                    Width: 3840
                }
            ],
            RunTimeTicks: 36_000_000_000,
            SupportsDirectPlay: false,
            SupportsDirectStream: false,
            SupportsTranscoding: true,
            TranscodingContainer: 'mp4',
            TranscodingSubProtocol: 'hls',
            TranscodingUrl: '/videos/movie-a/main.m3u8'
        };

        let coldStart = reduceReceiver(
            createInitialState(),
            { auth: AUTH, type: 'Authenticate' },
            1_000
        ).state;

        coldStart = reduceReceiver(
            coldStart,
            {
                mode: 'PlayNow',
                options: { items: [MOVIE_A] },
                type: 'PlayRequested'
            },
            1_100
        ).state;
        coldStart = reduceReceiver(
            coldStart,
            {
                generation: coldStart.loadGeneration,
                items: [MOVIE_A],
                options: { items: [MOVIE_A] },
                type: 'PlayItemsResolved'
            },
            1_200
        ).state;

        const coldStream = buildStreamInfo(
            MOVIE_A,
            transcodeHls4kSource,
            0,
            AUTH.serverAddress,
            AUTH.accessToken
        );

        coldStart = reduceReceiver(
            coldStart,
            {
                currentMediaTimeSec: 0,
                generation: coldStart.loadGeneration,
                item: MOVIE_A,
                loadSpec: buildMediaLoadSpec(
                    'ps-cold-tx',
                    MOVIE_A,
                    coldStream,
                    AUTH.serverAddress
                ),
                mediaSource: transcodeHls4kSource,
                type: 'PlaybackReady'
            },
            1_300
        ).state;
        coldStart = reduceReceiver(
            coldStart,
            { type: 'PlayerBuffering' },
            1_400
        ).state;

        expect(coldStart.hasRenderedFirstFrame).toBe(false);
        expect(coldStart.session.canClientSeek).toBe(true);
        expect(coldStart.recovery.stallNudgeUsed).toBe(false);

        const coldStall = reduceReceiver(
            coldStart,
            { currentMediaTimeSec: 0, type: 'PlaybackStalled' },
            31_400
        );

        expect(coldStall.state.recovery.stallNudgeUsed).toBe(false);
        expect(coldStall.effects.some((e) => e.type === 'PlayerSeek')).toBe(
            false
        );
        expect(coldStall.state.phase).toBe('resolving');
        expect(coldStall.state.recovery.overrides.disableDolbyVision).toBe(
            true
        );
        expect(
            coldStall.effects.some((e) => e.type === 'ResolvePlayback')
        ).toBe(true);

        const postFirstFrame = reduceReceiver(
            reduceReceiver(
                coldStart,
                { currentMediaTimeSec: 0, type: 'PlayerPlaying' },
                2_000
            ).state,
            { type: 'PlayerBuffering' },
            10_000
        ).state;

        expect(postFirstFrame.hasRenderedFirstFrame).toBe(true);
        expect(postFirstFrame.session.canClientSeek).toBe(true);
        expect(postFirstFrame.recovery.stallNudgeUsed).toBe(false);

        const firstMidStall = reduceReceiver(
            postFirstFrame,
            { currentMediaTimeSec: 18, type: 'PlaybackStalled' },
            25_000
        );

        expect(firstMidStall.state.recovery.stallNudgeUsed).toBe(true);
        expect(firstMidStall.state.phase).toBe('buffering');
        expect(firstMidStall.effects).toStrictEqual([
            { positionSec: 18.1, type: 'PlayerSeek' }
        ]);

        const secondMidStall = reduceReceiver(
            firstMidStall.state,
            { currentMediaTimeSec: 18.1, type: 'PlaybackStalled' },
            40_000
        );

        expect(secondMidStall.state.phase).toBe('resolving');
        expect(secondMidStall.state.recovery.overrides.disableDolbyVision).toBe(
            true
        );
        expect(
            secondMidStall.effects.some((e) => e.type === 'PlayerSeek')
        ).toBe(false);
        expect(
            secondMidStall.effects.some((e) => e.type === 'ResolvePlayback')
        ).toBe(true);

        // Mid-playback stream reload (hasRenderedFirstFrame === true, isChangingStream === true) skips +0.1s PlayerSeek nudge and escalates directly
        const playingForReload = reduceReceiver(
            coldStart,
            { currentMediaTimeSec: 0, type: 'PlayerPlaying' },
            2_000
        ).state;
        const reloadRequested = reduceReceiver(
            playingForReload,
            {
                currentMediaTimeSec: 45,
                index: 2,
                type: 'SetAudioStreamIndexRequested'
            },
            3_000
        ).state;
        const reloadStream = buildStreamInfo(
            MOVIE_A,
            transcodeHls4kSource,
            450_000_000,
            AUTH.serverAddress,
            AUTH.accessToken
        );
        const reloadCommitted = reduceReceiver(
            reloadRequested,
            {
                currentMediaTimeSec: 45,
                generation: reloadRequested.loadGeneration,
                item: MOVIE_A,
                loadSpec: buildMediaLoadSpec(
                    'ps-reload-tx',
                    MOVIE_A,
                    reloadStream,
                    AUTH.serverAddress
                ),
                mediaSource: transcodeHls4kSource,
                type: 'PlaybackReady'
            },
            3_100
        ).state;
        const reloadBuffering = reduceReceiver(
            reloadCommitted,
            { type: 'PlayerBuffering' },
            3_200
        ).state;

        expect(reloadBuffering.hasRenderedFirstFrame).toBe(true);
        expect(reloadBuffering.session.isChangingStream).toBe(true);
        expect(reloadBuffering.session.canClientSeek).toBe(true);
        expect(reloadBuffering.recovery.stallNudgeUsed).toBe(false);

        const reloadStall = reduceReceiver(
            reloadBuffering,
            { currentMediaTimeSec: 0, type: 'PlaybackStalled' },
            33_200
        );

        expect(reloadStall.state.recovery.stallNudgeUsed).toBe(false);
        expect(reloadStall.effects.some((e) => e.type === 'PlayerSeek')).toBe(
            false
        );
        expect(reloadStall.state.phase).toBe('resolving');
        expect(reloadStall.state.recovery.overrides.disableDolbyVision).toBe(
            true
        );
        expect(
            reloadStall.effects.some((e) => e.type === 'ResolvePlayback')
        ).toBe(true);
    });

    test('localizes recovery reasons across de/es/fr and covers connection error bus payloads with httpStatus and null auth', () => {
        const hdrPlayingFr = {
            ...playingState(
                MOVIE_A,
                {
                    ...DIRECT_SOURCE,
                    MediaStreams: [
                        {
                            Codec: 'hevc',
                            Index: 0,
                            Type: 'Video',
                            VideoRangeType: 'HDR10'
                        }
                    ]
                },
                'ps-fr-hdr'
            ),
            locale: 'fr' as const
        };
        const frErr = reduceReceiver(
            hdrPlayingFr,
            {
                currentMediaTimeSec: 12,
                detailedErrorCode: '905',
                recoverable: false,
                type: 'PlayerError'
            },
            4_000
        );

        expect(frErr.state.recoveryReason).toBe('Passage à la vidéo SDR');

        const assPlayingDe = {
            ...playingState(MOVIE_A, DIRECT_SOURCE, 'ps-de-sub'),
            locale: 'de' as const
        };
        const deSubFail = reduceReceiver(
            {
                ...assPlayingDe,
                session: {
                    ...assPlayingDe.session,
                    hasActiveClientSubtitle: true
                }
            },
            { currentMediaTimeSec: 15, type: 'ClientSubtitleLoadFailed' },
            4_100
        );

        expect(deSubFail.state.recoveryReason).toBe(
            'Wechsel zu serverseitigen Untertiteln'
        );

        const resolvingUnauth = {
            ...reduceReceiver(
                createInitialState(),
                {
                    mode: 'PlayNow',
                    options: { items: [MOVIE_A] },
                    type: 'PlayRequested'
                },
                4_200
            ).state,
            auth: null
        };
        const unauthConnHttp = reduceReceiver(
            resolvingUnauth,
            {
                errorCode: 'ServiceUnavailable',
                generation: resolvingUnauth.loadGeneration,
                httpStatus: 503,
                isConnectionError: true,
                type: 'PlaybackResolutionFailed'
            },
            4_300
        );

        expect(unauthConnHttp.effects).toContainEqual({
            message: {
                message:
                    'Jellyfin server error (HTTP 503). Check your server logs.',
                type: 'connectionerror'
            },
            type: 'BroadcastBus'
        });
    });
});
