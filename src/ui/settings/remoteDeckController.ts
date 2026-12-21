import { ts } from '../../domain/settingsI18n';
import type {
    JellyfinPlaystateCommand,
    JellyfinSessionSummary
} from '../../jellyfin/types';
import {
    buildSleepTimerCommandArgs,
    buildTinkerNorthSendStringArgs,
    EMPTY_TRACK_OPTIONS,
    normalizeRemoteSessions,
    SUBTITLE_OFFSET_STEP_MS
} from './helpers';
import type { ActiveRemoteSession, SettingsContext } from './types';

interface RemoteCommandCallbacks {
    readonly onError?: () => void;
    readonly onSuccess?: (selectedRemote: ActiveRemoteSession) => void;
}

/**
 * Controls the Live TV Remote Deck: TV discovery, playback transport, track pickers, subtitle sync, live preview, and sleep timer.
 */
export class RemoteDeckController {
    private readonly ctx: SettingsContext;

    /**
     * Construct a RemoteDeckController bound to the shared settings context.
     * @param ctx - Shared SettingsContext instance.
     */
    public constructor(ctx: SettingsContext) {
        this.ctx = ctx;
    }

    /**
     * Wire all Live TV Remote Deck buttons and select dropdowns through ListenerRegistry.
     */
    public bindEvents(): void {
        this.bindSessionAndTransportEvents();
        this.bindTrackAndActionEvents();
    }

    /**
     * Return the currently selected ActiveRemoteSession, or null when none is selected.
     * @returns Matching ActiveRemoteSession or null.
     */
    public getSelectedRemoteSession(): ActiveRemoteSession | null {
        const selectedId = this.ctx.elements.remoteSessionSelect.value;

        return (
            this.ctx.state.remoteSessions.find(
                (entry) => entry.id === selectedId
            ) ?? null
        );
    }

    /**
     * Replace the active remote session list and re-render picker options, session readout, and track selectors.
     * @param sessions - Raw JellyfinSessionSummary list from JellyfinClient.
     * @param errorNote - Optional error message displayed when no TVs are listed.
     */
    public renderRemoteSessions(
        sessions: readonly JellyfinSessionSummary[],
        errorNote?: string
    ): void {
        const { state } = this.ctx;

        state.remoteSessionErrorNote = errorNote;
        state.remoteSessions = normalizeRemoteSessions(sessions);
        this.renderRemoteSessionOptions();
        this.renderRemoteSessionInfo(errorNote);
    }

    /**
     * Re-render localized session picker tags, read-only notices, and subtitle Off option after a locale switch.
     */
    public renderLocaleViews(): void {
        this.renderRemoteSessionOptions();
        this.renderRemoteSessionInfo(this.ctx.state.remoteSessionErrorNote);
    }

    /**
     * Bind session picker, refresh, disconnect, create-profile, and transport button listeners.
     */
    private bindSessionAndTransportEvents(): void {
        const { elements, listeners } = this.ctx;

        listeners.add(elements.remoteSessionSelect, 'change', () => {
            this.renderRemoteSessionInfo();
        });
        listeners.add(elements.remoteRefreshButton, 'click', () => {
            this.handleRemoteRefreshClick();
        });
        listeners.add(elements.remoteDisconnectButton, 'click', () => {
            this.ctx.handleDisconnectClick();
        });
        listeners.add(elements.remoteCreateProfileButton, 'click', () => {
            this.handleRemoteCreateProfileClick();
        });
        listeners.add(elements.remotePrevButton, 'click', () => {
            this.runRemotePlaystateCommand(
                'PreviousTrack',
                'Skipping to previous track on Chromecast…',
                (deviceName) => `Skipped to previous track on ${deviceName}.`
            );
        });
        listeners.add(elements.remoteBackButton, 'click', () => {
            this.runRemotePlaystateCommand(
                'Rewind',
                'Rewinding 30s on Chromecast…',
                (deviceName) => `Rewound 30s on ${deviceName}.`
            );
        });
        listeners.add(elements.remotePlayPauseButton, 'click', () => {
            this.runRemotePlaystateCommand(
                'PlayPause',
                'Toggling playback on Chromecast…',
                (deviceName) => `Toggled Play / Pause on ${deviceName}.`
            );
        });
        listeners.add(elements.remoteStopButton, 'click', () => {
            this.runRemotePlaystateCommand(
                'Stop',
                'Stopping playback on Chromecast…',
                (deviceName) => `Stopped playback on ${deviceName}.`
            );
        });
        listeners.add(elements.remoteFwdButton, 'click', () => {
            this.runRemotePlaystateCommand(
                'FastForward',
                'Fast-forwarding 30s on Chromecast…',
                (deviceName) => `Fast-forwarded 30s on ${deviceName}.`
            );
        });
        listeners.add(elements.remoteNextButton, 'click', () => {
            this.runRemotePlaystateCommand(
                'NextTrack',
                'Skipping to next track on Chromecast…',
                (deviceName) => `Skipped to next track on ${deviceName}.`
            );
        });
    }

