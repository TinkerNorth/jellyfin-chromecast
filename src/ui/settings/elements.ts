import type { LoaderStyleId, TvThemeId } from '../../domain/preferences';
import type { SettingsElements } from './types';

/**
 * Resolve a required HTMLElement by selector or throw a descriptive ReferenceError.
 * @param doc - Target Document.
 * @param selector - CSS selector string.
 * @returns Matched HTMLElement.
 */
function requireElement(doc: Document, selector: string): HTMLElement {
    const element = doc.querySelector<HTMLElement>(selector);

    if (element === null) {
        throw new ReferenceError(`Missing required DOM element: ${selector}`);
    }

    return element;
}

/**
 * Resolve a required HTMLElement matching a concrete DOM constructor or throw.
 * @param doc - Target Document.
 * @param selector - CSS selector string.
 * @param ctor - Expected HTMLElement subclass constructor.
 * @returns Matched element instance.
 */
function requireTypedElement<T extends HTMLElement>(
    doc: Document,
    selector: string,
    ctor: abstract new (...args: never[]) => T
): T {
    const element = doc.querySelector(selector);

    if (!(element instanceof ctor)) {
        throw new ReferenceError(`Missing required DOM element: ${selector}`);
    }

    return element;
}

/**
 * Resolve a required HTMLButtonElement by selector.
 * @param doc - Target Document.
 * @param selector - CSS selector string.
 * @returns Matched HTMLButtonElement.
 */
function reqBtn(doc: Document, selector: string): HTMLButtonElement {
    return requireTypedElement(doc, selector, HTMLButtonElement);
}

/**
 * Resolve a required HTMLInputElement by selector.
 * @param doc - Target Document.
 * @param selector - CSS selector string.
 * @returns Matched HTMLInputElement.
 */
function reqInput(doc: Document, selector: string): HTMLInputElement {
    return requireTypedElement(doc, selector, HTMLInputElement);
}

/**
 * Resolve a required HTMLSelectElement by selector.
 * @param doc - Target Document.
 * @param selector - CSS selector string.
 * @returns Matched HTMLSelectElement.
 */
function reqSelect(doc: Document, selector: string): HTMLSelectElement {
    return requireTypedElement(doc, selector, HTMLSelectElement);
}

/**
 * Resolve authentication form, Quick Connect, and connection controls.
 * @param doc - Target Document.
 * @returns Auth form element references.
 */
function resolveAuthElements(
    doc: Document
): Pick<
    SettingsElements,
    | 'apiToken'
    | 'authModePassword'
    | 'authModeQuickConnect'
    | 'authModeToken'
    | 'connectButton'
    | 'connectionForm'
    | 'connectionSummary'
    | 'disconnectButton'
    | 'liveRemoteToggle'
    | 'password'
    | 'passwordFields'
    | 'quickConnectCancelButton'
    | 'quickConnectCode'
    | 'quickConnectCodeBox'
    | 'quickConnectFields'
    | 'quickConnectStatus'
    | 'serverUrl'
    | 'tokenFields'
    | 'username'
> {
    return {
        apiToken: reqInput(doc, '#api-token'),
        authModePassword: reqBtn(doc, '#auth-mode-password'),
        authModeQuickConnect: reqBtn(doc, '#auth-mode-quickconnect'),
        authModeToken: reqBtn(doc, '#auth-mode-token'),
        connectButton: reqBtn(doc, '#connect-button'),
        connectionForm: requireTypedElement(
            doc,
            '#connection-form',
            HTMLFormElement
        ),
        connectionSummary: requireElement(doc, '#connection-summary'),
        disconnectButton: reqBtn(doc, '#disconnect-button'),
        liveRemoteToggle: reqInput(doc, '#live-remote-toggle'),
        password: reqInput(doc, '#password'),
        passwordFields: requireElement(doc, '#password-fields'),
        quickConnectCancelButton: reqBtn(doc, '#quickconnect-cancel-button'),
        quickConnectCode: requireElement(doc, '#quickconnect-code'),
        quickConnectCodeBox: requireElement(doc, '#quickconnect-code-box'),
        quickConnectFields: requireElement(doc, '#quickconnect-fields'),
        quickConnectStatus: requireElement(doc, '#quickconnect-status'),
        serverUrl: reqInput(doc, '#server-url'),
        tokenFields: requireElement(doc, '#token-fields'),
        username: reqInput(doc, '#username')
    };
}

