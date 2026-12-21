import type { SupportedLocale } from '../../domain/i18n';
import type {
    DeviceProfileMap,
    LoaderStyleId,
    ReceiverPreferences,
    TvThemeId
} from '../../domain/preferences';
import type { RemoteSessionDisplay } from '../../domain/settingsDiagnostics';
import type { SettingsMessageKey } from '../../domain/settingsI18n';
import type {
    createJellyfinClient,
    FetchFn,
    JellyfinClient
} from '../../jellyfin/client';
import type {
    DisplayPreferencesDto,
    JellyfinSessionSummary,
    JellyfinSessionTrackOption
} from '../../jellyfin/types';
import type { ListenerRegistry } from './helpers';

export type AuthMode = 'password' | 'quickconnect' | 'token';

export type StatusTone = 'error' | 'info' | 'success';

export type ThemeMode = 'dark' | 'light' | 'system';

export type TinkerNorthSendStringPayload =
    | Readonly<{
          patch: Partial<ReceiverPreferences>;
          tinkernorth: 'PreviewPreferences';
      }>
    | Readonly<{
          tinkernorth: 'ReloadPreferences';
      }>
    | Readonly<{
          minutes: number;
          mode: 'minutes';
          tinkernorth: 'SetSleepTimer';
      }>
    | Readonly<{
          mode: 'end_of_item' | 'off';
          tinkernorth: 'SetSleepTimer';
      }>
    | Readonly<{
          deltaMs?: number;
          offsetMs?: number;
          tinkernorth: 'SetSubtitleOffset';
      }>;

export interface CastReceiverAppEntry {
    readonly Id: string;
    readonly Name: string;
}

export interface SettingsAppDependencies {
    readonly clientVersion: string;
    readonly copyText?: (text: string) => Promise<void>;
    readonly createClient?: typeof createJellyfinClient;
    readonly doc: Document;
    readonly fetchFn?: FetchFn;
    readonly nowMs?: () => number;
    readonly pageProtocol?: string;
    readonly pollIntervalMs?: number;
    readonly quickConnectTimeoutMs?: number;
    readonly requestTimeoutMs?: number;
}

export interface SettingsAppState {
    readonly authMode: AuthMode;
    readonly busy: boolean;
    readonly connected: boolean;
}

export interface SettingsAppHandle {
    readonly dispose: () => void;
    readonly getState: () => SettingsAppState;
}

export interface ConnectedSession {
    readonly accessToken: string;
    readonly isAdmin: boolean;
    readonly ownsSession: boolean;
    readonly serverUrl: string;
    readonly userId: string;
    readonly userName: string;
}

export interface LiveRemoteHandle {
    readonly client: JellyfinClient;
    readonly userId: string;
}

export interface ActiveRemoteSession {
    readonly audioStreamIndex: number | null;
    readonly audioStreams: readonly JellyfinSessionTrackOption[];
    readonly id: string;
    readonly positionTicks: number | null;
    readonly runtimeTicks: number | null;
    readonly subtitleStreamIndex: number | null;
    readonly subtitleStreams: readonly JellyfinSessionTrackOption[];
    readonly summary: RemoteSessionDisplay;
    readonly supportsRemoteControl: boolean;
}

export interface HttpFetchConfig {
    readonly fetchFn: FetchFn;
    readonly requestTimeoutMs: number;
}

export interface SettingsRuntimeConfig extends HttpFetchConfig {
    readonly clientVersion: string;
    readonly consoleSnippet: string;
    readonly copyText: (text: string) => Promise<void>;
    readonly createClient: typeof createJellyfinClient;
    readonly doc: Document;
    readonly nowMs: () => number;
    readonly pageProtocol: string;
    readonly pollIntervalMs: number;
    readonly quickConnectTimeoutMs: number;
}

