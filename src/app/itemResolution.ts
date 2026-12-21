import { isAbortError, readNonEmptyString } from '../domain/guards';
import type { JellyfinClient } from '../jellyfin/client';
import type { ItemsQuery, JellyfinItem } from '../jellyfin/types';

export interface ResolvedItemsResult {
    readonly cinemaIntroCount: number;
    readonly items: readonly JellyfinItem[];
}

/**
 * Build an ItemsQuery when the first requested item is a container (Playlist, MusicArtist, MusicGenre, or folder).
 * @param first - First requested Jellyfin item stub.
 * @returns Container ItemsQuery, or null when the item is directly playable.
 */
function buildContainerItemsQuery(first: JellyfinItem): ItemsQuery | null {
    const id = readNonEmptyString(first.Id);
    const name = readNonEmptyString(first.Name);

    if (first.Type === 'Playlist') {
        return id !== undefined ? { parentId: id } : {};
    }

    if (first.Type === 'MusicArtist') {
        return {
            ...(id !== undefined ? { artistIds: [id] } : {}),
            filters: ['IsNotFolder'],
            mediaTypes: ['Audio'],
            recursive: true,
            sortBy: ['SortName']
        };
    }

    if (first.Type === 'MusicGenre') {
        return {
            filters: ['IsNotFolder'],
            ...(name !== undefined ? { genres: [name] } : {}),
            mediaTypes: ['Audio'],
            recursive: true,
            sortBy: ['SortName']
        };
    }

    if (first.IsFolder === true) {
        return {
            filters: ['IsNotFolder'],
            mediaTypes: ['Audio', 'Photo', 'Video'],
            ...(id !== undefined ? { parentId: id } : {}),
            recursive: true,
            sortBy: ['SortName']
        };
    }

    return null;
}

/**
 * Resolve containers, playlists, artists, genres, smart episode continuations, and optional Cinema Intros,
 * returning both the playable item list and how many Cinema Intro pre-roll items were prepended.
 * @param client - Active JellyfinClient.
 * @param items - Sender-requested item stubs.
 * @param smart - When true, expands a single Episode to the rest of its series and optionally prepends Movie intros.
 * @param signal - Optional AbortSignal.
 * @param enableCinemaIntros - When true alongside smart mode, prepends Jellyfin Cinema Intros before a single Movie.
 * @returns Frozen ResolvedItemsResult containing resolved items and cinemaIntroCount.
 */
export async function resolveRequestedItemsWithMeta(
    client: JellyfinClient,
    items: readonly JellyfinItem[],
    smart: boolean,
    signal?: AbortSignal,
    enableCinemaIntros = false
): Promise<ResolvedItemsResult> {
    const [first] = items;

    if (first === undefined) {
        return Object.freeze({ cinemaIntroCount: 0, items: [] });
    }

    const containerQuery = buildContainerItemsQuery(first);

    if (containerQuery !== null) {
        const res = await client.getItems(containerQuery, signal);

        return Object.freeze({ cinemaIntroCount: 0, items: res.Items ?? [] });
    }

    if (smart && first.Type === 'Episode' && items.length === 1) {
        const expanded = await expandSmartEpisodeQueue(
            client,
            first,
            items,
            signal
        );

        return Object.freeze({ cinemaIntroCount: 0, items: expanded });
    }

    if (smart && enableCinemaIntros) {
        const withIntros = await resolveWithCinemaIntros(client, items, signal);

        return Object.freeze({
            cinemaIntroCount: withIntros.length - items.length,
            items: withIntros
        });
    }

    return Object.freeze({ cinemaIntroCount: 0, items });
}

/**
 * Resolve containers, playlists, artists, genres, smart episode continuations, and optional Cinema Intros.
 * @param client - Active JellyfinClient.
 * @param items - Sender-requested item stubs.
 * @param smart - When true, expands a single Episode to the rest of its series and optionally prepends Movie intros.
 * @param signal - Optional AbortSignal.
 * @param enableCinemaIntros - When true alongside smart mode, prepends Jellyfin Cinema Intros before a single Movie.
 * @returns Playable item list.
 */
export async function resolveRequestedItems(
    client: JellyfinClient,
    items: readonly JellyfinItem[],
    smart: boolean,
    signal?: AbortSignal,
    enableCinemaIntros = false
): Promise<readonly JellyfinItem[]> {
    const resolved = await resolveRequestedItemsWithMeta(
        client,
        items,
        smart,
        signal,
        enableCinemaIntros
    );

    return resolved.items;
}

/**
 * Prepend optional Jellyfin Cinema Mode intro items before a single Movie item,
 * propagating abort cancellations while falling back gracefully on empty responses or transient errors.
 * @param client - Active JellyfinClient.
 * @param items - Playable item list.
 * @param signal - Optional AbortSignal.
 * @returns Item list with any resolved Cinema Intros prepended before the Movie.
 */
export async function resolveWithCinemaIntros(
    client: JellyfinClient,
    items: readonly JellyfinItem[],
    signal?: AbortSignal
): Promise<readonly JellyfinItem[]> {
    const [first] = items;
    const movieId = readNonEmptyString(first?.Id);

    if (
        items.length !== 1 ||
        first?.Type !== 'Movie' ||
        movieId === undefined
    ) {
        return items;
    }

    try {
        const result = await client.getIntros(movieId, undefined, signal);
        const intros = result.Items ?? [];

        return intros.length > 0 ? [...intros, ...items] : items;
    } catch (error) {
        if (isAbortError(error) || signal?.aborted === true) {
            throw error;
        }

        return items;
    }
}

/**
 * Expand a single requested episode to the remaining episodes of its series when autoplay is on.
 * Guards against missing episode IDs so Jellyfin is never queried without an Ids filter.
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
    const episodeId = readNonEmptyString(first.Id);

    if (episodeId === undefined) {
        return originalItems;
    }

    const user = await client.getCurrentUser(signal);

    if (user.Configuration?.EnableNextEpisodeAutoPlay !== true) {
        return originalItems;
    }

    const fetched = await client.getItems({ ids: [episodeId] }, signal);
    const episode = fetched.Items?.[0];
    const seriesId = readNonEmptyString(episode?.SeriesId);

    if (episode === undefined || seriesId === undefined) {
        return fetched.Items ?? originalItems;
    }

    const episodesResult = await client.getEpisodes(seriesId, signal);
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
    const id = readNonEmptyString(item.Id);
    const name = readNonEmptyString(item.Name);
    const baseQuery: ItemsQuery = {
        filters: ['IsNotFolder'],
        limit: 50,
        recursive: true,
        sortBy: ['Random']
    };
    let query: ItemsQuery;

    if (item.Type === 'MusicArtist') {
        query = {
            ...baseQuery,
            ...(id !== undefined ? { artistIds: [id] } : {}),
            mediaTypes: ['Audio']
        };
    } else if (item.Type === 'MusicGenre') {
        query = {
            ...baseQuery,
            ...(name !== undefined ? { genres: [name] } : {}),
            mediaTypes: ['Audio']
        };
    } else {
        query = {
            ...baseQuery,
            ...(id !== undefined ? { parentId: id } : {})
        };
    }

    const result = await client.getItems(query, signal);

    return result.Items ?? [];
}
