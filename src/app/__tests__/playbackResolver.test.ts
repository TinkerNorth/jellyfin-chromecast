import { describe, expect, test, vi } from 'vitest';
import { probeDeviceCapabilities } from '../../cast/capabilityProbe';
import {
    EMPTY_CAPABILITY_OVERRIDES,
    type CapabilityOverrides
} from '../../domain/recovery';
import {
    JellyfinHttpError,
    JellyfinTimeoutError,
    type JellyfinClient
} from '../../jellyfin/client';
import type {
    JellyfinItem,
    LiveStreamResponse,
    OpenLiveStreamRequest,
    PlaybackInfoRequest,
    PlaybackInfoResponse
} from '../../jellyfin/types';
import { createMockJellyfinClient } from '../../test/fakeJellyfinClient';
import {
    BITRATE_CACHE_TTL_MS,
    BITRATE_FAILURE_COOLDOWN_MS,
    classifyFetchFailure,
    createBitrateResolver,
    isAbortError,
    raceWithAbort,
    resolvePlaybackForItem,
    type PlaybackResolutionParams
} from '../playbackResolver';

const AUTH = Object.freeze({
    accessToken: 'tok-1',
    clientVersion: '3.1.0',
    deviceId: 'dev-1',
    deviceName: 'Cast',
    serverAddress: 'https://jf.example'
});

const CAPS = probeDeviceCapabilities(
    (mimeType, codecs) =>
        mimeType === 'video/mp4' &&
        (codecs === undefined ||
            codecs.length === 0 ||
            codecs.startsWith('avc1')),
    { displaySupported: true, hdrSupported: false }
);

const MOVIE: JellyfinItem = {
    Id: 'movie-1',
    MediaType: 'Video',
    Name: 'Sample Movie',
    RunTimeTicks: 36_000_000_000,
    Type: 'Movie'
};

const DIRECT_PLAY_INFO: PlaybackInfoResponse = {
    MediaSources: [
        {
            Container: 'mp4',
            Id: 'src-1',
            MediaStreams: [],
            Protocol: 'Http',
            RunTimeTicks: 36_000_000_000,
            SupportsDirectPlay: true,
            SupportsDirectStream: true,
            SupportsTranscoding: true
        }
    ],
    PlaySessionId: 'ps-1'
};

/**
 * Create a minimal mock JellyfinClient with overridable methods.
 * @param overrides - Partial method overrides.
 * @returns Mock JellyfinClient.
 */
function createMockClient(
    overrides: Partial<JellyfinClient> = {}
): JellyfinClient {
    return createMockJellyfinClient(AUTH, {
        detectBitrate: vi.fn(() => Promise.resolve(15_000_000)),
        getItem: vi.fn(() => Promise.resolve(MOVIE)),
        getPlaybackInfo: vi.fn(() => Promise.resolve(DIRECT_PLAY_INFO)),
        openLiveStream: vi.fn(() => Promise.resolve({})),
        ...overrides
    });
}

/**
 * Build a playback request with a preferred source and fixed bitrate for source selection tests.
 * @param client - Mock server with the PlaybackInfo and LiveStream responses under test.
 * @param mediaSourceId - Preferred source identifier.
 * @returns Immediately resolvable request without an extra item lookup or network probe.
 */
function sourceRequest(
    client: JellyfinClient,
    mediaSourceId: string
): PlaybackResolutionParams {
    return {
        bitrateResolver: createBitrateResolver(
            () => 40_000_000,
            () => 10_000
        ),
        capabilities: CAPS,
        client,
        generation: 1,
        getCurrentTimeSec: () => 0,
        isCurrentGeneration: () => true,
        item: MOVIE,
        maxBitrateOverride: 20_000_000,
        options: { items: [], mediaSourceId },
        signal: new AbortController().signal,
        skipItemLookup: true
    };
}

describe('isAbortError', () => {
    test('identifies AbortError name, Aborted message, and rejects other errors or primitives', () => {
        const named = new Error('cancelled');

        named.name = 'AbortError';
        expect(isAbortError(named)).toBe(true);
        expect(isAbortError(new Error('Aborted'))).toBe(true);
        expect(isAbortError(new Error('Network failure'))).toBe(false);
        expect(isAbortError('Aborted')).toBe(false);
        expect(isAbortError(null)).toBe(false);
    });
});

describe('classifyFetchFailure and raceWithAbort', () => {
    test('classifies timeout, HTTP, TypeError, and generic fallback failures immutably', () => {
        const timeout = classifyFetchFailure(
            new JellyfinTimeoutError('https://jf.example/Items', 15_000),
            'ItemResolutionFailed',
            false
        );

        expect(Object.isFrozen(timeout)).toBe(true);
        expect(timeout).toStrictEqual({
            errorCode: 'ConnectionTimedOut',
            isConnectionError: true,
            isTimeout: true
        });

        const http = classifyFetchFailure(
            new JellyfinHttpError(
                401,
                'https://jf.example/Items',
                'Unauthorized'
            ),
            'ConnectionFailed',
            true
        );

        expect(Object.isFrozen(http)).toBe(true);
        expect(http).toStrictEqual({
            errorCode: 'ConnectionFailed',
            httpStatus: 401,
            isConnectionError: false
        });

        const netErr = classifyFetchFailure(
            new TypeError('Failed to fetch'),
            'ShuffleFailed',
            false
        );

        expect(Object.isFrozen(netErr)).toBe(true);
        expect(netErr).toStrictEqual({
            errorCode: 'ShuffleFailed',
            isConnectionError: true
        });

        expect(
            classifyFetchFailure(new Error('boom'), 'InstantMixFailed', false)
        ).toStrictEqual({
            errorCode: 'InstantMixFailed',
            isConnectionError: false
        });
        expect(
            classifyFetchFailure('unknown-error', 'ConnectionFailed', true)
        ).toStrictEqual({
            errorCode: 'ConnectionFailed',
            isConnectionError: true
        });
    });

    test('raceWithAbort rejects immediately when passed an already-aborted signal', async () => {
        const controller = new AbortController();

        controller.abort();
        await expect(
            raceWithAbort(Promise.resolve('ok'), controller.signal)
        ).rejects.toMatchObject({ name: 'AbortError' });
    });
});

