import { readOwnProperty } from './guards';
import { resolveLocale, type SupportedLocale } from './i18n';
import { SETTINGS_DE_MESSAGES } from './settingsI18n/de';
import {
    SETTINGS_EN_MESSAGES,
    type SettingsMessageCatalog,
    type SettingsMessageKey
} from './settingsI18n/en';
import { SETTINGS_ES_MESSAGES } from './settingsI18n/es';
import { SETTINGS_FR_MESSAGES } from './settingsI18n/fr';

export type {
    SettingsMessageCatalog,
    SettingsMessageKey
} from './settingsI18n/en';

export const SETTINGS_LOCALE_PREF_VALUES = Object.freeze([
    'auto',
    'de',
    'en',
    'es',
    'fr'
] as const);

export type SettingsLocalePreference =
    (typeof SETTINGS_LOCALE_PREF_VALUES)[number];

export const SETTINGS_MESSAGES: Readonly<
    Record<SupportedLocale, SettingsMessageCatalog>
> = Object.freeze({
    de: SETTINGS_DE_MESSAGES,
    en: SETTINGS_EN_MESSAGES,
    es: SETTINGS_ES_MESSAGES,
    fr: SETTINGS_FR_MESSAGES
});

/**
 * Validate and normalize a companion settings language preference into `'auto' | 'de' | 'en' | 'es' | 'fr'`.
 * @param value - Unknown stored or user-supplied locale preference.
 * @returns Normalized SettingsLocalePreference, defaulting to `'auto'`.
 */
export function normalizeSettingsLocalePreference(
    value: unknown
): SettingsLocalePreference {
    if (typeof value !== 'string') {
        return 'auto';
    }

    const normalized = value.trim().toLowerCase();

    for (const candidate of SETTINGS_LOCALE_PREF_VALUES) {
        if (candidate === normalized) {
            return candidate;
        }
    }

    return 'auto';
}

/**
 * Resolve the first supported locale from an explicit locale string or ordered list of BCP-47 tags.
 * @param candidates - Optional locale string or ordered array of locale tags.
 * @returns First matching SupportedLocale, defaulting to `'en'`.
 */
function resolveLocaleCandidates(
    candidates: readonly string[] | string | null | undefined
): SupportedLocale {
    if (candidates === null || candidates === undefined) {
        return 'en';
    }

    if (typeof candidates === 'string') {
        return resolveLocale(candidates);
    }

    for (const candidate of candidates) {
        const primary = candidate.trim().toLowerCase().split(/[-_]/)[0];

        if (
            primary === 'de' ||
            primary === 'en' ||
            primary === 'es' ||
            primary === 'fr'
        ) {
            return primary;
        }
    }

    return 'en';
}

/**
 * Resolve the effective SupportedLocale for the companion settings page without reading browser globals.
 * Accepts either a settings preference (`'auto' | 'de' | 'en' | 'es' | 'fr'`) with optional explicit browser locale(s),
 * or an explicit locale string / prioritized locale array directly. Defaults to `'en'` when omitted.
 * @param preferred - Settings locale preference, explicit BCP-47 tag, or ordered list of locale tags.
 * @param browserLocale - Optional explicit browser locale tag or ordered list used when `preferred` is `'auto'`.
 * @returns Effective SupportedLocale (`'de' | 'en' | 'es' | 'fr'`).
 */
export function resolveSettingsLocale(
    preferred: readonly string[] | string | null = 'auto',
    browserLocale?: readonly string[] | string | null
): SupportedLocale {
    if (preferred === null) {
        return 'en';
    }

    if (typeof preferred !== 'string') {
        return resolveLocaleCandidates(preferred);
    }

    const normalizedPref = normalizeSettingsLocalePreference(preferred);

    if (normalizedPref !== 'auto') {
        return normalizedPref;
    }

    if (preferred.trim().toLowerCase() !== 'auto') {
        return resolveLocale(preferred);
    }

    return resolveLocaleCandidates(browserLocale);
}

/**
 * Look up a localized companion settings UI string and safely interpolate optional `{param}` placeholders.
 * @param key - Strongly typed SettingsMessageKey.
 * @param locale - Effective SupportedLocale (defaults to `'en'`).
 * @param params - Optional own-property parameter map for placeholder substitution.
 * @returns Localized and interpolated string.
 */
export function ts(
    key: SettingsMessageKey,
    locale: SupportedLocale = 'en',
    params?: Readonly<Record<string, number | string>>
): string {
    const template = SETTINGS_MESSAGES[locale][key];

    if (params === undefined) {
        return template;
    }

    return template.replace(/\{(\w+)\}/g, (match, name: string) => {
        const value = readOwnProperty(params, name);

        return value !== undefined ? String(value) : match;
    });
}
