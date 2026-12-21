const LANGUAGE_PREFIX_RE = /^[a-z]{2,3}$/;

/**
 * Determine whether an unknown value is a non-null, non-array plain record.
 * @param value - Unknown value to inspect.
 * @returns True when value is an object record.
 */
export function isRecord(
    value: unknown
): value is Readonly<Record<string, unknown>> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Read an own property from a record safely without walking Object.prototype.
 * @param record - Plain record to query.
 * @param key - Property key to look up.
 * @returns Own property value, or undefined when absent.
 */
export function readOwnProperty<T = unknown>(
    record: Readonly<Record<string, T>>,
    key: string
): T | undefined {
    return Object.prototype.hasOwnProperty.call(record, key)
        ? record[key]
        : undefined;
}

/**
 * Return the value unchanged when it is a string with at least one non-whitespace character.
 * @param value - Unknown value to validate.
 * @returns Non-empty string, or undefined otherwise.
 */
export function readNonEmptyString(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim().length > 0
        ? value
        : undefined;
}

/**
 * Return a trimmed non-empty string when value is a non-blank string.
 * @param value - Unknown value to validate.
 * @returns Trimmed non-empty string, or undefined otherwise.
 */
export function readTrimmedString(value: unknown): string | undefined {
    if (typeof value !== 'string') {
        return undefined;
    }

    const trimmed = value.trim();

    return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Return a finite number when value is a numeric primitive.
 * @param value - Unknown value to validate.
 * @returns Finite number, or undefined otherwise.
 */
export function readFiniteNumber(value: unknown): number | undefined {
    return typeof value === 'number' && Number.isFinite(value)
        ? value
        : undefined;
}

/**
 * Parse a finite number from either a number primitive or numeric string.
 * @param value - Unknown value to parse.
 * @returns Finite number, or undefined when unparseable.
 */
export function parseFiniteNumber(value: unknown): number | undefined {
    if (typeof value === 'number') {
        return Number.isFinite(value) ? value : undefined;
    }

    if (typeof value === 'string' && value.trim().length > 0) {
        const parsed = Number(value.trim());

        return Number.isFinite(parsed) ? parsed : undefined;
    }

    return undefined;
}

/**
 * Return a boolean primitive when value is strictly boolean.
 * @param value - Unknown value to validate.
 * @returns Boolean value, or undefined otherwise.
 */
export function readBoolean(value: unknown): boolean | undefined {
    return typeof value === 'boolean' ? value : undefined;
}

/**
 * Normalize a BCP-47 / ISO-639 language tag to lowercase hyphen-separated form.
 * @param value - Raw language string.
 * @returns Normalized language tag, or empty string when missing.
 */
export function normalizeLanguageTag(value: string | null | undefined): string {
    if (typeof value !== 'string') {
        return '';
    }

    return value.trim().toLowerCase().replace(/_/g, '-');
}

/**
 * Extract the primary language subtag before the first hyphen.
 * @param tag - Normalized lowercase hyphen-separated language tag.
 * @returns Primary subtag string.
 */
function extractPrimaryLanguageSubtag(tag: string): string {
    const hyphenIndex = tag.indexOf('-');

    return hyphenIndex === -1 ? tag : tag.slice(0, hyphenIndex);
}

/**
 * Compare two language tags for exact match or shared primary language subtag.
 * @param candidate - Track language tag.
 * @param target - Requested language tag.
 * @returns True when the tags represent the same language.
 */
export function matchesLanguageTag(
    candidate: string | null | undefined,
    target: string | null | undefined
): boolean {
    const left = normalizeLanguageTag(candidate);
    const right = normalizeLanguageTag(target);

    if (left.length === 0 || right.length === 0) {
        return false;
    }

    if (left === right) {
        return true;
    }

    const leftPrimary = extractPrimaryLanguageSubtag(left);
    const rightPrimary = extractPrimaryLanguageSubtag(right);

    return LANGUAGE_PREFIX_RE.test(leftPrimary) && leftPrimary === rightPrimary;
}

/**
 * Determine whether an unknown thrown value represents a cancelled/aborted operation.
 * @param error - Caught error value.
 * @returns True when error is an AbortError.
 */
export function isAbortError(error: unknown): boolean {
    return error instanceof Error && error.name === 'AbortError';
}

/**
 * Await a best-effort promise and swallow rejections safely without unhandled rejections.
 * @param promise - Fire-and-forget async operation.
 * @returns Promise that always resolves.
 */
export async function ignorePromiseErrors(
    promise: Promise<unknown>
): Promise<void> {
    try {
        await promise;
    } catch {
        return;
    }
}
