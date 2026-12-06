// "Venue" is "Veranstalter" (the publishing account, not the room); informal "du".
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
  'nav.add': 'Neu',
  'nav.activity': 'Aktivität',
  'nav.primary': 'Hauptnavigation',
  'header.accountMenu': '{label}, Kontomenü',

  'language.label': 'Sprache',

  'theme.label': 'Design',
  'theme.darkMode': 'Dunkelmodus',
  'theme.foreground': 'Vordergrund',
  'theme.reset': 'Zurücksetzen',
  'theme.lowContrast': 'Text ist in dieser Farbe schwer zu lesen.',

  'images.label': 'Bilder',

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

  'event.breadcrumb': 'Veranstaltungen',
  'event.lineup': 'Lineup',
  'event.moreFromAccount':
    'Keine weiteren anstehenden Veranstaltungen von diesem Konto.',
  'event.loadError': 'Veranstaltungen konnten gerade nicht geladen werden.',
  // Dative: both sentences that interpolate it put it after "von".
  'event.thisAccount': 'diesem Konto',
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
  'onboarding.followNothingBefore':
    'Du folgst noch keinen Organisationen — finde welche auf der',
  'onboarding.followNothingLink': 'Suchseite',
  'onboarding.followNothingAfter': 'und ihre Veranstaltungen erscheinen hier',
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
  // compose
  'compose.add': 'Veranstaltung hinzufügen',
  'compose.body':
    'Wird in deinem eigenen Konto veröffentlicht und sofort auf {brand} gelistet.',
  'compose.name': 'Titel',
  'compose.namePlaceholder': 'Was ist los?',
  'compose.description': 'Beschreibung',
  'compose.descriptionPlaceholder':
    'Wer spielt, was dich erwartet, wie du reinkommst.',
  'compose.location': 'Ort',
  'compose.locationPlaceholder': 'Veranstaltungsort, Stadt',
  'compose.findPlace': 'Suchen',
  'compose.placeOptions': 'Wähle die richtige Adresse',
  'compose.placePinned': 'Angeheftet an {address} ({lat}, {lng})',
  'compose.placeNotFound':
    'Keine Adresse gefunden. Füge die Stadt oder das Land hinzu.',
  'compose.placeFailed':
    'Die Adresssuche ist gerade nicht verfügbar. Das Event kann auch ohne sie veröffentlicht werden.',
  'compose.startsAt': 'Beginn',
  'compose.endsAt': 'Ende',
  'compose.endWithoutStart': 'Gib zuerst einen Beginn an, dann das Ende.',
  'compose.endBeforeStart': 'Das Ende muss nach dem Beginn liegen.',
  'compose.tags': 'Schlagwörter',
  'compose.tagsPlaceholder': 'Schlagwort eingeben und Enter drücken',
  'compose.removeTag': '{tag} entfernen',
  'compose.cover': 'Bild',
  'compose.imageUnreadable':
    'Diese Datei konnte nicht als Bild gelesen werden.',
  'compose.imageTooLarge':
    'Dieses Bild ist zu groß. Versuch es mit einem kleineren.',
  'compose.tooOld':
    'Dieses Startdatum liegt zu weit in der Vergangenheit, um hier gelistet zu werden.',
  'compose.failed':
    'Die Veranstaltung konnte nicht veröffentlicht werden. Versuch es noch einmal, oder melde dich erneut an, wenn es weiterhin fehlschlägt.',
  'compose.publish': 'Veröffentlichen',
  'compose.publishing': 'Wird veröffentlicht…',
  'compose.aboutBefore':
    '{brand} ist ein Ableger von {company}, wo wir Infrastruktur für Kunstorganisationen und Künstler bauen. Diese Veranstaltungsliste ist ein kostenloser Dienst, aber mit',
  'compose.aboutLink': 'der {company}-App',
  'compose.aboutAfter':
    'werden alle deine Veranstaltungen automatisch hier veröffentlicht, zusammen mit deinem Archiv, deiner Website und deinem internen Kalender',

  'eventMenu.label': 'Optionen für {name}',
  'eventMenu.delete': 'Veranstaltung löschen',
  'eventMenu.confirmTitle': 'Diese Veranstaltung löschen?',
  'eventMenu.confirmBody':
    'Damit wird {name} aus deinem Konto und aus allen Auflistungen entfernt. Das lässt sich nicht rückgängig machen.',
  'eventMenu.confirm': 'Endgültig löschen',
  'eventMenu.deleting': 'Wird gelöscht…',
  'eventMenu.deleted': 'Veranstaltung gelöscht',
  'eventMenu.deleteFailed':
    'Die Veranstaltung konnte nicht gelöscht werden. Versuch es noch einmal, oder melde dich erneut an, wenn es weiterhin fehlschlägt.',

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
  // Impersonal, so the verb need not agree with `{what}`'s number.
  'skeleton.loading': 'Wird geladen: {what}',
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

  // ------------------------------------------------------------ curation
  'curation.save': 'Speichern',
  'curation.saved': 'Gespeichert',

  // ------------------------------------------------- map (pin and scope)
  'map.eventsAtLocation': 'Veranstaltungen an diesem Ort',
  'map.thisLocationTitle': 'Dieser Ort',
  // Dative, because map.pinAtLocation interpolates it after "an".
  'map.thisLocation': 'diesem Ort',
  'map.pinAtLocation': {
    one: '{count} Veranstaltung an {where}',
    other: '{count} Veranstaltungen an {where}',
  },
  'map.scope.followed': 'Veranstaltungen von Orten, denen du folgst.',
  'map.scope.showAll': 'Alle Veranstaltungen anzeigen',
  'map.scope.showFollowed': 'Nur Orte anzeigen, denen du folgst',
  'common.aggregated': {
    one: '{count} Veranstaltung aus dem offenen Social Web zusammengetragen.',
    other:
      '{count} Veranstaltungen aus dem offenen Social Web zusammengetragen.',
  },
  'common.matchesFilters': {
    one: '{label} entspricht diesen Filtern.',
    other: '{label} entsprechen diesen Filtern.',
  },
  'map.coverage.noneMatch': 'Keine Veranstaltungen entsprechen diesen Filtern.',
  'common.indexEmpty':
    'Noch keine Veranstaltungen im Index — schau bald wieder vorbei.',
  'map.coverage.noCoordsFiltered': {
    one: 'Die einzige passende Veranstaltung veröffentlicht keine Kartenkoordinaten.',
    other:
      'Keine der {count} passenden Veranstaltungen veröffentlicht Kartenkoordinaten.',
  },
  'map.coverage.noCoords': {
    one: 'Die einzige Veranstaltung veröffentlicht keine Kartenkoordinaten.',
    other:
      'Keine der {count} Veranstaltungen veröffentlicht Kartenkoordinaten.',
  },
  'map.coverage.allFiltered': {
    one: 'Die einzige passende Veranstaltung ist auf der Karte.',
    other: 'Alle {count} passenden Veranstaltungen sind auf der Karte.',
  },
  'map.coverage.all': {
    one: 'Die einzige Veranstaltung ist auf der Karte.',
    other: 'Alle {count} Veranstaltungen sind auf der Karte.',
  },
  'map.coverage.someFiltered': {
    one: '{count} von {total} passenden Veranstaltungen hat Kartenkoordinaten.',
    other:
      '{count} von {total} passenden Veranstaltungen haben Kartenkoordinaten.',
  },
  'map.coverage.some': {
    one: '{count} von {total} Veranstaltungen hat Kartenkoordinaten.',
    other: '{count} von {total} Veranstaltungen haben Kartenkoordinaten.',
  },

  // ------------------------------------------------- activity (counts)
  'activity.emptySignedIn':
    'Wenn Personen, denen du folgst — oder jemand bei Veranstaltungen deiner gefolgten Orte — hingehen oder interessiert sind, erscheint das hier.',
  'activity.emptySignedOut':
    'Wenn Personen zu Veranstaltungen gehen oder daran interessiert sind, erscheint das hier.',
  'activity.statusLoading': 'Aktivität wird geladen…',
  'activity.statusFailed': 'Aktivität konnte nicht geladen werden.',
  'activity.statusLoaded': {
    one: 'Aktivität geladen, {count} Eintrag.',
    other: 'Aktivität geladen, {count} Einträge.',
  },

  // ------------------------------------------- filters (radius, cities)
  'filters.radiusOption': 'Innerhalb von {radius} km',
  'filters.citiesSearching': 'Suche…',
  'filters.citiesNoMatches': 'Keine Treffer.',

  // ------------------------------------------------------- page bodies
  'calendar.or': 'oder',
  'login.continue': 'Weiter',

  'event.moreEventsFrom': 'Weitere Veranstaltungen von {name}',
  'event.allEventsFrom': 'Alle Veranstaltungen von {name}',

  'events.lookingForMore': 'Suche nach weiteren Veranstaltungen…',
  'events.noFilterMatches':
    'Noch keine Veranstaltungen entsprechen diesen Filtern.',

  'home.noUpcoming': 'Noch keine bevorstehenden Veranstaltungen.',
  'home.searchingFeed': 'Dein Feed wird durchsucht…',
  'home.filtering': 'Dein Feed wird gefiltert.',
  'home.friendsDegraded':
    'Ein Teil davon, was deine Freunde vorhaben, konnte gerade nicht geladen werden.',
  'home.friendsHint':
    ' — Veranstaltungen, zu denen deine Bluesky-Freunde gehen oder die sie veranstalten, erscheinen auch hier',
  'home.trySearchBefore': 'Probiere die gleiche Suche in',
  'home.buildFeedBefore':
    'Speichere eine Veranstaltung oder folge einem Ort von einer beliebigen',
  'home.buildFeedAfter': 'um deinen Feed aufzubauen',

  'map.needsLocation':
    'Teile deinen Standort oder wähle eine Stadt, um zu sehen, was in der Nähe ist.',
  'map.orPickCity': 'Oder wähle oben in den Filtern eine Stadt.',
  'map.findingYou': 'Du wirst gesucht…',
  'map.useMyLocation': 'Meinen Standort verwenden',

  'news.viewPost': 'Beitrag ansehen',
  'news.emptyWhy': 'Wenn {name} auf Bluesky postet, erscheint das hier.',

  'saved.scopeComplete':
    'Alle von dir gespeicherten Veranstaltungen, die nächsten zuerst.',
  'saved.scopePrefix':
    'Deine zuletzt gespeicherten Veranstaltungen, die nächsten zuerst.',
  'saved.emptyWhy':
    'Veranstaltungen fallen heraus, wenn sie lange vorbei sind, und {brand} indexiert nur Repos, die es gefunden hat.',
  'saved.emptyHowBefore': 'Öffne eine beliebige',
  'saved.emptyHowLink': 'Veranstaltung',
  'saved.emptyHowAfter': 'und tippe auf Speichern, um sie hier zu behalten.',

  'signup.blacksky': 'Community-Hosting durch das Blacksky-Kollektiv.',
  'signup.eurosky': 'Konten, die von Eurosky in Europa gehostet werden.',
  'signup.bluesky': 'Der eigene Account-Host der Bluesky-App.',

  'venue.follow': 'Folgen',
  'venue.following': 'Folgt',
  'venue.followThisVenue': 'Diesem Ort folgen',
  'venue.followingThisVenue': 'Folgt diesem Ort',
  'venue.signInToFollow': 'Anmelden, um diesem Ort zu folgen',
  'venue.yoursManage': 'Das ist dein Ort — du verwaltest diese Seite.',
  'venue.yoursClaim':
    'Das ist dein Konto. Beanspruche diese Seite, um deinen Ort vorzustellen.',
  'venue.editPage': 'Ortsseite bearbeiten',
  'venue.claimThis': 'Diesen Ort beanspruchen',
  'venue.claimVenue': 'Ort beanspruchen',
  'venue.linkMustBeHttp': 'Der Link muss eine http(s)-URL sein.',
  'venue.saveError':
    'Deine Ortsseite konnte nicht gespeichert werden. Versuche es erneut.',
  'event.startTime': 'Beginn:',
  'event.endTime': 'Ende:',
  'rsvp.saveError':
    'Deine Zusage konnte nicht gespeichert werden. Versuche es erneut.',
  'rsvp.loadError': 'Deine Zusage konnte nicht geladen werden.',
  // ------------------------------- controls, failures and document head
  'filters.nearMe': 'In meiner Nähe',
  'filters.anywhere': 'Überall',
  'rsvp.rsvp': 'Zusage',
  'rsvp.going': 'Ich komme',
  'rsvp.interested': 'Interessiert',
  'rsvp.notGoing': 'Kann nicht',
  'curation.saveError':
    'Deine gespeicherten Veranstaltungen konnten nicht aktualisiert werden. Versuche es erneut.',
  'location.unavailable': 'Standort ist in diesem Browser nicht verfügbar.',
  'location.denied':
    'Dein Standort konnte nicht ermittelt werden — prüfe die Browser-Berechtigungen.',
  'meta.tagline': 'Veranstaltungen im offenen Social Web',
  'meta.description':
    'Entdecke, suche und folge Veranstaltungen, die im AT Protocol veröffentlicht werden.',
  'eventStatus.cancelled': 'abgesagt',
  'eventStatus.postponed': 'verschoben',
  'eventStatus.planned': 'geplant',
  'eventStatus.rescheduled': 'neu angesetzt',
} satisfies LocaleCatalog
