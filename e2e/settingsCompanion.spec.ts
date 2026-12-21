import { expect, test } from '@playwright/test';
import {
    attachBrowserDiagnostics,
    expectZeroBrowserErrors,
    expectZeroStoredAuthTokens,
    isRecord,
    maybeCaptureShot,
    readDocumentSecurityMeta,
    readRecordArray,
    waitForFiniteAnimations
} from './helpers';
import { startTestServer } from './testServer';

test('v4.0.0 hosted settings companion page authenticates, loads preferences, persists updated CustomPrefs, and logs out cleanly', async ({
    page
}) => {
    const server = await startTestServer();
    const diagnostics = await attachBrowserDiagnostics(page);
    const externalRequests: string[] = [];

    page.on('request', (req) => {
        if (!req.url().startsWith('http://127.0.0.1:')) {
            externalRequests.push(req.url());
        }
    });

    try {
        await page.goto(server.settingsUrl, { waitUntil: 'networkidle' });

        expect(externalRequests).toStrictEqual([]);

        const securityMeta = await readDocumentSecurityMeta(page);

        expect(securityMeta.referrer).toBe('no-referrer');
        expect(securityMeta.csp).toContain("default-src 'none'");
        expect(securityMeta.csp).toContain("script-src 'self'");
        expect(securityMeta.csp).toContain("object-src 'none'");

        await expect(page.locator('#preferences-section')).toBeHidden();

        await page.click('#connect-button');
        await expect(page.locator('#status-banner')).toHaveAttribute(
            'role',
            'alert'
        );
        await expect(page.locator('#status-banner')).toHaveAttribute(
            'aria-live',
            'assertive'
        );

        await page.fill('#server-url', server.apiBaseUrl);
        await page.fill('#username', 'alice');
        await page.fill('#password', 's3cr3t');
        await page.click('#connect-button');

        await expect(page.locator('#preferences-section')).toBeVisible();
        await expect(page.locator('#preferences-heading')).toBeFocused();
        await expect(page.locator('#status-banner')).toHaveAttribute(
            'role',
            'status'
        );
        await expect(page.locator('#server-setup-section')).toBeVisible();
        await expect(page.locator('#server-setup-status')).toContainText(
            'not registered on this server yet'
        );

        await page.click('#install-receiver-button');

        await expect(page.locator('#server-setup-status')).toContainText(
            'installed and set as the default receiver'
        );
        await expect(page.locator('#install-receiver-button')).toBeHidden();
        await expect(page.locator('#remove-receiver-button')).toBeVisible();
        expect(server.savedServerConfigs).toHaveLength(1);

        const savedConfig = isRecord(server.savedServerConfigs[0])
            ? server.savedServerConfigs[0]
            : null;
        const savedCastApps =
            savedConfig !== null
                ? readRecordArray(savedConfig, 'CastReceiverApplications')
                : [];

        expect(savedCastApps).toStrictEqual([
            { Id: 'B6A716E6', Name: 'TinkerNorth' },
            { Id: 'F007D354', Name: 'Stable' }
        ]);

        await expect(page.locator('#pref-auto-skip-intro')).toBeChecked();
        await expect(page.locator('#pref-show-codec-badges')).toBeChecked();
        await expect(page.locator('#pref-show-up-next')).toBeChecked();

        await page.uncheck('#pref-auto-skip-intro');
        await page.selectOption('#pref-max-bitrate', 'custom');
        await expect(page.locator('#custom-bitrate-row')).toBeVisible();
        await page.fill('#pref-max-bitrate-custom', '25');
        await page.click('#save-button');

        await expect(page.locator('#status-banner')).toContainText(
            'Preferences saved to Jellyfin and temporary session signed out.'
        );
        await expect(page.locator('#preferences-section')).toBeHidden();
        await expect(page.locator('#server-setup-section')).toBeHidden();
        await expect(page.locator('#password')).toHaveValue('');

        const saveReq = server.requests.find(
            (r) =>
                r.method === 'POST' &&
                r.url.startsWith(
                    '/api/DisplayPreferences/usersettings?client=tinkernorth-cast'
                )
        );
        const saveBody = isRecord(saveReq?.body) ? saveReq.body : null;
        const savedCustomPrefs =
            saveBody !== null && isRecord(saveBody['CustomPrefs'])
                ? saveBody['CustomPrefs']
                : null;
        const logoutReq = server.requests.find(
            (r) => r.method === 'POST' && r.url === '/api/Sessions/Logout'
        );

        expect(saveReq).toBeDefined();
        expect(server.savedPreferences).toHaveLength(1);
        expect(savedCustomPrefs?.['autoSkipIntro']).toBe('false');
        expect(savedCustomPrefs?.['maxBitrateCap']).toBe('25000000');
        expect(savedCustomPrefs?.['showCodecBadges']).toBe('true');
        expect(savedCustomPrefs?.['showUpNext']).toBe('true');
        expect(logoutReq).toBeDefined();
        expect(logoutReq?.authorization).toContain('Token="settings-tok"');

        await expectZeroBrowserErrors(diagnostics);
    } finally {
        await server.close();
    }
});

