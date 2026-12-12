import { describe, expect, test, vi } from 'vitest';
import { createJellyfinClient } from '../../jellyfin/client';
import { resolveRequestedItems, resolveShuffleItems } from '../itemResolution';

const AUTH = Object.freeze({
    accessToken: 'tok-1',
    clientVersion: '3.1.0',
    deviceId: 'dev-1',
    deviceName: 'Cast',
    serverAddress: 'https://jf.local'
});

/**
 * Create a JSON Fetch Response.
 * @param body - Serializable payload.
 * @returns Fetch Response.
 */
function jsonOk(body: unknown): Response {
    return new Response(JSON.stringify(body), {
        headers: { 'Content-Type': 'application/json' },
        status: 200
    });
}

describe('itemResolution', () => {
    test('returns empty array for empty input and passes through direct Movie and Audio items', async () => {
        const fetchFn = vi.fn(() => Promise.resolve(jsonOk({ Items: [] })));
        const client = createJellyfinClient(AUTH, fetchFn);
        const movie = { Id: 'm-1', Type: 'Movie' };
        const audio = { Id: 'a-1', Type: 'Audio' };

        expect(await resolveRequestedItems(client, [], true)).toStrictEqual([]);
        expect(
            await resolveRequestedItems(client, [movie], true)
        ).toStrictEqual([movie]);
        expect(
            await resolveRequestedItems(client, [audio], true)
        ).toStrictEqual([audio]);
        expect(fetchFn).not.toHaveBeenCalled();
    });

    test('resolves Playlist, MusicArtist, MusicGenre, and folder containers including missing Ids/Names and empty responses', async () => {
        const urls: string[] = [];
        let returnMissingItems = false;

        const client = createJellyfinClient(AUTH, (url) => {
            urls.push(url);

            if (returnMissingItems) {
                return Promise.resolve(jsonOk({}));
            }

            return Promise.resolve(jsonOk({ Items: [{ Id: 'resolved-1' }] }));
        });

        expect(
            await resolveRequestedItems(
                client,
                [{ Id: 'pl-1', Type: 'Playlist' }],
                true
            )
        ).toStrictEqual([{ Id: 'resolved-1' }]);
        expect(
            await resolveRequestedItems(
                client,
                [{ Id: 'art-1', Type: 'MusicArtist' }],
                true
            )
        ).toStrictEqual([{ Id: 'resolved-1' }]);
        expect(
            await resolveRequestedItems(client, [{ Type: 'MusicArtist' }], true)
        ).toStrictEqual([{ Id: 'resolved-1' }]);
        expect(
            await resolveRequestedItems(
                client,
                [{ Id: 'gen-1', Name: 'Jazz', Type: 'MusicGenre' }],
                true
            )
        ).toStrictEqual([{ Id: 'resolved-1' }]);
        expect(
            await resolveRequestedItems(client, [{ Type: 'MusicGenre' }], true)
        ).toStrictEqual([{ Id: 'resolved-1' }]);

        for (const folderType of [
            'Folder',
            'MusicAlbum',
            'Series',
            'Season',
            'BoxSet'
        ]) {
            expect(
                await resolveRequestedItems(
                    client,
                    [
                        {
                            Id: `id-${folderType}`,
                            IsFolder: true,
                            Type: folderType
                        }
                    ],
                    true
                )
            ).toStrictEqual([{ Id: 'resolved-1' }]);
        }

        expect(urls[0]).toContain('ParentId=pl-1');
        expect(urls[1]).toContain('ArtistIds=art-1');
        expect(urls[2]).not.toContain('ArtistIds=');
        expect(urls[3]).toContain('Genres=Jazz');
        expect(urls[4]).not.toContain('Genres=');
        expect(urls[5]).toContain('ParentId=id-Folder');
        expect(urls[6]).toContain('ParentId=id-MusicAlbum');
        expect(urls[7]).toContain('ParentId=id-Series');
        expect(urls[8]).toContain('ParentId=id-Season');
        expect(urls[9]).toContain('ParentId=id-BoxSet');

        returnMissingItems = true;
        expect(
            await resolveRequestedItems(
                client,
                [{ Id: 'pl-empty', Type: 'Playlist' }],
                true
            )
        ).toStrictEqual([]);
        expect(
            await resolveRequestedItems(
                client,
                [{ Id: 'art-empty', Type: 'MusicArtist' }],
                true
            )
        ).toStrictEqual([]);
        expect(
            await resolveRequestedItems(
                client,
                [{ Name: 'Pop', Type: 'MusicGenre' }],
                true
            )
        ).toStrictEqual([]);
        expect(
            await resolveRequestedItems(
                client,
                [{ Id: 'fold-empty', IsFolder: true, Type: 'Folder' }],
                true
            )
        ).toStrictEqual([]);
    });

    test('handles smart Episode expansion across autoplay off, playNow false, multi-episode, missing SeriesId, missing Items, and unmatched startIndex', async () => {
        const urls: string[] = [];
        let autoplay: boolean | null = false;
        let fetchedEpisodeResponse: Record<string, unknown> = {
            Items: [{ Id: 'ep-2', SeriesId: 'series-1', Type: 'Episode' }]
        };
        let seriesEpisodesResponse: Record<string, unknown> = {
            Items: [
                { Id: 'ep-1', Type: 'Episode' },
                { Id: 'ep-2', Type: 'Episode' },
                { Id: 'ep-3', Type: 'Episode' }
            ]
        };

        const client = createJellyfinClient(AUTH, (url) => {
            urls.push(url);

            if (url.includes('/Users/Me')) {
                return Promise.resolve(
                    jsonOk(
                        autoplay === null
                            ? {}
                            : {
                                  Configuration: {
                                      EnableNextEpisodeAutoPlay: autoplay
                                  }
                              }
                    )
                );
            }

            if (url.includes('/Shows/series-1/Episodes')) {
                return Promise.resolve(jsonOk(seriesEpisodesResponse));
            }

            return Promise.resolve(jsonOk(fetchedEpisodeResponse));
        });

        const ep2 = { Id: 'ep-2', Type: 'Episode' };
        const ep3 = { Id: 'ep-3', Type: 'Episode' };

        expect(await resolveRequestedItems(client, [ep2], false)).toStrictEqual(
            [ep2]
        );
        expect(
            await resolveRequestedItems(client, [ep2, ep3], true)
        ).toStrictEqual([ep2, ep3]);
        expect(urls).toHaveLength(0);

        autoplay = false;
        expect(await resolveRequestedItems(client, [ep2], true)).toStrictEqual([
            ep2
        ]);

        autoplay = null;
        expect(await resolveRequestedItems(client, [ep2], true)).toStrictEqual([
            ep2
        ]);

        autoplay = true;
        fetchedEpisodeResponse = { Items: [{ Id: 'ep-2', Type: 'Episode' }] };
        expect(await resolveRequestedItems(client, [ep2], true)).toStrictEqual([
            { Id: 'ep-2', Type: 'Episode' }
        ]);

        fetchedEpisodeResponse = {};
        expect(await resolveRequestedItems(client, [ep2], true)).toStrictEqual([
            ep2
        ]);

        fetchedEpisodeResponse = {
            Items: [{ Id: 'ep-no-id', Type: 'Episode' }]
        };
        expect(
            await resolveRequestedItems(client, [{ Type: 'Episode' }], true)
        ).toStrictEqual([{ Id: 'ep-no-id', Type: 'Episode' }]);
        expect(urls.at(-1)).not.toContain('Ids=');

        fetchedEpisodeResponse = {
            Items: [{ Id: 'ep-2', SeriesId: 'series-1', Type: 'Episode' }]
        };
        expect(
            (await resolveRequestedItems(client, [ep2], true)).map((i) => i.Id)
        ).toStrictEqual(['ep-2', 'ep-3']);

        seriesEpisodesResponse = {
            Items: [
                { Id: 'ep-10', Type: 'Episode' },
                { Id: 'ep-11', Type: 'Episode' }
            ]
        };
        expect(
            (await resolveRequestedItems(client, [ep2], true)).map((i) => i.Id)
        ).toStrictEqual(['ep-10', 'ep-11']);

        seriesEpisodesResponse = {};
        expect(await resolveRequestedItems(client, [ep2], true)).toStrictEqual(
            []
        );
    });

    test('resolves shuffled queues for MusicArtist, MusicGenre, and other containers including missing Ids/Names and empty results', async () => {
        const urls: string[] = [];
        let emptyResponse = false;

        const fetchFn = vi.fn((url: string) => {
            urls.push(url);

            return Promise.resolve(
                jsonOk(emptyResponse ? {} : { Items: [{ Id: 's-1' }] })
            );
        });
        const client = createJellyfinClient(AUTH, fetchFn);

        expect(
            await resolveShuffleItems(client, {
                Id: 'art-1',
                Type: 'MusicArtist'
            })
        ).toStrictEqual([{ Id: 's-1' }]);
        expect(
            await resolveShuffleItems(client, { Type: 'MusicArtist' })
        ).toStrictEqual([{ Id: 's-1' }]);
        expect(
            await resolveShuffleItems(client, {
                Id: 'gen-1',
                Name: 'Rock',
                Type: 'MusicGenre'
            })
        ).toStrictEqual([{ Id: 's-1' }]);
        expect(
            await resolveShuffleItems(client, {
                Id: 'gen-2',
                Type: 'MusicGenre'
            })
        ).toStrictEqual([{ Id: 's-1' }]);
        expect(
            await resolveShuffleItems(client, { Id: 'box-1', Type: 'BoxSet' })
        ).toStrictEqual([{ Id: 's-1' }]);
        expect(
            await resolveShuffleItems(client, {
                Id: 'alb-1',
                Type: 'MusicAlbum'
            })
        ).toStrictEqual([{ Id: 's-1' }]);
        expect(
            await resolveShuffleItems(client, { Id: 'ser-1', Type: 'Series' })
        ).toStrictEqual([{ Id: 's-1' }]);
        expect(
            await resolveShuffleItems(client, { Id: 'pl-1', Type: 'Playlist' })
        ).toStrictEqual([{ Id: 's-1' }]);

        expect(urls[0]).toContain('ArtistIds=art-1');
        expect(urls[0]).toContain('MediaTypes=Audio');
        expect(urls[1]).not.toContain('ArtistIds=');
        expect(urls[1]).toContain('MediaTypes=Audio');
        expect(urls[2]).toContain('Genres=Rock');
        expect(urls[2]).toContain('MediaTypes=Audio');
        expect(urls[3]).not.toContain('Genres=');
        expect(urls[3]).toContain('MediaTypes=Audio');
        expect(urls[4]).toContain('ParentId=box-1');
        expect(urls[5]).toContain('ParentId=alb-1');
        expect(urls[6]).toContain('ParentId=ser-1');
        expect(urls[7]).toContain('ParentId=pl-1');

        emptyResponse = true;
        expect(
            await resolveShuffleItems(client, { Id: 'box-2', Type: 'BoxSet' })
        ).toStrictEqual([]);
    });
});
