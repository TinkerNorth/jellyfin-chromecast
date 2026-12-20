import type { PublicSystemInfo } from '../jellyfin/types';
import { t, type SupportedLocale } from './i18n';

export interface ServerAddressDiagnostics {
    readonly hostname: string;
    readonly isHttp: boolean;
    readonly isHttps: boolean;
    readonly isLocalOnlyHostname: boolean;
    readonly isLoopback: boolean;
    readonly isPrivateIp: boolean;
    readonly isValid: boolean;
    readonly protocol: 'http:' | 'https:' | null;
}

export interface ResolutionFailureInput {
    readonly errorCode: string;
    readonly httpStatus?: number;
    readonly isConnectionError: boolean;
    readonly isTimeout?: boolean;
    readonly serverAddress?: string;
}

export type RecoveryErrorKind = 'auth' | 'fatal' | 'network' | 'not_found';

export interface RecoveryErrorState {
    readonly autoReturnAtMs?: number;
    readonly guidance: string;
    readonly headline: string;
    readonly itemTitle?: string;
    readonly kind: RecoveryErrorKind;
    readonly maxRetries?: number;
    readonly nextItemTitle?: string;
    readonly nextRetryAtMs?: number;
    readonly retryAttempt?: number;
    readonly skipNextAtMs?: number;
    readonly steps?: readonly string[];
    readonly techCode: string;
}

export interface StructuredErrorInput {
    readonly autoReturnAtMs?: number;
    readonly errorCode: string;
    readonly httpStatus?: number;
    readonly isConnectionError?: boolean;
    readonly isStall?: boolean;
    readonly isTimeout?: boolean;
    readonly itemTitle?: string;
    readonly locale?: SupportedLocale;
    readonly maxRetries?: number;
    readonly nextItemTitle?: string;
    readonly nextRetryAtMs?: number;
    readonly retryAttempt?: number;
    readonly serverAddress?: string;
    readonly skipNextAtMs?: number;
}

export type ReachabilityLevel = 'error' | 'info' | 'ok' | 'warn';

export interface ReachabilityCheckItem {
    readonly level: ReachabilityLevel;
    readonly text: string;
}

const INVALID_SERVER_DIAGNOSTICS: ServerAddressDiagnostics = Object.freeze({
    hostname: '',
    isHttp: false,
    isHttps: false,
    isLocalOnlyHostname: false,
    isLoopback: false,
    isPrivateIp: false,
    isValid: false,
    protocol: null
});

const IPV4_LITERAL_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const LOOPBACK_IPV4_RE = /^127(?:\.\d{1,3}){3}$/;
const PRIVATE_IPV4_RE =
    /^(?:10(?:\.\d{1,3}){3}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2}|192\.168(?:\.\d{1,3}){2}|169\.254(?:\.\d{1,3}){2})$/;
const PRIVATE_IPV6_RE = /^(?:f[cd][0-9a-f]{2}:|fe[89ab][0-9a-f]:)/;
const LOCAL_ONLY_SUFFIXES = [
    '.local',
    '.lan',
    '.home',
    '.internal',
    '.localdomain',
    '.home.arpa'
] as const;

/**
 * Strip all trailing dot characters from a normalized hostname in linear time.
 * @param value - Lowercase hostname string.
 * @returns Hostname without trailing '.' characters.
 */
function stripTrailingDots(value: string): string {
    let end = value.length;

    while (end > 0 && value[end - 1] === '.') {
        end -= 1;
    }

    return value.slice(0, end);
}

/**
 * Parse and classify a Jellyfin server URL for Cast reachability diagnostics.
 * @param serverAddress - Candidate Jellyfin server URL string.
 * @returns Frozen ServerAddressDiagnostics classification.
 */
