const BASE64_ALPHABET =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export interface JellyfinAuthContext {
    readonly accessToken: string;
    readonly clientVersion: string;
    readonly deviceId: string;
    readonly deviceName: string;
    readonly serverAddress: string;
}

export interface ImageUrlOptions {
    readonly maxHeight?: number;
    readonly maxWidth?: number;
    readonly quality?: number;
}

/**
 * Compare two JellyfinAuthContext values field-by-field.
 * @param left - First auth context or null.
 * @param right - Second auth context or null.
 * @returns True when both contexts are identical by value.
 */
export function areAuthContextsEqual(
    left: JellyfinAuthContext | null,
    right: JellyfinAuthContext | null
): boolean {
    if (left === right) {
        return true;
    }

    if (left === null || right === null) {
        return false;
    }

    return (
        left.accessToken === right.accessToken &&
        left.clientVersion === right.clientVersion &&
        left.deviceId === right.deviceId &&
        left.deviceName === right.deviceName &&
        left.serverAddress === right.serverAddress
    );
}

/**
 * Encode a UTF-8 string to an array of byte values without browser globals.
 * @param value - Input UTF-16 JavaScript string.
 * @returns UTF-8 byte array.
 */
function encodeUtf8Bytes(value: string): readonly number[] {
    const bytes: number[] = [];

    for (let index = 0; index < value.length; index += 1) {
        let codePoint = value.charCodeAt(index);

        if (
            codePoint >= 0xd800 &&
            codePoint <= 0xdbff &&
            index + 1 < value.length
        ) {
            const low = value.charCodeAt(index + 1);

            if (low >= 0xdc00 && low <= 0xdfff) {
                codePoint =
                    0x10000 + ((codePoint - 0xd800) << 10) + (low - 0xdc00);
                index += 1;
            }
        }

        if (codePoint <= 0x7f) {
            bytes.push(codePoint);
        } else if (codePoint <= 0x7ff) {
            bytes.push(0xc0 | (codePoint >> 6), 0x80 | (codePoint & 0x3f));
        } else if (codePoint <= 0xffff) {
            bytes.push(
                0xe0 | (codePoint >> 12),
                0x80 | ((codePoint >> 6) & 0x3f),
                0x80 | (codePoint & 0x3f)
            );
        } else {
            bytes.push(
                0xf0 | (codePoint >> 18),
                0x80 | ((codePoint >> 12) & 0x3f),
                0x80 | ((codePoint >> 6) & 0x3f),
                0x80 | (codePoint & 0x3f)
            );
        }
    }

    return bytes;
}

/**
 * Encode a UTF-8 device name to standard Base64 for stable Jellyfin device IDs.
 * @param value - Plain UTF-8 device name.
 * @returns Base64-encoded identifier string.
 */
export function encodeDeviceId(value: string): string {
    const bytes = encodeUtf8Bytes(value);
    const view = new DataView(Uint8Array.from(bytes).buffer);
    let output = '';

    for (let index = 0; index < bytes.length; index += 3) {
        const b0 = view.getUint8(index);
        const hasB1 = index + 1 < bytes.length;
        const hasB2 = index + 2 < bytes.length;
        const b1 = hasB1 ? view.getUint8(index + 1) : 0;
        const b2 = hasB2 ? view.getUint8(index + 2) : 0;
        const triple = (b0 << 16) | (b1 << 8) | b2;

        output += BASE64_ALPHABET.charAt((triple >> 18) & 0x3f);
        output += BASE64_ALPHABET.charAt((triple >> 12) & 0x3f);
        output += hasB1 ? BASE64_ALPHABET.charAt((triple >> 6) & 0x3f) : '=';
        output += hasB2 ? BASE64_ALPHABET.charAt(triple & 0x3f) : '=';
    }

    return output;
}

/**
 * Resolve deviceName and deviceId from an optional sender-provided receiver name.
 * @param receiverName - Optional receiver name sent by the Cast sender.
 * @param fallbackId - Fallback identifier (typically Cast sender ID or timestamp).
 * @returns Frozen device identity pair.
 */
export function resolveDeviceIdentity(
    receiverName: string | null | undefined,
    fallbackId: string
): Readonly<{ deviceId: string; deviceName: string }> {
    const trimmed = typeof receiverName === 'string' ? receiverName.trim() : '';

    if (trimmed.length > 0) {
        return Object.freeze({
            deviceId: encodeDeviceId(trimmed),
            deviceName: trimmed
        });
    }

    return Object.freeze({
        deviceId: fallbackId,
        deviceName: 'Google Cast'
    });
}

