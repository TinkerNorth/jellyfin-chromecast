import { isRecord, readTrimmedString } from '../../domain/guards';
import { parseCustomPrefsBundle } from '../../domain/preferences';
import { isMixedContentBlocked } from '../../domain/settingsDiagnostics';
import { buildServerUrl } from '../../jellyfin/client';
import type {
    DisplayPreferencesDto,
    JellyfinSessionSummary,
    QuickConnectAuthRequest
} from '../../jellyfin/types';
import {
    buildDisplayPreferencesPath,
    buildSettingsAuthHeader,
    MIXED_CONTENT_ERROR_MESSAGE,
    normalizeServerUrl,
    parseAuthResult,
    parseDisplayPreferencesDto,
    SETTINGS_CLIENT_DEVICE_ID,
    SettingsAppError
} from './helpers';
import {
    createAbortError,
    createHttpError,
    fetchJsonWithTimeout,
    readJsonWithSignal,
    runFetchWithTimeout,
    sleep
} from './transport';
import type {
    AuthMode,
    ConnectedSession,
    LiveRemoteHandle,
    SettingsContext
} from './types';

interface RemoteProbeResult {
    readonly errorNote?: string;
    readonly sessions: readonly JellyfinSessionSummary[];
}

interface ConnectLoadOutcome {
    readonly dto: DisplayPreferencesDto;
    readonly nextLiveRemote: LiveRemoteHandle | null;
    readonly nextSession: ConnectedSession;
    readonly remoteProbe: RemoteProbeResult;
    readonly serverConfig: Readonly<Record<string, unknown>> | null;
    readonly wantsLiveRemote: boolean;
}

/**
 * Controls Jellyfin authentication (password, Quick Connect, access token), session loading, sign-out, and pagehide cleanup.
 */
export class AuthController {
    private readonly ctx: SettingsContext;
    private readonly onPageHide: () => void;

    /**
     * Construct an AuthController attached to the shared settings context.
     * @param ctx - Shared SettingsContext instance.
     */
    public constructor(ctx: SettingsContext) {
        this.ctx = ctx;
        this.onPageHide = (): void => {
            this.handlePageHide();
        };
    }

    /**
     * Register auth mode toggles, connection form submission, Quick Connect cancel, and disconnect button listeners.
     */
    public bindEvents(): void {
        const { elements, listeners } = this.ctx;

        listeners.add(elements.authModePassword, 'click', () => {
            this.setAuthMode('password');
        });
        listeners.add(elements.authModeQuickConnect, 'click', () => {
            this.setAuthMode('quickconnect');
        });
        listeners.add(elements.authModeToken, 'click', () => {
            this.setAuthMode('token');
        });
        listeners.add(elements.quickConnectCancelButton, 'click', () => {
            this.handleQuickConnectCancelClick();
        });
        listeners.add(elements.connectionForm, 'submit', (event) => {
            this.handleConnectSubmit(event);
        });
        listeners.add(elements.disconnectButton, 'click', () => {
            this.handleDisconnectClick();
        });
    }

    /**
     * Switch the visible authentication mode panel and aria-pressed button states.
     * @param nextMode - Target AuthMode ('password' | 'quickconnect' | 'token').
     */
    public setAuthMode(nextMode: AuthMode): void {
        const { elements, state } = this.ctx;

        if (state.busy) {
            return;
        }

        state.authMode = nextMode;

        const isPassword = nextMode === 'password';
        const isQuickConnect = nextMode === 'quickconnect';
        const isToken = nextMode === 'token';

        elements.authModePassword.classList.toggle('isActive', isPassword);
        elements.authModePassword.setAttribute(
            'aria-pressed',
            String(isPassword)
        );
        elements.authModeQuickConnect.classList.toggle(
            'isActive',
            isQuickConnect
        );
        elements.authModeQuickConnect.setAttribute(
            'aria-pressed',
            String(isQuickConnect)
        );
        elements.authModeToken.classList.toggle('isActive', isToken);
        elements.authModeToken.setAttribute('aria-pressed', String(isToken));
        elements.passwordFields.classList.toggle('d-none', !isPassword);
        elements.quickConnectFields.classList.toggle('d-none', !isQuickConnect);
        elements.tokenFields.classList.toggle('d-none', !isToken);
    }