/**
 * Resolve page chrome, theme, locale, reachability, and server setup elements.
 * @param doc - Target Document.
 * @returns Header, diagnostics, and server setup element references.
 */
function resolveChromeElements(
    doc: Document
): Pick<
    SettingsElements,
    | 'checkReachabilityButton'
    | 'consoleSnippetCode'
    | 'copySnippetButton'
    | 'installReceiverButton'
    | 'mixedContentHelper'
    | 'reachabilityResults'
    | 'removeReceiverButton'
    | 'serverSetupList'
    | 'serverSetupSection'
    | 'serverSetupStatus'
    | 'settingsLocaleSelect'
    | 'statusBanner'
    | 'themeModeDark'
    | 'themeModeLight'
    | 'themeModeSystem'
> {
    return {
        checkReachabilityButton: reqBtn(doc, '#check-reachability-button'),
        consoleSnippetCode: requireElement(doc, '#console-snippet-code'),
        copySnippetButton: reqBtn(doc, '#copy-snippet-button'),
        installReceiverButton: reqBtn(doc, '#install-receiver-button'),
        mixedContentHelper: requireElement(doc, '#mixed-content-helper'),
        reachabilityResults: requireTypedElement(
            doc,
            '#reachability-results',
            HTMLUListElement
        ),
        removeReceiverButton: reqBtn(doc, '#remove-receiver-button'),
        serverSetupList: requireElement(doc, '#server-setup-list'),
        serverSetupSection: requireElement(doc, '#server-setup-section'),
        serverSetupStatus: requireElement(doc, '#server-setup-status'),
        settingsLocaleSelect: reqSelect(doc, '#settings-locale-select'),
        statusBanner: requireElement(doc, '#status-banner'),
        themeModeDark: reqBtn(doc, '#theme-mode-dark'),
        themeModeLight: reqBtn(doc, '#theme-mode-light'),
        themeModeSystem: reqBtn(doc, '#theme-mode-system')
    };
}

/**
 * Resolve theme, loader, and accent appearance preference elements.
 * @param doc - Target Document.
 * @returns Appearance preference element references.
 */
function resolveAppearanceElements(
    doc: Document
): Pick<
    SettingsElements,
    | 'accentSwatchButtons'
    | 'customAccentClearButton'
    | 'customAccentHexInput'
    | 'customAccentPicker'
    | 'loaderRadios'
    | 'tvThemeRadios'
    | 'uiScaleSelect'
> {
    return {
        accentSwatchButtons: Object.freeze(
            Array.from(
                doc.querySelectorAll<HTMLButtonElement>('.accentSwatchBtn')
            )
        ),
        customAccentClearButton: reqBtn(doc, '#pref-custom-accent-clear'),
        customAccentHexInput: reqInput(doc, '#pref-custom-accent-hex'),
        customAccentPicker: reqInput(doc, '#pref-custom-accent-picker'),
        loaderRadios: Object.freeze<Record<LoaderStyleId, HTMLInputElement>>({
            'dual-relay': reqInput(doc, '#pref-loader-dual-relay'),
            'dual-swap': reqInput(doc, '#pref-loader-dual-swap'),
            'pulse-tn': reqInput(doc, '#pref-loader-pulse-tn'),
            'ring-nord': reqInput(doc, '#pref-loader-ring-nord'),
            'shimmer-dual': reqInput(doc, '#pref-loader-shimmer-dual'),
            'shimmer-nord': reqInput(doc, '#pref-loader-shimmer-nord')
        }),
        tvThemeRadios: Object.freeze<Record<TvThemeId, HTMLInputElement>>({
            cinema: reqInput(doc, '#pref-tv-theme-cinema'),
            jellyfin: reqInput(doc, '#pref-tv-theme-jellyfin'),
            nord: reqInput(doc, '#pref-tv-theme-nord'),
            oled: reqInput(doc, '#pref-tv-theme-oled')
        }),
        uiScaleSelect: reqSelect(doc, '#pref-ui-scale')
    };
}

