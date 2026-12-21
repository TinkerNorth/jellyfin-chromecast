import { isAbortError } from '../../domain/guards';
import {
    evaluateCastReachability,
    isMixedContentBlocked,
    type ReachabilityCheckItem
} from '../../domain/settingsDiagnostics';
import {
    normalizeSettingsLocalePreference,
    resolveSettingsLocale,
    ts,
    type SettingsLocalePreference
} from '../../domain/settingsI18n';
import { buildServerUrl } from '../../jellyfin/client';
import {
    buildSettingsAuthHeader,
    buildUpdatedServerConfig,
    normalizeServerUrl,
    parseCastReceiverApplications,
    parsePublicSystemInfo,
    REACHABILITY_CLASS_BY_LEVEL,
    SettingsAppError,
    TINKERNORTH_CAST_APP_ID,
    TINKERNORTH_CAST_APP_NAME
} from './helpers';
import {
    applySettingsLocaleToDocument,
    assertOkResponse,
    readBrowserLocales,
    readJsonWithSignal,
    runFetchWithTimeout,
    toSettingsError,
    writeStoredLocale,
    writeStoredTheme
} from './transport';
import type {
    ConnectedSession,
    SettingsContext,
    StatusTone,
    ThemeMode
} from './types';

/**
 * Controls companion status banners, reachability probes, console snippet copy, server receiver registration, theme, and localization.
 */
export class DiagnosticsController {
    private readonly ctx: SettingsContext;

    /**
     * Construct a DiagnosticsController attached to the shared settings context.
     * @param ctx - Shared SettingsContext instance.
     */
    public constructor(ctx: SettingsContext) {
        this.ctx = ctx;
    }

    /**
     * Wire theme, locale, reachability, console snippet, and server receiver registration events.
     */
    public bindEvents(): void {
        const { elements, listeners } = this.ctx;

        listeners.add(elements.themeModeSystem, 'click', () => {
            this.applyTheme('system', true);
        });
        listeners.add(elements.themeModeDark, 'click', () => {
            this.applyTheme('dark', true);
        });
        listeners.add(elements.themeModeLight, 'click', () => {
            this.applyTheme('light', true);
        });
        listeners.add(elements.settingsLocaleSelect, 'change', () => {
            this.applyLocale(
                normalizeSettingsLocalePreference(
                    elements.settingsLocaleSelect.value
                ),
                true
            );
        });
        listeners.add(elements.checkReachabilityButton, 'click', () => {
            this.handleCheckReachabilityClick();
        });
        listeners.add(elements.copySnippetButton, 'click', () => {
            this.handleCopySnippetClick();
        });
        listeners.add(elements.installReceiverButton, 'click', () => {
            this.handleServerReceiverAction('install');
        });
        listeners.add(elements.removeReceiverButton, 'click', () => {
            this.handleServerReceiverAction('remove');
        });
    }

    /**
     * Update the top-level accessible status banner with tone styling and ARIA live semantics.
     * @param tone - Visual severity ('error' | 'info' | 'success').
     * @param message - Human-readable banner message.
     */
    public showStatus(tone: StatusTone, message: string): void {
        const { statusBanner } = this.ctx.elements;

        statusBanner.textContent = message;
        statusBanner.setAttribute(
            'role',
            tone === 'error' ? 'alert' : 'status'
        );
        statusBanner.setAttribute(
            'aria-live',
            tone === 'error' ? 'assertive' : 'polite'
        );
        statusBanner.classList.remove(
            'd-none',
            'statusError',
            'statusInfo',
            'statusSuccess'
        );

        if (tone === 'error') {
            statusBanner.classList.add('statusError');
        } else if (tone === 'success') {
            statusBanner.classList.add('statusSuccess');
        } else {
            statusBanner.classList.add('statusInfo');
        }
    }

