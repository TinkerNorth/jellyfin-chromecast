import type { CastRuntimePort } from '../cast/types';
import {
    isRecord,
    readFiniteNumber,
    readNonEmptyString
} from '../domain/guards';
import { getStreamByIndex, secondsToTicks } from '../domain/mediaSource';
import {
    parseDeviceProfiles,
    type ReceiverPreferences
} from '../domain/preferences';
import { computePositionTicks } from '../domain/reporting';
import type {
    PlayOptions,
    ReceiverEvent,
    ReceiverState,
    SyncPlayGroupStatus,
    WebSocketConnectionStatus
} from '../domain/state';
import type {
    GeneralCommandData,
    PlayRequestData,
    PlaystateRequestData,
    RepeatMode,
    SyncPlayCommandData,
    SyncPlayCommandType,
    SyncPlayGroupUpdateData
} from '../jellyfin/types';
import type { JellyfinWebSocketHandlers } from '../jellyfin/websocket';
import { resolveInPlaceAudioTrackId } from './castBindings';

const MAX_SEND_STRING_LENGTH = 32_768;
const MAX_SYNC_PLAY_DELAY_MS = 10_000;
const SEEK_STEP_TICKS = secondsToTicks(30);
const SYNC_PLAY_PENDING_THRESHOLD_MS = 250;

export interface WsCommandRouterDeps {
    readonly castRuntime: CastRuntimePort;
    readonly dispatch: (event: ReceiverEvent) => void;
    readonly getState: () => ReceiverState;
    readonly nowMs: () => number;
}

/**
 * Parse a finite numeric argument (number or trimmed numeric string) from an untrusted Jellyfin GeneralCommand payload.
 * @param raw - Candidate numeric argument value.
 * @returns Finite number or undefined.
 */
function parseFiniteNumberArg(raw: unknown): number | undefined {
    if (typeof raw === 'number') {
        return Number.isFinite(raw) ? raw : undefined;
    }

    if (typeof raw !== 'string' || raw.trim().length === 0) {
        return undefined;
    }

    const parsed = Number(raw);

    return Number.isFinite(parsed) ? parsed : undefined;
}

/**
 * Parse an integer argument (integer number or numeric string) from an untrusted Jellyfin GeneralCommand payload.
 * @param raw - Candidate numeric argument value.
 * @returns Truncated finite integer or undefined.
 */
function parseIntegerArg(raw: unknown): number | undefined {
    if (typeof raw === 'number') {
        return Number.isInteger(raw) ? raw : undefined;
    }

    if (typeof raw !== 'string' || raw.trim().length === 0) {
        return undefined;
    }

    const parsed = Number(raw);

    return Number.isFinite(parsed) ? Math.trunc(parsed) : undefined;
}

/**
 * Parse a preview preferences patch from either a plain object record or a JSON string.
 * @param rawPatch - Candidate patch payload from PreviewPreferences or SendString.
 * @returns Sanitized partial ReceiverPreferences patch, or null when malformed.
 */
function parsePreviewPreferencesPatch(
    rawPatch: unknown
): Partial<ReceiverPreferences> | null {
    let candidate: unknown = rawPatch;

    if (typeof rawPatch === 'string') {
        if (rawPatch.length > MAX_SEND_STRING_LENGTH) {
            return null;
        }

        try {
            candidate = JSON.parse(rawPatch);
        } catch {
            return null;
        }
    }

    if (!isRecord(candidate)) {
        return null;
    }

    return (
        parseDeviceProfiles({ preview: candidate })['preview'] ??
        Object.freeze({})
    );
}

/**
 * Parse a Jellyfin SyncPlay group state string into a lowercase SyncPlayGroupStatus.
 * @param value - Untrusted State field from SyncPlayGroupUpdate.Data.
 * @returns Normalized SyncPlayGroupStatus or undefined when unrecognized.
 */