test('hosted settings companion page runs Cast reachability pre-check, completes Quick Connect approval, saves preferences, and auto-logs out', async ({
    page
}) => {
    const server = await startTestServer();
    const diagnostics = await attachBrowserDiagnostics(page);
    const externalRequests: string[] = [];

    page.on('request', (req) => {
        if (!req.url().startsWith('http://127.0.0.1:')) {
            externalRequests.push(req.url());
        }
    });

    try {
        await page.goto(server.settingsUrl, { waitUntil: 'networkidle' });

        expect(externalRequests).toStrictEqual([]);

        const securityMeta = await readDocumentSecurityMeta(page);

        expect(securityMeta.referrer).toBe('no-referrer');
        expect(securityMeta.csp).toContain("default-src 'none'");
        expect(securityMeta.csp).toContain("script-src 'self'");
        expect(securityMeta.csp).toContain("object-src 'none'");

        await page.fill('#server-url', server.apiBaseUrl);
        await page.click('#check-reachability-button');

        const reachabilityResults = page.locator('#reachability-results');

        await expect(reachabilityResults).toBeVisible();
        await expect(reachabilityResults).toContainText(
            'E2E Home Server 10.10.7'
        );

        const publicInfoReq = server.requests.find(
            (r) => r.method === 'GET' && r.url === '/api/System/Info/Public'
        );

        expect(publicInfoReq).toBeDefined();
        expect(publicInfoReq?.authorization).toBeUndefined();

        await page.click('#auth-mode-quickconnect');
        await page.click('#connect-button');

        await expect(page.locator('#quickconnect-code-box')).toBeVisible();
        await expect(page.locator('#quickconnect-code')).toHaveText('842917');
        await expect(page.locator('#quickconnect-status')).toHaveAttribute(
            'aria-live',
            'polite'
        );
        await expect(page.locator('#quickconnect-code')).toBeFocused();

        await expect(page.locator('#preferences-section')).toBeVisible({
            timeout: 15_000
        });
        await expect(page.locator('#preferences-heading')).toBeFocused();
        await expect(page.locator('#connection-summary')).toContainText(
            'Connected as Alex'
        );
        await expect(page.locator('#quickconnect-code-box')).toBeHidden();
        await expect(page.locator('#server-setup-section')).toBeHidden();

        const initReq = server.requests.find(
            (r) => r.method === 'POST' && r.url === '/api/QuickConnect/Initiate'
        );
        const pollReqs = server.requests.filter(
            (r) =>
                r.method === 'GET' &&
                r.url === '/api/QuickConnect/Connect?secret=qc-secret-e2e'
        );
        const authQcReq = server.requests.find(
            (r) =>
                r.method === 'POST' &&
                r.url === '/api/Users/AuthenticateWithQuickConnect'
        );

        expect(initReq?.authorization).toMatch(/^MediaBrowser /);
        expect(initReq?.authorization).toContain('DeviceId=');
        expect(pollReqs).toHaveLength(2);
        expect(authQcReq?.authorization).toMatch(/^MediaBrowser /);
        expect(authQcReq?.authorization).toContain('DeviceId=');
        expect(authQcReq?.body).toStrictEqual({ Secret: 'qc-secret-e2e' });

        await expect(page.locator('#pref-show-up-next')).toBeChecked();
        await page.uncheck('#pref-show-up-next');
        await page.click('#save-button');

        await expect(page.locator('#status-banner')).toContainText(
            'Preferences saved to Jellyfin and temporary session signed out.'
        );
        await expect(page.locator('#preferences-section')).toBeHidden();

        const saveReq = server.requests.find(
            (r) =>
                r.method === 'POST' &&
                r.url.startsWith(
                    '/api/DisplayPreferences/usersettings?client=tinkernorth-cast'
                )
        );
        const saveBody = isRecord(saveReq?.body) ? saveReq.body : null;
        const savedCustomPrefs =
            saveBody !== null && isRecord(saveBody['CustomPrefs'])
                ? saveBody['CustomPrefs']
                : null;
        const logoutReq = server.requests.find(
            (r) => r.method === 'POST' && r.url === '/api/Sessions/Logout'
        );

        expect(saveReq).toBeDefined();
        expect(server.savedPreferences).toHaveLength(1);
        expect(savedCustomPrefs?.['showUpNext']).toBe('false');
        expect(logoutReq).toBeDefined();
        expect(logoutReq?.authorization).toContain('Token="token-qc-e2e"');
        expect(externalRequests).toStrictEqual([]);

        await expectZeroBrowserErrors(diagnostics);
    } finally {
        await server.close();
    }
});

test('Nord companion settings: theme toggle, live 6-loader picker, preference persistence, and receiver loader propagation', async ({
    page
}) => {
    const server = await startTestServer({ customPrefs: {} });
    const diagnostics = await attachBrowserDiagnostics(page);
    const externalRequests: string[] = [];

    page.on('request', (req) => {
        if (!req.url().startsWith('http://127.0.0.1:')) {
            externalRequests.push(req.url());
        }
    });

    try {
        await page.goto(server.settingsUrl, { waitUntil: 'networkidle' });

        expect(externalRequests).toStrictEqual([]);

        const securityMeta = await readDocumentSecurityMeta(page);

        expect(securityMeta.csp).toContain("style-src 'self'");

        const headerState = await page.evaluate(() => ({
            bodyText: document.body.textContent,
            lockupText:
                document.querySelector('.brandLockup')?.textContent ?? ''
        }));

        expect(headerState.lockupText).toContain('Jellyfin');
        expect(headerState.lockupText).toContain('TinkerNorth');
        expect(headerState.bodyText).not.toContain('\u00d7');

        await page.click('#theme-mode-dark');

        const darkTheme = await page.evaluate(() => ({
            bgTop: getComputedStyle(document.documentElement)
                .getPropertyValue('--bg-top')
                .trim(),
            color: getComputedStyle(document.body).color,
            dataTheme: document.documentElement.dataset['theme'] ?? null
        }));

        expect(darkTheme.dataTheme).toBe('dark');
        expect(darkTheme.bgTop).toBe('#151a24');

        await page.click('#theme-mode-light');

        const lightTheme = await page.evaluate(() => ({
            bgTop: getComputedStyle(document.documentElement)
                .getPropertyValue('--bg-top')
                .trim(),
            color: getComputedStyle(document.body).color,
            dataTheme: document.documentElement.dataset['theme'] ?? null
        }));

        expect(lightTheme.dataTheme).toBe('light');
        expect(lightTheme.bgTop).toBe('#eceff4');
        expect(lightTheme.color).not.toBe(darkTheme.color);

        await page.click('#theme-mode-system');

        const systemThemeAttr = await page.evaluate(() =>
            document.documentElement.getAttribute('data-theme')
        );

        expect(systemThemeAttr).toBeNull();

        await page.click('#theme-mode-dark');
        await page.fill('#server-url', server.apiBaseUrl);
        await page.fill('#username', 'alice');
        await page.fill('#password', 's3cr3t');
        await page.click('#connect-button');

        await expect(page.locator('#preferences-section')).toBeVisible();
        await expect(page.locator('#pref-loader-shimmer-nord')).toBeChecked();
        await expect(page.locator('.loaderCard')).toHaveCount(6);

        await maybeCaptureShot(page, '13-settings-dark', true);

        await page.click('#theme-mode-light');
        await expect(page.locator('html')).toHaveAttribute(
            'data-theme',
            'light'
        );
        await waitForFiniteAnimations(page);
        await maybeCaptureShot(page, '14-settings-light', true);

        await page.click('#theme-mode-dark');
        await page.click('label[for="pref-loader-pulse-tn"]');
        await expect(page.locator('#pref-loader-pulse-tn')).toBeChecked();
        await page.check('#pref-enable-cinema-intros');
        await page.uncheck('#pref-show-ambient-fanart');
        await page.uncheck('#pref-show-osd-toasts');
        await page.selectOption('#pref-pause-dim-delay', '300');
        await page.selectOption('#pref-photo-slideshow-sec', '12');
        await page.uncheck('#pref-photo-ken-burns');
        await page.click('#save-button');

        await expect(page.locator('#status-banner')).toContainText(
            'Preferences saved to Jellyfin and temporary session signed out.'
        );

        const saveReq = server.requests.find(
            (r) =>
                r.method === 'POST' &&
                r.url.startsWith(
                    '/api/DisplayPreferences/usersettings?client=tinkernorth-cast'
                )
        );
        const saveBody = isRecord(saveReq?.body) ? saveReq.body : null;
        const savedCustomPrefs =
            saveBody !== null && isRecord(saveBody['CustomPrefs'])
                ? saveBody['CustomPrefs']
                : null;

        expect(savedCustomPrefs?.['loaderStyle']).toBe('pulse-tn');
        expect(savedCustomPrefs?.['enableCinemaIntros']).toBe('true');
        expect(savedCustomPrefs?.['showAmbientFanart']).toBe('false');
        expect(savedCustomPrefs?.['showOsdToasts']).toBe('false');
        expect(savedCustomPrefs?.['pauseDimDelaySec']).toBe('300');
        expect(savedCustomPrefs?.['photoSlideshowSec']).toBe('12');
        expect(savedCustomPrefs?.['photoKenBurns']).toBe('false');

        await page.goto(server.receiverUrl, { waitUntil: 'networkidle' });
        await page.evaluate((apiBaseUrl: string) => {
            window.__testCast?.sendLegacy({
                accessToken: 'e2e-token',
                command: 'Identify',
                options: {},
                receiverName: 'Living Room TV',
                serverAddress: apiBaseUrl
            });
        }, server.apiBaseUrl);

        await page.waitForFunction(
            () => document.body.dataset['loader'] === 'pulse-tn'
        );

        const appliedLoader = await page.evaluate(() => {
            const pulse = document.querySelector(
                '#boot-loader .tn-loader-pulse'
            );
            const shimmer = document.querySelector(
                '#boot-loader .tn-loader-shimmer'
            );

            return {
                loader: document.body.dataset['loader'] ?? '',
                pulseDisplay:
                    pulse !== null ? getComputedStyle(pulse).display : '',
                shimmerDisplay:
                    shimmer !== null ? getComputedStyle(shimmer).display : ''
            };
        });

        expect(appliedLoader.loader).toBe('pulse-tn');
        expect(appliedLoader.pulseDisplay).toBe('flex');
        expect(appliedLoader.shimmerDisplay).toBe('none');

        await expectZeroBrowserErrors(diagnostics);
    } finally {
        await server.close();
    }
});