    /**
     * Render reachability or preference diagnostic list items safely using textContent.
     * @param listElement - Target HTMLUListElement container.
     * @param items - Diagnostic items to display.
     */
    public renderDiagnosticList(
        listElement: HTMLUListElement,
        items: readonly ReachabilityCheckItem[]
    ): void {
        if (items.length === 0) {
            listElement.replaceChildren();
            listElement.classList.add('d-none');

            return;
        }

        const { doc } = this.ctx.config;
        const nodes = items.map((item) => {
            const li = doc.createElement('li');

            li.className = `reachabilityItem ${REACHABILITY_CLASS_BY_LEVEL[item.level]}`;
            li.textContent = item.text;

            return li;
        });

        listElement.replaceChildren(...nodes);
        listElement.classList.remove('d-none');
    }

    /**
     * Render the Jellyfin administrator Cast receiver registration status panel.
     * @param config - Loaded ServerConfiguration record, or null to hide the section.
     */
    public renderServerSetup(
        config: Readonly<Record<string, unknown>> | null
    ): void {
        const { elements, state } = this.ctx;

        if (config === null) {
            elements.serverSetupSection.classList.add('d-none');
            elements.serverSetupStatus.textContent = '';
            elements.serverSetupList.textContent = '';

            return;
        }

        const apps = parseCastReceiverApplications(config);
        const matchIndex = apps.findIndex(
            (entry) =>
                entry.Id.toUpperCase() === TINKERNORTH_CAST_APP_ID.toUpperCase()
        );

        if (matchIndex < 0) {
            elements.serverSetupStatus.textContent = ts(
                'serverSetupNotRegistered',
                state.activeLocale,
                { appId: TINKERNORTH_CAST_APP_ID }
            );
            elements.installReceiverButton.textContent = ts(
                'installReceiverButton',
                state.activeLocale
            );
            elements.installReceiverButton.classList.remove('d-none');
            elements.removeReceiverButton.classList.add('d-none');
        } else if (matchIndex > 0) {
            elements.serverSetupStatus.textContent = ts(
                'serverSetupNotFirst',
                state.activeLocale,
                { appId: TINKERNORTH_CAST_APP_ID }
            );
            elements.installReceiverButton.textContent = ts(
                'moveReceiverFirstButton',
                state.activeLocale
            );
            elements.installReceiverButton.classList.remove('d-none');
            elements.removeReceiverButton.classList.remove('d-none');
        } else {
            elements.serverSetupStatus.textContent = ts(
                'serverSetupInstalledDefault',
                state.activeLocale,
                { appId: TINKERNORTH_CAST_APP_ID }
            );
            elements.installReceiverButton.classList.add('d-none');
            elements.removeReceiverButton.classList.remove('d-none');
        }

        elements.serverSetupList.textContent =
            apps.length > 0
                ? ts('serverSetupRegisteredList', state.activeLocale, {
                      apps: apps
                          .map((entry) => `${entry.Name} (${entry.Id})`)
                          .join(', ')
                  })
                : ts('serverSetupNoReceivers', state.activeLocale);
        elements.serverSetupSection.classList.remove('d-none');
    }

    /**
     * Apply the selected UI color theme to documentElement and button toggle states.
     * @param nextTheme - Target ThemeMode ('system' | 'dark' | 'light').
     * @param persist - When true, save preference to localStorage.
     */
    public applyTheme(nextTheme: ThemeMode, persist: boolean): void {
        const { config, elements } = this.ctx;

        if (nextTheme === 'system') {
            config.doc.documentElement.removeAttribute('data-theme');
        } else {
            config.doc.documentElement.setAttribute('data-theme', nextTheme);
        }

        const isSystem = nextTheme === 'system';
        const isDark = nextTheme === 'dark';
        const isLight = nextTheme === 'light';

        elements.themeModeSystem.classList.toggle('isActive', isSystem);
        elements.themeModeSystem.setAttribute('aria-pressed', String(isSystem));
        elements.themeModeDark.classList.toggle('isActive', isDark);
        elements.themeModeDark.setAttribute('aria-pressed', String(isDark));
        elements.themeModeLight.classList.toggle('isActive', isLight);
        elements.themeModeLight.setAttribute('aria-pressed', String(isLight));

        if (persist) {
            writeStoredTheme(config.doc, nextTheme);
        }
    }

