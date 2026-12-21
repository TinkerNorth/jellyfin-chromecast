import type { SettingsMessageCatalog } from './en';

export const SETTINGS_DE_MESSAGES: SettingsMessageCatalog = Object.freeze({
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
    diagCorsReachable:
        'Server über diesen Browser mit aktiviertem CORS erreichbar ({label}).',
    diagHttpsEnabled:
        'HTTPS-Transport aktiviert (prüfe, dass dein Zertifikat öffentlich vertrauenswürdig und nicht selbstsigniert ist).',
    diagInvalidServerUrl:
        'Gib eine gültige Jellyfin-Server-URL mit http:// oder https:// ein.',
    diagLocalHostname:
        'Lokale Hostnamen können auf Chromecast fehlschlagen, da Google Cast fest Google DNS (8.8.8.8) verwendet. Nutze eine LAN-IP oder öffentliche Domain.',
    diagLoopbackAddress:
        'Chromecast kann localhost- oder Loopback-Adressen nicht erreichen. Verwende stattdessen die LAN-IP oder den Domainnamen deines Servers.',
    diagMixedContentBlocked:
        'Diese HTTPS-Seite kann keinen http://-Server aufrufen (Mixed-Content-Sperre des Browsers). Nutze das Jellyfin-Web-Konsole-Snippet unten oder wechsle zu HTTPS.',
    diagPlainHttp:
        'Unverschlüsseltes HTTP im LAN; vertrauenswürdiges HTTPS wird für volle Chromecast-Kompatibilität empfohlen.',
    diagPrefClientSubsDisabled:
        'Clientseitige Canvas-Untertitel sind deaktiviert; ASS/SSA- und PGS-Spuren fallen auf Server-Einbrennen zurück.',
    diagPrefFastBufferUncapped:
        'Schnellstart-Puffer ohne Bitratenlimit kann bei 4K-Streams mit hoher Bitrate über WLAN stocken.',
    diagPrefHdrDisabledDv:
        'HDR-Wiedergabe ist deaktiviert, daher ist Dolby Vision bereits deaktiviert.',
    diagPrefStereoOverridesSurround:
        'Stereo-Downmix erzwingen überschreibt Surround-Sound-Passthrough — Audio wird auf 2.0 Stereo begrenzt.',
    diagPrivateIp:
        'Private LAN-IP erkannt. Das Streamen funktioniert in deinem lokalen Netzwerk ohne Internetfreigabe.',
    disconnectButton: 'Trennen',
    errAccessTokenRequired: 'Gib dein Jellyfin-Benutzer-Zugriffstoken ein.',
    errAuthFailed:
        'Authentifizierung fehlgeschlagen. Prüfe deine Server-Zugangsdaten und versuche es erneut.',
    errHttpStatus: 'Jellyfin-Server meldete HTTP {status}.',
    errInvalidAccentHex:
        'Gib eine gültige 6-stellige Hex-Akzentfarbe ein (z. B. #88C0D0) oder lasse das Feld für den Theme-Standard leer.',
    errInvalidBitrate:
        'Gib eine positive benutzerdefinierte Bitratengrenze zwischen 0.5 und 500 Mbps ein (z. B. 25).',
    errInvalidProfileName:
        'Gib einen gültigen TV- oder Cast-Gerätenamen ein (z. B. Wohnzimmer-TV).',
    errInvalidPublicInfo:
        'Server hat geantwortet, aber keine gültigen öffentlichen Jellyfin-Systeminformationen zurückgegeben.',
    errInvalidServerUrl:
        'Gib eine gültige Jellyfin-Server-URL ein, die mit http:// oder https:// beginnt.',
    errMixedContent:
        'Diese HTTPS-Seite kann aufgrund von Mixed-Content-Regeln des Browsers keine Verbindung zu einem http://-Server herstellen. Nutze das Jellyfin-Web-Konsole-Snippet unten oder wechsle zu HTTPS.',
    errProfileLimitReached:
        'Du kannst bis zu {max} TV-Profile speichern. Entferne zuerst ein vorhandenes Profil.',
    errPublicInfoHttpStatus:
        'Jellyfin-Server meldete HTTP {status} für System/Info/Public.',
    errQuickConnectDisabled:
        'Quick Connect ist auf diesem Jellyfin-Server deaktiviert.',
    errQuickConnectExpired:
        'Quick-Connect-Code abgelaufen oder abgelehnt. Bitte erneut versuchen.',
    errQuickConnectTimedOut:
        'Zeitüberschreitung beim Warten auf Quick-Connect-Freigabe. Bitte erneut versuchen.',
    errQuickConnectUnexpected:
        'Unerwartete Quick-Connect-Antwort vom Jellyfin-Server.',
    errQuickConnectUnsupported:
        'Quick Connect ist auf diesem Jellyfin-Server deaktiviert oder wird nicht unterstützt.',
    errServerTimeout:
        'Zeitüberschreitung beim Verbinden mit dem Jellyfin-Server. Prüfe URL und Netzwerkzugriff.',
    errServerUnreachable:
        'Jellyfin-Server nicht erreichbar. Prüfe URL, Netzwerkzugriff und HTTPS-/CORS-Konfiguration.',
    errSnippetCopyFailed:
        'Automatisches Kopieren nicht möglich. Markiere und kopiere das Snippet manuell.',
    errTokenUserUnknown:
        'Jellyfin-Benutzer für das angegebene Token konnte nicht identifiziert werden.',
    errUnexpectedAuthResponse:
        'Unerwartete Authentifizierungsantwort vom Jellyfin-Server.',
    errUsernameRequired: 'Gib deinen Jellyfin-Benutzernamen ein.',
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
    liveRemoteOptInTitle: 'Live-TV-Fernbedienung & Sofortvorschau aktivieren',
    liveRemoteSubtitle:
        'Teste ungespeicherte Änderungen, steuere die Wiedergabe, wechsle Spuren, schalte Nerd Stats um oder stelle einen Sleep-Timer ein.',
    moveReceiverFirstButton: 'TinkerNorth an erste Stelle setzen (Standard)',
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
    remoteEmptyHint:
        'Starte das Streamen mit dem TinkerNorth-Receiver auf einem Chromecast und klicke dann auf TVs aktualisieren.',
    remoteFoundTvSingular: '1 aktiven Chromecast-TV gefunden.',
    remoteFoundTvsPlural: '{count} aktive Chromecast-TVs gefunden.',
    remoteNextButton: 'Weiter',
    remoteNoActiveTvsFound: 'Derzeit keine aktiven Chromecast-TVs gefunden.',
    remoteNoTvsOption: 'Keine aktiven Chromecast-TVs gefunden',
    remotePendingAudioTrack: 'Wechsle Audiospur auf Chromecast…',
    remotePendingFastForward: 'Spule 30s auf Chromecast vor…',
    remotePendingNextTrack: 'Springe zum nächsten Titel auf Chromecast…',
    remotePendingPlayPause: 'Schalte Wiedergabe auf Chromecast um…',
    remotePendingPreview: 'Sende Live-Vorschau an Chromecast…',
    remotePendingPrevTrack: 'Springe zum vorherigen Titel auf Chromecast…',
    remotePendingReloadPrefs:
        'Wende gespeicherte Einstellungen auf Chromecast an…',
    remotePendingRevertPreview:
        'Setze Vorschau zurück und lade gespeicherte Einstellungen auf Chromecast…',
    remotePendingRewind: 'Spule 30s auf Chromecast zurück…',
    remotePendingScanTvs: 'Suche nach aktiven Chromecast-TVs…',
    remotePendingSleepTimer: 'Aktualisiere Sleep-Timer auf Chromecast…',
    remotePendingStop: 'Stoppe Wiedergabe auf Chromecast…',
    remotePendingSubSyncBack:
        'Passe Untertitel-Sync (-0.5s) auf Chromecast an…',
    remotePendingSubSyncFwd: 'Passe Untertitel-Sync (+0.5s) auf Chromecast an…',
    remotePendingSubSyncReset:
        'Setze Untertitel-Sync (0.0s) auf Chromecast zurück…',
    remotePendingSubtitleTrack: 'Wechsle Untertitelspur auf Chromecast…',
    remotePendingToggleStats: 'Schalte Nerd-Stats-Overlay auf Chromecast um…',
    remotePlayPauseButton: 'Wiedergabe / Pause',
    remotePreviewButton: 'Vorschau an TV senden',
    remotePreviousButton: 'Zurück',
    remoteQueryFailedNote:
        'Aktive Chromecast-Sitzungen konnten derzeit nicht abgefragt werden. Klicke auf TVs aktualisieren, um es erneut zu versuchen.',
    remoteReadOnlyNotice:
        'Nur-Lesen-Livestatus: Fernbedienung und Live-Vorschau erfordern das Weiterleiten des Authorization-Headers auf Jellyfin-/socket-WebSocket-Verbindungen (siehe docs/DEPLOYMENT.md). In Jellyfin speichern funktioniert weiterhin normal.',
    remoteReadOnlyTag: 'Nur Lesen',
    remoteRefreshButton: 'TVs aktualisieren',
    remoteRevertPreviewButton: 'Vorschau zurücksetzen',
    remoteSessionIdle: 'Bereit / Inaktiv',
    remoteSessionPaused: 'Pausiert: {title}',
    remoteSessionPlaying: 'Wiedergabe: {title}',
    remoteSleepApplyButton: 'Sleep-Timer anwenden',
    remoteSleepTimerLabel: 'Sleep-Timer',
    remoteStopButton: 'Stopp',
    remoteSubtitleOffOption: 'Aus',
    remoteSubtitleSyncLabel: 'Untertitel-Sync',
    remoteSubtitleSyncResetButton: 'Zurücksetzen',
    remoteSubtitleTrackLabel: 'Untertitelspur',
    remoteSuccessAudioTrack: 'Audiospur auf {device} gewechselt.',
    remoteSuccessFastForward: '30s auf {device} vorgespult.',
    remoteSuccessNextTrack: 'Zum nächsten Titel auf {device} gesprungen.',
    remoteSuccessPlayPause: 'Wiedergabe / Pause auf {device} umgeschaltet.',
    remoteSuccessPreview: 'Live-Vorschau an {device} gesendet.',
    remoteSuccessPrevTrack: 'Zum vorherigen Titel auf {device} gesprungen.',
    remoteSuccessReloadPrefs:
        'Neuladen der gespeicherten Einstellungen auf {device} ausgelöst.',
    remoteSuccessRevertPreview:
        'Vorschau zurückgesetzt und gespeicherte Einstellungen auf {device} neu geladen.',
    remoteSuccessRewind: '30s auf {device} zurückgespult.',
    remoteSuccessSleepCancelled: 'Sleep-Timer auf {device} abgebrochen.',
    remoteSuccessSleepEndOfItem:
        'Sleep-Timer auf Titelende auf {device} gesetzt.',
    remoteSuccessSleepMinutes:
        'Sleep-Timer auf {minutes} Minuten auf {device} gesetzt.',
    remoteSuccessStop: 'Wiedergabe auf {device} gestoppt.',
    remoteSuccessSubSyncBack:
        'Untertitel-Sync auf {device} um -0.5s verschoben.',
    remoteSuccessSubSyncFwd:
        'Untertitel-Sync auf {device} um +0.5s verschoben.',
    remoteSuccessSubSyncReset:
        'Untertitel-Sync auf {device} auf 0.0s zurückgesetzt.',
    remoteSuccessSubtitlesDisabled: 'Untertitel auf {device} deaktiviert.',
    remoteSuccessSubtitleTrack: 'Untertitelspur auf {device} gewechselt.',
    remoteSuccessToggleStats: 'Nerd-Stats-Overlay auf {device} umgeschaltet.',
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
    serverSetupInstalledDefault:
        'TinkerNorth ({appId}) ist installiert und als Standard-Receiver eingestellt.',
    serverSetupNoReceivers:
        'Auf diesem Server sind derzeit keine Cast-Receiver registriert.',
    serverSetupNotFirst:
        'TinkerNorth ({appId}) ist registriert, aber ein anderer Receiver steht an erster Stelle.',
    serverSetupNotRegistered:
        'TinkerNorth ({appId}) ist auf diesem Server noch nicht registriert.',
    serverSetupRegisteredList: 'Registrierte Cast-Receiver: {apps}',
    serverUrlLabel: 'Jellyfin-Server-URL',
    statusCheckingReachability: 'Prüfe Cast-Erreichbarkeit…',
    statusConnectedSummary: 'Verbunden als {user} auf {server}',
    statusConnecting: 'Verbinde mit Jellyfin und lade Einstellungen…',
    statusDisconnected: 'Von Jellyfin getrennt.',
    statusFormResetDefaults:
        'Formular auf empfohlene Standardwerte zurückgesetzt. Klicke zum Übernehmen auf In Jellyfin speichern.',
    statusLoadedPrefs: 'Cast-Receiver-Einstellungen für {user} geladen.',
    statusLoadedPrefsLiveRemote:
        'Cast-Receiver-Einstellungen für {user} mit aktivierter Live-TV-Fernbedienung geladen.',
    statusProfileAlreadyEditing: 'TV-Profil „{name}“ wird bereits bearbeitet.',
    statusProfileCreated:
        'TV-Profil „{name}“ erstellt. Passe die Überschreibungen unten an und klicke auf In Jellyfin speichern.',
    statusProfileRemoved:
        'TV-Profil „{name}“ entfernt. Klicke zum Übernehmen auf In Jellyfin speichern.',
    statusProfileReset:
        '„{name}“ auf globale Standardwerte zurückgesetzt. Klicke zum Übernehmen auf In Jellyfin speichern.',
    statusProfileSwitched: 'Zum vorhandenen TV-Profil „{name}“ gewechselt.',
    statusQuickConnectApprove:
        'Bestätige diesen Code in deiner Jellyfin-App (Benutzereinstellungen -> Quick Connect)…',
    statusQuickConnectCancelled: 'Quick Connect abgebrochen.',
    statusReachabilityOk: 'Server ist erreichbar und bereit für Chromecast.',
    statusReachabilityWarnings:
        'Cast-Erreichbarkeitsprüfung mit Warnungen oder Problemen abgeschlossen.',
    statusReceiverRegistered:
        '{name} ({appId}) auf Jellyfin registriert. Aktualisiere deine Jellyfin-App und wähle {name} unter Wiedergabe -> Google Cast-Version.',
    statusReceiverRemoved: '{name} ({appId}) von Jellyfin entfernt.',
    statusRegisteringReceiver:
        'Registriere TinkerNorth Cast-Receiver auf Jellyfin…',
    statusRemovingReceiver: 'Entferne TinkerNorth Cast-Receiver von Jellyfin…',
    statusSavedAndPushedLive:
        'Einstellungen in Jellyfin gespeichert und live an {device} gesendet.',
    statusSavedAndSignedOut:
        'Einstellungen in Jellyfin gespeichert und temporäre Sitzung abgemeldet.',
    statusSavedPrefs: 'Einstellungen in Jellyfin gespeichert.',
    statusSavedPushFailed:
        'Einstellungen in Jellyfin gespeichert (Live-Neuladen auf dem TV fehlgeschlagen).',
    statusSavingPrefs: 'Speichere Einstellungen in Jellyfin…',
    statusSnippetCopied:
        'Jellyfin-Web-Konsole-Snippet in die Zwischenablage kopiert.',
    themeDark: 'Dunkel',
    themeGroupLabel: 'Farbschema',
    themeLight: 'Hell',
    themeSystem: 'System',
    usernameLabel: 'Benutzername'
});
