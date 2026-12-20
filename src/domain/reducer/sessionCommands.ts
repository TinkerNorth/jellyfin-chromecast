import { resolveLocale, t } from '../i18n';
import { isPhotoItem } from '../mediaSource';
import {
    parseReceiverPreferences,
    type ReceiverPreferences
} from '../preferences';
import { createEmptyQueue, createQueue, getCurrentQueueItem } from '../queue';
import { createEmptySession } from '../reporting';
import type {
    PlayOptions,
    ReceiverEffect,
    ReceiverEvent,
    ReceiverState,
    SyncPlayUiState
} from '../state';
import {
    buildProgressPair,
    cancelErrorTimers,
    clampPlaybackRate,
    createClearedPlaybackFields,
    createOsdToast,
    maybeCloseLiveStreamEffect,
    OSD_STATUS_TOAST_DURATION_MS,
    OSD_TOAST_DURATION_MS,
    pausePhoto,
    recordBreadcrumb,
    type ReduceResult,
    transition
} from './helpers';

const MS_PER_MINUTE = 60_000;
const SLEEP_TIMER_MAX_MINUTES = 240;
const SLEEP_TIMER_MIN_MINUTES = 1;

const EMPTY_SYNC_PLAY: SyncPlayUiState = Object.freeze({
    groupId: null,
    groupName: null,
    groupState: 'idle',
    participants: Object.freeze([]),
    pendingSyncUntilMs: null
});

/**
 * Determine whether the receiver is currently in an active playback phase (playing, paused, or buffering).
 * @param phase - Current ReceiverState phase.
 * @returns True when playback is active.
 */
function isActivePlaybackPhase(phase: ReceiverState['phase']): boolean {
    return phase === 'playing' || phase === 'paused' || phase === 'buffering';
}

/**
 * Store Jellyfin auth credentials, optional overrides, clear stale auth errors, and report capabilities/fetch preferences/connect WebSocket once per server/token pair.
 * @param state - Current ReceiverState.
 * @param event - Incoming Authenticate event.
 * @returns Frozen ReduceResult.
 */
export function handleAuthenticate(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'Authenticate' }>
): ReduceResult {
    const serverKey = `${event.auth.serverAddress}|${event.auth.accessToken}`;
    const needsCapabilities = state.capabilitiesReportedKey !== serverKey;
    const clearAuthError = state.recoveryError?.kind === 'auth';
    const nextState: ReceiverState = {
        ...state,
        auth: event.auth,
        capabilitiesReportedKey: serverKey,
        ...(clearAuthError ? { errorBanner: null, recoveryError: null } : {}),
        ...(event.locale !== undefined
            ? { locale: resolveLocale(event.locale) }
            : {}),
        maxBitrateOverride:
            event.maxBitrate != null && event.maxBitrate > 0
                ? event.maxBitrate
                : state.maxBitrateOverride,
        subtitleAppearance: event.subtitleAppearance ?? state.subtitleAppearance
    };
    const effects: ReceiverEffect[] = [];

    if (needsCapabilities) {
        effects.push(
            { serverKey, type: 'ReportCapabilities' },
            { type: 'FetchPreferences' },
            {
                feedSource: state.preferences.ambientFeedSource,
                type: 'FetchBrowseItems'
            },
            { auth: event.auth, type: 'ConnectWebSocket' }
        );
    }

    if (clearAuthError) {
        effects.push(...cancelErrorTimers());
    }

    return transition(nextState, effects);
}

/**
 * Update the receiver startup boot stage, starting ambient backdrop rotation once ready if idle and authenticated.
 * @param state - Current ReceiverState.
 * @param event - Incoming BootStageChanged event.
 * @returns Frozen ReduceResult.
 */
export function handleBootStageChanged(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'BootStageChanged' }>
): ReduceResult {
    const nextState: ReceiverState = {
        ...state,
        bootStage: event.stage
    };

    if (
        event.stage === 'ready' &&
        state.auth !== null &&
        state.phase === 'idle' &&
        state.preferences.showAmbientFanart
    ) {
        return transition(nextState, [{ type: 'StartBackdropRotation' }]);
    }

    return transition(nextState);
}