    /**
     * Apply the selected companion locale preference using explicit browser navigator locales.
     * @param nextPref - Target SettingsLocalePreference.
     * @param persist - When true, save preference to localStorage.
     */
    public applyLocale(
        nextPref: SettingsLocalePreference,
        persist: boolean
    ): void {
        const { config, elements, state } = this.ctx;
        const normalizedPref = normalizeSettingsLocalePreference(nextPref);

        state.activeLocale = resolveSettingsLocale(
            normalizedPref,
            readBrowserLocales(config.doc)
        );
        elements.settingsLocaleSelect.value = normalizedPref;
        applySettingsLocaleToDocument(config.doc, state.activeLocale);

        if (state.session !== null) {
            elements.connectionSummary.textContent = ts(
                'statusConnectedSummary',
                state.activeLocale,
                {
                    server: state.session.serverUrl,
                    user: state.session.userName
                }
            );
        }

        this.ctx.renderProfileSelector();
        this.renderServerSetup(state.loadedServerConfig);
        this.ctx.renderRemoteLocaleViews();
        this.ctx.refreshPreferenceDiagnostics();

        if (persist) {
            writeStoredLocale(config.doc, normalizedPref);
        }
    }

    /**
     * Validate the entered server URL and kick off a Cast reachability probe.
     */
    private handleCheckReachabilityClick(): void {
        const { config, elements, state } = this.ctx;

        if (state.busy) {
            return;
        }

        const normalizedUrl = normalizeServerUrl(elements.serverUrl.value);

        if (normalizedUrl === null) {
            elements.mixedContentHelper.classList.add('d-none');
            this.renderDiagnosticList(
                elements.reachabilityResults,
                evaluateCastReachability({
                    locale: state.activeLocale,
                    pageProtocol: config.pageProtocol,
                    serverAddress: elements.serverUrl.value
                })
            );
            this.showStatus(
                'error',
                ts('errInvalidServerUrl', state.activeLocale)
            );

            return;
        }

        if (isMixedContentBlocked(config.pageProtocol, normalizedUrl)) {
            elements.mixedContentHelper.classList.remove('d-none');
            this.renderDiagnosticList(
                elements.reachabilityResults,
                evaluateCastReachability({
                    locale: state.activeLocale,
                    pageProtocol: config.pageProtocol,
                    serverAddress: normalizedUrl
                })
            );
            this.showStatus('error', ts('errMixedContent', state.activeLocale));

            return;
        }

        elements.mixedContentHelper.classList.add('d-none');
        void this.runReachabilityProbe(normalizedUrl);
    }

    /**
     * Execute the async /System/Info/Public reachability probe and update diagnostics.
     * @param normalizedUrl - Validated http(s) Jellyfin server base URL.
     */
    private async runReachabilityProbe(normalizedUrl: string): Promise<void> {
        const { config, elements, state } = this.ctx;
        const controller = new AbortController();

        state.activeAbort = controller;

        const { signal } = controller;

        this.ctx.setBusy(true);
        this.showStatus(
            'info',
            ts('statusCheckingReachability', state.activeLocale)
        );

        try {
            const payload = await runFetchWithTimeout(
                config,
                buildServerUrl(normalizedUrl, 'System/Info/Public'),
                { method: 'GET' },
                signal,
                async (response, timeoutSignal) => {
                    if (!response.ok) {
                        throw new SettingsAppError(
                            ts('errPublicInfoHttpStatus', state.activeLocale, {
                                status: response.status
                            })
                        );
                    }

                    return readJsonWithSignal(response, timeoutSignal);
                }
            );
            const publicInfo = parsePublicSystemInfo(payload);

            if (publicInfo === null) {
                throw new SettingsAppError(
                    ts('errInvalidPublicInfo', state.activeLocale)
                );
            }

            const items = evaluateCastReachability({
                locale: state.activeLocale,
                pageProtocol: config.pageProtocol,
                publicInfo,
                serverAddress: normalizedUrl
            });

            this.renderDiagnosticList(elements.reachabilityResults, items);

            const hasIssue = items.some(
                (item) => item.level === 'error' || item.level === 'warn'
            );

            this.showStatus(
                hasIssue ? 'info' : 'success',
                ts(
                    hasIssue
                        ? 'statusReachabilityWarnings'
                        : 'statusReachabilityOk',
                    state.activeLocale
                )
            );
        } catch (error: unknown) {
            if (isAbortError(error) || this.ctx.isDisposed()) {
                return;
            }

            const settingsError = toSettingsError(error, state.activeLocale);
            const fetchError =
                settingsError?.message ??
                ts('errServerUnreachable', state.activeLocale);

            this.renderDiagnosticList(
                elements.reachabilityResults,
                evaluateCastReachability({
                    fetchError,
                    locale: state.activeLocale,
                    pageProtocol: config.pageProtocol,
                    serverAddress: normalizedUrl
                })
            );
            this.showStatus('error', fetchError);
        } finally {
            this.ctx.releaseAbortController(controller);
        }
    }

