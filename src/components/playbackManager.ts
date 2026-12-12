import type {
    BaseItemDto,
    MediaSourceInfo,
    PlaybackInfoResponse
} from '@jellyfin/sdk/lib/generated-client';
import { RepeatMode } from '@jellyfin/sdk/lib/generated-client';
import {
    GenerationGate,
    type GenerationToken
} from '../playback/generationGate';
import {
    createEmptyPlaybackSession,
    withPlaybackSession,
    type PlaybackSession,
    type PlaybackSessionPatch
} from '../playback/playbackSession';
import {
    broadcastConnectionErrorMessage,
    createStreamInfo,
    getReportingParams,
    ticksToSeconds
} from '../helpers';
import { DocumentManager } from './documentManager';
import { getDeviceProfile } from './deviceprofileBuilder';
import {
    getPlaybackInfo,
    getLiveStream,
    load,
    reportPlaybackStopped,
    stopActiveEncodings,
    stopPingInterval
} from './jellyfinActions';
import {
    onStopPlayerBeforePlaybackDone,
    getMaxBitrate,
    getOptimalMediaSource,
    showPlaybackInfoErrorMessage,
    checkDirectPlay,
    createMediaInformation
} from './maincontroller';
import type { ItemIndex, PlayRequest } from '~/types/global';

export type PlaybackState = PlaybackSession;

// eslint-disable-next-line @typescript-eslint/no-extraneous-class
export abstract class PlaybackManager {
    private static activePlaylist: readonly BaseItemDto[] = [];
    private static activePlaylistIndex = -1;
    private static readonly loadGate = new GenerationGate();
    private static loading = false;
    private static playerManager: framework.PlayerManager;
    private static session: PlaybackSession = createEmptyPlaybackSession();

    static get playbackState(): PlaybackSession {
        return this.session;
    }

    static setSession(nextSession: PlaybackSession): void {
        this.session = nextSession;
    }

    static updateSession(patch: PlaybackSessionPatch): PlaybackSession {
        this.session = withPlaybackSession(this.session, patch);

        return this.session;
    }

    static beginLoad(): GenerationToken {
        this.loading = true;
        DocumentManager.clearBackdropInterval();
        this.syncUi();

        return this.loadGate.begin();
    }

    static syncUi(): void {
        if (!this.playerManager) {
            return;
        }

        DocumentManager.syncViewState(
            this.playerManager.getPlayerState(),
            this.loading
        );
    }

    static isCurrentLoad(generation: number): boolean {
        return this.loadGate.isCurrent(generation);
    }

    static cancelLoads(): void {
        this.loading = false;
        this.loadGate.cancel();
    }

    static setPlayerManager(playerManager: framework.PlayerManager): void {
        this.playerManager = playerManager;
        this.loading = false;
        this.loadGate.cancel();
        this.session = createEmptyPlaybackSession();
        this.resetPlaylist();
    }

    static isLoading(): boolean {
        return this.loading;
    }

    static markPlaybackActive(): void {
        this.loading = false;
        this.syncUi();
    }

    static isPlaying(): boolean {
        return (
            this.playerManager.getPlayerState() ===
                cast.framework.messages.PlayerState.PLAYING ||
            this.playerManager.getPlayerState() ===
                cast.framework.messages.PlayerState.PAUSED
        );
    }

    static isBuffering(): boolean {
        return (
            this.playerManager.getPlayerState() ===
            cast.framework.messages.PlayerState.BUFFERING
        );
    }

    static isIdle(): boolean {
        return (
            this.playerManager.getPlayerState() ===
            cast.framework.messages.PlayerState.IDLE
        );
    }

    static async playFromOptions(
        options: PlayRequest,
        existingGeneration?: number
    ): Promise<void> {
        if (!options.items?.length) {
            this.loading = false;

            return;
        }

        return this.playFromOptionsInternal(options, existingGeneration);
    }

    private static playFromOptionsInternal(
        options: PlayRequest,
        existingGeneration?: number
    ): Promise<void> {
        this.activePlaylist = Object.freeze([...options.items]);
        this.activePlaylistIndex = options.startIndex ?? 0;

        return this.playItem(options, existingGeneration);
    }

