import { readdirSync, readFileSync } from 'node:fs';
import { resolve as resolvePath } from 'node:path';
import { afterEach, beforeEach, vi } from 'vitest';
import { isRecord } from '../../domain/guards';
import { LOCALE_STORAGE_KEY, THEME_STORAGE_KEY } from '../settingsApp';

export const SETTINGS_SOURCE_PATHS = [
    resolvePath(import.meta.dirname, '../settingsApp.ts'),
    ...readdirSync(resolvePath(import.meta.dirname, '../settings'))
        .filter((name) => name.endsWith('.ts'))
        .map((name) => resolvePath(import.meta.dirname, '../settings', name))
];

export const SETTINGS_APP_SOURCES = SETTINGS_SOURCE_PATHS.map((filePath) =>
    readFileSync(filePath, 'utf8')
);

export const SETTINGS_CSS = readFileSync(
    resolvePath(import.meta.dirname, '../../css/settings.css'),
    'utf8'
);

export const SETTINGS_HTML = readFileSync(
    resolvePath(import.meta.dirname, '../../settings.html'),
    'utf8'
);

/**
 * Mount the real src/settings.html body markup into the Happy DOM document without innerHTML.
 */
export function mountSettingsDom(): void {
    const parsed = new DOMParser().parseFromString(SETTINGS_HTML, 'text/html');
    const nodes = Array.from(parsed.body.childNodes, (node) =>
        document.importNode(node, true)
    );

    document.body.replaceChildren(...nodes);
}

/**
 * Register shared beforeEach/afterEach hooks resetting DOM, theme, locale, localStorage, and spies.
 */
export function registerSettingsTestHooks(): void {
    beforeEach(() => {
        document.documentElement.removeAttribute('data-theme');
        document.documentElement.lang = 'en';
        window.localStorage.removeItem(THEME_STORAGE_KEY);
        window.localStorage.removeItem(LOCALE_STORAGE_KEY);
        mountSettingsDom();
    });

    afterEach(() => {
        vi.restoreAllMocks();
        document.documentElement.removeAttribute('data-theme');
        document.documentElement.lang = 'en';
        window.localStorage.removeItem(THEME_STORAGE_KEY);
        window.localStorage.removeItem(LOCALE_STORAGE_KEY);
    });
}

/**
 * Extract the Authorization header string from a RequestInit safely without type assertions.
 * @param headers - Optional HeadersInit value.
 * @returns Authorization header string or empty string when absent.
 */
export function readAuthHeader(headers: HeadersInit | undefined): string {
    return new Headers(headers).get('Authorization') ?? '';
}

/**
 * Parse a JSON string into a validated plain record without type assertions.
 * @param raw - JSON string payload.
 * @returns Plain key-value record.
 */
export function parseJsonRecord(
    raw: unknown
): Readonly<Record<string, unknown>> {
    const parsed: unknown = JSON.parse(typeof raw === 'string' ? raw : '{}');

    if (!isRecord(parsed)) {
        throw new Error('Expected JSON payload to be a plain record');
    }

    return parsed;
}

/**
 * Read a nested plain record property from a parent record safely.
 * @param record - Parent record.
 * @param key - Nested property name.
 * @returns Nested plain record.
 */
export function readRecordField(
    record: Readonly<Record<string, unknown>>,
    key: string
): Readonly<Record<string, unknown>> {
    const nested = record[key];

    if (!isRecord(nested)) {
        throw new Error(`Expected record property "${key}"`);
    }

    return nested;
}

/**
 * Extract string-valued CustomPrefs from a serialized DisplayPreferences POST body.
 * @param body - Fetch RequestInit body.
 * @returns Plain Record<string, string> of CustomPrefs entries.
 */
export function readCustomPrefsFromBody(
    body: BodyInit | null | undefined
): Record<string, string> {
    const parsed = parseJsonRecord(body);
    const rawCustom = readRecordField(parsed, 'CustomPrefs');
    const result: Record<string, string> = {};

    for (const [key, value] of Object.entries(rawCustom)) {
        if (typeof value === 'string') {
            result[key] = value;
        }
    }

    return result;
}

/**
 * Construct a real Response whose .json() method runs a custom implementation without type casts.
 * @param onJson - Custom Promise factory for response.json().
 * @returns Real Response instance with spied .json().
 */
export function createCustomJsonResponse(
    onJson: () => Promise<unknown>
): Response {
    const response = new Response(null, { status: 200 });

    vi.spyOn(response, 'json').mockImplementation(onJson);

    return response;
}

/**
 * Resolve an HTMLElement from the active test document or fail fast.
 * @param selector - CSS selector.
 * @returns Matched HTMLElement.
 */
export function getEl(selector: string): HTMLElement {
    const element = document.querySelector<HTMLElement>(selector);

    if (element === null) {
        throw new Error(`Expected element matching ${selector}`);
    }

    return element;
}

/**
 * Resolve a typed HTMLElement matching a constructor from the active test document.
 * @param selector - CSS selector.
 * @param ctor - Expected element constructor.
 * @returns Matched typed element.
 */
export function getTypedEl<T extends HTMLElement>(
    selector: string,
    ctor: abstract new (...args: never[]) => T
): T {
    const element = document.querySelector(selector);

    if (!(element instanceof ctor)) {
        throw new Error(`Expected typed element matching ${selector}`);
    }

    return element;
}

/**
 * Create a JSON Response object with the requested status code.
 * @param body - Serializable payload.
 * @param status - HTTP status code.
 * @returns Fetch Response instance.
 */
export function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        headers: { 'Content-Type': 'application/json' },
        status
    });
}

/**
 * Flush queued microtasks so async event handlers settle deterministically.
 */
export async function flushAsync(): Promise<void> {
    await new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
    });
}

/**
 * Create an externally controllable Promise for testing async cancellation and disposal.
 * @returns Deferred promise with typed resolve and reject callbacks.
 */
export function createDeferredResponse(): Readonly<{
    promise: Promise<Response>;
    reject: (error: unknown) => void;
    resolve: (response: Response) => void;
}> {
    let settleResolve: (response: Response) => void = () => undefined;
    let settleReject: (error: unknown) => void = () => undefined;
    const promise = new Promise<Response>((resolve, reject) => {
        settleResolve = resolve;
        settleReject = reject;
    });

    return Object.freeze({
        promise,
        reject: settleReject,
        resolve: settleResolve
    });
}
