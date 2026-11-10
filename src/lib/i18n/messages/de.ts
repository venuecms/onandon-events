// German (VEN-1096). See sv.ts for what `satisfies LocaleCatalog` enforces.
//
// "Venue" is rendered "Veranstalter" (organizer) rather than "Veranstaltungsort"
// (the room): the app's venues are publishing accounts, and the longer compound
// would also overflow the nav and chip labels it appears in. Addressed
// informally ("du") to match the English copy's register.
import type { LocaleCatalog } from './catalog'

export const de = {
  'common.tryAgain': 'Erneut versuchen',
  'common.retry': 'Erneut versuchen',
  'common.refreshToTryAgain': 'Zum erneuten Versuch neu laden.',
  'common.signIn': 'Anmelden',
  'common.signOut': 'Abmelden',
  'common.clear': 'Löschen',
  'common.cancel': 'Abbrechen',
  'common.close': 'Schließen',
  'common.notNow': 'Nicht jetzt',
  'common.readMore': 'Mehr lesen',
  'common.showMore': 'mehr anzeigen',
  'common.getStarted': 'Loslegen',
  'common.clearLocation': 'Ort löschen',

  'error.title': 'Etwas ist schiefgelaufen',
  'error.body':
    'Diese Seite konnte nicht geladen werden. Bitte versuche es erneut.',
  'footer.tagline':
    '{brand} bündelt Kulturveranstaltungen über das dezentrale AT Protocol.',
  'footer.builtBy': 'Entwickelt, gepflegt und unterstützt von Venue',

  'nav.forYou': 'Für dich',
  'nav.saved': 'Gespeichert',
  'nav.map': 'Karte',
  'nav.search': 'Suche',
  'nav.activity': 'Aktivität',
  'nav.primary': 'Hauptnavigation',
  'header.accountMenu': '{label}, Kontomenü',

  'language.label': 'Sprache',

  'theme.label': 'Design',
  'theme.darkMode': 'Dunkelmodus',
  'theme.foreground': 'Vordergrund',
  'theme.reset': 'Zurücksetzen',
  'theme.lowContrast': 'Text ist in dieser Farbe schwer zu lesen.',

  'smash.mode': 'Zerstörmodus',
  'smash.stop': 'Zerstören beenden',

  'home.feedError': 'Dein Feed konnte gerade nicht geladen werden.',
  'home.seeAllEvents': 'Alle Veranstaltungen ansehen',
  'home.noFilterMatches':
    'Keine Veranstaltungen in deinem Feed passen zu diesen Filtern.',
  'home.allEvents': 'alle Veranstaltungen',
  'home.nothingHereYet': 'Noch nichts hier.',
  'home.eventPage': 'Veranstaltungsseite',
  'home.heroTitle': 'Finde und teile Veranstaltungen mit deinen Freunden.',
  'home.heroBody':
    'Melde dich mit einem bestehenden Bluesky-, Venue- oder anderen ATproto-Konto an oder erstelle ein neues Konto für personalisierte Feeds, Kalenderabos und Veranstaltungserinnerungen.',
  'home.scopeFollowing': 'Folge ich',
  'home.scopeFriends': 'Freunde',
  'home.filterMatches': {
    one: '{count} Veranstaltung in deinem Feed passt zu diesen Filtern.',
    other: '{count} Veranstaltungen in deinem Feed passen zu diesen Filtern.',
  },

  'events.feedError': 'Der Feed konnte gerade nicht geladen werden.',
  'events.matchCount': {
    one: '{count} Veranstaltung passt zu diesen Filtern.',
    other: '{count} Veranstaltungen passen zu diesen Filtern.',
  },

  'event.breadcrumb': 'Veranstaltungen',
  'event.lineup': 'Lineup',
  'event.moreFromAccount':
    'Keine weiteren anstehenden Veranstaltungen von diesem Konto.',
  'event.loadError': 'Veranstaltungen konnten gerade nicht geladen werden.',
  'event.thisAccount': 'dieses Konto',
  'event.loadMoreError':
    'Weitere Veranstaltungen konnten nicht geladen werden.',

  'saved.title': 'Gespeichert',
  'saved.loadError':
    'Deine gespeicherten Veranstaltungen konnten gerade nicht geladen werden.',
  'saved.signInPrompt':
    'Melde dich an, um deine gespeicherten Veranstaltungen zu sehen.',
  'saved.signInBody':
    'Beim Speichern einer Veranstaltung wird ein Lesezeichen in dein eigenes atproto-Repo geschrieben, sodass deine Liste mit deinem Konto mitreist.',
  'saved.empty': 'Noch nichts gespeichert.',
  'saved.truncated':
    'Deine Lesezeichenliste ist länger, als {brand} auf einmal liest, daher fehlen möglicherweise einige gespeicherte Veranstaltungen.',
  'saved.unavailable': {
    one: '{count} gespeicherte Veranstaltung ist nicht im {brand}-Index.',
    other: '{count} gespeicherte Veranstaltungen sind nicht im {brand}-Index.',
  },

  'activity.title': 'Aktivität',
  'activity.loadError': 'Aktivität konnte gerade nicht geladen werden.',
  'activity.empty': 'Noch keine Aktivität.',
  'activity.feedLabel': 'Aktivitätsfeed',
  'activity.columnTitle': 'Aktivitätsfeed',

  'map.title': 'Karte',
  'map.loadError': 'Die Karte konnte gerade nicht geladen werden.',
  'map.shareLocation':
    'Teile deinen Standort, um Veranstaltungen in der Nähe zu sehen',
  'map.loading': 'Karte wird geladen…',
  'map.openInMaps': '{label} — in Karten öffnen',
  'map.linkLabel': '[ Karte ]',
  'map.pinEvents': {
    one: '{count} Veranstaltung',
    other: '{count} Veranstaltungen',
  },

  'login.title': 'Anmelden',
  'login.body':
    'Verwende dein Bluesky- oder AT-Protocol-Handle. Du wirst zu deinem Konto-Host weitergeleitet, um die Anmeldung zu bestätigen.',
  'login.handlePlaceholder': 'handle.bsky.social',
  'login.redirecting': 'Weiterleitung…',
  'login.newToNetwork': 'Neu im Netzwerk?',
  'login.newToNetworkBody':
    'Erstelle ein kostenloses Konto bei einem dieser Hosts und melde dich dann hier mit deinem neuen Handle an.',
  'login.matchingAccounts': 'Passende Konten',
  'login.error.invalidHandle':
    'Das sieht nicht wie ein gültiges Handle aus. Versuche handle.bsky.social.',
  'login.error.unresolvedHandle':
    'Dieses Handle konnte nicht aufgelöst werden. Prüfe die Schreibweise und versuche es erneut.',
  'login.error.unavailable':
    'Die Anmeldung ist gerade nicht verfügbar. Das Problem liegt nicht an deinem Handle — bitte versuche es in einem Moment erneut.',
  'login.error.hostFailed':
    'Die Anmeldung bei deinem Konto-Host konnte nicht gestartet werden. Wenn deine Eingabe korrekt ist, liegt das Problem bei deinem Host und ist möglicherweise vorübergehend.',
  'login.error.cancelled':
    'Die Anmeldung wurde abgebrochen oder ist fehlgeschlagen. Bitte versuche es erneut.',

  'welcome.title': 'Willkommen bei {brand}',
  'welcome.subtitle':
    'Veranstaltungen aus dem offenen sozialen Web. Ein paar Angaben hier und der Feed beginnt dort, wo du bist.',
  'welcome.degraded':
    'Einige Einrichtungsoptionen konnten gerade nicht geladen werden.',
  'welcome.haveAccount': 'Hast du ein Bluesky- oder AT-Protocol-Konto?',
  'welcome.signInBody':
    'Melde dich an, um deine Auswahl in deinem Konto zu speichern und Veranstaltern zu folgen — du kommst direkt hierher zurück.',
  'welcome.stepLocationTitle': 'Wo bist du?',
  'welcome.stepLocationHint':
    'Filtert den Feed auf Veranstaltungen in deiner Nähe.',
  'welcome.nearMe': 'In meiner Nähe',
  'welcome.startingAround': 'Beginnt rund um {city}.',
  'welcome.yourLocation': 'deinen Standort',
  'welcome.stepPacksTitle': 'Starter-Pakete',
  'welcome.stepPacksHint':
    'Folge mit einem Tipp einer kuratierten Auswahl von Veranstaltern.',
  'welcome.signInToFollow':
    'um Veranstaltern zu folgen — deine Follows liegen in deinem eigenen AT-Protocol-Repo.',
  'welcome.noPacks':
    'Noch keine kuratierten Pakete — der Index füllt sich noch.',
  'welcome.showMeEvents': 'Veranstaltungen anzeigen',
  'welcome.changeableLater': 'Alles hier kann später im Feed geändert werden.',
  'welcome.followAll': 'Allen folgen ({count})',
  'welcome.following': 'Folge ich',
  'welcome.followedSome': '{followed} von {total} gefolgt',
  'welcome.followError':
    'Diesem Paket konnte nicht gefolgt werden — versuche es erneut.',
  'welcome.droppedVenues': {
    one: '{count} dieser Veranstalter ist nicht mehr im Index und wurde übersprungen.',
    other:
      '{count} dieser Veranstalter sind nicht mehr im Index und wurden übersprungen.',
  },
  'welcome.venueEvents': {
    one: '{count} Veranstaltung',
    other: '{count} Veranstaltungen',
  },

  'venue.allEvents': 'Alle Veranstaltungen',
  'venue.noEvents': 'Derzeit keine Veranstaltungen von diesem Veranstalter.',
  'venue.page': 'Veranstalterseite',
  'venue.verified': '{name} ist ein verifizierter Veranstalter',
  'venue.followAction': '{subject} folgen',
  'venue.unfollowAction': '{subject} nicht mehr folgen',
  'venue.followError':
    'Deine gefolgten Veranstalter konnten nicht aktualisiert werden. Versuche es erneut.',
  'venue.nameLabel': 'Name des Veranstalters',
  'venue.namePlaceholder': 'Wie sich der Veranstalter präsentiert',
  'venue.aboutLabel': 'Über',
  'venue.aboutPlaceholder': 'Eine kurze Vorstellung',
  'venue.linkLabel': 'Link',
  'venue.linkPlaceholder': 'https://…',
  'venue.claimEmpty':
    'Füge einen Namen, eine Beschreibung oder einen Link hinzu.',

  'news.title': 'Neuigkeiten',
  'news.loadError': 'Neuigkeiten konnten gerade nicht geladen werden.',
  'news.loading': 'Neuigkeiten werden geladen…',
  'news.empty': 'Noch keine Beiträge.',
  'news.viewOnBluesky': '— Beitrag auf Bluesky ansehen',

  'filters.searchPlaceholder': 'Veranstaltungen, Künstler, Orte suchen…',
  'filters.clearSearch': 'Suche löschen',
  'filters.removeFilter': 'Filter {kind} {value} entfernen',
  'filters.showingWithin':
    'Zeigt Veranstaltungen im Umkreis von {radius} km um {place}.',
  'filters.yourLocation': 'deinen Standort',
  'filters.radiusLabel': 'Suchradius: {radius} km',
  'filters.locationLabel': 'Ort: {label}',
  'filters.citiesPlaceholder': 'Städte suchen…',
  'filters.citiesError':
    'Städte konnten nicht gesucht werden — versuche es erneut.',
  'filters.kind.tag': 'Tag',
  'filters.kind.artist': 'Künstler',
  'filters.kind.location': 'Ort',
  'filters.kind.mode': 'Modus',

  'discovery.followSuggestions': 'Folgevorschläge',
  'discovery.followSuggestionsLabel': 'Folgevorschläge',
  'discovery.seeAllSuggestions': 'alle Vorschläge ansehen',
  'discovery.topics': 'Genres, Kunstformen & Themen',
  'discovery.topicsLabel': 'Genres, Kunstformen und Themen',
  'discovery.signInToCurate': 'Anmelden, um deinen Feed zu kuratieren',
  'discovery.savedLoadError':
    'Deine gespeicherten Veranstaltungen konnten nicht geladen werden.',

  'onboarding.newHere': 'Neu hier?',
  'onboarding.nudge':
    'Wähle deine Stadt und ein Starter-Paket von Veranstaltern, denen du folgen möchtest.',
  'onboarding.dismiss': 'Begrüßung ausblenden',
  'onboarding.yourInterests': 'Deine Interessen:',
  'pack.most-active.title': 'Aktivste Veranstalter',
  'pack.most-active.description':
    'Die aktivsten Veranstaltungs-Publisher im Netzwerk aktuell.',
  'pack.music.title': 'Musik & Live-Sound',
  'pack.music.description':
    'Konzerte, Clubnächte und Orte, bei denen der Sound zählt.',
  'pack.art.title': 'Kunst & Ausstellungen',
  'pack.art.description':
    'Galerien, Vernissagen und Vorführungen, für die es sich lohnt, rauszugehen.',
  'pack.workshops.title': 'Workshops & Kurse',
  'pack.workshops.description':
    'Lerne etwas — Kurse, Unterricht und praktische Sessions.',
  'pack.community.title': 'Community & Wohlbefinden',
  'pack.community.description':
    'Treffen, Bewegung und Zusammenkünfte, die eine Szene lebendig halten.',

  'rsvp.label': 'Zusage: {status}',
  'rsvp.clear': 'Zusage löschen',
  'rsvp.signIn': 'Anmelden zum Zusagen',

  'calendar.addToYour': 'Hinzufügen zu deinem ',
  'calendar.addTheseToYour': 'Diese Veranstaltungen hinzufügen zu deinem ',
  'calendar.ical': 'iCal',
  'calendar.googleCalendar': 'Google Kalender',
  'calendar.rss': 'RSS',
  'calendar.rssReader': 'RSS-Reader',

  'location.title': 'Veranstaltungen in deiner Nähe finden',
  'location.body':
    'Das funktioniert am besten, wenn du deinen Standort teilst. Standortdaten werden nicht außerhalb deines Browsers geteilt und nur zur Suche nach Veranstaltungen in der Nähe verwendet. Wir speichern sie nicht auf unseren Servern, und nur dein Browser hat die Berechtigung, darauf zuzugreifen.',
  'location.permissionNote':
    'Dein Browser fragt als Nächstes nach der Berechtigung.',
  'location.waiting': 'Warte auf deinen Browser…',
  'location.share': 'Meinen Standort teilen',
  'publisher.listedBy': 'Veranstaltung gelistet von',
  'publisher.via': 'über',

  'when.today': 'Heute',
  'when.thisWeek': 'Diese Woche',
  'when.upcoming': 'Demnächst',
  'when.earlier': 'Früher',
  'when.dateTbc': 'Datum offen',

  'timeAgo.justNow': 'gerade eben',
  'timeAgo.min': { one: 'vor {count} Min.', other: 'vor {count} Min.' },
  'timeAgo.hour': { one: 'vor {count} Stunde', other: 'vor {count} Stunden' },
  'timeAgo.day': { one: 'vor {count} Tag', other: 'vor {count} Tagen' },
  'timeAgo.week': { one: 'vor {count} Woche', other: 'vor {count} Wochen' },
  'timeAgo.month': { one: 'vor {count} Monat', other: 'vor {count} Monaten' },
  'timeAgo.year': { one: 'vor {count} Jahr', other: 'vor {count} Jahren' },

  'activityLine.someone': 'Jemand',
  'activityLine.solo.going': '{who} geht hin…',
  'activityLine.solo.interested': '{who} ist interessiert…',
  'activityLine.solo.posted': '{who} hat gepostet…',
  'activityLine.count.going': {
    one: '{count} geht hin',
    other: '{count} gehen hin',
  },
  'activityLine.count.interested': {
    one: '{count} interessiert',
    other: '{count} interessiert',
  },
  'activityLine.count.posted': {
    one: '{count} hat gepostet',
    other: '{count} haben gepostet',
  },

  'skeleton.signIn': 'Anmeldung',
  'skeleton.loading': 'Lädt {what}',
  'skeleton.events': 'Veranstaltungen',
  'skeleton.savedEvents': 'deine gespeicherten Veranstaltungen',
  'skeleton.feed': 'deinen Feed',
  'skeleton.activity': 'Aktivität',
  'skeleton.followSuggestions': 'Folgevorschläge',
  'skeleton.topics': 'Themen',
  'skeleton.map': 'Karte',
  'skeleton.event': 'Veranstaltung',
  'skeleton.venue': 'Veranstalter',
  'skeleton.page': 'Seite',
  'skeleton.onboarding': 'Einführung',
} satisfies LocaleCatalog