/**
 * Update the formatted ambient clock string displayed on idle/waiting screens.
 * @param state - Current ReceiverState.
 * @param event - Incoming ClockTick event.
 * @returns Frozen ReduceResult.
 */
export function handleClockTick(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'ClockTick' }>
): ReduceResult {
    return transition({
        ...state,
        ambientClock: event.formattedTime
    });
}

/**
 * Determine whether any DeviceProfile-affecting receiver preference changed.
 * @param prev - Previous ReceiverPreferences.
 * @param next - Updated ReceiverPreferences.
 * @returns True when Jellyfin capabilities should be re-reported.
 */
function didProfilePreferencesChange(
    prev: ReceiverPreferences,
    next: ReceiverPreferences
): boolean {
    return (
        prev.disableDolbyVision !== next.disableDolbyVision ||
        prev.disableHevc !== next.disableHevc ||
        prev.enableAssSubtitles !== next.enableAssSubtitles ||
        prev.enableClientSubtitles !== next.enableClientSubtitles ||
        prev.enableHdr !== next.enableHdr ||
        prev.enablePgsSubtitles !== next.enablePgsSubtitles ||
        prev.enableSurroundSound !== next.enableSurroundSound ||
        prev.forceStereoDownmix !== next.forceStereoDownmix ||
        prev.maxBitrateCap !== next.maxBitrateCap ||
        prev.maxResolutionCap !== next.maxResolutionCap
    );
}

/**
 * Store loaded Jellyfin DisplayPreferences, apply buffer profile, refresh ambient browse items when authenticated, sync statsVisible, and re-report capabilities if profile overrides changed.
 * @param state - Current ReceiverState.
 * @param event - Incoming PreferencesLoaded event.
 * @returns Frozen ReduceResult.
 */
export function handlePreferencesLoaded(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'PreferencesLoaded' }>
): ReduceResult {
    const statsChanged =
        event.preferences.showStatsOverlay !==
        state.preferences.showStatsOverlay;
    const effects: ReceiverEffect[] = [
        {
            profile: event.preferences.bufferProfile,
            type: 'ApplyBufferProfile'
        }
    ];

    if (state.auth) {
        if (didProfilePreferencesChange(state.preferences, event.preferences)) {
            effects.push({
                serverKey: `${state.auth.serverAddress}|${state.auth.accessToken}`,
                type: 'ReportCapabilities'
            });
        }

        effects.push({
            feedSource: event.preferences.ambientFeedSource,
            type: 'FetchBrowseItems'
        });
    }

    return transition(
        {
            ...state,
            preferences: event.preferences,
            statsVisible: statsChanged
                ? event.preferences.showStatsOverlay
                : state.statsVisible
        },
        effects
    );
}

/**
 * Store ambient browse shelf items loaded from the user's configured Jellyfin feed source.
 * @param state - Current ReceiverState.
 * @param event - Incoming BrowseItemsLoaded event.
 * @returns Frozen ReduceResult.
 */
export function handleBrowseItemsLoaded(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'BrowseItemsLoaded' }>
): ReduceResult {
    return transition({
        ...state,
        browseItems: Object.freeze([...event.items])
    });
}

/**
 * Request a fresh Jellyfin DisplayPreferences fetch when authenticated.
 * @param state - Current ReceiverState.
 * @returns Frozen ReduceResult.
 */
export function handleReloadPreferencesRequested(
    state: ReceiverState
): ReduceResult {
    if (!state.auth) {
        return transition(state);
    }

    return transition(state, [{ type: 'FetchPreferences' }]);
}

