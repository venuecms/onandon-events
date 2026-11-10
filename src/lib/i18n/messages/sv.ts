// Swedish (VEN-1096). Typed against `LocaleCatalog`, so this file cannot be
// missing a key English has, cannot invent one it doesn't, and cannot answer a
// count-varying message with a single string.
//
// "Venue" is rendered "arrangör" throughout rather than the literal "lokal" or
// the music-only "spelställe": what the app calls a venue is the account that
// publishes the events, which is an organizer more often than it is a room.
// Swedish `evenemang` is invariant in the plural, so several entries below
// repeat the same wording for `one` and `other` — that is the correct
// translation, not a placeholder.
import type { LocaleCatalog } from './catalog'

export const sv = {
  'common.tryAgain': 'Försök igen',
  'common.retry': 'Försök igen',
  'common.refreshToTryAgain': 'Uppdatera för att försöka igen.',
  'common.signIn': 'Logga in',
  'common.signOut': 'Logga ut',
  'common.clear': 'Rensa',
  'common.cancel': 'Avbryt',
  'common.close': 'Stäng',
  'common.notNow': 'Inte nu',
  'common.readMore': 'Läs mer',
  'common.showMore': 'visa mer',
  'common.getStarted': 'Kom igång',
  'common.clearLocation': 'Rensa plats',

  'error.title': 'Något gick fel',
  'error.body': 'Sidan kunde inte läsas in. Försök igen.',
  'footer.tagline':
    '{brand} samlar kulturevenemang via det decentraliserade AT Protocol.',
  'footer.builtBy': 'Byggd, underhållen och stödd av Venue',

  'nav.forYou': 'För dig',
  'nav.saved': 'Sparat',
  'nav.map': 'Karta',
  'nav.search': 'Sök',
  'nav.activity': 'Aktivitet',
  'nav.primary': 'Huvudmeny',
  'header.accountMenu': '{label}, kontomeny',

  'language.label': 'Språk',

  'theme.label': 'Tema',
  'theme.darkMode': 'Mörkt läge',
  'theme.foreground': 'Förgrund',
  'theme.reset': 'Återställ',
  'theme.lowContrast': 'Texten är svårläst i den här färgen.',

  'smash.mode': 'Krossläge',
  'smash.stop': 'Sluta krossa',

  'home.feedError': 'Ditt flöde kunde inte läsas in just nu.',
  'home.seeAllEvents': 'Se alla evenemang',
  'home.noFilterMatches': 'Inga evenemang i ditt flöde matchar dessa filter.',
  'home.allEvents': 'alla evenemang',
  'home.nothingHereYet': 'Inget här ännu.',
  'home.eventPage': 'evenemangssida',
  'home.heroTitle': 'Hitta och dela evenemang med dina vänner.',
  'home.heroBody':
    'Logga in med ett befintligt Bluesky-, Venue- eller annat ATproto-konto, eller skapa ett nytt konto för skräddarsydda flöden, kalenderprenumerationer och påminnelser om evenemang.',
  'home.scopeFollowing': 'Följer',
  'home.scopeFriends': 'Vänner',
  'home.filterMatches': {
    one: '{count} evenemang i ditt flöde matchar dessa filter.',
    other: '{count} evenemang i ditt flöde matchar dessa filter.',
  },

  'events.feedError': 'Flödet kunde inte läsas in just nu.',
  'events.matchCount': {
    one: '{count} evenemang matchar dessa filter.',
    other: '{count} evenemang matchar dessa filter.',
  },

  'event.breadcrumb': 'Evenemang',
  'event.lineup': 'Medverkande',
  'event.moreFromAccount': 'Inga andra kommande evenemang från det här kontot.',
  'event.loadError': 'Evenemang kunde inte läsas in just nu.',
  'event.thisAccount': 'det här kontot',
  'event.loadMoreError': 'Kunde inte läsa in fler evenemang.',

  'saved.title': 'Sparat',
  'saved.loadError': 'Dina sparade evenemang kunde inte läsas in just nu.',
  'saved.signInPrompt': 'Logga in för att se de evenemang du har sparat.',
  'saved.signInBody':
    'När du sparar ett evenemang skrivs ett bokmärke till din egen atproto-repo, så din lista följer med ditt konto.',
  'saved.empty': 'Inget sparat ännu.',
  'saved.truncated':
    'Din bokmärkeslista är längre än vad {brand} läser i en omgång, så några sparade evenemang kan saknas.',
  'saved.unavailable': {
    one: '{count} sparat evenemang finns inte i {brand}-indexet.',
    other: '{count} sparade evenemang finns inte i {brand}-indexet.',
  },

  'activity.title': 'Aktivitet',
  'activity.loadError': 'Aktivitet kunde inte läsas in just nu.',
  'activity.empty': 'Ingen aktivitet ännu.',
  'activity.feedLabel': 'Aktivitetsflöde',
  'activity.columnTitle': 'Aktivitetsflöde',

  'map.title': 'Karta',
  'map.loadError': 'Kartan kunde inte läsas in just nu.',
  'map.shareLocation': 'Dela din plats för att se evenemang i närheten',
  'map.loading': 'Laddar karta…',
  'map.openInMaps': '{label} — öppna i kartor',
  'map.linkLabel': '[ karta ]',
  'map.pinEvents': {
    one: '{count} evenemang',
    other: '{count} evenemang',
  },

  'login.title': 'Logga in',
  'login.body':
    'Använd ditt Bluesky- eller AT Protocol-handtag. Du skickas till din kontovärd för att godkänna inloggningen.',
  'login.handlePlaceholder': 'handle.bsky.social',
  'login.redirecting': 'Omdirigerar…',
  'login.newToNetwork': 'Ny i nätverket?',
  'login.newToNetworkBody':
    'Skapa ett gratiskonto hos någon av dessa värdar och logga sedan in här med ditt nya handtag.',
  'login.matchingAccounts': 'Matchande konton',
  'login.error.invalidHandle':
    'Det ser inte ut som ett giltigt handtag. Prova handle.bsky.social.',
  'login.error.unresolvedHandle':
    'Kunde inte hitta det handtaget. Kontrollera stavningen och försök igen.',
  'login.error.unavailable':
    'Inloggning är inte tillgänglig just nu. Det är inget fel på ditt handtag — försök igen om en stund.',
  'login.error.hostFailed':
    'Kunde inte starta inloggningen hos din kontovärd. Om det du angav är korrekt ligger problemet hos din värd och kan vara tillfälligt.',
  'login.error.cancelled':
    'Inloggningen avbröts eller misslyckades. Försök igen.',

  'welcome.title': 'Välkommen till {brand}',
  'welcome.subtitle':
    'Evenemang från hela den öppna sociala webben. Några val här och flödet börjar där du är.',
  'welcome.degraded':
    'Vissa inställningsalternativ kunde inte läsas in just nu.',
  'welcome.haveAccount': 'Har du ett Bluesky- eller AT Protocol-konto?',
  'welcome.signInBody':
    'Logga in för att spara dina val till ditt konto och följa arrangörer — du kommer tillbaka hit direkt.',
  'welcome.stepLocationTitle': 'Var är du?',
  'welcome.stepLocationHint': 'Filtrerar flödet till evenemang nära dig.',
  'welcome.nearMe': 'Nära mig',
  'welcome.startingAround': 'Börjar runt {city}.',
  'welcome.yourLocation': 'din plats',
  'welcome.stepPacksTitle': 'Startpaket',
  'welcome.stepPacksHint': 'Följ ett utvalt paket av arrangörer med ett tryck.',
  'welcome.signInToFollow':
    'för att följa arrangörer — dina följningar bor i din egen AT Protocol-repo.',
  'welcome.noPacks': 'Inga utvalda paket ännu — indexet fylls fortfarande på.',
  'welcome.showMeEvents': 'Visa mig evenemang',
  'welcome.changeableLater': 'Allt här kan ändras senare från flödet.',
  'welcome.followAll': 'Följ alla ({count})',
  'welcome.following': 'Följer',
  'welcome.followedSome': 'Följde {followed} av {total}',
  'welcome.followError': 'Kunde inte följa det här paketet — försök igen.',
  'welcome.droppedVenues': {
    one: '{count} av dessa arrangörer finns inte längre i indexet och hoppades över.',
    other:
      '{count} av dessa arrangörer finns inte längre i indexet och hoppades över.',
  },
  'welcome.venueEvents': {
    one: '{count} evenemang',
    other: '{count} evenemang',
  },

  'venue.allEvents': 'Alla evenemang',
  'venue.noEvents': 'Inga evenemang från den här arrangören just nu.',
  'venue.page': 'Arrangörssida',
  'venue.verified': '{name} är en verifierad arrangör',
  'venue.followAction': 'Följ {subject}',
  'venue.unfollowAction': 'Sluta följa {subject}',
  'venue.followError':
    'Kunde inte uppdatera dina följda arrangörer. Försök igen.',
  'venue.nameLabel': 'Arrangörens namn',
  'venue.namePlaceholder': 'Hur arrangören presenterar sig',
  'venue.aboutLabel': 'Om',
  'venue.aboutPlaceholder': 'En kort introduktion',
  'venue.linkLabel': 'Länk',
  'venue.linkPlaceholder': 'https://…',
  'venue.claimEmpty': 'Lägg till ett namn, en beskrivning eller en länk.',

  'news.title': 'Nyheter',
  'news.loadError': 'Nyheter kunde inte läsas in just nu.',
  'news.loading': 'Laddar nyheter…',
  'news.empty': 'Inga inlägg ännu.',
  'news.viewOnBluesky': '— visa inlägget på Bluesky',

  'filters.searchPlaceholder': 'Sök evenemang, artister, platser…',
  'filters.clearSearch': 'Rensa sökning',
  'filters.removeFilter': 'Ta bort {kind}-filtret {value}',
  'filters.showingWithin': 'Visar evenemang inom {radius} km från {place}.',
  'filters.yourLocation': 'din plats',
  'filters.radiusLabel': 'Sökradius: {radius} km',
  'filters.locationLabel': 'Plats: {label}',
  'filters.citiesPlaceholder': 'Sök städer…',
  'filters.citiesError': 'Kunde inte söka städer — försök igen.',
  'filters.kind.tag': 'tagg',
  'filters.kind.artist': 'artist',
  'filters.kind.location': 'plats',
  'filters.kind.mode': 'läge',

  'discovery.followSuggestions': 'Följförslag',
  'discovery.followSuggestionsLabel': 'Följförslag',
  'discovery.seeAllSuggestions': 'se alla förslag',
  'discovery.topics': 'Genrer, konstformer & ämnen',
  'discovery.topicsLabel': 'Genrer, konstformer och ämnen',
  'discovery.signInToCurate': 'Logga in för att kurera ditt flöde',
  'discovery.savedLoadError': 'Kunde inte läsa in dina sparade evenemang.',

  'onboarding.newHere': 'Ny här?',
  'onboarding.nudge':
    'Välj din stad och ett startpaket med arrangörer att följa.',
  'onboarding.dismiss': 'Stäng välkomsthälsningen',
  'onboarding.yourInterests': 'Dina intressen:',
  'pack.most-active.title': 'Mest aktiva arrangörer',
  'pack.most-active.description':
    'De mest aktiva evenemangsutgivarna i nätverket just nu.',
  'pack.music.title': 'Musik & livemusik',
  'pack.music.description':
    'Konserter, klubbkvällar och ställen som sätter ljudet först.',
  'pack.art.title': 'Konst & utställningar',
  'pack.art.description':
    'Gallerier, vernissager och visningar värda att gå ut för.',
  'pack.workshops.title': 'Workshoppar & kurser',
  'pack.workshops.description':
    'Lär dig något — kurser, lektioner och praktiska sessioner.',
  'pack.community.title': 'Gemenskap & välmående',
  'pack.community.description':
    'Träffar, rörelse och sammankomster som håller en scen levande.',

  'rsvp.label': 'OSA: {status}',
  'rsvp.clear': 'Rensa OSA',
  'rsvp.signIn': 'Logga in för att OSA',

  'calendar.addToYour': 'Lägg till i din ',
  'calendar.addTheseToYour': 'Lägg till dessa evenemang i din ',
  'calendar.ical': 'iCal',
  'calendar.googleCalendar': 'Google Kalender',
  'calendar.rss': 'RSS',
  'calendar.rssReader': 'RSS-läsare',

  'location.title': 'Hitta evenemang nära dig',
  'location.body':
    'Det fungerar bäst om du delar din plats. Platsdata delas inte utanför din webbläsare och används bara för att söka efter evenemang i närheten. Vi sparar den inte på våra servrar, och bara din webbläsare har behörighet att komma åt den.',
  'location.permissionNote': 'Din webbläsare frågar om behörighet härnäst.',
  'location.waiting': 'Väntar på din webbläsare…',
  'location.share': 'Dela min plats',
  'publisher.listedBy': 'Evenemang listat av',
  'publisher.via': 'via',

  'when.today': 'Idag',
  'when.thisWeek': 'Denna vecka',
  'when.upcoming': 'Kommande',
  'when.earlier': 'Tidigare',
  'when.dateTbc': 'Datum meddelas',

  'timeAgo.justNow': 'just nu',
  'timeAgo.min': { one: '{count} min sedan', other: '{count} min sedan' },
  'timeAgo.hour': { one: '{count} timme sedan', other: '{count} timmar sedan' },
  'timeAgo.day': { one: '{count} dag sedan', other: '{count} dagar sedan' },
  'timeAgo.week': { one: '{count} vecka sedan', other: '{count} veckor sedan' },
  'timeAgo.month': {
    one: '{count} månad sedan',
    other: '{count} månader sedan',
  },
  'timeAgo.year': { one: '{count} år sedan', other: '{count} år sedan' },

  'activityLine.someone': 'Någon',
  'activityLine.solo.going': '{who} ska gå…',
  'activityLine.solo.interested': '{who} är intresserad…',
  'activityLine.solo.posted': '{who} skrev…',
  'activityLine.count.going': {
    one: '{count} ska gå',
    other: '{count} ska gå',
  },
  'activityLine.count.interested': {
    one: '{count} intresserad',
    other: '{count} intresserade',
  },
  'activityLine.count.posted': { one: '{count} skrev', other: '{count} skrev' },

  'skeleton.signIn': 'inloggning',
  'skeleton.loading': 'Laddar {what}',
  'skeleton.events': 'evenemang',
  'skeleton.savedEvents': 'dina sparade evenemang',
  'skeleton.feed': 'ditt flöde',
  'skeleton.activity': 'aktivitet',
  'skeleton.followSuggestions': 'följförslag',
  'skeleton.topics': 'ämnen',
  'skeleton.map': 'karta',
  'skeleton.event': 'evenemang',
  'skeleton.venue': 'arrangör',
  'skeleton.page': 'sida',
  'skeleton.onboarding': 'introduktion',
} satisfies LocaleCatalog