describe('createBitrateResolver', () => {
    test('honors sender override, null client ceiling fallback, caching within TTL, and re-probing after TTL expiry', async () => {
        let now = 1_000;
        let measuredBitrate = 18_000_000;
        const detectBitrate = vi.fn(() => Promise.resolve(measuredBitrate));
        const client = createMockClient({ detectBitrate });
        const resolver = createBitrateResolver(
            () => 40_000_000,
            () => now
        );

        expect(
            await resolver.resolve({
                client,
                maxBitrateOverride: 12_000_000
            })
        ).toBe(12_000_000);
        expect(detectBitrate).not.toHaveBeenCalled();

        expect(
            await resolver.resolve({
                client: null,
                maxBitrateOverride: null
            })
        ).toBe(40_000_000);

        expect(
            await resolver.resolve({
                client,
                maxBitrateOverride: 0
            })
        ).toBe(18_000_000);
        expect(detectBitrate).toHaveBeenCalledTimes(1);

        now += BITRATE_CACHE_TTL_MS - 1;
        measuredBitrate = 25_000_000;
        expect(
            await resolver.resolve({
                client,
                maxBitrateOverride: null
            })
        ).toBe(18_000_000);
        expect(detectBitrate).toHaveBeenCalledTimes(1);

        now += 1;
        measuredBitrate = 90_000_000;
        expect(
            await resolver.resolve({
                client,
                maxBitrateOverride: null
            })
        ).toBe(40_000_000);
        expect(detectBitrate).toHaveBeenCalledTimes(2);
    });

    test('deduplicates concurrent probes and never aborts the shared probe when one movie switches mid-probe', async () => {
        let now = 5_000;
        let resolveProbe: ((bitrate: number) => void) | undefined;
        const detectBitrate = vi.fn(
            (signal?: AbortSignal, ceiling?: number) =>
                new Promise<number>((resolve) => {
                    expect(signal).toBeUndefined();
                    expect(ceiling).toBe(40_000_000);
                    resolveProbe = resolve;
                })
        );
        const client = createMockClient({ detectBitrate });
        const resolver = createBitrateResolver(
            () => 40_000_000,
            () => now
        );

        const abortA = new AbortController();
        const abortB = new AbortController();

        const movieAPromise = resolver.resolve({
            client,
            maxBitrateOverride: null,
            signal: abortA.signal
        });
        const movieBPromise = resolver.resolve({
            client,
            maxBitrateOverride: null,
            signal: abortB.signal
        });

        expect(detectBitrate).toHaveBeenCalledTimes(1);

        abortA.abort();
        await expect(movieAPromise).rejects.toMatchObject({
            name: 'AbortError'
        });

        resolveProbe?.(22_000_000);
        await expect(movieBPromise).resolves.toBe(22_000_000);

        now += 1_000;
        expect(
            await resolver.resolve({
                client,
                maxBitrateOverride: null
            })
        ).toBe(22_000_000);
        expect(detectBitrate).toHaveBeenCalledTimes(1);
    });

    test('rejects immediately on pre-aborted signal, applies negative-cache cooldown after probe failure, and retries after cooldown or server switch', async () => {
        let now = 2_000;
        let shouldFail = true;
        const detectBitrate = vi.fn(() =>
            shouldFail
                ? Promise.reject(new Error('probe offline'))
                : Promise.resolve(16_000_000)
        );
        const client = createMockClient({ detectBitrate });
        const resolver = createBitrateResolver(
            () => 30_000_000,
            () => now
        );

        const preAborted = new AbortController();

        preAborted.abort();
        await expect(
            resolver.resolve({
                client,
                maxBitrateOverride: null,
                signal: preAborted.signal
            })
        ).rejects.toMatchObject({ name: 'AbortError' });
        expect(detectBitrate).not.toHaveBeenCalled();

        // First failure falls back to ceiling and records failure cooldown timestamp
        expect(
            await resolver.resolve({
                client,
                maxBitrateOverride: null
            })
        ).toBe(30_000_000);
        expect(detectBitrate).toHaveBeenCalledTimes(1);

        // During cooldown window, subsequent playback starts do NOT re-probe or stall
        shouldFail = false;
        now += BITRATE_FAILURE_COOLDOWN_MS - 1;
        expect(
            await resolver.resolve({
                client,
                maxBitrateOverride: null
            })
        ).toBe(30_000_000);
        expect(detectBitrate).toHaveBeenCalledTimes(1);

        // Switching to a different server bypasses the old server's failure cooldown
        const otherDetect = vi.fn(() => Promise.resolve(21_000_000));
        const otherClient = createMockJellyfinClient(
            { ...AUTH, serverAddress: 'https://jf-other.example' },
            { detectBitrate: otherDetect }
        );

        expect(
            await resolver.resolve({
                client: otherClient,
                maxBitrateOverride: null
            })
        ).toBe(21_000_000);
        expect(otherDetect).toHaveBeenCalledTimes(1);

        // Once cooldown expires on the original server, probe retries and caches measured bitrate
        now += 1;
        expect(
            await resolver.resolve({
                client,
                maxBitrateOverride: null
            })
        ).toBe(16_000_000);
        expect(detectBitrate).toHaveBeenCalledTimes(2);

        // Stale rejected probe from an earlier server does not clobber the active server's cache or cooldown
        let rejectSlowFail: ((err: Error) => void) | undefined;
        const slowFailClient = createMockJellyfinClient(
            { ...AUTH, serverAddress: 'https://jf-slow-fail.example' },
            {
                detectBitrate: vi.fn(
                    () =>
                        new Promise<number>((_resolve, reject) => {
                            rejectSlowFail = reject;
                        })
                )
            }
        );
        const stalePendingFail = resolver.resolve({
            client: slowFailClient,
            maxBitrateOverride: null
        });

        expect(
            await resolver.resolve({
                client: otherClient,
                maxBitrateOverride: null
            })
        ).toBe(21_000_000);
        rejectSlowFail?.(new Error('late timeout'));
        await expect(stalePendingFail).resolves.toBe(30_000_000);
    });

    test('never re-probes over an active stream after TTL expiry, invalidates on server switch, and ignores stale cross-server probes', async () => {
        let now = 1_000;
        let serverABitrate = 38_000_000;
        const detectA = vi.fn(() => Promise.resolve(serverABitrate));
        const clientA = createMockClient({ detectBitrate: detectA });
        const resolver = createBitrateResolver(
            () => 40_000_000,
            () => now
        );

        // Cold idle probe measures full 38 Mbps
        expect(
            await resolver.resolve({
                allowRefresh: true,
                client: clientA,
                maxBitrateOverride: null
            })
        ).toBe(38_000_000);
        expect(detectA).toHaveBeenCalledTimes(1);

        // 51 minutes later (well past 10m TTL) while movie is actively playing: reuse idle 38 Mbps, do NOT re-probe!
        now += BITRATE_CACHE_TTL_MS * 5;
        serverABitrate = 10_000_000;
        expect(
            await resolver.resolve({
                allowRefresh: false,
                client: clientA,
                maxBitrateOverride: null
            })
        ).toBe(38_000_000);
        expect(detectA).toHaveBeenCalledTimes(1);

        // Switching to a different Jellyfin server invalidates server A's cache and probes server B
        let resolveSlowB: ((v: number) => void) | undefined;
        const mockClientB = createMockJellyfinClient(
            { ...AUTH, serverAddress: 'https://jf-b.example' },
            {
                detectBitrate: vi.fn(
                    () =>
                        new Promise<number>((resolve) => {
                            resolveSlowB = resolve;
                        })
                )
            }
        );
        const mockClientC = createMockJellyfinClient(
            { ...AUTH, serverAddress: 'https://jf-c.example' },
            { detectBitrate: vi.fn(() => Promise.resolve(24_000_000)) }
        );

        const slowBPromise = resolver.resolve({
            allowRefresh: false,
            client: mockClientB,
            maxBitrateOverride: null
        });
        const fastCResult = await resolver.resolve({
            allowRefresh: true,
            client: mockClientC,
            maxBitrateOverride: null
        });

        expect(fastCResult).toBe(24_000_000);

        // Late completion from server B must NOT overwrite server C's cache
        resolveSlowB?.(9_000_000);
        await expect(slowBPromise).resolves.toBe(9_000_000);

        expect(
            await resolver.resolve({
                allowRefresh: true,
                client: mockClientC,
                maxBitrateOverride: null
            })
        ).toBe(24_000_000);
        expect(mockClientC.detectBitrate).toHaveBeenCalledTimes(1);
    });
});

