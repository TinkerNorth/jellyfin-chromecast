import {
    DEFAULT_RECEIVER_PREFERENCES,
    LOADER_STYLE_IDS,
    normalizeCustomAccentHex,
    parseDeviceProfiles,
    parseReceiverPreferences,
    resolveDevicePreferences,
    TV_THEME_IDS,
    type LoaderStyleId,
    type ReceiverPreferences,
    type TvThemeId
} from '../../domain/preferences';
import {
    evaluatePreferenceDiagnostics,
    type ReachabilityCheckItem
} from '../../domain/settingsDiagnostics';
import { ts } from '../../domain/settingsI18n';
import { buildServerUrl } from '../../jellyfin/client';
import type { DisplayPreferencesDto } from '../../jellyfin/types';
import {
    buildDisplayPreferencesPath,
    buildSettingsAuthHeader,
    buildTinkerNorthSendStringArgs,
    DEFAULT_ACCENT_PICKER_HEX,
    diffReceiverPreferences,
    MAX_CUSTOM_BITRATE_MBPS,
    mergeDisplayPreferencesDto,
    MIN_CUSTOM_BITRATE_MBPS,
    PRESET_BITRATE_VALUES,
    PRESET_SUBTITLE_COLORS
} from './helpers';
import { assertOkResponse, runFetchWithTimeout } from './transport';
import type {
    ActiveRemoteSession,
    ConnectedSession,
    LiveRemoteHandle,
    SettingsContext,
    SettingsElements
} from './types';

interface SaveOperationParams {
    readonly activeLiveRemote: LiveRemoteHandle | null;
    readonly activeSession: ConnectedSession;
    readonly keepLiveOpen: boolean;
    readonly nextGlobalPrefs: ReceiverPreferences;
    readonly nextProfiles: Readonly<
        Record<string, Partial<ReceiverPreferences>>
    >;
    readonly payload: DisplayPreferencesDto;
    readonly selectedRemote: ActiveRemoteSession | null;
}

/**
 * Parse all select-element values through the domain preference parser.
 * @param elements - Resolved SettingsElements map.
 * @returns Parsed ReceiverPreferences baseline populated from select values.
 */
function readSelectPreferences(
    elements: SettingsElements
): ReceiverPreferences {
    return parseReceiverPreferences({
        ambientFeedSource: elements.ambientFeedSourceSelect.value,
        ambientRotationSec: elements.ambientRotationSecSelect.value,
        bufferProfile: elements.bufferProfileSelect.value,
        codecBadgeDurationSec: elements.codecBadgeDurationSelect.value,
        lyricsFontSize: elements.lyricsFontSizeSelect.value,
        maxBitrateCap: elements.maxBitrateSelect.value,
        maxResolutionCap: elements.maxResolutionCapSelect.value,
        pauseDimDelaySec: elements.pauseDimDelaySelect.value,
        pauseHudStyle: elements.pauseHudStyleSelect.value,
        photoSlideshowSec: elements.photoSlideshowSecSelect.value,
        subtitleBgOpacity: elements.subtitleBgOpacitySelect.value,
        subtitleEdgeStyle: elements.subtitleEdgeStyleSelect.value,
        subtitleFontSize: elements.subtitleFontSizeSelect.value,
        subtitleOverrideMode: elements.subtitleOverrideModeSelect.value,
        subtitleTextColor: elements.subtitleTextColorSelect.value,
        subtitleVerticalOffset: elements.subtitleVerticalOffsetSelect.value,
        uiScale: elements.uiScaleSelect.value,
        upNextWindowSec: elements.upNextWindowSecSelect.value
    });
}

/**
 * Read the checked loader animation style radio button value.
 * @param elements - Resolved SettingsElements map.
 * @returns Selected LoaderStyleId, defaulting to DEFAULT_RECEIVER_PREFERENCES.loaderStyle.
 */
function readSelectedLoaderStyle(elements: SettingsElements): LoaderStyleId {
    for (const styleId of LOADER_STYLE_IDS) {
        if (elements.loaderRadios[styleId].checked) {
            return styleId;
        }
    }

    return DEFAULT_RECEIVER_PREFERENCES.loaderStyle;
}

