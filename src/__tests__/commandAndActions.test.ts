// @vitest-environment happy-dom

import type {
    BaseItemDto,
    PlaybackInfoResponse
} from '@jellyfin/sdk/lib/generated-client';
import { RepeatMode } from '@jellyfin/sdk/lib/generated-client';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
    installCastTestHarness,
    mountReceiverDom,
    type CastTestHarness
} from '../test/castTestHarness';

const mockApiState = {
    getBitrateTestBytes: vi.fn(),
    getCurrentUser: vi.fn(),
    getEpisodes: vi.fn(),
    getInstantMixFromAlbum: vi.fn(),
    getInstantMixFromArtists: vi.fn(),
    getInstantMixFromMusicGenreById: vi.fn(),
    getInstantMixFromPlaylist: vi.fn(),
    getInstantMixFromSong: vi.fn(),
    getItem: vi.fn(),
    getItems: vi.fn(),
    getPostedPlaybackInfo: vi.fn(),
    openLiveStream: vi.fn(),
    pingPlaybackSession: vi.fn(),
    postFullCapabilities: vi.fn(),
    reportPlaybackProgress: vi.fn(),
    reportPlaybackStart: vi.fn(),
    reportPlaybackStopped: vi.fn(),
    stopEncodingProcess: vi.fn()
};

vi.mock('@jellyfin/sdk/lib/utils/api', () => ({
    getHlsSegmentApi: (): Record<string, unknown> => ({
        stopEncodingProcess: mockApiState.stopEncodingProcess
    }),
    getInstantMixApi: (): Record<string, unknown> => ({
        getInstantMixFromAlbum: mockApiState.getInstantMixFromAlbum,
        getInstantMixFromArtists: mockApiState.getInstantMixFromArtists,
        getInstantMixFromMusicGenreById:
            mockApiState.getInstantMixFromMusicGenreById,
        getInstantMixFromPlaylist: mockApiState.getInstantMixFromPlaylist,
        getInstantMixFromSong: mockApiState.getInstantMixFromSong
    }),
    getItemsApi: (): Record<string, unknown> => ({
        getItems: mockApiState.getItems
    }),
    getMediaInfoApi: (): Record<string, unknown> => ({
        getBitrateTestBytes: mockApiState.getBitrateTestBytes,
        getPostedPlaybackInfo: mockApiState.getPostedPlaybackInfo,
        openLiveStream: mockApiState.openLiveStream
    }),
    getPlaystateApi: (): Record<string, unknown> => ({
        pingPlaybackSession: mockApiState.pingPlaybackSession,
        reportPlaybackProgress: mockApiState.reportPlaybackProgress,
        reportPlaybackStart: mockApiState.reportPlaybackStart,
        reportPlaybackStopped: mockApiState.reportPlaybackStopped
    }),
    getSessionApi: (): Record<string, unknown> => ({
        postFullCapabilities: mockApiState.postFullCapabilities
    }),
    getTvShowsApi: (): Record<string, unknown> => ({
        getEpisodes: mockApiState.getEpisodes
    }),
    getUserApi: (): Record<string, unknown> => ({
        getCurrentUser: mockApiState.getCurrentUser
    }),
    getUserLibraryApi: (): Record<string, unknown> => ({
        getItem: mockApiState.getItem
    })
}));

const MOVIE_A: BaseItemDto = {
    Id: 'movie-a',
    MediaType: 'Video',
    Name: 'Movie A',
    RunTimeTicks: 36000000000,
    Type: 'Movie'
};

const MOVIE_B: BaseItemDto = {
    Id: 'movie-b',
    MediaType: 'Video',
    Name: 'Movie B',
    RunTimeTicks: 42000000000,
    Type: 'Movie'
};

/**
 * Drain queued microtasks and timers.
 * @returns Promise resolving once async tasks settle.
 */
