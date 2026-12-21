import { afterEach, describe, expect, test, vi } from 'vitest';
import {
    decodeAmbientItems,
    decodeDisplayPreferencesDto,
    decodeJellyfinItem,
    decodeJellyfinItemsResult,
    decodeJellyfinUser,
    decodeLiveStreamResponse,
    decodeLyricResponseDto,
    decodeMediaSegmentsResult,
    decodePlaybackInfoResponse,
    parseJellyfinItem
} from '../decoders';
import { defaultNowMs } from '../transport';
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
import type {
    ClientCapabilitiesPayload,
    DisplayPreferencesDto,
    JellyfinPlaystateCommand,
    JellyfinSessionSummary,
    LyricResponseDto,
    MediaAttachment,
    MediaSegmentsResult,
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
 * Assert that an unknown rejection is a JellyfinTimeoutError and narrow its type without type assertions.
 * @param error - Caught error value.
 * @returns Narrowed JellyfinTimeoutError instance.
 */
function assertTimeoutError(error: unknown): JellyfinTimeoutError {
    expect(error).toBeInstanceOf(JellyfinTimeoutError);

    if (!(error instanceof JellyfinTimeoutError)) {
        throw new Error('Expected JellyfinTimeoutError');
    }

    return error;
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
        headers !== undefined &&
        typeof headers === 'object' &&
        !Array.isArray(headers) &&
        !(headers instanceof Headers)
    ) {
        return headers[key];
    }

    return undefined;
}

/**
 * Verify that an in-flight client call receives a linked AbortSignal that aborts when the caller aborts.
 * @param invoke - Callback invoking a JellyfinClient method with the provided AbortSignal.
 * @returns Promise resolving after abort propagation and cleanup are verified.
 */
async function assertLinkedAbortSignal(
    invoke: (
        client: ReturnType<typeof createJellyfinClient>,
        signal: AbortSignal
    ) => Promise<unknown>
): Promise<void> {
    const controller = new AbortController();
    let capturedSignal: AbortSignal | undefined;
    const pendingFetch = vi.fn(
        (_url: string, init?: RequestInit) =>
            new Promise<Response>((_resolve, reject) => {
                capturedSignal = init?.signal ?? undefined;
                init?.signal?.addEventListener(
                    'abort',
                    () => {
                        reject(new DOMException('CallerAbort', 'AbortError'));
                    },
                    { once: true }
                );
            })
    );
    const client = createJellyfinClient(AUTH, pendingFetch);
    const pending = invoke(client, controller.signal);

    expect(capturedSignal).toBeInstanceOf(AbortSignal);
    expect(capturedSignal).not.toBe(controller.signal);
    expect(capturedSignal?.aborted).toBe(false);
    controller.abort();
    expect(capturedSignal?.aborted).toBe(true);
    await expect(pending).rejects.toThrow('CallerAbort');
}

/**
 * Await a promise expected to reject and return the thrown value without using Promise.prototype.catch.
 * @param promise - Promise expected to reject.
 * @returns Captured rejection value, or undefined if the promise unexpectedly resolved.
 */
