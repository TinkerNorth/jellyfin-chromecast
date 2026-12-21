import { describe, expect, test } from 'vitest';
import {
    formatAmbientDate,
    formatLocaleClock,
    MESSAGES,
    resolveLocale,
    t,
    type SupportedLocale
} from '../i18n';

const ALL_LOCALES: readonly SupportedLocale[] = ['de', 'en', 'es', 'fr'];

/**
 * Extract sorted `{placeholder}` token names from a message template string.
 * @param template - Localized message string.
 * @returns Sorted placeholder token list (preserving duplicate counts).
 */
function extractPlaceholderTokens(template: string): string[] {
    return [...template.matchAll(/\{(\w+)\}/g)]
        .map((match) => match[1] ?? '')
        .sort();
}

describe('resolveLocale', () => {
    test('normalizes regional hyphen and underscore tags into supported locales and falls back to en', () => {
        expect(resolveLocale('fr-CA')).toBe('fr');
        expect(resolveLocale('FR_fr')).toBe('fr');
        expect(resolveLocale('  fr  ')).toBe('fr');
        expect(resolveLocale('es-MX')).toBe('es');
        expect(resolveLocale('es-419')).toBe('es');
        expect(resolveLocale('ES')).toBe('es');
        expect(resolveLocale('de-AT')).toBe('de');
        expect(resolveLocale('de_CH')).toBe('de');
        expect(resolveLocale('DE')).toBe('de');

        expect(resolveLocale('en')).toBe('en');
        expect(resolveLocale('en-GB')).toBe('en');
        expect(resolveLocale('ja-JP')).toBe('en');
        expect(resolveLocale('pt-BR')).toBe('en');
        expect(resolveLocale('french')).toBe('en');
        expect(resolveLocale('')).toBe('en');
        expect(resolveLocale('   ')).toBe('en');
        expect(resolveLocale(null)).toBe('en');
        expect(resolveLocale()).toBe('en');
    });
});

