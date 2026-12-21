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
const LOOPBACK_HOSTNAMES: ReadonlySet<string> = new Set([
    '0.0.0.0',
    '::',
    '::1',
    '::ffff:7f00:1',
    'localhost'
]);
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
 * Check whether a normalized lowercase hostname resolves to a loopback or unspecified local address.
 * @param hostname - Lowercase stripped hostname.
 * @returns True when hostname is loopback.
 */
function isLoopbackHostname(hostname: string): boolean {
    return (
        LOOPBACK_HOSTNAMES.has(hostname) ||
        hostname.endsWith('.localhost') ||
        LOOPBACK_IPV4_RE.test(hostname)
    );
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

    if (trimmed.length === 0) {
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

    if (protocol === null) {
        return INVALID_SERVER_DIAGNOSTICS;
    }

    const hostname = stripTrailingDots(
        parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '')
    );

    if (hostname.length === 0) {
        return INVALID_SERVER_DIAGNOSTICS;
    }

    const isLoopback = isLoopbackHostname(hostname);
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