export interface SettingsElements {
    readonly accentSwatchButtons: readonly HTMLButtonElement[];
    readonly ambientClock24h: HTMLInputElement;
    readonly ambientFeedSourceSelect: HTMLSelectElement;
    readonly ambientMinimalMode: HTMLInputElement;
    readonly ambientRotationSecSelect: HTMLSelectElement;
    readonly apiToken: HTMLInputElement;
    readonly authModePassword: HTMLButtonElement;
    readonly authModeQuickConnect: HTMLButtonElement;
    readonly authModeToken: HTMLButtonElement;
    readonly autoPlayNext: HTMLInputElement;
    readonly autoSkipIntro: HTMLInputElement;
    readonly autoSkipOutro: HTMLInputElement;
    readonly autoSkipRecap: HTMLInputElement;
    readonly bufferProfileSelect: HTMLSelectElement;
    readonly checkReachabilityButton: HTMLButtonElement;
    readonly codecBadgeDurationSelect: HTMLSelectElement;
    readonly connectButton: HTMLButtonElement;
    readonly connectionForm: HTMLFormElement;
    readonly connectionSummary: HTMLElement;
    readonly consoleSnippetCode: HTMLElement;
    readonly copySnippetButton: HTMLButtonElement;
    readonly customAccentClearButton: HTMLButtonElement;
    readonly customAccentHexInput: HTMLInputElement;
    readonly customAccentPicker: HTMLInputElement;
    readonly customBitrateInput: HTMLInputElement;
    readonly customBitrateRow: HTMLElement;
    readonly disableDolbyVision: HTMLInputElement;
    readonly disableHevc: HTMLInputElement;
    readonly disconnectButton: HTMLButtonElement;
    readonly enableAssSubtitles: HTMLInputElement;
    readonly enableCinemaIntros: HTMLInputElement;
    readonly enableClientSubtitles: HTMLInputElement;
    readonly enableHdr: HTMLInputElement;
    readonly enablePgsSubtitles: HTMLInputElement;
    readonly enableSurroundSound: HTMLInputElement;
    readonly forceStereoDownmix: HTMLInputElement;
    readonly installReceiverButton: HTMLButtonElement;
    readonly liveRemoteCard: HTMLElement;
    readonly liveRemoteToggle: HTMLInputElement;
    readonly loaderRadios: Readonly<Record<LoaderStyleId, HTMLInputElement>>;
    readonly lyricsFontSizeSelect: HTMLSelectElement;
    readonly maxBitrateSelect: HTMLSelectElement;
    readonly maxResolutionCapSelect: HTMLSelectElement;
    readonly mixedContentHelper: HTMLElement;
    readonly password: HTMLInputElement;
    readonly passwordFields: HTMLElement;
    readonly pauseDimDelaySelect: HTMLSelectElement;
    readonly pauseHudStyleSelect: HTMLSelectElement;
    readonly photoKenBurns: HTMLInputElement;
    readonly photoSlideshowSecSelect: HTMLSelectElement;
    readonly preferencesDiagnostics: HTMLUListElement;
    readonly preferencesForm: HTMLFormElement;
    readonly preferencesHeading: HTMLElement;
    readonly preferencesSection: HTMLElement;
    readonly profileAddButton: HTMLButtonElement;
    readonly profileDeleteButton: HTMLButtonElement;
    readonly profileNameInput: HTMLInputElement;
    readonly profileScopeNote: HTMLElement;
    readonly profileSelect: HTMLSelectElement;
    readonly quickConnectCancelButton: HTMLButtonElement;
    readonly quickConnectCode: HTMLElement;
    readonly quickConnectCodeBox: HTMLElement;
    readonly quickConnectFields: HTMLElement;
    readonly quickConnectStatus: HTMLElement;
    readonly reachabilityResults: HTMLUListElement;
    readonly remoteAudioSelect: HTMLSelectElement;
    readonly remoteBackButton: HTMLButtonElement;
    readonly remoteCreateProfileButton: HTMLButtonElement;
    readonly remoteDisconnectButton: HTMLButtonElement;
    readonly remoteFwdButton: HTMLButtonElement;
    readonly remoteInfoBar: HTMLElement;
    readonly remoteNextButton: HTMLButtonElement;
    readonly remotePlayPauseButton: HTMLButtonElement;
    readonly remotePrevButton: HTMLButtonElement;
    readonly remotePreviewButton: HTMLButtonElement;
    readonly remoteReadOnlyNotice: HTMLDivElement;
    readonly remoteRefreshButton: HTMLButtonElement;
    readonly remoteReloadButton: HTMLButtonElement;
    readonly remoteRevertPreviewButton: HTMLButtonElement;
    readonly remoteSessionInfo: HTMLElement;
    readonly remoteSessionSelect: HTMLSelectElement;
    readonly remoteSleepApplyButton: HTMLButtonElement;
    readonly remoteSleepSelect: HTMLSelectElement;
    readonly remoteStatsButton: HTMLButtonElement;
    readonly remoteStopButton: HTMLButtonElement;
    readonly remoteSubOffsetBackButton: HTMLButtonElement;
    readonly remoteSubOffsetFwdButton: HTMLButtonElement;
    readonly remoteSubOffsetResetButton: HTMLButtonElement;
    readonly remoteSubtitleSelect: HTMLSelectElement;
    readonly removeReceiverButton: HTMLButtonElement;
    readonly resetDefaultsButton: HTMLButtonElement;
    readonly saveButton: HTMLButtonElement;
    readonly serverSetupList: HTMLElement;
    readonly serverSetupSection: HTMLElement;
    readonly serverSetupStatus: HTMLElement;
    readonly serverUrl: HTMLInputElement;
    readonly settingsLocaleSelect: HTMLSelectElement;
    readonly showAmbientDate: HTMLInputElement;
    readonly showAmbientFanart: HTMLInputElement;
    readonly showCodecBadges: HTMLInputElement;
    readonly showMusicVisualizer: HTMLInputElement;
    readonly showOsdToasts: HTMLInputElement;
    readonly showStatsOverlay: HTMLInputElement;
    readonly showUpNext: HTMLInputElement;
    readonly statusBanner: HTMLElement;
    readonly subtitleBgOpacitySelect: HTMLSelectElement;
    readonly subtitleEdgeStyleSelect: HTMLSelectElement;
    readonly subtitleFontSizeSelect: HTMLSelectElement;
    readonly subtitleHdrDimming: HTMLInputElement;
    readonly subtitleOverrideControls: HTMLElement;
    readonly subtitleOverrideModeSelect: HTMLSelectElement;
    readonly subtitleTextColorSelect: HTMLSelectElement;
    readonly subtitleVerticalOffsetSelect: HTMLSelectElement;
    readonly themeModeDark: HTMLButtonElement;
    readonly themeModeLight: HTMLButtonElement;
    readonly themeModeSystem: HTMLButtonElement;
    readonly tokenFields: HTMLElement;
    readonly tvThemeRadios: Readonly<Record<TvThemeId, HTMLInputElement>>;
    readonly uiScaleSelect: HTMLSelectElement;
    readonly upNextWindowSecSelect: HTMLSelectElement;
    readonly username: HTMLInputElement;
}

