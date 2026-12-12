import type {
    BaseItemDto,
    BaseItemDtoQueryResult,
    InstantMixApiGetInstantMixFromAlbumRequest,
    InstantMixApiGetInstantMixFromArtistsRequest,
    InstantMixApiGetInstantMixFromPlaylistRequest,
    InstantMixApiGetInstantMixFromSongRequest,
    ItemFields,
    ItemsApiGetItemsRequest,
    MediaSourceInfo,
    MediaStream,
    PlaybackProgressInfo,
    TvShowsApiGetEpisodesRequest,
    UserDto
} from '@jellyfin/sdk/lib/generated-client';
import {
    getInstantMixApi,
    getItemsApi,
    getTvShowsApi,
    getUserApi
} from '@jellyfin/sdk/lib/utils/api';
import {
    buildMediaMetadata,
    type CastMediaMetadata
} from './playback/mediaMetadata';
import {
    buildReportingParams,
    buildSenderReportingData,
    type SenderReportingPayload
} from './playback/mediaSourceSelection';
import {
    computePositionTicks,
    TICKS_PER_SECOND,
    type PlaybackSession
} from './playback/playbackSession';
import { buildStreamInfo, isHlsMediaSource } from './playback/streamBuilder';
import { JellyfinApi } from './components/jellyfinApi';
import { PlaybackManager } from './components/playbackManager';
import type { BusMessage, StreamInfo } from './types/global';

type InstantMixApiRequest =
    | InstantMixApiGetInstantMixFromAlbumRequest
    | InstantMixApiGetInstantMixFromArtistsRequest
    | InstantMixApiGetInstantMixFromSongRequest
    | InstantMixApiGetInstantMixFromPlaylistRequest;

export const TicksPerSecond = TICKS_PER_SECOND;

const requiredItemFields: ItemFields[] = ['MediaSources', 'Chapters'];

/**
 * Get current playback position in ticks, adjusted for server seeking.
 * @param state - Playback session state.
 * @returns Integer position in ticks.
 */
export function getCurrentPositionTicks(state: PlaybackSession): number {
    return computePositionTicks(
        state,
        window.playerManager.getCurrentTimeSec()
    );
}

/**
 * Get parameters used for playback reporting.
 * @param state - Playback session state.
 * @returns Progress information for Jellyfin reporting APIs.
 */
export function getReportingParams(
    state: PlaybackSession
): PlaybackProgressInfo {
    return buildReportingParams(
        state,
        window.playerManager.getCurrentTimeSec(),
        window.playerManager.getPlayerState() ===
            cast.framework.messages.PlayerState.PAUSED,
        window.volume,
        window.repeatMode
    );
}

/**
 * Build playback status payload broadcast over the Cast custom message bus.
 * @param playbackState - Active playback session.
 * @param reportingData - PlaybackProgressInfo for the active session.
 * @returns Immutable sender reporting payload.
 */
export function getSenderReportingData(
    playbackState: PlaybackSession,
    reportingData: PlaybackProgressInfo
): SenderReportingPayload {
    const nextMediaType = playbackState.playNextItemBool
        ? PlaybackManager.getNextPlaybackItemInfo()?.item.MediaType
        : undefined;

    return buildSenderReportingData(
        playbackState,
        reportingData,
        nextMediaType
    );
}

/**
 * Create CAF-native metadata for a given Jellyfin item.
 * @param item - Jellyfin item to describe.
 * @returns CAF MediaMetadata instance.
 */
export function getMetadata(item: BaseItemDto): CastMediaMetadata {
    return buildMediaMetadata(item, (path) => JellyfinApi.createUrl(path));
}

/**
 * Check if a media source uses HLS transcoding delivery.
 * @param mediaSource - Jellyfin media source.
 * @returns True when TranscodingSubProtocol is hls.
 */
export function isHlsStream(mediaSource: MediaSourceInfo): boolean {
    return isHlsMediaSource(mediaSource);
}

