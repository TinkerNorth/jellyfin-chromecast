import { isAbortError } from '../domain/guards';
import { DEFAULT_RECEIVER_PREFERENCES } from '../domain/preferences';
import { buildConsoleInstallSnippet } from '../domain/settingsDiagnostics';
import { ts } from '../domain/settingsI18n';
import {
    createJellyfinClient,
    DEFAULT_REQUEST_TIMEOUT_MS,
    type FetchFn
} from '../jellyfin/client';
import { AuthController } from './settings/authController';
import { DeviceProfilesController } from './settings/deviceProfilesController';
import { DiagnosticsController } from './settings/diagnosticsController';
import { resolveSettingsElements } from './settings/elements';
import {
    buildSettingsAuthHeader,
    buildSleepTimerCommandArgs,
    buildTinkerNorthSendStringArgs,
    buildUpdatedServerConfig,
    DEFAULT_POLL_INTERVAL_MS,
    DEFAULT_QUICK_CONNECT_TIMEOUT_MS,
    diffReceiverPreferences,
    ListenerRegistry,
    LOCALE_STORAGE_KEY,
    mergeDisplayPreferencesDto,
    normalizeRemoteSessions,
    normalizeServerUrl,
    parseCastReceiverApplications,
    parseDisplayPreferencesDto,
    SettingsAppError,
    THEME_STORAGE_KEY,
    TINKERNORTH_CAST_APP_ID,
    TINKERNORTH_CAST_APP_NAME
} from './settings/helpers';
import { PreferencesController } from './settings/preferencesController';
import { RemoteDeckController } from './settings/remoteDeckController';
import {
    applySettingsLocaleToDocument,
    copyWithDocumentClipboard,
    readStoredLocale,
    readStoredTheme,
    toSettingsError
} from './settings/transport';
import type {
    ActiveRemoteSession,
    AuthMode,
    CastReceiverAppEntry,
    SettingsAppDependencies,
    SettingsAppHandle,
    SettingsAppState,
    SettingsContext,
    SettingsElements,
    SettingsRuntimeConfig,
    SettingsStore,
    StatusTone,
    ThemeMode,
    TinkerNorthSendStringPayload
} from './settings/types';

export {
    applySettingsLocaleToDocument,
    buildSettingsAuthHeader,
    buildSleepTimerCommandArgs,
    buildTinkerNorthSendStringArgs,
    buildUpdatedServerConfig,
    diffReceiverPreferences,
    LOCALE_STORAGE_KEY,
    mergeDisplayPreferencesDto,
    normalizeRemoteSessions,
    normalizeServerUrl,
    parseCastReceiverApplications,
    parseDisplayPreferencesDto,
    SettingsAppError,
    THEME_STORAGE_KEY,
    TINKERNORTH_CAST_APP_ID,
    TINKERNORTH_CAST_APP_NAME,
    type ActiveRemoteSession,
    type AuthMode,
    type CastReceiverAppEntry,
    type SettingsAppDependencies,
    type SettingsAppHandle,
    type SettingsAppState,
    type StatusTone,
    type ThemeMode,
    type TinkerNorthSendStringPayload
};

/**
 * Resolve runtime configuration defaults from injected SettingsAppDependencies.
 * @param deps - Caller-provided settings app dependencies.
 * @returns Frozen SettingsRuntimeConfig object.
 */
function buildRuntimeConfig(
    deps: SettingsAppDependencies
): SettingsRuntimeConfig {
    const { clientVersion, doc } = deps;
    const fetchFn: FetchFn =
        deps.fetchFn ??
        ((input, init): Promise<Response> => fetch(input, init));
    const copyText: (text: string) => Promise<void> =
        deps.copyText ??
        ((text: string): Promise<void> => copyWithDocumentClipboard(doc, text));

    return Object.freeze({
        clientVersion,
        consoleSnippet: buildConsoleInstallSnippet(
            TINKERNORTH_CAST_APP_ID,
            TINKERNORTH_CAST_APP_NAME
        ),
        copyText,
        createClient: deps.createClient ?? createJellyfinClient,
        doc,
        fetchFn,
        nowMs: deps.nowMs ?? ((): number => Date.now()),
        pageProtocol:
            deps.pageProtocol ?? doc.defaultView?.location.protocol ?? '',
        pollIntervalMs: deps.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS,
        quickConnectTimeoutMs:
            deps.quickConnectTimeoutMs ?? DEFAULT_QUICK_CONNECT_TIMEOUT_MS,
        requestTimeoutMs: deps.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS
    });
}