/**
 * Resolve ambient, HUD, photo, and music display preference elements.
 * @param doc - Target Document.
 * @returns Display, ambient, and HUD preference element references.
 */
function resolveAmbientAndHudElements(
    doc: Document
): Pick<
    SettingsElements,
    | 'ambientClock24h'
    | 'ambientFeedSourceSelect'
    | 'ambientMinimalMode'
    | 'ambientRotationSecSelect'
    | 'codecBadgeDurationSelect'
    | 'lyricsFontSizeSelect'
    | 'pauseDimDelaySelect'
    | 'pauseHudStyleSelect'
    | 'photoKenBurns'
    | 'photoSlideshowSecSelect'
    | 'showAmbientDate'
    | 'showAmbientFanart'
    | 'showCodecBadges'
    | 'showMusicVisualizer'
    | 'showOsdToasts'
    | 'showStatsOverlay'
    | 'showUpNext'
> {
    return {
        ambientClock24h: reqInput(doc, '#pref-ambient-clock-24h'),
        ambientFeedSourceSelect: reqSelect(doc, '#pref-ambient-feed-source'),
        ambientMinimalMode: reqInput(doc, '#pref-ambient-minimal-mode'),
        ambientRotationSecSelect: reqSelect(doc, '#pref-ambient-rotation-sec'),
        codecBadgeDurationSelect: reqSelect(doc, '#pref-codec-badge-duration'),
        lyricsFontSizeSelect: reqSelect(doc, '#pref-lyrics-font-size'),
        pauseDimDelaySelect: reqSelect(doc, '#pref-pause-dim-delay'),
        pauseHudStyleSelect: reqSelect(doc, '#pref-pause-hud-style'),
        photoKenBurns: reqInput(doc, '#pref-photo-ken-burns'),
        photoSlideshowSecSelect: reqSelect(doc, '#pref-photo-slideshow-sec'),
        showAmbientDate: reqInput(doc, '#pref-show-ambient-date'),
        showAmbientFanart: reqInput(doc, '#pref-show-ambient-fanart'),
        showCodecBadges: reqInput(doc, '#pref-show-codec-badges'),
        showMusicVisualizer: reqInput(doc, '#pref-show-music-visualizer'),
        showOsdToasts: reqInput(doc, '#pref-show-osd-toasts'),
        showStatsOverlay: reqInput(doc, '#pref-show-stats-overlay'),
        showUpNext: reqInput(doc, '#pref-show-up-next')
    };
}

/**
 * Resolve playback, codec, binge, and bitrate preference elements.
 * @param doc - Target Document.
 * @returns Playback preference element references.
 */
function resolvePlaybackElements(
    doc: Document
): Pick<
    SettingsElements,
    | 'autoPlayNext'
    | 'autoSkipIntro'
    | 'autoSkipOutro'
    | 'autoSkipRecap'
    | 'bufferProfileSelect'
    | 'customBitrateInput'
    | 'customBitrateRow'
    | 'disableDolbyVision'
    | 'disableHevc'
    | 'enableCinemaIntros'
    | 'enableHdr'
    | 'enableSurroundSound'
    | 'forceStereoDownmix'
    | 'maxBitrateSelect'
    | 'maxResolutionCapSelect'
    | 'upNextWindowSecSelect'
> {
    return {
        autoPlayNext: reqInput(doc, '#pref-auto-play-next'),
        autoSkipIntro: reqInput(doc, '#pref-auto-skip-intro'),
        autoSkipOutro: reqInput(doc, '#pref-auto-skip-outro'),
        autoSkipRecap: reqInput(doc, '#pref-auto-skip-recap'),
        bufferProfileSelect: reqSelect(doc, '#pref-buffer-profile'),
        customBitrateInput: reqInput(doc, '#pref-max-bitrate-custom'),
        customBitrateRow: requireElement(doc, '#custom-bitrate-row'),
        disableDolbyVision: reqInput(doc, '#pref-disable-dolby-vision'),
        disableHevc: reqInput(doc, '#pref-disable-hevc'),
        enableCinemaIntros: reqInput(doc, '#pref-enable-cinema-intros'),
        enableHdr: reqInput(doc, '#pref-enable-hdr'),
        enableSurroundSound: reqInput(doc, '#pref-enable-surround-sound'),
        forceStereoDownmix: reqInput(doc, '#pref-force-stereo-downmix'),
        maxBitrateSelect: reqSelect(doc, '#pref-max-bitrate'),
        maxResolutionCapSelect: reqSelect(doc, '#pref-max-resolution-cap'),
        upNextWindowSecSelect: reqSelect(doc, '#pref-up-next-window-sec')
    };
}