/**
 * Read the checked TV theme radio button value.
 * @param elements - Resolved SettingsElements map.
 * @returns Selected TvThemeId, defaulting to DEFAULT_RECEIVER_PREFERENCES.tvTheme.
 */
function readSelectedTvTheme(elements: SettingsElements): TvThemeId {
    for (const themeId of TV_THEME_IDS) {
        if (elements.tvThemeRadios[themeId].checked) {
            return themeId;
        }
    }

    return DEFAULT_RECEIVER_PREFERENCES.tvTheme;
}

/**
 * Apply boolean checkbox preferences to the settings form controls.
 * @param elements - Resolved SettingsElements map.
 * @param prefs - Target ReceiverPreferences.
 */
function applyBooleanPreferences(
    elements: SettingsElements,
    prefs: ReceiverPreferences
): void {
    elements.ambientClock24h.checked = prefs.ambientClock24h;
    elements.ambientMinimalMode.checked = prefs.ambientMinimalMode;
    elements.autoPlayNext.checked = prefs.autoPlayNext;
    elements.autoSkipIntro.checked = prefs.autoSkipIntro;
    elements.autoSkipOutro.checked = prefs.autoSkipOutro;
    elements.autoSkipRecap.checked = prefs.autoSkipRecap;
    elements.disableDolbyVision.checked = prefs.disableDolbyVision;
    elements.disableHevc.checked = prefs.disableHevc;
    elements.enableAssSubtitles.checked = prefs.enableAssSubtitles;
    elements.enableCinemaIntros.checked = prefs.enableCinemaIntros;
    elements.enableClientSubtitles.checked = prefs.enableClientSubtitles;
    elements.enableHdr.checked = prefs.enableHdr;
    elements.enablePgsSubtitles.checked = prefs.enablePgsSubtitles;
    elements.enableSurroundSound.checked = prefs.enableSurroundSound;
    elements.forceStereoDownmix.checked = prefs.forceStereoDownmix;
    elements.photoKenBurns.checked = prefs.photoKenBurns;
    elements.showAmbientDate.checked = prefs.showAmbientDate;
    elements.showAmbientFanart.checked = prefs.showAmbientFanart;
    elements.showCodecBadges.checked = prefs.showCodecBadges;
    elements.showMusicVisualizer.checked = prefs.showMusicVisualizer;
    elements.showOsdToasts.checked = prefs.showOsdToasts;
    elements.showStatsOverlay.checked = prefs.showStatsOverlay;
    elements.showUpNext.checked = prefs.showUpNext;
    elements.subtitleHdrDimming.checked = prefs.subtitleHdrDimming;
}

/**
 * Apply select dropdown and radio button values to the settings form controls.
 * @param elements - Resolved SettingsElements map.
 * @param prefs - Target ReceiverPreferences.
 */
function applySelectAndRadioPreferences(
    elements: SettingsElements,
    prefs: ReceiverPreferences
): void {
    elements.ambientFeedSourceSelect.value = prefs.ambientFeedSource;
    elements.ambientRotationSecSelect.value = String(prefs.ambientRotationSec);
    elements.bufferProfileSelect.value = prefs.bufferProfile;
    elements.codecBadgeDurationSelect.value = String(
        prefs.codecBadgeDurationSec
    );
    elements.lyricsFontSizeSelect.value = prefs.lyricsFontSize;
    elements.maxResolutionCapSelect.value = prefs.maxResolutionCap;
    elements.pauseDimDelaySelect.value = String(prefs.pauseDimDelaySec);
    elements.pauseHudStyleSelect.value = prefs.pauseHudStyle;
    elements.photoSlideshowSecSelect.value = String(prefs.photoSlideshowSec);
    elements.subtitleBgOpacitySelect.value = String(prefs.subtitleBgOpacity);
    elements.subtitleEdgeStyleSelect.value = prefs.subtitleEdgeStyle;
    elements.subtitleFontSizeSelect.value = prefs.subtitleFontSize;
    elements.subtitleOverrideModeSelect.value = prefs.subtitleOverrideMode;
    elements.subtitleTextColorSelect.value = PRESET_SUBTITLE_COLORS.has(
        prefs.subtitleTextColor
    )
        ? prefs.subtitleTextColor
        : DEFAULT_RECEIVER_PREFERENCES.subtitleTextColor;

    const snappedOffset = Math.max(
        -10,
        Math.min(10, Math.round(prefs.subtitleVerticalOffset / 2) * 2)
    );

    elements.subtitleVerticalOffsetSelect.value = String(snappedOffset);
    elements.uiScaleSelect.value = prefs.uiScale;
    elements.upNextWindowSecSelect.value = String(prefs.upNextWindowSec);

    for (const styleId of LOADER_STYLE_IDS) {
        elements.loaderRadios[styleId].checked = styleId === prefs.loaderStyle;
    }

    for (const themeId of TV_THEME_IDS) {
        elements.tvThemeRadios[themeId].checked = themeId === prefs.tvTheme;
    }
}

