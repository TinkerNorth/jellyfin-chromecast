import { describe, expect, test } from 'vitest';
import {
    formatLocaleClock,
    resolveLocale,
    t,
    type MessageKey,
    type SupportedLocale
} from '../i18n';

const ALL_LOCALES: readonly SupportedLocale[] = ['de', 'en', 'es', 'fr'];
const ALL_KEYS: readonly MessageKey[] = [
    'ambientContinueWatching',
    'audiobookLabel',
    'bootCheckingTv',
    'bootContactingJellyfin',
    'bootStartingUp',
    'bufferingAudio',
    'bufferingVideo',
    'cinemaIntroUpNext',
    'controllerDisconnected',
    'errAuthExpiredHeadline',
    'errAuthForbiddenHeadline',
    'errAuthStep1',
    'errAuthStep2',
    'errFatalGuidance',
    'errFatalHeadline',
    'errNetworkExhausted',
    'errNetworkHeadline',
    'errNoStreamBody',
    'errNotFoundBody',
    'errNotFoundHeadline',
    'errServerHeadline',
    'errStallHeadline',
    'liveBadge',
    'loadingAudio',
    'loadingAudiobook',
    'loadingChannel',
    'loadingDetails',
    'loadingEpisode',
    'loadingIntro',
    'loadingMovie',
    'loadingPhoto',
    'loadingVideo',
    'mutedBadge',
    'noControllerConnected',
    'optimizingStream',
    'pausedBadge',
    'playbackRecovered',
    'readyToCast',
    'reconnectingJellyfin',
    'remainingTime',
    'repeatAll',
    'repeatNone',
    'repeatOne',
    'retryingIn',
    'returningToAmbient',
    'shuffleOn',
    'shuttingDown',
    'skippedCommercial',
    'skippedCredits',
    'skippedIntro',
    'skippedPreview',
    'skippedRecap',
    'skippingNextIn',
    'speedLabel',
    'subtitlesOff',
    'syncPlayActive',
    'syncPlayJoined',
    'syncPlayLeft',
    'syncPlayLobbyTitle',
    'syncPlayPausedByGroup',
    'syncPlayResyncing',
    'syncPlaySeekedByGroup',
    'syncPlayWaiting',
    'trackOf',
    'upNextIn',
    'upNextQueueLabel',
    'volumeLabel'
];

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
        expect(t('skippedCredits')).toBe('Skipped Credits');
        expect(t('skippedIntro')).toBe('Skipped Intro');
        expect(t('skippedPreview')).toBe('Skipped Preview');
        expect(t('skippedRecap')).toBe('Skipped Recap');
        expect(t('upNextIn')).toBe('Up Next in {seconds}s');

        for (const locale of ALL_LOCALES) {
            for (const key of ALL_KEYS) {
                const text = t(key, locale);

                expect(text.length).toBeGreaterThan(0);
                expect(text).not.toContain('×');
                expect(text).not.toMatch(/\bCAF\b/);
            }
        }

        expect(t('readyToCast', 'de')).toBe('Bereit zum Streamen');
        expect(t('readyToCast', 'es')).toBe('Listo para transmitir');
        expect(t('readyToCast', 'fr')).toBe('Prêt à diffuser');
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
    });
});
