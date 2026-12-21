import { afterEach, describe, expect, test, vi } from 'vitest';
import type { SupportedLocale } from '../i18n';
import {
    normalizeSettingsLocalePreference,
    resolveSettingsLocale,
    SETTINGS_LOCALE_PREF_VALUES,
    SETTINGS_MESSAGES,
    ts
} from '../settingsI18n';

const ALL_LOCALES: readonly SupportedLocale[] = ['de', 'en', 'es', 'fr'];

/**
 * Extract sorted `{placeholder}` token names from a message template string.
 * @param template - Localized settings message string.
 * @returns Sorted placeholder token list (preserving duplicate counts).
 */
function extractPlaceholderTokens(template: string): string[] {
    return [...template.matchAll(/\{(\w+)\}/g)]
        .map((match) => match[1] ?? '')
        .sort();
}

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('settingsI18n module', () => {
    test('normalizes settings locale preferences cleanly and exposes frozen option list', () => {
        expect(Object.isFrozen(SETTINGS_LOCALE_PREF_VALUES)).toBe(true);
        expect(SETTINGS_LOCALE_PREF_VALUES).toStrictEqual([
            'auto',
            'de',
            'en',
            'es',
            'fr'
        ]);

        expect(normalizeSettingsLocalePreference('auto')).toBe('auto');
        expect(normalizeSettingsLocalePreference('  DE ')).toBe('de');
        expect(normalizeSettingsLocalePreference('en')).toBe('en');
        expect(normalizeSettingsLocalePreference('ES')).toBe('es');
        expect(normalizeSettingsLocalePreference('fr')).toBe('fr');

        expect(normalizeSettingsLocalePreference('de-AT')).toBe('auto');
        expect(normalizeSettingsLocalePreference('ja')).toBe('auto');
        expect(normalizeSettingsLocalePreference('')).toBe('auto');
        expect(normalizeSettingsLocalePreference(null)).toBe('auto');
        expect(normalizeSettingsLocalePreference(undefined)).toBe('auto');
        expect(normalizeSettingsLocalePreference(42)).toBe('auto');
    });

    test('resolves explicit preferences, locale strings, and locale arrays without reading navigator globals', () => {
        expect(resolveSettingsLocale('de', 'fr-CA')).toBe('de');
        expect(resolveSettingsLocale('en', 'es-MX')).toBe('en');
        expect(resolveSettingsLocale('es', 'de-DE')).toBe('es');
        expect(resolveSettingsLocale('fr', 'en-US')).toBe('fr');

        expect(resolveSettingsLocale('auto', 'de-AT')).toBe('de');
        expect(resolveSettingsLocale('auto', 'es-419')).toBe('es');
        expect(resolveSettingsLocale('auto', 'fr_CA')).toBe('fr');
        expect(resolveSettingsLocale('auto', 'ja-JP')).toBe('en');
        expect(resolveSettingsLocale('auto', null)).toBe('en');
        expect(resolveSettingsLocale('auto', ['ja-JP', 'de-AT'])).toBe('de');
        expect(resolveSettingsLocale('auto', ['ja-JP', 'en-GB', 'de-AT'])).toBe(
            'en'
        );
        expect(resolveSettingsLocale('auto', ['ja-JP', 'zh-CN'])).toBe('en');
        expect(resolveSettingsLocale('auto', [])).toBe('en');

        expect(resolveSettingsLocale(['ja-JP', 'fr-CA'])).toBe('fr');
        expect(resolveSettingsLocale('es-MX')).toBe('es');
        expect(resolveSettingsLocale(null)).toBe('en');
        expect(resolveSettingsLocale()).toBe('en');

        // Pure domain invariant: never consults global navigator.language
        vi.stubGlobal('navigator', { language: 'fr-FR' });
        expect(resolveSettingsLocale('auto')).toBe('en');
        expect(resolveSettingsLocale()).toBe('en');
    });

    test('returns non-empty translations for every key across all locales and interpolates parameters safely', () => {
        expect(ts('heroTitle')).toBe('Cast Receiver Settings');
        expect(ts('sectionAppearance', 'en')).toBe('Appearance & Theme');
        expect(ts('sectionPlayback', 'en')).toBe('Playback, Codecs & Buffer');
        expect(ts('sectionSubtitles', 'en')).toBe('Subtitles');
        expect(ts('sectionBinge', 'en')).toBe('Binge, Segments & Audio');
        expect(ts('sectionAmbient', 'en')).toBe('Ambient & OLED');
        expect(ts('remotePreviewButton', 'en')).toBe('Push Preview to TV');
        expect(ts('remoteReadOnlyTag', 'en')).toBe('Read-only');
        expect(ts('remoteReadOnlyTag', 'de')).toBe('Nur Lesen');
        expect(ts('remoteReadOnlyTag', 'es')).toBe('Solo lectura');
        expect(ts('remoteReadOnlyTag', 'fr')).toBe('Lecture seule');
        expect(ts('remoteReadOnlyNotice', 'en')).toContain('/socket');
        expect(ts('remoteReadOnlyNotice', 'en')).toContain('Save to Jellyfin');
        expect(ts('remoteRevertPreviewButton', 'en')).toBe('Revert Preview');
        expect(ts('remoteApplySavedButton', 'en')).toBe('Apply Saved Now');
        expect(ts('remoteToggleStatsButton', 'en')).toBe('Toggle Nerd Stats');
        expect(ts('remoteRefreshButton', 'en')).toBe('Refresh TVs');
        expect(ts('remoteDisconnectButton', 'en')).toBe('Disconnect & Log Out');
        expect(ts('remotePlayPauseButton', 'en')).toBe('Play / Pause');
        expect(ts('remoteStopButton', 'en')).toBe('Stop');
        expect(ts('remotePreviousButton', 'en')).toBe('Previous');
        expect(ts('remoteNextButton', 'en')).toBe('Next');
        expect(ts('remoteAudioTrackLabel', 'en')).toBe('Audio Track');
        expect(ts('remoteSubtitleTrackLabel', 'en')).toBe('Subtitle Track');
        expect(ts('remoteSubtitleSyncLabel', 'en')).toBe('Subtitle Sync');
        expect(ts('saveButton', 'en')).toBe('Save to Jellyfin');
        expect(ts('resetDefaultsButton', 'en')).toBe('Reset to Defaults');
        expect(ts('serverSetupHeading', 'en')).toBe(
            'Server Cast Receiver Setup'
        );

        const enEntries = Object.entries(SETTINGS_MESSAGES.en);
        const enKeys = enEntries.map(([key]) => key).sort();

        expect(Object.isFrozen(SETTINGS_MESSAGES)).toBe(true);

        for (const locale of ALL_LOCALES) {
            const catalog = SETTINGS_MESSAGES[locale];
            const catalogMap = new Map(Object.entries(catalog));

            expect(Object.isFrozen(catalog)).toBe(true);
            expect(Object.keys(catalog).sort()).toStrictEqual(enKeys);

            for (const [key, enValue] of enEntries) {
                const value = catalogMap.get(key);

                expect(value).toBeDefined();

                if (value !== undefined) {
                    expect(value.trim().length).toBeGreaterThan(0);
                    expect(extractPlaceholderTokens(value)).toStrictEqual(
                        extractPlaceholderTokens(enValue)
                    );
                }
            }
        }

        expect(ts('statusSavedPrefs', 'en')).toBe(
            'Preferences saved to Jellyfin.'
        );
        expect(ts('statusSavedPrefs', 'de')).toBe(
            'Einstellungen in Jellyfin gespeichert.'
        );
        expect(ts('statusSavedPrefs', 'es')).toBe(
            'Preferencias guardadas en Jellyfin.'
        );
        expect(ts('statusSavedPrefs', 'fr')).toBe(
            'Préférences enregistrées sur Jellyfin.'
        );
        expect(
            ts('statusReceiverRegistered', 'fr', {
                appId: 'B6A716E6',
                name: 'TinkerNorth'
            })
        ).toContain('TinkerNorth (B6A716E6)');

        expect(
            ts('profileScopeDeviceNote', 'en', { device: 'Living Room TV' })
        ).toBe('Editing overrides for Living Room TV.');
        expect(
            ts('profileScopeDeviceNote', 'de', { device: 'Wohnzimmer' })
        ).toBe('Bearbeite Überschreibungen für Wohnzimmer.');
        expect(ts('profileScopeDeviceNote', 'es', { device: 'Salón' })).toBe(
            'Editando ajustes propios para Salón.'
        );
        expect(ts('profileScopeDeviceNote', 'fr', { device: 'Salon' })).toBe(
            'Modification des réglages pour Salon.'
        );
        expect(ts('profileScopeDeviceNote', 'en', {})).toBe(
            'Editing overrides for {device}.'
        );
        expect(ts('profileScopeDeviceNote', 'en', { other: 'x' })).toBe(
            'Editing overrides for {device}.'
        );
    });
});
