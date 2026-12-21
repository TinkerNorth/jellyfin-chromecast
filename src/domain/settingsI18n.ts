import { readOwnProperty } from './guards';
import { resolveLocale, type SupportedLocale } from './i18n';

export const SETTINGS_LOCALE_PREF_VALUES = Object.freeze([
    'auto',
    'de',
    'en',
    'es',
    'fr'
] as const);

export type SettingsLocalePreference =
    (typeof SETTINGS_LOCALE_PREF_VALUES)[number];

export type SettingsMessageKey =
    | 'ambientDateDesc'
    | 'ambientDateTitle'
    | 'apiTokenLabel'
    | 'authModeLabel'
    | 'authModePassword'
    | 'authModeQuickConnect'
    | 'authModeToken'
    | 'checkReachabilityButton'
    | 'connectButton'
    | 'connectHeading'
    | 'customAccentDefault'
    | 'customAccentDesc'
    | 'customAccentHexLabel'
    | 'customAccentLabel'
    | 'disconnectButton'
    | 'heroSubtitle'
    | 'heroTitle'
    | 'installReceiverButton'
    | 'languageAuto'
    | 'languageLabel'
    | 'liveRemoteBadge'
    | 'liveRemoteHeading'
    | 'liveRemoteOptInDesc'
    | 'liveRemoteOptInTitle'
    | 'liveRemoteSubtitle'
    | 'passwordLabel'
    | 'preferencesHeading'
    | 'privacyNote'
    | 'profileAddButton'
    | 'profileAddLabel'
    | 'profileAddPlaceholder'
    | 'profileGlobalDefault'
    | 'profileLabel'
    | 'profileRemoveButton'
    | 'profileScopeDeviceNote'
    | 'profileScopeGlobalNote'
    | 'quickConnectCancel'
    | 'quickConnectCodeLabel'
    | 'quickConnectHint'
    | 'remoteActiveTvLabel'
    | 'remoteApplySavedButton'
    | 'remoteAudioTrackLabel'
    | 'remoteCreateProfileButton'
    | 'remoteDisconnectButton'
    | 'remoteNextButton'
    | 'remoteNoTvsOption'
    | 'remotePlayPauseButton'
    | 'remotePreviewButton'
    | 'remotePreviousButton'
    | 'remoteReadOnlyNotice'
    | 'remoteReadOnlyTag'
    | 'remoteRefreshButton'
    | 'remoteRevertPreviewButton'
    | 'remoteSleepApplyButton'
    | 'remoteSleepTimerLabel'
    | 'remoteStopButton'
    | 'remoteSubtitleOffOption'
    | 'remoteSubtitleSyncLabel'
    | 'remoteSubtitleSyncResetButton'
    | 'remoteSubtitleTrackLabel'
    | 'remoteToggleStatsButton'
    | 'removeReceiverButton'
    | 'resetDefaultsButton'
    | 'saveButton'
    | 'sectionAmbient'
    | 'sectionAppearance'
    | 'sectionBinge'
    | 'sectionPlayback'
    | 'sectionSubtitles'
    | 'serverSetupHeading'
    | 'serverUrlLabel'
    | 'themeDark'
    | 'themeGroupLabel'
    | 'themeLight'
    | 'themeSystem'
    | 'usernameLabel';

type SettingsMessageCatalog = Readonly<Record<SettingsMessageKey, string>>;

const SETTINGS_MESSAGES: Readonly<
    Record<SupportedLocale, SettingsMessageCatalog>