/**
 * Apply an in-memory live preference preview without persisting, updating buffer profile or idle ambient browse shelf when changed.
 * @param state - Current ReceiverState.
 * @param event - Incoming PreviewPreferencesRequested event.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
export function handlePreviewPreferencesRequested(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'PreviewPreferencesRequested' }>,
    nowMs: number
): ReduceResult {
    const nextPrefs = parseReceiverPreferences(event.patch, state.preferences);
    const statsChanged =
        nextPrefs.showStatsOverlay !== state.preferences.showStatsOverlay;
    const effects: ReceiverEffect[] = [];

    if (nextPrefs.bufferProfile !== state.preferences.bufferProfile) {
        effects.push({
            profile: nextPrefs.bufferProfile,
            type: 'ApplyBufferProfile'
        });
    }

    if (
        state.auth !== null &&
        nextPrefs.ambientFeedSource !== state.preferences.ambientFeedSource
    ) {
        effects.push({
            feedSource: nextPrefs.ambientFeedSource,
            type: 'FetchBrowseItems'
        });
    }

    const changedKeys = Object.keys(event.patch).sort().join(',');

    return transition(
        {
            ...state,
            breadcrumbs: recordBreadcrumb(
                state,
                'prefs_preview',
                changedKeys || 'none',
                nowMs
            ),
            preferences: nextPrefs,
            statsVisible: statsChanged
                ? nextPrefs.showStatsOverlay
                : state.statsVisible
        },
        effects
    );
}

/**
 * Merge a partial preferences patch from a Cast sender, sync statsVisible, broadcast the update, and emit profile/buffer/browse effects as needed.
 * @param state - Current ReceiverState.
 * @param event - Incoming UpdatePreferencesRequested event.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
export function handleUpdatePreferencesRequested(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'UpdatePreferencesRequested' }>,
    nowMs: number
): ReduceResult {
    const nextPrefs = parseReceiverPreferences(event.patch, state.preferences);
    const statsChanged =
        nextPrefs.showStatsOverlay !== state.preferences.showStatsOverlay;
    const effects: ReceiverEffect[] = [
        {
            message: {
                preferences: nextPrefs,
                type: 'preferenceschange'
            },
            type: 'BroadcastBus'
        }
    ];

    if (
        state.auth &&
        didProfilePreferencesChange(state.preferences, nextPrefs)
    ) {
        effects.push({
            serverKey: `${state.auth.serverAddress}|${state.auth.accessToken}`,
            type: 'ReportCapabilities'
        });
    }

    if (nextPrefs.bufferProfile !== state.preferences.bufferProfile) {
        effects.push({
            profile: nextPrefs.bufferProfile,
            type: 'ApplyBufferProfile'
        });
    }

    if (
        state.auth &&
        nextPrefs.ambientFeedSource !== state.preferences.ambientFeedSource
    ) {
        effects.push({
            feedSource: nextPrefs.ambientFeedSource,
            type: 'FetchBrowseItems'
        });
    }

    const changedKeys = Object.keys(event.patch).sort().join(',');

    return transition(
        {
            ...state,
            breadcrumbs: recordBreadcrumb(
                state,
                'prefs_updated',
                changedKeys || 'none',
                nowMs
            ),
            preferences: nextPrefs,
            statsVisible: statsChanged
                ? nextPrefs.showStatsOverlay
                : state.statsVisible
        },
        effects
    );
}

/**
 * Configure, update, or cancel the receiver sleep timer and emit the matching timer effect and OSD toast.
 * @param state - Current ReceiverState.
 * @param event - Incoming SleepTimerRequested event.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
export function handleSleepTimerRequested(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'SleepTimerRequested' }>,
    nowMs: number
): ReduceResult {
    if (event.mode === 'end_of_item') {
        const osd = createOsdToast(
            'sleep',
            'violet',
            t('sleepTimerEndOfItem', state.locale),
            nowMs,
            OSD_STATUS_TOAST_DURATION_MS
        );

        return transition(
            {
                ...state,
                breadcrumbs: recordBreadcrumb(
                    state,
                    'sleep_timer',
                    'end_of_item',
                    nowMs
                ),
                osdToast: osd.toast,
                sleepTimer: Object.freeze({
                    expiresAtMs: null,
                    mode: 'end_of_item',
                    totalMinutes: null
                })
            },
            [{ type: 'CancelSleepTimer' }, osd.effect]
        );
    }

    const rawMinutes = event.minutes;

    if (
        event.mode === 'off' ||
        typeof rawMinutes !== 'number' ||
        !Number.isFinite(rawMinutes) ||
        rawMinutes <= 0
    ) {
        const osd = createOsdToast(
            'sleep',
            'frost',
            t('sleepTimerCancelled', state.locale),
            nowMs,
            OSD_STATUS_TOAST_DURATION_MS
        );

        return transition(
            {
                ...state,
                breadcrumbs: recordBreadcrumb(
                    state,
                    'sleep_timer',
                    'off',
                    nowMs
                ),
                osdToast: osd.toast,
                sleepTimer: null
            },
            [{ type: 'CancelSleepTimer' }, osd.effect]
        );
    }

    const minutes = Math.min(
        SLEEP_TIMER_MAX_MINUTES,
        Math.max(SLEEP_TIMER_MIN_MINUTES, Math.round(rawMinutes))
    );
    const delayMs = minutes * MS_PER_MINUTE;
    const osd = createOsdToast(
        'sleep',
        'violet',
        t('sleepTimerMinutes', state.locale, { minutes }),
        nowMs,
        OSD_STATUS_TOAST_DURATION_MS
    );

    return transition(
        {
            ...state,
            breadcrumbs: recordBreadcrumb(
                state,
                'sleep_timer',
                `${minutes}m`,
                nowMs
            ),
            osdToast: osd.toast,
            sleepTimer: Object.freeze({
                expiresAtMs: nowMs + delayMs,
                mode: 'minutes',
                totalMinutes: minutes
            })
        },
        [{ delayMs, type: 'ScheduleSleepTimer' }, osd.effect]
    );
}

/**
 * Handle sleep timer expiration by clearing timer state, emitting an amber OSD toast, cancelling pending loads, or pausing active playback/slideshows.
 * @param state - Current ReceiverState.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
export function handleSleepTimerExpired(
    state: ReceiverState,
    nowMs: number
): ReduceResult {
    const breadcrumbs = recordBreadcrumb(
        state,
        'sleep_timer',
        'expired',
        nowMs
    );
    const osd = createOsdToast(
        'sleep',
        'amber',
        t('sleepTimerTriggered', state.locale),
        nowMs,
        OSD_STATUS_TOAST_DURATION_MS
    );

    if (state.phase === 'loading' || state.phase === 'resolving') {
        const stopEffects: ReceiverEffect[] = [
            ...cancelErrorTimers(),
            { timerId: 'buffering', type: 'CancelOverlayTimer' },
            { timerId: 'pause_dim', type: 'CancelOverlayTimer' },
            { timerId: 'photo_slide', type: 'CancelOverlayTimer' },
            { timerId: 'photo_caption', type: 'CancelOverlayTimer' },
            { timerId: 'syncplay_resync', type: 'CancelOverlayTimer' },
            { type: 'CancelSleepTimer' },
            { type: 'StopTranscoderPing' },
            { type: 'ClearClientSubtitle' },
            { type: 'ClearFontAttachments' },
            { type: 'ClearTrickplayCache' }
        ];

        if (
            state.session.playMethod === 'Transcode' &&
            state.session.playSessionId
        ) {
            stopEffects.push({
                playSessionId: state.session.playSessionId,
                type: 'StopActiveEncodings'
            });
        }

        const closeLive = maybeCloseLiveStreamEffect(
            state.session.liveStreamId
        );

        if (closeLive) {
            stopEffects.push(closeLive);
        }

        if (state.session.itemId && state.session.playSessionId) {
            const { params, senderData } = buildProgressPair(
                state,
                state.currentMediaTimeSec
            );

            stopEffects.push({ params, senderData, type: 'ReportStopped' });
        }

        if (!isPhotoItem(state.session.item)) {
            stopEffects.push({ type: 'PlayerStop' });
        }

        if (state.auth !== null) {
            stopEffects.push({ type: 'StartBackdropRotation' });
        }

        stopEffects.push(osd.effect);

        return transition(
            {
                ...state,
                ...createClearedPlaybackFields(),
                breadcrumbs,
                loadGeneration: state.loadGeneration + 1,
                osdToast: osd.toast,
                overlayIntent: 'waiting',
                pendingItem: null,
                phase: 'idle',
                queue: createEmptyQueue(),
                session: createEmptySession(),
                sleepTimer: null
            },
            stopEffects
        );
    }

    if (state.phase === 'playing' || state.phase === 'buffering') {
        if (isPhotoItem(state.session.item)) {
            return pausePhoto(
                {
                    ...state,
                    breadcrumbs,
                    osdToast: osd.toast,
                    sleepTimer: null
                },
                nowMs,
                [{ type: 'CancelSleepTimer' }, osd.effect]
            );
        }

        return transition(
            {
                ...state,
                breadcrumbs,
                osdToast: osd.toast,
                sleepTimer: null
            },
            [{ type: 'CancelSleepTimer' }, osd.effect, { type: 'PlayerPause' }]
        );
    }

    return transition(
        {
            ...state,
            breadcrumbs,
            osdToast: osd.toast,
            sleepTimer: null
        },
        [{ type: 'CancelSleepTimer' }, osd.effect]
    );
}

/**
 * Store the latest live playback telemetry sample for diagnostics.
 * @param state - Current ReceiverState.
 * @param event - Incoming TelemetryUpdated event.
 * @returns Frozen ReduceResult.
 */