describe('t', () => {
    test('returns non-empty living-room localized copy for every key across all supported locales without × or CAF jargon', () => {
        expect(t('ambientContinueWatching')).toBe('Continue Watching');
        expect(t('bootStartingUp')).toBe('Starting up…');
        expect(t('bootCheckingTv')).toBe('Checking TV capabilities…');
        expect(t('bootContactingJellyfin')).toBe('Contacting Jellyfin…');
        expect(t('readyToCast')).toBe('Ready to cast');
        expect(t('skippedCommercial')).toBe('Skipped Ad');
        expect(t('skippedIntro')).toBe('Skipped Intro');
        expect(t('skippedPreview')).toBe('Skipped Preview');
        expect(t('skippedRecap')).toBe('Skipped Recap');
        expect(t('upNextIn')).toBe('Up Next in {seconds}s');

        const enEntries = Object.entries(MESSAGES.en);
        const enKeys = enEntries.map(([key]) => key).sort();

        expect(Object.isFrozen(MESSAGES)).toBe(true);

        for (const locale of ALL_LOCALES) {
            const catalog = MESSAGES[locale];
            const catalogMap = new Map(Object.entries(catalog));

            expect(Object.isFrozen(catalog)).toBe(true);
            expect(Object.keys(catalog).sort()).toStrictEqual(enKeys);

            for (const [key, enText] of enEntries) {
                const text = catalogMap.get(key);

                expect(text).toBeDefined();

                if (text !== undefined) {
                    expect(text.trim().length).toBeGreaterThan(0);
                    expect(text).not.toContain('×');
                    expect(text).not.toMatch(/\bCAF\b/);
                    expect(extractPlaceholderTokens(text)).toStrictEqual(
                        extractPlaceholderTokens(enText)
                    );
                }
            }
        }

        expect(t('readyToCast', 'de')).toBe('Bereit zum Streamen');
        expect(t('readyToCast', 'es')).toBe('Listo para transmitir');
        expect(t('readyToCast', 'fr')).toBe('Prêt à diffuser');

        expect(t('breadcrumbsTitle', 'en')).toBe('Recent events');
        expect(t('breadcrumbsTitle', 'de')).toBe('Letzte Ereignisse');
        expect(t('breadcrumbsTitle', 'es')).toBe('Eventos recientes');
        expect(t('breadcrumbsTitle', 'fr')).toBe('Événements récents');
        expect(t('continueWatchingShelf', 'en')).toBe('Continue Watching');
        expect(t('skipOutro', 'en')).toBe('Skipping credits');
        expect(t('skipOutro', 'de')).toBe('Abspann wird übersprungen');
        expect(t('skipOutro', 'es')).toBe('Saltando créditos');
        expect(t('skipOutro', 'fr')).toBe('Générique de fin ignoré');
        expect(t('sleepTimerCancelled', 'en')).toBe('Sleep timer off');
        expect(t('sleepTimerEndOfItem', 'en')).toBe('Sleep after current');
        expect(t('sleepTimerTriggered', 'en')).toBe('Sleep timer finished');
        expect(t('statusReadyToCast', 'en')).toBe(
            'Ready to cast • TinkerNorth'
        );
        expect(t('statusReadyToCast', 'de')).toBe(
            'Bereit zum Streamen • TinkerNorth'
        );
        expect(t('statusReadyToCast', 'es')).toBe(
            'Listo para transmitir • TinkerNorth'
        );
        expect(t('statusReadyToCast', 'fr')).toBe(
            'Prêt à diffuser • TinkerNorth'
        );
        expect(t('chapterNext', 'en')).toBe('Next chapter');
        expect(t('chapterPrevious', 'en')).toBe('Previous chapter');
        expect(t('subtitleSyncReset', 'en')).toBe('Subtitle sync: 0.0s');
        expect(t('transcodeReasonAudio', 'en')).toBe('Converting audio');
        expect(t('transcodeReasonBitrate', 'en')).toBe('Lowering bitrate');
        expect(t('transcodeReasonHdr', 'en')).toBe('Tone-mapping HDR → SDR');
        expect(t('transcodeReasonRemux', 'en')).toBe('Remuxing container');
        expect(t('transcodeReasonSubtitles', 'en')).toBe(
            'Burning in subtitles'
        );
        expect(t('transcodeReasonVideo', 'en')).toBe('Converting video');
        expect(t('skippedSegment', 'en')).toBe('Skipped Segment');
        expect(t('skippedSegment', 'de')).toBe('Segment übersprungen');
        expect(t('skippedSegment', 'es')).toBe('Segmento omitido');
        expect(t('skippedSegment', 'fr')).toBe('Segment ignoré');
        expect(t('statsTitle', 'en')).toBe('Playback Telemetry');
        expect(t('statsTitle', 'de')).toBe('Wiedergabe-Telemetrie');
        expect(t('statsTitle', 'es')).toBe('Telemetría de reproducción');
        expect(t('statsTitle', 'fr')).toBe('Télémétrie de lecture');
        expect(
            t('statsBitrateValue', 'en', {
                bitrate: '12.5 Mbps',
                live: '18.2 Mbps'
            })
        ).toBe('12.5 Mbps (Live: 18.2 Mbps)');
        expect(
            t('statsBitrateValue', 'fr', {
                bitrate: '12.5 Mbps',
                live: '18.2 Mbps'
            })
        ).toBe('12.5 Mbps (Direct : 18.2 Mbps)');
        expect(t('yearPresent', 'en')).toBe('Present');
        expect(t('yearPresent', 'de')).toBe('Heute');
        expect(t('yearPresent', 'es')).toBe('Presente');
        expect(t('yearPresent', 'fr')).toBe('En cours');
    });

    test('safely substitutes own-property parameters and preserves missing placeholders', () => {
        expect(t('upNextIn', 'en', { seconds: 15 })).toBe('Up Next in 15s');
        expect(t('upNextIn', 'de', { seconds: 10 })).toBe(
            'Als Nächstes in 10s'
        );
        expect(t('upNextIn', 'es', { seconds: 8 })).toBe(
            'A continuación en 8s'
        );
        expect(t('upNextIn', 'fr', { seconds: 5 })).toBe('À suivre dans 5s');
        expect(t('retryingIn', 'en', { attempt: 2, max: 4, seconds: 6 })).toBe(
            'Retrying automatically in 6s… (Attempt 2 of 4)'
        );
        expect(t('cinemaIntroUpNext', 'en', { title: 'Dune' })).toBe(
            'Cinema Intro · Up next: Dune'
        );
        expect(t('trackOf', 'en', { current: 3, total: 12 })).toBe(
            'Track 3 of 12'
        );
        expect(t('speedLabel', 'en', { rate: 1.25 })).toBe(
            'Playback Speed · 1.25x'
        );
        expect(t('volumeLabel', 'en', { percent: 65 })).toBe('Volume 65%');
        expect(t('remainingTime', 'en', { time: '42m' })).toBe('42m remaining');
        expect(t('syncPlayJoined', 'en', { name: 'Movie Night' })).toBe(
            'Joined SyncPlay · Movie Night'
        );
        expect(t('endsAt', 'en', { time: '22:45' })).toBe('Ends at 22:45');
        expect(t('endsAt', 'de', { time: '22:45' })).toBe('Endet um 22:45');
        expect(t('endsAt', 'es', { time: '22:45' })).toBe(
            'Termina a las 22:45'
        );
        expect(t('endsAt', 'fr', { time: '22:45' })).toBe('Se termine à 22:45');
        expect(t('sleepTimerMinutes', 'en', { minutes: 30 })).toBe(
            'Sleep in 30m'
        );
        expect(t('sleepTimerMinutes', 'de', { minutes: 30 })).toBe(
            'Sleep in 30 Min.'
        );
        expect(t('sleepTimerMinutes', 'es', { minutes: 30 })).toBe(
            'Apagar en 30 min'
        );
        expect(t('sleepTimerMinutes', 'fr', { minutes: 30 })).toBe(
            'Veille dans 30 min'
        );
        expect(t('statusListening', 'en', { title: 'Echoes' })).toBe(
            'Listening: Echoes'
        );
        expect(t('statusLoading', 'de', { title: 'Dune' })).toBe('Lädt: Dune');
        expect(t('statusPaused', 'es', { title: 'Dune' })).toBe(
            'En pausa: Dune'
        );
        expect(t('statusPlaying', 'fr', { title: 'Dune' })).toBe(
            'Lecture : Dune'
        );
        expect(t('statusSyncPlay', 'en', { group: 'Lounge' })).toBe(
            'SyncPlay • Lounge'
        );
        expect(t('statusViewing', 'fr', { title: 'Alps' })).toBe(
            'Affichage : Alps'
        );
        expect(t('subtitleSyncLabel', 'en', { offset: '+0.5s' })).toBe(
            'Subtitle sync: +0.5s'
        );
        expect(
            t('transcodeReasonAudioCodec', 'en', { from: 'TrueHD', to: 'AAC' })
        ).toBe('Converting TrueHD → AAC');
        expect(t('upNextIn', 'en', { seconds: '$1' })).toBe('Up Next in $1s');
        expect(t('upNextIn', 'en', {})).toBe('Up Next in {seconds}s');
        expect(t('upNextIn', 'en', { other: 99 })).toBe(
            'Up Next in {seconds}s'
        );
    });
});