    /**
     * Copy the Jellyfin Web Console fallback snippet to the clipboard with status feedback.
     */
    private handleCopySnippetClick(): void {
        void this.runCopySnippet();
    }

    /**
     * Perform the async clipboard write and report outcome if still mounted.
     */
    private async runCopySnippet(): Promise<void> {
        let copied: boolean;

        try {
            await this.ctx.config.copyText(this.ctx.config.consoleSnippet);
            copied = true;
        } catch {
            copied = false;
        }

        if (this.ctx.isDisposed()) {
            return;
        }

        const locale = this.ctx.state.activeLocale;

        if (copied) {
            this.showStatus('success', ts('statusSnippetCopied', locale));
        } else {
            this.showStatus('error', ts('errSnippetCopyFailed', locale));
        }
    }

    /**
     * Install or remove TinkerNorth in Jellyfin's CastReceiverApplications server configuration.
     * @param action - 'install' to register first or 'remove' to unregister.
     */
    private handleServerReceiverAction(action: 'install' | 'remove'): void {
        const { state } = this.ctx;

        if (
            state.busy ||
            state.session === null ||
            state.loadedServerConfig === null
        ) {
            return;
        }

        const updatedConfig = buildUpdatedServerConfig(
            state.loadedServerConfig,
            action
        );

        void this.runServerReceiverAction(action, state.session, updatedConfig);
    }

    /**
     * POST the updated ServerConfiguration record to Jellyfin and refresh UI state.
     * @param action - 'install' or 'remove'.
     * @param activeSession - Connected administrator session.
     * @param updatedConfig - Updated ServerConfiguration payload.
     */
    private async runServerReceiverAction(
        action: 'install' | 'remove',
        activeSession: ConnectedSession,
        updatedConfig: Readonly<Record<string, unknown>>
    ): Promise<void> {
        const { config, state } = this.ctx;
        const controller = new AbortController();

        state.activeAbort = controller;

        const { signal } = controller;

        this.ctx.setBusy(true);
        this.showStatus(
            'info',
            ts(
                action === 'install'
                    ? 'statusRegisteringReceiver'
                    : 'statusRemovingReceiver',
                state.activeLocale
            )
        );

        try {
            await runFetchWithTimeout(
                config,
                buildServerUrl(activeSession.serverUrl, 'System/Configuration'),
                {
                    body: JSON.stringify(updatedConfig),
                    headers: {
                        Authorization: buildSettingsAuthHeader(
                            config.clientVersion,
                            activeSession.accessToken
                        ),
                        'Content-Type': 'application/json'
                    },
                    method: 'POST'
                },
                signal,
                (response) => assertOkResponse(response, state.activeLocale)
            );

            if (this.ctx.isDisposed()) {
                return;
            }

            state.loadedServerConfig = updatedConfig;
            this.renderServerSetup(updatedConfig);
            this.showStatus(
                'success',
                ts(
                    action === 'install'
                        ? 'statusReceiverRegistered'
                        : 'statusReceiverRemoved',
                    state.activeLocale,
                    {
                        appId: TINKERNORTH_CAST_APP_ID,
                        name: TINKERNORTH_CAST_APP_NAME
                    }
                )
            );
        } catch (error: unknown) {
            this.ctx.reportAsyncError(error);
        } finally {
            this.ctx.releaseAbortController(controller);
        }
    }
}