export function handleTelemetryUpdated(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'TelemetryUpdated' }>
): ReduceResult {
    return transition({
        ...state,
        telemetry: event.telemetry
    });
}

/**
 * Request item details resolution when idle, showing the details loading skeleton and clearing stale errors.
 * @param state - Current ReceiverState.
 * @param event - Incoming DisplayContentRequested event.
 * @returns Frozen ReduceResult.
 */
export function handleDisplayContentRequested(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'DisplayContentRequested' }>
): ReduceResult {
    if (state.phase !== 'idle') {
        return transition(state);
    }

    return transition(
        {
            ...state,
            detailsLoadingItemId: event.itemId,
            errorBanner: null,
            overlayIntent: 'details',
            recoveryError: null
        },
        [
            ...cancelErrorTimers(),
            { itemId: event.itemId, type: 'ResolveDetails' }
        ]
    );
}

/**
 * Display loaded item details overlay while idle with an active details overlay intent and clear the loading skeleton flag.
 * @param state - Current ReceiverState.
 * @param event - Incoming DetailsLoaded event.
 * @returns Frozen ReduceResult.
 */
export function handleDetailsLoaded(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'DetailsLoaded' }>
): ReduceResult {
    if (state.phase !== 'idle' || state.overlayIntent !== 'details') {
        return transition(state);
    }

    return transition({
        ...state,
        details: event.details,
        detailsLoadingItemId: null,
        overlayIntent: 'details'
    });
}

