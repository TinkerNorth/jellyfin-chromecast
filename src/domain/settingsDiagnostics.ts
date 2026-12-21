import type { JellyfinSessionSummary, PublicSystemInfo } from './jellyfinTypes';
import {
    classifyServerAddress,
    type ServerAddressDiagnostics
} from './networkDiagnostics';
import type { ReceiverPreferences } from './preferences';

export type ReachabilityLevel = 'error' | 'info' | 'ok' | 'warn';

export interface ReachabilityCheckItem {
    readonly level: ReachabilityLevel;
    readonly text: string;
}

export interface RemoteSessionDisplay {
    readonly detail: string;
    readonly deviceName: string;
    readonly hasDeviceName: boolean;
    readonly label: string;
}

/**
 * Determine whether browser mixed-content security blocks calling serverAddress from pageProtocol.
 * @param pageProtocol - Current browser page protocol (e.g. 'https:' or 'http:').
 * @param serverAddress - Target Jellyfin server URL.
 * @returns True when an HTTPS page attempts to contact an HTTP server.
 */
export function isMixedContentBlocked(
    pageProtocol: string,
    serverAddress: string
): boolean {
    return (
        pageProtocol.toLowerCase() === 'https:' &&
        classifyServerAddress(serverAddress).isHttp
    );
}

/**
 * Encode a string as a safe single-quoted JavaScript string literal, escaping all non-allowlisted characters.
 * @param value - Raw string value to embed in a generated JavaScript snippet.
 * @returns Escaped single-quoted JavaScript string literal.
 */