describe('resolvePlaybackForItem', () => {
    test('returns null when item has no Id and supports both getItem lookup and skipItemLookup with all PlayOptions', async () => {
        const bitrateResolver = createBitrateResolver(
            () => 40_000_000,
            () => 10_000
        );
        const recordedRequests: PlaybackInfoRequest[] = [];
        const movieWithoutId: JellyfinItem = {
            MediaType: MOVIE.MediaType ?? null,
            Name: MOVIE.Name ?? null,
            RunTimeTicks: MOVIE.RunTimeTicks ?? null,
            Type: MOVIE.Type ?? null
        };
        const getItem = vi.fn(() => Promise.resolve(movieWithoutId));
        const getPlaybackInfo = vi.fn(
            (_id: string, request: PlaybackInfoRequest) => {
                recordedRequests.push(request);

                return Promise.resolve(DIRECT_PLAY_INFO);
            }
        );
        const client = createMockClient({ getItem, getPlaybackInfo });
        const abort = new AbortController();

        expect(
            await resolvePlaybackForItem({
                bitrateResolver,
                capabilities: CAPS,
                client,
                generation: 1,
                getCurrentTimeSec: () => 12,
                isCurrentGeneration: () => true,
                item: { Name: 'Missing Id' },
                maxBitrateOverride: 20_000_000,
                options: { items: [] },
                signal: abort.signal,
                skipItemLookup: false
            })
        ).toBeNull();

        const lookupEvent = await resolvePlaybackForItem({
            bitrateResolver,
            capabilities: CAPS,
            client,
            generation: 1,
            getCurrentTimeSec: () => 12,
            isCurrentGeneration: () => true,
            item: MOVIE,
            maxBitrateOverride: 20_000_000,
            options: {
                audioStreamIndex: 1,
                forceTranscode: true,
                items: [],
                liveStreamId: 'ls-9',
                mediaSourceId: 'ms-9',
                startPositionTicks: 50_000_000,
                subtitleStreamIndex: 3
            },
            signal: abort.signal,
            skipItemLookup: false
        });

        expect(getItem).toHaveBeenCalledTimes(1);
        expect(getPlaybackInfo).toHaveBeenCalledWith(
            'movie-1',
            expect.objectContaining({
                AudioStreamIndex: 1,
                EnableDirectPlay: false,
                EnableDirectStream: false,
                LiveStreamId: 'ls-9',
                MaxStreamingBitrate: 20_000_000,
                MediaSourceId: 'ms-9',
                StartTimeTicks: 50_000_000,
                SubtitleStreamIndex: 3
            }),
            abort.signal
        );
        expect(lookupEvent?.type).toBe('PlaybackReady');

        const skippedEvent = await resolvePlaybackForItem({
            bitrateResolver,
            capabilities: CAPS,
            client,
            generation: 2,
            getCurrentTimeSec: () => 5,
            isCurrentGeneration: () => true,
            item: MOVIE,
            maxBitrateOverride: 20_000_000,
            options: { items: [] },
            signal: abort.signal,
            skipItemLookup: true
        });

        expect(getItem).toHaveBeenCalledTimes(1);
        expect(recordedRequests[1]?.StartTimeTicks).toBe(0);
        expect(skippedEvent?.type).toBe('PlaybackReady');
    });

    test('handles PlaybackInfo ErrorCode, empty MediaSources, missing PlaySessionId, and network ConnectionFailed', async () => {
        const bitrateResolver = createBitrateResolver(
            () => 40_000_000,
            () => 10_000
        );
        const abort = new AbortController();

        const errorCodeClient = createMockClient({
            getPlaybackInfo: vi.fn(() =>
                Promise.resolve({ ErrorCode: 'RateLimitExceeded' })
            )
        });

        expect(
            await resolvePlaybackForItem({
                bitrateResolver,
                capabilities: CAPS,
                client: errorCodeClient,
                generation: 1,
                getCurrentTimeSec: () => 0,
                isCurrentGeneration: () => true,
                item: MOVIE,
                maxBitrateOverride: 20_000_000,
                options: { items: [] },
                signal: abort.signal,
                skipItemLookup: true
            })
        ).toStrictEqual({
            errorCode: 'RateLimitExceeded',
            generation: 1,
            isConnectionError: false,
            type: 'PlaybackResolutionFailed'
        });

        const emptySourcesClient = createMockClient({
            getPlaybackInfo: vi.fn(() =>
                Promise.resolve({ PlaySessionId: 'ps-empty' })
            )
        });

        expect(
            await resolvePlaybackForItem({
                bitrateResolver,
                capabilities: CAPS,
                client: emptySourcesClient,
                generation: 2,
                getCurrentTimeSec: () => 0,
                isCurrentGeneration: () => true,
                item: MOVIE,
                maxBitrateOverride: 20_000_000,
                options: { items: [] },
                signal: abort.signal,
                skipItemLookup: true
            })
        ).toStrictEqual({
            errorCode: 'NoCompatibleStream',
            generation: 2,
            isConnectionError: false,
            type: 'PlaybackResolutionFailed'
        });

        const missingSessionClient = createMockClient({
            getPlaybackInfo: vi.fn(() =>
                Promise.resolve({
                    MediaSources: DIRECT_PLAY_INFO.MediaSources ?? []
                })
            )
        });

        expect(
            await resolvePlaybackForItem({
                bitrateResolver,
                capabilities: CAPS,
                client: missingSessionClient,
                generation: 3,
                getCurrentTimeSec: () => 0,
                isCurrentGeneration: () => true,
                item: MOVIE,
                maxBitrateOverride: 20_000_000,
                options: { items: [] },
                signal: abort.signal,
                skipItemLookup: true
            })
        ).toStrictEqual({
            errorCode: 'NoCompatibleStream',
            generation: 3,
            isConnectionError: false,
            type: 'PlaybackResolutionFailed'
        });

        const offlineClient = createMockClient({
            getPlaybackInfo: vi.fn(() => Promise.reject(new Error('offline')))
        });

        expect(
            await resolvePlaybackForItem({
                bitrateResolver,
                capabilities: CAPS,
                client: offlineClient,
                generation: 4,
                getCurrentTimeSec: () => 0,
                isCurrentGeneration: () => true,
                item: MOVIE,
                maxBitrateOverride: 20_000_000,
                options: { items: [] },
                signal: abort.signal,
                skipItemLookup: true
            })
        ).toStrictEqual({
            errorCode: 'ConnectionFailed',
            generation: 4,
            isConnectionError: true,
            type: 'PlaybackResolutionFailed'
        });

        const timeoutClient = createMockClient({
            getPlaybackInfo: vi.fn(() =>
                Promise.reject(
                    new JellyfinTimeoutError(
                        'https://jf.example/PlaybackInfo',
                        15_000
                    )
                )
            )
        });

        expect(
            await resolvePlaybackForItem({
                bitrateResolver,
                capabilities: CAPS,
                client: timeoutClient,
                generation: 5,
                getCurrentTimeSec: () => 0,
                isCurrentGeneration: () => true,
                item: MOVIE,
                maxBitrateOverride: 20_000_000,
                options: { items: [] },
                signal: abort.signal,
                skipItemLookup: true
            })
        ).toStrictEqual({
            errorCode: 'ConnectionTimedOut',
            generation: 5,
            isConnectionError: true,
            isTimeout: true,
            type: 'PlaybackResolutionFailed'
        });

        const httpClient = createMockClient({
            getPlaybackInfo: vi.fn(() =>
                Promise.reject(
                    new JellyfinHttpError(
                        502,
                        'https://jf.example/PlaybackInfo',
                        'Bad Gateway'
                    )
                )
            )
        });

        expect(
            await resolvePlaybackForItem({
                bitrateResolver,
                capabilities: CAPS,
                client: httpClient,
                generation: 6,
                getCurrentTimeSec: () => 0,
                isCurrentGeneration: () => true,
                item: MOVIE,
                maxBitrateOverride: 20_000_000,
                options: { items: [] },
                signal: abort.signal,
                skipItemLookup: true
            })
        ).toStrictEqual({
            errorCode: 'ConnectionFailed',
            generation: 6,
            httpStatus: 502,
            isConnectionError: false,
            type: 'PlaybackResolutionFailed'
        });

        const typeErrorClient = createMockClient({
            getPlaybackInfo: vi.fn(() =>
                Promise.reject(new TypeError('Failed to fetch'))
            )
        });

        expect(
            await resolvePlaybackForItem({
                bitrateResolver,
                capabilities: CAPS,
                client: typeErrorClient,
                generation: 7,
                getCurrentTimeSec: () => 0,
                isCurrentGeneration: () => true,
                item: MOVIE,
                maxBitrateOverride: 20_000_000,
                options: { items: [] },
                signal: abort.signal,
                skipItemLookup: true
            })
        ).toStrictEqual({
            errorCode: 'ConnectionFailed',
            generation: 7,
            isConnectionError: true,
            type: 'PlaybackResolutionFailed'
        });
    });

    test('rejects blank transcode URLs before load, preserves photos, and resolves an alternate HLS source', async () => {
        const blank = {
            Id: 'blank',
            SupportsTranscoding: true,
            TranscodingUrl: ' \t '
        };
        let info: PlaybackInfoResponse = {
            MediaSources: [blank],
            PlaySessionId: 'ps-blank'
        };
        const client = createMockClient({
            getPlaybackInfo: vi.fn(() => Promise.resolve(info))
        });
        const params = sourceRequest(client, blank.Id);

        expect(await resolvePlaybackForItem(params)).toStrictEqual({
            errorCode: 'NoCompatibleStream',
            generation: 1,
            isConnectionError: false,
            type: 'PlaybackResolutionFailed'
        });
        expect(
            await resolvePlaybackForItem({
                ...params,
                item: { Id: 'photo-1', Type: 'Photo' }
            })
        ).toMatchObject({
            loadSpec: {
                contentId:
                    'https://jf.example/Items/photo-1/Download?ApiKey=tok-1',
                contentType: 'image/jpeg'
            },
            type: 'PlaybackReady'
        });

        const alternate = {
            Id: 'valid',
            SupportsTranscoding: true,
            TranscodingSubProtocol: 'hls',
            TranscodingUrl: '/main.m3u8?SegmentContainer=mp4'
        };

        info = { ...info, MediaSources: [blank, alternate] };
        expect(await resolvePlaybackForItem(params)).toMatchObject({
            loadSpec: {
                contentId: 'https://jf.example/main.m3u8?SegmentContainer=mp4',
                hlsSegmentFormat: 'FMP4'
            },
            mediaSource: { Id: 'valid' },
            type: 'PlaybackReady'
        });
    });

    test('validates a live URL after opening, releases unusable handles and tries an already playable alternate', async () => {
        const source = {
            Id: 'tuner',
            RequiresOpening: true,
            SupportsTranscoding: true
        };
        const closeLiveStream = vi.fn(() => Promise.resolve());
        let opened: LiveStreamResponse = {
            MediaSource: { LiveStreamId: 'good', TranscodingUrl: '/live.mp4' }
        };
        let info: PlaybackInfoResponse = {
            MediaSources: [source],
            PlaySessionId: 'ps-tuner'
        };
        const openLiveStream = vi.fn(() => Promise.resolve(opened));
        const client = createMockClient({
            closeLiveStream,
            getPlaybackInfo: vi.fn(() => Promise.resolve(info)),
            openLiveStream
        });
        const params = sourceRequest(client, source.Id);

        expect(await resolvePlaybackForItem(params)).toMatchObject({
            loadSpec: { contentId: 'https://jf.example/live.mp4' },
            type: 'PlaybackReady'
        });
        expect(closeLiveStream).not.toHaveBeenCalled();

        opened = {
            MediaSource: { LiveStreamId: 'unusable', TranscodingUrl: '  ' }
        };
        expect(await resolvePlaybackForItem(params)).toMatchObject({
            errorCode: 'NoCompatibleStream',
            isConnectionError: false,
            type: 'PlaybackResolutionFailed'
        });
        expect(closeLiveStream).toHaveBeenCalledWith('unusable');

        opened = {};
        info = {
            ...info,
            MediaSources: [
                source,
                { Id: 'alternate', SupportsDirectStream: true }
            ]
        };
        expect(await resolvePlaybackForItem(params)).toMatchObject({
            loadSpec: { customData: { playMethod: 'DirectStream' } },
            mediaSource: { Id: 'alternate' },
            type: 'PlaybackReady'
        });
        expect(openLiveStream).toHaveBeenCalledTimes(3);
        expect(closeLiveStream).toHaveBeenCalledTimes(1);
    });

    test('forwards audioStreamIndex and subtitleStreamIndex to openLiveStream and handles both returned and omitted MediaSource', async () => {
        const bitrateResolver = createBitrateResolver(
            () => 40_000_000,
            () => 10_000
        );
        const liveRequests: OpenLiveStreamRequest[] = [];
        let liveResponse: LiveStreamResponse = {
            MediaSource: {
                Container: 'mkv',
                Id: 'live-opened',
                LiveStreamId: 'ls-opened',
                SupportsTranscoding: true,
                TranscodingContainer: 'mp4',
                TranscodingSubProtocol: 'hls',
                TranscodingUrl: '/videos/movie-1/live.m3u8'
            }
        };

        const client = createMockClient({
            getPlaybackInfo: vi.fn(() =>
                Promise.resolve({
                    MediaSources: [
                        {
                            Container: 'ts',
                            Id: 'live-raw',
                            OpenToken: 'open-tok-1',
                            RequiresOpening: true,
                            SupportsTranscoding: true,
                            TranscodingContainer: 'mp4',
                            TranscodingSubProtocol: 'hls',
                            TranscodingUrl: '/videos/movie-1/raw.m3u8'
                        }
                    ],
                    PlaySessionId: 'ps-live'
                })
            ),
            openLiveStream: vi.fn((req: OpenLiveStreamRequest) => {
                liveRequests.push(req);

                return Promise.resolve(liveResponse);
            })
        });
        const abort = new AbortController();

        const withIndexes = await resolvePlaybackForItem({
            bitrateResolver,
            capabilities: CAPS,
            client,
            generation: 1,
            getCurrentTimeSec: () => 0,
            isCurrentGeneration: () => true,
            item: MOVIE,
            maxBitrateOverride: 20_000_000,
            options: {
                audioStreamIndex: 2,
                items: [],
                startPositionTicks: 10_000_000,
                subtitleStreamIndex: 5
            },
            signal: abort.signal,
            skipItemLookup: true
        });

        expect(liveRequests[0]).toMatchObject({
            AudioStreamIndex: 2,
            ItemId: 'movie-1',
            OpenToken: 'open-tok-1',
            PlaySessionId: 'ps-live',
            StartTimeTicks: 10_000_000,
            SubtitleStreamIndex: 5
        });
        expect(withIndexes?.type).toBe('PlaybackReady');

        if (withIndexes?.type === 'PlaybackReady') {
            expect(withIndexes.mediaSource.LiveStreamId).toBe('ls-opened');
        }

        liveResponse = {};

        const withoutIndexes = await resolvePlaybackForItem({
            bitrateResolver,
            capabilities: CAPS,
            client,
            generation: 2,
            getCurrentTimeSec: () => 0,
            isCurrentGeneration: () => true,
            item: MOVIE,
            maxBitrateOverride: 20_000_000,
            options: { items: [] },
            signal: abort.signal,
            skipItemLookup: true
        });

        expect(liveRequests[1]).toMatchObject({
            AudioStreamIndex: null,
            StartTimeTicks: 0,
            SubtitleStreamIndex: null
        });
        expect(withoutIndexes?.type).toBe('PlaybackReady');

        if (withoutIndexes?.type === 'PlaybackReady') {
            expect(withoutIndexes.mediaSource.Id).toBe('live-raw');
        }
    });

    test('returns null cleanly when aborted or superseded at every async hop', async () => {
        const bitrateResolver = createBitrateResolver(
            () => 40_000_000,
            () => 10_000
        );

        let isCurrent = true;
        const abortAfterGetItem = new AbortController();
        const clientHop1 = createMockClient({
            getItem: vi.fn(() => {
                abortAfterGetItem.abort();

                return Promise.resolve(MOVIE);
            })
        });

        expect(
            await resolvePlaybackForItem({
                bitrateResolver,
                capabilities: CAPS,
                client: clientHop1,
                generation: 1,
                getCurrentTimeSec: () => 0,
                isCurrentGeneration: () => isCurrent,
                item: MOVIE,
                maxBitrateOverride: 20_000_000,
                options: { items: [] },
                signal: abortAfterGetItem.signal,
                skipItemLookup: false
            })
        ).toBeNull();

        const abortAfterBitrate = new AbortController();
        const customBitrateResolver = {
            resolve: vi.fn(() => {
                isCurrent = false;

                return Promise.resolve(20_000_000);
            })
        };

        expect(
            await resolvePlaybackForItem({
                bitrateResolver: customBitrateResolver,
                capabilities: CAPS,
                client: createMockClient(),
                generation: 2,
                getCurrentTimeSec: () => 0,
                isCurrentGeneration: () => isCurrent,
                item: MOVIE,
                maxBitrateOverride: null,
                options: { items: [] },
                signal: abortAfterBitrate.signal,
                skipItemLookup: true
            })
        ).toBeNull();

        isCurrent = true;

        const abortAfterPlaybackInfo = new AbortController();
        const clientHop3 = createMockClient({
            getPlaybackInfo: vi.fn(() => {
                isCurrent = false;

                return Promise.resolve(DIRECT_PLAY_INFO);
            })
        });

        expect(
            await resolvePlaybackForItem({
                bitrateResolver,
                capabilities: CAPS,
                client: clientHop3,
                generation: 3,
                getCurrentTimeSec: () => 0,
                isCurrentGeneration: () => isCurrent,
                item: MOVIE,
                maxBitrateOverride: 20_000_000,
                options: { items: [] },
                signal: abortAfterPlaybackInfo.signal,
                skipItemLookup: true
            })
        ).toBeNull();

        isCurrent = true;

        const abortAfterLive = new AbortController();
        const clientHop4 = createMockClient({
            getPlaybackInfo: vi.fn(() =>
                Promise.resolve({
                    MediaSources: [
                        {
                            Container: 'ts',
                            Id: 'live-1',
                            OpenToken: 'tok',
                            RequiresOpening: true,
                            SupportsTranscoding: true,
                            TranscodingContainer: 'mp4',
                            TranscodingSubProtocol: 'hls',
                            TranscodingUrl: '/live.m3u8'
                        }
                    ],
                    PlaySessionId: 'ps-live'
                })
            ),
            openLiveStream: vi.fn(() => {
                abortAfterLive.abort();

                return Promise.resolve({});
            })
        });

        expect(
            await resolvePlaybackForItem({
                bitrateResolver,
                capabilities: CAPS,
                client: clientHop4,
                generation: 4,
                getCurrentTimeSec: () => 0,
                isCurrentGeneration: () => isCurrent,
                item: MOVIE,
                maxBitrateOverride: 20_000_000,
                options: { items: [] },
                signal: abortAfterLive.signal,
                skipItemLookup: true
            })
        ).toBeNull();

        const abortError = new Error('Aborted');

        abortError.name = 'AbortError';

        const abortingClient = createMockClient({
            getPlaybackInfo: vi.fn(() => Promise.reject(abortError))
        });

        expect(
            await resolvePlaybackForItem({
                bitrateResolver,
                capabilities: CAPS,
                client: abortingClient,
                generation: 5,
                getCurrentTimeSec: () => 0,
                isCurrentGeneration: () => true,
                item: MOVIE,
                maxBitrateOverride: 20_000_000,
                options: { items: [] },
                signal: new AbortController().signal,
                skipItemLookup: true
            })
        ).toBeNull();

        const staleErrorClient = createMockClient({
            getPlaybackInfo: vi.fn(() => Promise.reject(new Error('reset')))
        });

        expect(
            await resolvePlaybackForItem({
                bitrateResolver,
                capabilities: CAPS,
                client: staleErrorClient,
                generation: 6,
                getCurrentTimeSec: () => 0,
                isCurrentGeneration: () => false,
                item: MOVIE,
                maxBitrateOverride: 20_000_000,
                options: { items: [] },
                signal: new AbortController().signal,
                skipItemLookup: true
            })
        ).toBeNull();
    });

    test('forwards capabilityOverrides into buildDeviceProfile for surgical downgrade and user preference caps', async () => {
        const hdrCaps = probeDeviceCapabilities(
            (mimeType, codecs) =>
                mimeType === 'video/mp4' &&
                (codecs === undefined ||
                    codecs.length === 0 ||
                    codecs.startsWith('avc1') ||
                    codecs.startsWith('hvc1') ||
                    codecs.startsWith('ac-3')),
            { displaySupported: true, dvSupported: true, hdrSupported: true }
        );
        const bitrateResolver = createBitrateResolver(
            () => 40_000_000,
            () => 10_000
        );
        const recordedRequests: PlaybackInfoRequest[] = [];
        const client = createMockClient({
            getPlaybackInfo: vi.fn((_id: string, req: PlaybackInfoRequest) => {
                recordedRequests.push(req);

                return Promise.resolve(DIRECT_PLAY_INFO);
            })
        });
        const overrides: CapabilityOverrides = {
            disableAv1: true,
            disableClientSubtitles: true,
            disableHdr: true,
            disableHevc: true,
            disableSurround: true
        };

        const event = await resolvePlaybackForItem({
            bitrateResolver,
            capabilities: hdrCaps,
            capabilityOverrides: overrides,
            client,
            generation: 1,
            getCurrentTimeSec: () => 0,
            isCurrentGeneration: () => true,
            item: MOVIE,
            maxBitrateOverride: 15_000_000,
            options: { items: [] },
            signal: new AbortController().signal,
            skipItemLookup: true
        });

        expect(event?.type).toBe('PlaybackReady');

        const profile = recordedRequests[0]?.DeviceProfile;

        expect(profile?.SubtitleProfiles.map((s) => s.Format)).toStrictEqual([
            'vtt'
        ]);
        expect(
            profile?.CodecProfiles.some(
                (c) => c.Type === 'Video' && c.Codec === 'hevc'
            )
        ).toBe(false);
        expect(
            profile?.DirectPlayProfiles.some(
                (p) => p.Type === 'Audio' && p.AudioCodec === 'ac3'
            )
        ).toBe(false);
    });

    test('honors preferred options.mediaSourceId across multi-version MediaSources, forwards playbackRate, and produces resized poster metadata', async () => {
        const bitrateResolver = createBitrateResolver(
            () => 40_000_000,
            () => 10_000
        );
        const multiVersionMovie: JellyfinItem = {
            ...MOVIE,
            ImageTags: { Primary: 'poster-tag-1' }
        };
        const client = createMockClient({
            getPlaybackInfo: vi.fn(() =>
                Promise.resolve({
                    MediaSources: [
                        {
                            Container: 'mp4',
                            Id: 'src-theatrical',
                            MediaStreams: [],
                            Protocol: 'Http',
                            RunTimeTicks: 36_000_000_000,
                            SupportsDirectPlay: true,
                            SupportsDirectStream: true,
                            SupportsTranscoding: true
                        },
                        {
                            Container: 'mkv',
                            Id: 'src-directors-cut',
                            MediaStreams: [],
                            Protocol: 'Http',
                            RunTimeTicks: 42_000_000_000,
                            SupportsDirectPlay: false,
                            SupportsDirectStream: true,
                            SupportsTranscoding: true
                        }
                    ],
                    PlaySessionId: 'ps-multi'
                })
            )
        });

        const withOverrides = await resolvePlaybackForItem({
            bitrateResolver,
            capabilities: CAPS,
            client,
            generation: 1,
            getCurrentTimeSec: () => 0,
            isCurrentGeneration: () => true,
            item: multiVersionMovie,
            maxBitrateOverride: 20_000_000,
            options: {
                items: [],
                mediaSourceId: 'src-directors-cut'
            },
            playbackRate: 1.5,
            signal: new AbortController().signal,
            skipItemLookup: true
        });

        expect(withOverrides?.type).toBe('PlaybackReady');

        if (withOverrides?.type === 'PlaybackReady') {
            expect(withOverrides.mediaSource.Id).toBe('src-directors-cut');
            expect(withOverrides.loadSpec.customData.mediaSourceId).toBe(
                'src-directors-cut'
            );
            expect(withOverrides.loadSpec.playbackRate).toBe(1.5);
            expect(withOverrides.loadSpec.metadata.posterUrl).toBe(
                'https://jf.example/Items/movie-1/Images/Primary/0?tag=poster-tag-1&maxWidth=600&quality=85'
            );
        }

        const defaultRate = await resolvePlaybackForItem({
            bitrateResolver,
            capabilities: CAPS,
            client,
            generation: 2,
            getCurrentTimeSec: () => 0,
            isCurrentGeneration: () => true,
            item: multiVersionMovie,
            maxBitrateOverride: 20_000_000,
            options: { items: [] },
            signal: new AbortController().signal,
            skipItemLookup: true
        });

        expect(defaultRate?.type).toBe('PlaybackReady');

        if (defaultRate?.type === 'PlaybackReady') {
            expect(defaultRate.mediaSource.Id).toBe('src-theatrical');
            expect(defaultRate.loadSpec.playbackRate).toBeUndefined();
        }
    });

    test('overlaps waitForPreferences with getItem and bitrateResolver, then reads fresh capability and bitrate overrides before PlaybackInfo', async () => {
        const hdrCaps = probeDeviceCapabilities(
            (mimeType, codecs) =>
                mimeType === 'video/mp4' &&
                (codecs === undefined ||
                    codecs.length === 0 ||
                    codecs.startsWith('avc1') ||
                    codecs.startsWith('hvc1') ||
                    codecs.startsWith('ac-3')),
            { displaySupported: true, dvSupported: true, hdrSupported: true }
        );
        const bitrateResolver = createBitrateResolver(
            () => 40_000_000,
            () => 10_000
        );
        let resolvePrefs: (() => void) | undefined;
        let prefsLoaded = false;
        let currentOverrides: CapabilityOverrides = EMPTY_CAPABILITY_OVERRIDES;
        let currentMaxBitrate: number | null = null;
        const recordedRequests: PlaybackInfoRequest[] = [];
        const liveRequests: OpenLiveStreamRequest[] = [];
        const getItem = vi.fn(() => Promise.resolve(MOVIE));
        const detectBitrate = vi.fn(() => Promise.resolve(28_000_000));
        const getPlaybackInfo = vi.fn(
            (_id: string, req: PlaybackInfoRequest) => {
                recordedRequests.push(req);

                return Promise.resolve({
                    MediaSources: [
                        {
                            Container: 'ts',
                            Id: 'live-parallel',
                            OpenToken: 'tok-parallel',
                            RequiresOpening: true,
                            SupportsTranscoding: true,
                            TranscodingContainer: 'mp4',
                            TranscodingSubProtocol: 'hls',
                            TranscodingUrl: '/videos/movie-1/live.m3u8'
                        }
                    ],
                    PlaySessionId: 'ps-parallel'
                });
            }
        );
        const openLiveStream = vi.fn((req: OpenLiveStreamRequest) => {
            liveRequests.push(req);

            return Promise.resolve({});
        });
        const client = createMockClient({
            detectBitrate,
            getItem,
            getPlaybackInfo,
            openLiveStream
        });
        const waitForPreferences = vi.fn(
            (signal?: AbortSignal) =>
                new Promise<void>((resolve) => {
                    expect(signal).toBe(abort.signal);
                    resolvePrefs = (): void => {
                        prefsLoaded = true;
                        currentOverrides = {
                            ...EMPTY_CAPABILITY_OVERRIDES,
                            disableHdr: true,
                            disableHevc: true,
                            disableSurround: true
                        };
                        currentMaxBitrate = 12_000_000;
                        resolve();
                    };
                })
        );
        const getCapabilityOverrides = vi.fn(() => {
            expect(prefsLoaded).toBe(true);

            return currentOverrides;
        });
        const getMaxBitrateOverride = vi.fn(() => {
            expect(prefsLoaded).toBe(true);

            return currentMaxBitrate;
        });
        const abort = new AbortController();

        const pending = resolvePlaybackForItem({
            bitrateResolver,
            capabilities: hdrCaps,
            client,
            generation: 1,
            getCapabilityOverrides,
            getCurrentTimeSec: () => 0,
            getMaxBitrateOverride,
            isCurrentGeneration: () => true,
            item: MOVIE,
            maxBitrateOverride: null,
            options: { items: [] },
            signal: abort.signal,
            skipItemLookup: false,
            waitForPreferences
        });

        await Promise.resolve();
        expect(waitForPreferences).toHaveBeenCalledTimes(1);
        expect(getItem).toHaveBeenCalledTimes(1);
        expect(detectBitrate).toHaveBeenCalledTimes(1);
        expect(getPlaybackInfo).not.toHaveBeenCalled();
        expect(getCapabilityOverrides).not.toHaveBeenCalled();
        expect(getMaxBitrateOverride).not.toHaveBeenCalled();

        resolvePrefs?.();

        const resolved = await pending;

        expect(resolved?.type).toBe('PlaybackReady');
        expect(getCapabilityOverrides).toHaveBeenCalledTimes(1);
        expect(getMaxBitrateOverride).toHaveBeenCalledTimes(1);
        expect(recordedRequests[0]?.MaxStreamingBitrate).toBe(12_000_000);
        expect(liveRequests[0]?.MaxStreamingBitrate).toBe(12_000_000);
        expect(
            recordedRequests[0]?.DeviceProfile.CodecProfiles.some(
                (c) => c.Type === 'Video' && c.Codec === 'hevc'
            )
        ).toBe(false);
        expect(
            recordedRequests[0]?.DeviceProfile.DirectPlayProfiles.some(
                (p) => p.Type === 'Audio' && p.AudioCodec === 'ac3'
            )
        ).toBe(false);

        // Non-positive override (0) and null both fall back to measured bitrate (28 Mbps)
        currentMaxBitrate = 0;

        const zeroOverride = await resolvePlaybackForItem({
            bitrateResolver,
            capabilities: hdrCaps,
            client,
            generation: 2,
            getCapabilityOverrides: () => EMPTY_CAPABILITY_OVERRIDES,
            getCurrentTimeSec: () => 0,
            getMaxBitrateOverride: () => currentMaxBitrate,
            isCurrentGeneration: () => true,
            item: MOVIE,
            maxBitrateOverride: 0,
            options: { items: [] },
            signal: abort.signal,
            skipItemLookup: true,
            waitForPreferences: () => Promise.resolve()
        });

        expect(zeroOverride?.type).toBe('PlaybackReady');
        expect(recordedRequests[1]?.MaxStreamingBitrate).toBe(28_000_000);

        // Explicit positive override higher than measured bitrate is honored verbatim
        const higherOverride = await resolvePlaybackForItem({
            bitrateResolver,
            capabilities: hdrCaps,
            client,
            generation: 3,
            getCapabilityOverrides: () => EMPTY_CAPABILITY_OVERRIDES,
            getCurrentTimeSec: () => 0,
            getMaxBitrateOverride: () => 50_000_000,
            isCurrentGeneration: () => true,
            item: MOVIE,
            maxBitrateOverride: null,
            options: { items: [] },
            signal: abort.signal,
            skipItemLookup: true,
            waitForPreferences: () => Promise.resolve()
        });

        expect(higherOverride?.type).toBe('PlaybackReady');
        expect(recordedRequests[2]?.MaxStreamingBitrate).toBe(50_000_000);
    });

    test('returns null cleanly when waitForPreferences aborts or generation turns stale mid-wait', async () => {
        const bitrateResolver = createBitrateResolver(
            () => 40_000_000,
            () => 10_000
        );
        const getPlaybackInfo = vi.fn(() => Promise.resolve(DIRECT_PLAY_INFO));
        const client = createMockClient({ getPlaybackInfo });
        const abort = new AbortController();
        const abortErr = new Error('Aborted');

        abortErr.name = 'AbortError';

        const abortedEvent = await resolvePlaybackForItem({
            bitrateResolver,
            capabilities: CAPS,
            client,
            generation: 1,
            getCurrentTimeSec: () => 0,
            isCurrentGeneration: () => true,
            item: MOVIE,
            maxBitrateOverride: 20_000_000,
            options: { items: [] },
            signal: abort.signal,
            skipItemLookup: true,
            waitForPreferences: () => Promise.reject(abortErr)
        });

        expect(abortedEvent).toBeNull();
        expect(getPlaybackInfo).not.toHaveBeenCalled();

        let isCurrent = true;
        const getCapabilityOverrides = vi.fn(() => EMPTY_CAPABILITY_OVERRIDES);
        const getMaxBitrateOverride = vi.fn(() => 10_000_000);

        const staleEvent = await resolvePlaybackForItem({
            bitrateResolver,
            capabilities: CAPS,
            client,
            generation: 2,
            getCapabilityOverrides,
            getCurrentTimeSec: () => 0,
            getMaxBitrateOverride,
            isCurrentGeneration: () => isCurrent,
            item: MOVIE,
            maxBitrateOverride: null,
            options: { items: [] },
            signal: abort.signal,
            skipItemLookup: true,
            waitForPreferences: () => {
                isCurrent = false;

                return Promise.resolve();
            }
        });

        expect(staleEvent).toBeNull();
        expect(getCapabilityOverrides).not.toHaveBeenCalled();
        expect(getMaxBitrateOverride).not.toHaveBeenCalled();
        expect(getPlaybackInfo).not.toHaveBeenCalled();
    });

    test('never blocks on a slow BitrateTest when DisplayPreferences provides maxBitrateCap, suppresses background rejections, and re-probes when a saved cap is cleared back to Auto', async () => {
        // Case A: slow hanging BitrateTest must NOT block PlaybackInfo once DisplayPreferences delivers maxBitrateCap
        let rejectSlowProbe: ((err: Error) => void) | undefined;
        const slowBitrateResolver = {
            resolve: vi.fn(
                () =>
                    new Promise<number>((_resolve, reject) => {
                        rejectSlowProbe = reject;
                    })
            )
        };
        const recordedRequests: PlaybackInfoRequest[] = [];
        const getPlaybackInfo = vi.fn(
            (_id: string, req: PlaybackInfoRequest) => {
                recordedRequests.push(req);

                return Promise.resolve(DIRECT_PLAY_INFO);
            }
        );
        const client = createMockClient({ getPlaybackInfo });
        let loadedCap: number | null = null;
        const caseA = await resolvePlaybackForItem({
            bitrateResolver: slowBitrateResolver,
            capabilities: CAPS,
            client,
            generation: 1,
            getCurrentTimeSec: () => 0,
            getMaxBitrateOverride: () => loadedCap,
            isCurrentGeneration: () => true,
            item: MOVIE,
            maxBitrateOverride: null,
            options: { items: [] },
            signal: new AbortController().signal,
            skipItemLookup: true,
            waitForPreferences: () => {
                loadedCap = 12_000_000;

                return Promise.resolve();
            }
        });

        expect(caseA?.type).toBe('PlaybackReady');
        expect(slowBitrateResolver.resolve).toHaveBeenCalledTimes(1);
        expect(recordedRequests[0]?.MaxStreamingBitrate).toBe(12_000_000);

        // Background rejection of the detached BitrateTest promise must NEVER surface as an unhandled rejection
        rejectSlowProbe?.(new Error('background probe aborted'));
        await Promise.resolve();
        await Promise.resolve();

        // Case B: initial maxBitrateOverride was 12 Mbps, then ReloadPreferences clears it to null (Auto) -> resolves fresh bitrate
        let resolveReloadPrefs: (() => void) | undefined;
        let currentCap: number | null = 12_000_000;
        const freshBitrateResolver = {
            resolve: vi.fn(() => Promise.resolve(28_000_000))
        };
        const pendingCaseB = resolvePlaybackForItem({
            allowBitrateRefresh: true,
            bitrateResolver: freshBitrateResolver,
            capabilities: CAPS,
            client,
            generation: 2,
            getCurrentTimeSec: () => 0,
            getMaxBitrateOverride: () => currentCap,
            isCurrentGeneration: () => true,
            item: MOVIE,
            maxBitrateOverride: 12_000_000,
            options: { items: [] },
            signal: new AbortController().signal,
            skipItemLookup: true,
            waitForPreferences: () =>
                new Promise<void>((resolve) => {
                    resolveReloadPrefs = (): void => {
                        currentCap = null;
                        resolve();
                    };
                })
        });

        await Promise.resolve();
        expect(freshBitrateResolver.resolve).not.toHaveBeenCalled();

        resolveReloadPrefs?.();

        const caseB = await pendingCaseB;

        expect(caseB?.type).toBe('PlaybackReady');
        expect(freshBitrateResolver.resolve).toHaveBeenCalledTimes(1);
        expect(freshBitrateResolver.resolve).toHaveBeenCalledWith(
            expect.objectContaining({
                allowRefresh: true,
                maxBitrateOverride: null
            })
        );
        expect(recordedRequests[1]?.MaxStreamingBitrate).toBe(28_000_000);

        // Stale generation after waitForPreferences resolves while itemPromise is still in flight returns null cleanly
        let resolveSlowItem: ((item: JellyfinItem) => void) | undefined;
        let currentGen = true;
        const slowItemClient = createMockClient({
            getItem: vi.fn(
                () =>
                    new Promise<JellyfinItem>((resolve) => {
                        resolveSlowItem = resolve;
                    })
            ),
            getPlaybackInfo
        });
        const pendingStale = resolvePlaybackForItem({
            bitrateResolver: freshBitrateResolver,
            capabilities: CAPS,
            client: slowItemClient,
            generation: 3,
            getCurrentTimeSec: () => 0,
            isCurrentGeneration: () => currentGen,
            item: MOVIE,
            maxBitrateOverride: 15_000_000,
            options: { items: [] },
            signal: new AbortController().signal,
            skipItemLookup: false,
            waitForPreferences: () => Promise.resolve()
        });

        await Promise.resolve();
        await Promise.resolve();
        currentGen = false;
        resolveSlowItem?.(MOVIE);

        expect(await pendingStale).toBeNull();
    });

    test('closes newly opened LiveStreamId immediately when superseded/aborted mid-open and skips openLiveStream when allowOpenLiveStream is false', async () => {
        const bitrateResolver = createBitrateResolver(
            () => 40_000_000,
            () => 10_000
        );
        const closeLiveStream = vi.fn(() => Promise.resolve());
        const abort = new AbortController();
        const openLiveStream = vi.fn(() => {
            abort.abort();

            return Promise.resolve({
                MediaSource: {
                    Container: 'ts',
                    Id: 'live-opened',
                    LiveStreamId: 'ls-leaked-1',
                    SupportsTranscoding: true,
                    TranscodingContainer: 'mp4',
                    TranscodingSubProtocol: 'hls',
                    TranscodingUrl: '/live.m3u8'
                }
            });
        });
        const livePlaybackInfo: PlaybackInfoResponse = {
            MediaSources: [
                {
                    Container: 'ts',
                    Id: 'live-raw',
                    OpenToken: 'open-tok',
                    RequiresOpening: true,
                    SupportsTranscoding: true,
                    TranscodingContainer: 'mp4',
                    TranscodingSubProtocol: 'hls',
                    TranscodingUrl: '/live.m3u8'
                }
            ],
            PlaySessionId: 'ps-live-leak'
        };
        const client = createMockClient({
            closeLiveStream,
            getPlaybackInfo: vi.fn(() => Promise.resolve(livePlaybackInfo)),
            openLiveStream
        });

        expect(
            await resolvePlaybackForItem({
                bitrateResolver,
                capabilities: CAPS,
                client,
                generation: 1,
                getCurrentTimeSec: () => 0,
                isCurrentGeneration: () => true,
                item: MOVIE,
                maxBitrateOverride: 20_000_000,
                options: { items: [] },
                signal: abort.signal,
                skipItemLookup: true
            })
        ).toBeNull();
        expect(openLiveStream).toHaveBeenCalledTimes(1);
        expect(closeLiveStream).toHaveBeenCalledWith('ls-leaked-1');

        // allowOpenLiveStream: false (used by speculative next-item prefetch) returns null without opening a LiveStream
        openLiveStream.mockClear();
        closeLiveStream.mockClear();

        expect(
            await resolvePlaybackForItem({
                allowOpenLiveStream: false,
                bitrateResolver,
                capabilities: CAPS,
                client,
                generation: 2,
                getCurrentTimeSec: () => 0,
                isCurrentGeneration: () => true,
                item: MOVIE,
                maxBitrateOverride: 20_000_000,
                options: { items: [] },
                signal: new AbortController().signal,
                skipItemLookup: true
            })
        ).toBeNull();
        expect(openLiveStream).not.toHaveBeenCalled();
        expect(closeLiveStream).not.toHaveBeenCalled();

        // RequiresOpening without OpenToken omits OpenToken cleanly from OpenLiveStreamRequest
        const noTokenRequests: OpenLiveStreamRequest[] = [];
        const noTokenClient = createMockClient({
            getPlaybackInfo: vi.fn(() =>
                Promise.resolve({
                    MediaSources: [
                        {
                            Container: 'ts',
                            Id: 'live-no-token',
                            RequiresOpening: true,
                            SupportsTranscoding: true,
                            TranscodingContainer: 'mp4',
                            TranscodingSubProtocol: 'hls',
                            TranscodingUrl: '/live-no-tok.m3u8'
                        }
                    ],
                    PlaySessionId: 'ps-no-tok'
                })
            ),
            openLiveStream: vi.fn((req: OpenLiveStreamRequest) => {
                noTokenRequests.push(req);

                return Promise.resolve({});
            })
        });

        const noTokenReady = await resolvePlaybackForItem({
            bitrateResolver,
            capabilities: CAPS,
            client: noTokenClient,
            generation: 3,
            getCurrentTimeSec: () => 0,
            isCurrentGeneration: () => true,
            item: MOVIE,
            maxBitrateOverride: 20_000_000,
            options: { items: [] },
            signal: new AbortController().signal,
            skipItemLookup: true
        });

        expect(noTokenReady?.type).toBe('PlaybackReady');
        expect(noTokenRequests[0]).not.toHaveProperty('OpenToken');
    });
});