/**
 * Clear the matching details loading skeleton on fetch failure and revert to waiting if no details are loaded.
 * @param state - Current ReceiverState.
 * @param event - Incoming DetailsLoadFailed event.
 * @returns Frozen ReduceResult.
 */
export function handleDetailsLoadFailed(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'DetailsLoadFailed' }>
): ReduceResult {
    if (state.detailsLoadingItemId !== event.itemId) {
        return transition(state);
    }

    return transition({
        ...state,
        detailsLoadingItemId: null,
        overlayIntent: state.details === null ? 'waiting' : state.overlayIntent
    });
}

/**
 * Update the current waiting-screen backdrop state.
 * @param state - Current ReceiverState.
 * @param event - Incoming WaitingBackdropLoaded event.
 * @returns Frozen ReduceResult.
 */
export function handleWaitingBackdropLoaded(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'WaitingBackdropLoaded' }>
): ReduceResult {
    return transition({
        ...state,
        waitingBackdrop: event.backdrop
    });
}

/**
 * Respond to a sender Identify handshake by clearing errors and starting backdrops when idle, or reporting current play state.
 * @param state - Current ReceiverState.
 * @param event - Incoming IdentifyRequested event.
 * @returns Frozen ReduceResult.
 */
export function handleIdentifyRequested(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'IdentifyRequested' }>
): ReduceResult {
    if (state.phase === 'idle') {
        return transition(
            {
                ...state,
                detailsLoadingItemId: null,
                errorBanner: null,
                overlayIntent: 'waiting',
                recoveryError: null
            },
            [...cancelErrorTimers(), { type: 'StartBackdropRotation' }]
        );
    }

    if (state.phase === 'playing' || state.phase === 'paused') {
        const { params, senderData } = buildProgressPair(
            state,
            event.currentMediaTimeSec
        );

        return transition(state, [
            {
                broadcastType: 'playstatechange',
                params,
                reportToServer: false,
                senderData,
                type: 'ReportProgress'
            }
        ]);
    }

    return transition(state);
}

