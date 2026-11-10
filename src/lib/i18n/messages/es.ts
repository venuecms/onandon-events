// Spanish (VEN-1096). See sv.ts for what `satisfies LocaleCatalog` enforces.
//
// Neutral (non-regional) Spanish: "tú" rather than "vos" or "usted", to match
// the English copy's informal register, and no vocabulary that only reads in
// Spain or only in Latin America. `localeFromAcceptLanguage` matches on the
// language subtag, so `es-419` and `es-ES` both land here.
//
// "Venue" is rendered "organizador": as in the other catalogs, what the app
// calls a venue is the account that publishes the events.
//
// Every count-varying entry carries a `many` form as well as `one`/`other`:
// CLDR gives Spanish a `many` category, selected for exact millions. It reads
// the same as `other` here because these counts render as plain integers
// ("2000000 eventos") rather than in compact notation, where Spanish would want
// "2 millones de eventos" — a different string, not a different plural form. It
// is spelled out rather than left to fall back to `other` so that the day a
// count is formatted compactly, the form to change is already here.
import type { LocaleCatalog } from './catalog'

export const es = {
  'common.tryAgain': 'Inténtalo de nuevo',
  'common.retry': 'Reintentar',
  'common.refreshToTryAgain': 'Actualiza para volver a intentarlo.',
  'common.signIn': 'Iniciar sesión',
  'common.signOut': 'Cerrar sesión',
  'common.clear': 'Borrar',
  'common.cancel': 'Cancelar',
  'common.close': 'Cerrar',
  'common.notNow': 'Ahora no',
  'common.readMore': 'Leer más',
  'common.showMore': 'mostrar más',
  'common.getStarted': 'Empezar',
  'common.clearLocation': 'Borrar ubicación',

  'error.title': 'Algo salió mal',
  'error.body': 'No se pudo cargar esta página. Inténtalo de nuevo.',
  'footer.tagline':
    '{brand} reúne eventos culturales a través del AT Protocol descentralizado.',
  'footer.builtBy': 'Creado, mantenido y respaldado por Venue',

  'nav.forYou': 'Para ti',
  'nav.saved': 'Guardados',
  'nav.map': 'Mapa',
  'nav.search': 'Buscar',
  'nav.activity': 'Actividad',
  'nav.primary': 'Navegación principal',
  'header.accountMenu': '{label}, menú de cuenta',

  'language.label': 'Idioma',

  'theme.label': 'Tema',
  'theme.darkMode': 'Modo oscuro',
  'theme.foreground': 'Primer plano',
  'theme.reset': 'Restablecer',
  'theme.lowContrast': 'El texto es difícil de leer en este color.',

  'smash.mode': 'Modo demolición',
  'smash.stop': 'Dejar de demoler',

  'home.feedError': 'No se pudo cargar tu feed en este momento.',
  'home.seeAllEvents': 'Ver todos los eventos',
  'home.noFilterMatches':
    'Ningún evento de tu feed coincide con estos filtros.',
  'home.allEvents': 'todos los eventos',
  'home.nothingHereYet': 'Aquí todavía no hay nada.',
  'home.eventPage': 'página del evento',
  'home.heroTitle': 'Encuentra y comparte eventos con tus amigos.',
  'home.heroBody':
    'Inicia sesión con una cuenta existente de Bluesky, Venue u otra de ATproto, o crea una cuenta nueva para tener feeds personalizados, suscripciones de calendario y recordatorios de eventos.',
  'home.scopeFollowing': 'Siguiendo',
  'home.scopeFriends': 'Amigos',
  'home.filterMatches': {
    one: '{count} evento de tu feed coincide con estos filtros.',
    many: '{count} eventos de tu feed coinciden con estos filtros.',
    other: '{count} eventos de tu feed coinciden con estos filtros.',
  },

  'events.feedError': 'No se pudo cargar el feed en este momento.',
  'events.matchCount': {
    one: '{count} evento coincide con estos filtros.',
    many: '{count} eventos coinciden con estos filtros.',
    other: '{count} eventos coinciden con estos filtros.',
  },

  'event.breadcrumb': 'Eventos',
  'event.lineup': 'Cartel',
  'event.moreFromAccount': 'No hay más eventos próximos de esta cuenta.',
  'event.loadError': 'No se pudieron cargar los eventos en este momento.',
  'event.thisAccount': 'esta cuenta',
  'event.loadMoreError': 'No se pudieron cargar más eventos.',

  'saved.title': 'Guardados',
  'saved.loadError':
    'No se pudieron cargar tus eventos guardados en este momento.',
  'saved.signInPrompt': 'Inicia sesión para ver los eventos que has guardado.',
  'saved.signInBody':
    'Guardar un evento escribe un marcador en tu propio repositorio atproto, así que tu lista viaja con tu cuenta.',
  'saved.empty': 'Todavía no has guardado nada.',
  'saved.truncated':
    'Tu lista de marcadores es más larga de lo que {brand} lee de una vez, así que puede que falten algunos eventos guardados.',
  'saved.unavailable': {
    one: '{count} evento guardado no está en el índice de {brand}.',
    many: '{count} eventos guardados no están en el índice de {brand}.',
    other: '{count} eventos guardados no están en el índice de {brand}.',
  },

  'activity.title': 'Actividad',
  'activity.loadError': 'No se pudo cargar la actividad en este momento.',
  'activity.empty': 'Todavía no hay actividad.',
  'activity.feedLabel': 'Feed de actividad',
  'activity.columnTitle': 'Feed de actividad',

  'map.title': 'Mapa',
  'map.loadError': 'No se pudo cargar el mapa en este momento.',
  'map.shareLocation': 'Comparte tu ubicación para ver eventos cercanos',
  'map.loading': 'Cargando mapa…',
  'map.openInMaps': '{label} — abrir en mapas',
  'map.linkLabel': '[ mapa ]',
  'map.pinEvents': {
    one: '{count} evento',
    many: '{count} eventos',
    other: '{count} eventos',
  },

  'login.title': 'Iniciar sesión',
  'login.body':
    'Usa tu identificador de Bluesky o AT Protocol. Te enviaremos al host de tu cuenta para aprobar el inicio de sesión.',
  'login.handlePlaceholder': 'handle.bsky.social',
  'login.redirecting': 'Redirigiendo…',
  'login.newToNetwork': '¿Eres nuevo en la red?',
  'login.newToNetworkBody':
    'Crea una cuenta gratuita en uno de estos hosts y luego inicia sesión aquí con tu nuevo identificador.',
  'login.matchingAccounts': 'Cuentas coincidentes',
  'login.error.invalidHandle':
    'Eso no parece un identificador válido. Prueba handle.bsky.social.',
  'login.error.unresolvedHandle':
    'No se pudo resolver ese identificador. Revisa la ortografía e inténtalo de nuevo.',
  'login.error.unavailable':
    'El inicio de sesión no está disponible en este momento. No es un problema con tu identificador — inténtalo de nuevo en un momento.',
  'login.error.hostFailed':
    'No se pudo iniciar la sesión con el host de tu cuenta. Si lo que escribiste es correcto, el problema está en tu host y puede ser temporal.',
  'login.error.cancelled':
    'El inicio de sesión se canceló o falló. Inténtalo de nuevo.',

  'welcome.title': 'Bienvenido a {brand}',
  'welcome.subtitle':
    'Eventos de toda la web social abierta. Un par de elecciones aquí y el feed empieza donde estás.',
  'welcome.degraded':
    'No se pudieron cargar algunas opciones de configuración en este momento.',
  'welcome.haveAccount': '¿Tienes una cuenta de Bluesky o AT Protocol?',
  'welcome.signInBody':
    'Inicia sesión para guardar tus elecciones en tu cuenta y seguir organizadores — volverás aquí enseguida.',
  'welcome.stepLocationTitle': '¿Dónde estás?',
  'welcome.stepLocationHint': 'Filtra el feed a eventos cerca de ti.',
  'welcome.nearMe': 'Cerca de mí',
  'welcome.startingAround': 'Empezando cerca de {city}.',
  'welcome.yourLocation': 'tu ubicación',
  'welcome.stepPacksTitle': 'Packs iniciales',
  'welcome.stepPacksHint':
    'Sigue un conjunto curado de organizadores con un solo toque.',
  'welcome.signInToFollow':
    'para seguir organizadores — tus seguimientos viven en tu propio repositorio de AT Protocol.',
  'welcome.noPacks':
    'Todavía no hay packs curados — el índice se sigue llenando.',
  'welcome.showMeEvents': 'Muéstrame eventos',
  'welcome.changeableLater':
    'Todo esto se puede cambiar después desde el feed.',
  'welcome.followAll': 'Seguir a todos ({count})',
  'welcome.following': 'Siguiendo',
  'welcome.followedSome': 'Seguidos {followed} de {total}',
  'welcome.followError': 'No se pudo seguir este pack — inténtalo de nuevo.',
  'welcome.droppedVenues': {
    one: '{count} de estos organizadores ya no está en el índice y se omitió.',
    many: '{count} de estos organizadores ya no están en el índice y se omitieron.',
    other:
      '{count} de estos organizadores ya no están en el índice y se omitieron.',
  },
  'welcome.venueEvents': {
    one: '{count} evento',
    many: '{count} eventos',
    other: '{count} eventos',
  },

  'venue.allEvents': 'Todos los eventos',
  'venue.noEvents': 'Ahora mismo no hay eventos de este organizador.',
  'venue.page': 'Página del organizador',
  'venue.verified': '{name} es un organizador verificado',
  'venue.followAction': 'Seguir a {subject}',
  'venue.unfollowAction': 'Dejar de seguir a {subject}',
  'venue.followError':
    'No se pudieron actualizar los organizadores que sigues. Inténtalo de nuevo.',
  'venue.nameLabel': 'Nombre del organizador',
  'venue.namePlaceholder': 'Cómo se presenta el organizador',
  'venue.aboutLabel': 'Acerca de',
  'venue.aboutPlaceholder': 'Una breve presentación',
  'venue.linkLabel': 'Enlace',
  'venue.linkPlaceholder': 'https://…',
  'venue.claimEmpty': 'Añade un nombre, una descripción o un enlace.',

  'news.title': 'Novedades',
  'news.loadError': 'No se pudieron cargar las novedades en este momento.',
  'news.loading': 'Cargando novedades…',
  'news.empty': 'Todavía no hay publicaciones.',
  'news.viewOnBluesky': '— ver la publicación en Bluesky',

  'filters.searchPlaceholder': 'Buscar eventos, artistas, lugares…',
  'filters.clearSearch': 'Borrar búsqueda',
  'filters.removeFilter': 'Quitar el filtro de {kind} {value}',
  'filters.showingWithin':
    'Mostrando eventos a menos de {radius} km de {place}.',
  'filters.yourLocation': 'tu ubicación',
  'filters.radiusLabel': 'Radio de búsqueda: {radius} km',
  'filters.locationLabel': 'Ubicación: {label}',
  'filters.citiesPlaceholder': 'Buscar ciudades…',
  'filters.citiesError': 'No se pudieron buscar ciudades — inténtalo de nuevo.',
  'filters.kind.tag': 'etiqueta',
  'filters.kind.artist': 'artista',
  'filters.kind.location': 'ubicación',
  'filters.kind.mode': 'modalidad',

  'discovery.followSuggestions': 'Sugerencias para seguir',
  'discovery.followSuggestionsLabel': 'Sugerencias para seguir',
  'discovery.seeAllSuggestions': 'ver todas las sugerencias',
  'discovery.topics': 'Géneros, disciplinas y temas',
  'discovery.topicsLabel': 'Géneros, disciplinas y temas',
  'discovery.signInToCurate': 'Inicia sesión para seleccionar tu feed',
  'discovery.savedLoadError': 'No se pudieron cargar tus eventos guardados.',

  'onboarding.newHere': '¿Eres nuevo aquí?',
  'onboarding.nudge':
    'Elige tu ciudad y un pack inicial de organizadores a los que seguir.',
  'onboarding.dismiss': 'Descartar la bienvenida',
  'onboarding.yourInterests': 'Tus intereses:',
  'pack.most-active.title': 'Organizadores más activos',
  'pack.most-active.description':
    'Los publicadores de eventos más activos de la red ahora mismo.',
  'pack.music.title': 'Música y sonido en directo',
  'pack.music.description':
    'Conciertos, noches de club y lugares donde el sonido es lo primero.',
  'pack.art.title': 'Arte y exposiciones',
  'pack.art.description':
    'Galerías, inauguraciones y proyecciones por las que vale la pena salir de casa.',
  'pack.workshops.title': 'Talleres y clases',
  'pack.workshops.description':
    'Aprende algo — cursos, clases y sesiones prácticas.',
  'pack.community.title': 'Comunidad y bienestar',
  'pack.community.description':
    'Encuentros, movimiento y reuniones que mantienen viva una escena.',

  'rsvp.label': 'Confirmación: {status}',
  'rsvp.clear': 'Borrar confirmación',
  'rsvp.signIn': 'Inicia sesión para confirmar',

  'calendar.addToYour': 'Añádelo a tu ',
  'calendar.addTheseToYour': 'Añade estos eventos a tu ',
  'calendar.ical': 'iCal',
  'calendar.googleCalendar': 'Google Calendar',
  'calendar.rss': 'RSS',
  'calendar.rssReader': 'lector de RSS',

  'location.title': 'Encuentra eventos cerca de ti',
  'location.body':
    'Esto funciona mejor si compartes tu ubicación. Los datos de ubicación no se comparten fuera de tu navegador y solo se usan para buscar eventos cercanos. No los guardamos en nuestros servidores, y solo tu navegador tiene permiso para acceder a ellos.',
  'location.permissionNote': 'Tu navegador te pedirá permiso a continuación.',
  'location.waiting': 'Esperando a tu navegador…',
  'location.share': 'Compartir mi ubicación',
  'publisher.listedBy': 'Evento publicado por',
  'publisher.via': 'vía',

  'when.today': 'Hoy',
  'when.thisWeek': 'Esta semana',
  'when.upcoming': 'Próximamente',
  'when.earlier': 'Anteriores',
  'when.dateTbc': 'Fecha por confirmar',

  'timeAgo.justNow': 'ahora mismo',
  'timeAgo.min': {
    one: 'hace {count} min',
    many: 'hace {count} min',
    other: 'hace {count} min',
  },
  'timeAgo.hour': {
    one: 'hace {count} hora',
    many: 'hace {count} horas',
    other: 'hace {count} horas',
  },
  'timeAgo.day': {
    one: 'hace {count} día',
    many: 'hace {count} días',
    other: 'hace {count} días',
  },
  'timeAgo.week': {
    one: 'hace {count} semana',
    many: 'hace {count} semanas',
    other: 'hace {count} semanas',
  },
  'timeAgo.month': {
    one: 'hace {count} mes',
    many: 'hace {count} meses',
    other: 'hace {count} meses',
  },
  'timeAgo.year': {
    one: 'hace {count} año',
    many: 'hace {count} años',
    other: 'hace {count} años',
  },

  'activityLine.someone': 'Alguien',
  'activityLine.solo.going': '{who} va a ir…',
  'activityLine.solo.interested': '{who} está interesado…',
  'activityLine.solo.posted': '{who} publicó…',
  'activityLine.count.going': {
    one: '{count} va',
    many: '{count} van',
    other: '{count} van',
  },
  'activityLine.count.interested': {
    one: '{count} interesado',
    many: '{count} interesados',
    other: '{count} interesados',
  },
  'activityLine.count.posted': {
    one: '{count} publicó',
    many: '{count} publicaron',
    other: '{count} publicaron',
  },

  'skeleton.signIn': 'inicio de sesión',
  'skeleton.loading': 'Cargando {what}',
  'skeleton.events': 'eventos',
  'skeleton.savedEvents': 'tus eventos guardados',
  'skeleton.feed': 'tu feed',
  'skeleton.activity': 'actividad',
  'skeleton.followSuggestions': 'sugerencias para seguir',
  'skeleton.topics': 'temas',
  'skeleton.map': 'mapa',
  'skeleton.event': 'evento',
  'skeleton.venue': 'organizador',
  'skeleton.page': 'página',
  'skeleton.onboarding': 'introducción',
} satisfies LocaleCatalog
