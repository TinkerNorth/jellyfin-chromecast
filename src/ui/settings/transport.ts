import { ignorePromiseErrors } from '../../domain/guards';
import type { SupportedLocale } from '../../domain/i18n';
import {
    normalizeSettingsLocalePreference,
    ts,
    type SettingsLocalePreference,
    type SettingsMessageKey
} from '../../domain/settingsI18n';
import {
    createTimeoutSignal,
    JellyfinHttpError,
    JellyfinTimeoutError
} from '../../jellyfin/client';
import {
    LOCALE_STORAGE_KEY,
    SETTINGS_MESSAGE_KEYS,
    SettingsAppError,
    THEME_STORAGE_KEY
} from './helpers';
import type { HttpFetchConfig, ThemeMode } from './types';

/**
 * Construct an AbortError instance for cooperative cancellation.
 * @returns Error instance named AbortError.
 */
export function createAbortError(): Error {
    const error = new Error('The operation was aborted.');

    error.name = 'AbortError';

    return error;
}

/**
 * Wait for ms milliseconds unless aborted by signal, clearing the timer immediately on abort.
 * @param ms - Delay duration in milliseconds.
 * @param signal - AbortSignal that cancels the wait immediately.
 * @returns Promise resolving after ms or rejecting with AbortError.
 */
export function sleep(ms: number, signal: AbortSignal): Promise<void> {
    if (signal.aborted) {
        return Promise.reject(createAbortError());
    }

    return new Promise<void>((resolve, reject) => {
        const onAbort = (): void => {
            clearTimeout(timer);
            reject(createAbortError());
        };
        const timer = setTimeout(() => {
            signal.removeEventListener('abort', onAbort);
            resolve();
        }, ms);

        signal.addEventListener('abort', onAbort, { once: true });
    });
}

/**
 * Convert an HTTP failure status into a localized user-facing error.
 * @param status - HTTP response status code.
 * @param locale - Active SupportedLocale.
 * @returns SettingsAppError instance.
 */
export function createHttpError(
    status: number,
    locale: SupportedLocale
): SettingsAppError {
    if (status === 401 || status === 403) {
        return new SettingsAppError(ts('errAuthFailed', locale));
    }

    return new SettingsAppError(ts('errHttpStatus', locale, { status }));
}

/**
 * Convert known domain, HTTP, or timeout errors into a localized user-facing SettingsAppError.
 * @param error - Unknown thrown error.
 * @param locale - Active SupportedLocale.
 * @returns SettingsAppError when recognized, or null for generic network failures.
 */
export function toSettingsError(
    error: unknown,
    locale: SupportedLocale
): SettingsAppError | null {
    if (error instanceof SettingsAppError) {
        return error;
    }

    if (error instanceof JellyfinHttpError) {
        return createHttpError(error.status, locale);
    }

    if (error instanceof JellyfinTimeoutError) {
        return new SettingsAppError(ts('errServerTimeout', locale));
    }

    return null;
}

/**
 * Throw a SettingsAppError when an HTTP response status is not OK.
 * @param response - Fetch Response to inspect.
 * @param locale - Active SupportedLocale.
 * @returns Resolved promise when response.ok is true.
 */
export function assertOkResponse(
    response: Response,
    locale: SupportedLocale
): Promise<void> {
    if (!response.ok) {
        throw createHttpError(response.status, locale);
    }

    return Promise.resolve();
}

/**
 * Decode a Response JSON body while racing against an AbortSignal without leaking unhandled rejections.
 * @param response - Fetch Response whose JSON body should be parsed.
 * @param signal - AbortSignal bounding body read duration and cancellation.
 * @returns Parsed JSON payload.
 */
export async function readJsonWithSignal(
    response: Response,
    signal: AbortSignal
): Promise<unknown> {
    if (signal.aborted) {
        throw createAbortError();
    }

    const cleanupListeners: (() => void)[] = [];
    const abortPromise = new Promise<never>((_resolve, reject) => {
        const onAbort = (): void => {
            reject(createAbortError());
        };

        cleanupListeners.push(() => {
            signal.removeEventListener('abort', onAbort);
        });
        signal.addEventListener('abort', onAbort, { once: true });
    });
    const jsonPromise: Promise<unknown> = response.json();

    void ignorePromiseErrors(jsonPromise);

    try {
        return await Promise.race([jsonPromise, abortPromise]);
    } finally {
        for (const removeListener of cleanupListeners) {
            removeListener();
        }
    }
}

/**
 * Execute a fetch request bounded by requestTimeoutMs and an optional external AbortSignal.
 * @param http - Injected fetch implementation and timeout duration.
 * @param url - Request URL.
 * @param init - RequestInit options without signal.
 * @param externalSignal - Optional caller AbortSignal.
 * @param onResponse - Callback processing the Response under the combined AbortSignal.
 * @returns Result returned by onResponse.
 */
export async function runFetchWithTimeout<T>(
    http: HttpFetchConfig,
    url: string,
    init: Omit<RequestInit, 'signal'>,
    externalSignal: AbortSignal | undefined,
    onResponse: (response: Response, signal: AbortSignal) => Promise<T>
): Promise<T> {
    const timeout = createTimeoutSignal(http.requestTimeoutMs, externalSignal);

    try {
        const response = await http.fetchFn(url, {
            ...init,
            signal: timeout.signal
        });

        return await onResponse(response, timeout.signal);
    } catch (error: unknown) {
        if (timeout.didTimeout()) {
            throw new JellyfinTimeoutError(url, http.requestTimeoutMs);
        }

        throw error;
    } finally {
        timeout.cleanup();
    }
}

