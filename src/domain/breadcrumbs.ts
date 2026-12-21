import { isRecord, readOwnProperty } from './guards';

export type DiagnosticBreadcrumb = Readonly<{
    detail: string;
    kind: string;
    timestampMs: number;
}>;

export type BreadcrumbReadStorage = Pick<Storage, 'getItem'>;
export type BreadcrumbWriteStorage = Pick<Storage, 'setItem'>;
export type BreadcrumbStorage = BreadcrumbReadStorage & BreadcrumbWriteStorage;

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
    const trimmedKind = entry.kind.trim().slice(0, MAX_KIND_LENGTH);
    const kind = trimmedKind.length > 0 ? trimmedKind : 'event';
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

        return entry.detail.length > 0
            ? `${time} ${entry.kind}: ${entry.detail}`
            : `${time} ${entry.kind}`;
    });

    return Object.freeze(lines);
}

/**
 * Read the raw serialized breadcrumb payload from an explicit storage provider, catching all storage errors.
 * @param storage - Optional storage provider implementing getItem.
 * @returns Raw JSON string or null when unavailable or throwing.
 */
function tryReadRaw(storage?: BreadcrumbReadStorage | null): string | null {
    if (storage === null || storage === undefined) {
        return null;
    }

    try {
        return storage.getItem(BREADCRUMBS_STORAGE_KEY);
    } catch {
        return null;
    }
}

/**
 * Write a serialized breadcrumb payload to an explicit storage provider, catching all storage errors.
 * @param storage - Optional storage provider implementing setItem.
 * @param payload - Serialized JSON string to persist.
 * @returns True when the write succeeded, false when unavailable or throwing.
 */
function tryWriteRaw(
    storage: BreadcrumbWriteStorage | null | undefined,
    payload: string
): boolean {
    if (storage === null || storage === undefined) {
        return false;
    }

    try {
        storage.setItem(BREADCRUMBS_STORAGE_KEY, payload);

        return true;
    } catch {
        return false;
    }
}

/**
 * Parse and validate a single unknown breadcrumb entry using runtime guards.
 * @param item - Unknown JSON element to inspect.
 * @returns Frozen DiagnosticBreadcrumb or null when invalid.
 */
function parseBreadcrumbItem(item: unknown): DiagnosticBreadcrumb | null {
    if (!isRecord(item)) {
        return null;
    }

    const rawDetail = readOwnProperty(item, 'detail');
    const rawKind = readOwnProperty(item, 'kind');
    const rawTimestamp = readOwnProperty(item, 'timestampMs');

    if (
        typeof rawDetail !== 'string' ||
        typeof rawKind !== 'string' ||
        typeof rawTimestamp !== 'number' ||
        !Number.isFinite(rawTimestamp) ||
        rawTimestamp < 0
    ) {
        return null;
    }

    const kind = rawKind.trim().slice(0, MAX_KIND_LENGTH);

    if (kind.length === 0) {
        return null;
    }

    return Object.freeze({
        detail: sanitizeBreadcrumbDetail(rawDetail),
        kind,
        timestampMs: Math.floor(rawTimestamp)
    });
}

/**
 * Parse a JSON string into an unknown value without type assertions.
 * @param raw - Raw JSON text.
 * @returns Parsed JSON value.
 */
function parseJsonUnknown(raw: string): unknown {
    return JSON.parse(raw);
}

/**
 * Parse, validate, and sanitize a raw JSON breadcrumb trail payload.
 * @param raw - Raw JSON string read from storage, or null.
 * @returns Frozen array of validated DiagnosticBreadcrumb entries capped at MAX_BREADCRUMBS.
 */
function parseBreadcrumbPayload(
    raw: string | null
): readonly DiagnosticBreadcrumb[] {
    if (raw === null || raw.length === 0) {
        return Object.freeze([]);
    }

    let parsed: unknown;

    try {
        parsed = parseJsonUnknown(raw);
    } catch {
        return Object.freeze([]);
    }

    if (!Array.isArray(parsed)) {
        return Object.freeze([]);
    }

    const result: DiagnosticBreadcrumb[] = [];

    for (const item of parsed) {
        const entry = parseBreadcrumbItem(item);

        if (entry !== null) {
            result.push(entry);
        }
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
 * Safely read and validate crash-surviving diagnostic breadcrumbs from injected storage.
 * When storage is omitted or null, returns an empty frozen array without accessing global storage.
 * @param storage - Optional primary storage implementation (typically localStorage injected by the app layer).
 * @param fallbackStorage - Optional secondary storage implementation (typically sessionStorage injected by the app layer).
 * @returns Frozen array of validated DiagnosticBreadcrumb entries capped at MAX_BREADCRUMBS.
 */
export function readPersistedBreadcrumbs(
    storage?: BreadcrumbReadStorage | null,
    fallbackStorage?: BreadcrumbReadStorage | null
): readonly DiagnosticBreadcrumb[] {
    const raw = tryReadRaw(storage) ?? tryReadRaw(fallbackStorage);

    return parseBreadcrumbPayload(raw);
}

/**
 * Safely persist diagnostic breadcrumbs to injected crash-surviving storage with optional fallback.
 * When storage is omitted or null, performs a safe no-op without accessing global storage.
 * @param trail - Breadcrumb trail to persist (sanitized and capped to the latest MAX_BREADCRUMBS entries).
 * @param storage - Optional primary storage implementation.
 * @param fallbackStorage - Optional secondary storage implementation used if primary write fails.
 */
export function writePersistedBreadcrumbs(
    trail: readonly DiagnosticBreadcrumb[],
    storage?: BreadcrumbWriteStorage | null,
    fallbackStorage?: BreadcrumbWriteStorage | null
): void {
    if (
        (storage === null || storage === undefined) &&
        (fallbackStorage === null || fallbackStorage === undefined)
    ) {
        return;
    }

    const payload = serializeTrail(trail);

    if (!tryWriteRaw(storage, payload)) {
        tryWriteRaw(fallbackStorage, payload);
    }
}

/**
 * Safely read and validate persisted diagnostic breadcrumbs from an injected session storage provider.
 * @param storage - Optional storage implementation; returns empty list when omitted or null.
 * @returns Frozen array of validated DiagnosticBreadcrumb entries capped at MAX_BREADCRUMBS.
 */
export function readSessionBreadcrumbs(
    storage?: BreadcrumbReadStorage | null
): readonly DiagnosticBreadcrumb[] {
    return parseBreadcrumbPayload(tryReadRaw(storage));
}

/**
 * Safely persist diagnostic breadcrumbs to an injected session storage provider, ignoring restricted-storage errors.
 * @param trail - Breadcrumb trail to persist (capped to the latest MAX_BREADCRUMBS entries).
 * @param storage - Optional storage implementation; no-ops safely when omitted or null.
 */
export function writeSessionBreadcrumbs(
    trail: readonly DiagnosticBreadcrumb[],
    storage?: BreadcrumbWriteStorage | null
): void {
    if (storage === null || storage === undefined) {
        return;
    }

    tryWriteRaw(storage, serializeTrail(trail));
}
