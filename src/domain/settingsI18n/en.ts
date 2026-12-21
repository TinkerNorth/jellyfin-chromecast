export const SETTINGS_EN_MESSAGES = Object.freeze({
    ambientDateDesc:
        'Display a localized short date beneath the idle screen clock.',
    ambientDateTitle: 'Show date below ambient clock',
    apiTokenLabel: 'Jellyfin User Access Token',
    authModeLabel: 'Authentication method',
    authModePassword: 'Username & Password',
    authModeQuickConnect: 'Quick Connect',
    authModeToken: 'Access Token',
    checkReachabilityButton: 'Check Cast Reachability',
    connectButton: 'Connect & Load Settings',
    connectHeading: 'Connect to Jellyfin',
    customAccentDefault: 'Theme Default',
    customAccentDesc:
        'Override the active theme accent across progress bars, focus rings, and overlays.',
    customAccentHexLabel: 'Custom Hex Color',
    customAccentLabel: 'Custom Accent Color',
    diagCorsReachable:
        'Server reachable from this browser with CORS enabled ({label}).',
    diagHttpsEnabled:
        'HTTPS transport enabled (verify your certificate is publicly trusted, not self-signed).',
    diagInvalidServerUrl:
        'Enter a valid http:// or https:// Jellyfin server URL.',
    diagLocalHostname:
        'Local hostnames may fail on Chromecast because Google Cast uses hardcoded Google DNS (8.8.8.8). Use a LAN IP or public domain.',
    diagLoopbackAddress:
        'Chromecast cannot reach localhost or loopback addresses. Use your server LAN IP or domain name instead.',
    diagMixedContentBlocked:
        'This HTTPS page cannot call an http:// server (browser mixed-content block). Use the Jellyfin Web Console snippet below or switch your server to HTTPS.',
    diagPlainHttp:
        'Plain HTTP is unencrypted on your LAN; trusted HTTPS is recommended for full Chromecast compatibility.',
    diagPrefClientSubsDisabled:
        'Client-side canvas subtitles are disabled; ASS/SSA and PGS tracks will fall back to server burn-in.',
    diagPrefFastBufferUncapped:
        'Fast Startup buffer with no bitrate cap may stall on high-bitrate 4K streams over Wi-Fi.',
    diagPrefHdrDisabledDv:
        'HDR playback is disabled, so Dolby Vision is already disabled.',
    diagPrefStereoOverridesSurround:
        'Force Stereo Downmix overrides Surround Sound passthrough — audio will be limited to 2.0 stereo.',
    diagPrivateIp:
        'LAN-only private IP detected. Casting works on your local network without internet exposure.',
    disconnectButton: 'Disconnect',
    errAccessTokenRequired: 'Enter your Jellyfin user access token.',
    errAuthFailed:
        'Authentication failed. Check your server credentials and try again.',
    errHttpStatus: 'Jellyfin server returned HTTP {status}.',
    errInvalidAccentHex:
        'Enter a valid 6-digit hex accent color (for example, #88C0D0) or leave blank for Theme Default.',
    errInvalidBitrate:
        'Enter a positive custom bitrate cap between 0.5 and 500 Mbps (for example, 25).',
    errInvalidProfileName:
        'Enter a valid TV or Cast device name (for example, Living Room TV).',
    errInvalidPublicInfo:
        'Server responded, but did not return valid Jellyfin public system info.',
    errInvalidServerUrl:
        'Enter a valid Jellyfin server URL starting with http:// or https://.',
    errMixedContent:
        'This HTTPS page cannot connect to an http:// server due to browser mixed-content rules. Use the Jellyfin Web Console snippet below or switch your server to HTTPS.',
    errProfileLimitReached:
        'You can save up to {max} TV profiles. Remove an existing profile first.',
    errPublicInfoHttpStatus:
        'Jellyfin server returned HTTP {status} for System/Info/Public.',
    errQuickConnectDisabled:
        'Quick Connect is disabled on this Jellyfin server.',
    errQuickConnectExpired:
        'Quick Connect code expired or was rejected. Try again.',
    errQuickConnectTimedOut:
        'Quick Connect timed out waiting for approval. Try again.',
    errQuickConnectUnexpected:
        'Unexpected Quick Connect response from Jellyfin server.',
    errQuickConnectUnsupported:
        'Quick Connect is disabled or unsupported on this Jellyfin server.',
    errServerTimeout:
        'Timed out contacting the Jellyfin server. Check the URL and network access.',
    errServerUnreachable:
        'Unable to reach the Jellyfin server. Verify the URL, network access, and HTTPS/CORS configuration.',
    errSnippetCopyFailed:
        'Unable to copy automatically. Select and copy the snippet manually.',
    errTokenUserUnknown:
        'Unable to identify Jellyfin user for the provided token.',
    errUnexpectedAuthResponse:
        'Unexpected authentication response from Jellyfin server.',
    errUsernameRequired: 'Enter your Jellyfin username.',
    heroSubtitle:
        'Configure your TinkerNorth Jellyfin Cast receiver preferences directly on your Jellyfin server.',
    heroTitle: 'Cast Receiver Settings',
    installReceiverButton: 'Install Receiver (B6A716E6)',
    languageAuto: 'Auto',
    languageLabel: 'Language',
    liveRemoteBadge: 'Live Session',
    liveRemoteHeading: 'Live TV Remote & Preview Deck',
    liveRemoteOptInDesc:
        'Keep session open for Live TV Remote & Instant Preview — auto-logs out on disconnect or tab close.',
    liveRemoteOptInTitle: 'Enable Live TV Remote & Instant Preview',
    liveRemoteSubtitle:
        'Preview unsaved edits, control playback, switch tracks, toggle Nerd Stats, or arm a sleep timer on an active Chromecast receiver.',
    moveReceiverFirstButton: 'Move TinkerNorth to First (Default)',
    passwordLabel: 'Password',
    preferencesHeading: 'Receiver Preferences',
    privacyNote:
        'Requests go directly from your browser to your Jellyfin server. Password and Quick Connect logins are automatically signed out after saving unless Live TV Remote is enabled.',
    profileAddButton: 'Add TV Profile',
    profileAddLabel: 'Add Per-TV Override Profile',
    profileAddPlaceholder: 'e.g. Living Room TV',
    profileGlobalDefault: 'All TVs (Global Default)',
    profileLabel: 'Device Profile',
    profileRemoveButton: 'Remove Profile',
    profileScopeDeviceNote: 'Editing overrides for {device}.',
    profileScopeGlobalNote:
        'Editing global defaults shared across all Chromecast devices.',
    quickConnectCancel: 'Cancel Quick Connect',
    quickConnectCodeLabel: 'Quick Connect Code',
    quickConnectHint:
        'Enter your server URL and click Connect to generate a Quick Connect code to approve in your Jellyfin app.',
    remoteActiveTvLabel: 'Active Chromecast TV',
    remoteApplySavedButton: 'Apply Saved Now',
    remoteAudioTrackLabel: 'Audio Track',
    remoteCreateProfileButton: 'Create Profile for this TV',
    remoteDisconnectButton: 'Disconnect & Log Out',
    remoteEmptyHint:
        'Start casting with the TinkerNorth receiver on a Chromecast, then click Refresh TVs.',
    remoteFoundTvSingular: 'Found 1 active Chromecast TV.',
    remoteFoundTvsPlural: 'Found {count} active Chromecast TVs.',
    remoteNextButton: 'Next',
    remoteNoActiveTvsFound: 'No active Chromecast TVs found right now.',
    remoteNoTvsOption: 'No active Chromecast TVs found',
    remotePendingAudioTrack: 'Switching audio track on Chromecast…',
    remotePendingFastForward: 'Fast-forwarding 30s on Chromecast…',
    remotePendingNextTrack: 'Skipping to next track on Chromecast…',
    remotePendingPlayPause: 'Toggling playback on Chromecast…',
    remotePendingPreview: 'Pushing live preview to Chromecast…',
    remotePendingPrevTrack: 'Skipping to previous track on Chromecast…',
    remotePendingReloadPrefs: 'Applying saved preferences on Chromecast…',
    remotePendingRevertPreview:
        'Reverting preview and reloading saved preferences on Chromecast…',
    remotePendingRewind: 'Rewinding 30s on Chromecast…',
    remotePendingScanTvs: 'Scanning for active Chromecast TVs…',
    remotePendingSleepTimer: 'Updating sleep timer on Chromecast…',
    remotePendingStop: 'Stopping playback on Chromecast…',
    remotePendingSubSyncBack: 'Adjusting subtitle sync (-0.5s) on Chromecast…',
    remotePendingSubSyncFwd: 'Adjusting subtitle sync (+0.5s) on Chromecast…',
    remotePendingSubSyncReset: 'Resetting subtitle sync (0.0s) on Chromecast…',
    remotePendingSubtitleTrack: 'Switching subtitle track on Chromecast…',
    remotePendingToggleStats: 'Toggling Nerd Stats overlay on Chromecast…',
    remotePlayPauseButton: 'Play / Pause',
    remotePreviewButton: 'Push Preview to TV',
    remotePreviousButton: 'Previous',
    remoteQueryFailedNote:
        'Unable to query active Chromecast sessions right now. Click Refresh TVs to retry.',
    remoteReadOnlyNotice:
        'Read-only live status: remote control and live preview require forwarding the Authorization header on Jellyfin /socket WebSocket connections (see docs/DEPLOYMENT.md). Save to Jellyfin still works normally.',
    remoteReadOnlyTag: 'Read-only',
    remoteRefreshButton: 'Refresh TVs',
    remoteRevertPreviewButton: 'Revert Preview',
    remoteSessionIdle: 'Idle / Ready',
    remoteSessionPaused: 'Paused: {title}',
    remoteSessionPlaying: 'Playing: {title}',
    remoteSleepApplyButton: 'Apply Sleep Timer',
    remoteSleepTimerLabel: 'Sleep Timer',
    remoteStopButton: 'Stop',
    remoteSubtitleOffOption: 'Off',
    remoteSubtitleSyncLabel: 'Subtitle Sync',
    remoteSubtitleSyncResetButton: 'Reset',
    remoteSubtitleTrackLabel: 'Subtitle Track',
    remoteSuccessAudioTrack: 'Switched audio track on {device}.',
    remoteSuccessFastForward: 'Fast-forwarded 30s on {device}.',
    remoteSuccessNextTrack: 'Skipped to next track on {device}.',
    remoteSuccessPlayPause: 'Toggled Play / Pause on {device}.',
    remoteSuccessPreview: 'Pushed live preview to {device}.',
    remoteSuccessPrevTrack: 'Skipped to previous track on {device}.',
    remoteSuccessReloadPrefs: 'Triggered saved preference reload on {device}.',
    remoteSuccessRevertPreview:
        'Reverted preview and reloaded saved preferences on {device}.',
    remoteSuccessRewind: 'Rewound 30s on {device}.',
    remoteSuccessSleepCancelled: 'Cancelled sleep timer on {device}.',
    remoteSuccessSleepEndOfItem: 'Set sleep timer to End of Item on {device}.',
    remoteSuccessSleepMinutes: 'Set {minutes}-minute sleep timer on {device}.',
    remoteSuccessStop: 'Stopped playback on {device}.',
    remoteSuccessSubSyncBack: 'Shifted subtitle sync by -0.5s on {device}.',
    remoteSuccessSubSyncFwd: 'Shifted subtitle sync by +0.5s on {device}.',
    remoteSuccessSubSyncReset: 'Reset subtitle sync to 0.0s on {device}.',
    remoteSuccessSubtitlesDisabled: 'Disabled subtitles on {device}.',
    remoteSuccessSubtitleTrack: 'Switched subtitle track on {device}.',
    remoteSuccessToggleStats: 'Toggled Nerd Stats overlay on {device}.',
    remoteToggleStatsButton: 'Toggle Nerd Stats',
    removeReceiverButton: 'Remove from Server',
    resetDefaultsButton: 'Reset to Defaults',
    saveButton: 'Save to Jellyfin',
    sectionAmbient: 'Ambient & OLED',
    sectionAppearance: 'Appearance & Theme',
    sectionBinge: 'Binge, Segments & Audio',
    sectionPlayback: 'Playback, Codecs & Buffer',
    sectionSubtitles: 'Subtitles',
    serverSetupHeading: 'Server Cast Receiver Setup',
    serverSetupInstalledDefault:
        'TinkerNorth ({appId}) is installed and set as the default receiver.',
    serverSetupNoReceivers:
        'No Cast receivers are currently registered on this server.',
    serverSetupNotFirst:
        'TinkerNorth ({appId}) is registered, but another receiver is listed first.',
    serverSetupNotRegistered:
        'TinkerNorth ({appId}) is not registered on this server yet.',
    serverSetupRegisteredList: 'Registered Cast receivers: {apps}',
    serverUrlLabel: 'Jellyfin Server URL',
    statusCheckingReachability: 'Checking Cast reachability…',
    statusConnectedSummary: 'Connected as {user} on {server}',
    statusConnecting: 'Connecting to Jellyfin and loading preferences…',
    statusDisconnected: 'Disconnected from Jellyfin.',
    statusFormResetDefaults:
        'Form reset to recommended defaults. Click Save to Jellyfin to apply.',
    statusLoadedPrefs: 'Loaded Cast receiver preferences for {user}.',
    statusLoadedPrefsLiveRemote:
        'Loaded Cast receiver preferences for {user} with Live TV Remote enabled.',
    statusProfileAlreadyEditing: 'Already editing TV profile "{name}".',
    statusProfileCreated:
        'Created TV profile "{name}". Customize overrides below and click Save to Jellyfin.',
    statusProfileRemoved:
        'Removed TV profile "{name}". Click Save to Jellyfin to apply.',
    statusProfileReset:
        'Reset "{name}" to Global Defaults. Click Save to Jellyfin to apply.',
    statusProfileSwitched: 'Switched to existing TV profile "{name}".',
    statusQuickConnectApprove:
        'Approve this code in your Jellyfin app (User Settings -> Quick Connect)…',
    statusQuickConnectCancelled: 'Quick Connect cancelled.',
    statusReachabilityOk: 'Server is reachable and looks ready for Chromecast.',
    statusReachabilityWarnings:
        'Cast reachability check completed with warnings or issues.',
    statusReceiverRegistered:
        'Registered {name} ({appId}) on Jellyfin. Refresh your Jellyfin app and select {name} under Playback -> Google Cast version.',
    statusReceiverRemoved: 'Removed {name} ({appId}) from Jellyfin.',
    statusRegisteringReceiver:
        'Registering TinkerNorth Cast receiver on Jellyfin…',
    statusRemovingReceiver: 'Removing TinkerNorth Cast receiver from Jellyfin…',
    statusSavedAndPushedLive:
        'Preferences saved to Jellyfin and pushed live to {device}.',
    statusSavedAndSignedOut:
        'Preferences saved to Jellyfin and temporary session signed out.',
    statusSavedPrefs: 'Preferences saved to Jellyfin.',
    statusSavedPushFailed:
        'Preferences saved to Jellyfin (could not push live reload to TV).',
    statusSavingPrefs: 'Saving preferences to Jellyfin…',
    statusSnippetCopied: 'Copied Jellyfin Web Console snippet to clipboard.',
    themeDark: 'Dark',
    themeGroupLabel: 'Color theme',
    themeLight: 'Light',
    themeSystem: 'System',
    usernameLabel: 'Username'
});

export type SettingsMessageKey = keyof typeof SETTINGS_EN_MESSAGES;

export type SettingsMessageCatalog = Readonly<
    Record<SettingsMessageKey, string>
>;