export function classifyServerAddress(
    serverAddress: string
): ServerAddressDiagnostics {
    const trimmed = serverAddress.trim();

    if (!trimmed) {
        return INVALID_SERVER_DIAGNOSTICS;
    }

    let parsed: URL;

    try {
        parsed = new URL(trimmed);
    } catch {
        return INVALID_SERVER_DIAGNOSTICS;
    }

    const protocol: 'http:' | 'https:' | null =
        parsed.protocol === 'http:'
            ? 'http:'
            : parsed.protocol === 'https:'
              ? 'https:'
              : null;

    if (!protocol) {
        return INVALID_SERVER_DIAGNOSTICS;
    }

    const hostname = stripTrailingDots(
        parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '')
    );

    if (!hostname) {
        return INVALID_SERVER_DIAGNOSTICS;
    }

    const isLoopback =
        hostname === 'localhost' ||
        hostname.endsWith('.localhost') ||
        hostname === '::1' ||
        hostname === '::' ||
        hostname === '::ffff:7f00:1' ||
        hostname === '0.0.0.0' ||
        LOOPBACK_IPV4_RE.test(hostname);
    const isPrivateIp =
        PRIVATE_IPV4_RE.test(hostname) || PRIVATE_IPV6_RE.test(hostname);
    const isLocalOnlyHostname =
        !isLoopback &&
        !IPV4_LITERAL_RE.test(hostname) &&
        !hostname.includes(':') &&
        (!hostname.includes('.') ||
            LOCAL_ONLY_SUFFIXES.some((suffix) => hostname.endsWith(suffix)));

    return Object.freeze({
        hostname,
        isHttp: protocol === 'http:',
        isHttps: protocol === 'https:',
        isLocalOnlyHostname,
        isLoopback,
        isPrivateIp,
        isValid: true,
        protocol
    });
}

/**
 * Format an actionable playback error banner from a Jellyfin resolution failure.
 * @param input - Structured failure classification and optional server address.
 * @returns Deterministic user-facing diagnostic banner string.
 */
export function formatResolutionFailureBanner(
    input: ResolutionFailureInput
): string {
    if (input.httpStatus !== undefined) {
        if (input.httpStatus === 401 || input.httpStatus === 403) {
            return `Jellyfin rejected authentication (HTTP ${input.httpStatus}). Reconnect in your Jellyfin app.`;
        }

        if (input.httpStatus >= 500) {
            return `Jellyfin server error (HTTP ${input.httpStatus}). Check your server logs.`;
        }

        return `Jellyfin request failed (HTTP ${input.httpStatus}).`;
    }

    if (input.isTimeout || input.isConnectionError) {
        const diag = classifyServerAddress(input.serverAddress ?? '');

        if (diag.isLoopback) {
            return 'Cannot reach localhost from Chromecast. Connect using your server LAN IP or domain.';
        }

        if (input.isTimeout) {
            return 'Timed out connecting to Jellyfin. Verify the server is reachable from your Chromecast.';
        }

        if (diag.isLocalOnlyHostname) {
            return 'Cannot resolve local hostname from Chromecast (uses Google DNS 8.8.8.8). Use a LAN IP or public domain.';
        }

        if (diag.isHttps) {
            return 'HTTPS connection to Jellyfin failed. Verify a publicly trusted certificate (not self-signed) and CORS.';
        }

        if (diag.isHttp) {
            return 'HTTP connection to Jellyfin failed. Verify LAN reachability, CORS, or enable trusted HTTPS.';
        }

        return 'Unable to connect to Jellyfin server. Verify the server URL and network access.';
    }

    return `Playback failed (${input.errorCode})`;
}

/**
 * Format an HTTP status technical code label with optional error code suffix.
 * @param httpStatus - HTTP response status code.
 * @param code - Trimmed technical error code string.
 * @returns Compact technical code string.
 */
function formatHttpTechCode(httpStatus: number, code: string): string {
    return code ? `HTTP ${httpStatus} · ${code}` : `HTTP ${httpStatus}`;
}

/**
 * Merge optional context fields from StructuredErrorInput into a frozen RecoveryErrorState.
 * @param input - Source StructuredErrorInput.
 * @param core - Computed core headline, guidance, kind, steps, and techCode.
 * @returns Frozen RecoveryErrorState.
 */
function finalizeRecoveryError(
    input: StructuredErrorInput,
    core: Readonly<{
        guidance: string;
        headline: string;
        kind: RecoveryErrorKind;
        steps?: readonly string[];
        techCode: string;
    }>
): RecoveryErrorState {
    return Object.freeze({
        ...(input.autoReturnAtMs !== undefined
            ? { autoReturnAtMs: input.autoReturnAtMs }
            : {}),
        guidance: core.guidance,
        headline: core.headline,
        ...(input.itemTitle ? { itemTitle: input.itemTitle } : {}),
        kind: core.kind,
        ...(input.maxRetries !== undefined
            ? { maxRetries: input.maxRetries }
            : {}),
        ...(input.nextItemTitle ? { nextItemTitle: input.nextItemTitle } : {}),
        ...(input.nextRetryAtMs !== undefined
            ? { nextRetryAtMs: input.nextRetryAtMs }
            : {}),
        ...(input.retryAttempt !== undefined
            ? { retryAttempt: input.retryAttempt }
            : {}),
        ...(input.skipNextAtMs !== undefined
            ? { skipNextAtMs: input.skipNextAtMs }
            : {}),
        ...(core.steps ? { steps: core.steps } : {}),
        techCode: core.techCode
    });
}