/**
 * Resolve subtitle, form container, and device profile selector elements.
 * @param doc - Target Document.
 * @returns Subtitle, form, and profile element references.
 */
function resolveSubtitleAndProfileElements(
    doc: Document
): Pick<
    SettingsElements,
    | 'enableAssSubtitles'
    | 'enableClientSubtitles'
    | 'enablePgsSubtitles'
    | 'preferencesDiagnostics'
    | 'preferencesForm'
    | 'preferencesHeading'
    | 'preferencesSection'
    | 'profileAddButton'
    | 'profileDeleteButton'
    | 'profileNameInput'
    | 'profileScopeNote'
    | 'profileSelect'
    | 'resetDefaultsButton'
    | 'saveButton'
    | 'subtitleBgOpacitySelect'
    | 'subtitleEdgeStyleSelect'
    | 'subtitleFontSizeSelect'
    | 'subtitleHdrDimming'
    | 'subtitleOverrideControls'
    | 'subtitleOverrideModeSelect'
    | 'subtitleTextColorSelect'
    | 'subtitleVerticalOffsetSelect'
> {
    return {
        enableAssSubtitles: reqInput(doc, '#pref-enable-ass-subtitles'),
        enableClientSubtitles: reqInput(doc, '#pref-enable-client-subtitles'),
        enablePgsSubtitles: reqInput(doc, '#pref-enable-pgs-subtitles'),
        preferencesDiagnostics: requireTypedElement(
            doc,
            '#preferences-diagnostics',
            HTMLUListElement
        ),
        preferencesForm: requireTypedElement(
            doc,
            '#preferences-form',
            HTMLFormElement
        ),
        preferencesHeading: requireElement(doc, '#preferences-heading'),
        preferencesSection: requireElement(doc, '#preferences-section'),
        profileAddButton: reqBtn(doc, '#profile-add-btn'),
        profileDeleteButton: reqBtn(doc, '#profile-delete-btn'),
        profileNameInput: reqInput(doc, '#profile-name-input'),
        profileScopeNote: requireElement(doc, '#profile-scope-note'),
        profileSelect: reqSelect(doc, '#profile-select'),
        resetDefaultsButton: reqBtn(doc, '#reset-defaults-button'),
        saveButton: reqBtn(doc, '#save-button'),
        subtitleBgOpacitySelect: reqSelect(doc, '#pref-subtitle-bg-opacity'),
        subtitleEdgeStyleSelect: reqSelect(doc, '#pref-subtitle-edge-style'),
        subtitleFontSizeSelect: reqSelect(doc, '#pref-subtitle-font-size'),
        subtitleHdrDimming: reqInput(doc, '#pref-subtitle-hdr-dimming'),
        subtitleOverrideControls: requireElement(
            doc,
            '#subtitle-override-controls'
        ),
        subtitleOverrideModeSelect: reqSelect(
            doc,
            '#pref-subtitle-override-mode'
        ),
        subtitleTextColorSelect: reqSelect(doc, '#pref-subtitle-text-color'),
        subtitleVerticalOffsetSelect: reqSelect(
            doc,
            '#pref-subtitle-vertical-offset'
        )
    };
}

/**
 * Resolve Live TV Remote session header, transport, track, sync, preview, and sleep timer elements.
 * @param doc - Target Document.
 * @returns Live TV Remote Deck element references including the dynamic read-only notice banner.
 */