test('v4.4.0 companion /settings.html: per-device profile save + auto-logout with zero stored tokens, and opt-in Live TV Remote discovery, command pushes, and clean disconnect', async ({
    page
}) => {
    const server = await startTestServer({ customPrefs: {} });
    const diagnostics = await attachBrowserDiagnostics(page);

    try {
        await page.goto(server.settingsUrl, { waitUntil: 'networkidle' });

        await expect(page.locator('#live-remote-toggle')).not.toBeChecked();
        await expect(page.locator('#live-remote-card')).toBeHidden();

        await page.fill('#server-url', server.apiBaseUrl);
        await page.fill('#username', 'alice');
        await page.fill('#password', 's3cr3t');
        await page.click('#connect-button');

        await expect(page.locator('#preferences-section')).toBeVisible();
        await expect(page.locator('#live-remote-card')).toBeHidden();
        await expectZeroStoredAuthTokens(page);

        await expect(page.locator('#pref-tv-theme-nord')).toBeChecked();
        await expect(page.locator('#pref-ui-scale')).toHaveValue('standard');
        await expect(page.locator('#pref-pause-hud-style')).toHaveValue('rich');
        await expect(page.locator('#pref-buffer-profile')).toHaveValue(
            'balanced'
        );
        await expect(page.locator('#pref-max-resolution-cap')).toHaveValue(
            'auto'
        );
        await expect(page.locator('#pref-subtitle-override-mode')).toHaveValue(
            'follow'
        );
        await expect(page.locator('#pref-subtitle-text-color')).toBeDisabled();
        await expect(page.locator('#pref-subtitle-hdr-dimming')).toBeChecked();
        await expect(page.locator('#pref-show-music-visualizer')).toBeChecked();
        await expect(page.locator('#pref-lyrics-font-size')).toHaveValue(
            'normal'
        );
        await expect(page.locator('#pref-ambient-feed-source')).toHaveValue(
            'resume'
        );
        await expect(page.locator('#pref-ambient-rotation-sec')).toHaveValue(
            '30'
        );
        await expect(
            page.locator('#pref-ambient-minimal-mode')
        ).not.toBeChecked();

        await page.click('label[for="pref-tv-theme-cinema"]');
        await page.selectOption('#pref-ui-scale', 'large');
        await page.selectOption('#pref-buffer-profile', 'fast');
        await page.selectOption('#pref-pause-hud-style', 'minimal');
        await page.selectOption('#pref-subtitle-override-mode', 'override');
        await expect(page.locator('#pref-subtitle-text-color')).toBeEnabled();
        await page.selectOption('#pref-subtitle-text-color', '#FFE066');
        await page.selectOption('#pref-lyrics-font-size', 'large');

        await page.fill('#profile-name-input', 'Living Room Ultra');
        await page.click('#profile-add-btn');
        await expect(page.locator('#profile-select')).toHaveValue(
            'living room ultra'
        );

        await page.click('label[for="pref-tv-theme-oled"]');
        await page.selectOption('#pref-max-resolution-cap', '1080p');
        await page.selectOption('#pref-buffer-profile', 'stable');
        await page.check('#pref-force-stereo-downmix');
        await page.click('#save-button');

        await expect(page.locator('#status-banner')).toContainText(
            'Preferences saved to Jellyfin and temporary session signed out.'
        );
        await expect(page.locator('#preferences-section')).toBeHidden();
        await expectZeroStoredAuthTokens(page);

        const firstSaveReq = server.requests.find(
            (r) =>
                r.method === 'POST' &&
                r.url.startsWith(
                    '/api/DisplayPreferences/usersettings?client=tinkernorth-cast'
                )
        );
        const firstSaveBody = isRecord(firstSaveReq?.body)
            ? firstSaveReq.body
            : null;
        const savedCustomPrefs =
            firstSaveBody !== null && isRecord(firstSaveBody['CustomPrefs'])
                ? firstSaveBody['CustomPrefs']
                : null;

        expect(savedCustomPrefs?.['tvTheme']).toBe('cinema');
        expect(savedCustomPrefs?.['uiScale']).toBe('large');
        expect(savedCustomPrefs?.['bufferProfile']).toBe('fast');
        expect(savedCustomPrefs?.['pauseHudStyle']).toBe('minimal');
        expect(savedCustomPrefs?.['subtitleOverrideMode']).toBe('override');
        expect(savedCustomPrefs?.['subtitleTextColor']).toBe('#FFE066');
        expect(savedCustomPrefs?.['lyricsFontSize']).toBe('large');

        const rawProfiles =
            typeof savedCustomPrefs?.['deviceProfiles'] === 'string'
                ? savedCustomPrefs['deviceProfiles']
                : '';

        expect(rawProfiles.length).toBeGreaterThan(0);

        const parsedProfiles: unknown = JSON.parse(rawProfiles);

        expect(parsedProfiles).toStrictEqual({
            'living room ultra': {
                bufferProfile: 'stable',
                forceStereoDownmix: true,
                maxResolutionCap: '1080p',
                tvTheme: 'oled'
            }
        });

        const logoutCountAfterDefaultSave = server.requests.filter(
            (r) => r.method === 'POST' && r.url === '/api/Sessions/Logout'
        ).length;

        expect(logoutCountAfterDefaultSave).toBe(1);

        await page.check('#live-remote-toggle');
        await page.fill('#password', 's3cr3t');
        await page.click('#connect-button');

        await expect(page.locator('#live-remote-card')).toBeVisible();
        await expect(page.locator('#preferences-section')).toBeVisible();
        await expectZeroStoredAuthTokens(page);

        expect(
            server.requests.some(
                (r) =>
                    r.method === 'GET' &&
                    r.url ===
                        '/api/Sessions?activeWithinSeconds=960&controllableByUserId=u-1'
            )
        ).toBe(true);

        const remoteOptions = await page.evaluate(() =>
            Array.from(
                document.querySelectorAll<HTMLOptionElement>(
                    '#remote-session-select option'
                )
            ).map((opt) => ({
                text: opt.textContent.trim(),
                value: opt.value
            }))
        );

        expect(remoteOptions).toHaveLength(1);
        expect(remoteOptions[0]?.value).toBe('sess-cast-ultra');
        expect(remoteOptions[0]?.text).toContain('Living Room Ultra');

        await page.click('label[for="pref-tv-theme-jellyfin"]');
        await page.selectOption('#pref-ui-scale', 'compact');
        await page.click('#remote-preview-btn');

        await expect.poll(() => server.sessionCommands.length).toBe(1);
        await expect(page.locator('#remote-stats-btn')).toBeEnabled();

        const previewCmd = server.sessionCommands[0];
        const previewBody = isRecord(previewCmd?.body) ? previewCmd.body : null;
        const previewArgs =
            previewBody !== null && isRecord(previewBody['Arguments'])
                ? previewBody['Arguments']
                : null;
        const previewEnvelope: unknown =
            typeof previewArgs?.['String'] === 'string'
                ? JSON.parse(previewArgs['String'])
                : null;
        const previewPatch =
            isRecord(previewEnvelope) && isRecord(previewEnvelope['patch'])
                ? previewEnvelope['patch']
                : null;

        expect(previewCmd?.sessionId).toBe('sess-cast-ultra');
        expect(previewBody?.['Name']).toBe('SendString');
        expect(
            isRecord(previewEnvelope) ? previewEnvelope['tinkernorth'] : null
        ).toBe('PreviewPreferences');
        expect(previewPatch?.['tvTheme']).toBe('jellyfin');
        expect(previewPatch?.['uiScale']).toBe('compact');

        await page.click('#remote-stats-btn');
        await expect.poll(() => server.sessionCommands.length).toBe(2);
        await expect(page.locator('#remote-sleep-apply-btn')).toBeEnabled();
        expect(server.sessionCommands[1]).toStrictEqual({
            body: { Arguments: {}, Name: 'ToggleStats' },
            sessionId: 'sess-cast-ultra'
        });

        await page.selectOption('#remote-sleep-select', '30');
        await page.click('#remote-sleep-apply-btn');
        await expect.poll(() => server.sessionCommands.length).toBe(3);
        await expect(page.locator('#remote-sleep-apply-btn')).toBeEnabled();

        const sleep30Cmd = server.sessionCommands[2];
        const sleep30Body = isRecord(sleep30Cmd?.body) ? sleep30Cmd.body : null;
        const sleep30Args =
            sleep30Body !== null && isRecord(sleep30Body['Arguments'])
                ? sleep30Body['Arguments']
                : null;
        const sleep30Envelope: unknown =
            typeof sleep30Args?.['String'] === 'string'
                ? JSON.parse(sleep30Args['String'])
                : null;

        expect(sleep30Cmd?.sessionId).toBe('sess-cast-ultra');
        expect(sleep30Body?.['Name']).toBe('SendString');
        expect(sleep30Envelope).toStrictEqual({
            minutes: 30,
            mode: 'minutes',
            tinkernorth: 'SetSleepTimer'
        });

        await page.selectOption('#remote-sleep-select', 'end_of_item');
        await page.click('#remote-sleep-apply-btn');
        await expect.poll(() => server.sessionCommands.length).toBe(4);
        await expect(page.locator('#remote-reload-btn')).toBeEnabled();

        const sleepEndCmd = server.sessionCommands[3];
        const sleepEndBody = isRecord(sleepEndCmd?.body)
            ? sleepEndCmd.body
            : null;
        const sleepEndArgs =
            sleepEndBody !== null && isRecord(sleepEndBody['Arguments'])
                ? sleepEndBody['Arguments']
                : null;
        const sleepEndEnvelope: unknown =
            typeof sleepEndArgs?.['String'] === 'string'
                ? JSON.parse(sleepEndArgs['String'])
                : null;

        expect(sleepEndCmd?.sessionId).toBe('sess-cast-ultra');
        expect(sleepEndBody?.['Name']).toBe('SendString');
        expect(sleepEndEnvelope).toStrictEqual({
            mode: 'end_of_item',
            tinkernorth: 'SetSleepTimer'
        });

        await page.click('#remote-reload-btn');
        await expect.poll(() => server.sessionCommands.length).toBe(5);
        await expect(page.locator('#remote-disconnect-btn')).toBeEnabled();

        const reloadCmd = server.sessionCommands[4];
        const reloadBody = isRecord(reloadCmd?.body) ? reloadCmd.body : null;
        const reloadArgs =
            reloadBody !== null && isRecord(reloadBody['Arguments'])
                ? reloadBody['Arguments']
                : null;
        const reloadEnvelope: unknown =
            typeof reloadArgs?.['String'] === 'string'
                ? JSON.parse(reloadArgs['String'])
                : null;

        expect(reloadCmd?.sessionId).toBe('sess-cast-ultra');
        expect(reloadBody?.['Name']).toBe('SendString');
        expect(reloadEnvelope).toStrictEqual({
            tinkernorth: 'ReloadPreferences'
        });

        await expectZeroStoredAuthTokens(page);

        await page.click('#remote-disconnect-btn');
        await expect(page.locator('#live-remote-card')).toBeHidden();
        await expect(page.locator('#preferences-section')).toBeHidden();
        await expectZeroStoredAuthTokens(page);

        const logoutCountAfterDisconnect = server.requests.filter(
            (r) => r.method === 'POST' && r.url === '/api/Sessions/Logout'
        ).length;

        expect(logoutCountAfterDisconnect).toBe(2);

        await expectZeroBrowserErrors(diagnostics);
    } finally {
        await server.close();
    }
});

