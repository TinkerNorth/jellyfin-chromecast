import { afterEach, describe, expect, test, vi } from 'vitest';
import {
    buildAuthorizationHeader,
    buildImageUrl,
    buildItemsQueryParams,
    buildServerUrl,
    createJellyfinClient,
    encodeDeviceId,
    isSameServerOrigin,
    JellyfinHttpError,
    resolveDeviceIdentity,
    type JellyfinAuthContext
} from '../client';
import type {
    ClientCapabilitiesPayload,
    PlaybackProgressPayload
} from '../types';

const AUTH: JellyfinAuthContext = Object.freeze({
    accessToken: 'token-abc',
    clientVersion: '3.0.0',
    deviceId: 'TGl2aW5nIFJvb20=',
    deviceName: 'Living Room',
    serverAddress: 'https://jellyfin.example/'
});

const EMPTY_PROGRESS: PlaybackProgressPayload = {
    AudioStreamIndex: 1,
    CanSeek: true,
    IsMuted: false,
    IsPaused: false,
    ItemId: 'item-1',
    LiveStreamId: null,
    MediaSourceId: 'src-1',
    PlayMethod: 'DirectStream',
    PlaySessionId: 'ps-1',
    PositionTicks: 10_000_000,
    RepeatMode: 'RepeatNone',
    SubtitleStreamIndex: null,
    VolumeLevel: 100
};

/**
 * Create a JSON HTTP Response for fetch mocks.
 * @param body - Serializable response payload.
 * @param status - HTTP status code.
 * @returns Fetch Response instance.
 */
function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        headers: { 'Content-Type': 'application/json' },
        status
    });
}

/**
 * Read a header value from a RequestInit headers object.
 * @param init - RequestInit passed to fetch.
 * @param key - Header name.
 * @returns Header value or undefined.
 */