/**
 * Apply maxBitrateCap to the bitrate select dropdown and custom Mbps input.
 * @param elements - Resolved SettingsElements map.
 * @param maxBitrateCap - Stored bitrate cap in bps, or null for unlimited.
 */
function applyBitratePreference(
    elements: SettingsElements,
    maxBitrateCap: number | null
): void {
    elements.customBitrateInput.removeAttribute('aria-invalid');

    if (maxBitrateCap === null) {
        elements.maxBitrateSelect.value = '';
        elements.customBitrateInput.value = '';
    } else if (PRESET_BITRATE_VALUES.has(String(maxBitrateCap))) {
        elements.maxBitrateSelect.value = String(maxBitrateCap);
        elements.customBitrateInput.value = '';
    } else {
        elements.maxBitrateSelect.value = 'custom';
        elements.customBitrateInput.value = String(
            Number((maxBitrateCap / 1_000_000).toFixed(2))
        );
    }
}

/**
 * Controls ReceiverPreferences form synchronization, custom bitrate/accent validation, diagnostics, reset, and save flows.
 */
export class PreferencesController {
    private readonly ctx: SettingsContext;
    private readonly renderDiagnosticList: (
        listElement: HTMLUListElement,
        items: readonly ReachabilityCheckItem[]
    ) => void;

    /**
     * Construct a PreferencesController bound to the shared settings context.
     * @param ctx - Shared SettingsContext instance.
     * @param renderDiagnosticList - Callback rendering diagnostic list items.
     */
    public constructor(
        ctx: SettingsContext,
        renderDiagnosticList: (
            listElement: HTMLUListElement,
            items: readonly ReachabilityCheckItem[]
        ) => void
    ) {
        this.ctx = ctx;
        this.renderDiagnosticList = renderDiagnosticList;
    }

    /**
     * Register all preferences form, custom accent, and reset event listeners without duplicate change bindings.
     */
    public bindEvents(): void {
        const { elements, listeners } = this.ctx;

        for (const button of elements.accentSwatchButtons) {
            const swatchHex = normalizeCustomAccentHex(
                button.getAttribute('data-accent-hex')
            );

            listeners.add(button, 'click', () => {
                this.syncAccentControls(swatchHex);
            });
        }

        const onAccentPickerInput = (): void => {
            this.syncAccentControls(elements.customAccentPicker.value);
        };

        listeners.add(
            elements.customAccentPicker,
            'input',
            onAccentPickerInput
        );
        listeners.add(
            elements.customAccentPicker,
            'change',
            onAccentPickerInput
        );
        listeners.add(elements.customAccentHexInput, 'input', () => {
            this.handleCustomAccentHexInput();
        });
        listeners.add(elements.customAccentHexInput, 'change', () => {
            this.handleCustomAccentHexChange();
        });
        listeners.add(elements.customAccentClearButton, 'click', () => {
            this.syncAccentControls('');
        });
        listeners.add(elements.preferencesForm, 'submit', (event) => {
            this.handleSaveSubmit(event);
        });
        listeners.add(elements.preferencesForm, 'change', () => {
            this.handlePreferencesFormChange();
        });
        listeners.add(elements.resetDefaultsButton, 'click', () => {
            this.handleResetDefaultsClick();
        });
    }

