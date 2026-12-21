import { readOwnProperty } from './guards';

export type SupportedLocale = 'de' | 'en' | 'es' | 'fr';

export type MessageKey =
    | 'ambientContinueWatching'
    | 'audiobookLabel'
    | 'bootCheckingTv'
    | 'bootContactingJellyfin'
    | 'bootStartingUp'
    | 'breadcrumbsTitle'
    | 'bufferingAudio'
    | 'bufferingVideo'
    | 'chapterNext'
    | 'chapterPrevious'
    | 'cinemaIntroUpNext'
    | 'continueWatchingShelf'
    | 'controllerDisconnected'
    | 'endsAt'
    | 'errAuthExpiredHeadline'
    | 'errAuthForbiddenHeadline'
    | 'errAuthStep1'
    | 'errAuthStep2'
    | 'errFatalGuidance'
    | 'errFatalHeadline'
    | 'errNetworkExhausted'
    | 'errNetworkHeadline'
    | 'errNoStreamBody'
    | 'errNotFoundBody'
    | 'errNotFoundHeadline'
    | 'errServerHeadline'
    | 'errStallHeadline'
    | 'liveBadge'
    | 'loadingAudio'
    | 'loadingAudiobook'
    | 'loadingChannel'
    | 'loadingDetails'
    | 'loadingEpisode'
    | 'loadingIntro'
    | 'loadingMovie'
    | 'loadingPhoto'
    | 'loadingVideo'
    | 'mutedBadge'
    | 'optimizingStream'
    | 'pausedBadge'
    | 'playbackRecovered'
    | 'readyToCast'
    | 'reconnectingJellyfin'
    | 'remainingTime'
    | 'repeatAll'
    | 'repeatNone'
    | 'repeatOne'
    | 'retryingIn'
    | 'returningToAmbient'
    | 'shuffleOn'
    | 'skipOutro'
    | 'skippedCommercial'
    | 'skippedIntro'
    | 'skippedPreview'
    | 'skippedRecap'
    | 'skippingNextIn'
    | 'sleepTimerCancelled'
    | 'sleepTimerEndOfItem'
    | 'sleepTimerMinutes'
    | 'sleepTimerTriggered'
    | 'speedLabel'
    | 'statusListening'
    | 'statusLoading'
    | 'statusPaused'
    | 'statusPlaying'
    | 'statusReadyToCast'
    | 'statusSyncPlay'
    | 'statusViewing'
    | 'subtitlesOff'
    | 'subtitleSyncLabel'
    | 'subtitleSyncReset'
    | 'syncPlayActive'
    | 'syncPlayJoined'
    | 'syncPlayLeft'
    | 'syncPlayLobbyTitle'
    | 'syncPlayPausedByGroup'
    | 'syncPlayResyncing'
    | 'syncPlaySeekedByGroup'
    | 'syncPlayWaiting'
    | 'trackOf'
    | 'transcodeReasonAudio'
    | 'transcodeReasonAudioCodec'
    | 'transcodeReasonBitrate'
    | 'transcodeReasonHdr'
    | 'transcodeReasonRemux'
    | 'transcodeReasonSubtitles'
    | 'transcodeReasonVideo'
    | 'upNextIn'
    | 'upNextQueueLabel'
    | 'volumeLabel';

type MessageCatalog = Readonly<Record<MessageKey, string>>;

