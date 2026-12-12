import type {
    BaseItemDto,
    MediaStream,
    MediaSourceInfo
} from '@jellyfin/sdk/lib/generated-client';
import { getSessionApi, getUserLibraryApi } from '@jellyfin/sdk/lib/utils/api';
import {
    computePositionTicks,
    type PlaybackSession
} from '../playback/playbackSession';
import {
    createProgressThrottleState,
    evaluateProgressThrottle,
    type ProgressThrottleState
} from '../playback/progressThrottle';
import {
    getCurrentPositionTicks,
    getReportingParams,
    getMetadata,
    getStreamByIndex,
    getShuffleItems,
    getInstantMixItems,
    translateRequestedItems,
    broadcastToMessageBus,
    ticksToSeconds
} from '../helpers';
import {
    reportPlaybackStart,
    reportPlaybackProgress,
    reportPlaybackStopped,
    stopActiveEncodings,
    play,
    detectBitrate
} from './jellyfinActions';
import { DocumentManager } from './documentManager';
import { getDeviceProfile } from './deviceprofileBuilder';
import { JellyfinApi } from './jellyfinApi';
import { PlaybackManager } from './playbackManager';
import { CommandHandler } from './commandHandler';
import { getMaxBitrateSupport } from './codecSupportHelper';
import type { BusMessageType, PlayRequest, StreamInfo } from '~/types/global';

export interface ReceiverRuntime {
    readonly context: framework.CastReceiverContext;
    readonly dispose: () => void;
    readonly playerManager: framework.PlayerManager;
}

const CUSTOM_MESSAGE_NAMESPACE = 'urn:x-cast:com.connectsdk';

let progressThrottleState: ProgressThrottleState =
    createProgressThrottleState();

let capabilitiesServerKey: string | null = null;
let pendingBitrateDetection: Promise<number> | null = null;

/**
 * Report throttled playback progress to senders and Jellyfin server.
 */
export function onMediaElementTimeUpdate(): void {
    const playbackState = PlaybackManager.playbackState;

    if (playbackState.isChangingStream || !playbackState.itemId) {
        return;
    }

    const decision = evaluateProgressThrottle(
        progressThrottleState,
        Date.now()
    );

    progressThrottleState = decision.nextState;

    if (decision.reportToSender) {
        void reportPlaybackProgress(
            playbackState,
            getReportingParams(playbackState),
            decision.reportToServer
        );
    }
}

/**
 * Report pause state changes once per pause transition.
 */
export function onMediaElementPause(): void {
    const playbackState = PlaybackManager.playbackState;

    if (playbackState.isChangingStream || !playbackState.itemId) {
        return;
    }

    void reportEvent('playstatechange', true);
}

/**
 * Handle player PLAYING events, reporting playback start once per session.
 */
export function onMediaElementPlaying(): void {
    const playbackState = PlaybackManager.playbackState;

    play();

    if (playbackState.isChangingStream) {
        return;
    }

    if (!playbackState.itemId) {
        return;
    }

    const params = getReportingParams(playbackState);

    if (!playbackState.hasReportedStart) {
        const startedSession = PlaybackManager.updateSession({
            hasReportedStart: true
        });

        void reportPlaybackStart(startedSession, params);
    } else {
        void reportPlaybackProgress(
            playbackState,
            params,
            true,
            'playstatechange'
        );
    }
}

/**
 * Forward system volume changes when authenticated with a Jellyfin server.
 * @param event - CAF system volume event.
 */
function onMediaElementVolumeChange(event: framework.system.Event): void {
    window.volume = (event as framework.system.SystemVolumeChangedEvent).data;

    if (JellyfinApi.serverAddress && JellyfinApi.jellyfinApi) {
        void reportEvent(
            'volumechange',
            Boolean(PlaybackManager.playbackState.itemId)
        );
    }
}

/**
 * Register player progress, volume, pause, and playing listeners.
 */
