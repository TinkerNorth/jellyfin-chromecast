import { describe, expect, test, vi } from 'vitest';
import {
    buildAuthorizationHeader,
    buildImageUrl,
    buildItemsQueryParams,
    buildServerUrl,
    createJellyfinClient,
    encodeDeviceId,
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

describe('Jellyfin auth, URL, and query helpers', () => {
    test('encodes UTF-8 device names and falls back cleanly on null or blank receiverName', () => {
        const named = resolveDeviceIdentity('  Salón TV 🎬  ', 'sender-1');

        expect(named.deviceName).toBe('Salón TV 🎬');
        expect(named.deviceId).toBe(encodeDeviceId('Salón TV 🎬'));

        const nullFallback = resolveDeviceIdentity(null, 'sender-2');

        expect(nullFallback).toStrictEqual({
            deviceId: 'sender-2',
            deviceName: 'Google Cast'
        });

        const blankFallback = resolveDeviceIdentity('   ', 'sender-3');

        expect(blankFallback).toStrictEqual({
            deviceId: 'sender-3',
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
        expect(
            buildImageUrl('https://jf.local', 'id-1', 'Primary', 'tag-9')
        ).toBe('https://jf.local/Items/id-1/Images/Primary/0?tag=tag-9');
        expect(
            buildImageUrl('https://jf.local', 'id-1', 'Backdrop', 'tag-9', 2)
        ).toBe('https://jf.local/Items/id-1/Images/Backdrop/2?tag=tag-9');
    });

    test('serializes all ItemsQuery parameters cleanly', () => {
        const params = buildItemsQueryParams({
            artistIds: ['a1', 'a2'],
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

        expect(params.get('ArtistIds')).toBe('a1,a2');
        expect(params.get('ExcludeLocationTypes')).toBe('Virtual');
        expect(params.get('Fields')).toBe('MediaSources,Chapters');
        expect(params.get('Filters')).toBe('IsNotFolder');
        expect(params.get('Genres')).toBe('Jazz');
        expect(params.get('Ids')).toBe('i1');
        expect(params.get('ImageTypes')).toBe('Backdrop');
        expect(params.get('IncludeItemTypes')).toBe('Movie,Series');
        expect(params.get('Limit')).toBe('50');
        expect(params.get('MaxOfficialRating')).toBe('PG-13');
        expect(params.get('MediaTypes')).toBe('Audio,Video');
        expect(params.get('ParentId')).toBe('p1');
        expect(params.get('Recursive')).toBe('true');
        expect(params.get('SortBy')).toBe('Random');
    });
});

describe('createJellyfinClient', () => {
    test('calls all Jellyfin endpoints with MediaBrowser Authorization header and AbortSignal', async () => {
        const calls: { init?: RequestInit; url: string }[] = [];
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
        await client.pingPlaybackSession('ps-1', controller.signal);
        await client.stopActiveEncodings('ps-1', controller.signal);
        await client.stopActiveEncodings('');

        expect(calls).toHaveLength(13);
        expect(calls[0].url).toBe('https://jellyfin.example/Users/Me');
        expect(calls[4].url).toContain(
            '/Items/alb-1/InstantMix?Fields=MediaSources%2CChapters&Limit=50'
        );
        expect(calls[12].url).toBe(
            'https://jellyfin.example/Videos/ActiveEncodings?deviceId=TGl2aW5nIFJvb20%3D&playSessionId=ps-1'
        );
        expect(calls[12].init?.method).toBe('DELETE');

        for (const call of calls) {
            expect(call.init?.signal).toBe(controller.signal);
            expect(
                (call.init?.headers as Record<string, string>).Authorization
            ).toContain('MediaBrowser ');
        }
    });

    test('validates InstantMix item ID and supported music types', async () => {
        const client = createJellyfinClient(AUTH, vi.fn());

        await expect(client.getInstantMix({ Type: 'Audio' })).rejects.toThrow(
            'Item ID not provided'
        );
        await expect(
            client.getInstantMix({ Id: 'm-1', Type: 'Movie' })
        ).rejects.toThrow('InstantMix: Unknown item type: Movie');
    });

    test('throws JellyfinHttpError on non-2xx responses', async () => {
        const mockFetch = vi.fn(() =>
            Promise.resolve(
                new Response('Unauthorized', {
                    status: 401,
                    statusText: 'Unauthorized'
                })
            )
        );
        const client = createJellyfinClient(AUTH, mockFetch);

        await expect(client.getItem('m-1')).rejects.toBeInstanceOf(
            JellyfinHttpError
        );
        await expect(client.getItem('m-1')).rejects.toThrow('401 Unauthorized');
    });

    test('adaptively measures bitrate and respects abort signals', async () => {
        let clock = 1000;
        const sizes: number[] = [];
        const mockFetch = vi.fn((url: string) => {
            const parsed = new URL(url);
            const size = Number(parsed.searchParams.get('size'));

            sizes.push(size);
            clock += size >= 1_000_000 ? 2500 : 100;

            return Promise.resolve(new Response(new ArrayBuffer(size)));
        });

        const client = createJellyfinClient(AUTH, mockFetch, () => clock);
        const bitrate = await client.detectBitrate();

        expect(sizes).toStrictEqual([500_000, 1_000_000]);
        expect(bitrate).toBe(Math.round((1_000_000 / 2.5) * 8 * 0.8));

        const aborted = new AbortController();

        aborted.abort();

        const abortFetch = vi.fn((_url: string, init?: RequestInit) => {
            expect(init?.signal?.aborted).toBe(true);

            return Promise.reject(new DOMException('Aborted', 'AbortError'));
        });
        const abortClient = createJellyfinClient(AUTH, abortFetch);

        await expect(abortClient.detectBitrate(aborted.signal)).rejects.toThrow(
            'Aborted'
        );
    });
});