function parseSyncPlayGroupStatus(
    value: unknown
): SyncPlayGroupStatus | undefined {
    switch (value) {
        case 'Idle':
            return 'idle';
        case 'Paused':
            return 'paused';
        case 'Playing':
            return 'playing';
        case 'Waiting':
            return 'waiting';
        default:
            return undefined;
    }
}

/**
 * Extract non-empty trimmed participant display names from an untrusted SyncPlay Participants array.
 * @param value - Untrusted Participants field from SyncPlayGroupUpdate.Data.
 * @returns Frozen array of participant names, or undefined when value is not an array.
 */
function parseSyncPlayParticipants(
    value: unknown
): readonly string[] | undefined {
    if (!Array.isArray(value)) {
        return undefined;
    }

    return Object.freeze(
        value
            .filter((entry): entry is string => typeof entry === 'string')
            .map((entry) => entry.trim())
            .filter((entry) => entry.length > 0)
    );
}

/**
 * Map a scheduled SyncPlayCommandType exhaustively to a SyncPlayCommandPending action label.
 * @param command - Incoming SyncPlayCommandType.
 * @returns Pending action ('pause' | 'seek' | 'unpause'), or null when no resync capsule applies.
 */
function resolveSyncPlayPendingAction(
    command: SyncPlayCommandType | undefined
): 'pause' | 'seek' | 'unpause' | null {
    if (command === undefined) {
        return null;
    }

    switch (command) {
        case 'Pause':
            return 'pause';
        case 'Seek':
            return 'seek';
        case 'Unpause':
            return 'unpause';
        case 'Stop':
            return null;
    }
}

/**
 * Resolve the target SyncPlay group ID for GroupJoined or StateUpdate payloads.
 * @param data - Incoming SyncPlayGroupUpdateData payload.
 * @param currentGroupId - Currently tracked SyncPlay group ID.
 * @returns Target group ID or null when update should be ignored.
 */
function resolveTargetSyncPlayGroupId(
    data: SyncPlayGroupUpdateData,
    currentGroupId: string | null
): string | null {
    const incomingGroupId = readNonEmptyString(data.GroupId) ?? null;

    if (data.Type === 'GroupJoined') {
        return incomingGroupId;
    }

    if (data.Type === 'StateUpdate') {
        return incomingGroupId ?? currentGroupId;
    }

    return null;
}

/**
 * Routes validated Jellyfin WebSocket remote-control and SyncPlay frames into ReceiverEvents,
 * managing scheduled SyncPlay command execution timers cleanly.
 */
export class WsCommandRouter {
    private readonly deps: WsCommandRouterDeps;
    private syncPlayTimer: ReturnType<typeof setTimeout> | null = null;

    /**
     * Construct a WsCommandRouter.
     * @param deps - Cast runtime, state accessor, event dispatcher, and clock function.
     */
    public constructor(deps: WsCommandRouterDeps) {
        this.deps = deps;
    }

    /**
     * Clear any pending scheduled SyncPlay command timer.
     */
    public readonly clearSyncPlayTimer = (): void => {
        if (this.syncPlayTimer !== null) {
            clearTimeout(this.syncPlayTimer);
            this.syncPlayTimer = null;
        }
    };

    /**
     * Build the JellyfinWebSocketHandlers adapter bound to this router.
     * @returns Frozen JellyfinWebSocketHandlers object.
     */
    public readonly buildHandlers = (): JellyfinWebSocketHandlers =>
        Object.freeze({
            onGeneralCommand: this.handleGeneralCommand,
            onPlay: this.handlePlay,
            onPlaystate: this.handlePlaystate,
            onStatusChange: (
                status: WebSocketConnectionStatus,
                attempt: number
            ): void => {
                this.deps.dispatch({
                    attempt,
                    status,
                    type: 'WebSocketStatusChanged'
                });
            },
            onSyncPlayCommand: this.handleSyncPlayCommand,
            onSyncPlayGroupUpdate: this.handleSyncPlayGroupUpdate
        });