export function enableTimeUpdateListener(): void {
    window.playerManager.addEventListener(
        cast.framework.events.EventType.TIME_UPDATE,
        onMediaElementTimeUpdate
    );
    window.castReceiverContext.addEventListener(
        cast.framework.system.EventType.SYSTEM_VOLUME_CHANGED,
        onMediaElementVolumeChange
    );
    window.playerManager.addEventListener(
        cast.framework.events.EventType.PAUSE,
        onMediaElementPause
    );
    window.playerManager.addEventListener(
        cast.framework.events.EventType.PLAYING,
        onMediaElementPlaying
    );
}

/**
 * Unregister player progress, volume, pause, and playing listeners.
 */
export function disableTimeUpdateListener(): void {
    window.playerManager.removeEventListener(
        cast.framework.events.EventType.TIME_UPDATE,
        onMediaElementTimeUpdate
    );
    window.castReceiverContext.removeEventListener(
        cast.framework.system.EventType.SYSTEM_VOLUME_CHANGED,
        onMediaElementVolumeChange
    );
    window.playerManager.removeEventListener(
        cast.framework.events.EventType.PAUSE,
        onMediaElementPause
    );
    window.playerManager.removeEventListener(
        cast.framework.events.EventType.PLAYING,
        onMediaElementPlaying
    );
}

/**
 * Handle player PLAY events.
 */
function onPlayerPlay(): void {
    play();
}

/**
 * Handle player BUFFERING and PLAYER_LOADING events to keep player visible.
 */
function onPlayerActivity(): void {
    PlaybackManager.syncUi();
}

/**
 * Handle CAF player errors with one-shot transcode fallback for direct streams.
 * @param errorEvent - CAF ErrorEvent payload.
 */
async function onPlayerError(
    errorEvent: framework.events.ErrorEvent
): Promise<void> {
    if (
        errorEvent.severity === cast.framework.events.ErrorSeverity.RECOVERABLE
    ) {
        return;
    }

    const session = PlaybackManager.playbackState;

    if (
        session.item &&
        !session.hasFallenBackToTranscode &&
        session.playMethod !== 'Transcode'
    ) {
        const positionTicks = getCurrentPositionTicks(session);

        PlaybackManager.updateSession({
            hasFallenBackToTranscode: true,
            isChangingStream: true
        });

        await PlaybackManager.playItemInternal(session.item, {
            audioStreamIndex: session.audioStreamIndex ?? undefined,
            forceTranscode: true,
            items: [],
            liveStreamId: session.liveStreamId ?? undefined,
            mediaSourceId: session.mediaSourceId ?? undefined,
            startPositionTicks: positionTicks,
            subtitleStreamIndex: session.subtitleStreamIndex ?? undefined
        });

        return;
    }

    if (session.playMethod === 'Transcode' && session.playSessionId) {
        await stopActiveEncodings(session.playSessionId);
    }

    PlaybackManager.cancelLoads();
    PlaybackManager.updateSession({ isChangingStream: false });
    showPlaybackInfoErrorMessage(
        String(
            errorEvent.detailedErrorCode ?? errorEvent.reason ?? 'PlaybackError'
        )
    );
    PlaybackManager.syncUi();
}

/**
 * defaultOnStop
 */
function defaultOnStop(): void {
    PlaybackManager.onStop();
}

/**
 * Handle player MEDIA_FINISHED events.
 * @param mediaFinishedEvent - CAF media finished event payload.
 * @returns Promise resolving after reporting completes.
 */