/**
 * Create the initial mutable SettingsStore state snapshot.
 * @returns Initialized SettingsStore instance.
 */
function createInitialStore(): SettingsStore {
    return {
        activeAbort: null,
        activeLocale: 'en',
        authMode: 'password',
        busy: false,
        deviceProfiles: {},
        disposed: false,
        globalPrefs: DEFAULT_RECEIVER_PREFERENCES,
        liveRemote: null,
        liveRemoteActive: false,
        loadedDto: null,
        loadedServerConfig: null,
        pageHideAttached: false,
        remoteSessionErrorKey: undefined,
        remoteSessions: Object.freeze([]),
        savedDeviceProfiles: Object.freeze({}),
        savedGlobalPrefs: DEFAULT_RECEIVER_PREFERENCES,
        selectedProfile: '',
        session: null
    };
}

/**
 * Top-level coordinator composing authentication, preferences, device profiles, live TV remote deck, and diagnostics controllers.
 */
export class SettingsAppController implements SettingsAppHandle {
    private readonly auth: AuthController;
    private readonly config: SettingsRuntimeConfig;
    private readonly diagnostics: DiagnosticsController;
    private readonly elements: SettingsElements;
    private readonly listeners = new ListenerRegistry();
    private readonly preferences: PreferencesController;
    private readonly profiles: DeviceProfilesController;
    private readonly remoteDeck: RemoteDeckController;
    private readonly state: SettingsStore = createInitialStore();

    /**
     * Mount and initialize all companion settings controllers onto deps.doc.
     * @param deps - Injected document, package version, and runtime hooks.
     */
    public constructor(deps: SettingsAppDependencies) {
        this.config = buildRuntimeConfig(deps);
        this.elements = resolveSettingsElements(this.config.doc);

        const ctx: SettingsContext = {
            addOrSelectDeviceProfile: (rawName: string): void => {
                this.profiles.addOrSelectDeviceProfile(rawName);
            },
            applyPreferencesToForm: (prefs): void => {
                this.preferences.applyPreferencesToForm(prefs);
            },
            clearConnectedSessionState: (): void => {
                this.clearConnectedSessionState();
            },
            commitCurrentFormDraft: (): boolean =>
                this.preferences.commitCurrentFormDraft(),
            config: this.config,
            elements: this.elements,
            getDisplayedPreferences: () =>
                this.preferences.getDisplayedPreferences(),
            getSavedPreferencesForActiveProfile: () =>
                this.preferences.getSavedPreferencesForActiveProfile(),
            getSelectedRemoteSession: () =>
                this.remoteDeck.getSelectedRemoteSession(),
            handleDisconnectClick: (): void => {
                this.auth.handleDisconnectClick();
            },
            isCancelled: (signal: AbortSignal): boolean =>
                this.state.disposed || signal.aborted,
            isDisposed: (): boolean => this.state.disposed,
            listeners: this.listeners,
            logoutOwnedSession: (activeSession, keepalive) =>
                this.auth.logoutOwnedSession(activeSession, keepalive),
            readPreferencesFromForm: (reportValidationError: boolean) =>
                this.preferences.readPreferencesFromForm(reportValidationError),
            refreshPreferenceDiagnostics: (): void => {
                this.preferences.refreshPreferenceDiagnostics();
            },
            releaseAbortController: (controller: AbortController): void => {
                this.releaseAbortController(controller);
            },
            renderProfileSelector: (): void => {
                this.profiles.renderProfileSelector();
            },
            renderRemoteLocaleViews: (): void => {
                this.remoteDeck.renderLocaleViews();
            },
            renderRemoteSessions: (sessions, errorKey): void => {
                this.remoteDeck.renderRemoteSessions(sessions, errorKey);
            },
            renderServerSetup: (config): void => {
                this.diagnostics.renderServerSetup(config);
            },
            reportAsyncError: (error: unknown): void => {
                this.reportAsyncError(error);
            },
            setBusy: (nextBusy: boolean): void => {
                this.setBusy(nextBusy);
            },
            showStatus: (tone: StatusTone, message: string): void => {
                this.diagnostics.showStatus(tone, message);
            },
            state: this.state,
            syncInteractiveControls: (): void => {
                this.syncInteractiveControls();
            }
        };

        this.diagnostics = new DiagnosticsController(ctx);
        this.preferences = new PreferencesController(
            ctx,
            (listElement, items) => {
                this.diagnostics.renderDiagnosticList(listElement, items);
            }
        );
        this.profiles = new DeviceProfilesController(ctx);
        this.remoteDeck = new RemoteDeckController(ctx);
        this.auth = new AuthController(ctx);

        this.initialize();
    }