    /**
     * Read and validate all ReceiverPreferences from the DOM form.
     * @param reportValidationError - When true, display status banner errors on invalid bitrate or accent hex inputs.
     * @returns Frozen ReceiverPreferences, or null when validation fails.
     */
    public readPreferencesFromForm(
        reportValidationError: boolean
    ): ReceiverPreferences | null {
        const { elements } = this.ctx;
        const parsedSelectPrefs = readSelectPreferences(elements);
        const bitrateResult = this.parseCustomBitrateCap(
            parsedSelectPrefs.maxBitrateCap,
            reportValidationError
        );

        if (!bitrateResult.ok) {
            return null;
        }

        const accentResult = this.parseCustomAccentFromForm(
            reportValidationError
        );

        if (!accentResult.ok) {
            return null;
        }

        return Object.freeze({
            ambientClock24h: elements.ambientClock24h.checked,
            ambientFeedSource: parsedSelectPrefs.ambientFeedSource,
            ambientMinimalMode: elements.ambientMinimalMode.checked,
            ambientRotationSec: parsedSelectPrefs.ambientRotationSec,
            autoPlayNext: elements.autoPlayNext.checked,
            autoSkipIntro: elements.autoSkipIntro.checked,
            autoSkipOutro: elements.autoSkipOutro.checked,
            autoSkipRecap: elements.autoSkipRecap.checked,
            bufferProfile: parsedSelectPrefs.bufferProfile,
            codecBadgeDurationSec: parsedSelectPrefs.codecBadgeDurationSec,
            customAccentHex: accentResult.value,
            disableDolbyVision: elements.disableDolbyVision.checked,
            disableHevc: elements.disableHevc.checked,
            enableAssSubtitles: elements.enableAssSubtitles.checked,
            enableCinemaIntros: elements.enableCinemaIntros.checked,
            enableClientSubtitles: elements.enableClientSubtitles.checked,
            enableHdr: elements.enableHdr.checked,
            enablePgsSubtitles: elements.enablePgsSubtitles.checked,
            enableSurroundSound: elements.enableSurroundSound.checked,
            forceStereoDownmix: elements.forceStereoDownmix.checked,
            loaderStyle: readSelectedLoaderStyle(elements),
            lyricsFontSize: parsedSelectPrefs.lyricsFontSize,
            maxBitrateCap: bitrateResult.value,
            maxResolutionCap: parsedSelectPrefs.maxResolutionCap,
            pauseDimDelaySec: parsedSelectPrefs.pauseDimDelaySec,
            pauseHudStyle: parsedSelectPrefs.pauseHudStyle,
            photoKenBurns: elements.photoKenBurns.checked,
            photoSlideshowSec: parsedSelectPrefs.photoSlideshowSec,
            showAmbientDate: elements.showAmbientDate.checked,
            showAmbientFanart: elements.showAmbientFanart.checked,
            showCodecBadges: elements.showCodecBadges.checked,
            showMusicVisualizer: elements.showMusicVisualizer.checked,
            showOsdToasts: elements.showOsdToasts.checked,
            showStatsOverlay: elements.showStatsOverlay.checked,
            showUpNext: elements.showUpNext.checked,
            subtitleBgOpacity: parsedSelectPrefs.subtitleBgOpacity,
            subtitleEdgeStyle: parsedSelectPrefs.subtitleEdgeStyle,
            subtitleFontSize: parsedSelectPrefs.subtitleFontSize,
            subtitleHdrDimming: elements.subtitleHdrDimming.checked,
            subtitleOverrideMode: parsedSelectPrefs.subtitleOverrideMode,
            subtitleTextColor: parsedSelectPrefs.subtitleTextColor,
            subtitleVerticalOffset: parsedSelectPrefs.subtitleVerticalOffset,
            tvTheme: readSelectedTvTheme(elements),
            uiScale: parsedSelectPrefs.uiScale,
            upNextWindowSec: parsedSelectPrefs.upNextWindowSec
        });
    }

