import { t, type SupportedLocale } from './i18n';
import {
    classifyServerAddress,
    type ServerAddressDiagnostics
} from './networkDiagnostics';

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

    if (input.isTimeout === true || input.isConnectionError) {
        const diag = classifyServerAddress(input.serverAddress ?? '');

        if (diag.isLoopback) {
            return 'Cannot reach localhost from Chromecast. Connect using your server LAN IP or domain.';
        }

        if (input.isTimeout === true) {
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
    return code.length > 0
        ? `HTTP ${httpStatus} · ${code}`
        : `HTTP ${httpStatus}`;
}

/**
 * Resolve living-room guidance text for a network or connection error.
 * @param diag - Classified server address diagnostics.
 * @param isExhausted - True when all automatic reconnect retries are exhausted.
 * @param locale - Target SupportedLocale.
 * @returns Actionable network guidance message.
 */
function resolveNetworkGuidance(
    diag: ServerAddressDiagnostics,
    isExhausted: boolean,
    locale: SupportedLocale
): string {
    if (isExhausted) {
        return t('errNetworkExhausted', locale);
    }

    if (diag.isLoopback) {
        return "Chromecast can't reach localhost. Connect using your server's LAN IP or domain.";
    }

    if (diag.isLocalOnlyHostname) {
        return "Chromecast can't look up local hostnames. Try your server's LAN IP or public domain.";
    }

    if (diag.isHttps) {
        return 'Secure connection failed. Check that your server uses a publicly trusted HTTPS certificate.';
    }

    return 'Check that your Jellyfin server is online and on the same network.';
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
        ...(input.itemTitle !== undefined && input.itemTitle.length > 0
            ? { itemTitle: input.itemTitle }
            : {}),
        kind: core.kind,
        ...(input.maxRetries !== undefined
            ? { maxRetries: input.maxRetries }
            : {}),
        ...(input.nextItemTitle !== undefined && input.nextItemTitle.length > 0
            ? { nextItemTitle: input.nextItemTitle }
            : {}),
        ...(input.nextRetryAtMs !== undefined
            ? { nextRetryAtMs: input.nextRetryAtMs }
            : {}),
        ...(input.retryAttempt !== undefined
            ? { retryAttempt: input.retryAttempt }
            : {}),
        ...(input.skipNextAtMs !== undefined
            ? { skipNextAtMs: input.skipNextAtMs }
            : {}),
        ...(core.steps !== undefined ? { steps: core.steps } : {}),
        techCode: core.techCode
    });
}

/**
 * Build a RecoveryErrorState for HTTP status failures (401/403 auth, 404 not found, 5xx server, or generic HTTP).
 * @param input - Structured error input context.
 * @param httpStatus - Numeric HTTP status code.
 * @param code - Trimmed error code string.
 * @param locale - Active SupportedLocale.
 * @returns Frozen RecoveryErrorState.
 */
function buildHttpRecoveryError(
    input: StructuredErrorInput,
    httpStatus: number,
    code: string,
    locale: SupportedLocale
): RecoveryErrorState {
    if (httpStatus === 401 || httpStatus === 403) {
        const step1 = t('errAuthStep1', locale);
        const step2 = t('errAuthStep2', locale);

        return finalizeRecoveryError(input, {
            guidance: step2,
            headline: t(
                httpStatus === 403
                    ? 'errAuthForbiddenHeadline'
                    : 'errAuthExpiredHeadline',
                locale
            ),
            kind: 'auth',
            steps: Object.freeze([step1, step2]),
            techCode: formatHttpTechCode(httpStatus, code)
        });
    }

    if (httpStatus === 404) {
        return finalizeRecoveryError(input, {
            guidance: t('errNotFoundBody', locale),
            headline: t('errNotFoundHeadline', locale),
            kind: 'not_found',
            techCode: formatHttpTechCode(404, code)
        });
    }

    return finalizeRecoveryError(input, {
        guidance: t('errFatalGuidance', locale),
        headline: t(
            httpStatus >= 500 ? 'errServerHeadline' : 'errFatalHeadline',
            locale
        ),
        kind: 'fatal',
        techCode: formatHttpTechCode(httpStatus, code)
    });
}

/**
 * Build a RecoveryErrorState for connection or timeout failures.
 * @param input - Structured error input context.
 * @param code - Trimmed error code string.
 * @param locale - Active SupportedLocale.
 * @returns Frozen RecoveryErrorState.
 */
function buildNetworkRecoveryError(
    input: StructuredErrorInput,
    code: string,
    locale: SupportedLocale
): RecoveryErrorState {
    const diag = classifyServerAddress(input.serverAddress ?? '');
    const isExhausted =
        input.maxRetries !== undefined &&
        input.retryAttempt !== undefined &&
        input.retryAttempt >= input.maxRetries &&
        input.nextRetryAtMs === undefined;
    const netCode =
        code.length > 0
            ? code
            : input.isTimeout === true
              ? 'Timeout'
              : 'ConnectionError';

    return finalizeRecoveryError(input, {
        guidance: resolveNetworkGuidance(diag, isExhausted, locale),
        headline: t('errNetworkHeadline', locale),
        kind: 'network',
        techCode: diag.isValid ? `${diag.hostname} · ${netCode}` : netCode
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

    if (input.httpStatus !== undefined) {
        return buildHttpRecoveryError(input, input.httpStatus, code, locale);
    }

    if (code === 'NoCompatibleStream' || code === 'NO_PLAYABLE_SOURCE') {
        return finalizeRecoveryError(input, {
            guidance: t('errNoStreamBody', locale),
            headline: t('errNotFoundHeadline', locale),
            kind: 'not_found',
            techCode: code
        });
    }

    if (input.isConnectionError === true || input.isTimeout === true) {
        return buildNetworkRecoveryError(input, code, locale);
    }

    if (input.isStall === true || code === 'PlaybackStalled') {
        return finalizeRecoveryError(input, {
            guidance: t('errFatalGuidance', locale),
            headline: t('errStallHeadline', locale),
            kind: 'fatal',
            techCode: code.length > 0 ? code : 'PlaybackStalled'
        });
    }

    return finalizeRecoveryError(input, {
        guidance: t('errFatalGuidance', locale),
        headline: t('errFatalHeadline', locale),
        kind: 'fatal',
        techCode: code.length > 0 ? code : 'MediaError'
    });
}