    /**
     * Tear down all listeners, cancel in-flight requests, clear sensitive input fields, and reset transient UI state.
     */
    public dispose(): void {
        this.state.disposed = true;
        this.auth.detachPageHideListener();
        this.remoteDeck.cancelBackgroundRefresh();
        this.state.activeAbort?.abort();
        this.state.activeAbort = null;
        this.state.session = null;
        this.state.liveRemote = null;
        this.state.liveRemoteActive = false;
        this.state.loadedDto = null;
        this.state.loadedServerConfig = null;
        this.state.savedGlobalPrefs = DEFAULT_RECEIVER_PREFERENCES;
        this.state.savedDeviceProfiles = Object.freeze({});
        this.state.remoteSessionErrorKey = undefined;
        this.state.remoteSessions = Object.freeze([]);
        this.elements.password.value = '';
        this.elements.apiToken.value = '';
        this.elements.remoteReadOnlyNotice.remove();
        this.auth.hideQuickConnectCodeBox();
        this.diagnostics.renderDiagnosticList(
            this.elements.reachabilityResults,
            []
        );
        this.diagnostics.renderDiagnosticList(
            this.elements.preferencesDiagnostics,
            []
        );
        this.elements.mixedContentHelper.classList.add('d-none');
        this.elements.liveRemoteCard.classList.add('d-none');
        this.listeners.disposeAll();
    }

    /**
     * Return a frozen snapshot of the current companion application state.
     * @returns Frozen SettingsAppState.
     */
    public getState(): SettingsAppState {
        return Object.freeze({
            authMode: this.state.authMode,
            busy: this.state.busy,
            connected: this.state.session !== null
        });
    }

    /**
     * Render initial persisted UI state and bind all controller event listeners.
     */
    private initialize(): void {
        this.elements.consoleSnippetCode.textContent =
            this.config.consoleSnippet;
        this.diagnostics.applyTheme(readStoredTheme(this.config.doc), false);
        this.profiles.renderProfileSelector();
        this.remoteDeck.renderRemoteSessions([]);
        this.diagnostics.applyLocale(readStoredLocale(this.config.doc), false);
        this.preferences.applyPreferencesToForm(DEFAULT_RECEIVER_PREFERENCES);
        this.auth.setAuthMode('password');

        this.diagnostics.bindEvents();
        this.preferences.bindEvents();
        this.profiles.bindEvents();
        this.remoteDeck.bindEvents();
        this.auth.bindEvents();
    }

    /**
     * Synchronize disabled state on connection, server setup, preferences, and profile controls.
     */
    private syncBaseInteractiveControls(): void {
        const { elements, state } = this;
        const { busy } = state;

        elements.authModePassword.disabled = busy;
        elements.authModeQuickConnect.disabled = busy;
        elements.authModeToken.disabled = busy;
        elements.liveRemoteToggle.disabled = busy || state.session !== null;
        elements.checkReachabilityButton.disabled = busy;
        elements.connectButton.disabled = busy;
        elements.saveButton.disabled = busy;
        elements.disconnectButton.disabled = busy;
        elements.resetDefaultsButton.disabled = busy;
        elements.customAccentClearButton.disabled = busy;
        elements.installReceiverButton.disabled = busy;
        elements.removeReceiverButton.disabled = busy;
        elements.profileSelect.disabled = busy;
        elements.profileNameInput.disabled = busy;
        elements.profileAddButton.disabled = busy;
        elements.profileDeleteButton.disabled =
            busy || state.selectedProfile.length === 0;
    }