async function onMediaFinished(
    mediaFinishedEvent: framework.events.MediaFinishedEvent
): Promise<void> {
    const session = PlaybackManager.playbackState;

    if (session.isChangingStream) {
        PlaybackManager.updateSession({ isChangingStream: false });

        return;
    }

    if (mediaFinishedEvent.endedReason === 'INTERRUPTED') {
        return;
    }

    if (
        PlaybackManager.isLoading() ||
        PlaybackManager.isPlaying() ||
        PlaybackManager.isBuffering()
    ) {
        return;
    }

    const playerSessionId =
        window.playerManager.getMediaInformation()?.customData?.playSessionId;

    if (
        playerSessionId &&
        session.playSessionId &&
        playerSessionId !== session.playSessionId
    ) {
        return;
    }

    const mediaTimeSec =
        mediaFinishedEvent.currentMediaTime ??
        window.playerManager.getCurrentTimeSec();
    const stopParams = {
        ...getReportingParams(session),
        PositionTicks: computePositionTicks(session, mediaTimeSec)
    };

    if (session.itemId && session.playSessionId) {
        await reportPlaybackStopped(session, stopParams);
    }

    if (
        PlaybackManager.isLoading() ||
        PlaybackManager.playbackState.playSessionId !== session.playSessionId
    ) {
        return;
    }

    if (mediaFinishedEvent.endedReason === 'END_OF_STREAM') {
        if (!PlaybackManager.playNextItem()) {
            PlaybackManager.resetPlaylist();
            PlaybackManager.resetPlaybackScope();
            defaultOnStop();
        }

        return;
    }

    defaultOnStop();
}

/**
 * Handle player PLAYER_LOAD_COMPLETE events to activate subtitle tracks.
 */
function onPlayerLoadComplete(): void {
    setTextTrack(
        window.playerManager.getMediaInformation()?.customData
            ?.subtitleStreamIndex ?? null
    );
}

/**
 * Handle incoming custom ConnectSDK namespace messages.
 * @param evt - Custom Cast message event.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function onCustomMessage(evt: any): void {
    let data = evt.data;

    if (typeof data === 'string') {
        data = JSON.parse(data);
    }

    data.options = data.options ?? {};
    data.options.senderId = evt.senderId;
    window.senderId = evt.senderId;

    processMessage(data);
}

/**
 * Handle window beforeunload cleanup.
 */
function onBeforeUnload(): void {
    disableTimeUpdateListener();
}

/**
 * Handle Cast receiver READY event.
 */
function onSystemReady(): void {
    DocumentManager.initialize();
}

/**
 * reportDeviceCapabilities
 * @returns Promise
 */
export async function reportDeviceCapabilities(): Promise<void> {
    const serverKey = `${JellyfinApi.serverAddress ?? ''}|${JellyfinApi.accessToken ?? ''}`;
    const maxBitrate = await getMaxBitrate();
    const deviceProfile = getDeviceProfile(maxBitrate);

    try {
        await getSessionApi(JellyfinApi.jellyfinApi).postFullCapabilities({
            clientCapabilitiesDto: {
                DeviceProfile: deviceProfile,
                PlayableMediaTypes: ['Audio', 'Video'],
                SupportsMediaControl: true,
                SupportsPersistentIdentifier: false
            }
        });
        capabilitiesServerKey = serverKey;
    } catch {
        capabilitiesServerKey = null;
    }
}

/**
 * processMessage
 * @param data - data
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function processMessage(data: any): void {
    if (!data.command || !data.serverAddress || !data.accessToken) {
        console.log('Invalid message sent from sender. Sending error response');

        broadcastToMessageBus({
            message:
                'Missing one or more required params - command,options,userId,accessToken,serverAddress',
            type: 'error'
        });

        return;
    }

    data.options = data.options ?? {};

    // Items will have properties - Id, Name, Type, MediaType, IsFolder

    JellyfinApi.setServerInfo(
        data.accessToken,
        data.serverAddress,
        data.receiverName
    );

    if (data.subtitleAppearance) {
        window.subtitleAppearance = data.subtitleAppearance;
    }

    if (data.maxBitrate) {
        window.MaxBitrate = data.maxBitrate;
    }

    const serverKey = `${data.serverAddress}|${data.accessToken}`;

    if (capabilitiesServerKey !== serverKey) {
        capabilitiesServerKey = serverKey;
        void reportDeviceCapabilities();
    }

    CommandHandler.processMessage(data, data.command);
}

/**
 * reportEvent
 * @param name - name
 * @param reportToServer - reportToServer
 * @returns Promise
 */