    /**
     * Populate every form input, select, radio, accent control, and diagnostic hint from prefs.
     * @param prefs - ReceiverPreferences snapshot to render into the form.
     */
    public applyPreferencesToForm(prefs: ReceiverPreferences): void {
        const { elements } = this.ctx;

        applyBooleanPreferences(elements, prefs);
        applySelectAndRadioPreferences(elements, prefs);
        this.syncAccentControls(prefs.customAccentHex);
        applyBitratePreference(elements, prefs.maxBitrateCap);
        this.syncCustomBitrateVisibility();
        this.syncSubtitleOverrideControls();
        this.refreshPreferenceDiagnostics();
    }

    /**
     * Return the effective preferences currently displayed for either global scope or the selected TV profile.
     * @returns Resolved ReceiverPreferences for the active editing scope.
     */
    public getDisplayedPreferences(): ReceiverPreferences {
        const { state } = this.ctx;

        return state.selectedProfile.length > 0
            ? resolveDevicePreferences(
                  state.globalPrefs,
                  state.deviceProfiles,
                  state.selectedProfile
              )
            : state.globalPrefs;
    }

    /**
     * Return the last saved preferences for the active editing scope (used when reverting a live preview).
     * @returns Saved ReceiverPreferences for global or active TV profile scope.
     */
    public getSavedPreferencesForActiveProfile(): ReceiverPreferences {
        const { state } = this.ctx;

        return state.selectedProfile.length > 0
            ? resolveDevicePreferences(
                  state.savedGlobalPrefs,
                  state.savedDeviceProfiles,
                  state.selectedProfile
              )
            : state.savedGlobalPrefs;
    }

    /**
     * Validate and commit current form edits into in-memory global or profile draft state.
     * @returns True when the draft is valid and committed, false on validation failure.
     */
    public commitCurrentFormDraft(): boolean {
        const draft = this.readPreferencesFromForm(true);

        if (draft === null) {
            return false;
        }

        const { state } = this.ctx;

        if (state.selectedProfile.length > 0) {
            state.deviceProfiles[state.selectedProfile] =
                diffReceiverPreferences(state.globalPrefs, draft);
        } else {
            state.globalPrefs = draft;
        }

        return true;
    }

    /**
     * Recompute and display live preference trade-off diagnostics for the current form draft.
     */
    public refreshPreferenceDiagnostics(): void {
        const draft = this.readPreferencesFromForm(false);

        this.renderDiagnosticList(
            this.ctx.elements.preferencesDiagnostics,
            draft !== null
                ? evaluatePreferenceDiagnostics(
                      draft,
                      this.ctx.state.activeLocale
                  )
                : Object.freeze([])
        );
    }

    /**
     * Update preset accent swatch aria-pressed and active styling for activeHex.
     * @param activeHex - Normalized `#RRGGBB`, `''` for default, or `'__none__'` to clear all swatches.
     */
    private syncAccentSwatches(activeHex: string): void {
        for (const button of this.ctx.elements.accentSwatchButtons) {
            const swatchHex = normalizeCustomAccentHex(
                button.getAttribute('data-accent-hex')
            );
            const isActive = swatchHex === activeHex;

            button.classList.toggle('isActive', isActive);
            button.setAttribute('aria-pressed', String(isActive));
        }
    }

    /**
     * Synchronize the custom hex text input, color picker, and swatch states to a normalized hex value.
     * @param rawHex - Candidate hex color string or empty string for Theme Default.
     */
    private syncAccentControls(rawHex: string): void {
        const { elements } = this.ctx;
        const normalized = normalizeCustomAccentHex(rawHex);

        elements.customAccentHexInput.value = normalized;
        elements.customAccentHexInput.removeAttribute('aria-invalid');
        elements.customAccentPicker.value = (
            normalized.length > 0 ? normalized : DEFAULT_ACCENT_PICKER_HEX
        ).toLowerCase();
        this.syncAccentSwatches(normalized);
    }