async function flushAsync(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('CommandHandler, item translation, and Jellyfin actions', () => {
    let harness: CastTestHarness;
    let disposeReceiver: (() => void) | undefined;

    beforeEach(async () => {
        vi.clearAllMocks();
        harness = installCastTestHarness();
        mountReceiverDom();
        window.MaxBitrate = 20000000;

        mockApiState.postFullCapabilities.mockResolvedValue({ data: {} });
        mockApiState.reportPlaybackStart.mockResolvedValue({ data: {} });
        mockApiState.reportPlaybackProgress.mockResolvedValue({ data: {} });
        mockApiState.reportPlaybackStopped.mockResolvedValue({ data: {} });
        mockApiState.pingPlaybackSession.mockResolvedValue({ data: {} });
        mockApiState.stopEncodingProcess.mockResolvedValue({ data: {} });
        mockApiState.getItems.mockResolvedValue({ data: { Items: [] } });
        mockApiState.getItem.mockResolvedValue({ data: MOVIE_A });

        const { JellyfinApi } = await import('../components/jellyfinApi');
        const { startReceiver } = await import('../components/maincontroller');

        JellyfinApi.setServerInfo(
            'token-1',
            'https://jellyfin.example',
            'Living Room'
        );
        disposeReceiver = startReceiver(
            harness.context as unknown as framework.CastReceiverContext
        ).dispose;
    });

    afterEach(async () => {
        const { DocumentManager } =
            await import('../components/documentManager');
        const { stopPingInterval } =
            await import('../components/jellyfinActions');

        DocumentManager.clearBackdropInterval();
        stopPingInterval();
        disposeReceiver?.();
        window.MaxBitrate = undefined;
    });

    test('dispatches transport, queue, repeat, display, identify, and unsupported commands', async () => {
        const { CommandHandler } = await import('../components/commandHandler');
        const { PlaybackManager } =
            await import('../components/playbackManager');

        const playbackInfo: PlaybackInfoResponse = {
            MediaSources: [
                {
                    Container: 'mp4',
                    Id: 'src-a',
                    MediaStreams: [
                        {
                            DeliveryMethod: 'External',
                            DeliveryUrl: '/subs/en.vtt',
                            DisplayTitle: 'English',
                            Index: 2,
                            Language: 'eng',
                            Type: 'Subtitle'
                        }
                    ],
                    RunTimeTicks: 36000000000,
                    SupportsDirectPlay: false,
                    SupportsDirectStream: true,
                    SupportsTranscoding: true
                }
            ],
            PlaySessionId: 'sess-cmd-1'
        };

        mockApiState.getPostedPlaybackInfo.mockResolvedValue({
            data: playbackInfo
        });
        harness.playerManager.autoEmitOnLoad = true;

        const baseMsg = {
            accessToken: 'token-1',
            command: 'PlayNow',
            options: { items: [MOVIE_A, MOVIE_B] },
            serverAddress: 'https://jellyfin.example'
        };

        CommandHandler.processMessage(baseMsg, 'PlayNow');
        await flushAsync();

        expect(harness.playerManager.loadCalls).toHaveLength(1);
        expect(harness.playerManager.loadCalls[0].activeTrackIds).toStrictEqual(
            []
        );

        CommandHandler.processMessage(
            { ...baseMsg, command: 'PlayPause' },
            'PlayPause'
        );
        expect(harness.playerManager.pauseCalls).toHaveLength(1);

        CommandHandler.processMessage(
            { ...baseMsg, command: 'PlayPause' },
            'PlayPause'
        );
        expect(harness.playerManager.playCalls).toHaveLength(1);

        CommandHandler.processMessage(
            { ...baseMsg, command: 'Pause' },
            'Pause'
        );
        expect(harness.playerManager.pauseCalls).toHaveLength(2);

        CommandHandler.processMessage(
            { ...baseMsg, command: 'Unpause' },
            'Unpause'
        );
        expect(harness.playerManager.playCalls).toHaveLength(2);

        CommandHandler.processMessage(
            {
                ...baseMsg,
                command: 'SetRepeatMode',
                options: { RepeatMode: RepeatMode.RepeatAll }
            },
            'SetRepeatMode'
        );
        expect(window.repeatMode).toBe(RepeatMode.RepeatAll);

        CommandHandler.processMessage(
            { ...baseMsg, command: 'Identify' },
            'Identify'
        );
        expect(
            harness.context.sentMessages.some(
                (entry) =>
                    (entry.message as { type?: string }).type ===
                    'playstatechange'
            )
        ).toBe(true);

        CommandHandler.processMessage(
            { ...baseMsg, command: 'NextTrack' },
            'NextTrack'
        );
        await flushAsync();
        expect(PlaybackManager.playbackQueue.currentIndex).toBe(1);

        CommandHandler.processMessage(
            { ...baseMsg, command: 'PreviousTrack' },
            'PreviousTrack'
        );
        await flushAsync();
        expect(PlaybackManager.playbackQueue.currentIndex).toBe(0);

        CommandHandler.processMessage(
            { ...baseMsg, command: 'PlayNext', options: { items: [MOVIE_B] } },
            'PlayNext'
        );
        CommandHandler.processMessage(
            { ...baseMsg, command: 'PlayLast', options: { items: [MOVIE_A] } },
            'PlayLast'
        );
        await flushAsync();
        expect(PlaybackManager.playbackQueue.items).toHaveLength(4);

        CommandHandler.processMessage(
            { ...baseMsg, command: 'Seek', options: { position: 30 } },
            'Seek'
        );
        expect(harness.playerManager.seekCalls).toStrictEqual([30]);

        CommandHandler.processMessage(
            {
                ...baseMsg,
                command: 'SetAudioStreamIndex',
                options: { index: 1 }
            },
            'SetAudioStreamIndex'
        );
        await flushAsync();
        expect(mockApiState.getPostedPlaybackInfo).toHaveBeenCalled();

        for (const noop of [
            'VolumeUp',
            'VolumeDown',
            'ToggleMute',
            'SetVolume',
            'Mute',
            'Unmute'
        ]) {
            CommandHandler.processMessage({ ...baseMsg, command: noop }, noop);
        }

        CommandHandler.processMessage(
            { ...baseMsg, command: 'UnknownCmd' },
            'UnknownCmd'
        );
        expect(
            harness.context.sentMessages.some(
                (entry) =>
                    (entry.message as { message?: string }).message ===
                    'Unsupported command: UnknownCmd'
            )
        ).toBe(true);

        CommandHandler.processMessage({ ...baseMsg, command: 'Stop' }, 'Stop');
        expect(harness.playerManager.stopCalls).toHaveLength(1);
        expect(PlaybackManager.playbackQueue.items).toStrictEqual([]);

        harness.playerManager.setPlayerState(
            cast.framework.messages.PlayerState.IDLE
        );
        CommandHandler.processMessage(
            {
                ...baseMsg,
                command: 'DisplayContent',
                options: { ItemId: 'movie-a' }
            },
            'DisplayContent'
        );
        await flushAsync();
        expect(mockApiState.getItem).toHaveBeenCalledWith({
            itemId: 'movie-a'
        });

        CommandHandler.processMessage(
            { ...baseMsg, command: 'Identify' },
            'Identify'
        );
    });

    test('sets loadRequestData.activeTrackIds to [index] when a default external subtitle is active', async () => {
        const playbackInfo: PlaybackInfoResponse = {
            MediaSources: [
                {
                    Container: 'mp4',
                    DefaultSubtitleStreamIndex: 4,
                    Id: 'src-active-sub',
                    MediaStreams: [
                        {
                            DeliveryMethod: 'External',
                            DeliveryUrl: '/subs/en.vtt',
                            DisplayTitle: 'English',
                            Index: 4,
                            Language: 'eng',
                            Type: 'Subtitle'
                        }
                    ],
                    RunTimeTicks: 36000000000,
                    SupportsDirectPlay: false,
                    SupportsDirectStream: true,
                    SupportsTranscoding: true
                }
            ],
            PlaySessionId: 'sess-active-sub'
        };

        mockApiState.getPostedPlaybackInfo.mockResolvedValue({
            data: playbackInfo
        });

        harness.context.receiveCustomMessage(
            'urn:x-cast:com.connectsdk',
            'phone-1',
            {
                accessToken: 'token-1',
                command: 'PlayNow',
                options: { items: [MOVIE_A] },
                serverAddress: 'https://jellyfin.example'
            }
        );

        await flushAsync();

        expect(harness.playerManager.loadCalls).toHaveLength(1);
        expect(harness.playerManager.loadCalls[0].activeTrackIds).toStrictEqual(
            [4]
        );
    });

    test('translates Playlist, MusicArtist, MusicGenre, Folder, and smart Episode queues', async () => {
        const {
            getInstantMixItems,
            getShuffleItems,
            parseISO8601Date,
            translateRequestedItems
        } = await import('../helpers');

        expect(await translateRequestedItems([])).toStrictEqual({ Items: [] });

        mockApiState.getItems.mockResolvedValueOnce({
            data: { Items: [MOVIE_A] }
        });
        expect(
            (await translateRequestedItems([{ Id: 'pl-1', Type: 'Playlist' }]))
                .Items
        ).toStrictEqual([MOVIE_A]);

        mockApiState.getItems.mockResolvedValueOnce({
            data: { Items: [MOVIE_A] }
        });
        await translateRequestedItems([{ Id: 'art-1', Type: 'MusicArtist' }]);
        expect(mockApiState.getItems).toHaveBeenLastCalledWith(
            expect.objectContaining({ artistIds: ['art-1'] })
        );

        mockApiState.getItems.mockResolvedValueOnce({
            data: { Items: [MOVIE_A] }
        });
        await translateRequestedItems([
            { Id: 'gen-1', Name: 'Jazz', Type: 'MusicGenre' }
        ]);
        expect(mockApiState.getItems).toHaveBeenLastCalledWith(
            expect.objectContaining({ genres: ['Jazz'] })
        );

        mockApiState.getItems.mockResolvedValueOnce({
            data: { Items: [MOVIE_A] }
        });
        await translateRequestedItems([
            { Id: 'fold-1', IsFolder: true, Type: 'Folder' }
        ]);
        expect(mockApiState.getItems).toHaveBeenLastCalledWith(
            expect.objectContaining({ parentId: 'fold-1' })
        );

        mockApiState.getCurrentUser.mockResolvedValueOnce({
            data: { Configuration: { EnableNextEpisodeAutoPlay: false } }
        });

        const ep2: BaseItemDto = { Id: 'ep-2', Type: 'Episode' };
        const noAuto = await translateRequestedItems([ep2], true);

        expect(noAuto.Items).toStrictEqual([ep2]);

        mockApiState.getCurrentUser.mockResolvedValueOnce({
            data: { Configuration: { EnableNextEpisodeAutoPlay: true } }
        });
        mockApiState.getItems.mockResolvedValueOnce({
            data: {
                Items: [{ Id: 'ep-2', SeriesId: 'series-1', Type: 'Episode' }]
            }
        });
        mockApiState.getEpisodes.mockResolvedValueOnce({
            data: {
                Items: [
                    { Id: 'ep-1', Type: 'Episode' },
                    { Id: 'ep-2', Type: 'Episode' },
                    { Id: 'ep-3', Type: 'Episode' }
                ]
            }
        });

        const expanded = await translateRequestedItems([ep2], true);

        expect(expanded.Items?.map((ep) => ep.Id)).toStrictEqual([
            'ep-2',
            'ep-3'
        ]);
        expect(expanded.TotalRecordCount).toBe(2);

        mockApiState.getItems.mockResolvedValue({ data: { Items: [MOVIE_A] } });
        await getShuffleItems({ Id: 'art-1', Type: 'MusicArtist' });
        await getShuffleItems({
            Id: 'gen-1',
            Name: 'Rock',
            Type: 'MusicGenre'
        });
        await getShuffleItems({ Id: 'col-1', Type: 'BoxSet' });

        mockApiState.getInstantMixFromArtists.mockResolvedValue({
            data: { Items: [MOVIE_A] }
        });
        mockApiState.getInstantMixFromMusicGenreById.mockResolvedValue({
            data: { Items: [MOVIE_A] }
        });
        mockApiState.getInstantMixFromAlbum.mockResolvedValue({
            data: { Items: [MOVIE_A] }
        });
        mockApiState.getInstantMixFromSong.mockResolvedValue({
            data: { Items: [MOVIE_A] }
        });
        mockApiState.getInstantMixFromPlaylist.mockResolvedValue({
            data: { Items: [MOVIE_A] }
        });

        await getInstantMixItems({ Id: 'a1', Type: 'MusicArtist' });
        await getInstantMixItems({ Id: 'g1', Type: 'MusicGenre' });
        await getInstantMixItems({ Id: 'al1', Type: 'MusicAlbum' });
        await getInstantMixItems({ Id: 's1', Type: 'Audio' });
        await getInstantMixItems({ Id: 'p1', Type: 'Playlist' });

        await expect(getInstantMixItems({ Type: 'Audio' })).rejects.toThrow(
            'Item ID not provided'
        );
        await expect(
            getInstantMixItems({ Id: 'm1', Type: 'Movie' })
        ).rejects.toThrow('InstantMix: Unknown item type: Movie');

        expect(parseISO8601Date('2024-05-01T00:00:00Z').getUTCFullYear()).toBe(
            2024
        );
    });

    test('handles getPlaybackInfo validation, getLiveStream, detectBitrate, pingTranscoder, and stopActiveEncodings', async () => {
        const {
            detectBitrate,
            getLiveStream,
            getPlaybackInfo,
            pingTranscoder,
            stopActiveEncodings
        } = await import('../components/jellyfinActions');

        await expect(
            getPlaybackInfo({}, 10000000, {}, null, null, null, null)
        ).rejects.toBe('Item ID not available.');

        mockApiState.getPostedPlaybackInfo.mockResolvedValueOnce({
            data: { MediaSources: [], PlaySessionId: 'ps-1' }
        });

        const info = await getPlaybackInfo(
            MOVIE_A,
            10000000,
            {},
            500,
            'src-1',
            1,
            2,
            'live-1',
            true
        );

        expect(info.PlaySessionId).toBe('ps-1');

        mockApiState.openLiveStream.mockResolvedValueOnce({
            data: { MediaSource: { Id: 'live-src' } }
        });

        const live = await getLiveStream(
            MOVIE_A,
            'ps-1',
            10000000,
            {},
            0,
            { OpenToken: 'tok-open' },
            1,
            2
        );

        expect(live.MediaSource?.Id).toBe('live-src');

        mockApiState.getBitrateTestBytes.mockImplementation(async () => {
            await new Promise((resolve) => setTimeout(resolve, 10));

            return { data: new ArrayBuffer(10) };
        });

        const bitrate = await detectBitrate(10000000);

        expect(bitrate).toBeGreaterThan(0);

        await pingTranscoder('ps-ping');
        mockApiState.stopEncodingProcess.mockRejectedValueOnce(
            new Error('network')
        );
        await expect(stopActiveEncodings('ps-err')).resolves.toBeUndefined();
        await expect(stopActiveEncodings('')).resolves.toBeUndefined();
    });
});