    static enqueue(item: BaseItemDto): void {
        this.activePlaylist = Object.freeze([...this.activePlaylist, item]);
    }

    static resetPlaylist(): void {
        this.activePlaylistIndex = -1;
        this.activePlaylist = Object.freeze([]);
    }

    static hasNextItem(): boolean {
        return this.activePlaylistIndex < this.activePlaylist.length - 1;
    }

    static hasPrevItem(): boolean {
        return this.activePlaylistIndex > 0;
    }

    static playNextItem(): boolean {
        const nextItemInfo = this.getNextPlaybackItemInfo();

        if (nextItemInfo) {
            this.activePlaylistIndex = nextItemInfo.index;
            void this.playItem({ items: [] });

            return true;
        }

        return false;
    }

    static playPreviousItem(): boolean {
        if (this.activePlaylist.length > 0 && this.activePlaylistIndex > 0) {
            this.activePlaylistIndex -= 1;
            void this.playItem({ items: [] });

            return true;
        }

        return false;
    }

    private static async playItem(
        options: PlayRequest,
        existingGeneration?: number
    ): Promise<void> {
        const item = this.activePlaylist[this.activePlaylistIndex];

        if (!item) {
            this.loading = false;

            return;
        }

        const generation = existingGeneration ?? this.beginLoad().generation;

        return await onStopPlayerBeforePlaybackDone(item, options, generation);
    }

    static async playItemInternal(
        item: BaseItemDto,
        options: PlayRequest,
        existingGeneration?: number
    ): Promise<void> {
        const generation = existingGeneration ?? this.beginLoad().generation;

        if (!this.isCurrentLoad(generation)) {
            return;
        }

        this.syncUi();

        const maxBitrate = await getMaxBitrate();

        if (!this.isCurrentLoad(generation)) {
            return;
        }

        const deviceProfile = getDeviceProfile(maxBitrate);
        let playbackInfo: PlaybackInfoResponse;

        try {
            playbackInfo = await getPlaybackInfo(
                item,
                maxBitrate,
                deviceProfile,
                options.startPositionTicks ?? null,
                options.mediaSourceId ?? null,
                options.audioStreamIndex ?? null,
                options.subtitleStreamIndex ?? null,
                options.liveStreamId,
                options.forceTranscode ?? false
            );
        } catch {
            if (this.isCurrentLoad(generation)) {
                this.loading = false;
                this.updateSession({ isChangingStream: false });
                broadcastConnectionErrorMessage();
            }

            return;
        }

        if (!this.isCurrentLoad(generation)) {
            return;
        }

        if (playbackInfo.ErrorCode) {
            this.loading = false;
            this.updateSession({ isChangingStream: false });
            showPlaybackInfoErrorMessage(playbackInfo.ErrorCode);

            return;
        }

        const mediaSource = getOptimalMediaSource(
            playbackInfo.MediaSources ?? []
        );

        if (!mediaSource) {
            this.loading = false;
            this.updateSession({ isChangingStream: false });
            showPlaybackInfoErrorMessage('NoCompatibleStream');

            return;
        }

        let itemToPlay = mediaSource;

        if (mediaSource.RequiresOpening && playbackInfo.PlaySessionId) {
            try {
                const openLiveStreamResult = await getLiveStream(
                    item,
                    playbackInfo.PlaySessionId,
                    maxBitrate,
                    deviceProfile,
                    options.startPositionTicks ?? null,
                    mediaSource,
                    null,
                    null
                );

                if (!this.isCurrentLoad(generation)) {
                    return;
                }

                if (openLiveStreamResult.MediaSource) {
                    checkDirectPlay(openLiveStreamResult.MediaSource);
                    itemToPlay = openLiveStreamResult.MediaSource;
                }
            } catch {
                if (this.isCurrentLoad(generation)) {
                    this.loading = false;
                    this.updateSession({ isChangingStream: false });
                    broadcastConnectionErrorMessage();
                }

                return;
            }
        }

        if (playbackInfo.PlaySessionId && this.isCurrentLoad(generation)) {
            await this.playMediaSource(
                playbackInfo.PlaySessionId,
                item,
                itemToPlay,
                options,
                generation
            );
        }
    }