    /**
     * Hide and clear the Quick Connect pairing code banner.
     */
    public hideQuickConnectCodeBox(): void {
        const { elements } = this.ctx;

        elements.quickConnectCodeBox.classList.add('d-none');
        elements.quickConnectCode.textContent = '';
        elements.quickConnectStatus.textContent = '';
    }

    /**
     * Best-effort logout for sessions created directly by this companion page (password or Quick Connect).
     * @param activeSession - ConnectedSession to sign out if owned.
     * @param keepalive - When true, set fetch keepalive for pagehide reliability.
     */
    public async logoutOwnedSession(
        activeSession: ConnectedSession,
        keepalive = false
    ): Promise<void> {
        if (!activeSession.ownsSession) {
            return;
        }

        const { config } = this.ctx;
        const logoutUrl = buildServerUrl(
            activeSession.serverUrl,
            'Sessions/Logout'
        );
        const logoutInit: Omit<RequestInit, 'signal'> = {
            headers: {
                Authorization: buildSettingsAuthHeader(
                    config.clientVersion,
                    activeSession.accessToken
                )
            },
            ...(keepalive ? { keepalive: true } : {}),
            method: 'POST'
        };

        try {
            if (keepalive) {
                await config.fetchFn(logoutUrl, logoutInit);

                return;
            }

            await runFetchWithTimeout(
                config,
                logoutUrl,
                logoutInit,
                undefined,
                () => Promise.resolve()
            );
        } catch {
            return;
        }
    }

    /**
     * Detach the window pagehide listener when no longer connected or on dispose.
     */
    public detachPageHideListener(): void {
        const { config, state } = this.ctx;

        if (!state.pageHideAttached) {
            return;
        }

        config.doc.defaultView?.removeEventListener(
            'pagehide',
            this.onPageHide
        );
        state.pageHideAttached = false;
    }

    /**
     * Disconnect from Jellyfin, sign out owned temporary sessions, and clear sensitive input values.
     */
    public handleDisconnectClick(): void {
        const { state } = this.ctx;

        if (state.busy || state.session === null) {
            return;
        }

        const activeSession = state.session;

        this.ctx.setBusy(true);

        void (async (): Promise<void> => {
            try {
                await this.logoutOwnedSession(activeSession);

                if (this.ctx.isDisposed()) {
                    return;
                }

                this.ctx.clearConnectedSessionState();
                this.ctx.showStatus('info', 'Disconnected from Jellyfin.');
            } finally {
                if (!this.ctx.isDisposed()) {
                    this.ctx.setBusy(false);
                }
            }
        })();
    }

    /**
     * Attach the window pagehide listener once connected so tab navigation cleans up secrets and owned sessions.
     */
    private attachPageHideListener(): void {
        const { config, state } = this.ctx;

        if (state.pageHideAttached || config.doc.defaultView === null) {
            return;
        }

        config.doc.defaultView.addEventListener('pagehide', this.onPageHide);
        state.pageHideAttached = true;
    }

    /**
     * Logout owned sessions with keepalive and clear in-memory session state and credentials on pagehide.
     */
    private handlePageHide(): void {
        const { elements, state } = this.ctx;
        const activeSession = state.session;

        if (activeSession?.ownsSession === true) {
            void this.logoutOwnedSession(activeSession, true);
        }

        this.ctx.clearConnectedSessionState();
        elements.statusBanner.classList.add('d-none');
        elements.statusBanner.textContent = '';
    }