/**
 * Record CAF system volume updates, emit a volume OSD toast during active playback when changed, and report to senders and server when authenticated.
 * @param state - Current ReceiverState.
 * @param event - Incoming SystemVolumeChanged event.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
export function handleSystemVolumeChanged(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'SystemVolumeChanged' }>,
    nowMs: number
): ReduceResult {
    const volumeChanged =
        event.level !== state.volume.level ||
        event.muted !== state.volume.muted;
    const shouldShowToast = isActivePlaybackPhase(state.phase) && volumeChanged;
    const osd = shouldShowToast
        ? createOsdToast(
              'volume',
              'frost',
              event.muted
                  ? t('mutedBadge', state.locale)
                  : t('volumeLabel', state.locale, {
                        percent: Math.round(event.level * 100)
                    }),
              nowMs,
              OSD_TOAST_DURATION_MS
          )
        : null;
    const nextState: ReceiverState = {
        ...state,
        ...(osd ? { osdToast: osd.toast } : {}),
        volume: Object.freeze({
            level: event.level,
            muted: event.muted
        })
    };
    const effects: ReceiverEffect[] = [];

    if (nextState.auth) {
        const { params, senderData } = buildProgressPair(
            nextState,
            event.currentMediaTimeSec
        );

        effects.push({
            broadcastType: 'volumechange',
            params,
            reportToServer: Boolean(nextState.session.itemId),
            senderData,
            type: 'ReportProgress'
        });
    }

    if (osd) {
        effects.push(osd.effect);
    }

    return transition(nextState, effects);
}

/**
 * Toggle visibility of the playback diagnostics overlay.
 * @param state - Current ReceiverState.
 * @returns Frozen ReduceResult.
 */
export function handleToggleStatsRequested(state: ReceiverState): ReduceResult {
    return transition({
        ...state,
        statsVisible: !state.statsVisible
    });
}

/**
 * Update the count of connected Cast senders when a sender joins.
 * @param state - Current ReceiverState.
 * @param event - Incoming SenderConnected event.
 * @returns Frozen ReduceResult.
 */
export function handleSenderConnected(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'SenderConnected' }>
): ReduceResult {
    return transition({
        ...state,
        connectedSenderCount: Math.max(0, event.senderCount)
    });
}