function getRequestHeader(
    init: RequestInit | undefined,
    key: string
): string | undefined {
    const headers = init?.headers;

    if (
        headers &&
        typeof headers === 'object' &&
        !Array.isArray(headers) &&
        !(headers instanceof Headers)
    ) {
        return headers[key];
    }

    return undefined;
}

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('Jellyfin auth, URL, origin, and query helpers', () => {
    test('encodes UTF-8 device names and falls back cleanly on null, undefined, or blank receiverName', () => {
        const named = resolveDeviceIdentity('  Salón TV 🎬  ', 'sender-1');

        expect(named.deviceName).toBe('Salón TV 🎬');
        expect(named.deviceId).toBe(encodeDeviceId('Salón TV 🎬'));

        expect(resolveDeviceIdentity(null, 'sender-2')).toStrictEqual({
            deviceId: 'sender-2',
            deviceName: 'Google Cast'
        });
        expect(resolveDeviceIdentity(undefined, 'sender-3')).toStrictEqual({
            deviceId: 'sender-3',
            deviceName: 'Google Cast'
        });
        expect(resolveDeviceIdentity('   ', 'sender-4')).toStrictEqual({
            deviceId: 'sender-4',
            deviceName: 'Google Cast'
        });
    });

    test('builds MediaBrowser Authorization header with encoded fields', () => {
        const header = buildAuthorizationHeader(AUTH);

        expect(header).toBe(
            'MediaBrowser Client="Chromecast", Device="Living%20Room", DeviceId="TGl2aW5nIFJvb20%3D", Version="3.0.0", Token="token-abc"'
        );
    });

    test('normalizes server URLs and image URLs', () => {
        expect(buildServerUrl('https://jf.local///', '///Items/1')).toBe(
            'https://jf.local/Items/1'
        );
        expect(buildServerUrl('   ', 'Items/1')).toBe('');
        expect(buildServerUrl('', 'Items/1')).toBe('');
        expect(
            buildImageUrl('https://jf.local', 'id-1', 'Primary', 'tag-9')
        ).toBe('https://jf.local/Items/id-1/Images/Primary/0?tag=tag-9');
        expect(
            buildImageUrl('https://jf.local', 'id-1', 'Backdrop', 'tag-9', 2)
        ).toBe('https://jf.local/Items/id-1/Images/Backdrop/2?tag=tag-9');
    });

    test('validates same-origin and base-path boundaries via isSameServerOrigin', () => {
        // Exact origin & trailing slashes
        expect(
            isSameServerOrigin(
                'https://jf.example',
                'https://jf.example/Videos/1/stream.mp4'
            )
        ).toBe(true);
        expect(
            isSameServerOrigin(
                'https://jf.example///',
                'https://jf.example/Items'
            )
        ).toBe(true);
        expect(
            isSameServerOrigin(
                'https://jf.example:8096',
                'https://jf.example:8096/Items'
            )
        ).toBe(true);

        // Prefix/subdomain bypass, port mismatch, and scheme mismatch rejections
        expect(
            isSameServerOrigin(
                'https://jf.example',
                'https://jf.example.evil.com/x'
            )
        ).toBe(false);
        expect(
            isSameServerOrigin(
                'https://jf.example:8096',
                'https://jf.example:8920/Items'
            )
        ).toBe(false);
        expect(
            isSameServerOrigin(
                'https://jf.example:8096',
                'https://jf.example/Items'
            )
        ).toBe(false);
        expect(
            isSameServerOrigin('https://jf.example', 'http://jf.example/Items')
        ).toBe(false);
        expect(
            isSameServerOrigin('http://jf.example', 'https://jf.example/Items')
        ).toBe(false);

        // Base path /jellyfin matching and prefix-bypass rejection
        expect(
            isSameServerOrigin(
                'https://jf.example/jellyfin',
                'https://jf.example/jellyfin/Items'
            )
        ).toBe(true);
        expect(
            isSameServerOrigin(
                'https://jf.example/jellyfin/',
                'https://jf.example/jellyfin'
            )
        ).toBe(true);
        expect(
            isSameServerOrigin(
                'https://jf.example/jellyfin',
                'https://jf.example/jellyfin2/Items'
            )
        ).toBe(false);
        expect(
            isSameServerOrigin(
                'https://jf.example/jellyfin',
                'https://jf.example/Items'
            )
        ).toBe(false);

        // Blank and invalid URLs
        expect(isSameServerOrigin('', 'https://jf.example/Items')).toBe(false);
        expect(isSameServerOrigin('   ', 'https://jf.example/Items')).toBe(
            false
        );
        expect(isSameServerOrigin('https://jf.example', '')).toBe(false);
        expect(isSameServerOrigin('https://jf.example', '   ')).toBe(false);
        expect(
            isSameServerOrigin('not-a-valid-url', 'https://jf.example/Items')
        ).toBe(false);
        expect(isSameServerOrigin('https://jf.example', '::invalid')).toBe(
            false
        );
    });

    test('serializes minimal defaults and all optional ItemsQuery parameters cleanly', () => {
        const minimal = buildItemsQueryParams({});

        expect(minimal.get('ExcludeLocationTypes')).toBe('Virtual');
        expect(minimal.get('Fields')).toBe('MediaSources,Chapters');
        expect(minimal.get('Limit')).toBe('100');
        expect(minimal.has('ArtistIds')).toBe(false);
        expect(minimal.has('Filters')).toBe(false);
        expect(minimal.has('Genres')).toBe(false);
        expect(minimal.has('Ids')).toBe(false);
        expect(minimal.has('ImageTypes')).toBe(false);
        expect(minimal.has('IncludeItemTypes')).toBe(false);
        expect(minimal.has('MaxOfficialRating')).toBe(false);
        expect(minimal.has('MediaTypes')).toBe(false);
        expect(minimal.has('ParentId')).toBe(false);
        expect(minimal.has('Recursive')).toBe(false);
        expect(minimal.has('SortBy')).toBe(false);

        const full = buildItemsQueryParams({
            artistIds: ['a1', 'a2'],
            excludeLocationTypes: ['Virtual', 'Remote'],
            fields: ['Overview', 'MediaSources'],
            filters: ['IsNotFolder'],
            genres: ['Jazz'],
            ids: ['i1'],
            imageTypes: ['Backdrop'],
            includeItemTypes: ['Movie', 'Series'],
            limit: 50,
            maxOfficialRating: 'PG-13',
            mediaTypes: ['Audio', 'Video'],
            parentId: 'p1',
            recursive: true,
            sortBy: ['Random']
        });

        expect(full.get('ArtistIds')).toBe('a1,a2');
        expect(full.get('ExcludeLocationTypes')).toBe('Virtual,Remote');
        expect(full.get('Fields')).toBe('Overview,MediaSources');
        expect(full.get('Filters')).toBe('IsNotFolder');
        expect(full.get('Genres')).toBe('Jazz');
        expect(full.get('Ids')).toBe('i1');
        expect(full.get('ImageTypes')).toBe('Backdrop');
        expect(full.get('IncludeItemTypes')).toBe('Movie,Series');
        expect(full.get('Limit')).toBe('50');
        expect(full.get('MaxOfficialRating')).toBe('PG-13');
        expect(full.get('MediaTypes')).toBe('Audio,Video');
        expect(full.get('ParentId')).toBe('p1');
        expect(full.get('Recursive')).toBe('true');
        expect(full.get('SortBy')).toBe('Random');

        const recursiveFalse = buildItemsQueryParams({ recursive: false });

        expect(recursiveFalse.get('Recursive')).toBe('false');
    });

    test('formats JellyfinHttpError with and without statusText detail', () => {
        const withDetail = new JellyfinHttpError(
            401,
            'https://jf.example/Users/Me',
            'Unauthorized'
        );

        expect(withDetail.name).toBe('JellyfinHttpError');
        expect(withDetail.status).toBe(401);
        expect(withDetail.url).toBe('https://jf.example/Users/Me');
        expect(withDetail.message).toBe(
            'Jellyfin request failed (401 Unauthorized): https://jf.example/Users/Me'
        );

        const withoutDetail = new JellyfinHttpError(
            500,
            'https://jf.example/Items/1'
        );

        expect(withoutDetail.status).toBe(500);
        expect(withoutDetail.message).toBe(
            'Jellyfin request failed (500): https://jf.example/Items/1'
        );
    });
});

