import type { JellyfinClient } from '../jellyfin/client';
import type { ItemsQuery, JellyfinItem } from '../jellyfin/types';

/**
 * Resolve containers, playlists, artists, genres, and smart episode continuations.
 * @param client - Active JellyfinClient.
 * @param items - Sender-requested item stubs.
 * @param smart - When true, expands a single Episode to the rest of its series if enabled.
 * @param signal - Optional AbortSignal.
 * @returns Playable item list.
 */
export async function resolveRequestedItems(
    client: JellyfinClient,
    items: readonly JellyfinItem[],
    smart: boolean,
    signal?: AbortSignal
): Promise<readonly JellyfinItem[]> {
    if (items.length === 0) {
        return [];
    }

    const first = items[0];

    if (first.Type === 'Playlist') {
        const res = await client.getItems({ parentId: first.Id }, signal);

        return res.Items ?? [];
    }

    if (first.Type === 'MusicArtist') {
        const res = await client.getItems(
            {
                artistIds: first.Id ? [first.Id] : undefined,
                filters: ['IsNotFolder'],
                mediaTypes: ['Audio'],
                recursive: true,
                sortBy: ['SortName']
            },
            signal
        );

        return res.Items ?? [];
    }

    if (first.Type === 'MusicGenre') {
        const res = await client.getItems(
            {
                filters: ['IsNotFolder'],
                genres: first.Name ? [first.Name] : undefined,
                mediaTypes: ['Audio'],
                recursive: true,
                sortBy: ['SortName']
            },
            signal
        );

        return res.Items ?? [];
    }

    if (first.IsFolder) {
        const res = await client.getItems(
            {
                filters: ['IsNotFolder'],
                mediaTypes: ['Audio', 'Video'],
                parentId: first.Id,
                recursive: true,
                sortBy: ['SortName']
            },
            signal
        );

        return res.Items ?? [];
    }

    if (smart && first.Type === 'Episode' && items.length === 1) {
        return expandSmartEpisodeQueue(client, first, items, signal);
    }

    return items;
}

/**
 * Expand a single requested episode to the remaining episodes of its series when autoplay is on.
 * @param client - Active JellyfinClient.
 * @param first - Requested episode stub.
 * @param originalItems - Fallback original item list.
 * @param signal - Optional AbortSignal.
 * @returns Expanded episode list or originalItems.
 */
async function expandSmartEpisodeQueue(
    client: JellyfinClient,
    first: JellyfinItem,
    originalItems: readonly JellyfinItem[],
    signal?: AbortSignal
): Promise<readonly JellyfinItem[]> {
    const user = await client.getCurrentUser(signal);

    if (!user.Configuration?.EnableNextEpisodeAutoPlay) {
        return originalItems;
    }

    const fetched = await client.getItems(
        { ids: first.Id ? [first.Id] : undefined },
        signal
    );
    const episode = fetched.Items?.[0];

    if (!episode?.SeriesId) {
        return fetched.Items ?? originalItems;
    }

    const episodesResult = await client.getEpisodes(episode.SeriesId, signal);
    const allEpisodes = episodesResult.Items ?? [];
    const startIndex = allEpisodes.findIndex(
        (entry) => entry.Id === episode.Id
    );

    return startIndex >= 0 ? allEpisodes.slice(startIndex) : allEpisodes;
}

/**
 * Query Jellyfin for a shuffled list of playable items scoped by artist, genre, or parent.
 * @param client - Active JellyfinClient.
 * @param item - Seed item for shuffle.
 * @param signal - Optional AbortSignal.
 * @returns Shuffled playable items.
 */
export async function resolveShuffleItems(
    client: JellyfinClient,
    item: JellyfinItem,
    signal?: AbortSignal
): Promise<readonly JellyfinItem[]> {
    let query: ItemsQuery = {
        filters: ['IsNotFolder'],
        limit: 50,
        recursive: true,
        sortBy: ['Random']
    };

    if (item.Type === 'MusicArtist') {
        query = {
            ...query,
            artistIds: item.Id ? [item.Id] : undefined,
            mediaTypes: ['Audio']
        };
    } else if (item.Type === 'MusicGenre') {
        query = {
            ...query,
            genres: item.Name ? [item.Name] : undefined,
            mediaTypes: ['Audio']
        };
    } else {
        query = {
            ...query,
            parentId: item.Id
        };
    }

    const result = await client.getItems(query, signal);

    return result.Items ?? [];
}