    /**
     * Dispatch a Jellyfin WebSocket Playstate remote-control command exhaustively.
     * @param data - Incoming PlaystateRequestData payload.
     */
    private readonly handlePlaystate = (data: PlaystateRequestData): void => {
        if (data.Command === undefined) {
            return;
        }

        switch (data.Command) {
            case 'Stop':
                this.deps.dispatch({
                    fromNativeCaf: false,
                    type: 'StopRequested'
                });
                break;
            case 'Pause':
                this.deps.dispatch({ type: 'PauseRequested' });
                break;
            case 'Unpause':
                this.deps.dispatch({ type: 'UnpauseRequested' });
                break;
            case 'PlayPause':
                this.deps.dispatch({ type: 'PlayPauseRequested' });
                break;
            case 'NextTrack':
                this.deps.dispatch({ type: 'NextTrackRequested' });
                break;
            case 'PreviousTrack':
                this.deps.dispatch({ type: 'PreviousTrackRequested' });
                break;
            case 'Seek': {
                const seekTicks = readFiniteNumber(data.SeekPositionTicks);

                if (seekTicks !== undefined) {
                    this.deps.dispatch({
                        currentMediaTimeSec:
                            this.deps.castRuntime.getCurrentTimeSec(),
                        positionTicks: Math.max(0, seekTicks),
                        type: 'SeekRequested'
                    });
                }

                break;
            }
            case 'Rewind':
                this.dispatchRelativeSeek(-SEEK_STEP_TICKS);
                break;
            case 'FastForward':
                this.dispatchRelativeSeek(SEEK_STEP_TICKS);
                break;
        }
    };

    /**
     * Dispatch a relative seek delta in ticks clamped at zero.
     * @param deltaTicks - Positive or negative tick offset.
     */
    private dispatchRelativeSeek(deltaTicks: number): void {
        const currentMediaTimeSec = this.deps.castRuntime.getCurrentTimeSec();
        const currentTicks = computePositionTicks(
            this.deps.getState().session,
            currentMediaTimeSec
        );

        this.deps.dispatch({
            currentMediaTimeSec,
            positionTicks: Math.max(0, currentTicks + deltaTicks),
            type: 'SeekRequested'
        });
    }

    /**
     * Dispatch a Jellyfin WebSocket Play remote-control command exhaustively.
     * @param data - Incoming PlayRequestData payload.
     */
    private readonly handlePlay = (data: PlayRequestData): void => {
        if (data.PlayCommand === undefined) {
            return;
        }

        const rawItemIds: unknown = data.ItemIds;
        const items = Array.isArray(rawItemIds)
            ? rawItemIds
                  .filter(
                      (entry): entry is string =>
                          typeof entry === 'string' && entry.trim().length > 0
                  )
                  .map((Id) => Object.freeze({ Id }))
            : [];
        const [firstItem] = items;

        if (firstItem === undefined) {
            return;
        }

        const audioStreamIndex = readFiniteNumber(data.AudioStreamIndex);
        const mediaSourceId = readNonEmptyString(data.MediaSourceId);
        const startIndex = readFiniteNumber(data.StartIndex);
        const startPositionTicks = readFiniteNumber(data.StartPositionTicks);
        const subtitleStreamIndex = readFiniteNumber(data.SubtitleStreamIndex);
        const options: PlayOptions = Object.freeze({
            ...(audioStreamIndex !== undefined ? { audioStreamIndex } : {}),
            items: Object.freeze(items),
            ...(mediaSourceId !== undefined ? { mediaSourceId } : {}),
            ...(startIndex !== undefined ? { startIndex } : {}),
            ...(startPositionTicks !== undefined ? { startPositionTicks } : {}),
            ...(subtitleStreamIndex !== undefined
                ? { subtitleStreamIndex }
                : {})
        });

        switch (data.PlayCommand) {
            case 'PlayNow':
            case 'PlayNext':
            case 'PlayLast':
                this.deps.dispatch({
                    mode: data.PlayCommand,
                    options,
                    type: 'PlayRequested'
                });
                break;
            case 'PlayShuffle':
                this.deps.dispatch({
                    item: firstItem,
                    options,
                    type: 'ShuffleRequested'
                });
                break;
            case 'PlayInstantMix':
                this.deps.dispatch({
                    item: firstItem,
                    options,
                    type: 'InstantMixRequested'
                });
                break;
        }
    };