test('v4.5.0 companion /settings.html: controllableByUserId scoping, Live TV Remote transport/seek/tracks/sub-sync/revert-preview, custom accent swatch & ambient date persistence, and live de/es/fr/en i18n switcher', async ({
    page
}) => {
    const server = await startTestServer({ customPrefs: {} });
    const diagnostics = await attachBrowserDiagnostics(page);
    const externalRequests: string[] = [];

    page.on('request', (req) => {
        if (!req.url().startsWith('http://127.0.0.1:')) {
            externalRequests.push(req.url());
        }
    });

    try {
        await page.goto(server.settingsUrl, { waitUntil: 'networkidle' });

        expect(externalRequests).toStrictEqual([]);
        await expectZeroStoredAuthTokens(page);

        await page.selectOption('#settings-locale-select', 'de');
        await expect(page.locator('html')).toHaveAttribute('lang', 'de');
        await expect(page.locator('h1')).toHaveText(
            'Cast-Receiver-Einstellungen'
        );
        await expect(page.locator('#connect-heading')).toHaveText(
            'Mit Jellyfin verbinden'
        );
        await expect(page.locator('#live-remote-heading')).toHaveText(
            'Live-TV-Fernbedienung & Vorschau'
        );
        await expect(page.locator('#preferences-heading')).toHaveText(
            'Receiver-Einstellungen'
        );
        expect(
            await page.evaluate(() =>
                window.localStorage.getItem('tinkernorth-settings-locale')
            )
        ).toBe('de');

        await page.selectOption('#settings-locale-select', 'es');
        await expect(page.locator('html')).toHaveAttribute('lang', 'es');
        await expect(page.locator('h1')).toHaveText(
            'Ajustes del receptor Cast'
        );
        await expect(page.locator('#connect-heading')).toHaveText(
            'Conectar con Jellyfin'
        );
        await expect(page.locator('#live-remote-heading')).toHaveText(
            'Control remoto y vista previa en vivo'
        );
        await expect(page.locator('#preferences-heading')).toHaveText(
            'Preferencias del receptor'
        );
        expect(
            await page.evaluate(() =>
                window.localStorage.getItem('tinkernorth-settings-locale')
            )
        ).toBe('es');

        await page.selectOption('#settings-locale-select', 'fr');
        await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
        await expect(page.locator('h1')).toHaveText(
            'Réglages du récepteur Cast'
        );
        await expect(page.locator('#connect-heading')).toHaveText(
            'Connexion à Jellyfin'
        );
        await expect(page.locator('#live-remote-heading')).toHaveText(
            'Télécommande TV et aperçu en direct'
        );
        await expect(page.locator('#preferences-heading')).toHaveText(
            'Préférences du récepteur'
        );
        expect(
            await page.evaluate(() =>
                window.localStorage.getItem('tinkernorth-settings-locale')
            )
        ).toBe('fr');

        expect(await diagnostics.getCspViolations()).toStrictEqual([]);
        await page.reload({ waitUntil: 'networkidle' });

        await expect(page.locator('#settings-locale-select')).toHaveValue('fr');
        await expect(page.locator('h1')).toHaveText(
            'Réglages du récepteur Cast'
        );

        await page.selectOption('#settings-locale-select', 'en');
        await expect(page.locator('html')).toHaveAttribute('lang', 'en');
        await expect(page.locator('h1')).toHaveText('Cast Receiver Settings');
        await expect(page.locator('#connect-heading')).toHaveText(
            'Connect to Jellyfin'
        );
        await expect(page.locator('#live-remote-heading')).toHaveText(
            'Live TV Remote & Preview Deck'
        );
        await expect(page.locator('#preferences-heading')).toHaveText(
            'Receiver Preferences'
        );
        expect(
            await page.evaluate(() =>
                window.localStorage.getItem('tinkernorth-settings-locale')
            )
        ).toBe('en');

        await page.fill('#server-url', server.apiBaseUrl);
        await page.fill('#username', 'alice');
        await page.fill('#password', 's3cr3t');
        await page.check('#live-remote-toggle');
        await page.click('#connect-button');

        await expect(page.locator('#live-remote-card')).toBeVisible();
        await expect(page.locator('#preferences-section')).toBeVisible();
        await expectZeroStoredAuthTokens(page);

        expect(
            server.requests.some(
                (r) =>
                    r.method === 'GET' &&
                    r.url ===
                        '/api/Sessions?activeWithinSeconds=960&controllableByUserId=u-1'
            )
        ).toBe(true);

        await expect(page.locator('#remote-session-info')).toContainText(
            'Transcode: VideoRangeTypeNotSupported'
        );
        await expect(page.locator('#remote-audio-select')).toHaveValue('1');
        await expect(page.locator('#remote-subtitle-select')).toHaveValue('2');

        await page.click('#remote-play-pause-btn');
        await expect.poll(() => server.playstateCommands.length).toBe(1);
        await expect(page.locator('#remote-stop-btn')).toBeEnabled();
        expect(server.playstateCommands[0]).toStrictEqual({
            command: 'PlayPause',
            seekPositionTicks: null,
            sessionId: 'sess-cast-ultra'
        });

        await page.click('#remote-stop-btn');
        await expect.poll(() => server.playstateCommands.length).toBe(2);
        await expect(page.locator('#remote-prev-btn')).toBeEnabled();
        expect(server.playstateCommands[1]).toStrictEqual({
            command: 'Stop',
            seekPositionTicks: null,
            sessionId: 'sess-cast-ultra'
        });

        await page.click('#remote-prev-btn');
        await expect.poll(() => server.playstateCommands.length).toBe(3);
        await expect(page.locator('#remote-next-btn')).toBeEnabled();
        expect(server.playstateCommands[2]).toStrictEqual({
            command: 'PreviousTrack',
            seekPositionTicks: null,
            sessionId: 'sess-cast-ultra'
        });

        await page.click('#remote-next-btn');
        await expect.poll(() => server.playstateCommands.length).toBe(4);
        await expect(page.locator('#remote-back-btn')).toBeEnabled();
        expect(server.playstateCommands[3]).toStrictEqual({
            command: 'NextTrack',
            seekPositionTicks: null,
            sessionId: 'sess-cast-ultra'
        });

        await page.click('#remote-back-btn');
        await expect.poll(() => server.playstateCommands.length).toBe(5);
        await expect(page.locator('#remote-fwd-btn')).toBeEnabled();
        expect(server.playstateCommands[4]).toStrictEqual({
            command: 'Rewind',
            seekPositionTicks: null,
            sessionId: 'sess-cast-ultra'
        });

        await page.click('#remote-fwd-btn');
        await expect.poll(() => server.playstateCommands.length).toBe(6);
        await expect(page.locator('#remote-audio-select')).toBeEnabled();
        expect(server.playstateCommands[5]).toStrictEqual({
            command: 'FastForward',
            seekPositionTicks: null,
            sessionId: 'sess-cast-ultra'
        });

        await page.selectOption('#remote-audio-select', '4');
        await expect.poll(() => server.sessionCommands.length).toBe(1);
        await expect(page.locator('#remote-subtitle-select')).toBeEnabled();
        expect(server.sessionCommands[0]).toStrictEqual({
            body: { Arguments: { Index: '4' }, Name: 'SetAudioStreamIndex' },
            sessionId: 'sess-cast-ultra'
        });
        await expect(page.locator('#remote-audio-select')).toHaveValue('4');

        await page.selectOption('#remote-subtitle-select', '3');
        await expect.poll(() => server.sessionCommands.length).toBe(2);
        await expect(page.locator('#remote-subtitle-select')).toBeEnabled();
        expect(server.sessionCommands[1]).toStrictEqual({
            body: {
                Arguments: { Index: '3' },
                Name: 'SetSubtitleStreamIndex'
            },
            sessionId: 'sess-cast-ultra'
        });
        await expect(page.locator('#remote-subtitle-select')).toHaveValue('3');

        await page.selectOption('#remote-subtitle-select', '-1');
        await expect.poll(() => server.sessionCommands.length).toBe(3);
        await expect(page.locator('#remote-sub-offset-fwd-btn')).toBeEnabled();
        expect(server.sessionCommands[2]).toStrictEqual({
            body: {
                Arguments: { Index: '-1' },
                Name: 'SetSubtitleStreamIndex'
            },
            sessionId: 'sess-cast-ultra'
        });

        await page.click('#remote-sub-offset-fwd-btn');
        await expect.poll(() => server.sessionCommands.length).toBe(4);
        await expect(
            page.locator('#remote-sub-offset-reset-btn')
        ).toBeEnabled();

        const subFwdCmd = server.sessionCommands[3];
        const subFwdBody = isRecord(subFwdCmd?.body) ? subFwdCmd.body : null;
        const subFwdArgs =
            subFwdBody !== null && isRecord(subFwdBody['Arguments'])
                ? subFwdBody['Arguments']
                : null;
        const subFwdEnvelope: unknown =
            typeof subFwdArgs?.['String'] === 'string'
                ? JSON.parse(subFwdArgs['String'])
                : null;

        expect(subFwdCmd?.sessionId).toBe('sess-cast-ultra');
        expect(subFwdBody?.['Name']).toBe('SendString');
        expect(subFwdEnvelope).toStrictEqual({
            deltaMs: 500,
            tinkernorth: 'SetSubtitleOffset'
        });

        await page.click('#remote-sub-offset-reset-btn');
        await expect.poll(() => server.sessionCommands.length).toBe(5);
        await expect(page.locator('#remote-preview-btn')).toBeEnabled();

        const subResetCmd = server.sessionCommands[4];
        const subResetBody = isRecord(subResetCmd?.body)
            ? subResetCmd.body
            : null;
        const subResetArgs =
            subResetBody !== null && isRecord(subResetBody['Arguments'])
                ? subResetBody['Arguments']
                : null;
        const subResetEnvelope: unknown =
            typeof subResetArgs?.['String'] === 'string'
                ? JSON.parse(subResetArgs['String'])
                : null;

        expect(subResetCmd?.sessionId).toBe('sess-cast-ultra');
        expect(subResetBody?.['Name']).toBe('SendString');
        expect(subResetEnvelope).toStrictEqual({
            offsetMs: 0,
            tinkernorth: 'SetSubtitleOffset'
        });

        await page.click('label[for="pref-tv-theme-cinema"]');
        await page.click('#pref-accent-swatch-aurora-amber');
        await expect(page.locator('#pref-custom-accent-hex')).toHaveValue(
            '#D08770'
        );
        await expect(
            page.locator('#pref-accent-swatch-aurora-amber')
        ).toHaveAttribute('aria-pressed', 'true');
        await page.check('#pref-show-ambient-date');

        await page.click('#remote-preview-btn');
        await expect.poll(() => server.sessionCommands.length).toBe(6);
        await expect(page.locator('#remote-revert-preview-btn')).toBeEnabled();

        const previewCmd = server.sessionCommands[5];
        const previewBody = isRecord(previewCmd?.body) ? previewCmd.body : null;
        const previewArgs =
            previewBody !== null && isRecord(previewBody['Arguments'])
                ? previewBody['Arguments']
                : null;
        const previewEnvelope: unknown =
            typeof previewArgs?.['String'] === 'string'
                ? JSON.parse(previewArgs['String'])
                : null;
        const previewPatch =
            isRecord(previewEnvelope) && isRecord(previewEnvelope['patch'])
                ? previewEnvelope['patch']
                : null;

        expect(previewPatch?.['customAccentHex']).toBe('#D08770');
        expect(previewPatch?.['showAmbientDate']).toBe(true);
        expect(previewPatch?.['tvTheme']).toBe('cinema');

        await page.click('#remote-revert-preview-btn');
        await expect.poll(() => server.sessionCommands.length).toBe(7);
        await expect(page.locator('#save-button')).toBeEnabled();

        await expect(page.locator('#pref-tv-theme-nord')).toBeChecked();
        await expect(page.locator('#pref-custom-accent-hex')).toHaveValue('');
        await expect(
            page.locator('#pref-accent-swatch-default')
        ).toHaveAttribute('aria-pressed', 'true');
        await expect(
            page.locator('#pref-accent-swatch-aurora-amber')
        ).toHaveAttribute('aria-pressed', 'false');
        await expect(page.locator('#pref-show-ambient-date')).not.toBeChecked();

        const revertCmd = server.sessionCommands[6];
        const revertBody = isRecord(revertCmd?.body) ? revertCmd.body : null;
        const revertArgs =
            revertBody !== null && isRecord(revertBody['Arguments'])
                ? revertBody['Arguments']
                : null;
        const revertEnvelope: unknown =
            typeof revertArgs?.['String'] === 'string'
                ? JSON.parse(revertArgs['String'])
                : null;

        expect(revertCmd?.sessionId).toBe('sess-cast-ultra');
        expect(revertBody?.['Name']).toBe('SendString');
        expect(revertEnvelope).toStrictEqual({
            tinkernorth: 'ReloadPreferences'
        });

        await page.click('#pref-accent-swatch-aurora-amber');
        await page.check('#pref-show-ambient-date');
        await page.click('#save-button');

        await expect(page.locator('#status-banner')).toContainText(
            'Preferences saved to Jellyfin and pushed live to Living Room Ultra.'
        );
        await expect.poll(() => server.sessionCommands.length).toBe(8);

        const saveReq = server.requests.find(
            (r) =>
                r.method === 'POST' &&
                r.url.startsWith(
                    '/api/DisplayPreferences/usersettings?client=tinkernorth-cast'
                )
        );
        const saveBody = isRecord(saveReq?.body) ? saveReq.body : null;
        const savedCustomPrefs =
            saveBody !== null && isRecord(saveBody['CustomPrefs'])
                ? saveBody['CustomPrefs']
                : null;

        expect(savedCustomPrefs?.['customAccentHex']).toBe('#D08770');
        expect(savedCustomPrefs?.['showAmbientDate']).toBe('true');

        await expectZeroStoredAuthTokens(page);

        await page.click('#remote-disconnect-btn');
        await expect(page.locator('#live-remote-card')).toBeHidden();
        await expect(page.locator('#preferences-section')).toBeHidden();

        await page.uncheck('#live-remote-toggle');
        await page.fill('#password', 's3cr3t');
        await page.click('#connect-button');

        await expect(page.locator('#preferences-section')).toBeVisible();
        await expect(page.locator('#pref-custom-accent-hex')).toHaveValue(
            '#D08770'
        );
        await expect(
            page.locator('#pref-accent-swatch-aurora-amber')
        ).toHaveAttribute('aria-pressed', 'true');
        await expect(page.locator('#pref-show-ambient-date')).toBeChecked();

        await expectZeroStoredAuthTokens(page);
        await expectZeroBrowserErrors(diagnostics);
    } finally {
        await server.close();
    }
});