    /**
     * Synchronize disabled state on Live TV Remote Deck buttons and track/sleep selectors.
     */
    private syncRemoteInteractiveControls(): void {
        const { elements, state } = this;
        const { busy } = state;
        const selectedRemote = this.remoteDeck.getSelectedRemoteSession();
        const canRemoteControl = selectedRemote?.supportsRemoteControl === true;
        const remoteDisabled = busy || !canRemoteControl;
        const hasAudioStreams = (selectedRemote?.audioStreams.length ?? 0) > 0;
        const hasSubtitleStreams =
            (selectedRemote?.subtitleStreams.length ?? 0) > 0;

        elements.remoteSessionSelect.disabled =
            busy || state.remoteSessions.length === 0;
        elements.remoteRefreshButton.disabled = busy;
        elements.remoteDisconnectButton.disabled = busy;
        elements.remoteCreateProfileButton.disabled =
            busy || !(selectedRemote?.summary.hasDeviceName ?? false);
        elements.remotePrevButton.disabled = remoteDisabled;
        elements.remoteBackButton.disabled = remoteDisabled;
        elements.remotePlayPauseButton.disabled = remoteDisabled;
        elements.remoteStopButton.disabled = remoteDisabled;
        elements.remoteFwdButton.disabled = remoteDisabled;
        elements.remoteNextButton.disabled = remoteDisabled;
        elements.remoteAudioSelect.disabled =
            remoteDisabled || !hasAudioStreams;
        elements.remoteSubtitleSelect.disabled =
            remoteDisabled || !hasSubtitleStreams;
        elements.remoteSubOffsetBackButton.disabled = remoteDisabled;
        elements.remoteSubOffsetResetButton.disabled = remoteDisabled;
        elements.remoteSubOffsetFwdButton.disabled = remoteDisabled;
        elements.remotePreviewButton.disabled = remoteDisabled;
        elements.remoteRevertPreviewButton.disabled = remoteDisabled;
        elements.remoteReloadButton.disabled = remoteDisabled;
        elements.remoteStatsButton.disabled = remoteDisabled;
        elements.remoteSleepSelect.disabled = remoteDisabled;
        elements.remoteSleepApplyButton.disabled = remoteDisabled;
    }

    /**
     * Synchronize all interactive controls' disabled attributes with current busy, session, and remote state.
     */
    private syncInteractiveControls(): void {
        this.syncBaseInteractiveControls();
        this.syncRemoteInteractiveControls();
    }

    /**
     * Update the global busy flag and refresh all interactive control states.
     * @param nextBusy - True while an async network command is in flight.
     */
    private setBusy(nextBusy: boolean): void {
        this.state.busy = nextBusy;
        this.syncInteractiveControls();
    }

    /**
     * Clear the active AbortController and un-busy the UI when controller is still the active operation.
     * @param controller - Completed AbortController instance.
     */
    private releaseAbortController(controller: AbortController): void {
        if (!this.state.disposed && this.state.activeAbort === controller) {
            this.state.activeAbort = null;
            this.setBusy(false);
        }
    }

    /**
     * Clear all connected session state, sensitive credentials, and loaded preferences UI.
     */
    private clearConnectedSessionState(): void {
        this.auth.detachPageHideListener();
        this.remoteDeck.cancelBackgroundRefresh();
        this.state.session = null;
        this.state.liveRemote = null;
        this.state.liveRemoteActive = false;
        this.state.loadedDto = null;
        this.state.loadedServerConfig = null;
        this.state.globalPrefs = DEFAULT_RECEIVER_PREFERENCES;
        this.state.savedGlobalPrefs = DEFAULT_RECEIVER_PREFERENCES;
        this.state.deviceProfiles = {};
        this.state.savedDeviceProfiles = Object.freeze({});
        this.state.selectedProfile = '';
        this.state.remoteSessions = Object.freeze([]);
        this.elements.password.value = '';
        this.elements.apiToken.value = '';
        this.diagnostics.renderServerSetup(null);
        this.elements.liveRemoteCard.classList.add('d-none');
        this.remoteDeck.renderRemoteSessions([]);
        this.profiles.renderProfileSelector();
        this.elements.connectionSummary.textContent = '';
        this.elements.preferencesSection.classList.add('d-none');
        this.elements.profileNameInput.value = '';
        this.syncInteractiveControls();
    }

    /**
     * Surface non-abort async failures to the status banner when still mounted.
     * @param error - Unknown thrown error.
     */
    private reportAsyncError(error: unknown): void {
        if (isAbortError(error) || this.state.disposed) {
            return;
        }

        const settingsError = toSettingsError(error, this.state.activeLocale);

        if (settingsError !== null) {
            this.diagnostics.showStatus('error', settingsError.message);

            return;
        }

        this.diagnostics.showStatus(
            'error',
            ts('errServerUnreachable', this.state.activeLocale)
        );
    }
}

/**
 * Mount the dependency-injected Receiver Settings Companion UI onto a Document.
 * @param deps - Injected document, package version, and optional runtime dependencies.
 * @returns Frozen SettingsAppHandle with dispose() and state inspection.
 */
export function mountSettingsApp(
    deps: SettingsAppDependencies
): SettingsAppHandle {
    const controller = new SettingsAppController(deps);

    return Object.freeze({
        dispose: (): void => {
            controller.dispose();
        },
        getState: (): SettingsAppState => controller.getState()
    });
}