const MESSAGES: Readonly<Record<SupportedLocale, MessageCatalog>> =
    Object.freeze({
        de: Object.freeze({
            ambientContinueWatching: 'Weiterschauen',
            audiobookLabel: 'Hörbuch',
            bootCheckingTv: 'TV-Funktionen werden geprüft…',
            bootContactingJellyfin: 'Verbindung zu Jellyfin…',
            bootStartingUp: 'Wird gestartet…',
            breadcrumbsTitle: 'Letzte Ereignisse',
            bufferingAudio: 'Audio wird gepuffert…',
            bufferingVideo: 'Wird gepuffert…',
            chapterNext: 'Nächstes Kapitel',
            chapterPrevious: 'Vorheriges Kapitel',
            cinemaIntroUpNext: 'Kino-Intro · Als Nächstes: {title}',
            continueWatchingShelf: 'Weiterschauen',
            controllerDisconnected:
                'Steuerung getrennt · Wiedergabe läuft weiter',
            endsAt: 'Endet um {time}',
            errAuthExpiredHeadline: 'Deine Jellyfin-Anmeldung ist abgelaufen',
            errAuthForbiddenHeadline:
                'Dieses Konto kann diesen Titel nicht abspielen',
            errAuthStep1:
                'Öffne die Jellyfin-App auf deinem Smartphone oder Computer',
            errAuthStep2: 'Trenne die Verbindung und tippe erneut auf Cast',
            errFatalGuidance:
                'Starte die Wiedergabe erneut über die Jellyfin-App. Senke bei Bedarf die Streaming-Bitrate in den Einstellungen.',
            errFatalHeadline: 'Bei der Wiedergabe ist ein Fehler aufgetreten',
            errNetworkExhausted:
                'Jellyfin ist weiterhin nicht erreichbar. Versuche es erneut, sobald dein Server wieder online ist.',
            errNetworkHeadline: 'Jellyfin ist momentan nicht erreichbar',
            errNoStreamBody:
                'Dein Jellyfin-Server konnte keinen kompatiblen Stream für diesen Fernseher erstellen.',
            errNotFoundBody:
                'Der Titel wurde möglicherweise verschoben, umbenannt oder aus deiner Bibliothek entfernt.',
            errNotFoundHeadline: 'Dieser Titel ist derzeit nicht verfügbar',
            errServerHeadline:
                'Auf deinem Jellyfin-Server ist ein Fehler aufgetreten',
            errStallHeadline:
                'Die Wiedergabe stockte und konnte nicht fortgesetzt werden',
            liveBadge: 'LIVE',
            loadingAudio: 'Titel wird geladen…',
            loadingAudiobook: 'Hörbuch wird geladen…',
            loadingChannel: 'Sender wird eingestellt…',
            loadingDetails: 'Details werden geladen…',
            loadingEpisode: 'Folge wird geladen…',
            loadingIntro: 'Kino-Intro wird gestartet…',
            loadingMovie: 'Film wird geladen…',
            loadingPhoto: 'Foto wird geladen…',
            loadingVideo: 'Video wird geladen…',
            mutedBadge: 'Stumm',
            optimizingStream: 'Stream wird für diesen TV optimiert…',
            pausedBadge: 'Pausiert',
            playbackRecovered: 'Wiedergabe für diesen TV optimiert',
            readyToCast: 'Bereit zum Streamen',
            reconnectingJellyfin:
                'Verbindung zu Jellyfin wird wiederhergestellt…',
            remainingTime: 'Noch {time}',
            repeatAll: 'Alle wiederholen',
            repeatNone: 'Wiederholen aus',
            repeatOne: 'Titel wiederholen',
            retryingIn:
                'Automatischer Neuversuch in {seconds}s… (Versuch {attempt} von {max})',
            returningToAmbient: 'Zurück zum Ruhebildschirm in {seconds}s',
            shuffleOn: 'Wiedergabeliste gemischt',
            skipOutro: 'Abspann wird übersprungen',
            skippedCommercial: 'Werbung übersprungen',
            skippedIntro: 'Intro übersprungen',
            skippedPreview: 'Vorschau übersprungen',
            skippedRecap: 'Rückblick übersprungen',
            skippingNextIn: 'Weiter zum nächsten Titel in {seconds}s…',
            sleepTimerCancelled: 'Sleep-Timer aus',
            sleepTimerEndOfItem: 'Stopp nach aktuellem Titel',
            sleepTimerMinutes: 'Sleep in {minutes} Min.',
            sleepTimerTriggered: 'Sleep-Timer abgelaufen',
            speedLabel: 'Geschwindigkeit · {rate}x',
            statusListening: 'Hört: {title}',
            statusLoading: 'Lädt: {title}',
            statusPaused: 'Pausiert: {title}',
            statusPlaying: 'Wiedergabe: {title}',
            statusReadyToCast: 'Bereit zum Streamen • TinkerNorth',
            statusSyncPlay: 'SyncPlay • {group}',
            statusViewing: 'Anzeige: {title}',
            subtitlesOff: 'Untertitel aus',
            subtitleSyncLabel: 'Untertitel-Sync: {offset}',
            subtitleSyncReset: 'Untertitel-Sync: 0.0s',
            syncPlayActive: 'SyncPlay aktiv',
            syncPlayJoined: 'SyncPlay beigetreten · {name}',
            syncPlayLeft: 'SyncPlay verlassen',
            syncPlayLobbyTitle: 'Watch Party',
            syncPlayPausedByGroup: 'Von der Watch Party pausiert',
            syncPlayResyncing: 'Wird mit Watch Party synchronisiert…',
            syncPlaySeekedByGroup: 'Von der Watch Party gespult',
            syncPlayWaiting: 'Warten auf Watch Party…',
            trackOf: 'Titel {current} von {total}',
            transcodeReasonAudio: 'Audio wird konvertiert',
            transcodeReasonAudioCodec: 'Konvertiert {from} → {to}',
            transcodeReasonBitrate: 'Bitrate wird reduziert',
            transcodeReasonHdr: 'HDR → SDR Tone-Mapping',
            transcodeReasonRemux: 'Container wird umgepackt',
            transcodeReasonSubtitles: 'Untertitel werden eingebrannt',
            transcodeReasonVideo: 'Video wird konvertiert',
            upNextIn: 'Als Nächstes in {seconds}s',
            upNextQueueLabel: 'Als Nächstes',
            volumeLabel: 'Lautstärke {percent}%'
        }),
        en: Object.freeze({
            ambientContinueWatching: 'Continue Watching',
            audiobookLabel: 'Audiobook',
            bootCheckingTv: 'Checking TV capabilities…',
            bootContactingJellyfin: 'Contacting Jellyfin…',
            bootStartingUp: 'Starting up…',
            breadcrumbsTitle: 'Recent events',
            bufferingAudio: 'Buffering audio…',
            bufferingVideo: 'Buffering…',
            chapterNext: 'Next chapter',
            chapterPrevious: 'Previous chapter',
            cinemaIntroUpNext: 'Cinema Intro · Up next: {title}',
            continueWatchingShelf: 'Continue Watching',
            controllerDisconnected:
                'Controller disconnected · Playback continues',
            endsAt: 'Ends at {time}',
            errAuthExpiredHeadline: 'Your Jellyfin sign-in expired',
            errAuthForbiddenHeadline: "This account can't play this title",
            errAuthStep1: 'Open your Jellyfin app on your phone or computer',
            errAuthStep2: 'Disconnect and tap Cast again to sign back in',
            errFatalGuidance:
                'Try casting again from your Jellyfin app. If this keeps happening, lower the streaming bitrate in Receiver Settings.',
            errFatalHeadline: 'Something went wrong during playback',
            errNetworkExhausted:
                'Still unable to reach Jellyfin. Try casting again once your server is back online.',
            errNetworkHeadline: 'Having trouble reaching Jellyfin',
            errNoStreamBody:
                "Your Jellyfin server couldn't prepare a compatible stream for this TV.",
            errNotFoundBody:
                'It may have been moved, renamed, or removed from your Jellyfin library.',
            errNotFoundHeadline: "This title isn't available right now",
            errServerHeadline: 'Your Jellyfin server ran into an error',
            errStallHeadline: "Playback stalled and couldn't recover",
            liveBadge: 'LIVE',
            loadingAudio: 'Loading track…',
            loadingAudiobook: 'Loading audiobook…',
            loadingChannel: 'Tuning channel…',
            loadingDetails: 'Loading details…',
            loadingEpisode: 'Loading episode…',
            loadingIntro: 'Starting cinema intro…',
            loadingMovie: 'Loading movie…',
            loadingPhoto: 'Loading photo…',
            loadingVideo: 'Loading video…',
            mutedBadge: 'Muted',
            optimizingStream: 'Optimizing stream for this TV…',
            pausedBadge: 'Paused',
            playbackRecovered: 'Playback optimized for this TV',
            readyToCast: 'Ready to cast',
            reconnectingJellyfin: 'Reconnecting to Jellyfin…',
            remainingTime: '{time} remaining',
            repeatAll: 'Repeat All',
            repeatNone: 'Repeat Off',
            repeatOne: 'Repeat One',
            retryingIn:
                'Retrying automatically in {seconds}s… (Attempt {attempt} of {max})',
            returningToAmbient: 'Returning to ambient screen in {seconds}s',
            shuffleOn: 'Queue Shuffled',
            skipOutro: 'Skipping credits',
            skippedCommercial: 'Skipped Ad',
            skippedIntro: 'Skipped Intro',
            skippedPreview: 'Skipped Preview',
            skippedRecap: 'Skipped Recap',
            skippingNextIn: 'Skipping to next item in {seconds}s…',
            sleepTimerCancelled: 'Sleep timer off',
            sleepTimerEndOfItem: 'Sleep after current',
            sleepTimerMinutes: 'Sleep in {minutes}m',
            sleepTimerTriggered: 'Sleep timer finished',
            speedLabel: 'Playback Speed · {rate}x',
            statusListening: 'Listening: {title}',
            statusLoading: 'Loading: {title}',
            statusPaused: 'Paused: {title}',
            statusPlaying: 'Playing: {title}',
            statusReadyToCast: 'Ready to cast • TinkerNorth',
            statusSyncPlay: 'SyncPlay • {group}',
            statusViewing: 'Viewing: {title}',
            subtitlesOff: 'Subtitles Off',
            subtitleSyncLabel: 'Subtitle sync: {offset}',
            subtitleSyncReset: 'Subtitle sync: 0.0s',
            syncPlayActive: 'SyncPlay Active',
            syncPlayJoined: 'Joined SyncPlay · {name}',
            syncPlayLeft: 'Left SyncPlay',
            syncPlayLobbyTitle: 'Watch Party',
            syncPlayPausedByGroup: 'Paused by watch party',
            syncPlayResyncing: 'Syncing with watch party…',
            syncPlaySeekedByGroup: 'Seeked by watch party',
            syncPlayWaiting: 'Waiting for watch party…',
            trackOf: 'Track {current} of {total}',
            transcodeReasonAudio: 'Converting audio',
            transcodeReasonAudioCodec: 'Converting {from} → {to}',
            transcodeReasonBitrate: 'Lowering bitrate',
            transcodeReasonHdr: 'Tone-mapping HDR → SDR',
            transcodeReasonRemux: 'Remuxing container',
            transcodeReasonSubtitles: 'Burning in subtitles',
            transcodeReasonVideo: 'Converting video',
            upNextIn: 'Up Next in {seconds}s',
            upNextQueueLabel: 'Up Next',
            volumeLabel: 'Volume {percent}%'
        }),
        es: Object.freeze({
            ambientContinueWatching: 'Seguir viendo',
            audiobookLabel: 'Audiolibro',
            bootCheckingTv: 'Comprobando capacidades del TV…',
            bootContactingJellyfin: 'Conectando con Jellyfin…',
            bootStartingUp: 'Iniciando…',
            breadcrumbsTitle: 'Eventos recientes',
            bufferingAudio: 'Cargando audio…',
            bufferingVideo: 'Cargando…',
            chapterNext: 'Siguiente capítulo',
            chapterPrevious: 'Capítulo anterior',
            cinemaIntroUpNext: 'Intro de cine · A continuación: {title}',
            continueWatchingShelf: 'Seguir viendo',
            controllerDisconnected:
                'Control desconectado · La reproducción continúa',
            endsAt: 'Termina a las {time}',
            errAuthExpiredHeadline: 'Tu sesión de Jellyfin ha caducado',
            errAuthForbiddenHeadline:
                'Esta cuenta no puede reproducir este título',
            errAuthStep1:
                'Abre la app de Jellyfin en tu teléfono o computadora',
            errAuthStep2:
                'Desconéctate y vuelve a tocar Transmitir para iniciar sesión',
            errFatalGuidance:
                'Intenta transmitir de nuevo desde Jellyfin. Si continúa ocurriendo, reduce la tasa de bits en los ajustes.',
            errFatalHeadline: 'Algo salió mal durante la reproducción',
            errNetworkExhausted:
                'Sigue sin poder conectarse a Jellyfin. Intenta transmitir cuando tu servidor vuelva a estar en línea.',
            errNetworkHeadline: 'Problemas para conectar con Jellyfin',
            errNoStreamBody:
                'Tu servidor Jellyfin no pudo preparar una transmisión compatible para este TV.',
            errNotFoundBody:
                'Es posible que se haya movido, renombrado o eliminado de tu biblioteca de Jellyfin.',
            errNotFoundHeadline: 'Este título no está disponible ahora mismo',
            errServerHeadline: 'Tu servidor Jellyfin encontró un error',
            errStallHeadline: 'La reproducción se detuvo y no pudo recuperarse',
            liveBadge: 'EN VIVO',
            loadingAudio: 'Cargando pista…',
            loadingAudiobook: 'Cargando audiolibro…',
            loadingChannel: 'Sintonizando canal…',
            loadingDetails: 'Cargando detalles…',
            loadingEpisode: 'Cargando episodio…',
            loadingIntro: 'Iniciando intro de cine…',
            loadingMovie: 'Cargando película…',
            loadingPhoto: 'Cargando foto…',
            loadingVideo: 'Cargando video…',
            mutedBadge: 'Silenciado',
            optimizingStream: 'Optimizando transmisión para este TV…',
            pausedBadge: 'En pausa',
            playbackRecovered: 'Reproducción optimizada para este TV',
            readyToCast: 'Listo para transmitir',
            reconnectingJellyfin: 'Reconectando con Jellyfin…',
            remainingTime: '{time} restantes',
            repeatAll: 'Repetir todo',
            repeatNone: 'Repetición desactivada',
            repeatOne: 'Repetir uno',
            retryingIn:
                'Reintentando automáticamente en {seconds}s… (Intento {attempt} de {max})',
            returningToAmbient:
                'Volviendo a la pantalla ambiente en {seconds}s',
            shuffleOn: 'Cola mezclada',
            skipOutro: 'Saltando créditos',
            skippedCommercial: 'Anuncio omitido',
            skippedIntro: 'Intro omitida',
            skippedPreview: 'Avance omitido',
            skippedRecap: 'Resumen omitido',
            skippingNextIn: 'Pasando al siguiente elemento en {seconds}s…',
            sleepTimerCancelled: 'Temporizador desactivado',
            sleepTimerEndOfItem: 'Detener al terminar',
            sleepTimerMinutes: 'Apagar en {minutes} min',
            sleepTimerTriggered: 'Temporizador finalizado',
            speedLabel: 'Velocidad · {rate}x',
            statusListening: 'Escuchando: {title}',
            statusLoading: 'Cargando: {title}',
            statusPaused: 'En pausa: {title}',
            statusPlaying: 'Reproduciendo: {title}',
            statusReadyToCast: 'Listo para transmitir • TinkerNorth',
            statusSyncPlay: 'SyncPlay • {group}',
            statusViewing: 'Viendo: {title}',
            subtitlesOff: 'Subtítulos desactivados',
            subtitleSyncLabel: 'Sincronía de subtítulos: {offset}',
            subtitleSyncReset: 'Sincronía de subtítulos: 0.0s',
            syncPlayActive: 'SyncPlay activo',
            syncPlayJoined: 'Unido a SyncPlay · {name}',
            syncPlayLeft: 'Saliste de SyncPlay',
            syncPlayLobbyTitle: 'Watch Party',
            syncPlayPausedByGroup: 'Pausado por el grupo',
            syncPlayResyncing: 'Sincronizando con el grupo…',
            syncPlaySeekedByGroup: 'Posición cambiada por el grupo',
            syncPlayWaiting: 'Esperando al grupo…',
            trackOf: 'Pista {current} de {total}',
            transcodeReasonAudio: 'Convirtiendo audio',
            transcodeReasonAudioCodec: 'Convirtiendo {from} → {to}',
            transcodeReasonBitrate: 'Reduciendo tasa de bits',
            transcodeReasonHdr: 'Mapeo de tonos HDR → SDR',
            transcodeReasonRemux: 'Remuxando contenedor',
            transcodeReasonSubtitles: 'Incrustando subtítulos',
            transcodeReasonVideo: 'Convirtiendo video',
            upNextIn: 'A continuación en {seconds}s',
            upNextQueueLabel: 'A continuación',
            volumeLabel: 'Volumen {percent}%'
        }),
        fr: Object.freeze({
            ambientContinueWatching: 'Reprendre la lecture',
            audiobookLabel: 'Livre audio',
            bootCheckingTv: 'Vérification des capacités du TV…',
            bootContactingJellyfin: 'Connexion à Jellyfin…',
            bootStartingUp: 'Démarrage…',
            breadcrumbsTitle: 'Événements récents',
            bufferingAudio: 'Mise en mémoire tampon audio…',
            bufferingVideo: 'Mise en mémoire tampon…',
            chapterNext: 'Chapitre suivant',
            chapterPrevious: 'Chapitre précédent',
            cinemaIntroUpNext: 'Intro cinéma · À suivre : {title}',
            continueWatchingShelf: 'Reprendre la lecture',
            controllerDisconnected:
                'Télécommande déconnectée · Lecture en cours',
            endsAt: 'Se termine à {time}',
            errAuthExpiredHeadline: 'Votre session Jellyfin a expiré',
            errAuthForbiddenHeadline: 'Ce compte ne peut pas lire ce titre',
            errAuthStep1:
                'Ouvrez votre application Jellyfin sur téléphone ou ordinateur',
            errAuthStep2: 'Déconnectez-vous puis appuyez à nouveau sur Caster',
            errFatalGuidance:
                'Relancez la diffusion depuis Jellyfin. Si le problème persiste, réduisez le débit dans les réglages.',
            errFatalHeadline: 'Un problème est survenu pendant la lecture',
            errNetworkExhausted:
                'Impossible de joindre Jellyfin. Réessayez dès que votre serveur sera de nouveau en ligne.',
            errNetworkHeadline: 'Difficulté à joindre Jellyfin',
            errNoStreamBody:
                'Votre serveur Jellyfin n’a pas pu préparer un flux compatible pour ce TV.',
            errNotFoundBody:
                'Il a peut-être été déplacé, renommé ou supprimé de votre bibliothèque Jellyfin.',
            errNotFoundHeadline: 'Ce titre n’est pas disponible pour le moment',
            errServerHeadline: 'Votre serveur Jellyfin a rencontré une erreur',
            errStallHeadline: 'La lecture s’est figée et n’a pas pu reprendre',
            liveBadge: 'DIRECT',
            loadingAudio: 'Chargement du titre…',
            loadingAudiobook: 'Chargement du livre audio…',
            loadingChannel: 'Syntonisation de la chaîne…',
            loadingDetails: 'Chargement des détails…',
            loadingEpisode: 'Chargement de l’épisode…',
            loadingIntro: 'Démarrage de l’intro cinéma…',
            loadingMovie: 'Chargement du film…',
            loadingPhoto: 'Chargement de la photo…',
            loadingVideo: 'Chargement de la vidéo…',
            mutedBadge: 'Muet',
            optimizingStream: 'Optimisation du flux pour ce TV…',
            pausedBadge: 'En pause',
            playbackRecovered: 'Lecture optimisée pour ce TV',
            readyToCast: 'Prêt à diffuser',
            reconnectingJellyfin: 'Reconnexion à Jellyfin…',
            remainingTime: '{time} restantes',
            repeatAll: 'Tout répéter',
            repeatNone: 'Répétition désactivée',
            repeatOne: 'Répéter un titre',
            retryingIn:
                'Nouvelle tentative dans {seconds}s… (Essai {attempt} sur {max})',
            returningToAmbient: 'Retour à l’écran ambiant dans {seconds}s',
            shuffleOn: 'File mélangée',
            skipOutro: 'Générique de fin ignoré',
            skippedCommercial: 'Publicité ignorée',
            skippedIntro: 'Intro ignorée',
            skippedPreview: 'Aperçu ignoré',
            skippedRecap: 'Résumé ignoré',
            skippingNextIn: 'Passage au titre suivant dans {seconds}s…',
            sleepTimerCancelled: 'Minuterie désactivée',
            sleepTimerEndOfItem: 'Arrêt en fin de lecture',
            sleepTimerMinutes: 'Veille dans {minutes} min',
            sleepTimerTriggered: 'Minuterie terminée',
            speedLabel: 'Vitesse · {rate}x',
            statusListening: 'Écoute : {title}',
            statusLoading: 'Chargement : {title}',
            statusPaused: 'En pause : {title}',
            statusPlaying: 'Lecture : {title}',
            statusReadyToCast: 'Prêt à diffuser • TinkerNorth',
            statusSyncPlay: 'SyncPlay • {group}',
            statusViewing: 'Affichage : {title}',
            subtitlesOff: 'Sous-titres désactivés',
            subtitleSyncLabel: 'Synchro sous-titres : {offset}',
            subtitleSyncReset: 'Synchro sous-titres : 0.0s',
            syncPlayActive: 'SyncPlay actif',
            syncPlayJoined: 'SyncPlay rejoint · {name}',
            syncPlayLeft: 'SyncPlay quitté',
            syncPlayLobbyTitle: 'Watch Party',
            syncPlayPausedByGroup: 'Mis en pause par le groupe',
            syncPlayResyncing: 'Synchronisation avec le groupe…',
            syncPlaySeekedByGroup: 'Position modifiée par le groupe',
            syncPlayWaiting: 'En attente du groupe…',
            trackOf: 'Piste {current} sur {total}',
            transcodeReasonAudio: 'Conversion audio',
            transcodeReasonAudioCodec: 'Conversion {from} → {to}',
            transcodeReasonBitrate: 'Réduction du débit',
            transcodeReasonHdr: 'Conversion HDR → SDR',
            transcodeReasonRemux: 'Remuxage du conteneur',
            transcodeReasonSubtitles: 'Incrustation des sous-titres',
            transcodeReasonVideo: 'Conversion vidéo',
            upNextIn: 'À suivre dans {seconds}s',
            upNextQueueLabel: 'À suivre',
            volumeLabel: 'Volume {percent} %'
        })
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