/**
 * Update connected Cast sender count on disconnect and show a subtle frost OSD toast if the last controller left during active playback.
 * @param state - Current ReceiverState.
 * @param event - Incoming SenderDisconnected event.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
export function handleSenderDisconnected(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'SenderDisconnected' }>,
    nowMs: number
): ReduceResult {
    const count = Math.max(0, event.senderCount);

    if (count === 0 && isActivePlaybackPhase(state.phase)) {
        const osd = createOsdToast(
            'disconnect',
            'frost',
            t('controllerDisconnected', state.locale),
            nowMs,
            OSD_STATUS_TOAST_DURATION_MS
        );

        return transition(
            {
                ...state,
                connectedSenderCount: 0,
                osdToast: osd.toast
            },
            [osd.effect]
        );
    }

    return transition({
        ...state,
        connectedSenderCount: count
    });
}

/**
 * Track active Jellyfin SyncPlay group membership, lobby state, and emit join/leave violet OSD toasts.
 * @param state - Current ReceiverState.
 * @param event - Incoming SyncPlayStateChanged event.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
export function handleSyncPlayStateChanged(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'SyncPlayStateChanged' }>,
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
            ? event.participants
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
        const groupLabel = trimmedName || t('syncPlayLobbyTitle', state.locale);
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
 * Record an upcoming SyncPlay group command timestamp and emit a violet OSD toast for group pauses or seeks.
 * @param state - Current ReceiverState.
 * @param event - Incoming SyncPlayCommandPending event.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
export function handleSyncPlayCommandPending(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'SyncPlayCommandPending' }>,
    nowMs: number
): ReduceResult {
    if (event.action === 'unpause') {
        const delayMs = event.untilMs - nowMs;

        if (delayMs > 0) {
            return transition(
                {
                    ...state,
                    syncPlay: Object.freeze({
                        ...state.syncPlay,
                        pendingSyncUntilMs: event.untilMs
                    })
                },
                [
                    {
                        delayMs,
                        timerId: 'syncplay_resync',
                        type: 'ScheduleOverlayTimer'
                    }
                ]
            );
        }

        return transition({
            ...state,
            syncPlay: Object.freeze({
                ...state.syncPlay,
                pendingSyncUntilMs: null
            })
        });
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
            syncPlay: Object.freeze({
                ...state.syncPlay,
                pendingSyncUntilMs: event.untilMs
            })
        },
        [osd.effect]
    );
}

/**
 * Record Jellyfin WebSocket connectivity status and reconnection attempt counter.
 * @param state - Current ReceiverState.
 * @param event - Incoming WebSocketStatusChanged event.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
export function handleWebSocketStatusChanged(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'WebSocketStatusChanged' }>,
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
 * Restore transferred Cast session state (auth, preferences, queue, repeat mode, playback rate) and resume playback.
 * @param state - Current ReceiverState.
 * @param event - Incoming ResumeSessionRequested event.
 * @returns Frozen ReduceResult.
 */
export function handleResumeSessionRequested(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'ResumeSessionRequested' }>
): ReduceResult {
    const { transferState } = event;
    const serverKey = `${transferState.auth.serverAddress}|${transferState.auth.accessToken}`;
    const nextQueue = createQueue(
        transferState.queueItems,
        transferState.currentIndex
    );
    const activeItem = getCurrentQueueItem(nextQueue);
    const playbackRate = clampPlaybackRate(transferState.playbackRate);
    const startPositionTicks =
        Number.isFinite(transferState.startPositionTicks) &&
        transferState.startPositionTicks > 0
            ? Math.round(transferState.startPositionTicks)
            : 0;
    const teardownEffects: ReceiverEffect[] = [];

    if (state.session.itemId) {
        teardownEffects.push(
            { type: 'StopTranscoderPing' },
            { type: 'ClearClientSubtitle' },
            { type: 'ClearFontAttachments' },
            { type: 'ClearTrickplayCache' }
        );

        if (
            state.session.playMethod === 'Transcode' &&
            state.session.playSessionId
        ) {
            teardownEffects.push({
                playSessionId: state.session.playSessionId,
                type: 'StopActiveEncodings'
            });
        }

        const closeLive = maybeCloseLiveStreamEffect(
            state.session.liveStreamId
        );

        if (closeLive) {
            teardownEffects.push(closeLive);
        }
    }

    const baseEffects: ReceiverEffect[] = [
        ...cancelErrorTimers(),
        ...teardownEffects,
        { auth: transferState.auth, type: 'ConnectWebSocket' },
        { serverKey, type: 'ReportCapabilities' },
        {
            currentIndex: nextQueue.currentIndex,
            items: nextQueue.items,
            type: 'SyncCastQueue'
        }
    ];
    const generation = state.loadGeneration + 1;

    if (!activeItem) {
        return transition(
            {
                ...state,
                ...createClearedPlaybackFields(),
                auth: transferState.auth,
                capabilitiesReportedKey: serverKey,
                detailsLoadingItemId: null,
                loadGeneration: generation,
                pendingItem: null,
                phase: 'idle',
                playbackRate,
                preferences: transferState.preferences,
                queue: nextQueue,
                repeatMode: transferState.repeatMode,
                session: createEmptySession(),
                statsVisible: transferState.preferences.showStatsOverlay
            },
            baseEffects
        );
    }

    const resumeOptions: PlayOptions = Object.freeze({
        items: transferState.queueItems,
        startIndex: nextQueue.currentIndex,
        startPositionTicks
    });

    return transition(
        {
            ...state,
            ...createClearedPlaybackFields(),
            auth: transferState.auth,
            capabilitiesReportedKey: serverKey,
            detailsLoadingItemId: null,
            loadGeneration: generation,
            pendingItem: activeItem,
            pendingPlayOptions: resumeOptions,
            phase: 'resolving',
            playbackRate,
            preferences: transferState.preferences,
            queue: nextQueue,
            repeatMode: transferState.repeatMode,
            session: createEmptySession(),
            statsVisible: transferState.preferences.showStatsOverlay
        },
        [
            ...baseEffects,
            { type: 'StopBackdropRotation' },
            {
                generation,
                item: activeItem,
                options: resumeOptions,
                skipItemLookup: false,
                type: 'ResolvePlayback'
            }
        ]
    );
}