test('v4.5.1 companion /settings.html read-only Chromecast session fallback under strict CSP, disabled remote controls with working Save, and switching to a controllable session', async ({
    page
}) => {
    const server = await startTestServer({
        customPrefs: {},
        sessionsMode: 'readonly-fallback'
    });
    const diagnostics = await attachBrowserDiagnostics(page);
    const externalRequests: string[] = [];

    page.on('request', (req) => {
        if (!req.url().startsWith('http://127.0.0.1:')) {
            externalRequests.push(req.url());
        }
    });

    try {
        await page.goto(server.settingsUrl, { waitUntil: 'networkidle' });

        expect(externalRequests).toStrictEqual([]);

        const securityMeta = await readDocumentSecurityMeta(page);

        expect(securityMeta.referrer).toBe('no-referrer');
        expect(securityMeta.csp).toContain("default-src 'none'");
        expect(securityMeta.csp).toContain("script-src 'self'");
        expect(securityMeta.csp).toContain("style-src 'self'");

        await page.fill('#server-url', server.apiBaseUrl);
        await page.fill('#username', 'alice');
        await page.fill('#password', 's3cr3t');
        await page.check('#live-remote-toggle');
        await page.click('#connect-button');

        await expect(page.locator('#live-remote-card')).toBeVisible();
        await expect(page.locator('#preferences-section')).toBeVisible();
        await expectZeroStoredAuthTokens(page);

        const sessionRequestUrls = server.requests
            .filter(
                (r) => r.method === 'GET' && r.url.startsWith('/api/Sessions?')
            )
            .map((r) => r.url);

        expect(sessionRequestUrls).toStrictEqual([
            '/api/Sessions?activeWithinSeconds=960&controllableByUserId=u-1',
            '/api/Sessions?activeWithinSeconds=960'
        ]);

        const initialOptions = await page.evaluate(() => {
            const select = document.getElementById('remote-session-select');

            if (!(select instanceof HTMLSelectElement)) {
                return [];
            }

            return Array.from(select.options).map((option) => ({
                text: option.textContent.trim(),
                value: option.value
            }));
        });

        expect(initialOptions).toStrictEqual([
            {
                text: 'Den Chromecast (v4.5.1) — Read-only',
                value: 'sess-own-ro'
            }
        ]);

        await expect(page.locator('#remote-session-info')).toHaveText(
            'Den Chromecast · v4.5.1 · Playing: Blade Runner 2049 [Transcode: VideoRangeTypeNotSupported, AudioCodecNotSupported]'
        );

        const readOnlyNotice = page.locator('#remote-readonly-notice');

        await expect(readOnlyNotice).toBeVisible();
        await expect(readOnlyNotice).not.toHaveClass(/\bd-none\b/);
        await expect(readOnlyNotice).toContainText('Read-only live status');
        await expect(readOnlyNotice).toContainText('Authorization');
        await expect(readOnlyNotice).toContainText('/socket');
        await expect(readOnlyNotice).toContainText('Save to Jellyfin');

        const remoteControlSelectors = [
            '#remote-prev-btn',
            '#remote-back-btn',
            '#remote-play-pause-btn',
            '#remote-stop-btn',
            '#remote-fwd-btn',
            '#remote-next-btn',
            '#remote-audio-select',
            '#remote-subtitle-select',
            '#remote-sub-offset-back-btn',
            '#remote-sub-offset-reset-btn',
            '#remote-sub-offset-fwd-btn',
            '#remote-preview-btn',
            '#remote-revert-preview-btn',
            '#remote-reload-btn',
            '#remote-stats-btn',
            '#remote-sleep-select',
            '#remote-sleep-apply-btn'
        ];

        for (const selector of remoteControlSelectors) {
            await expect(page.locator(selector)).toBeDisabled();
        }

        await expect(page.locator('#remote-session-select')).toBeEnabled();
        await expect(page.locator('#remote-refresh-btn')).toBeEnabled();
        await expect(page.locator('#remote-create-profile-btn')).toBeEnabled();
        await expect(page.locator('#save-button')).toBeEnabled();

        await page.click('#pref-accent-swatch-aurora-amber');
        await page.check('#pref-show-ambient-date');
        await page.click('#save-button');

        await expect(page.locator('#status-banner')).toHaveText(
            'Preferences saved to Jellyfin.'
        );
        expect(server.savedPreferences).toHaveLength(1);
        expect(server.sessionCommands).toStrictEqual([]);

        const saveReq = server.requests.find(
            (r) =>
                r.method === 'POST' &&
                r.url.startsWith(
                    '/api/DisplayPreferences/usersettings?client=tinkernorth-cast'
                )
        );
        const saveBody = isRecord(saveReq?.body) ? saveReq.body : null;
        const savedCustomPrefs =
            saveBody !== null && isRecord(saveBody['CustomPrefs'])
                ? saveBody['CustomPrefs']
                : null;

        expect(savedCustomPrefs?.['customAccentHex']).toBe('#D08770');
        expect(savedCustomPrefs?.['showAmbientDate']).toBe('true');

        server.setSessionsMode('mixed-fallback');
        await page.click('#remote-refresh-btn');

        await expect
            .poll(() =>
                page.evaluate(() => {
                    const select = document.getElementById(
                        'remote-session-select'
                    );

                    if (!(select instanceof HTMLSelectElement)) {
                        return [];
                    }

                    return Array.from(select.options).map((option) => ({
                        text: option.textContent.trim(),
                        value: option.value
                    }));
                })
            )
            .toStrictEqual([
                {
                    text: 'Living Room Ultra (v4.5.1)',
                    value: 'sess-cast-ultra'
                },
                {
                    text: 'Den Chromecast (v4.5.1) — Read-only',
                    value: 'sess-own-ro'
                }
            ]);

        await expect(page.locator('#remote-session-select')).toHaveValue(
            'sess-own-ro'
        );
        await expect(readOnlyNotice).toBeVisible();

        await page.selectOption('#remote-session-select', 'sess-cast-ultra');

        await expect(readOnlyNotice).toBeHidden();
        await expect(readOnlyNotice).toHaveClass(/\bd-none\b/);
        await expect(page.locator('#remote-session-info')).toHaveText(
            'Living Room Ultra · v4.5.1 · Playing: Interstellar [Transcode: VideoRangeTypeNotSupported]'
        );

        for (const selector of remoteControlSelectors) {
            await expect(page.locator(selector)).toBeEnabled();
        }

        await page.click('#remote-play-pause-btn');
        await expect.poll(() => server.playstateCommands.length).toBe(1);
        expect(server.playstateCommands[0]).toStrictEqual({
            command: 'PlayPause',
            seekPositionTicks: null,
            sessionId: 'sess-cast-ultra'
        });

        await page.selectOption('#remote-session-select', 'sess-own-ro');

        await expect(readOnlyNotice).toBeVisible();

        for (const selector of remoteControlSelectors) {
            await expect(page.locator(selector)).toBeDisabled();
        }

        await expectZeroStoredAuthTokens(page);
        await expectZeroBrowserErrors(diagnostics);
    } finally {
        await server.close();
    }
});