async function captureRejection(promise: Promise<unknown>): Promise<unknown> {
    try {
        await promise;

        return undefined;
    } catch (error: unknown) {
        return error;
    }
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

describe('createJellyfinClient', () => {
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

    test('fetches media segments and falls back to empty Items on 404/405 while rethrowing other errors', async () => {
        const segmentsPayload: MediaSegmentsResult = {
            Items: [
                {
                    EndTicks: 900_000_000,
                    Id: 'seg-1',
                    ItemId: 'ep/1',
                    StartTicks: 100_000_000,
                    Type: 'Intro'
                }
            ]
        };
        const calls: {
            readonly init?: RequestInit | undefined;
            readonly url: string;
        }[] = [];
        const mockFetch = vi
            .fn((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(jsonResponse(segmentsPayload));
            })
            .mockImplementationOnce((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(jsonResponse(segmentsPayload));
            })
            .mockImplementationOnce((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(
                    new Response('Not Found', {
                        status: 404,
                        statusText: 'Not Found'
                    })
                );
            })
            .mockImplementationOnce((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(
                    new Response('Method Not Allowed', {
                        status: 405,
                        statusText: 'Method Not Allowed'
                    })
                );
            })
            .mockImplementationOnce((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(
                    new Response('Server Error', {
                        status: 500,
                        statusText: 'Internal Server Error'
                    })
                );
            })
            .mockImplementationOnce((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.reject(new TypeError('Network failure'));
            });
        const client = createJellyfinClient(AUTH, mockFetch);
        const controller = new AbortController();

        const loaded = await client.getMediaSegments(
            'ep/1?v=2',
            controller.signal
        );

        expect(loaded).toStrictEqual(segmentsPayload);
        expect(calls[0]?.url).toBe(
            'https://jellyfin.example/MediaSegments/ep%2F1%3Fv%3D2'
        );
        expect(calls[0]?.init?.method).toBe('GET');
        expect(calls[0]?.init?.signal).toBeInstanceOf(AbortSignal);
        expect(calls[0]?.init?.signal).not.toBe(controller.signal);
        expect(getRequestHeader(calls[0]?.init, 'Authorization')).toContain(
            'MediaBrowser '
        );
        await assertLinkedAbortSignal((linkedClient, signal) =>
            linkedClient.getMediaSegments('ep-abort', signal)
        );

        const missing404 = await client.getMediaSegments(
            'ep-404',
            controller.signal
        );

        expect(missing404).toStrictEqual({ Items: [] });
        expect(Object.isFrozen(missing404)).toBe(true);
        expect(Object.isFrozen(missing404.Items)).toBe(true);

        const missing405 = await client.getMediaSegments('ep-405');

        expect(missing405).toStrictEqual({ Items: [] });

        await expect(client.getMediaSegments('ep-500')).rejects.toThrow(
            JellyfinHttpError
        );
        await expect(client.getMediaSegments('ep-net')).rejects.toThrow(
            'Network failure'
        );
    });

    test('fetches audio lyrics, returns null on 404, and rethrows other errors', async () => {
        const lyricsPayload: LyricResponseDto = {
            Lyrics: [{ Start: 12_000_000, Text: 'Hello world' }]
        };
        const calls: {
            readonly init?: RequestInit | undefined;
            readonly url: string;
        }[] = [];
        const mockFetch = vi
            .fn((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(jsonResponse(lyricsPayload));
            })
            .mockImplementationOnce((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(jsonResponse(lyricsPayload));
            })
            .mockImplementationOnce((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(
                    new Response('Not Found', {
                        status: 404,
                        statusText: 'Not Found'
                    })
                );
            })
            .mockImplementationOnce((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(
                    new Response('Forbidden', {
                        status: 403,
                        statusText: 'Forbidden'
                    })
                );
            })
            .mockImplementationOnce((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.reject(new TypeError('Offline'));
            });
        const client = createJellyfinClient(AUTH, mockFetch);
        const controller = new AbortController();

        const lyrics = await client.getAudioLyrics(
            'track/9',
            controller.signal
        );

        expect(lyrics).toStrictEqual(lyricsPayload);
        expect(calls[0]?.url).toBe(
            'https://jellyfin.example/Audio/track%2F9/Lyrics'
        );
        expect(calls[0]?.init?.method).toBe('GET');
        expect(calls[0]?.init?.signal).toBeInstanceOf(AbortSignal);
        expect(calls[0]?.init?.signal).not.toBe(controller.signal);
        await assertLinkedAbortSignal((linkedClient, signal) =>
            linkedClient.getAudioLyrics('track-abort', signal)
        );

        expect(await client.getAudioLyrics('track-missing')).toBeNull();
        await expect(client.getAudioLyrics('track-403')).rejects.toThrow(
            JellyfinHttpError
        );
        await expect(client.getAudioLyrics('track-net')).rejects.toThrow(
            'Offline'
        );
    });

    test('reads and updates DisplayPreferences with 404 null fallback and error propagation', async () => {
        const prefsDto: DisplayPreferencesDto = {
            Client: 'tinkernorth-cast',
            CustomPrefs: { autoSkipIntro: 'true', showUpNext: 'false' },
            Id: 'usersettings'
        };
        const calls: {
            readonly init?: RequestInit | undefined;
            readonly url: string;
        }[] = [];
        const mockFetch = vi
            .fn((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(jsonResponse(prefsDto));
            })
            .mockImplementationOnce((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(jsonResponse(prefsDto));
            })
            .mockImplementationOnce((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(
                    new Response('Not Found', {
                        status: 404,
                        statusText: 'Not Found'
                    })
                );
            })
            .mockImplementationOnce((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(
                    new Response('Server Error', {
                        status: 500,
                        statusText: 'Internal Server Error'
                    })
                );
            })
            .mockImplementationOnce((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.reject(new TypeError('Timeout'));
            })
            .mockImplementationOnce((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(new Response(null, { status: 204 }));
            })
            .mockImplementationOnce((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(
                    new Response('Bad Request', {
                        status: 400,
                        statusText: 'Bad Request'
                    })
                );
            });
        const client = createJellyfinClient(AUTH, mockFetch);
        const controller = new AbortController();

        const loaded = await client.getDisplayPreferences(
            'tinkernorth cast',
            'user/settings',
            controller.signal
        );

        expect(loaded).toStrictEqual(prefsDto);
        expect(calls[0]?.url).toBe(
            'https://jellyfin.example/DisplayPreferences/user%2Fsettings?client=tinkernorth%20cast'
        );
        expect(calls[0]?.init?.method).toBe('GET');
        expect(calls[0]?.init?.signal).toBeInstanceOf(AbortSignal);
        expect(calls[0]?.init?.signal).not.toBe(controller.signal);
        await assertLinkedAbortSignal((linkedClient, signal) =>
            linkedClient.getDisplayPreferences(
                'tinkernorth-cast',
                'usersettings',
                signal
            )
        );

        expect(
            await client.getDisplayPreferences(
                'tinkernorth-cast',
                'usersettings'
            )
        ).toBeNull();
        await expect(
            client.getDisplayPreferences('tinkernorth-cast', 'usersettings')
        ).rejects.toThrow(JellyfinHttpError);
        await expect(
            client.getDisplayPreferences('tinkernorth-cast', 'usersettings')
        ).rejects.toThrow('Timeout');

        await client.updateDisplayPreferences(
            'tinkernorth-cast',
            'usersettings',
            prefsDto,
            controller.signal
        );

        expect(calls[4]?.url).toBe(
            'https://jellyfin.example/DisplayPreferences/usersettings?client=tinkernorth-cast'
        );
        expect(calls[4]?.init?.method).toBe('POST');
        expect(calls[4]?.init?.body).toBe(JSON.stringify(prefsDto));
        expect(getRequestHeader(calls[4]?.init, 'Content-Type')).toBe(
            'application/json'
        );
        expect(getRequestHeader(calls[4]?.init, 'Authorization')).toContain(
            'MediaBrowser '
        );
        expect(calls[4]?.init?.signal).toBeInstanceOf(AbortSignal);
        expect(calls[4]?.init?.signal).not.toBe(controller.signal);
        await assertLinkedAbortSignal((linkedClient, signal) =>
            linkedClient.updateDisplayPreferences(
                'tinkernorth-cast',
                'usersettings',
                prefsDto,
                signal
            )
        );

        await expect(
            client.updateDisplayPreferences(
                'tinkernorth-cast',
                'usersettings',
                prefsDto
            )
        ).rejects.toThrow(JellyfinHttpError);
    });

    test('fetches resumable video items with expected query fields and AbortSignal', async () => {
        const resumeResult = { Items: [{ Id: 'movie-9', Name: 'Dune' }] };
        const calls: {
            readonly init?: RequestInit | undefined;
            readonly url: string;
        }[] = [];
        const mockFetch = vi.fn((url: string, init?: RequestInit) => {
            calls.push({ init, url });

            return Promise.resolve(jsonResponse(resumeResult));
        });
        const client = createJellyfinClient(AUTH, mockFetch);
        const controller = new AbortController();

        const items = await client.getResumeItems(8, controller.signal);

        expect(items).toStrictEqual(resumeResult);
        expect(calls[0]?.url).toBe(
            'https://jellyfin.example/UserItems/Resume?Limit=8&Fields=MediaSources,Chapters&ImageTypes=Backdrop&MediaTypes=Video'
        );
        expect(calls[0]?.init?.method).toBe('GET');
        expect(calls[0]?.init?.signal).toBeInstanceOf(AbortSignal);
        expect(calls[0]?.init?.signal).not.toBe(controller.signal);
        expect(getRequestHeader(calls[0]?.init, 'Authorization')).toContain(
            'MediaBrowser '
        );
        await assertLinkedAbortSignal((linkedClient, signal) =>
            linkedClient.getResumeItems(8, signal)
        );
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

    test('closes live streams with query parameter, optional keepalive, and empty-id no-op', async () => {
        const calls: {
            readonly init?: RequestInit | undefined;
            readonly url: string;
        }[] = [];
        const mockFetch = vi
            .fn((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(new Response(null, { status: 204 }));
            })
            .mockImplementationOnce((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(new Response(null, { status: 204 }));
            })
            .mockImplementationOnce((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(new Response(null, { status: 204 }));
            })
            .mockImplementationOnce((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(
                    new Response('Server Error', {
                        status: 500,
                        statusText: 'Internal Server Error'
                    })
                );
            });
        const client = createJellyfinClient(AUTH, mockFetch);
        const controller = new AbortController();

        await client.closeLiveStream('');
        expect(calls).toHaveLength(0);

        await client.closeLiveStream('live/1&x=2', controller.signal);
        await client.closeLiveStream('live-2', controller.signal, true);

        expect(calls).toHaveLength(2);
        expect(calls[0]?.url).toBe(
            'https://jellyfin.example/LiveStreams/Close?liveStreamId=live%2F1%26x%3D2'
        );
        expect(calls[0]?.init?.method).toBe('POST');
        expect(calls[0]?.init?.keepalive).toBeUndefined();
        expect(calls[0]?.init?.signal).toBeInstanceOf(AbortSignal);
        expect(calls[0]?.init?.signal).not.toBe(controller.signal);
        expect(getRequestHeader(calls[0]?.init, 'Authorization')).toContain(
            'MediaBrowser '
        );

        expect(calls[1]?.url).toBe(
            'https://jellyfin.example/LiveStreams/Close?liveStreamId=live-2'
        );
        expect(calls[1]?.init?.method).toBe('POST');
        expect(calls[1]?.init?.keepalive).toBe(true);
        expect(calls[1]?.init?.signal).toBe(controller.signal);

        await expect(client.closeLiveStream('live-err')).rejects.toThrow(
            JellyfinHttpError
        );
        await assertLinkedAbortSignal((linkedClient, signal) =>
            linkedClient.closeLiveStream('live-abort', signal)
        );
    });

    test('fetches cinema intros with legacy user-scoped fallback, 404/405 empty fallback, error propagation, and optional timeout', async () => {
        const introItems = { Items: [{ Id: 'intro-1', Name: 'Pre-roll' }] };
        const legacyItems = {
            Items: [{ Id: 'intro-legacy', Name: 'Legacy Pre-roll' }]
        };
        const calls: {
            readonly init?: RequestInit | undefined;
            readonly url: string;
        }[] = [];
        const mockFetch = vi
            .fn((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(jsonResponse(introItems));
            })
            .mockImplementationOnce((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(jsonResponse(introItems));
            })
            .mockImplementationOnce((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(
                    new Response('Not Found', {
                        status: 404,
                        statusText: 'Not Found'
                    })
                );
            })
            .mockImplementationOnce((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(
                    new Response('Method Not Allowed', {
                        status: 405,
                        statusText: 'Method Not Allowed'
                    })
                );
            })
            .mockImplementationOnce((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(
                    new Response('Not Found', {
                        status: 404,
                        statusText: 'Not Found'
                    })
                );
            })
            .mockImplementationOnce((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(jsonResponse(legacyItems));
            })
            .mockImplementationOnce((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(
                    new Response('Method Not Allowed', {
                        status: 405,
                        statusText: 'Method Not Allowed'
                    })
                );
            })
            .mockImplementationOnce((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(
                    new Response('Not Found', {
                        status: 404,
                        statusText: 'Not Found'
                    })
                );
            })
            .mockImplementationOnce((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(
                    new Response('Not Found', {
                        status: 404,
                        statusText: 'Not Found'
                    })
                );
            })
            .mockImplementationOnce((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(
                    new Response('Method Not Allowed', {
                        status: 405,
                        statusText: 'Method Not Allowed'
                    })
                );
            })
            .mockImplementationOnce((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(
                    new Response('Server Error', {
                        status: 500,
                        statusText: 'Internal Server Error'
                    })
                );
            })
            .mockImplementationOnce((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(
                    new Response('Not Found', {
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
        const client = createJellyfinClient(AUTH, mockFetch);
        const controller = new AbortController();

        const primary = await client.getIntros(
            'movie/1',
            'user-1',
            controller.signal
        );

        expect(primary).toStrictEqual(introItems);
        expect(calls[0]?.url).toBe(
            'https://jellyfin.example/Items/movie%2F1/Intros'
        );
        expect(calls[0]?.init?.method).toBe('GET');

        const missingNoUser = await client.getIntros('movie-404');

        expect(missingNoUser).toStrictEqual({ Items: [] });
        expect(Object.isFrozen(missingNoUser)).toBe(true);
        expect(Object.isFrozen(missingNoUser.Items)).toBe(true);

        const missingNullUser = await client.getIntros('movie-405', null);

        expect(missingNullUser).toStrictEqual({ Items: [] });

        const legacyHit = await client.getIntros(
            'movie-legacy',
            'user/9',
            controller.signal
        );

        expect(legacyHit).toStrictEqual(legacyItems);
        expect(calls[3]?.url).toBe(
            'https://jellyfin.example/Items/movie-legacy/Intros'
        );
        expect(calls[4]?.url).toBe(
            'https://jellyfin.example/Users/user%2F9/Items/movie-legacy/Intros'
        );

        const bothMissing404 = await client.getIntros(
            'movie-both-404',
            'user-1'
        );

        expect(bothMissing404).toStrictEqual({ Items: [] });
        expect(Object.isFrozen(bothMissing404)).toBe(true);

        const bothMissing405 = await client.getIntros(
            'movie-both-405',
            'user-1'
        );

        expect(bothMissing405).toStrictEqual({ Items: [] });

        await expect(client.getIntros('movie-500', 'user-1')).rejects.toThrow(
            JellyfinHttpError
        );
        await expect(
            client.getIntros('movie-legacy-502', 'user-1')
        ).rejects.toThrow(JellyfinHttpError);

        await assertLinkedAbortSignal((linkedClient, signal) =>
            linkedClient.getIntros('movie-abort', 'user-1', signal)
        );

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
        const timeoutClient = createJellyfinClient(AUTH, hangingFetch);
        const introTimeout = captureRejection(
            timeoutClient.getIntros('movie-slow', 'user-1')
        );

        await vi.advanceTimersByTimeAsync(OPTIONAL_REQUEST_TIMEOUT_MS);

        const caught = assertTimeoutError(await introTimeout);

        expect(caught.timeoutMs).toBe(OPTIONAL_REQUEST_TIMEOUT_MS);
        expect(vi.getTimerCount()).toBe(0);
    });

    test('fetches ambient items across resume, latest (with/without userId, array and object responses), favorites, and random feeds', async () => {
        const calls: {
            readonly init?: RequestInit | undefined;
            readonly url: string;
        }[] = [];
        const mockFetch = vi
            .fn((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(jsonResponse({ Items: [] }));
            })
            .mockImplementationOnce((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(
                    jsonResponse({ Items: [{ Id: 'res-1', Name: 'Resume 1' }] })
                );
            })
            .mockImplementationOnce((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(jsonResponse({}));
            })
            .mockImplementationOnce((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(
                    jsonResponse([{ Id: 'lat-1', Name: 'Latest Array' }])
                );
            })
            .mockImplementationOnce((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(
                    jsonResponse({
                        Items: [{ Id: 'lat-2', Name: 'Latest Wrapped' }]
                    })
                );
            })
            .mockImplementationOnce((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(jsonResponse({}));
            })
            .mockImplementationOnce((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(
                    jsonResponse({ Items: [{ Id: 'fav-1', Name: 'Fav 1' }] })
                );
            })
            .mockImplementationOnce((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(jsonResponse({}));
            })
            .mockImplementationOnce((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(
                    jsonResponse({ Items: [{ Id: 'rnd-1', Name: 'Random 1' }] })
                );
            })
            .mockImplementationOnce((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(jsonResponse({}));
            });
        const client = createJellyfinClient(AUTH, mockFetch);
        const controller = new AbortController();

        const resumeItems = await client.getAmbientItems(
            'resume',
            null,
            controller.signal
        );
        const emptyResume = await client.getAmbientItems('resume', 'u-1');
        const latestWithUser = await client.getAmbientItems(
            'latest',
            'user/42',
            controller.signal
        );
        const latestWrappedNoUser = await client.getAmbientItems(
            'latest',
            null,
            controller.signal
        );
        const latestBlankUserEmpty = await client.getAmbientItems(
            'latest',
            '   '
        );
        const favItems = await client.getAmbientItems(
            'favorites',
            null,
            controller.signal
        );
        const favEmpty = await client.getAmbientItems('favorites', 'u-1');
        const randomItems = await client.getAmbientItems(
            'random',
            null,
            controller.signal
        );
        const randomEmpty = await client.getAmbientItems('random', 'u-1');

        expect(Object.isFrozen(resumeItems)).toBe(true);
        expect(resumeItems).toStrictEqual([{ Id: 'res-1', Name: 'Resume 1' }]);
        expect(emptyResume).toStrictEqual([]);
        expect(calls[0]?.url).toBe(
            'https://jellyfin.example/UserItems/Resume?Limit=5&Fields=MediaSources,Chapters&ImageTypes=Backdrop&MediaTypes=Video'
        );

        expect(Object.isFrozen(latestWithUser)).toBe(true);
        expect(latestWithUser).toStrictEqual([
            { Id: 'lat-1', Name: 'Latest Array' }
        ]);
        expect(calls[2]?.url).toBe(
            'https://jellyfin.example/Users/user%2F42/Items/Latest?Limit=8&Fields=MediaSources,Chapters&ImageTypeLimit=1&EnableImageTypes=Backdrop,Primary'
        );

        expect(Object.isFrozen(latestWrappedNoUser)).toBe(true);
        expect(latestWrappedNoUser).toStrictEqual([
            { Id: 'lat-2', Name: 'Latest Wrapped' }
        ]);
        expect(calls[3]?.url).toBe(
            'https://jellyfin.example/Items/Latest?Limit=8&Fields=MediaSources,Chapters&ImageTypeLimit=1&EnableImageTypes=Backdrop,Primary'
        );
        expect(latestBlankUserEmpty).toStrictEqual([]);
        expect(calls[4]?.url).toBe(
            'https://jellyfin.example/Items/Latest?Limit=8&Fields=MediaSources,Chapters&ImageTypeLimit=1&EnableImageTypes=Backdrop,Primary'
        );

        expect(favItems).toStrictEqual([{ Id: 'fav-1', Name: 'Fav 1' }]);
        expect(favEmpty).toStrictEqual([]);
        expect(calls[5]?.url).toBe(
            'https://jellyfin.example/Items?Filters=IsFavorite&Recursive=true&Limit=8&IncludeItemTypes=Movie,Series&Fields=Overview&ImageTypes=Backdrop'
        );

        expect(randomItems).toStrictEqual([{ Id: 'rnd-1', Name: 'Random 1' }]);
        expect(randomEmpty).toStrictEqual([]);
        expect(calls[7]?.url).toBe(
            'https://jellyfin.example/Items?SortBy=Random&Recursive=true&Limit=8&IncludeItemTypes=Movie,Series&Fields=Overview&ImageTypes=Backdrop'
        );

        await assertLinkedAbortSignal((linkedClient, signal) =>
            linkedClient.getAmbientItems('favorites', null, signal)
        );
    });

    test('fetches active Chromecast sessions and dispatches session commands cleanly', async () => {
        const rawSessions: readonly JellyfinSessionSummary[] = [
            {
                ApplicationVersion: '4.4.0',
                Client: 'Chromecast',
                DeviceId: 'dev-living',
                DeviceName: 'Living Room TV',
                Id: 'sess-1',
                NowPlayingItem: { Id: 'm-1', Name: 'Dune' },
                PlayState: {
                    IsPaused: false,
                    PlayMethod: 'DirectPlay',
                    PositionTicks: 600_000_000
                },
                SupportsRemoteControl: true,
                TranscodingInfo: null
            },
            {
                Client: 'Jellyfin Chromecast',
                DeviceName: 'Bedroom Hub',
                Id: 'sess-2',
                SupportsRemoteControl: null
            },
            {
                Client: 'Chromecast',
                DeviceName: 'No Remote',
                Id: 'sess-3',
                SupportsRemoteControl: false
            },
            {
                Client: 'Jellyfin Web',
                DeviceName: 'Chrome',
                Id: 'sess-web',
                SupportsRemoteControl: true
            },
            {
                Client: null,
                DeviceName: 'Unknown',
                Id: 'sess-null'
            }
        ];
        const calls: {
            readonly init?: RequestInit | undefined;
            readonly url: string;
        }[] = [];
        const mockFetch = vi
            .fn((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(new Response(null, { status: 204 }));
            })
            .mockImplementationOnce((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(jsonResponse(rawSessions));
            })
            .mockImplementationOnce((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(jsonResponse(rawSessions));
            })
            .mockImplementationOnce((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(jsonResponse([]));
            })
            .mockImplementationOnce((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(jsonResponse({ unexpected: true }));
            })
            .mockImplementationOnce((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(new Response(null, { status: 204 }));
            })
            .mockImplementationOnce((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(new Response(null, { status: 204 }));
            })
            .mockImplementationOnce((url: string, init?: RequestInit) => {
                calls.push({ init, url });

                return Promise.resolve(
                    new Response('Forbidden', {
                        status: 403,
                        statusText: 'Forbidden'
                    })
                );
            });
        const client = createJellyfinClient(AUTH, mockFetch);
        const controller = new AbortController();

        const castSessions = await client.getActiveCastSessions(
            controller.signal
        );

        expect(Object.isFrozen(castSessions)).toBe(true);
        expect(castSessions.map((s) => s.Id)).toStrictEqual([
            'sess-1',
            'sess-2'
        ]);
        expect(calls[0]?.url).toBe(
            'https://jellyfin.example/Sessions?activeWithinSeconds=960'
        );
        expect(calls[0]?.init?.method).toBe('GET');

        const userCastSessions = await client.getActiveCastSessions(
            controller.signal,
            ' user/42 '
        );

        expect(userCastSessions.map((s) => s.Id)).toStrictEqual([
            'sess-1',
            'sess-2'
        ]);
        expect(calls[1]?.url).toBe(
            'https://jellyfin.example/Sessions?activeWithinSeconds=960&controllableByUserId=user%2F42'
        );
        expect(calls[2]?.url).toBe(
            'https://jellyfin.example/Sessions?activeWithinSeconds=960'
        );

        const nonArraySessions = await client.getActiveCastSessions(
            undefined,
            '   '
        );

        expect(Object.isFrozen(nonArraySessions)).toBe(true);
        expect(nonArraySessions).toStrictEqual([]);
        expect(calls[3]?.url).toBe(
            'https://jellyfin.example/Sessions?activeWithinSeconds=960'
        );

        await client.sendSessionCommand('', 'ReloadPreferences');
        await client.sendSessionCommand('   ', 'ReloadPreferences');
        expect(calls).toHaveLength(4);

        await client.sendSessionCommand(
            ' sess/1 ',
            'SetSleepTimer',
            { Minutes: '30' },
            controller.signal
        );
        await client.sendSessionCommand('sess-2', 'ToggleStats');

        expect(calls[4]?.url).toBe(
            'https://jellyfin.example/Sessions/sess%2F1/Command'
        );
        expect(calls[4]?.init?.method).toBe('POST');
        expect(calls[4]?.init?.body).toBe(
            JSON.stringify({
                Arguments: { Minutes: '30' },
                Name: 'SetSleepTimer'
            })
        );
        expect(getRequestHeader(calls[4]?.init, 'Content-Type')).toBe(
            'application/json'
        );

        expect(calls[5]?.url).toBe(
            'https://jellyfin.example/Sessions/sess-2/Command'
        );
        expect(calls[5]?.init?.body).toBe(
            JSON.stringify({
                Arguments: {},
                Name: 'ToggleStats'
            })
        );

        await expect(
            client.sendSessionCommand('sess-err', 'ReloadPreferences')
        ).rejects.toThrow(JellyfinHttpError);

        await assertLinkedAbortSignal((linkedClient, signal) =>
            linkedClient.getActiveCastSessions(signal)
        );
        await assertLinkedAbortSignal((linkedClient, signal) =>
            linkedClient.sendSessionCommand(
                'sess-abort',
                'ReloadPreferences',
                undefined,
                signal
            )
        );
    });

    test('enriches active Chromecast sessions with PlayState, MediaStreams, TranscodingInfo, and safely handles malformed fields', async () => {
        const rawSessions: readonly unknown[] = [
            null,
            'not-an-object',
            ['array-entry'],
            {
                Client: 123,
                Id: 'sess-bad-client'
            },
            {
                ApplicationVersion: '4.5.0',
                Client: 'Chromecast',
                DeviceId: 'dev-living',
                DeviceName: 'Living Room TV',
                Id: 'sess-rich',
                NowPlayingItem: {
                    Id: 'ep-1',
                    MediaStreams: [
                        null,
                        'bad-stream',
                        {
                            Codec: 'hevc',
                            DisplayTitle: '4K HEVC',
                            Index: 0,
                            Type: 'Video'
                        },
                        {
                            Codec: 'eac3',
                            DisplayTitle: 'English 5.1 (EAC3)',
                            Index: 1,
                            IsDefault: true,
                            Language: 'eng',
                            Type: 'Audio'
                        },
                        {
                            Codec: 'aac',
                            DisplayTitle: '   ',
                            Index: 2,
                            IsDefault: false,
                            Language: 'jpn',
                            Title: 'Japanese Stereo',
                            Type: 'Audio'
                        },
                        {
                            Codec: 'opus',
                            Index: 3,
                            Language: 'fra',
                            Title: '',
                            Type: 'Audio'
                        },
                        {
                            Codec: 'flac',
                            Index: 4,
                            Language: '   ',
                            Type: 'Audio'
                        },
                        {
                            Index: 5,
                            Type: 'Audio'
                        },
                        {
                            DisplayTitle: 'Missing Index Audio',
                            Index: 'bad',
                            Type: 'Audio'
                        },
                        {
                            DisplayTitle: 'NaN Index Subtitle',
                            Index: Number.NaN,
                            Type: 'Subtitle'
                        },
                        {
                            Codec: 'subrip',
                            DisplayTitle: 'English (SRT)',
                            Index: 6,
                            IsDefault: true,
                            Language: 'eng',
                            Type: 'Subtitle'
                        },
                        {
                            Index: 7,
                            IsDefault: null,
                            Type: 'Subtitle'
                        }
                    ],
                    Name: 'Pilot',
                    RunTimeTicks: 34_200_000_000,
                    SeriesName: 'Severance'
                },
                PlayState: {
                    AudioStreamIndex: 1,
                    IsPaused: true,
                    PlayMethod: 'Transcode',
                    PositionTicks: 6_000_000_000,
                    SubtitleStreamIndex: 6
                },
                SupportsRemoteControl: true,
                TranscodingInfo: {
                    Bitrate: 12_000_000,
                    TranscodeReasons: [
                        'VideoRangeTypeNotSupported',
                        '   ',
                        42,
                        null,
                        ' AudioCodecNotSupported '
                    ],
                    VideoCodec: 'h264'
                }
            },
            {
                ApplicationVersion: '   ',
                Client: '  Chromecast  ',
                DeviceId: 999,
                DeviceName: null,
                Id: 'sess-malformed',
                NowPlayingItem: 'not-an-object',
                PlayState: 'not-an-object',
                SupportsRemoteControl: 'yes',
                TranscodingInfo: ['not-an-object']
            },
            {
                Client: 'Chromecast',
                Id: 'sess-empty-nested',
                NowPlayingItem: {
                    MediaStreams: 'not-an-array',
                    Name: 'Clip',
                    RunTimeTicks: Number.POSITIVE_INFINITY
                },
                PlayState: {
                    AudioStreamIndex: 0,
                    IsPaused: 'nope',
                    PlayMethod: '   ',
                    PositionTicks: 0,
                    SubtitleStreamIndex: -1
                },
                TranscodingInfo: {
                    Bitrate: 'bad',
                    TranscodeReasons: 'not-an-array',
                    VideoCodec: ''
                }
            }
        ];
        const mockFetch = vi.fn(() =>
            Promise.resolve(jsonResponse(rawSessions))
        );
        const client = createJellyfinClient(AUTH, mockFetch);
        const sessions = await client.getActiveCastSessions();

        expect(Object.isFrozen(sessions)).toBe(true);
        expect(sessions).toHaveLength(3);

        const rich = sessions[0];

        expect(Object.isFrozen(rich)).toBe(true);
        expect(rich?.ApplicationVersion).toBe('4.5.0');
        expect(rich?.Client).toBe('Chromecast');
        expect(rich?.DeviceId).toBe('dev-living');
        expect(rich?.DeviceName).toBe('Living Room TV');
        expect(rich?.Id).toBe('sess-rich');
        expect(rich?.SupportsRemoteControl).toBe(true);
        expect(rich?.audioStreamIndex).toBe(1);
        expect(rich?.subtitleStreamIndex).toBe(6);
        expect(rich?.playMethod).toBe('Transcode');
        expect(rich?.positionTicks).toBe(6_000_000_000);
        expect(rich?.runtimeTicks).toBe(34_200_000_000);
        expect(rich?.PlayState).toStrictEqual({
            AudioStreamIndex: 1,
            IsPaused: true,
            PlayMethod: 'Transcode',
            PositionTicks: 6_000_000_000,
            SubtitleStreamIndex: 6
        });
        expect(Object.isFrozen(rich?.PlayState)).toBe(true);
        expect(rich?.audioStreams).toStrictEqual([
            {
                displayTitle: 'English 5.1 (EAC3)',
                index: 1,
                isDefault: true,
                language: 'eng'
            },
            {
                displayTitle: 'Japanese Stereo',
                index: 2,
                isDefault: false,
                language: 'jpn'
            },
            {
                displayTitle: 'fra',
                index: 3,
                isDefault: false,
                language: 'fra'
            },
            {
                displayTitle: 'flac',
                index: 4,
                isDefault: false,
                language: null
            },
            {
                displayTitle: 'Track 5',
                index: 5,
                isDefault: false,
                language: null
            }
        ]);
        expect(Object.isFrozen(rich?.audioStreams)).toBe(true);
        expect(Object.isFrozen(rich?.audioStreams?.[0])).toBe(true);
        expect(rich?.subtitleStreams).toStrictEqual([
            {
                displayTitle: 'English (SRT)',
                index: 6,
                isDefault: true,
                language: 'eng'
            },
            {
                displayTitle: 'Track 7',
                index: 7,
                isDefault: false,
                language: null
            }
        ]);
        expect(Object.isFrozen(rich?.subtitleStreams)).toBe(true);
        expect(Object.isFrozen(rich?.subtitleStreams?.[0])).toBe(true);
        expect(rich?.transcodeReasons).toStrictEqual([
            'VideoRangeTypeNotSupported',
            'AudioCodecNotSupported'
        ]);
        expect(Object.isFrozen(rich?.transcodeReasons)).toBe(true);
        expect(rich?.TranscodingInfo).toStrictEqual({
            Bitrate: 12_000_000,
            TranscodeReasons: [
                'VideoRangeTypeNotSupported',
                'AudioCodecNotSupported'
            ],
            VideoCodec: 'h264'
        });
        expect(Object.isFrozen(rich?.TranscodingInfo)).toBe(true);

        const malformed = sessions[1];

        expect(malformed).toStrictEqual({
            ApplicationVersion: null,
            audioStreamIndex: null,
            audioStreams: [],
            Client: 'Chromecast',
            DeviceId: null,
            DeviceName: null,
            Id: 'sess-malformed',
            NowPlayingItem: null,
            playMethod: null,
            PlayState: null,
            positionTicks: null,
            runtimeTicks: null,
            subtitleStreamIndex: null,
            subtitleStreams: [],
            SupportsRemoteControl: null,
            transcodeReasons: [],
            TranscodingInfo: null
        });
        expect(Object.isFrozen(malformed?.audioStreams)).toBe(true);
        expect(Object.isFrozen(malformed?.subtitleStreams)).toBe(true);
        expect(Object.isFrozen(malformed?.transcodeReasons)).toBe(true);

        const emptyNested = sessions[2];

        expect(emptyNested?.audioStreamIndex).toBe(0);
        expect(emptyNested?.subtitleStreamIndex).toBe(-1);
        expect(emptyNested?.positionTicks).toBe(0);
        expect(emptyNested?.runtimeTicks).toBeNull();
        expect(emptyNested?.playMethod).toBeNull();
        expect(emptyNested?.PlayState?.IsPaused).toBeNull();
        expect(emptyNested?.audioStreams).toStrictEqual([]);
        expect(emptyNested?.subtitleStreams).toStrictEqual([]);
        expect(emptyNested?.transcodeReasons).toStrictEqual([]);
        expect(emptyNested?.TranscodingInfo).toStrictEqual({
            Bitrate: null,
            TranscodeReasons: [],
            VideoCodec: null
        });
    });

    test('dispatches playstate commands including Seek clamping, empty sessionId no-op, errors, and AbortSignal', async () => {
        const calls: {
            readonly init?: RequestInit | undefined;
            readonly url: string;
        }[] = [];
        const mockFetch = vi.fn((url: string, init?: RequestInit) => {
            calls.push({ init, url });

            if (url.includes('sess-err')) {
                return Promise.resolve(
                    new Response('Not Found', {
                        status: 404,
                        statusText: 'Not Found'
                    })
                );
            }

            return Promise.resolve(new Response(null, { status: 204 }));
        });
        const client = createJellyfinClient(AUTH, mockFetch);
        const controller = new AbortController();

        await client.sendPlaystateCommand('', 'Pause');
        await client.sendPlaystateCommand('   ', 'Pause');
        await client.sendPlaystateCommand('', 'Seek', 50_000_000);
        await client.sendPlaystateCommand(' \t ', 'Seek', 50_000_000);
        expect(calls).toHaveLength(0);

        const simpleCommands: readonly JellyfinPlaystateCommand[] = [
            'FastForward',
            'NextTrack',
            'Pause',
            'PlayPause',
            'PreviousTrack',
            'Rewind',
            'Stop',
            'Unpause'
        ];

        for (const command of simpleCommands) {
            await client.sendPlaystateCommand(
                ' sess/1 ',
                command,
                99_000_000,
                controller.signal
            );
        }

        await client.sendPlaystateCommand(
            ' sess/1 ',
            'Seek',
            123_456_789.6,
            controller.signal
        );
        await client.sendPlaystateCommand('sess/1', 'Seek', -500);
        await client.sendPlaystateCommand('sess/1', 'Seek', 0);
        // Seek without finite ticks is a clean no-op
        await client.sendPlaystateCommand('sess/1', 'Seek');
        await client.sendPlaystateCommand('sess/1', 'Seek', Number.NaN);
        await client.sendPlaystateCommand(
            'sess/1',
            'Seek',
            Number.POSITIVE_INFINITY
        );

        expect(calls.map((c) => c.url)).toStrictEqual([
            'https://jellyfin.example/Sessions/sess%2F1/Playing/FastForward',
            'https://jellyfin.example/Sessions/sess%2F1/Playing/NextTrack',
            'https://jellyfin.example/Sessions/sess%2F1/Playing/Pause',
            'https://jellyfin.example/Sessions/sess%2F1/Playing/PlayPause',
            'https://jellyfin.example/Sessions/sess%2F1/Playing/PreviousTrack',
            'https://jellyfin.example/Sessions/sess%2F1/Playing/Rewind',
            'https://jellyfin.example/Sessions/sess%2F1/Playing/Stop',
            'https://jellyfin.example/Sessions/sess%2F1/Playing/Unpause',
            'https://jellyfin.example/Sessions/sess%2F1/Playing/Seek?seekPositionTicks=123456790',
            'https://jellyfin.example/Sessions/sess%2F1/Playing/Seek?seekPositionTicks=0',
            'https://jellyfin.example/Sessions/sess%2F1/Playing/Seek?seekPositionTicks=0'
        ]);

        for (const call of calls) {
            expect(call.init?.method).toBe('POST');
            expect(call.init?.body).toBeUndefined();
            expect(getRequestHeader(call.init, 'Content-Type')).toBeUndefined();
            expect(getRequestHeader(call.init, 'Authorization')).toContain(
                'MediaBrowser '
            );
        }

        await expect(
            client.sendPlaystateCommand('sess-err', 'Stop')
        ).rejects.toThrow(JellyfinHttpError);

        await assertLinkedAbortSignal((linkedClient, signal) =>
            linkedClient.sendPlaystateCommand(
                'sess-abort',
                'Seek',
                10_000_000,
                signal
            )
        );
    });

    test('falls back to read-only Chromecast session lookup strictly scoped to the requesting userId when controllable query returns empty', async () => {
        const calls: string[] = [];
        const fallbackPayload = [
            {
                ApplicationVersion: '4.5.1',
                Client: 'Chromecast',
                DeviceId: 'dev-living',
                DeviceName: 'Living Room TV',
                Id: 'sess-readonly-own',
                NowPlayingItem: {
                    Id: 'm-1',
                    Name: 'Interstellar',
                    RunTimeTicks: 100_000_000_000
                },
                PlayState: {
                    IsPaused: false,
                    PlayMethod: 'Transcode',
                    PositionTicks: 12_000_000_000
                },
                SupportsRemoteControl: false,
                TranscodingInfo: {
                    Bitrate: 15_000_000,
                    TranscodeReasons: ['AudioCodecNotSupported'],
                    VideoCodec: 'h264'
                },
                UserId: 'user-42'
            },
            {
                Client: 'Chromecast',
                DeviceName: 'Other User TV',
                Id: 'sess-other-user',
                SupportsRemoteControl: false,
                UserId: 'user-99'
            },
            {
                Client: 'Chromecast',
                DeviceName: 'No UserId TV',
                Id: 'sess-no-user',
                SupportsRemoteControl: false
            },
            {
                Client: 'Jellyfin Web',
                DeviceName: 'Laptop',
                Id: 'sess-web-own',
                SupportsRemoteControl: true,
                UserId: 'user-42'
            }
        ];
        const mockFetch = vi
            .fn((url: string) => {
                calls.push(url);

                return Promise.resolve(jsonResponse([]));
            })
            .mockImplementationOnce((url: string) => {
                calls.push(url);

                // Primary controllableByUserId returns empty
                return Promise.resolve(jsonResponse([]));
            })
            .mockImplementationOnce((url: string) => {
                calls.push(url);

                // Fallback /Sessions returns mixed-user + read-only sessions
                return Promise.resolve(jsonResponse(fallbackPayload));
            })
            .mockImplementationOnce((url: string) => {
                calls.push(url);

                // Primary without userId returns empty -> must NOT trigger fallback
                return Promise.resolve(jsonResponse([]));
            })
            .mockImplementationOnce((url: string) => {
                calls.push(url);

                // Primary with userId returns only read-only session -> filtered to 0 -> triggers fallback
                return Promise.resolve(
                    jsonResponse([
                        {
                            Client: 'Chromecast',
                            Id: 'sess-ro',
                            SupportsRemoteControl: false,
                            UserId: 'user-42'
                        }
                    ])
                );
            })
            .mockImplementationOnce((url: string) => {
                calls.push(url);

                // Non-array fallback response returns frozen empty array
                return Promise.resolve(jsonResponse({ invalid: true }));
            });

        const client = createJellyfinClient(AUTH, mockFetch);
        const controller = new AbortController();

        const readOnlySessions = await client.getActiveCastSessions(
            controller.signal,
            ' user-42 '
        );

        expect(Object.isFrozen(readOnlySessions)).toBe(true);
        expect(readOnlySessions).toHaveLength(1);
        expect(readOnlySessions[0]?.Id).toBe('sess-readonly-own');
        expect(readOnlySessions[0]?.SupportsRemoteControl).toBe(false);
        expect(readOnlySessions[0]?.NowPlayingItem?.Name).toBe('Interstellar');
        expect(readOnlySessions[0]?.transcodeReasons).toStrictEqual([
            'AudioCodecNotSupported'
        ]);
        expect(calls.slice(0, 2)).toStrictEqual([
            'https://jellyfin.example/Sessions?activeWithinSeconds=960&controllableByUserId=user-42',
            'https://jellyfin.example/Sessions?activeWithinSeconds=960'
        ]);

        // Without userId, empty primary does NOT issue a second request
        const noUserEmpty = await client.getActiveCastSessions(
            controller.signal
        );

        expect(noUserEmpty).toStrictEqual([]);
        expect(calls).toHaveLength(3);

        // Non-array fallback returns empty frozen array cleanly
        const malformedFallback = await client.getActiveCastSessions(
            controller.signal,
            'user-42'
        );

        expect(Object.isFrozen(malformedFallback)).toBe(true);
        expect(malformedFallback).toStrictEqual([]);
        expect(calls).toHaveLength(5);
    });

    test('normalizes hyphenated/uppercase GUIDs, merges controllable and read-only TVs deduplicated by Id, degrades cleanly on fallback HTTP 403/network errors, and rethrows fallback aborts', async () => {
        const primaryControllable = {
            ApplicationVersion: '4.5.1',
            Client: 'Chromecast',
            DeviceId: 'dev-living',
            DeviceName: 'Living Room TV',
            Id: 'sess-ctrl',
            SupportsRemoteControl: true,
            UserId: 'a1b2c3d4e5f67890abcdef1234567890'
        };
        const fallbackDuplicateControllable = {
            ...primaryControllable,
            DeviceName: 'Stale Duplicate Label'
        };
        const fallbackReadOnlyOwn = {
            ApplicationVersion: '4.5.1',
            Client: 'Chromecast',
            DeviceId: 'dev-den',
            DeviceName: 'Den Chromecast',
            Id: 'sess-ro',
            SupportsRemoteControl: false,
            UserId: 'A1B2C3D4-E5F6-7890-ABCD-EF1234567890'
        };
        const fallbackNullIdOwn = {
            Client: 'Chromecast',
            DeviceId: 'dev-anon',
            DeviceName: 'Unnamed Session',
            Id: null,
            SupportsRemoteControl: false,
            UserId: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890'
        };
        const fallbackOtherUser = {
            Client: 'Chromecast',
            DeviceName: 'Bob TV',
            Id: 'sess-bob',
            SupportsRemoteControl: false,
            UserId: 'ffffffffffffffffffffffffffffffff'
        };

        // 1. Mixed controllable + read-only TVs with GUID format normalization and deduplication
        const mixedFetch = vi
            .fn((url: string) => Promise.resolve(jsonResponse({ url })))
            .mockImplementationOnce(() =>
                Promise.resolve(jsonResponse([primaryControllable]))
            )
            .mockImplementationOnce(() =>
                Promise.resolve(
                    jsonResponse([
                        fallbackDuplicateControllable,
                        fallbackReadOnlyOwn,
                        fallbackNullIdOwn,
                        fallbackOtherUser
                    ])
                )
            );
        const mixedClient = createJellyfinClient(AUTH, mixedFetch);
        const merged = await mixedClient.getActiveCastSessions(
            undefined,
            'a1b2c3d4e5f67890abcdef1234567890'
        );

        expect(Object.isFrozen(merged)).toBe(true);
        expect(merged.map((s) => s.Id)).toStrictEqual([
            'sess-ctrl',
            'sess-ro',
            null
        ]);
        // Primary controllable copy wins over fallback duplicate
        expect(merged[0]?.DeviceName).toBe('Living Room TV');
        expect(merged[0]?.SupportsRemoteControl).toBe(true);
        expect(merged[1]?.DeviceName).toBe('Den Chromecast');
        expect(merged[1]?.SupportsRemoteControl).toBe(false);

        // 2. Hyphenated uppercase userId matches compact lowercase entry.UserId
        const guidFetch = vi
            .fn(() => Promise.resolve(jsonResponse([])))
            .mockImplementationOnce(() => Promise.resolve(jsonResponse([])))
            .mockImplementationOnce(() =>
                Promise.resolve(
                    jsonResponse([
                        {
                            Client: 'Chromecast',
                            DeviceName: 'Compact GUID TV',
                            Id: 'sess-compact-guid',
                            SupportsRemoteControl: false,
                            UserId: 'a1b2c3d4e5f67890abcdef1234567890'
                        }
                    ])
                )
            );
        const guidMatched = await createJellyfinClient(
            AUTH,
            guidFetch
        ).getActiveCastSessions(
            undefined,
            'A1B2C3D4-E5F6-7890-ABCD-EF1234567890'
        );

        expect(guidMatched.map((s) => s.Id)).toStrictEqual([
            'sess-compact-guid'
        ]);

        // 3. HTTP 403 and network errors on fallback cleanly return primarySessions without throwing
        const forbiddenFallbackFetch = vi
            .fn(() => Promise.resolve(jsonResponse([])))
            .mockImplementationOnce(() =>
                Promise.resolve(jsonResponse([primaryControllable]))
            )
            .mockImplementationOnce(() =>
                Promise.resolve(
                    new Response('Forbidden', {
                        status: 403,
                        statusText: 'Forbidden'
                    })
                )
            );
        const degraded403 = await createJellyfinClient(
            AUTH,
            forbiddenFallbackFetch
        ).getActiveCastSessions(undefined, 'a1b2c3d4e5f67890abcdef1234567890');

        expect(Object.isFrozen(degraded403)).toBe(true);
        expect(degraded403.map((s) => s.Id)).toStrictEqual(['sess-ctrl']);

        const networkFallbackFetch = vi
            .fn(() => Promise.resolve(jsonResponse([])))
            .mockImplementationOnce(() =>
                Promise.resolve(jsonResponse([primaryControllable]))
            )
            .mockImplementationOnce(() =>
                Promise.reject(new TypeError('network down'))
            );
        const degradedNetwork = await createJellyfinClient(
            AUTH,
            networkFallbackFetch
        ).getActiveCastSessions(undefined, 'a1b2c3d4e5f67890abcdef1234567890');

        expect(degradedNetwork.map((s) => s.Id)).toStrictEqual(['sess-ctrl']);

        // 4. Caller abort during fallback call rethrows abort error
        const abortController = new AbortController();
        const abortFallbackFetch = vi
            .fn((_url: string, init?: RequestInit) => {
                if (init?.signal?.aborted === true) {
                    return Promise.reject(
                        new DOMException('Aborted', 'AbortError')
                    );
                }

                return Promise.resolve(jsonResponse([]));
            })
            .mockImplementationOnce(() =>
                Promise.resolve(jsonResponse([primaryControllable]))
            )
            .mockImplementationOnce((_url: string, init?: RequestInit) => {
                abortController.abort();

                return new Promise<Response>((_resolve, reject) => {
                    if (init?.signal?.aborted === true) {
                        reject(new DOMException('Aborted', 'AbortError'));
                    }
                });
            });

        await expect(
            createJellyfinClient(
                AUTH,
                abortFallbackFetch
            ).getActiveCastSessions(
                abortController.signal,
                'a1b2c3d4e5f67890abcdef1234567890'
            )
        ).rejects.toMatchObject({ name: 'AbortError' });

        // 5. Caller abort occurring as primary resolves short-circuits before issuing fallback fetch
        const postPrimaryAbort = new AbortController();
        const postPrimaryAbortFetch = vi.fn(() => {
            postPrimaryAbort.abort();

            return Promise.resolve(jsonResponse([primaryControllable]));
        });
        const postPrimaryResult = await createJellyfinClient(
            AUTH,
            postPrimaryAbortFetch
        ).getActiveCastSessions(
            postPrimaryAbort.signal,
            'a1b2c3d4e5f67890abcdef1234567890'
        );

        expect(postPrimaryAbortFetch).toHaveBeenCalledTimes(1);
        expect(postPrimaryResult.map((s) => s.Id)).toStrictEqual(['sess-ctrl']);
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

    test('validates all Jellyfin DTO decoders across nested structures, null fields, and malformed entries', () => {
        expect(parseJellyfinItem(null)).toBeNull();
        expect(parseJellyfinItem('not-an-object')).toBeNull();
        expect(() => decodeJellyfinItem(null)).toThrow(
            'Invalid JellyfinItem response'
        );

        const richItem = decodeJellyfinItem({
            Album: 'OST',
            AlbumArtist: null,
            Artists: ['Composer', 42, null],
            BackdropImageTags: null,
            Chapters: [
                null,
                { Name: 'Opening', StartPositionTicks: 0 },
                { Name: null, StartPositionTicks: null }
            ],
            CurrentProgram: { Id: 'prog-1', Name: 'Live News' },
            Id: 'item-rich',
            ImageTags: { Bad: 99, Primary: 'tag-1' },
            IsFolder: false,
            MediaSources: [
                'bad',
                {
                    Bitrate: 8_000_000,
                    Container: 'mkv',
                    Id: 'src-1',
                    IsInfiniteStream: null,
                    MediaAttachments: [
                        null,
                        {
                            Codec: 'ttf',
                            FileName: 'font.ttf',
                            Index: 2,
                            MimeType: 'font/ttf'
                        },
                        {
                            FileName: 'no-index.ttf'
                        }
                    ],
                    MediaStreams: [
                        null,
                        {
                            BitDepth: 10,
                            Codec: 'hevc',
                            DeliveryMethod: 'External',
                            Index: 0,
                            IsDefault: true,
                            Type: 'Video',
                            VideoRangeType: 'HDR10'
                        },
                        {
                            DeliveryMethod: null,
                            Index: 1,
                            VideoRangeType: null
                        },
                        {
                            DeliveryMethod: 'InvalidMethod',
                            Index: 2,
                            VideoRangeType: 'InvalidRange'
                        }
                    ],
                    RequiredHttpHeaders: {
                        'X-Bad': 123,
                        'X-Token': 'abc'
                    },
                    RunTimeTicks: null,
                    SupportsDirectPlay: true
                }
            ],
            MediaStreams: null,
            Name: 'Movie',
            ProductionYear: 2026,
            RunTimeTicks: null,
            Trickplay: {
                badSource: 'not-a-record',
                'src-1': {
                    '160': 'invalid',
                    '240': { Height: 180 },
                    '320': {
                        Bandwidth: 500_000,
                        Height: 180,
                        Interval: 10_000,
                        ThumbnailCount: 50,
                        TileHeight: 10,
                        TileWidth: 10,
                        Width: 320
                    },
                    '480': {
                        Bandwidth: null,
                        Height: 270,
                        Interval: 10_000,
                        ThumbnailCount: 50,
                        TileHeight: 10,
                        TileWidth: 10,
                        Width: 480
                    },
                    '640': {
                        Height: 360,
                        Interval: 10_000,
                        ThumbnailCount: 50,
                        TileHeight: 10,
                        TileWidth: 10,
                        Width: 640
                    }
                }
            },
            UserData: {
                PlaybackPositionTicks: 1000,
                Played: true,
                PlayedPercentage: null,
                UnplayedItemCount: 3
            }
        });

        expect(richItem.Id).toBe('item-rich');
        expect(richItem.Artists).toStrictEqual(['Composer']);
        expect(richItem.BackdropImageTags).toBeNull();
        expect(richItem.CurrentProgram).toStrictEqual({
            Id: 'prog-1',
            Name: 'Live News'
        });
        expect(richItem.ImageTags).toStrictEqual({ Primary: 'tag-1' });
        expect(richItem.MediaSources?.[0]?.RequiredHttpHeaders).toStrictEqual({
            'X-Token': 'abc'
        });
        expect(
            richItem.MediaSources?.[0]?.MediaStreams?.[0]?.DeliveryMethod
        ).toBe('External');
        expect(
            richItem.MediaSources?.[0]?.MediaStreams?.[0]?.VideoRangeType
        ).toBe('HDR10');
        expect(
            richItem.MediaSources?.[0]?.MediaStreams?.[1]?.DeliveryMethod
        ).toBeNull();
        expect(
            richItem.MediaSources?.[0]?.MediaStreams?.[1]?.VideoRangeType
        ).toBeNull();
        expect(
            richItem.MediaSources?.[0]?.MediaStreams?.[2]?.DeliveryMethod
        ).toBeUndefined();
        expect(richItem.Trickplay?.['src-1']?.['320']?.Bandwidth).toBe(500_000);
        expect(richItem.Trickplay?.['src-1']?.['480']?.Bandwidth).toBeNull();
        expect(richItem.UserData?.Played).toBe(true);

        const nullNested = decodeJellyfinItem({
            Chapters: null,
            CurrentProgram: null,
            ImageTags: null,
            IsFolder: null,
            MediaSources: null,
            Trickplay: null,
            UserData: null
        });

        expect(nullNested).toStrictEqual({
            Chapters: null,
            CurrentProgram: null,
            ImageTags: null,
            IsFolder: null,
            MediaSources: null,
            Trickplay: null,
            UserData: null
        });

        expect(decodeJellyfinItemsResult(null)).toStrictEqual({});
        expect(
            decodeJellyfinItemsResult({
                Items: [{ Id: 'a' }, 'skip'],
                TotalRecordCount: 1
            })
        ).toStrictEqual({ Items: [{ Id: 'a' }], TotalRecordCount: 1 });

        expect(decodeAmbientItems([{ Id: 'a' }, null])).toStrictEqual([
            { Id: 'a' }
        ]);
        expect(decodeAmbientItems({ Items: null })).toStrictEqual([]);

        expect(decodeJellyfinUser(null)).toStrictEqual({});
        expect(decodeJellyfinUser({})).toStrictEqual({});
        expect(
            decodeJellyfinUser({ Configuration: null, Id: 'u-1' })
        ).toStrictEqual({ Configuration: null, Id: 'u-1' });
        expect(
            decodeJellyfinUser({
                Configuration: { EnableNextEpisodeAutoPlay: true },
                Id: 'u-2'
            })
        ).toStrictEqual({
            Configuration: { EnableNextEpisodeAutoPlay: true },
            Id: 'u-2'
        });

        expect(decodePlaybackInfoResponse(null)).toStrictEqual({});
        expect(
            decodePlaybackInfoResponse({
                ErrorCode: null,
                MediaSources: [{ Id: 's-1' }],
                PlaySessionId: 'ps-1'
            })
        ).toStrictEqual({
            ErrorCode: null,
            MediaSources: [{ Id: 's-1' }],
            PlaySessionId: 'ps-1'
        });

        expect(decodeLiveStreamResponse(null)).toStrictEqual({});
        expect(decodeLiveStreamResponse({ MediaSource: null })).toStrictEqual({
            MediaSource: null
        });
        expect(
            decodeLiveStreamResponse({ MediaSource: { Id: 'live-1' } })
        ).toStrictEqual({ MediaSource: { Id: 'live-1' } });
        expect(decodeLiveStreamResponse({ MediaSource: 'bad' })).toStrictEqual(
            {}
        );

        expect(decodeMediaSegmentsResult(null)).toStrictEqual({ Items: [] });
        expect(decodeMediaSegmentsResult({})).toStrictEqual({});
        expect(
            decodeMediaSegmentsResult({
                Items: [
                    null,
                    {
                        EndTicks: 10,
                        Id: 'bad-type',
                        StartTicks: 0,
                        Type: 'Bad'
                    },
                    {
                        EndTicks: 100,
                        Id: 'seg-1',
                        ItemId: 'item-1',
                        StartTicks: 10,
                        Type: 'Intro'
                    },
                    {
                        EndTicks: 200,
                        Id: 'seg-2',
                        StartTicks: 150,
                        Type: 'Outro'
                    }
                ]
            })
        ).toStrictEqual({
            Items: [
                {
                    EndTicks: 100,
                    Id: 'seg-1',
                    ItemId: 'item-1',
                    StartTicks: 10,
                    Type: 'Intro'
                },
                {
                    EndTicks: 200,
                    Id: 'seg-2',
                    StartTicks: 150,
                    Type: 'Outro'
                }
            ]
        });

        expect(decodeLyricResponseDto(null)).toBeNull();
        expect(decodeLyricResponseDto({})).toStrictEqual({});
        expect(
            decodeLyricResponseDto({
                Lyrics: [
                    null,
                    { Start: 100 },
                    { Start: null, Text: 'Line 1' },
                    { Start: 500, Text: 'Line 2' },
                    { Text: 'Line 3' }
                ]
            })
        ).toStrictEqual({
            Lyrics: [
                { Start: null, Text: 'Line 1' },
                { Start: 500, Text: 'Line 2' },
                { Text: 'Line 3' }
            ]
        });

        expect(decodeDisplayPreferencesDto(null)).toBeNull();
        expect(decodeDisplayPreferencesDto({})).toStrictEqual({});
        expect(
            decodeDisplayPreferencesDto({
                Client: 'tinkernorth-cast',
                CustomPrefs: null,
                Id: 'usersettings'
            })
        ).toStrictEqual({
            Client: 'tinkernorth-cast',
            CustomPrefs: null,
            Id: 'usersettings'
        });
        expect(
            decodeDisplayPreferencesDto({
                Client: 'tinkernorth-cast',
                CustomPrefs: { bad: 123, ok: 'yes', unset: null },
                Id: 'usersettings'
            })
        ).toStrictEqual({
            Client: 'tinkernorth-cast',
            CustomPrefs: { ok: 'yes', unset: null },
            Id: 'usersettings'
        });
    });
});