export function reportEvent(
    name: BusMessageType,
    reportToServer: boolean
): Promise<void> {
    const playbackState = PlaybackManager.playbackState;

    return reportPlaybackProgress(
        playbackState,
        getReportingParams(playbackState),
        reportToServer,
        name
    );
}

/**
 * setSubtitleStreamIndex
 * @param state - playback state.
 * @param index - index
 */
export function setSubtitleStreamIndex(
    state: PlaybackSession,
    index: number
): void {
    console.log(`setSubtitleStreamIndex. index: ${index}`);

    let positionTicks;

    const currentSubtitleStream = state.mediaSource?.MediaStreams?.find(
        (m: MediaStream) => {
            return m.Index == state.subtitleStreamIndex && m.Type == 'Subtitle';
        }
    );

    const currentDeliveryMethod = currentSubtitleStream
        ? currentSubtitleStream.DeliveryMethod
        : null;

    if (index == -1 || index == null) {
        if (currentDeliveryMethod == 'Encode') {
            console.log('setSubtitleStreamIndex video url change required');
            positionTicks = getCurrentPositionTicks(state);
            void changeStream(state, positionTicks, {
                SubtitleStreamIndex: -1
            });
        } else {
            PlaybackManager.updateSession({ subtitleStreamIndex: -1 });
            setTextTrack(null);
        }

        return;
    }

    const mediaStreams = state.mediaSource?.MediaStreams ?? [];

    const subtitleStream = getStreamByIndex(mediaStreams, 'Subtitle', index);

    if (!subtitleStream) {
        console.log(
            'setSubtitleStreamIndex error condition - subtitle stream not found.'
        );

        return;
    }

    console.log(
        `setSubtitleStreamIndex DeliveryMethod:${subtitleStream.DeliveryMethod}`
    );

    if (
        subtitleStream.DeliveryMethod == 'External' ||
        currentDeliveryMethod == 'Encode'
    ) {
        let textStreamUrl;

        if (subtitleStream.DeliveryUrl) {
            textStreamUrl = subtitleStream.IsExternalUrl
                ? subtitleStream.DeliveryUrl
                : JellyfinApi.createUrl(subtitleStream.DeliveryUrl);
        }

        console.log(`Subtitle url: ${textStreamUrl}`);
        setTextTrack(index);
        PlaybackManager.updateSession({
            subtitleStreamIndex: subtitleStream.Index ?? null
        });

        return;
    } else {
        console.log('setSubtitleStreamIndex video url change required');
        positionTicks = getCurrentPositionTicks(state);
        void changeStream(state, positionTicks, {
            SubtitleStreamIndex: index
        });
    }
}

/**
 * setAudioStreamIndex
 * @param state - playback state.
 * @param index - index
 * @returns promise
 */
export function setAudioStreamIndex(
    state: PlaybackSession,
    index: number
): Promise<void> {
    const positionTicks = getCurrentPositionTicks(state);

    return changeStream(state, positionTicks, {
        AudioStreamIndex: index
    });
}

/**
 * seek
 * @param state - playback state.
 * @param ticks - ticks
 * @returns promise
 */
export function seek(state: PlaybackSession, ticks: number): Promise<void> {
    return changeStream(state, ticks);
}

/**
 * changeStream
 * @param state - playback state.
 * @param ticks - ticks
 * @param params - params
 * @returns promise
 */