/**
 * Build a warm, localized living-room RecoveryErrorState card from HTTP, network, stall, or fatal playback failures.
 * @param input - Structured error details, server URL, retry metadata, and locale.
 * @returns Frozen RecoveryErrorState.
 */
export function buildStructuredRecoveryError(
    input: StructuredErrorInput
): RecoveryErrorState {
    const locale = input.locale ?? 'en';
    const code = input.errorCode.trim();

    if (input.httpStatus === 401 || input.httpStatus === 403) {
        const step1 = t('errAuthStep1', locale);
        const step2 = t('errAuthStep2', locale);

        return finalizeRecoveryError(input, {
            guidance: step2,
            headline: t(
                input.httpStatus === 403
                    ? 'errAuthForbiddenHeadline'
                    : 'errAuthExpiredHeadline',
                locale
            ),
            kind: 'auth',
            steps: Object.freeze([step1, step2]),
            techCode: formatHttpTechCode(input.httpStatus, code)
        });
    }

    if (
        input.httpStatus === 404 ||
        code === 'NoCompatibleStream' ||
        code === 'NO_PLAYABLE_SOURCE'
    ) {
        return finalizeRecoveryError(input, {
            guidance: t(
                input.httpStatus === 404
                    ? 'errNotFoundBody'
                    : 'errNoStreamBody',
                locale
            ),
            headline: t('errNotFoundHeadline', locale),
            kind: 'not_found',
            techCode:
                input.httpStatus === 404 ? formatHttpTechCode(404, code) : code
        });
    }

    if (input.httpStatus !== undefined) {
        return finalizeRecoveryError(input, {
            guidance: t('errFatalGuidance', locale),
            headline: t(
                input.httpStatus >= 500
                    ? 'errServerHeadline'
                    : 'errFatalHeadline',
                locale
            ),
            kind: 'fatal',
            techCode: formatHttpTechCode(input.httpStatus, code)
        });
    }

    if (input.isConnectionError || input.isTimeout) {
        const diag = classifyServerAddress(input.serverAddress ?? '');
        const isExhausted =
            input.maxRetries !== undefined &&
            input.retryAttempt !== undefined &&
            input.retryAttempt >= input.maxRetries &&
            input.nextRetryAtMs === undefined;

        let guidance: string;

        if (isExhausted) {
            guidance = t('errNetworkExhausted', locale);
        } else if (diag.isLoopback) {
            guidance =
                "Chromecast can't reach localhost. Connect using your server's LAN IP or domain.";
        } else if (diag.isLocalOnlyHostname) {
            guidance =
                "Chromecast can't look up local hostnames. Try your server's LAN IP or public domain.";
        } else if (diag.isHttps) {
            guidance =
                'Secure connection failed. Check that your server uses a publicly trusted HTTPS certificate.';
        } else {
            guidance =
                'Check that your Jellyfin server is online and on the same network.';
        }

        const netCode =
            code || (input.isTimeout ? 'Timeout' : 'ConnectionError');

        return finalizeRecoveryError(input, {
            guidance,
            headline: t('errNetworkHeadline', locale),
            kind: 'network',
            techCode: diag.isValid ? `${diag.hostname} · ${netCode}` : netCode
        });
    }

    if (input.isStall || code === 'PlaybackStalled') {
        return finalizeRecoveryError(input, {
            guidance: t('errFatalGuidance', locale),
            headline: t('errStallHeadline', locale),
            kind: 'fatal',
            techCode: code || 'PlaybackStalled'
        });
    }

    return finalizeRecoveryError(input, {
        guidance: t('errFatalGuidance', locale),
        headline: t('errFatalHeadline', locale),
        kind: 'fatal',
        techCode: code || 'MediaError'
    });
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