    /**
     * Validate and dispatch a sleep timer update from direct GeneralCommand or SendString tunneling.
     * @param rawMode - Candidate sleep timer mode ('off' | 'minutes' | 'end_of_item').
     * @param rawMinutes - Optional numeric or numeric-string duration in minutes.
     */
    private dispatchSleepTimerCommand(
        rawMode: unknown,
        rawMinutes: unknown
    ): void {
        if (
            rawMode === 'end_of_item' ||
            rawMode === 'minutes' ||
            rawMode === 'off'
        ) {
            const minutes = parseIntegerArg(rawMinutes);

            this.deps.dispatch({
                ...(minutes !== undefined ? { minutes } : {}),
                mode: rawMode,
                type: 'SleepTimerRequested'
            });
        }
    }

    /**
     * Validate and dispatch a subtitle timing offset update from direct GeneralCommand or SendString tunneling.
     * @param rawOffsetMs - Optional absolute subtitle offset in milliseconds.
     * @param rawDeltaMs - Optional relative subtitle offset delta in milliseconds.
     */
    private dispatchSubtitleOffsetCommand(
        rawOffsetMs: unknown,
        rawDeltaMs: unknown
    ): void {
        const deltaMs = parseFiniteNumberArg(rawDeltaMs);
        const offsetMs = parseFiniteNumberArg(rawOffsetMs);

        if (deltaMs === undefined && offsetMs === undefined) {
            return;
        }

        this.deps.dispatch({
            ...(deltaMs !== undefined ? { deltaMs } : {}),
            ...(offsetMs !== undefined ? { offsetMs } : {}),
            type: 'SetSubtitleOffsetRequested'
        });
    }

    /**
     * Validate and dispatch a preferences preview patch from direct GeneralCommand or SendString tunneling.
     * @param rawPatch - Candidate JSON string or plain object preferences patch.
     */
    private dispatchPreviewPreferencesCommand(rawPatch: unknown): void {
        const patch = parsePreviewPreferencesPatch(rawPatch);

        if (patch !== null) {
            this.deps.dispatch({
                patch,
                type: 'PreviewPreferencesRequested'
            });
        }
    }

    /**
     * Handle SetAudioStreamIndex GeneralCommand with in-place CAF audio track detection.
     * @param rawIndex - Untrusted Index argument.
     */
    private handleAudioStreamIndexCommand(rawIndex: unknown): void {
        const index = parseIntegerArg(rawIndex);

        if (index === undefined) {
            return;
        }

        const state = this.deps.getState();
        const audioStream = getStreamByIndex(
            state.session.mediaSource?.MediaStreams ?? [],
            'Audio',
            index
        );
        const inPlaceTrackId = resolveInPlaceAudioTrackId(
            this.deps.castRuntime,
            state,
            index,
            audioStream?.Language
        );

        this.deps.dispatch({
            currentMediaTimeSec: this.deps.castRuntime.getCurrentTimeSec(),
            index,
            ...(inPlaceTrackId !== undefined ? { inPlaceTrackId } : {}),
            type: 'SetAudioStreamIndexRequested'
        });
    }

    /**
     * Parse and route TinkerNorth JSON payloads tunneled inside Jellyfin GeneralCommand SendString.
     * @param rawString - Untrusted String argument.
     */
    private handleSendStringCommand(rawString: unknown): void {
        if (
            typeof rawString !== 'string' ||
            rawString.length === 0 ||
            rawString.length > MAX_SEND_STRING_LENGTH
        ) {
            return;
        }

        let parsed: unknown;

        try {
            parsed = JSON.parse(rawString);
        } catch {
            return;
        }

        if (!isRecord(parsed)) {
            return;
        }

        const command = parsed['tinkernorth'];

        if (typeof command !== 'string') {
            return;
        }

        switch (command) {
            case 'ReloadPreferences':
                this.deps.dispatch({ type: 'ReloadPreferencesRequested' });
                break;
            case 'PreviewPreferences':
                this.dispatchPreviewPreferencesCommand(parsed['patch']);
                break;
            case 'SetSleepTimer':
                this.dispatchSleepTimerCommand(
                    parsed['mode'],
                    parsed['minutes']
                );
                break;
            case 'SetSubtitleOffset':
                this.dispatchSubtitleOffsetCommand(
                    parsed['offsetMs'],
                    parsed['deltaMs']
                );
                break;
            default:
                break;
        }
    }