export async function changeStream(
    state: PlaybackSession,
    ticks: number,
    params: any = undefined // eslint-disable-line @typescript-eslint/no-explicit-any
): Promise<void> {
    if (
        window.playerManager.getMediaInformation()?.customData?.canClientSeek &&
        params == null
    ) {
        window.playerManager.seek(ticksToSeconds(ticks));
        void reportPlaybackProgress(state, getReportingParams(state));

        return Promise.resolve();
    }

    if (!state.item) {
        return;
    }

    params = params ?? {};

    PlaybackManager.updateSession({ isChangingStream: true });

    try {
        await PlaybackManager.playItemInternal(state.item, {
            audioStreamIndex: params.AudioStreamIndex ?? state.audioStreamIndex,
            items: [],
            liveStreamId: state.liveStreamId ?? undefined,
            mediaSourceId: state.mediaSourceId ?? undefined,
            startPositionTicks: ticks,
            subtitleStreamIndex:
                params.SubtitleStreamIndex ?? state.subtitleStreamIndex
        });
    } catch {
        PlaybackManager.updateSession({ isChangingStream: false });
    }
}

/**
 * translateItems
 * @param data - data
 * @param options - options
 * @param method - method
 * @returns promise
 */
export async function translateItems(
    data: any, // eslint-disable-line @typescript-eslint/no-explicit-any
    options: PlayRequest,
    method: string
): Promise<void> {
    const playNow = method != 'PlayNext' && method != 'PlayLast';
    const token = playNow ? PlaybackManager.beginLoad() : null;

    const result = await translateRequestedItems(options.items, playNow);

    if (token && !PlaybackManager.isCurrentLoad(token.generation)) {
        return;
    }

    if (result.Items) {
        options.items = result.Items;
    }

    if (method == 'PlayNext' || method == 'PlayLast') {
        for (let i = 0, length = options.items.length; i < length; i++) {
            PlaybackManager.enqueue(options.items[i]);
        }
    } else {
        await PlaybackManager.playFromOptions(data.options, token?.generation);
    }
}

/**
 * instantMix
 * @param data - data
 * @param options - options
 * @param item - item
 * @returns promise
 */
export async function instantMix(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    data: any,
    options: PlayRequest,
    item: BaseItemDto
): Promise<void> {
    const token = PlaybackManager.beginLoad();
    const result = await getInstantMixItems(item);

    if (!PlaybackManager.isCurrentLoad(token.generation)) {
        return;
    }

    options.items = result.Items ?? [];
    await PlaybackManager.playFromOptions(data.options, token.generation);
}

/**
 * shuffle
 * @param data - data
 * @param options - options
 * @param item - item
 * @returns promise
 */
export async function shuffle(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    data: any,
    options: PlayRequest,
    item: BaseItemDto
): Promise<void> {
    const token = PlaybackManager.beginLoad();
    const result = await getShuffleItems(item);

    if (!PlaybackManager.isCurrentLoad(token.generation)) {
        return;
    }

    options.items = result.Items ?? [];
    await PlaybackManager.playFromOptions(data.options, token.generation);
}

/**
 * Fetch the full item metadata and start playback for the active load generation.
 * @param item - Item to look up.
 * @param options - Extra information about how it should be played back.
 * @param generation - Optional single-flight load generation.
 * @returns Promise resolving when the item has been dispatched for playback.
 */
export async function onStopPlayerBeforePlaybackDone(
    item: BaseItemDto,
    options: PlayRequest,
    generation?: number
): Promise<void> {
    if (!item.Id) {
        return;
    }

    const activeGeneration =
        generation ?? PlaybackManager.beginLoad().generation;

    try {
        const response = await getUserLibraryApi(
            JellyfinApi.jellyfinApi
        ).getItem({
            itemId: item.Id
        });

        if (!PlaybackManager.isCurrentLoad(activeGeneration)) {
            return;
        }

        await PlaybackManager.playItemInternal(
            response.data,
            options,
            activeGeneration
        );
    } catch {
        if (PlaybackManager.isCurrentLoad(activeGeneration)) {
            PlaybackManager.cancelLoads();
            showPlaybackInfoErrorMessage('ItemLookupFailed');
        }
    }
}