/**
 * Fetch a JSON response with timeout enforcement and localized HTTP error mapping.
 * @param http - Injected fetch implementation and timeout duration.
 * @param url - Request URL.
 * @param init - RequestInit options without signal.
 * @param externalSignal - Optional caller AbortSignal.
 * @param locale - Active SupportedLocale.
 * @returns Decoded JSON payload.
 */
export function fetchJsonWithTimeout(
    http: HttpFetchConfig,
    url: string,
    init: Omit<RequestInit, 'signal'>,
    externalSignal: AbortSignal | undefined,
    locale: SupportedLocale
): Promise<unknown> {
    return runFetchWithTimeout(
        http,
        url,
        init,
        externalSignal,
        async (response, timeoutSignal) => {
            if (!response.ok) {
                throw createHttpError(response.status, locale);
            }

            return readJsonWithSignal(response, timeoutSignal);
        }
    );
}

/**
 * Copy text using the hosting Document's Clipboard API when available.
 * @param doc - Target Document instance.
 * @param text - Text content to write to the clipboard.
 * @returns Promise resolving on copy success or rejecting when unavailable.
 */
export async function copyWithDocumentClipboard(
    doc: Document,
    text: string
): Promise<void> {
    const clipboard: Partial<Clipboard> | undefined =
        doc.defaultView?.navigator.clipboard;

    if (typeof clipboard?.writeText !== 'function') {
        throw new Error('Clipboard API is unavailable.');
    }

    await clipboard.writeText(text);
}

/**
 * Read the persisted color theme preference from localStorage safely.
 * @param doc - Hosting Document instance.
 * @returns Valid ThemeMode, defaulting to 'system'.
 */
export function readStoredTheme(doc: Document): ThemeMode {
    try {
        const raw = doc.defaultView?.localStorage.getItem(THEME_STORAGE_KEY);

        if (raw === 'dark' || raw === 'light' || raw === 'system') {
            return raw;
        }
    } catch {
        return 'system';
    }

    return 'system';
}

/**
 * Persist the selected color theme preference to localStorage safely.
 * @param doc - Hosting Document instance.
 * @param theme - ThemeMode value to store.
 */
export function writeStoredTheme(doc: Document, theme: ThemeMode): void {
    try {
        doc.defaultView?.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
        return;
    }
}

/**
 * Read the persisted settings UI language preference from localStorage safely.
 * @param doc - Hosting Document instance.
 * @returns Valid SettingsLocalePreference, defaulting to 'auto'.
 */
export function readStoredLocale(doc: Document): SettingsLocalePreference {
    try {
        return normalizeSettingsLocalePreference(
            doc.defaultView?.localStorage.getItem(LOCALE_STORAGE_KEY)
        );
    } catch {
        return 'auto';
    }
}

/**
 * Persist the selected settings UI language preference to localStorage safely.
 * @param doc - Hosting Document instance.
 * @param locale - SettingsLocalePreference value to store.
 */
export function writeStoredLocale(
    doc: Document,
    locale: SettingsLocalePreference
): void {
    try {
        doc.defaultView?.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
    } catch {
        return;
    }
}

/**
 * Read preferred browser locale candidates from the hosting Window's navigator without relying on globals in domain code.
 * @param doc - Hosting Document instance.
 * @returns Ordered browser locale list, single language tag, or undefined when detached.
 */
export function readBrowserLocales(
    doc: Document
): readonly string[] | string | undefined {
    const nav = doc.defaultView?.navigator;

    if (nav === undefined) {
        return undefined;
    }

    if (nav.languages.length > 0) {
        return nav.languages;
    }

    return nav.language;
}

/**
 * Narrow an arbitrary attribute value to a valid SettingsMessageKey.
 * @param key - Candidate i18n message key string.
 * @returns True when key exists in the settings localization catalog.
 */
function isSettingsMessageKey(key: string): key is SettingsMessageKey {
    return SETTINGS_MESSAGE_KEYS.has(key);
}

/**
 * Apply translated strings for a specific data-i18n* attribute across a Document.
 * @param doc - Target Document instance.
 * @param attribute - Data attribute name (e.g. 'data-i18n').
 * @param applyValue - Callback applying the translated string to each matched element.
 * @param locale - Effective SupportedLocale.
 */
function applyI18nAttribute(
    doc: Document,
    attribute: string,
    applyValue: (element: Element, text: string) => void,
    locale: SupportedLocale
): void {
    for (const element of doc.querySelectorAll(`[${attribute}]`)) {
        const key = element.getAttribute(attribute);

        if (key !== null && key.length > 0 && isSettingsMessageKey(key)) {
            applyValue(element, ts(key, locale));
        }
    }
}

/**
 * Apply companion settings translations and document language attribute for the active locale.
 * @param doc - Target Document instance.
 * @param locale - Effective SupportedLocale ('de' | 'en' | 'es' | 'fr').
 */
export function applySettingsLocaleToDocument(
    doc: Document,
    locale: SupportedLocale
): void {
    doc.documentElement.lang = locale;
    applyI18nAttribute(
        doc,
        'data-i18n',
        (element, text) => {
            element.textContent = text;
        },
        locale
    );
    applyI18nAttribute(
        doc,
        'data-i18n-aria-label',
        (element, text) => {
            element.setAttribute('aria-label', text);
        },
        locale
    );
    applyI18nAttribute(
        doc,
        'data-i18n-placeholder',
        (element, text) => {
            element.setAttribute('placeholder', text);
        },
        locale
    );
}