test('v4.7.0 companion /settings.html translates dynamic showStatus banners in de/es/fr and immediately refreshes Live TV Remote session summary after PlayPause and NextTrack', async ({
    page
}) => {
    const server = await startTestServer({ customPrefs: {} });
    const diagnostics = await attachBrowserDiagnostics(page);

    try {
        await page.goto(server.settingsUrl, { waitUntil: 'networkidle' });

        const countSessionsGets = (): number =>
            server.requests.filter(
                (r) => r.method === 'GET' && r.url.startsWith('/api/Sessions?')
            ).length;

        // 1. German (de): dynamic validation, reachability, connect, PlayPause & NextTrack status banners + live background GET /Sessions refresh
        await page.selectOption('#settings-locale-select', 'de');
        await page.fill('#server-url', 'not-a-url');
        await page.click('#check-reachability-button');
        await expect(page.locator('#status-banner')).toHaveText(
            'Gib eine gültige Jellyfin-Server-URL ein, die mit http:// oder https:// beginnt.'
        );

        await page.fill('#server-url', server.apiBaseUrl);
        await page.click('#check-reachability-button');
        await expect(page.locator('#status-banner')).toHaveText(
            'Cast-Erreichbarkeitsprüfung mit Warnungen oder Problemen abgeschlossen.'
        );

        await page.fill('#username', 'alice');
        await page.fill('#password', 's3cr3t');
        await page.check('#live-remote-toggle');
        await page.click('#connect-button');

        await expect(page.locator('#live-remote-card')).toBeVisible();
        await expect(page.locator('#status-banner')).toHaveText(
            'Cast-Receiver-Einstellungen für alice mit aktivierter Live-TV-Fernbedienung geladen.'
        );
        await expect(page.locator('#remote-session-info')).toHaveText(
            'Living Room Ultra · Wiedergabe: Interstellar [Transcode: VideoRangeTypeNotSupported]'
        );

        const sessionsBeforePlayPause = countSessionsGets();

        await page.click('#remote-play-pause-btn');
        await expect(page.locator('#status-banner')).toHaveText(
            'Wiedergabe / Pause auf Living Room Ultra umgeschaltet.'
        );
        await expect
            .poll(countSessionsGets)
            .toBeGreaterThan(sessionsBeforePlayPause);
        await expect(page.locator('#remote-session-info')).toHaveText(
            'Living Room Ultra · Pausiert: Interstellar [Transcode: VideoRangeTypeNotSupported]'
        );

        const sessionsBeforeNextTrack = countSessionsGets();

        await page.click('#remote-next-btn');
        await expect(page.locator('#status-banner')).toHaveText(
            'Zum nächsten Titel auf Living Room Ultra gesprungen.'
        );
        await expect
            .poll(countSessionsGets)
            .toBeGreaterThan(sessionsBeforeNextTrack);
        await expect(page.locator('#remote-session-info')).toHaveText(
            'Living Room Ultra · Wiedergabe: Arrival [Transcode: VideoRangeTypeNotSupported]'
        );

        // 2. Spanish (es): dynamic reset-defaults and PlayPause status banners + immediate session summary update
        await page.selectOption('#settings-locale-select', 'es');
        await expect(page.locator('#remote-session-info')).toHaveText(
            'Living Room Ultra · Reproduciendo: Arrival [Transcode: VideoRangeTypeNotSupported]'
        );

        await page.click('#reset-defaults-button');
        await expect(page.locator('#status-banner')).toHaveText(
            'Formulario restablecido a los valores recomendados. Pulsa Guardar en Jellyfin para aplicar.'
        );

        const sessionsBeforeEsPlayPause = countSessionsGets();

        await page.click('#remote-play-pause-btn');
        await expect(page.locator('#status-banner')).toHaveText(
            'Reproducción / Pausa alternada en Living Room Ultra.'
        );
        await expect
            .poll(countSessionsGets)
            .toBeGreaterThan(sessionsBeforeEsPlayPause);
        await expect(page.locator('#remote-session-info')).toHaveText(
            'Living Room Ultra · En pausa: Arrival [Transcode: VideoRangeTypeNotSupported]'
        );

        // 3. French (fr): dynamic NextTrack and disconnect status banners + immediate session summary update
        await page.selectOption('#settings-locale-select', 'fr');
        await expect(page.locator('#remote-session-info')).toHaveText(
            'Living Room Ultra · En pause : Arrival [Transcode: VideoRangeTypeNotSupported]'
        );

        const sessionsBeforeFrNextTrack = countSessionsGets();

        await page.click('#remote-next-btn');
        await expect(page.locator('#status-banner')).toHaveText(
            'Passé à la piste suivante sur Living Room Ultra.'
        );
        await expect
            .poll(countSessionsGets)
            .toBeGreaterThan(sessionsBeforeFrNextTrack);
        await expect(page.locator('#remote-session-info')).toHaveText(
            'Living Room Ultra · Lecture : Interstellar [Transcode: VideoRangeTypeNotSupported]'
        );

        await page.click('#remote-disconnect-btn');
        await expect(page.locator('#live-remote-card')).toBeHidden();
        await expect(page.locator('#status-banner')).toHaveText(
            'Déconnecté de Jellyfin.'
        );

        await expectZeroStoredAuthTokens(page);
        await expectZeroBrowserErrors(diagnostics);
    } finally {
        await server.close();
    }
});
