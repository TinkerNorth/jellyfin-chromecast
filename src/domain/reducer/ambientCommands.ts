import { t } from '../i18n';
import { isPhotoItem } from '../mediaSource';
import {
    parseReceiverPreferences,
    type ReceiverPreferences
} from '../preferences';
import { createEmptySession } from '../reporting';
import type { ReceiverEffect, ReceiverEvent, ReceiverState } from '../state';
import {
    buildProgressPair,
    cancelErrorTimers,
    createOsdToast,
    MS_PER_MINUTE,
    OSD_STATUS_TOAST_DURATION_MS,
    pausePhoto,
    recordBreadcrumb,
    type ReduceResult,
    SLEEP_TIMER_MAX_MINUTES,
    SLEEP_TIMER_MIN_MINUTES,
    transition
} from './helpers';
import {
    buildBaseTeardownEffects,
    buildIdleResetState
} from './playbackLifecycle';

export type AmbientCommandEvent = Extract<
    ReceiverEvent,
    {
        readonly type:
            | 'BrowseItemsLoaded'
            | 'DetailsLoaded'
            | 'DetailsLoadFailed'
            | 'DisplayContentRequested'
            | 'PreferencesLoaded'
            | 'PreviewPreferencesRequested'
            | 'ReloadPreferencesRequested'
            | 'SleepTimerExpired'
            | 'SleepTimerRequested'
            | 'TelemetryUpdated'
            | 'UpdatePreferencesRequested'
            | 'WaitingBackdropLoaded';
    }
>;

const AMBIENT_COMMAND_TYPES: Readonly<
    Record<AmbientCommandEvent['type'], true>
> = Object.freeze({
    BrowseItemsLoaded: true,
    DetailsLoaded: true,
    DetailsLoadFailed: true,
    DisplayContentRequested: true,
    PreferencesLoaded: true,
    PreviewPreferencesRequested: true,
    ReloadPreferencesRequested: true,
    SleepTimerExpired: true,
    SleepTimerRequested: true,
    TelemetryUpdated: true,
    UpdatePreferencesRequested: true,
    WaitingBackdropLoaded: true
});

/**
 * Type guard identifying ambient, preference, details, telemetry, and sleep-timer events.
 * @param event - Incoming ReceiverEvent.
 * @returns True when event belongs to AmbientCommandEvent.
 */
export function isAmbientCommandEvent(
    event: ReceiverEvent
): event is AmbientCommandEvent {
    return Object.prototype.hasOwnProperty.call(
        AMBIENT_COMMAND_TYPES,
        event.type
    );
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
function handlePreferencesLoaded(
    state: ReceiverState,
    event: Extract<AmbientCommandEvent, { readonly type: 'PreferencesLoaded' }>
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

    if (state.auth !== null) {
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
function handleBrowseItemsLoaded(
    state: ReceiverState,
    event: Extract<AmbientCommandEvent, { readonly type: 'BrowseItemsLoaded' }>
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
function handleReloadPreferencesRequested(state: ReceiverState): ReduceResult {
    if (state.auth === null) {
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
function handlePreviewPreferencesRequested(
    state: ReceiverState,
    event: Extract<
        AmbientCommandEvent,
        { readonly type: 'PreviewPreferencesRequested' }
    >,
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
                changedKeys.length > 0 ? changedKeys : 'none',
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
function handleUpdatePreferencesRequested(
    state: ReceiverState,
    event: Extract<
        AmbientCommandEvent,
        { readonly type: 'UpdatePreferencesRequested' }
    >,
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
        state.auth !== null &&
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
                'prefs_updated',
                changedKeys.length > 0 ? changedKeys : 'none',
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
function handleSleepTimerRequested(
    state: ReceiverState,
    event: Extract<
        AmbientCommandEvent,
        { readonly type: 'SleepTimerRequested' }
    >,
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
function handleSleepTimerExpired(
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
            ...buildBaseTeardownEffects(state.session),
            { type: 'CancelSleepTimer' }
        ];

        if (
            state.session.itemId !== null &&
            state.session.playSessionId !== null
        ) {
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
                ...buildIdleResetState(
                    state,
                    breadcrumbs,
                    createEmptySession()
                ),
                osdToast: osd.toast,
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
function handleTelemetryUpdated(
    state: ReceiverState,
    event: Extract<AmbientCommandEvent, { readonly type: 'TelemetryUpdated' }>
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
function handleDisplayContentRequested(
    state: ReceiverState,
    event: Extract<
        AmbientCommandEvent,
        { readonly type: 'DisplayContentRequested' }
    >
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
 * Display loaded item details overlay only when idle with a matching in-flight detailsLoadingItemId request.
 * @param state - Current ReceiverState.
 * @param event - Incoming DetailsLoaded event.
 * @returns Frozen ReduceResult.
 */
function handleDetailsLoaded(
    state: ReceiverState,
    event: Extract<AmbientCommandEvent, { readonly type: 'DetailsLoaded' }>
): ReduceResult {
    if (
        state.phase !== 'idle' ||
        state.overlayIntent !== 'details' ||
        event.details.item.Id !== state.detailsLoadingItemId
    ) {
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
function handleDetailsLoadFailed(
    state: ReceiverState,
    event: Extract<AmbientCommandEvent, { readonly type: 'DetailsLoadFailed' }>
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
function handleWaitingBackdropLoaded(
    state: ReceiverState,
    event: Extract<
        AmbientCommandEvent,
        { readonly type: 'WaitingBackdropLoaded' }
    >
): ReduceResult {
    return transition({
        ...state,
        waitingBackdrop: event.backdrop
    });
}

/**
 * Exhaustive sub-dispatcher for ambient, preference, details, telemetry, and sleep-timer ReceiverEvents.
 * @param state - Current immutable ReceiverState.
 * @param event - Narrowed AmbientCommandEvent.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Frozen ReduceResult.
 */
export function reduceAmbientCommand(
    state: ReceiverState,
    event: AmbientCommandEvent,
    nowMs: number
): ReduceResult {
    switch (event.type) {
        case 'BrowseItemsLoaded':
            return handleBrowseItemsLoaded(state, event);
        case 'DetailsLoaded':
            return handleDetailsLoaded(state, event);
        case 'DetailsLoadFailed':
            return handleDetailsLoadFailed(state, event);
        case 'DisplayContentRequested':
            return handleDisplayContentRequested(state, event);
        case 'PreferencesLoaded':
            return handlePreferencesLoaded(state, event);
        case 'PreviewPreferencesRequested':
            return handlePreviewPreferencesRequested(state, event, nowMs);
        case 'ReloadPreferencesRequested':
            return handleReloadPreferencesRequested(state);
        case 'SleepTimerExpired':
            return handleSleepTimerExpired(state, nowMs);
        case 'SleepTimerRequested':
            return handleSleepTimerRequested(state, event, nowMs);
        case 'TelemetryUpdated':
            return handleTelemetryUpdated(state, event);
        case 'UpdatePreferencesRequested':
            return handleUpdatePreferencesRequested(state, event, nowMs);
        case 'WaitingBackdropLoaded':
            return handleWaitingBackdropLoaded(state, event);
    }
}