function formatJsStringLiteral(value: string): string {
    const escaped = value.replace(
        /[^0-9A-Za-z ._-]/g,
        (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`
    );

    return `'${escaped}'`;
}

/**
 * Build the zero-restart Jellyfin Web browser Console snippet for registering a Cast receiver.
 * @param appId - Google Cast Receiver Application ID.
 * @param appName - Display name for the Cast receiver entry in Jellyfin.
 * @returns Copy-pasteable JavaScript console snippet.
 */
export function buildConsoleInstallSnippet(
    appId: string,
    appName: string
): string {
    const idLiteral = formatJsStringLiteral(appId);
    const upperIdLiteral = formatJsStringLiteral(appId.toUpperCase());
    const nameLiteral = formatJsStringLiteral(appName);

    return [
        'ApiClient.getServerConfiguration().then((cfg) => {',
        '    const others = (cfg.CastReceiverApplications || []).filter(',
        `        (app) => String(app?.Id ?? '').toUpperCase() !== ${upperIdLiteral}`,
        '    );',
        '    cfg.CastReceiverApplications = [',
        `        { Id: ${idLiteral}, Name: ${nameLiteral} },`,
        '        ...others',
        '    ];',
        '    return ApiClient.updateServerConfiguration(cfg);',
        '});'
    ].join('\n');
}

/**
 * Resolve the HTTPS/HTTP transport reachability diagnostic check item.
 * @param diag - Classified server address diagnostics.
 * @param pageProtocol - Current hosting page protocol.
 * @param serverAddress - Target Jellyfin server URL.
 * @returns Frozen ReachabilityCheckItem for transport security.
 */
function buildTransportCheckItem(
    diag: ServerAddressDiagnostics,
    pageProtocol: string,
    serverAddress: string
): ReachabilityCheckItem {
    if (diag.isHttps) {
        return Object.freeze({
            level: 'ok',
            text: 'HTTPS transport enabled (verify your certificate is publicly trusted, not self-signed).'
        });
    }

    if (isMixedContentBlocked(pageProtocol, serverAddress)) {
        return Object.freeze({
            level: 'error',
            text: 'This HTTPS page cannot call an http:// server (browser mixed-content block). Use the Jellyfin Web Console snippet below or switch your server to HTTPS.'
        });
    }

    return Object.freeze({
        level: 'warn',
        text: 'Plain HTTP is unencrypted on your LAN; trusted HTTPS is recommended for full Chromecast compatibility.'
    });
}

/**
 * Build a reachability check item summarizing successful PublicSystemInfo CORS probe metadata.
 * @param publicInfo - Optional PublicSystemInfo returned by /System/Info/Public.
 * @returns Frozen ReachabilityCheckItem or null when absent.
 */
function buildPublicInfoCheckItem(
    publicInfo: PublicSystemInfo | null | undefined
): ReachabilityCheckItem | null {
    if (publicInfo === null || publicInfo === undefined) {
        return null;
    }

    const rawName = publicInfo.ServerName?.trim() ?? '';
    const serverName = rawName.length > 0 ? rawName : 'Jellyfin';
    const version = publicInfo.Version?.trim() ?? '';
    const label = version.length > 0 ? `${serverName} ${version}` : serverName;

    return Object.freeze({
        level: 'ok',
        text: `Server reachable from this browser with CORS enabled (${label}).`
    });
}

/**
 * Evaluate Chromecast and browser reachability checks for a Jellyfin server URL.
 * @param params - Server address, hosting page protocol, and optional probe outcome.
 * @returns Frozen list of actionable ReachabilityCheckItem diagnostics.
 */
export function evaluateCastReachability(
    params: Readonly<{
        fetchError?: string | null;
        pageProtocol: string;
        publicInfo?: PublicSystemInfo | null;
        serverAddress: string;
    }>
): readonly ReachabilityCheckItem[] {
    const diag = classifyServerAddress(params.serverAddress);

    if (!diag.isValid) {
        return Object.freeze([
            Object.freeze({
                level: 'error',
                text: 'Enter a valid http:// or https:// Jellyfin server URL.'
            })
        ]);
    }

    const items: ReachabilityCheckItem[] = [];

    if (diag.isLoopback) {
        items.push(
            Object.freeze({
                level: 'error',
                text: 'Chromecast cannot reach localhost or loopback addresses. Use your server LAN IP or domain name instead.'
            })
        );
    }

    if (diag.isLocalOnlyHostname) {
        items.push(
            Object.freeze({
                level: 'warn',
                text: 'Local hostnames may fail on Chromecast because Google Cast uses hardcoded Google DNS (8.8.8.8). Use a LAN IP or public domain.'
            })
        );
    }

    items.push(
        buildTransportCheckItem(diag, params.pageProtocol, params.serverAddress)
    );

    if (diag.isPrivateIp) {
        items.push(
            Object.freeze({
                level: 'info',
                text: 'LAN-only private IP detected. Casting works on your local network without internet exposure.'
            })
        );
    }

    const publicInfoItem = buildPublicInfoCheckItem(params.publicInfo);

    if (publicInfoItem !== null) {
        items.push(publicInfoItem);
    }

    const fetchError = params.fetchError?.trim() ?? '';

    if (fetchError.length > 0) {
        items.push(
            Object.freeze({
                level: 'error',
                text: fetchError
            })
        );
    }

    return Object.freeze(items);
}

/**
 * Evaluate receiver preference combinations for conflicting or noteworthy playback trade-offs.
 * @param prefs - Current ReceiverPreferences draft to inspect.
 * @returns Frozen list of actionable diagnostic hints, or an empty array when no conflicts exist.
 */
export function evaluatePreferenceDiagnostics(
    prefs: ReceiverPreferences
): readonly ReachabilityCheckItem[] {
    const items: ReachabilityCheckItem[] = [];

    if (prefs.enableSurroundSound && prefs.forceStereoDownmix) {
        items.push(
            Object.freeze({
                level: 'warn',
                text: 'Force Stereo Downmix overrides Surround Sound passthrough — audio will be limited to 2.0 stereo.'
            })
        );
    }

    if (!prefs.enableHdr && prefs.disableDolbyVision) {
        items.push(
            Object.freeze({
                level: 'info',
                text: 'HDR playback is disabled, so Dolby Vision is already disabled.'
            })
        );
    }

    if (
        !prefs.enableClientSubtitles &&
        (prefs.enableAssSubtitles || prefs.enablePgsSubtitles)
    ) {
        items.push(
            Object.freeze({
                level: 'info',
                text: 'Client-side canvas subtitles are disabled; ASS/SSA and PGS tracks will fall back to server burn-in.'
            })
        );
    }

    if (prefs.bufferProfile === 'fast' && prefs.maxBitrateCap === null) {
        items.push(
            Object.freeze({
                level: 'info',
                text: 'Fast Startup buffer with no bitrate cap may stall on high-bitrate 4K streams over Wi-Fi.'
            })
        );
    }

    return Object.freeze(items);
}

/**
 * Format an optional `[PlayMethod]` or `[PlayMethod: reasons]` suffix for a remote session play state.
 * @param session - Active JellyfinSessionSummary.
 * @returns Formatted play method suffix including leading space, or empty string when absent.
 */
function formatPlayMethodSuffix(session: JellyfinSessionSummary): string {
    const playMethod = session.playMethod?.trim() ?? '';

    if (playMethod.length === 0) {
        return '';
    }

    const reasons = (session.transcodeReasons ?? [])
        .map((reason) => reason.trim())
        .filter((reason) => reason.length > 0);

    return reasons.length > 0
        ? ` [${playMethod}: ${reasons.join(', ')}]`
        : ` [${playMethod}]`;
}

/**
 * Format the play-state and transcode-method suffix for a Jellyfin remote session summary.
 * @param session - Active JellyfinSessionSummary.
 * @returns Concise play state label (e.g. 'Playing: Dune [DirectPlay]' or 'Idle / Ready').
 */
function formatSessionPlayState(session: JellyfinSessionSummary): string {
    const rawTitle = session.NowPlayingItem?.Name?.trim() ?? '';
    const rawSeries = session.NowPlayingItem?.SeriesName?.trim() ?? '';
    const nowPlayingTitle =
        rawSeries.length > 0 && rawTitle.length > 0
            ? `${rawSeries} — ${rawTitle}`
            : rawTitle;

    if (nowPlayingTitle.length === 0) {
        return 'Idle / Ready';
    }

    const basePlayState =
        session.PlayState?.IsPaused === true
            ? `Paused: ${nowPlayingTitle}`
            : `Playing: ${nowPlayingTitle}`;

    return `${basePlayState}${formatPlayMethodSuffix(session)}`;
}

/**
 * Format an active Jellyfin Cast session summary into clean selector and status labels.
 * @param session - Active JellyfinSessionSummary reported by Jellyfin /Sessions.
 * @returns Frozen RemoteSessionDisplay with option label, detail line, and normalized device name.
 */
export function formatRemoteSessionSummary(
    session: JellyfinSessionSummary
): RemoteSessionDisplay {
    const rawDeviceName = session.DeviceName?.trim() ?? '';
    const hasDeviceName = rawDeviceName.length > 0;
    const deviceName = hasDeviceName ? rawDeviceName : 'Chromecast';
    const version = session.ApplicationVersion?.trim() ?? '';
    const label =
        version.length > 0 ? `${deviceName} (v${version})` : deviceName;
    const playStateText = formatSessionPlayState(session);
    const detail =
        version.length > 0
            ? `${deviceName} · v${version} · ${playStateText}`
            : `${deviceName} · ${playStateText}`;

    return Object.freeze({
        detail,
        deviceName,
        hasDeviceName,
        label
    });
}
