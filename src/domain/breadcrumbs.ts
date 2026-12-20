export type DiagnosticBreadcrumb = Readonly<{
    detail: string;
    kind: string;
    timestampMs: number;
}>;

export const MAX_BREADCRUMBS = 20;
export const BREADCRUMBS_STORAGE_KEY = 'tinkernorth:breadcrumbs:v1';

const MAX_DETAIL_LENGTH = 120;
const MAX_KIND_LENGTH = 40;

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
    const kind = entry.kind.trim().slice(0, MAX_KIND_LENGTH) || 'event';
    const detail = entry.detail.trim().slice(0, MAX_DETAIL_LENGTH);
    const timestampMs =
        Number.isFinite(entry.timestampMs) && entry.timestampMs >= 0
            ? Math.floor(entry.timestampMs)
            : 0;
    const sanitized: DiagnosticBreadcrumb = Object.freeze({
        detail,
        kind,
        timestampMs
    });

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
 * Safely read and validate persisted diagnostic breadcrumbs from sessionStorage.
 * @param storage - Optional storage implementation (defaults to globalThis.sessionStorage when available).
 * @returns Frozen array of validated DiagnosticBreadcrumb entries capped at MAX_BREADCRUMBS.
 */
export function readSessionBreadcrumbs(
    storage?: Pick<Storage, 'getItem'> | null
): readonly DiagnosticBreadcrumb[] {
    let raw: string | null;

    try {
        const target =
            storage === undefined ? globalThis.sessionStorage : storage;

        raw = target ? target.getItem(BREADCRUMBS_STORAGE_KEY) : null;
    } catch {
        return Object.freeze([]);
    }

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
                detail: rawDetail.trim().slice(0, MAX_DETAIL_LENGTH),
                kind,
                timestampMs: Math.floor(rawTimestamp)
            })
        );
    }

    return Object.freeze(result.slice(-MAX_BREADCRUMBS));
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
    try {
        const target =
            storage === undefined ? globalThis.sessionStorage : storage;

        if (!target) {
            return;
        }

        target.setItem(
            BREADCRUMBS_STORAGE_KEY,
            JSON.stringify(trail.slice(-MAX_BREADCRUMBS))
        );
    } catch {
        // Ignore restricted or full sessionStorage failures in sandboxed receiver environments.
    }
}