    /**
     * Abort an in-flight Quick Connect session upon clicking Cancel.
     */
    private handleQuickConnectCancelClick(): void {
        const { state } = this.ctx;

        if (state.activeAbort === null) {
            return;
        }

        state.activeAbort.abort();
        state.activeAbort = null;
        this.hideQuickConnectCodeBox();
        this.ctx.setBusy(false);
        this.ctx.showStatus('info', 'Quick Connect cancelled.');
    }

    /**
     * Authenticate using Jellyfin username and password.
     * @param serverUrl - Normalized Jellyfin base URL.
     * @param signal - AbortSignal for cancellation.
     * @returns Owned ConnectedSession.
     */
    private async authenticateWithPassword(
        serverUrl: string,
        signal: AbortSignal
    ): Promise<ConnectedSession> {
        const { config, elements } = this.ctx;
        const username = elements.username.value.trim();
        const password = elements.password.value;

        if (username.length === 0) {
            throw new SettingsAppError('Enter your Jellyfin username.');
        }

        const payload = await fetchJsonWithTimeout(
            config,
            buildServerUrl(serverUrl, 'Users/AuthenticateByName'),
            {
                body: JSON.stringify({ Pw: password, Username: username }),
                headers: {
                    Authorization: buildSettingsAuthHeader(
                        config.clientVersion
                    ),
                    'Content-Type': 'application/json'
                },
                method: 'POST'
            },
            signal
        );

        return parseAuthResult(payload, username, serverUrl);
    }

    /**
     * Verify that Quick Connect is enabled on the target Jellyfin server.
     * @param serverUrl - Normalized Jellyfin base URL.
     * @param signal - AbortSignal for cancellation.
     */
    private async assertQuickConnectEnabled(
        serverUrl: string,
        signal: AbortSignal
    ): Promise<void> {
        const enabledPayload = await runFetchWithTimeout(
            this.ctx.config,
            buildServerUrl(serverUrl, 'QuickConnect/Enabled'),
            { method: 'GET' },
            signal,
            async (enabledRes, timeoutSignal) => {
                if (!enabledRes.ok) {
                    throw new SettingsAppError(
                        'Quick Connect is disabled or unsupported on this Jellyfin server.'
                    );
                }

                return readJsonWithSignal(enabledRes, timeoutSignal);
            }
        );

        if (enabledPayload !== true) {
            throw new SettingsAppError(
                'Quick Connect is disabled or unsupported on this Jellyfin server.'
            );
        }
    }

    /**
     * Call QuickConnect/Initiate with POST (falling back to GET on HTTP 405 for Jellyfin 10.8).
     * @param serverUrl - Normalized Jellyfin base URL.
     * @param authHeader - MediaBrowser Authorization header.
     * @param signal - AbortSignal for cancellation.
     * @returns Validated Quick Connect `{ code, secret }` pair.
     */
    private async initiateQuickConnect(
        serverUrl: string,
        authHeader: string,
        signal: AbortSignal
    ): Promise<Readonly<{ code: string; secret: string }>> {
        const tryInitiate = (
            method: 'GET' | 'POST'
        ): Promise<{ readonly payload: unknown; readonly status: number }> =>
            runFetchWithTimeout(
                this.ctx.config,
                buildServerUrl(serverUrl, 'QuickConnect/Initiate'),
                {
                    headers: { Authorization: authHeader },
                    method
                },
                signal,
                async (initRes, timeoutSignal) => {
                    if (initRes.status === 405 && method === 'POST') {
                        return { payload: null, status: 405 };
                    }

                    if (initRes.status === 401) {
                        throw new SettingsAppError(
                            'Quick Connect is disabled on this Jellyfin server.'
                        );
                    }

                    if (!initRes.ok) {
                        throw createHttpError(initRes.status);
                    }

                    return {
                        payload: await readJsonWithSignal(
                            initRes,
                            timeoutSignal
                        ),
                        status: initRes.status
                    };
                }
            );

        let initOutcome = await tryInitiate('POST');

        if (initOutcome.status === 405) {
            initOutcome = await tryInitiate('GET');
        }

        const initRecord = isRecord(initOutcome.payload)
            ? initOutcome.payload
            : null;
        const secret =
            initRecord !== null
                ? readTrimmedString(initRecord['Secret'])
                : undefined;
        const code =
            initRecord !== null
                ? readTrimmedString(initRecord['Code'])
                : undefined;

        if (secret === undefined || code === undefined) {
            throw new SettingsAppError(
                'Unexpected Quick Connect response from Jellyfin server.'
            );
        }

        return Object.freeze({ code, secret });
    }

