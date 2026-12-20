export type SupportedLocale = 'de' | 'en' | 'es' | 'fr';

export type MessageKey =
    | 'ambientContinueWatching'
    | 'readyToCast'
    | 'skippedCommercial'
    | 'skippedCredits'
    | 'skippedIntro'
    | 'skippedPreview'
    | 'skippedRecap'
    | 'upNextIn';

type MessageCatalog = Readonly<Record<MessageKey, string>>;

const MESSAGES: Readonly<Record<SupportedLocale, MessageCatalog>> =
    Object.freeze({
        de: Object.freeze({
            ambientContinueWatching: 'Weiterschauen',
            readyToCast: 'Bereit zum Streamen',
            skippedCommercial: 'Werbung übersprungen',
            skippedCredits: 'Abspann übersprungen',
            skippedIntro: 'Intro übersprungen',
            skippedPreview: 'Vorschau übersprungen',
            skippedRecap: 'Rückblick übersprungen',
            upNextIn: 'Als Nächstes in {seconds}s'
        }),
        en: Object.freeze({
            ambientContinueWatching: 'Continue Watching',
            readyToCast: 'Ready to cast',
            skippedCommercial: 'Skipped Ad',
            skippedCredits: 'Skipped Credits',
            skippedIntro: 'Skipped Intro',
            skippedPreview: 'Skipped Preview',
            skippedRecap: 'Skipped Recap',
            upNextIn: 'Up Next in {seconds}s'
        }),
        es: Object.freeze({
            ambientContinueWatching: 'Seguir viendo',
            readyToCast: 'Listo para transmitir',
            skippedCommercial: 'Anuncio omitido',
            skippedCredits: 'Créditos omitidos',
            skippedIntro: 'Intro omitida',
            skippedPreview: 'Avance omitido',
            skippedRecap: 'Resumen omitido',
            upNextIn: 'A continuación en {seconds}s'
        }),
        fr: Object.freeze({
            ambientContinueWatching: 'Reprendre la lecture',
            readyToCast: 'Prêt à diffuser',
            skippedCommercial: 'Publicité ignorée',
            skippedCredits: 'Générique ignoré',
            skippedIntro: 'Intro ignorée',
            skippedPreview: 'Aperçu ignoré',
            skippedRecap: 'Résumé ignoré',
            upNextIn: 'À suivre dans {seconds}s'
        })
    });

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

    if (!params) {
        return template;
    }

    return template.replace(/\{(\w+)\}/g, (match, name: string) => {
        const value = Object.prototype.hasOwnProperty.call(params, name)
            ? params[name]
            : undefined;

        return value !== undefined ? String(value) : match;
    });
}

/**
 * Format an epoch millisecond timestamp as a locale-aware clock label using Intl.DateTimeFormat.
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

    const options: Intl.DateTimeFormatOptions = {
        hour: use24h ? '2-digit' : 'numeric',
        hourCycle: use24h ? 'h23' : 'h12',
        minute: '2-digit'
    };
    const requestedLocale = locale?.trim().replace(/_/g, '-');

    if (requestedLocale) {
        try {
            return new Intl.DateTimeFormat(requestedLocale, options).format(
                date
            );
        } catch {
            return new Intl.DateTimeFormat(
                resolveLocale(requestedLocale),
                options
            ).format(date);
        }
    }

    return new Intl.DateTimeFormat('en', options).format(date);
}