let lastBitrateDetect = 0;
let detectedBitrate = 0;
/**
 * getMaxBitrate
 * @returns promise
 */
export async function getMaxBitrate(): Promise<number> {
    if (window.MaxBitrate) {
        return window.MaxBitrate;
    }

    if (detectedBitrate && Date.now() - lastBitrateDetect < 600000) {
        return Math.min(detectedBitrate, getMaxBitrateSupport());
    }

    if (pendingBitrateDetection) {
        return pendingBitrateDetection;
    }

    pendingBitrateDetection = (async (): Promise<number> => {
        try {
            const bitrate = await detectBitrate();

            lastBitrateDetect = Date.now();
            detectedBitrate = bitrate;

            return Math.min(detectedBitrate, getMaxBitrateSupport());
        } catch {
            return getMaxBitrateSupport();
        } finally {
            pendingBitrateDetection = null;
        }
    })();

    return pendingBitrateDetection;
}

/**
 * showPlaybackInfoErrorMessage
 * @param error - error
 */
export function showPlaybackInfoErrorMessage(error: string): void {
    broadcastToMessageBus({ message: error, type: 'playbackerror' });
}

/**
 * getOptimalMediaSource
 * @param versions - versions
 * @returns stream
 */
export function getOptimalMediaSource(
    versions: MediaSourceInfo[]
): MediaSourceInfo | null {
    let optimalVersion = versions.find((v) => {
        checkDirectPlay(v);

        return v.SupportsDirectPlay;
    });

    optimalVersion ??= versions.find((v) => {
        return v.SupportsDirectStream;
    });

    return (
        optimalVersion ??
        versions.find((s) => {
            return s.SupportsTranscoding;
        }) ??
        null
    );
}

// Disable direct play on non-http sources
/**
 * checkDirectPlay
 * @param mediaSource - mediaSource
 */
export function checkDirectPlay(mediaSource: MediaSourceInfo): void {
    if (
        mediaSource.SupportsDirectPlay &&
        mediaSource.Protocol == 'Http' &&
        !mediaSource.RequiredHttpHeaders?.length
    ) {
        return;
    }

    mediaSource.SupportsDirectPlay = false;
}

/**
 * setTextTrack
 * @param index - index
 */
export function setTextTrack(index: number | null): void {
    try {
        const textTracksManager = window.playerManager.getTextTracksManager();

        if (index == null) {
            textTracksManager.setActiveByIds(null);

            return;
        }

        const subtitleTrack = textTracksManager.getTrackById(index);

        if (subtitleTrack?.trackId !== undefined) {
            textTracksManager.setActiveByIds([subtitleTrack.trackId]);

            const subtitleAppearance = window.subtitleAppearance;

            if (subtitleAppearance) {
                const textTrackStyle =
                    new cast.framework.messages.TextTrackStyle();

                if (subtitleAppearance.dropShadow != null) {
                    // Empty string is DROP_SHADOW
                    textTrackStyle.edgeType =
                        subtitleAppearance.dropShadow ||
                        cast.framework.messages.TextTrackEdgeType.DROP_SHADOW;
                    textTrackStyle.edgeColor = '#000000FF';
                }

                if (subtitleAppearance.font) {
                    textTrackStyle.fontFamily = subtitleAppearance.font;
                }

                if (subtitleAppearance.textColor) {
                    // Append the transparency, hardcoded to 100%
                    textTrackStyle.foregroundColor = `${subtitleAppearance.textColor}FF`;
                }

                if (subtitleAppearance.textBackground === 'transparent') {
                    textTrackStyle.backgroundColor = '#00000000'; // RGBA
                }

                switch (subtitleAppearance.textSize) {
                    case 'smaller':
                        textTrackStyle.fontScale = 0.6;
                        break;
                    case 'small':
                        textTrackStyle.fontScale = 0.8;
                        break;
                    case 'large':
                        textTrackStyle.fontScale = 1.15;
                        break;
                    case 'larger':
                        textTrackStyle.fontScale = 1.3;
                        break;
                    case 'extralarge':
                        textTrackStyle.fontScale = 1.45;
                        break;
                    default:
                        textTrackStyle.fontScale = 1.0;
                        break;
                }

                textTracksManager.setTextTrackStyle(textTrackStyle);
            }
        }
    } catch (e) {
        console.log(`Setting subtitle track failed: ${e}`);
    }
}