export interface SettingsStore {
    activeAbort: AbortController | null;
    activeLocale: SupportedLocale;
    authMode: AuthMode;
    busy: boolean;
    deviceProfiles: Record<string, Partial<ReceiverPreferences>>;
    disposed: boolean;
    globalPrefs: ReceiverPreferences;
    liveRemote: LiveRemoteHandle | null;
    liveRemoteActive: boolean;
    loadedDto: DisplayPreferencesDto | null;
    loadedServerConfig: Readonly<Record<string, unknown>> | null;
    pageHideAttached: boolean;
    remoteSessionErrorKey: SettingsMessageKey | undefined;
    remoteSessions: readonly ActiveRemoteSession[];
    savedDeviceProfiles: DeviceProfileMap;
    savedGlobalPrefs: ReceiverPreferences;
    selectedProfile: string;
    session: ConnectedSession | null;
}

export interface SettingsContext {
    readonly addOrSelectDeviceProfile: (rawName: string) => void;
    readonly applyPreferencesToForm: (prefs: ReceiverPreferences) => void;
    readonly clearConnectedSessionState: () => void;
    readonly commitCurrentFormDraft: () => boolean;
    readonly config: SettingsRuntimeConfig;
    readonly elements: SettingsElements;
    readonly getDisplayedPreferences: () => ReceiverPreferences;
    readonly getSavedPreferencesForActiveProfile: () => ReceiverPreferences;
    readonly getSelectedRemoteSession: () => ActiveRemoteSession | null;
    readonly handleDisconnectClick: () => void;
    readonly isCancelled: (signal: AbortSignal) => boolean;
    readonly isDisposed: () => boolean;
    readonly listeners: ListenerRegistry;
    readonly logoutOwnedSession: (
        activeSession: ConnectedSession,
        keepalive?: boolean
    ) => Promise<void>;
    readonly readPreferencesFromForm: (
        reportValidationError: boolean
    ) => ReceiverPreferences | null;
    readonly refreshPreferenceDiagnostics: () => void;
    readonly releaseAbortController: (controller: AbortController) => void;
    readonly renderProfileSelector: () => void;
    readonly renderRemoteLocaleViews: () => void;
    readonly renderRemoteSessions: (
        sessions: readonly JellyfinSessionSummary[],
        errorKey?: SettingsMessageKey
    ) => void;
    readonly renderServerSetup: (
        config: Readonly<Record<string, unknown>> | null
    ) => void;
    readonly reportAsyncError: (error: unknown) => void;
    readonly setBusy: (nextBusy: boolean) => void;
    readonly showStatus: (tone: StatusTone, message: string) => void;
    readonly state: SettingsStore;
    readonly syncInteractiveControls: () => void;
}