> = Object.freeze({
    de: Object.freeze({
        ambientDateDesc:
            'Zeigt ein kurzes lokalisiertes Datum unter der Ruhebildschirm-Uhr an.',
        ambientDateTitle: 'Datum unter der Ruhebildschirm-Uhr anzeigen',
        apiTokenLabel: 'Jellyfin-Benutzer-Zugriffstoken',
        authModeLabel: 'Anmeldemethode',
        authModePassword: 'Benutzername & Passwort',
        authModeQuickConnect: 'Quick Connect',
        authModeToken: 'Zugriffstoken',
        checkReachabilityButton: 'Cast-Erreichbarkeit prüfen',
        connectButton: 'Verbinden & Einstellungen laden',
        connectHeading: 'Mit Jellyfin verbinden',
        customAccentDefault: 'Theme-Standard',
        customAccentDesc:
            'Überschreibt die Akzentfarbe des Themes für Fortschrittsbalken, Fokusrahmen und Overlays.',
        customAccentHexLabel: 'Eigener Hex-Farbcode',
        customAccentLabel: 'Eigene Akzentfarbe',
        disconnectButton: 'Trennen',
        heroSubtitle:
            'Konfiguriere deine TinkerNorth Jellyfin Cast Receiver-Einstellungen direkt auf deinem Jellyfin-Server.',
        heroTitle: 'Cast-Receiver-Einstellungen',
        installReceiverButton: 'Receiver installieren (B6A716E6)',
        languageAuto: 'Automatisch',
        languageLabel: 'Sprache',
        liveRemoteBadge: 'Live-Sitzung',
        liveRemoteHeading: 'Live-TV-Fernbedienung & Vorschau',
        liveRemoteOptInDesc:
            'Sitzung für Live-TV-Fernbedienung & Sofortvorschau offen halten — meldet sich beim Trennen oder Schließen automatisch ab.',
        liveRemoteOptInTitle:
            'Live-TV-Fernbedienung & Sofortvorschau aktivieren',
        liveRemoteSubtitle:
            'Teste ungespeicherte Änderungen, steuere die Wiedergabe, wechsle Spuren, schalte Nerd Stats um oder stelle einen Sleep-Timer ein.',
        passwordLabel: 'Passwort',
        preferencesHeading: 'Receiver-Einstellungen',
        privacyNote:
            'Anfragen gehen direkt von deinem Browser an deinen Jellyfin-Server. Passwort- und Quick-Connect-Anmeldungen werden nach dem Speichern automatisch abgemeldet, sofern die Live-TV-Fernbedienung nicht aktiviert ist.',
        profileAddButton: 'TV-Profil hinzufügen',
        profileAddLabel: 'TV-spezifisches Profil hinzufügen',
        profileAddPlaceholder: 'z. B. Wohnzimmer-TV',
        profileGlobalDefault: 'Alle TVs (Globaler Standard)',
        profileLabel: 'Geräteprofil',
        profileRemoveButton: 'Profil entfernen',
        profileScopeDeviceNote: 'Bearbeite Überschreibungen für {device}.',
        profileScopeGlobalNote:
            'Bearbeite globale Standardwerte für alle Chromecast-Geräte.',
        quickConnectCancel: 'Quick Connect abbrechen',
        quickConnectCodeLabel: 'Quick-Connect-Code',
        quickConnectHint:
            'Gib deine Server-URL ein und klicke auf Verbinden, um einen Quick-Connect-Code für deine Jellyfin-App zu erzeugen.',
        remoteActiveTvLabel: 'Aktiver Chromecast-TV',
        remoteApplySavedButton: 'Gespeicherte jetzt anwenden',
        remoteAudioTrackLabel: 'Audiospur',
        remoteCreateProfileButton: 'Profil für diesen TV erstellen',
        remoteDisconnectButton: 'Trennen & Abmelden',
        remoteNextButton: 'Weiter',
        remoteNoTvsOption: 'Keine aktiven Chromecast-TVs gefunden',
        remotePlayPauseButton: 'Wiedergabe / Pause',
        remotePreviewButton: 'Vorschau an TV senden',
        remotePreviousButton: 'Zurück',
        remoteReadOnlyNotice:
            'Nur-Lesen-Livestatus: Fernbedienung und Live-Vorschau erfordern das Weiterleiten des Authorization-Headers auf Jellyfin-/socket-WebSocket-Verbindungen (siehe docs/DEPLOYMENT.md). In Jellyfin speichern funktioniert weiterhin normal.',
        remoteReadOnlyTag: 'Nur Lesen',
        remoteRefreshButton: 'TVs aktualisieren',
        remoteRevertPreviewButton: 'Vorschau zurücksetzen',
        remoteSleepApplyButton: 'Sleep-Timer anwenden',
        remoteSleepTimerLabel: 'Sleep-Timer',
        remoteStopButton: 'Stopp',
        remoteSubtitleOffOption: 'Aus',
        remoteSubtitleSyncLabel: 'Untertitel-Sync',
        remoteSubtitleSyncResetButton: 'Zurücksetzen',
        remoteSubtitleTrackLabel: 'Untertitelspur',
        remoteToggleStatsButton: 'Nerd Stats umschalten',
        removeReceiverButton: 'Vom Server entfernen',
        resetDefaultsButton: 'Auf Standard zurücksetzen',
        saveButton: 'In Jellyfin speichern',
        sectionAmbient: 'Ruhebildschirm & OLED',
        sectionAppearance: 'Erscheinungsbild & Theme',
        sectionBinge: 'Binge, Segmente & Audio',
        sectionPlayback: 'Wiedergabe, Codecs & Puffer',
        sectionSubtitles: 'Untertitel',
        serverSetupHeading: 'Server-Cast-Receiver-Einrichtung',
        serverUrlLabel: 'Jellyfin-Server-URL',
        themeDark: 'Dunkel',
        themeGroupLabel: 'Farbschema',
        themeLight: 'Hell',
        themeSystem: 'System',
        usernameLabel: 'Benutzername'
    }),
    en: Object.freeze({
        ambientDateDesc:
            'Display a localized short date beneath the idle screen clock.',
        ambientDateTitle: 'Show date below ambient clock',
        apiTokenLabel: 'Jellyfin User Access Token',
        authModeLabel: 'Authentication method',
        authModePassword: 'Username & Password',
        authModeQuickConnect: 'Quick Connect',
        authModeToken: 'Access Token',
        checkReachabilityButton: 'Check Cast Reachability',
        connectButton: 'Connect & Load Settings',
        connectHeading: 'Connect to Jellyfin',
        customAccentDefault: 'Theme Default',
        customAccentDesc:
            'Override the active theme accent across progress bars, focus rings, and overlays.',
        customAccentHexLabel: 'Custom Hex Color',
        customAccentLabel: 'Custom Accent Color',
        disconnectButton: 'Disconnect',
        heroSubtitle:
            'Configure your TinkerNorth Jellyfin Cast receiver preferences directly on your Jellyfin server.',
        heroTitle: 'Cast Receiver Settings',
        installReceiverButton: 'Install Receiver (B6A716E6)',
        languageAuto: 'Auto',
        languageLabel: 'Language',
        liveRemoteBadge: 'Live Session',
        liveRemoteHeading: 'Live TV Remote & Preview Deck',
        liveRemoteOptInDesc:
            'Keep session open for Live TV Remote & Instant Preview — auto-logs out on disconnect or tab close.',
        liveRemoteOptInTitle: 'Enable Live TV Remote & Instant Preview',
        liveRemoteSubtitle:
            'Preview unsaved edits, control playback, switch tracks, toggle Nerd Stats, or arm a sleep timer on an active Chromecast receiver.',
        passwordLabel: 'Password',
        preferencesHeading: 'Receiver Preferences',
        privacyNote:
            'Requests go directly from your browser to your Jellyfin server. Password and Quick Connect logins are automatically signed out after saving unless Live TV Remote is enabled.',
        profileAddButton: 'Add TV Profile',
        profileAddLabel: 'Add Per-TV Override Profile',
        profileAddPlaceholder: 'e.g. Living Room TV',
        profileGlobalDefault: 'All TVs (Global Default)',
        profileLabel: 'Device Profile',
        profileRemoveButton: 'Remove Profile',
        profileScopeDeviceNote: 'Editing overrides for {device}.',
        profileScopeGlobalNote:
            'Editing global defaults shared across all Chromecast devices.',
        quickConnectCancel: 'Cancel Quick Connect',
        quickConnectCodeLabel: 'Quick Connect Code',
        quickConnectHint:
            'Enter your server URL and click Connect to generate a Quick Connect code to approve in your Jellyfin app.',
        remoteActiveTvLabel: 'Active Chromecast TV',
        remoteApplySavedButton: 'Apply Saved Now',
        remoteAudioTrackLabel: 'Audio Track',
        remoteCreateProfileButton: 'Create Profile for this TV',
        remoteDisconnectButton: 'Disconnect & Log Out',
        remoteNextButton: 'Next',
        remoteNoTvsOption: 'No active Chromecast TVs found',
        remotePlayPauseButton: 'Play / Pause',
        remotePreviewButton: 'Push Preview to TV',
        remotePreviousButton: 'Previous',
        remoteReadOnlyNotice:
            'Read-only live status: remote control and live preview require forwarding the Authorization header on Jellyfin /socket WebSocket connections (see docs/DEPLOYMENT.md). Save to Jellyfin still works normally.',
        remoteReadOnlyTag: 'Read-only',
        remoteRefreshButton: 'Refresh TVs',
        remoteRevertPreviewButton: 'Revert Preview',
        remoteSleepApplyButton: 'Apply Sleep Timer',
        remoteSleepTimerLabel: 'Sleep Timer',
        remoteStopButton: 'Stop',
        remoteSubtitleOffOption: 'Off',
        remoteSubtitleSyncLabel: 'Subtitle Sync',
        remoteSubtitleSyncResetButton: 'Reset',
        remoteSubtitleTrackLabel: 'Subtitle Track',
        remoteToggleStatsButton: 'Toggle Nerd Stats',
        removeReceiverButton: 'Remove from Server',
        resetDefaultsButton: 'Reset to Defaults',
        saveButton: 'Save to Jellyfin',
        sectionAmbient: 'Ambient & OLED',
        sectionAppearance: 'Appearance & Theme',
        sectionBinge: 'Binge, Segments & Audio',
        sectionPlayback: 'Playback, Codecs & Buffer',
        sectionSubtitles: 'Subtitles',
        serverSetupHeading: 'Server Cast Receiver Setup',
        serverUrlLabel: 'Jellyfin Server URL',
        themeDark: 'Dark',
        themeGroupLabel: 'Color theme',
        themeLight: 'Light',
        themeSystem: 'System',
        usernameLabel: 'Username'
    }),
    es: Object.freeze({
        ambientDateDesc:
            'Muestra una fecha corta localizada debajo del reloj en reposo.',
        ambientDateTitle: 'Mostrar fecha bajo el reloj ambiente',
        apiTokenLabel: 'Token de acceso de usuario de Jellyfin',
        authModeLabel: 'Método de autenticación',
        authModePassword: 'Usuario y contraseña',
        authModeQuickConnect: 'Quick Connect',
        authModeToken: 'Token de acceso',
        checkReachabilityButton: 'Comprobar acceso de Cast',
        connectButton: 'Conectar y cargar ajustes',
        connectHeading: 'Conectar con Jellyfin',
        customAccentDefault: 'Predeterminado del tema',
        customAccentDesc:
            'Sustituye el color de acento del tema en barras de progreso, indicadores y capas.',
        customAccentHexLabel: 'Color hexadecimal personalizado',
        customAccentLabel: 'Color de acento personalizado',
        disconnectButton: 'Desconectar',
        heroSubtitle:
            'Configura las preferencias de tu receptor TinkerNorth Jellyfin Cast directamente en tu servidor Jellyfin.',
        heroTitle: 'Ajustes del receptor Cast',
        installReceiverButton: 'Instalar receptor (B6A716E6)',
        languageAuto: 'Automático',
        languageLabel: 'Idioma',
        liveRemoteBadge: 'Sesión activa',
        liveRemoteHeading: 'Control remoto y vista previa en vivo',
        liveRemoteOptInDesc:
            'Mantener la sesión abierta para el control remoto y la vista previa; cierra sesión automáticamente al desconectar o cerrar la pestaña.',
        liveRemoteOptInTitle:
            'Activar control remoto de TV y vista previa al instante',
        liveRemoteSubtitle:
            'Previsualiza cambios sin guardar, controla la reproducción, cambia pistas, alterna Nerd Stats o programa el temporizador.',
        passwordLabel: 'Contraseña',
        preferencesHeading: 'Preferencias del receptor',
        privacyNote:
            'Las solicitudes van directamente de tu navegador a tu servidor Jellyfin. Los inicios de sesión con contraseña o Quick Connect se cierran automáticamente al guardar salvo que actives el control remoto en vivo.',
        profileAddButton: 'Añadir perfil de TV',
        profileAddLabel: 'Añadir perfil específico por TV',
        profileAddPlaceholder: 'p. ej. TV del salón',
        profileGlobalDefault: 'Todos los TV (predeterminado global)',
        profileLabel: 'Perfil de dispositivo',
        profileRemoveButton: 'Eliminar perfil',
        profileScopeDeviceNote: 'Editando ajustes propios para {device}.',
        profileScopeGlobalNote:
            'Editando los valores globales compartidos por todos los dispositivos Chromecast.',
        quickConnectCancel: 'Cancelar Quick Connect',
        quickConnectCodeLabel: 'Código de Quick Connect',
        quickConnectHint:
            'Introduce la URL de tu servidor y pulsa Conectar para generar un código Quick Connect y aprobarlo en tu app de Jellyfin.',
        remoteActiveTvLabel: 'Chromecast TV activo',
        remoteApplySavedButton: 'Aplicar guardados ahora',
        remoteAudioTrackLabel: 'Pista de audio',
        remoteCreateProfileButton: 'Crear perfil para este TV',
        remoteDisconnectButton: 'Desconectar y cerrar sesión',
        remoteNextButton: 'Siguiente',
        remoteNoTvsOption: 'No se encontraron Chromecast TV activos',
        remotePlayPauseButton: 'Reproducir / Pausa',
        remotePreviewButton: 'Enviar vista previa al TV',
        remotePreviousButton: 'Anterior',
        remoteReadOnlyNotice:
            'Estado en vivo de solo lectura: el control remoto y la vista previa en vivo requieren reenviar la cabecera Authorization en las conexiones WebSocket /socket de Jellyfin (ver docs/DEPLOYMENT.md). Guardar en Jellyfin sigue funcionando con normalidad.',
        remoteReadOnlyTag: 'Solo lectura',
        remoteRefreshButton: 'Actualizar TVs',
        remoteRevertPreviewButton: 'Revertir vista previa',
        remoteSleepApplyButton: 'Aplicar temporizador',
        remoteSleepTimerLabel: 'Temporizador',
        remoteStopButton: 'Detener',
        remoteSubtitleOffOption: 'Desactivados',
        remoteSubtitleSyncLabel: 'Sincronía de subtítulos',
        remoteSubtitleSyncResetButton: 'Restablecer',
        remoteSubtitleTrackLabel: 'Pista de subtítulos',
        remoteToggleStatsButton: 'Alternar Nerd Stats',
        removeReceiverButton: 'Quitar del servidor',
        resetDefaultsButton: 'Restablecer valores',
        saveButton: 'Guardar en Jellyfin',
        sectionAmbient: 'Ambiente y OLED',
        sectionAppearance: 'Apariencia y tema',
        sectionBinge: 'Maratón, segmentos y audio',
        sectionPlayback: 'Reproducción, códecs y búfer',
        sectionSubtitles: 'Subtítulos',
        serverSetupHeading: 'Configuración del receptor en el servidor',
        serverUrlLabel: 'URL del servidor Jellyfin',
        themeDark: 'Oscuro',
        themeGroupLabel: 'Tema de color',
        themeLight: 'Claro',
        themeSystem: 'Sistema',
        usernameLabel: 'Usuario'
    }),
    fr: Object.freeze({
        ambientDateDesc:
            'Affiche une date courte localisée sous l’horloge de l’écran ambiant.',
        ambientDateTitle: 'Afficher la date sous l’horloge ambiante',
        apiTokenLabel: 'Jeton d’accès utilisateur Jellyfin',
        authModeLabel: 'Méthode d’authentification',
        authModePassword: 'Identifiant et mot de passe',
        authModeQuickConnect: 'Quick Connect',
        authModeToken: 'Jeton d’accès',
        checkReachabilityButton: 'Vérifier l’accès Cast',
        connectButton: 'Se connecter et charger',
        connectHeading: 'Connexion à Jellyfin',
        customAccentDefault: 'Couleur du thème',
        customAccentDesc:
            'Remplace la couleur d’accent du thème sur les barres de progression, les contours et les superpositions.',
        customAccentHexLabel: 'Code hexadécimal personnalisé',
        customAccentLabel: 'Couleur d’accent personnalisée',
        disconnectButton: 'Déconnecter',
        heroSubtitle:
            'Configurez les préférences de votre récepteur TinkerNorth Jellyfin Cast directement sur votre serveur Jellyfin.',
        heroTitle: 'Réglages du récepteur Cast',
        installReceiverButton: 'Installer le récepteur (B6A716E6)',
        languageAuto: 'Auto',
        languageLabel: 'Langue',
        liveRemoteBadge: 'Session active',
        liveRemoteHeading: 'Télécommande TV et aperçu en direct',
        liveRemoteOptInDesc:
            'Maintenir la session ouverte pour la télécommande et l’aperçu en direct — déconnexion automatique à la fermeture.',
        liveRemoteOptInTitle:
            'Activer la télécommande TV et l’aperçu instantané',
        liveRemoteSubtitle:
            'Prévisualisez vos modifications, contrôlez la lecture, changez de piste, affichez Nerd Stats ou réglez la minuterie.',
        passwordLabel: 'Mot de passe',
        preferencesHeading: 'Préférences du récepteur',
        privacyNote:
            'Les requêtes partent directement de votre navigateur vers votre serveur Jellyfin. Les connexions par mot de passe ou Quick Connect sont automatiquement déconnectées après l’enregistrement sauf si la télécommande TV est activée.',
        profileAddButton: 'Ajouter un profil TV',
        profileAddLabel: 'Ajouter un profil spécifique par TV',
        profileAddPlaceholder: 'ex. TV du salon',
        profileGlobalDefault: 'Tous les TV (défaut global)',
        profileLabel: 'Profil d’appareil',
        profileRemoveButton: 'Supprimer le profil',
        profileScopeDeviceNote: 'Modification des réglages pour {device}.',
        profileScopeGlobalNote:
            'Modification des valeurs globales partagées par tous les appareils Chromecast.',
        quickConnectCancel: 'Annuler Quick Connect',
        quickConnectCodeLabel: 'Code Quick Connect',
        quickConnectHint:
            'Saisissez l’URL de votre serveur puis cliquez sur Se connecter pour générer un code Quick Connect à approuver dans Jellyfin.',
        remoteActiveTvLabel: 'Chromecast TV actif',
        remoteApplySavedButton: 'Appliquer enregistrés',
        remoteAudioTrackLabel: 'Piste audio',
        remoteCreateProfileButton: 'Créer un profil pour ce TV',
        remoteDisconnectButton: 'Déconnecter et fermer',
        remoteNextButton: 'Suivant',
        remoteNoTvsOption: 'Aucun Chromecast TV actif trouvé',
        remotePlayPauseButton: 'Lecture / Pause',
        remotePreviewButton: 'Envoyer l’aperçu au TV',
        remotePreviousButton: 'Précédent',
        remoteReadOnlyNotice:
            'Statut en direct en lecture seule : la télécommande et l’aperçu en direct nécessitent de transmettre l’en-tête Authorization sur les connexions WebSocket /socket de Jellyfin (voir docs/DEPLOYMENT.md). Enregistrer sur Jellyfin fonctionne toujours normalement.',
        remoteReadOnlyTag: 'Lecture seule',
        remoteRefreshButton: 'Actualiser les TV',
        remoteRevertPreviewButton: 'Annuler l’aperçu',
        remoteSleepApplyButton: 'Appliquer la minuterie',
        remoteSleepTimerLabel: 'Minuterie de veille',
        remoteStopButton: 'Arrêter',
        remoteSubtitleOffOption: 'Désactivés',
        remoteSubtitleSyncLabel: 'Synchro sous-titres',
        remoteSubtitleSyncResetButton: 'Réinitialiser',
        remoteSubtitleTrackLabel: 'Piste de sous-titres',
        remoteToggleStatsButton: 'Basculer Nerd Stats',
        removeReceiverButton: 'Retirer du serveur',
        resetDefaultsButton: 'Réinitialiser par défaut',
        saveButton: 'Enregistrer sur Jellyfin',
        sectionAmbient: 'Ambiant et OLED',
        sectionAppearance: 'Apparence et thème',
        sectionBinge: 'Enchaînement, segments et audio',
        sectionPlayback: 'Lecture, codecs et tampon',
        sectionSubtitles: 'Sous-titres',
        serverSetupHeading: 'Configuration du récepteur sur le serveur',
        serverUrlLabel: 'URL du serveur Jellyfin',
        themeDark: 'Sombre',
        themeGroupLabel: 'Thème de couleur',
        themeLight: 'Clair',
        themeSystem: 'Système',
        usernameLabel: 'Nom d’utilisateur'
    })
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
