import { describe, expect, test, vi } from 'vitest';
import { createJellyfinClient } from '../../jellyfin/client';
import { resolveRequestedItems, resolveShuffleItems } from '../itemResolution';

const AUTH = Object.freeze({
    accessToken: 'tok-1',
    clientVersion: '3.0.0',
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
    test('resolves empty, Playlist, MusicArtist, MusicGenre, Folder, direct Movie, and smart Episode queues', async () => {
        const urls: string[] = [];
        let autoplay = false;
        let hasSeriesId = true;

        const client = createJellyfinClient(AUTH, (url) => {
            urls.push(url);

            if (url.includes('/Users/Me')) {
                return Promise.resolve(
                    jsonOk({
                        Configuration: { EnableNextEpisodeAutoPlay: autoplay }
                    })
                );
            }

            if (url.includes('/Shows/series-1/Episodes')) {
                return Promise.resolve(
                    jsonOk({
                        Items: [
                            { Id: 'ep-1', Type: 'Episode' },
                            { Id: 'ep-2', Type: 'Episode' },
                            { Id: 'ep-3', Type: 'Episode' }
                        ]
                    })
                );
            }

            if (url.includes('Ids=ep-2')) {
                return Promise.resolve(
                    jsonOk({
                        Items: [
                            {
                                Id: 'ep-2',
                                ...(hasSeriesId
                                    ? { SeriesId: 'series-1' }
                                    : {}),
                                Type: 'Episode'
                            }
                        ]
                    })
                );
            }

            return Promise.resolve(jsonOk({ Items: [{ Id: 'resolved-1' }] }));
        });

        expect(await resolveRequestedItems(client, [], true)).toStrictEqual([]);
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
            await resolveRequestedItems(
                client,
                [{ Id: 'gen-1', Name: 'Jazz', Type: 'MusicGenre' }],
                true
            )
        ).toStrictEqual([{ Id: 'resolved-1' }]);
        expect(
            await resolveRequestedItems(
                client,
                [{ Id: 'fold-1', IsFolder: true, Type: 'Folder' }],
                true
            )
        ).toStrictEqual([{ Id: 'resolved-1' }]);

        const movie = { Id: 'm-1', Type: 'Movie' };

        expect(
            await resolveRequestedItems(client, [movie], true)
        ).toStrictEqual([movie]);

        const ep2 = { Id: 'ep-2', Type: 'Episode' };

        autoplay = false;
        expect(await resolveRequestedItems(client, [ep2], true)).toStrictEqual([
            ep2
        ]);

        autoplay = true;
        hasSeriesId = false;
        expect(await resolveRequestedItems(client, [ep2], true)).toStrictEqual([
            { Id: 'ep-2', Type: 'Episode' }
        ]);

        hasSeriesId = true;
        expect(
            (await resolveRequestedItems(client, [ep2], true)).map((i) => i.Id)
        ).toStrictEqual(['ep-2', 'ep-3']);

        expect(urls.some((u) => u.includes('ParentId=pl-1'))).toBe(true);
        expect(urls.some((u) => u.includes('ArtistIds=art-1'))).toBe(true);
        expect(urls.some((u) => u.includes('Genres=Jazz'))).toBe(true);
        expect(urls.some((u) => u.includes('ParentId=fold-1'))).toBe(true);
    });

    test('resolves shuffled queues for MusicArtist, MusicGenre, and BoxSet folders', async () => {
        const urls: string[] = [];
        const fetchFn = vi.fn((url: string) => {
            urls.push(url);

            return Promise.resolve(jsonOk({ Items: [{ Id: 's-1' }] }));
        });
        const client = createJellyfinClient(AUTH, fetchFn);

        await resolveShuffleItems(client, { Id: 'art-1', Type: 'MusicArtist' });
        await resolveShuffleItems(client, {
            Id: 'gen-1',
            Name: 'Rock',
            Type: 'MusicGenre'
        });
        await resolveShuffleItems(client, { Id: 'box-1', Type: 'BoxSet' });

        expect(urls[0]).toContain('ArtistIds=art-1');
        expect(urls[1]).toContain('Genres=Rock');
        expect(urls[2]).toContain('ParentId=box-1');
    });
});