    /**
     * Live-validate custom accent hex input while typing without clobbering partial edits.
     */
    private handleCustomAccentHexInput(): void {
        const { elements } = this.ctx;
        const raw = elements.customAccentHexInput.value.trim();
        const normalized = normalizeCustomAccentHex(raw);

        if (normalized.length > 0) {
            elements.customAccentHexInput.removeAttribute('aria-invalid');
            elements.customAccentPicker.value = normalized.toLowerCase();
            this.syncAccentSwatches(normalized);

            return;
        }

        if (raw.length === 0) {
            elements.customAccentHexInput.removeAttribute('aria-invalid');
            elements.customAccentPicker.value = DEFAULT_ACCENT_PICKER_HEX;
            this.syncAccentSwatches('');

            return;
        }

        elements.customAccentHexInput.setAttribute('aria-invalid', 'true');
        this.syncAccentSwatches('__none__');
    }

    /**
     * Normalize valid/empty custom accent hex on change, or report clear feedback instead of silently discarding invalid hex.
     */
    private handleCustomAccentHexChange(): void {
        const { elements } = this.ctx;
        const raw = elements.customAccentHexInput.value.trim();

        if (raw.length === 0) {
            this.syncAccentControls('');

            return;
        }

        const normalized = normalizeCustomAccentHex(raw);

        if (normalized.length > 0) {
            this.syncAccentControls(normalized);

            return;
        }

        elements.customAccentHexInput.setAttribute('aria-invalid', 'true');
        this.syncAccentSwatches('__none__');
        this.ctx.showStatus(
            'error',
            ts('errInvalidAccentHex', this.ctx.state.activeLocale)
        );
    }

    /**
     * Validate custom bitrate cap in Mbps within [0.5, 500] even under novalidate forms.
     * @param parsedSelectCap - Preset bitrate cap parsed from the select dropdown.
     * @param reportError - When true, set aria-invalid and show a status banner error.
     * @returns Discriminated union indicating parsed bitrate cap or validation failure.
     */
    private parseCustomBitrateCap(
        parsedSelectCap: number | null,
        reportError: boolean
    ): Readonly<{ ok: false } | { ok: true; value: number | null }> {
        const { elements, state } = this.ctx;

        if (elements.maxBitrateSelect.value !== 'custom') {
            elements.customBitrateInput.removeAttribute('aria-invalid');

            return { ok: true, value: parsedSelectCap };
        }

        const rawCustom = elements.customBitrateInput.value.trim();
        const parsedMbps = Number(rawCustom);
        const isValid =
            rawCustom.length > 0 &&
            Number.isFinite(parsedMbps) &&
            parsedMbps >= MIN_CUSTOM_BITRATE_MBPS &&
            parsedMbps <= MAX_CUSTOM_BITRATE_MBPS;

        if (!isValid) {
            if (reportError) {
                elements.customBitrateInput.setAttribute(
                    'aria-invalid',
                    'true'
                );
                this.ctx.showStatus(
                    'error',
                    ts('errInvalidBitrate', state.activeLocale)
                );
            }

            return { ok: false };
        }

        elements.customBitrateInput.removeAttribute('aria-invalid');

        return { ok: true, value: Math.round(parsedMbps * 1_000_000) };
    }

    /**
     * Validate the custom accent hex text input when reading form preferences.
     * @param reportError - When true, flag aria-invalid and show a status banner error.
     * @returns Discriminated union indicating normalized hex string or validation failure.
     */
    private parseCustomAccentFromForm(
        reportError: boolean
    ): Readonly<{ ok: false } | { ok: true; value: string }> {
        const { elements, state } = this.ctx;
        const rawAccent = elements.customAccentHexInput.value.trim();
        const normalizedAccent = normalizeCustomAccentHex(rawAccent);

        if (rawAccent.length > 0 && normalizedAccent.length === 0) {
            if (reportError) {
                elements.customAccentHexInput.setAttribute(
                    'aria-invalid',
                    'true'
                );
                this.ctx.showStatus(
                    'error',
                    ts('errInvalidAccentHex', state.activeLocale)
                );
            }

            return { ok: false };
        }

        elements.customAccentHexInput.removeAttribute('aria-invalid');

        return { ok: true, value: normalizedAccent };
    }