describe('formatLocaleClock', () => {
    test('returns empty string for non-finite or out-of-range timestamps', () => {
        expect(formatLocaleClock(Number.NaN, true)).toBe('');
        expect(formatLocaleClock(Number.POSITIVE_INFINITY, false)).toBe('');
        expect(formatLocaleClock(Number.NEGATIVE_INFINITY, true)).toBe('');
        expect(formatLocaleClock(1e20, true)).toBe('');
    });

    test('formats 24-hour and 12-hour timestamps with default, regional, underscore, and invalid locale tags', () => {
        const midnightFive = new Date(2026, 0, 1, 0, 5).getTime();
        const afternoonFive = new Date(2026, 0, 1, 14, 5).getTime();

        expect(formatLocaleClock(midnightFive, true)).toBe('00:05');
        expect(formatLocaleClock(midnightFive, false)).toMatch(/^12:05\s?AM$/i);
        expect(formatLocaleClock(afternoonFive, true, null)).toBe('14:05');
        expect(formatLocaleClock(afternoonFive, false, '')).toMatch(
            /^2:05\s?PM$/i
        );
        expect(formatLocaleClock(afternoonFive, true, 'de_AT')).toBe('14:05');
        expect(formatLocaleClock(afternoonFive, true, 'fr-CA')).toMatch(
            /14.*05/
        );
        expect(formatLocaleClock(afternoonFive, false, 'es-MX')).toMatch(
            /2:05/
        );
        expect(
            formatLocaleClock(afternoonFive, true, 'not-a-valid-locale!!!')
        ).toBe('14:05');

        // Exercise memoization cache hits and bounded cache clear (>32 unique locale keys)
        expect(formatLocaleClock(afternoonFive, true, 'de_AT')).toBe('14:05');

        for (let i = 0; i < 40; i += 1) {
            expect(
                formatLocaleClock(afternoonFive, true, `en-u-nu-latn-${i}`)
            ).toBeTruthy();
        }
    });
});

describe('formatAmbientDate', () => {
    test('returns empty string for non-finite or out-of-range timestamps', () => {
        expect(formatAmbientDate(Number.NaN, 'en')).toBe('');
        expect(formatAmbientDate(Number.POSITIVE_INFINITY, 'de')).toBe('');
        expect(formatAmbientDate(Number.NEGATIVE_INFINITY, 'es')).toBe('');
        expect(formatAmbientDate(1e20, 'fr')).toBe('');
    });

    test('formats localized short weekday, month, and day across all supported locales with memoized formatters', () => {
        const sampleMs = new Date(2026, 11, 20, 12, 0).getTime();

        expect(formatAmbientDate(sampleMs)).toContain('20');
        expect(formatAmbientDate(sampleMs, 'en')).toContain('20');

        for (const locale of ALL_LOCALES) {
            const formatted = formatAmbientDate(sampleMs, locale);

            expect(formatted.length).toBeGreaterThan(0);
            expect(formatted).toContain('20');
            expect(formatAmbientDate(sampleMs, locale)).toBe(formatted);
        }
    });
});