    /**
     * Poll QuickConnect/Connect until approved, expired, rejected, aborted, or timed out.
     * @param serverUrl - Normalized Jellyfin base URL.
     * @param secret - Quick Connect secret returned by Initiate.
     * @param signal - AbortSignal for cancellation.
     */
    private async pollQuickConnectApproval(
        serverUrl: string,
        secret: string,
        signal: AbortSignal
    ): Promise<void> {
        const { config } = this.ctx;
        const startedAt = config.nowMs();

        for (;;) {
            await sleep(config.pollIntervalMs, signal);

            const pollPayload = await runFetchWithTimeout(
                config,
                buildServerUrl(
                    serverUrl,
                    `QuickConnect/Connect?secret=${encodeURIComponent(secret)}`
                ),
                { method: 'GET' },
                signal,
                async (pollRes, timeoutSignal) => {
                    if (pollRes.status === 401 || pollRes.status === 404) {
                        throw new SettingsAppError(
                            'Quick Connect code expired or was rejected. Try again.'
                        );
                    }

                    if (!pollRes.ok) {
                        throw createHttpError(pollRes.status);
                    }

                    return readJsonWithSignal(pollRes, timeoutSignal);
                }
            );

            if (
                isRecord(pollPayload) &&
                pollPayload['Authenticated'] === true
            ) {
                return;
            }

            if (config.nowMs() - startedAt >= config.quickConnectTimeoutMs) {
                throw new SettingsAppError(
                    'Quick Connect timed out waiting for approval. Try again.'
                );
            }
        }
    }

    /**
     * Complete the full Quick Connect check -> initiate -> poll -> authenticate flow.
     * @param serverUrl - Normalized Jellyfin base URL.
     * @param signal - AbortSignal for cancellation.
     * @returns Owned ConnectedSession.
     */
    private async authenticateWithQuickConnect(
        serverUrl: string,
        signal: AbortSignal
    ): Promise<ConnectedSession> {
        const { config, elements } = this.ctx;

        await this.assertQuickConnectEnabled(serverUrl, signal);

        const authHeader = buildSettingsAuthHeader(config.clientVersion);
        const { code, secret } = await this.initiateQuickConnect(
            serverUrl,
            authHeader,
            signal
        );

        elements.quickConnectCode.textContent = code;
        elements.quickConnectStatus.textContent =
            'Approve this code in your Jellyfin app (User Settings -> Quick Connect)…';
        elements.quickConnectCodeBox.classList.remove('d-none');
        elements.quickConnectCode.focus();

        try {
            await this.pollQuickConnectApproval(serverUrl, secret, signal);

            const authBody: QuickConnectAuthRequest = { Secret: secret };
            const authPayload = await fetchJsonWithTimeout(
                config,
                buildServerUrl(serverUrl, 'Users/AuthenticateWithQuickConnect'),
                {
                    body: JSON.stringify(authBody),
                    headers: {
                        Authorization: authHeader,
                        'Content-Type': 'application/json'
                    },
                    method: 'POST'
                },
                signal
            );

            return parseAuthResult(authPayload, 'Jellyfin User', serverUrl);
        } finally {
            this.hideQuickConnectCodeBox();
        }
    }