/**
 * createMediaInformation
 * @param playSessionId - playSessionId
 * @param item - item
 * @param streamInfo - streamInfo
 * @returns media information
 */
export function createMediaInformation(
    playSessionId: string,
    item: BaseItemDto,
    streamInfo: StreamInfo
): framework.messages.MediaInformation {
    const mediaInfo = new cast.framework.messages.MediaInformation();

    mediaInfo.contentId = streamInfo.url;
    mediaInfo.contentType = streamInfo.contentType;
    mediaInfo.customData = {
        audioStreamIndex: streamInfo.audioStreamIndex,
        canClientSeek: streamInfo.canClientSeek,
        canSeek: streamInfo.canSeek,
        itemId: item.Id,
        liveStreamId: streamInfo.mediaSource?.LiveStreamId ?? null,
        mediaSourceId: streamInfo.mediaSource?.Id ?? null,
        playMethod: streamInfo.isStatic ? 'DirectStream' : 'Transcode',
        playSessionId: playSessionId,
        runtimeTicks: streamInfo.mediaSource?.RunTimeTicks ?? null,
        startPositionTicks: streamInfo.startPositionTicks ?? 0,
        subtitleStreamIndex: streamInfo.subtitleStreamIndex
    };

    mediaInfo.metadata = getMetadata(item);

    // The player assumes MPEG-TS segments unless told otherwise, so HLS
    // streams must announce their segment format or fMP4 playlists never
    // start playing.
    if (streamInfo.hlsSegmentFormat) {
        mediaInfo.hlsSegmentFormat = streamInfo.hlsSegmentFormat;
    }

    if (streamInfo.hlsVideoSegmentFormat) {
        mediaInfo.hlsVideoSegmentFormat = streamInfo.hlsVideoSegmentFormat;
    }

    mediaInfo.streamType = cast.framework.messages.StreamType.BUFFERED;
    mediaInfo.tracks = streamInfo.tracks;

    if (streamInfo.mediaSource?.RunTimeTicks) {
        mediaInfo.duration = Math.floor(
            ticksToSeconds(streamInfo.mediaSource.RunTimeTicks)
        );
    }

    // If the client actually sets startPosition:
    // if(streamInfo.startPosition)
    //     mediaInfo.customData.startPositionTicks = streamInfo.startPosition

    return mediaInfo;
}

/**
 * Boot the Cast web receiver, wire CAF listeners, and start the receiver context.
 * @param context - Optional CastReceiverContext override for dependency injection.
 * @returns Runtime handle with dispose callback for teardown.
 */