    /**
     * Bind audio/subtitle pickers, subtitle sync offset buttons, preview/reload/stats, and sleep timer controls.
     */
    private bindTrackAndActionEvents(): void {
        const { elements, listeners } = this.ctx;

        listeners.add(elements.remoteAudioSelect, 'change', () => {
            this.runRemoteTrackSwitch(
                'audio',
                elements.remoteAudioSelect.value
            );
        });
        listeners.add(elements.remoteSubtitleSelect, 'change', () => {
            this.runRemoteTrackSwitch(
                'subtitle',
                elements.remoteSubtitleSelect.value
            );
        });
        listeners.add(elements.remoteSubOffsetBackButton, 'click', () => {
            this.runRemoteCommand(
                'SendString',
                buildTinkerNorthSendStringArgs({
                    deltaMs: -SUBTITLE_OFFSET_STEP_MS,
                    tinkernorth: 'SetSubtitleOffset'
                }),
                'Adjusting subtitle sync (-0.5s) on Chromecast…',
                (deviceName) =>
                    `Shifted subtitle sync by -0.5s on ${deviceName}.`
            );
        });
        listeners.add(elements.remoteSubOffsetResetButton, 'click', () => {
            this.runRemoteCommand(
                'SendString',
                buildTinkerNorthSendStringArgs({
                    offsetMs: 0,
                    tinkernorth: 'SetSubtitleOffset'
                }),
                'Resetting subtitle sync (0.0s) on Chromecast…',
                (deviceName) => `Reset subtitle sync to 0.0s on ${deviceName}.`
            );
        });
        listeners.add(elements.remoteSubOffsetFwdButton, 'click', () => {
            this.runRemoteCommand(
                'SendString',
                buildTinkerNorthSendStringArgs({
                    deltaMs: SUBTITLE_OFFSET_STEP_MS,
                    tinkernorth: 'SetSubtitleOffset'
                }),
                'Adjusting subtitle sync (+0.5s) on Chromecast…',
                (deviceName) =>
                    `Shifted subtitle sync by +0.5s on ${deviceName}.`
            );
        });
        listeners.add(elements.remotePreviewButton, 'click', () => {
            this.handleRemotePreviewClick();
        });
        listeners.add(elements.remoteRevertPreviewButton, 'click', () => {
            this.handleRemoteRevertPreviewClick();
        });
        listeners.add(elements.remoteReloadButton, 'click', () => {
            this.runRemoteCommand(
                'SendString',
                buildTinkerNorthSendStringArgs({
                    tinkernorth: 'ReloadPreferences'
                }),
                'Applying saved preferences on Chromecast…',
                (deviceName) =>
                    `Triggered saved preference reload on ${deviceName}.`
            );
        });
        listeners.add(elements.remoteStatsButton, 'click', () => {
            this.runRemoteCommand(
                'ToggleStats',
                Object.freeze({}),
                'Toggling Nerd Stats overlay on Chromecast…',
                (deviceName) => `Toggled Nerd Stats overlay on ${deviceName}.`
            );
        });
        listeners.add(elements.remoteSleepApplyButton, 'click', () => {
            this.handleRemoteSleepApplyClick();
        });
    }