/**
 * Gracefully shut down the receiver with shutdown fade state, flushing keepalive stop/encoding/live-stream requests if a session is active.
 * @param state - Current ReceiverState.
 * @param event - Incoming ShutdownRequested event.
 * @returns Frozen ReduceResult returning to idle with invalidated loadGeneration.
 */
export function handleShutdownRequested(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'ShutdownRequested' }>
): ReduceResult {
    const effects: ReceiverEffect[] = [
        ...cancelErrorTimers(),
        { timerId: 'syncplay_resync', type: 'CancelOverlayTimer' },
        { type: 'CancelSleepTimer' },
        { type: 'StopBackdropRotation' },
        { type: 'StopTranscoderPing' },
        { type: 'ClearClientSubtitle' },
        { type: 'ClearFontAttachments' },
        { type: 'ClearTrickplayCache' },
        { type: 'DisconnectWebSocket' }
    ];

    if (state.session.itemId) {
        const { params, senderData } = buildProgressPair(
            state,
            event.currentMediaTimeSec
        );

        effects.push({
            keepalive: true,
            params,
            senderData,
            type: 'ReportStopped'
        });

        if (state.session.playSessionId) {
            effects.push({
                keepalive: true,
                playSessionId: state.session.playSessionId,
                type: 'StopActiveEncodings'
            });
        }
    }

    const closeLive = maybeCloseLiveStreamEffect(
        state.session.liveStreamId,
        true
    );

    if (closeLive) {
        effects.push(closeLive);
    }

    return transition(
        {
            ...state,
            ...createClearedPlaybackFields(),
            details: null,
            detailsLoadingItemId: null,
            isShuttingDown: true,
            loadGeneration: state.loadGeneration + 1,
            overlayIntent: 'waiting',
            pendingItem: null,
            phase: 'idle',
            playbackRate: 1,
            queue: createEmptyQueue(),
            session: createEmptySession(),
            sleepTimer: null,
            syncPlay: EMPTY_SYNC_PLAY,
            syncPlayGroupId: null
        },
        effects
    );
}

/**
 * Broadcast an error for an unrecognized sender command.
 * @param state - Current ReceiverState.
 * @param event - Incoming UnsupportedCommand event.
 * @returns Frozen ReduceResult.
 */
export function handleUnsupportedCommand(
    state: ReceiverState,
    event: Extract<ReceiverEvent, { type: 'UnsupportedCommand' }>
): ReduceResult {
    return transition(state, [
        {
            message: {
                message: `Unsupported command: ${event.command}`,
                type: 'error'
            },
            type: 'BroadcastBus'
        }
    ]);
}