/**
 * Build StreamInfo for a Jellyfin item and media source.
 * @param item - Item to play.
 * @param mediaSource - MediaSourceInfo for the item.
 * @param startPosition - Requested start position in ticks, or null.
 * @returns Immutable StreamInfo.
 */
export function createStreamInfo(
    item: BaseItemDto,
    mediaSource: MediaSourceInfo,
    startPosition: number | null
): StreamInfo {
    return buildStreamInfo(
        item,
        mediaSource,
        startPosition,
        (path) => JellyfinApi.createUrl(path),
        JellyfinApi.accessToken
    );
}

/**
 * Find a media stream matching type and index.
 * @param streams - Array of streams to search.
 * @param type - MediaStream type (e.g. Subtitle, Audio).
 * @param index - Stream index.
 * @returns Matching MediaStream or undefined.
 */
export function getStreamByIndex(
    streams: MediaStream[],
    type: string,
    index: number
): MediaStream | undefined {
    return streams.find((s) => s.Type === type && s.Index === index);
}

/**
 * Fetch a random selection of playable items scoped by artist, genre, or parent folder.
 * @param item - Parent item for the shuffle query.
 * @returns Playable items for the queue.
 */
export function getShuffleItems(
    item: BaseItemDto
): Promise<BaseItemDtoQueryResult> {
    let query: ItemsApiGetItemsRequest = {
        fields: requiredItemFields,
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

    return getItemsForPlayback(query);
}

/**
 * Fetch an Instant Mix queue for a music artist, genre, album, track, or playlist.
 * @param item - Seed item for the Instant Mix.
 * @returns Playable items for the queue.
 */
export async function getInstantMixItems(
    item: BaseItemDto
): Promise<BaseItemDtoQueryResult> {
    if (item.Id === undefined) {
        throw new Error('Item ID not provided');
    }

    const query: InstantMixApiRequest = {
        fields: ['MediaSources', 'Chapters'],
        itemId: item.Id,
        limit: 50
    };
    const instantMixApi = getInstantMixApi(JellyfinApi.jellyfinApi);

    if (item.Type === 'MusicArtist') {
        return (await instantMixApi.getInstantMixFromArtists(query)).data;
    }

    if (item.Type === 'MusicGenre') {
        return (
            await instantMixApi.getInstantMixFromMusicGenreById({
                ...query,
                id: item.Id
            })
        ).data;
    }

    if (item.Type === 'MusicAlbum') {
        return (await instantMixApi.getInstantMixFromAlbum(query)).data;
    }

    if (item.Type === 'Audio') {
        return (await instantMixApi.getInstantMixFromSong(query)).data;
    }

    if (item.Type === 'Playlist') {
        return (await instantMixApi.getInstantMixFromPlaylist(query)).data;
    }

    throw new Error(`InstantMix: Unknown item type: ${item.Type}`);
}

/**
 * Query Jellyfin for playable items matching the given request parameters.
 * @param query - Jellyfin items query.
 * @returns Playable items query result.
 */
export async function getItemsForPlayback(
    query: ItemsApiGetItemsRequest
): Promise<BaseItemDtoQueryResult> {
    const response = await getItemsApi(JellyfinApi.jellyfinApi).getItems({
        ...query,
        excludeLocationTypes: ['Virtual'],
        fields: requiredItemFields,
        limit: query.limit ?? 100
    });

    return response.data;
}

/**
 * Fetch episodes for a series.
 * @param query - Episodes query parameters.
 * @returns Episodes query result.
 */
export async function getEpisodesForPlayback(
    query: TvShowsApiGetEpisodesRequest
): Promise<BaseItemDtoQueryResult> {
    const response = await getTvShowsApi(JellyfinApi.jellyfinApi).getEpisodes(
        query
    );

    return response.data;
}

/**
 * Fetch the authenticated Jellyfin user profile.
 * @returns Current UserDto.
 */
export async function getUser(): Promise<UserDto> {
    const response = await getUserApi(JellyfinApi.jellyfinApi).getCurrentUser();

    return response.data;
}

/**
 * Resolve containers, playlists, artists, genres, and smart episode continuations to playable items.
 * @param items - Items requested by the sender.
 * @param smart - When true, appends remaining episodes in a series if auto-play is enabled.
 * @returns Resolved playable items list.
 */
export async function translateRequestedItems(
    items: BaseItemDto[],
    smart = false
): Promise<BaseItemDtoQueryResult> {
    const firstItem = items[0];

    if (!firstItem) {
        return { Items: [] };
    }

    if (firstItem.Type === 'Playlist') {
        return await getItemsForPlayback({ parentId: firstItem.Id });
    }

    if (firstItem.Type === 'MusicArtist') {
        return await getItemsForPlayback({
            artistIds: firstItem.Id ? [firstItem.Id] : undefined,
            filters: ['IsNotFolder'],
            mediaTypes: ['Audio'],
            recursive: true,
            sortBy: ['SortName']
        });
    }

    if (firstItem.Type === 'MusicGenre') {
        return await getItemsForPlayback({
            filters: ['IsNotFolder'],
            genres: firstItem.Name ? [firstItem.Name] : undefined,
            mediaTypes: ['Audio'],
            recursive: true,
            sortBy: ['SortName']
        });
    }

    if (firstItem.IsFolder) {
        return await getItemsForPlayback({
            filters: ['IsNotFolder'],
            mediaTypes: ['Audio', 'Video'],
            parentId: firstItem.Id,
            recursive: true,
            sortBy: ['SortName']
        });
    }

    if (smart && firstItem.Type === 'Episode' && items.length === 1) {
        return await expandSmartEpisodeQueue(firstItem, items);
    }

    return { Items: items };
}

/**
 * Expand a single requested episode into the remaining unskipped episodes of its series when enabled.
 * @param firstItem - Requested episode stub.
 * @param originalItems - Original item list returned when auto-play is off.
 * @returns Expanded episode queue or the original single-item list.
 */
async function expandSmartEpisodeQueue(
    firstItem: BaseItemDto,
    originalItems: BaseItemDto[]
): Promise<BaseItemDtoQueryResult> {
    const user = await getUser();

    if (!user.Configuration?.EnableNextEpisodeAutoPlay) {
        return { Items: originalItems };
    }

    const result = await getItemsForPlayback({
        ids: firstItem.Id ? [firstItem.Id] : undefined
    });

    if (!result.Items || result.Items.length < 1) {
        return result;
    }

    const episode = result.Items[0];

    if (!episode.SeriesId) {
        return result;
    }

    const episodesResult = await getEpisodesForPlayback({
        isMissing: false,
        seriesId: episode.SeriesId
    });
    const allEpisodes = episodesResult.Items ?? [];
    const startIndex = allEpisodes.findIndex((e) => e.Id === episode.Id);
    const remaining =
        startIndex >= 0 ? allEpisodes.slice(startIndex) : allEpisodes;

    return {
        ...episodesResult,
        Items: remaining,
        TotalRecordCount: remaining.length
    };
}

/**
 * Parse an ISO-8601 date string into a Date instance.
 * @param date - Date string.
 * @returns Parsed Date.
 */
export function parseISO8601Date(date: string): Date {
    return new Date(date);
}

/**
 * Convert Jellyfin ticks to seconds.
 * @param ticks - Duration or timestamp in ticks.
 * @returns Equivalent value in seconds.
 */
export function ticksToSeconds(ticks: number): number {
    return ticks / TicksPerSecond;
}

/**
 * Broadcast a message to all connected Cast senders on the legacy ConnectSDK namespace.
 * @param message - Message payload.
 */
export function broadcastToMessageBus(message: BusMessage): void {
    window.castReceiverContext.sendCustomMessage(
        'urn:x-cast:com.connectsdk',
        undefined,
        message
    );
}

/**
 * Inform connected Cast senders that the receiver could not reach the Jellyfin server.
 */
export function broadcastConnectionErrorMessage(): void {
    broadcastToMessageBus({ message: '', type: 'connectionerror' });
}
