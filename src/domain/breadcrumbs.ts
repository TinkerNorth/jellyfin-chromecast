export type DiagnosticBreadcrumb = Readonly<{
    detail: string;
    kind: string;
    timestampMs: number;
}>;

export const MAX_BREADCRUMBS = 20;
export const BREADCRUMBS_STORAGE_KEY = 'tinkernorth:breadcrumbs:v1';

const MAX_DETAIL_LENGTH = 80;
const MAX_KIND_LENGTH = 40;
const URL_PATTERN = /(?:https?|wss?):\/\/\S+/gi;
const SECRET_PARAM_PATTERN =
    /(?:[A-Za-z0-9_-]*(?:token|api_?key|password|secret|authorization)|\bpw)\s*=\s*(?:"[^"]*"|'[^']*'|Bearer\s+\S+|[^\s&,;]+)/gi;
const BEARER_TOKEN_PATTERN = /\bBearer\s+\S+/gi;

/**
 * Sanitize a diagnostic breadcrumb detail string by stripping URLs, auth secrets, and extra whitespace.
 * @param raw - Raw breadcrumb detail string.
 * @returns Sanitized detail capped at MAX_DETAIL_LENGTH characters.
 */
function sanitizeBreadcrumbDetail(raw: string): string {
    return raw
        .replace(URL_PATTERN, ' ')
        .replace(SECRET_PARAM_PATTERN, ' ')
        .replace(BEARER_TOKEN_PATTERN, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, MAX_DETAIL_LENGTH)
        .trim();
}

/**
 * Sanitize and freeze a single DiagnosticBreadcrumb entry.
 * @param entry - Candidate diagnostic breadcrumb entry.
 * @returns Frozen sanitized DiagnosticBreadcrumb.
 */
function sanitizeBreadcrumbEntry(
    entry: DiagnosticBreadcrumb
): DiagnosticBreadcrumb {
    const kind = entry.kind.trim().slice(0, MAX_KIND_LENGTH) || 'event';
    const detail = sanitizeBreadcrumbDetail(entry.detail);
    const timestampMs =
        Number.isFinite(entry.timestampMs) && entry.timestampMs >= 0
            ? Math.floor(entry.timestampMs)
            : 0;

    return Object.freeze({
        detail,
        kind,
        timestampMs
    });
}

/**
 * Format an epoch millisecond timestamp as a fixed-width HH:MM:SS string.
 * @param timestampMs - Epoch millisecond timestamp.
 * @returns Local HH:MM:SS clock string, or '--:--:--' when invalid.
 */
function formatClockSeconds(timestampMs: number): string {
    const date = new Date(timestampMs);

    if (!Number.isFinite(date.getTime())) {
        return '--:--:--';
    }

    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');
    const seconds = String(date.getSeconds()).padStart(2, '0');

    return `${hours}:${minutes}:${seconds}`;
}

/**
 * Immutably append a sanitized diagnostic breadcrumb entry, retaining the latest MAX_BREADCRUMBS entries.
 * @param trail - Existing breadcrumb trail.
 * @param entry - New diagnostic breadcrumb entry to append.
 * @returns Frozen updated breadcrumb trail capped at MAX_BREADCRUMBS.
 */
export function appendBreadcrumb(
    trail: readonly DiagnosticBreadcrumb[],
    entry: DiagnosticBreadcrumb
): readonly DiagnosticBreadcrumb[] {
    const sanitized = sanitizeBreadcrumbEntry(entry);

    return Object.freeze([...trail, sanitized].slice(-MAX_BREADCRUMBS));
}

/**
 * Format the most recent breadcrumbs as concise `HH:MM:SS kind: detail` lines in chronological order.
 * @param trail - Breadcrumb trail to format.
 * @param maxEntries - Maximum number of newest entries to include (defaults to 6).
 * @returns Frozen array of formatted diagnostic lines.
 */
export function formatBreadcrumbTrail(
    trail: readonly DiagnosticBreadcrumb[],
    maxEntries = 6
): readonly string[] {
    const limit = Number.isFinite(maxEntries) ? Math.floor(maxEntries) : 0;

    if (limit <= 0 || trail.length === 0) {
        return Object.freeze([]);
    }

    const visible = trail.slice(-limit);
    const lines = visible.map((entry) => {
        const time = formatClockSeconds(entry.timestampMs);

        return entry.detail
            ? `${time} ${entry.kind}: ${entry.detail}`
            : `${time} ${entry.kind}`;
    });

    return Object.freeze(lines);
}

/**
 * Read the raw serialized breadcrumb payload from a storage provider, catching all storage access errors.
 * @param getStorage - Lazy getter returning a Storage-compatible object or null/undefined.
 * @returns Raw JSON string or null when unavailable or throwing.
 */
function tryReadRaw(
    getStorage: () => Pick<Storage, 'getItem'> | null | undefined
): string | null {
    try {
        const target = getStorage();

        return target ? target.getItem(BREADCRUMBS_STORAGE_KEY) : null;
    } catch {
        return null;
    }
}

/**
 * Write a serialized breadcrumb payload to a storage provider, catching all storage access errors.
 * @param getStorage - Lazy getter returning a Storage-compatible object or null/undefined.
 * @param payload - Serialized JSON string to persist.
 * @returns True when the write succeeded, false when unavailable or throwing.
 */
function tryWriteRaw(
    getStorage: () => Pick<Storage, 'setItem'> | null | undefined,
    payload: string
): boolean {
    try {
        const target = getStorage();

        if (!target) {
            return false;
        }

        target.setItem(BREADCRUMBS_STORAGE_KEY, payload);

        return true;
    } catch {
        return false;
    }
}