    /**
     * Authenticate using an existing Jellyfin user access token via Users/Me.
     * @param serverUrl - Normalized Jellyfin base URL.
     * @param signal - AbortSignal for cancellation.
     * @returns Non-owned ConnectedSession.
     */
    private async authenticateWithToken(
        serverUrl: string,
        signal: AbortSignal
    ): Promise<ConnectedSession> {
        const { config, elements } = this.ctx;
        const accessToken = elements.apiToken.value.trim();

        if (accessToken.length === 0) {
            throw new SettingsAppError(
                'Enter your Jellyfin user access token.'
            );
        }

        const payload = await fetchJsonWithTimeout(
            config,
            buildServerUrl(serverUrl, 'Users/Me'),
            {
                headers: {
                    Authorization: buildSettingsAuthHeader(
                        config.clientVersion,
                        accessToken
                    )
                },
                method: 'GET'
            },
            signal
        );
        const policyRecord =
            isRecord(payload) && isRecord(payload['Policy'])
                ? payload['Policy']
                : null;
        const isAdmin = policyRecord?.['IsAdministrator'] === true;
        const userId =
            isRecord(payload) && typeof payload['Id'] === 'string'
                ? payload['Id']
                : '';
        const userName =
            isRecord(payload) && typeof payload['Name'] === 'string'
                ? payload['Name']
                : 'Jellyfin User';

        if (userId.length === 0) {
            throw new SettingsAppError(
                'Unable to identify Jellyfin user for the provided token.'
            );
        }

        return Object.freeze({
            accessToken,
            isAdmin,
            ownsSession: false,
            serverUrl,
            userId,
            userName
        });
    }

    /**
     * Dispatch authentication according to the selected AuthMode.
     * @param mode - Selected AuthMode.
     * @param serverUrl - Normalized Jellyfin base URL.
     * @param signal - AbortSignal for cancellation.
     * @returns Authenticated ConnectedSession.
     */
    private authenticateByMode(
        mode: AuthMode,
        serverUrl: string,
        signal: AbortSignal
    ): Promise<ConnectedSession> {
        switch (mode) {
            case 'password':
                return this.authenticateWithPassword(serverUrl, signal);
            case 'quickconnect':
                return this.authenticateWithQuickConnect(serverUrl, signal);
            case 'token':
                return this.authenticateWithToken(serverUrl, signal);
        }
    }

    /**
     * Load Jellyfin ServerConfiguration when the authenticated user is an administrator.
     * @param activeSession - Connected Jellyfin session.
     * @param signal - AbortSignal for cancellation.
     * @returns ServerConfiguration record, or null when non-admin or unavailable.
     */
    private async fetchServerConfigIfAdmin(
        activeSession: ConnectedSession,
        signal: AbortSignal
    ): Promise<Readonly<Record<string, unknown>> | null> {
        if (!activeSession.isAdmin) {
            return null;
        }

        const { config } = this.ctx;

        try {
            return await runFetchWithTimeout(
                config,
                buildServerUrl(activeSession.serverUrl, 'System/Configuration'),
                {
                    headers: {
                        Authorization: buildSettingsAuthHeader(
                            config.clientVersion,
                            activeSession.accessToken
                        )
                    },
                    method: 'GET'
                },
                signal,
                async (response, timeoutSignal) => {
                    if (!response.ok) {
                        return null;
                    }

                    const payload = await readJsonWithSignal(
                        response,
                        timeoutSignal
                    );

                    return isRecord(payload) ? payload : null;
                }
            );
        } catch {
            return null;
        }
    }

