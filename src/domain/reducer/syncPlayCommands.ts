import { t } from '../i18n';
import type {
    ReceiverEffect,
    ReceiverEvent,
    ReceiverState,
    SyncPlayUiState
} from '../state';
import {
    createOsdToast,
    OSD_STATUS_TOAST_DURATION_MS,
    recordBreadcrumb,
    type ReduceResult,
    transition
} from './helpers';

export type SyncPlayCommandEvent = Extract<
    ReceiverEvent,
    {
        readonly type:
            | 'SyncPlayCommandPending'
            | 'SyncPlayStateChanged'
            | 'WebSocketStatusChanged';
    }
>;

const SYNC_PLAY_COMMAND_TYPES: Readonly<
    Record<SyncPlayCommandEvent['type'], true>
> = Object.freeze({
    SyncPlayCommandPending: true,
    SyncPlayStateChanged: true,
    WebSocketStatusChanged: true
});

/**
 * Type guard identifying SyncPlay and Jellyfin WebSocket status ReceiverEvents.
 * @param event - Incoming ReceiverEvent.
 * @returns True when event belongs to SyncPlayCommandEvent.
 */
export function isSyncPlayCommandEvent(
    event: ReceiverEvent
): event is SyncPlayCommandEvent {
    return Object.prototype.hasOwnProperty.call(
        SYNC_PLAY_COMMAND_TYPES,
        event.type
    );
}

/**
 * Track active Jellyfin SyncPlay group membership, lobby state, and emit join/leave violet OSD toasts.
 * @param state - Current ReceiverState.
 * @param event - Incoming SyncPlayStateChanged event.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
function handleSyncPlayStateChanged(
    state: ReceiverState,
    event: Extract<
        SyncPlayCommandEvent,
        { readonly type: 'SyncPlayStateChanged' }
    >,
    nowMs: number
): ReduceResult {
    const prevGroupId = state.syncPlayGroupId;
    const groupId = event.groupId;
    const nextGroupName =
        groupId !== null ? (event.groupName ?? state.syncPlay.groupName) : null;
    const nextGroupState =
        groupId !== null
            ? (event.groupState ?? state.syncPlay.groupState)
            : 'idle';
    const nextParticipants =
        groupId !== null
            ? event.participants !== undefined
                ? Object.freeze([...event.participants])
                : state.syncPlay.participants
            : Object.freeze([]);
    const nextPendingSyncUntilMs =
        groupId !== null ? state.syncPlay.pendingSyncUntilMs : null;
    const nextSyncPlay: SyncPlayUiState = Object.freeze({
        groupId,
        groupName: nextGroupName,
        groupState: nextGroupState,
        participants: nextParticipants,
        pendingSyncUntilMs: nextPendingSyncUntilMs
    });
    const baseState: ReceiverState = {
        ...state,
        syncPlay: nextSyncPlay,
        syncPlayGroupId: groupId
    };

    if (prevGroupId !== groupId && groupId !== null) {
        const trimmedName = nextGroupName?.trim() ?? '';
        const groupLabel =
            trimmedName.length > 0
                ? trimmedName
                : t('syncPlayLobbyTitle', state.locale);
        const osd = createOsdToast(
            'syncplay',
            'violet',
            t('syncPlayJoined', state.locale, { name: groupLabel }),
            nowMs,
            OSD_STATUS_TOAST_DURATION_MS
        );

        return transition({ ...baseState, osdToast: osd.toast }, [osd.effect]);
    }

    if (prevGroupId !== null && groupId === null) {
        const osd = createOsdToast(
            'syncplay',
            'violet',
            t('syncPlayLeft', state.locale),
            nowMs,
            OSD_STATUS_TOAST_DURATION_MS
        );

        return transition({ ...baseState, osdToast: osd.toast }, [
            { timerId: 'syncplay_resync', type: 'CancelOverlayTimer' },
            osd.effect
        ]);
    }

    return transition(baseState);
}

/**
 * Record an upcoming SyncPlay group command timestamp, schedule the syncplay_resync timer whenever future, and emit violet OSD toasts for pause/seek.
 * @param state - Current ReceiverState.
 * @param event - Incoming SyncPlayCommandPending event.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
function handleSyncPlayCommandPending(
    state: ReceiverState,
    event: Extract<
        SyncPlayCommandEvent,
        { readonly type: 'SyncPlayCommandPending' }
    >,
    nowMs: number
): ReduceResult {
    const delayMs = event.untilMs - nowMs;
    const resyncEffect: ReceiverEffect | null =
        delayMs > 0
            ? {
                  delayMs,
                  timerId: 'syncplay_resync',
                  type: 'ScheduleOverlayTimer'
              }
            : null;
    const nextSyncPlay = Object.freeze({
        ...state.syncPlay,
        pendingSyncUntilMs: delayMs > 0 ? event.untilMs : null
    });

    if (event.action === 'unpause') {
        return transition(
            {
                ...state,
                syncPlay: nextSyncPlay
            },
            resyncEffect !== null ? [resyncEffect] : []
        );
    }

    const label =
        event.action === 'pause'
            ? t('syncPlayPausedByGroup', state.locale)
            : t('syncPlaySeekedByGroup', state.locale);
    const osd = createOsdToast(
        'syncplay',
        'violet',
        label,
        nowMs,
        OSD_STATUS_TOAST_DURATION_MS
    );

    return transition(
        {
            ...state,
            osdToast: osd.toast,
            syncPlay: nextSyncPlay
        },
        resyncEffect !== null ? [osd.effect, resyncEffect] : [osd.effect]
    );
}

/**
 * Record Jellyfin WebSocket connectivity status and reconnection attempt counter.
 * @param state - Current ReceiverState.
 * @param event - Incoming WebSocketStatusChanged event.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
function handleWebSocketStatusChanged(
    state: ReceiverState,
    event: Extract<
        SyncPlayCommandEvent,
        { readonly type: 'WebSocketStatusChanged' }
    >,
    nowMs: number
): ReduceResult {
    const attempt = Math.max(0, event.attempt);
    const detail = attempt > 0 ? `${event.status} (#${attempt})` : event.status;

    return transition({
        ...state,
        breadcrumbs: recordBreadcrumb(state, 'ws', detail, nowMs),
        wsReconnectAttempt: attempt,
        wsStatus: event.status
    });
}

/**
 * Exhaustive sub-dispatcher for SyncPlay and WebSocket status ReceiverEvents.
 * @param state - Current immutable ReceiverState.
 * @param event - Narrowed SyncPlayCommandEvent.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
export function reduceSyncPlayCommand(
    state: ReceiverState,
    event: SyncPlayCommandEvent,
    nowMs: number
): ReduceResult {
    switch (event.type) {
        case 'SyncPlayCommandPending':
            return handleSyncPlayCommandPending(state, event, nowMs);
        case 'SyncPlayStateChanged':
            return handleSyncPlayStateChanged(state, event, nowMs);
        case 'WebSocketStatusChanged':
            return handleWebSocketStatusChanged(state, event, nowMs);
    }
}