/**
 * Parse, validate, and sanitize a raw JSON breadcrumb trail payload.
 * @param raw - Raw JSON string read from storage, or null.
 * @returns Frozen array of validated DiagnosticBreadcrumb entries capped at MAX_BREADCRUMBS.
 */
function parseBreadcrumbPayload(
    raw: string | null
): readonly DiagnosticBreadcrumb[] {
    if (!raw) {
        return Object.freeze([]);
    }

    let parsed: unknown;

    try {
        parsed = JSON.parse(raw) as unknown;
    } catch {
        return Object.freeze([]);
    }

    if (!Array.isArray(parsed)) {
        return Object.freeze([]);
    }

    const result: DiagnosticBreadcrumb[] = [];

    for (const item of parsed) {
        if (typeof item !== 'object' || item === null || Array.isArray(item)) {
            continue;
        }

        const record = item as Readonly<Record<string, unknown>>;
        const rawDetail = Object.prototype.hasOwnProperty.call(record, 'detail')
            ? record['detail']
            : undefined;
        const rawKind = Object.prototype.hasOwnProperty.call(record, 'kind')
            ? record['kind']
            : undefined;
        const rawTimestamp = Object.prototype.hasOwnProperty.call(
            record,
            'timestampMs'
        )
            ? record['timestampMs']
            : undefined;

        if (
            typeof rawDetail !== 'string' ||
            typeof rawKind !== 'string' ||
            typeof rawTimestamp !== 'number' ||
            !Number.isFinite(rawTimestamp) ||
            rawTimestamp < 0
        ) {
            continue;
        }

        const kind = rawKind.trim().slice(0, MAX_KIND_LENGTH);

        if (!kind) {
            continue;
        }

        result.push(
            Object.freeze({
                detail: sanitizeBreadcrumbDetail(rawDetail),
                kind,
                timestampMs: Math.floor(rawTimestamp)
            })
        );
    }

    return Object.freeze(result.slice(-MAX_BREADCRUMBS));
}

/**
 * Serialize a sanitized breadcrumb trail capped to MAX_BREADCRUMBS entries.
 * @param trail - Breadcrumb trail to serialize.
 * @returns JSON string representation of the sanitized trail.
 */
function serializeTrail(trail: readonly DiagnosticBreadcrumb[]): string {
    return JSON.stringify(
        trail.slice(-MAX_BREADCRUMBS).map(sanitizeBreadcrumbEntry)
    );
}

/**
 * Safely read and validate crash-surviving diagnostic breadcrumbs.
 * When storage is omitted, prefers globalThis.localStorage with automatic fallback to globalThis.sessionStorage.
 * @param storage - Optional explicit storage implementation (pass null to skip storage access).
 * @returns Frozen array of validated DiagnosticBreadcrumb entries capped at MAX_BREADCRUMBS.
 */
export function readPersistedBreadcrumbs(
    storage?: Pick<Storage, 'getItem'> | null
): readonly DiagnosticBreadcrumb[] {
    if (storage !== undefined) {
        return parseBreadcrumbPayload(tryReadRaw(() => storage));
    }

    const raw =
        tryReadRaw(() => globalThis.localStorage) ??
        tryReadRaw(() => globalThis.sessionStorage);

    return parseBreadcrumbPayload(raw);
}

/**
 * Safely persist diagnostic breadcrumbs to crash-surviving storage.
 * When storage is omitted, prefers globalThis.localStorage with automatic fallback to globalThis.sessionStorage.
 * @param trail - Breadcrumb trail to persist (sanitized and capped to the latest MAX_BREADCRUMBS entries).
 * @param storage - Optional explicit storage implementation (pass null to skip storage access).
 */
export function writePersistedBreadcrumbs(
    trail: readonly DiagnosticBreadcrumb[],
    storage?: Pick<Storage, 'setItem'> | null
): void {
    const payload = serializeTrail(trail);

    if (storage !== undefined) {
        tryWriteRaw(() => storage, payload);

        return;
    }

    if (!tryWriteRaw(() => globalThis.localStorage, payload)) {
        tryWriteRaw(() => globalThis.sessionStorage, payload);
    }
}

/**
 * Safely read and validate persisted diagnostic breadcrumbs from sessionStorage.
 * @param storage - Optional storage implementation (defaults to globalThis.sessionStorage when available).
 * @returns Frozen array of validated DiagnosticBreadcrumb entries capped at MAX_BREADCRUMBS.
 */
export function readSessionBreadcrumbs(
    storage?: Pick<Storage, 'getItem'> | null
): readonly DiagnosticBreadcrumb[] {
    const raw = tryReadRaw(() =>
        storage === undefined ? globalThis.sessionStorage : storage
    );

    return parseBreadcrumbPayload(raw);
}

/**
 * Safely persist diagnostic breadcrumbs to sessionStorage, ignoring restricted-storage errors.
 * @param trail - Breadcrumb trail to persist (capped to the latest MAX_BREADCRUMBS entries).
 * @param storage - Optional storage implementation (defaults to globalThis.sessionStorage when available).
 */
export function writeSessionBreadcrumbs(
    trail: readonly DiagnosticBreadcrumb[],
    storage?: Pick<Storage, 'setItem'> | null
): void {
    const payload = serializeTrail(trail);

    tryWriteRaw(
        () => (storage === undefined ? globalThis.sessionStorage : storage),
        payload
    );
}
