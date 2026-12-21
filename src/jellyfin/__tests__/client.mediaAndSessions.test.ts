import { afterEach, describe, expect, test, vi } from 'vitest';
import {
    createJellyfinClient,
    JellyfinHttpError,
    OPTIONAL_REQUEST_TIMEOUT_MS
} from '../client';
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
import type {
    DisplayPreferencesDto,
    JellyfinPlaystateCommand,
    JellyfinSessionSummary,
    LyricResponseDto,
    MediaSegmentsResult
} from '../types';
import {
    assertLinkedAbortSignal,
    assertTimeoutError,
    AUTH,
    captureRejection,
    getRequestHeader,
    jsonResponse,
    resetJellyfinTestMocks
} from './clientTestHelpers';

afterEach(() => {
    resetJellyfinTestMocks();
});

describe('createJellyfinClient — media, enrichment, sessions, and decoders', () => {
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

    test('fetches cinema intros directly from Items/{id}/Intros with 404/405 empty fallback, error propagation, and optional timeout', async () => {
        const introItems = { Items: [{ Id: 'intro-1', Name: 'Pre-roll' }] };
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
                    new Response('Server Error', {
                        status: 500,
                        statusText: 'Internal Server Error'
                    })
                );
            });
        const client = createJellyfinClient(AUTH, mockFetch);
        const controller = new AbortController();

        const primary = await client.getIntros(
            'movie/1',
            undefined,
            controller.signal
        );

        expect(primary).toStrictEqual(introItems);
        expect(calls[0]?.url).toBe(
            'https://jellyfin.example/Items/movie%2F1/Intros'
        );
        expect(calls[0]?.init?.method).toBe('GET');

        const missing404 = await client.getIntros('movie-404');

        expect(missing404).toStrictEqual({ Items: [] });
        expect(Object.isFrozen(missing404)).toBe(true);
        expect(Object.isFrozen(missing404.Items)).toBe(true);

        const missing405 = await client.getIntros('movie-405', null);

        expect(missing405).toStrictEqual({ Items: [] });
        expect(calls).toHaveLength(3);

        await expect(client.getIntros('movie-500', 'user-1')).rejects.toThrow(
            JellyfinHttpError
        );
        expect(calls).toHaveLength(4);

        await assertLinkedAbortSignal((linkedClient, signal) =>
            linkedClient.getIntros('movie-abort', undefined, signal)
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
            timeoutClient.getIntros('movie-slow')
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