export function startReceiver(
    context: framework.CastReceiverContext = cast.framework.CastReceiverContext.getInstance()
): ReceiverRuntime {
    const playerManager = context.getPlayerManager();

    progressThrottleState = createProgressThrottleState(Date.now());
    capabilitiesServerKey = null;
    pendingBitrateDetection = null;
    lastBitrateDetect = 0;
    detectedBitrate = 0;

    window.castReceiverContext = context;
    window.playerManager = playerManager;

    PlaybackManager.setPlayerManager(playerManager);
    CommandHandler.configure(playerManager);
    PlaybackManager.resetPlaybackScope();

    enableTimeUpdateListener();
    window.addEventListener('beforeunload', onBeforeUnload);

    playerManager.addEventListener(
        cast.framework.events.EventType.BUFFERING,
        onPlayerActivity
    );
    playerManager.addEventListener(
        cast.framework.events.EventType.PLAYER_LOADING,
        onPlayerActivity
    );
    playerManager.addEventListener(
        cast.framework.events.EventType.PLAY,
        onPlayerPlay
    );
    playerManager.addEventListener(
        cast.framework.events.EventType.MEDIA_FINISHED,
        onMediaFinished
    );
    playerManager.addEventListener(
        cast.framework.events.EventType.ERROR,
        onPlayerError
    );
    playerManager.addEventListener(
        cast.framework.events.EventType.PLAYER_LOAD_COMPLETE,
        onPlayerLoadComplete
    );

    context.addCustomMessageListener(CUSTOM_MESSAGE_NAMESPACE, onCustomMessage);
    context.addEventListener(
        cast.framework.system.EventType.READY,
        onSystemReady
    );

    const controls = cast.framework.ui.Controls.getInstance();

    controls.clearDefaultSlotAssignments();
    controls.assignButton(
        cast.framework.ui.ControlsSlot.SLOT_PRIMARY_1,
        cast.framework.ui.ControlsButton.SEEK_BACKWARD_15
    );
    controls.assignButton(
        cast.framework.ui.ControlsSlot.SLOT_PRIMARY_2,
        cast.framework.ui.ControlsButton.SEEK_FORWARD_15
    );

    const options = new cast.framework.CastReceiverOptions();
    let coreEventLogger: ((event: framework.events.Event) => void) | null =
        null;

    if (!import.meta.env.PROD) {
        context.setLoggerLevel(cast.framework.LoggerLevel.DEBUG);
        options.disableIdleTimeout = true;
        options.shakaVariant = cast.framework.ShakaVariant.DEBUG;

        coreEventLogger = (event: framework.events.Event): void => {
            console.log(`Core event: ${event.type}`);
            console.log(event);
        };

        playerManager.addEventListener(
            cast.framework.events.category.CORE,
            coreEventLogger
        );
    } else {
        context.setLoggerLevel(cast.framework.LoggerLevel.NONE);
    }

    options.useShakaForHls = true;
    options.playbackConfig = new cast.framework.PlaybackConfig();
    options.playbackConfig.autoResumeDuration = 5;
    options.supportedCommands = cast.framework.messages.Command.ALL_BASIC_MEDIA;

    context.start(options);

    const dispose = (): void => {
        disableTimeUpdateListener();
        window.removeEventListener('beforeunload', onBeforeUnload);

        playerManager.removeEventListener(
            cast.framework.events.EventType.BUFFERING,
            onPlayerActivity
        );
        playerManager.removeEventListener(
            cast.framework.events.EventType.PLAYER_LOADING,
            onPlayerActivity
        );
        playerManager.removeEventListener(
            cast.framework.events.EventType.PLAY,
            onPlayerPlay
        );
        playerManager.removeEventListener(
            cast.framework.events.EventType.MEDIA_FINISHED,
            onMediaFinished
        );
        playerManager.removeEventListener(
            cast.framework.events.EventType.ERROR,
            onPlayerError
        );
        playerManager.removeEventListener(
            cast.framework.events.EventType.PLAYER_LOAD_COMPLETE,
            onPlayerLoadComplete
        );

        if (coreEventLogger) {
            playerManager.removeEventListener(
                cast.framework.events.category.CORE,
                coreEventLogger
            );
        }

        context.removeCustomMessageListener(
            CUSTOM_MESSAGE_NAMESPACE,
            onCustomMessage
        );
        context.removeEventListener(
            cast.framework.system.EventType.READY,
            onSystemReady
        );
    };

    return Object.freeze({
        context,
        dispose,
        playerManager
    });
}