function resolveRemoteDeckElements(
    doc: Document
): Pick<
    SettingsElements,
    | 'liveRemoteCard'
    | 'remoteAudioSelect'
    | 'remoteBackButton'
    | 'remoteCreateProfileButton'
    | 'remoteDisconnectButton'
    | 'remoteFwdButton'
    | 'remoteInfoBar'
    | 'remoteNextButton'
    | 'remotePlayPauseButton'
    | 'remotePrevButton'
    | 'remotePreviewButton'
    | 'remoteReadOnlyNotice'
    | 'remoteRefreshButton'
    | 'remoteReloadButton'
    | 'remoteRevertPreviewButton'
    | 'remoteSessionInfo'
    | 'remoteSessionSelect'
    | 'remoteSleepApplyButton'
    | 'remoteSleepSelect'
    | 'remoteStatsButton'
    | 'remoteStopButton'
    | 'remoteSubOffsetBackButton'
    | 'remoteSubOffsetFwdButton'
    | 'remoteSubOffsetResetButton'
    | 'remoteSubtitleSelect'
> {
    const remoteInfoBar = requireElement(doc, '.remoteInfoBar');
    const remoteReadOnlyNotice = doc.createElement('div');

    remoteReadOnlyNotice.id = 'remote-readonly-notice';
    remoteReadOnlyNotice.className = 'reachabilityItem reachabilityWarn d-none';
    remoteReadOnlyNotice.setAttribute('role', 'status');
    remoteReadOnlyNotice.setAttribute('aria-live', 'polite');
    remoteInfoBar.insertAdjacentElement('afterend', remoteReadOnlyNotice);

    return {
        liveRemoteCard: requireElement(doc, '#live-remote-card'),
        remoteAudioSelect: reqSelect(doc, '#remote-audio-select'),
        remoteBackButton: reqBtn(doc, '#remote-back-btn'),
        remoteCreateProfileButton: reqBtn(doc, '#remote-create-profile-btn'),
        remoteDisconnectButton: reqBtn(doc, '#remote-disconnect-btn'),
        remoteFwdButton: reqBtn(doc, '#remote-fwd-btn'),
        remoteInfoBar,
        remoteNextButton: reqBtn(doc, '#remote-next-btn'),
        remotePlayPauseButton: reqBtn(doc, '#remote-play-pause-btn'),
        remotePrevButton: reqBtn(doc, '#remote-prev-btn'),
        remotePreviewButton: reqBtn(doc, '#remote-preview-btn'),
        remoteReadOnlyNotice,
        remoteRefreshButton: reqBtn(doc, '#remote-refresh-btn'),
        remoteReloadButton: reqBtn(doc, '#remote-reload-btn'),
        remoteRevertPreviewButton: reqBtn(doc, '#remote-revert-preview-btn'),
        remoteSessionInfo: requireElement(doc, '#remote-session-info'),
        remoteSessionSelect: reqSelect(doc, '#remote-session-select'),
        remoteSleepApplyButton: reqBtn(doc, '#remote-sleep-apply-btn'),
        remoteSleepSelect: reqSelect(doc, '#remote-sleep-select'),
        remoteStatsButton: reqBtn(doc, '#remote-stats-btn'),
        remoteStopButton: reqBtn(doc, '#remote-stop-btn'),
        remoteSubOffsetBackButton: reqBtn(doc, '#remote-sub-offset-back-btn'),
        remoteSubOffsetFwdButton: reqBtn(doc, '#remote-sub-offset-fwd-btn'),
        remoteSubOffsetResetButton: reqBtn(doc, '#remote-sub-offset-reset-btn'),
        remoteSubtitleSelect: reqSelect(doc, '#remote-subtitle-select')
    };
}

/**
 * Resolve and validate every DOM element required by the companion settings application.
 * @param doc - Hosting Document instance.
 * @returns Frozen SettingsElements lookup map.
 */
export function resolveSettingsElements(doc: Document): SettingsElements {
    return Object.freeze({
        ...resolveAuthElements(doc),
        ...resolveChromeElements(doc),
        ...resolveAppearanceElements(doc),
        ...resolveAmbientAndHudElements(doc),
        ...resolvePlaybackElements(doc),
        ...resolveSubtitleAndProfileElements(doc),
        ...resolveRemoteDeckElements(doc)
    });
}
