import type { PublicSystemInfo } from '../jellyfin/types';
import { classifyServerAddress } from './networkDiagnostics';

export type ReachabilityLevel = 'error' | 'info' | 'ok' | 'warn';

export interface ReachabilityCheckItem {
    readonly level: ReachabilityLevel;
    readonly text: string;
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

    if (diag.isHttps) {
        items.push(
            Object.freeze({
                level: 'ok',
                text: 'HTTPS transport enabled (verify your certificate is publicly trusted, not self-signed).'
            })
        );
    } else if (
        isMixedContentBlocked(params.pageProtocol, params.serverAddress)
    ) {
        items.push(
            Object.freeze({
                level: 'error',
                text: 'This HTTPS page cannot call an http:// server (browser mixed-content block). Use the Jellyfin Web Console snippet below or switch your server to HTTPS.'
            })
        );
    } else {
        items.push(
            Object.freeze({
                level: 'warn',
                text: 'Plain HTTP is unencrypted on your LAN; trusted HTTPS is recommended for full Chromecast compatibility.'
            })
        );
    }

    if (diag.isPrivateIp) {
        items.push(
            Object.freeze({
                level: 'info',
                text: 'LAN-only private IP detected. Casting works on your local network without internet exposure.'
            })
        );
    }

    if (params.publicInfo) {
        const rawName = params.publicInfo.ServerName?.trim() ?? '';
        const serverName = rawName.length > 0 ? rawName : 'Jellyfin';
        const version = params.publicInfo.Version?.trim() ?? '';
        const label =
            version.length > 0 ? `${serverName} ${version}` : serverName;

        items.push(
            Object.freeze({
                level: 'ok',
                text: `Server reachable from this browser with CORS enabled (${label}).`
            })
        );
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
