import type { SettingsMessageCatalog } from './en';

export const SETTINGS_ES_MESSAGES: SettingsMessageCatalog = Object.freeze({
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
    diagCorsReachable:
        'Servidor accesible desde este navegador con CORS habilitado ({label}).',
    diagHttpsEnabled:
        'Transporte HTTPS activado (verifica que tu certificado sea de confianza pública y no autofirmado).',
    diagInvalidServerUrl:
        'Introduce una URL de servidor Jellyfin válida con http:// o https://.',
    diagLocalHostname:
        'Los nombres de host locales pueden fallar en Chromecast porque Google Cast usa Google DNS (8.8.8.8) fijo. Usa una IP local o un dominio público.',
    diagLoopbackAddress:
        'Chromecast no puede acceder a localhost ni a direcciones loopback. Usa la IP local o el dominio de tu servidor.',
    diagMixedContentBlocked:
        'Esta página HTTPS no puede conectar con un servidor http:// (bloqueo de contenido mixto del navegador). Usa el fragmento de consola web de Jellyfin abajo o cambia a HTTPS.',
    diagPlainHttp:
        'HTTP simple no está cifrado en tu red local; se recomienda HTTPS de confianza para compatibilidad completa con Chromecast.',
    diagPrefClientSubsDisabled:
        'Los subtítulos canvas en el cliente están desactivados; las pistas ASS/SSA y PGS usarán incrustación del servidor.',
    diagPrefFastBufferUncapped:
        'El búfer de inicio rápido sin límite de tasa de bits puede detenerse en transmisiones 4K de alta tasa por Wi-Fi.',
    diagPrefHdrDisabledDv:
        'La reproducción HDR está desactivada, por lo que Dolby Vision ya está desactivado.',
    diagPrefStereoOverridesSurround:
        'Forzar mezcla a estéreo anula el paso directo de sonido envolvente: el audio se limitará a estéreo 2.0.',
    diagPrivateIp:
        'IP privada de red local detectada. La transmisión funciona en tu red local sin exposición a internet.',
    disconnectButton: 'Desconectar',
    errAccessTokenRequired:
        'Introduce tu token de acceso de usuario de Jellyfin.',
    errAuthFailed:
        'Error de autenticación. Comprueba tus credenciales del servidor e inténtalo de nuevo.',
    errHttpStatus: 'El servidor Jellyfin devolvió HTTP {status}.',
    errInvalidAccentHex:
        'Introduce un color de acento hexadecimal válido de 6 dígitos (por ejemplo, #88C0D0) o déjalo vacío para el predeterminado del tema.',
    errInvalidBitrate:
        'Introduce un límite de tasa de bits positivo entre 0.5 y 500 Mbps (por ejemplo, 25).',
    errInvalidProfileName:
        'Introduce un nombre de TV o dispositivo Cast válido (por ejemplo, TV del salón).',
    errInvalidPublicInfo:
        'El servidor respondió, pero no devolvió información pública válida de Jellyfin.',
    errInvalidServerUrl:
        'Introduce una URL de servidor Jellyfin válida que comience por http:// o https://.',
    errMixedContent:
        'Esta página HTTPS no puede conectarse a un servidor http:// debido a las reglas de contenido mixto del navegador. Usa el fragmento de consola web de Jellyfin abajo o cambia tu servidor a HTTPS.',
    errProfileLimitReached:
        'Puedes guardar hasta {max} perfiles de TV. Elimina primero un perfil existente.',
    errPublicInfoHttpStatus:
        'El servidor Jellyfin devolvió HTTP {status} para System/Info/Public.',
    errQuickConnectDisabled:
        'Quick Connect está desactivado en este servidor Jellyfin.',
    errQuickConnectExpired:
        'El código Quick Connect caducó o fue rechazado. Inténtalo de nuevo.',
    errQuickConnectTimedOut:
        'Se agotó el tiempo de espera de aprobación de Quick Connect. Inténtalo de nuevo.',
    errQuickConnectUnexpected:
        'Respuesta inesperada de Quick Connect del servidor Jellyfin.',
    errQuickConnectUnsupported:
        'Quick Connect está desactivado o no es compatible con este servidor Jellyfin.',
    errServerTimeout:
        'Se agotó el tiempo de espera al contactar con el servidor Jellyfin. Comprueba la URL y el acceso a la red.',
    errServerUnreachable:
        'No se pudo acceder al servidor Jellyfin. Verifica la URL, el acceso a la red y la configuración HTTPS/CORS.',
    errSnippetCopyFailed:
        'No se pudo copiar automáticamente. Selecciona y copia el fragmento manualmente.',
    errTokenUserUnknown:
        'No se pudo identificar al usuario de Jellyfin para el token proporcionado.',
    errUnexpectedAuthResponse:
        'Respuesta de autenticación inesperada del servidor Jellyfin.',
    errUsernameRequired: 'Introduce tu nombre de usuario de Jellyfin.',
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
    moveReceiverFirstButton:
        'Mover TinkerNorth al primer lugar (predeterminado)',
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
    remoteEmptyHint:
        'Inicia la transmisión con el receptor TinkerNorth en un Chromecast y pulsa Actualizar TVs.',
    remoteFoundTvSingular: 'Se encontró 1 Chromecast TV activo.',
    remoteFoundTvsPlural: 'Se encontraron {count} Chromecast TV activos.',
    remoteNextButton: 'Siguiente',
    remoteNoActiveTvsFound:
        'No se encontraron Chromecast TV activos ahora mismo.',
    remoteNoTvsOption: 'No se encontraron Chromecast TV activos',
    remotePendingAudioTrack: 'Cambiando pista de audio en Chromecast…',
    remotePendingFastForward: 'Avanzando 30s en Chromecast…',
    remotePendingNextTrack: 'Saltando a la siguiente pista en Chromecast…',
    remotePendingPlayPause: 'Alternando reproducción en Chromecast…',
    remotePendingPreview: 'Enviando vista previa en vivo a Chromecast…',
    remotePendingPrevTrack: 'Saltando a la pista anterior en Chromecast…',
    remotePendingReloadPrefs: 'Aplicando preferencias guardadas en Chromecast…',
    remotePendingRevertPreview:
        'Revirtiendo vista previa y recargando preferencias guardadas en Chromecast…',
    remotePendingRewind: 'Rebobinando 30s en Chromecast…',
    remotePendingScanTvs: 'Buscando Chromecast TV activos…',
    remotePendingSleepTimer: 'Actualizando temporizador en Chromecast…',
    remotePendingStop: 'Deteniendo reproducción en Chromecast…',
    remotePendingSubSyncBack:
        'Ajustando sincronía de subtítulos (-0.5s) en Chromecast…',
    remotePendingSubSyncFwd:
        'Ajustando sincronía de subtítulos (+0.5s) en Chromecast…',
    remotePendingSubSyncReset:
        'Restableciendo sincronía de subtítulos (0.0s) en Chromecast…',
    remotePendingSubtitleTrack: 'Cambiando pista de subtítulos en Chromecast…',
    remotePendingToggleStats: 'Alternando capa Nerd Stats en Chromecast…',
    remotePlayPauseButton: 'Reproducir / Pausa',
    remotePreviewButton: 'Enviar vista previa al TV',
    remotePreviousButton: 'Anterior',
    remoteQueryFailedNote:
        'No se pudieron consultar las sesiones Chromecast activas ahora mismo. Pulsa Actualizar TVs para reintentar.',
    remoteReadOnlyNotice:
        'Estado en vivo de solo lectura: el control remoto y la vista previa en vivo requieren reenviar la cabecera Authorization en las conexiones WebSocket /socket de Jellyfin (ver docs/DEPLOYMENT.md). Guardar en Jellyfin sigue funcionando con normalidad.',
    remoteReadOnlyTag: 'Solo lectura',
    remoteRefreshButton: 'Actualizar TVs',
    remoteRevertPreviewButton: 'Revertir vista previa',
    remoteSessionIdle: 'Inactivo / Listo',
    remoteSessionPaused: 'En pausa: {title}',
    remoteSessionPlaying: 'Reproduciendo: {title}',
    remoteSleepApplyButton: 'Aplicar temporizador',
    remoteSleepTimerLabel: 'Temporizador',
    remoteStopButton: 'Detener',
    remoteSubtitleOffOption: 'Desactivados',
    remoteSubtitleSyncLabel: 'Sincronía de subtítulos',
    remoteSubtitleSyncResetButton: 'Restablecer',
    remoteSubtitleTrackLabel: 'Pista de subtítulos',
    remoteSuccessAudioTrack: 'Pista de audio cambiada en {device}.',
    remoteSuccessFastForward: 'Avanzado 30s en {device}.',
    remoteSuccessNextTrack: 'Saltado a la siguiente pista en {device}.',
    remoteSuccessPlayPause: 'Reproducción / Pausa alternada en {device}.',
    remoteSuccessPreview: 'Vista previa en vivo enviada a {device}.',
    remoteSuccessPrevTrack: 'Saltado a la pista anterior en {device}.',
    remoteSuccessReloadPrefs:
        'Recarga de preferencias guardadas activada en {device}.',
    remoteSuccessRevertPreview:
        'Vista previa revertida y preferencias guardadas recargadas en {device}.',
    remoteSuccessRewind: 'Rebobinado 30s en {device}.',
    remoteSuccessSleepCancelled: 'Temporizador cancelado en {device}.',
    remoteSuccessSleepEndOfItem:
        'Temporizador configurado al final del elemento en {device}.',
    remoteSuccessSleepMinutes:
        'Temporizador de {minutes} minutos configurado en {device}.',
    remoteSuccessStop: 'Reproducción detenida en {device}.',
    remoteSuccessSubSyncBack:
        'Sincronía de subtítulos desplazada -0.5s en {device}.',
    remoteSuccessSubSyncFwd:
        'Sincronía de subtítulos desplazada +0.5s en {device}.',
    remoteSuccessSubSyncReset:
        'Sincronía de subtítulos restablecida a 0.0s en {device}.',
    remoteSuccessSubtitlesDisabled: 'Subtítulos desactivados en {device}.',
    remoteSuccessSubtitleTrack: 'Pista de subtítulos cambiada en {device}.',
    remoteSuccessToggleStats: 'Capa Nerd Stats alternada en {device}.',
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
    serverSetupInstalledDefault:
        'TinkerNorth ({appId}) está instalado y configurado como receptor predeterminado.',
    serverSetupNoReceivers:
        'Actualmente no hay receptores Cast registrados en este servidor.',
    serverSetupNotFirst:
        'TinkerNorth ({appId}) está registrado, pero otro receptor aparece primero.',
    serverSetupNotRegistered:
        'TinkerNorth ({appId}) aún no está registrado en este servidor.',
    serverSetupRegisteredList: 'Receptores Cast registrados: {apps}',
    serverUrlLabel: 'URL del servidor Jellyfin',
    statusCheckingReachability: 'Comprobando alcance de Cast…',
    statusConnectedSummary: 'Conectado como {user} en {server}',
    statusConnecting: 'Conectando con Jellyfin y cargando preferencias…',
    statusDisconnected: 'Desconectado de Jellyfin.',
    statusFormResetDefaults:
        'Formulario restablecido a los valores recomendados. Pulsa Guardar en Jellyfin para aplicar.',
    statusLoadedPrefs: 'Preferencias del receptor Cast cargadas para {user}.',
    statusLoadedPrefsLiveRemote:
        'Preferencias del receptor Cast cargadas para {user} con control remoto de TV en vivo activado.',
    statusProfileAlreadyEditing: 'Ya estás editando el perfil de TV «{name}».',
    statusProfileCreated:
        'Perfil de TV «{name}» creado. Personaliza los ajustes abajo y pulsa Guardar en Jellyfin.',
    statusProfileRemoved:
        'Perfil de TV «{name}» eliminado. Pulsa Guardar en Jellyfin para aplicar.',
    statusProfileReset:
        '«{name}» restablecido a los valores globales. Pulsa Guardar en Jellyfin para aplicar.',
    statusProfileSwitched: 'Cambiado al perfil de TV existente «{name}».',
    statusQuickConnectApprove:
        'Aprueba este código en tu app de Jellyfin (Ajustes de usuario -> Quick Connect)…',
    statusQuickConnectCancelled: 'Quick Connect cancelado.',
    statusReachabilityOk:
        'El servidor es accesible y parece listo para Chromecast.',
    statusReachabilityWarnings:
        'Comprobación de acceso de Cast completada con advertencias o problemas.',
    statusReceiverRegistered:
        '{name} ({appId}) registrado en Jellyfin. Actualiza tu app de Jellyfin y selecciona {name} en Reproducción -> Versión de Google Cast.',
    statusReceiverRemoved: '{name} ({appId}) eliminado de Jellyfin.',
    statusRegisteringReceiver:
        'Registrando receptor TinkerNorth Cast en Jellyfin…',
    statusRemovingReceiver: 'Eliminando receptor TinkerNorth Cast de Jellyfin…',
    statusSavedAndPushedLive:
        'Preferencias guardadas en Jellyfin y enviadas en vivo a {device}.',
    statusSavedAndSignedOut:
        'Preferencias guardadas en Jellyfin y sesión temporal cerrada.',
    statusSavedPrefs: 'Preferencias guardadas en Jellyfin.',
    statusSavedPushFailed:
        'Preferencias guardadas en Jellyfin (no se pudo enviar la recarga en vivo al TV).',
    statusSavingPrefs: 'Guardando preferencias en Jellyfin…',
    statusSnippetCopied:
        'Fragmento de consola web de Jellyfin copiado al portapapeles.',
    themeDark: 'Oscuro',
    themeGroupLabel: 'Tema de color',
    themeLight: 'Claro',
    themeSystem: 'Sistema',
    usernameLabel: 'Usuario'
});