    /**
     * Toggle visibility of the custom Mbps bitrate row based on the max bitrate select.
     */
    private syncCustomBitrateVisibility(): void {
        const { elements } = this.ctx;
        const isCustom = elements.maxBitrateSelect.value === 'custom';

        elements.customBitrateRow.classList.toggle('d-none', !isCustom);

        if (!isCustom) {
            elements.customBitrateInput.removeAttribute('aria-invalid');
        }
    }

    /**
     * Dim and disable subtitle style override selects when subtitleOverrideMode is not 'override'.
     */
    private syncSubtitleOverrideControls(): void {
        const { elements } = this.ctx;
        const disableOverrides =
            elements.subtitleOverrideModeSelect.value !== 'override';

        elements.subtitleOverrideControls.classList.toggle(
            'isDimmed',
            disableOverrides
        );
        elements.subtitleFontSizeSelect.disabled = disableOverrides;
        elements.subtitleTextColorSelect.disabled = disableOverrides;
        elements.subtitleEdgeStyleSelect.disabled = disableOverrides;
        elements.subtitleBgOpacitySelect.disabled = disableOverrides;
        elements.subtitleVerticalOffsetSelect.disabled = disableOverrides;
    }

    /**
     * Respond to bubbling change events anywhere inside #preferences-form.
     */
    private handlePreferencesFormChange(): void {
        this.syncCustomBitrateVisibility();
        this.syncSubtitleOverrideControls();
        this.refreshPreferenceDiagnostics();
    }

    /**
     * Reset either the active per-device profile overrides or global preferences to defaults.
     */
    private handleResetDefaultsClick(): void {
        const { state } = this.ctx;

        if (state.busy) {
            return;
        }

        if (state.selectedProfile.length > 0) {
            state.deviceProfiles[state.selectedProfile] = Object.freeze({});
            this.applyPreferencesToForm(state.globalPrefs);
            this.ctx.showStatus(
                'info',
                ts('statusProfileReset', state.activeLocale, {
                    name: state.selectedProfile
                })
            );

            return;
        }

        this.applyPreferencesToForm(DEFAULT_RECEIVER_PREFERENCES);
        this.ctx.showStatus(
            'info',
            ts('statusFormResetDefaults', state.activeLocale)
        );
    }

    /**
     * Validate and submit updated preferences and device profiles to Jellyfin.
     * @param event - Form submit Event.
     */
    private handleSaveSubmit(event: Event): void {
        event.preventDefault();

        const { state } = this.ctx;

        if (state.busy || state.session === null) {
            return;
        }

        const formPrefs = this.readPreferencesFromForm(true);

        if (formPrefs === null) {
            return;
        }

        const keepLiveOpen = state.liveRemoteActive;
        const selectedRemote = keepLiveOpen
            ? this.ctx.getSelectedRemoteSession()
            : null;
        const nextGlobalPrefs =
            state.selectedProfile.length > 0 ? state.globalPrefs : formPrefs;
        const nextProfiles: Record<string, Partial<ReceiverPreferences>> = {
            ...state.deviceProfiles
        };

        if (state.selectedProfile.length > 0) {
            nextProfiles[state.selectedProfile] = diffReceiverPreferences(
                state.globalPrefs,
                formPrefs
            );
        }

        const payload = mergeDisplayPreferencesDto(
            state.loadedDto,
            nextGlobalPrefs,
            nextProfiles
        );

        void this.runSaveFlow({
            activeLiveRemote: state.liveRemote,
            activeSession: state.session,
            keepLiveOpen,
            nextGlobalPrefs,
            nextProfiles,
            payload,
            selectedRemote
        });
    }

