import type { SettingsMessageCatalog } from './en';

export const SETTINGS_FR_MESSAGES: SettingsMessageCatalog = Object.freeze({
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
    diagCorsReachable:
        'Serveur joignable depuis ce navigateur avec CORS activé ({label}).',
    diagHttpsEnabled:
        'Transport HTTPS activé (vérifiez que votre certificat est publiquement reconnu et non auto-signé).',
    diagInvalidServerUrl:
        'Saisissez une URL de serveur Jellyfin valide commençant par http:// ou https://.',
    diagLocalHostname:
        'Les noms d’hôte locaux peuvent échouer sur Chromecast car Google Cast utilise les DNS Google (8.8.8.8). Utilisez une IP locale ou un domaine public.',
    diagLoopbackAddress:
        'Chromecast ne peut pas joindre localhost ni les adresses de bouclage. Utilisez plutôt l’IP locale ou le nom de domaine de votre serveur.',
    diagMixedContentBlocked:
        'Cette page HTTPS ne peut pas appeler un serveur http:// (blocage de contenu mixte du navigateur). Utilisez l’extrait de console Web Jellyfin ci-dessous ou passez votre serveur en HTTPS.',
    diagPlainHttp:
        'HTTP simple n’est pas chiffré sur votre réseau local ; HTTPS reconnu est recommandé pour une compatibilité Chromecast complète.',
    diagPrefClientSubsDisabled:
        'Les sous-titres canvas côté client sont désactivés ; les pistes ASS/SSA et PGS basculeront vers l’incrustation serveur.',
    diagPrefFastBufferUncapped:
        'Le tampon démarrage rapide sans limite de débit peut saccader sur les flux 4K à haut débit en Wi-Fi.',
    diagPrefHdrDisabledDv:
        'La lecture HDR est désactivée, Dolby Vision l’est donc déjà.',
    diagPrefStereoOverridesSurround:
        'Forcer le mixage stéréo remplace le passthrough Surround — l’audio sera limité au stéréo 2.0.',
    diagPrivateIp:
        'IP privée locale détectée. La diffusion fonctionne sur votre réseau local sans exposition à Internet.',
    disconnectButton: 'Déconnecter',
    errAccessTokenRequired:
        'Saisissez votre jeton d’accès utilisateur Jellyfin.',
    errAuthFailed:
        'Échec de l’authentification. Vérifiez vos identifiants serveur et réessayez.',
    errHttpStatus: 'Le serveur Jellyfin a renvoyé HTTP {status}.',
    errInvalidAccentHex:
        'Saisissez un code couleur hexadécimal à 6 caractères valide (par ex. #88C0D0) ou laissez vide pour la couleur du thème.',
    errInvalidBitrate:
        'Saisissez une limite de débit positive entre 0.5 et 500 Mbps (par ex. 25).',
    errInvalidProfileName:
        'Saisissez un nom de TV ou d’appareil Cast valide (par ex. TV du salon).',
    errInvalidPublicInfo:
        'Le serveur a répondu, mais n’a pas renvoyé d’informations système publiques Jellyfin valides.',
    errInvalidServerUrl:
        'Saisissez une URL de serveur Jellyfin valide commençant par http:// ou https://.',
    errMixedContent:
        'Cette page HTTPS ne peut pas se connecter à un serveur http:// en raison des règles de contenu mixte du navigateur. Utilisez l’extrait de console Web Jellyfin ci-dessous ou passez votre serveur en HTTPS.',
    errProfileLimitReached:
        'Vous pouvez enregistrer jusqu’à {max} profils TV. Supprimez d’abord un profil existant.',
    errPublicInfoHttpStatus:
        'Le serveur Jellyfin a renvoyé HTTP {status} pour System/Info/Public.',
    errQuickConnectDisabled:
        'Quick Connect est désactivé sur ce serveur Jellyfin.',
    errQuickConnectExpired:
        'Le code Quick Connect a expiré ou a été refusé. Réessayez.',
    errQuickConnectTimedOut:
        'Délai d’attente dépassé pour l’approbation Quick Connect. Réessayez.',
    errQuickConnectUnexpected:
        'Réponse Quick Connect inattendue du serveur Jellyfin.',
    errQuickConnectUnsupported:
        'Quick Connect est désactivé ou non pris en charge sur ce serveur Jellyfin.',
    errServerTimeout:
        'Délai d’attente dépassé lors de la connexion au serveur Jellyfin. Vérifiez l’URL et l’accès réseau.',
    errServerUnreachable:
        'Impossible de joindre le serveur Jellyfin. Vérifiez l’URL, l’accès réseau et la configuration HTTPS/CORS.',
    errSnippetCopyFailed:
        'Copie automatique impossible. Sélectionnez et copiez l’extrait manuellement.',
    errTokenUserUnknown:
        'Impossible d’identifier l’utilisateur Jellyfin pour le jeton fourni.',
    errUnexpectedAuthResponse:
        'Réponse d’authentification inattendue du serveur Jellyfin.',
    errUsernameRequired: 'Saisissez votre nom d’utilisateur Jellyfin.',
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
    liveRemoteOptInTitle: 'Activer la télécommande TV et l’aperçu instantané',
    liveRemoteSubtitle:
        'Prévisualisez vos modifications, contrôlez la lecture, changez de piste, affichez Nerd Stats ou réglez la minuterie.',
    moveReceiverFirstButton: 'Placer TinkerNorth en premier (par défaut)',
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
    remoteEmptyHint:
        'Lancez la diffusion avec le récepteur TinkerNorth sur un Chromecast, puis cliquez sur Actualiser les TV.',
    remoteFoundTvSingular: '1 Chromecast TV actif trouvé.',
    remoteFoundTvsPlural: '{count} Chromecast TV actifs trouvés.',
    remoteNextButton: 'Suivant',
    remoteNoActiveTvsFound: 'Aucun Chromecast TV actif trouvé pour le moment.',
    remoteNoTvsOption: 'Aucun Chromecast TV actif trouvé',
    remotePendingAudioTrack: 'Changement de piste audio sur Chromecast…',
    remotePendingFastForward: 'Avance rapide de 30s sur Chromecast…',
    remotePendingNextTrack: 'Passage à la piste suivante sur Chromecast…',
    remotePendingPlayPause: 'Basculement de la lecture sur Chromecast…',
    remotePendingPreview: 'Envoi de l’aperçu en direct vers Chromecast…',
    remotePendingPrevTrack: 'Passage à la piste précédente sur Chromecast…',
    remotePendingReloadPrefs:
        'Application des préférences enregistrées sur Chromecast…',
    remotePendingRevertPreview:
        'Annulation de l’aperçu et rechargement des préférences enregistrées sur Chromecast…',
    remotePendingRewind: 'Retour arrière de 30s sur Chromecast…',
    remotePendingScanTvs: 'Recherche de Chromecast TV actifs…',
    remotePendingSleepTimer:
        'Mise à jour de la minuterie de veille sur Chromecast…',
    remotePendingStop: 'Arrêt de la lecture sur Chromecast…',
    remotePendingSubSyncBack:
        'Ajustement de la synchro sous-titres (-0.5s) sur Chromecast…',
    remotePendingSubSyncFwd:
        'Ajustement de la synchro sous-titres (+0.5s) sur Chromecast…',
    remotePendingSubSyncReset:
        'Réinitialisation de la synchro sous-titres (0.0s) sur Chromecast…',
    remotePendingSubtitleTrack:
        'Changement de piste de sous-titres sur Chromecast…',
    remotePendingToggleStats:
        'Basculement de la superposition Nerd Stats sur Chromecast…',
    remotePlayPauseButton: 'Lecture / Pause',
    remotePreviewButton: 'Envoyer l’aperçu au TV',
    remotePreviousButton: 'Précédent',
    remoteQueryFailedNote:
        'Impossible d’interroger les sessions Chromecast actives pour le moment. Cliquez sur Actualiser les TV pour réessayer.',
    remoteReadOnlyNotice:
        'Statut en direct en lecture seule : la télécommande et l’aperçu en direct nécessitent de transmettre l’en-tête Authorization sur les connexions WebSocket /socket de Jellyfin (voir docs/DEPLOYMENT.md). Enregistrer sur Jellyfin fonctionne toujours normalement.',
    remoteReadOnlyTag: 'Lecture seule',
    remoteRefreshButton: 'Actualiser les TV',
    remoteRevertPreviewButton: 'Annuler l’aperçu',
    remoteSessionIdle: 'Inactif / Prêt',
    remoteSessionPaused: 'En pause : {title}',
    remoteSessionPlaying: 'Lecture : {title}',
    remoteSleepApplyButton: 'Appliquer la minuterie',
    remoteSleepTimerLabel: 'Minuterie de veille',
    remoteStopButton: 'Arrêter',
    remoteSubtitleOffOption: 'Désactivés',
    remoteSubtitleSyncLabel: 'Synchro sous-titres',
    remoteSubtitleSyncResetButton: 'Réinitialiser',
    remoteSubtitleTrackLabel: 'Piste de sous-titres',
    remoteSuccessAudioTrack: 'Piste audio changée sur {device}.',
    remoteSuccessFastForward: 'Avance rapide de 30s effectuée sur {device}.',
    remoteSuccessNextTrack: 'Passé à la piste suivante sur {device}.',
    remoteSuccessPlayPause: 'Lecture / Pause basculée sur {device}.',
    remoteSuccessPreview: 'Aperçu en direct envoyé vers {device}.',
    remoteSuccessPrevTrack: 'Passé à la piste précédente sur {device}.',
    remoteSuccessReloadPrefs:
        'Rechargement des préférences enregistrées déclenché sur {device}.',
    remoteSuccessRevertPreview:
        'Aperçu annulé et préférences enregistrées rechargées sur {device}.',
    remoteSuccessRewind: 'Retour arrière de 30s effectué sur {device}.',
    remoteSuccessSleepCancelled: 'Minuterie de veille annulée sur {device}.',
    remoteSuccessSleepEndOfItem:
        'Minuterie réglée sur fin de lecture sur {device}.',
    remoteSuccessSleepMinutes:
        'Minuterie de {minutes} minutes réglée sur {device}.',
    remoteSuccessStop: 'Lecture arrêtée sur {device}.',
    remoteSuccessSubSyncBack:
        'Synchro sous-titres décalée de -0.5s sur {device}.',
    remoteSuccessSubSyncFwd:
        'Synchro sous-titres décalée de +0.5s sur {device}.',
    remoteSuccessSubSyncReset:
        'Synchro sous-titres réinitialisée à 0.0s sur {device}.',
    remoteSuccessSubtitlesDisabled: 'Sous-titres désactivés sur {device}.',
    remoteSuccessSubtitleTrack: 'Piste de sous-titres changée sur {device}.',
    remoteSuccessToggleStats: 'Superposition Nerd Stats basculée sur {device}.',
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
    serverSetupInstalledDefault:
        'TinkerNorth ({appId}) est installé et défini comme récepteur par défaut.',
    serverSetupNoReceivers:
        'Aucun récepteur Cast n’est actuellement enregistré sur ce serveur.',
    serverSetupNotFirst:
        'TinkerNorth ({appId}) est enregistré, mais un autre récepteur est listé en premier.',
    serverSetupNotRegistered:
        'TinkerNorth ({appId}) n’est pas encore enregistré sur ce serveur.',
    serverSetupRegisteredList: 'Récepteurs Cast enregistrés : {apps}',
    serverUrlLabel: 'URL du serveur Jellyfin',
    statusCheckingReachability: 'Vérification de l’accessibilité Cast…',
    statusConnectedSummary: 'Connecté en tant que {user} sur {server}',
    statusConnecting: 'Connexion à Jellyfin et chargement des préférences…',
    statusDisconnected: 'Déconnecté de Jellyfin.',
    statusFormResetDefaults:
        'Formulaire réinitialisé aux valeurs recommandées. Cliquez sur Enregistrer sur Jellyfin pour appliquer.',
    statusLoadedPrefs: 'Préférences du récepteur Cast chargées pour {user}.',
    statusLoadedPrefsLiveRemote:
        'Préférences du récepteur Cast chargées pour {user} avec la télécommande TV en direct activée.',
    statusProfileAlreadyEditing: 'Vous modifiez déjà le profil TV « {name} ».',
    statusProfileCreated:
        'Profil TV « {name} » créé. Personnalisez les réglages ci-dessous puis cliquez sur Enregistrer sur Jellyfin.',
    statusProfileRemoved:
        'Profil TV « {name} » supprimé. Cliquez sur Enregistrer sur Jellyfin pour appliquer.',
    statusProfileReset:
        '« {name} » réinitialisé aux valeurs globales. Cliquez sur Enregistrer sur Jellyfin pour appliquer.',
    statusProfileSwitched: 'Basculé vers le profil TV existant « {name} ».',
    statusQuickConnectApprove:
        'Approuvez ce code dans votre application Jellyfin (Paramètres utilisateur -> Quick Connect)…',
    statusQuickConnectCancelled: 'Quick Connect annulé.',
    statusReachabilityOk:
        'Le serveur est joignable et semble prêt pour Chromecast.',
    statusReachabilityWarnings:
        'Vérification de l’accessibilité Cast terminée avec des avertissements ou problèmes.',
    statusReceiverRegistered:
        '{name} ({appId}) enregistré sur Jellyfin. Actualisez votre application Jellyfin et sélectionnez {name} dans Lecture -> Version Google Cast.',
    statusReceiverRemoved: '{name} ({appId}) retiré de Jellyfin.',
    statusRegisteringReceiver:
        'Enregistrement du récepteur TinkerNorth Cast sur Jellyfin…',
    statusRemovingReceiver:
        'Suppression du récepteur TinkerNorth Cast de Jellyfin…',
    statusSavedAndPushedLive:
        'Préférences enregistrées sur Jellyfin et appliquées en direct sur {device}.',
    statusSavedAndSignedOut:
        'Préférences enregistrées sur Jellyfin et session temporaire déconnectée.',
    statusSavedPrefs: 'Préférences enregistrées sur Jellyfin.',
    statusSavedPushFailed:
        'Préférences enregistrées sur Jellyfin (impossible d’envoyer le rechargement en direct au TV).',
    statusSavingPrefs: 'Enregistrement des préférences sur Jellyfin…',
    statusSnippetCopied:
        'Extrait de console Web Jellyfin copié dans le presse-papiers.',
    themeDark: 'Sombre',
    themeGroupLabel: 'Thème de couleur',
    themeLight: 'Clair',
    themeSystem: 'Système',
    usernameLabel: 'Nom d’utilisateur'
});