    /**
     * Format a TV session option label, appending a localized Read-only tag when remote control is unavailable.
     * @param entry - ActiveRemoteSession entry.
     * @returns Display label for the TV selector option.
     */
    private formatRemoteSessionOptionLabel(entry: ActiveRemoteSession): string {
        return entry.supportsRemoteControl
            ? entry.summary.label
            : `${entry.summary.label} — ${ts('remoteReadOnlyTag', this.ctx.state.activeLocale)}`;
    }

    /**
     * Populate the audio track dropdown for the selected remote session.
     * @param selectedRemote - Selected ActiveRemoteSession, or null.
     */
    private renderAudioTrackPicker(
        selectedRemote: ActiveRemoteSession | null
    ): void {
        const { config, elements } = this.ctx;
        const audioStreams =
            selectedRemote?.audioStreams ?? EMPTY_TRACK_OPTIONS;
        const [firstAudio] = audioStreams;

        if (selectedRemote === null || firstAudio === undefined) {
            const emptyAudio = config.doc.createElement('option');

            emptyAudio.value = '';
            emptyAudio.textContent = '—';
            elements.remoteAudioSelect.replaceChildren(emptyAudio);
            elements.remoteAudioSelect.value = '';

            return;
        }

        const audioOptions = audioStreams.map((track) => {
            const option = config.doc.createElement('option');

            option.value = String(track.index);
            option.textContent = track.displayTitle;

            return option;
        });

        elements.remoteAudioSelect.replaceChildren(...audioOptions);

        const activeAudio =
            audioStreams.find(
                (track) => track.index === selectedRemote.audioStreamIndex
            ) ??
            audioStreams.find((track) => track.isDefault) ??
            firstAudio;

        elements.remoteAudioSelect.value = String(activeAudio.index);
    }

    /**
     * Populate the subtitle track dropdown for the selected remote session.
     * @param selectedRemote - Selected ActiveRemoteSession, or null.
     */
    private renderSubtitleTrackPicker(
        selectedRemote: ActiveRemoteSession | null
    ): void {
        const { config, elements, state } = this.ctx;
        const subtitleStreams =
            selectedRemote?.subtitleStreams ?? EMPTY_TRACK_OPTIONS;
        const offOption = config.doc.createElement('option');

        offOption.value = '-1';
        offOption.setAttribute('data-i18n', 'remoteSubtitleOffOption');
        offOption.textContent = ts(
            'remoteSubtitleOffOption',
            state.activeLocale
        );

        const subtitleOptions = subtitleStreams.map((track) => {
            const option = config.doc.createElement('option');

            option.value = String(track.index);
            option.textContent = track.displayTitle;

            return option;
        });

        elements.remoteSubtitleSelect.replaceChildren(
            offOption,
            ...subtitleOptions
        );

        const activeSubtitle =
            selectedRemote !== null
                ? subtitleStreams.find(
                      (track) =>
                          track.index === selectedRemote.subtitleStreamIndex
                  )
                : undefined;

        elements.remoteSubtitleSelect.value =
            activeSubtitle !== undefined ? String(activeSubtitle.index) : '-1';
    }

    /**
     * Re-render both audio and subtitle track pickers for the currently selected TV.
     */
    private renderRemoteTrackPickers(): void {
        const selectedRemote = this.getSelectedRemoteSession();

        this.renderAudioTrackPicker(selectedRemote);
        this.renderSubtitleTrackPicker(selectedRemote);
    }