    /**
     * POST the merged DisplayPreferencesDto and handle post-save sign-out or live TV reload.
     * @param params - Captured snapshot of session, payload, and live remote context.
     */
    private async runSaveFlow(params: SaveOperationParams): Promise<void> {
        const { config, state } = this.ctx;
        const controller = new AbortController();

        state.activeAbort = controller;

        const { signal } = controller;

        this.ctx.setBusy(true);
        this.ctx.showStatus(
            'info',
            ts('statusSavingPrefs', state.activeLocale)
        );

        try {
            await runFetchWithTimeout(
                config,
                buildServerUrl(
                    params.activeSession.serverUrl,
                    buildDisplayPreferencesPath(params.activeSession.userId)
                ),
                {
                    body: JSON.stringify(params.payload),
                    headers: {
                        Authorization: buildSettingsAuthHeader(
                            config.clientVersion,
                            params.activeSession.accessToken
                        ),
                        'Content-Type': 'application/json'
                    },
                    method: 'POST'
                },
                signal,
                (response) => assertOkResponse(response, state.activeLocale)
            );

            if (params.activeSession.ownsSession && !params.keepLiveOpen) {
                await this.ctx.logoutOwnedSession(params.activeSession);

                if (this.ctx.isDisposed()) {
                    return;
                }

                this.ctx.clearConnectedSessionState();
                this.ctx.showStatus(
                    'success',
                    ts('statusSavedAndSignedOut', state.activeLocale)
                );

                return;
            }

            if (this.ctx.isDisposed()) {
                return;
            }

            await this.completePersistentSave(params, signal);
        } catch (error: unknown) {
            this.ctx.reportAsyncError(error);
        } finally {
            this.ctx.releaseAbortController(controller);
        }
    }

    /**
     * Update in-memory saved baselines after a persistent save and optionally push ReloadPreferences to the active TV.
     * @param params - Captured save operation snapshot.
     * @param signal - AbortSignal governing the optional live reload push.
     */
    private async completePersistentSave(
        params: SaveOperationParams,
        signal: AbortSignal
    ): Promise<void> {
        const { state } = this.ctx;

        state.loadedDto = params.payload;
        state.globalPrefs = params.nextGlobalPrefs;
        state.savedGlobalPrefs = params.nextGlobalPrefs;

        const persistedProfiles = parseDeviceProfiles(params.nextProfiles);

        state.deviceProfiles = { ...persistedProfiles };
        state.savedDeviceProfiles = persistedProfiles;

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

        if (
            params.activeLiveRemote !== null &&
            params.selectedRemote?.supportsRemoteControl === true
        ) {
            await this.pushLiveReloadAfterSave(
                params.activeLiveRemote,
                params.selectedRemote,
                signal
            );

            return;
        }

        this.ctx.showStatus(
            'success',
            ts('statusSavedPrefs', state.activeLocale)
        );
    }

    /**
     * Send a best-effort ReloadPreferences command to the currently selected controllable Chromecast.
     * @param activeLiveRemote - Active LiveRemoteHandle.
     * @param selectedRemote - Selected controllable ActiveRemoteSession.
     * @param signal - AbortSignal bounding the live push.
     */
    private async pushLiveReloadAfterSave(
        activeLiveRemote: LiveRemoteHandle,
        selectedRemote: ActiveRemoteSession,
        signal: AbortSignal
    ): Promise<void> {
        let reloadPushed: boolean;

        try {
            await activeLiveRemote.client.sendSessionCommand(
                selectedRemote.id,
                'SendString',
                buildTinkerNorthSendStringArgs({
                    tinkernorth: 'ReloadPreferences'
                }),
                signal
            );
            reloadPushed = true;
        } catch {
            reloadPushed = false;
        }

        if (this.ctx.isDisposed()) {
            return;
        }

        const locale = this.ctx.state.activeLocale;

        this.ctx.showStatus(
            'success',
            reloadPushed
                ? ts('statusSavedAndPushedLive', locale, {
                      device: selectedRemote.summary.deviceName
                  })
                : ts('statusSavedPushFailed', locale)
        );
    }
}