    /**
     * Handle SetSubtitleStreamIndex GeneralCommand.
     * @param rawIndex - Untrusted Index argument.
     */
    private handleSubtitleStreamIndexCommand(rawIndex: unknown): void {
        const index = parseIntegerArg(rawIndex);

        if (index !== undefined) {
            this.deps.dispatch({
                currentMediaTimeSec: this.deps.castRuntime.getCurrentTimeSec(),
                index,
                type: 'SetSubtitleStreamIndexRequested'
            });
        }
    }

    /**
     * Handle SetRepeatMode GeneralCommand.
     * @param rawMode - Untrusted RepeatMode argument.
     */
    private handleRepeatModeCommand(rawMode: unknown): void {
        const repeatMode: RepeatMode =
            rawMode === 'RepeatAll' || rawMode === 'RepeatOne'
                ? rawMode
                : 'RepeatNone';

        this.deps.dispatch({
            currentMediaTimeSec: this.deps.castRuntime.getCurrentTimeSec(),
            repeatMode,
            type: 'SetRepeatModeRequested'
        });
    }

    /**
     * Dispatch a Jellyfin WebSocket GeneralCommand remote-control action.
     * @param data - Incoming GeneralCommandData payload.
     */
    private readonly handleGeneralCommand = (
        data: GeneralCommandData
    ): void => {
        const commandName = data.Name;

        if (commandName === undefined) {
            return;
        }

        const rawArgs: unknown = data.Arguments;
        const args: Readonly<Record<string, unknown>> = isRecord(rawArgs)
            ? rawArgs
            : {};

        if (this.tryDispatchSimpleGeneralCommand(commandName)) {
            return;
        }

        switch (commandName) {
            case 'SetAudioStreamIndex':
                this.handleAudioStreamIndexCommand(args['Index']);
                break;
            case 'SetSubtitleStreamIndex':
                this.handleSubtitleStreamIndexCommand(args['Index']);
                break;
            case 'SetRepeatMode':
                this.handleRepeatModeCommand(args['RepeatMode']);
                break;
            case 'SetSleepTimer':
                this.dispatchSleepTimerCommand(args['mode'], args['minutes']);
                break;
            case 'SetSubtitleOffset':
                this.dispatchSubtitleOffsetCommand(
                    args['offsetMs'],
                    args['deltaMs']
                );
                break;
            case 'PreviewPreferences':
                this.dispatchPreviewPreferencesCommand(args['patch']);
                break;
            case 'SendString':
                this.handleSendStringCommand(args['String']);
                break;
            default:
                break;
        }
    };

    /**
     * Dispatch zero-argument GeneralCommands (SetShuffleQueue, ReloadPreferences, ToggleStats).
     * @param commandName - Incoming GeneralCommand name.
     * @returns True when the command was handled.
     */
    private tryDispatchSimpleGeneralCommand(commandName: string): boolean {
        switch (commandName) {
            case 'SetShuffleQueue':
                this.deps.dispatch({ type: 'ShuffleQueueRequested' });

                return true;
            case 'ReloadPreferences':
                this.deps.dispatch({ type: 'ReloadPreferencesRequested' });

                return true;
            case 'ToggleStats':
                this.deps.dispatch({ type: 'ToggleStatsRequested' });

                return true;
            default:
                return false;
        }
    }

