import { t, type SupportedLocale } from './i18n';
import { classifyServerAddress } from './networkDiagnostics';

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