    /**
     * Render the active TV readout line, read-only banner visibility, track pickers, and button disabled states.
     * @param errorNote - Optional error guidance when no active TV is available.
     */
    private renderRemoteSessionInfo(errorNote?: string): void {
        const { elements, state } = this.ctx;
        const selectedRemote = this.getSelectedRemoteSession();

        if (selectedRemote !== null) {
            elements.remoteSessionInfo.textContent =
                selectedRemote.summary.detail;

            if (selectedRemote.supportsRemoteControl) {
                elements.remoteReadOnlyNotice.textContent = '';
                elements.remoteReadOnlyNotice.classList.add('d-none');
            } else {
                elements.remoteReadOnlyNotice.textContent = ts(
                    'remoteReadOnlyNotice',
                    state.activeLocale
                );
                elements.remoteReadOnlyNotice.classList.remove('d-none');
            }
        } else {
            elements.remoteSessionInfo.textContent =
                errorNote ??
                'Start casting with the TinkerNorth receiver on a Chromecast, then click Refresh TVs.';
            elements.remoteReadOnlyNotice.textContent = '';
            elements.remoteReadOnlyNotice.classList.add('d-none');
        }

        this.renderRemoteTrackPickers();
        this.ctx.syncInteractiveControls();
    }

    /**
     * Populate the Active Chromecast TV select dropdown preserving the previous selection when possible.
     */
    private renderRemoteSessionOptions(): void {
        const { config, elements, state } = this.ctx;
        const previousId = elements.remoteSessionSelect.value;
        const [firstSession] = state.remoteSessions;

        if (firstSession === undefined) {
            const emptyOption = config.doc.createElement('option');

            emptyOption.value = '';
            emptyOption.setAttribute('data-i18n', 'remoteNoTvsOption');
            emptyOption.textContent = ts(
                'remoteNoTvsOption',
                state.activeLocale
            );
            elements.remoteSessionSelect.replaceChildren(emptyOption);
            elements.remoteSessionSelect.value = '';

            return;
        }

        const options = state.remoteSessions.map((entry) => {
            const option = config.doc.createElement('option');

            option.value = entry.id;
            option.textContent = this.formatRemoteSessionOptionLabel(entry);

            return option;
        });

        elements.remoteSessionSelect.replaceChildren(...options);

        const stillPresent = state.remoteSessions.some(
            (entry) => entry.id === previousId
        );

        elements.remoteSessionSelect.value = stillPresent
            ? previousId
            : firstSession.id;
    }

    /**
     * Immutably update a single session entry inside state.remoteSessions.
     * @param sessionId - Target Jellyfin session ID.
     * @param updater - Transform producing the updated ActiveRemoteSession.
     */
    private updateRemoteSession(
        sessionId: string,
        updater: (entry: ActiveRemoteSession) => ActiveRemoteSession
    ): void {
        const { state } = this.ctx;

        state.remoteSessions = Object.freeze(
            state.remoteSessions.map((entry) =>
                entry.id === sessionId ? updater(entry) : entry
            )
        );
    }

    /**
     * Dispatch a Jellyfin GeneralCommand to the selected controllable TV session.
     * @param name - Jellyfin GeneralCommandType name.
     * @param args - Command Arguments record.
     * @param pendingMessage - Status banner message while in flight.
     * @param successMessage - Factory generating the completion status banner message.
     * @param callbacks - Optional onSuccess/onError hooks.
     */
    private runRemoteCommand(
        name: string,
        args: Readonly<Record<string, string>>,
        pendingMessage: string,
        successMessage: (deviceName: string) => string,
        callbacks?: RemoteCommandCallbacks
    ): void {
        const { state } = this.ctx;
        const selectedRemote = this.getSelectedRemoteSession();

        if (
            state.busy ||
            state.liveRemote === null ||
            selectedRemote?.supportsRemoteControl !== true
        ) {
            callbacks?.onError?.();

            return;
        }

        const activeRemote = state.liveRemote;
        const controller = new AbortController();

        state.activeAbort = controller;

        const { signal } = controller;

        this.ctx.setBusy(true);
        this.ctx.showStatus('info', pendingMessage);

        void (async (): Promise<void> => {
            try {
                await activeRemote.client.sendSessionCommand(
                    selectedRemote.id,
                    name,
                    args,
                    signal
                );

                if (this.ctx.isCancelled(signal)) {
                    return;
                }

                callbacks?.onSuccess?.(selectedRemote);
                this.ctx.showStatus(
                    'success',
                    successMessage(selectedRemote.summary.deviceName)
                );
            } catch (error: unknown) {
                if (!this.ctx.isDisposed()) {
                    callbacks?.onError?.();
                }

                this.ctx.reportAsyncError(error);
            } finally {
                this.ctx.releaseAbortController(controller);
            }
        })();
    }