    /**
     * Execute a parsed SyncPlay command immediately against the receiver FSM exhaustively.
     * @param data - Incoming SyncPlayCommandData payload.
     */
    private executeSyncPlayCommand(data: SyncPlayCommandData): void {
        if (data.Command === undefined) {
            return;
        }

        const rawPositionTicks = readFiniteNumber(data.PositionTicks);
        const positionTicks =
            rawPositionTicks !== undefined
                ? Math.max(0, rawPositionTicks)
                : null;

        switch (data.Command) {
            case 'Pause':
                this.deps.dispatch({ type: 'PauseRequested' });
                break;
            case 'Unpause':
                if (positionTicks !== null) {
                    this.deps.dispatch({
                        currentMediaTimeSec:
                            this.deps.castRuntime.getCurrentTimeSec(),
                        positionTicks,
                        type: 'SeekRequested'
                    });
                }

                this.deps.dispatch({ type: 'UnpauseRequested' });
                break;
            case 'Stop':
                this.deps.dispatch({
                    fromNativeCaf: false,
                    type: 'StopRequested'
                });
                break;
            case 'Seek':
                if (positionTicks !== null) {
                    this.deps.dispatch({
                        currentMediaTimeSec:
                            this.deps.castRuntime.getCurrentTimeSec(),
                        positionTicks,
                        type: 'SeekRequested'
                    });
                }

                break;
        }
    }

    /**
     * Schedule or immediately execute a SyncPlay playback directive honoring its When timestamp.
     * @param data - Incoming SyncPlayCommandData payload.
     */
    private readonly handleSyncPlayCommand = (
        data: SyncPlayCommandData
    ): void => {
        this.clearSyncPlayTimer();

        const rawWhen: unknown = data.When;
        const whenMs =
            typeof rawWhen === 'string' ? Date.parse(rawWhen) : Number.NaN;
        const currentNowMs = this.deps.nowMs();
        const rawDelayMs = Number.isFinite(whenMs) ? whenMs - currentNowMs : 0;

        if (rawDelayMs > 0) {
            const delayMs = Math.min(MAX_SYNC_PLAY_DELAY_MS, rawDelayMs);

            if (delayMs > SYNC_PLAY_PENDING_THRESHOLD_MS) {
                const pendingAction = resolveSyncPlayPendingAction(
                    data.Command
                );

                if (pendingAction !== null) {
                    this.deps.dispatch({
                        action: pendingAction,
                        type: 'SyncPlayCommandPending',
                        untilMs: currentNowMs + delayMs
                    });
                }
            }

            this.syncPlayTimer = setTimeout(() => {
                this.syncPlayTimer = null;
                this.executeSyncPlayCommand(data);
            }, delayMs);

            return;
        }

        this.executeSyncPlayCommand(data);
    };

    /**
     * Track SyncPlay group membership and state updates broadcast over the Jellyfin WebSocket.
     * @param data - Incoming SyncPlayGroupUpdateData payload.
     */
    private readonly handleSyncPlayGroupUpdate = (
        data: SyncPlayGroupUpdateData
    ): void => {
        if (data.Type === 'GroupLeft' || data.Type === 'NotInGroup') {
            this.deps.dispatch({
                groupId: null,
                type: 'SyncPlayStateChanged'
            });

            return;
        }

        const targetGroupId = resolveTargetSyncPlayGroupId(
            data,
            this.deps.getState().syncPlayGroupId
        );

        if (targetGroupId === null) {
            return;
        }

        const payload = isRecord(data.Data) ? data.Data : undefined;
        const groupName = readNonEmptyString(payload?.['GroupName']);
        const groupState = parseSyncPlayGroupStatus(payload?.['State']);
        const participants = parseSyncPlayParticipants(
            payload?.['Participants']
        );

        this.deps.dispatch({
            groupId: targetGroupId,
            ...(groupName !== undefined ? { groupName } : {}),
            ...(groupState !== undefined ? { groupState } : {}),
            ...(participants !== undefined ? { participants } : {}),
            type: 'SyncPlayStateChanged'
        });
    };
}