    private static async playMediaSource(
        playSessionId: string,
        item: BaseItemDto,
        mediaSource: MediaSourceInfo,
        options: PlayRequest,
        generation: number
    ): Promise<void> {
        this.syncUi();

        const streamInfo = createStreamInfo(
            item,
            mediaSource,
            options.startPositionTicks ?? null
        );

        const mediaInfo = createMediaInformation(
            playSessionId,
            item,
            streamInfo
        );
        const loadRequestData = new cast.framework.messages.LoadRequestData();

        loadRequestData.media = mediaInfo;
        loadRequestData.autoplay = true;

        const playerStartPositionTicks =
            streamInfo.playerStartPositionTicks ?? 0;

        if (streamInfo.canClientSeek && playerStartPositionTicks > 0) {
            loadRequestData.currentTime = ticksToSeconds(
                playerStartPositionTicks
            );
        }

        const previousSession = this.session;
        const isChangingStream = previousSession.isChangingStream;

        if (
            !isChangingStream &&
            previousSession.itemId &&
            previousSession.playSessionId
        ) {
            const stopParams = getReportingParams(previousSession);

            void reportPlaybackStopped(previousSession, stopParams);

            if (previousSession.playMethod === 'Transcode') {
                void stopActiveEncodings(previousSession.playSessionId);
            }
        } else if (
            isChangingStream &&
            previousSession.playMethod === 'Transcode' &&
            previousSession.playSessionId
        ) {
            void stopActiveEncodings(previousSession.playSessionId);
        }

        if (mediaInfo.customData) {
            load(
                mediaInfo.customData,
                item,
                mediaSource,
                isChangingStream,
                options.forceTranscode ?? false
            );
        }

        DocumentManager.setPlayerBackdrop(item);

        try {
            await this.playerManager.load(loadRequestData);
        } catch {
            if (this.isCurrentLoad(generation)) {
                this.loading = false;
                this.updateSession({ isChangingStream: false });
                showPlaybackInfoErrorMessage('LoadFailed');
            }
        }
    }

    static stop(): void {
        const activeSession = this.session;

        this.cancelLoads();

        if (
            activeSession.playMethod === 'Transcode' &&
            activeSession.playSessionId
        ) {
            void stopActiveEncodings(activeSession.playSessionId);
        }

        this.playerManager.stop();
    }

    static onStop(): void {
        if (this.loading || this.isPlaying() || this.isBuffering()) {
            return;
        }

        if (this.getNextPlaybackItemInfo()) {
            this.updateSession({ playNextItemBool: true });
        } else {
            this.updateSession({ playNextItemBool: false });

            DocumentManager.setOverlayIntent(
                'waiting',
                this.playerManager.getPlayerState(),
                this.loading
            );

            stopPingInterval();

            void DocumentManager.startBackdropInterval();
        }
    }

    static getNextPlaybackItemInfo(): ItemIndex | null {
        if (this.activePlaylist.length < 1) {
            return null;
        }

        let newIndex: number;

        if (this.activePlaylistIndex < 0) {
            newIndex = 0;
        } else {
            switch (window.repeatMode) {
                case RepeatMode.RepeatOne:
                    newIndex = this.activePlaylistIndex;
                    break;
                case RepeatMode.RepeatAll:
                    newIndex = this.activePlaylistIndex + 1;

                    if (newIndex >= this.activePlaylist.length) {
                        newIndex = 0;
                    }

                    break;
                default:
                    newIndex = this.activePlaylistIndex + 1;
                    break;
            }
        }

        if (newIndex < this.activePlaylist.length) {
            return {
                index: newIndex,
                item: this.activePlaylist[newIndex]
            };
        }

        return null;
    }

    static resetPlaybackScope(): void {
        this.session = createEmptyPlaybackSession();
        DocumentManager.setOverlayIntent(
            'waiting',
            this.playerManager
                ? this.playerManager.getPlayerState()
                : cast.framework.messages.PlayerState.IDLE,
            this.loading
        );
        DocumentManager.setWaitingBackdrop(null, null);
        DocumentManager.setLogo(null);
        DocumentManager.setDetailImage(null);
    }
}