    /**
     * Dispatch a Jellyfin Playstate transport command to the selected controllable TV session.
     * @param command - JellyfinPlaystateCommand name.
     * @param pendingMessage - Status banner message while in flight.
     * @param successMessage - Factory generating the completion status banner message.
     */
    private runRemotePlaystateCommand(
        command: JellyfinPlaystateCommand,
        pendingMessage: string,
        successMessage: (deviceName: string) => string
    ): void {
        const { state } = this.ctx;
        const selectedRemote = this.getSelectedRemoteSession();

        if (
            state.busy ||
            state.liveRemote === null ||
            selectedRemote?.supportsRemoteControl !== true
        ) {
            return;
        }

        const activeRemote = state.liveRemote;
        const controller = new AbortController();

        state.activeAbort = controller;

        const { signal } = controller;

        this.ctx.setBusy(true);
        this.ctx.showStatus('info', pendingMessage);

        void (async (): Promise<void> => {
            try {
                await activeRemote.client.sendPlaystateCommand(
                    selectedRemote.id,
                    command,
                    undefined,
                    signal
                );

                if (this.ctx.isCancelled(signal)) {
                    return;
                }

                this.ctx.showStatus(
                    'success',
                    successMessage(selectedRemote.summary.deviceName)
                );
            } catch (error: unknown) {
                this.ctx.reportAsyncError(error);
            } finally {
                this.ctx.releaseAbortController(controller);
            }
        })();
    }

    /**
     * Re-query active Chromecast sessions from Jellyfin and update the remote deck.
     */
    private handleRemoteRefreshClick(): void {
        const { state } = this.ctx;

        if (state.busy || state.liveRemote === null) {
            return;
        }

        const activeRemote = state.liveRemote;
        const controller = new AbortController();

        state.activeAbort = controller;

        const { signal } = controller;

        this.ctx.setBusy(true);
        this.ctx.showStatus('info', 'Scanning for active Chromecast TVs…');

        void (async (): Promise<void> => {
            try {
                const sessions =
                    await activeRemote.client.getActiveCastSessions(
                        signal,
                        activeRemote.userId
                    );

                if (this.ctx.isCancelled(signal)) {
                    return;
                }

                this.renderRemoteSessions(sessions);

                const count = state.remoteSessions.length;

                this.ctx.showStatus(
                    count > 0 ? 'success' : 'info',
                    count > 0
                        ? `Found ${count} active Chromecast TV${count === 1 ? '' : 's'}.`
                        : 'No active Chromecast TVs found right now.'
                );
            } catch (error: unknown) {
                this.ctx.reportAsyncError(error);
            } finally {
                this.ctx.releaseAbortController(controller);
            }
        })();
    }