/**
 * Strip all trailing forward slashes from a string in linear time.
 * @param value - Input URL or pathname string.
 * @returns String without trailing '/' characters.
 */
export function stripTrailingSlashes(value: string): string {
    let end = value.length;

    while (end > 0 && value[end - 1] === '/') {
        end -= 1;
    }

    return value.slice(0, end);
}

/**
 * Strip all leading forward slashes from a string in linear time.
 * @param value - Input relative path string.
 * @returns String without leading '/' characters.
 */
export function stripLeadingSlashes(value: string): string {
    let start = 0;

    while (start < value.length && value[start] === '/') {
        start += 1;
    }

    return value.slice(start);
}

/**
 * Check whether a URL protocol string is HTTP or HTTPS.
 * @param protocol - Parsed URL protocol (including trailing colon).
 * @returns True only for 'http:' or 'https:'.
 */
function isHttpProtocol(protocol: string): boolean {
    return protocol === 'http:' || protocol === 'https:';
}

/**
 * Join a Jellyfin server base URL and relative path without duplicate slashes.
 * @param serverAddress - Jellyfin server origin/base URL.
 * @param path - Relative API or media path.
 * @returns Normalized absolute URL, or empty string when serverAddress is blank.
 */
export function buildServerUrl(serverAddress: string, path: string): string {
    const base = stripTrailingSlashes(serverAddress.trim());

    if (base.length === 0) {
        return '';
    }

    const cleanPath = stripLeadingSlashes(path);

    return `${base}/${cleanPath}`;
}

/**
 * Check whether a request URL belongs to the configured Jellyfin server origin and base path.
 * @param serverAddress - Authenticated Jellyfin server base URL.
 * @param requestUrl - Outgoing CAF or fetch request URL.
 * @returns True only when both URLs use http(s), origin matches, and pathname stays within the server base path.
 */
export function isSameServerOrigin(
    serverAddress: string,
    requestUrl: string
): boolean {
    const trimmedServer = serverAddress.trim();

    if (trimmedServer.length === 0 || requestUrl.trim().length === 0) {
        return false;
    }

    try {
        const expected = new URL(trimmedServer);
        const actual = new URL(requestUrl);

        if (
            !isHttpProtocol(expected.protocol) ||
            !isHttpProtocol(actual.protocol)
        ) {
            return false;
        }

        if (expected.origin !== actual.origin) {
            return false;
        }

        const expectedBasePath = stripTrailingSlashes(expected.pathname);

        if (expectedBasePath.length === 0) {
            return true;
        }

        return (
            actual.pathname === expectedBasePath ||
            actual.pathname.startsWith(`${expectedBasePath}/`)
        );
    } catch {
        return false;
    }
}

/**
 * Build an authenticated Jellyfin image URL for a given item and tag.
 * @param serverAddress - Jellyfin server base URL.
 * @param itemId - Jellyfin item identifier.
 * @param imageType - Image category (Primary, Backdrop, Logo).
 * @param imageTag - Cache-busting Jellyfin image tag.
 * @param index - Image index (defaults to 0).
 * @param options - Optional image sizing and quality constraints.
 * @returns Complete image URL.
 */
export function buildImageUrl(
    serverAddress: string,
    itemId: string,
    imageType: string,
    imageTag: string,
    index = 0,
    options?: ImageUrlOptions
): string {
    const basePath = `Items/${encodeURIComponent(itemId)}/Images/${encodeURIComponent(imageType)}/${index}?tag=${encodeURIComponent(imageTag)}`;

    if (options === undefined) {
        return buildServerUrl(serverAddress, basePath);
    }

    const params = new URLSearchParams();

    if (
        options.maxWidth !== undefined &&
        Number.isFinite(options.maxWidth) &&
        options.maxWidth > 0
    ) {
        params.set(
            'maxWidth',
            String(Math.max(1, Math.round(options.maxWidth)))
        );
    }

    if (
        options.maxHeight !== undefined &&
        Number.isFinite(options.maxHeight) &&
        options.maxHeight > 0
    ) {
        params.set(
            'maxHeight',
            String(Math.max(1, Math.round(options.maxHeight)))
        );
    }

    if (
        options.quality !== undefined &&
        Number.isFinite(options.quality) &&
        options.quality > 0
    ) {
        params.set(
            'quality',
            String(Math.min(100, Math.max(1, Math.round(options.quality))))
        );
    }

    const extra = params.toString();

    return buildServerUrl(
        serverAddress,
        extra.length > 0 ? `${basePath}&${extra}` : basePath
    );
}