describe('createJellyfinClient', () => {
    test('calls all Jellyfin endpoints with MediaBrowser Authorization header, keepalive option, and AbortSignal', async () => {
        const calls: { readonly init?: RequestInit; readonly url: string }[] =
            [];
        const mockFetch = vi.fn((url: string, init?: RequestInit) => {
            calls.push({ init, url });

            return Promise.resolve(jsonResponse({ Id: 'ok', Items: [] }));
        });
        const client = createJellyfinClient(AUTH, mockFetch);
        const controller = new AbortController();

        await client.getCurrentUser(controller.signal);
        await client.getItem('movie-1', controller.signal);
        await client.getItems({ parentId: 'pl-1' }, controller.signal);
        await client.getEpisodes('series-1', controller.signal);
        await client.getInstantMix(
            { Id: 'alb-1', Type: 'MusicAlbum' },
            controller.signal
        );
        await client.getPlaybackInfo(
            'movie-1',
            {
                DeviceProfile: {
                    CodecProfiles: [],
                    ContainerProfiles: [],
                    DirectPlayProfiles: [],
                    MaxStaticBitrate: 10_000_000,
                    MaxStreamingBitrate: 10_000_000,
                    MusicStreamingTranscodingBitrate: 192_000,
                    SubtitleProfiles: [],
                    TranscodingProfiles: []
                },
                MaxStreamingBitrate: 10_000_000,
                StartTimeTicks: 0
            },
            controller.signal
        );
        await client.openLiveStream(
            {
                AudioStreamIndex: null,
                DeviceProfile: {
                    CodecProfiles: [],
                    ContainerProfiles: [],
                    DirectPlayProfiles: [],
                    MaxStaticBitrate: 10_000_000,
                    MaxStreamingBitrate: 10_000_000,
                    MusicStreamingTranscodingBitrate: 192_000,
                    SubtitleProfiles: [],
                    TranscodingProfiles: []
                },
                ItemId: 'live-1',
                MaxStreamingBitrate: 10_000_000,
                OpenToken: 'open-1',
                PlaySessionId: 'ps-1',
                StartTimeTicks: 0,
                SubtitleStreamIndex: null
            },
            controller.signal
        );

        const caps: ClientCapabilitiesPayload = {
            DeviceProfile: {
                CodecProfiles: [],
                ContainerProfiles: [],
                DirectPlayProfiles: [],
                MaxStaticBitrate: 10_000_000,
                MaxStreamingBitrate: 10_000_000,
                MusicStreamingTranscodingBitrate: 192_000,
                SubtitleProfiles: [],
                TranscodingProfiles: []
            },
            PlayableMediaTypes: ['Audio', 'Video'],
            SupportsMediaControl: true,
            SupportsPersistentIdentifier: false
        };

        await client.postFullCapabilities(caps, controller.signal);
        await client.reportPlaybackStart(EMPTY_PROGRESS, controller.signal);
        await client.reportPlaybackProgress(EMPTY_PROGRESS, controller.signal);
        await client.reportPlaybackStopped(EMPTY_PROGRESS, controller.signal);
        await client.reportPlaybackStopped(
            EMPTY_PROGRESS,
            controller.signal,
            true
        );
        await client.pingPlaybackSession('ps-1', controller.signal);
        await client.stopActiveEncodings('ps-1', controller.signal);
        await client.stopActiveEncodings('ps-1', controller.signal, true);
        await client.stopActiveEncodings('');

        expect(calls).toHaveLength(15);
        expect(calls[0]?.url).toBe('https://jellyfin.example/Users/Me');
        expect(
            getRequestHeader(calls[0]?.init, 'Content-Type')
        ).toBeUndefined();
        expect(calls[4]?.url).toContain(
            '/Items/alb-1/InstantMix?Fields=MediaSources%2CChapters&Limit=50'
        );
        expect(getRequestHeader(calls[5]?.init, 'Content-Type')).toBe(
            'application/json'
        );

        // Default keepalive omitted; keepalive=true explicitly forwarded
        expect(calls[10]?.url).toBe(
            'https://jellyfin.example/Sessions/Playing/Stopped'
        );
        expect(calls[10]?.init?.keepalive).toBeUndefined();
        expect(calls[11]?.url).toBe(
            'https://jellyfin.example/Sessions/Playing/Stopped'
        );
        expect(calls[11]?.init?.keepalive).toBe(true);

        expect(calls[13]?.url).toBe(
            'https://jellyfin.example/Videos/ActiveEncodings?deviceId=TGl2aW5nIFJvb20%3D&playSessionId=ps-1'
        );
        expect(calls[13]?.init?.method).toBe('DELETE');
        expect(calls[13]?.init?.keepalive).toBeUndefined();
        expect(calls[14]?.url).toBe(calls[13]?.url);
        expect(calls[14]?.init?.keepalive).toBe(true);

        for (const call of calls) {
            expect(call.init?.signal).toBe(controller.signal);
            expect(getRequestHeader(call.init, 'Authorization')).toContain(
                'MediaBrowser '
            );
        }
    });

    test('uses default globalThis.fetch and Date.now clock when optional arguments are omitted', async () => {
        const globalFetch = vi.fn((url: string) => {
            if (url.includes('Playback/BitrateTest')) {
                return Promise.resolve(new Response(new ArrayBuffer(500_000)));
            }

            return Promise.resolve(jsonResponse({ Id: 'user-default' }));
        });

        vi.stubGlobal('fetch', globalFetch);

        let fakeNow = 1_000;

        vi.spyOn(Date, 'now').mockImplementation(() => {
            fakeNow += 3_000;

            return fakeNow;
        });

        const client = createJellyfinClient(AUTH);
        const user = await client.getCurrentUser();
        const bitrate = await client.detectBitrate();

        expect(user).toStrictEqual({ Id: 'user-default' });
        expect(bitrate).toBeGreaterThan(0);
        expect(globalFetch).toHaveBeenCalledTimes(2);
    });

    test('validates InstantMix item ID and supported music types', async () => {
        const mockFetch = vi.fn(() =>
            Promise.resolve(jsonResponse({ Items: [] }))
        );
        const client = createJellyfinClient(AUTH, mockFetch);

        await expect(client.getInstantMix({ Type: 'Audio' })).rejects.toThrow(
            'Item ID not provided'
        );
        await expect(client.getInstantMix({ Id: 'a-1' })).rejects.toThrow(
            'InstantMix: Unknown item type: undefined'
        );
        await expect(
            client.getInstantMix({ Id: 'm-1', Type: 'Movie' })
        ).rejects.toThrow('InstantMix: Unknown item type: Movie');

        for (const validType of [
            'Audio',
            'MusicAlbum',
            'MusicArtist',
            'MusicGenre',
            'Playlist'
        ]) {
            await client.getInstantMix({ Id: 'id-1', Type: validType });
        }

        expect(mockFetch).toHaveBeenCalledTimes(5);
    });

    test('throws JellyfinHttpError on non-2xx responses with and without statusText', async () => {
        const mockFetch = vi
            .fn()
            .mockResolvedValueOnce(
                new Response('Unauthorized', {
                    status: 401,
                    statusText: 'Unauthorized'
                })
            )
            .mockResolvedValueOnce(
                new Response('', {
                    status: 503,
                    statusText: ''
                })
            );
        const client = createJellyfinClient(AUTH, mockFetch);

        await expect(client.getItem('m-1')).rejects.toThrow(
            'Jellyfin request failed (401 Unauthorized): https://jellyfin.example/Items/m-1'
        );
        await expect(client.getItem('m-2')).rejects.toThrow(
            'Jellyfin request failed (503): https://jellyfin.example/Items/m-2'
        );
    });

    test('adaptively doubles bitrate probes until slow transfer threshold or 10 MB ceiling', async () => {
        // Slow transfer stops at 1 MB after 2.5s
        let slowClock = 1_000;
        const slowSizes: number[] = [];
        const slowFetch = vi.fn((url: string) => {
            const size = Number(new URL(url).searchParams.get('size'));

            slowSizes.push(size);
            slowClock += size >= 1_000_000 ? 2_500 : 100;

            return Promise.resolve(new Response(new ArrayBuffer(size)));
        });
        const slowClient = createJellyfinClient(
            AUTH,
            slowFetch,
            () => slowClock
        );
        const slowBitrate = await slowClient.detectBitrate();

        expect(slowSizes).toStrictEqual([500_000, 1_000_000]);
        expect(slowBitrate).toBe(Math.round((1_000_000 / 2.5) * 8 * 0.8));

        // Ultra-fast transfer doubles all the way to the 10 MB ceiling (500k -> 1M -> 2M -> 4M -> 8M -> 10M)
        let fastClock = 5_000;
        const fastSizes: number[] = [];
        const fastFetch = vi.fn((url: string) => {
            const size = Number(new URL(url).searchParams.get('size'));

            fastSizes.push(size);
            fastClock += 100;

            return Promise.resolve(new Response(new ArrayBuffer(size)));
        });
        const fastClient = createJellyfinClient(
            AUTH,
            fastFetch,
            () => fastClock
        );
        const fastBitrate = await fastClient.detectBitrate();

        expect(fastSizes).toStrictEqual([
            500_000, 1_000_000, 2_000_000, 4_000_000, 8_000_000, 10_000_000
        ]);
        expect(fastBitrate).toBe(Math.round((10_000_000 / 0.1) * 8 * 0.8));

        // Fast LAN with hardware ceiling stops at 1 MB (never wastes 22 MB on 2M/4M/8M/10M)
        let lanClock = 9_000;
        const lanSizes: number[] = [];
        const lanFetch = vi.fn((url: string) => {
            const size = Number(new URL(url).searchParams.get('size'));

            lanSizes.push(size);
            lanClock += 100;

            return Promise.resolve(new Response(new ArrayBuffer(size)));
        });
        const lanClient = createJellyfinClient(AUTH, lanFetch, () => lanClock);
        const lanBitrate = await lanClient.detectBitrate(undefined, 40_000_000);

        expect(lanSizes).toStrictEqual([500_000, 1_000_000]);
        expect(lanBitrate).toBe(Math.round((1_000_000 / 0.1) * 8 * 0.8));

        // Moderate WAN below hardware ceiling continues past 1 MB until slow threshold
        let wanClock = 12_000;
        const wanSizes: number[] = [];
        const wanFetch = vi.fn((url: string) => {
            const size = Number(new URL(url).searchParams.get('size'));

            wanSizes.push(size);
            // ~16 Mbps (2 MB/s -> 500k in 250ms, 1M in 500ms, 2M in 1000ms, 4M in 2000ms -> 80% = 12.8 Mbps < 40 Mbps)
            wanClock += (size / 2_000_000) * 1_000 + 10;

            return Promise.resolve(new Response(new ArrayBuffer(size)));
        });
        const wanClient = createJellyfinClient(AUTH, wanFetch, () => wanClock);
        const wanBitrate = await wanClient.detectBitrate(undefined, 40_000_000);

        expect(wanSizes).toStrictEqual([
            500_000, 1_000_000, 2_000_000, 4_000_000
        ]);
        expect(wanBitrate).toBeLessThan(40_000_000);
    });

    test('aborts bitrate probes on pre-aborted signal, in-flight external abort, and 5s timeout', async () => {
        // 1. Pre-aborted external signal
        const preAborted = new AbortController();

        preAborted.abort();

        const preAbortFetch = vi.fn((_url: string, init?: RequestInit) => {
            expect(init?.signal?.aborted).toBe(true);

            return Promise.reject(new DOMException('Aborted', 'AbortError'));
        });
        const preAbortClient = createJellyfinClient(AUTH, preAbortFetch);

        await expect(
            preAbortClient.detectBitrate(preAborted.signal)
        ).rejects.toThrow('Aborted');

        // 2. In-flight external signal abort
        const inFlight = new AbortController();
        const inFlightFetch = vi.fn(
            (_url: string, init?: RequestInit) =>
                new Promise<Response>((_resolve, reject) => {
                    init?.signal?.addEventListener(
                        'abort',
                        () => {
                            reject(
                                new DOMException('ExternalAbort', 'AbortError')
                            );
                        },
                        { once: true }
                    );
                })
        );
        const inFlightClient = createJellyfinClient(AUTH, inFlightFetch);
        const inFlightPromise = inFlightClient.detectBitrate(inFlight.signal);

        inFlight.abort();
        await expect(inFlightPromise).rejects.toThrow('ExternalAbort');

        // 3. Internal 5-second timeout abort
        vi.useFakeTimers();

        const hangingFetch = vi.fn(
            (_url: string, init?: RequestInit) =>
                new Promise<Response>((_resolve, reject) => {
                    init?.signal?.addEventListener(
                        'abort',
                        () => {
                            reject(new DOMException('TimedOut', 'AbortError'));
                        },
                        { once: true }
                    );
                })
        );
        const timeoutClient = createJellyfinClient(AUTH, hangingFetch);
        const timeoutPromise = timeoutClient.detectBitrate();
        const expectation = expect(timeoutPromise).rejects.toThrow('TimedOut');

        await vi.advanceTimersByTimeAsync(5_000);
        await expectation;
    });
});
