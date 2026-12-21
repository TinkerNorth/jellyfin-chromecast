import type { SupportedLocale } from './i18n';
import type { JellyfinSessionSummary, PublicSystemInfo } from './jellyfinTypes';
import {
    classifyServerAddress,
    type ServerAddressDiagnostics
} from './networkDiagnostics';
import type { ReceiverPreferences } from './preferences';
import { ts } from './settingsI18n';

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
 * @param locale - Target SupportedLocale.
 * @returns Frozen ReachabilityCheckItem for transport security.
 */
function buildTransportCheckItem(
    diag: ServerAddressDiagnostics,
    pageProtocol: string,
    serverAddress: string,
    locale: SupportedLocale
): ReachabilityCheckItem {
    if (diag.isHttps) {
        return Object.freeze({
            level: 'ok',
            text: ts('diagHttpsEnabled', locale)
        });
    }

    if (isMixedContentBlocked(pageProtocol, serverAddress)) {
        return Object.freeze({
            level: 'error',
            text: ts('diagMixedContentBlocked', locale)
        });
    }

    return Object.freeze({
        level: 'warn',
        text: ts('diagPlainHttp', locale)
    });
}

/**
 * Build a reachability check item summarizing successful PublicSystemInfo CORS probe metadata.
 * @param publicInfo - Optional PublicSystemInfo returned by /System/Info/Public.
 * @param locale - Target SupportedLocale.
 * @returns Frozen ReachabilityCheckItem or null when absent.
 */
function buildPublicInfoCheckItem(
    publicInfo: PublicSystemInfo | null | undefined,
    locale: SupportedLocale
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
        text: ts('diagCorsReachable', locale, { label })
    });
}

/**
 * Evaluate Chromecast and browser reachability checks for a Jellyfin server URL.
 * @param params - Server address, hosting page protocol, optional probe outcome, and optional locale.
 * @returns Frozen list of actionable ReachabilityCheckItem diagnostics.
 */
export function evaluateCastReachability(
    params: Readonly<{
        fetchError?: string | null;
        locale?: SupportedLocale;
        pageProtocol: string;
        publicInfo?: PublicSystemInfo | null;
        serverAddress: string;
    }>
): readonly ReachabilityCheckItem[] {
    const locale = params.locale ?? 'en';
    const diag = classifyServerAddress(params.serverAddress);

    if (!diag.isValid) {
        return Object.freeze([
            Object.freeze({
                level: 'error',
                text: ts('diagInvalidServerUrl', locale)
            })
        ]);
    }

    const items: ReachabilityCheckItem[] = [];

    if (diag.isLoopback) {
        items.push(
            Object.freeze({
                level: 'error',
                text: ts('diagLoopbackAddress', locale)
            })
        );
    }

    if (diag.isLocalOnlyHostname) {
        items.push(
            Object.freeze({
                level: 'warn',
                text: ts('diagLocalHostname', locale)
            })
        );
    }

    items.push(
        buildTransportCheckItem(
            diag,
            params.pageProtocol,
            params.serverAddress,
            locale
        )
    );

    if (diag.isPrivateIp) {
        items.push(
            Object.freeze({
                level: 'info',
                text: ts('diagPrivateIp', locale)
            })
        );
    }

    const publicInfoItem = buildPublicInfoCheckItem(params.publicInfo, locale);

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
 * @param locale - Target SupportedLocale (defaults to 'en').
 * @returns Frozen list of actionable diagnostic hints, or an empty array when no conflicts exist.
 */
export function evaluatePreferenceDiagnostics(
    prefs: ReceiverPreferences,
    locale: SupportedLocale = 'en'
): readonly ReachabilityCheckItem[] {
    const items: ReachabilityCheckItem[] = [];

    if (prefs.enableSurroundSound && prefs.forceStereoDownmix) {
        items.push(
            Object.freeze({
                level: 'warn',
                text: ts('diagPrefStereoOverridesSurround', locale)
            })
        );
    }

    if (!prefs.enableHdr && prefs.disableDolbyVision) {
        items.push(
            Object.freeze({
                level: 'info',
                text: ts('diagPrefHdrDisabledDv', locale)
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
                text: ts('diagPrefClientSubsDisabled', locale)
            })
        );
    }

    if (prefs.bufferProfile === 'fast' && prefs.maxBitrateCap === null) {
        items.push(
            Object.freeze({
                level: 'info',
                text: ts('diagPrefFastBufferUncapped', locale)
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
 * @param locale - Target SupportedLocale.
 * @returns Concise localized play state label (e.g. 'Playing: Dune [DirectPlay]' or 'Idle / Ready').
 */
function formatSessionPlayState(
    session: JellyfinSessionSummary,
    locale: SupportedLocale
): string {
    const rawTitle = session.NowPlayingItem?.Name?.trim() ?? '';
    const rawSeries = session.NowPlayingItem?.SeriesName?.trim() ?? '';
    const nowPlayingTitle =
        rawSeries.length > 0 && rawTitle.length > 0
            ? `${rawSeries} — ${rawTitle}`
            : rawTitle;

    if (nowPlayingTitle.length === 0) {
        return ts('remoteSessionIdle', locale);
    }

    const basePlayState =
        session.PlayState?.IsPaused === true
            ? ts('remoteSessionPaused', locale, { title: nowPlayingTitle })
            : ts('remoteSessionPlaying', locale, { title: nowPlayingTitle });

    return `${basePlayState}${formatPlayMethodSuffix(session)}`;
}

/**
 * Format an active Jellyfin Cast session summary into clean selector and status labels.
 * @param session - Active JellyfinSessionSummary reported by Jellyfin /Sessions.
 * @param locale - Target SupportedLocale (defaults to 'en').
 * @returns Frozen RemoteSessionDisplay with option label, detail line, and normalized device name.
 */
export function formatRemoteSessionSummary(
    session: JellyfinSessionSummary,
    locale: SupportedLocale = 'en'
): RemoteSessionDisplay {
    const rawDeviceName = session.DeviceName?.trim() ?? '';
    const hasDeviceName = rawDeviceName.length > 0;
    const deviceName = hasDeviceName ? rawDeviceName : 'Chromecast';
    const version = session.ApplicationVersion?.trim() ?? '';
    const label =
        version.length > 0 ? `${deviceName} (v${version})` : deviceName;
    const playStateText = formatSessionPlayState(session, locale);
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
