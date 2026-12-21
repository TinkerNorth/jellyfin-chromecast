import { readOwnProperty } from './guards';
import { DE_MESSAGES } from './i18n/de';
import { EN_MESSAGES, type MessageCatalog, type MessageKey } from './i18n/en';
import { ES_MESSAGES } from './i18n/es';
import { FR_MESSAGES } from './i18n/fr';

export type { MessageCatalog, MessageKey } from './i18n/en';

export type SupportedLocale = 'de' | 'en' | 'es' | 'fr';

export const MESSAGES: Readonly<Record<SupportedLocale, MessageCatalog>> =
    Object.freeze({
        de: DE_MESSAGES,
        en: EN_MESSAGES,
        es: ES_MESSAGES,
        fr: FR_MESSAGES
    });

const MAX_DATE_FORMATTER_CACHE_SIZE = 32;
const CLOCK_FORMATTER_CACHE = new Map<string, Intl.DateTimeFormat>();
const AMBIENT_DATE_FORMATTER_CACHE = new Map<
    SupportedLocale,
    Intl.DateTimeFormat
>();

/**
 * Retrieve or construct a cached clock Intl.DateTimeFormat for a locale and 12h/24h mode.
 * @param localeKey - Validated BCP-47 locale tag.
 * @param use24h - True for 24-hour (h23) formatting, false for 12-hour (h12).
 * @returns Memoized Intl.DateTimeFormat instance.
 */
function getClockFormatter(
    localeKey: string,
    use24h: boolean
): Intl.DateTimeFormat {
    const cacheKey = `${localeKey}|${use24h ? '24' : '12'}`;
    const cached = CLOCK_FORMATTER_CACHE.get(cacheKey);

    if (cached !== undefined) {
        return cached;
    }

    const options: Intl.DateTimeFormatOptions = {
        hour: use24h ? '2-digit' : 'numeric',
        hourCycle: use24h ? 'h23' : 'h12',
        minute: '2-digit'
    };
    let formatter: Intl.DateTimeFormat;

    try {
        formatter = new Intl.DateTimeFormat(localeKey, options);
    } catch {
        formatter = new Intl.DateTimeFormat(resolveLocale(localeKey), options);
    }

    if (CLOCK_FORMATTER_CACHE.size >= MAX_DATE_FORMATTER_CACHE_SIZE) {
        CLOCK_FORMATTER_CACHE.clear();
    }

    CLOCK_FORMATTER_CACHE.set(cacheKey, formatter);

    return formatter;
}

/**
 * Retrieve or construct a cached ambient short-date Intl.DateTimeFormat for a supported locale.
 * @param locale - Supported locale code.
 * @returns Memoized Intl.DateTimeFormat instance.
 */
function getAmbientDateFormatter(locale: SupportedLocale): Intl.DateTimeFormat {
    const cached = AMBIENT_DATE_FORMATTER_CACHE.get(locale);

    if (cached !== undefined) {
        return cached;
    }

    const formatter = new Intl.DateTimeFormat(locale, {
        day: 'numeric',
        month: 'short',
        weekday: 'short'
    });

    AMBIENT_DATE_FORMATTER_CACHE.set(locale, formatter);

    return formatter;
}

/**
 * Normalize an arbitrary BCP-47 or underscore locale identifier into a supported locale.
 * @param preferredLocale - Optional locale tag such as 'fr-CA', 'es-MX', or 'de-AT'.
 * @returns Matching SupportedLocale, defaulting to 'en'.
 */
export function resolveLocale(
    preferredLocale?: string | null
): SupportedLocale {
    const normalized = preferredLocale?.trim().toLowerCase() ?? '';
    const primary = normalized.split(/[-_]/)[0];

    if (primary === 'de' || primary === 'es' || primary === 'fr') {
        return primary;
    }

    return 'en';
}

/**
 * Look up a localized UI message and safely interpolate optional `{param}` placeholders.
 * @param key - Strongly typed message key.
 * @param locale - Supported locale code (defaults to 'en').
 * @param params - Optional own-property parameter map for placeholder substitution.
 * @returns Localized and interpolated string.
 */
export function t(
    key: MessageKey,
    locale: SupportedLocale = 'en',
    params?: Readonly<Record<string, number | string>>
): string {
    const template = MESSAGES[locale][key];

    if (params === undefined) {
        return template;
    }

    return template.replace(/\{(\w+)\}/g, (match, name: string) => {
        const value = readOwnProperty(params, name);

        return value !== undefined ? String(value) : match;
    });
}

/**
 * Format an epoch millisecond timestamp as a locale-aware clock label using memoized Intl.DateTimeFormat instances.
 * @param dateMs - Epoch timestamp in milliseconds.
 * @param use24h - True for 24-hour (h23) formatting, false for 12-hour (h12) formatting.
 * @param locale - Optional BCP-47 locale tag (defaults to 'en' when blank or invalid).
 * @returns Formatted clock string, or empty string when dateMs is non-finite or out of Date range.
 */
export function formatLocaleClock(
    dateMs: number,
    use24h: boolean,
    locale?: string | null
): string {
    const date = new Date(dateMs);

    if (!Number.isFinite(date.getTime())) {
        return '';
    }

    const requestedLocale = locale?.trim().replace(/_/g, '-') ?? '';
    const localeKey = requestedLocale.length > 0 ? requestedLocale : 'en';

    return getClockFormatter(localeKey, use24h).format(date);
}

/**
 * Format an epoch millisecond timestamp as a localized short ambient date label (e.g. 'Sun, Dec 20').
 * @param nowMs - Epoch timestamp in milliseconds.
 * @param locale - Supported locale code (defaults to 'en').
 * @returns Formatted short date string, or empty string when nowMs is non-finite or out of Date range.
 */
export function formatAmbientDate(
    nowMs: number,
    locale: SupportedLocale = 'en'
): string {
    const date = new Date(nowMs);

    if (!Number.isFinite(date.getTime())) {
        return '';
    }

    return getAmbientDateFormatter(locale).format(date);
}