    /**
     * Validate and dispatch an audio or subtitle track switch command to the active TV.
     * @param kind - Track type ('audio' | 'subtitle').
     * @param rawValue - Stringified stream index from the select element.
     */
    private runRemoteTrackSwitch(
        kind: 'audio' | 'subtitle',
        rawValue: string
    ): void {
        const index = Number(rawValue);
        const minIndex = kind === 'subtitle' ? -1 : 0;

        if (
            rawValue.length === 0 ||
            !Number.isInteger(index) ||
            index < minIndex
        ) {
            this.renderRemoteTrackPickers();

            return;
        }

        const commandName =
            kind === 'audio' ? 'SetAudioStreamIndex' : 'SetSubtitleStreamIndex';

        this.runRemoteCommand(
            commandName,
            Object.freeze({ Index: String(index) }),
            kind === 'audio'
                ? 'Switching audio track on Chromecast…'
                : 'Switching subtitle track on Chromecast…',
            (deviceName) => {
                if (kind === 'audio') {
                    return `Switched audio track on ${deviceName}.`;
                }

                return index === -1
                    ? `Disabled subtitles on ${deviceName}.`
                    : `Switched subtitle track on ${deviceName}.`;
            },
            {
                onError: (): void => {
                    this.renderRemoteTrackPickers();
                },
                onSuccess: (selectedRemote): void => {
                    this.updateRemoteSession(selectedRemote.id, (entry) =>
                        Object.freeze(
                            kind === 'audio'
                                ? { ...entry, audioStreamIndex: index }
                                : { ...entry, subtitleStreamIndex: index }
                        )
                    );
                    this.renderRemoteTrackPickers();
                }
            }
        );
    }

    /**
     * Validate the current form draft and push a live PreviewPreferences patch to the selected TV.
     */
    private handleRemotePreviewClick(): void {
        const { state } = this.ctx;
        const selectedRemote = this.getSelectedRemoteSession();

        if (
            state.busy ||
            state.liveRemote === null ||
            selectedRemote?.supportsRemoteControl !== true
        ) {
            return;
        }

        const draft = this.ctx.readPreferencesFromForm(true);

        if (draft === null) {
            return;
        }

        this.runRemoteCommand(
            'SendString',
            buildTinkerNorthSendStringArgs({
                patch: draft,
                tinkernorth: 'PreviewPreferences'
            }),
            'Pushing live preview to Chromecast…',
            (deviceName) => `Pushed live preview to ${deviceName}.`
        );
    }

    /**
     * Revert unsaved live preview edits on the TV and restore saved form preferences locally.
     */
    private handleRemoteRevertPreviewClick(): void {
        const { state } = this.ctx;

        this.runRemoteCommand(
            'SendString',
            buildTinkerNorthSendStringArgs({
                tinkernorth: 'ReloadPreferences'
            }),
            'Reverting preview and reloading saved preferences on Chromecast…',
            (deviceName) =>
                `Reverted preview and reloaded saved preferences on ${deviceName}.`,
            {
                onSuccess: (): void => {
                    state.globalPrefs = state.savedGlobalPrefs;
                    state.deviceProfiles = { ...state.savedDeviceProfiles };

                    if (
                        state.selectedProfile.length > 0 &&
                        !Object.prototype.hasOwnProperty.call(
                            state.deviceProfiles,
                            state.selectedProfile
                        )
                    ) {
                        state.selectedProfile = '';
                    }

                    this.ctx.renderProfileSelector();
                    this.ctx.applyPreferencesToForm(
                        this.ctx.getSavedPreferencesForActiveProfile()
                    );
                }
            }
        );
    }

    /**
     * Apply the chosen sleep timer setting to the selected Chromecast TV.
     */
    private handleRemoteSleepApplyClick(): void {
        const selection = this.ctx.elements.remoteSleepSelect.value;
        const args = buildSleepTimerCommandArgs(selection);

        this.runRemoteCommand(
            'SendString',
            args,
            'Updating sleep timer on Chromecast…',
            (deviceName) => {
                if (selection === 'off') {
                    return `Cancelled sleep timer on ${deviceName}.`;
                }

                if (selection === 'end_of_item') {
                    return `Set sleep timer to End of Item on ${deviceName}.`;
                }

                return `Set ${selection}-minute sleep timer on ${deviceName}.`;
            }
        );
    }

    /**
     * Create or select a per-device profile matching the currently active Chromecast TV name.
     */
    private handleRemoteCreateProfileClick(): void {
        const selectedRemote = this.getSelectedRemoteSession();

        if (selectedRemote?.summary.hasDeviceName !== true) {
            return;
        }

        this.ctx.elements.profileNameInput.value =
            selectedRemote.summary.deviceName;
        this.ctx.addOrSelectDeviceProfile(selectedRemote.summary.deviceName);
    }
}