    /**
     * Fetch the TinkerNorth Cast DisplayPreferencesDto for the connected user.
     * @param activeSession - Connected Jellyfin session.
     * @param signal - AbortSignal for cancellation.
     * @returns Parsed DisplayPreferencesDto.
     */
    private async fetchDisplayPreferences(
        activeSession: ConnectedSession,
        signal: AbortSignal
    ): Promise<DisplayPreferencesDto> {
        const { config } = this.ctx;
        const payload = await fetchJsonWithTimeout(
            config,
            buildServerUrl(
                activeSession.serverUrl,
                buildDisplayPreferencesPath(activeSession.userId)
            ),
            {
                headers: {
                    Authorization: buildSettingsAuthHeader(
                        config.clientVersion,
                        activeSession.accessToken
                    )
                },
                method: 'GET'
            },
            signal
        );

        return parseDisplayPreferencesDto(payload);
    }

    /**
     * Create a JellyfinClient live remote handle bound to the authenticated session.
     * @param activeSession - Connected Jellyfin session.
     * @returns Frozen LiveRemoteHandle.
     */
    private createSessionLiveRemote(
        activeSession: ConnectedSession
    ): LiveRemoteHandle {
        const { config } = this.ctx;

        return Object.freeze({
            client: config.createClient(
                {
                    accessToken: activeSession.accessToken,
                    clientVersion: config.clientVersion,
                    deviceId: SETTINGS_CLIENT_DEVICE_ID,
                    deviceName: 'Web Companion',
                    serverAddress: activeSession.serverUrl
                },
                config.fetchFn,
                config.nowMs,
                { requestTimeoutMs: config.requestTimeoutMs }
            ),
            userId: activeSession.userId
        });
    }

    /**
     * Query initial active Chromecast sessions when Live TV Remote is enabled.
     * @param remote - Active LiveRemoteHandle, or null when opt-in is disabled.
     * @param signal - AbortSignal for cancellation.
     * @returns Frozen RemoteProbeResult with sessions and optional errorNote.
     */
    private async fetchInitialRemoteSessions(
        remote: LiveRemoteHandle | null,
        signal: AbortSignal
    ): Promise<RemoteProbeResult> {
        if (remote === null) {
            return Object.freeze({ sessions: Object.freeze([]) });
        }

        try {
            const sessions = await remote.client.getActiveCastSessions(
                signal,
                remote.userId
            );

            return Object.freeze({ sessions });
        } catch {
            return Object.freeze({
                errorNote:
                    'Unable to query active Chromecast sessions right now. Click Refresh TVs to retry.',
                sessions: Object.freeze([])
            });
        }
    }

    /**
     * Validate connection inputs and initiate authentication and preference loading.
     * @param event - Form submit Event.
     */
    private handleConnectSubmit(event: Event): void {
        event.preventDefault();

        const { config, elements, state } = this.ctx;

        if (state.busy) {
            return;
        }

        const normalizedUrl = normalizeServerUrl(elements.serverUrl.value);

        if (normalizedUrl === null) {
            elements.mixedContentHelper.classList.add('d-none');
            this.ctx.showStatus(
                'error',
                'Enter a valid Jellyfin server URL starting with http:// or https://.'
            );

            return;
        }

        if (isMixedContentBlocked(config.pageProtocol, normalizedUrl)) {
            elements.mixedContentHelper.classList.remove('d-none');
            this.ctx.showStatus('error', MIXED_CONTENT_ERROR_MESSAGE);

            return;
        }

        elements.mixedContentHelper.classList.add('d-none');

        void this.runConnectFlow(
            normalizedUrl,
            state.authMode,
            elements.liveRemoteToggle.checked,
            state.session
        );
    }

