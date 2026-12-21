import { afterEach, describe, expect, test, vi } from 'vitest';
import {
    buildAuthorizationHeader,
    buildImageUrl,
    buildItemsQueryParams,
    buildServerUrl,
    createJellyfinClient,
    createTimeoutSignal,
    DEFAULT_REQUEST_TIMEOUT_MS,
    encodeDeviceId,
    isFontAttachment,
    isSameServerOrigin,
    JellyfinHttpError,
    JellyfinTimeoutError,
    OPTIONAL_REQUEST_TIMEOUT_MS,
    resolveAttachmentUrl,
    resolveDeviceIdentity,
    type JellyfinAuthContext
} from '../client';
import { defaultNowMs } from '../transport';
import type { ClientCapabilitiesPayload, MediaAttachment } from '../types';
import {
    assertLinkedAbortSignal,
    assertTimeoutError,
    AUTH,
    captureRejection,
    EMPTY_PROGRESS,
    getRequestHeader,
    jsonResponse,
    resetJellyfinTestMocks
} from './clientTestHelpers';

afterEach(() => {
    resetJellyfinTestMocks();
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
        expect(buildServerUrl('///', 'Items/1')).toBe('');
        expect(buildServerUrl('https://jf.local', '///')).toBe(
            'https://jf.local/'
        );
        expect(buildServerUrl('https://jf.local', '')).toBe(
            'https://jf.local/'
        );
        expect(buildServerUrl('   ', 'Items/1')).toBe('');
        expect(buildServerUrl('', 'Items/1')).toBe('');
        expect(
            buildImageUrl('https://jf.local', 'id-1', 'Primary', 'tag-9')
        ).toBe('https://jf.local/Items/id-1/Images/Primary/0?tag=tag-9');
        expect(
            buildImageUrl('https://jf.local', 'id-1', 'Backdrop', 'tag-9', 2)
        ).toBe('https://jf.local/Items/id-1/Images/Backdrop/2?tag=tag-9');
        expect(
            buildImageUrl('https://jf.local', 'id-1', 'Primary', 'tag-9', 0, {})
        ).toBe('https://jf.local/Items/id-1/Images/Primary/0?tag=tag-9');
        expect(
            buildImageUrl('https://jf.local', 'id-1', 'Primary', 'tag-9', 0, {
                maxHeight: 1080,
                maxWidth: 1920,
                quality: 85
            })
        ).toBe(
            'https://jf.local/Items/id-1/Images/Primary/0?tag=tag-9&maxWidth=1920&maxHeight=1080&quality=85'
        );
        expect(
            buildImageUrl('https://jf.local', 'id-1', 'Primary', 'tag-9', 0, {
                maxHeight: 0.4,
                maxWidth: 1920.6,
                quality: 150
            })
        ).toBe(
            'https://jf.local/Items/id-1/Images/Primary/0?tag=tag-9&maxWidth=1921&maxHeight=1&quality=100'
        );
        expect(
            buildImageUrl('https://jf.local', 'id-1', 'Primary', 'tag-9', 0, {
                quality: 0.4
            })
        ).toBe(
            'https://jf.local/Items/id-1/Images/Primary/0?tag=tag-9&quality=1'
        );
        expect(
            buildImageUrl('https://jf.local', 'id-1', 'Primary', 'tag-9', 0, {
                maxHeight: Number.NaN,
                maxWidth: 0,
                quality: -5
            })
        ).toBe('https://jf.local/Items/id-1/Images/Primary/0?tag=tag-9');
        expect(
            buildImageUrl('https://jf.local', 'id-1', 'Primary', 'tag-9', 0, {
                maxHeight: -10,
                maxWidth: Number.POSITIVE_INFINITY,
                quality: Number.POSITIVE_INFINITY
            })
        ).toBe('https://jf.local/Items/id-1/Images/Primary/0?tag=tag-9');
        expect(
            buildImageUrl('', 'id-1', 'Primary', 'tag-9', 0, { maxWidth: 640 })
        ).toBe('');
    });

    test('identifies font attachments by MimeType, Codec, or FileName and rejects cover art', () => {
        const fontCases: readonly MediaAttachment[] = [
            { MimeType: 'application/x-truetype-font' },
            { MimeType: 'application/vnd.ms-opentype' },
            { MimeType: '  FONT/WOFF2  ' },
            { Codec: 'ttf', MimeType: 'application/octet-stream' },
            { Codec: 'OTF' },
            { Codec: 'ttc' },
            { Codec: 'woff' },
            { Codec: 'woff2' },
            { FileName: 'DejaVuSans.ttf' },
            { FileName: 'SubtitleFont.OTF' },
            { FileName: 'cjk.ttc' },
            { FileName: 'ui.woff' },
            { FileName: 'ui.WOFF2' }
        ];

        for (const attachment of fontCases) {
            expect(isFontAttachment(attachment)).toBe(true);
        }

        const nonFontCases: readonly MediaAttachment[] = [
            { Codec: 'mjpeg', FileName: 'cover.jpg', MimeType: 'image/jpeg' },
            { Codec: 'png', FileName: 'poster.png', MimeType: 'image/png' },
            { FileName: 'font.ttf.bak' },
            { FileName: 'ttf' },
            {},
            { Codec: null, FileName: null, MimeType: null }
        ];

        for (const attachment of nonFontCases) {
            expect(isFontAttachment(attachment)).toBe(false);
        }
    });

    test('resolves attachment URLs from DeliveryUrl or item/mediaSource/index metadata', () => {
        expect(
            resolveAttachmentUrl('https://jf.local/jf', 'item-1', 'src-1', {
                DeliveryUrl: '  /Videos/item-1/src-1/Attachments/4  ',
                Index: 4
            })
        ).toBe('https://jf.local/jf/Videos/item-1/src-1/Attachments/4');
        expect(
            resolveAttachmentUrl('https://jf.local', 'item-1', 'src-1', {
                DeliveryUrl: 'https://cdn.example/fonts/Roboto.ttf'
            })
        ).toBe('https://cdn.example/fonts/Roboto.ttf');
        expect(
            resolveAttachmentUrl('https://jf.local', 'item/1', 'src/2', {
                DeliveryUrl: '   ',
                Index: 0
            })
        ).toBe('https://jf.local/Videos/item%2F1/src%2F2/Attachments/0');
        expect(
            resolveAttachmentUrl('https://jf.local', 'item-1', 'src-1', {
                DeliveryUrl: null,
                Index: 7
            })
        ).toBe('https://jf.local/Videos/item-1/src-1/Attachments/7');
        expect(
            resolveAttachmentUrl('https://jf.local', '', 'src-1', { Index: 1 })
        ).toBe('');
        expect(
            resolveAttachmentUrl('https://jf.local', 'item-1', '', { Index: 1 })
        ).toBe('');
        expect(
            resolveAttachmentUrl('https://jf.local', 'item-1', 'src-1', {})
        ).toBe('');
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
        expect(
            isSameServerOrigin(
                'http://jf.example:8096',
                'http://jf.example:8096/Items'
            )
        ).toBe(true);

        // Opaque-origin and non-HTTP(S) protocol rejections (never match via "null" === "null")
        expect(isSameServerOrigin('javascript:a', 'data:text/plain,b')).toBe(
            false
        );
        expect(isSameServerOrigin('file:///a', 'file:///b')).toBe(false);
        expect(isSameServerOrigin('javascript:foo', 'javascript:bar')).toBe(
            false
        );
        expect(
            isSameServerOrigin('data:text/plain,x', 'data:text/plain,y')
        ).toBe(false);
        expect(isSameServerOrigin('https://jf.example', 'javascript:foo')).toBe(
            false
        );
        expect(isSameServerOrigin('http://jf.example', 'file:///a')).toBe(
            false
        );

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
        expect(minimal.get('Fields')).toBe('MediaSources,Chapters,Trickplay');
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

describe('createJellyfinClient — transport, bitrate, and resources', () => {
    test('calls all Jellyfin endpoints with MediaBrowser Authorization header, keepalive option, and AbortSignal', async () => {
        const calls: {
            readonly init?: RequestInit | undefined;
            readonly url: string;
        }[] = [];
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
            '/Items/alb-1/InstantMix?Fields=MediaSources%2CChapters%2CTrickplay&Limit=50'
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
            if (call.init?.keepalive === true) {
                expect(call.init.signal).toBe(controller.signal);
            } else {
                expect(call.init?.signal).toBeInstanceOf(AbortSignal);
                expect(call.init?.signal).not.toBe(controller.signal);
            }

            expect(getRequestHeader(call.init, 'Authorization')).toContain(
                'MediaBrowser '
            );
        }

        await assertLinkedAbortSignal((linkedClient, signal) =>
            linkedClient.getItem('movie-1', signal)
        );
    });

    test('uses default globalThis.fetch and performance.now monotonic clock when optional arguments are omitted', async () => {
        const globalFetch = vi.fn((url: string) => {
            if (url.includes('Playback/BitrateTest')) {
                return Promise.resolve(new Response(new ArrayBuffer(500_000)));
            }

            return Promise.resolve(jsonResponse({ Id: 'user-default' }));
        });

        vi.stubGlobal('fetch', globalFetch);

        let fakeNow = 1_000;

        vi.spyOn(performance, 'now').mockImplementation(() => {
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
        const expectation =
            expect(timeoutPromise).rejects.toThrow(JellyfinTimeoutError);

        await vi.advanceTimersByTimeAsync(5_000);
        await expectation;
        expect(vi.getTimerCount()).toBe(0);
    });

    test('fetches binary and text resources attaching Authorization only for same-server URLs and failing on non-2xx', async () => {
        const supBytes = new Uint8Array([0x50, 0x47, 0x00, 0x01, 0xff]);
        const assText = '[Script Info]\nTitle: Sample\n';
        const calls: {
            readonly init?: RequestInit | undefined;
            readonly url: string;
        }[] = [];
        const mockFetch = vi
            .fn((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(new Response(supBytes));
            })
            .mockImplementationOnce((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(new Response(supBytes));
            })
            .mockImplementationOnce((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(new Response(supBytes));
            })
            .mockImplementationOnce((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(new Response(supBytes));
            })
            .mockImplementationOnce((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(new Response(assText));
            })
            .mockImplementationOnce((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(new Response(assText));
            })
            .mockImplementationOnce((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(new Response(assText));
            })
            .mockImplementationOnce((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(
                    new Response('Missing', {
                        status: 404,
                        statusText: 'Not Found'
                    })
                );
            })
            .mockImplementationOnce((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(
                    new Response('Bad Gateway', {
                        status: 502,
                        statusText: 'Bad Gateway'
                    })
                );
            });
        const subpathAuth: JellyfinAuthContext = Object.freeze({
            ...AUTH,
            serverAddress: 'https://jellyfin.example/jf'
        });
        const client = createJellyfinClient(subpathAuth, mockFetch);
        const controller = new AbortController();

        // 1. Server-relative .sup -> resolved under base path with Authorization
        const relativeBin = await client.fetchBinary(
            '/Videos/1/Subtitles/2/Stream.sup',
            controller.signal
        );

        expect(relativeBin).toStrictEqual(supBytes);
        expect(calls[0]?.url).toBe(
            'https://jellyfin.example/jf/Videos/1/Subtitles/2/Stream.sup'
        );
        expect(getRequestHeader(calls[0]?.init, 'Authorization')).toContain(
            'MediaBrowser '
        );
        expect(calls[0]?.init?.signal).toBeInstanceOf(AbortSignal);
        expect(calls[0]?.init?.signal).not.toBe(controller.signal);
        await assertLinkedAbortSignal((linkedClient, signal) =>
            linkedClient.fetchBinary('/Videos/1/Subtitles/2/Stream.sup', signal)
        );
        await assertLinkedAbortSignal((linkedClient, signal) =>
            linkedClient.fetchText('/Videos/1/Subtitles/3/Stream.ass', signal)
        );

        // 2. Absolute same-origin & same-base-path .sup -> Authorization attached
        const absoluteSameBin = await client.fetchBinary(
            'https://jellyfin.example/jf/Videos/1/Subtitles/2/Stream.sup'
        );

        expect(absoluteSameBin).toStrictEqual(supBytes);
        expect(getRequestHeader(calls[1]?.init, 'Authorization')).toContain(
            'MediaBrowser '
        );

        // 3. Absolute foreign-origin .sup -> Authorization omitted
        const foreignBin = await client.fetchBinary(
            'https://cdn.other.example/sub.sup',
            controller.signal
        );

        expect(foreignBin).toStrictEqual(supBytes);
        expect(calls[2]?.url).toBe('https://cdn.other.example/sub.sup');
        expect(calls[2]?.init?.headers).toBeUndefined();
        expect(
            getRequestHeader(calls[2]?.init, 'Authorization')
        ).toBeUndefined();

        // 4. Server-relative .ass -> Authorization attached
        const relativeText = await client.fetchText(
            'Videos/1/Subtitles/3/Stream.ass',
            controller.signal
        );

        expect(relativeText).toBe(assText);
        expect(calls[3]?.url).toBe(
            'https://jellyfin.example/jf/Videos/1/Subtitles/3/Stream.ass'
        );
        expect(getRequestHeader(calls[3]?.init, 'Authorization')).toContain(
            'MediaBrowser '
        );

        // 5. Same origin but outside base path -> Authorization omitted
        const outsidePathText = await client.fetchText(
            'https://jellyfin.example/other/Stream.ass'
        );

        expect(outsidePathText).toBe(assText);
        expect(calls[4]?.init?.headers).toBeUndefined();

        // 6. Prefix-bypass domain -> Authorization omitted
        const prefixBypassText = await client.fetchText(
            'https://jellyfin.example.evil.com/jf/Stream.ass'
        );

        expect(prefixBypassText).toBe(assText);
        expect(calls[5]?.init?.headers).toBeUndefined();

        // 7 & 8. Non-2xx throws JellyfinHttpError for both fetchBinary and fetchText
        await expect(
            client.fetchBinary('/Videos/1/missing.sup')
        ).rejects.toThrow(
            'Jellyfin request failed (404 Not Found): https://jellyfin.example/jf/Videos/1/missing.sup'
        );
        await expect(
            client.fetchText('https://cdn.other.example/broken.ass')
        ).rejects.toThrow(
            'Jellyfin request failed (502 Bad Gateway): https://cdn.other.example/broken.ass'
        );
    });

    test('handles 204/205/empty JSON responses cleanly, measures actual BitrateTest byteLength, and defaults to performance.now with Date.now fallback', async () => {
        const emptyClient = createJellyfinClient(
            AUTH,
            vi
                .fn<() => Promise<Response>>()
                .mockResolvedValueOnce(new Response(null, { status: 204 }))
                .mockResolvedValueOnce(new Response(null, { status: 205 }))
                .mockResolvedValueOnce(new Response('   ', { status: 200 }))
                .mockResolvedValueOnce(new Response(null, { status: 204 }))
        );

        await expect(
            emptyClient.getDisplayPreferences(
                'tinkernorth-cast',
                'usersettings'
            )
        ).resolves.toBeNull();
        await expect(emptyClient.getAudioLyrics('track-1')).resolves.toBeNull();
        await expect(
            emptyClient.getMediaSegments('movie-1')
        ).resolves.toStrictEqual({ Items: [] });
        await expect(emptyClient.getItem('missing')).rejects.toThrow(
            'Invalid JellyfinItem response'
        );

        // Actual arrayBuffer.byteLength governs BitrateTest throughput (not requested size param)
        let clockMs = 1_000;
        const shortBodyFetch = vi.fn(() => {
            clockMs += 1_000;

            return Promise.resolve(new Response(new ArrayBuffer(200_000)));
        });
        const shortBodyClient = createJellyfinClient(
            AUTH,
            shortBodyFetch,
            () => clockMs
        );
        const measuredBitrate = await shortBodyClient.detectBitrate();

        // 200_000 bytes in 1.0s = 1_600_000 bps -> 80% safe = 1_280_000 bps (stops at first probe)
        expect(measuredBitrate).toBe(1_280_000);
        expect(shortBodyFetch).toHaveBeenCalledTimes(1);

        // defaultNowMs prefers monotonic performance.now() and falls back to Date.now() when unavailable
        const perfNow = vi.fn(() => 42_123.5);

        vi.stubGlobal('performance', { now: perfNow });
        expect(defaultNowMs()).toBe(42_123.5);
        expect(perfNow).toHaveBeenCalledTimes(1);

        const dateNowSpy = vi.spyOn(Date, 'now').mockReturnValue(99_000);

        vi.stubGlobal('performance', undefined);
        expect(defaultNowMs()).toBe(99_000);
        expect(dateNowSpy).toHaveBeenCalledTimes(1);

        const keepaliveCalls: (RequestInit | undefined)[] = [];
        const keepaliveClient = createJellyfinClient(
            AUTH,
            vi.fn((_url: string, init?: RequestInit) => {
                keepaliveCalls.push(init);

                return Promise.resolve(new Response(null, { status: 204 }));
            })
        );

        await keepaliveClient.closeLiveStream(
            'live-no-signal',
            undefined,
            true
        );
        expect(keepaliveCalls[0]?.keepalive).toBe(true);
        expect(keepaliveCalls[0]?.signal).toBeUndefined();
    });
});

describe('JellyfinTimeoutError, createTimeoutSignal, and request timeouts', () => {
    test('constructs JellyfinTimeoutError with url, timeoutMs, name, and formatted message', () => {
        const error = new JellyfinTimeoutError(
            'https://jellyfin.example/Items/1',
            15_000
        );

        expect(error).toBeInstanceOf(Error);
        expect(error.name).toBe('JellyfinTimeoutError');
        expect(error.url).toBe('https://jellyfin.example/Items/1');
        expect(error.timeoutMs).toBe(15_000);
        expect(error.message).toBe(
            'Jellyfin request timed out after 15000ms: https://jellyfin.example/Items/1'
        );
    });

    test('createTimeoutSignal handles pre-aborted signals, mid-flight aborts, timeouts, and cleanup cleanly', async () => {
        vi.useFakeTimers();

        const preAborted = new AbortController();

        preAborted.abort();

        const preHandle = createTimeoutSignal(1_000, preAborted.signal);

        expect(preHandle.signal.aborted).toBe(true);
        expect(preHandle.didTimeout()).toBe(false);
        expect(vi.getTimerCount()).toBe(0);
        expect(Object.isFrozen(preHandle)).toBe(true);
        preHandle.cleanup();

        const external = new AbortController();
        const linkedHandle = createTimeoutSignal(1_000, external.signal);

        expect(linkedHandle.signal.aborted).toBe(false);
        expect(vi.getTimerCount()).toBe(1);
        external.abort();
        expect(linkedHandle.signal.aborted).toBe(true);
        expect(linkedHandle.didTimeout()).toBe(false);
        expect(vi.getTimerCount()).toBe(0);
        linkedHandle.cleanup();

        const cleanedExternal = new AbortController();
        const cleanedHandle = createTimeoutSignal(
            1_000,
            cleanedExternal.signal
        );

        cleanedHandle.cleanup();
        expect(vi.getTimerCount()).toBe(0);
        cleanedExternal.abort();
        expect(cleanedHandle.signal.aborted).toBe(false);
        expect(cleanedHandle.didTimeout()).toBe(false);

        const timeoutExternal = new AbortController();
        const removeListenerSpy = vi.spyOn(
            timeoutExternal.signal,
            'removeEventListener'
        );
        const linkedTimeoutHandle = createTimeoutSignal(
            250,
            timeoutExternal.signal
        );

        await vi.advanceTimersByTimeAsync(249);
        expect(linkedTimeoutHandle.signal.aborted).toBe(false);
        expect(linkedTimeoutHandle.didTimeout()).toBe(false);
        expect(removeListenerSpy).not.toHaveBeenCalled();

        await vi.advanceTimersByTimeAsync(1);
        expect(linkedTimeoutHandle.signal.aborted).toBe(true);
        expect(linkedTimeoutHandle.didTimeout()).toBe(true);
        expect(removeListenerSpy).toHaveBeenCalledTimes(1);
        expect(removeListenerSpy).toHaveBeenCalledWith(
            'abort',
            expect.any(Function)
        );
        linkedTimeoutHandle.cleanup();

        const timeoutHandle = createTimeoutSignal(250);

        await vi.advanceTimersByTimeAsync(249);
        expect(timeoutHandle.signal.aborted).toBe(false);
        expect(timeoutHandle.didTimeout()).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        expect(timeoutHandle.signal.aborted).toBe(true);
        expect(timeoutHandle.didTimeout()).toBe(true);
        timeoutHandle.cleanup();
        expect(vi.getTimerCount()).toBe(0);
    });

    test('times out critical requests at default and custom requestTimeoutMs with JellyfinTimeoutError', async () => {
        vi.useFakeTimers();

        const hangingFetch = vi.fn(
            (_url: string, init?: RequestInit) =>
                new Promise<Response>((_resolve, reject) => {
                    init?.signal?.addEventListener(
                        'abort',
                        () => {
                            reject(new DOMException('Aborted', 'AbortError'));
                        },
                        { once: true }
                    );
                })
        );
        const defaultClient = createJellyfinClient(
            AUTH,
            hangingFetch,
            () => 0,
            {}
        );
        const defaultRejection = captureRejection(
            defaultClient.getItem('slow-movie')
        );

        await vi.advanceTimersByTimeAsync(DEFAULT_REQUEST_TIMEOUT_MS - 1);
        expect(vi.getTimerCount()).toBe(1);
        await vi.advanceTimersByTimeAsync(1);

        const defaultError = assertTimeoutError(await defaultRejection);

        expect(defaultError.timeoutMs).toBe(DEFAULT_REQUEST_TIMEOUT_MS);
        expect(defaultError.url).toBe(
            'https://jellyfin.example/Items/slow-movie'
        );
        expect(vi.getTimerCount()).toBe(0);

        const customClient = createJellyfinClient(AUTH, hangingFetch, () => 0, {
            requestTimeoutMs: 750
        });
        const customRejection = captureRejection(customClient.getCurrentUser());

        await vi.advanceTimersByTimeAsync(750);

        const customError = assertTimeoutError(await customRejection);

        expect(customError.timeoutMs).toBe(750);
        expect(customError.url).toBe('https://jellyfin.example/Users/Me');
        expect(vi.getTimerCount()).toBe(0);
    });

    test('times out optional enrichment endpoints at optionalRequestTimeoutMs', async () => {
        vi.useFakeTimers();

        const hangingFetch = vi.fn(
            (_url: string, init?: RequestInit) =>
                new Promise<Response>((_resolve, reject) => {
                    init?.signal?.addEventListener(
                        'abort',
                        () => {
                            reject(new DOMException('Aborted', 'AbortError'));
                        },
                        { once: true }
                    );
                })
        );
        const defaultClient = createJellyfinClient(AUTH, hangingFetch);
        const defaultOptionalCalls: readonly {
            readonly expectedUrl: string;
            readonly rejection: Promise<unknown>;
        }[] = [
            {
                expectedUrl:
                    'https://jellyfin.example/DisplayPreferences/usersettings?client=tinkernorth-cast',
                rejection: captureRejection(
                    defaultClient.getDisplayPreferences(
                        'tinkernorth-cast',
                        'usersettings'
                    )
                )
            },
            {
                expectedUrl: 'https://jellyfin.example/MediaSegments/ep-1',
                rejection: captureRejection(
                    defaultClient.getMediaSegments('ep-1')
                )
            },
            {
                expectedUrl: 'https://jellyfin.example/Audio/track-1/Lyrics',
                rejection: captureRejection(
                    defaultClient.getAudioLyrics('track-1')
                )
            },
            {
                expectedUrl:
                    'https://jellyfin.example/UserItems/Resume?Limit=5&Fields=MediaSources,Chapters&ImageTypes=Backdrop&MediaTypes=Video',
                rejection: captureRejection(defaultClient.getResumeItems(5))
            }
        ];

        await vi.advanceTimersByTimeAsync(OPTIONAL_REQUEST_TIMEOUT_MS - 1);
        expect(vi.getTimerCount()).toBe(4);
        await vi.advanceTimersByTimeAsync(1);

        const caughtErrors = await Promise.all(
            defaultOptionalCalls.map((entry) => entry.rejection)
        );

        for (const [idx, entry] of defaultOptionalCalls.entries()) {
            const caught = assertTimeoutError(caughtErrors[idx]);

            expect(caught.timeoutMs).toBe(OPTIONAL_REQUEST_TIMEOUT_MS);
            expect(caught.url).toBe(entry.expectedUrl);
        }

        expect(vi.getTimerCount()).toBe(0);

        const customClient = createJellyfinClient(AUTH, hangingFetch, () => 0, {
            optionalRequestTimeoutMs: 400
        });
        const customRejection = captureRejection(
            customClient.getMediaSegments('ep-custom')
        );

        await vi.advanceTimersByTimeAsync(400);

        const customError = assertTimeoutError(await customRejection);

        expect(customError.timeoutMs).toBe(400);
        expect(vi.getTimerCount()).toBe(0);
    });

    test('times out fetchBinary and fetchText with JellyfinTimeoutError and propagates caller aborts', async () => {
        vi.useFakeTimers();

        const hangingFetch = vi.fn(
            (_url: string, init?: RequestInit) =>
                new Promise<Response>((_resolve, reject) => {
                    init?.signal?.addEventListener(
                        'abort',
                        () => {
                            reject(new DOMException('Aborted', 'AbortError'));
                        },
                        { once: true }
                    );
                })
        );
        const client = createJellyfinClient(AUTH, hangingFetch, () => 0, {
            requestTimeoutMs: 600
        });
        const binRejection = captureRejection(
            client.fetchBinary('/Videos/1/Subtitles/2/Stream.sup')
        );
        const textRejection = captureRejection(
            client.fetchText('https://cdn.other.example/sub.ass')
        );

        await vi.advanceTimersByTimeAsync(600);

        const [rawBinError, rawTextError] = await Promise.all([
            binRejection,
            textRejection
        ]);
        const binError = assertTimeoutError(rawBinError);
        const textError = assertTimeoutError(rawTextError);

        expect(binError.timeoutMs).toBe(600);
        expect(binError.url).toBe(
            'https://jellyfin.example/Videos/1/Subtitles/2/Stream.sup'
        );

        expect(textError.timeoutMs).toBe(600);
        expect(textError.url).toBe('https://cdn.other.example/sub.ass');
        expect(vi.getTimerCount()).toBe(0);

        const preAborted = new AbortController();

        preAborted.abort();

        const preAbortFetch = vi.fn((_url: string, init?: RequestInit) => {
            expect(init?.signal?.aborted).toBe(true);

            return Promise.reject(new DOMException('PreAborted', 'AbortError'));
        });
        const preAbortClient = createJellyfinClient(AUTH, preAbortFetch);

        await expect(
            preAbortClient.fetchBinary('/sub.sup', preAborted.signal)
        ).rejects.toThrow('PreAborted');
        await expect(
            preAbortClient.getItem('movie-1', preAborted.signal)
        ).rejects.toThrow('PreAborted');
        expect(vi.getTimerCount()).toBe(0);
    });

    test('keepalive requests pass caller signal directly without arming a timeout timer', async () => {
        vi.useFakeTimers();

        const controller = new AbortController();
        let capturedSignal: AbortSignal | undefined;
        let resolveFetch: ((res: Response) => void) | undefined;
        const slowKeepaliveFetch = vi.fn((_url: string, init?: RequestInit) => {
            capturedSignal = init?.signal ?? undefined;

            return new Promise<Response>((resolve) => {
                resolveFetch = resolve;
            });
        });
        const client = createJellyfinClient(AUTH, slowKeepaliveFetch, () => 0, {
            requestTimeoutMs: 500
        });
        const pending = client.reportPlaybackStopped(
            EMPTY_PROGRESS,
            controller.signal,
            true
        );

        expect(capturedSignal).toBe(controller.signal);
        expect(vi.getTimerCount()).toBe(0);

        await vi.advanceTimersByTimeAsync(20_000);
        expect(controller.signal.aborted).toBe(false);

        resolveFetch?.(new Response(null, { status: 204 }));
        await pending;
    });

    test('times out when response headers arrive immediately but body reads stall across detectBitrate, getItem, fetchBinary, and fetchText', async () => {
        vi.useFakeTimers();

        const capturedSignals: (AbortSignal | undefined)[] = [];
        const stalledBodyFetch = vi.fn((url: string, init?: RequestInit) => {
            const requestSignal = init?.signal ?? undefined;

            capturedSignals.push(requestSignal);

            const propagateSignalAbort = url.includes('/Items/slow-json');
            const bodyStream = new ReadableStream<Uint8Array>({
                start(controller): void {
                    if (propagateSignalAbort) {
                        requestSignal?.addEventListener(
                            'abort',
                            () => {
                                controller.error(
                                    new DOMException(
                                        'BodyAborted',
                                        'AbortError'
                                    )
                                );
                            },
                            { once: true }
                        );
                    }
                }
            });

            return Promise.resolve(
                new Response(bodyStream, {
                    headers: { 'Content-Type': 'application/octet-stream' },
                    status: 200
                })
            );
        });
        const client = createJellyfinClient(AUTH, stalledBodyFetch, () => 0, {
            requestTimeoutMs: 700
        });

        const itemRejection = captureRejection(client.getItem('slow-json'));
        const binaryRejection = captureRejection(
            client.fetchBinary('/Videos/1/Subtitles/2/Stream.sup')
        );
        const textRejection = captureRejection(
            client.fetchText('https://cdn.other.example/sub.ass')
        );
        const bitrateRejection = captureRejection(client.detectBitrate());

        await Promise.resolve();
        await Promise.resolve();
        expect(capturedSignals).toHaveLength(4);
        expect(capturedSignals.every((s) => s?.aborted === false)).toBe(true);

        await vi.advanceTimersByTimeAsync(699);
        expect(capturedSignals.every((s) => s?.aborted === false)).toBe(true);

        await vi.advanceTimersByTimeAsync(1);

        const [rawItemError, rawBinaryError, rawTextError] = await Promise.all([
            itemRejection,
            binaryRejection,
            textRejection
        ]);
        const itemError = assertTimeoutError(rawItemError);
        const binaryError = assertTimeoutError(rawBinaryError);
        const textError = assertTimeoutError(rawTextError);

        expect(itemError.timeoutMs).toBe(700);
        expect(itemError.url).toBe('https://jellyfin.example/Items/slow-json');
        expect(binaryError.timeoutMs).toBe(700);
        expect(binaryError.url).toBe(
            'https://jellyfin.example/Videos/1/Subtitles/2/Stream.sup'
        );
        expect(textError.timeoutMs).toBe(700);
        expect(textError.url).toBe('https://cdn.other.example/sub.ass');
        expect(capturedSignals[0]?.aborted).toBe(true);
        expect(capturedSignals[1]?.aborted).toBe(true);
        expect(capturedSignals[2]?.aborted).toBe(true);
        expect(capturedSignals[3]?.aborted).toBe(false);

        await vi.advanceTimersByTimeAsync(4_299);
        expect(capturedSignals[3]?.aborted).toBe(false);

        await vi.advanceTimersByTimeAsync(1);

        const bitrateError = assertTimeoutError(await bitrateRejection);

        expect(bitrateError.timeoutMs).toBe(5_000);
        expect(bitrateError.url).toBe(
            'https://jellyfin.example/Playback/BitrateTest?size=500000'
        );
        expect(capturedSignals[3]?.aborted).toBe(true);
        expect(vi.getTimerCount()).toBe(0);
    });
});