    /**
     * Execute async authentication, clear credential inputs upon success, load server data, and commit session state.
     * @param normalizedUrl - Validated http(s) server URL.
     * @param selectedAuthMode - AuthMode captured at submit time.
     * @param wantsLiveRemote - Live TV Remote opt-in state captured at submit time.
     * @param previousSession - Prior ConnectedSession to log out after replacement.
     */
    private async runConnectFlow(
        normalizedUrl: string,
        selectedAuthMode: AuthMode,
        wantsLiveRemote: boolean,
        previousSession: ConnectedSession | null
    ): Promise<void> {
        const { elements, state } = this.ctx;
        const controller = new AbortController();

        state.activeAbort = controller;

        const { signal } = controller;

        this.ctx.setBusy(true);
        this.ctx.showStatus(
            'info',
            'Connecting to Jellyfin and loading preferences…'
        );

        let createdSession: ConnectedSession | null = null;

        try {
            const nextSession = await this.authenticateByMode(
                selectedAuthMode,
                normalizedUrl,
                signal
            );

            createdSession = nextSession;

            if (this.ctx.isCancelled(signal)) {
                throw createAbortError();
            }

            elements.password.value = '';
            elements.apiToken.value = '';

            const nextLiveRemote = wantsLiveRemote
                ? this.createSessionLiveRemote(nextSession)
                : null;
            const [dto, serverConfig, remoteProbe] = await Promise.all([
                this.fetchDisplayPreferences(nextSession, signal),
                this.fetchServerConfigIfAdmin(nextSession, signal),
                this.fetchInitialRemoteSessions(nextLiveRemote, signal)
            ]);

            if (this.ctx.isCancelled(signal)) {
                throw createAbortError();
            }

            createdSession = null;
            this.applyConnectedLoadResult({
                dto,
                nextLiveRemote,
                nextSession,
                remoteProbe,
                serverConfig,
                wantsLiveRemote
            });

            if (previousSession !== null) {
                await this.logoutOwnedSession(previousSession);
            }
        } catch (error: unknown) {
            if (createdSession !== null) {
                await this.logoutOwnedSession(createdSession);
            }

            this.ctx.reportAsyncError(error);
        } finally {
            this.ctx.releaseAbortController(controller);
        }
    }

    /**
     * Commit loaded preferences, profiles, server setup, and live remote UI after a successful connection.
     * @param outcome - Loaded DTO, session, config, and remote probe snapshot.
     */
    private applyConnectedLoadResult(outcome: ConnectLoadOutcome): void {
        const { elements, state } = this.ctx;
        const bundle = parseCustomPrefsBundle(outcome.dto.CustomPrefs);

        state.session = outcome.nextSession;
        state.liveRemote = outcome.nextLiveRemote;
        state.liveRemoteActive = outcome.wantsLiveRemote;
        state.loadedDto = outcome.dto;
        state.loadedServerConfig = outcome.serverConfig;
        state.globalPrefs = bundle.preferences;
        state.savedGlobalPrefs = bundle.preferences;
        state.deviceProfiles = { ...bundle.deviceProfiles };
        state.savedDeviceProfiles = bundle.deviceProfiles;
        state.selectedProfile = '';
        this.attachPageHideListener();

        if (outcome.wantsLiveRemote) {
            elements.liveRemoteCard.classList.remove('d-none');
            this.ctx.renderRemoteSessions(
                outcome.remoteProbe.sessions,
                outcome.remoteProbe.errorNote
            );
        } else {
            elements.liveRemoteCard.classList.add('d-none');
            this.ctx.renderRemoteSessions([]);
        }

        this.ctx.renderServerSetup(outcome.serverConfig);
        this.ctx.renderProfileSelector();
        this.ctx.applyPreferencesToForm(state.globalPrefs);
        elements.connectionSummary.textContent = `Connected as ${outcome.nextSession.userName} on ${outcome.nextSession.serverUrl}`;
        elements.preferencesSection.classList.remove('d-none');
        elements.preferencesHeading.focus();
        this.ctx.showStatus(
            'success',
            outcome.wantsLiveRemote
                ? `Loaded Cast receiver preferences for ${outcome.nextSession.userName} with Live TV Remote enabled.`
                : `Loaded Cast receiver preferences for ${outcome.nextSession.userName}.`
        );
    }
}
